# Vocabulary learning engine

The application derives exercises centrally from the shared sense ID, the entry's linguistic data, and the collection's available context and audio. It uses the same eligibility rules for film, songs, books and future imports.

| Exercise | Stored skill | Eligibility |
| --- | --- | --- |
| Reading recall | meaning | Study-ready sense |
| Reading recognition | meaning, assisted review | Curated or existing compatible alternatives |
| Listening comprehension | listening-meaning / listening-meaning-pt-PT | Recording or supported device voice for practice |
| Dictation | listening / listening-pt-PT | Recording or supported device voice for practice |
| Active vocabulary | production-native | Suitable lexical word or expression |
| Regional comparison | production | Existing reviewed European Portuguese comparison |
| Context, grammar and collocations | context | Source occurrence, original example or added example |
| Image naming and picture recognition | production-native / meaning | Concrete sense with suitable verified illustration or contrasting illustrations |
| Portuguese definitions and situational cues | production-native | Curated sense-specific prompts |
| Spelling discrimination | listening / listening-pt-PT | Accented forms with an available recording |
| Connected-speech comprehension | sentence-listening / sentence-listening-pt-PT | Original sentence and matching spoken recording |
| Pronunciation and shadowing | pronunciation / pronunciation-pt-PT | Word recording, and example recording for shadowing |
| Open sentence production | sentence-production | Original example or added example |

Learning histories remain attached to sense and skill IDs. Existing dictation, reading, context and comparison-production IDs are retained. The new listening-comprehension and primary-production tracks start independently. A correct assisted answer receives at most FSRS Hard and cannot establish delayed recall. Historic answers remain in the learner's history. Earlier records do not distinguish typed from multiple-choice answers, so their previous recall estimates remain historical evidence.

New sessions introduce groups of up to three words before asking for independent meaning recall, followed by an audio-comprehension or context exercise when available. Reviews add further tracks progressively, with a daily allowance based on the configured new-word target and at most one previously unstarted track per sense in each due list. Existing due reviews continue across all installed collections. Context exercises rotate among source occurrences, original examples and additional examples when available. Additional examples and curated English alternatives are keyed by lexical meaning, so they can be reused across collections. Audio may be deferred without an incorrect grade.

Function words with ambiguous English translations use context. Existing reviewed spelling and meaning variants are accepted. Simple English infinitive glosses accept the verb without “to”. The app also distinguishes several Portuguese accent pairs whose spelling changes the word.

## Audit and enrichment workflow

Run the following command using Node 24 from the app directory. The optional source-content file selects source collections from the canonical release and allows the same eligibility audit to be performed on each collection separately.

```sh
node tools/audit-learning.mjs PATH_TO_VERIFIED_BUNDLE [PATH_TO_SOURCE_CONTENT] > PATH_TO_PRIVATE_AUDIT
```

The audit verifies the bundle before inspecting exercise coverage. It returns counts, eligible exercises, the number of entries with recognition support and additional context, and a frequency-ordered list of sense IDs needing required enrichment. Source inputs and the detailed list stay private. The [aggregate baseline](../reports/learning-coverage.json) describes the tested local releases.

Use the output to prioritise missing original examples, verified IPA, word and sentence recordings, and visual context decisions in the existing authoring workbench. A documented text-only visual decision is a valid result. Additional contexts and recognition alternatives can be added centrally without republishing every collection. Existing media review and distribution checks continue to apply.

## Compatibility and release

Backup format 2 includes the new skills and assisted-review evidence. The updated reader also accepts format 1 without altering its saved IDs. The cloud transport uses the existing JSON event feed, which accepts the extra skill identifiers and fields. Runtime regression tests exercise history replay and a second-device handoff with the new listening skill.

Backup format 3 adds the advanced exercise tracks, self-assessment and context provenance. Both formats 1 and 2 remain readable. The updated client checks for a waiting service worker when returning to the foreground and offers an update action. Clients running the earlier strict enum reader must close and reopen the app once to receive the new client before syncing newly introduced skills.

## Advanced practice

Advanced exercises become due after the learner establishes delayed written recall and the word has aged at least seven days. The source and recording determine which options are available. Picture and definition prompts vary the productive or reading exercise rather than introducing a separate review schedule for each cue. Recorded sentence comprehension, pronunciation and open sentence production have their own tracks and are explicitly self-assessed. The optional microphone control plays a temporary local recording and never includes it in sync or an exported backup.

The study interface distinguishes audio, recognition, production and introduction cards and is designed for keyboard and touch use. Source collections offer an ungraded passage practice mode that hides glosses until the learner reveals them. Film coverage can suggest a segment to rewatch using the learner's own copy.

## Sentence practice

Practice selects recorded examples for studied vocabulary across installed packs. Overdue sentences come first. New examples favour listening and context difficulties, then other mistakes and recent introductions. Equivalent sentences with the same spoken locale share a schedule even when their recordings change.

