"""Generate private Portuguese lexical proposals and score an independent review sample."""

import argparse
from collections import Counter, defaultdict
from contextlib import closing
import csv
from hashlib import sha256
from itertools import groupby
import json
from pathlib import Path
import re
import unicodedata

from . import registry


SAMPLE_FORMS = {
    "function words": "o a que não de eu e tu um você com ele se uma mas por em ou sem nem",
    "inflected verbs": "vai tem vou era quer tinha pode sei falei falou ficou morreu chegou passava estava somos eram eram trouxe vem volta",
    "colloquial forms": "pra tá tou tô tava mano porra caralho cumpadre suncê moleque maluco rapá otário merda vam'bora valeu",
    "contractions": "do da na no dos das nas nos pro pelo pela dele dela dessa deste nessa desse naquele numa num",
    "proper names": "buscapé zé dadinho bené mané marreco cenoura cabeleira filé tiago",
    "ambiguous forms": "foi fui fomos são cara boca tiro sai deixa amor passa fala olho caixa roda fora",
}


def normalize(text):
    return unicodedata.normalize("NFC", text).casefold()


def source_rows(conn, source_id):
    registry.status(conn, source_id)
    return conn.execute(
        """SELECT token.id, token.normalized, token.start_offset, token.end_offset, token.disposition,
                  cue.id AS cue_id, cue.ordinal AS cue_number, cue.start_ms, cue.private_text
           FROM token JOIN cue ON cue.id = token.cue_id WHERE cue.source_id = ?
           ORDER BY cue.ordinal, token.ordinal""", (source_id,),
    )


def sample(conn, source_id, out, *, salt='', exclude=frozenset()):
    groups = {category: set(forms.split()) for category, forms in SAMPLE_FORMS.items()}
    for category, forms in groups.items():
        others = set().union(*(items for name, items in groups.items() if name != category))
        if forms & others:
            raise ValueError(f"Sampling strata overlap: {forms & others}")
    by_form = defaultdict(list)
    for row in source_rows(conn, source_id):
        if row["disposition"] != "punctuation" and row["id"] not in exclude:
            by_form[row["normalized"]].append(row)

    selected = []
    for category, forms in SAMPLE_FORMS.items():
        # Stable independent draws with broad representation across forms. Take a second
        # or third occurrence only after each available form has one representative.
        ordered = [sorted(by_form[form], key=lambda row: sha256((salt + row["id"]).encode()).digest())
                   for form in dict.fromkeys(forms.split()) if by_form[form]]
        examples = [rows[depth] for depth in range(20) for rows in ordered if len(rows) > depth][:20]
        if len(examples) != 20:
            raise ValueError(f"Insufficient occurrence samples in {category}")
        for row in examples:
            left, right = row["start_offset"], row["end_offset"]
            private = row["private_text"]
            selected.append({
                "token_id": row["id"], "category": category, "form": row["normalized"],
                "context": private[max(0, left-38):left] + "[" + private[left:right] + "]" + private[right:right+38],
            })
    out.write_text(json.dumps({"source_id": source_id, "rows": selected}, indent=2, ensure_ascii=False) + "\n")
    return {"sample_size": len(selected), "strata": dict(Counter(item["category"] for item in selected))}


COLLOQUIAL_LEMMAS = {
    "pra": ("para",),
    "pro": ("para", "o"), "pros": ("para", "o"), "pras": ("para", "o"),
    "tá": ("estar",), "tô": ("estar",), "tou": ("estar",), "tava": ("estar",),
    "tavam": ("estar",), "távamos": ("estar",), "tão": ("estar",),
    "cumpadre": ("compadre",), "cumpadres": ("compadre",), "suncê": ("você",),
    "cê": ("você",), "cês": ("você",), "vam'bora": ("ir", "embora"),
    "vambora": ("ir", "embora"), "valeu": ("valer",),
    "vou": ("ir",), "morreu": ("morrer",), "sai": ("sair",),
}
# Speaker dashes occasionally touch the first word. Preserve source offsets.
SPEAKER_DASH = re.compile(r"(?m)^([ \t]*)[-—–](?=\w)")


