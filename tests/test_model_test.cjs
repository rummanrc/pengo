const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root, 'model-test.js'), 'utf8'), ctx);
const M = ctx.ModelTest;
let checks = 0;
function test(name, fn) { fn(); checks++; console.log('ok -', name); }

function fakeTest(level, perSection) {
  return { id: 'model-' + level.toLowerCase() + '-1', level: level, title: 'Fake', version: 1,
    sections: M.SECTIONS.map(function (s) {
      return { id: s, label: s, minutes: 10, questions: Array.from({ length: perSection }, function (_, i) {
        return { id: level.toLowerCase() + '-' + s[0] + i, section: s, type: 't', prompt: 'p', passage: null,
          options: ['a', 'b', 'c', 'd'], answer: i % 4, explanation: 'e',
          transcript: s === 'listening' ? '女：テスト' : undefined, audio: s === 'listening' ? 'assets/audio/model-tests/n5/l01.mp3' : undefined };
      }) };
    }) };
}

test('bundled model tests validate and match promised counts', () => {
  const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'resources/model-tests/blueprint.json'), 'utf8'));
  const expected = Object.fromEntries(M.LEVELS.map(lv => [lv, Array(3).fill(M.SECTIONS.reduce((n, sid) => n + Object.values(blueprint[lv][sid]).reduce((a,b) => a+b, 0), 0))]));
  for (const lv of M.LEVELS) {
    const data = JSON.parse(fs.readFileSync(path.join(root, 'data', 'modeltests_' + lv.toLowerCase() + '.json'), 'utf8'));
    assert.equal(data.length, 3, lv + ': three tests per level');
    assert.deepEqual(data.map(t => t.id).sort(),
      ['model-' + lv.toLowerCase() + '-1', 'model-' + lv.toLowerCase() + '-2', 'model-' + lv.toLowerCase() + '-3'], lv + ' test ids');
    const prompts = new Set();
    for (const t of data) {
      assert.equal(M.validateTest(t).length, 0, lv + '/' + t.id + ': ' + M.validateTest(t).join('; '));
      assert.equal(M.totalQuestions(t), expected[lv][data.indexOf(t)], lv + '/' + t.id + ' count');
      const listening = t.sections.find(s => s.id === 'listening');
      assert.ok(listening.questions.length >= 8, lv + ' listening >= 8');
      for (const q of listening.questions) assert.ok(q.audio && q.transcript, lv + ' listening audio+transcript');
      for (const q of M.allQuestions(t)) {
        const key = q.prompt + '|' + (q.passage || '') + '|' + q.options.join('||');
        assert.ok(!prompts.has(key), lv + ': duplicate prompt across tests: ' + q.id);
        prompts.add(key);
      }
    }
  }
});

test('listening timeline handles directions, pauses, question release and exact boundaries', () => {
  const paper = {duration:60,segments:[{start:0,end:10,audio:'intro.mp3'},{start:20,end:35,audio:'q1.mp3'},{start:40,end:55,audio:'q2.mp3'}],cues:[{start:15,audioAt:20,questionAt:30,end:40},{start:40,audioAt:40,questionAt:50,end:60}]};
  assert.equal(M.listeningPosition(paper,5).index,-1);
  assert.equal(M.listeningPosition(paper,15).segmentIndex,-1);
  assert.equal(M.listeningPosition(paper,29).questionVisible,false);
  assert.equal(M.listeningPosition(paper,30).questionVisible,true);
  assert.equal(M.listeningPosition(paper,39.999).index,0);
  assert.equal(M.listeningPosition(paper,40).index,1);
  assert.equal(M.listeningPosition(paper,40).segmentIndex,2);
  assert.equal(M.listeningPosition(paper,60).finished,true);
  assert.equal(M.listeningPosition(paper,60).index,-1);
});

test('sessions are keyed per test, not per level', () => {
  const a = fakeTest('N5', 2); a.id = 'model-n5-1';
  const b = fakeTest('N5', 2); b.id = 'model-n5-2';
  const s = M.newSession(a, 1000);
  assert.equal(s.testId, 'model-n5-1');
  assert.ok(M.normalizeSession(JSON.parse(JSON.stringify(s)), a), 'session resumes against its own test');
  assert.equal(M.normalizeSession(JSON.parse(JSON.stringify(s)), b), null, 'session for test 1 must not resume against test 2');
  const c = fakeTest('N5', 2); c.id = 'model-n5-3';
  assert.equal(M.normalizeSession(JSON.parse(JSON.stringify(s)), c), null, 'session for test 1 must not resume against test 3');
  const s3 = M.newSession(c, 1000);
  assert.equal(s3.testId, 'model-n5-3');
  assert.ok(M.normalizeSession(JSON.parse(JSON.stringify(s3)), c), 'test 3 session resumes against test 3');
  assert.equal(M.normalizeSession(JSON.parse(JSON.stringify(s3)), a), null, 'session for test 3 must not resume against test 1');
  // Scoring is independent per test object.
  const answers = {};
  for (const q of M.allQuestions(b)) answers[q.id] = q.answer;
  assert.equal(M.score(b, answers).scaled.total, 180);
});

