import csv
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from author.media_day import MediaDay


PROJECT = Path(__file__).resolve().parents[1]


class MediaDayTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_seed_uses_reviewed_sense_ids_and_skips_pilot(self):
        board = MediaDay(self.root, PROJECT, "2026-12-08")
        with (PROJECT / "reports/cidade-de-deus-reviewed-senses.csv").open() as source:
            reviewed = {row["entry_id"] for row in csv.DictReader(source)}
        with (PROJECT / "reference/cdd-pilot-draft.tsv").open() as source:
            pilot = {row["id"] for row in csv.DictReader(source, delimiter="\t")}
        entries = {job["entry_id"] for job in board.jobs.values()}
        self.assertTrue(entries <= reviewed)
        self.assertFalse(entries & pilot)
        self.assertEqual(len(board.jobs), 35)

    def test_batch_is_fixed_and_unfinished_jobs_carry_over(self):
        today = MediaDay(self.root, PROJECT, "2026-12-08")
        batch = today.state("start", {"image": 1, "audio": 4})
        self.assertEqual(len(batch["rows"]), 5)
        resumed = MediaDay(self.root, PROJECT, "2026-12-08").state("start", {"image": 5, "audio": 10})
        self.assertEqual(resumed, batch)
        tomorrow = MediaDay(self.root, PROJECT, "2026-12-09")
        smaller = tomorrow.state("start", {"image": 0, "audio": 2})
        self.assertEqual([row["key"] for row in smaller["rows"]],
                         [row["key"] for row in batch["rows"] if row["kind"] == "audio"][:2])

    def test_review_checks_exact_file_and_replacement_waits_for_next_day(self):
        from author.media_day import save_receipt

        board = MediaDay(self.root, PROJECT, "2026-12-08")
        job = board.state("start", {"image": 0, "audio": 1})["rows"][0]
        book = board.read("ledger.json", {})
        candidate = self.root / "fixture.mp3"
        candidate.write_bytes(b"fixture")
        board.record(book, job["key"], candidate, {})
        save_receipt(self.root / "ledger.json", book)
        row = board.state()["rows"][0]
        self.assertFalse(row["actionable"])
        with self.assertRaisesRegex(ValueError, "changed"):
            board.state("review", {"key": job["key"], "verdict": "approved", "sha256": "wrong"})
        data = {"key": job["key"], "sha256": row["attempt"]["sha256"], "verdict": "rejected", "note": "Fixture"}
        self.assertFalse(board.state("review", data)["rows"][0]["actionable"])
        tomorrow = MediaDay(self.root, PROJECT, "2026-12-09")
        self.assertNotEqual(tomorrow.state("start", {"image": 0, "audio": 1})["rows"][0]["key"], job["key"])
        save_receipt(self.root / "audio-retries.json", {job["key"]: {"phonemes": "test fixture"}})
        following_day = MediaDay(self.root, PROJECT, "2026-12-10")
        row = following_day.state("start", {"image": 0, "audio": 1})["rows"][0]
        self.assertEqual(row["key"], job["key"])
        self.assertTrue(row["actionable"])
        self.assertEqual(row["attempt"]["version"], 1)
