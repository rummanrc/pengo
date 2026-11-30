#!/usr/bin/env python3
"""Add display-only readings for non-target N5/N4 kanji (requires fugashi/UniDic).

Kanji-reading and orthography tasks deliberately receive no reading hints.
The app's cumulative kanji inventory is a conservative display aid, not an
assertion that the JLPT publishes a fixed official kanji list.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main():
    import fugashi
    tagger = fugashi.Tagger()
    known = set()
    for level in [5,4]:
        known.update(row['k'] for row in json.loads((ROOT/f'data/n{level}.json').read_text()))
        path=ROOT/f'data/modeltests_n{level}.json'
        tests=json.loads(path.read_text())
        for test in tests:
            for section in test['sections']:
                for q in section['questions']:
                    q.pop('furigana',None)
                    if q['type'] in {'kanji-reading','orthography'}:
                        # Kana for harder background words, while keeping the tested
                        # characters and all answer choices untouched. No ruby hint
                        # may reveal a reading or spelling answer.
                        pieces=[]
                        for token in tagger(q['prompt']):
                            kana=token.feature.kana
                            if any(re.match('[一-龯]',c) and c not in known for c in token.surface) and kana and kana!='*':
                                pieces.append(''.join(chr(ord(c)-0x60) if 'ァ'<=c<='ヶ' else c for c in kana))
                            else:
                                pieces.append(token.surface)
                        q['prompt']=''.join(pieces)
                        continue
                    readings={}
                    for text in [q['prompt'],q.get('passage') or ''] + q['options']:
                        for token in tagger(text):
                            if any(re.match('[一-龯]',c) and c not in known for c in token.surface):
                                kana=token.feature.kana
                                if kana and kana!='*': readings[token.surface]=''.join(chr(ord(c)-0x60) if 'ァ'<=c<='ヶ' else c for c in kana)
                    if readings:q['furigana']=readings
        path.write_text(json.dumps(tests,ensure_ascii=False,indent=1)+'\n')

if __name__=='__main__':main()
