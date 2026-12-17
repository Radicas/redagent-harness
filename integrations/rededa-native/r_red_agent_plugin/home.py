"""Replace only the Home AI view after verifying the local Host."""
import os
from pathlib import Path

from PySide6.QtCore import QProcess, QTimer
from PySide6.QtWidgets import QApplication, QLabel, QPushButton, QVBoxLayout, QWidget
from shiboken6 import isValid


class Home:
    def __init__(self, context, report):
        self.report = report
        self.original = self.body = self.process = None
        self.attempts = 0
        self.base = Path(__file__).parent
        repo = Path((self.base / 'repository.txt').read_text(encoding='utf-8-sig').strip())
        script = repo / 'scripts' / 'rededa-companion' / 'ensure-native-host.ps1'
        if not repo.is_absolute() or not script.is_file():
            raise FileNotFoundError('missing RedAgent launcher')
        self.timer = QTimer(context.main_window)
        self.timer.timeout.connect(self.attach)
        self.ensure = QProcess(self.timer)
        self.ensure.finished.connect(self.ready)
        self.ensure.errorOccurred.connect(self.unavailable)
        self.ensure.start('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', str(script)])

    def unavailable(self, *args):
        self.report('home_host_unavailable')

    def ready(self, code, status):
        self.report('home_host_result', code=code)
        if code == 0 and status == QProcess.ExitStatus.NormalExit:
            self.timer.start(500)

    def attach(self):
        self.attempts += 1
        try:
            pages = [w for w in QApplication.allWidgets() if type(w).__name__ == 'RHomePageView']
            embeds = [w for page in pages for w in page.findChildren(QWidget)
                      if type(w).__name__ == 'REmbedWidget']
            if len(pages) != 1 or len(embeds) != 1:
                if self.attempts >= 90:
                    self.timer.stop()
                    self.report('home_no_unique_view', pages=len(pages), embeds=len(embeds))
                return
            self.timer.stop()
            original = embeds[0]
            parent = original.parentWidget()
            layout = parent.layout()
            if layout is None or layout.indexOf(original) < 0:
                self.report('home_layout_unavailable', parent=type(parent).__name__)
                return
            exe = self.base / 'webview' / 'RedAgentView.exe'
            if not exe.is_file():
                raise FileNotFoundError('missing webview')
            self.body = QWidget(parent)
            self.body.hide()
            box = QVBoxLayout(self.body)
            box.setContentsMargins(0, 0, 0, 0)
            viewport = QWidget(self.body)
            box.addWidget(viewport, 1)
            restore = QPushButton('恢复 Red Copilot', self.body)
            restore.clicked.connect(self.restore)
            box.addWidget(restore)
            self.labels = [label for label in pages[0].findChildren(QLabel)
                           if label.text() == 'AI' and type(label.parentWidget()).__name__ == 'RClickableWidget']
            self.layout = layout
            if layout.replaceWidget(original, self.body) is None:
                raise RuntimeError('layout rejected view')
            self.original = original
            original.hide()
            self.body.show()
            for label in self.labels:
                label.setText('RedAgent')
            self.process = QProcess(self.body)
            self.process.readyReadStandardOutput.connect(self.on_status)
            self.process.finished.connect(self.restore)
            self.process.errorOccurred.connect(self.restore)
            self.process.start(str(exe), [str(int(viewport.winId())), str(os.getpid()), 'home'])
            self.report('home_attached', layout=type(layout).__name__, labels=len(self.labels))
        except Exception as error:
            self.timer.stop()
            self.report('home_attach_error', error=type(error).__name__, line=error.__traceback__.tb_lineno)
            self.restore()

    def on_status(self):
        while self.process is not None and self.process.canReadLine():
            state = bytes(self.process.readLine()).strip()
            if state in (b'login', b'loaded', b'failed'):
                self.report('home_webview_' + state.decode('ascii'))
                if state == b'failed':
                    self.restore()

    def restore(self, *args):
        body, self.body = self.body, None
        if body is None or not isValid(body):
            return
        process, self.process = self.process, None
        if process is not None and isValid(process):
            process.kill()
        if self.original is not None and isValid(self.original) and isValid(self.layout):
            restored = self.layout.replaceWidget(body, self.original) is not None
            self.original.show()
            for label in self.labels:
                if isValid(label) and label.text() == 'RedAgent':
                    label.setText('AI')
            self.report('home_restored', restored=restored)
        self.original = None
        body.hide()
        body.deleteLater()

    def dispose(self):
        if isValid(self.timer):
            self.timer.stop()
            self.ensure.blockSignals(True)
            self.ensure.kill()
            self.timer.deleteLater()
        self.restore()
