# Cidade de Deus vocabulary review

The model proposed analyses for all 12,375 candidate word occurrences from the user-supplied subtitle revision, with no offset alignment failures. The ranked [candidate inventory](cidade-de-deus-candidate-inventory.csv) contains 1,877 proposed lemma and part-of-speech groups. These groups await sense review. A private expression queue contains 253 recurring two- and three-word sequences for further review.

## Lemmatization benchmark

Two sets of 120 token occurrences were annotated in context by a single Codex reviewer. Each had 20 examples from each of six categories: function words, inflected verbs, colloquial forms, contractions, name candidates, and ambiguous forms. The held-out occurrences were distinct from the initial set; some spellings recur across both sets.

On the held-out set, the original spelling matched 56 of 120 expected lemmas. The spaCy pipeline matched 98 after splitting the multiword lemmas it emits for contractions. With explicit Brazilian Portuguese normalization rules, it matched 114 of 120 (95%). The remaining errors included the negative use of `num` and uses of `ir` misread as `ser`. This measures lemma matching on a single-reviewed sample. Dialect, sense accuracy, and the complete corpus require separate review. [Portuguese spaCy model metadata](https://github.com/explosion/spacy-models/blob/master/meta/pt_core_news_sm-3.8.0.json)

## Final subtitle inventory

| Disposition | Occurrences |
| --- | ---: |
| Mapped to study senses | 11,684 |
| Proper names | 690 |
| Punctuation | 4,333 |
| Excluded transcription fragment | 1 |
| Unresolved | 0 |
| **Total** | **16,708** |

The source-order pass resolved the final 973 cases. It mapped 923 to study senses, marked 49 proper-name components, and excluded one fragment from a broken transcription. The registry holds 1,769 draft word senses across 1,186 lemmas and 1,776 normalized surface forms. It records 12,232 required sense links. For 548 tokens, mastery requires both mapped senses. [Ranked frequency inventory](frequency.csv) · [Reviewed senses](cidade-de-deus-reviewed-senses.csv)

Context review accepted 428 expression matches across 46 senses and rejected 99 candidate sense matches. All 527 matches produced by the 48 catalog definitions have a verdict. The reviewer screened 253 recurring sequences and also considered phrases found during cue review. Expression occurrence counts use their own denominator. Selected constituents of 26 fixed expressions map to the corresponding expression ID for token coverage. [Expression review](cidade-de-deus-expressions.json)

The closing audit checked offsets for every token across 1,492 cues and confirmed that every eligible token has a required mapping. A stratified review covered 60 occurrences across function words, verbs, contractions, names, ambiguous forms, and colloquial or rare forms. The contextual expression pass also corrected a probing use of *qual é?*. The one malformed fragment is recorded explicitly. Rare source readings and the sync of the user-supplied 25 fps subtitle against a matching video edition still need audio verification. [Closing audit](linguistic-audit.json) · [Registry validation](cidade-de-deus-registry-validation.json)

The shortlist reflects the final subtitle counts. The existing text draft still contains its approved 40 IDs. Glosses and register labels in this inventory are drafts for linguistic enrichment. [40-entry worksheet](cidade-de-deus-pilot-worksheet.csv) · [Refreshed shortlist](cidade-de-deus-pilot-shortlist.csv)
