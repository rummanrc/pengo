#!/usr/bin/env python3
"""Generate model-test MP3s with Kokoro; spoken-choice items include their choices.

pip install kokoro 'misaki[ja]' soundfile imageio-ffmpeg
python -m unidic download
python scripts/generate_model_test_audio.py [--level N5] [--force]

A content fingerprint invalidates changed transcripts, spoken choices, or voices.
Legacy unchanged recordings are adopted only by comparison with the original PR
commit. No recording is silently reused merely because a file exists.
"""
import argparse
import hashlib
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
LEGACY_COMMIT = "8599a3ce24e5f0de57e7a5acbe3265751ed0c286"


def split_lines(transcript):
    out = []
    for raw in transcript.splitlines():
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^([^：:]{1,12})[：:]\s*(.*)$", line)
        out.append((m.group(1), m.group(2)) if m else (None, line))
    return out


def audio_lines(q):
    lines = split_lines(q["transcript"])
    if q["type"] == "summary":
        lines.append(("アナウンス", q["prompt"]))
    if q["type"] in SPOKEN:
        lines += [("アナウンス", "%d。%s" % (i + 1, option)) for i, option in enumerate(q["options"])]
    return lines


def fingerprint(q):
    payload = {"lines": audio_lines(q), "voices": VOICES, "default": "jf_alpha", "speed": 1.0, "sr": SR, "generator": 2}
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def legacy_questions(lv):
    result = subprocess.run(["git", "show", LEGACY_COMMIT + ":data/modeltests_" + lv.lower() + ".json"], cwd=ROOT, capture_output=True, text=True)
    if result.returncode:
        return {}
    return {q["id"]: q for t in json.loads(result.stdout) for s in t["sections"] if s["id"] == "listening" for q in s["questions"]}


def write_manifest(manifest):
    temporary = MANIFEST.with_suffix(".tmp")
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    temporary.replace(MANIFEST)


def main():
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
    pipe = None
    made = 0
    for lv in ([args.level] if args.level else ["N5", "N4", "N3", "N2", "N1"]):
        legacy = legacy_questions(lv)
        for test in json.loads((ROOT / ("data/modeltests_%s.json" % lv.lower())).read_text()):
            for q in test["sections"][3]["questions"]:
                out = ROOT / q["audio"]
                stamp = fingerprint(q)
                entry = manifest.get(q["audio"])
                old = legacy.get(q["id"])
                # Old recordings consist of transcript lines only, with no spoken choices.
                unchanged_legacy = old and q["type"] not in SPOKEN and split_lines(old["transcript"]) == split_lines(q["transcript"])
                if not args.force and out.is_file() and out.stat().st_size > 1000:
                    if entry and entry["fingerprint"] == stamp:
                        continue
                    if entry is None and unchanged_legacy:
                        manifest[q["audio"]] = {"fingerprint": stamp, "origin": "original-kokoro-recording"}
                        continue
                if pipe is None:
                    from kokoro import KPipeline
                    pipe = KPipeline(lang_code="j", repo_id="hexgrad/Kokoro-82M")
                parts = []
                for speaker, text in audio_lines(q):
                    if parts:
                        parts.append(np.zeros(int(SR * (1.0 if speaker == "アナウンス" and q["type"] in SPOKEN else 0.35)), dtype=np.float32))
                    chunks = [np.asarray(audio, dtype=np.float32) for _, _, audio in pipe(text, voice=VOICES.get(speaker, "jf_alpha"), speed=1.0)]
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
                manifest[q["audio"]] = {"fingerprint": stamp, "origin": "kokoro-v2"}
                write_manifest(manifest)
                made += 1
                print("made", q["id"], flush=True)
    write_manifest(manifest)
    print("generated %d files" % made)


if __name__ == "__main__":
    main()
