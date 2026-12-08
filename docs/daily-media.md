# Daily media workbench

Open [Daily media](http://127.0.0.1:4173/media-today/) while LusoLex is running through `python3 serve.py`. The starter queue covers 14 reviewed Cidade de Deus senses outside the pilot. Seven have illustration prompts. All 14 have one Brazilian Portuguese word and one original example ready for candidate recording.

1. Choose a size for today's batch. The default is **one image and four clips**. Set either lane to zero to skip it for the day, or pick a smaller batch. **Start batch** fixes today's assignments in the Europe/Lisbon timezone. Reopening the workbench resumes that batch.
2. Select **Render today’s audio locally** to generate just the assigned clips with Piper and the configured Cadu model. Listen to the candidates before approving them. For an illustration, copy the prompt, generate or create the image in your chosen tool, and upload the square PNG master. LusoLex checks the PNG and builds the 768 px WebP preview.
3. Use **Approve** when an asset is ready, or **Request replacement** and give a reason. The queue retains the exact reviewed bytes and prior attempts. Reviews can be done later. Unfinished generation jobs can be picked up on a subsequent day. Image replacements use a later day's allocation. Flagged audio waits for a revised pronunciation recipe so it does not spend another slot on the same input. Each job allows up to three attempts.

This workbench produces private candidates and records listening or visual review. Pack release still requires the separate linguistic, provenance, and distribution checks documented in [Shared lexicon and collection packs](shared-lexicon.md).

## Local setup and storage

The local settings file is `private/media-production/config.json`. Set `tts_python` to a Python environment with the pinned packages in `requirements-voice.lock.txt`, and `models` to the directory containing the matching Piper ONNX model and JSON config. Image import uses macOS `sips` and `cwebp`. Set `cwebp` to the executable if it is outside the server's PATH. The workbench uses the files already available on this computer.

The dated batch ledger, review receipts, MP3s, PNG masters, and WebP files live in `private/media-production/`. Preserve that folder in a private backup to keep production progress. Your study history stays in the app's separate **Export backup**.

## Extend the queue

Add reviewed entries to `private/media-production/plan-extra.json`. Use the same array of records as [the starter queue](../author/media-starter.json). Each record supplies its existing sense ID, word, gloss, original example, and either the illustration brief or a reviewed reason to use the example. For a relevant European Portuguese comparison, add a `comparison` object with its own `word` and `example`. It defaults to the locally configured Dii voice and can specify a verified alternate model. Preserve the recipes of jobs that already have a daily assignment. Source subtitles and dialogue stay in the private authoring registry.

To requeue flagged audio, add the job ID as a key in `private/media-production/audio-retries.json`. Its value supplies a different checked `voice` for the same locale or checked Piper `phonemes` with an optional exact `override_target`. The next batch records that revised recipe with the new candidate.
