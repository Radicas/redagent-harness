"""Offline RedEDA loader fixture. Never import an installed host."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch


class ProbeTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        environment = patch.dict(os.environ, LOCALAPPDATA=folder.name, REDAGENT_PROBE_UI='0')
        environment.start()
        self.addCleanup(environment.stop)
        modules = patch.dict(sys.modules, {
            'r_core': SimpleNamespace(RPlugin=object, RPluginCategory=SimpleNamespace(DEMAND=1)),
            'r_constants.common.constants': SimpleNamespace(
                ProductType=SimpleNamespace(HOME=1, RED_PCB=2), ProductSecondaryType=SimpleNamespace(TOTAL=16)),
        })
        modules.start()
        self.addCleanup(modules.stop)
        self.folder = Path(__file__).parent / 'r_red_agent_plugin'
        self.assertTrue((self.folder / 'plugin.info').is_file(), 'missing plugin manifest')
        import r_red_agent_plugin as package
        self.info = package.get_info_module().RInfo()
        self.plugin = package.get_plugin_module().instance()

    def test_optional_plugin_without_commands(self):
        manifest = json.loads((self.folder / 'plugin.info').read_text(encoding='utf8'))
        self.assertEqual(manifest['name'], self.info.metadata()['Name'])
        self.assertFalse(manifest['required'] or self.info.Required)
        self.assertEqual(self.info.Supports, [17, 18])
        self.assertEqual(manifest['contributes']['commands'], [])

    def test_two_independent_contexts(self):
        a, b = object(), object()
        self.assertEqual(self.plugin.initialize(), (True, ''))
        for ctx in (a, b):
            self.plugin.assembled(ctx)
            self.plugin.post_assembled(ctx)
        for ctx in (b, a):
            self.plugin.destroy(ctx)
        log, = self.root.rglob('*.jsonl')
        events = [json.loads(line) for line in log.read_text(encoding='utf8').splitlines()]
        self.assertEqual([e['event'] for e in events], ['initialize', 'assembled', 'post_assembled',
                                                        'assembled', 'post_assembled', 'destroy', 'destroy'])
        self.assertEqual([e['context'] for e in events], [None, 1, 1, 2, 2, 2, 1])
        self.assertEqual(events[1]['type'], 'object')
        self.assertNotIn('ui', events[2])
        self.assertFalse(self.plugin.contexts)

    def test_read_only_surface_omits_board_and_widget_text(self):
        class RCefWidget:
            def loadUrl(self):
                self.fail()

        class Window:
            def children(self):
                return [RCefWidget()]

            def create_dock_widget(self, name, area=None):
                raise AssertionError('must not change the layout')

        class Context:
            main_window = Window()
            board_path = 'private-name.rpcb'

            @property
            def dock_data(self):
                raise AssertionError('must not evaluate other properties')

        os.environ['REDAGENT_PROBE_UI'] = '1'
        context = Context()
        self.plugin.assembled(context)
        self.plugin.post_assembled(context)
        log, = self.root.rglob('*.jsonl')
        text = log.read_text(encoding='utf8')
        self.assertNotIn('private-name', text)
        ui = json.loads(text.splitlines()[-1])['ui']
        self.assertTrue(ui['board_path_present'])
        self.assertEqual(ui['parameters']['create_dock_widget'], ['self', 'name', 'area'])
        self.assertEqual(ui['widgets']['RCefWidget']['parents'], ['Window'])
        self.assertIn('loadUrl', ui['widgets']['RCefWidget']['api'])

    def test_unavailable_window_does_not_break_assembly(self):
        class Context:
            @property
            def main_window(self):
                raise RuntimeError('unavailable')

        os.environ['REDAGENT_PROBE_UI'] = '1'
        self.plugin.post_assembled(Context())
        log, = self.root.rglob('*.jsonl')
        self.assertEqual(json.loads(log.read_text(encoding='utf8'))['ui']['error'], 'RuntimeError')

    def test_unwritable_log_does_not_block_host(self):
        file = self.root / 'file'
        file.touch()
        os.environ['LOCALAPPDATA'] = str(file)
        with self.assertLogs('RedAgentProbe', level='WARNING'):
            self.assertEqual(self.plugin.initialize(), (True, ''))


if __name__ == '__main__':
    unittest.main()
