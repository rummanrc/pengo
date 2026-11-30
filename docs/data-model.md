# Data model and persistence

## Identity and indexes

| Content | Stored identity | In-memory lookup |
| --- | --- | --- |
| Kanji | Character, e.g. `一` | `DB.byChar[k] = { item, level }` |
| Vocabulary | Level/JMdict sequence/occurrence, e.g. `N5-1198180-0` | `DB.vById[id] = record` |
| Grammar | Preserved legacy ID or level/source slug, e.g. `N5-jld-desu-polite-copula` | `DB.gById[id] = record` |
| Course item | `{ type: "kanji" | "vocab" | "grammar", id }` | Resolved through those indexes |

Kanji lists overlap: this snapshot has 2,616 rows and 2,211 distinct characters. `byChar` is assigned in N5→N1 order, so later levels overwrite earlier records. Learned/favorite/note/SRS state is character-wide; per-level totals count rows in that level.

Vocabulary IDs depend on level, sequence, and occurrence order within a sequence. The replacement grammar source uses stable slugs, with 141 matched legacy IDs retained; source ordering does not change those IDs. Vocabulary IDs are not guaranteed stable under arbitrary source reordering/insertion. Preserve or migrate IDs when refreshing sources; otherwise existing backups may reference different or missing records.

## Kanji record: `data/n5.json` through `n1.json`

Each file is a UTF-8 JSON array.

| Field | Shape | Meaning |
| --- | --- | --- |
| `k` | string | Single kanji character |
| `meaning` | string | Primary English display meaning |
| `meanings` | string[] | Up to five CSV variants |
| `on`, `kun` | string[] | Readings; generator caps at six/eight |
| `strokes`, `grade`, `freq` | number or null | Metadata; lower positive frequency is more common |
| `jlpt` | `"N5"` … `"N1"` | This row's level |
| `components` | Component[] | Structural/mnemonic parts |
| `vocab` | `{ w, r, m }[]` | Up to six embedded compounds; not full vocab records |
| `sentences` | Sentence[] | Up to four examples |
| `confusables` | string[] | Up to eight look-alike characters |
| `hasStroke` | boolean | SVG existed when data was built |
| `cp` | string | Lowercase codepoint, padded to at least five hex digits |
| `mnemonic` | string | Curated CSV memory aid or deterministic template |

Component fields are `c` (display character), `m` (meaning), `rad` (Kangxi number or null), `isKanji` (boolean), `link` (dataset character or null), and `variantOf` (standard form or null). A part is not necessarily a canonical radical; mnemonic descriptions are not etymology.

Kanji sentences contain `jp`, `en`, `ro`, and optionally `furi`. `ro` is a legacy display field populated from source `kana` or an empty string; do not assume it is always romanization. `furi` is HTML using `<ruby>base<rt>reading</rt></ruby>` and may be partial or absent.

## Vocabulary record: `data/vocab_n*.json`

| Field | Shape | Meaning |
| --- | --- | --- |
| `id` | string | Level-qualified identifier |
| `seq` | string | JMdict sequence from CSV; may be empty |
| `word` | string | Kanji surface if present, otherwise kana |
| `reading` | string | Kana reading |
| `kanji` | string | Original kanji-form column; empty for kana-only |
| `meaning` | string | First normalized gloss |
| `meanings` | string[] | Up to six distinct split glosses |
| `jlpt` | string | Level |
| `sentences` | `{ jp, en, furi? }[]` | Up to three matched examples, possibly empty |

Example identifiers are actual data shapes; missing examples are allowed and not filled with invented sentences. Furigana can come from the dictionary annotator and optional Sudachi supplementation.

## Grammar record: `data/grammar_n*.json`

| Field | Shape | Meaning |
| --- | --- | --- |
| `id` | string | Stable source slug with level prefix, or a retained legacy ordinal |
| `point`, `jlpt`, `frequency`, `meaning` | strings | Display point, level, frequency category, meaning |
| `sections` | `{ label, html }[]` | Escaped source explanations, with generated `br` separators |
| `examples` | `{ jp, furi, en }[]` | Aligned source examples; can contain emphasis markup |
| `related` | string[] | Point names matched in related explanations, not IDs |
| `sourceId`, `reviewStatus` | strings | Pinned upstream identifier and draft/review status |
| `blankForms` | string[] | Japanese fragments from the source pattern, used only when found in an example |

