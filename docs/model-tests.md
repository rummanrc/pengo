# Model tests

Pengo ships two full, timed JLPT-style model tests per level (N5–N1)
at `#/exam`, in the web version and the Capacitor wrappers (same
code). Questions are brand-new and written for Pengo; they are
**not** past JLPT questions. Test 2 for every level was added on
2026-11-29 with the same structure and counts as Test 1, with all-new
targets, passages and listening scenarios (no overlap with Test 1 —
enforced by the validator, see below).

## Design

- `model-test.js` — pure logic (browser global + Node export, like
  `practice.js`): test-definition validation, session normalisation,
  scoring. Covered by `tests/test_model_test.cjs`.
- `model-test-ui.js` — list page, section intros with official-style
  time limits and a live countdown (auto-submit at zero), one question
  at a time, question-navigator grid, flag-for-review, listening player
  with play counts, results page with full review (explanations, and
  listening transcripts revealed only after finishing), and history.
- Progress lives in `store.exams` (`ModelTest.normalize`), saved to
  localStorage on every answer, so a test resumes after a reload.
  Backups/migration handle a missing `exams` key by degrading to empty.
- Data: `data/modeltests_n5.json` … `data/modeltests_n1.json`
  (a list of tests per level; currently two), fetched in
  `loadDataFetch()` with `[]` fallbacks and included in
  `data/bundle.js` (`scripts/build_bundle.py`) for the `file://`
  fallback. `loadData()` normalises each level to a list of tests that
  pass `ModelTest.validateTest` (older bundles stored a single test
  object per level). Tests are selected, resumed and scored **by test
  id**, and history/best scores are kept per test, not per level.

## Scoring — unofficial estimate

Per-section raw scores and percentages are exact. The scaled score is
a simple linear mapping: Language Knowledge (Vocabulary + Grammar) and
Reading combine to /120, Listening is /60, total /180. The pass
estimate uses the official overall pass marks (N1 100, N2 90, N3 95,
N4 90, N5 80) and the official sectional minimum of 19/60 applied to
each scaled section (Language Knowledge, Reading, Listening).

**This is not a JLPT pass prediction.** The real JLPT uses equated
(sectional) scaling that cannot be reproduced from raw scores; the app
labels the result an "unofficial estimate" everywhere it appears, in
line with the honesty rule in `docs/learning-improvements.md`.

## Content

Two tests per level, each mirroring real JLPT composition (condensed).
Counts below are per test:

| Level | Vocab | Grammar | Reading | Listening | Total | Minutes (V/G/R/L) |
|-------|-------|---------|---------|-----------|-------|-------------------|
| N5 | 14 | 14 | 12 | 10 | 50 | 20/20/30/25 |
| N4 | 15 | 15 | 15 | 10 | 55 | 25/25/35/30 |
| N3 | 15 | 15 | 18 | 12 | 60 | 30/30/40/30 |
| N2 | 16 | 16 | 21 | 12 | 65 | 35/30/45/30 |
| N1 | 18 | 17 | 23 | 12 | 70 | 40/35/55/35 |

Item types follow the real mondai: kanji reading, orthography,
context, paraphrase, usage; sentence grammar, sentence composition,
text grammar (N3+); at least 3–5 original reading passages per level;
listening task/point comprehension, summaries and immediate responses.
Vocabulary and grammar targets were checked in Python against the
app's own cumulative `data/vocab_n*.json` / `data/grammar_n*.json`
lists for the level (e.g. an N3 item's target is in the N5+N4+N3
lists); out-of-list targets found during authoring were replaced.
The same checks were run for Test 2, whose targets were additionally
chosen to differ from Test 1's wherever the in-level pool allows.

Test 2 reading topics, for the record: N5 — swimming-pool notice,
Kyoto family-trip diary, school-excursion notice. N4 — cooking-class
notice, museum field-trip email, learning to cycle, a morning-walk
habit. N3 — home cooking, community-centre courses, a part-time
bookshop job email, reducing household rubbish. N2 — public
libraries as community hubs, a pool notice, young traditional-craft
artisans, moving-company price plans, integrated A/B essays on
my-bottles vs water dispensers. N1 — what makes an apology succeed,
a closing mountain branch school, translation as creation,
integrated A/B texts on cashless payments, serendipity in science.

