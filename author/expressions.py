"""Find fixed Portuguese constructions without altering ordinary token coverage."""

from argparse import ArgumentParser
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timezone
from itertools import groupby
import json
from pathlib import Path
import sqlite3

from . import registry
from .decisions import IDENTIFIER, canonical, required_text
from .subtitles import fingerprint


def catalog_index(catalog):
    if not isinstance(catalog, list) or not 1 <= len(catalog) <= 500:
        raise ValueError("An expression catalog must contain 1–500 definitions")
    index = {}
    for entry in catalog:
        if not isinstance(entry, dict) or set(entry) != {"id", "label", "gloss", "register", "evidence", "patterns"}:
            raise ValueError("An expression needs id, label, gloss, register, evidence, and patterns")
        entry = {**entry, **{key: required_text(entry[key], key) for key in ("id", "label", "gloss", "register", "evidence")}}
        if not IDENTIFIER.fullmatch(entry["id"]) or entry["id"] in index:
            raise ValueError("Duplicate or invalid expression ID")
        variants = entry["patterns"]
        if not isinstance(variants, list) or not 1 <= len(variants) <= 50:
            raise ValueError("An expression needs 1–50 patterns")
        for pattern in variants:
            if not isinstance(pattern, list) or not 1 <= len(pattern) <= 8:
                raise ValueError("A pattern needs 1–8 consecutive token positions")
            for slot in pattern:
                if not isinstance(slot, list) or not 1 <= len(slot) <= 50:
                    raise ValueError("Each position needs 1–50 exact surface forms")
                for form in slot:
                    if not isinstance(form, str) or not form or form != form.casefold() or any(ch.isspace() for ch in form):
                        raise ValueError("Pattern forms must be lowercase exact tokens")
        index[entry["id"]] = entry
    return index


def discover(conn, source_id, catalog):
    registry.status(conn, source_id)
    expressions = catalog_index(catalog)
    starts = defaultdict(list)
    for entry in expressions.values():
        for pattern in entry["patterns"]:
            for form in set(pattern[0]):
                starts[form].append((entry["id"], pattern))

    token_rows = conn.execute("""SELECT token.id, token.normalized, token.start_offset, token.end_offset,
                                          cue.id AS cue_id, cue.ordinal, cue.start_ms, cue.private_text
                                   FROM token JOIN cue ON cue.id = token.cue_id
                                   WHERE cue.source_id=? ORDER BY cue.ordinal, token.ordinal""", (source_id,))
    previous = {(row["expression_id"], row["first_token_id"], row["last_token_id"]): row["verdict"]
                for row in conn.execute("""SELECT expression_occurrence.* FROM expression_occurrence
                                          JOIN cue ON cue.id = expression_occurrence.cue_id WHERE cue.source_id=?""", (source_id,))}
    found = {}
    for _, group in groupby(token_rows, key=lambda row: row["cue_id"]):
        rows = list(group)
        for offset, row in enumerate(rows):
            for expression_id, pattern in starts[row["normalized"]]:
                window = rows[offset:offset+len(pattern)]
                if len(window) != len(pattern) or any(t["normalized"] not in slot for t, slot in zip(window, pattern)):
                    continue
                last = window[-1]
                identity = (expression_id, row["id"], last["id"])
                found[identity] = {
                    "expression_id": expression_id, "cue_id": row["cue_id"], "cue_ordinal": row["ordinal"],
                    "first_token_id": row["id"], "last_token_id": last["id"], "cue_start_ms": row["start_ms"],
                    "offsets": [row["start_offset"], last["end_offset"]], "private_context": row["private_text"],
                    "status": previous.get(identity, "needs_review"),
                }
    return expressions, found


