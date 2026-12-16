"""Opt-in RedPCB static dock. No editor commands or network access."""
import os

from PySide2.QtCore import Qt, QTimer
from PySide2.QtWidgets import QDockWidget, QLabel, QVBoxLayout, QWidget
from shiboken2 import isValid


class Panel:
    def __init__(self, window, report):
        self.window = window
        self.report = report
        self.dock = QDockWidget('RedAgent', window)
        self.timer = QTimer(self.dock)
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self.advance)
        self.stage = 'attach'
        try:
            self.dock.setObjectName('RedAgentProbeDock')
            self.dock.setAllowedAreas(Qt.RightDockWidgetArea)
            self.dock.setFeatures(QDockWidget.DockWidgetClosable)
            body = QWidget(self.dock)
            layout = QVBoxLayout(body)
            layout.setContentsMargins(18, 22, 18, 16)
            for text in ('PCB 工程师', '原生面板测试 · 已加载', '已获取编辑器上下文。此面板未连接模型，不读取或修改设计。',
                         '按 Ctrl+Alt+Shift+R 隐藏或重新打开面板。'):
                label = QLabel(text, body)
                label.setWordWrap(True)
                layout.addWidget(label)
            layout.addStretch()
            self.dock.setWidget(body)
            self.action = self.dock.toggleViewAction()
            self.action.setShortcut('Ctrl+Alt+Shift+R')
            window.addAction(self.action)
            self.timer.start(0)
        except Exception:
            self.dispose()
            raise

    def advance(self):
        try:
            if self.stage == 'attach':
                self.window.addDockWidget(Qt.RightDockWidgetArea, self.dock)
                self.dock.show()
                self.stage = 'shown'
                self.timer.start(1200)
                return
            self.report('panel_' + self.stage, visible=self.dock.isVisible(),
                        right=self.window.dockWidgetArea(self.dock) == Qt.RightDockWidgetArea,
                        exposed=not self.dock.visibleRegion().isEmpty(), checked=self.action.isChecked())
            if os.environ.get('REDAGENT_PANEL_SMOKE') != '1':
                return
            if self.stage == 'shown':
                self.dock.close()
                self.stage = 'closed'
            elif self.stage == 'closed':
                self.action.trigger()
                self.stage = 'reopened'
            elif self.stage == 'reopened':
                self.action.trigger()
                self.stage = 'hidden'
            elif self.stage == 'hidden':
                self.action.trigger()
                self.stage = 'restored'
            else:
                return
            self.timer.start(400)
        except Exception as error:
            self.report('panel_error', stage=self.stage, error=type(error).__name__)
            self.dispose()

    def dispose(self):
        if not isValid(self.dock):
            return
        self.timer.stop()
        if isValid(self.window):
            if hasattr(self, 'action'):
                self.window.removeAction(self.action)
            self.window.removeDockWidget(self.dock)
        self.dock.deleteLater()
        self.report('panel_removed')
