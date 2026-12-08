"""Validate basic handoff state. Does not verify implementation or linguistic quality."""
import json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
state=root/'state'
ledger=json.loads((state/'tasks.json').read_text())
cp=json.loads((state/'checkpoint.json').read_text())
tasks=ledger['tasks']; by={x['id']:x for x in tasks}
assert len(by)==len(tasks), 'duplicate task IDs'
assert cp['current_task'] is None or cp['current_task'] in by, 'unknown current task'
assert cp['next_action'], 'missing next action'
for t in tasks:
    assert t['status'] in {'pending','running','blocked','done','failed'}, t
    assert all(d in by for d in t['depends_on']), t
    if t['status']=='done':
        assert t['evidence'], f"Missing evidence: {t['id']}"
        assert all(by[d]['status']=='done' for d in t['depends_on']), t
    if t['status']=='blocked': assert t['blockers'], t
    for e in t['evidence']:
        f=(root/e).resolve(); assert f.is_relative_to(root) and f.is_file(), f
visited=set(); active=set()
def visit(k):
    assert k not in active, f'cycle at {k}'
    if k in visited: return
    active.add(k)
    for d in by[k]['depends_on']: visit(d)
    active.remove(k); visited.add(k)
for k in by: visit(k)
for line in (state/'journal.jsonl').read_text().splitlines():
    if line.strip(): json.loads(line)
print(f'Checkpoint valid: {len(tasks)} tasks; {sum(t["status"]=="done" for t in tasks)} done. Current: {cp["current_task"]}')
