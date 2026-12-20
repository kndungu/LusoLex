# Daily media production

## Generate from chat

Say **“Generate today’s media”** in the LusoLex project chat. Codex will reserve or resume today's batch, generate the assets, validate the files, and commit and push the candidates cleared for GitHub. The default limits are **ten images and twenty audio clips** per Europe/Lisbon calendar date. New reservations group all remaining media for a card and prioritize cards already underway, then use reviewed film frequency within the same level of completion. A batch can use fewer slots when another whole card will not fit. Existing reservations keep their original jobs. Specify smaller limits in the same request if needed. The workbench is available for previews and review.

At ten new cards a day, a two-day buffer is twenty approved, unstudied cards in the installed pack. The defaults can supply ten new Brazilian Portuguese recording pairs per day. Cards with European Portuguese recordings use two additional audio slots each. Media counts toward the study buffer after approval and import of the updated pack.

### Agent runbook

1. From the project root, run `python3 -m author.media_day start`. This reserves the default batch and returns its jobs as JSON. Use `status` to see which jobs are still actionable. Preserve the existing reservation on reruns and process those jobs only. Extend the queue with another bounded, reviewed selection if a subsequent day runs short.
2. Read the ImageGen skill and generate one original square PNG per actionable illustration job using its exact prompt. Register each successful generation promptly with `python3 -m author.media_day add-image JOB PATH --provider "OpenAI ImageGen"`. Record each PNG master and its runtime WebP. Use `python3 -m author.media_day render-audio` for the assigned Piper jobs. Approve an illustration only after inspecting its actual preview. Keep pronunciation listening approval separate from technical validation.
3. Use the existing GitHub repository for public candidates with documented rights. Record a clearance for each exact runtime digest and each PNG master digest. For original OpenAI-generated illustrations, document the user's distribution authorization and the [OpenAI terms](https://openai.com/policies/eu-terms-of-use/). The existing Piper Cadu voice may be used for Brazilian Portuguese candidate recordings of original text. Its model card and training-chain guidance describe a CC0 dataset and CC0 base. Verify the pinned Cadu model and config digests in [the voice record](../reports/cidade-de-deus-voice-evaluation.json) against the render receipts. A different voice needs its own distribution evidence. [Cadu model card](https://huggingface.co/rhasspy/piper-voices/raw/main/pt/pt_BR/cadu/medium/MODEL_CARD) · [Piper voice guidance](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md)
4. Save the batch authorization as a local JSON file with `date` and an `approvals` map keyed by job ID. Each entry has `sha256`, `rights`, and `evidence`. Images also require `master_sha256`. Export with `python3 -m author.media_day export-public media/daily/DATE/manifest.json --clearances PATH`. The export includes only the cleared files. Generated recordings can be published as candidates with their actual review status. Keep private inputs, unscreened renders, source subtitles, and credentials out of Git.
5. Verify the export, stage only the intended dated media directory and progress evidence, commit, push, and verify the remote hash. Report the published counts, anything held back, and the commit link. If work stops partway through, keep the fulfilled work and reconcile the existing files on the next request.

The earlier pilot and course are separate private releases. Publishing a new candidate does not change those packs or approve a production release.

The project owner waived manual listening approval for technically validated clips in private study releases. Use the [complete-card release procedure](complete-card-study.md) and its explicit `--accept-validated-audio` option. Preserve the listening status in the ledger and keep the linguistic, visual, and checksum checks.

## Review in the workbench

Open [Daily media](http://127.0.0.1:4173/media-today/) while LusoLex is running through `python3 serve.py`. The starter queue covers 32 reviewed Cidade de Deus senses outside the pilot, with 25 illustration prompts and 64 audio jobs.

1. Choose a size if you prefer to start a batch manually. Set either lane to zero to skip it for the day, or pick a smaller batch. **Start batch** fixes today's assignments in the Europe/Lisbon timezone. Reopening the workbench resumes that batch.
2. Select **Render today’s audio locally** to generate just the assigned clips with Piper and the configured Cadu model. Listen to the candidates before approving them. For an illustration, copy the prompt, generate or create the image in your chosen tool, and upload the square PNG master. LusoLex checks the PNG and builds the 768 px WebP preview.
3. Use **Approve** when an asset is ready, or **Request replacement** and give a reason. The queue retains the exact reviewed bytes and prior attempts. Reviews can be done later. Unfinished generation jobs can be picked up on a subsequent day. Image replacements use a later day's allocation. Flagged audio waits for a revised pronunciation recipe so it does not spend another slot on the same input. Each job allows up to three attempts.

This workbench produces private candidates and records listening or visual review. The board distinguishes cards awaiting media review from cards with every media check approved. The [complete-card release procedure](complete-card-study.md) combines those approvals with a separate linguistic review. Distribution checks are documented in [Shared lexicon and collection packs](shared-lexicon.md).

## Local setup and storage

The local settings file is `private/media-production/config.json`. Set `tts_python` to a Python environment with the pinned packages in `requirements-voice.lock.txt`, and `models` to the directory containing the matching Piper ONNX model and JSON config. Image import uses macOS `sips` and `cwebp`. Set `cwebp` to the executable if it is outside the server's PATH. The workbench uses the files already available on this computer.

The dated batch ledger, review receipts, MP3s, PNG masters, and WebP files live in `private/media-production/`. Preserve that folder in a private backup to keep production progress. Your study history stays in the app's separate **Export backup**.

## Extend the queue

Use the [learning coverage audit](learning-engine.md#audit-and-enrichment-workflow) on the current vocabulary release to find senses missing original examples, IPA, recordings or a visual-context decision, ordered by collection frequency. Use its private output when selecting the next reviewed entries for the workbench. The audit also covers the source collections and identifies which skills the newly prepared entries will unlock. Its separate optional enhancement queue flags concrete words that could benefit from approved picture practice, extra original examples and Portuguese definitions. Prioritise required study readiness and upcoming vocabulary before these enhancements.

Add reviewed entries to `private/media-production/plan-extra.json`. Use the same array of records as [the starter queue](../author/media-starter.json). Each record supplies its existing sense ID, word, gloss, original example, and either the illustration brief or a reviewed reason to use the example. For a relevant European Portuguese comparison, add a `comparison` object with its own `word` and `example`. It defaults to the locally configured Dii voice and can specify a verified alternate model. Preserve the recipes of jobs that already have a daily assignment. Source subtitles and dialogue stay in the private authoring registry.

To requeue flagged audio, add the job ID as a key in `private/media-production/audio-retries.json`. Its value supplies a different checked `voice` for the same locale or checked Piper `phonemes` with an optional exact `override_target`. The next batch records that revised recipe with the new candidate.
