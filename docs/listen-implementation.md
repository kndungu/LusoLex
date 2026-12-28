# LusoLex Listen — implementation handoff

Baseline inspected at a2f877d. This is a build specification. Check HEAD and AGENTS.md before changing code. Work in the numbered order below. Each ticket fits a separate session. Record commit, tests, outstanding dependencies and next ticket after each. Release tickets 0–8 together. A URL-only player is an intermediate checkpoint.

## What the learner gets on day one

A learner creates a song pack with a title, optional artist or club, optional version and lyrics they supply. **Find on YouTube** is selected by default for songs with a usable title. Show the exact editable query and explain that the title and artist go to YouTube. Keep the existing single import action. Save the vocabulary pack first. Automatically locate and attach a suitable official recording when identity is clear. Ask for one choice when ambiguous. Support pasting a YouTube link instead. No individual vocabulary selections. Existing packs gain the same **Find recording** action. A signed-in learner can open the same pack on an iPad and play the selected version without searching again.

The learner taps **Play song**, watches the visible YouTube player and follows Portuguese lines below it. A tap on a phrase pauses the song and shows the contextual dictionary meaning. **Replay line** returns to the start of that occurrence. **Add to Deep Dive** uses existing manual enrollment. **Listen first** hides the text until revealed. A return to Today preserves the existing learning focus, study queue and goals.

Separate three independent states in the UI.

- Recording — missing, searching, needs choice, linked, temporarily unavailable or blocked.
- Text — missing, original source lyrics, private companion lyrics or teaching examples only.
- Timing — missing, partial, ready or needs review for this recording.

Playback works without lyrics. Plain text works without timing. Show **Add lyrics**, **Sync lines** or **Fix timing** according to the missing piece. Never label teaching examples as sung lyrics. Do not promise that a video link supplies the words.

## Constraints discovered in the repo

- Read app/src/source-pack.ts, source-authoring.tsx, cloud.ts, cloud-account.tsx, db.ts, app.tsx and docs/source-packs.md. Reuse SourceMap.document.segments and SourceCard.anchors with their existing zero-based segment indices and JavaScript string offsets. The strict source hash and release manifest must survive playback edits. Avoid adding player fields to sourceDocumentSchema, Pack or shared lexicon entries.
- isCuratedSource recognizes legacy Vitória, Sporting chant and Sporting march covers. Some packs use authored vocabulary examples. Enable Listen for these even if type is text. Inspect actual source type and provenance before offering source lines. Give curated packs a separate private lyric document. Preserve original examples and release IDs.
- The existing importer limits transcription to 180 seconds and 20 MB. It is for local files. Keep YouTube independent of that worker. The existing 250-card cap limits vocabulary selection only. Display every lyric occurrence, including lines with zero mapped cards.
- The site is a static GitHub Pages PWA under /LusoLex/. Supabase already provides authentication, owner-scoped source tables and RPCs. The repository currently has migrations and no Edge Functions directory. Introduce one small authenticated function for metadata discovery. Use no new server for playback.
- The app's current source saving RPC expects a nonempty vocabulary definition. A video link by itself can be previewed and held as a draft until text is added. Do not fabricate vocabulary or create an empty study release. Existing packs can immediately play a linked video.

## 0. Stabilize source installation and prepare fixtures

1. Reproduce a fresh installSourceRelease in app/src/cloud.test.ts with fake IndexedDB, authenticated mocked responses and a real materialized source fixture. The outer transaction in cloud.ts lists packs, assets, collections and sourceMaps. Nested installPack in db.ts also declares settings, outbox and cloudState. Match the outer transaction to all required stores or share an explicit transaction helper. Keep source map, pack, collection and any skip resets atomic. Test injected failure rolls back all writes. Check every other nested caller.
2. Build small original fixtures with repeated chorus lines, an instrumental gap, a multiword expression, a conjugated form, accents, an unmapped word, and a curated pack whose examples differ from its companion text. Use synthetic metadata and a fake player clock in CI. Keep personal lyrics, account data, keys and recordings out of Git.
3. Add a release flag VITE_LUSOLEX_LISTEN alongside existing source-pack configuration. Test disabled and enabled. Make subsequent changes additive.

