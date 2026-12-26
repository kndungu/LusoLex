# LusoLex • Today, listening and independent study

Design proposal · 26 December 2026 · Based on the local application and four verified collection selections. The mock uses illustrative learner counts. No personal study history was inspected.

## The experience to aim for

Open LusoLex for two minutes on a busy day. See the current collection and the exact number of new words left. Meet three of them, answer a short question about each, and leave. Later, pick up a five-prompt review on another device. If a word keeps tripping you up, work through that one word. Each activity saves its place. None decides when you can enter the others.

**The first release should restore control even if the rest of the redesign is delayed.** Ship the scheduling and resume fixes with a simple permanent New words card. Then introduce the listening game and expand the visual changes.

## 1. Why the current experience breaks down

| Finding in the current app | Change |
| --- | --- |
| In `study.ts`, globalDailyPlan halves dailyNew at 30 due prompts and quarters it at 60, rounding up. A target of 10 becomes 5 or 3. | Keep one configured target. Use workload to suggest a short review round only. |
| In `app.tsx`, Today hides both start actions during tuition. The daily router and study renderer also give tuition priority. | Navigate by explicit activity and saved session. Only an explicit Deep Dive route may render Deep Dive. |
| In `db.ts`, startSession can reopen any existing session with the same pack ID. A review may also take priority over a learning request. | Resume only the requested activity. Keep separate storage for colliding sessions and test cloud compatibility. |
| In `today-plan-cards.tsx`, both cards are previews. The action to learn appears elsewhere. | Give each card a clear start or resume button and a separate preview. Preserve reading ahead. |
| Learning already groups introductions in threes, then checks meaning and listening or context. A review batch can contain 20 prompts. | Offer natural stopping points after a trio and five reviews. Never insert an unrelated task mid-round. |
| One introduction is recorded when the learner advances past the introduction. | Label this count “introduced”. Show unfinished practice separately. A preview, replay or repeated attempt earns no extra introduction. |

### Daily contract

- Count distinct canonical sense IDs introduced on the learner’s configured calendar day across all packs. Remaining = max(0, configured target − introduced today). Select up to that many complete unseen senses from the focus, in existing pack order. Keep the existing limit on additional skill tracks separate.
- Keep a stable order for a started round. Show the next unstarted words and any in-progress checks separately. If a different device already introduced a word, reconcile before showing it again. When a target changes or midnight passes, re-evaluate unstarted slots. Preserve active answers and finish checks for words already seen.
- A switch of focus keeps today’s count. Pause the old pack, name it in Library, and use the new focus for remaining slots. Never silently fill from another pack. When a shared sense occurs in two songs it counts once. Distinct senses of the same spelling retain their own examples and meanings.
- With 3 introduced, 7 remaining and only 4 complete unseen cards, show “4 ready now · 3 still needed”. Offer those four, then an explicit choice of another downloaded collection. Explain download, missing media, exhausted pack and no focus separately. Keep the two-day reserve visible in Library and the production report. For 10/day, plan for 20 complete unseen cards after today’s remaining slots. Never withhold usable cards to protect the reserve.
- At zero target, offer target settings and optional practice. At target reached, offer “Finish today’s practice” for pending checks, then “Revisit today’s words”. Keep past-due work visible without penalties or surprise redirects.
- A Deep Dive owns only its affected sense and skill while actively remediating it. Exclude that pair from ordinary rounds while retaining the underlying due date. Recheck at round boundaries. Preserve unrelated skills, delayed checks, five visible stages and the existing day/week/month follow-ups. A new failure offers help at the next pause. The learner can continue.
- Preserve the daily review celebration and lifetime calendar. Never merge introduction counts, aided practice and independent reviews into one completion metric.

## 2. A calmer Film Room

**Today** uses the current cover as the new-word card. A compact review ring links to lifetime progress. Reviews show all due prompts and the next short round. Deep Dive shows one named case, stage and remaining cases. The bottom suggestion offers one useful activity tied to recent words. Move stock warnings into Library unless today's supply is affected. Show sync failures with a recovery action. Successful saves stay quiet.

