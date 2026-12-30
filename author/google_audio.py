"""Generate and validate Google Portuguese recordings for original teaching content."""
import argparse
from collections import Counter
import csv
from datetime import datetime
import fcntl
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from urllib.error import HTTPError
import json
from hashlib import sha256
import os
import re
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from zoneinfo import ZoneInfo
from .audio_batch import align
from .production_priority import priorities
from .teaching_queue import entries
from .voice_audition import request_audio
from .voice_preflight import hash_file, normalize_wav, measures, wav_samples, save_receipt

POLICY = {
    ("pt-PT","example"): [("pt-PT-Wavenet-E","primary"),("pt-PT-Wavenet-F","alternate")],
    ("pt-PT","word"): [("pt-PT-Wavenet-E","alternate")],
    ("pt-BR","example"): [("pt-BR-Chirp3-HD-Aoede","alternate"),("pt-BR-Chirp3-HD-Charon","alternate")],
    ("pt-BR","word"): [("pt-BR-Chirp3-HD-Aoede","alternate"),("pt-BR-Chirp3-HD-Charon","alternate")],
}
RIGHTS = "Original instructional text synthesized by Google Cloud Text-to-Speech. Application use under https://cloud.google.com/text-to-speech/docs/basics and Google Cloud terms."


def identity(row):
    return tuple(row[k] for k in ("sense","locale","kind","text","speaker"))


def rate_limit_retry_ready(path):
    if not path.exists(): return False
    receipt=json.loads(path.read_text())
    return receipt.get('status')=='pending' and receipt.get('httpStatus')==429 and time.time()-path.stat().st_mtime>=60


def replacement_targets(collections, catalog, priority, freq):
    """Inventory recorded teaching items without a validated Google reference."""
    covered = {identity(r)[:4] for r in catalog["recordings"] if r["speaker"].startswith(("pt-BR-", "pt-PT-"))}
    targets = {}
    collection_sizes = {}
    for collection in collections:
        for entry in collection:
            key = (entry['id'], entry['locale'])
            collection_sizes[key] = min(collection_sizes.get(key, len(collection)), len(collection))

    def add(sense, locale, kind, text, size):
        if not text or locale not in ("pt-BR", "pt-PT"): return
        key = (sense, locale, kind, text)
        if key in covered: return
        rank = (priority.get((sense, locale), (3, 0)), min(size, collection_sizes.get((sense, locale), size)), -freq.get(sense, 0))
        if key not in targets or rank < targets[key]: targets[key] = rank

    for collection in collections:
        for entry in collection:
            for kind, text in (("word", entry["lemma"]), ("example", entry.get("example", {}).get("sentence"))):
                if entry.get("media", {}).get(kind + "_audio"):
                    add(entry["id"], entry["locale"], kind, text, len(collection))
            comparison = entry.get("comparison")
            if comparison:
                locale = "pt-PT" if entry["locale"] == "pt-BR" else "pt-BR"
                for kind, text in (("word", comparison["lemma"]), ("example", comparison["example"]["sentence"])):
                    if comparison.get(kind + "_audio"):
                        add(entry["id"], locale, kind, text, len(collection))
    for card in json.loads(Path("media/shared-complete-cards.json").read_text())["entries"].values():
        entry = card["entry"]
        add(entry["id"], entry["locale"], "word", entry["lemma"], 100000)
        add(entry["id"], entry["locale"], "example", entry["example"]["sentence"], 100000)
    for row in catalog["recordings"]:
        add(row["sense"], row["locale"], row["kind"], row["text"], 100000)
    return targets, covered


def rate_suffix(rate):
    return f"-rate-{round(rate * 100):03d}"