**Done when** a fresh account database can install, reopen and reprocess a source pack and the original suite passes. Verify baseline failures separately.

## 1. Define the private companion to a pack

Create app/src/listen/model.ts with Zod schemas and pure validation. Use integer milliseconds internally. Use the existing collection_id as the stable account-scoped identity. pack_key identifies a particular vocabulary revision only.

Suggested Supabase migration under supabase/migrations with a new timestamp:

- study_listen_tracks — user_id, collection_id, track_id UUID, provider, video_id, user-supplied title/artist/version if given, selection origin (manual, curated, search), selected_at, validation_due_at, revision, updated_at. Unique owner/collection/provider/video. Store a selected track pointer in an owner/collection settings row. Only one selected track per collection. Keep previous versions available for undo. Store minimal references, never a downloaded stream.
- study_listen_texts — user_id, collection_id, text_hash, source_id or private companion segments, provenance, locale. Exactly one text source. Hash ordered normalized segments with hashSource. Reuse the existing source by reference for real song lyrics. For private companion lines reuse the source schema bounds, validate server-side, normalize Unicode before creating offsets and keep internal repeated lines. Store or deterministically rebuild private anchor mappings by text hash and lexicon version.
- study_listen_timelines — owner, collection, track_id, text_hash, revision, offset_ms, cues JSON, updated_at. Each cue has occurrenceId, segment, startMs and optional endMs. Each occurrence has a separate identity even when a chorus reuses a segment. Enforce sorted starts, safe integer bounds, end greater than start, valid segment indices, unique occurrence IDs and bounded payload. Support gaps. Never reuse timing for a different video or changed text hash automatically.
- study_listen_preferences — owner, collection, active track, active text, mode, revision and updated_at. Keep active references owner- and collection-scoped via composite foreign keys. A text-only pack needs no player rows. Do not assume study_source_releases.collection_id is unique. Check ownership via an existing release inside RPCs, and define cleanup on last release deletion. Cascade account deletion.

Enable RLS on every table, deny anonymous access, grant owner reads, use bounded RPCs for writes with auth.uid(), fixed search_path, explicit grants, ownership checks and optimistic revision checks. Use client mutation IDs to make retries idempotent. Return the committed revision. Concurrent edits must reload or offer conflict resolution. A failed replacement leaves the old track playable. Verify two users with identical collection IDs are isolated. Keep private text outside public builds and review backups.

Add account-scoped Dexie v5 stores for cached companions and pending edits if v4 is still latest. Fetch on pack open and refresh on reconnect or foreground. Reuse authenticated request handling in cloud.ts. Keep lyrics out of the generic study settings outbox. Queue offline timing edits against their base revision, clear only acknowledged edits, isolate account switches and prevent stale responses from changing another pack. Save the selected recording across devices. First release can restart playback at the beginning on another device.

**Done when** switching recordings, restoring the old one and reprocessing vocabulary preserve the correct timing, existing reviews, active sessions and shared sense IDs.

## 2. Make finding a recording automatic

### Discovery service

Create supabase/functions/youtube-discovery/index.ts and a provider-independent matching module. Enable YouTube Data API v3 on a Google Cloud project. Store a restricted server key as YOUTUBE_DATA_API_KEY in Supabase function secrets. Existing speech credentials do not establish YouTube access. Never put this key in Vite, Pages, logs or a client request. Verify the signed-in user, restrict browser origins to the deployed origin and explicit local development origins, support OPTIONS, bound query and response sizes, set timeouts, enforce per-user and project-wide request budgets and return Retry-After on throttling. Verify quota settings in the actual console before rollout.

