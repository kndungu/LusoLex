# Guest-first rollout

Base b7cc0f0. In progress. Resume with git status, then inspect this file and state/journal.jsonl.
1. Local-first startup, scoped media preparation, public course installer and starter.
2. Guest sentences and Listen, public collections, offline tests.
3. Personal creation, history scaling and repeatable account upgrade.
Run from app with pnpm typecheck, pnpm test, VITE_LUSOLEX_SOURCE_PACKS=true pnpm exec vite build --mode pages. Follow docs/hosting.md. Keep all private source documents out of the build.

## Release 1 verified locally

Guest startup seeds 30 Brazilian Portuguese senses. The built-in catalogue in app/src/public-courses.ts references pinned IDs, original teaching examples and published hash-addressed media only. Public selections are separate from private source packs. O Mundo has 28 of 30 senses, Marcha 52 of 58, Cidade Essentials 80. The missing Portuguese recordings need public equivalents. Never export private song documents or subtitle sequences. Bump course versions when changing membership. The local pilot catalogue continues on the root path.

The Pages build passed 104 tests, TypeScript, and app/tests/guest-browser.mjs at 390×844 with a temporary Chrome profile. The test simulated an interrupted install, all three successful installations, offline playback and study reload. Starter media was 3,182,581 bytes over 85 requests. Shell 2,837 KiB. No real device or production account was used.

Use the standalone Node 24 runtime. From app run the following.

```sh
export PATH="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH"
pnpm typecheck
node node_modules/vitest/vitest.mjs run
VITE_LUSOLEX_SOURCE_PACKS=true node node_modules/vite/bin/vite.js build --mode pages
LUSOLEX_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tests/guest-browser.mjs
```

Pending work includes guest-created collections, listening companions, offline download controls, per-day history summaries, repeatable import and account recovery. Physical device verification is still pending. The existing migration remains explicitly triggered and one-time.

## Release 2

Release 1 source e1dab12, Pages 7b4ada4, live JavaScript SHA-256 23f8c34383aea631564995b74edb932d37ae07bb1c2f87dce8fcdab830a55079.

Guests can now use the source creator with automatic matching, exercise recorded senses across dialects, add local recordings or direct YouTube links, and save Listen edits locally. Search remains authenticated. Guest backup v4 optionally contains private source text and companion metadata. Original audio stays separate. Existing v1–3 backups remain readable. Restoring to a guest profile reinstalls recognized public courses. Public courses share a static application catalogue, not a separately fetched remote feed.

Settings now previews guest progress before a merge, refuses stale previews and allows later imports when the guest history changes. Account preferences win on established accounts. First import may bring active public sessions. Later imports do not resurrect sessions. Guest-created packs and recordings remain in the local guest profile. Only the learning history and public references travel to the account. The code does not erase the guest copy. Consent remains explicit on shared devices.

TypeScript, 105 Vitest checks and the expanded guest browser test passed. Chrome tested an offline text import with four matched words and persistence of attached audio after reload. The account merge and backup checks use isolated IndexedDB. No production account reset or signup configuration change. The new shell is 2,842 KiB. Buffer follows daily order and includes active prompts.

### Resume here

Start with git status -sb and git log -3 --oneline, then run the checks above. Next, exercise migration between two isolated real authenticated profiles on a test backend, including reinstallation and reset. Add storage controls, per-day activity summaries, and an independent versioned discovery feed. Verify iPad and Android installs. Review missing public audio before expanding Sporting, Vitória and Cidade. Keep the starter and public selections distinct from the private full editions. Verify signups and recovery before opening registration.

## Release 3 · Public catalogue

The Pages build emits courses/catalog.json and immutable SHA-256 course files from the pinned public vocabulary. The app reads local data first and checks the catalogue in the background on launch and every 15 minutes while visible. Entries use their existing sense IDs and explicit recording dialect. Existing releases stay available for old sessions and manual rollback. A rejected download leaves an Update button in Discover. Older clients can continue using their installed copies.

For a content change, update the approved shared resources or course definitions and run the following from app with Node 24. Review course-versions.json and commit it with the source. Normal builds reject unversioned changes. To roll back for all learners publish the previous definitions as a higher revision.

```sh
pnpm content:prepare
pnpm typecheck
pnpm test
# After committing and pushing the reviewed source to main
sh tools/publish-content.sh
```

