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
    check((await page.locator('.exam-card').count()) === 5, 'five level cards render');
    check((await page.locator('#view').textContent()).includes('unofficial estimates'), 'honesty label on list page');

    // Start the N5 test and answer the first question of section 1.
    await page.locator('a[href="#/exam/run?lv=N5"]').click();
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
      const test = DB.modelTests.N5;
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

    check(errors.length === 0, 'no page errors: ' + errors.join('; '));
    console.log('model-test browser: ' + checks + ' checks passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