**Practice** opens the suggested exercise directly. Let the learner choose listening, meaning, speaking or writing from a secondary activity picker. Offer “Today’s words”, “Current pack” and “All studied words”. Default to today’s eligible examples, then ask before widening scope. No unseen vocabulary is introduced through a side exercise. A familiar sentence may contain incidental words, so prefer examples with familiar supporting vocabulary when known.

**Library** places the focus first, followed by downloaded and available packs. Keep Create and Import here. Each pack shows ready unseen words, overlap already learned, offline status and any paused activity. A focus change updates Today immediately. Preserve the existing cover assets and small collection switcher.

**Progress** opens on the lifetime calendar with day, month and year navigation. Selecting a day separates introductions, independent reviews and optional practice. Show the next useful action under missed skills. A listening error should lead to listening practice. Show breakdowns by pack without double-counting shared words. Keep settings, account and diagnostics accessible from the profile.

**Study** uses a consistent top row for exit, activity and local progress. Explain the requested action in one line. Keep the input and primary action near each other above the soft keyboard. Show dialect beside audio. Collapse extra notes until feedback. Use the existing symbol, teal, coral, serif headings, cinematic covers and warm neutral surfaces. Navigation moves to the bottom on phones, stays horizontal on iPad and desktop, and recedes during a round. Use one column on phones and paired secondary cards on wider screens. Keep controls at least 44 CSS pixels, respect safe areas, text scaling, high contrast and reduced motion.

## 3. Build what you hear

### Why this belongs in LusoLex