The content-only publisher uses the existing gh-pages tree and a temporary Git index. It adds generated catalogue files and checked assets, retaining the application shell. Verify the served courses/catalog.json against dist/courses/catalog.json. Use the full Pages build for changes to application code. Source imports and the initial offline fallback still use the embedded lexical dataset.

## Release 4 · Offline storage

The Release 3 catalogue was verified live at Pages 30b6781. Settings → Offline storage measures cached shared MP3 and WebP files on demand. Counts exclude imported binaries, recordings, bundled software and IndexedDB history. A shared file appears in each relevant collection but counts once in the device total.

- Automatic stages due media, active sessions, Deep Dive and the remaining new-word allowance plus two days. The installer uses a bounded selection too.
- Keep all learning media verifies shared card files and repairs corrupt copies. It excludes third-party streams, personal files and optional alternate speakers.
- On demand skips proactive downloads for that collection, except media required by unfinished sessions. Playing audio can still cache it.
- Clear downloads switches to on demand. It keeps required files in other automatic or fully downloaded collections, old session references and reservations recorded by other local profiles. Only downloaded media is removed.

Checks on the Pages build passed TypeScript, 106 unit tests and the mobile Chrome guest flow. The browser test checks corrupt course rejection, content-only update, download removal, shared file retention, corrupt audio repair, offline import, reload and playback. Unit tests cover an active session pinned to an earlier edition. The shell still exceeds the proposed 2.5 MB goal. Physical iPad and Android checks and a long-history benchmark remain outstanding.

## Next checkpoint

Continue Batch B with indexed history summaries and account continuity. Start with the guest/browser checks above. Use sh tools/publish-content.sh --check to compare generated content to Pages without publishing. For new media releases keep course-versions.json in the same commit as the reviewed content. A standalone catalogue publication leaves the existing shell unchanged.

## Release 5 · History indexing

IndexedDB v7 adds a chronological review index, due-date index and derived day and word summaries. Original reviews remain authoritative. Indexing checkpoints every 4,000 events. A timezone change triggers recalculation. New events update the index in the review transaction. Late sync arrivals replay the affected meanings. Draft changes reuse the existing in-memory projection. The learning screens use compact snapshots. Backup export and guest transfer use complete snapshots.

With Node 24, run `LUSOLEX_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tests/history-benchmark.mjs` from app. A local Chrome run across 200,000 synthetic events measured 4,289 ms for the full read, 100 ms for the indexed read, 2 ms for calendar aggregation and 7,825 ms for one-time indexing including an interruption and reopen. All 200,000 events were counted. This measures data access in a test profile, excluding UI rendering. The study planner still examines per-skill progress to include unscheduled and newly eligible skills. The due-date index is available for future query narrowing.

Parity tests compare the old and new views across timezone changes, late and duplicate events, transaction rollback, listening and delayed recall. Existing review events and schedules survive rebuilding. The isolated guest browser suite covers offline usage and resumed sessions.

## Release 6 · Account continuity

Release 5 was verified live at Pages 69609ce. Foundations is available to fresh accounts as well as guests. Opening Settings as a guest fetches the provider’s public signup policy. A closed or unreachable registration service keeps account creation hidden. Sign-in remains available. Guest learning never waits for the registration check.

The email link opens in the browser that initiated the request. Supabase exchanges a single-use code using PKCE. LusoLex removes the code from the address, refuses to replace an active account, and shows a recovery form only for an authenticated recovery exchange. Settings also supports a signed-in password change. A session ending in another tab returns the learner to the separate guest profile with a notice. Signing out while changes are pending requires confirmation. Signing back in on that browser resumes pending sync. The app checks for remote changes once per visible minute and still reacts to local saves, reconnects and foregrounding.

Run the following from app after a configured Pages build.

```sh
LUSOLEX_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tests/account-browser.mjs
```

The test uses temporary Chrome profiles and a simulated Supabase backend. It studies a word, checks the consent boundary, verifies O Mundo and the introduction on a second profile after reload, signs out across tabs and checks guest retention. It exercises both signup policies, confirmation, expired and wrong-browser links, password mismatch and successful recovery. No real email is sent.

### Remaining release checks

The live project currently allows email sign-in and disables registration. Keep the pilot closed until a sender and both redirect URLs in docs/hosting.md pass a real mailbox test. Confirm the full handoff with two signed-in profiles on a test backend. Verify installed iPad and Android behaviour, especially email links opening outside the installed app. Guest source text and recordings remain local and can travel in a personal backup. The public selections still have the media limits recorded above. The shell still exceeds the 2.5 MB target.

