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
from .google_audio import identity,RIGHTS


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model",required=True)
    parser.add_argument("--lane",choices=["local","google"],required=True)
    args=parser.parse_args()
    root=Path("private/media-production")
    folder=root/"google-production"
    cfg=json.loads((folder/"config.json").read_text())
    scope=set(json.loads((folder/"first-third-scope.json").read_text())["selectedIds"])
    catalog=json.loads(Path("media/pronunciations.json").read_text())
    existing={identity(r) for r in catalog["recordings"]}
    if args.lane=="local":
        source=root/"first-third-words/alignment.json"
        candidates=[r for r in json.loads(source.read_text()) if not r.get("exact")]
    else:
        grouped=defaultdict(list)
        for path in folder.glob("*alignment.json"):
            for item in json.loads(path.read_text()):
                if item["sense"] not in scope or identity(item) in existing:continue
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
    report=(root/"first-third-words/small-recheck.json") if args.lane=="local" else folder/"small-recheck.json"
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
