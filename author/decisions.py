"""Apply bounded human-reviewed token decisions and calculate private-source aggregates."""

from collections import Counter
import json
import re
import unicodedata
from datetime import datetime, timezone

from . import registry
from .subtitles import fingerprint


IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\Z")
DISPOSITIONS = {"unresolved", "eligible", "proper_name", "non_speech", "other_excluded", "punctuation"}


def canonical(value) -> bytes:
    def nfc(data):
        if isinstance(data, str):
            return unicodedata.normalize("NFC", data)
        if isinstance(data, list):
            return [nfc(item) for item in data]
        if isinstance(data, dict):
            return {key: nfc(item) for key, item in data.items()}
        return data

    return json.dumps(nfc(value), ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def required_text(value, label) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > 400:
        raise ValueError(f"{label} requires a short, nonempty string")
    return unicodedata.normalize("NFC", value.strip())


def validate_batch(conn, batch) -> tuple[str, str, str, list]:
    if not isinstance(batch, dict) or set(batch) != {"source_id", "batch_id", "reviewer", "decisions"}:
        raise ValueError("Provide source_id, batch_id, reviewer, and decisions")
    source_id = required_text(batch["source_id"], "Source ID")
    batch_id = required_text(batch["batch_id"], "Batch ID")
    if not IDENTIFIER.fullmatch(batch_id):
        raise ValueError("Invalid batch ID")
    reviewer = required_text(batch["reviewer"], "Reviewer")
    registry.status(conn, source_id)
    records = batch["decisions"]
    if not isinstance(records, list) or not 1 <= len(records) <= 25:
        raise ValueError("Each batch must contain 1–25 token decisions")
    decisions = []
    decided = set()
    for decision in records:
        if not isinstance(decision, dict) or set(decision) != {"token_id", "disposition", "note", "senses"}:
            raise ValueError("Each decision needs token_id, disposition, note, and senses")
        token_id = required_text(decision["token_id"], "Token ID")
        disposition = required_text(decision["disposition"], "Disposition")
        note = required_text(decision["note"], "Review note")
        senses = decision["senses"]
        if token_id in decided or not isinstance(senses, list) or len(senses) > 40 or disposition not in DISPOSITIONS:
            raise ValueError("Duplicate token or unsupported disposition or senses")
        if bool(senses) != (disposition == "eligible"):
            raise ValueError("Provide senses exactly when disposition is eligible")
        if not conn.execute("""SELECT 1 FROM token JOIN cue ON cue.id = token.cue_id
                               WHERE token.id = ? AND cue.source_id = ?""", (token_id, source_id)).fetchone():
            raise ValueError("Token does not belong to this source revision")
        decided.add(token_id)
        clean_senses = []
        sense_ids = set()
        for sense in senses:
            fields = ("id", "lemma", "pos", "sense_key", "locale")
            if not isinstance(sense, dict) or set(sense) != set(fields):
                raise ValueError("A sense needs id, lemma, pos, sense_key, and locale")
            row = tuple(required_text(sense[field], field) for field in fields)
            if not IDENTIFIER.fullmatch(row[0]) or row[0] in sense_ids or row[-1] != "pt-BR":
                raise ValueError("Use unique PT-BR source sense IDs")
            sense_ids.add(row[0])
            clean_senses.append(row)
        decisions.append((token_id, disposition, note, clean_senses))
    return source_id, batch_id, reviewer, decisions


def adjudicate(conn, batch, *, apply: bool) -> dict:
    conn.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
    try:
        source_id, batch_id, reviewer, decisions = validate_batch(conn, batch)
        signed = canonical(batch)
        checksum = fingerprint(signed)
        existing = conn.execute("SELECT input_sha256 FROM adjudication WHERE batch_id = ?", (batch_id,)).fetchone()
        if existing and existing[0] != checksum:
            raise ValueError("This batch ID is already bound to different content")
        if not existing:
            for token_id, disposition, _, senses in decisions:
                for sense in senses:
                    previous = conn.execute("SELECT id, lemma, pos, sense_key, locale FROM lexeme WHERE id = ?",
                                            (sense[0],)).fetchone()
                    if previous is not None and tuple(previous) != sense:
                        raise ValueError(f"Sense {sense[0]} already has a different identity")
                    conn.execute(
                        "INSERT INTO lexeme (id,lemma,pos,sense_key,locale) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
                        sense,
                    )
                conn.execute("DELETE FROM token_mapping WHERE token_id = ?", (token_id,))
                conn.execute("UPDATE token SET disposition = ? WHERE id = ?", (disposition, token_id))
                conn.executemany("INSERT INTO token_mapping VALUES (?,?,'required')",
                                 [(token_id, sense[0]) for sense in senses])
            conn.execute("INSERT INTO adjudication VALUES (?,?,?,?,?,?)",
                         (batch_id, source_id, checksum, reviewer, datetime.now(timezone.utc).isoformat(), signed.decode()))
        result = {"applied": apply, "batch_id": batch_id, "input_sha256": checksum,
                  "previously_applied": bool(existing), "decisions": len(decisions)}
        if apply:
            conn.commit()
        else:
            conn.rollback()
        return result
    except BaseException:
        conn.rollback()
        raise


def pack_aggregates(conn, source_id: str, include: set[str] | None = None, *,
                    include_expression_stats: bool = True) -> dict:
    registry.reconcile(conn, source_id)
    summary = registry.status(conn, source_id)
    data = conn.execute("""SELECT token.id, token.disposition, cue.start_ms, token_mapping.entry_id
                           FROM token JOIN cue ON cue.id = token.cue_id
                           LEFT JOIN token_mapping ON token_mapping.token_id = token.id
                           WHERE cue.source_id = ? AND token.disposition IN ('eligible','unresolved')
                           ORDER BY token.id, token_mapping.entry_id""", (source_id,))
    from itertools import groupby

    groups = Counter()
    count = Counter()
    first = {}
    for _, values in groupby(data, key=lambda row: row["id"]):
        rows = list(values)
        start_ms = rows[0]["start_ms"]
        members = tuple(row["entry_id"] for row in rows if row["entry_id"])
        if bool(members) != (rows[0]["disposition"] == "eligible"):
            raise ValueError("Token dispositions and required mappings disagree")
        for member in members:
            count[member] += 1
            first[member] = min(first.get(member, start_ms), start_ms)
        in_scope = members if include is None or all(member in include for member in members) else ()
        groups[(start_ms // 300_000 * 300_000, in_scope)] += 1
    # Expression occurrences can overlap token mappings or have none of their own.
    expressions = {
        row["expression_id"]: (row["frequency"], row["first_ms"])
        for row in conn.execute(
            """SELECT x.expression_id, count(*) AS frequency, min(c.start_ms) AS first_ms
               FROM expression_occurrence x JOIN cue c ON c.id = x.cue_id
               WHERE c.source_id = ? AND x.verdict = 'accepted' GROUP BY x.expression_id""", (source_id,),
        )
    } if include_expression_stats else {}
    known = count.keys() | expressions.keys()
    if include is not None and not include <= known:
        raise ValueError("Pilot selection contains a sense with no resolved source occurrences")
    eligible = sum(groups.values())
    if eligible != summary["eligible_including_unresolved"]:
        raise ValueError("Pack aggregate denominator does not match the source inventory")
    entries = []
    for entry in sorted(known if include is None else include):
        if entry in expressions:
            frequency, earliest = expressions[entry]
            entries.append({"id": entry, "frequency": frequency, "first_ms": earliest,
                            "token_frequency": count[entry]})
        else:
            entries.append({"id": entry, "frequency": count[entry], "first_ms": first[entry]})
    return {
        "source_sha256": summary["sha256"],
        "edition": summary["edition"],
        "locale": summary["locale"],
        "eligible_token_count": eligible,
        "entries": entries,
        "coverage": [{"segment_ms": segment, "count": amount, "entry_ids": list(members)}
                     for (segment, members), amount in sorted(groups.items())],
    }