## Batch C and public course continuity · 30 December 2026

This checkpoint supersedes the earlier course counts and startup targets. The Pages build serves five public selections. Each combines canonical sense identities with audio in the collection’s spoken locale. Public course data contains original teaching examples and omits the private source document, timing and frequency information. Guest-created packs use the same expanded local dictionary.

| Public selection | Ready | Scoped |
| --- | ---: | ---: |
| Portuguese Foundations | 30 | 30 |
| O Mundo Sabe Que | 29 | 30 |
| A Marcha do Sporting | 55 | 58 |
| Cidade de Deus Essentials | 120 | 120 |
| Vitória Anthem | 34 | 38 |

The 268 card placements cover 194 distinct senses. Seven words still need validated European Portuguese audio. They are na, ou, avós, -lo, da, em and ó. The last also needs a recorded example. The contraction na appears in two selections. Four new European example recordings passed exact transcription and timing checks. Independent checks recovered the Brazilian word se. Never publish rejected candidates or private recordings.

### Operating the catalogue

Run `pnpm content:audit` from app for the exact missing requirements. From the repository root, `python3 -m author.google_audio --public-courses` scopes the European queue to missing public references. Use the existing approved production environment and budget for generation. A planned item can be blocked by a previous unsuccessful validation. Check the accepted count and rerun the audit before advancing a release.

Fetch origin/gh-pages, then run `pnpm content:prepare` in app. It verifies the current feed and archives superseded published rows under course-archive. Include the archive, course-versions.json and reviewed media in the same commit. Build with the standard Pages command and run `pnpm test:startup` and `pnpm test:guest` with LUSOLEX_CHROME set. Use the full Pages deployment when the bundled dictionary or application changes. For feed-only releases the existing content publisher retains historical versions. The app can fetch a pinned older edition by key, validate its payload and continue active sessions while the Library uses the newer course.

### Performance and continuity

The release measures 950,252 bytes of initial JavaScript across the entry and its module preloads, down from 1,741,188. Local gzip estimates are 396,890 and 469,401 bytes respectively. The service worker precaches 2,449,286 bytes, excluding study media. The starter playback buffer is separate at 3,182,581 bytes in 85 requests. The budget test enforces limits on aggregate startup scripts and precache bytes. The browser test checks that large import workers stay off the startup path.

Public Listen positions sync per course using a sense ID and timestamp. Guest positions remain local. Tests use two simulated signed-in Chrome profiles, an old O Mundo session and a current course edition. They also cover delayed offline position changes, refresh, scoped device deletion, cross-tab sign-out, offline guest creation, private song playback, all four optional installs, and corrupt content recovery. TypeScript, 109 Vitest checks and 11 Python audio checks passed.

Open checks include real mailbox and redirect verification, live test-account handoff, installed iPad and Android behaviour, private companion transfer with consent, and the remaining audio above. Keep registration closed during the pilot. Song playback time is separate from the public sentence position.

## Optional private pack copy

Batch C shipped as 71baa06 and Pages 2a7262e. Production checks matched the application, all five course payloads, the O Mundo archive descriptor and five new MP3s. Chromium and WebKit at 390 and 820 pixels loaded Foundations, installed Vitória, played an example and showed the expected registration policy.

Settings → LusoLex account → Copy a guest pack is a separate choice from merging study history. After signing in, choose one of your guest-created packs and select Copy to my account. This sends the selected source document, title and card choices to the existing owner-scoped source tables. Local audio files remain on this device. A separate unchecked option includes eligible online links, translations, lines and timing. A pre-existing account Listen setup is preserved. The app checks the preview again before copying and retains guest data. It resolves public dictionary references on another device without uploading the underlying dictionary.

Use `pnpm test:guest` for Chromium and `LUSOLEX_BROWSER=webkit pnpm test:guest` with the matching Playwright browser installed. WebKit offline testing stops the local server. The tests use isolated profiles and synthetic sources. Local audio is stored as bytes with a MIME type. Existing Blob records remain readable. The app writes verified media to Cache Storage using raw bytes to avoid WebKit Blob errors.

The new build precaches 2,453,151 bytes. Initial JavaScript totals 956,853 bytes before compression. The full public dictionary count includes curated entries waiting for audio. Study queues admit only complete entries.
