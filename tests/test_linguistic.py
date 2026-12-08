from contextlib import closing
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from author import registry, subtitles
from author.linguistic import SPEAKER_DASH, cue_queue, group_queue, normalize_proposal, source_rows


class LinguisticNormalizationTests(unittest.TestCase):
    def test_speaking_dash_keeps_private_offsets(self):
        original = "Tudo bem?\n-Muita gente.\n  —Tudo certo."
        model_input = SPEAKER_DASH.sub(r"\1 ", original)
        self.assertEqual(len(model_input), len(original))
        self.assertEqual(model_input.index("Muita"), original.index("Muita"))
        self.assertEqual(model_input, "Tudo bem?\n Muita gente.\n   Tudo certo.")

    def test_model_contraction_representation_and_clitics(self):
        self.assertEqual(normalize_proposal("dos", ["de o"], ["ADP"]), ["de", "o"])
        self.assertEqual(normalize_proposal("nos", ["em o"], ["PRON"], colloquial=True), ["nos"])
        self.assertEqual(normalize_proposal("nos", ["em o"], ["ADP"], colloquial=True), ["em", "o"])

    def test_ambiguous_colloquial_normalization_preserves_adverb(self):
        self.assertEqual(normalize_proposal("tão", ["tão"], ["ADV"], colloquial=True), ["tão"])
        self.assertEqual(normalize_proposal("tão", ["tar"], ["AUX"], colloquial=True), ["estar"])

    def test_group_queue_keeps_contraction_members_and_private_context(self):
        raw = b"1\n00:00:01,000 --> 00:00:02,000\nDo jardim da casa.\n"
        info, cues = subtitles.audit(raw, encoding="utf-8-sig")
        with TemporaryDirectory() as directory:
            path = Path(directory)
            with closing(registry.connect(path / "registry.sqlite", writable=True)) as conn:
                source = registry.import_source(conn, raw, info, cues, edition="fixture",
                                                origin="original", rights="original fixture")["source_id"]
                rows = [row for row in source_rows(conn, source) if row["disposition"] == "unresolved"]
                predictions = [{"source_id": source}]
                for row in rows:
                    form = row["normalized"]
                    is_contraction = form in {"do", "da"}
                    predictions.append({
                        "token_id": row["id"], "form": form,
                        "lemmas": ["de", "o"] if is_contraction else [form],
                        "pos": ["ADP"] if is_contraction else ["NOUN"],
                    })
                staging = path / "predictions.jsonl"
                staging.write_text("\n".join(map(json.dumps, predictions)) + "\n")
                output = path / "queue.json"
                summary = group_queue(conn, source, staging, output, 1)
                self.assertEqual(summary["remaining_occurrences"], 4)
                self.assertEqual(summary["queued_occurrences"], 2)
                self.assertEqual(registry.status(conn, source)["dispositions"]["unresolved"], 4)
                queue = json.loads(output.read_text())
                self.assertEqual(queue["groups"][0]["surface_forms"], {"do": 1, "da": 1})
                self.assertEqual(len(queue["private_cue_text"]), 1)

    def test_cue_queue_prioritizes_dense_cues_and_preserves_neighbors(self):
        raw = (b"1\n00:00:01,000 --> 00:00:02,000\nSim.\n\n"
               b"2\n00:00:02,000 --> 00:00:03,000\nEle voltou hoje.\n\n"
               b"3\n00:00:03,000 --> 00:00:04,000\nFoi cedo.\n")
        info, cues = subtitles.audit(raw, encoding="utf-8-sig")
        with TemporaryDirectory() as directory:
            path = Path(directory)
            with closing(registry.connect(path / "registry.sqlite", writable=True)) as conn:
                source = registry.import_source(conn, raw, info, cues, edition="fixture",
                                                origin="original", rights="original fixture")["source_id"]
                rows = [row for row in source_rows(conn, source) if row["disposition"] == "unresolved"]
                predictions = [{"source_id": source}] + [
                    {"token_id": row["id"], "form": row["normalized"], "lemmas": [row["normalized"]], "pos": ["X"]}
                    for row in rows
                ]
                staging = path / "predictions.jsonl"
                staging.write_text("\n".join(map(json.dumps, predictions)) + "\n")
                output = path / "queue.json"
                summary = cue_queue(conn, source, staging, output, 1)
                self.assertEqual(summary["remaining_occurrences"], 6)
                self.assertEqual(summary["queued_occurrences"], 3)
                self.assertEqual(registry.status(conn, source)["dispositions"]["unresolved"], 6)
                queue = json.loads(output.read_text())
                group = queue["groups"][0]
                self.assertEqual(group["cue_number"], 2)
                self.assertEqual([queue["private_cue_text"][cue] for cue in group["adjacent_cue_ids"]],
                                 ["Sim.", "Foi cedo."])
                self.assertEqual([row["offsets"] for row in group["occurrences"]], [[0, 3], [4, 10], [11, 15]])
