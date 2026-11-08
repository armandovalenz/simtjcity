"""Central Hypothesis configuration. Property tests must not override it (Requirement 7.10)."""

import os

from hypothesis import settings

PBT_MAX_EXAMPLES = 100

# Explicit parents: Hypothesis auto-loads its own "ci" profile whenever a CI variable is merely
# present (even empty), so inheriting from settings.default would leak derandomize/database=None
# into "local". Capture the built-in profiles before "ci" is re-registered below.
_HYPOTHESIS_DEFAULT = settings.get_profile("default")
_HYPOTHESIS_CI = settings.get_profile("ci")

settings.register_profile(
    "local",
    parent=_HYPOTHESIS_DEFAULT,
    max_examples=PBT_MAX_EXAMPLES,
    print_blob=True,
    deadline=None,  # wall-clock deadlines are flaky (testing.md); real netconvert runs ~190 ms
)
settings.register_profile(
    "ci",
    parent=_HYPOTHESIS_CI,
    max_examples=PBT_MAX_EXAMPLES,
    print_blob=True,
    deadline=None,
    derandomize=True,  # 7.15: same inputs on every CI run
    database=None,  # 7.16: CI writes no example database
)


def _ci_enabled() -> bool:
    return os.environ.get("CI", "") != ""


settings.load_profile("ci" if _ci_enabled() else "local")
