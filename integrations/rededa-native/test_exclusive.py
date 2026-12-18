"""Offline checks for exclusive native navigation without editor or model calls."""
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from r_red_agent_plugin.exclusive import design_url


class ExclusiveTest(unittest.TestCase):
    def test_route_uses_exact_design_and_validates_child(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, USERPROFILE=directory), patch('os.path.isfile', return_value=True):
            path = 'C:/Boards/a.rpcb'
            design = 'rededa-' + hashlib.sha256(('rededa-design:v1:' + path.lower()).encode()).hexdigest()
            root = Path(directory) / '.dsh-redagent/rededa-routes'
            root.mkdir(parents=True)
            self.assertEqual(design_url(path), 'http://127.0.0.1:3081/#rededaDesign=C%3A%2FBoards%2Fa.rpcb')
            route = root / (design + '.json')
            route.write_text(json.dumps(dict(designId=design, childId=design, controllerId='session-one')), encoding='utf8')
            self.assertTrue(design_url(path).endswith('&rededaParent=session-one'))
            route.write_text(json.dumps(dict(designId=design, childId='wrong', controllerId='session-one')), encoding='utf8')
            with self.assertRaises(ValueError):
                design_url(path)

    def test_unsaved_or_invalid_design_never_gets_a_route(self):
        self.assertEqual(design_url(None), '')
        self.assertEqual(design_url('not-a-design'), '')
        with patch('os.path.isfile', return_value=False):
            self.assertEqual(design_url('C:/Boards/a.rpcb'), '')


if __name__ == '__main__':
    unittest.main()
