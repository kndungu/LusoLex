"""Generate independent pronunciation releases from original teaching recipes."""
import argparse
import csv
from datetime import datetime
import hashlib
import fcntl
import json
from pathlib import Path
import shutil
import subprocess
from zoneinfo import ZoneInfo
from .media_day import MediaDay
from .production_priority import priorities
from .voice_preflight import hash_file, save_receipt
from .voice_intelligibility import words, verify_local_model


def repeated_word_match(reference, recognised):
    expected = words(reference)
    actual = words(recognised)
    return bool(expected) and actual in (expected * 2, expected * 3)


def align(model_path, path, ffmpeg, repeat_words=False, one_reference=False):
    import numpy as np
    from faster_whisper import WhisperModel
    verify_local_model(model_path)
    model = WhisperModel(str(model_path), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    jobs = json.loads(path.read_text())
    covered = set()
    for index,item in enumerate(jobs):
        identities = {(match["sense"], match["locale"], match["kind"], match["text"])
                      for match in item.get("matches", [])}
        if one_reference and identities and identities <= covered:
            item["skipped"] = "Already validated another recording of this exact item in this pass"
            continue
        if item.get("exact") is True: continue
        pcm = subprocess.check_output([ffmpeg,"-loglevel","error","-i",item["file"],"-ac","1","-ar","16000","-f","f32le","-"])
        samples=np.frombuffer(pcm,dtype="<f4")
        receipt=item.get("receipt")
        isolated=item.get("kind")=="word" or (isinstance(receipt,dict) and receipt.get("role")=="word_audio")
        if isolated:
            # Citation words need no alignment. Modest silence helps the decoder
            # retain brief syllables, without giving it the target text.
            samples=np.pad(samples,(3200,3200))
            if repeat_words:
                # Duplicate the exact clip for recognition only. No target text enters the decoder.
                samples=np.tile(samples, 3)
        segments, _ = model.transcribe(samples, language="pt", word_timestamps=not isolated, condition_on_previous_text=False, beam_size=5)
        decoded=list(segments)
        tokens = [w for s in decoded for w in s.words or []]
        recognised=" ".join(s.text.strip() for s in decoded) if isolated else " ".join(w.word for w in tokens)
        matches = repeated_word_match(item["text"], recognised) if isolated and repeat_words else words(recognised) == words(item["text"])
        spans = [{"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)} for w in tokens]
        item.update(exact=matches, recognised=recognised, timings=spans if matches and len(spans)==len(words(item["text"])) and all(w["end"]>w["start"] for w in spans) else [])
        if matches and (isolated or item["timings"]):
            covered.update(identities)
        if (index+1)%25==0: save_receipt(path,jobs)

    save_receipt(path, jobs)


def signature_for(sense, locale, kind, text, voice):
    return json.dumps([sense,locale,kind,text,voice],ensure_ascii=False)


def run(args, retry_candidates=None):
    retry_pass = retry_candidates is not None
    project = Path.cwd()
    root = project / "private/media-production"
    work = MediaDay(root, project)
    day = datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat()
    catalog_path = project / "media/pronunciations.json"
    catalog = json.loads(catalog_path.read_text())
    shared = json.loads((project / "media/shared-complete-cards.json").read_text())["entries"]
    existing = {(r["sense"],r["locale"],r["kind"],r["text"]) for r in catalog["recordings"]}
    priority = priorities(root / "production-priority.json",day)
    with (project / "reports/cidade-de-deus-reviewed-senses.csv").open() as f:
        freq = {r["entry_id"]:int(r["reviewed_occurrences_only"]) for r in csv.DictReader(f)}
    failures_path = root / "audio-only/failures.json"
    failures = set(json.loads(failures_path.read_text())) if failures_path.exists() else set()
    candidates = []
    for job in work.jobs.values():
        if job["kind"] != "audio": continue
        sense, locale = job["entry_id"], job["locale"]
        kind = "word" if job["role"]=="word_audio" else "example"
        if (sense,locale,kind,job["text"]) in existing: continue
        signature = signature_for(sense,locale,kind,job["text"],job["voice"])
        if retry_pass and signature not in retry_candidates: continue
        if signature in failures and not (args.retry or retry_pass): continue
        card = shared.get(sense+":"+locale)
        if card and (kind=="word" or not args.align_existing): continue
        if args.align_only and not card: continue
        candidates.append((priority.get((sense,locale),(2,0)),bool(card),-freq.get(sense,0),sense,kind,job,card))
    candidates.sort(key=lambda t:t[:5])
    pending = []
    evidence = json.loads((project / "reports/cidade-de-deus-voice-evaluation.json").read_text())["samples"]
    for _,_,_,sense,kind,job,card in candidates[:args.limit or None]:
        locale = job["locale"]
        if card:
            asset = card[kind]
            if card["entry"]["example"]["sentence"] != job["text"]: continue
            pending.append(dict(sense=sense,kind=kind,locale=locale,text=job["text"],speaker="Original",job=job["id"],file=str(project/asset["path"]),asset=asset))
            continue
        retry = signature_for(sense, locale, kind, job["text"], job["voice"]) in failures
        key = hashlib.sha256((sense+locale+kind+job["text"]+job["voice"]+str(retry)).encode()).hexdigest()[:20]
        voice = job["voice"]
        folder = root / "audio-only"
        folder.mkdir(exist_ok=True)
        request = folder / (key+".jobs.json")
        save_receipt(request,[dict(job,id="audio-"+key,length_scale=1.12 if retry else 1.0)])
        result = subprocess.run([work.config["tts_python"],"-m","author.voice_preflight","--jobs",str(request),"--models",work.config["models"],"--output",str(folder),"--apply"],check=True,capture_output=True,text=True)
        receipt=json.loads(result.stdout)["samples"][0]
        cleared = voice=="pt_BR-cadu-medium" and any(r["voice"]==voice and r["model_sha256"]==receipt["model_sha256"] and r["config_sha256"]==receipt["config_sha256"] for r in evidence)
        pending.append(dict(sense=sense,kind=kind,locale=locale,text=job["text"],speaker=voice,file=str(folder/receipt["asset"]),receipt=receipt,cleared=cleared))
    report=root/"audio-only"/(day+"-"+datetime.now().strftime("%H%M%S%f")+"-alignment.json")
    report.parent.mkdir(exist_ok=True)
    save_receipt(report,pending)
    ffmpeg=subprocess.check_output([work.config["tts_python"],"-c","import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],text=True).strip()
    if pending:
        subprocess.run([args.asr_python,"-m","author.audio_batch","--align",str(report),"--model",args.model,"--ffmpeg",ffmpeg],check=True)
    accepted=0
    retries=set()
    for item in json.loads(report.read_text()):
        if not item["exact"] or (item["kind"]=="example" and not item["timings"]):
            if item.get("asset"):
                failures.add(signature_for(item["sense"],item["locale"],item["kind"],item["text"],work.jobs[item["job"]]["voice"]))
            if item.get("receipt"):
                signature = signature_for(item["sense"],item["locale"],item["kind"],item["text"],item["speaker"])
                if signature not in failures: retries.add(signature)
                failures.add(signature)
            continue
        if not (item.get("cleared") or item.get("asset")): continue
        sha=hash_file(Path(item["file"]))
        if item.get("asset"):
            asset=item["asset"]
            if sha!=asset["sha256"]: raise ValueError("Existing recording digest mismatch")
        else:
            target=Path("media/daily")/day/("audio-only-"+sha[:24])/"audio.mp3"
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(item["file"],target)
            asset=dict(sha256=sha,path=str(target))
        row={k:item[k] for k in ("sense","kind","locale","text","speaker")}
        row.update(asset,revision=1,timings=item["timings"] if item["kind"]=="example" else [])
        catalog["recordings"].append(row)
        accepted+=1
    save_receipt(failures_path, sorted(failures))
    save_receipt(catalog_path,catalog)
    if retries and not retry_pass:
        run(args, retries)
    print(f"Checked {len(pending)} recordings, staged {accepted} releases.")
    if not retry_pass:
        published = json.loads(catalog_path.read_text())["recordings"]
        available = {(row["sense"],row["locale"],row["kind"],row["text"]) for row in published}
        for card in shared.values():
            entry = card["entry"]
            available.add((entry["id"],entry["locale"],"word",entry["lemma"]))
            available.add((entry["id"],entry["locale"],"example",entry["example"]["sentence"]))
        waiting = []
        for job in work.jobs.values():
            if job["kind"] != "audio":
                continue
            kind = "word" if job["role"]=="word_audio" else "example"
            if (job["entry_id"],job["locale"],kind,job["text"]) not in available:
                waiting.append(job["id"])
        status = {"date":day,"pendingRecipeIds":waiting,
                  "timedExamples":sum(bool(row.get("timings")) for row in published),
                  "priorityReportAvailable":(root/"production-priority.json").exists()}
        save_receipt(root/"audio-only/coverage.json",status)
        print(f"{len(waiting)} planned clips still need release. {status['timedExamples']} examples have timings.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit",type=int,default=0)
    parser.add_argument("--align-existing",action="store_true")
    parser.add_argument("--align-only",action="store_true")
    parser.add_argument("--retry",action="store_true",help="Recheck previously failed candidates")
    parser.add_argument("--asr-python")
    parser.add_argument("--model",required=True)
    parser.add_argument("--align",type=Path)
    parser.add_argument("--ffmpeg")
    parser.add_argument("--repeat-words", action="store_true", help="Validate brief citation words using repeated identical audio.")
    parser.add_argument("--one-reference", action="store_true", help="Stop testing alternative recordings after validating the exact item.")
    args=parser.parse_args()
    if args.align: align(Path(args.model),args.align,args.ffmpeg,args.repeat_words,args.one_reference)
    else:
        if args.limit < 0 or not args.asr_python:
            parser.error("Provide an ASR Python and a nonnegative limit.")
        with Path("private/media-production/.audio-only.lock").open("a") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            run(args)
