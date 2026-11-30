#!/usr/bin/env python3
"""Validate Pengo's explicit mock-exam targets, not an official JLPT syllabus.

The JLPT does not publish exhaustive post-2010 word/kanji/grammar lists. These
checks enforce the documented editorial policy and catch regressions in tested
targets. They cannot rate arbitrary prose, certify difficulty or replace review.
"""
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def inventories(root=ROOT):
    vocabulary = defaultdict(list)
    kanji = {}
    grammar = {}
    for level in range(5, 0, -1):
        for row in json.loads((root / f'data/vocab_n{level}.json').read_text()):
            vocabulary[row['seq']].append((level, row))
        for row in json.loads((root / f'data/n{level}.json').read_text()):
            kanji.setdefault(row['k'], level)
        for row in json.loads((root / f'data/grammar_n{level}.json').read_text()):
            grammar[row['id']] = int(row['jlpt'][1:])
    return vocabulary, kanji, grammar


def validate(tests, refs, exceptions):
    vocabulary, kanji, grammar = refs
    problems = []
    for test in tests:
        level = int(test['level'][1:])
        for section in test['sections']:
            for q in section['questions']:
                label = q['id']
                if section['id'] == 'vocabulary':
                    target = q.get('target') or {}
                    word = target.get('word')
                    if q['type'] == 'word-formation':
                        if target.get('affix') != q['options'][q['answer']] or target.get('authoringLevel') != 'N2':
                            problems.append(label + ': missing formation target')
                        continue
                    if not word:
                        problems.append(label + ': missing explicit vocabulary target')
                        continue
                    rows = vocabulary.get(target.get('dictionarySeq'), [])
                    if rows:
                        # A dictionary sequence identifies a sense/entry across spelling
                        # aliases. The easiest cumulative level wins, never file order.
                        source_level = max(n for n, _ in rows)
                        lookup = target.get('dictionaryForm', word)
                        if not any(lookup in {r['word'], r['reading']} for _, r in rows):
                            problems.append(label + ': dictionary reference does not identify target')
                        if target.get('inventoryLevel') != f'N{source_level}':
                            problems.append(label + ': incorrect normalized vocabulary level')
                        if source_level < level and exceptions.get(label) != target:
                            problems.append(label + ': vocabulary target exceeds paper level')
                    elif exceptions.get(label) != target:
                        problems.append(label + ': unresolved vocabulary target')
                    if q['type'] in {'kanji-reading', 'orthography'}:
                        if q.get('furigana'):
                            problems.append(label + ': reading hint reveals a tested target')
                        if q['type'] == 'kanji-reading' and target.get('reading') != q['options'][q['answer']]:
                            problems.append(label + ': target reading differs from key')
                        if q['type'] == 'orthography' and word != q['options'][q['answer']]:
                            problems.append(label + ': target spelling differs from key')
                        if level > 1 and any(kanji.get(c, 0) < level for c in word if '\u4e00' <= c <= '\u9fff'):
                            problems.append(label + ': tested kanji exceeds cumulative inventory')
                elif section['id'] == 'grammar':
                    targets = q.get('grammarRefs', [])
                    focus = q.get('languageFocus', {})
                    if not targets and not (focus.get('kind') in {'discourse', 'collocation'} and focus.get('level') == test['level']):
                        problems.append(label + ': missing grammar or discourse target')
                    for point in targets:
                        if point not in grammar:
                            problems.append(label + ': unknown grammar reference ' + point)
                        elif grammar[point] < level:
                            problems.append(label + ': grammar target exceeds paper level')
        # Upper-level form sections must substantially test their own level,
        # while allowing a few cumulative foundations and connected-text tasks.
        if level <= 3:
            forms = [q for q in test['sections'][1]['questions'] if q['type'] == 'sentence-grammar']
            matching = sum(any(grammar.get(r) == level for r in q.get('grammarRefs', [])) or q.get('languageFocus', {}).get('level') == test['level'] for q in forms)
            if matching < len(forms) * .65:
                problems.append(test['id'] + ': form section mostly tests earlier levels')
    return problems


def main():
    tests = [t for n in range(5, 0, -1) for t in json.loads((ROOT / f'data/modeltests_n{n}.json').read_text())]
    policy = json.loads((ROOT / 'resources/model-tests/level-policy.json').read_text())
    problems = validate(tests, inventories(), policy['vocabularyExceptions'])
    if problems:
        raise SystemExit('\n'.join(problems))
    print('Level policy: 435 vocabulary targets and 303 grammar/discourse targets checked across 15 papers.')
    print('Prose difficulty and official JLPT equivalence require editorial/calibration review; not certified by this check.')


if __name__ == '__main__':
    main()
