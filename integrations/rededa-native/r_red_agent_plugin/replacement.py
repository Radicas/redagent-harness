"""Opt-in, reversible RedPCB dock handoff. Keep the embedded native view alive."""
import os
import re
from pathlib import Path
from urllib.parse import unquote
from .exclusive import enabled, design_url


def target(docks):
    matches = [dock for dock in docks if dock.objectName() == 'Red Copilot']
    return matches[0] if len(matches) == 1 else None


def valid_url(url):
    return bool(re.fullmatch(r'http://127\.0\.0\.1:3081/#rededaDesign=(?i:[a-z]%3A%2F(?:[\w.~-]|%[0-9A-F]{2})+\.rpcb)'
                             r'(?:&rededa(?:Parent|Controller)=[A-Za-z0-9_-]{1,128})?', url, re.ASCII))


def matches_board(url, path):
    if not valid_url(url) or not isinstance(path, str):
        return False
    expected = unquote(url.split('=', 1)[1].split('&', 1)[0])
    return expected.lower() == path.replace('\\', '/').lower() and os.path.isfile(path)


class Replacement:
    def __init__(self, context, report):
        from PySide2.QtCore import QTimer
        self.context = context
        self.report = report
        self.exclusive = enabled()
        self.url = os.environ.get('REDAGENT_DESIGN_URL', '')
        if self.exclusive and not self.url:
            self.url = design_url(context.board_path)
            if self.url:
                os.environ['REDAGENT_DESIGN_URL'] = self.url
        self.original = None
        self.process = None
        self.attempts = 0
        self.timer = QTimer(context.main_window)
        self.timer.timeout.connect(self.check)
        self.timer.start(500)

    def check(self):
        from PySide2.QtWidgets import QDockWidget, QLabel, QPushButton, QScrollArea, QVBoxLayout, QWidget
        self.attempts += 1
        try:
            window = self.context.main_window
            dock = target(window.findChildren(QDockWidget))
            if dock is None:
                if self.attempts >= 90:
                    self.timer.stop()
                    self.report('replacement_skipped', reason='no_unique_dock')
                return
            self.timer.stop()
            if not matches_board(self.url, self.context.board_path):
                self.report('replacement_skipped', reason='board_mismatch')
                return
            areas = dock.findChildren(QScrollArea)
            embeds = [item for item in dock.findChildren(QWidget) if type(item).__name__ == 'REmbedWidget']
            if (len(areas) != 1 or len(embeds) != 1 or not areas[0].isAncestorOf(embeds[0])
                    or areas[0].widget() is None):
                self.report('replacement_skipped', reason='unexpected_content')
                return
            self.area = area = areas[0]
            self.body = QWidget()
            layout = QVBoxLayout(self.body)
            embedded = self.exclusive or os.environ.get('REDAGENT_WEBVIEW') == '1'
            layout.setContentsMargins(4, 4, 4, 4)
            layout.setSpacing(14)
            if embedded:
                self.viewport = QWidget(self.body)
                self.viewport.setMinimumSize(180, 150)
                layout.addWidget(self.viewport, 1)
            else:
                title = QLabel('RedAgent  ·  PCB 工程师')
                title.setStyleSheet('font-size: 16px; font-weight: 600;')
                layout.addWidget(title)
                self.status = QLabel('在浏览器中打开当前设计的工程师会话。首次使用需登录 RedAgent。')
                self.status.setWordWrap(True)
                layout.addWidget(self.status)
                launch = QPushButton('打开 RedAgent 工程师')
                launch.clicked.connect(self.launch)
                layout.addWidget(launch)
                layout.addStretch()
            self.status = QLabel('RedAgent 工程师 · 正在连接')
            self.status.setWordWrap(True)
            layout.addWidget(self.status)
            if not self.exclusive:
                restore = QPushButton('恢复 Red Copilot')
                restore.clicked.connect(self.restore)
                layout.addWidget(restore)
            self.labels = [label for label in dock.findChildren(QLabel) if label.text() == 'Red Copilot']
            self.original = area.takeWidget()
            self.original.hide()
            self.original.setParent(dock)
            if self.exclusive:
                self.original.setEnabled(False)
                self.original.deleteLater()
                self.original = None
            area.setWidget(self.body)
            for label in self.labels:
                label.setText('RedAgent')
            self.report('replacement_attached', active=area.widget() is self.body)
            if embedded:
                self.start_view()
        except Exception as error:
            self.timer.stop()
            self.report('replacement_error', error=type(error).__name__, line=error.__traceback__.tb_lineno)
            self.restore()

    def start_view(self):
        from PySide2.QtCore import QProcess
        exe = Path(__file__).parent / 'webview' / 'RedAgentView.exe'
        if not exe.is_file():
            raise FileNotFoundError('missing webview')
        process = QProcess(self.body)
        self.process = process
        process.readyReadStandardOutput.connect(self.view_status)
        process.errorOccurred.connect(self.view_stopped)
        process.finished.connect(self.view_stopped)
        self.timer.timeout.disconnect(self.check)
        self.timer.timeout.connect(self.check_board)
        self.timer.start(500)
        process.start(str(exe), [str(int(self.viewport.winId())), str(os.getpid())])

    def view_status(self):
        while self.process is not None and self.process.canReadLine():
            state = bytes(self.process.readLine()).strip()
            if state in (b'login', b'loaded', b'failed'):
                self.report('webview_' + state.decode('ascii'))
                if getattr(self, 'exclusive', False):
                    self.status.setText({b'login': 'RedAgent · 请先在 HOME 完成授权', b'loaded': 'RedAgent · 页面已加载，工程绑定以会话核验为准', b'failed': 'RedAgent · 页面连接失败，请检查 HOME 服务'}[state])
                    continue
                if state == b'failed':
                    self.restore()

    def check_board(self):
        try:
            if matches_board(self.url, self.context.board_path):
                return
        except Exception:
            self.report('webview_context_unavailable')
        self.restore()

    def view_stopped(self, *args):
        if self.process is not None:
            self.report('webview_stopped')
            self.restore()

    def launch(self):
        from PySide2.QtCore import QUrl
        from PySide2.QtGui import QDesktopServices
        if not matches_board(self.url, self.context.board_path):
            self.status.setText('当前工程已变化，请重新打开工程。')
            return
        if not QDesktopServices.openUrl(QUrl(self.url)):
            self.status.setText('无法启动浏览器，请检查默认浏览器设置。')

    def restore(self):
        from shiboken2 import isValid
        if isValid(self.timer):
            self.timer.stop()
        process, self.process = self.process, None
        if process is not None and isValid(process):
            process.kill()
            process.waitForFinished(1000)
        if getattr(self, 'exclusive', False):
            if hasattr(self, 'status') and isValid(self.status):
                self.status.setText('RedAgent · 当前连接已停止，请重新打开此工程')
            return
        if self.original is None or not isValid(self.area) or not isValid(self.original):
            return
        if self.area.widget() is self.body:
            self.area.takeWidget()
            self.body.deleteLater()
        if self.area.widget() is None:
            self.area.setWidget(self.original)
            self.original.show()
        for label in self.labels:
            if isValid(label) and label.text() == 'RedAgent':
                label.setText('Red Copilot')
        self.report('replacement_restored', restored=self.area.widget() is self.original)
        self.original = None

    def dispose(self):
        from shiboken2 import isValid
        if isValid(self.timer):
            self.timer.stop()
            self.timer.deleteLater()
        self.restore()
