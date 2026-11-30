#!/usr/bin/env python3
"""Build paced listening playlists from original directions/examples and item MP3s.

No duplicated hour-long files: one audio element follows a fixed timed playlist.
Silence is limited to declared preview/answer intervals, never padding to a target.
Requires the same Kokoro environment as generate_model_test_audio.py.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from generate_model_test_audio import ROOT, SR, VOICES, fingerprint, write_manifest

GENERAL = 'これから、日本語の模擬試験の聴解を始めます。問題は順番に進みます。話は一度だけ流れます。必要な場合は、紙にメモを取ってください。答えを一つ選んでください。問題によって、選択肢が画面に出るものと、音声だけで流れるものがあります。各形式の最初に、説明と例を聞きます。説明や例は採点されません。音が聞こえることを確かめてから、始めてください。'
DIRECTIONS = {
 'task-understanding': '課題理解の問題です。最初に質問を聞いてください。画面の選択肢を読む時間があります。その後で会話を聞き、これから何をするか、条件に合うものは何かを選びます。会話の途中で予定が変わることもあります。最後まで聞いて答えてください。',
 'point-understanding': 'ポイント理解の問題です。最初に質問を聞き、何について聞き取るかを確認してください。選択肢を読んでから、会話や説明を聞きます。理由や考え、条件など、質問で尋ねられた点に注意してください。話の後で、答えを一つ選びます。',
 'summary': '概要理解の問題です。質問と選択肢は、話の後で聞きます。画面には選択肢の文は出ません。まず、話全体を聞き、何について、どんな考えが述べられているかを捉えてください。話の後で質問と四つの選択肢を聞き、答えの番号を選びます。',
 'quick-response': '即時応答の問題です。一つの発話を聞き、その返事として最もよいものを選んでください。返事は三つ、音声で流れます。画面には番号だけが出ます。最初の発話と、話し手どうしの関係に合う自然な返事を選んでください。',
 'verbal-expression': '発話表現の問題です。絵を見て、場面の説明を聞いてください。その場面で言う言葉として、最もよいものを選びます。選択肢は三つ、音声で流れます。画面には番号だけが出ます。誰が誰に、何のために話すのかに注意してください。',
 'integrated-listening': '統合理解の問題です。複数の条件や意見を含む、長い話を聞きます。質問は話の後で聞きます。必要に応じてメモを取り、候補の違いと、話し合いで決まったことを整理してください。同じ話について二つの質問をする場合があります。その時、会話は繰り返しません。それぞれの質問に答えてください。'
}
EXAMPLES = {
 'task-understanding': '例です。質問です。男の人は、まず何をしますか。女の人と男の人が、会議の準備について話しています。女：机を動かしてから、資料を置いてください。男：先に資料を印刷しましょうか。女：印刷は済んでいます。まず机を動かしましょう。男：分かりました。質問です。男の人は、まず何をしますか。一、机を動かす。二、資料を印刷する。三、資料を配る。四、会場を予約する。答えは一です。印刷はもう済んでいて、まず机を動かすと言っています。',
 'point-understanding': '例です。質問です。女の人は、どうしてバスで来ましたか。男：今日は自転車ではないんですね。女：ええ。雨は降っていませんが、自転車を修理に出しているんです。男：それでバスにしたんですね。女：はい。質問です。女の人は、どうしてバスで来ましたか。一、雨が降っているから。二、自転車を修理に出しているから。三、道を知らないから。四、バスが無料だから。答えは二です。天気ではなく、修理が理由です。',
 'summary': '例です。女：私は毎日、昼休みに少し歩きます。運動のために始めましたが、今は、仕事から離れて考えを整理する時間にもなっています。忙しい日でも十分だけ外へ出ると、午後の仕事を始めやすくなります。長く歩く必要はありません。短い時間でも、気分を変えることに意味があると思います。質問です。話し手が伝えたいことは何ですか。一、昼休みは必ず一時間歩くべきだ。二、散歩では何も考えてはいけない。三、短い散歩も気分を変える助けになる。四、忙しい日は昼休みを取らないほうがよい。答えは三です。短い時間でも、仕事から離れるよさを話しています。',
 'quick-response': '例です。男：この本、借りてもいいですか。一、はい、どうぞ。二、はい、借りてきました。三、はい、本屋です。答えは一です。本を借りたいという依頼に、使ってよいと答えています。これからの問題では、答えの説明はありません。',
 'verbal-expression': '例の場面を説明します。女の人が、重い荷物を持っている男の人を見ています。女の人は手伝いたいです。女の人は何と言いますか。一、その荷物、持ってください。二、その荷物、持ちましょうか。三、その荷物、持っていました。答えは二です。自分が手伝おうと申し出る言い方です。これからの問題では、画面の絵も見てください。',
 'integrated-listening': '例です。会場を選ぶ会話を聞いてください。司会：参加者は二十人で、夕方六時から八時まで使います。駅前の部屋は三十人入れますが、七時までです。公園の部屋は二十五人で、九時まで使えます。学校の部屋は十五人で、九時までです。男：駅前は便利ですが、時間が足りませんね。女：学校は人数が入りません。公園なら、人数も時間も大丈夫です。司会：では、公園の部屋を予約しましょう。質問です。どの部屋を選びましたか。一、駅前の部屋。二、公園の部屋。三、学校の部屋。四、どれも予約しない。答えは二です。時間だけでなく、人数も条件に合う部屋を選んでいます。'
}
PREVIEW = {'task-understanding': 15, 'point-understanding': 20, 'summary': 0, 'quick-response': 0, 'verbal-expression': 7, 'integrated-listening': 0}
RESPONSE = {'task-understanding': 15, 'point-understanding': 15, 'summary': 15, 'quick-response': 6, 'verbal-expression': 9, 'integrated-listening': 18}

def instruction_fingerprint(text):
    return hashlib.sha256(('kokoro-directions-v1:' + text).encode()).hexdigest()


def instruction_texts():
    result = {'general': GENERAL}
    result.update({typ: DIRECTIONS[typ]+' まず、例を聞いてください。'+EXAMPLES[typ]+' では、問題を始めます。' for typ in DIRECTIONS})
    result.update({'number-'+str(i): str(i)+'番。' for i in range(1,13)})
    return result


def playlist_fingerprint(test):
    payload = {'items': [fingerprint(q) for q in test['sections'][3]['questions']], 'general': GENERAL, 'directions': DIRECTIONS, 'examples': EXAMPLES, 'preview': PREVIEW, 'response': RESPONSE, 'version': 1}
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def main():
    import numpy as np
    import soundfile as sf
    from imageio_ffmpeg import get_ffmpeg_exe
    from kokoro import KPipeline
    parser = argparse.ArgumentParser()
    parser.add_argument('--level', choices=['N1','N2','N3','N4','N5'])
    args = parser.parse_args()
    ffmpeg, pipe = get_ffmpeg_exe(), None
    manifest_path = ROOT / 'assets/audio/model-tests/manifest.json'
    manifest = json.loads(manifest_path.read_text())
    baseline = json.loads(json.dumps(manifest))
    def duration(path):
        data = subprocess.check_output([ffmpeg, '-v','error','-i',str(ROOT / path),'-f','f32le','-ac','1','-ar',str(SR),'-'])
        return len(data) / (4 * SR)
    def instruction(name, text):
        nonlocal pipe
        path = 'assets/audio/model-tests/directions/' + name + '.mp3'
        stamp = instruction_fingerprint(text)
        entry = manifest.get(path, {})
        if not (ROOT / path).is_file() or entry.get('fingerprint') != stamp:
            if pipe is None: pipe = KPipeline(lang_code='j', repo_id='hexgrad/Kokoro-82M')
            parts = [np.asarray(a) for _,_,a in pipe(text, voice='jf_gongitsune', speed=0.95)]
            (ROOT / path).parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory() as tmp:
                wav=Path(tmp)/'directions.wav';sf.write(wav,np.concatenate(parts),SR)
                subprocess.run([ffmpeg,'-v','error','-y','-i',str(wav),'-codec:a','libmp3lame','-b:a','48k','-ac','1',str(Path(tmp)/'directions.mp3')],check=True)
                (Path(tmp)/'directions.mp3').replace(ROOT/path)
            manifest[path]={'fingerprint':stamp,'origin':'kokoro-directions-v1','duration':duration(path)}
        return path,manifest[path].get('duration') or duration(path)
    intro = instruction('general',GENERAL)
    types = {q['type'] for lv in ([args.level] if args.level else ['N5','N4','N3','N2','N1']) for t in json.loads((ROOT/f'data/modeltests_{lv.lower()}.json').read_text()) for q in t['sections'][3]['questions']}
    directions = {typ:instruction(typ,DIRECTIONS[typ]+' まず、例を聞いてください。'+EXAMPLES[typ]+' では、問題を始めます。') for typ in sorted(types)}
    for lv in ([args.level] if args.level else ['N5','N4','N3','N2','N1']):
        path=ROOT/f'data/modeltests_{lv.lower()}.json';tests=json.loads(path.read_text())
        for test in tests:
            at=0;segments=[];cues=[];previous=None;item_number=0
            def append(audio,seconds):
                nonlocal at
                segments.append(dict(audio=audio,start=round(at,3),end=round(at+seconds,3)));at+=seconds
            append(*intro);at+=3
            for q in test['sections'][3]['questions']:
                entry=manifest.get(q['audio'],{})
                if entry.get('fingerprint') != fingerprint(q): raise RuntimeError('Generate item audio first: '+q['id'])
                typ=q['type']
                if typ!=previous:append(*directions[typ]);at+=3;previous=typ;item_number=0
                item_number+=1
                start=at
                append(*instruction('number-'+str(item_number),str(item_number)+'番。'))
                at+=1+PREVIEW[typ]
                seconds=duration(q['audio']);entry['duration']=seconds
                question_at=at+entry.get('questionOffset',0)
                if typ in {'summary','integrated-listening'} and not q.get('audioContinuation') and 'questionOffset' not in entry:raise RuntimeError('Regenerate missing question offset: '+q['id'])
                append(q['audio'],seconds);at+=RESPONSE[typ]
                cues.append(dict(id=q['id'],start=round(start,3),audioAt=segments[-1]['start'],questionAt=round(question_at,3),end=round(at,3)))
            test['listeningAudio']=dict(duration=round(at,3),segments=segments,cues=cues,fingerprint=playlist_fingerprint(test))
            print(test['id'],round(at/60,2),'minutes',flush=True)
        current = json.loads(path.read_text())
        tracks = {t['id']: t['listeningAudio'] for t in tests}
        for test in current: test['listeningAudio'] = tracks[test['id']]
        path.write_text(json.dumps(current,ensure_ascii=False,indent=1)+'\n')
    write_manifest(manifest, baseline)

if __name__=='__main__':main()
