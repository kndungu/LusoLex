"""Report readiness in the private focused audio window without publishing sense IDs."""
import json
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from .teaching_queue import entries
from .voice_preflight import save_receipt


def main():
    root=Path("private/media-production/google-production")
    scope=json.loads((root/"first-third-scope.json").read_text())
    target=set(scope["selectedIds"])
    config=json.loads((root/"config.json").read_text())
    catalog=json.loads(Path("media/pronunciations.json").read_text())["recordings"]
    shared=json.loads(Path("media/shared-complete-cards.json").read_text())["entries"]
    original=json.loads(Path("media/original-examples.json").read_text())["entries"]
    records={(r["sense"],r["locale"],r["kind"],r["text"]) for r in catalog if r.get("role")!="alternate"}
    cloud={(r["sense"],r["locale"],r["kind"],r["text"]) for r in catalog if r["speaker"].startswith("pt-")}
    words=set()
    sentences=set()
    prepared=set()
    enhanced=set()
    for path in config["packs"]:
        for entry in entries(Path(path)):
            sense=entry["id"]
            locale=entry["locale"]
            if sense not in target:continue
            media=entry.get("media",{})
            word=(sense,locale,"word",entry["lemma"])
            if media.get("word_audio") or word in records or sense+":"+locale in shared:words.add(sense)
            teaching=entry.get("example") or original.get(sense+":"+locale,{}).get("example")
            if teaching:
                example=(sense,locale,"example",teaching["sentence"])
                if media.get("example_audio") or example in records or sense+":"+locale in shared:sentences.add(sense)
                if (media.get("example_audio") and media.get("word_audio") and entry.get("pronunciation",{}).get("status")=="verified"):prepared.add(sense)
                if example in cloud:enhanced.add(sense)
    result={"date":datetime.now(ZoneInfo("Europe/Lisbon")).date().isoformat(),
            "target":len(target),"total":scope["total"],"wordPronunciations":len(words),
            "sentenceRecordings":len(sentences),"preparedPairs":len(prepared),
            "wordAndSentence":len(words&sentences),"premiumSentenceSenses":len(enhanced)}
    save_receipt(root/"first-third-report.json",result)
    print(json.dumps(result))


if __name__=="__main__":main()