def apply_review(conn, catalog, batch):
    if not isinstance(batch, dict) or set(batch) != {"source_id", "batch_id", "reviewer", "decisions"}:
        raise ValueError("Provide source_id, batch_id, reviewer, and decisions")
    source_id = required_text(batch["source_id"], "Source ID")
    batch_id = required_text(batch["batch_id"], "Batch ID")
    reviewer = required_text(batch["reviewer"], "Reviewer")
    if not IDENTIFIER.fullmatch(batch_id):
        raise ValueError("Invalid batch ID")
    decisions = batch["decisions"]
    if not isinstance(decisions, list) or not 1 <= len(decisions) <= 25:
        raise ValueError("Each review batch must contain 1–25 expression decisions")
    indexed = catalog_index(catalog)
    used = set()
    for item in decisions:
        if not isinstance(item, dict):
            raise ValueError("A decision must be an object")
        expression_id = required_text(item.get("expression_id"), "Expression ID")
        if expression_id not in indexed:
            raise ValueError("Decision refers to an unknown expression")
        used.add(expression_id)
    definitions_for_batch = [indexed[key] for key in sorted(used)]
    digest = fingerprint(canonical({"batch": batch, "definitions": definitions_for_batch}))
    with registry.write_transaction(conn):
        prior = conn.execute("SELECT input_sha256 FROM expression_review_batch WHERE id=?", (batch_id,)).fetchone()
        if prior:
            if prior["input_sha256"] != digest:
                raise ValueError("Existing expression batch ID is bound to different content")
            return {"batch_id": batch_id, "inserted": False, "decisions": len(decisions), "sha256": digest}
        definitions, matches = discover(conn, source_id, catalog)
        seen = set()
        for item in decisions:
            if not isinstance(item, dict) or set(item) != {"expression_id", "first_token_id", "last_token_id", "verdict", "note"}:
                raise ValueError("Each decision needs exact occurrence IDs, a verdict, and a note")
            keys = ("expression_id", "first_token_id", "last_token_id")
            identity = tuple(required_text(item[key], key) for key in keys)
            match = matches.get(identity)
            if identity in seen or match is None or match["status"] != "needs_review":
                raise ValueError("This occurrence is duplicated, already reviewed, or not a match for the source and pattern")
            seen.add(identity)
            verdict = required_text(item["verdict"], "Verdict")
            if verdict not in {"accepted", "rejected"}:
                raise ValueError("Use accepted or rejected")
            note = required_text(item["note"], "Review note")
            entry = definitions[identity[0]]
            values = (entry["id"], entry["label"], entry["gloss"], entry["register"], entry["evidence"], canonical(entry).decode())
            existing = conn.execute("SELECT * FROM expression WHERE id=?", (entry["id"],)).fetchone()
            if existing is not None and tuple(existing) != values:
                raise ValueError("Expression definition changed under an existing ID")
            conn.execute("INSERT INTO expression VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", values)
            conn.execute("INSERT INTO expression_occurrence VALUES (?,?,?,?,?,?)",
                         (entry["id"], match["cue_id"], identity[1], identity[2], verdict, note))
        conn.execute("INSERT INTO expression_review_batch VALUES (?,?,?,?,?)",
                     (batch_id, source_id, digest, reviewer, datetime.now(timezone.utc).isoformat()))
    return {"batch_id": batch_id, "inserted": True, "decisions": len(decisions), "sha256": digest}


def summarize(expressions, found):
    totals = defaultdict(Counter)
    for match in found.values():
        totals[match["expression_id"]][match["status"]] += 1
    return [{"id": key, "expression": entry["label"], "english": entry["gloss"], "register": entry["register"],
             "evidence": entry["evidence"], **{status: totals[key][status] for status in ("accepted", "rejected", "needs_review")}}
            for key, entry in sorted(expressions.items())]


