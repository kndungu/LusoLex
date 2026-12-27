"""A local workbench for small, manually initiated media batches."""

from base64 import b64decode
from collections import Counter
import csv
from argparse import ArgumentParser
from datetime import date as calendar_date
from datetime import datetime
import fcntl
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from .voice_preflight import MAX_VOICE_SAMPLES, hash_file, save_receipt

STARTER = Path(__file__).with_name("media-starter.json")
PAGE = Path(__file__).with_name("media-day.html")
ROUTE = "/media-today"
STYLE = (
    " Create one original, square, text-free vocabulary illustration. Use warm cinematic lighting, "
    "crisp anime/manga linework and a single readable composition. Use fictional subjects and a native "
    "square PNG at least 1024 × 1024. Avoid lettering, logos, watermarks, borders and film imagery."
)
from author.production_priority import priorities

DEFAULT_LIMITS = {"image": 10, "audio": 30}
DAILY_CARD_LIMIT = 15
BODY_LIMIT = 24 * 1024 * 1024


class MediaDay:
    def __init__(self, root, project, date=None):
        self.root = root
        self.project = project
        self.date = date
        self.config = self.read("config.json", {})
        self.jobs = self.load_jobs()
        self.catalog = json.loads((project / "media/shared-visuals.json").read_text(encoding="utf-8"))["entries"] if (project / "media/shared-visuals.json").is_file() else {}
        self.cards = {}
        for key, job in self.jobs.items():
            self.cards.setdefault(job["entry_id"], []).append(key)

    def read(self, name, default):
        path = self.root / name
        return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default

    def load_jobs(self):
        rows = json.loads(STARTER.read_text(encoding="utf-8")) + self.read("plan-extra.json", [])
        jobs = {}
        for row in rows:
            entry = row["id"]
            if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,40}", entry):
                raise ValueError(f"Invalid entry ID {entry}")
            if bool(row.get("visual")) == bool(row.get("context")):
                raise ValueError(f"{entry} needs one image brief or contextual reason")
            if entry + "-br-word" in jobs:
                raise ValueError(f"Duplicate media plan entry {entry}")
            common = {"entry_id": entry, "word": row["word"], "gloss": row["gloss"]}
            if row.get("context"):
                common["context"] = row["context"]
            if row.get("visual"):
                jobs[entry + "-image"] = {**common, "kind": "image", "prompt": row["visual"] + STYLE}
            recordings = [("br", "pt-BR", "pt_BR-cadu-medium", row)]
            if "comparison" in row:
                comparison = row["comparison"]
                recordings.append(("pt", "pt-PT", comparison.get("voice", "pt_PT-dii-medium"), comparison))
            for tag, locale, voice, words in recordings:
                for suffix, role, text in (("word", "word_audio", words["word"]),
                                           ("example", "example_audio", words["example"])):
                    if not text.strip() or len(text) > 400:
                        raise ValueError(f"Missing or oversized recording input for {entry}")
                    key = f"{entry}-{tag}-{suffix}"
                    jobs[key] = {**common, "id": key, "kind": "audio", "role": role, "locale": locale,
                                 "voice": voice, "text": text}
        return jobs

    def state(self, action=None, data=None):
        date = self.date or datetime.now(ZoneInfo(self.config.get("timezone", "Europe/Lisbon"))).date().isoformat()
        self.root.mkdir(parents=True, exist_ok=True)
        with (self.root / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            book = self.read("ledger.json", {"batches": {}, "attempts": {}})
            batch = book["batches"].get(date)
            self.check_existing_jobs(book)
            if action == "start" and batch is None:
                batch = self.reserve(book, data)
                book["batches"][date] = batch
            elif action == "audio":
                self.render_audio(book, batch)
            elif action == "image":
                self.add_image(book, batch, data)
            elif action == "image-bytes":
                self.add_image_bytes(book, batch, data, data["master"])
            elif action == "review":
                self.review(book, data)
            elif action not in (None, "start"):
                raise ValueError("Unknown media action")
            if action:
                save_receipt(self.root / "ledger.json", book)
            return self.view(book, date, batch)

    def check_existing_jobs(self, book):
        for batch in book["batches"].values():
            for key, job in batch["jobs"].items():
                if self.jobs.get(key) != job:
                    raise ValueError(f"Previously scheduled input changed for {key}; preserve its original recipe")

    @staticmethod
    def latest(book, key):
        history = book["attempts"].get(key, [])
        return history[-1] if history else None

    def reserve(self, book, data):
        caps = {kind: data.get(kind) for kind in ("image", "audio")}
        for kind, cap in caps.items():
            limit = DEFAULT_LIMITS[kind]
            if type(cap) is not int or not 0 <= cap <= limit:
                raise ValueError(f"Choose between 0 and {limit} {kind} jobs")
        if not any(caps.values()):
            raise ValueError("Give at least one lane a job")
        selected = {}
        retries = {}
        day = self.date or datetime.now(ZoneInfo(self.config.get("timezone", "Europe/Lisbon"))).date().isoformat()
        report = priorities(self.root / "production-priority.json", day)
        # A combined day reserves only capacity remaining after the source visual lane.
        source_reserved = self.read(f"source-reservations/{day}.json", {})
        if source_reserved.get("mode") == "source":
            caps["image"] = min(caps["image"], max(0, DEFAULT_LIMITS["image"] - len(source_reserved.get("jobs", []))))
        original_caps = dict(caps)
        audio_retries = self.read("audio-retries.json", {})
        with (self.project / "reports" / "cidade-de-deus-reviewed-senses.csv").open(encoding="utf-8", newline="") as stream:
            frequencies = {row["entry_id"]: int(row["reviewed_occurrences_only"]) for row in csv.DictReader(stream)}
        candidates = []
        for entry_id, keys in self.cards.items():
            missing = [key for key in keys if not (self.jobs[key]["kind"] == "image" and entry_id in self.catalog)
                       and (not (latest := self.latest(book, key)) or latest["status"] == "rejected")]
            if any(self.jobs[key]["kind"] == "image" and entry_id in {job["id"] for job in source_reserved.get("jobs", [])} for key in missing):
                continue
            if not missing:
                continue
            revision = self.card_retries(book, missing, audio_retries)
            if revision is None:
                continue
            partial = len(missing) < len(keys)
            priority = min((report.get((entry_id, self.jobs[key].get("locale", "pt-BR")), (2, 0)) for key in missing), default=(2, 0))
            rank = (*priority, not partial, len(missing) if partial else 0, -frequencies.get(entry_id, 0), entry_id)
            candidates.append((rank, missing, revision))
        chosen = 0
        for _, missing, revision in sorted(candidates):
            if chosen >= DAILY_CARD_LIMIT:
                break
            costs = Counter(self.jobs[key]["kind"] for key in missing)
            if any(cost > caps[kind] for kind, cost in costs.items()):
                continue
            chosen += 1
            selected.update((key, self.jobs[key]) for key in missing)
            retries.update(revision)
            for kind, cost in costs.items():
                caps[kind] -= cost
        if not selected:
            raise ValueError("No complete card fits these limits. Try higher limits or review waiting candidates.")
        return {"limits": original_caps, "jobs": selected,
                "versions": {key: len(book["attempts"].get(key, [])) for key in selected}, "audio_retries": retries}

    def card_retries(self, book, missing, audio_retries):
        revisions = {}
        for key in missing:
            history = book["attempts"].get(key, [])
            if len(history) >= 3:
                return None
            job = self.jobs[key]
            if not history or job["kind"] != "audio":
                continue
            revised = audio_retries.get(key)
            if not revised or revised == history[-1]["provenance"].get("retry"):
                return None
            if not isinstance(revised, dict) or set(revised) - {"voice", "phonemes", "override_target"}:
                raise ValueError(f"Invalid pronunciation revision for {key}")
            if not revised.get("phonemes") and revised.get("voice", job["voice"]) == job["voice"]:
                raise ValueError(f"Specify a different voice or checked phonemes for {key}")
            revisions[key] = revised
        return revisions

    def candidates(self, book, batch, kind):
        if not batch:
            raise ValueError("Start today's batch first")
        return {
            key: job for key, job in batch["jobs"].items()
            if job["kind"] == kind and len(book["attempts"].get(key, [])) == batch["versions"][key]
            and (not (latest := self.latest(book, key)) or latest["status"] == "rejected")
        }

    def view(self, book, date, batch):
        rows = {} if not batch else dict(batch["jobs"])
        for key in book["attempts"]:
            if self.latest(book, key)["status"] == "needs_review":
                rows.setdefault(key, self.jobs[key])
        available = set()
        if batch:
            for kind in ("image", "audio"):
                available.update(self.candidates(book, batch, kind))
        counts = Counter(self.latest(book, key)["status"] if key in book["attempts"] else "queued"
                         for key in self.jobs)
        media_sets = Counter()
        for keys in self.cards.values():
            states = {"approved" if self.jobs[key]["kind"] == "image" and self.jobs[key]["entry_id"] in self.catalog else attempt["status"] if (attempt := self.latest(book, key)) else "queued" for key in keys}
            if states == {"approved"}:
                media_sets["approved"] += 1
            elif states <= {"needs_review", "approved"}:
                media_sets["awaiting_review"] += 1
        return {"date": date, "batch": bool(batch), "limits": batch["limits"] if batch else DEFAULT_LIMITS,
                "counts": counts, "media_sets": media_sets, "rows": [
                    {"key": key, **job, "attempt": self.latest(book, key), "actionable": key in available}
                    for key, job in rows.items()
                ]}

    def render_audio(self, book, batch):
        jobs = self.candidates(book, batch, "audio")
        if not jobs:
            return
        python = Path(self.config.get("tts_python", ""))
        models = Path(self.config.get("models", ""))
        if not python.is_file() or not (models / "pt_BR-cadu-medium.onnx").is_file():
            raise ValueError("Configure tts_python and models in private/media-production/config.json")
        retries = batch.get("audio_retries", {})
        # A previous audio-only pass may have already produced this exact clip.
        manifest = self.project / "media/pronunciations.json"
        records_by_digest = {}
        folder = self.root / "audio-only"
        if manifest.is_file() and folder.exists():
            for path in folder.glob("audio-*.json"):
                if path.name.endswith(".jobs.json"):
                    continue
                receipt = json.loads(path.read_text())
                records_by_digest[receipt["output_sha256"]] = receipt
            for row in json.loads(manifest.read_text())["recordings"]:
                receipt = records_by_digest.get(row["sha256"])
                if not receipt:
                    continue
                for key, job in list(jobs.items()):
                    if key in retries or job["entry_id"] != row["sense"]:
                        continue
                    if any(job[field] != receipt[field] for field in ("voice","locale","role","text")):
                        continue
                    clip = folder / receipt["asset"]
                    if clip.parent == folder and clip.is_file() and hash_file(clip)==row["sha256"]:
                        self.record(book,key,clip,{**receipt,"retry":None})
                        del jobs[key]
        rendered = [
            dict(job, **retries.get(key, {}), id=f"{key}-v{len(book['attempts'].get(key, [])) + 1}")
            for key, job in jobs.items()
        ]
        output = self.root / "audio"
        records = []
        with TemporaryDirectory(dir=self.root) as scratch:
            job_file = Path(scratch) / "jobs.json"
            for offset in range(0, len(rendered), MAX_VOICE_SAMPLES):
                save_receipt(job_file, rendered[offset:offset + MAX_VOICE_SAMPLES])
                result = subprocess.run(
                    [str(python), "-m", "author.voice_preflight", "--jobs", str(job_file),
                     "--models", str(models), "--output", str(output), "--apply"],
                    cwd=self.project, capture_output=True, text=True, timeout=180, check=True,
                )
                records.extend(json.loads(result.stdout)["samples"])
        if [row["id"] for row in records] != [row["id"] for row in rendered]:
            raise ValueError("Audio receipt does not match the daily batch")
        for key, record in zip(jobs, records):
            file = output / record["asset"]
            if file.parent != output or hash_file(file) != record["output_sha256"]:
                raise ValueError("Audio receipt checksum mismatch")
            self.record(book, key, file, {**record, "retry": retries.get(key)})

    def add_image(self, book, batch, data):
        master = b64decode(data.get("png", ""), validate=True)
        self.add_image_bytes(book, batch, data, master)

    def add_image_bytes(self, book, batch, data, master):
        key = data.get("key")
        if key not in self.candidates(book, batch, "image"):
            raise ValueError("This image is not awaiting a file in today's batch")
        provider = data.get("provider", "").strip()
        if not provider or len(provider) > 120:
            raise ValueError("Enter the image tool or creator")
        if not master.startswith(b"\x89PNG\r\n\x1a\n") or len(master) > 16 * 1024 * 1024:
            raise ValueError("Use a PNG master up to 16 MiB")
        output = self.root / "images"
        output.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=output) as scratch:
            temp = Path(scratch)
            source, web = temp / "master.png", temp / "runtime.webp"
            source.write_bytes(master)
            info = subprocess.run(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", str(source)],
                                  capture_output=True, text=True, check=True, timeout=15).stdout
            width, height = (int(value) for value in re.findall(r"pixel(?:Width|Height): (\d+)", info))
            if width != height or width < 1024:
                raise ValueError("The PNG must be square and at least 1024 × 1024")
            subprocess.run([self.config.get("cwebp", "cwebp"), "-quiet", "-resize", "768", "768", "-q", "82",
                            str(source), "-o", str(web)], capture_output=True, timeout=30, check=True)
            if web.stat().st_size > 250 * 1024:
                raise ValueError("The 768 px WebP exceeds the 250 KiB runtime budget")
            master_hash, web_hash = hash_file(source), hash_file(web)
            for original, digest in ((source, master_hash), (web, web_hash)):
                target = output / (digest + original.suffix)
                if not target.exists():
                    original.replace(target)
                if hash_file(target) != digest:
                    raise ValueError("An existing image file has an invalid checksum")
        self.record(book, key, output / (web_hash + ".webp"),
                    {"provider": provider, "prompt": self.jobs[key]["prompt"], "width": width, "height": height,
                     "master": f"images/{master_hash}.png", "master_sha256": master_hash})

    def export_batch(self, date, output, scope="progress", clearances=None):
        """Snapshot the allotted attempt for each job, even after later retries."""
        self.root.mkdir(parents=True, exist_ok=True)
        with (self.root / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            book = self.read("ledger.json", {"batches": {}, "attempts": {}})
            batch = book["batches"].get(date)
            if not batch:
                raise ValueError(f"No reserved batch for {date}")
            if scope == "public":
                if not clearances or clearances.get("date") != date:
                    raise ValueError("Provide release clearances for this batch date")
                approvals = clearances["approvals"]
                if not isinstance(approvals, dict) or set(approvals) - set(batch["jobs"]):
                    raise ValueError("Clearances must identify jobs from this batch")
            else:
                approvals = {}
            rows, transfers = [], []
            for key, job in batch["jobs"].items():
                slot = batch["versions"][key]
                history = book["attempts"].get(key, [])
                attempt = history[slot] if len(history) > slot else None
                row = {"job_id": key, "entry_id": job["entry_id"], "kind": job["kind"],
                       "status": attempt["status"] if attempt else "queued"}
                if attempt:
                    candidate = self.root / attempt["file"]
                    if hash_file(candidate) != attempt["sha256"]:
                        raise ValueError(f"Candidate checksum mismatch for {key}")
                    row.update(version=attempt["version"], sha256=attempt["sha256"])
                    permission = approvals.get(key)
                    if permission is not None:
                        self.check_clearance(job, attempt, permission)
                    if scope == "private" or (permission is not None and attempt["status"] != "rejected"):
                        name = "audio.mp3" if job["kind"] == "audio" else "runtime.webp"
                        row["asset"] = f"{key}/{name}"
                        transfers.append((candidate, output.parent / row["asset"], attempt["sha256"]))
                        provenance = attempt["provenance"]
                        if "master" in provenance:
                            row["master"] = f"{key}/master.png"
                            transfers.append((self.root / provenance["master"], output.parent / row["master"],
                                              provenance["master_sha256"]))
                        if scope == "private":
                            row.update(job=job, attempt=attempt)
                        else:
                            row["clearance"] = permission
                            if job["kind"] == "audio":
                                row.update(locale=attempt["provenance"]["locale"], role=job["role"],
                                           voice=attempt["provenance"]["voice"])
                elif key in approvals:
                    raise ValueError(f"No candidate to clear for {key}")
                rows.append(row)
            for source, target, checksum in transfers:
                target.parent.mkdir(parents=True, exist_ok=True)
                self.export_asset(source, target, checksum)
            data = {"date": date, "limits": batch["limits"], "scope": scope,
                    "counts": dict(Counter(row["status"] for row in rows)), "jobs": rows}
            output.parent.mkdir(parents=True, exist_ok=True)
            save_receipt(output, data)
            return data

    @staticmethod
    def check_clearance(job, attempt, permission):
        provenance = attempt["provenance"]
        allowed = {"sha256", "rights", "evidence"}
        if job["kind"] == "image":
            allowed.add("master_sha256")
        if (not isinstance(permission, dict) or set(permission) != allowed
                or permission["sha256"] != attempt["sha256"]
                or not all(isinstance(permission[k], str) and permission[k].strip() for k in ("rights", "evidence"))
                or (job["kind"] == "image" and permission["master_sha256"] != provenance.get("master_sha256"))):
            raise ValueError(f"Distribution clearance does not match the candidate for {job['entry_id']}")

    @staticmethod
    def export_asset(source, output, checksum):
        contents = source.read_bytes()
        if sha256(contents).hexdigest() != checksum:
            raise ValueError(f"Asset checksum mismatch: {source.name}")
        if output.exists():
            if hash_file(output) != checksum:
                raise ValueError(f"An exported asset already differs: {output.name}")
            return
        with TemporaryDirectory(dir=output.parent) as scratch:
            staged = Path(scratch) / output.name
            staged.write_bytes(contents)
            staged.replace(output)

    def record(self, book, key, file, provenance):
        history = book["attempts"].setdefault(key, [])
        history.append({"version": len(history) + 1, "status": "needs_review",
                        "file": file.relative_to(self.root).as_posix(), "sha256": hash_file(file),
                        "recorded_at": datetime.now().astimezone().isoformat(),
                        "provenance": provenance, "distribution": "private"})

    def review(self, book, data):
        key, verdict = data.get("key"), data.get("verdict")
        attempt = self.latest(book, key)
        if not attempt or attempt["status"] != "needs_review" or verdict not in ("approved", "rejected"):
            raise ValueError("That candidate is not awaiting a review")
        if attempt["sha256"] != data.get("sha256") or hash_file(self.root / attempt["file"]) != attempt["sha256"]:
            raise ValueError("The file changed since it was presented for review")
        provenance = attempt["provenance"]
        if "master" in provenance and hash_file(self.root / provenance["master"]) != provenance["master_sha256"]:
            raise ValueError("The image master changed since upload")
        note = data.get("note", "").strip()
        if len(note) > 500 or (verdict == "rejected" and not note):
            raise ValueError("Add a short reason when requesting a replacement")
        attempt.update(status=verdict, review={"reviewer": "local operator", "note": note,
                                              "at": datetime.now().astimezone().isoformat()})

    def asset(self, key, checksum):
        with (self.root / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
            attempt = self.latest(self.read("ledger.json", {"attempts": {}}), key)
            if attempt and attempt["sha256"] == checksum:
                return self.root / attempt["file"]
        return None


def handle(handler, board, method):
    """Serve the workbench on loopback with same-origin mutation requests."""
    path = urlsplit(handler.path).path
    if path != ROUTE and not path.startswith(ROUTE + "/"):
        return False
    host = handler.headers.get("Host")
    expected = f"127.0.0.1:{handler.server.server_port}"
    if host not in (expected, f"localhost:{handler.server.server_port}"):
        handler.send_error(403)
        return True
    try:
        if path in (ROUTE, ROUTE + "/") and method == "GET":
            send(handler, PAGE.read_bytes(), "text/html; charset=utf-8")
        elif path == ROUTE + "/state":
            if method == "POST":
                if (handler.headers.get("Origin") != f"http://{host}"
                        or handler.headers.get_content_type() != "application/json"):
                    handler.send_error(403)
                    return True
                size = int(handler.headers.get("Content-Length", "0"))
                if not 0 < size <= BODY_LIMIT:
                    handler.send_error(413)
                    return True
                payload = json.loads(handler.rfile.read(size))
                if not isinstance(payload, dict):
                    raise ValueError("Expected a JSON object")
                action = payload.pop("action")
                if action not in ("start", "audio", "image", "review"):
                    raise ValueError("Unknown media action")
                result = board.state(action, payload)
            else:
                result = board.state()
            send_json(handler, result)
        elif method == "GET" and (match := re.fullmatch(ROUTE + r"/asset/([a-z0-9-]+)/([a-f0-9]{64})", path)):
            file = board.asset(*match.groups())
            if file is None or not file.is_file():
                handler.send_error(404)
            else:
                send(handler, file.read_bytes(), "audio/mpeg" if file.suffix == ".mp3" else "image/webp")
        else:
            handler.send_error(404)
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as error:
        send_json(handler, {"error": str(error)}, 400)
    return True


def send_json(handler, result, status=200):
    send(handler, json.dumps(result, ensure_ascii=False).encode(), "application/json; charset=utf-8", status)


def send(handler, contents, content_type, status=200):
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(contents)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.send_header("X-Frame-Options", "DENY")
    handler.end_headers()
    handler.wfile.write(contents)


def main():
    project = Path(__file__).resolve().parents[1]
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=project / "private" / "media-production")
    parser.add_argument("--date", type=calendar_date.fromisoformat)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("status")
    start = commands.add_parser("start")
    start.add_argument("--images", type=int, default=DEFAULT_LIMITS["image"])
    start.add_argument("--audio", type=int, default=DEFAULT_LIMITS["audio"])
    commands.add_parser("render-audio")
    image = commands.add_parser("add-image")
    image.add_argument("job")
    image.add_argument("png", type=Path)
    image.add_argument("--provider", required=True)
    for command in ("progress", "export-private", "export-public"):
        export = commands.add_parser(command)
        export.add_argument("output", type=Path)
        if command == "export-public":
            export.add_argument("--clearances", type=Path, required=True)
    args = parser.parse_args()
    board = MediaDay(args.root.resolve(), project, args.date.isoformat() if args.date else None)
    try:
        if args.command == "status":
            result = board.state()
        elif args.command == "start":
            result = board.state("start", {"image": args.images, "audio": args.audio})
        elif args.command == "render-audio":
            result = board.state("audio", {})
        elif args.command == "add-image":
            if args.png.stat().st_size > 16 * 1024 * 1024:
                raise ValueError("Use a PNG master up to 16 MiB")
            result = board.state("image-bytes", {"key": args.job, "provider": args.provider, "master": args.png.read_bytes()})
        else:
            scope = args.command.removeprefix("export-")
            if scope == "private" and not args.output.resolve().is_relative_to((project / "private").resolve()):
                raise ValueError("Export private media inside the project's ignored private/ directory")
            permissions = json.loads(args.clearances.read_text()) if scope == "public" else None
            result = board.export_batch(board.state()["date"], args.output, scope=scope, clearances=permissions)
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
