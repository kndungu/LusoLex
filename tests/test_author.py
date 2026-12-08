from base64 import b64decode
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from author import decisions, registry, subtitles
from author.__main__ import output_copy


FIXTURES = Path(__file__).parent / "fixtures"
BUNDLE = Path(__file__).parents[1] / "reference/LusoLex_Anime_Asset_System_v1.zip"


def write_legacy_fixture(path):
    root = "LusoLex_Anime_Asset_System_v1/"
    pixel = b64decode("UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAAcQEf0PRET/Aw==")
    image_path = "assets/images/ptpt-0001.webp"
    entry = {
        "id": "ptpt-0001", "locale": "pt-PT",
        "review_status": "needs_review", "image_asset_id": "sample-image",
    }
    image = {
        "asset_id": "sample-image", "entry_id": entry["id"], "path": image_path,
        "status": "needs_review", "sha256": sha256(pixel).hexdigest(),
    }
    with ZipFile(path, "w") as archive:
        archive.writestr(root + "content/vocabulary.json", json.dumps({"entries": [entry]}))
        archive.writestr(root + "content/asset-registry.json", json.dumps({"assets": [image]}))
        archive.writestr(root + image_path, pixel)
    return path


class SubtitleTests(unittest.TestCase):
    def test_srt_bom_overlap_duplicates_and_surface_spans(self):
        raw = b"\xef\xbb\xbf" + (FIXTURES / "original.srt").read_bytes().replace(b"\n", b"\r\n")
        meta, records = subtitles.audit(raw, encoding="utf-8-sig")
        cue, tokens = records[0]
        self.assertEqual(meta["adjacent_overlaps"], 2)
        self.assertEqual(meta["repeated_exact_cues"], 1)
        self.assertEqual(meta["lexical_candidates"], 17)
        self.assertEqual([token.surface for token in tokens], [
            "ANA:", "Fechou", "!", "Traga-me", "café", ".", "[porta fecha]",
            "É", "d’água", ",", "2,5", "litros", ".",
        ])
        self.assertEqual([token.disposition for token in tokens[:4]],
                         ["non_speech", "unresolved", "punctuation", "unresolved"])
        self.assertEqual(tokens[3].normalized, "traga-me")
        for record, items in records:
            for token in items:
                self.assertEqual(record.text[token.start:token.end], token.surface)

    def test_vtt_header_labels_markup_entity_and_overlap(self):
        meta, records = subtitles.audit((FIXTURES / "original.vtt").read_bytes(), encoding="utf-8-sig")
        self.assertEqual(meta["format"], "vtt")
        self.assertEqual(meta["last_end_ms"], 5001)
        self.assertEqual(meta["adjacent_overlaps"], 1)
        self.assertEqual([(token.surface, token.normalized) for token in records[0][1]], [
            ("Ana", "ana"), ("Chuva", "chuva"), ("&amp;", "&"), ("sol", "sol"), (".", "."),
        ])

    def test_malformed_and_empty_cues(self):
        invalid = [b"", b"1\n00:00:01.000 --> 00:00:04.000\nCedo",
                   b"1\n00:00:03,000 --> 00:00:02,000\nCedo",
                   b"1\n00:61:01,000 --> 00:61:02,000\nCedo",
                   b"WEBVTT\n00:01.000 --> 00:03.000\nCedo",
                   b"1\n00:00:02,000 --> 00:00:03,000"]
        for raw in invalid:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                subtitles.parse(raw)


