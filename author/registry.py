"""SQLite authoring data and immutable input import."""

from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import json
import sqlite3
from zipfile import ZipFile

from .subtitles import fingerprint


MIGRATIONS = (
    """
    CREATE TABLE source (
        id TEXT PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, format TEXT NOT NULL,
        edition TEXT NOT NULL, locale TEXT NOT NULL CHECK(locale = 'pt-BR'),
        origin TEXT NOT NULL, rights TEXT NOT NULL, encoding TEXT NOT NULL,
        imported_at TEXT NOT NULL, original_bytes BLOB NOT NULL
    );
    CREATE TABLE cue (
        id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES source(id),
        ordinal INTEGER NOT NULL CHECK(ordinal > 0),
        start_ms INTEGER NOT NULL CHECK(start_ms >= 0),
        end_ms INTEGER NOT NULL CHECK(end_ms >= start_ms),
        private_text TEXT NOT NULL, UNIQUE(source_id, ordinal)
    );
    CREATE TABLE token (
        id TEXT PRIMARY KEY, cue_id TEXT NOT NULL REFERENCES cue(id),
        ordinal INTEGER NOT NULL CHECK(ordinal > 0),
        start_offset INTEGER NOT NULL CHECK(start_offset >= 0),
        end_offset INTEGER NOT NULL CHECK(end_offset > start_offset),
        surface TEXT NOT NULL, normalized TEXT NOT NULL,
        disposition TEXT NOT NULL CHECK(disposition IN (
            'unresolved','eligible','proper_name','non_speech','punctuation','other_excluded'
        )), UNIQUE(cue_id, ordinal)
    );
    CREATE TABLE lexeme (
        id TEXT PRIMARY KEY, lemma TEXT NOT NULL, pos TEXT NOT NULL, sense_key TEXT NOT NULL,
        locale TEXT NOT NULL CHECK(locale IN ('pt-BR', 'pt-PT')),
        gloss TEXT, register TEXT, review_status TEXT NOT NULL DEFAULT 'needs_review',
        UNIQUE(lemma, pos, sense_key, locale)
    );
    CREATE TABLE token_mapping (
        token_id TEXT NOT NULL REFERENCES token(id), entry_id TEXT NOT NULL REFERENCES lexeme(id),
        mapping_role TEXT NOT NULL, PRIMARY KEY(token_id, entry_id)
    );
    CREATE INDEX mapping_by_entry ON token_mapping(entry_id, token_id);
    CREATE TABLE form (
        entry_id TEXT NOT NULL REFERENCES lexeme(id), surface TEXT NOT NULL,
        morphology TEXT NOT NULL, PRIMARY KEY(entry_id, surface, morphology)
    );
    CREATE TABLE collection (
        id TEXT PRIMARY KEY, source_id TEXT REFERENCES source(id), version TEXT NOT NULL
    );
    CREATE TABLE membership (
        collection_id TEXT NOT NULL REFERENCES collection(id),
        entry_id TEXT NOT NULL REFERENCES lexeme(id), PRIMARY KEY(collection_id, entry_id)
    );
    CREATE INDEX lexeme_membership ON membership(entry_id, collection_id);
    """,
    """
    CREATE TABLE legacy_entry (
        id TEXT PRIMARY KEY, locale TEXT NOT NULL,
        review_status TEXT NOT NULL, input_sha256 TEXT NOT NULL, record TEXT NOT NULL
    );
    CREATE TABLE legacy_asset (
        id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES legacy_entry(id),
        sha256 TEXT NOT NULL, status TEXT NOT NULL, record TEXT NOT NULL
    );
    """,
    """
    CREATE TABLE adjudication (
        batch_id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES source(id),
        input_sha256 TEXT NOT NULL, reviewer TEXT NOT NULL, created_at TEXT NOT NULL,
        decisions_json TEXT NOT NULL
    );
    """,
    """
    CREATE TABLE expression (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, gloss TEXT NOT NULL,
        register TEXT NOT NULL, evidence TEXT NOT NULL, definition_json TEXT NOT NULL
    );
    CREATE TABLE expression_occurrence (
        expression_id TEXT NOT NULL REFERENCES expression(id),
        cue_id TEXT NOT NULL REFERENCES cue(id),
        first_token_id TEXT NOT NULL REFERENCES token(id),
        last_token_id TEXT NOT NULL REFERENCES token(id),
        verdict TEXT NOT NULL CHECK(verdict IN ('accepted', 'rejected')),
        note TEXT NOT NULL,
        PRIMARY KEY(expression_id, first_token_id, last_token_id)
    );
    CREATE INDEX expressions_by_cue ON expression_occurrence(cue_id, expression_id);
    CREATE TABLE expression_review_batch (
        id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES source(id),
        input_sha256 TEXT NOT NULL, reviewer TEXT NOT NULL, created_at TEXT NOT NULL
    );
    """,
)


