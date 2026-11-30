#!/usr/bin/env python3
"""Regression checks for cumulative mock-exam target validation."""
import copy
import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location('levels', ROOT/'scripts/validate_model_test_levels.py')
levels = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(levels)


class LevelPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.refs = levels.inventories()
        cls.tests = [t for n in range(5, 0, -1) for t in json.loads((ROOT/f'data/modeltests_n{n}.json').read_text())]
        cls.exceptions = json.loads((ROOT/'resources/model-tests/level-policy.json').read_text())['vocabularyExceptions']

    def test_current_targets(self):
        self.assertEqual(levels.validate(self.tests, self.refs, self.exceptions), [])

    def test_dictionary_aliases_use_easiest_cumulative_level(self):
        # 明るい is duplicated under harder spellings, but the same JMdict
        # entry occurs in the beginner inventory. File order must not win.
        q = next(q for t in self.tests for q in t['sections'][0]['questions'] if q['id']=='n5f2-v-025')
        rows = self.refs[0][q['target']['dictionarySeq']]
        self.assertGreater(len({n for n, _ in rows}), 1)
        self.assertEqual(max(n for n, _ in rows), 5)

    def test_harder_target_cannot_be_hidden_by_a_note(self):
        tests = copy.deepcopy(self.tests[:1])
        q = tests[0]['sections'][0]['questions'][0]
        seq, rows = next((s, r) for s, r in self.refs[0].items() if any(v['word']=='継続' for _, v in r))
        q['target'] = {'word':'継続','dictionarySeq':seq,'inventoryLevel':f'N{max(n for n,_ in rows)}','note':'approved'}
        errors = levels.validate(tests, self.refs, self.exceptions)
        self.assertTrue(any('vocabulary target exceeds' in e for e in errors))
        self.assertTrue(any('tested kanji exceeds' in e for e in errors))

    def test_wrong_dictionary_entry_is_rejected(self):
        tests = copy.deepcopy(self.tests[:1])
        tests[0]['sections'][0]['questions'][0]['target']['word'] = '別の語'
        self.assertTrue(any('does not identify target' in e for e in levels.validate(tests,self.refs,self.exceptions)))

    def test_harder_grammar_is_rejected(self):
        tests = copy.deepcopy(self.tests[:1])
        tests[0]['sections'][1]['questions'][0]['grammarRefs'] = ['N2-jld-kara-to-itte']
        self.assertTrue(any('grammar target exceeds' in e for e in levels.validate(tests,self.refs,self.exceptions)))

    def test_advanced_paper_cannot_be_mostly_beginner_forms(self):
        tests = [copy.deepcopy(next(t for t in self.tests if t['level']=='N3'))]
        for q in tests[0]['sections'][1]['questions']:
            if q['type']=='sentence-grammar': q['grammarRefs']=['N5-022']
        self.assertTrue(any('mostly tests earlier' in e for e in levels.validate(tests,self.refs,self.exceptions)))


if __name__ == '__main__':
    unittest.main()