The replacement source has no frequency ranking; `frequency` is empty rather than inventing categories. Related links store display point names, which the runtime resolves to IDs. Unmatched retired grammar progress is retained in backups without being applied to new notes.

## Metadata and fallback bundle

| File | Shape |
| --- | --- |
| `radicals.json` | 214 records `{ n, char, meaning, reading }`, canonical Kangxi order |
| `meta.json` | `{ levels: { N5: { count, stroke }, ... }, total, strokeCoverage }` |
| `vocab_meta.json` | `{ levels: { N5: { count, withSentences, withKanji }, ... }, total, withSentences, sentencePairs }` |
| `grammar_meta.json` | `{ levels: { N5: { count, withExamples, examples }, ... }, total, withExamples, examples, frequencies, unclassified, source }` |
| `bundle.js` | Classic script assigning `window.KK_DATA` |

Bundle keys are `levels`, `meta`, `radicals`, `vocab`, `vocab_meta`, `grammar`, and `grammar_meta`. It duplicates the JSON for environments where script loading works but fetch does not. It contains no user data or SVG bytes.

`DB` uses camel-case `vocabMeta`/`grammarMeta` internally and tracks `loaded` and `source` (`fetch` or `bundle`). Runtime indexes are derived and excluded from backups.

## Main local store

`STORE_KEY = "pengo:v1"`. Export is the serialized store itself, with no separate envelope/schema-version field.

On the same browser origin, startup migrates the previous `knowkanji:v1` key only when the Pengo key is absent. It validates the JSON object, writes the new key before deleting the old one, and retains the loaded progress in memory if persistence fails. An existing Pengo key takes precedence, including after an erase. The backup JSON shape and study item IDs are unchanged. This migration cannot cross native application sandboxes: export/import is required when moving from the old Android/iOS app ID to the new one.

| Fields | Shape/default | Purpose |
| --- | --- | --- |
| `learned`, `vLearned`, `gLearned` | `{ [id]: timestampMs }`, `{}` | Truthy learned state and initial timestamp |
| `fav`, `vFav`, `gFav` | ID arrays, `[]` | Favorites |
| `notes`, `vNotes`, `gNotes` | `{ [id]: string }`, `{}` | Trimmed notes |
| `srs`, `vSrs`, `gSrs` | `{ [id]: { box, due, lastReviewed?, lastCorrectDay? } }`, `{}` | Review box and epoch-millisecond due time |
| `quizBest`, `vQuizBest`, `gQuizBest` | `{ [level]: number }`, `{}` | Best raw ten-question, single-kind, single-level quiz score |
| `settings` | Object below | Presentation and practice preferences |
| `course` | Plan object or `null` | Active plan |
| `study` | Activity object below | Rolling statistics and one-time learning dedupe |
| `practice` | Session/history/badges/mistakes object | Resumable practice and daily motivation |

Default settings:

```json
{
  "theme": "light",
  "dailyGoal": 5,
  "autoplay": true,
  "hideBanner": false
}
```

Settings exposes theme, autoplay, and `dailyGoal` (3/5/10/20 unique items practiced per local day). The goal is independent of plan new-item pace. New plans at preset paces seed the goal with that number; later plan edits and custom paces preserve it. `hideBanner` remains a legacy preference.

Legacy `audioEngine` settings are removed on startup/import. Retired listening sessions fail validation and are discarded; other stored progress/history remains compatible.

### Plan object

```json
{
  "target": "N3",
  "examId": "",
  "examLabel": "",
  "examDate": "",
  "startDate": "2026-10-07",
  "dailyNew": 20,
  "unlockedDay": 1,
  "weights": { "kanji": 3, "vocab": 5, "grammar": 2 },
  "studyDays": [],
  "milestones": [],
  "quizzes": 0,
  "perfectQuiz": false
}
```

This is an illustrative default-shaped plan, not a required target/date. `Course.defaultCourse()` computes the local start date. The setup UI assigns `examId` the optional date string and accepts daily batches from 1–100; `upcomingExams()` itself returns year-month session IDs. Curriculum and content copies are not stored.

