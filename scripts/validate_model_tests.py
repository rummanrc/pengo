#!/usr/bin/env python3
"""Validate Pengo model-test data files.

Checks, per level (data/modeltests_n{5..1}.json):
  * JSON loads, exactly EXPECTED_TEST_COUNT tests per level, ids
    model-<level>-1 .. model-<level>-N, ModelTest-compatible schema
    (4 distinct options, answer in range, unique ids/prompts)
  * promised question counts per section, per test
  * no duplicate prompt/passage/options across any pair of tests of a
    level, and no near-duplicate reading passages across any pair
    (character-bigram Jaccard similarity)
  * listening audio files exist and decode (ffprobe when available)
  * listening transcripts present and non-trivial

Run: python3 scripts/validate_model_tests.py
Exit code 0 = all good; 1 = problems (printed).
"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXPECTED = {
    "N5": {"vocabulary": 14, "grammar": 14, "reading": 12, "listening": 10},
    "N4": {"vocabulary": 15, "grammar": 15, "reading": 15, "listening": 10},
    "N3": {"vocabulary": 15, "grammar": 15, "reading": 18, "listening": 12},
    "N2": {"vocabulary": 16, "grammar": 16, "reading": 21, "listening": 12},
    "N1": {"vocabulary": 18, "grammar": 17, "reading": 23, "listening": 12},
}
SECTIONS = ["vocabulary", "grammar", "reading", "listening"]
# The single place that defines how many tests each level must ship.
EXPECTED_TEST_COUNT = 3
NEAR_DUP_THRESHOLD = 0.5


def bigrams(text):
    t = "".join((text or "").split())
    return {t[i:i + 2] for i in range(len(t) - 1)}


def jaccard(a, b):
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def main():
    problems = []
    have_ffprobe = subprocess.run(["which", "ffprobe"], capture_output=True).returncode == 0
    total_q = 0
    total_audio = 0
    for lv, counts in EXPECTED.items():
        path = ROOT / "data" / ("modeltests_%s.json" % lv.lower())
        if not path.is_file():
            problems.append("%s: missing %s" % (lv, path))
            continue
        tests = json.loads(path.read_text(encoding="utf-8"))
        if not (isinstance(tests, list) and len(tests) == EXPECTED_TEST_COUNT):
            problems.append("%s: file must contain exactly %d tests" % (lv, EXPECTED_TEST_COUNT))
            continue
        want_ids = {"model-%s-%d" % (lv.lower(), n) for n in range(1, EXPECTED_TEST_COUNT + 1)}
        got_ids = {t.get("id") for t in tests if isinstance(t, dict)}
        if got_ids != want_ids:
            problems.append("%s: test ids %s != %s" % (lv, sorted(got_ids), sorted(want_ids)))
        # Cross-test overlap state (per level).
        all_ids, all_prompts = set(), set()
        passages = []  # (test_id, passage_text, bigram set), unique passages only
        seen_passage_texts = set()
        for test in tests:
            tid = test.get("id")
            if test.get("level") != lv:
                problems.append("%s: level field is %r" % (lv, test.get("level")))
            for sec in test.get("sections", []):
                sid = sec.get("id")
                if sid not in SECTIONS:
                    problems.append("%s/%s: bad section %r" % (lv, tid, sid))
                    continue
                qs = sec.get("questions", [])
                if len(qs) != counts[sid]:
                    problems.append("%s/%s/%s: expected %d questions, got %d" % (lv, tid, sid, counts[sid], len(qs)))
                if not (isinstance(sec.get("minutes"), (int, float)) and sec["minutes"] > 0):
                    problems.append("%s/%s/%s: bad minutes" % (lv, tid, sid))
                for q in qs:
                    total_q += 1
                    qid = q.get("id")
                    if qid in all_ids:
                        problems.append("%s: duplicate id %s (across tests)" % (lv, qid))
                    all_ids.add(qid)
                    if q.get("section") != sid:
                        problems.append("%s: section mismatch" % qid)
                    opts = q.get("options") or []
                    if len(opts) != 4 or len(set(opts)) != 4:
                        problems.append("%s: needs 4 distinct options" % qid)
                    if not (isinstance(q.get("answer"), int) and 0 <= q["answer"] <= 3):
                        problems.append("%s: answer out of range" % qid)
                    key = (q.get("prompt") or "") + "|" + (q.get("passage") or "") + "|" + "||".join(opts)
                    if key in all_prompts:
                        problems.append("%s: duplicate prompt/passage across tests in %s" % (qid, lv))
                    all_prompts.add(key)
                    if not q.get("explanation"):
                        problems.append("%s: missing explanation" % qid)
                    if sid == "reading" and q.get("passage") and q["passage"] not in seen_passage_texts:
                        seen_passage_texts.add(q["passage"])
                        passages.append((tid, q["passage"], bigrams(q["passage"])))
                    if sid == "listening":
                        if not q.get("transcript") or len(q["transcript"]) < 10:
                            problems.append("%s: transcript missing/short" % qid)
                        audio = q.get("audio")
                        if not audio:
                            problems.append("%s: missing audio path" % qid)
                        else:
                            apath = ROOT / audio
                            if not apath.is_file() or apath.stat().st_size < 1000:
                                problems.append("%s: audio file missing/tiny: %s" % (qid, audio))
                            else:
                                total_audio += 1
                                if have_ffprobe:
                                    r = subprocess.run(
                                        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                         "-of", "csv=p=0", str(apath)], capture_output=True, text=True)
                                    try:
                                        dur = float(r.stdout.strip())
                                        if dur < 1.0:
                                            problems.append("%s: audio too short (%.2fs)" % (qid, dur))
                                    except ValueError:
                                        problems.append("%s: ffprobe could not decode %s" % (qid, audio))
            for sid in SECTIONS:
                if sid not in [s.get("id") for s in test.get("sections", [])]:
                    problems.append("%s/%s: missing section %s" % (lv, tid, sid))
        # Near-duplicate reading passages across any pair of tests of a level.
        for i in range(len(passages)):
            for j in range(i + 1, len(passages)):
                if passages[i][0] == passages[j][0]:
                    continue
                sim = jaccard(passages[i][2], passages[j][2])
                if sim >= NEAR_DUP_THRESHOLD:
                    problems.append("%s: near-duplicate reading passages across tests (jaccard %.2f): %s… vs %s…"
                                    % (lv, sim, passages[i][1][:30], passages[j][1][:30]))
    print("validated %d questions, %d audio files" % (total_q, total_audio))
    if problems:
        print("PROBLEMS (%d):" % len(problems))
        for p in problems:
            print(" -", p)
        return 1
    print("all model tests valid")
    return 0


if __name__ == "__main__":
    sys.exit(main())