class RegistryTests(unittest.TestCase):
    def test_upgrade_v1_preserves_records(self):
        with TemporaryDirectory() as directory:
            database = Path(directory) / "registry.sqlite"
            with closing(sqlite3.connect(database)) as conn, conn:
                conn.executescript(registry.MIGRATIONS[0])
                conn.execute("PRAGMA user_version=1")
                conn.execute("INSERT INTO lexeme (id,lemma,pos,sense_key,locale) VALUES ('keep','café','noun','drink','pt-BR')")
            with closing(registry.connect(database, writable=True)) as conn:
                self.assertEqual(registry.status(conn)["schema_version"], 4)
                self.assertEqual(conn.execute("SELECT id FROM lexeme").fetchone()[0], "keep")
                with self.assertRaises(sqlite3.IntegrityError):
                    conn.execute("INSERT INTO token_mapping VALUES ('no-token','keep','primary')")

    def test_import_idempotence_and_reconcile(self):
        raw = (FIXTURES / "original.srt").read_bytes()
        meta, cues = subtitles.audit(raw, encoding="utf-8-sig")
        with TemporaryDirectory() as directory:
            path = Path(directory) / "registry.sqlite"
            with closing(registry.connect(path, writable=True)) as conn:
                args = dict(edition="Original fixture", origin="tests", rights="Self-authored fixture")
                first = registry.import_source(conn, raw, meta, cues, **args)
                self.assertTrue(first["inserted"])
                second = registry.import_source(conn, raw, meta, cues, **args)
                self.assertFalse(second["inserted"])
                self.assertEqual(first["source_id"], second["source_id"])
                report = registry.reconcile(conn, first["source_id"])
                self.assertEqual(report["eligible_including_unresolved"], meta["lexical_candidates"])
                self.assertTrue(report["reconciled"])
                with self.assertRaises(ValueError):
                    registry.import_source(conn, raw, meta, cues, **(args | {"edition": "Changed"}))
                with conn:
                    conn.execute("UPDATE token SET normalized='broken' WHERE ordinal=1")
                with self.assertRaisesRegex(ValueError, "Stored tokens differ"):
                    registry.reconcile(conn, first["source_id"])

    def test_legacy_and_backup_roundtrip(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            using_archive = BUNDLE.is_file()
            bundle = BUNDLE if using_archive else write_legacy_fixture(root / "legacy.zip")
            count = 20 if using_archive else 1
            report, entries, images = registry.read_legacy(bundle)
            self.assertEqual(report["image_hashes_verified"], count)
            self.assertEqual(report["image_statuses"], {"needs_review": count})
            with closing(registry.connect(root / "live.sqlite", writable=True)) as conn:
                for _ in range(2):
                    registry.migrate_legacy(conn, report["source_sha256"], entries, images)
                self.assertEqual(registry.status(conn)["legacy_entries"], count)
                output_copy(conn, root / "backup.sqlite")
                with self.assertRaisesRegex(ValueError, "already exists"):
                    output_copy(conn, root / "backup.sqlite")
            with closing(registry.connect(root / "backup.sqlite")) as conn:
                self.assertEqual(conn.execute("SELECT id FROM legacy_entry ORDER BY id LIMIT 1").fetchone()[0], "ptpt-0001")
                self.assertEqual(registry.status(conn)["legacy_entries"], count)
                output_copy(conn, root / "restored.sqlite")
            with closing(registry.connect(root / "restored.sqlite")) as conn:
                self.assertEqual(conn.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_adjudicate_and_private_coverage(self):
        raw = (FIXTURES / "original.srt").read_bytes()
        meta, cues = subtitles.audit(raw, encoding="utf-8-sig")
        with TemporaryDirectory() as directory:
            with closing(registry.connect(Path(directory) / "registry.sqlite", writable=True)) as conn:
                result = registry.import_source(conn, raw, meta, cues, edition="Fixture", origin="Self-authored", rights="Self-authored")
                key = result["source_id"]
                batch = {
                    "source_id": key, "batch_id": "test-review", "reviewer": "Unit test",
                    "decisions": [{
                        "token_id": f"{key}:1:5",
                        "disposition": "eligible", "note": "Fixture coffee sense", "senses": [{
                            "id": "test-cafe", "lemma": "café", "pos": "noun",
                            "sense_key": "beverage", "locale": "pt-BR",
                        }],
                    }],
                }
                self.assertFalse(decisions.adjudicate(conn, batch, apply=False)["applied"])
                self.assertEqual(conn.execute("SELECT count(*) FROM lexeme").fetchone()[0], 0)
                self.assertTrue(decisions.adjudicate(conn, batch, apply=True)["applied"])
                self.assertTrue(decisions.adjudicate(conn, batch, apply=True)["previously_applied"])
                report = decisions.pack_aggregates(conn, key)
                self.assertEqual(report["eligible_token_count"], 17)
                self.assertEqual(report["entries"], [{"id": "test-cafe", "frequency": 1, "first_ms": 1000}])
                self.assertEqual(report["coverage"], [
                    {"segment_ms": 0, "count": 16, "entry_ids": []},
                    {"segment_ms": 0, "count": 1, "entry_ids": ["test-cafe"]},
                ])
                self.assertNotIn("café", str(report))
