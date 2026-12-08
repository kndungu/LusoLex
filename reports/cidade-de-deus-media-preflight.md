# Film pilot voice evaluation

Piper 1.9.0 produced ten local MP3 samples using Cadu for Brazilian Portuguese and Tugão for European Portuguese. They are mono files encoded at 80 kbps. Each decoded successfully, was checked for silence and digital clipping, and has a SHA-256 receipt. A second run reused the exact bytes for all ten. Only isolated word forms and original examples were provided to the local engine. The run had no paid calls. [Piper release](https://pypi.org/project/piper-tts/1.9.0/) · [Technical receipts](cidade-de-deus-voice-evaluation.json)

The pinned model repository revision is `7e394cbe8861b97c4b4bccbae60f2ce57dcd916f`. The two model cards describe CC0 Portuguese training sets. Cadu uses the CC0 rdh base. Tugão uses a base trained on the Hi-Fi TTS dataset, credited to NVIDIA and licensed CC BY 4.0. The sample bundle includes these credits. [Cadu model card](https://huggingface.co/rhasspy/piper-voices/raw/main/pt/pt_BR/cadu/medium/MODEL_CARD) · [Tugão model card](https://huggingface.co/rhasspy/piper-voices/raw/main/pt/pt_PT/tug%C3%A3o/medium/MODEL_CARD) · [Hi-Fi TTS dataset and credits](https://www.openslr.org/109/)

Two entries need particular attention in listening review:

- The default PT-PT phonemizer produced a different unstressed vowel for *autocarro* from the Infopédia reference. The bundle includes a variant with the reference vowel. [Infopédia pronunciation](https://www.infopedia.pt/dicionarios/lingua-portuguesa/autocarro)
- The default PT-BR phonemizer inserted a separate consonant in *vam'bora*. A second sample targets the reference pronunciation published for the spelling *vambora*. [Brazilian Portuguese pronunciation reference](https://en.wiktionary.org/wiki/vambora)

[Dictionary pronunciation references](cidade-de-deus-pronunciation-references.tsv) are tracked independently from the generated speech. Listening and naturalness review remain pending. The audio files are evaluation samples. The text draft remains available for study while the full pilot is reviewed.

## Local speech recognition

The local Whisper base model heard the hashed MP3s without access to their reference text. It recovered every word in five of the ten initial clips, all from Cadu. The isolated default *vam'bora* was transcribed as *vamos embora*. In the follow-up comparison, the default *vam'bora* sentence was the only one of four clips recovered in full. Its pronunciation-targeted variant produced three word errors. Keep the default Cadu rendering for the next listening check. [Whisper base model](https://huggingface.co/Systran/faster-whisper-base) · [Initial results](cidade-de-deus-voice-asr.json) · [Sentence results](cidade-de-deus-voice-context-asr.json)

Neither Tugão sentence variant yielded *autocarro*. A separate on-device check with the macOS European Portuguese voice Joana recovered the word in its sentence, with errors elsewhere in that sentence. Joana's generated files stayed on the test Mac. Both European Portuguese voices still need listening review. The recognition scores measure the recovered words and do not establish accent, pronunciation accuracy, or naturalness. [Joana recognition results](cidade-de-deus-joana-local-asr.json) · [Apple macOS Tahoe license, section 2F](https://www.apple.com/legal/sla/docs/macOSTahoe.pdf#page=3)
