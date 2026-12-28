"""Generate and validate audio for centrally authored original examples."""
import argparse
from datetime import datetime
import fcntl
import json
from hashlib import sha256
from pathlib import Path
import subprocess
from zoneinfo import ZoneInfo
from .voice_preflight import run, save_receipt, hash_file


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True)
    args = parser.parse_args()
    root = Path("private/media-production")
    cfg = json.loads((root/"google-production/config.json").read_text())
    local = json.loads((root/"config.json").read_text())
    originals = json.loads(Path("media/original-examples.json").read_text())["entries"]
    folder = root/"priority-examples"
    folder.mkdir(exist_ok=True)
    jobs = [{"id":sense.split(":")[0],"voice":"pt_BR-cadu-medium","locale":"pt-BR",
             "role":"example_audio","text":row["example"]["sentence"]} for sense,row in originals.items()]
    records = run(jobs,Path(local["models"]),folder)
    pinned = json.loads(Path("reports/cidade-de-deus-voice-evaluation.json").read_text())["samples"]
    candidates = []
    for receipt,job in zip(records,jobs,strict=True):
        if not any(all(row[k]==receipt[k] for k in ("voice","model_sha256","config_sha256")) for row in pinned):
            raise ValueError("Uncleared model")
        if job["text"] != receipt["text"]:
            raise ValueError("Unexpected rendering order")
        candidates.append({"sense":job["id"],"kind":"example","text":receipt["text"],
                           "file":str((folder/receipt["asset"]).resolve()),"receipt":receipt})
    report = folder/"alignment.json"
    save_receipt(report,candidates)
    ffmpeg = subprocess.check_output([cfg["python"],"-c","import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],text=True).strip()
    subprocess.run([cfg["asr_python"],"-m","author.audio_batch","--align",str(report),"--model",args.model,"--ffmpeg",ffmpeg],check=True)
    day = datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat()
    public=Path("media/pronunciations.json")
    evidence=Path("reports/priority-example-audio.json")
    with (root/".audio-only.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        catalog=json.loads(public.read_text())
        audit=json.loads(evidence.read_text()) if evidence.exists() else []
        count=0
        for item in json.loads(report.read_text()):
            if not item["exact"] or not item["timings"]:continue
            matched=[r for r in catalog["recordings"] if (r["sense"],r["locale"],r["kind"],r["text"])==(item["sense"],"pt-BR","example",item["text"])]
            if any(r.get("role")!="alternate" for r in matched):continue
            digest=hash_file(Path(item["file"]))
            if digest!=item["receipt"]["output_sha256"]:raise ValueError("Recording checksum changed")
            dest=Path("media/daily")/day/("window-example-"+digest[:24])/"audio.mp3"
            dest.parent.mkdir(parents=True,exist_ok=True)
            if not dest.exists():dest.write_bytes(Path(item["file"]).read_bytes())
            row=dict(sense=item["sense"],locale="pt-BR",kind="example",text=item["text"],speaker="pt_BR-cadu-medium",role="primary",revision=max((r["revision"] for r in matched),default=0)+1,sha256=digest,path=str(dest),timings=item["timings"])
            catalog["recordings"].append(row)
            audit.append({**row,"technical":{k:item["receipt"][k] for k in ("duration_ms","peak_dbfs","rms_dbfs","model_sha256","config_sha256","recipe_sha256")},"validation":"Exact ASR text, word timings and measured signal","rights":"Original teaching sentence; pinned Piper Cadu voice."})
            count+=1
        save_receipt(evidence,audit)
        save_receipt(public,catalog)
        print(f"Published {count} original example recordings",flush=True)


if __name__=="__main__":main()