Accept either an explicit video ID for validation or a confirmed search query, market and optional trusted channel ID. Query only Google API endpoints. Reject arbitrary URLs on the server. Do not send the source document, private lyrics, learning history or a title auto-filled from a lyric line. If title is inferred from source text, request a song name before searching. Use the viewer's selected market, initially PT for the Lisbon pilot, independently of pt-BR or pt-PT learning preferences.

1. Prefer a previously chosen recording. Respect manual locks. Revalidate an existing ID without searching. For known packs consult the maintained catalog below.
2. For a new title call search.list once with part=snippet, type=video, videoEmbeddable=true, videoSyndicated=true, order=relevance, regionCode, relevanceLanguage=pt, maxResults=5 and the displayed query. Avoid searches on keystrokes, every render, every sync or focus change.
3. Batch videos.list with part=snippet,status,contentDetails for the IDs. Check availability, embeddability, region allow/block rules, age restrictions and live/upcoming state. A metadata pass is provisional. The actual player can still reject playback.
4. Preserve YouTube's returned search order and metadata in the chooser, identify the source and keep LusoLex editorial guidance separate. Use explicit identity rules and user-provided preferences. Do not compute a popularity score, construct derived YouTube metrics or label a channel official from its display name alone.
5. Auto-attach only a unique eligible identity match against an independently maintained trusted channel or known video mapping for the exact song and requested edition. Prefer the artist, label or club's own full studio recording when no edition is requested. Treat a live version, fan performance, remix, instrumental, karaoke or cover as a different edition unless requested. Distinguish the Sporting march from the chant. If evidence is insufficient, show a compact chooser with preview and **Use this recording**. Allow **Change recording** and paste-link override at any time. A matching title alone cannot establish the right performance.
6. On zero results, quota exhaustion, missing key or network failure keep the saved pack, show **Paste YouTube link** and make retry explicit. For errors on an existing selection offer alternatives. Never silently replace a user's recording or transfer its timings.
7. Minimize retained API data. Keep search results ephemeral. Record separately which references came from the user or editorial catalog and which came from API responses. Refresh or delete stored API data within the applicable policy period, including cached copies. Schedule expiry checks before 30 days and enforce on read. Include removal, account deletion, YouTube terms, Google privacy disclosure and attribution in the release checklist.

### Agent-assisted catalog workflow

Create a versioned catalog of independently verified public YouTube links keyed by stable editorial slug and edition, separate from private user collection hashes. Map existing cover IDs to these slugs only where identity is unambiguous. Store editorial song/artist identity, verified channel identifier or video reference, edition and verification date. Never bundle private lyrics. Use a typed import validator and a dry-run report. For personal packs, use the same owner-scoped attach RPC as the app, with an authorized account session.

When asked to find the best version for a pack, inspect title, artist or club, locale and requested edition. Use the discovery service for metadata only. Compare identity with official artist, label or club references. Report selected URL, evidence, uncertainty and embed status. Save the link when the match is clear. If several editions fit, present one compact choice. Never claim to have heard or checked the lyrics from metadata. For initial rollout, prepare separate candidates for Vitória, Sporting march and Sporting chant. A learner's explicit choice overrides future catalog updates.

**Done when** fixtures cover a trusted match, two similarly named songs, a misleading unofficial channel, ambiguous live and studio edits, a blocked region, a deleted video, a quota failure and a manual override. Reopening on another device causes zero new searches for an existing selection.

## 3. Implement visible YouTube playback

Create app/src/listen/youtube.ts, player.ts and ListenPlayer.tsx. Define one adapter with ready, play, pause, seekMs, positionMs, durationMs, supportedRates, setRate, subscribe and destroy. Convert seconds at the adapter boundary. Use the official IFrame Player API with native controls, playsinline=1, correct location.origin and strict-origin-when-cross-origin referrer policy. Load once on intentional player open, share the loader promise, handle retry, clean up listeners, timers and iframe on unmount or account change. Ignore stale callbacks using a mount token. Validate pasted watch, youtu.be, shorts, embed and music.youtube.com links with URL and an exact host allowlist. Accept a single valid video ID. Discard tracking and playlist parameters. Never pass arbitrary embed HTML to the DOM.