def queue_fixed_components(conn, source_id, expression_ids, batch_prefix, output):
    """Propose word mappings from approved, explicitly selected fixed expressions."""
    registry.status(conn, source_id)
    if not IDENTIFIER.fullmatch(batch_prefix) or len(batch_prefix) > 85:
        raise ValueError("Invalid batch prefix")
    if len(set(expression_ids)) != len(expression_ids):
        raise ValueError("Duplicate expression IDs")
    placeholders = ",".join("?" for _ in expression_ids)
    stored = conn.execute(f"""SELECT id FROM expression WHERE id IN ({placeholders})""", expression_ids).fetchall()
    if len(stored) != len(expression_ids):
        raise ValueError("At least one expression has no reviewed definition")
    rows = conn.execute(f"""SELECT match.expression_id, expression.label, match.cue_id, first.ordinal, last.ordinal
               FROM expression_occurrence AS match
               JOIN expression ON expression.id=match.expression_id
               JOIN cue ON cue.id=match.cue_id JOIN token AS first ON first.id=match.first_token_id
               JOIN token AS last ON last.id=match.last_token_id
               WHERE cue.source_id=? AND match.verdict='accepted' AND match.expression_id IN ({placeholders})
               ORDER BY cue.ordinal, first.ordinal, match.expression_id""", (source_id, *expression_ids))
    decisions = {}
    counts = Counter()
    for expr, label, cue_id, start, end in rows:
        accepted = conn.execute("""SELECT id FROM token WHERE cue_id=? AND ordinal BETWEEN ? AND ?
                                   AND disposition='unresolved' ORDER BY ordinal""", (cue_id, start, end))
        for (token_id,) in accepted:
            mapping = {"id": expr, "lemma": label.casefold(), "pos": "expression",
                       "sense_key": expr.removeprefix("cdd-expr-"), "locale": "pt-BR"}
            previous = decisions.get(token_id)
            if previous is not None:
                if previous["senses"] != [mapping]:
                    raise ValueError("Overlapping accepted expressions need explicit token-level adjudication")
                continue
            decisions[token_id] = {"token_id": token_id, "disposition": "eligible",
                                   "note": f"Fixed expression sense supported by reviewed occurrence of {expr}.",
                                   "senses": [mapping]}
            counts[expr] += 1
    selected = list(decisions.values())
    output.mkdir(parents=True, exist_ok=True)
    for offset in range(0, len(selected), 25):
        key = f"{batch_prefix}-{offset // 25 + 1:03d}"
        path = output / f"{key}.json"
        data = {"source_id": source_id, "batch_id": key,
                "reviewer": "Codex contextual annotation from explicitly selected fixed-expression occurrences",
                "decisions": selected[offset:offset+25]}
        serialized = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        if path.exists() and path.read_text() != serialized:
            raise ValueError("Choose a fresh batch prefix for changed token membership")
        if not path.exists():
            path.write_text(serialized)
    return {"draft_token_decisions": len(selected), "by_expression": dict(sorted(counts.items())),
            "batches": (len(selected)+24)//25}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--catalog", type=Path, required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    find = commands.add_parser("discover")
    find.add_argument("--source-id", required=True)
    find.add_argument("--private-output", type=Path)
    review = commands.add_parser("review")
    review.add_argument("batch", type=Path)
    review.add_argument("--apply", action="store_true")
    queue = commands.add_parser("queue-fixed-components")
    queue.add_argument("--source-id", required=True)
    queue.add_argument("--expression", action="append", required=True)
    queue.add_argument("--batch-prefix", required=True)
    queue.add_argument("--private-output", type=Path, required=True)
    args = parser.parse_args()
    catalog = json.loads(args.catalog.read_text())
    if args.command == "review":
        batch = json.loads(args.batch.read_text())
        if args.apply:
            with closing(registry.connect(args.db, writable=True)) as conn:
                report = apply_review(conn, catalog, batch)
        else:
            with closing(registry.connect(args.db)) as original, closing(sqlite3.connect(":memory:")) as conn:
                original.backup(conn)
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA foreign_keys = ON")
                report = {**apply_review(conn, catalog, batch), "dry_run": True}
    elif args.command == "queue-fixed-components":
        with closing(registry.connect(args.db)) as conn:
            report = queue_fixed_components(conn, args.source_id, args.expression, args.batch_prefix, args.private_output)
    else:
        with closing(registry.connect(args.db)) as conn:
            expressions, matches = discover(conn, args.source_id, catalog)
            if args.private_output:
                args.private_output.write_text(json.dumps(list(matches.values()), indent=2, ensure_ascii=False) + "\n")
            report = {"source_id": args.source_id, "expressions": summarize(expressions, matches)}
    print(json.dumps(report, indent=2, ensure_ascii=False, sort_keys=True))


if __name__ == "__main__":
    main()
