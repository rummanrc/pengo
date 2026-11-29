# JLPT-style practice sets

Pengo includes three original **condensed practice sets** per level at
`#/exam`. These are not official questions, full-length mock examinations,
or calibrated predictions of a JLPT result. They sample the main item types
with fewer questions and substantially less listening material than a real
exam. Advanced reading passages now include long, short, comparative and
information-retrieval tasks; long passages alone do not establish calibration.

## Content and coverage

Revision 2 addresses the content review of PR #1. Existing IDs are retained;
new tasks have new IDs. Each definition is version 2 and carries
`format: "condensed"`. Original questions, passages and SVG illustrations
are authored for Pengo under the project license.

| Level | Questions in sets 1 / 2 / 3 | Main additions |
| --- | --- | --- |
| N5 | 55 / 56 / 55 | Orthography, linked text grammar, longer notices and emails, illustrated verbal expressions, genuine spoken quick responses |
| N4 | 60 / 60 / 60 | Vocabulary usage, linked text grammar, medium reading, longer notices, illustrated verbal expressions |
| N3 | 67 / 67 / 67 | More representative vocabulary readings, orthography, intermediate grammar contrasts, short inference and long reading, genuine summary listening and verbal expressions |
| N2 | 72 / 70 / 70 | Separate orthography and word formation, short inference, long thematic reading, extended retrieval notices, integrated reading in set 1, summary and integrated listening |
| N1 | 79 / 77 / 77 | Approximately 1,000-character long texts, short inference, multi-condition information retrieval, integrated reading in set 1, quick-response and integrated listening |

Total: **992 questions and 193 recordings**. All sets contain four-fragment
sentence-composition items with a ★ position. The data stores the canonical
fragment order as text; the key identifies the third fragment even after
options are reordered. Answer positions are distributed separately by set
and content section, removing the original N1 set 1 fixed-choice shortcut.
An answer position may occur at most 46% of the time in a content section.

The revision fixes malformed stems and incorrect keys (N2 g09/g15 and N1
set 3 v09), accepted alternative readings, ambiguous particles/conditionals,
multiple grammatical word orders, duplicated paraphrase targets, missing
course names, misleading explanations, an unidentified listening referent,
and the Friday-to-Monday three-night hotel itinerary. Plain-text paraphrase
prompts name their target explicitly instead of referring to an absent
underline. Where options changed, saved answers from revision 1 cannot be
interpreted using the revised order.

## Timed papers and scoring sections

Content remains organised as vocabulary, grammar, reading and listening for
review and raw-score reporting. `ModelTest.examSections()` groups those
questions into the official timed papers. Learners can navigate throughout
a paper, including between grammar and reading, until submitting it.

| Level | Timed papers (minutes) |
| --- | --- |
| N5 | Vocabulary 20; Grammar & Reading 40; Listening 30 |
| N4 | Vocabulary 25; Grammar & Reading 55; Listening 35 |
| N3 | Vocabulary 30; Grammar & Reading 70; Listening 40 |
| N2 | Language Knowledge & Reading 105; Listening 50 |
| N1 | Language Knowledge & Reading 110; Listening 55 |

These official time limits are **maximum allowances** for the shorter sets,
not empirically calibrated pacing targets. The timer uses wall-clock time;
leaving or reloading the page does not extend the deadline. An expired paper
is submitted before answer controls are rendered.

Scores remain an explicitly labelled **unofficial linear practice estimate**.
The true JLPT uses scaled scores; raw answers cannot reproduce them.

- N1–N3: Vocabulary + Grammar /60, Reading /60, Listening /60. Total is the
  sum of those three separately calculated estimates. Each minimum is 19.
- N4–N5: Vocabulary + Grammar + Reading /120, Listening /60. Minima are 38
  and 19 respectively; there is no separate reading veto.
- Overall thresholds: N1 100, N2 90, N3 95, N4 90, N5 80, all out of 180.

The result page displays the appropriate scoring sections for the level,
alongside the exact raw section counts. None of these estimates establishes
that a learner would pass the official examination.

## Listening and illustrations

Recordings are generated using Kokoro-82M (Apache-2.0), Misaki Japanese G2P
and UniDic, with the existing `jf_alpha`, `jm_kumo` and `jf_gongitsune`
voices. The generator adds numbered spoken alternatives for quick-response,
summary and verbal-expression tasks. Quick-response and verbal-expression tasks have three choices; summaries have
four. For these spoken-choice tasks, the runner displays answer numbers rather
than the Japanese choice text. Other listening tasks retain four printed alternatives. SVG scenes supply
visual context for verbal-expression tasks at N5–N3.