Keep the player visible and unobstructed with its controls, ads, links and branding intact. Minimum viewport 200 by 200 pixels. Aim for 480 by 270 or larger where space permits. On narrow screens enforce minimum height even at 16:9. Use a separate scrolling lyric region below on phones and alongside on tablets. Keep word sheets within the lyric area. If the screen cannot accommodate both, pause and use a separate detail view. The user starts playback. Pause on navigation, hidden tab or loss of player visibility. Stop any competing dictionary audio. Never extract audio, transcribe the stream, cache YouTube media, hide the player or attempt to suppress ads. Keep Workbox caching limited to app assets.

Handle unstarted, cued, playing, paused, buffering, ended and blocked autoplay. Offer an explicit tap to play. Handle errors 2, 5, 100, 101, 150 and 153 with appropriate messages for invalid ID, playback failure, removal, embed restrictions or missing client identity. Offer retry, change recording and open on YouTube. An external player cannot drive synchronized lines. Only show supported speeds. Check the actual rate change event. Never use a timer to invent elapsed playback.

**Done when** a permitted test video plays inline on a real deployed origin, pauses, seeks, changes speed when supported, survives repeated navigation and cannot continue invisibly. Use a user-owned or authorized test video. Test errors with a fake adapter.

## 4. Attach real lyrics and synchronize them

Create listen/timeline.ts, lyrics-import.ts and TimingEditor.tsx. Implement in this order.

1. Reuse an existing genuine song source. Accept a private pasted or uploaded TXT, LRC, SRT or WebVTT companion for existing packs. Reuse importSource for supported formats. For LRC support metadata, multiple timestamps per line, hundredths and milliseconds, and signed offset tags. Normalize newlines, preserve refrain occurrences and punctuation, handle BOM, validate bounds and give line-specific errors. Never render embedded markup as HTML. Ensure a timed song import stays eligible for Listen even if parsed using the subtitles importer.
2. Prefer timestamps supplied for this particular recording. If attaching timings to existing text, match ordered occurrences, including repeats. Flag mismatches for review. Keep a separate companion if text differs. Never align by searching only the first matching string. A YouTube caption indicator does not grant caption-download access. Do not scrape captions or lyrics. User-provided or independently licensed timed text is the fast path.
3. For plain lyrics show a readable manual scroll view immediately. Offer **Sync while listening**. Tap **Line starts now** or press Space outside input fields while playing to mark each line from the actual player time and advance. Include undo, replay previous section, skip unsung line, repeat chorus, mark gap, save draft and resume. Store only completed marks. Allow one global earlier/later offset and individual nudges of 0.25 seconds. Preview before save. Avoid assigning evenly spaced guesses to the whole track. Confirm recording identity before copying any timings.
4. Implement a pure lookup by binary search over validated sorted cues. Evaluate positionMs minus offsetMs. Start inclusive, end exclusive. Use next start when end is absent and duration for the last line. Explicit gaps have no active line. For partial timelines never stretch a marked line across an unresolved section. Clamp seek targets to valid media bounds. Use the same offset for rendering and seeking.
5. Poll the actual player clock about four times a second only while playing and visible. Recompute immediately after state changes and seeks. Freeze on buffering. Update React state only on cue changes. Pause auto-follow while the learner scrolls and offer **Back to current line**. Respect reduced motion. A line loop seeks once at its end, waits for confirmation and stops on repeated seek failure. Allow a short adjustable lead-in. Avoid seeking through ads or overriding user actions.

**Done when** a repeated chorus highlights twice at distinct times, an intro and gap leave the lyric panel quiet, backward seeks and rate changes stay aligned, a saved correction appears on a second device, and a different recording never inherits a stale timeline. With a deterministic fake clock, highlight the correct cue by the next 250 ms sample. Manually check beginning, middle and end against an authorized recording.

