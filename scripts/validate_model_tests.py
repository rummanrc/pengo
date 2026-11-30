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
from validate_model_test_levels import inventories, validate as validate_levels
from generate_model_test_audio import fingerprint
from build_model_test_listening import playlist_fingerprint, instruction_texts, instruction_fingerprint

ROOT = Path(__file__).resolve().parent.parent
EXPECTED_TEST_COUNT = 3
SECTIONS = ['vocabulary', 'grammar', 'reading', 'listening']
BLUEPRINT = json.loads((ROOT / 'resources/model-tests/blueprint.json').read_text())
EXPECTED = {lv: [[sum(BLUEPRINT[lv][sid].values()) for sid in SECTIONS]] * 3 for lv in ['N5','N4','N3','N2','N1']}

SPOKEN = {'quick-response', 'verbal-expression', 'summary'}
REQUIRED = {
    'vocabulary': {'kanji-reading', 'context', 'paraphrase'},
    'grammar': {'sentence-grammar', 'sentence-composition', 'text-grammar'},
    'reading': {'short-reading', 'mid-reading', 'information-search'},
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
    all_tests = [t for n in range(5, 0, -1) for t in json.loads((ROOT / f'data/modeltests_n{n}.json').read_text())]
    policy = json.loads((ROOT / 'resources/model-tests/level-policy.json').read_text())
    problems, total, audio_paths = validate_levels(all_tests, inventories(), policy['vocabularyExceptions']), 0, set()
    item_paths, direction_paths = set(), set()
    listening_sources = []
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
            if test.get('version') != BLUEPRINT['version'] or test.get('format') != 'full-length':
                problems.append(label + ': missing revised-content version or honest format label')
            if [s['id'] for s in test['sections']] != SECTIONS:
                problems.append(label + ': missing or reordered content sections')
            reading_texts = set()
            for si, section in enumerate(test['sections']):
                sid, qs = section['id'], section['questions']
                if len(qs) != counts[ti][si]:
                    problems.append(label + '/' + sid + ': unexpected question count %d' % len(qs))
                actual_types = collections.Counter(q['type'] for q in qs)
                if actual_types != BLUEPRINT[lv][sid]:
                    problems.append(label + '/' + sid + ': mondai composition differs from blueprint ' + str(actual_types))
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
                    if q.get('furigana') and (lv not in {'N5','N4'} or q['type'] in {'kanji-reading','orthography'} or not isinstance(q['furigana'],dict) or not all(isinstance(k,str) and isinstance(v,str) and v for k,v in q['furigana'].items())): problems.append(qid + ': invalid or answer-leaking reading hints')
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
                        item_paths.add(q['audio'])
                        listening_sources.append((lv, test['id'], q.get('audioGroup'), q['transcript'], bigrams(q['transcript'])))
                        entry = manifest.get(q['audio'], {})
                        if entry.get('fingerprint') != fingerprint(q): problems.append(qid + ': stale audio fingerprint')
                        if args.decode:
                            result = subprocess.run([ffmpeg, '-v', 'error', '-i', str(apath), '-f', 'null', '-'], capture_output=True)
                            if result.returncode: problems.append(qid + ': audio decoding failed')
            paper = test.get('listeningAudio')
            if not paper:
                problems.append(label + ': missing paced listening paper')
            else:
                if paper.get('fingerprint') != playlist_fingerprint(test): problems.append(label + ': stale listening schedule')
                limit = BLUEPRINT[lv]['minutes'][-1] * 60
                if not .9*limit <= paper['duration'] <= limit: problems.append(label + ': listening workload outside 90–100%% of official allowance: %.2f min' % (paper['duration']/60))
                if sum(part['end']-part['start'] for part in paper['segments']) < .55*limit: problems.append(label + ': insufficient recorded listening workload')
                end = 0
                for part in paper['segments']:
                    apath=ROOT/part['audio'];audio_paths.add(part['audio'])
                    if part['start'] < end or part['end'] <= part['start'] or part['end'] > paper['duration']: problems.append(label + ': invalid audio segment range')
                    entry = manifest.get(part['audio'],{})
                    if abs((part['end']-part['start']) - entry.get('duration',0)) > .003: problems.append(label + ': audio duration does not match segment ' + part['audio'])
                    if not apath.is_file(): problems.append(label + ': missing playlist audio '+part['audio'])
                    if '/directions/' in part['audio']:
                        direction_paths.add(part['audio'])
                        name = apath.stem
                        source = instruction_texts().get(name)
                        if not source or entry.get('fingerprint') != instruction_fingerprint(source): problems.append(label + ': stale direction audio '+name)
                    end=part['end']
                qs=test['sections'][3]['questions']
                if len(paper['cues']) != len(qs): problems.append(label + ': listening cue count mismatch')
                for q,cue in zip(qs,paper['cues']):
                    if cue['id']!=q['id'] or not 0 <= cue['start'] <= cue['audioAt'] <= cue['questionAt'] < cue['end'] <= paper['duration']: problems.append(q['id']+': invalid listening cue')
                    if q.get('audioContinuation'):
                        first=next((x for x in qs if x.get('audioGroup')==q.get('audioGroup') and not x.get('audioContinuation')),None)
                        if not first or first['transcript']!=q['transcript']: problems.append(q['id']+': missing shared conversation')
            topology = {'N5': {'short-reading':[1,1,1],'mid-reading':[2],'information-search':[1]}, 'N4': {'short-reading':[1,1,1],'mid-reading':[2,2],'information-search':[2]}, 'N3': {'short-reading':[1,1,1,1],'mid-reading':[3,3],'long-reading':[4],'information-search':[2]}, 'N2': {'short-reading':[1]*5,'mid-reading':[3]*3,'integrated-reading':[2],'thematic-reading':[3],'information-search':[2]}, 'N1': {'short-reading':[1]*4,'mid-reading':[3]*3,'long-reading':[4],'integrated-reading':[3],'thematic-reading':[4],'information-search':[2]}}[lv]
            floor = {'N5':{'short-reading':50,'mid-reading':220,'information-search':220},'N4':{'short-reading':75,'mid-reading':400,'information-search':380},'N3':{'short-reading':95,'mid-reading':320,'long-reading':550,'information-search':350},'N2':{'short-reading':150,'mid-reading':420,'integrated-reading':490,'thematic-reading':850,'information-search':600},'N1':{'short-reading':170,'mid-reading':450,'long-reading':950,'integrated-reading':530,'thematic-reading':1000,'information-search':650}}[lv]
            for typ, shape in topology.items():
                groups = collections.Counter(q['passage'] for q in test['sections'][2]['questions'] if q['type']==typ)
                if sorted(groups.values()) != sorted(shape): problems.append(label + ': incorrect passage grouping for ' + typ)
                for passage in groups:
                    if len(''.join(passage.split())) < floor[typ]: problems.append(label + ': undersized ' + typ + ' passage: ' + str(len(''.join(passage.split()))))
            clozes = [q for q in test['sections'][1]['questions'] if q['type']=='text-grammar']
            if len({q['passage'] for q in clozes}) != 1: problems.append(label + ': cloze questions must share one coherent source')
            for i in range(1,len(clozes)+1):
                if clozes[0]['passage'].count('【%d】' % i)!=1: problems.append(label + ': missing or repeated cloze marker')
            if max(len(''.join(p.split())) for p in reading_texts) < LONG_MIN[lv]:
                problems.append(label + ': no sufficiently long reading task')
            for p in reading_texts: passages.append((test['id'], p, bigrams(p)))
        for i, (tid, p, grams) in enumerate(passages):
            for other_tid, other_p, other_grams in passages[i + 1:]:
                if tid != other_tid and jaccard(grams, other_grams) >= .5:
                    problems.append(lv + ': near-duplicate reading passages across tests: ' + p[:20] + ' / ' + other_p[:20])
    for i,(lv,tid,group,trans,grams) in enumerate(listening_sources):
        if len(trans)<300: continue
        for olv,otid,ogroup,other,ogr in listening_sources[i+1:]:
            if lv==olv and tid!=otid and len(other)>=300 and jaccard(grams,ogr)>=.65: problems.append(lv+': near-duplicate listening scenarios across tests: '+tid+' / '+otid)
    if args.decode:
        for apath in direction_paths:
            result=subprocess.run([ffmpeg,'-v','error','-i',str(ROOT/apath),'-f','null','-'],capture_output=True)
            if result.returncode: problems.append(apath+': direction audio decoding failed')
    if set(manifest) != audio_paths: problems.append('Audio manifest inventory does not match the question data')
    print('validated %d questions, %d item recordings + %d direction/number recordings%s' % (total, len(item_paths), len(direction_paths), ' (all decoded)' if args.decode else ' (fingerprints checked; decoding not requested)'))
    if problems:
        print('\n'.join(' - ' + p for p in problems))
        return 1
    print('all model tests valid')
    return 0


if __name__ == '__main__':
    sys.exit(main())
