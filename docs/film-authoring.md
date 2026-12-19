# Film collection authoring

This guide describes the existing private film production workflow, including source audit, linguistic review, media attachment and verified pack releases. For interactive source creation from songs, books, images and recordings, see [Create a pack from Portuguese media](source-packs.md).

Build the app using the [development instructions](../README.md#develop-and-test). Then run `python3 serve.py` from the repository root to use the local app and private pack catalog at `http://127.0.0.1:4173/`. The private catalog and bundles must be restored locally before their collections can open. Details are in [Shared lexicon and collection packs](shared-lexicon.md).

## Inputs and local storage

The GitHub repository includes the app, authoring code, the versioned icon library, original examples, and derived progress reports. Keep film subtitles, the SQLite authoring registry, and unpublished media in local storage. For the legacy migration, supply your authorized `LusoLex_Anime_Asset_System_v1.zip` via `migrate-legacy --bundle PATH` or place it under `reference/`. Clean checkouts exercise legacy migration with a synthetic fixture.

## Prepare the subtitle source

Use an authorized PT-BR SRT or WebVTT for the intended edition. [Subtitle source audit](../reports/subtitle-sources.md)

```sh
python3 -m author source-audit private/source/cidade-de-deus.srt
python3 -m author extract private/source/cidade-de-deus.srt \
  --sha256 ACTUAL_SHA256 --edition 'ACTUAL_EDITION' \
  --origin 'ACTUAL_ORIGIN' --rights 'ACTUAL_PERMISSION' --apply
python3 -m author status
python3 -m author reconcile --source-id sub-ACTUAL_SHA256
```

Replace the capitalized values with checked source details. The audit reports structural issues and counts. Check the locale, edition, sample timing, and permission before freezing the source. Extraction stores the source bytes and exact cue text in the private SQLite registry. A private source manifest records the input fingerprint and provenance.

- Use `migrate-legacy` to verify the supplied asset bundle. Add `--apply` to import the 20 original IDs and their review status into the local registry.
- Use `adjudicate FILE` to preview a reviewed batch of up to 25 token decisions. Each batch identifies the source fingerprint, a unique batch ID, a reviewer, and decisions containing token IDs, a disposition, a note, and the required senses. Eligible senses need an immutable ID, lemma, POS, sense key, and locale. Add `--apply` to commit the whole batch. Reapplying the same batch is idempotent.
- After closing the source review, run `PYTHONPATH=. python3 tools/build_baseline.py --db PATH --source-id ID --output reports/cidade-de-deus-baseline.json` from the repository root. This verifies the reordered legacy import and builds the ranked and segmented coverage baseline for the same source revision. [Current baseline](../reports/cidade-de-deus-baseline.md)
- Use `pack-aggregates --source-id ID` to export frequency, first occurrence, and coverage groups. Repeat `--include SENSE_ID` for a pilot subset. An expression’s `frequency` counts reviewed expression matches. Its `token_frequency` counts source tokens that require that expression for coverage, which can be zero. Packs that include this field require the updated app. Exports contain no cue text or ordered token surfaces.
- After lexical and media review, use `pnpm pack:build -- --config PATH` from `app/` for a pack dry run. The tool's `--help` describes its inputs. To write a release add `--output PATH --apply`, then use `pnpm pack:verify -- PATH`. The app and command line run the same validation rules. The current importer supports JSON bundles up to 192 MiB and retains installed versions for rollback.
- Use `backup FILE --apply` and `restore FILE --apply` with `python3 -m author` for the private registry. Restore takes a fresh destination via the global `--db` option.

The [checkpoint](../state/checkpoint.json) and [implementation plan](../PLAN.md) describe the film work. The original private pilot covered the same reviewed 40 entries as the text draft. Full-corpus language review, media production and release QA are tracked separately.

See also [complete-card release checks](complete-card-study.md) and [daily media production](daily-media.md).