## 5. Integrate with the central dictionary

Extract reusable anchor resolution from SourceExplorer in source-authoring.tsx. Preserve every occurrence. The existing display groups by sense, which can collapse repeated tokens. Resolve overlapping anchors by longest valid contextual phrase first, keeping a way to inspect individual words. Use original offsets and render text nodes. A gente opens the phrase meaning. A conjugated form shows its surface form and linked lemma. Use the sense actually chosen for that occurrence. Show an unresolved state when uncertain.

For separate companion lyrics use proposeSourceCards against the same central lexicon and existing pack selections. Reuse known sense IDs across Portuguese varieties. Respect curated exclusions and never add every lyric token to the pack automatically. Do not mutate a source release, mark an unknown word learned or create duplicate dictionary entries. Allow explicit reprocessing through the existing flow.

Provide a phrase panel with contextual meaning, available word audio, study status, **Replay line**, **Add to Deep Dive** and close. Pause first. Resume only on an explicit action when playback was previously paused. Use the existing startTuition path and duplicate checks. Respect previously skipped words during normal reviews. Looking up or replaying a line does not reset a skip, alter FSRS, acknowledge a due card or count toward a goal. Only show whole-line translations from a supplied or authorized translation track.

**Done when** a known shared phrase resolves to the same entry in Study and Listen, unknown words are readable, Deep Dive enrollment is idempotent and all review counters remain stable after playback.

## 6. Connect the learner journey

- Source authoring — extend the song form with artist or club, optional edition and recording choice. Allow Find on YouTube, paste link or skip. Start discovery after a successful save, make it cancellable and guard against late responses. Offer a retry on the saved pack. A learner with only a title and link can preview and add text before creating a study pack.
- Library — put Play song, Find recording or Resume setup next to the relevant pack. Provide Change recording, Add lyrics, Fix timing and Remove recording in its menu. Existing packs require no reimport.
- Today — one compact action on the focused song. Avoid adding another dashboard section. Opening Listen from a different pack must preserve focus and any unfinished review session.
- Listen — create a route using the existing app.tsx navigation pattern and collection ID. Support reload and back. Desktop and iPad landscape use two columns. Portrait keeps the native player above a readable scroll region, with the current line prominent. Keep native controls reachable in landscape and at large text sizes. In native fullscreen, let YouTube own the screen and resync on exit.
- Follow — continuous listening, current line and neighbors, tap a line margin or replay icon to seek, tap words for details. Listen first — hide the current text and nearby answers, pause at the line boundary, offer replay, reveal and next. Disable timed actions with a clear setup affordance when timing is missing.
- Offline — keep downloaded vocabulary, private cached text and pending timing edits available. Show a short connection message in the video area. Restore the selected recording after reconnect. Do not repeatedly search.

**Done when** a new learner can import, attach and play with one initial import action and a playback tap for a trusted match. Uncertain matches take one extra selection. Existing anthem packs can play with zero text and show their teaching examples under a distinct heading.

## 7. Verification checklist

Create targeted Vitest tests under app/src and an app/tests/listen-browser.mjs using the repository's Playwright conventions. Inject provider doubles only through test fixtures. Avoid real quota use in CI. Use Supabase integration tests for owner isolation and mutation replay. From app/ with the pinned Node toolchain run:

```sh
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/vitest run
VITE_LUSOLEX_SOURCE_PACKS=true VITE_LUSOLEX_LISTEN=true ./node_modules/.bin/vite build --mode pages
```

Serve the built site under /LusoLex/ and run browser tests with LUSOLEX_PREVIEW_URL pointing there. Run existing browser, source, sync and offline regression suites. Check the built bundle for accidental secrets and private text. Verify the following on the actual HTTPS deployment in addition to mocks.