def connect(path: Path, *, writable: bool = False) -> sqlite3.Connection:
    if writable:
        path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(path)
    else:
        conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > len(MIGRATIONS):
            raise ValueError(f"Unsupported database version {version}")
        if writable:
            while version < len(MIGRATIONS):
                with conn:
                    conn.execute("BEGIN IMMEDIATE")
                    version = conn.execute("PRAGMA user_version").fetchone()[0]
                    if version >= len(MIGRATIONS):
                        break
                    for statement in MIGRATIONS[version].split(";"):
                        if statement.strip():
                            conn.execute(statement)
                    version += 1
                    conn.execute(f"PRAGMA user_version = {version}")
        elif version != len(MIGRATIONS):
            raise ValueError("Registry schema must be upgraded with init --apply")
        return conn
    except BaseException:
        conn.close()
        raise


@contextmanager
def write_transaction(conn: sqlite3.Connection):
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        yield


def import_source(conn, raw: bytes, summary: dict, records: list, *,
                  edition: str, origin: str, rights: str) -> dict:
    key = f"sub-{summary['sha256']}"
    meta = (edition, origin, rights, summary["encoding"])
    with write_transaction(conn):
        prior = conn.execute("SELECT edition, origin, rights, encoding FROM source WHERE id = ?", (key,)).fetchone()
        if prior:
            if tuple(prior) != meta:
                raise ValueError("Source fingerprint already exists with different metadata")
            return {"source_id": key, "inserted": False, **summary}
        conn.execute(
            "INSERT INTO source VALUES (?,?,?,?,?,?,?,?,?,?)",
            (key, summary["sha256"], summary["format"], edition, "pt-BR", origin, rights,
             summary["encoding"], datetime.now(timezone.utc).isoformat(), raw),
        )
        for cue, tokens in records:
            cue_id = f"{key}:{cue.ordinal}"
            conn.execute("INSERT INTO cue VALUES (?,?,?,?,?,?)",
                         (cue_id, key, cue.ordinal, cue.start_ms, cue.end_ms, cue.text))
            conn.executemany("INSERT INTO token VALUES (?,?,?,?,?,?,?,?)", [
                (f"{cue_id}:{t.ordinal}", cue_id, t.ordinal, t.start, t.end,
                 t.surface, t.normalized, t.disposition)
                for t in tokens
            ])
    return {"source_id": key, "inserted": True, **summary}


def status(conn: sqlite3.Connection, source_id: str | None = None) -> dict:
    if source_id is None:
        ids = [row[0] for row in conn.execute("SELECT id FROM source ORDER BY id")]
        return {
            "schema_version": conn.execute("PRAGMA user_version").fetchone()[0],
            "sources": [status(conn, key) for key in ids],
            "legacy_entries": conn.execute("SELECT count(*) FROM legacy_entry").fetchone()[0],
        }
    source = conn.execute("SELECT sha256, edition, locale FROM source WHERE id = ?", (source_id,)).fetchone()
    if not source:
        raise ValueError(f"Unknown source ID {source_id}")
    rows = conn.execute(
        """SELECT token.disposition, count(*) FROM token JOIN cue ON cue.id = token.cue_id
           WHERE cue.source_id = ? GROUP BY token.disposition""", (source_id,),
    )
    counts = dict(rows)
    return {
        "source_id": source_id, **dict(source), "dispositions": counts,
        "eligible_including_unresolved": counts.get("eligible", 0) + counts.get("unresolved", 0),
        "total_accounted_tokens": sum(counts.values()),
    }


