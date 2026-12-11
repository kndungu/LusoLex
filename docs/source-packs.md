# Create a pack from Portuguese media

Sign in and open **Library → Create a pack**. Paste lyrics, poems, or plain text, or choose a source file. Select **Import automatically** to create and save the pack in one step. The app supplies a title from the file or source text when the field is empty. Clear matches reuse central lexicon meanings and their study history. Uncertain and unmatched terms are saved as private entries for later review. The importer prioritizes lexicon matches and recurring vocabulary when a source has over 250 candidates. The full extracted text stays available in **Explore source**.

Choose **Preview import** if you want to check the extracted text or edit the automatic vocabulary choices before saving. The account makes the pack available on other devices.

For a book or PDF, choose up to 30 pages or sections per import. PDFs need selectable text. For an image, the browser downloads the Portuguese OCR model and extracts text on the device. Expand **Correct extracted text** to edit recognition errors, then rematch vocabulary before saving. The original book, PDF, or image stays on the device. The private pack stores the extracted text and its location.

For a recording, choose an audio or video file up to three minutes and 20 MB. The browser downloads the [Whisper Tiny speech model](https://huggingface.co/onnx-community/whisper-tiny) on the first import and transcribes the audio on the device. Review the transcript and fix recognition errors before saving. Codec support depends on the browser. For sung lyrics, noisy audio, unsupported formats, or longer recordings, paste a transcript or import a TXT, SRT, or WebVTT file. The original recording stays on the device. The account stores the reviewed transcript with timestamps where available.

## Lexicon and source data

- The central lexicon starts with the verified catalog releases in `study_lexicon_sources`. The current seed is the authorized Cidade de Deus preview. The account gets the lexicon entries it can access. Each selected entry retains its canonical sense ID, approved media references, and review history.
- Private draft meanings use their own IDs and appear in Explore and the vocabulary list. A draft is excluded from new study and review until its required content is approved.
- `study_source_documents` stores private source segments separately from the references in `study_source_releases`. Authenticated owner-only access applies to both. The device caches the source map separately in its account database for offline reading. Raw sources and private releases are excluded from the Pages build and from review backups.
- Source releases pin the exact canonical lexicon release they use. Keep those canonical releases in Storage so saved packs and sessions remain reproducible. The existing verified film bundle format and timeline continue to work.

## Deploy and verify

1. Apply `supabase/migrations/20261211000100_source_packs.sql`. It registers Cidade v0.3.0 if already published. A different project can register its own verified release in `study_lexicon_sources`.
2. Build Pages with `VITE_LUSOLEX_SOURCE_PACKS=true` and the normal publishable Supabase configuration. The feature starts disabled in unconfigured builds.
3. From a signed-in device, import a source containing a known complete entry and an unmatched word. Verify that only the complete card is available in Study, the unmatched term appears for later review, and a second device can open the same source.

Automatic enrichment and promotion of private draft meanings into the shared lexicon are future steps. The existing study readiness rules apply to every source format.
