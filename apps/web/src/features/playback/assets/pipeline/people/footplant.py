"""Foot-planting measurement for in-place walk cycles (Blender Python, no external deps).

For an in-place cycle, a planted foot moves backwards relative to the body at the
walking speed v. We detect stance frames from foot height, fit one shared v by
least squares (one free offset per stance phase), and report the residual
horizontal drift in centimetres. Drift is measured in the horizontal plane
(forward and lateral), so it also catches feet that wander sideways.
"""

import math


def _stance_runs(flags):
    """Return runs [(start, end_inclusive)] of True in a circular boolean list."""
    n = len(flags)
    if all(flags):
        return [(0, n - 1)]
    if not any(flags):
        return []
    # rotate so index 0 is a False
    k = flags.index(False)
    runs, start = [], None
    for j in range(n):
        i = (k + j) % n
        if flags[i] and start is None:
            start = j
        if (not flags[i]) and start is not None:
            runs.append((k + start, k + j - 1))
            start = None
    if start is not None:
        runs.append((k + start, k + n - 1))
    return runs


def _windows(samples, key_prefix, thr):
    n = len(samples)
    out = []
    for foot in ("l", "r"):
        key = f"{key_prefix}_{foot}"
        zs = [s[key][2] for s in samples]
        zmin = min(zs)
        flags = [z <= zmin + thr for z in zs]
        for a, b in _stance_runs(flags):
            idx = [i % n for i in range(a, b + 1)]
            if len(idx) >= 3:
                out.append((foot, key, idx))
    return out


def _trace(samples, idx, fps, fwd_axis):
    fx, fy = fwd_axis
    lx, ly = -fy, fx
    ts, fs_, ls = [], [], []
    for j, i in enumerate(idx):
        p = samples[i]
        ts.append(j / fps)
        fs_.append(p[0] * fx + p[1] * fy)
        ls.append(p[0] * lx + p[1] * ly)
    return ts, fs_, ls


def _speed(traces):
    num = den = 0.0
    for ts, fs_, _ in traces:
        tm = sum(ts) / len(ts)
        fm = sum(fs_) / len(fs_)
        num += sum((t - tm) * (f - fm) for t, f in zip(ts, fs_, strict=True))
        den += sum((t - tm) ** 2 for t in ts)
    return -num / den if den else 0.0


def lock_corrections(samples, fps, scale_height_m, fwd_axis=(0.0, 1.0), ramp=2):
    """Corrections that pin every stance ball of foot to the ideal planted point:
    on the constant-ground-speed line, at the window's mean lateral position, and
    at the window's lowest height.

    Inside a stance window the weight is 1. The release happens outside the
    window: the edge correction is held and faded to 0 over `ramp` frames before
    touchdown and after lift-off (smoothstep), so no measured stance frame is
    partially locked.

    Returns ({frame: {'l': (dx, dy, dz, w) or None, 'r': ...}}, ground_speed)."""
    n = len(samples)
    fx, fy = fwd_axis
    lx, ly = -fy, fx
    thr = 0.016 * (scale_height_m / 1.75)
    wins = _windows([{"ball_l": s["ball_l"], "ball_r": s["ball_r"]} for s in samples], "ball", thr)
    wtr = []
    for _foot, key, idx in wins:
        pts = [samples[i][key] for i in idx]
        ts = [j / fps for j in range(len(idx))]
        fs_ = [p[0] * fx + p[1] * fy for p in pts]
        ls = [p[0] * lx + p[1] * ly for p in pts]
        wtr.append((ts, fs_, ls, [p[2] for p in pts]))
    v = _speed([(ts, fs_, ls) for ts, fs_, ls, _ in wtr])
    corr = {i: {"l": None, "r": None} for i in range(n)}
    for (foot, _key, idx), (ts, fs_, ls, zs) in zip(wins, wtr, strict=True):
        c = sum(f + v * t for t, f in zip(ts, fs_, strict=True)) / len(ts)
        lm = sum(ls) / len(ls)
        zmin = min(zs)
        edge = []
        for j, i in enumerate(idx):
            df, dl, dz = (c - v * ts[j]) - fs_[j], lm - ls[j], zmin - zs[j]
            corr[i][foot] = (df * fx + dl * lx, df * fy + dl * ly, dz, 1.0)
            edge.append(corr[i][foot])
        for k in range(1, ramp + 1):
            w = 1.0 - k / (ramp + 1)
            w = w * w * (3 - 2 * w)
            for i, e in ((idx[0] - k, edge[0]), (idx[-1] + k, edge[-1])):
                i %= n
                if corr[i][foot] is None:
                    # horizontal hold only: ramp frames keep their own height, which is
                    # above the contact threshold, so they never join a stance window
                    corr[i][foot] = (e[0], e[1], 0.0, w)
    return corr, v