def replacement_jobs(collections, catalog, folder, priority, freq, recovery_voices=False, wave_recovery_rate=None):
    targets, covered = replacement_targets(collections, catalog, priority, freq)
    jobs = {}
    for key, (rank, size, frequency) in targets.items():
        sense, locale, kind, text = key
        voices = ("pt-BR-Chirp3-HD-Charon", "pt-BR-Chirp3-HD-Aoede") if locale == "pt-BR" else ("pt-PT-Wavenet-E", "pt-PT-Wavenet-F")
        if recovery_voices and locale == "pt-BR":
            # Use additional voices from the same premium family for failed words.
            voices += ("pt-BR-Chirp3-HD-Kore", "pt-BR-Chirp3-HD-Puck", "pt-BR-Chirp3-HD-Fenrir")
        def eligible(voice):
            digest = sha256(json.dumps((text, voice), ensure_ascii=False).encode()).hexdigest()
            if wave_recovery_rate is not None and locale == "pt-PT":
                path = folder / (digest + rate_suffix(wave_recovery_rate) + ".json")
                return not path.exists() or json.loads(path.read_text()).get("status") == "candidate" or rate_limit_retry_ready(path)
            path = folder / (digest + ".json")
            if not path.exists(): return True
            receipt = json.loads(path.read_text())
            if receipt.get("status") == "failed-validation" and "Wavenet" in voice:
                slower = folder / (digest + "-slow.json")
                return not slower.exists() or json.loads(slower.read_text()).get("status") == "candidate" or rate_limit_retry_ready(slower)
            return receipt.get("status") == "candidate" or rate_limit_retry_ready(path)
        voice = next((v for v in voices if eligible(v)), None)
        if voice is None: continue
        row = dict(sense=sense, locale=locale, kind=kind, text=text, speaker=voice, role="primary")
        job = identity(row)
        jobs[job] = (rank, False, False, size, frequency, job, row)
    return jobs, len(targets), len(covered)


