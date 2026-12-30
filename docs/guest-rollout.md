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
