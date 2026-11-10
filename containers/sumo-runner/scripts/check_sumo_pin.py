"""Build-time gate: the SUMO_VERSION build argument must equal the eclipse-sumo pin in uv.lock.

Usage: check_sumo_pin.py --expected <version> <path/to/uv.lock>
Exit 0 when equal; exit 1 on mismatch, a missing or duplicated pin, or an unreadable lock.
"""

from __future__ import annotations

import argparse
import sys
import tomllib
from pathlib import Path

PACKAGE = "eclipse-sumo"


def locked_versions(lock_text: str) -> list[str]:
    """Every locked version of ``eclipse-sumo`` (a sane lock has exactly one)."""
    lock = tomllib.loads(lock_text)
    return [
        str(package["version"])
        for package in lock.get("package", [])
        if package.get("name") == PACKAGE and "version" in package
    ]


def check(expected: str, lock_text: str) -> str | None:
    """None when the pin matches, otherwise a one-line reason."""
    if not expected:
        return "SUMO_VERSION build argument is empty"
    versions = locked_versions(lock_text)
    if len(versions) != 1:
        return f"expected exactly one {PACKAGE} entry in uv.lock, found {len(versions)}"
    if versions[0] != expected:
        return f"SUMO_VERSION={expected} differs from the {PACKAGE} pin {versions[0]} in uv.lock"
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected", required=True)
    parser.add_argument("lock", type=Path)
    args = parser.parse_args(argv)
    try:
        text = args.lock.read_text(encoding="utf-8")
        problem = check(args.expected, text)
    except (OSError, tomllib.TOMLDecodeError) as error:
        problem = f"cannot read {args.lock}: {type(error).__name__}"
    if problem is not None:
        print(f"check_sumo_pin: {problem}", file=sys.stderr)
        return 1
    print(f"check_sumo_pin: {PACKAGE} {args.expected} matches uv.lock")
    return 0


if __name__ == "__main__":
    sys.exit(main())
