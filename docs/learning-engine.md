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
| Context | context | Source occurrence, original example or added example |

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

An earlier app build has a strict reader for the original skill enum. Deploy the updated client and refresh installed devices before recording new skill reviews. The local implementation has not been published to GitHub Pages as part of this change.

Pronunciation assessment, stand-alone speaking exercises, connected-speech drills, picture naming, advanced sentence production, source replay sessions and a comprehensive mastery dashboard are later phases. The existing original-audio and examples remain available during learning.
