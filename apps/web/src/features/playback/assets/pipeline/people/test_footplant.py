"""Tests for the foot-planting metric. Pure Python, no Blender.

Run: uv run pytest apps/web/src/features/playback/assets/pipeline/people/test_footplant.py
"""

import math
import pathlib
import sys

from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import footplant  # noqa: E402

FPS = 24
N = 32  # frames per cycle, as in UAL Walk_Loop


def synthetic_walk(speed, slide=0.0, lateral=0.0, step_len=None):
    """In-place walk: each foot is planted (z=0) for half the cycle and moves
    backwards at `speed`; swing lifts it 10 cm. `slide` adds extra forward
    motion during stance (m over the stance), `lateral` adds sideways drift."""
    T = N / FPS
    step_len = speed * T / 2 if step_len is None else step_len
    out = []
    for i in range(N):
        s = {}
        # facing +Y with Z up, the left side is -X
        for foot, phase, side in (("l", 0.0, -0.1), ("r", 0.5, 0.1)):
            u = ((i / N) + phase) % 1.0
            if u < 0.5:  # stance: moves back at ground speed
                k = u / 0.5
                y = step_len / 2 - speed * u * T + slide * k
                x = side + lateral * k
                z = 0.0
            else:  # swing: returns forward, lifted
                k = (u - 0.5) / 0.5
                y = -step_len / 2 + step_len * k
                x = side
                z = 0.03 + 0.07 * math.sin(math.pi * k)  # clearly off the ground
            # glTF/Blender forward here is +Y; ankle sits 8 cm above and behind the ball
            s[f"ball_{foot}"] = (x, y, z)
            s[f"foot_{foot}"] = (x, y - 0.12, z + 0.08)
        out.append(s)
    return out


def test_planted_walk_has_no_drift():
    m = footplant.measure(synthetic_walk(1.0), FPS, 1.75)
    assert abs(m["speed_mps"] - 1.0) < 1e-3
    assert m["max_drift_cm"] < 0.01
    assert [w for w in m["stance_windows"]] == [("l", 16), ("r", 16)]


def test_sliding_foot_is_reported():
    m = footplant.measure(synthetic_walk(1.0, slide=0.05), FPS, 1.75)
    # a 5 cm linear slide is absorbed into the fitted speed, so check the lateral case,
    # which a speed fit cannot hide
    m2 = footplant.measure(synthetic_walk(1.0, lateral=0.04), FPS, 1.75)
    # 4 cm ramp over 16 frames (k = 0..15/16): max distance from the mean is 4 * 7.5/16 cm
    assert abs(m2["max_drift_cm"] - 4 * 7.5 / 16) < 0.006  # reported to 0.01 cm
    assert m["speed_mps"] < 1.0


def test_crossing_check_sign():
    lo, hi = footplant.crossing_check(synthetic_walk(1.0))
    assert lo > 0 and hi > 0  # left ankle always stays on the left


@settings(max_examples=100)
@given(
    speed=st.floats(min_value=0.3, max_value=1.6), lateral=st.floats(min_value=0.0, max_value=0.06)
)
def test_property_drift_matches_injected_lateral_drift(speed, lateral):
    """Property 1: for any ground speed, the metric recovers the speed of a planted
    walk and reports a lateral stance ramp of d metres as its largest distance from
    the window mean, d * 7.5/16 (16 stance frames, k = 0..15/16).
    Validates: README "Foot drift metric"."""
    m = footplant.measure(synthetic_walk(speed, lateral=lateral), FPS, 1.75)
    assert abs(m["speed_mps"] - speed) < 1e-3
    assert abs(m["ball_drift_cm"] - lateral * 100 * 7.5 / 16) < 0.011  # rounding to 0.01 cm


@settings(max_examples=100)
@given(speed=st.floats(min_value=0.3, max_value=1.6))
def test_property_lock_corrections_remove_drift(speed):
    """Property 2: applying lock_corrections to a walk with lateral drift leaves
    no drift on the ball of foot, and every measured stance frame is fully locked."""
    walk = synthetic_walk(speed, lateral=0.05)
    corr, _v = footplant.lock_corrections(walk, FPS, 1.75)
    fixed = []
    for i, s in enumerate(walk):
        t = dict(s)
        for foot in ("l", "r"):
            c = corr[i][foot]
            if c is not None:
                x, y, z = s[f"ball_{foot}"]
                t[f"ball_{foot}"] = (x + c[0] * c[3], y + c[1] * c[3], z + c[2] * c[3])
        fixed.append(t)
    m = footplant.measure(fixed, FPS, 1.75)
    assert m["ball_drift_cm"] < 0.05
    for i in range(len(walk)):
        for foot in ("l", "r"):
            c = corr[i][foot]
            if c is not None and walk[i][f"ball_{foot}"][2] == 0.0:
                assert c[3] == 1.0
