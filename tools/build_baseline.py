"""Promote preserved legacy IDs and write the analytical baseline for one source revision."""

import argparse
from collections import Counter, defaultdict
from contextlib import closing
import csv
from hashlib import sha256
import json
from pathlib import Path
import sqlite3

from author import decisions, registry
from author.__main__ import LEGACY


def bind_collection(conn, key, source, version, entry_ids):
    row = conn.execute("SELECT source_id, version FROM collection WHERE id=?", (key,)).fetchone()
    if row is not None and tuple(row) != (source, version):
        raise ValueError(f"Collection ID already identifies another revision: {key}")
    conn.execute("INSERT INTO collection VALUES (?,?,?) ON CONFLICT(id) DO NOTHING", (key, source, version))
    old_ids = {row[0] for row in conn.execute("SELECT entry_id FROM membership WHERE collection_id=?", (key,))}
    if old_ids and old_ids != entry_ids:
        raise ValueError(f"Collection membership changed under existing revision: {key}")
    conn.executemany("INSERT INTO membership VALUES (?,?) ON CONFLICT DO NOTHING",
                     [(key, entry_id) for entry_id in sorted(entry_ids)])


def promote(conn, source, source_sha, entries, matched_ids):
    with registry.write_transaction(conn):
        for entry in entries:
            entry_id = entry["id"]
            identity = (entry["lemma"], entry["part_of_speech"], f"legacy-{entry_id}", entry["locale"])
            values = (*identity, entry["english"], entry["review_status"])
            existing = conn.execute("SELECT lemma,pos,sense_key,locale FROM lexeme WHERE id=?",
                                    (entry_id,)).fetchone()
            if existing is not None and tuple(existing) != identity:
                raise ValueError(f"Conflicting normalized legacy identity: {entry_id}")
            conn.execute("""INSERT INTO lexeme (id,lemma,pos,sense_key,locale,gloss,review_status)
                            VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING""", (entry_id, *values))

        expression_rows = conn.execute("""SELECT DISTINCT e.id,e.label,e.gloss,e.register
                  FROM expression e JOIN expression_occurrence x ON x.expression_id=e.id
                  JOIN cue c ON c.id=x.cue_id WHERE c.source_id=? AND x.verdict='accepted'""", (source,))
        expression_ids = set()
        for row in expression_rows:
            expression_ids.add(row["id"])
            conn.execute("""INSERT INTO lexeme (id,lemma,pos,sense_key,locale,gloss,register)
                            VALUES (?,?,'expression',?,'pt-BR',?,?) ON CONFLICT(id) DO NOTHING""",
                         (row["id"], row["label"], row["id"].removeprefix("cdd-expr-"),
                          row["gloss"], row["register"]))
        film_ids = matched_ids | expression_ids
        bind_collection(conn, "legacy-pt-pt-v1", None, "1", {entry["id"] for entry in entries})
        bind_collection(conn, f"cidade-de-deus-{source_sha}-lexical-v1", source, "lexical-1", film_ids)
    return film_ids


def snapshot(conn):
    sql = {
        "legacy_entry": "SELECT * FROM legacy_entry ORDER BY id",
        "legacy_asset": "SELECT * FROM legacy_asset ORDER BY id",
        "lexeme": "SELECT * FROM lexeme ORDER BY id",
        "membership": "SELECT * FROM membership ORDER BY collection_id,entry_id",
        "token_mapping": "SELECT * FROM token_mapping ORDER BY token_id,entry_id",
    }
    return {key: [tuple(row) for row in conn.execute(query)] for key, query in sql.items()}


