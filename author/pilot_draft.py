"""Export an explicitly provisional pilot worksheet from reviewed registry results."""

from argparse import ArgumentParser
from collections import Counter
from contextlib import closing
import csv
import json
from pathlib import Path
import re
import sqlite3

from . import registry
from .linguistic import normalize


def sentence_key(text):
    return " ".join(re.findall(r"[^\W_]+", normalize(text)))


def load_draft(conn: sqlite3.Connection, source_id, draft):
    registry.status(conn, source_id)
    with draft.open(encoding="utf-8", newline="") as stream:
        entries = list(csv.DictReader(stream, delimiter="\t"))
    if len(entries) != 40 or len({entry["id"] for entry in entries}) != 40:
        raise ValueError("A draft needs exactly 40 distinct items")
    known_fields = {"id", "target", "english", "register", "example", "translation", "pt_pt_note"}
    work = []
    dialogue = [f" {sentence_key(row[0])} " for row in conn.execute(
        "SELECT private_text FROM cue WHERE source_id=? ORDER BY ordinal", (source_id,),
    )]
    for entry in entries:
        if set(entry) != known_fields or any(not entry[key] for key in known_fields - {"pt_pt_note"}):
            raise ValueError("Draft row is missing content")
        example = sentence_key(entry["example"])
        if any(f" {example} " in text for text in dialogue):
            raise ValueError("An example duplicates a subtitle passage")
        if f" {sentence_key(entry['target'])} " not in f" {example} ":
            raise ValueError("The study target must appear in its original example")
        expression = entry["id"].startswith("cdd-expr-")
        if expression:
            count, first = conn.execute("""SELECT count(*), min(cue.start_ms)
                                            FROM expression_occurrence JOIN cue ON cue.id=cue_id
                                            WHERE expression_id=? AND source_id=? AND verdict='accepted'""",
                                        (entry["id"], source_id)).fetchone()
            pos = "expression"
            forms = [entry["target"].casefold()]
        else:
            count, first, pos = conn.execute("""SELECT count(DISTINCT token.id), min(cue.start_ms), lexeme.pos
                                      FROM token_mapping JOIN lexeme ON lexeme.id=entry_id
                                      JOIN token ON token.id=token_id JOIN cue ON cue.id=token.cue_id
                                      WHERE entry_id=? AND source_id=? AND disposition='eligible'""",
                                      (entry["id"], source_id)).fetchone()
            forms = [row[0] for row in conn.execute("""SELECT DISTINCT token.normalized FROM token_mapping
                         JOIN token ON token.id=token_id JOIN cue ON cue.id=token.cue_id
                         WHERE entry_id=? AND source_id=? AND disposition='eligible' ORDER BY token.normalized""",
                         (entry["id"], source_id))]
        if not count:
            raise ValueError("Every draft item needs reviewed source evidence")
        work.append({**entry, "kind": "expression" if expression else "word sense", "pos": pos,
                     "observed_forms": forms, "reviewed_occurrences_only": count, "first_reviewed_ms": first,
                     "pronunciation_status": "pending", "media_status": "pending"})
    return work


CHOICE_GROUPS = (
    ("dinheiro", "policia", "favela", "fotografo", "ano", "praia"),
    ("eu", "ele", "ela", "eles", "nos-subject", "voces"),
    ("hoje", "nunca", "sempre", "aqui"),
    ("a-gente", "por-causa-de", "ter-que", "de-olho", "ir-embora", "dar-um-jeito"),
)


def make_spec(source, work, created_at):
    ids = {row["id"] for row in work}
    choices = {}
    for group in CHOICE_GROUPS:
        presented = []
        for short in group:
            ids_for_label = {f"cdd-br-{short}", f"cdd-expr-{short}"} & ids
            presented.extend(sorted(ids_for_label))
        for index, key in enumerate(presented):
            available = presented[index+1:] + presented[:index]
            choices[key] = available[:3]
    entries = []
    for row in work:
        entry_id = row["id"]
        primary = row["english"]
        variants = [clause.strip() for clause in primary.split(";") if clause.strip()]
        for clause in variants[:]:
            if " (" in clause:
                variants.append(clause.split(" (")[0])
        entry = {
            "id": entry_id, "lemma": row["target"].casefold(), "gloss": primary, "gloss_variants": sorted(set(variants)),
            "pos": row["pos"], "locale": "pt-BR", "register": row["register"], "forms": row["observed_forms"],
            "accepted": [row["target"].casefold()], "frequency": row["reviewed_occurrences_only"],
            "first_ms": row["first_reviewed_ms"], "media": {},
            "example": {"sentence": row["example"], "translation": row["translation"], "answer": row["target"]},
        }
        if row["pt_pt_note"]:
            entry["usage_note"] = row["pt_pt_note"]
        if entry_id in choices:
            entry["distractors"] = choices[entry_id]
        entries.append(entry)
    return {
        "manifest": {
            "pack_id": "cidade-de-deus-2002", "title": "Cidade de Deus (text draft)", "version": "0.1.0",
            "schema_version": "1.0.0", "app_compatibility": "lusolex-pwa/1", "status": "draft",
            "source_sha256": source["sha256"], "edition": source["edition"], "locale": "pt-BR",
            "rights": "Original learning examples and derived private-use study metadata. No subtitle dialogue or media.",
            "created_at": created_at, "entry_count": len(entries), "eligible_token_count": 0,
        },
        "entries": entries,
    }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--source-id", required=True)
    parser.add_argument("--draft", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--spec", type=Path, help="Optional text-only app draft specification")
    parser.add_argument("--created-at", help="UTC ISO timestamp when creating a draft specification")
    args = parser.parse_args()
    if args.spec and not args.created_at:
        parser.error("--spec needs --created-at")
    with closing(registry.connect(args.db)) as conn:
        work = load_draft(conn, args.source_id, args.draft)
        source = registry.status(conn, args.source_id)
    if args.spec:
        args.spec.write_text(json.dumps(make_spec(source, work, args.created_at), indent=2, ensure_ascii=False) + "\n")
    output = args.output.with_suffix(".tmp")
    with output.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(work[0]))
        writer.writeheader()
        writer.writerows({**row, "observed_forms": " | ".join(row["observed_forms"])} for row in work)
    output.replace(args.output)
    print(json.dumps({"items": len(work), "by_kind": dict(Counter(item["kind"] for item in work)),
                      "pronunciation_pending": len(work), "media_pending": len(work),
                      "status": "provisional_worksheet"}, indent=2))


if __name__ == "__main__":
    main()