- [ ] New and existing packs, automatic trusted match, ambiguous choice, link paste, remove, retry, replacement and rollback.
- [ ] Owner A cannot read or modify owner B's text, recording or timing through REST or RPC. Sign out during search and during playback. No stale state on sign-in.
- [ ] Verify quota caps, 403/429, offline recovery, invalid link, blocked embeds, missing referrer, slow network, native pause and external playback fallback.
- [ ] Reprocess vocabulary, switch packs, switch recordings, edit while offline on two devices and resolve a revision conflict. Test persistent selection after cache eviction.
- [ ] Verify a non-curated timed song and the three legacy anthem identities separately. Compare the selected edition against the supplied timing using a human listening check. Record any unverified identity explicitly.
- [ ] Desktop Chrome, Android installed PWA, iPad Safari and installed iPad PWA. Check portrait, landscape, touch targets, focus, reduced motion, light/dark, fullscreen return and large text. Record emulation separately from physical device checks.
- [ ] Existing new-word, review, skip, Deep Dive, sentence practice and progress flows pass. Passive listening creates no review events, streaks, points or goal celebrations.

## 8. Rollout and handover

1. Confirm Google project access, Data API enablement, key restrictions, actual available quota, Supabase deployment access and a permitted test recording with matching text. Keep working with fixtures if any dependency is missing. Do not repurpose the speech key. No learner needs a Google login for ordinary public embedded playback.
2. Apply the additive migration in a test environment, run RLS and concurrency tests, deploy the discovery function and configure secrets. Verify authenticated and anonymous behavior. Validate privacy disclosures, retention and API use against the current official requirements below.
3. Enable the flag in a preview build. Complete the end-to-end checklist. Release the database and function before the Pages client. Verify the published asset hash, service worker update and real search-to-play path. Roll back by disabling Listen and redeploying the prior client. Preserve user records.
4. Update docs/source-packs.md and docs/hosting.md with the learner workflow, environment variable names, setup, quota recovery, account deletion and troubleshooting. Report source and deployment revisions, tests, device evidence, pilot status and remaining blockers. A deployed player without live discovery is an incomplete release.

## Later increments

- Add a local-file adapter with a private device copy and optional account storage subject to explicit storage choices. Keep recordings separate from reusable pronunciation media. Align supplied lyrics automatically only with authorized local material or licensed timing data.
- Add Challenge using the existing word-block and sentence machinery with private text and occurrence IDs. Start with missing words and line reconstruction. Track genuine assessed answers separately from passive listening, dictionary coverage and regular word mastery. A hidden-text exercise cannot promise concealment of text burned into the video.
- Extend timed text to spoken passages, film clips and audiobooks after testing the same adapter contract. Avoid adding a separate vocabulary library per media type.

## Official implementation references

