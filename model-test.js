"use strict";
/* Pure model-test rules: validation, session handling and scoring.
   Content, DOM and persistence stay in model-test-ui.js / app.js.
   Scores are UNOFFICIAL estimates: Pengo is not the JLPT, and a raw
   percentage here is not a JLPT pass prediction (see docs/model-tests.md). */
var ModelTest = (function () {
  var LEVELS = ["N5", "N4", "N3", "N2", "N1"];
  var SECTIONS = ["vocabulary", "grammar", "reading", "listening"];
  /* Official overall pass marks (out of 180) — used only for the estimate. */
  var PASS_MARKS = { N1: 100, N2: 90, N3: 95, N4: 90, N5: 80 };
  /* Official sectional minimum applied to each scaled 60-point section. */
  var SECTION_MIN = 19;

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

  /* Validate one question; returns an error string or null. */
  function validateQuestion(q, sectionId) {
    if (!isObj(q)) return "question is not an object";
    if (typeof q.id !== "string" || !q.id) return "question missing id";
    if (q.section !== sectionId) return q.id + ": section field mismatch";
    if (typeof q.type !== "string" || !q.type) return q.id + ": missing type";
    if (typeof q.prompt !== "string" || !q.prompt) return q.id + ": missing prompt";
    if (q.passage != null && typeof q.passage !== "string") return q.id + ": passage must be string or null";
    if (!Array.isArray(q.options) || q.options.length !== 4) return q.id + ": needs exactly 4 options";
    if (!q.options.every(function (o) { return typeof o === "string" && o.length > 0; })) return q.id + ": options must be non-empty strings";
    if (new Set(q.options).size !== 4) return q.id + ": options must be distinct";
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) return q.id + ": answer out of range";
    if (typeof q.explanation !== "string" || !q.explanation) return q.id + ": missing explanation";
    if (sectionId === "listening") {
      if (typeof q.transcript !== "string" || !q.transcript) return q.id + ": listening needs a transcript";
      if (q.audio != null && typeof q.audio !== "string") return q.id + ": audio must be a string path";
    }
    return null;
  }

  /* Validate a whole test definition; returns a list of error strings. */
  function validateTest(test) {
    var errors = [];
    if (!isObj(test)) return ["test is not an object"];
    if (typeof test.id !== "string" || !test.id) errors.push("test missing id");
    if (LEVELS.indexOf(test.level) < 0) errors.push("test level invalid: " + test.level);
    if (!Array.isArray(test.sections) || !test.sections.length) { errors.push("test has no sections"); return errors; }
    var ids = {};
    test.sections.forEach(function (sec) {
      if (!isObj(sec) || SECTIONS.indexOf(sec.id) < 0) { errors.push("bad section: " + (sec && sec.id)); return; }
      if (!Number.isFinite(sec.minutes) || sec.minutes <= 0) errors.push(sec.id + ": bad minutes");
      if (!Array.isArray(sec.questions) || !sec.questions.length) { errors.push(sec.id + ": no questions"); return; }
      sec.questions.forEach(function (q) {
        var err = validateQuestion(q, sec.id);
        if (err) errors.push(err);
        else if (ids[q.id]) errors.push(q.id + ": duplicate id");
        ids[q && q.id] = true;
      });
    });
    SECTIONS.forEach(function (s) {
      if (!test.sections.some(function (sec) { return sec.id === s; })) errors.push("missing section " + s);
    });
    return errors;
  }

  function allQuestions(test) {
    var out = [];
    (test.sections || []).forEach(function (sec) {
      (sec.questions || []).forEach(function (q) { out.push(q); });
    });
    return out;
  }
  function totalQuestions(test) { return allQuestions(test).length; }

  /* A fresh in-progress session. answers/flags are keyed by question id. */
  function newSession(test, now) {
    return { version: 1, testId: test.id, level: test.level,
      sectionIndex: 0, questionIndex: 0, phase: "intro",
      answers: {}, flags: {}, replays: {},
      sectionEndsAt: 0, startedAt: now || Date.now(), finishedAt: 0 };
  }

  /* Keep only sessions that still match a known test shape. */
  function normalizeSession(s, test) {
    if (!isObj(s) || s.version !== 1 || !test || s.testId !== test.id) return null;
    var known = {};
    allQuestions(test).forEach(function (q) { known[q.id] = true; });
    var answers = {}, flags = {}, replays = {};
    Object.keys(isObj(s.answers) ? s.answers : {}).forEach(function (id) {
      var a = s.answers[id];
      if (known[id] && Number.isInteger(a) && a >= 0 && a <= 3) answers[id] = a;
    });
    Object.keys(isObj(s.flags) ? s.flags : {}).forEach(function (id) { if (known[id] && s.flags[id]) flags[id] = true; });
    Object.keys(isObj(s.replays) ? s.replays : {}).forEach(function (id) {
      if (known[id] && Number.isFinite(s.replays[id]) && s.replays[id] > 0) replays[id] = Math.floor(s.replays[id]);
    });
    var sectionIndex = Math.min(Math.max(0, Math.floor(Number(s.sectionIndex) || 0)), test.sections.length - 1);
    var sec = test.sections[sectionIndex];
    return { version: 1, testId: s.testId, level: test.level,
      sectionIndex: sectionIndex,
      questionIndex: Math.min(Math.max(0, Math.floor(Number(s.questionIndex) || 0)), Math.max(0, sec.questions.length - 1)),
      phase: ["intro", "running", "sectionDone"].indexOf(s.phase) >= 0 ? s.phase : "intro",
      answers: answers, flags: flags, replays: replays,
      sectionEndsAt: Number.isFinite(s.sectionEndsAt) ? s.sectionEndsAt : 0,
      startedAt: Number.isFinite(s.startedAt) ? s.startedAt : Date.now(), finishedAt: 0 };
  }

  /* Normalise persisted exam state (active session + finished history).
     Unknown/garbled input degrades to empty state, like Practice.normalize. */
  function normalize(value) {
    var v = isObj(value) ? value : {};
    var history = Array.isArray(v.history) ? v.history.filter(function (h) {
      return isObj(h) && typeof h.testId === "string" && LEVELS.indexOf(h.level) >= 0 &&
        Number.isFinite(h.total) && Number.isFinite(h.scaledTotal) && Number.isFinite(h.finishedAt);
    }).slice(-50) : [];
    return { session: isObj(v.session) ? v.session : null, history: history };
  }

  function scale(raw, total, points) {
    if (!total) return 0;
    return Math.round((raw / total) * points);
  }

  /* Score a finished (or partial) answer set.
     Grouping follows the JLPT: Language Knowledge (Vocabulary+Grammar)
     and Reading are reported separately at N1–N3 in the real exam and
     combined at N4–N5; Pengo always reports per-section raw scores, a
     combined Language Knowledge + Reading scaled score /120, Listening
     /60, and a total /180. The sectional minimum check uses each
     60-point scaled section (Language Knowledge, Reading, Listening). */
  function score(test, answers) {
    answers = answers || {};
    var per = {};
    SECTIONS.forEach(function (s) { per[s] = { correct: 0, total: 0, pct: 0 }; });
    allQuestions(test).forEach(function (q) {
      per[q.section].total++;
      if (answers[q.id] === q.answer) per[q.section].correct++;
    });
    SECTIONS.forEach(function (s) { per[s].pct = per[s].total ? Math.round((per[s].correct / per[s].total) * 100) : 0; });
    var lkRaw = per.vocabulary.correct + per.grammar.correct;
    var lkTotal = per.vocabulary.total + per.grammar.total;
    var languageKnowledge = scale(lkRaw, lkTotal, 60);
    var reading = scale(per.reading.correct, per.reading.total, 60);
    var listening = scale(per.listening.correct, per.listening.total, 60);
    var languageReading = scale(lkRaw + per.reading.correct, lkTotal + per.reading.total, 120);
    var scaledTotal = languageReading + listening;
    var passMark = PASS_MARKS[test.level] || 90;
    var sectionsPass = languageKnowledge >= SECTION_MIN && reading >= SECTION_MIN && listening >= SECTION_MIN;
    return { perSection: per,
      scaled: { languageKnowledge: languageKnowledge, reading: reading,
        languageReading: languageReading, listening: listening, total: scaledTotal },
      passMark: passMark, sectionMin: SECTION_MIN, sectionsPass: sectionsPass,
      estimatedPass: scaledTotal >= passMark && sectionsPass,
      correct: SECTIONS.reduce(function (n, s) { return n + per[s].correct; }, 0),
      total: SECTIONS.reduce(function (n, s) { return n + per[s].total; }, 0),
      disclaimer: "Unofficial estimate only. Pengo's scaled score is a simple linear mapping of your raw score; the real JLPT uses equated scaling, so this is not a JLPT pass prediction." };
  }

  return { LEVELS: LEVELS, SECTIONS: SECTIONS, PASS_MARKS: PASS_MARKS, SECTION_MIN: SECTION_MIN,
    validateTest: validateTest, validateQuestion: validateQuestion,
    allQuestions: allQuestions, totalQuestions: totalQuestions,
    newSession: newSession, normalizeSession: normalizeSession,
    normalize: normalize, score: score };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ModelTest;
