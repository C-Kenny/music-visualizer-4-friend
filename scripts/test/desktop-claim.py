"""Exercise preview ownership without starting or stopping real processes."""
import os
import io
from contextlib import redirect_stderr
import sys
from pathlib import Path
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'dev'))
import procs

os.environ.pop('MV_REPLACE', None)
os.environ['MV_AGENT'] = 'preview'
procs.load_registry = lambda: {1: {}, 2: {}}
procs.stop = Mock(return_value=0)
own = dict(pid=1, owner='preview', kind='desktop')
other = dict(pid=2, owner='peer', kind='desktop')
orphan = dict(own, pid=3)
for unsafe, label in ((other, 'preview (PID 2)'), (orphan, 'preview (PID 3)'),
                      (dict(own, kind='show'), 'live show (PID 1)')):
    procs.desktop_instances = lambda registry: [own, unsafe]
    with patch.object(procs.time, 'monotonic', side_effect=[0, 4]), redirect_stderr(io.StringIO()) as err:
        assert procs.claim_desktop() == 1
        assert label in err.getvalue()
    procs.stop.assert_not_called()

# An orphan that exits during the grace period needs no manual intervention.
procs.desktop_instances = Mock(side_effect=[[orphan], []])
with patch.object(procs.time, 'sleep') as pause:
    assert procs.claim_desktop() == 0
    pause.assert_called_once()
procs.stop.assert_not_called()
procs.desktop_instances = lambda registry: [own]
assert procs.claim_desktop() == 0
procs.stop.assert_called_once_with('1', False)
os.environ['MV_REPLACE'] = '1'
procs.desktop_instances = lambda registry: [other]
assert procs.claim_desktop() == 0
procs.stop.assert_called_with('2', True)
print('Preview ownership passed')