def reconcile(conn: sqlite3.Connection, source_id: str) -> dict:
    report = status(conn, source_id)
    source = conn.execute("SELECT original_bytes, encoding FROM source WHERE id = ?", (source_id,)).fetchone()
    from .subtitles import audit
    reference, records = audit(source["original_bytes"], encoding=source["encoding"])
    if reference["sha256"] != report["sha256"]:
        raise ValueError("Private source fingerprint changed")
    actual_cues = conn.execute(
        "SELECT * FROM cue WHERE source_id = ? ORDER BY ordinal", (source_id,),
    ).fetchall()
    if len(actual_cues) != len(records):
        raise ValueError("Stored cue count differs from source")
    for row, (cue, tokens) in zip(actual_cues, records, strict=True):
        expected_cue = (f"{source_id}:{cue.ordinal}", cue.ordinal, cue.start_ms, cue.end_ms, cue.text)
        if tuple(row[key] for key in ("id", "ordinal", "start_ms", "end_ms", "private_text")) != expected_cue:
            raise ValueError("Stored cue differs from source")
        actual_tokens = conn.execute(
            """SELECT id, ordinal, start_offset, end_offset, surface, normalized FROM token
               WHERE cue_id = ? ORDER BY ordinal""", (row["id"],),
        )
        expected_tokens = [
            (f"{row['id']}:{t.ordinal}", t.ordinal, t.start, t.end, t.surface, t.normalized)
            for t in tokens
        ]
        if [tuple(r) for r in actual_tokens] != expected_tokens:
            raise ValueError(f"Stored tokens differ from source at cue {cue.ordinal}")
    invalid_references = conn.execute("PRAGMA foreign_key_check").fetchall()
    if invalid_references:
        raise ValueError("Database contains orphan foreign keys")
    return {**report, "cues": len(records), "reconciled": True}


def read_legacy(bundle: Path) -> tuple[dict, list[dict], list[dict]]:
    root = "LusoLex_Anime_Asset_System_v1/"
    with ZipFile(bundle) as archive:
        entries = json.loads(archive.read(root + "content/vocabulary.json"))["entries"]
        images = json.loads(archive.read(root + "content/asset-registry.json"))["assets"]
        if len({e["id"] for e in entries}) != len(entries) or len({a["asset_id"] for a in images}) != len(images):
            raise ValueError("Duplicate legacy ID")
        by_id = {entry["id"]: entry for entry in entries}
        for image in images:
            entry = by_id.get(image["entry_id"])
            if not entry or entry["image_asset_id"] != image["asset_id"]:
                raise ValueError("Legacy image has an inconsistent entry reference")
            if image["path"] != f"assets/images/{entry['id']}.webp":
                raise ValueError("Unexpected legacy asset path")
            if fingerprint(archive.read(root + image["path"])) != image["sha256"]:
                raise ValueError(f"Legacy hash mismatch for {image['asset_id']}")
    return ({
        "source_sha256": fingerprint(bundle.read_bytes()),
        "entries": len(entries),
        "image_hashes_verified": len(images),
        "image_statuses": dict(Counter(a["status"] for a in images)),
        "ipa_present": sum(bool(e.get("ipa")) for e in entries),
        "word_audio_references": sum(bool(e.get("audio_word_asset_id")) for e in entries),
        "example_audio_references": sum(bool(e.get("audio_example_asset_id")) for e in entries),
        "rights_evidence": sum(bool(a.get("rights") or a.get("license")) for a in images),
    }, entries, images)


def migrate_legacy(conn: sqlite3.Connection, bundle_hash: str, entries: list[dict], images: list[dict]) -> None:
    with write_transaction(conn):
        for entry in entries:
            values = (
                entry["id"], entry["locale"], entry["review_status"],
                bundle_hash, json.dumps(entry, ensure_ascii=False, sort_keys=True),
            )
            previous = conn.execute("SELECT * FROM legacy_entry WHERE id = ?", (values[0],)).fetchone()
            if previous is not None and tuple(previous) != values:
                raise ValueError(f"Conflicting legacy entry {values[0]}")
            conn.execute("INSERT INTO legacy_entry VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING", values)
        for image in images:
            values = (
                image["asset_id"], image["entry_id"], image["sha256"], image["status"],
                json.dumps(image, ensure_ascii=False, sort_keys=True),
            )
            previous = conn.execute("SELECT * FROM legacy_asset WHERE id = ?", (values[0],)).fetchone()
            if previous is not None and tuple(previous) != values:
                raise ValueError(f"Conflicting legacy asset {values[0]}")
            conn.execute("INSERT INTO legacy_asset VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING", values)