test('validation rejects bad questions', () => {
  const t = fakeTest('N5', 2);
  t.sections[0].questions[0].options = ['a', 'a', 'c', 'd'];
  assert.ok(M.validateTest(t).some(e => e.includes('distinct')));
  const t2 = fakeTest('N5', 2);
  t2.sections[3].questions[0].transcript = '';
  assert.ok(M.validateTest(t2).length > 0);
  const t3 = fakeTest('N5', 2);
  t3.sections[1].questions[0].answer = 4;
  assert.ok(M.validateTest(t3).length > 0);
  const corrupt = fakeTest('N5',2); corrupt.level = 'N9'; corrupt.format = 'full-length';
  assert.ok(M.validateTest(corrupt).some(e=>e.includes('level invalid')), 'bad full-paper metadata returns errors rather than throwing');
});

test('scoring: perfect score passes every level', () => {
  for (const lv of M.LEVELS) {
    const t = fakeTest(lv, 10);
    const answers = {};
    for (const q of M.allQuestions(t)) answers[q.id] = q.answer;
    const r = M.score(t, answers);
    assert.equal(r.scaled.total, 180);
    assert.equal(r.estimatedPass, true, lv);
    assert.ok(r.disclaimer.includes('Unofficial'));
  }
});

test('scoring: zero score fails; sectional minimum blocks a high total', () => {
  const t = fakeTest('N2', 10);
  assert.equal(M.score(t, {}).estimatedPass, false);
  const answers = {};
  for (const q of M.allQuestions(t)) if (q.section !== 'listening') answers[q.id] = q.answer;
  const r = M.score(t, answers); // listening = 0/60 < 19
  assert.equal(r.scaled.total, 120);
  assert.ok(r.scaled.total >= r.passMark);
  assert.equal(r.sectionsPass, false);
  assert.equal(r.estimatedPass, false);
  assert.equal(M.PASS_MARKS.N1, 100); assert.equal(M.PASS_MARKS.N5, 80);
});

test('session normalize keeps valid answers, drops junk', () => {
  const t = fakeTest('N3', 3);
  const s = M.newSession(t, 1000);
  s.answers[t.sections[0].questions[0].id] = 2;
  s.answers['nope'] = 1;
  s.answers[t.sections[0].questions[1].id] = 9;
  s.flags[t.sections[1].questions[0].id] = true;
  const n = M.normalizeSession(JSON.parse(JSON.stringify(s)), t);
  assert.equal(Object.keys(n.answers).length, 1);
  assert.equal(n.flags[t.sections[1].questions[0].id], true);
  assert.equal(M.normalizeSession(s, fakeTest('N4', 3)), null);
  assert.equal(M.normalizeSession(null, t), null);
});

test('official timed papers keep grammar and reading navigable together', () => {
  for (const lv of M.LEVELS) {
    const t = fakeTest(lv, 2), papers = M.examSections(t);
    assert.equal(papers.length, ['N1', 'N2'].includes(lv) ? 2 : 3);
    const expectedTimes = {N5:[20,40,30],N4:[25,55,35],N3:[30,70,40],N2:[105,50],N1:[110,55]};
    assert.equal(JSON.stringify(papers.map(p => p.minutes)), JSON.stringify(expectedTimes[lv]));
    const combined = papers.find(p => p.questions.some(q => q.section === 'reading'));
    assert.ok(combined.questions.some(q => q.section === 'grammar'));
    assert.equal(papers.reduce((n,p) => n + p.questions.length, 0), M.totalQuestions(t));
  }
});