`unlockedDay` is one-based; `curriculum.length + 1` represents all batches unlocked. `studyDays` is a sorted unique local-date list. Milestone IDs come from `Course.MILESTONES`. See [course](course.md) for changes/resets and grading.

### Activity object

```json
{
  "days": { "2026-10-07": { "seconds": 15, "learned": 1 } },
  "loggedLearned": { "kanji:一": true },
  "migratedLearned": true
}
```

`loggedLearned` counts an item's first recorded learning once over the store's lifetime, even if its learned flag is later removed and restored. Startup migration credits existing learned timestamps to local dates and sets `migratedLearned`. Visible elapsed time flushes every 15 seconds, on visibility changes, and on pagehide; each flush is capped at 30 seconds. It measures visible app time, not verified active study.

The labels “This Week” and “This Month” represent rolling seven/thirty local-date windows, not calendar week/month boundaries. The daily dashboard streak uses actual practiced/learned items in `study.days`; passive visible time does not count. Course milestone streaks still use `course.studyDays`, now updated by all practice answers and first learning actions.

Daily entries also contain `attempts`, `correct`, and `practiced: { ["type:id"]: true }`. Wrong answers count as attempts and unique practice. Learned and reviewed instances of the same item count once that day. Migration reconstructs known item keys from old learned timestamps; any remaining legacy learned count is preserved as `legacyLearned`.

Quiz answers record `reviewed: { ["type:id"]: true }` and increment attempts/correct. Learning confidence choices record `recalled` and `practiced` item keys, without changing quiz attempts/correct/mistakes or promoting/resetting SRS. “Got it” also calls `courseMarkStudied`, preserving an existing review record or initializing the first review. Missing maps in old backups mean zero. Home subject counts derive from `practiced` keys. Legacy listened maps remain historical and earn no current card challenge progress. Challenges derive from the local-date ledger.

### Practice object

`practice` defaults to `{ session: null, pausedSession: null, returnSession: null, history: [], badges: [], mistakes: {} }` and is included in exports. Old backups get empty practice state. Nested practice containers receive normalization; invalid saved sessions or removed question/option IDs are discarded before rendering.

A version-1 session stores an ID, normalized configuration (`mode`, `kind`, `lv`, `size`, `format`), up to ten question references (`type`, `id`, `lv`, `variant`, `options` as IDs), `cursor`, `answers` (`ok`, `selected`), `startedAt`, and `startingBadges`. Content is resolved from DB; answers are saved before feedback. The cursor can point at an already answered question so its explanation can resume without a second grade.

`format` accepts `quiz` or `recall`. Unknown/retired listening links normalize to a quiz. Saved listening sessions are rejected. Learning cards have no options and retain the compatible `again` / `remembered` values for “Still learning” / “Got it”. Optional `revealedCursor` preserves a revealed card through details navigation and reload; it clears when the front is shown or the cursor advances. Stored choices resume without duplicate activity. No new storage version or destructive migration is required; historical grading stays intact.

Completion clears the active session and appends an ID-deduplicated summary to bounded history (at most 60 entries: the latest ten quizzes are protected, with remaining slots holding the newest other entries in chronological order). New summaries include `id`, `date`, `score`, `total`, `format`, `mode`, `kind`, `lv`, and `completedAt` (milliseconds). Older summaries remain valid; missing `kind` displays as “Quiz”. Learn displays the newest ten quiz results, newest first, with percentages normalized by each result’s total. Recall scores count learning-confidence choices and are excluded from Recent quizzes; card completion never awards plan quiz/perfect-quiz flags. Badges contain IDs from `Practice.BADGES`. Mistakes are keyed by `type:id`, with `{ type, id, misses, lastMissed }`; correct answers clear that entry. Session replacement preserves previously recorded activity and SRS.

## Separate onboarding state

`pengo:onboarded:v1` stores the string `"1"` after finishing/skipping the intro. It is not included in the main backup. Erase resets the main store and removes this flag. Imported progress does not by itself suppress a new platform's intro.

## Device reminder preferences

`pengo:reminders:v1` stores browser `{ enabled, time, lastDate }`, normalized to off/`19:00`/empty by default. `time` must be `HH:MM`; `lastDate` is the last local date with a daily alert. Android's private SharedPreferences `pengo_reminders` instead stores `enabled`, `time`, `lastDate`, `goalDate`, `nextAt`, and `permissionAsked`. The native bridge is authoritative on Android; browser preferences do not schedule native alarms.

