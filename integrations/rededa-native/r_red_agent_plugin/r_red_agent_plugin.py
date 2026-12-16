"""Observe RedEDA callbacks without invoking any product service."""
import json
import logging
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from r_core import RPlugin


def instance():
    return RRedAgentPlugin()


class RRedAgentPlugin(RPlugin):
    def __init__(self):
        super().__init__()
        self.contexts = {}
        self.sequence = 0
        self.run = uuid4().hex

    def _record(self, event, context=None, number=None):
        try:
            folder = Path(os.environ['LOCALAPPDATA']) / 'RedAgent' / 'probe'
            folder.mkdir(parents=True, exist_ok=True)
            record = dict(time=datetime.now(timezone.utc).isoformat(), pid=os.getpid(),
                          host=Path(sys.executable).name, event=event, context=number,
                          type=type(context).__name__ if context is not None else None)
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
        self._record('post_assembled', context, self.contexts.get(context))

    def destroy(self, context, *args, **kwargs):
        self._record('destroy', context, self.contexts.pop(context, None))