def build(conn, bundle, source, draft_ids):
    review = registry.reconcile(conn, source)
    if review["dispositions"].get("unresolved", 0):
        raise ValueError("The lexical source inventory still has unresolved tokens")
    if conn.execute("""SELECT 1 FROM token_mapping m JOIN token t ON t.id=m.token_id
                        WHERE t.disposition!='eligible' OR m.mapping_role!='required' LIMIT 1""").fetchone():
        raise ValueError("Coverage requires eligible tokens and reviewed required mappings")
    aggregate = decisions.pack_aggregates(conn, source, include_expression_stats=False)
    ranked = sorted(aggregate["entries"], key=lambda entry: (-entry["frequency"], entry["id"]))
    rank = {entry["id"]: i for i, entry in enumerate(ranked, 1)}
    legacy, entries, images = registry.read_legacy(bundle)
    registry.migrate_legacy(conn, legacy["source_sha256"], entries, images)
    film_ids = promote(conn, source, review["sha256"], entries, set(rank))
    if draft_ids - film_ids:
        raise ValueError("Text draft includes IDs outside the reviewed film collection")
    durable = snapshot(conn)
    with closing(sqlite3.connect(":memory:")) as trial:
        conn.backup(trial)
        trial.row_factory = sqlite3.Row
        trial.execute("PRAGMA foreign_keys = ON")
        registry.migrate_legacy(trial, legacy["source_sha256"], list(reversed(entries)), list(reversed(images)))
        promote(trial, source, review["sha256"], list(reversed(entries)), set(reversed(list(rank))))
        if snapshot(trial) != durable or trial.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("Legacy semantic round-trip or reordered import changed existing records")
    restored_entries = {row[0]: json.loads(row[4]) for row in durable["legacy_entry"]}
    restored_images = {row[0]: json.loads(row[4]) for row in durable["legacy_asset"]}
    if restored_entries != {entry["id"]: entry for entry in entries} or restored_images != {image["asset_id"]: image for image in images}:
        raise ValueError("Legacy record or asset loss in normalized migration")

    segments = defaultdict(lambda: {"eligible": 0, "tokens_addressed_by_text_draft": 0})
    newly_covered = Counter()
    for group in aggregate["coverage"]:
        members = group["entry_ids"]
        count = group["count"]
        segment = segments[group["segment_ms"]]
        segment["eligible"] += count
        if set(members) <= draft_ids:
            segment["tokens_addressed_by_text_draft"] += count
        newly_covered[max(rank[entry] for entry in members)] += count

    cumulative = 0
    denominator = aggregate["eligible_token_count"]
    for i, entry in enumerate(ranked, 1):
        cumulative += newly_covered[i]
        entry.update(rank=i, cumulative_tokens=cumulative, cumulative_fraction=cumulative / denominator)
    if cumulative != denominator:
        raise ValueError("Cumulative coverage does not match the subtitle denominator")

    expression_rows = conn.execute("""SELECT x.expression_id,count(*) AS matches FROM expression_occurrence x
                              JOIN cue c ON c.id=x.cue_id WHERE c.source_id=? AND x.verdict='accepted'
                              GROUP BY x.expression_id ORDER BY matches DESC,x.expression_id""", (source,)).fetchall()
    expression_total = sum(r["matches"] for r in expression_rows)
    expression_draft = sum(r["matches"] for r in expression_rows if r["expression_id"] in draft_ids)
    note_candidates = conn.execute("""SELECT a.id AS pt_br_id, b.id AS pt_pt_id, a.lemma, a.pos
                                    FROM membership m JOIN lexeme a ON a.id=m.entry_id
                                    JOIN lexeme b ON b.lemma=a.lemma AND b.pos=a.pos AND b.locale='pt-PT'
                                    WHERE m.collection_id=? ORDER BY b.id,a.id""",
                                    (f"cidade-de-deus-{review['sha256']}-lexical-v1",)).fetchall()
    norm_forms, lemma_count = conn.execute("""SELECT count(DISTINCT t.normalized),
                       (SELECT count(DISTINCT l.lemma) FROM lexeme l JOIN membership m ON m.entry_id=l.id
                         WHERE m.collection_id=? AND NOT EXISTS
                           (SELECT 1 FROM expression e WHERE e.id=l.id))
                       FROM token t JOIN cue c ON c.id=t.cue_id WHERE c.source_id=? AND t.disposition='eligible'""",
                       (f"cidade-de-deus-{review['sha256']}-lexical-v1",source)).fetchone()
    return {
        "source_sha256": review["sha256"],
        "edition": review["edition"],
        "dispositions": {**review["dispositions"], "unresolved": 0},
        "normalized_surface_forms": norm_forms,
        "distinct_word_lemmas": lemma_count,
        "film_study_entries": len(film_ids),
        "token_mapping_entry_count": len(ranked),
        "eligible_token_count": denominator,
        "token_coverage_by_rank": ranked,
        "coverage_segments": [{"segment_ms": key, **segment} for key, segment in sorted(segments.items())],
        "expression_coverage": {
            "eligible_matches": expression_total,
            "senses": len(expression_rows),
            "matches_addressed_by_text_draft": expression_draft,
            "counts_by_expression": [dict(row) for row in expression_rows],
        },
        "text_draft": {"entries": len(draft_ids), "tokens_addressed": sum(
            row["tokens_addressed_by_text_draft"] for row in segments.values())},
        "legacy": {**legacy, "preserved_ids": sorted(restored_entries), "same_locale_aliases": [],
                   "cross_locale_review_candidates": [dict(row) for row in note_candidates],
                   "same_id_payload_roundtrip": True, "reordered_import_unchanged": True},
        "media_workload": {"film_entries_to_review_for_media": len(film_ids),
                           "legacy_images_pending_review": legacy["image_statuses"].get("needs_review", 0)},
        "study_days_at_40_new_per_day_without_mastery_data": (len(film_ids) + 39) // 40,
        "method": "Each eligible token is counted once, at the rank of its last required mapped sense. "
                  "Five-minute bins use the cue start time. Expression occurrences have a separate denominator. "
                  "Text draft coverage is the coverage possible if every included sense were mastered.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--source-id", required=True)
    parser.add_argument("--bundle", type=Path, default=LEGACY)
    parser.add_argument("--worksheet", type=Path, default=Path("reports/cidade-de-deus-pilot-worksheet.csv"))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    with args.worksheet.open(newline="", encoding="utf-8") as stream:
        draft_ids = {row["id"] for row in csv.DictReader(stream)}
    if len(draft_ids) != 40:
        parser.error("Expected the existing 40 distinct text-draft IDs")
    with closing(registry.connect(args.db, writable=True)) as conn:
        result = build(conn, args.bundle, args.source_id, draft_ids)
    payload = (json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode()
    args.output.write_bytes(payload)
    print(f"Verified {result['eligible_token_count']} eligible tokens and {result['legacy']['entries']} legacy entries.")
    print(f"Baseline SHA-256 {sha256(payload).hexdigest()}")


if __name__ == "__main__":
    main()