Reminder preferences are outside `pengo:v1` and its progress exports. Import preserves this device's opt-in/time and updates native goal suppression from imported practice. Confirmed erase resets device reminder preferences and cancels native scheduling, without changing OS permission or removing imported external calendar events. Android's existing platform backup policy still applies. See [design and reminders](design-and-reminders.md).

## Backup and migration semantics

```mermaid
flowchart TD
    Input["Backup JSON text"] --> Parse["JSON.parse"]
    Parse --> Check["Object with at least one recognized progress key?"]
    Check -->|No| Reject["Reject with message"]
    Check -->|Yes| Replace["Replace store using defaults plus incoming fields"]
    Replace --> Normalize["Normalize settings and top-level maps/arrays"]
    Normalize --> Migrate["Migrate activity if needed"]
    Migrate --> Save["Save, apply theme, render, message"]
```

Import replaces rather than merges existing progress and has no preview/confirmation. It requires a non-array object with at least one of the learned/favorite/note/SRS keys. Top-level progress maps/arrays and activity containers receive basic normalization; nested SRS values, course fields, dates, IDs, and timestamps are not comprehensively validated. Unknown top-level properties survive `Object.assign`.

Startup loading also merges defaults but normalizes settings less thoroughly than import. Invalid JSON starts from defaults; syntactically valid malformed structures may still cause runtime errors. Failed main-store writes display a backup notice; an import success message is not proof of durable persistence.

Backup files are plaintext JSON with notes/progress; native uses a document picker and web uses sharing/download/file input. They carry no content dataset version. Preserve compatible IDs and test old backups before storage changes. See [security](security.md) and [testing](testing.md).

## Layered component content

`data/components.js` exports `KK_COMPONENTS`: KanjiVG `trees` retain nested `c`, `children`, `complete`, and optional `original`, `position`, `partial`, `part`, `number` fields. `complete` means named child groups cover the parent’s strokes; incomplete views are explicitly labeled. Nonconsecutive groups with the same `part` character/number merge; repeated independent characters remain distinct. `names` contains display facts. `stories` contains explicit references extracted only when the CSV mnemonic matches the shipped story. KRADFILE arrays remain available for comparison/fallback; original content IDs and level files are unchanged.

Restored plan setup keeps the existing store schema and accepts existing plans/backups without a new migration. Out-of-level learned/SRS/mistake data remains stored while a target level is active. Persisted sessions from another level are cleared on plan save or session validation, preserving answers already applied to progress. Onboarding remains a separate device preference; first-launch completion without a plan navigates to setup.

### Paused practice format

`practice.pausedSession` retains the other format when a learner switches between quiz and flashcards. It uses the same version-1 schema and validation as `session`; both slots survive backup/import, and both respect the chosen study-plan level. Old backups receive null. Switching swaps slots without grading; finishing clears only the active slot. Learning routes resume learning decks; Learn quiz routes resume quizzes. Format switching and completion preserve the other slot. `practice.returnSession` temporarily holds the original normal learning deck while a challenge runs. It uses the same session validation, survives backup/import, and defaults to null in older backups. Challenge configurations include `challenge`, `challengeDate` and `challengeLimit`; decks are capped at ten questions and can have an exact one- or two-item remainder. Completion or an expired challenge date restores the parked learning deck without changing the saved quiz. Detail routes accept a `deck` ID only when a valid matching learning session exists.

The device-local key `pengo:reminder-nudge-dismissed:v1` hides the Home reminder suggestion independently of notification opt-in. Dismissal never requests permission or changes reminders, survives progress imports, and resets with device erasure. It is not part of exported progress.

## JLPT-style practice state

`store.exams` preserves finished history and one active session. Revision-3 content uses sessions with schema version 2 and `testVersion`; incompatible sessions are dropped because choice orders changed. Earlier history remains visible but is excluded from current best/last scores. Content sections remain separate for raw scoring; timed paper indices refer to `ModelTest.examSections(test)`. Full listening papers store segment/cue schedules in each test definition. Playback position is derived from the paper deadline, so reloads cannot rewind a recording. N5/N4 question `furigana` maps are display hints and are absent on reading/orthography targets. See [model-tests](model-tests.md).
