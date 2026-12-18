"""Exercise preview ownership without starting or stopping real processes."""
import os
import sys
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'dev'))
import procs

os.environ.pop('MV_REPLACE', None)
os.environ['MV_AGENT'] = 'preview'
procs.load_registry = lambda: {1: {}, 2: {}}
procs.stop = Mock(return_value=0)
own = dict(pid=1, owner='preview', kind='desktop')
other = dict(pid=2, owner='peer', kind='desktop')
for unsafe in (other, dict(own, pid=3), dict(own, kind='show')):
    procs.desktop_instances = lambda registry: [own, unsafe]
    assert procs.claim_desktop() == 1
    procs.stop.assert_not_called()
procs.desktop_instances = lambda registry: [own]
assert procs.claim_desktop() == 0
procs.stop.assert_called_once_with('1', False)
os.environ['MV_REPLACE'] = '1'
procs.desktop_instances = lambda registry: [other]
assert procs.claim_desktop() == 0
procs.stop.assert_called_with('2', True)
print('Preview ownership passed')