def run(args):
    root=Path("private/media-production")
    folder=root/"google-production"
    folder.mkdir(exist_ok=True)
    config=json.loads((folder/"config.json").read_text())
    day=datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat()
    month=day[:7]
    public=Path("media/pronunciations.json")
    catalog=json.loads(public.read_text())
    existing={identity(row) for row in catalog["recordings"]}
    priority=priorities(root/"production-priority.json",day)
    report_path=root/"production-priority.json"
    if report_path.exists():
        report=json.loads(report_path.read_text())
        for position,row in enumerate(report.get("audioUpgradeCandidates",[])):
            rank={"review":0,"buffer":1,"deep-dive":2}.get(row.get("priority"))
            if rank is not None:
                key=(row["id"],row["locale"])
                priority[key]=min(priority.get(key,(3,0)),(rank,position))

    collections=[]
    for p in args.packs or [Path(p) for p in config["packs"]]:
        collections.append(entries(p))
    if args.public_courses:
        # The canonical sense may be Brazilian. The public football selections use PT audio.
        dictionary=json.loads(Path("app/src/public-pt.json").read_text())
        additions=json.loads(Path("app/src/course-additions.json").read_text())
        collections=[[{**dictionary[sense],"locale":"pt-PT"} for sense in ids]
                     for key,ids in additions.items() if key!="public-cidade"]
        available={(r["sense"],r["locale"],r["kind"],r["text"]) for r in catalog["recordings"]}
    with Path("reports/cidade-de-deus-reviewed-senses.csv").open() as f:
        freq={r["entry_id"]:int(r["reviewed_occurrences_only"]) for r in csv.DictReader(f)}
    selected=None
    if args.first_third:
        ranks={}
        for collection in sorted(collections,key=len):
            for entry in collection:
                sense=entry["id"]
                if entry.get("pos","").lower()=="unreviewed" or not entry.get("gloss"): continue
                ready=bool(entry.get("example") and entry.get("pronunciation",{}).get("status")=="verified" and entry.get("media",{}).get("example_audio"))
                rank=(priority.get((sense,entry["locale"]),(3,0)),len(collection),not ready,-freq.get(sense,entry.get("frequency",0)),sense)
                if sense not in ranks or rank<ranks[sense]: ranks[sense]=rank
        ordered=sorted(ranks,key=ranks.get)
        selected=set(ordered[:(len(ordered)+2)//3])
        save_receipt(folder/"first-third-scope.json",{"selectedIds":sorted(selected),"total":len(ordered),"target":len(selected)})
    jobs={}
    profiles=json.loads(Path("media/teaching-profiles.json").read_text())["entries"]
    originals=json.loads(Path("media/original-examples.json").read_text())["entries"]
    primary={(r["sense"],r["locale"],r["kind"],r["text"]) for r in catalog["recordings"] if r.get("role")!="alternate"}
    for collection in sorted(collections,key=len):
        for entry in collection:
            if selected is not None and entry["id"] not in selected: continue
            original=originals.get(entry["id"]+":"+entry["locale"])
            central_example=original and original["lemma"]==entry["lemma"] and not entry.get("example")
            if central_example:
                entry={**entry,"example":original["example"]}
            elif not entry.get("example") or entry.get("pronunciation",{}).get("status")!="verified": continue
            content=[("example",entry["example"]["sentence"]),("word",entry["lemma"])]
            for example in ([] if args.core_only else profiles.get(entry["id"],{}).get("examples",[])):
                sentence=example["sentence"]
                if 4<=len(sentence.split())<=9 and re.fullmatch(r"[^\W\d_]+(?: +[^\W\d_]+)*[.!?]",sentence):
                    content.append(("example",sentence))
            for kind,text in content:
                if args.public_courses:
                    if (entry["id"],entry["locale"],kind,text) in available: continue
                elif not entry.get("media",{}).get("example_audio" if kind=="example" else "word_audio") and (entry["id"],entry["locale"],kind,text) not in primary: continue
                voices=POLICY.get((entry["locale"],kind),[])
                if args.core_only and entry["locale"]=="pt-BR":
                    voices=sorted(voices,key=lambda v:v[0].endswith("Aoede"))
                    # One alternate is sufficient for the initial learning window.
                    done=[(voice,role) for voice,role in voices if (entry["id"],entry["locale"],kind,text,voice) in existing]
                    def rejected(voice):
                        digest=sha256(json.dumps((text,voice),ensure_ascii=False).encode()).hexdigest()
                        path=folder/(digest+".json")
                        return path.exists() and json.loads(path.read_text()).get("status") in ("failed-validation","pending")
                    available=[(voice,role) for voice,role in voices if not rejected(voice)]
                    voices=done[:1] or available[:1] or voices[:1]
                if args.core_only and entry["locale"]=="pt-PT" and kind=="example":
                    voices=voices[:1]
                for voice,role in voices:
                    row=dict(sense=entry["id"],locale=entry["locale"],kind=kind,text=text,speaker=voice,role=role)
                    key=identity(row)
                    if key not in jobs:
                        jobs[key]=(priority.get((entry["id"],entry["locale"]),(3,0)),role!="primary",text not in (entry["example"]["sentence"],entry["lemma"]),len(collection),-freq.get(entry["id"],0),key,row)
    if args.replace_legacy:
        jobs, legacy_missing, google_covered = replacement_jobs(collections, catalog, folder, priority, freq, args.recovery_voices, args.wave_recovery_rate)
    queue=sorted(value for key,value in jobs.items() if key not in existing)
    ledger=folder/"usage.json"
    usage=json.loads(ledger.read_text()) if ledger.exists() else {}
    status={"date":day,"planned":len(jobs),"released":len(jobs)-len(queue),"remaining":len(queue),"monthlyCharacters":usage.get(month,0),"monthlyLimit":config["monthly_characters"]}
    if args.replace_legacy:
        distinct={(value[-1]["text"],value[-1]["speaker"]) for value in queue}
        status.update(legacyMissing=legacy_missing, uniqueRequests=len(distinct), estimatedCharacters=sum(len(text.encode("utf-8")) for text, _ in distinct))
    if not args.apply:
        if args.refresh_report and not (args.first_third or args.core_only or args.locale or args.replace_legacy):
            failed=len([p for p in folder.glob("*.json") if (len(p.stem) in (64,69) or re.fullmatch(r"[a-f0-9]{64}-rate-[0-9]{3}", p.stem)) and json.loads(p.read_text()).get("status")=="failed-validation"])
            _, legacy_missing, google_covered = replacement_jobs(collections, catalog, folder, priority, freq)
            save_receipt(Path("media/audio-production.json"),{**status,"accepted":0,"failed":failed,"googleCovered":google_covered,"recordedItems":google_covered+legacy_missing,"legacyRemaining":legacy_missing})
        print(json.dumps(status)); return
    if args.replace_legacy and not queue:
        print(json.dumps(status)); return
    env={**os.environ,"CLOUDSDK_CONFIG":config["gcloud_config"],"CLOUDSDK_PYTHON":config["python"]}
    token=subprocess.check_output([config["gcloud"],"auth","application-default","print-access-token"],env=env,text=True).strip()
    os.environ["GOOGLE_TTS_ACCESS_TOKEN"]=token
    os.environ["GOOGLE_TTS_QUOTA_PROJECT"]=config["project"]
    ffmpeg=subprocess.check_output([config["python"],"-c","import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],text=True).strip()
    pending=[]
    budget_lock=Lock()
    slots=0
    # Group identical text and voice before generating so each actual clip is billed once.
    groups={}
    for _,_,_,_,_,key,row in queue:
        if args.locale and row["locale"]!=args.locale: continue
        groups.setdefault(key[-2:],[]).append(row)

    def render(group):
        nonlocal slots
        row=group[0]
        digest=sha256(json.dumps((row["text"],row["speaker"]),ensure_ascii=False).encode()).hexdigest()
        receipt_path=folder/(digest+".json")
        target=folder/(digest+".mp3")
        speaking_rate=None
        if args.wave_recovery_rate is not None and row["locale"] == "pt-PT":
            speaking_rate = args.wave_recovery_rate
            suffix = rate_suffix(speaking_rate)
            receipt_path = folder / (digest + suffix + ".json")
            target = folder / (digest + suffix + ".mp3")
        elif receipt_path.exists() and json.loads(receipt_path.read_text()).get("status")=="failed-validation":
            if "Wavenet" not in row["speaker"]: return []
            speaking_rate=0.9
            receipt_path=folder/(digest+"-slow.json")
            target=folder/(digest+"-slow.mp3")
        elif args.retry:
            return []
        cached=receipt_path.exists() and not rate_limit_retry_ready(receipt_path)
        with budget_lock:
            if args.limit and slots>=args.limit: return []
            if cached:
                receipt=json.loads(receipt_path.read_text())
                if receipt.get("status") in ("pending","failed-validation"): return []
                if receipt.get("sha256")!=hash_file(target): raise ValueError("Recording checksum changed")
            slots+=1
        if not cached:
            audition=root/"auditions/google"/row["speaker"]/(sha256(row["text"].encode()).hexdigest()+".mp3")
            if audition.exists() and speaking_rate is None:
                recorded=json.loads(audition.with_suffix(".json").read_text())
                if recorded.get("sha256")!=hash_file(audition): raise ValueError("Audition checksum changed")
                raw=audition.read_bytes()
            else:
                cost=len(row["text"].encode("utf-8"))
                with budget_lock:
                    if usage.get(month,0)+cost>config["monthly_characters"]: return []
                    usage[month]=usage.get(month,0)+cost
                    save_receipt(ledger,usage)
                    save_receipt(receipt_path,{"status":"pending","characters":cost,"month":month})
                try: raw=request_audio("google",row["locale"],row["speaker"],row["text"],speaking_rate)
                except HTTPError as error:
                    # An explicit rejection did not return a recording. Preserve the receipt for inspection.
                    save_receipt(receipt_path,{"status":"pending","characters":cost,"month":month,"httpStatus":error.code})
                    print("Google rejected request:",error.code,flush=True)
                    return []
                except Exception as error:
                    print("Google request stopped:",type(error).__name__,flush=True)
                    return []
            with TemporaryDirectory(dir=folder) as temp:
                temp=Path(temp)
                source=temp/"raw.mp3";source.write_bytes(raw)
                wav=temp/"raw.wav";normal=temp/"normal.wav";encoded=temp/"out.mp3";decoded=temp/"decoded.wav"
                def convert(*params):
                    subprocess.run([ffmpeg,"-loglevel","error",*map(str,params)],check=True)
                try:
                    convert("-i",source,"-ac",1,"-ar",24000,wav)
                    normalize_wav(wav,normal)
                    convert("-i",normal,"-ac",1,"-b:a","80k",encoded)
                    convert("-i",encoded,"-ac",1,decoded)
                    stats=measures(*wav_samples(decoded))
                except (ValueError,subprocess.CalledProcessError):
                    save_receipt(receipt_path,{"status":"failed-validation"})
                    return []
                encoded.replace(target)
                receipt={"status":"candidate","sha256":hash_file(target),"technical":stats,"speakingRate":speaking_rate or 1.0}
                save_receipt(receipt_path,receipt)
        return [{**item,"file":str(target.resolve()),"receipt":str(receipt_path.resolve()),"sha256":hash_file(target)} for item in group]

    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        for result in executor.map(render,groups.values()):
            pending.extend(result)
    print(f"Prepared {len(pending)} candidates for speech validation.",flush=True)
    report=folder/(day+"-"+datetime.now().strftime("%H%M%S%f")+"-alignment.json")
    save_receipt(report,pending)
    if pending:
        subprocess.run([config["asr_python"],"-m","author.audio_batch","--align",str(report),"--model",str(args.asr_model or config["asr_model"]),"--ffmpeg",ffmpeg],check=True)
    evidence_path=Path("reports/google-pronunciations.json")
    evidence=json.loads(evidence_path.read_text()) if evidence_path.exists() else []
    accepted=0
    for item in json.loads(report.read_text()):
        if not item["exact"] or (item["kind"]=="example" and not item["timings"]):
            receipt=Path(item["receipt"])
            previous=json.loads(receipt.read_text())
            save_receipt(receipt,{**previous,"status":"failed-validation"})
            continue
        key=identity(item)
        if key in existing: continue
        digest=item["sha256"]
        if hash_file(Path(item["file"]))!=digest: raise ValueError("Recording checksum changed")
        dest=Path("media/daily")/day/("google-"+digest[:24])/"audio.mp3"
        dest.parent.mkdir(parents=True,exist_ok=True)
        if not dest.exists(): dest.write_bytes(Path(item["file"]).read_bytes())
        version=max((row["revision"] for row in catalog["recordings"] if identity(row)[:4]==key[:4]),default=0)+1
        row={k:item[k] for k in ("sense","locale","kind","text","speaker","role")}
        row.update(sha256=digest,path=str(dest),revision=version,timings=item["timings"] if item["kind"]=="example" else [])
        catalog["recordings"].append(row)
        evidence.append({**row,"technical":json.loads(Path(item["receipt"]).read_text())["technical"],"rights":RIGHTS,"validation":"Exact ASR text and measured signal"})
        existing.add(key);accepted+=1
    save_receipt(evidence_path,evidence)
    save_receipt(public,catalog)
    status.update(released=sum(key in existing for key in jobs),remaining=sum(key not in existing for key in jobs),monthlyCharacters=usage.get(month,0),accepted=accepted)
    save_receipt(folder/"coverage.json",status)
    failed=len([p for p in folder.glob("*.json") if (len(p.stem) in (64,69) or re.fullmatch(r"[a-f0-9]{64}-rate-[0-9]{3}", p.stem)) and json.loads(p.read_text()).get("status")=="failed-validation"])
    if args.first_third or args.core_only or args.locale or args.replace_legacy:
        save_receipt(folder/"focused-coverage.json",{**status,"failed":failed})
    else:
        _, legacy_missing, google_covered = replacement_jobs(collections, catalog, folder, priority, freq)
        save_receipt(Path("media/audio-production.json"),{**status,"failed":failed,"googleCovered":google_covered,"recordedItems":google_covered+legacy_missing,"legacyRemaining":legacy_missing})
    print(json.dumps(status))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packs",nargs="*",type=Path)
    parser.add_argument("--limit",type=int,default=0)
    parser.add_argument("--workers",type=int,default=4)
    parser.add_argument("--first-third",action="store_true")
    parser.add_argument("--core-only",action="store_true")
    parser.add_argument("--public-courses",action="store_true",help="Only missing European Portuguese public course references.")
    parser.add_argument("--locale",choices=["pt-BR","pt-PT"])
    parser.add_argument("--apply",action="store_true")
    parser.add_argument("--refresh-report",action="store_true")
    parser.add_argument("--replace-legacy",action="store_true",help="Replace already-recorded original teaching content with one Google reference per missing sense, locale and text.")
    parser.add_argument("--recovery-voices", action="store_true", help="Try additional premium Brazilian voices on legacy items.")
    parser.add_argument("--wave-recovery-rate", type=float, choices=[0.85, 0.95, 1.05], help="Try a separate European WaveNet delivery rate on legacy items.")
    parser.add_argument("--asr-model", type=Path, help="Override the locally pinned recognition model for this batch.")
    parser.add_argument("--retry",action="store_true",help="Retry failed WaveNet recipes at 0.9 speed once.")
    args=parser.parse_args()
    if args.public_courses:
        if args.packs or args.replace_legacy or args.first_third or args.locale=="pt-BR": parser.error("Public selection requires its own scope")
        args.core_only=True
    if (args.recovery_voices or args.wave_recovery_rate) and not args.replace_legacy: parser.error("Voice and rate recovery require --replace-legacy")
    if args.limit<0 or not 1<=args.workers<=8: parser.error("Use a nonnegative limit and one to eight workers")
    with Path("private/media-production/.audio-only.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        run(args)
