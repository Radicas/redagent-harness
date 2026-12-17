"""Private launch protocol between HOME's two child processes."""
import os
import re
from pathlib import Path


class Launch:
    def __init__(self):
        self.pending = b''
        self.key = None
        self.finished = False

    def feed(self, data):
        if self.finished:
            return False
        lines = (self.pending + data).split(b'\n')
        self.pending = lines.pop()[:256]
        for line in lines:
            match = re.fullmatch(rb'dsh web: http://127\.0\.0\.1:3081/\?token=([A-Za-z0-9_-]{43})\r?', line)
            if match:
                self.finished = True
                self.pending = b''
                self.key = match[1]
                return True
        return False

    def deliver(self, view, pid):
        key, self.key = self.key, None
        if not key or pid <= 0:
            return False
        payload = key + b'\n' + str(pid).encode('ascii') + b'\n'
        try:
            return view.write(payload) == len(payload)
        finally:
            view.closeWriteChannel()


def start_child(process, repo):
    from PySide6.QtCore import QProcess, QProcessEnvironment
    node = Path(os.environ['ProgramFiles']) / 'nodejs' / 'node.exe'
    cli = 'apps/cli/src/bin.ts'
    if not repo.is_absolute() or not (repo / cli).is_file() or not node.is_absolute() or not node.is_file():
        raise FileNotFoundError('missing RedAgent runtime')
    env = QProcessEnvironment.systemEnvironment()
    env.insert('DSH_HOME', str(Path(os.environ['USERPROFILE']) / '.dsh-redagent'))
    env.insert('REDAGENT_NATIVE_PCB', '1')
    for name in ('NODE_OPTIONS', 'NODE_PATH', 'REDEDA_HOST_REVISION', 'REDAGENT_DESIGN_URL'):
        env.remove(name)
    process.setProcessEnvironment(env)
    process.setWorkingDirectory(str(repo))
    process.setStandardErrorFile(QProcess.nullDevice())
    process.start(str(node), ['--import', 'tsx/esm', cli, 'web', '--port', '3081', '--no-open'])


def stop_child(process):
    process.blockSignals(True)
    if process.processId():
        process.terminate()
        if not process.waitForFinished(1200):
            process.kill()
            process.waitForFinished(800)