def normalize_proposal(form, lemmas, pos, *, colloquial=False):
    # The model can return several component lemmas inside one lemma string.
    normalized = [component for lemma in lemmas for component in lemma.split()]
    if not colloquial:
        return normalized
    if form == "nos" and pos == ["PRON"]:
        return ["nos"]
    if form == "dela" and normalized == ["de", "ela"]:
        return ["de", "ele"]
    # "Tão" can be the degree adverb; keep it when the model identifies that use.
    if form == "tão" and pos not in (["VERB"], ["AUX"]):
        return normalized
    if form in COLLOQUIAL_LEMMAS:
        return list(COLLOQUIAL_LEMMAS[form])
    return normalized


def propose(conn, source_id, staging, inventory, *, colloquial=False, syntax=False):
    import spacy

    pipeline = spacy.load("pt_core_news_sm", disable=["ner"] if syntax else ["parser", "ner"])
    model = f"{pipeline.meta['lang']}_{pipeline.meta['name']}@{pipeline.meta['version']}"
    cue_groups = [(key, list(rows)) for key, rows in groupby(source_rows(conn, source_id), key=lambda row: row["cue_number"])]
    texts = (SPEAKER_DASH.sub(r"\1 ", rows[0]["private_text"]) for _, rows in cue_groups)
    candidates = Counter()
    expressions = Counter()
    forms_by_lemma = defaultdict(Counter)
    first = {}
    unmatched = 0
    proposal_count = 0
    with staging.open("w", encoding="utf-8") as file:
        file.write(json.dumps({"source_id": source_id, "model": model, "normalization": "pt-BR-v1" if colloquial else "component-split", "syntax": syntax}) + "\n")
        for (_, rows), doc in zip(cue_groups, pipeline.pipe(texts, batch_size=48), strict=True):
            model_tokens = [part for part in doc if not part.is_space and not part.is_punct]
            expression_run = []
            cursor = 0
            for row in rows:
                if row["disposition"] not in {"unresolved", "eligible", "proper_name"}:
                    expression_run.clear()
                    continue
                while cursor < len(model_tokens) and model_tokens[cursor].idx + len(model_tokens[cursor].text) <= row["start_offset"]:
                    cursor += 1
                parts = []
                index = cursor
                while index < len(model_tokens) and model_tokens[index].idx < row["end_offset"]:
                    parts.append(model_tokens[index])
                    index += 1
                lemmas = [normalize(part.lemma_ or part.text) for part in parts]
                pos = [part.pos_ or "X" for part in parts]
                morphology = [str(part.morph) for part in parts]
                boundaries_ok = bool(parts) and parts[0].idx >= row["start_offset"] and parts[-1].idx + len(parts[-1].text) <= row["end_offset"]
                if not boundaries_ok:
                    pos, lemmas, morphology = [], [], []
                    unmatched += 1
                if boundaries_ok:
                    lemmas = normalize_proposal(row["normalized"], lemmas, pos, colloquial=colloquial)
                key = (tuple(lemmas), tuple(pos))
                candidates[key] += 1
                forms_by_lemma[key][row["normalized"]] += 1
                first[key] = min(first.get(key, row["start_ms"]), row["start_ms"])
                record = {"token_id": row["id"], "form": row["normalized"], "lemmas": lemmas, "pos": pos,
                          "morphology": morphology, "review_status": "needs_review"}
                if syntax:
                    record["syntax"] = [{
                        "relation": part.dep_,
                        "head_lemma": normalize(part.head.lemma_ or part.head.text),
                        "head_form": normalize(part.head.text),
                        "head_pos": part.head.pos_,
                        "head_offset": part.head.idx,
                        "head_relation": part.head.dep_,
                        "governor_lemma": normalize(part.head.head.lemma_ or part.head.head.text),
                    } for part in parts] if boundaries_ok else []
                file.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
                proposal_count += 1
                expression_run.append(row["normalized"])
                for width in (2, 3):
                    if len(expression_run) >= width:
                        expressions[tuple(expression_run[-width:])] += 1
                expression_run = expression_run[-2:]
    with inventory.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["proposed_lemmas", "proposed_pos", "candidate_occurrences", "first_cue_start_ms",
                         "observed_forms", "status"])
        for key in sorted(candidates, key=lambda group: (-candidates[group], group)):
            # Lists preserve the order of the separate lemmas of contractions.
            writer.writerow([" + ".join(key[0]), " + ".join(key[1]), candidates[key], first[key],
                             " | ".join(sorted(forms_by_lemma[key])), "needs_review"])
    expression_file = staging.with_name("expression-proposals.json")
    expression_file.write_text(json.dumps(
        [{"forms": list(parts), "occurrences": count} for parts, count in sorted(expressions.items(), key=lambda item: (-item[1], item[0])) if count >= 5],
        indent=2, ensure_ascii=False) + "\n")
    if proposal_count != sum(candidates.values()):
        raise ValueError("Proposal counts do not reconcile")
    return {"source_id": source_id, "spacy": spacy.__version__, "model": model,
            "normalization": "pt-BR-v1" if colloquial else "component-split", "syntax": syntax, "token_proposals": proposal_count, "unaligned": unmatched,
            "proposed_lemma_pos_groups": len(candidates),
            "repeated_2_3_word_sequences_minimum_five": sum(count >= 5 for count in expressions.values()),
            "status": "needs_review"}