- [YouTube embedded player and events](https://developers.google.com/youtube/iframe_api_reference) and [player parameters](https://developers.google.com/youtube/player_parameters)
- [Search filters](https://developers.google.com/youtube/v3/docs/search/list), [video status and regional availability](https://developers.google.com/youtube/v3/docs/videos) and [quota calculator](https://developers.google.com/youtube/v3/determine_quota_cost)
- [Caption download authorization](https://developers.google.com/youtube/v3/docs/captions/download)
- [Required minimum functionality](https://developers.google.com/youtube/terms/required-minimum-functionality), [developer policies](https://developers.google.com/youtube/terms/developer-policies) and [branding guidance](https://developers.google.com/youtube/terms/branding-guidelines)

## Prompt for the implementing agent

Read AGENTS.md and docs/listen-implementation.md. Implement tickets 0 through 8 in order, starting with the fresh-install regression test. Keep YouTube discovery, visible embedded playback, private lyrics, working line sync and dictionary lookup in the first release. Use the existing central vocabulary IDs. Work one ticket at a time and leave a brief checkpoint after each. Continue with fixtures when credentials are missing. Record which live tests remain. Do not claim completion based on a mock provider. Defer the Later increments section.

## Repeatable playback check

[Open Depois da chuva](https://kndungu.github.io/LusoLex/#listen/demo) or choose **Try Listen** in Library. The sample uses the same transcript, playback clock, line controls and lookup panel as a song pack. Its three spoken examples have a small standalone glossary. No account, YouTube request, pack import or progress change is needed.

1. Press Play. The active line should change at 2.5 and 5.5 seconds.
2. Tap **guarda-chuva** to pause and see “umbrella”. **Hear in context** starts that line again.
3. Choose **Listen first** and replay a line. Playback should pause at the boundary. Reveal the line, then advance with **Next line**.
4. Return to Follow. Tap the play icon beside a timed line to resume there.

The nine-second sample combines existing pt-BR Charon example recordings in media/daily/2026-12-28 from google-0091ac968b379e533d74ef7d, google-d7069bc0ae93cc10e614fb14 and google-7d2c712db29ae1af043ece97. Their padded lengths are 2.5, 3 and 3.5 seconds. The recording stays outside the cloud companion model.

Run `node tests/listen-demo.mjs` from app with the preview URL described above. Use Vite preview or a server that supports media byte ranges. This exercises actual local audio in Chrome. The separate `node tests/listen-browser.mjs` uses simulated YouTube and cloud responses for attachment, lyric correction, timing undo, offset and reload. Physical devices and authenticated YouTube remain separate checks.


## Full-screen player release

The player takes over the app shell while open. Use Library to exit. YouTube stays visible above the lyrics in portrait, with a split layout on short landscape screens. Native audio uses the same controls. The 80 MB file limit applies to attaching local playback audio. The existing speech transcription importer has a separate, smaller limit.

Song creation accepts pasted lyrics or LRC. The first recording can use the supplied timeline. New recordings start with independent timing. Enhanced LRC only highlights words when every token has a matching start. For best results, put a timestamp before each word. Listen also accepts SRT and WebVTT through Edit lyrics.

The optional English step is enabled by default for songs and recording imports. It deduplicates identical lines, restores occurrence order and uses an installed browser translator or the pinned [OPUS Marian model](https://huggingface.co/Xenova/opus-mt-ROMANCE-en/tree/f60feaabe8bb435a5871e7702b25f53a01e770f8). Allow about 115 MB for first-use model weights plus runtime assets. Skip or cancel to continue without translation. English can be generated later in Listen. Lines over 500 characters need splitting. Machine translations may miss idioms. Changing lyrics invalidates the track translation and removes word timing from changed lines.

The existing private companion JSON stores translations and timings. Schema 6 adds an account-local IndexedDB table for attached audio, addressed by the file digest. No audio bytes or file paths are included in cloud requests. To restore a local track on another device or after clearing storage, choose Recording options, Change recording, then select the identical audio file.

## Sync lyrics

Open a song in Listen and choose **Sync lines**, **Fix timing** or **Resume sync**. While playing, tap the lyric as you hear it. Each tap timestamps that row and automatically saves it to Listen. Alternatively, tap **Line starts now** or press Space to time the highlighted row. You can also pause and scrub to mark a precise position. While paused, select a row to correct it, preview its start, clear its mark or nudge it by 250 ms. Use the all-lines controls to correct a constant delay. Skip leaves a gap for later. Undo is local to this editing session.

**Preview** follows the working timeline. The back arrow and **Done** return to Listen. No confirmation is required for new marks. **Done** can also apply a draft created by an earlier release. Replacing lyrics prompts before removing a draft.

Each recording keeps its own optional `timingDraft` with cues, offset and selected row inside the account's private pack companion. Wait for **Saving…** to clear and check that no offline or error notice remains before switching devices. Reopen Listen on the other signed-in device, then choose **Resume sync** or **Fix timing**. Local files must be attached separately. Playback position, speed and undo history are session controls.

Offline changes queue in IndexedDB. Reopen the pack online to retry if the editor was closed. Saves use the companion revision to reject conflicting writes. Finish on one device before editing on another. Loading the cloud version discards local changes. No additional database migration is required.