def measure(samples, fps, scale_height_m, fwd_axis=(0.0, 1.0)):
    """samples: per frame (loop endpoint removed) dict with ball_l, ball_r,
    foot_l, foot_r -> (x, y, z) world metres.

    Ground speed v is fitted on the ball-of-foot stance windows (one free offset
    per window). Drift = largest horizontal (forward + lateral) distance of a
    stance point from the ideal planted line, reported for the ball of foot and
    for the ankle (flat-foot windows only: ball and ankle both within the height
    tolerance of their lowest points)."""
    thr = 0.016 * (scale_height_m / 1.75)
    res = {"height_threshold_cm": round(thr * 100, 2)}
    wins_ball = _windows(samples, "ball", thr)
    wtr = []
    for _foot, key, idx in wins_ball:
        wtr.append(_trace([s[key] for s in samples], idx, fps, fwd_axis))
    v = _speed(wtr)
    res["speed_mps"] = round(v, 3)
    res["stance_windows"] = [(w[0], len(w[2])) for w in wins_ball]

    def drift(wins, key_trace):
        worst, per = 0.0, {}
        for (foot, _key, _idx), (ts, fs_, ls) in zip(wins, key_trace, strict=True):
            fm = sum(f + v * t for t, f in zip(ts, fs_, strict=True)) / len(ts)
            lm = sum(ls) / len(ls)
            d = max(
                math.hypot(f + v * t - fm, lat - lm) for t, f, lat in zip(ts, fs_, ls, strict=True)
            )
            per.setdefault(foot, []).append(round(d * 100, 2))
            worst = max(worst, d)
        return worst, per

    wb, per_b = drift(wins_ball, wtr)
    # flat-foot windows: ankle AND ball both within tolerance of their lowest points
    zb = {f: min(s[f"ball_{f}"][2] for s in samples) for f in ("l", "r")}
    za = {f: min(s[f"foot_{f}"][2] for s in samples) for f in ("l", "r")}
    wins_ank = []
    n_ = len(samples)
    for foot in ("l", "r"):
        flags = [
            samples[i][f"ball_{foot}"][2] <= zb[foot] + thr
            and samples[i][f"foot_{foot}"][2] <= za[foot] + thr
            for i in range(n_)
        ]
        for a, b in _stance_runs(flags):
            idx = [i % n_ for i in range(a, b + 1)]
            if len(idx) >= 3:
                wins_ank.append((foot, f"foot_{foot}", idx))
    atr = []
    for _foot, key, idx in wins_ank:
        atr.append(_trace([s[key] for s in samples], idx, fps, fwd_axis))
    wa, per_a = drift(wins_ank, atr) if wins_ank else (0.0, {})
    res["ball_drift_cm"] = round(wb * 100, 2)
    res["ankle_drift_cm"] = round(wa * 100, 2)
    res["max_drift_cm"] = round(max(wb, wa) * 100, 2)
    res["per_foot_window_drift_cm"] = {"ball": per_b, "ankle": per_a}
    return res


def crossing_check(samples, fwd_axis=(0.0, 1.0), min_gap_m=0.02):
    """Signed lateral gap between the ankles, measured along the character's left
    axis (forward x up, Z up). Positive = left ankle is on the left. Legs cross
    when the gap goes negative. Returns (min, max) over the cycle in metres."""
    fx, fy = fwd_axis
    lx, ly = -fy, fx
    gaps = []
    for s in samples:
        fl, fr = s["foot_l"], s["foot_r"]
        gaps.append((fl[0] - fr[0]) * lx + (fl[1] - fr[1]) * ly)
    return round(min(gaps), 4), round(max(gaps), 4)