def evaluate(source_id, gold, predictions, disagreements):
    reference = json.loads(gold.read_text())
    rows = reference["rows"]
    if reference["source_id"] != source_id or not reference["reviewed_by"] or len(rows) < 100:
        raise ValueError("Benchmark requires a reviewed sample of at least 100 items for this source")
    by_id = {}
    with predictions.open() as stream:
        header = json.loads(next(stream))
        if header["source_id"] != source_id:
            raise ValueError("Predictions belong to another source revision")
        for line in stream:
            row = json.loads(line)
            by_id[row["token_id"]] = row
    if len({item["token_id"] for item in rows}) != len(rows):
        raise ValueError("Gold sample includes duplicate occurrences")
    counts = defaultdict(Counter)
    errors = []
    for row in rows:
        prediction = by_id[row["token_id"]]
        expected = [normalize(lemma) for lemma in row["lemmas"]]
        if not expected or prediction["form"] != row["form"]:
            raise ValueError("Gold item has no lemma or refers to a different token")
        category = row["category"]
        correct = prediction["lemmas"] == expected
        baseline = [prediction["form"]] == expected
        for key in (category, "overall"):
            counts[key].update({"total": 1, "model_correct": int(correct), "surface_baseline_correct": int(baseline)})
        if not correct:
            errors.append({"token_id": row["token_id"], "category": category, "form": row["form"],
                           "expected": expected, "prediction": prediction["lemmas"], "pos": prediction["pos"]})
    disagreements.write_text(json.dumps(errors, indent=2, ensure_ascii=False) + "\n")
    total = counts["overall"]
    return {"model": header["model"], "normalization": header.get("normalization", "raw model token output"), "reference_reviewer": reference["reviewed_by"], "source_id": source_id,
            "groups": {key: {**group, "model_accuracy": round(group["model_correct"]/group["total"], 4),
                            "surface_baseline_accuracy": round(group["surface_baseline_correct"]/group["total"], 4)}
                       for key, group in sorted(counts.items())},
            "target_accuracy": 0.95, "passes_target": total["model_correct"]/total["total"] >= 0.95,
            "disagreements": len(errors)}


def read_proposals(source_id, predictions):
    with predictions.open() as stream:
        header = json.loads(next(stream))
        if header["source_id"] != source_id:
            raise ValueError("Predictions belong to another source revision")
        by_id = {}
        for line in stream:
            prediction = json.loads(line)
            by_id[prediction["token_id"]] = prediction
    return by_id


def queue(conn, source_id, predictions, output, limit):
    if not 1 <= limit <= 25:
        raise ValueError("A review queue contains at most 25 occurrences")
    by_id = read_proposals(source_id, predictions)
    rows = [row for row in source_rows(conn, source_id) if row["disposition"] == "unresolved"]
    form_count = Counter(row["normalized"] for row in rows)
    # Highlight forms with multiple model analyses and the most frequent occurrences.
    candidates = defaultdict(set)
    for row in rows:
        prediction = by_id[row["id"]]
        candidates[row["normalized"]].add((tuple(prediction["lemmas"]), tuple(prediction["pos"])))
    grouped = defaultdict(list)
    for row in rows:
        grouped[row["normalized"]].append(row)
    priority = sorted(grouped, key=lambda form: (-form_count[form], -len(candidates[form]), form))
    batch = []
    focus = priority[:min(8, limit)]
    each = (limit + len(focus) - 1) // len(focus) if focus else 0
    selected = []
    for form in focus:
        occurrences = grouped[form]
        size = min(each, len(occurrences))
        selected.append([occurrences[round(index * (len(occurrences) - 1) / max(1, size - 1))]
                         for index in range(size)])
    chosen = [group[index] for index in range(each) for group in selected if index < len(group)]
    for row in chosen[:limit]:
        form = row["normalized"]
        prediction = by_id[row["id"]]
        batch.append({
            "token_id": row["id"], "form": form, "cue_start_ms": row["start_ms"],
            "private_context": row["private_text"], "offsets": [row["start_offset"], row["end_offset"]],
            "remaining_form_occurrences": form_count[form], "model_analyses_for_form": len(candidates[form]),
            "proposed_lemmas": prediction["lemmas"], "proposed_pos": prediction["pos"],
            "status": "needs_contextual_review",
        })
    output.write_text(json.dumps({"source_id": source_id, "rows": batch}, indent=2, ensure_ascii=False) + "\n")
    return {"queued": len(batch), "remaining": len(rows), "distinct_remaining_forms": len(form_count)}


