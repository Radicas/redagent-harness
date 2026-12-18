"""Observe RedEDA callbacks without invoking any product service."""
import inspect
import json
import logging
import os
import re
import sys
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from r_core import RPlugin


def _surface(context):
    """Sample public names only, synchronously during GUI assembly."""
    relevant = re.compile('dock|panel|cef|browser|web|copilot|url|sidebar|^set_widget$|^setWidget$', re.I)

    def api(obj):
        return [name for name in dir(type(obj)) if not name.startswith('_') and relevant.search(name)]

    def parameters(cls, names):
        result = {}
        for name in names:
            method = getattr(cls, name, None)
            if callable(method):
                try:
                    result[name] = list(inspect.signature(method).parameters)
                except (ValueError, TypeError):
                    result[name] = None
        return result

    info = {'widgets': {}}
    try:
        info['context_api'] = [name for name in dir(context) if not name.startswith('_')]
        window = context.main_window
        info['window_types'] = [cls.__name__ for cls in type(window).__mro__]
        info['window_api'] = api(window)
        info['parameters'] = parameters(type(window), ('create_dock_widget', 'add_dock_widget',
            'add_dock_widget_tab', 'show_dock_widget', 'get_dock_list', 'close_dock_widget'))
        pending = deque([(window, [])])
        visited = 0
        while pending and visited < 5000:
            obj, parents = pending.popleft()
            visited += 1
            kind = type(obj).__name__
            if re.search('dock|panel|cef|browser|web|copilot|agent|sidebar|aiDocker', kind, re.I):
                if kind not in info['widgets']:
                    item = {'api': api(obj), 'count': 0, 'parents': parents}
                    if kind in ('RCefView', 'RDockWidget'):
                        names = [name for name in vars(type(obj)) if not name.startswith('_')]
                        item['parameters'] = parameters(type(obj), ['__init__'] + names)
                        item['module'] = type(obj).__module__
                    info['widgets'][kind] = item
                info['widgets'][kind]['count'] += 1
            if hasattr(obj, 'children'):
                pending.extend((child, parents[-5:] + [kind]) for child in obj.children())
        info['visited'] = visited
        info['truncated'] = bool(pending)
        path = getattr(context, 'board_path', None)
        info['board_path_present'] = isinstance(path, str) and bool(path.strip())
    except Exception as error:
        # A missing or disposed native wrapper must not prevent host startup.
        info['error'] = type(error).__name__
    return info


def mount_home(context, report):
    from .home import Home
    return Home(context, report)


def mount_panel(context, report):
    from .exclusive import enabled
    if enabled() or os.environ.get('REDAGENT_REPLACE_COPILOT') == '1':
        from .replacement import Replacement
        return Replacement(context, report)
    from .panel import Panel
    return Panel(context.main_window, report)


def instance():
    return RRedAgentPlugin()


class RRedAgentPlugin(RPlugin):
    def __init__(self):
        super().__init__()
        self.contexts = {}
        self.panels = {}
        self.sequence = 0
        self.run = uuid4().hex

    def _record(self, event, context=None, number=None, **fields):
        try:
            folder = Path(os.environ['LOCALAPPDATA']) / 'RedAgent' / 'probe'
            folder.mkdir(parents=True, exist_ok=True)
            record = dict(time=datetime.now(timezone.utc).isoformat(), pid=os.getpid(),
                          host=Path(sys.executable).name, event=event, context=number,
                          type=type(context).__name__ if context is not None else None, **fields)
            with (folder / (self.run + '.jsonl')).open('a', encoding='utf8') as stream:
                stream.write(json.dumps(record) + '\n')
        except (OSError, KeyError) as error:
            logging.getLogger('RedAgentProbe').warning('Probe log unavailable: %s', type(error).__name__)

    def initialize(self, *args):
        self._record('initialize')
        return True, ''

    def assembled(self, context, *args, **kwargs):
        if context not in self.contexts:
            self.sequence += 1
            self.contexts[context] = self.sequence
        self._record('assembled', context, self.contexts[context])

    def post_assembled(self, context, *args, **kwargs):
        from .exclusive import enabled
        fields = {'ui': _surface(context)} if os.environ.get('REDAGENT_PROBE_UI') == '1' else {}
        self._record('post_assembled', context, self.contexts.get(context), **fields)
        if context not in self.contexts or context in self.panels:
            return
        host = Path(sys.executable).name.lower()
        mode = os.environ.get('REDAGENT_HOME')
        if host == 'rededa.exe' and (mode == '1' or (mode is None and Path(__file__).with_name('home.enabled').is_file())):
            mount = mount_home
        elif host == 'red_pcb.exe' and (os.environ.get('REDAGENT_PANEL') == '1' or enabled()):
            mount = mount_panel
        else:
            return
        number = self.contexts[context]

        def report(event, **data):
            self._record(event, context, number, **data)

        try:
            self.panels[context] = mount(context, report)
        except Exception as error:
            report('panel_error', error=type(error).__name__)

    def destroy(self, context, *args, **kwargs):
        panel = self.panels.pop(context, None)
        if panel is not None:
            try:
                panel.dispose()
            except Exception as error:
                self._record('panel_cleanup_error', context, self.contexts.get(context), error=type(error).__name__)
        self._record('destroy', context, self.contexts.pop(context, None))
