"""LusoLex command-line tools. All outputs are summaries unless explicitly applied."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from zipfile import BadZipFile

from . import decisions, registry, subtitles


DEFAULT_DB = Path("private/registry.sqlite")
LEGACY = Path("reference/LusoLex_Anime_Asset_System_v1.zip")


def output_copy(conn: sqlite3.Connection, destination: Path) -> None:
    if destination.exists():
        raise ValueError(f"Destination already exists: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, name = tempfile.mkstemp(prefix=".registry-", dir=destination.parent)
    os.close(descriptor)
    temporary = Path(name)
    try:
        with closing(sqlite3.connect(temporary)) as target:
            conn.backup(target)
            if target.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("Copied database failed integrity check")
        with temporary.open("rb") as stream:
            os.fsync(stream.fileno())
        os.link(temporary, destination)
    finally:
        temporary.unlink()


def write_manifest(path: Path, summary: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    serialized = json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if path.exists():
        stored = json.loads(path.read_text())
        if stored != summary:
            raise ValueError(f"Existing manifest differs: {path}")
        return
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(serialized)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        try:
            os.link(temporary, path)
        except FileExistsError:
            if json.loads(path.read_text()) != summary:
                raise
    finally:
        temporary.unlink()


def private_manifest(conn, args, result):
    source = conn.execute("SELECT imported_at FROM source WHERE id = ?", (result["source_id"],)).fetchone()
    manifest = {
        **{key: value for key, value in result.items() if key != "inserted"},
        "edition": args.edition.strip(), "origin": args.origin.strip(), "rights": args.rights.strip(),
        "locale": "pt-BR", "registered_at": source["imported_at"],
    }
    write_manifest(args.db.parent / "source" / result["sha256"] / "source.json", manifest)


def execute(args: argparse.Namespace) -> dict:
    match args.command:
        case "init":
            if args.apply:
                with closing(registry.connect(args.db, writable=True)) as conn:
                    return {"applied": True, **registry.status(conn)}
            return {"applied": False, "planned_schema_version": len(registry.MIGRATIONS)}
        case "source-audit" | "extract":
            with args.file.open("rb") as stream:
                raw = stream.read(20 * 1024 * 1024 + 1)
            if len(raw) > 20 * 1024 * 1024:
                raise ValueError("Subtitle source exceeds 20 MiB")
            summary, records = subtitles.audit(raw, encoding=args.encoding)
            if args.command == "source-audit":
                return summary
            if not args.apply:
                return {"applied": False, **summary}
            if not all(value and value.strip() for value in (args.edition, args.origin, args.rights)):
                raise ValueError("Applied extraction requires --edition, --origin and --rights")
            if args.sha256 != summary["sha256"]:
                raise ValueError("Pass the exact --sha256 reported by source-audit")
            with closing(registry.connect(args.db, writable=True)) as conn:
                result = registry.import_source(
                    conn, raw, summary, records, edition=args.edition.strip(),
                    origin=args.origin.strip(), rights=args.rights.strip(),
                )
                private_manifest(conn, args, result)
                return {"applied": True, **result}
        case "migrate-legacy":
            report, entries, images = registry.read_legacy(args.bundle)
            if args.apply:
                with closing(registry.connect(args.db, writable=True)) as conn:
                    registry.migrate_legacy(conn, report["source_sha256"], entries, images)
            return {"applied": args.apply, **report}
        case "adjudicate":
            batch = json.loads(args.file.read_text())
            with closing(registry.connect(args.db, writable=args.apply)) as conn:
                if args.apply:
                    return decisions.adjudicate(conn, batch, apply=True)
                with closing(sqlite3.connect(":memory:")) as trial:
                    conn.backup(trial)
                    trial.row_factory = sqlite3.Row
                    trial.execute("PRAGMA foreign_keys = ON")
                    return decisions.adjudicate(trial, batch, apply=False)
        case "pack-aggregates":
            with closing(registry.connect(args.db)) as conn:
                return decisions.pack_aggregates(conn, args.source_id, set(args.include) if args.include else None)
        case "reconcile" | "inventory" | "status":
            with closing(registry.connect(args.db)) as conn:
                if args.command == "reconcile":
                    return registry.reconcile(conn, args.source_id)
                return registry.status(conn, args.source_id)
        case "validate":
            with closing(registry.connect(args.db)) as conn:
                if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise ValueError("Database failed integrity check")
                if conn.execute("PRAGMA foreign_key_check").fetchall():
                    raise ValueError("Database contains orphan foreign keys")
                sources = registry.status(conn)["sources"]
                return {"integrity": "ok", "sources": [registry.reconcile(conn, s["source_id"]) for s in sources]}
        case "backup" | "restore":
            source, destination = (args.db, args.file) if args.command == "backup" else (args.file, args.db)
            if source.resolve() == destination.resolve() or destination.exists():
                raise ValueError("Choose a fresh destination for backup or restore")
            with closing(registry.connect(source)) as conn:
                if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise ValueError("Source database failed integrity check")
                status = registry.status(conn)
                if args.apply:
                    output_copy(conn, destination)
                return {"applied": args.apply, "destination": str(destination), **status}
        case "resume":
            return json.loads(Path("state/checkpoint.json").read_text())
    raise ValueError("Unknown command")


def main(argv: list[str] | None = None) -> int:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help="Local SQLite registry path")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON errors too")
    commands = parser.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init", help="Initialize or upgrade the registry")
    init.add_argument("--apply", action="store_true")
    for name in ("source-audit", "extract"):
        command = commands.add_parser(name, help="Audit an authorized private SRT or WebVTT")
        command.add_argument("file", type=Path)
        command.add_argument("--encoding", default="utf-8-sig")
        if name == "extract":
            command.add_argument("--sha256")
            command.add_argument("--edition")
            command.add_argument("--origin")
            command.add_argument("--rights")
            command.add_argument("--apply", action="store_true")
    migrate = commands.add_parser("migrate-legacy", help="Audit or import the legacy vocabulary and image registry")
    migrate.add_argument("--bundle", type=Path, default=LEGACY)
    migrate.add_argument("--apply", action="store_true")
    adjudicate = commands.add_parser("adjudicate", help="Validate or apply a reviewed batch of token decisions")
    adjudicate.add_argument("file", type=Path)
    adjudicate.add_argument("--apply", action="store_true")
    aggregates = commands.add_parser("pack-aggregates", help="Emit derived pack data without subtitle dialogue")
    aggregates.add_argument("--source-id", required=True)
    aggregates.add_argument("--include", action="append", help="Include this reviewed sense in a partial pack")
    for name in ("reconcile", "inventory", "status"):
        command = commands.add_parser(name, help=f"Show {name} for the current registry")
        command.add_argument("--source-id", required=name == "reconcile")
    commands.add_parser("validate", help="Check registry integrity and private source reconciliation")
    for name in ("backup", "restore"):
        command = commands.add_parser(name, help=f"{name.capitalize()} to a fresh destination")
        command.add_argument("file", type=Path)
        mode = command.add_mutually_exclusive_group()
        mode.add_argument("--apply", action="store_true")
        mode.add_argument("--dry-run", action="store_true")
    commands.add_parser("resume", help="Read the project checkpoint")
    args = parser.parse_args(argv)
    try:
        result = execute(args)
    except (OSError, sqlite3.Error, ValueError, LookupError, BadZipFile) as error:
        print(json.dumps({"error": str(error)}) if args.json else f"Error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