test('N4/N5 use the combined 38/120 minimum, without a reading veto', () => {
  for (const lv of ['N4', 'N5']) {
    const t = fakeTest(lv, 10), answers = {};
    for (const q of M.allQuestions(t)) if (q.section !== 'reading') answers[q.id] = q.answer;
    const result = M.score(t, answers);
    assert.equal(result.scaled.languageReading, 80);
    assert.equal(result.scaled.total, 140);
    assert.equal(result.estimatedPass, true);
    assert.equal(result.scoringSections.length, 2);
    assert.equal(result.scoringSections[0].minimum, 38);
  }
});

test('N1-N3 sum three equal-weight scoring sections with unequal question counts', () => {
  for (const lv of ['N1', 'N2', 'N3']) {
    const t = fakeTest(lv, 10), answers = {};
    t.sections[2].questions = t.sections[2].questions.slice(0, 5);
    for (const q of M.allQuestions(t)) if (q.section !== 'reading') answers[q.id] = q.answer;
    const result = M.score(t, answers);
    assert.equal(result.scaled.total, 120);
    assert.equal(result.scaled.languageReading, 60);
    assert.equal(result.estimatedPass, false);
    assert.equal(result.scoringSections.length, 3);
  }
});

test('old answer orders cannot resume into revised content', () => {
  const t = fakeTest('N1', 2), s = M.newSession(t, 1000);
  assert.equal(M.normalizeSession({...s, version:1}, t), null);
  assert.equal(M.normalizeSession({...s, testVersion:999}, t), null);
});

test('spoken-choice questions validate three options and filter impossible saved choices', () => {
  const t = fakeTest('N3', 2), q = t.sections[3].questions[0];
  q.type = 'quick-response'; q.options = ['a','b','c']; q.answer = 2;
  assert.equal(M.validateTest(t).length, 0);
  const session = M.newSession(t); session.answers[q.id] = 3;
  assert.equal(M.normalizeSession(session,t).answers[q.id], undefined);
  q.answer = 3;
  assert.ok(M.validateTest(t).length > 0);
});

test('beginner combined minimum accepts 38 and rejects 36 despite a high total', () => {
  for (const lv of ['N4','N5']) {
    const t = fakeTest(lv,20), answers = {};
    const language = M.allQuestions(t).filter(q => q.section !== 'listening');
    for (const q of t.sections[3].questions) answers[q.id] = q.answer;
    language.slice(0,19).forEach(q => answers[q.id] = q.answer);
    assert.equal(M.score(t,answers).scaled.languageReading,38);
    assert.equal(M.score(t,answers).estimatedPass,true);
    delete answers[language[18].id];
    assert.equal(M.score(t,answers).scaled.languageReading,36);
    assert.equal(M.score(t,answers).estimatedPass,false);
  }
});

test('retained corrections and the expanded cloze retain valid completions', () => {
  const byId = {};
  for (const lv of M.LEVELS) {
    const data = JSON.parse(fs.readFileSync(path.join(root,'data','modeltests_'+lv.toLowerCase()+'.json'),'utf8'));
    for (const t of data) for(const q of M.allQuestions(t)) byId[q.id] = q;
  }
  for (const [id,expected] of Object.entries({'n2-g09':'につれて','n2-g15':'に応じて','n1t3-v09':'検証','n4-g01':'読む'})) {
    assert.equal(byId[id].options[byId[id].answer],expected,id);
  }
  assert.ok(!byId['n1-v02'].explanation.includes('misreading'));
  assert.ok(!byId['n5t2-v02'].options.includes('こんにち'));
  assert.ok(!byId['n3t2-l09'].transcript.includes('日曜日まで'));
  assert.ok(byId['n3t2-l09'].transcript.includes('月曜日まで'));
});

test('summary listening has four spoken alternatives', () => {
  const t = fakeTest('N1',2), q = t.sections[3].questions[0];
  q.type = 'summary';
  assert.equal(M.validateTest(t).length,0);
  q.options.pop();
  assert.ok(M.validateTest(t).length > 0);
});

test('normalize state degrades safely and caps history', () => {
  assert.equal(JSON.stringify(M.normalize(null)), '{"session":null,"history":[]}');
  assert.equal(JSON.stringify(M.normalize('junk')), '{"session":null,"history":[]}');
  const many = { history: Array.from({ length: 80 }, (_, i) => ({ testId: 'x', level: 'N5', total: 50, scaledTotal: 100, finishedAt: i })) };
  assert.equal(M.normalize(many).history.length, 50);
  const bad = { history: [{ testId: 'x', level: 'N9', total: 1, scaledTotal: 1, finishedAt: 1 }] };
  assert.equal(M.normalize(bad).history.length, 0);
});

console.log('model-test: ' + checks + ' checks passed');
