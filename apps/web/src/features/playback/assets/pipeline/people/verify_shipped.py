"""Measure foot planting, leg crossing and loop seams on the shipped GLBs.

    node sample_glb.mjs <people dir> /tmp/samples.json 2
    python3 verify_shipped.py <people dir> /tmp/samples.json

Uses the animation as stored in the files (sampled by sample_glb.mjs at twice
the key rate, so interpolation between keys is included), not the solver's own
poses. Pure Python; prints a table and exits non-zero if a limit is exceeded.
"""

import json
import math
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import footplant  # noqa: E402

LIMITS = {"Walk": 2.0, "WalkSlow": 2.0}  # cm, max stance drift at native speed


def main(people_dir, samples_path):
    manifest = json.loads((pathlib.Path(people_dir) / "people.manifest.json").read_text())
    samples = json.loads(pathlib.Path(samples_path).read_text())
    bad = []
    rows = []
    for p in manifest["people"]:
        for clip, data in sorted(samples[p["id"]].items()):
            frames = [{k: tuple(v) for k, v in f.items()} for f in data["frames"]]
            lo, _hi = footplant.crossing_check(frames, fwd_axis=(0.0, -1.0))
            first, last = frames[0], frames[-1]
            # seam: the wrap-around step (last sample -> first) against the largest
            # ordinary step in the cycle, with a 3 mm floor for near-static clips
            seam = max(math.dist(first[k], last[k]) for k in first)
            step = max(
                math.dist(frames[i][k], frames[i + 1][k])
                for i in range(len(frames) - 1)
                for k in first
            )
            row = dict(
                id=p["id"],
                clip=clip,
                minAnkleGapM=round(lo, 4),
                seamCm=round(seam * 100, 3),
                maxStepCm=round(step * 100, 3),
                seamRatio=round(seam / max(step, 0.003), 2),
            )
            if clip in LIMITS:
                m = footplant.measure(frames, data["fps"], p["heightM"], fwd_axis=(0.0, -1.0))
                row.update(speed=m["speed_mps"], ball=m["ball_drift_cm"], ankle=m["ankle_drift_cm"])
                if m["max_drift_cm"] > LIMITS[clip]:
                    bad.append((p["id"], clip, "drift", m["max_drift_cm"]))
            if lo <= 0:
                bad.append((p["id"], clip, "legs cross", lo))
            if row["seamRatio"] > 1.05:
                bad.append((p["id"], clip, "seam jump", row["seamRatio"]))
            rows.append(row)
    for r in rows:
        print(json.dumps(r))
    walk = [r for r in rows if r["clip"] == "Walk"]
    slow = [r for r in rows if r["clip"] == "WalkSlow"]
    print(
        "SUMMARY",
        json.dumps(
            dict(
                walkBallMaxCm=max(r["ball"] for r in walk),
                walkAnkleMaxCm=max(r["ankle"] for r in walk),
                slowBallMaxCm=max((r["ball"] for r in slow), default=None),
                slowAnkleMaxCm=max((r["ankle"] for r in slow), default=None),
                minAnkleGapM=min(r["minAnkleGapM"] for r in rows),
                maxSeamRatio=max(r["seamRatio"] for r in rows),
            )
        ),
    )
    if bad:
        print("FAIL", bad)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
