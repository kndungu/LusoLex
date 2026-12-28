"""Render cleared Cadu citation pronunciations for the focused vocabulary window."""
import argparse
from collections import defaultdict
from datetime import datetime
import fcntl
import json
from hashlib import sha256
from pathlib import Path
import subprocess
from zoneinfo import ZoneInfo
from .teaching_queue import entries
from .voice_preflight import run, save_receipt, hash_file


def prepare():
    root=Path("private/media-production")
    scope=set(json.loads((root/"google-production/first-third-scope.json").read_text())["selectedIds"])
    cfg=json.loads((root/"google-production/config.json").read_text())
    local=json.loads((root/"config.json").read_text())
    catalog=json.loads(Path("media/pronunciations.json").read_text())["recordings"]
    shared=json.loads(Path("media/shared-complete-cards.json").read_text())["entries"]
    existing={(r["sense"],r["locale"],r["kind"],r["text"]) for r in catalog if r.get("role")!="alternate"}
    groups=defaultdict(set)
    for p in cfg["packs"]:
        for e in entries(Path(p)):
            if e["id"] not in scope or e["locale"]!="pt-BR" or e.get("pos","").lower()=="unreviewed":continue
            if e.get("media",{}).get("word_audio") or (e["id"],e["locale"],"word",e["lemma"]) in existing:continue
            if f'{e["id"]}:{e["locale"]}' in shared:continue
            groups[e["lemma"]].add(e["id"])
    folder=root/"first-third-words"
    folder.mkdir(exist_ok=True)
    jobs=[{"id":"window-"+sha256(text.encode()).hexdigest()[:20],"voice":"pt_BR-cadu-medium","locale":"pt-BR","role":"word_audio","text":text} for text in sorted(groups)]
    print(f"Preparing {len(jobs)} distinct primary word pronunciations for {sum(map(len,groups.values()))} senses.",flush=True)
    records=run(jobs,Path(local["models"]),folder)
    pinned=json.loads(Path("reports/cidade-de-deus-voice-evaluation.json").read_text())["samples"]
    candidates=[]
    for receipt in records:
        if not any(row["voice"]==receipt["voice"] and row["model_sha256"]==receipt["model_sha256"] and row["config_sha256"]==receipt["config_sha256"] for row in pinned):
            raise ValueError("Uncleared model")
        candidates.append({"text":receipt["text"],"file":str((folder/receipt["asset"]).resolve()),"receipt":receipt,"senses":sorted(groups[receipt["text"]])})
    report=folder/"alignment.json"
    save_receipt(report,candidates)
    ffmpeg=subprocess.check_output([cfg["python"],"-c","import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],text=True).strip()
    if candidates:subprocess.run([cfg["asr_python"],"-m","author.audio_batch","--align",str(report),"--model",cfg["asr_model"],"--ffmpeg",ffmpeg],check=True)
    return report


def publish(report):
    day=datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat()
    public=Path("media/pronunciations.json")
    evidence=Path("reports/first-third-word-audio.json")
    with Path("private/media-production/.audio-only.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        catalog=json.loads(public.read_text())
        audit=json.loads(evidence.read_text()) if evidence.exists() else []
        count=0
        data=json.loads(report.read_text())
        for item in data:
            if not item["exact"]:continue
            sha=hash_file(Path(item["file"]))
            if sha!=item["receipt"]["output_sha256"]:raise ValueError("Recording checksum changed")
            dest=Path("media/daily")/day/("window-"+sha[:24])/"audio.mp3"
            for sense in item["senses"]:
                matched=[row for row in catalog["recordings"] if row["sense"]==sense and row["locale"]=="pt-BR" and row["kind"]=="word" and row["text"]==item["text"]]
                if any(row.get("role")!="alternate" for row in matched):continue
                dest.parent.mkdir(parents=True,exist_ok=True)
                if not dest.exists():dest.write_bytes(Path(item["file"]).read_bytes())
                row=dict(sense=sense,locale="pt-BR",kind="word",text=item["text"],speaker="pt_BR-cadu-medium",role="primary",revision=max((r["revision"] for r in matched),default=0)+1,sha256=sha,path=str(dest),timings=[])
                catalog["recordings"].append(row)
                audit.append({**row,"technical":{k:item["receipt"][k] for k in ("duration_ms","peak_dbfs","rms_dbfs","model_sha256","config_sha256","recipe_sha256")},"validation":"Exact ASR text and measured signal","rights":"Original vocabulary citation form, pinned Piper Cadu evaluation with CC0 dataset and model evidence."})
                count+=1
        save_receipt(evidence,audit)
        save_receipt(public,catalog)
        print(f"Published {count} primary word pronunciations. {sum(not x['exact'] for x in data)} distinct words need repair.",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply",action="store_true")
    args=parser.parse_args()
    if not args.apply:parser.error("Use --apply for local rendering.")
    publish(prepare())
