"""Reserve smallest-first shared source illustrations and publish reviewed originals."""
from argparse import ArgumentParser
from datetime import date as calendar_date, datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
from zoneinfo import ZoneInfo
from author.production_priority import priorities

ROOT = Path(__file__).resolve().parents[1]
STYLE = (
    "Square 1:1 original educational vocabulary illustration for LusoLex. Warm cinematic lighting, "
    "crisp hand-drawn anime/manga linework with mature realistic proportions, subtle painterly shading, "
    "muted Portuguese urban/coastal palette, clean readable silhouette, uncluttered composition, "
    "one focal concept, polished editorial artwork. No words, lettering, captions, logos, watermarks "
    "or typography anywhere. Single image, no panels. "
)
RIGHTS = "Original AI-generated illustration; public distribution authorized by the project owner."
EVIDENCE = "Built-in OpenAI ImageGen and agent visual inspection; https://openai.com/policies/eu-terms-of-use/"


def read(path, default=None):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def reserve(project, day):
    reservations = project / "private/media-production/source-reservations"
    reservation = reservations / f"{day}.json"
    if (project / "media/daily" / day / "manifest.json").exists():
        existing = read(reservation, {})
        film_manifest = project / "media/daily" / day / "manifest-film.json"
        if existing.get("remaining_film_budget") and not film_manifest.exists():
            return {"date": day, "mode": "film-resume", "jobs": [], "remaining_film_budget": existing["remaining_film_budget"]}
        return {"date": day, "mode": "complete", "jobs": []}
    saved = read(reservation)
    if saved is not None:
        return saved
    # Retain earlier conventional workbench reservations on the same calendar date.
    film_ledger = read(project / "private/media-production/ledger.json", {})
    if day in film_ledger.get("batches", {}):
        return {"date": day, "mode": "film-resume", "jobs": []}
    plan = read(project / "media/source-pack-visual-plan.json", {"collections": []})
    catalog = read(project / "media/shared-visuals.json", {"entries": {}})["entries"]
    ranks = priorities(project / "private/media-production/production-priority.json", day)
    collections = sorted(plan["collections"], key=lambda pack: (pack["entry_count"], pack["title"]))
    def rank(candidate):
        return min((priority for (sense, _locale), priority in ranks.items() if sense == candidate["id"]), default=(2, 0))
    collections.sort(key=lambda pack: min((rank(candidate) for candidate in pack["visual_candidates"] if candidate["id"] not in catalog), default=(2, 0)))
    selected, seen = [], set(catalog)
    if ranks:
        from author.media_day import MediaDay
        board = MediaDay(project / "private/media-production", project, day)
        book = board.read("ledger.json", {"attempts": {}})
        film_rank = min((ranks.get((job["entry_id"], job.get("locale", "pt-BR")), (2, 0))
                         for key, job in board.jobs.items() if not board.latest(book, key)), default=(2, 0))
        source_rank = min((rank(candidate) for pack in collections for candidate in pack["visual_candidates"]
                           if candidate["id"] not in catalog), default=(2, 0))
        if film_rank < source_rank:
            return {"date": day, "mode": "film", "jobs": [], "reason": "Learner review or buffer priority"}
    for pack in collections:
        if not pack["required_audio_complete"]:
            if not selected:
                return {"date": day, "mode": "source-audio", "collection": pack["title"], "jobs": [], "limits": {"image": 10, "audio": 30}}
            break
        for candidate in sorted(pack["visual_candidates"], key=rank):
            if candidate["id"] in seen:
                continue
            seen.add(candidate["id"])
            selected.append({**candidate, "collection": pack["title"]})
            if len(selected) == 10:
                break
        if len(selected) == 10:
            break
    if not selected:
        return {"date": day, "mode": "film", "jobs": []}
    batch = {"date": day, "mode": "source", "limits": {"image": 10, "audio": 30}, "jobs": selected, "remaining_film_budget": {"image": 10 - len(selected), "audio": 30}}
    write(reservation, batch)
    return batch


