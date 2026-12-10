# Shared lexicon and collection packs

LusoLex uses one Portuguese lexicon across film and vocabulary collections. The private **Cidade de Deus** pilot has 40 entries, and **Brazilian Portuguese · First words** reuses six of them. For example, both collections use the same sense of *praia*, its IPA, example, audio, and illustration. The film collection records where and how often that sense occurs in its subtitle edition. The course places it first in its study order.

## Authoring model

| File in a private content snapshot | What it owns |
|---|---|
| `lexicon.json` | Stable sense and expression IDs, lemmas, forms, definitions, register, dialect equivalents, verified pronunciation, and original examples. Different senses of the same spelling can have different IDs. |
| `media.json` and `blobs/` | Bindings between senses, dialects, and files, plus provenance, rights, and exact SHA-256 digests. The SHA-256 is the filename of each binary in `blobs/`. |
| `collection.json` or `course.json` | Ordered membership, release metadata, and the SHA-256 of both dependency files. A film overlay adds an edition and source fingerprint, frequency, first occurrence, and coverage groups. A course uses its curated order. |

Store subtitle text and ordered cue mappings in the private SQLite authoring registry. Film overlays use aggregate occurrence data. For an expression, `frequency` counts expression matches and `token_frequency` counts mapped source tokens for coverage. Each title and edition has its own coverage denominator.

The compiler resolves the pinned dependencies and validates all references, media reviews, and file hashes. It emits a self-contained JSON bundle for the existing installer. Bundles can each carry their own copy of an asset for standalone installation. The app stores one copy of each SHA-256 in IndexedDB. Reviews and scheduling use stable sense IDs and skills, so a meaning review is shared across collections while listening and European Portuguese production are tracked separately.

## Build or rebuild a pack

Use Node 24 and install the app dependencies as described in the [README](../README.md#develop-and-test). Run the following from `app/` with the authorized inputs in the project's `private/` directory.

```sh
# Extract a new snapshot from an existing approved media pack.
mkdir -p ../private/content
node tools/content.mjs split ../private/packs/Cidade-de-Deus-Private-Media-Pilot.json \
  --output ../private/content/pilot-0.2.0 --apply

# If the snapshot already exists, start here.
node tools/content.mjs compile ../private/content/pilot-0.2.0/collection.json \
  --source ../private/content/pilot-0.2.0 \
  --output ../private/packs/Cidade-de-Deus-Rebuilt.json --apply
node tools/pack.mjs verify ../private/packs/Cidade-de-Deus-Rebuilt.json
cmp ../private/packs/Cidade-de-Deus-Private-Media-Pilot.json ../private/packs/Cidade-de-Deus-Rebuilt.json
```

The example's `split` command requires a fresh directory, and `compile` requires a fresh output file. Both support validation without writing when run without `--apply`. The maintained snapshot also contains `course.json`, which pins the same lexicon and media library. To build the course, compile that overlay with the same `--source` and a different output filename.

## Load collections automatically

The private **Cidade de Deus full-film preview** can be imported from **Settings → Import pack**. It packs 1,815 entries (1,769 word senses and 46 expressions) and carries the 40-entry pilot’s approved media forward. Text study is available across the preview. Context exercises and audio playback become available for each entry when its reviewed example or recording is included. Importing the preview upgrades the pilot collection and preserves study history under the existing sense IDs.

To rebuild the private preview, use `python3 -m author.film_preview --help` to export a source-reconciled inventory from the private registry and the reviewed glossary. Then use `node tools/preview-pack.mjs --help` from `app/` to assemble it with a verified same-source media pack. The full-film preview includes private, source-derived data and goes through the personal pack import path.

The loopback server started by `python3 serve.py` reads `private/packs/catalog.json` and serves the listed packs from the same directory. The private releases and catalog are available from the private content archive. A fresh Git checkout includes the built-in practice collection and can load private packs once those files have been restored.

```json
{
  "schema_version": "1.0.0",
  "default_collection": "example-pack",
  "packs": [
    {
      "id": "example-pack",
      "version": "1.0.0",
      "filename": "Example-Pack.json",
      "manifest_sha256": "<manifest_sha256 from pack.mjs verify>"
    }
  ]
}
```

Use the pack ID, version, and manifest digest reported by `node tools/pack.mjs verify FILE`. The catalog lists one version per collection ID. Each verified new release installs transactionally. A failed download or verification leaves the current release available. Use **Settings → Collection packs → Use release** to switch to a previously installed version. After installation, the app can open the collections offline. **Settings → Import pack** also accepts a pack file directly.

A static deployment can use the same catalog at `/pack-catalog.json` and its listed release files at `/collection-packs/`. Place only files cleared for that deployment there. Keep `private/` outside the static build.

## Check distribution permissions

The shared-content compiler targets private use by default. The current pilot and first-words course are configured for private use. To build a collection cleared for public distribution, mark the collection and each referenced media asset `"distribution": "public"`. Supply a separate clearance file with `schema_version: "1.0.0"` and an `approvals` array. Each approval has `scope`, `sha256`, `license`, and `evidence`. The build requires approvals for the canonical collection record, the pinned lexicon file, and every included media binary.

```sh
node tools/content.mjs compile PATH_TO_COLLECTION --source PATH_TO_SNAPSHOT \
  --target public --clearances PATH_TO_CLEARANCES
```

Run this dry run first. The verifier reports the digest when an approval is missing. Once validation passes, add `--output PATH --apply` to write the bundle. This check enforces recorded permissions and binds them to exact content. The rights review supplies those permissions. Use the shared-content compiler for public builds. The older `pack.mjs build` command is for internal authoring releases.

## Recover content and study history

1. **Restore content.** Extract the dated archive from `private/backups/` into a fresh directory and run `shasum -a 256 -c SHA256SUMS` there. It contains the packs, catalog, shared snapshot, reviewed media, illustration masters, and approval receipts. To run the app with those releases, put the recovered `packs/` files under `private/packs/`. To verify a rebuild, compile both overlays using the extracted snapshot and compare the results with the extracted pack files.
2. **Restore study history.** Open LusoLex with the recovered collections, then choose **Settings → Preview restore** and select the JSON previously saved with **Settings → Export backup**. Choose whether to recover preferences and select **Merge backup**. Repeating the merge leaves existing review events intact. The browser backup recovers study data and references pack releases. The content archive supplies the packs themselves.

## Verification

- [Pilot migration](../reports/shared-lexicon-pilot-migration.json) records the byte-identical rebuild.
- [Catalog and course reuse](../reports/shared-pack-catalog-verification.json) records shared skill progress, asset deduplication, offline reload, and recovery from a rejected update.
- [Distribution and recovery](../reports/shared-pack-distribution-recovery.json) records the clearance checks, archive verification, and rehearsal in two disposable browser profiles.
