# Create a pack from Portuguese media

Sign in and open **Library → Create a pack**. Paste lyrics, poems, or plain text, or choose a source file. Select **Import automatically** to create and save the pack in one step. The app supplies a title from the file or source text when the field is empty. Clear matches reuse central lexicon meanings and their study history. Uncertain and unmatched terms are saved as private entries for later review. The importer prioritizes lexicon matches and recurring vocabulary when a source has over 250 candidates. The full extracted text stays available in **Explore source**.

Choose **Preview import** if you want to check the extracted text or edit the automatic vocabulary choices before saving. The account makes the pack available on other devices.

Start meaning and reading practice as soon as the import has matching definitions. The original source anchors supply the passages for reading exercises. Listening is available when the pack has a recording for its Portuguese variety. In the Library, open a previously saved pack and choose **Reprocess vocabulary** to match it against the current lexicon. Reprocessing creates a new revision in the same collection, keeps existing resolved selections, and preserves their progress. An in-progress session remains tied to the revision where it began.

## Weekly learning and cumulative reviews

Creating or choosing an online pack makes it your current learning focus. In Library, browse any collection independently and use **Make learning focus** to change the pack supplying new words. The focus is synced to your account. Previously selected packs are automatically downloaded on other signed-in devices, subject to availability.

Today combines due prompts from all downloaded collections into a single spaced-repetition queue, ordered by due date and deduplicated by vocabulary sense and skill. The review uses the selected source's context and pronunciation. New words come from the current focus and share one account-wide daily quota. A backlog of at least 30 due prompts halves the new-word target, and a backlog of at least 60 reduces it to a quarter, rounded up. As reviews are completed, the target adjusts up to the configured daily limit. Select **Learn new words now** to practice the focus before completing reviews.

Reviews run in batches of up to 20 prompts. Daily practice offers a learning batch after the review batch, with any remaining reviews available when you return to Today. Review and learning sessions retain their originating pack revisions and can be resumed on another device. Progress shows unique meanings, recall, and the total review workload due now and over the next seven days. The Library keeps previously studied media available so unfinished vocabulary can become the focus again.

For a book or PDF, choose up to 30 pages or sections per import. PDFs need selectable text. For an image, the browser downloads the Portuguese OCR model and extracts text on the device. Expand **Correct extracted text** to edit recognition errors, then rematch vocabulary before saving. The original book, PDF, or image stays on the device. The private pack stores the extracted text and its location.

For a recording, choose an audio or video file up to three minutes and 20 MB. The browser downloads the [Whisper Tiny speech model](https://huggingface.co/onnx-community/whisper-tiny) on the first import and transcribes the audio on the device. Review the transcript and fix recognition errors before saving. Codec support depends on the browser. For sung lyrics, noisy audio, unsupported formats, or longer recordings, paste a transcript or import a TXT, SRT, or WebVTT file. The original recording stays on the device. The account stores the reviewed transcript with timestamps where available.

## Lexicon and source data

- The central lexicon combines a small, original general Portuguese glossary with the latest authorized release for each collection registered in `study_lexicon_sources`. Matching prefers the source's variety and reuses a shared meaning from the other variety when the form matches. Cross-variety study keeps the meaning ID and uses the form found in the source. It leaves out recordings and production for the other variety.
- Private draft meanings use their own IDs and appear in Explore and the vocabulary list. A draft is excluded from new study and review until its required content is approved.
- `study_source_documents` stores private source segments separately from the references in `study_source_releases`. Authenticated owner-only access applies to both. The device caches the source map separately in its account database for offline reading. Raw sources and private releases are excluded from the Pages build and from review backups.
- Source releases pin the exact canonical lexicon release they use. Keep those canonical releases in Storage so saved packs and sessions remain reproducible. The existing verified film bundle format and timeline continue to work.

## Deploy and verify

1. Apply `supabase/migrations/20261211000100_source_packs.sql`. It registers Cidade v0.3.0 if already published. A different project can register its own verified release in `study_lexicon_sources`.
2. Build Pages with `VITE_LUSOLEX_SOURCE_PACKS=true` and the normal publishable Supabase configuration. The feature starts disabled in unconfigured builds.
3. From a signed-in device, import a source containing a known complete entry and an unmatched word. Verify that only the complete card is available in Study, the unmatched term appears for later review, and a second device can open the same source.

The next stages are a broader licensed dictionary with inflection and sense coverage, separately versioned dialect-specific exercises, and a shared lexicon release independent of film bundles. Add private pack export and restore once source revisions and their lexicon references have a portable format.

## Curated collections and daily continuity

Set `vocabularyMode` to `curated` on new editorial source documents before hashing them. The selected meanings and anchors define the collection. Original teaching examples provide contexts and must never be treated as a transcript or as a source of additional words. Documents without the marker still support normal automatic extraction. Earlier Sporting example documents and the three legacy anthem cover types are recognized as curated for compatibility.

The Library hides reprocessing for curated documents. The client also guards extraction and saving. Apply `supabase/migrations/20261226000100_curated_vocabulary.sql` after the source and cover migrations so authenticated clients running older builds cannot publish another revision of a curated collection. Publishers maintain these collections through explicit versioned releases. Retain every pinned version, preserve the collection ID, and publish corrections at a higher version so previously downloaded devices activate them. Check the original sense IDs and history before and after each repair.

The common glossary 1.1.0 adds 22 meanings and extra forms. The loader accepts earlier 1.0.0 references. New glossary entries support matching during import and require the usual readiness checks before they can become study cards. Never promote pending drafts simply because they occurred in a teaching example.

Today uses the same daily quota across collections. When a focus runs out, the app offers a downloaded collection with complete, unseen meanings. It prefers a collection that can fill more of the gap, then a smaller collection. The preview and one-tap lesson use that collection without writing a new focus preference. Reviews and history continue to use shared meaning IDs. If a meaning no longer belongs to any active pack, its history remains saved for future reuse.

For the private release regression test, point `LUSOLEX_SPORTING_FIXTURE` to the authorized Sporting content fixture, set the Chrome, preview and test Supabase variables used in `app/tests/sync-alerts-browser.mjs`, and run `node tests/curated-browser.mjs` from `app`. The test intercepts cloud requests and uses local bundles.

## Listen to a song

Listen is enabled in source-pack builds. Set `VITE_LUSOLEX_LISTEN=false` to temporarily disable it. In Library open a song pack and choose **Play song**. Use **Find on YouTube**, select a result or paste a video link. The player keeps the selected recording and its lyric timing in your private account. The two catalogued Sporting recordings are selected after their metadata passes the regional availability check. A new search with uncertain identity offers a choice.

Add your own lyrics if the song pack has teaching examples only. Import TXT, LRC, SRT or WebVTT for that recording. For untimed lyrics, choose **Sync lines**, play the video and mark each line's start. Save timings to follow the recording, loop lines or hide them with Listen first. Tap a mapped word to inspect its meaning or add it to Deep Dive. Playback needs an internet connection.
