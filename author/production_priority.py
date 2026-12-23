"""Read the private, account-scoped production queue exported by LusoLex."""
import json


def priorities(path, day):
    if not path.is_file():
        return {}
    report = json.loads(path.read_text(encoding="utf-8"))
    if report.get("schemaVersion") != 1 or report.get("date", "") > day:
        raise ValueError("Invalid production priority report")
    # The latest report remains useful for existing repair jobs, even if a device has been offline.
    ranks = {}
    for position, row in enumerate(report.get("candidates", [])):
        if row.get("priority") not in ("review", "buffer"):
            continue
        rank = (0 if row["priority"] == "review" else 1, position)
        key = (row["id"], row["locale"])
        ranks[key] = min(ranks.get(key, rank), rank)
    return ranks


def refresh_from_cloud(output):
    """Optional read-only retrieval using an existing authorised database connection."""
    import os
    import subprocess
    import uuid
    from pathlib import Path
    dsn = os.environ.get("LUSOLEX_PRODUCTION_DB_DSN")
    learner = os.environ.get("LUSOLEX_LEARNER_ID")
    if not dsn or not learner:
        raise ValueError("An existing authorised database connection and learner UUID are required. The account export also works.")
    learner = str(uuid.UUID(learner))
    query = """begin read only;
select payload::text from public.study_cloud_events
where user_id = :'learner_id'::uuid and kind = 'setting' and item_key = 'production-priority'
order by sequence desc limit 1;
commit;"""
    result = subprocess.run(["psql", "--no-psqlrc", "--quiet", "--tuples-only", "--no-align",
                             "--set=ON_ERROR_STOP=1", f"--set=learner_id={learner}"],
                            input=query, text=True, capture_output=True, timeout=20,
                            env={**os.environ, "PGDATABASE": dsn, "PGCONNECT_TIMEOUT": "8"})
    if result.returncode or not result.stdout.strip():
        raise ValueError("No accessible cloud production priority report was returned.")
    report = json.loads(result.stdout)
    if report.get("schemaVersion") != 1 or not isinstance(report.get("candidates"), list):
        raise ValueError("Unexpected report format")
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return len(report["candidates"])


if __name__ == "__main__":
    import argparse
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["refresh"])
    parser.add_argument("--output", type=Path, default=Path("private/media-production/production-priority.json"))
    args = parser.parse_args()
    if not args.output.resolve().is_relative_to(Path("private").resolve()):
        parser.error("Production history must remain in the private directory")
    print(f"Private production priorities retrieved: {refresh_from_cloud(args.output)} candidates")
