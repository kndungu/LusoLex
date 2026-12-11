# LusoLex

LusoLex is a personal Portuguese vocabulary trainer. This build includes an offline app, an eight-entry practice collection, and the subtitle authoring tools for the Cidade de Deus collection. The supplied Brazilian Portuguese subtitle file has been imported into the private authoring registry. An optional 40-entry text draft is available. The full film pack is still in review.

Signed-in users can [create a private pack from Portuguese media](docs/source-packs.md) and open it on other devices. Packs reuse the shared lexicon, including existing review history for the same meaning.

## Run the app

To study as a guest, open [LusoLex on GitHub Pages](https://kndungu.github.io/LusoLex/). The [hosting guide](docs/hosting.md) covers deployment and installing the app on iPad.

Open a terminal in this directory and run:

```sh
python3 serve.py
```

Open [LusoLex on this computer](http://127.0.0.1:4173/). The ZIP includes the production build. Keep the same browser profile and URL to access the same progress. The browser caches the app after the first visit. Use **Settings → Export backup** to save your history and preferences. Keep collection-pack files separately for reinstalling their content.

The practice collection uses original examples, with device voice previews where a local voice for the selected dialect is available. The film entry in the app accepts a verified pack. Film-pack assets play locally from the imported bytes.

### Import the Cidade de Deus text draft

In LusoLex, choose **Settings → Import pack** and select `packs/Cidade-de-Deus-Text-Draft.json` from the ZIP. It contains 40 original examples with meaning and context practice. Draft counts reflect the reviewed subset. The draft stays usable offline and skips audio. Keep using the same browser profile and URL when upgrading LusoLex to retain your progress. Close old LusoLex tabs before reopening the updated build.

### Load collections

With the private catalog and packs available under `private/packs/`, start `python3 serve.py`. LusoLex loads **Cidade de Deus** by default. Use the collection selector to open **Brazilian Portuguese · First words**. The private pilot has 40 entries and 13 European Portuguese comparisons, backed by 106 approved recordings and six illustrations. Both collections work offline after installation and share progress where they use the same vocabulary.

[Shared lexicon and collection packs](docs/shared-lexicon.md) explains the file formats, catalog setup, permissions, and recovery workflow.

Use the [daily media workbench](docs/daily-media.md) to create and review small image and audio batches as you have time.

## Develop and test

The app uses React, TypeScript, Vite, Dexie, ts-fsrs, and Workbox. Use standalone Node.js 24 and pnpm 11.25.0. Python 3.11 or newer runs the stdlib-only authoring tools.

```sh
python3 -m unittest discover -s tests -v
python3 tools/check_state.py
cd app
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
pnpm preview
```

In another terminal, with the preview serving, run `pnpm test:browser` from `app/`. Use Playwright Chromium or set `LUSOLEX_CHROME` to an installed Chrome executable. The automated test exercises desktop Chrome and a 390 px emulated mobile viewport. Optional `LUSOLEX_TEST_BUNDLE` points to a QA bundle for a verified import and offline audio playback test.

## App branding

The PWA uses LusoLex Icon Library v1.0.0. Its preserved archive contents include the approved reference, canonical SVG masters, generator, and assets for future native launchers. The live manifest combines the canonical icon set and theme colors with the app’s existing installation settings. [Versioned library](reference/lusolex-icon-library-v1.0.0/README.md) · [Platform checks](reports/icon-library-integration.md)

## Local authoring inputs

The GitHub repository includes the app, authoring code, the versioned icon library, original examples, and derived progress reports. Keep film subtitles, the SQLite authoring registry, and unpublished media in local storage. For the legacy migration, supply your authorized `LusoLex_Anime_Asset_System_v1.zip` via `migrate-legacy --bundle PATH` or place it under `reference/`. Clean checkouts exercise legacy migration with a synthetic fixture.

## Author a film collection

Use an authorized PT-BR SRT or WebVTT for the intended edition. [Subtitle source audit](reports/subtitle-sources.md)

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
- After closing the source review, run `PYTHONPATH=. python3 tools/build_baseline.py --db PATH --source-id ID --output reports/cidade-de-deus-baseline.json` from the repository root. This verifies the reordered legacy import and builds the ranked and segmented coverage baseline for the same source revision. [Current baseline](reports/cidade-de-deus-baseline.md)
- Use `pack-aggregates --source-id ID` to export frequency, first occurrence, and coverage groups. Repeat `--include SENSE_ID` for a pilot subset. An expression’s `frequency` counts reviewed expression matches. Its `token_frequency` counts source tokens that require that expression for coverage, which can be zero. Packs that include this field require the updated app. Exports contain no cue text or ordered token surfaces.
- After lexical and media review, use `pnpm pack:build -- --config PATH` from `app/` for a pack dry run. The tool's `--help` describes its inputs. To write a release add `--output PATH --apply`, then use `pnpm pack:verify -- PATH`. The app and command line run the same validation rules. The current importer supports JSON bundles up to 192 MiB and retains installed versions for rollback.
- Use `backup FILE --apply` and `restore FILE --apply` with `python3 -m author` for the private registry. Restore takes a fresh destination via the global `--db` option.

The [checkpoint](state/checkpoint.json) and [implementation plan](PLAN.md) describe the remaining film work. The private pilot covers the same reviewed 40 entries as the text draft. Full-corpus language review, media production and release QA are tracked separately.

Third-party notices for the bundled runtime are in `licenses/`.
