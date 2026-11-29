#!/usr/bin/env python3
"""Generate listening MP3s for the Pengo model tests.

TTS: Kokoro-82M (Apache-2.0, hexgrad/Kokoro-82M) with Misaki Japanese
G2P (jf_alpha / jm_kumo / jf_gongitsune voices). See docs/model-tests.md.

Setup (build-time only; the app ships the finished MP3s):
    python3 -m venv ~/tts-venv
    ~/tts-venv/bin/pip install kokoro "misaki[ja]" soundfile
    ~/tts-venv/bin/python -m unidic download
Run:
    ~/tts-venv/bin/python scripts/generate_model_test_audio.py [--level N5]

Each listening question's transcript lines ("女：…", "男：…", …) are
synthesised with a per-speaker voice, joined with short pauses, and
encoded as 48 kbps mono MP3 at the question's "audio" path.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
SR = 24000
PAUSE = np.zeros(int(SR * 0.35), dtype=np.float32)

VOICES = {
    "女": "jf_alpha",
    "男": "jm_kumo",
    "先生": "jm_kumo",
    "アナウンス": "jf_gongitsune",
    "店の人": "jf_gongitsune",
    "店員": "jf_gongitsune",
    "駅員": "jm_kumo",
}
DEFAULT_VOICE = "jf_alpha"


def split_lines(transcript):
    out = []
    for raw in transcript.split("\n"):
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^([^：:]{1,12})[：:]\s*(.*)$", line)
        if m:
            out.append((m.group(1), m.group(2)))
        else:
            out.append((None, line))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--level", default=None, help="only this level, e.g. N5")
    args = ap.parse_args()

    from kokoro import KPipeline
    pipe = KPipeline(lang_code="j")

    def synth(text, voice):
        chunks = []
        for _, _, audio in pipe(text, voice=voice, speed=1.0):
            chunks.append(np.asarray(audio, dtype=np.float32))
        if not chunks:
            raise RuntimeError("no audio for %r" % text)
        return np.concatenate(chunks)

    levels = [args.level] if args.level else ["N5", "N4", "N3", "N2", "N1"]
    made = 0
    for lv in levels:
        data = json.loads((ROOT / "data" / ("modeltests_%s.json" % lv.lower())).read_text(encoding="utf-8"))
        for test in data:
         for sec in test["sections"]:
            if sec["id"] != "listening":
                continue
            for q in sec["questions"]:
                out = ROOT / q["audio"]
                if out.is_file() and out.stat().st_size > 1000:
                    print("skip (exists)", q["id"])
                    continue
                parts = []
                for speaker, text in split_lines(q["transcript"]):
                    if parts:
                        parts.append(PAUSE)
                    parts.append(synth(text, VOICES.get(speaker, DEFAULT_VOICE)))
                wav = out.with_suffix(".wav")
                out.parent.mkdir(parents=True, exist_ok=True)
                sf.write(str(wav), np.concatenate(parts), SR)
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(wav),
                                "-codec:a", "libmp3lame", "-b:a", "48k", "-ac", "1", str(out)], check=True)
                wav.unlink()
                made += 1
                print("made", q["id"], "->", q["audio"], out.stat().st_size, "bytes")
    print("generated %d files" % made)
    return 0


if __name__ == "__main__":
    sys.exit(main())
