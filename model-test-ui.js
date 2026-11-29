"use strict";
/* Model-test views (#/exam). Loaded before app.js; helpers run after its
   data/store boot, like practice-ui.js. Test definitions live in
   DB.modelTests (data/modeltests_n*.json); progress lives in
   store.exams (see ModelTest.normalize). */
var examTimer = null;
var examPlayer = null;

function examState() {
  if (!store.exams) store.exams = ModelTest.normalize(null);
  return store.exams;
}
function examTests(level) {
  var arr = DB.modelTests && DB.modelTests[level];
  if (Array.isArray(arr)) return arr;
  return arr ? [arr] : [];
}
function examTest(level, testId) {
  var arr = examTests(level);
  if (testId) return arr.find(function (t) { return t.id === testId; }) || null;
  return arr[0] || null;
}
function examTestById(testId) {
  if (!testId) return null;
  for (var i = 0; i < ModelTest.LEVELS.length; i++) {
    var t = examTest(ModelTest.LEVELS[i], testId);
    if (t) return t;
  }
  return null;
}
function examSession() {
  var st = examState();
  if (!st.session) return null;
  var test = examTestById(st.session.testId) || examTest(st.session.level);
  var s = ModelTest.normalizeSession(st.session, test);
  if (!s) { st.session = null; save(); return null; }
  st.session = s;
  return s;
}
function examSaveSession(s) { examState().session = s; save(); }
function examHistoryFor(level, testId) {
  return examState().history.filter(function (h) {
    var test = examTestById(h.testId);
    return h.level === level && (!testId || h.testId === testId) && test && h.testVersion === test.version;
  });
}
function examFmtClock(ms) {
  var sec = Math.max(0, Math.ceil(ms / 1000));
  var m = Math.floor(sec / 60), s = sec % 60;
  return m + ":" + String(s).padStart(2, "0");
}
function examStopTimer() {
  if (examTimer) { clearInterval(examTimer); examTimer = null; }
  if (examPlayer) { examPlayer.pause(); examPlayer = null; }
}

/* ---------- List page ---------- */
function renderExamHome(view) {
  examStopTimer();
  var st = examState();
  var active = examSession();
  var activeTest = active ? examTestById(active.testId) : null;
  view.innerHTML = "<h1>Model Tests</h1>" +
    "<p class=\"explain\">Condensed, timed JLPT-style practice sets — three per level, with original questions written for Pengo. These cover the main item types with fewer questions than a full exam. Official paper time limits are upper bounds, not calibrated pacing targets for these shorter sets. " +
    "Scores are <strong>unofficial estimates</strong>: Pengo's scaled score is a simple mapping of your raw score and is not a JLPT pass prediction.</p>" +
    (active ? "<section class=\"card exam-resume\"><h2>Test in progress</h2><p>" + esc(activeTest ? activeTest.title : active.level) +
      " — section " + (active.sectionIndex + 1) + " of " + (activeTest ? ModelTest.examSections(activeTest).length : 3) +
      ". Your answers are saved on this device.</p><p><a class=\"btn primary\" href=\"#/exam/run\">Resume test</a> " +
      "<button type=\"button\" class=\"btn soft\" id=\"examAbandon\">Abandon test</button></p></section>" : "") +
    "<div class=\"level-grid exam-grid\">" + ModelTest.LEVELS.map(function (lv) {
      var tests = examTests(lv);
      if (!tests.length) {
        return "<section class=\"level-card exam-card\"><div class=\"lvl\"><span class=\"level-title\">" + lv + "</span>" +
          "<span class=\"badge " + levelClass(lv) + "\">Not available</span></div></section>";
      }
      return tests.map(function (test) {
        var hist = examHistoryFor(lv, test.id);
        var last = hist[hist.length - 1], best = hist.reduce(function (b, h) { return !b || h.scaledTotal > b.scaledTotal ? h : b; }, null);
        var mins = ModelTest.examSections(test).reduce(function (n, s) { return n + s.minutes; }, 0);
        return "<section class=\"level-card exam-card\" data-test-id=\"" + esc(test.id) + "\"><div class=\"lvl\"><span class=\"level-title\">" + lv + "</span>" +
          "<span class=\"badge " + levelClass(lv) + "\">" + ModelTest.totalQuestions(test) + " questions · " + mins + " min maximum</span></div>" +
          "<h3>" + esc(test.title) + "</h3>" +
          "<p class=\"explain\">Pass estimate: " + ModelTest.PASS_MARKS[lv] + "/180, with at least " + (lv === "N4" || lv === "N5" ? "38/120 in Language Knowledge &amp; Reading and 19/60 in Listening" : "19/60 in each scoring section") + ".</p>" +
          (last ? "<p>Last: <strong>" + last.scaledTotal + "/180</strong> (" + (last.estimatedPass ? "pass estimate" : "not yet") + ") · Best: <strong>" + best.scaledTotal + "/180</strong></p>" : "<p class=\"explain\">Not attempted yet.</p>") +
          "<p><a class=\"btn primary\" href=\"#/exam/run?test=" + encodeURIComponent(test.id) + "\">" + (hist.length ? "Retake" : "Start") + " " + esc(test.title) + "</a></p>" +
          "</section>";
      }).join("");
    }).join("") + "</div>" +
    (st.history.length ? "<section class=\"card\"><h2>History</h2>" + st.history.slice().reverse().map(function (h) {
      var ht = examTestById(h.testId);
      return "<p>" + esc(ht ? ht.title : h.level) + (ht && h.testVersion !== ht.version ? " (earlier content/scoring version)" : "") + " · " + new Date(h.finishedAt).toLocaleString() + " · <strong>" + h.scaledTotal + "/180</strong> · " +
        h.correct + "/" + h.total + " correct · " + (h.estimatedPass ? "Pass estimate" : "Below pass estimate") + "</p>";
    }).join("") + "</section>" : "");
  var abandon = $("#examAbandon", view);
  if (abandon) abandon.addEventListener("click", function () { examState().session = null; save(); renderExamHome(view); });
}

