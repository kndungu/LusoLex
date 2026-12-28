"""Recheck failed cached priority audio using a separately pinned recognizer."""
import argparse
from collections import defaultdict
from datetime import datetime
import fcntl
import json
from pathlib import Path
import subprocess
from zoneinfo import ZoneInfo
from .voice_preflight import save_receipt,hash_file
from .first_third_words import publish as publish_local
from .google_audio import identity,RIGHTS,replacement_targets
from .teaching_queue import entries


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model",required=True)
    parser.add_argument("--lane",choices=["local","google"],required=True)
    parser.add_argument("--report",type=Path,help="Recheck one Google alignment batch across all senses.")
    parser.add_argument("--legacy-only",action="store_true",help="Recheck previously untested Google clips for existing legacy recordings.")
    args=parser.parse_args()
    if (args.report or args.legacy_only) and args.lane!="google":parser.error("--report and --legacy-only require --lane google")
    if args.report and args.legacy_only:parser.error("Choose one recovery scope")
    root=Path("private/media-production")
    folder=root/"google-production"
    cfg=json.loads((folder/"config.json").read_text())
    scope=set(json.loads((folder/"first-third-scope.json").read_text())["selectedIds"]) if not args.report and not args.legacy_only else None
    catalog=json.loads(Path("media/pronunciations.json").read_text())
    existing={identity(r) for r in catalog["recordings"]}
    if args.lane=="local":
        source=root/"first-third-words/alignment.json"
        candidates=[r for r in json.loads(source.read_text()) if not r.get("exact")]
    else:
        grouped=defaultdict(list)
        sources=[args.report] if args.report else sorted(p for p in folder.glob("*alignment.json") if not p.name.startswith("recheck-"))
        legacy_targets = None
        tested = set()
        if args.legacy_only:
            legacy_targets, _ = replacement_targets([entries(Path(p)) for p in cfg["packs"]], catalog, {}, {})
            prior = [folder/"small-recheck.json", folder/"legacy-recheck.json", *folder.glob("recheck-*.json")]
            for previous in prior:
                if previous.exists():
                    tested.update(row.get("sha256") for row in json.loads(previous.read_text()) if "recognised" in row)
        for path in sources:
            for item in json.loads(path.read_text()):
                if identity(item) in existing:continue
                if scope is not None and item["sense"] not in scope:continue
                if legacy_targets is not None and (identity(item)[:4] not in legacy_targets or item.get("sha256") in tested):continue
                if item.get("exact") and (item["kind"]!="example" or item.get("timings")):continue
                clip=Path(item["file"])
                receipt_path=Path(item["receipt"])
                if not clip.exists() or not receipt_path.exists() or hash_file(clip)!=item["sha256"]:continue
                receipt=json.loads(receipt_path.read_text())
                if not receipt.get("technical"):continue
                grouped[item["sha256"]].append(item)
        candidates=[]
        for items in grouped.values():
            unique={identity(item):item for item in items}
            sample=next(iter(unique.values()))
            candidates.append({**sample,"exact":False,"matches":list(unique.values())})
    report=(root/"first-third-words/small-recheck.json") if args.lane=="local" else folder/("recheck-"+args.report.stem+".json" if args.report else "legacy-recheck.json" if args.legacy_only else "small-recheck.json")
    save_receipt(report,candidates)
    print(f"Rechecking {len(candidates)} distinct {args.lane} recordings",flush=True)
    ffmpeg=subprocess.check_output([cfg["python"],"-c","import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],text=True).strip()
    if candidates:subprocess.run([cfg["asr_python"],"-m","author.audio_batch","--align",str(report),"--model",args.model,"--ffmpeg",ffmpeg],check=True)
    if args.lane=="local":
        publish_local(report)
        return
    day=datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat()
    with Path("private/media-production/.audio-only.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        public=Path("media/pronunciations.json")
        catalog=json.loads(public.read_text())
        existing={identity(row) for row in catalog["recordings"]}
        evidence=Path("reports/google-pronunciations.json")
        audit=json.loads(evidence.read_text())
        count=0
        for item in json.loads(report.read_text()):
            if not item["exact"] or (item["kind"]=="example" and not item["timings"]):continue
            for match in item["matches"]:
                key=identity(match)
                if key in existing or match["text"]!=item["text"]:continue
                sha=match["sha256"]
                path=Path(match["file"])
                if hash_file(path)!=sha:raise ValueError("Recording checksum changed")
                dest=Path("media/daily")/day/("google-"+sha[:24])/"audio.mp3"
                dest.parent.mkdir(parents=True,exist_ok=True)
                if not dest.exists():dest.write_bytes(path.read_bytes())
                row={k:match[k] for k in ("sense","locale","kind","text","speaker","role")}
                version=max((r["revision"] for r in catalog["recordings"] if identity(r)[:4]==key[:4]),default=0)+1
                row.update(sha256=sha,path=str(dest),revision=version,timings=item["timings"] if item["kind"]=="example" else [])
                catalog["recordings"].append(row)
                receipt=json.loads(Path(match["receipt"]).read_text())
                audit.append({**row,"technical":receipt["technical"],"rights":RIGHTS,"validation":"Whisper Small exact ASR text and measured signal"})
                existing.add(key);count+=1
                save_receipt(Path(match["receipt"]),{**receipt,"status":"candidate"})
        save_receipt(evidence,audit)
        save_receipt(public,catalog)
        print(f"Published {count} recovered Google recordings",flush=True)


if __name__=="__main__":main()
