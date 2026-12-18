"""Local deployment opt-in and path-specific companion navigation."""
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import quote


def enabled():
    return Path(__file__).with_name('exclusive.enabled').is_file()


def design_url(path):
    """Use the exact saved design and its published route, never another board."""
    normalized = path.replace('\\', '/') if isinstance(path, str) else ''
    if not re.fullmatch(r'[A-Za-z]:/[^\x00-\x1f<>:"|?*]+\.rpcb', normalized, re.I) or not os.path.isfile(path):
        return ''
    design = 'rededa-' + hashlib.sha256(('rededa-design:v1:' + normalized.lower()).encode()).hexdigest()
    route = Path(os.environ['USERPROFILE']) / '.dsh-redagent' / 'rededa-routes' / (design + '.json')
    url = 'http://127.0.0.1:3081/#rededaDesign=' + quote(normalized, safe='')
    if not route.is_file():
        return url
    value = json.loads(route.read_text(encoding='utf8'))
    controller = value.get('controllerId', '')
    if value.get('designId') != design or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', controller):
        raise ValueError('Invalid saved RedAgent route')
    child = value.get('childId')
    derived = 'rededa-' + hashlib.sha256(('rededa-execution:v1:' + design + ':' + controller).encode()).hexdigest()
    if child not in (design, derived):
        raise ValueError('Invalid saved RedAgent child')
    return url + ('&rededaParent=' if child == design else '&rededaController=') + controller
