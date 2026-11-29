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
    check((await page.locator('.exam-navcell').count()) === 14, 'navigator shows vocabulary questions');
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
      st.sectionIndex = test.sections.length - 1;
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
    check((await page.locator('.exam-navcell').count()) === 14, 'test 2 navigator shows its vocabulary questions');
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
    check((await page.locator('.exam-navcell').count()) === 15, 'test 3 navigator shows its vocabulary questions');
    await page.locator('.exam-option').first().click();
    s = await state();
    check(s.exams.session && s.exams.session.testId === 'model-n3-3', 'test 3 session keyed by its own test id');
    check(Object.keys(s.exams.session.answers)[0].startsWith('n3t3-'), 'test 3 answer recorded against a test 3 question');
    check(s.exams.history.length === 1 && s.exams.history[0].testId === 'model-n5-1', 'starting test 3 does not disturb earlier history');
    await page.evaluate(() => go('#/exam'));
    await page.locator('.exam-card[data-test-id="model-n3-3"]').waitFor();
    check((await page.locator('.exam-card[data-test-id="model-n5-3"]').textContent()).includes('Not attempted yet'), 'n5 test 3 card does not inherit other tests history');

    check(errors.length === 0, 'no page errors: ' + errors.join('; '));
    console.log('model-test browser: ' + checks + ' checks passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
