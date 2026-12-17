"""Offline tests for HOME's private child-process protocol."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from r_red_agent_plugin.owned_host import Launch, start_child, stop_child


class LaunchTests(unittest.TestCase):
    prefix = b'dsh web: http://127.0.0.1:3081/?token='
    key = b'x' * 43

    def test_launch_owned_runtime_only(self):
        proc, env = Mock(), Mock()
        core = SimpleNamespace(QProcess=Mock(), QProcessEnvironment=Mock())
        core.QProcessEnvironment.systemEnvironment.return_value = env
        repo = Path(__file__).resolve().parents[2]
        with patch.dict(sys.modules, {'PySide6.QtCore': core}), patch.dict(os.environ, {
                'ProgramFiles': str(repo), 'USERPROFILE': str(repo)}), patch.object(Path, 'is_file', return_value=True):
            start_child(proc, repo)
        proc.setWorkingDirectory.assert_called_once_with(str(repo))
        proc.setProcessEnvironment.assert_called_once_with(env)
        env.insert.assert_any_call('DSH_HOME', str(repo / '.dsh-redagent'))
        env.insert.assert_any_call('REDAGENT_NATIVE_PCB', '1')
        env.remove.assert_any_call('REDAGENT_DESIGN_URL')
        proc.start.assert_called_once_with(str(repo / 'nodejs' / 'node.exe'),
                                          ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', '--port', '3081', '--no-open'])

    def test_only_complete_official_entry_is_delivered_once(self):
        launch = Launch()
        self.assertFalse(launch.feed(b'noise\n' + self.prefix + self.key[:10]))
        self.assertTrue(launch.feed(self.key[10:] + b'\r\nother\n'))
        view = Mock()
        view.write.return_value = 50
        self.assertTrue(launch.deliver(view, 12345))
        self.assertFalse(launch.feed(self.prefix + self.key + b'\n'))
        self.assertFalse(launch.deliver(view, 12345))
        view.write.assert_called_once_with(self.key + b'\n12345\n')
        view.closeWriteChannel.assert_called_once()

    def test_wrong_origins_trailing_query_and_oversized_lines_are_ignored(self):
        launch = Launch()
        line = self.prefix + self.key
        for invalid in (line.replace(b'3081', b'3082'), line[9:], line + b'&a=1', line + b'x',
                        line[:-1], line.replace(b'127.0.0.1', b'localhost'), b'x' * 40000 + line):
            self.assertFalse(launch.feed(invalid + b'\n'))
        self.assertTrue(launch.feed(line + b'\n'))

    def test_dead_child_or_short_write_prevents_replay(self):
        for pid in (0, 12):
            launch = Launch()
            launch.feed(self.prefix + self.key + b'\n')
            view = Mock()
            view.write.return_value = 0
            self.assertFalse(launch.deliver(view, pid))
            self.assertFalse(launch.deliver(view, 12))
            if not pid:
                view.write.assert_not_called()

    def test_shutdown_escalates_only_for_unresponsive_owned_child(self):
        for exited in (True, False):
            child = Mock()
            child.waitForFinished.return_value = exited
            stop_child(child)
            child.terminate.assert_called_once()
            self.assertEqual(child.kill.call_count, int(not exited))


if __name__ == '__main__':
    unittest.main()