The runner offers one playback per item and sequential listening navigation.
Answering and moving forward unlock after the recording finishes. Answer
selection and flagging do not rebuild the player. If interrupted by a reload,
playback can continue from the saved position. Completed items remain locked.
The results page reveals all choices and transcripts and allows replay.
This is still item-by-item practice, not a continuous official examination
soundtrack; response intervals and proctor instructions are not simulated.
Synthetic pronunciation and pitch accent have not been independently certified.

`assets/audio/model-tests/manifest.json` fingerprints the text actually sent
to synthesis, including spoken options and voice settings. Changed transcripts
or spoken choices require new audio. The generator compares legacy recordings
with the original PR commit before adopting them, rather than trusting file
existence. Generation uses temporary files and atomic replacement; changed
recordings cannot inherit a stale fingerprint after a failed synthesis.

Build-time setup (keep the environment outside the repository):

```sh
python3 -m venv /tmp/pengo-model-tts
/tmp/pengo-model-tts/bin/pip install kokoro 'misaki[ja]' soundfile imageio-ffmpeg
/tmp/pengo-model-tts/bin/python -m unidic download
/tmp/pengo-model-tts/bin/python scripts/generate_model_test_audio.py
```

The generator uses system ffmpeg when available, otherwise imageio-ffmpeg.
`--level N5` limits the run; `--force` regenerates existing recordings too.

## Storage and packaging

`model-test.js` contains pure validation, grouping, scoring and session rules;
`model-test-ui.js` contains rendering, playback and persistence. Definitions
are fetched from `data/modeltests_n*.json` and mirrored in `data/bundle.js`
for file-URL fallback. Rebuild with `python3 scripts/build_bundle.py` after
changing any JSON. `scripts/sync_www.py` includes runtime modules, assets,
recordings, illustrations and data in the native staging directory.

New sessions use schema version 2 and record the test-definition version.
Incompatible active sessions are discarded to avoid scoring old answers
against reordered choices. Finished history is preserved, but older content
versions are labelled and excluded from current-set best/last scores.

## Verification

```sh
npm test
npm run test:content
python3 scripts/validate_model_tests.py
/tmp/pengo-model-tts/bin/python scripts/validate_model_tests.py --decode
# With Playwright installed and the app served locally:
node tests/test_model_test_browser.cjs
```

The content validator checks counts, required types by level, distinctive
passages, minimum long-reading lengths, composition fragments and keys,
answer-position distribution, three/four-choice schemas, illustration assets,
and audio fingerprints. `--decode` additionally decodes every MP3 and fails
if its decoder is unavailable. These structural checks do not replace human
Japanese-language editing or psychometric validation.

Unit regressions cover official paper groups, N4/N5 combined minima,
N1–N3 equal-weight scoring with unequal question counts, revised-content
session invalidation and three-choice answer bounds. Browser regressions
exercise cross-section navigation within a paper, hidden spoken choices,
single-play state, reload persistence, expired-paper submission and results.

## Official references

- [Current sections and times](https://www.jlpt.jp/e/guideline/testsections.html)
- [Scoring sections and thresholds](https://www.jlpt.jp/e/guideline/results.html)
- Item purposes: [N5](https://www.jlpt.jp/e/guideline/pdf/n5_e_revised.pdf),
  [N4](https://www.jlpt.jp/e/guideline/pdf/n4_e_revised.pdf),
  [N3](https://www.jlpt.jp/e/guideline/pdf/n3_e.pdf),
  [N2](https://www.jlpt.jp/e/guideline/pdf/n2_e.pdf),
  [N1](https://www.jlpt.jp/e/guideline/pdf/n1_e_revised.pdf)
- [Official samples](https://www.jlpt.jp/e/samples/forlearners.html)
- [JLPT FAQ](https://www.jlpt.jp/e/faq/): current vocabulary, kanji and grammar
  lists are not an official published level specification.

## Revision-2 verification record — 2026-11-30

- `npm test`: passed; model-test suite includes 15 checks.
- `npm run test:content`: passed (licensed-content and component suites).
- `validate_model_tests.py --decode`: 992 questions, 193 recordings; every
  recording decoded successfully and every content fingerprint matched.
- Playwright model-test suite: 49 checks passed, including mobile overflow.
- Fetch JSON and offline bundle definitions compared equal for all 15 sets.
- Native/web staging inventory contained every referenced recording and SVG.
- Mobile and desktop result layouts rendered and inspected.

This record reports software and structural verification, not independent
human certification of pronunciation or JLPT difficulty calibration.