Each completed reconstruction gets its own FSRS result at the learner’s retention target. A clean first attempt earns Good, help earns Hard, and an incorrect order followed by correction earns Again. Skipping postpones the exercise for the current visit. The daily target is a milestone. Practice continues until all available work is complete and then shows the next due time.

Sentence reviews sync as timestamped events with a stable sentence identifier. They contribute to the daily sentence count independently of word reviews. Earlier completion timestamps still count towards daily totals. Guided Deep Dive exercises count towards the target without rescheduling standalone practice.

## Progress

Today displays a daily activity ring and seven-day answer bars. Progress opens the full month calendar, with year calendars and comparable lifetime monthly bars. Selecting a past date reveals the practised words. Every committed review counts once across collections, including incorrect answers and self-assessed exercises. The default daily answer goal is 30. Settings can set a new goal beginning today in the account time zone. Date-effective goal changes sync as individual settings events and are included in backups, so changing a goal preserves earlier earned rings.

The Progress dashboard counts eligible, started senses once across installed packs. Reading, spoken meaning recall, active vocabulary, spelling and context display delayed recall at the configured retention target. A word becomes established when all its available core tracks have retained recall. Pronunciation and sentence practice display self-assessed participation separately.

A targeted practice button can open due exercises for a selected skill, using the existing account-wide queue. Pack coverage estimates use reading, dialect-appropriate listening, and active vocabulary recall. They describe mapped vocabulary evidence. Long-term recall is calculated from documented independent answers following at least seven or thirty days without practice of that skill. The new-context statistic measures first recorded independent attempts at additional examples. These statistics accumulate from tagged reviews as learners study.

The audit returns both required enrichment and optional advanced-content improvements such as concrete vocabulary illustrations, definitions and additional original examples. It records applicability by exercise format per collection. Future daily media reservations can use those queues when selecting new reviewed senses. Advanced imagery and curated cues will expand as the central library grows.

## Shared visual library

Original cleared illustrations are stored once by stable sense ID in `media/shared-visuals.json`. The app uses a verified bundle illustration when present and otherwise resolves the shared image. Pages builds check the WebP SHA-256 digest and publish it under a content-addressed URL. The service worker precaches these assets. All installed packs can use the same picture without republishing their source text or audio releases. Picture recognition can use semantically distinct approved images from the shared catalog. The daily workflow sorts source collections by their current unique-sense counts and completes the smallest collection before proceeding.

## Hints and Deep Dive

Use Hint during recall to reveal up to three clues. A correct answer with help counts towards activity and receives at most Hard. Only independent recall qualifies for delayed mastery. Saved sessions remember hint use until the prompt changes.

Add to Deep Dive saves one shared meaning across collections. Undo it on the card or remove it in Progress → Deep Dive. Only explicit saves from the manual queue version open a lesson. Earlier lessons and missed answers remain in history. Normal reviews stay available.

Today recommends a set of five once five meanings are waiting. A dismissible prompt appears once per local study day on this device. A round rotates up to five words through explanation, guided practice, independent recall, a connecting exercise and confirmation. Practise a single word from Progress to focus on one lesson. Guided steps never change the review schedule. Two independent successes graduate a word. Progress lists follow-up checks after a day, a further week and a further month. A missed retention check affects regular scheduling and does not automatically add the word again.

## Fully enriched materials

The shared teaching profile can supply original examples, a Portuguese definition, a situation, English distractors, picture eligibility, grammar, collocations and mistake guidance. Normal review and Deep Dive both use the same sense profile. Earlier authored exercise material remains available in the versioned legacy exercise catalog for compatible entries. New content belongs in stable-ID profiles. Context rotates through all eligible extra examples and the source context; sentence production rotates model examples on successive reviews.

The enrichment audit checks three distinct examples including the baseline, three compatible distractors, productive cues for eligible words, grammar, combinations, teaching explanation, mistake guidance and applicable picture material. Progress shows the number meeting these content requirements per pack. Study readiness remains the scheduling gate, and the enrichment count describes materials, independently of learner mastery.

### Context-dependent meanings

Some shared senses require the surrounding sentence to identify the intended meaning. The teaching profile supports `contextualMeaning`, form-specific `contextualAnswers` and optional usage cues. Reading uses an original example and identifies the target form. Listening for meaning uses the recording of that same example sentence. Dictation continues to use the exact word recording. When `contextualProduction` is enabled, active recall supplies a translated gap requiring the appropriate Portuguese form. Saved, unanswered prompts are refreshed on installation or sync while preserving already graded feedback and review history.

For `ir`, movement, future intention and commands remain distinct senses. For example, *ir ao mercado* means to go to the market, *Nós vamos estudar* can describe going to study, and an invitation *Vamos estudar!* means let's study. The cue establishes which usage is being tested.
