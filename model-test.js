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
    if (!Array.isArray(q.options) || q.options.length !== (sectionId === "listening" && ["quick-response", "verbal-expression"].indexOf(q.type) >= 0 ? 3 : 4)) return q.id + ": incorrect option count for item type";
    if (!q.options.every(function (o) { return typeof o === "string" && o.length > 0; })) return q.id + ": options must be non-empty strings";
    if (new Set(q.options).size !== q.options.length) return q.id + ": options must be distinct";
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) return q.id + ": answer out of range";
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
    var ids = {}, sections = {};
    test.sections.forEach(function (sec) {
      if (!isObj(sec) || SECTIONS.indexOf(sec.id) < 0) { errors.push("bad section: " + (sec && sec.id)); return; }
      if (sections[sec.id]) errors.push("duplicate section " + sec.id);
      sections[sec.id] = true;
      if (!Array.isArray(sec.questions) || !sec.questions.length) { errors.push(sec.id + ": no questions"); return; }
      sec.questions.forEach(function (q) {
        var err = validateQuestion(q, sec.id);
        if (err) errors.push(err);
        else if (ids[q.id]) errors.push(q.id + ": duplicate id");
        ids[q && q.id] = true;
      });
    });
    SECTIONS.forEach(function (s) {
      if (!test.sections.some(function (sec) { return sec && sec.id === s; })) errors.push("missing section " + s);
    });
    if (errors.length) return errors;
    if (test.format === "full-length") {
      var paper = test.listeningAudio;
      var listening = test.sections.find(function (sec) { return sec.id === "listening"; });
      var listeningQuestions = listening && Array.isArray(listening.questions) ? listening.questions : [];
      if (!isObj(paper) || !Number.isFinite(paper.duration) || paper.duration <= 0 || !Array.isArray(paper.segments) || !paper.segments.length || !Array.isArray(paper.cues)) {
        errors.push("full paper needs a listening playlist");
      } else {
        var lastEnd = 0;
        paper.segments.forEach(function (part) {
          if (!isObj(part)) { errors.push("invalid listening segment"); return; }
          if (typeof part.audio !== "string" || !Number.isFinite(part.start) || !Number.isFinite(part.end) || part.start < lastEnd || part.end <= part.start || part.end > paper.duration) errors.push("invalid listening segment");
          lastEnd = part.end;
        });
        lastEnd = 0;
        if (paper.cues.length !== listeningQuestions.length) errors.push("listening cue count mismatch");
        paper.cues.forEach(function (cue, i) {
          if (!isObj(cue)) { errors.push("invalid listening cue"); return; }
          if (!listeningQuestions[i] || cue.id !== listeningQuestions[i].id || ![cue.start,cue.audioAt,cue.questionAt,cue.end].every(Number.isFinite) || cue.start < lastEnd || cue.audioAt < cue.start || cue.questionAt < cue.audioAt || cue.questionAt >= cue.end || cue.end > paper.duration) errors.push("invalid listening cue");
          lastEnd = cue.end;
        });
        if (paper.duration > examSections(test).slice(-1)[0].minutes * 60) errors.push("listening recording exceeds paper limit");
      }
    }
    return errors;
  }

  function listeningPosition(paper, seconds) {
    seconds = Math.max(0, Number(seconds) || 0);
    var index = paper.cues.findIndex(function (cue) { return seconds >= cue.start && seconds < cue.end; });
    var segmentIndex = paper.segments.findIndex(function (part) { return seconds >= part.start && seconds < part.end; });
    return { index: index, segmentIndex: segmentIndex, finished: seconds >= paper.duration,
      questionVisible: index >= 0 && seconds >= paper.cues[index].questionAt };
  }

  function allQuestions(test) {
    var out = [];
    (test.sections || []).forEach(function (sec) {
      (sec.questions || []).forEach(function (q) { out.push(q); });
    });
    return out;
  }
  function totalQuestions(test) { return allQuestions(test).length; }

  /* Content sections stay separate for scoring; timed papers follow the JLPT. */
  function examSections(test) {
    var advanced = test.level === "N1" || test.level === "N2";
    var groups = advanced ? [["vocabulary", "grammar", "reading"], ["listening"]]
      : [["vocabulary"], ["grammar", "reading"], ["listening"]];
    var times = { N5: [20, 40, 30], N4: [25, 55, 35], N3: [30, 70, 40], N2: [105, 50], N1: [110, 55] }[test.level];
    return groups.map(function (ids, i) {
      return { id: ids.join("-"), label: ids.length === 3 ? "Language Knowledge & Reading" : ids.length === 2 ? "Grammar & Reading" : ids[0] === "listening" ? "Listening" : "Vocabulary",
        minutes: times[i], questions: allQuestions(test).filter(function (q) { return ids.indexOf(q.section) >= 0; }) };
    });
  }

  /* A fresh in-progress session. answers/flags are keyed by question id. */
  function newSession(test, now) {
    return { version: 2, testVersion: test.version, testId: test.id, level: test.level,
      sectionIndex: 0, questionIndex: 0, phase: "intro",
      answers: {}, flags: {}, replays: {}, audioDone: {}, audioPositions: {},
      sectionEndsAt: 0, startedAt: now || Date.now(), finishedAt: 0 };
  }

  /* Keep only sessions that still match a known test shape. */
  function normalizeSession(s, test) {
    if (!isObj(s) || s.version !== 2 || !test || s.testId !== test.id || s.testVersion !== test.version) return null;
    var known = {};
    allQuestions(test).forEach(function (q) { known[q.id] = q.options.length; });
    var answers = {}, flags = {}, replays = {};
    Object.keys(isObj(s.answers) ? s.answers : {}).forEach(function (id) {
      var a = s.answers[id];
      if (known[id] && Number.isInteger(a) && a >= 0 && a < known[id]) answers[id] = a;
    });
    Object.keys(isObj(s.flags) ? s.flags : {}).forEach(function (id) { if (known[id] && s.flags[id]) flags[id] = true; });
    Object.keys(isObj(s.replays) ? s.replays : {}).forEach(function (id) {
      if (known[id] && Number.isFinite(s.replays[id]) && s.replays[id] > 0) replays[id] = Math.floor(s.replays[id]);
    });
    var papers = examSections(test);
    var sectionIndex = Math.min(Math.max(0, Math.floor(Number(s.sectionIndex) || 0)), papers.length - 1);
    var sec = papers[sectionIndex];
    return { version: 2, testVersion: test.version, testId: s.testId, level: test.level,
      sectionIndex: sectionIndex,
      questionIndex: Math.min(Math.max(0, Math.floor(Number(s.questionIndex) || 0)), Math.max(0, sec.questions.length - 1)),
      phase: ["intro", "running", "sectionDone"].indexOf(s.phase) >= 0 ? s.phase : "intro",
      answers: answers, flags: flags, replays: replays,
      audioDone: Object.fromEntries(Object.entries(isObj(s.audioDone) ? s.audioDone : {}).filter(function (e) { return known[e[0]] && e[1] === true; })),
      audioPositions: Object.fromEntries(Object.entries(isObj(s.audioPositions) ? s.audioPositions : {}).filter(function (e) { return known[e[0]] && Number.isFinite(e[1]) && e[1] >= 0; })),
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

  /* Linear practice estimates use the official level-specific scoring sections. */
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
    var combined = test.level === "N4" || test.level === "N5";
    if (!combined) languageReading = languageKnowledge + reading;
    var scaledTotal = languageReading + listening;
    var passMark = PASS_MARKS[test.level] || 90;
    var sectionsPass = (combined ? languageReading >= 38 : languageKnowledge >= SECTION_MIN && reading >= SECTION_MIN) && listening >= SECTION_MIN;
    var scoringSections = combined
      ? [{ label: "Language Knowledge & Reading", score: languageReading, max: 120, minimum: 38 }]
      : [{ label: "Language Knowledge", score: languageKnowledge, max: 60, minimum: 19 }, { label: "Reading", score: reading, max: 60, minimum: 19 }];
    scoringSections.push({ label: "Listening", score: listening, max: 60, minimum: 19 });
    return { perSection: per, scoringSections: scoringSections,
      scaled: { languageKnowledge: languageKnowledge, reading: reading,
        languageReading: languageReading, listening: listening, total: scaledTotal },
      passMark: passMark, sectionMin: SECTION_MIN, sectionsPass: sectionsPass,
      estimatedPass: scaledTotal >= passMark && sectionsPass,
      correct: SECTIONS.reduce(function (n, s) { return n + per[s].correct; }, 0),
      total: SECTIONS.reduce(function (n, s) { return n + per[s].total; }, 0),
      disclaimer: "Unofficial estimate only. Pengo's scaled score is a simple linear mapping of your raw score; the real JLPT uses equated scaling, so this is not a JLPT pass prediction." };
  }

  return { LEVELS: LEVELS, SECTIONS: SECTIONS, PASS_MARKS: PASS_MARKS, SECTION_MIN: SECTION_MIN,
    examSections: examSections, listeningPosition: listeningPosition, validateTest: validateTest, validateQuestion: validateQuestion,
    allQuestions: allQuestions, totalQuestions: totalQuestions,
    newSession: newSession, normalizeSession: normalizeSession,
    normalize: normalize, score: score };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ModelTest;
