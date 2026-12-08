from contextlib import closing
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from author import decisions, expressions, registry, subtitles


class ExpressionReviewTests(unittest.TestCase):
    def test_exact_spans_overlap_and_review_does_not_change_word_counts(self):
        raw = ("1\n00:00:01,000 --> 00:00:02,000\nEla saiu por causa da chuva.\n\n"
               "2\n00:00:02,000 --> 00:00:03,000\nNunca vi por causa! Da chuva?\n").encode()
        info, parsed = subtitles.audit(raw, encoding="utf-8-sig")
        catalog = [
            {"id": "por-causa-de", "label": "por causa de", "gloss": "because of", "register": "neutral",
             "evidence": "fixture", "patterns": [[["por"], ["causa"], ["de", "da"]],
                                                  [["por"], ["causa"], ["da"]]]},
            {"id": "causa-da", "label": "causa da", "gloss": "cause of", "register": "neutral",
             "evidence": "fixture", "patterns": [[["causa"], ["da"]]]},
        ]
        with TemporaryDirectory() as directory:
            with closing(registry.connect(Path(directory) / "registry.sqlite", writable=True)) as conn:
                source = registry.import_source(conn, raw, info, parsed, edition="fixture",
                                                origin="original", rights="original fixture")["source_id"]
                before = registry.status(conn, source)
                _, matches = expressions.discover(conn, source, catalog)
                self.assertEqual(len(matches), 2)
                first = next(item for item in matches.values() if item["expression_id"] == "por-causa-de")
                self.assertEqual(first["cue_ordinal"], 1)
                one = {key: first[key] for key in ("expression_id", "first_token_id", "last_token_id")}
                note = {**one, "verdict": "accepted", "note": "Fixture causal phrase"}
                batch = {"source_id": source, "batch_id": "original-fixture", "reviewer": "test", "decisions": [note]}
                self.assertTrue(expressions.apply_review(conn, catalog, batch)["inserted"])
                self.assertFalse(expressions.apply_review(conn, catalog, batch)["inserted"])
                self.assertEqual(registry.status(conn, source), before)
                _, after = expressions.discover(conn, source, catalog)
                self.assertEqual(after[tuple(one.values())]["status"], "accepted")
                invalid = {**batch, "batch_id": "bad", "decisions": [{**note, "last_token_id": f"{source}:2:4"}]}
                with self.assertRaises(ValueError):
                    expressions.apply_review(conn, catalog, invalid)
                self.assertEqual(conn.execute("SELECT count(*) FROM expression_occurrence").fetchone()[0], 1)
                export = decisions.pack_aggregates(conn, source, {"por-causa-de"})
                self.assertEqual(export["entries"], [
                    {"id": "por-causa-de", "frequency": 1, "first_ms": 1000, "token_frequency": 0},
                ])
                self.assertEqual(export["coverage"], [
                    {"segment_ms": 0, "count": before["eligible_including_unresolved"], "entry_ids": []},
                ])
                queue_dir = Path(directory) / "token-review"
                queued = expressions.queue_fixed_components(conn, source, ["por-causa-de"], "fixture", queue_dir)
                self.assertEqual(queued["draft_token_decisions"], 3)
                self.assertEqual(registry.status(conn, source), before)
                token_batch = json.loads((queue_dir / "fixture-001.json").read_text())
                decisions.adjudicate(conn, token_batch, apply=True)
                mapped = registry.status(conn, source)
                self.assertEqual(mapped["dispositions"]["eligible"], 3)
                self.assertEqual(mapped["eligible_including_unresolved"], before["eligible_including_unresolved"])
                self.assertEqual(conn.execute("SELECT count(*) FROM expression_occurrence").fetchone()[0], 1)
                export = decisions.pack_aggregates(conn, source, {"por-causa-de"})
                self.assertEqual(export["entries"][0]["frequency"], 1)
                self.assertEqual(export["entries"][0]["token_frequency"], 3)
                self.assertEqual(sum(row["count"] for row in export["coverage"]), export["eligible_token_count"])
