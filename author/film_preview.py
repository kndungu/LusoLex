"""Export the reviewed film inventory for a private vocabulary preview."""

from argparse import ArgumentParser
from collections import defaultdict
from contextlib import closing
import csv
import json
from pathlib import Path
import unicodedata

from . import decisions, registry


def build(conn, source_id, glossary):
    inventory = decisions.pack_aggregates(conn, source_id)
    if not inventory["coverage"] or any(not row["entry_ids"] for row in inventory["coverage"]):
        raise ValueError("A full-film preview requires reconciled source coverage")
    expressions = {row["id"]: row for row in conn.execute(
        "SELECT id, label, gloss, register FROM expression"
    )}
    forms = defaultdict(set)
    for row in conn.execute("""
        SELECT DISTINCT mapping.entry_id, token.surface
        FROM token_mapping mapping
        JOIN token ON token.id = mapping.token_id
        JOIN cue ON cue.id = token.cue_id
        WHERE cue.source_id = ? AND token.disposition = 'eligible'
    """, (source_id,)):
        forms[row["entry_id"]].add(unicodedata.normalize("NFC", row["surface"]).strip())

    entries = []
    for stats in inventory["entries"]:
        entry_id = stats["id"]
        row = glossary.get(entry_id)
        if entry_id in expressions:
            expression = expressions[entry_id]
            lemma = expression["label"]
            gloss = row["draft_english"] if row else expression["gloss"]
            register = row["draft_register"] if row else expression["register"]
            pos = "expression"
            observed = set()
        elif row:
            lemma, gloss, register, pos = (row[key] for key in ("lemma", "draft_english", "draft_register", "part_of_speech"))
            observed = forms[entry_id]
        else:
            raise ValueError(f"No reviewed source glossary row for {entry_id}")
        if not all(isinstance(value, str) and value.strip() for value in (lemma, gloss, register, pos)):
            raise ValueError(f"Incomplete glossary for {entry_id}")
        entry = {
            **stats, "lemma": lemma, "gloss": gloss, "pos": pos, "locale": inventory["locale"],
            "register": register, "accepted": [], "media": {},
            "forms": sorted(({lemma} | observed) - {""}, key=lambda value: (value.casefold(), value)),
        }
        variants = [part.strip() for part in gloss.split(";") if part.strip()]
        if len(variants) > 1:
            entry["gloss_variants"] = list(dict.fromkeys(variants))
        entries.append(entry)
    if set(glossary) - {entry["id"] for entry in entries}:
        raise ValueError("Reviewed glossary and source revision disagree")
    return {**inventory, "entries": entries}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--source-id", required=True)
    parser.add_argument("--glossary", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    with args.glossary.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    glossary = {row["entry_id"]: row for row in rows}
    if len(glossary) != len(rows):
        parser.error("Duplicate sense IDs in reviewed glossary")
    with closing(registry.connect(args.db)) as conn:
        preview = build(conn, args.source_id, glossary)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(preview, stream, ensure_ascii=False, sort_keys=True)
    print(f"Prepared {len(preview['entries'])} preview entries over {preview['eligible_token_count']} source tokens.")


if __name__ == "__main__":
    main()
