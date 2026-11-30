#!/usr/bin/env python3
"""Generate model-test MP3s with Kokoro; spoken-choice items include their choices.

pip install kokoro 'misaki[ja]' soundfile imageio-ffmpeg
python -m unidic download
python scripts/generate_model_test_audio.py [--level N5] [--force]

A content fingerprint invalidates changed transcripts, spoken choices, or voices.
No recording is silently reused merely because a file exists. Per-level jobs
merge manifest updates under a lock, so independent runs do not lose entries.
"""
import argparse
import hashlib
import fcntl
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SR = 24000
VOICES = {"女": "jf_alpha", "男": "jm_kumo", "先生": "jm_kumo", "アナウンス": "jf_gongitsune", "店の人": "jf_gongitsune", "店員": "jf_gongitsune", "駅員": "jm_kumo", "司会": "jf_gongitsune", "飼育員": "jm_kumo"}
SPOKEN = {"quick-response", "verbal-expression", "summary"}
MANIFEST = ROOT / "assets/audio/model-tests/manifest.json"


def split_lines(transcript):
    out = []
    for raw in transcript.splitlines():
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^([^：:]{1,12})[：:]\s*(.*)$", line)
        if m:
            speaker = {"父": "男", "母": "女", "受付": "店員", "配達員": "店員", "配達の人": "店員", "郵便局の人": "店員", "ホテル": "店員"}.get(m.group(1), m.group(1))
            out.append((speaker, m.group(2)))
        else:
            out.append((None, line))
    return out


def audio_lines(q):
    lines = [] if q.get("audioContinuation") else split_lines(q["transcript"])
    if q["type"] in {"task-understanding", "point-understanding"}:
        lines.insert(0, ("アナウンス", q["prompt"]))
    if q["type"] in {"summary", "integrated-listening", "task-understanding", "point-understanding"}:
        lines.append(("アナウンス", q["prompt"]))
    if q["type"] in SPOKEN:
        lines += [("アナウンス", "%d。%s" % (i + 1, option)) for i, option in enumerate(q["options"])]
    return lines


def speech_speed(q):
    return {"5": 0.9, "4": 0.95}.get(q["id"][1], 1.0)


def fingerprint(q):
    payload = {"lines": audio_lines(q), "voices": VOICES, "default": "jf_alpha", "speed": speech_speed(q), "sr": SR, "generator": 3, "transcript": q["transcript"]}
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


_BASELINE = {}


def write_manifest(manifest, baseline=None):
    # Per-level recording jobs may run together; merge only this job's changes.
    baseline = _BASELINE if baseline is None else baseline
    lock_path = Path(tempfile.gettempdir()) / ("pengo-audio-" + hashlib.sha256(str(ROOT).encode()).hexdigest()[:16] + ".lock")
    with lock_path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        current = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
        current.update({key: value for key, value in manifest.items() if baseline.get(key) != value})
        with tempfile.NamedTemporaryFile(mode="w", dir=MANIFEST.parent, prefix="manifest-", suffix=".tmp", delete=False) as out:
            json.dump(current, out, ensure_ascii=False, indent=2, sort_keys=True)
            out.write("\n")
            temporary = Path(out.name)
        temporary.replace(MANIFEST)


def main():
    global _BASELINE
    import numpy as np
    import soundfile as sf
    parser = argparse.ArgumentParser()
    parser.add_argument("--level", choices=["N5", "N4", "N3", "N2", "N1"])
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        from imageio_ffmpeg import get_ffmpeg_exe
        ffmpeg = get_ffmpeg_exe()
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    _BASELINE = json.loads(json.dumps(manifest))
    pipe = None
    made = 0
    for lv in ([args.level] if args.level else ["N5", "N4", "N3", "N2", "N1"]):
        for test in json.loads((ROOT / ("data/modeltests_%s.json" % lv.lower())).read_text()):
            for q in test["sections"][3]["questions"]:
                out = ROOT / q["audio"]
                stamp = fingerprint(q)
                entry = manifest.get(q["audio"])
                if not args.force and out.is_file() and out.stat().st_size > 1000:
                    if entry and entry["fingerprint"] == stamp:
                        continue
                if pipe is None:
                    from kokoro import KPipeline
                    pipe = KPipeline(lang_code="j", repo_id="hexgrad/Kokoro-82M")
                parts = []
                question_offset = 0
                question_line = (0 if q.get("audioContinuation") else len(split_lines(q["transcript"]))) + (1 if q["type"] in {"task-understanding", "point-understanding"} else 0)
                for line_index, (speaker, text) in enumerate(audio_lines(q)):
                    if parts:
                        parts.append(np.zeros(int(SR * (1.0 if speaker == "アナウンス" and q["type"] in SPOKEN else 0.35)), dtype=np.float32))
                    if line_index == question_line:
                        question_offset = sum(len(part) for part in parts) / SR
                    cache_dir = Path(tempfile.gettempdir()) / "pengo-tts-lines-v3"
                    cache_dir.mkdir(exist_ok=True)
                    cache_key = hashlib.sha256(json.dumps([text, VOICES.get(speaker, "jf_alpha"), speech_speed(q)], ensure_ascii=False).encode()).hexdigest()
                    cached = cache_dir / (cache_key + ".wav")
                    if cached.is_file():
                        chunks = [sf.read(cached, dtype="float32")[0]]
                    else:
                        chunks = [np.asarray(audio, dtype=np.float32) for _, _, audio in pipe(text, voice=VOICES.get(speaker, "jf_alpha"), speed=speech_speed(q))]
                        if chunks:
                            sf.write(cached, np.concatenate(chunks), SR, subtype="FLOAT")
                    if not chunks:
                        raise RuntimeError("No audio: " + q["id"])
                    parts.extend(chunks)
                out.parent.mkdir(parents=True, exist_ok=True)
                # Unique temporary files and atomic replace make interrupted runs safe.
                with tempfile.TemporaryDirectory(prefix="pengo-audio-") as tmp:
                    wav, mp3 = Path(tmp) / "item.wav", Path(tmp) / "item.mp3"
                    sf.write(wav, np.concatenate(parts), SR)
                    subprocess.run([ffmpeg, "-y", "-v", "error", "-i", str(wav), "-codec:a", "libmp3lame", "-b:a", "48k", "-ac", "1", str(mp3)], check=True)
                    staged = out.with_suffix(".new.mp3")
                    shutil.copyfile(mp3, staged)
                    staged.replace(out)
                manifest[q["audio"]] = {"fingerprint": stamp, "origin": "kokoro-v3", "duration": sum(len(part) for part in parts) / SR, "questionOffset": question_offset}
                write_manifest(manifest)
                made += 1
                print("made", q["id"], flush=True)
    write_manifest(manifest)
    print("generated %d files" % made)


if __name__ == "__main__":
    main()
