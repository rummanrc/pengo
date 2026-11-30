# Full-length JLPT-style mock exams

Pengo provides three original mock exams per level at `#/exam`. Revision 3
replaces the condensed sets with complete papers: **1,398 questions**, including
**426 listening questions**, across 15 exams. These are unofficial Pengo
materials. Full-length composition does not establish statistical equivalence
to the JLPT, and the score is not a prediction of an official result.

## Blueprint and content

[`resources/model-tests/blueprint.json`](../resources/model-tests/blueprint.json)
is the authoring contract. Counts are fixed mock-paper targets based on the
JLPT's approximate composition, including the reduced N4/N5 workloads and N1
listening section. Official question counts can vary between sittings.

| Level | Vocabulary | Grammar | Reading | Listening | Total per exam |
| --- | ---: | ---: | ---: | ---: | ---: |
| N5 | 25 | 16 | 6 | 24 | 71 |
| N4 | 28 | 20 | 9 | 28 | 85 |
| N3 | 35 | 23 | 16 | 28 | 102 |
| N2 | 32 | 22 | 21 | 32 | 107 |
| N1 | 25 | 20 | 26 | 30 | 101 |

Each level has three exams with these counts. Vocabulary includes the
level's reading, orthography, contextual meaning, paraphrase and usage tasks;
N2 also has word formation. Grammar includes sentence grammar, four-fragment
★ composition, and a connected cloze text with three or five blanks. Canonical
composition order is stored separately from the shuffled answer choices.

Reading follows a passage blueprint, rather than obtaining the question count
by repeatedly questioning one long text:

- N5: three short texts, one medium text with two questions, one retrieval task.
- N4: three short texts, two medium texts with two questions each, two questions
  on an information-retrieval source.
- N3: four short texts, two medium texts with three questions each, one longer
  text with four questions, and two retrieval questions.
- N2: five short texts, three medium texts with three questions each, two
  comparative questions, a thematic text with three questions, and two retrieval
  questions.
- N1: four short texts, three medium texts with three questions each, a long
  text with four questions, three comparative questions, a thematic text with
  four questions, and two retrieval questions.

Original passages, dialogues, questions, examples and SVG scenes are Pengo
contributions under Apache-2.0. They do not reproduce official exam questions.
Answer positions are distributed across each content section. Non-target
kanji in N5/N4 have display-only furigana; kanji-reading and orthography tasks
receive no hints. The cumulative app kanji inventory guides these hints; it
is not an official JLPT kanji list.

The earlier fixes to malformed stems, accepted readings, ambiguous alternatives,
incorrect keys and the Friday-to-Monday hotel itinerary remain addressed.
Some old short items have been replaced entirely, including connected clozes
and the simplified N2/N3 listening exchanges. Definition version 3 invalidates
active attempts against previous question content or answer orders.

## Papers, timing and scoring

| Level | Timed papers (minutes) |
| --- | --- |
| N5 | Vocabulary 20; Grammar & Reading 40; Listening approximately 30 |
| N4 | Vocabulary 25; Grammar & Reading 55; Listening approximately 35 |
| N3 | Vocabulary 30; Grammar & Reading 70; Listening approximately 40 |
| N2 | Language Knowledge & Reading 105; Listening approximately 50 |
| N1 | Language Knowledge & Reading 110; Listening approximately 55 |

Written papers allow navigation throughout their content until submission.
Timers use wall-clock deadlines; leaving or reloading does not add time.
Listening is paced by its recordings and ends after the last answer interval.
Its intro shows the actual approximate duration. The validator requires the
complete listening paper to fit within 90–100% of the level's allowance.
It rejects shorter workloads and recordings that would be cut off by the limit.
There is no end-of-paper silence added to reach a target duration.

Recorded paper durations for exams 1 / 2 / 3 (minutes): N5 27.19 / 27.79 /
27.32; N4 34.99 / 33.61 / 33.03; N3 37.02 / 36.49 / 36.20; N2 47.20 /
45.88 / 45.92; N1 50.24 / 49.81 / 49.77. These include directions, examples,
question numbers and the declared preview/answer intervals.