/* ---------- Runner ---------- */
function renderExamRun(view, q) {
  examStopTimer();
  var s = examSession();
  if (!s) {
    var lv = ModelTest.LEVELS.indexOf(q.lv) >= 0 ? q.lv : "N5";
    var test = (q.test && examTestById(q.test)) || examTest(lv);
    if (!test) { view.innerHTML = "<h1>Model Tests</h1><p class=\"empty\">That test could not be loaded.</p><p><a class=\"btn soft\" href=\"#/exam\">← All model tests</a></p>"; return; }
    s = ModelTest.newSession(test);
    examSaveSession(s);
  }
  var current = examTestById(s.testId) || examTest(s.level);
  if (s.phase === "intro") renderExamIntro(view, current, s);
  else if (s.phase === "sectionDone") renderExamSectionDone(view, current, s);
  else renderExamQuestion(view, current, s);
}

function renderExamIntro(view, test, s) {
  var sec = ModelTest.examSections(test)[s.sectionIndex];
  var answered = Object.keys(s.answers).length;
  view.innerHTML = "<h1>" + esc(test.title) + "</h1>" +
    "<section class=\"card exam-intro\"><h2>Section " + (s.sectionIndex + 1) + " of " + ModelTest.examSections(test).length + ": " + esc(sec.label) + "</h2>" +
    "<p>" + sec.questions.length + " questions · Time limit: <strong>" + sec.minutes + " minutes</strong>. " +
    "When the timer reaches zero the section is submitted automatically.</p>" +
    (sec.id === "listening" ? "<p>Listen once to each recording. Spoken-choice questions show answer numbers only. Finish the recording before answering; listening items advance in order. Transcripts and replay are available after finishing.</p>" : "") +
    (s.sectionIndex > 0 ? "<p class=\"explain\">" + answered + " question" + (answered === 1 ? "" : "s") + " answered so far. Earlier sections cannot be revisited.</p>" : "") +
    "<p><button type=\"button\" class=\"btn primary\" id=\"examStartSection\">Start section</button> " +
    "<a class=\"btn soft\" href=\"#/exam\">Save &amp; exit</a></p></section>";
  $("#examStartSection", view).addEventListener("click", function () {
    s.phase = "running"; s.questionIndex = 0;
    s.sectionEndsAt = Date.now() + sec.minutes * 60000;
    examSaveSession(s); renderExamQuestion(view, test, s);
  });
}