def group_queue(conn, source_id, predictions, output, group_limit):
    """Group review work by the model's lemma/POS proposal; leave decisions to the reviewer."""
    if group_limit is not None and group_limit < 1:
        raise ValueError("Group limit must be positive")
    proposals = read_proposals(source_id, predictions)
    rows = source_rows(conn, source_id)
    mapping = defaultdict(list)
    for row in conn.execute(
        """SELECT m.token_id, m.entry_id FROM token_mapping m JOIN token t ON t.id=m.token_id
           JOIN cue c ON c.id=t.cue_id WHERE c.source_id=? AND m.mapping_role='required'
           ORDER BY m.entry_id""", (source_id,),
    ):
        mapping[row["token_id"]].append(row["entry_id"])

    buckets = defaultdict(list)
    prior = defaultdict(Counter)
    forms = Counter()
    contexts = {}
    for row in rows:
        if row["disposition"] not in {"eligible", "unresolved"}:
            continue
        token_id = row["id"]
        proposal = proposals[token_id]
        if proposal["form"] != row["normalized"]:
            raise ValueError(f"Proposal form differs from source token {token_id}")
        key = (tuple(proposal["lemmas"]), tuple(proposal["pos"]))
        if row["disposition"] == "eligible":
            prior[key][tuple(mapping[token_id])] += 1
            continue
        forms[row["normalized"]] += 1
        cue_id = row["cue_id"]
        contexts[cue_id] = row["private_text"]
        buckets[key].append({
            "token_id": token_id, "cue_id": cue_id, "form": row["normalized"],
            "offsets": [row["start_offset"], row["end_offset"]],
            "syntax": proposal.get("syntax", []),
        })

    ranked = sorted(buckets, key=lambda key: (-len(buckets[key]), key))
    selected = ranked[:group_limit]
    groups = []
    selected_cues = set()
    for key in selected:
        occurrences = buckets[key]
        selected_cues.update(row["cue_id"] for row in occurrences)
        groups.append({
            "proposed_lemmas": key[0], "proposed_pos": key[1],
            "surface_forms": dict(Counter(row["form"] for row in occurrences).most_common()),
            "previous_required_sense_sets": [
                {"entry_ids": entry_ids, "reviewed_occurrences": count}
                for entry_ids, count in sorted(prior[key].items(), key=lambda item: (-item[1], item[0]))
            ],
            "occurrences": occurrences,
        })
    output.write_text(json.dumps({
        "source_id": source_id, "groups": groups,
        "private_cue_text": {key: value for key, value in contexts.items() if key in selected_cues},
    }, ensure_ascii=False, indent=2) + "\n")
    return {
        "remaining_occurrences": sum(forms.values()), "unresolved_surface_forms": len(forms),
        "proposal_groups": len(ranked), "singleton_groups": sum(len(items) == 1 for items in buckets.values()),
        "queued_groups": len(groups), "queued_occurrences": sum(len(buckets[key]) for key in selected),
        "top_25_group_occurrences": sum(len(buckets[key]) for key in ranked[:25]),
        "top_100_group_occurrences": sum(len(buckets[key]) for key in ranked[:100]),
        "occurrences_without_reviewed_sense_sets": sum(len(buckets[key]) for key in ranked if not prior[key]),
    }


