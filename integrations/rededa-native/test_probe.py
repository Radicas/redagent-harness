"""Offline RedEDA loader fixture. Never import an installed host."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch


class ProbeTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        environment = patch.dict(os.environ, LOCALAPPDATA=folder.name, REDAGENT_PROBE_UI='0', REDAGENT_PANEL='0', REDAGENT_HOME='0')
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

    def test_panel_requires_pcb_and_opt_in_and_disposes_once(self):
        class Context:
            main_window = object()

        ctx = Context()
        self.plugin.assembled(ctx)
        with patch('r_red_agent_plugin.r_red_agent_plugin.mount_panel') as mount:
            with patch.object(sys, 'executable', 'red_pcb.exe'):
                self.plugin.post_assembled(ctx)
            os.environ['REDAGENT_PANEL'] = '1'
            with patch.object(sys, 'executable', 'RedEDA.exe'):
                self.plugin.post_assembled(ctx)
            mount.assert_not_called()
            with patch.object(sys, 'executable', 'red_pcb.exe'):
                self.plugin.post_assembled(ctx)
                self.plugin.post_assembled(ctx)
            mount.assert_called_once()
            self.plugin.destroy(ctx)
            mount.return_value.dispose.assert_called_once()

    def test_installed_home_respects_explicit_rollback(self):
        ctx = Mock()
        self.plugin.assembled(ctx)
        with patch.object(sys, 'executable', 'RedEDA.exe'), patch.object(Path, 'is_file', return_value=True), patch(
                'r_red_agent_plugin.r_red_agent_plugin.mount_home') as mount:
            self.plugin.post_assembled(ctx)
            mount.assert_not_called()
            del os.environ['REDAGENT_HOME']
            self.plugin.post_assembled(ctx)
            mount.assert_called_once()

    def test_home_is_independent_of_pcb_flags(self):
        ctx = Mock()
        self.plugin.assembled(ctx)
        os.environ['REDAGENT_HOME'] = '1'
        with patch('r_red_agent_plugin.r_red_agent_plugin.mount_home') as mount:
            with patch.object(sys, 'executable', 'red_pcb.exe'):
                self.plugin.post_assembled(ctx)
            mount.assert_not_called()
            with patch.object(sys, 'executable', 'RedEDA.exe'):
                self.plugin.post_assembled(ctx)
                self.plugin.post_assembled(ctx)
            mount.assert_called_once()
            self.plugin.destroy(ctx)
            mount.return_value.dispose.assert_called_once()

    def test_failed_panel_does_not_block_host(self):
        ctx = Mock()
        self.plugin.assembled(ctx)
        os.environ['REDAGENT_PANEL'] = '1'
        with patch.object(sys, 'executable', 'red_pcb.exe'), patch(
                'r_red_agent_plugin.r_red_agent_plugin.mount_panel', side_effect=ImportError('missing Qt')):
            self.plugin.post_assembled(ctx)
        self.plugin.destroy(ctx)
        log, = self.root.rglob('*.jsonl')
        self.assertIn('panel_error', log.read_text(encoding='utf8'))

    def test_replacement_rejects_ambiguous_docks_and_unrelated_hosts(self):
        from r_red_agent_plugin.replacement import target, valid_url
        dock = Mock()
        dock.objectName.return_value = 'Red Copilot'
        self.assertIs(target([dock]), dock)
        self.assertIsNone(target([dock, dock]))
        dock.objectName.return_value = 'Other'
        self.assertIsNone(target([dock]))
        self.assertTrue(valid_url('http://127.0.0.1:3081/#rededaDesign=C%3A%2Fprobe.rpcb'))
        for url in ('http://127.0.0.1:3081/', 'http://127.0.0.1:3081.evil/#rededaDesign=x',
                    'http://127.0.0.1:3081/?key=x#rededaDesign=abc', 'http://127.0.0.1:3081/#rededaDesign=x'):
            self.assertFalse(valid_url(url))

    def test_original_engineer_route_accepts_exactly_one_parent(self):
        from r_red_agent_plugin.replacement import valid_url
        base = 'http://127.0.0.1:3081/#rededaDesign=C%3A%2Fprobe.rpcb'
        self.assertTrue(valid_url(base + '&rededaParent=session-1'))
        for suffix in ('&rededaParent=', '&rededaParent=one&rededaController=two',
                       '&rededaParent=one&rededaParent=two', '&rededaParent=' + 'x' * 129,
                       '&RededaParent=wrong', '&rededaParent=bad%26name'):
            self.assertFalse(valid_url(base + suffix))

    def test_design_must_still_match_at_launch(self):
        from r_red_agent_plugin.replacement import matches_board
        url = 'http://127.0.0.1:3081/#rededaDesign=C%3A%2Ftest%20a.rpcb&rededaController=abc'
        with patch('os.path.isfile', return_value=True):
            self.assertTrue(matches_board(url, 'C:\\test a.rpcb'))
            self.assertFalse(matches_board(url, 'C:\\other.rpcb'))
        with patch('os.path.isfile', return_value=False):
            self.assertFalse(matches_board(url, 'C:\\test a.rpcb'))

    def test_webview_restores_on_board_change_and_exit(self):
        from r_red_agent_plugin.replacement import Replacement
        view = Replacement.__new__(Replacement)
        view.context = SimpleNamespace(board_path='C:/other.rpcb')
        view.url = 'http://127.0.0.1:3081/#rededaDesign=C%3A%2Fprobe.rpcb'
        view.restore = Mock()
        view.report = Mock()
        view.check_board()
        view.restore.assert_called_once()
        view.restore.reset_mock()
        view.process = None
        view.view_stopped()
        view.restore.assert_not_called()
        view.process = Mock()
        view.view_stopped()
        view.restore.assert_called_once()

    def test_webview_login_is_not_a_loaded_session(self):
        from r_red_agent_plugin.replacement import Replacement
        view = Replacement.__new__(Replacement)
        view.process = Mock()
        view.process.canReadLine.side_effect = [True, True, False, True, False]
        view.process.readLine.side_effect = [b'login\n', b'unexpected\n', b'failed\n']
        view.report = Mock()
        view.restore = Mock()
        view.view_status()
        view.report.assert_called_once_with('webview_login')
        view.restore.assert_not_called()
        view.view_status()
        view.restore.assert_called_once()

    def test_optional_plugin_without_commands(self):
        manifest = json.loads((self.folder / 'plugin.info').read_text(encoding='utf8'))
        self.assertEqual(manifest['name'], self.info.metadata()['Name'])
        self.assertFalse(manifest['required'] or self.info.Required)
        self.assertEqual(self.info.Supports, [17, 18])
        self.assertEqual(manifest['contributes']['commands'], [])

    def test_exclusive_panel_keeps_its_container_after_navigation_failure(self):
        from r_red_agent_plugin.replacement import Replacement
        view = Replacement.__new__(Replacement)
        view.exclusive = True
        view.status = Mock()
        view.process = Mock()
        view.process.canReadLine.side_effect = [True, False]
        view.process.readLine.return_value = b'failed\n'
        view.report = Mock()
        view.restore = Mock()
        view.view_status()
        view.report.assert_called_once_with('webview_failed')
        view.restore.assert_not_called()
        view.status.setText.assert_called_once()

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