function renderExamSectionDone(view, test, s) {
  var sec = ModelTest.examSections(test)[s.sectionIndex];
  var done = sec.questions.filter(function (qq) { return s.answers[qq.id] != null; }).length;
  var last = s.sectionIndex >= ModelTest.examSections(test).length - 1;
  view.innerHTML = "<h1>" + esc(test.title) + "</h1><section class=\"card exam-intro\"><h2>" + esc(sec.label) + " complete</h2>" +
    "<p>You answered " + done + " of " + sec.questions.length + " questions in this section.</p>" +
    "<p><button type=\"button\" class=\"btn primary\" id=\"examNextSection\">" + (last ? "See results" : "Continue to next section") + "</button></p></section>";
  $("#examNextSection", view).addEventListener("click", function () {
    if (last) { finishExam(view, test, s); return; }
    s.sectionIndex++; s.questionIndex = 0; s.phase = "intro"; s.sectionEndsAt = 0;
    examSaveSession(s); renderExamIntro(view, test, s);
  });
}

function renderExamQuestion(view, test, s) {
  var sec = ModelTest.examSections(test)[s.sectionIndex];
  var qq = sec.questions[s.questionIndex];
  var idx = s.questionIndex;
  if (s.sectionEndsAt <= Date.now()) {
    s.phase = "sectionDone"; s.sectionEndsAt = 0; examSaveSession(s); renderExamSectionDone(view, test, s); return;
  }
  var listening = sec.id === "listening";
  var spokenChoices = listening && ["quick-response", "verbal-expression", "summary"].indexOf(qq.type) >= 0;
  var ready = !listening || !!s.audioDone[qq.id];
  view.innerHTML = "<div class=\"exam-head\"><h1>" + esc(sec.label) + "</h1>" +
    "<p class=\"exam-clock\" role=\"timer\" aria-label=\"Time remaining\">⏱ <span id=\"examClock\">" + examFmtClock(s.sectionEndsAt - Date.now()) + "</span></p></div>" +
    "<p class=\"explain\">Question " + (idx + 1) + " of " + sec.questions.length + " · " + esc(qq.type) + "</p>" +
    "<section class=\"card exam-question\">" +
    (qq.passage ? "<div class=\"exam-passage jp\" lang=\"ja\">" + esc(qq.passage).replace(/\n/g, "<br>") + "</div>" : "") +
    (qq.illustration ? "<img class=\"exam-illustration\" src=\"" + esc(qq.illustration) + "\" alt=\"" + esc(qq.illustrationAlt) + "\">" : "") +
    (listening ? examAudioHTML(qq, s) : "") +
    "<p class=\"exam-prompt jp\" lang=\"ja\">" + esc(qq.prompt) + "</p>" +
    "<div class=\"exam-options\" role=\"radiogroup\" aria-label=\"Answer choices\">" + qq.options.map(function (opt, i) {
      return "<button type=\"button\"" + (!ready ? " disabled" : "") + " class=\"exam-option\" data-opt=\"" + i + "\" role=\"radio\" aria-checked=\"" + (s.answers[qq.id] === i) + "\"" +
        (s.answers[qq.id] === i ? " data-selected=\"1\"" : "") + "><span class=\"exam-opt-num\">" + (i + 1) + "</span><span class=\"jp\" lang=\"ja\">" + (spokenChoices ? "Answer " + (i + 1) : esc(opt)) + "</span></button>";
    }).join("") + "</div>" +
    "<p><button type=\"button\" class=\"btn soft\" id=\"examFlag\" aria-pressed=\"" + !!s.flags[qq.id] + "\">" + (s.flags[qq.id] ? "★ Flagged for review" : "☆ Flag for review") + "</button></p>" +
    "</section>" +
    "<nav class=\"exam-navgrid\" aria-label=\"Question navigator\">" + sec.questions.map(function (nq, i) {
      var cls = "exam-navcell" + (i === idx ? " current" : "") + (s.answers[nq.id] != null ? " answered" : "") + (s.flags[nq.id] ? " flagged" : "");
      return "<button type=\"button\"" + (listening ? " disabled" : "") + " class=\"" + cls + "\" data-nav=\"" + i + "\" aria-label=\"Question " + (i + 1) + "\">" + (i + 1) + "</button>";
    }).join("") + "</nav>" +
    "<p class=\"exam-actions\"><button type=\"button\" class=\"btn soft\" id=\"examPrev\"" + (idx === 0 || listening ? " disabled" : "") + ">← Previous</button> " +
    (idx < sec.questions.length - 1 ? "<button type=\"button\" class=\"btn primary\" id=\"examNext\"" + (!ready ? " disabled" : "") + ">Next →</button>"
      : "<button type=\"button\" class=\"btn primary\" id=\"examSubmitSection\"" + (!ready ? " disabled" : "") + ">Submit section</button>") +
    " <a class=\"btn soft\" href=\"#/exam\">Save &amp; exit</a></p>";

  $$(".exam-option", view).forEach(function (btn) {
    btn.addEventListener("click", function () {
      s.answers[qq.id] = Number(btn.dataset.opt);
      examSaveSession(s);
      $$(".exam-option", view).forEach(function (option) {
        option.setAttribute("aria-checked", String(Number(option.dataset.opt) === s.answers[qq.id]));
        if (Number(option.dataset.opt) === s.answers[qq.id]) option.dataset.selected = "1";
        else delete option.dataset.selected;
      });
    });
  });
  $$("[data-nav]", view).forEach(function (btn) {
    btn.addEventListener("click", function () { s.questionIndex = Number(btn.dataset.nav); examSaveSession(s); renderExamQuestion(view, test, s); });
  });
  $("#examFlag", view).addEventListener("click", function () {
    if (s.flags[qq.id]) delete s.flags[qq.id]; else s.flags[qq.id] = true;
    examSaveSession(s);
    var flag = $("#examFlag", view);
    flag.setAttribute("aria-pressed", String(!!s.flags[qq.id]));
    flag.textContent = s.flags[qq.id] ? "★ Flagged for review" : "☆ Flag for review";
  });
  var prev = $("#examPrev", view);
  if (prev) prev.addEventListener("click", function () { s.questionIndex--; examSaveSession(s); renderExamQuestion(view, test, s); });
  var next = $("#examNext", view);
  if (next) next.addEventListener("click", function () { s.questionIndex++; examSaveSession(s); renderExamQuestion(view, test, s); });
  var submit = $("#examSubmitSection", view);
  if (submit) submit.addEventListener("click", function () { examStopTimer(); s.phase = "sectionDone"; s.sectionEndsAt = 0; examSaveSession(s); renderExamSectionDone(view, test, s); });
  var audio = $("#examAudio", view);
  var play = $("#examPlay", view);
  if (audio && play) {
    audio.addEventListener("loadedmetadata", function () {
      audio.currentTime = Math.min(s.audioPositions[qq.id] || 0, Math.max(0, audio.duration - 0.1));
    });
    audio.addEventListener("timeupdate", function () {
      if (examPlayer !== audio) return;
      s.audioPositions[qq.id] = audio.currentTime; examSaveSession(s);
    });
    audio.addEventListener("ended", function () {
      if (examPlayer !== audio) return;
      s.audioDone[qq.id] = true; examSaveSession(s);
      play.textContent = "Recording complete"; play.disabled = true;
      $$(".exam-option", view).forEach(function (btn) { btn.disabled = false; });
      var forward = $("#examNext", view) || $("#examSubmitSection", view);
      if (forward) forward.disabled = false;
    });
    audio.addEventListener("error", function () {
      play.textContent = "Retry recording"; play.disabled = false;
      var status = $("#examAudioStatus", view);
      if (status) status.textContent = "Recording could not load. Check the connection and retry.";
    });
    play.addEventListener("click", function () {
      play.disabled = true;
      if (!s.replays[qq.id]) s.replays[qq.id] = 1;
      examSaveSession(s);
      audio.play().catch(function () { play.disabled = !!s.audioDone[qq.id]; });
    });
  }
  examStopTimer();
  examPlayer = audio;
  examTimer = setInterval(function () {
    var el = $("#examClock", view);
    if (!el) { examStopTimer(); return; }
    var left = s.sectionEndsAt - Date.now();
    el.textContent = examFmtClock(left);
    if (left <= 0) {
      examStopTimer(); s.phase = "sectionDone"; s.sectionEndsAt = 0; examSaveSession(s);
      if ((location.hash || "").indexOf("#/exam/run") === 0) renderExamSectionDone(view, test, s);
    }
  }, 500);
}

