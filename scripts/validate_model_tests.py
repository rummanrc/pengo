#!/usr/bin/env python3
"""Check model-test schema, coverage, assemblies, answer distributions and audio.

Run with --decode to additionally decode every MP3 through ffmpeg (or the
imageio-ffmpeg binary). Content checks run without optional audio dependencies.
"""
import argparse
import collections
import json
import shutil
import subprocess
import sys
from pathlib import Path
from generate_model_test_audio import fingerprint

ROOT = Path(__file__).resolve().parent.parent
EXPECTED_TEST_COUNT = 3
SECTIONS = ['vocabulary', 'grammar', 'reading', 'listening']
EXPECTED = {
    'N5': [[15, 16, 13, 11], [15, 16, 13, 12], [15, 16, 13, 11]],
    'N4': [[16, 17, 16, 11]] * 3,
    'N3': [[16, 18, 20, 13]] * 3,
    'N2': [[17, 16, 25, 14], [17, 16, 23, 14], [17, 16, 23, 14]],
    'N1': [[18, 17, 29, 15], [18, 17, 27, 15], [18, 17, 27, 15]],
}
SPOKEN = {'quick-response', 'verbal-expression', 'summary'}
REQUIRED = {
    'vocabulary': {'kanji-reading', 'context', 'paraphrase'},
    'grammar': {'sentence-grammar', 'sentence-composition', 'text-grammar'},
    'reading': {'reading-comprehension', 'information-search'},
    'listening': {'task-understanding', 'point-understanding', 'quick-response'},
}
LONG_MIN = {'N5': 220, 'N4': 420, 'N3': 550, 'N2': 850, 'N1': 950}


def bigrams(text):
    text = ''.join(text.split())
    return {text[i:i + 2] for i in range(len(text) - 1)}


