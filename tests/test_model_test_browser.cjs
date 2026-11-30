/* Optional integration suite. Install Playwright separately; see docs/testing.md.
   Smoke-tests the model-test flow: list -> start -> answer -> resume ->
   finish all sections -> results + review + persisted history. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.PENGO_TEST_URL || 'http://127.0.0.1:8000/';
let checks = 0;
function check(condition, message) { assert.ok(condition, message); checks++; }
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => { errors.push(e.message); console.error('Page error:', e.message); });
    async function route(hash) {
      await page.goto(base + hash);
      await page.waitForFunction(() => DB.loaded);
      await page.evaluate(h => go(h), hash);
      await page.waitForSelector('#view > *');
    }
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem(STORE_KEY)));

    await route('#/exam');
    check((await page.locator('.exam-card').count()) === 15, 'fifteen test cards render (three per level)');
    check((await page.locator('#view').textContent()).includes('unofficial estimates'), 'honesty label on list page');

    // Start the N5 Test 1 and answer the first question of section 1.
    await page.locator('a[href="#/exam/run?test=model-n5-1"]').click();
    await page.locator('#examStartSection').waitFor();
    await page.locator('#examStartSection').click();
    await page.locator('.exam-option').first().waitFor();
    check((await page.locator('.exam-option').count()) === 4, 'four options shown');
    check(await page.locator('.exam-question rt').count() === 0, 'kanji-reading targets have no furigana hints');
    check((await page.locator('.exam-navcell').count()) === 25, 'navigator shows vocabulary questions');
    await page.locator('.exam-option').first().click();
    let s = await state();
    check(s.exams.session && Object.keys(s.exams.session.answers).length === 1, 'answer saved to localStorage immediately');
    check((await page.locator('#examClock').textContent()).trim().length >= 3, 'countdown is running');

    // Flag + reload -> session resumes with answer and flag intact.
    await page.locator('#examFlag').click();
    await page.reload();
    await page.waitForFunction(() => DB.loaded);
    await page.evaluate(() => go('#/exam/run'));
    await page.locator('.exam-option').first().waitFor();
    s = await state();
    check(Object.keys(s.exams.session.answers).length === 1, 'answer survives reload');
    check(Object.keys(s.exams.session.flags).length === 1, 'flag survives reload');

    // Drive the whole test to completion via the app's own state machine:
    // answer every remaining question through the UI helpers in-page.
    await page.evaluate(() => {
      const test = DB.modelTests.N5.find(t => t.id === 'model-n5-1');
      const st = store.exams.session;
      test.sections.forEach((sec, si) => {
        sec.questions.forEach(q => { st.answers[q.id] = q.answer; });
      });
      st.sectionIndex = ModelTest.examSections(test).length - 1;
      st.phase = 'sectionDone';
      store.exams.session = ModelTest.normalizeSession(st, test);
      save();
    });
    await page.evaluate(() => go('#/exam/run'));
    await page.locator('#examNextSection').waitFor();
    await page.locator('#examNextSection').click();
    await page.locator('.exam-result').waitFor();
    const text = await page.locator('#view').textContent();
    check(text.includes('180'), 'results show scaled total');
    check(text.includes('Unofficial estimate'), 'results carry the unofficial disclaimer');
    check(text.includes('Transcript:'), 'review reveals listening transcripts');
    s = await state();
    check(s.exams.session === null, 'session cleared after finish');
    check(s.exams.history.length === 1 && s.exams.history[0].scaledTotal === 180, 'perfect run recorded in history');
    check(s.exams.history[0].testId === 'model-n5-1', 'history entry keyed by test id');

    // Test 2 of the same level starts independently, keyed by its own id:
    // its session must not be confused with the finished Test 1.
    await page.evaluate(() => go('#/exam'));
    await page.locator('a[href="#/exam/run?test=model-n5-2"]').waitFor();
    await page.locator('a[href="#/exam/run?test=model-n5-2"]').click();
    await page.locator('#examStartSection').waitFor();
    check((await page.locator('#view').textContent()).includes('N5-2'), 'test 2 intro shows its own title');
    await page.locator('#examStartSection').click();
    await page.locator('.exam-option').first().waitFor();
    check((await page.locator('.exam-navcell').count()) === 25, 'test 2 navigator shows its vocabulary questions');
    await page.locator('.exam-option').first().click();
    s = await state();
    check(s.exams.session && s.exams.session.testId === 'model-n5-2', 'test 2 session keyed by its own test id');
    check(Object.keys(s.exams.session.answers).length === 1 && Object.keys(s.exams.session.answers)[0].startsWith('n5t2-'), 'test 2 answer recorded against a test 2 question');
    check(s.exams.history.length === 1, 'starting test 2 does not disturb test 1 history');
    // Per-test history on the list page: Test 1 shows its score, Test 2 does not inherit it.
    await page.evaluate(() => go('#/exam'));
    await page.locator('.exam-card[data-test-id="model-n5-1"]').waitFor();
    check((await page.locator('.exam-card[data-test-id="model-n5-1"]').textContent()).includes('180/180'), 'test 1 card shows its own best score');
    check((await page.locator('.exam-card[data-test-id="model-n5-2"]').textContent()).includes('Not attempted yet'), 'test 2 card does not inherit test 1 history');

    // Test 3 of another level (N3) starts independently, keyed by its own id.
    // A Test 2 session is still in progress; abandon it first (the runner
    // resumes any active session regardless of the ?test= parameter).
    await page.locator('#examAbandon').click();
    await page.locator('a[href="#/exam/run?test=model-n3-3"]').waitFor();
    await page.locator('a[href="#/exam/run?test=model-n3-3"]').click();
    await page.locator('#examStartSection').waitFor();
    check((await page.locator('#view').textContent()).includes('N3-3'), 'test 3 intro shows its own title');
    await page.locator('#examStartSection').click();
    await page.locator('.exam-option').first().waitFor();
    check((await page.locator('.exam-navcell').count()) === 35, 'test 3 navigator shows its vocabulary questions');
    await page.locator('.exam-option').first().click();
    s = await state();
    check(s.exams.session && s.exams.session.testId === 'model-n3-3', 'test 3 session keyed by its own test id');
    check(Object.keys(s.exams.session.answers)[0].startsWith('n3t3-'), 'test 3 answer recorded against a test 3 question');
    check(s.exams.history.length === 1 && s.exams.history[0].testId === 'model-n5-1', 'starting test 3 does not disturb earlier history');
    await page.evaluate(() => go('#/exam'));
    await page.locator('.exam-card[data-test-id="model-n3-3"]').waitFor();
    check((await page.locator('.exam-card[data-test-id="model-n5-3"]').textContent()).includes('Not attempted yet'), 'n5 test 3 card does not inherit other tests history');

    // Content section boundaries do not split a timed paper.
    await page.evaluate(() => {
      const test = DB.modelTests.N5[0], st = ModelTest.newSession(test);
      st.sectionIndex = 1; st.phase = 'running'; st.sectionEndsAt = Date.now() + 2400000;
      store.exams.session = st; save(); go('#/exam/run');
    });
    await page.locator('.exam-option').first().waitFor();
    check(await page.locator('.exam-navcell').count() === 22, 'grammar and reading share the same N5 paper');
    const hintedIndex = await page.evaluate(() => ModelTest.examSections(DB.modelTests.N5[0])[1].questions.findIndex(q=>q.furigana));
    await page.locator('[data-nav="'+hintedIndex+'"]').click();
    check(await page.locator('.exam-question rt').count() > 0, 'non-target beginner kanji display reading hints');
    await page.locator('[data-nav="16"]').click();
    check((await page.locator('.exam-passage').textContent()).length > 100, 'reading is accessible in the grammar paper');
    await page.locator('[data-nav="0"]').click();
    check((await page.locator('.exam-navcell.current').getAttribute('data-nav')) === '0', 'can return to grammar within the same paper');

    // A full listening paper follows wall-clock cues, including after reload.
    await page.evaluate(() => {
      const test = DB.modelTests.N1[0], st = ModelTest.newSession(test);
      const i = test.sections[3].questions.findIndex(q => q.type === 'quick-response');
      st.sectionIndex = 1; st.phase = 'running';
      st.sectionEndsAt = Date.now() + (55*60 - test.listeningAudio.cues[i].audioAt - 1)*1000;
      store.exams.session = st; save(); go('#/exam/run');
    });
    await page.locator('.exam-option').first().waitFor();
    check(await page.locator('.exam-option').count() === 3, 'quick response has three alternatives');
    check(await page.locator('#examPrev').count() === 0 && await page.locator('#examNext').count() === 0, 'full listening has no manual skip or rewind controls');
    const quickIndex = (await state()).exams.session.questionIndex;
    const quick = await page.evaluate(() => DB.modelTests.N1[0].sections[3].questions[store.exams.session.questionIndex]);
    const questionText = await page.locator('.exam-question').textContent();
    for (const option of quick.options) check(!questionText.includes(option), 'spoken alternative is not leaked into the page');
    await page.waitForFunction(() => document.querySelector('#examAudio').readyState >= 1);
    check(await page.locator('#examAudio').evaluate(a => a.duration > 1 && !a.controls), 'recording loads without seek/replay controls');
    const deadline = (await state()).exams.session.sectionEndsAt;
    await page.locator('.exam-option').first().click();
    check((await state()).exams.session.answers[quick.id] === 0, 'can answer during the recording');
    const position = await page.locator('#examAudio').evaluate(a => a.currentTime);
    await page.reload(); await page.waitForFunction(() => DB.loaded); await page.evaluate(() => go('#/exam/run'));
    await page.waitForFunction(() => document.querySelector('#examAudio')?.readyState >= 1);
    check((await state()).exams.session.sectionEndsAt === deadline, 'reload preserves the original listening deadline');
    check(await page.locator('#examAudio').evaluate(a => a.currentTime) >= position, 'reload does not rewind the current recording');
    check((await state()).exams.session.answers[quick.id] === 0, 'listening answer survives reload');
    await page.evaluate(() => {
      const t = DB.modelTests.N1[0], st = store.exams.session, i = st.questionIndex;
      st.sectionEndsAt = Date.now() + (55*60 - t.listeningAudio.cues[i].end - 0.2)*1000;
      save(); go('#/exam/run');
    });
    await page.locator('.exam-option').first().waitFor();
    check((await state()).exams.session.questionIndex > quickIndex, 'elapsed time advances to the following question');

    // Summary prompts appear only when the recording reaches the question.
    const summary = await page.evaluate(() => {
      const t=DB.modelTests.N1[0], st=ModelTest.newSession(t), i=t.sections[3].questions.findIndex(q=>q.type==='summary');
      st.sectionIndex=1;st.phase='running';st.sectionEndsAt=Date.now()+(55*60-t.listeningAudio.cues[i].audioAt-1)*1000;
      store.exams.session=st;save();go('#/exam/run');return t.sections[3].questions[i];
    });
    await page.locator('.exam-option').first().waitFor();
    check(!(await page.locator('.exam-question').textContent()).includes(summary.prompt), 'summary question is hidden during the talk');
    check(await page.locator('.exam-option:disabled').count()===4, 'summary answers wait until its question is asked');
    await page.evaluate(() => {
      const t=DB.modelTests.N1[0],st=store.exams.session;
      st.sectionEndsAt=Date.now()+(55*60-t.listeningAudio.cues[st.questionIndex].questionAt-0.2)*1000;
      save();go('#/exam/run');
    });
    await page.waitForFunction(prompt=>document.querySelector('.exam-question')?.textContent.includes(prompt),summary.prompt);
    check(await page.locator('.exam-option:disabled').count()===0, 'summary answers become available at the question cue');

    // Expired papers are submitted before a saved question can be answered.
    await page.evaluate(() => {
      store.exams.session.sectionEndsAt = Date.now() - 1000; save(); go('#/exam/run');
    });
    await page.locator('#examNextSection').waitFor();
    check(await page.locator('.exam-option').count() === 0, 'expired paper does not expose active answer controls');

    // Rendering and storage for N4 use two scoring sections, not a reading veto.
    await page.evaluate(() => {
      const t = DB.modelTests.N4[0], answers = {};
      ModelTest.allQuestions(t).forEach(q => { if(q.section !== 'reading') answers[q.id] = q.answer; });
      renderExamResults(document.querySelector('#view'), t, answers);
    });
    const n4Result = await page.locator('.exam-result').textContent();
    check(n4Result.includes('Pass estimate') && n4Result.includes('minimum 38'), 'N4 reports the combined minimum and passes despite zero reading');
    check(!n4Result.includes('Reading 0/60'), 'N4 results do not invent a standalone reading minimum');
    await page.setViewportSize({width:1280,height:900});
    await page.screenshot({path:'/tmp/pengo-model-results-desktop.png'});
    await page.setViewportSize({width:390,height:844});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile results do not overflow horizontally');
    await page.screenshot({path:'/tmp/pengo-model-results-mobile.png'});

    await page.evaluate(() => {
      store.exams.history.push({testId:'model-n5-3',level:'N5',total:50,correct:50,scaledTotal:180,finishedAt:Date.now(),estimatedPass:true});
      store.exams.session = null; save(); go('#/exam');
    });
    await page.locator('.exam-card[data-test-id="model-n5-3"]').waitFor();
    check((await page.locator('.exam-card[data-test-id="model-n5-3"]').textContent()).includes('Not attempted yet'), 'earlier content scores are excluded from current best/last');
    check((await page.locator('#view').textContent()).includes('earlier content/scoring version'), 'earlier history is preserved and labelled');

    check(errors.length === 0, 'no page errors: ' + errors.join('; '));
    console.log('model-test browser: ' + checks + ' checks passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
