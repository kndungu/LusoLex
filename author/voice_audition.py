"""Prepare private provider comparisons. Network requests require --apply."""
import argparse
from base64 import b64decode
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from urllib.request import Request, urlopen
from xml.sax.saxutils import escape

from .voice_preflight import save_receipt


def request_audio(provider, locale, speaker, text, speaking_rate=None):
    if provider == "azure":
        region = os.environ["AZURE_SPEECH_REGION"]
        if not re.fullmatch("[a-z0-9]+", region):
            raise ValueError("Invalid Azure region")
        body = f'<speak version="1.0" xml:lang="{locale}"><voice name="{speaker}">{escape(text)}</voice></speak>'
        request = Request(f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1",
                          data=body.encode(), headers={
                              "Content-Type": "application/ssml+xml",
                              "Ocp-Apim-Subscription-Key": os.environ["AZURE_SPEECH_KEY"],
                              "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3"})
    else:
        body = json.dumps({"input": {"text": text}, "voice": {"languageCode": locale, "name": speaker},
                           "audioConfig": {"audioEncoding": "MP3", **({"speakingRate": speaking_rate} if speaking_rate is not None else {})}})
        request = Request("https://texttospeech.googleapis.com/v1/text:synthesize", data=body.encode(),
                          headers={"Authorization": "Bearer " + os.environ["GOOGLE_TTS_ACCESS_TOKEN"],
                                   "Content-Type": "application/json",
                                   **({"x-goog-user-project": os.environ["GOOGLE_TTS_QUOTA_PROJECT"]} if os.environ.get("GOOGLE_TTS_QUOTA_PROJECT") else {})})
    with urlopen(request, timeout=40) as response:
        payload = response.read()
    return payload if provider == "azure" else b64decode(json.loads(payload)["audioContent"], validate=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", choices=["azure","google"])
    parser.add_argument("voice", help="Full provider voice name including locale")
    parser.add_argument("texts", type=Path, help="JSON array of original audition prompts")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"pt-(?:BR|PT)-[A-Za-z0-9-]+",args.voice):
        parser.error("Choose a Portuguese provider voice.")
    texts = json.loads(args.texts.read_text())
    if not isinstance(texts,list) or not 1<=len(texts)<=32 or not all(isinstance(t,str) and 0<len(t)<=400 for t in texts):
        parser.error("Provide up to 32 short prompts.")
    root = Path("private/media-production/auditions") / args.provider / args.voice
    for text in texts:
        key = sha256(text.encode()).hexdigest()
        output = root / (key+".mp3")
        receipt = root / (key+".json")
        if output.exists() and receipt.exists():
            if json.loads(receipt.read_text()).get("sha256") == sha256(output.read_bytes()).hexdigest():
                continue
        if receipt.exists() or output.exists():
            raise ValueError("Check prior provider outcome before retrying " + key)
        if args.apply:
            root.mkdir(parents=True,exist_ok=True)
            with receipt.open("x") as pending:
                json.dump({"status":"pending","text":text},pending)
            data = request_audio(args.provider,args.voice[:5],args.voice,text)
            if len(data)<256: raise ValueError("Incomplete audio response")
            output.write_bytes(data)
            save_receipt(receipt,{"status":"candidate","text":text,"sha256":sha256(data).hexdigest()})
    print(args.provider,args.voice,len(texts),"prompts",sum(map(len,texts)),"characters",
          "private audition" if args.apply else "dry run")


if __name__=="__main__":
    main()
