"""Write a task transition, validated evidence, and a durable resume action."""

import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import tempfile
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / "state"


def atomic_json(path: Path, data: dict) -> None:
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        json.dump(data, stream, ensure_ascii=False, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    try:
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task")
    parser.add_argument("status", choices=["pending", "running", "blocked", "done", "failed"])
    parser.add_argument("--action", required=True)
    parser.add_argument("--evidence", action="append", default=[])
    parser.add_argument("--blocker", action="append", default=[])
    parser.add_argument("--current", help="Task for the next checkpoint. Default: transitioned task")
    parser.add_argument("--source-revision")
    parser.add_argument("--registry-revision")
    parser.add_argument("--last-unit")
    args = parser.parse_args()
    with (STATE / ".update.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ledger_file = STATE / "tasks.json"
        checkpoint_file = STATE / "checkpoint.json"
        ledger = json.loads(ledger_file.read_text())
        checkpoint = json.loads(checkpoint_file.read_text())
        tasks = {task["id"]: task for task in ledger["tasks"]}
        task = tasks.get(args.task)
        current = args.current or args.task
        if task is None or current not in tasks:
            parser.error("Unknown task ID")
        evidence = []
        for name in args.evidence:
            path = (ROOT / name).resolve()
            if not path.is_relative_to(ROOT) or not path.is_file():
                parser.error(f"Evidence must be an existing project file: {name}")
            evidence.append(str(path.relative_to(ROOT)))
        if args.status == "done" and (not evidence or not all(tasks[item]["status"] == "done" for item in task["depends_on"])):
            parser.error("Completion requires verified evidence and completed dependencies")
        if args.status == "blocked" and not args.blocker:
            parser.error("A blocked task needs a specific blocker")

        updated = datetime.now(timezone.utc).isoformat()
        task.update(status=args.status, evidence=evidence, blockers=args.blocker)
        current_task = tasks[current]
        checkpoint.update(current_task=current, status=current_task["status"], next_action=args.action,
                          blockers=current_task["blockers"], updated_at=updated,
                          test_evidence=sorted(set(checkpoint["test_evidence"] + evidence)))
        if args.source_revision:
            checkpoint["source_revision"] = args.source_revision
        if args.registry_revision:
            checkpoint["registry_revision"] = args.registry_revision
        if args.last_unit:
            checkpoint["last_completed_unit"] = args.last_unit
        with (STATE / "journal.jsonl").open("a", encoding="utf-8") as journal:
            journal.write(json.dumps({
                "event_id": str(uuid4()), "task": args.task, "action": "set_task_status",
                "timestamp": updated, "result": args.status, "evidence": evidence,
                "blockers": args.blocker, "next_action": args.action,
            }, ensure_ascii=False) + "\n")
            journal.flush()
            os.fsync(journal.fileno())
        atomic_json(ledger_file, ledger)
        atomic_json(checkpoint_file, checkpoint)


if __name__ == "__main__":
    main()
