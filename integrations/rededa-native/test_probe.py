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
        environment = patch.dict(os.environ, LOCALAPPDATA=folder.name)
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
        self.assertFalse(self.plugin.contexts)

    def test_unwritable_log_does_not_block_host(self):
        file = self.root / 'file'
        file.touch()
        os.environ['LOCALAPPDATA'] = str(file)
        with self.assertLogs('RedAgentProbe', level='WARNING'):
            self.assertEqual(self.plugin.initialize(), (True, ''))


if __name__ == '__main__':
    unittest.main()