def jaccard(a, b):
    return len(a & b) / len(a | b) if a and b else 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--decode', action='store_true')
    args = parser.parse_args()
    ffmpeg = shutil.which('ffmpeg')
    if args.decode and not ffmpeg:
        try:
            from imageio_ffmpeg import get_ffmpeg_exe
            ffmpeg = get_ffmpeg_exe()
        except ImportError:
            parser.error('--decode requires ffmpeg or imageio-ffmpeg; audio decoding was not run')
    manifest_path = ROOT / 'assets/audio/model-tests/manifest.json'
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    problems, total, audio_paths = [], 0, set()
    for lv, counts in EXPECTED.items():
        tests = json.loads((ROOT / ('data/modeltests_%s.json' % lv.lower())).read_text())
        if len(tests) != EXPECTED_TEST_COUNT:
            problems.append(lv + ': expected three tests')
            continue
        seen_ids, seen_items, passages = set(), set(), []
        for ti, test in enumerate(tests):
            label = lv + '/' + test['id']
            if test['id'] != 'model-%s-%d' % (lv.lower(), ti + 1) or test['level'] != lv:
                problems.append(label + ': unexpected id or level')
            if test.get('version') != 2 or test.get('format') != 'condensed':
                problems.append(label + ': missing revised-content version or honest format label')
            if [s['id'] for s in test['sections']] != SECTIONS:
                problems.append(label + ': missing or reordered content sections')
            reading_texts = set()
            for si, section in enumerate(test['sections']):
                sid, qs = section['id'], section['questions']
                if len(qs) != counts[ti][si]:
                    problems.append(label + '/' + sid + ': unexpected question count %d' % len(qs))
                required = REQUIRED[sid].copy()
                if sid == 'vocabulary':
                    if lv != 'N1': required.add('orthography')
                    if lv not in {'N5'}: required.add('usage')
                    if lv == 'N2': required.add('word-formation')
                if sid == 'reading' and lv in {'N1', 'N2'}: required |= {'integrated-reading', 'short-reading'}
                if sid == 'reading' and lv == 'N3': required.add('short-reading')
                if sid == 'listening':
                    if lv in {'N5', 'N4', 'N3'}: required.add('verbal-expression')
                    if lv in {'N3', 'N2', 'N1'}: required.add('summary')
                    if lv in {'N2', 'N1'}: required.add('integrated-listening')
                absent = required - {q['type'] for q in qs}
                if absent: problems.append(label + '/' + sid + ': missing types ' + str(sorted(absent)))
                distribution = collections.Counter(q['answer'] for q in qs)
                if max(distribution.values()) / len(qs) > .46:
                    problems.append(label + '/' + sid + ': dominant answer position')
                for q in qs:
                    total += 1
                    qid, opts = q['id'], q['options']
                    if qid in seen_ids: problems.append(qid + ': duplicate id')
                    seen_ids.add(qid)
                    if q['section'] != sid: problems.append(qid + ': section mismatch')
                    wanted = 3 if sid == 'listening' and q['type'] in {'quick-response', 'verbal-expression'} else 4
                    if len(opts) != wanted or len(set(opts)) != wanted or not all(isinstance(o, str) and o for o in opts):
                        problems.append(qid + ': invalid options')
                    if type(q['answer']) is not int or not 0 <= q['answer'] < len(opts): problems.append(qid + ': key outside choices')
                    if not q.get('prompt') or not q.get('explanation'): problems.append(qid + ': missing prompt/explanation')
                    if '下線' in q['prompt']: problems.append(qid + ': unrendered underline target')
                    key = (q['prompt'], q.get('passage'), tuple(opts))
                    if key in seen_items: problems.append(qid + ': duplicate question')
                    seen_items.add(key)
                    if q['type'] == 'sentence-composition':
                        assembly = q.get('composition', {})
                        order = assembly.get('order', [])
                        if len(order) != 4 or set(order) != set(opts) or opts[q['answer']] != order[2] or q['prompt'].count('★') != 2 or q['prompt'].count('＿＿') != 3:
                            problems.append(qid + ': invalid four-fragment ★ assembly')
                    if sid == 'reading' and q.get('passage'):
                        reading_texts.add(q['passage'])
                    if sid == 'listening':
                        if not q.get('transcript'): problems.append(qid + ': missing transcript')
                        if q['type'] == 'verbal-expression' and not (q.get('illustrationAlt') and (ROOT / q.get('illustration', '')).is_file()):
                            problems.append(qid + ': missing illustration or description')
                        apath = ROOT / q.get('audio', 'missing')
                        if not apath.is_file() or apath.stat().st_size < 1000:
                            problems.append(qid + ': missing/tiny recording')
                            continue
                        if q['audio'] in audio_paths: problems.append(qid + ': recording path reused')
                        audio_paths.add(q['audio'])
                        entry = manifest.get(q['audio'], {})
                        if entry.get('fingerprint') != fingerprint(q): problems.append(qid + ': stale audio fingerprint')
                        if args.decode:
                            result = subprocess.run([ffmpeg, '-v', 'error', '-i', str(apath), '-f', 'null', '-'], capture_output=True)
                            if result.returncode: problems.append(qid + ': audio decoding failed')
            if max(len(''.join(p.split())) for p in reading_texts) < LONG_MIN[lv]:
                problems.append(label + ': no sufficiently long reading task')
            for p in reading_texts: passages.append((test['id'], p, bigrams(p)))
        for i, (tid, p, grams) in enumerate(passages):
            for other_tid, other_p, other_grams in passages[i + 1:]:
                if tid != other_tid and jaccard(grams, other_grams) >= .5:
                    problems.append(lv + ': near-duplicate reading passages across tests: ' + p[:20] + ' / ' + other_p[:20])
    if set(manifest) != audio_paths: problems.append('Audio manifest inventory does not match the question data')
    print('validated %d questions, %d recordings%s' % (total, len(audio_paths), ' (all decoded)' if args.decode else ' (fingerprints checked; decoding not requested)'))
    if problems:
        print('\n'.join(' - ' + p for p in problems))
        return 1
    print('all model tests valid')
    return 0


if __name__ == '__main__':
    sys.exit(main())