### Reference sampling (format only)

Past papers were used **only** to learn section composition, mondai
types, counts, timings and register — no question, passage or wording
was copied. Sampled from the public Drive archive the maintainer
provided (scanned-image PDFs; structure read from covers/section
pages): N1 July 2021, N2 July 2021, N3 July 2021, N4 2018 edition,
N5 2018 edition. The N4 2018 cover confirms the official shape used
for scoring context (Language Knowledge + Reading /120, Listening
/60, pass 90, sectional minima).

## Listening audio

Generated with **Kokoro-82M** (Apache-2.0; `hexgrad/Kokoro-82M`) and
Misaki Japanese G2P with UniDic — the TTS previously chosen for Pengo
in `docs/motivation-and-audio-plan.md`. Voices: `jf_alpha` (female),
`jm_kumo` (male), `jf_gongitsune` (announcements/service roles),
chosen per transcript speaker label. One MP3 per listening item
(112 files, 48 kbps mono, ≈13.3 MB total for both tests; Test 1
≈5.9 MB, Test 2 ≈7.3 MB — its N1/N2 transcripts are longer) under
`assets/audio/model-tests/<level>/` (Test 2 files are named
`t2-l01.mp3` …, so they cannot collide with Test 1), generated by
`scripts/generate_model_test_audio.py` (build-time only; the app
ships the MP3s). edge-tts was attempted first as a cross-check and
rejected: its WebSocket endpoint cannot be reached through this
build machine's egress proxy. If an item's audio is ever missing, the
runner shows an "audio unavailable" note instead of failing.

## Validation

- `scripts/validate_model_tests.py`: schema, counts per test, 4
  distinct options, answer range, unique ids/prompts — including
  **across Test 1 and Test 2 of a level** — a near-duplicate check on
  reading passages across the two tests (character-bigram Jaccard
  ≥ 0.5 fails), and audio files exist and decode via ffprobe (≥1 s).
  Result: **600 questions, 112 audio files, all valid.**
- `npm test` (includes `tests/test_model_test.cjs`, which now also
  covers two-tests-per-level and per-test session keying) and
  `npm run test:content`: **all suites pass.**
- Browser smoke (`tests/test_model_test_browser.cjs`, Playwright,
  optional suite): list renders 10 test cards, start/answer/flag,
  reload resume, finish, results + transcript review, history
  persisted per test id, and N5 Test 2 starting independently with
  its own session and card state — **22 checks passed.**

### Blind-solve double-check

Independent solver agents answered every test from prompts,
passages and transcripts only (answer keys stripped). A second,
local solver — Inkling-2-Mini on the maintainer's PC via its Pi
harness — answered a 10-question N5 sample plus the three rewritten
items below.

- Initial agreement with the keys: **N5 50/50, N4 55/55, N3 60/60,
  N2 65/65, N1 70/70 (300/300, 100%)**; Inkling sample 9/10.
- Agreement was not the whole story — solvers flagged 10 items,
  and **every flag was investigated and fixed**:
  - N3 v01–v05: the target kanji word was missing from the prompt
    sentence (answers were inferable from options, but the items
    were formally broken). Target words restored.
  - N1 g13: the keyed option itself was ungrammatical
    (「準備不足ようでは」 missing の). Option and explanation fixed.
  - N5 g02: は was a second defensible answer alongside を.
    Replaced with a destination-に item （友達の家に行く）.
  - N4 g07: both たら and ば conditionals fit. Replaced with a
    会議中 item.
  - N2 v08: 意志/意思 both fit the sentence. Rewritten around the
    fixed compound 意思疎通.
  - N2 v16: a distractor （季節に応じて咲く花） was also a correct
    use of 応じる. Replaced with a clearly wrong use.
  - Inkling's one sample disagreement was the same N5 g02 item.
