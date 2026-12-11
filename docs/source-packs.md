# Create a pack from Portuguese media

Sign in, open **Library → Create a pack**, and select Song, Poem, Plain text, or Subtitles. Paste the Portuguese text or open a TXT, SRT, or WebVTT file. Choose **Find vocabulary**, select the meanings used in context, then choose **Save private pack**. The account makes the pack available on other devices. Open **Explore source** in the Library to read the selected context by line or subtitle timestamp.

## Lexicon and source data

- The central lexicon starts with the verified catalog releases in `study_lexicon_sources`. The current seed is the authorized Cidade de Deus preview. The account gets the lexicon entries it can access. Each selected entry retains its canonical sense ID, approved media references, and review history.
- Private draft meanings use their own IDs and appear in Explore and the vocabulary list. A draft is excluded from new study and review until its required content is approved.
- `study_source_documents` stores private source segments separately from the references in `study_source_releases`. Authenticated owner-only access applies to both. The device caches the source map separately in its account database for offline reading. Raw sources and private releases are excluded from the Pages build and from review backups.
- Source releases pin the exact canonical lexicon release they use. Keep those canonical releases in Storage so saved packs and sessions remain reproducible. The existing verified film bundle format and timeline continue to work.

## Deploy and verify

1. Apply `supabase/migrations/20261211000100_source_packs.sql`. It registers Cidade v0.3.0 if already published. A different project can register its own verified release in `study_lexicon_sources`.
2. Build Pages with `VITE_LUSOLEX_SOURCE_PACKS=true` and the normal publishable Supabase configuration. The feature starts disabled in unconfigured builds.
3. From a signed-in device, create a pack containing a known complete entry and a new private draft. Verify that only the complete card is available in Study, both meanings are browseable, and a second device can open the same source.

Photo OCR, EPUB and PDF parsing, audio transcription, and automatic enrichment are later steps. Each importer should return anchored source segments and keep the same authoring, review, and publishing flow.