[Practice Portuguese’s guide](https://help.practiceportuguese.com/article/73-how-do-i-use-the-site) describes lessons, review and dialogue practice. The specific tile interaction comes from your observation. The opportunity here is to reuse the exact sentence and sense a learner has already encountered.

[Siegel and Siegel](https://files.eric.ed.gov/fulltext/EJ1135116.pdf) studied a set of bottom-up listening activities with 53 learners. Their work motivates tasks that help learners identify words in continuous speech. It does not isolate a tile interface. [Yanagisawa’s small retrieval study](https://www.jstage.jst.go.jp/article/katejournal/30/0/30_11/_pdf/-char/ja) found that the direction of retrieval matters, particularly for producing forms. Selecting visible words provides substantial help. [Kim and Webb’s meta-analysis](https://onlinelibrary.wiley.com/doi/abs/10.1111/lang.12479) supports spaced language practice. These findings support a sequence of listening, guided reconstruction and later independent recall. The exact round sizes, tile counts and timing below are product hypotheses to test.

### A round

1. Play the entire recording on a deliberate tap. Keep the transcript and translation hidden. Offer replay, pitch-preserving 0.8× playback and “Show blocks” for learners who want to listen before seeing the bank. Never auto-play on page load.
2. Tap a block to append it. Tap a placed block to return it. Keep empty bank slots stable, offer undo and allow insertion at a chosen gap. Drag is optional. Give keyboard users native controls, stable focus, an announced position and move-left/right actions. Follow [WCAG guidance on dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html).
3. Check only on request. For exact listening, match the recorded order. Keep the correct beginning, identify the first mismatch in words, and let the learner edit. A grammatical alternative earns “That order can work. Listen for where the speaker put mais tarde.” Avoid declaring it bad Portuguese. Never claim an alternative is grammatical unless reviewed.
4. After a repeat miss, offer a meaning cue or reveal the next phrase. After another miss, show and replay the line, then allow one guided rebuild or move on. No endless retries. Replay alone is normal listening. Track slow playback and hints separately.
5. Reveal the restored sentence with capitalization, punctuation, target span, translation and one precise usage note. Follow with an optional meaning question or shadowing. Later, ask for the target in a different context without blocks. Do not copy the whole sentence into the next prompt.

**Example pair from the shared library**

- *Nós vamos preparar o café mais tarde.* The group is describing a future plan. Start with **nós / vamos preparar / o café / mais tarde**, then seven individual words.
- *Vamos montar a mesa antes que escureça.* The speaker is proposing an action. After listening, ask whether this is an invitation or a report of a plan. The difference depends on context and delivery. Never grade isolated *vamos* as if only one meaning exists.

### Exercise progression

| Format | Best moment | What it tells us |
| --- | --- | --- |
| Put three or four phrases in order | First guided encounter, longer lines, repeated misses | Can the learner hear the main groups? |
| Rebuild from individual words | Optional after a trio, or in Practice | Can they segment and order this recording with visible choices? |
| Pick the missing sound | Later, with one reviewed contrast such as *na* versus *da* | Can they hear a consequential difference? |
| Change one part of the sentence | After successful listening, using authored substitutions and agreement | Can they apply the pattern in another situation? |
| Type a missing phrase or say the sentence | Delayed follow-up, bank hidden | Can they retrieve it with less support? |
| Choose what the speaker meant | Ambiguous forms such as *vamos* | Did they understand the situation? |

Launch with the first two formats. Defer distractors and transformations until the alternatives have been checked. Use exact order only for matching a recording. For a meaning-based build, accept authored alternatives or provide self-assessment. Never compare open Portuguese production to one rigid ordering.

**Placement and scoring.** Offer at most one optional build after a learning group in the pilot. Practice can run two or three lines consecutively. In Deep Dive use a relevant build in place of one guided exercise only when the target is listening or sentence context. Preserve the independent checks. Keep ordinary scheduled questions intact. Store a separate practice result keyed by attempt, sense, locale, example revision and format. Keep first attempt, retries, hint level and completion distinct. A tile result cannot update FSRS, count as an independent review, trigger tuition or establish mastery. Later unassisted answers use the existing grader. Never create an extra scheduled card for every sentence.

## 4. Feasibility and content

Local audit using verifyBundle, the linked source selections and isStudyReady. The conservative first pass required attached example audio and a sentence of 4–9 whitespace-separated words containing letters and spaces with one final punctuation mark. The count is a planning estimate. Audio alignment, intelligibility, target spans and pedagogical quality still need checking.

| Collection | Ready entries with sentence listening | First-pass candidates |
| --- | ---: | ---: |
| Cidade de Deus | 92 | 61 |
| Vitória Anthem | 38 | 34 |
| O Mundo Sabe Que | 30 | 25 |
| A Marcha do Sporting | 58 | 43 |
| Across pack memberships | 218 | 163 |

There are 179 distinct ready sense IDs and 153 distinct candidate sentence texts after removing overlap. A repeated text can have different audio. Count playable items by example revision and recording locale. Start with O Mundo, then Vitória, A Marcha and Cidade. Keep this capability optional so adding it never makes existing complete cards unavailable.

- Derive the exercise from the central original example paired with its own recording. Resolve by sense, actual spoken locale, exact transcript and audio digest. Never pair a source lyric or subtitle with a different example’s recording. Do not require song audio, new generated media or a per-play server call.
- Store optional reviewed phrase boundaries, target offsets, acceptable variants and short feedback in teaching profiles. Keep them independent of pack membership. Version offsets against the exact normalized transcript. Skip mismatches and stale media with a reason in the audit.
- Preserve accents and contractions such as *do*, *na* and *à*. Keep *diz-me* intact. Preserve names and learner-visible spelling. Avoid giving away the first tile through capitalization. Restore original typography at reveal. Give repeated words distinct token IDs but match equivalent occurrences by normalized text. Shuffle deterministically per attempt, avoiding the answer order. For long or punctuation-heavy lines require reviewed grouping or leave them for standard listening.
- Store a seed, example hash and token order for resume. Never depend on microphone access. Use locally cached media, handle failed playback without a miss and offer a clearly labelled reading alternative. No precise phrase replay without validated time boundaries. Keep private source text out of telemetry and public files.

## 5. Delivery sequence and acceptance gates

### Release 1 — Protect the daily target

1. Add failing planner and navigation tests in study.test.ts and browser fixtures. Exercise 0, 29, 30, 59, 60 and 200 due prompts, target 0/10/25, partial introductions, 4 pending Deep Dives, same-pack paused reviews and mixed reviews.
2. Remove the backlog multiplier in globalDailyPlan. Factor out a single allowance calculation used by Today, pack study, buffer reporting and session creation. Remove implicit review-first routing for explicit Learn. Scope tuition rendering to deliberate navigation.
3. Keep the existing mixed review slot. For legacy same-pack reviews, add a versioned activity slot keyed independently from pack identity. Update Dexie, cloud-sync validation, Supabase session operations, outbox version checks, exports where applicable and resume lookup together. Current sync requires session.id to equal collectionId(packKey), so simply suffixing a local ID will break sync. Deploy compatible readers first, then migrate on first use with version checks. Preserve session UUID, original pack key, cursor, graded feedback, drafts and event keys. Keep a recoverable legacy copy until acknowledgement. Prevent old clients overwriting newer slots. Resolve simultaneous introductions by sense ID. Offline devices can exceed the target independently. Preserve real history and stop further introductions upon reconciliation.
4. Ship the permanent action and preview. Verify a learner with 68 due, 4 Deep Dives and 3 of 10 introductions can reach all 7 remaining complete words immediately and resume the original review with its draft intact. Verify on two clients, offline reload, midnight, focus switch and pack upgrade.

### Release 2 — Today and the study shell

Build the compact ring, focus cover, three independent actions, five-prompt review pauses and explicit round endings. Preserve the read-ahead list, calendar, goal settings and automatic sync. Test 320px phones, Android Chrome, portrait and landscape iPad PWA, desktop keyboard, both themes, large text and reduced motion. Require no clipped actions and no forced transition into another activity.

### Release 3 — Listening pilot

Add a deterministic sentence builder and coverage report, a local practice route and a reusable audio and tile control. Validate the first small pack plus the two contrasting *vamos* examples. Test duplicate tiles, contractions, accents, localized audio, silent devices, reload, wrong order, skip, hints, correct order and keyboard-only completion. Verify the review, introduction and tuition ledgers are unchanged after play. Roll out behind a switch with standard listening as the fallback.

### Release 4 — Integrate and extend

Add guided use after trios and inside relevant Deep Dives. Extend to remaining packs in ascending size. Add Library stock and pause states, lifetime progress drill-downs and optional practice sync. Keep current IDs and historical results. Enable harder variants only where authored data permits.

### Decide whether it works

The release gate is zero incorrect redirects and zero lost sessions in the backlog matrix. Then compare days with enough eligible stock by target attainment, review backlog age, delayed unaided recall and abandonment. For blocks, compare similar words with and without the optional exercise at the next independent check and again a week later. Track first tries separately from assisted completions. With one learner, use the results as directional feedback. If blocks increase time without improving later recall, keep them optional in Practice. If older reviews drift, offer another short review round without cutting the new-word target.

## Initial implementation, 26 December

Today uses independent learning, review and tuition entry points, three-word learning groups and five-prompt mixed review rounds. Existing accounts keep their existing review history. A legacy per-pack review is moved to a UUID-based review slot only if it blocks learning; the server's existing collection-key contract accepts the slot without a database migration. A second-device regression test covers the new slot. Previous clients should be refreshed before using it. Existing review prompts already in a paused round retain their order.

Practice supports short recorded original examples, tap-to-order tiles, deterministic shuffle, repeat words, hearing the same sentence at two speeds, hints, guided two-word groups and optional skip. The app unlocks the tiles after playback or offers a reading fallback when audio is unavailable. The same builder is available during relevant guided tuition. Results and unfinished tile attempts are device-local. The initial format does not yet include curated distractors, authored phrase boundaries, transformations or a cross-device practice-results ledger. These are follow-up enhancements and do not affect the daily study schedule.

Library shows complete unseen stock and paused learning. The lifetime calendar opens by default and shows introductions alongside review answers for a selected day. The existing complete-card reserve production report remains active.

Verification: unit and cloud exchange fixture tests, author tests, typecheck, production build, Chromium offline tuition resume and actual recorded sentence test across four viewport widths in both themes. Real two-account cross-device session collisions and a physical installed iPad remain to be tested.