- The three rewritten items (N5 g02, N4 g07, N2 v08) were re-solved
  by Inkling after the fix: **3/3 agreement** with the new keys.
  All other fixes are mechanical (restoring a missing word, adding
  a required の, swapping one distractor) and were re-validated by
  `scripts/validate_model_tests.py`.

### Blind-solve double-check — Test 2 (2026-11-29)

Independent solver agents answered each Test 2 from prompts, passages
and transcripts only (answer keys stripped), with instructions to
flag ambiguity as aggressively as they answered.

- Initial agreement with the keys: **N5 50/50, N4 55/55, N3 60/60,
  N2 65/65, N1 70/70 (300/300, 100%)** — and again the flags, not the
  agreement rate, were the useful signal: **16 items were flagged,
  every one investigated, and all 16 were genuine flaws that have
  been fixed**:
  - N4 v10: all four options were polite past forms before the
    nominaliser のが, so no grammatical completion existed. Options
    are now plain past forms.
  - N3 v08: hearsay そうです needed the plain form 続く, which was
    not among the options (causative/て-forms only). Options
    rewritten around the plain form.
  - N3 g01: にちがいない was as defensible as かもしれない. The stem
    now carries an explicit uncertainty cue
    （当たるかどうか分かりませんが).
  - N3 g02: the から clause (the train has just left) did not support
    the はず conclusion. Rewritten on a timetable basis (train due
    3:00, now 4:00).
  - N3 g14: うちに was also defensible beside たびに. The passage
    now carries the habitual marker いつも.
  - N2 v10: 約4割を超えている was grammatical beside the keyed
    占めて. The distractor is now 避けて.
  - N2 g03: あまりに is attested in the 〜あまり（に） pattern beside
    the keyed あまり. Replaced with a non-form.
  - N2 g05: 申し上げづらいです was grammatical beside 申し上げかねます.
    Replaced with a non-form.
  - N2 g06: 理解し得ない (impossibility) was at least as well
    supported as がたい. Replaced with 得る, which contradicts the
    stem's 本人にしか分からず.
  - N2 g14: インターネットを通しての＋N is a valid pattern beside
    を通じて. Replaced with a wrong-particle form.
  - N1 g02: ないではおかない was a synonymous second key beside
    ずにはおかない. Replaced — and the Inkling re-solve (below) then
    showed ずにはいられない is also attested with a causative for
    works that move people, so both いられない options were replaced
    with past-tense forms; only the present-tense key fits the
    timeless claim.
  - N1 g09: 彼をおいては〜ない is an attested variant beside
    をおいて. Replaced with the temporal おいてから.
  - N1 g14–g17 (text grammar): the passage's blank markers were
    missing (stray "、" artifacts) and the prompts were unnumbered,
    so no blank was identifiable. The passage now uses the Test 1
    format — 【 １ 】–【 ４ 】 markers with numbered prompts — and
    blank 4 sits at 技術は、【 ４ 】職人の身体に…, the location
    g17's explanation always described.
  - N1 r07: the principal's motive was only inferable. The shared
    passage now states it explicitly.
  - N1 r15–r19 (integrated reading): the two texts were never
    labelled A or B although every question refers to A/B. The
    passage now prefixes them Ａ：/Ｂ：.
- All 17 changed items (the 16 flags, with g02 changed twice) were
  re-solved blind by Inkling-2-Mini on the maintainer's PC:
  **17/17 agreement with the fixed keys, no item reported
  ambiguous.** (One procedural note: Inkling's first g02 answer came
  back empty because its reasoning consumed the token budget in
  JSON mode; the successful re-check used an `ANSWER=<index>` reply
  format.)

## Known limits

- Two tests per level; no item bank or rotation yet.
- Scaled scores are linear mappings, not JLPT equating (see above).
- Listening voices are synthetic (Kokoro) and dialogues use at most
  two alternating voices; transcripts carry speaker labels.
- Section timers pause only by leaving the page — the countdown is
  wall-clock, like the real exam.