def publish(project, day, generated):
    reservation = read(project / "private/media-production/source-reservations" / f"{day}.json")
    if not reservation or reservation.get("mode") != "source":
        raise ValueError("Reserve the source batch first")
    destination = project / "media/daily" / day
    manifest_path = destination / "manifest.json"
    if manifest_path.exists():
        raise ValueError("This date already has a published manifest; review before changing it")
    produced = {job["id"]: job for job in generated}
    expected = {job["id"] for job in reservation["jobs"]}
    if set(produced) != expected:
        raise ValueError("Generated images do not match reserved sense IDs")
    catalog_path = project / "media/shared-visuals.json"
    catalog = read(catalog_path, {"schema_version": 1, "entries": {}})
    jobs = []
    config = read(project / "private/media-production/config.json", {})
    for job in reservation["jobs"]:
        sense = job["id"]
        if sense not in produced:
            continue
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,99}", sense) or sense in catalog["entries"]:
            raise ValueError(f"Invalid or previously published sense {sense}")
        source = Path(produced[sense]["path"])
        if source.read_bytes()[:8] != b"\x89PNG\r\n\x1a\n" or source.stat().st_size > 16 * 1024 * 1024:
            raise ValueError("Expected a PNG master up to 16 MiB")
        info = subprocess.run(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", str(source)],
                              capture_output=True, text=True, check=True).stdout
        width, height = (int(value) for value in re.findall(r"pixel(?:Width|Height): (\d+)", info))
        if width != height or width < 1024:
            raise ValueError("Expected square images at least 1024 px")
        folder = destination / (sense + "-image")
        folder.mkdir(parents=True, exist_ok=True)
        master, runtime = folder / "master.png", folder / "runtime.webp"
        if master.exists() and digest(master) != digest(source):
            raise ValueError(f"Master already exists for {sense}")
        if not master.exists():
            shutil.copyfile(source, master)
        if not runtime.exists():
            subprocess.run([config.get("cwebp", "cwebp"), "-quiet", "-resize", "768", "768", "-q", "82",
                            str(master), "-o", str(runtime)], check=True)
        if runtime.stat().st_size > 250 * 1024:
            raise ValueError("Runtime WebP exceeds 250 KiB")
        sha, master_sha = digest(runtime), digest(master)
        clearance = {"sha256": sha, "master_sha256": master_sha, "rights": RIGHTS, "evidence": EVIDENCE}
        jobs.append({"job_id": sense + "-image", "entry_id": sense, "kind": "image", "status": "approved",
                     "version": 1, "collection": job["collection"], "sha256": sha, "asset": str(runtime.relative_to(destination)),
                     "master": str(master.relative_to(destination)), "master_sha256": master_sha, "provider": "OpenAI ImageGen",
                     "prompt": STYLE + produced[sense]["prompt"], "clearance": clearance,
                     "review": {"method": "agent visual inspection", "width": width, "height": height}})
        catalog["entries"][sense] = {"sha256": sha, "path": str(runtime.relative_to(project)),
                                     "master_sha256": master_sha, "batch": day, "word": job["word"], "gloss": job["gloss"]}
    manifest = {"date": day, "limits": reservation["limits"], "scope": "public", "counts": {"approved": len(jobs)},
                "priority": "smallest source pack first", "audio": {"generated": 0, "reason": "Source packs have complete reviewed word and example recording pairs."},
                "jobs": jobs}
    write(manifest_path, manifest)
    write(catalog_path, catalog)
    (destination / "README.md").write_text(
        f"# Daily media — {day}\n\n{len(jobs)} original illustrations, prioritising the smallest source collection. "
        "Word and example recordings were already available. See manifest.json for asset digests, prompts and clearances. "
        "The shared visual catalog connects these assets to canonical vocabulary IDs.\n", encoding="utf-8")
    return manifest


def main():
    parser = ArgumentParser()
    parser.add_argument("action", choices=["reserve", "publish"])
    parser.add_argument("--date", default=datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat())
    parser.add_argument("--generated", type=Path)
    args = parser.parse_args()
    calendar_date.fromisoformat(args.date)
    if args.action == "reserve":
        print(json.dumps(reserve(ROOT, args.date), ensure_ascii=False, indent=2))
    else:
        if not args.generated:
            parser.error("Provide the visually reviewed image receipt with --generated")
        print(json.dumps(publish(ROOT, args.date, read(args.generated)), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
