# Complete-card study

1. Keep the full film inventory in the Library. The details panel shows whether each card is ready or in preparation, and Today shows how many are ready.
2. Use the same eligibility check for new cards, due reviews, and resumed preview sessions. Keep existing review history and due dates under stable sense IDs. Save an already graded response before deferring its card.
3. Reserve all outstanding media jobs for a card together. Within the daily limits of ten illustrations and thirty recordings, finish partially produced cards first. Prioritize account review repairs and reserve shortfalls, then fewer missing files and reviewed film frequency. Use film frequency for untouched cards. A rejected recording requires a revised pronunciation recipe before its card can be scheduled again.
4. Release completed cards in a versioned private preview. The pack builder combines reviewed language content with checksum-verified media approvals and carries existing cards forward. Import the newer preview from Settings to study the newly eligible cards.

## What makes a preview card ready

- An original example and translation, plus a verified Brazilian Portuguese IPA transcription.
- Brazilian Portuguese recordings of the word and example. The owner waived manual listening approval for technically validated clips. Use `--accept-validated-audio` for these releases. The builder still checks each candidate's technical receipt, exact bytes, locale, role, and match to the reviewed example. Rejected audio is excluded.
- An approved illustration or a reviewed reason to use the written example as context.
- Verified European Portuguese IPA and approved word and example recordings when European Portuguese production is enabled.

## Promote reviewed cards

Create a private JSON array of receipts. Each receipt has an `entry` object using the pack entry schema in [pack.ts](../app/src/pack.ts), `verdict` set to `"approved"`, a `reviewer`, and an evidence `note`. Include the stable sense ID, original example and translation, and verified pronunciation with its source. Record any illustration exemption in `entry.media.no_image_reason`. Supply approved European Portuguese language content for any comparison included in the receipt. Leave runtime media paths empty so the builder can attach the approved files.

Visually review each illustration in the Daily Media workbench. Keep the listening verdict in the ledger as pending when the owner waives listening. From `app/`, use the latest verified pack as the input so previous additions carry forward.

```sh
node tools/preview-pack.mjs \
  --inventory /path/to/film-inventory.json \
  --media-pack /path/to/current-preview.json \
  --reviewed-entries /path/to/linguistic-receipts.json \
  --production-root ../private/media-production \
  --accept-validated-audio \
  --version NEXT_VERSION --created-at YYYY-MM-DDTHH:MM:SSZ
```

The dry run reports the number of promoted cards and lists cards still awaiting media. Add `--output /path/to/new-preview.json --apply` to write the verified release. Keep private receipts and packs in the private production workflow.

## Universal readiness and reserve

Every production collection requires a reviewed meaning, verified pronunciation, original translated example, word and example recordings, an illustration where planned or a reviewed context decision, and teaching material. Existing reviewed lexical facts provide a baseline explanation and guided example while enriched profiles are authored incrementally. Comparison recordings are required when comparison production is enabled. The built-in text-and-device-speech sample is a demo and does not count towards production readiness. It is excluded from mixed review when a real collection is selected.

The Today and Progress screens calculate unique complete unstudied meanings across downloaded collections and the current focus. The target equals today's remaining introductions plus two additional days at the configured daily new-word limit. Existing reviews due within two days that lack required material are prioritised separately. A shortfall does not change spaced repetition or introduce incomplete cards. Signed-in accounts sync the derived private production priorities, and the same report is exportable locally for the authoring workflow.

Cleared shared lexical and media overlays are content-addressed, verified during the Pages build and precached for offline use. Audio is grouped into daily downloads to limit the number of network requests, and individual recordings are verified again before playback. The application applies these overlays by stable sense and dialect when installing or opening a collection. New versions apply automatically when the app is idle on Today; study sessions keep their saved position. The private source and versioned bundles remain separate. Use the daily media runbook for publication.