def cue_queue(conn, source_id, predictions, output, cue_limit):
    """Stage nearby unresolved occurrences together, preserving exact source offsets."""
    if cue_limit is not None and cue_limit < 1:
        raise ValueError("Cue limit must be positive")
    proposals = read_proposals(source_id, predictions)
    buckets = defaultdict(list)
    cues = {}
    for row in source_rows(conn, source_id):
        cue_number = row["cue_number"]
        cues[cue_number] = (row["cue_id"], row["private_text"])
        if row["disposition"] != "unresolved":
            continue
        token_id = row["id"]
        proposal = proposals[token_id]
        if proposal["form"] != row["normalized"]:
            raise ValueError(f"Proposal form differs from source token {token_id}")
        buckets[cue_number].append({
            "token_id": token_id, "cue_id": row["cue_id"], "form": row["normalized"],
            "offsets": [row["start_offset"], row["end_offset"]],
            "proposed_lemmas": proposal["lemmas"], "proposed_pos": proposal["pos"],
        })

    rank = sorted(buckets, key=lambda number: (-len(buckets[number]), number))
    groups = []
    context = {}
    for number in rank[:cue_limit]:
        neighbors = [neighbor for neighbor in (number - 1, number, number + 1) if neighbor in cues]
        for neighbor in neighbors:
            cue_id, cue_text = cues[neighbor]
            context[cue_id] = cue_text
        groups.append({
            "cue_number": number, "adjacent_cue_ids": [cues[neighbor][0] for neighbor in neighbors if neighbor != number],
            "occurrences": buckets[number],
        })
    output.write_text(json.dumps({
        "source_id": source_id, "groups": groups, "private_cue_text": context,
    }, ensure_ascii=False, indent=2) + "\n")
    return {
        "remaining_occurrences": sum(map(len, buckets.values())),
        "cues_with_unresolved_occurrences": len(rank),
        "queued_cues": len(groups),
        "queued_occurrences": sum(len(group["occurrences"]) for group in groups),
        "occurrences_in_top_25_cues": sum(len(buckets[number]) for number in rank[:25]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--source-id", required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    sample_cli = commands.add_parser("sample")
    sample_cli.add_argument("--output", type=Path, required=True)
    sample_cli.add_argument("--salt", default="")
    sample_cli.add_argument("--exclude", type=Path)
    proposals = commands.add_parser("propose")
    proposals.add_argument("--staging", type=Path, required=True)
    proposals.add_argument("--inventory", type=Path, required=True)
    proposals.add_argument("--colloquial", action="store_true")
    proposals.add_argument("--syntax", action="store_true", help="Include local dependency-parser proposals for contextual review")
    benchmark = commands.add_parser("benchmark")
    for option in ("gold", "predictions", "disagreements"):
        benchmark.add_argument(f"--{option}", type=Path, required=True)
    review = commands.add_parser("queue")
    review.add_argument("--predictions", type=Path, required=True)
    review.add_argument("--output", type=Path, required=True)
    review.add_argument("--limit", type=int, default=25)
    grouped = commands.add_parser("group-queue", help="Stage unresolved occurrences together by proposed lemma and POS")
    grouped.add_argument("--predictions", type=Path, required=True)
    grouped.add_argument("--output", type=Path, required=True)
    grouped.add_argument("--group-limit", type=int)
    by_cue = commands.add_parser("cue-queue", help="Stage unresolved tokens with their cue and adjacent dialogue")
    by_cue.add_argument("--predictions", type=Path, required=True)
    by_cue.add_argument("--output", type=Path, required=True)
    by_cue.add_argument("--cue-limit", type=int)
    args = parser.parse_args()
    if args.command == "benchmark":
        data = evaluate(args.source_id, args.gold, args.predictions, args.disagreements)
    else:
        with closing(registry.connect(args.db)) as conn:
            if args.command == "sample":
                excluded = (frozenset(row["token_id"] for row in json.loads(args.exclude.read_text())["rows"])
                            if args.exclude else frozenset())
                data = sample(conn, args.source_id, args.output, salt=args.salt, exclude=excluded)
            elif args.command == "queue":
                data = queue(conn, args.source_id, args.predictions, args.output, args.limit)
            elif args.command == "group-queue":
                data = group_queue(conn, args.source_id, args.predictions, args.output, args.group_limit)
            elif args.command == "cue-queue":
                data = cue_queue(conn, args.source_id, args.predictions, args.output, args.cue_limit)
            else:
                data = propose(conn, args.source_id, args.staging, args.inventory, colloquial=args.colloquial, syntax=args.syntax)
    print(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