Scores remain **unofficial linear practice estimates**. The actual JLPT uses
scaled scores that cannot be reconstructed from these raw answers.

- N1–N3: Vocabulary + Grammar /60, Reading /60, Listening /60; each minimum 19.
- N4–N5: Vocabulary + Grammar + Reading /120, Listening /60; minima 38 and 19.
- Overall practice thresholds: N1 100, N2 90, N3 95, N4 90, N5 80, out of 180.

Finished history is retained. Older content versions are labelled and excluded
from current best/last scores. Session schema remains version 2, with the
independent test-definition version recorded in every attempt.

## Paced listening

A fixed playlist includes spoken directions, worked examples, question numbers,
preview periods and answer intervals. It reuses individual MP3s rather than
shipping duplicate hour-long audio files. Playback advances automatically;
there are no manual skip, seek or replay controls during the paper. Resuming
seeks to the elapsed wall-clock position, including within a recording.

Quick-response and verbal-expression items have three spoken choices; summary
items have four. The runner displays numbers for these choices. Summary and
integrated questions remain hidden until they are asked after the talk.
Integrated conversations with two questions play once, followed by both
questions in sequence. After finishing, review reveals choices, transcripts,
illustrations and replay controls.

Kokoro-82M, Misaki Japanese G2P and UniDic generate the recordings using
`jf_alpha`, `jm_kumo` and `jf_gongitsune`. Speech is slower at N5/N4. Synthetic
pronunciation and pitch accent have not been independently certified.
The papers have not undergone native-editor review or psychometric calibration.

`assets/audio/model-tests/manifest.json` fingerprints synthesis input, choice
order, voice and speed. Changed spoken content requires regeneration.
Playlist fingerprints bind all items, directions, examples and timing rules.
Audio generation uses temporary files, atomic replacement and locked manifest
merges for independent per-level runs. Line-level synthesis caches live outside
the repository.

## Rebuilding and verification

Use a separate environment, with Kokoro, `misaki[ja]`, soundfile,
imageio-ffmpeg and a downloaded UniDic dictionary:

```sh
python3 -m venv /tmp/pengo-model-tts
/tmp/pengo-model-tts/bin/pip install kokoro 'misaki[ja]' soundfile imageio-ffmpeg
/tmp/pengo-model-tts/bin/python -m unidic download
/tmp/pengo-model-tts/bin/python scripts/add_model_test_furigana.py
/tmp/pengo-model-tts/bin/python scripts/generate_model_test_audio.py
/tmp/pengo-model-tts/bin/python scripts/build_model_test_listening.py
python3 scripts/build_bundle.py
npm test
npm run test:content
/tmp/pengo-model-tts/bin/python scripts/validate_model_tests.py --decode
```

Both audio scripts support `--level N5` (through N1); the item generator also
supports `--force`. Only rebuild playlists after their item recordings are current.

Validation checks exact question-type counts, passage lengths and groupings,
cloze markers, four-fragment assemblies, distinct alternatives, answer-position
balance, duplicate reading/listening scenarios, fingerprints, playlist bounds,
shared-conversation references and audio inventory. `--decode` decodes every
item, direction and number recording. These structural checks complement
content review; they do not certify JLPT difficulty or native pronunciation.

The optional Playwright suite covers paper navigation, persistence, automatic
listening progression, reload position, hidden spoken choices and deferred
summary questions. See [testing.md](testing.md). Rebuild `data/bundle.js` after
JSON changes and verify `scripts/sync_www.py` stages all referenced audio and SVGs.

## Official references

- [Test sections and time](https://www.jlpt.jp/e/guideline/testsections.html)
- [Guidebook: purposes and approximate composition](https://www.jlpt.jp/e/reference/pdf/guidebook_s_e.pdf)
- [N4/N5 time and question reductions](https://www.jlpt.jp/e/topics/202009091599642827.html)
- [N1 listening change from December 2022](https://www.jlpt.jp/topics/202208051659676565.html)
- [Official sample questions and purposes](https://www.jlpt.jp/e/samples/forlearners.html)
- [Scoring sections and pass marks](https://www.jlpt.jp/e/guideline/results.html)

The older guidebook must be read together with the later revision notices.
