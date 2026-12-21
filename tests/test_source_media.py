import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from author.source_media import reserve


class SmallestSourceMediaTest(unittest.TestCase):
    def test_orders_by_collection_size_reuses_shared_senses_and_resumes(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "media").mkdir()
            def item(sense):
                return {"id": sense, "word": sense, "gloss": sense}
            plan = {"collections": [
                {"title": "Large", "entry_count": 40, "required_audio_complete": True,
                 "visual_candidates": [item("shared"), item("large")]},
                {"title": "Small", "entry_count": 10, "required_audio_complete": True,
                 "visual_candidates": [item("shared"), item("small")]},
            ]}
            (root / "media/source-pack-visual-plan.json").write_text(json.dumps(plan))
            (root / "media/shared-visuals.json").write_text(json.dumps({"entries": {"small": {}}}))
            batch = reserve(root, "2026-12-20")
            self.assertEqual([(job["id"], job["collection"]) for job in batch["jobs"]],
                             [("shared", "Small"), ("large", "Large")])
            self.assertEqual(reserve(root, "2026-12-20"), batch)

    def test_preserves_an_existing_daily_film_reservation(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            ledger = root / "private/media-production/ledger.json"
            ledger.parent.mkdir(parents=True)
            ledger.write_text(json.dumps({"batches": {"2026-12-20": {}}}))
            self.assertEqual(reserve(root, "2026-12-20")["mode"], "film-resume")


if __name__ == "__main__":
    unittest.main()