function examAudioHTML(qq, s) {
  if (!qq.audio) return "<p class=\"exam-audio-missing\" role=\"alert\">Recording unavailable. Exit and retry this practice set.</p>";
  var done = !!s.audioDone[qq.id];
  return "<div class=\"exam-audio\"><audio id=\"examAudio\" preload=\"metadata\" src=\"" + esc(qq.audio) + "\"></audio>" +
    "<button type=\"button\" class=\"btn soft\" id=\"examPlay\"" + (done ? " disabled" : "") + ">" +
    (done ? "Recording complete" : s.replays[qq.id] ? "Continue recording" : "Play recording once") + "</button>" +
    "<span id=\"examAudioStatus\" role=\"status\"></span></div>";
}

function finishExam(view, test, s) {
  examStopTimer();
  var result = ModelTest.score(test, s.answers);
  examState().history.push({ testId: test.id, testVersion: test.version, level: test.level, finishedAt: Date.now(),
    correct: result.correct, total: result.total, scaledTotal: result.scaled.total,
    estimatedPass: result.estimatedPass, answers: Object.assign({}, s.answers) });
  examState().session = null; save();
  renderExamResults(view, test, s.answers, result);
}

/* ---------- Results ---------- */
function renderExamResults(view, test, answers, result) {
  result = result || ModelTest.score(test, answers);
  var rows = ModelTest.SECTIONS.map(function (id) {
    var sec = test.sections.find(function (x) { return x.id === id; });
    var p = result.perSection[id];
    return "<tr><td>" + esc(sec.label) + "</td><td>" + p.correct + "/" + p.total + "</td><td>" + p.pct + "%</td></tr>";
  }).join("");
  view.innerHTML = "<h1>" + esc(test.title) + " — Results</h1>" +
    "<section class=\"card exam-result\"><h2>" + (result.estimatedPass ? "Pass estimate 🎉" : "Not yet — keep going") + "</h2>" +
    "<p class=\"exam-total\"><strong>" + result.scaled.total + " / 180</strong> estimated scaled score · " + result.correct + "/" + result.total + " correct</p>" +
    "<table class=\"exam-table\"><thead><tr><th>Section</th><th>Raw</th><th>Raw %</th></tr></thead><tbody>" + rows + "</tbody></table>" +
    "<p>" + result.scoringSections.map(function (section) {
      return esc(section.label) + ": <strong>" + section.score + "/" + section.max + "</strong> (minimum " + section.minimum + ")";
    }).join(" · ") + "<br>Overall practice pass threshold: " + result.passMark + "/180.</p>" +
    "<p class=\"explain\">" + esc(result.disclaimer) + "</p>" +
    "<p><a class=\"btn primary\" href=\"#/exam\">All model tests</a></p></section>" +
    "<h2>Review</h2>" + test.sections.map(function (sec) {
      return "<h3>" + esc(sec.label) + "</h3>" + sec.questions.map(function (qq, i) {
        var yours = answers[qq.id];
        var ok = yours === qq.answer;
        return "<section class=\"card exam-review " + (ok ? "ok" : "miss") + "\"><p class=\"explain\">" + (i + 1) + ". " + esc(qq.type) + " — " + (ok ? "Correct" : yours == null ? "Not answered" : "Incorrect") + "</p>" +
          (qq.passage ? "<div class=\"exam-passage jp\" lang=\"ja\">" + esc(qq.passage).replace(/\n/g, "<br>") + "</div>" : "") +
          (qq.audio ? "<audio controls preload=\"none\" src=\"" + esc(qq.audio) + "\" aria-label=\"Replay recording\"></audio>" : "") +
          (qq.illustration ? "<img class=\"exam-illustration\" src=\"" + esc(qq.illustration) + "\" alt=\"" + esc(qq.illustrationAlt) + "\">" : "") +
          (qq.transcript ? "<p class=\"exam-transcript jp\" lang=\"ja\"><strong>Transcript:</strong><br>" + esc(qq.transcript).replace(/\n/g, "<br>") + "</p>" : "") +
          "<p class=\"exam-prompt jp\" lang=\"ja\">" + esc(qq.prompt) + "</p><ol class=\"exam-review-options\">" + qq.options.map(function (opt, oi) {
            return "<li" + (oi === qq.answer ? " class=\"correct\"" : oi === yours ? " class=\"yours\"" : "") + "><span class=\"jp\" lang=\"ja\">" + esc(opt) + "</span>" +
              (oi === qq.answer ? " ✓" : oi === yours ? " (your answer)" : "") + "</li>";
          }).join("") + "</ol><p class=\"explain\">" + esc(qq.explanation) + "</p></section>";
      }).join("");
    }).join("");
}
