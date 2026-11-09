"""Unit tests for sumo_tools.py (requirements 2.2, 5.4, 5.5).

Stand-in scripts exercise the runner's process handling. Only ``sumo_version`` against the real
tools is marked ``sumo``; nothing here fakes a SUMO result.
"""

import os
import sys
import time
from pathlib import Path

import pytest

from simtj_demand import __version__
from simtj_demand.errors import BuilderError
from simtj_demand.sumo_tools import (
    TOOL_OPTIONS_SNAPSHOT,
    SubprocessToolRunner,
    duarouter_args,
    od2trips_args,
    sumo_version,
)

# The committed option templates per Generator_Version (SD-11). Changing a template without a
# version bump fails ``test_templates_match_committed_snapshot``; a bump adds a new entry here.
COMMITTED_SNAPSHOTS = {
    "0.1.0": {
        "od2trips": (
            "--taz-files", "districts.taz.xml",
            "--od-matrix-files", "<od-file>",
            "--output-file", "raw-trips-<class>.xml",
            "--vtype", "<class>",
            "--prefix", "<class>_",
            "--seed", "0",
            "--scale", "1",
            "--spread.uniform", "true",
            "--departlane", "best",
            "--departspeed", "max",
            "--precision", "2",
            "--write-license", "false",
            "--write-metadata", "false",
            "--human-readable-time", "false",
            "--no-step-log", "true",
            "--xml-validation", "never",
            "--error-log", "od2trips-<class>.log",
        ),
        "duarouter": (
            "--net-file", "network.net.xml",
            "--route-files", "trips.trips.xml",
            "--additional-files", "vtypes.add.xml",
            "--output-file", "raw-routes.xml",
            "--vtype-output", "discard-vtypes.xml",
            "--alternatives-output", "discard-alt.xml",
            "--seed", "0",
            "--ignore-errors", "true",
            "--routing-algorithm", "dijkstra",
            "--routing-threads", "0",
            "--weights.random-factor", "1",
            "--precision", "2",
            "--write-license", "false",
            "--write-metadata", "false",
            "--no-step-log", "true",
            "--xml-validation", "never",
            "--error-log", "duarouter.log",
        ),
    }
}  # fmt: skip


def _script(tmp_path: Path, body: str) -> list[str]:
    path = tmp_path / f"standin-{abs(hash(body))}.py"
    path.write_text(body, encoding="utf-8")
    return [sys.executable, str(path)]


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def test_timeout_kills_the_process_group(tmp_path: Path) -> None:
    child_pid_file = tmp_path / "child.pid"
    body = (
        "import subprocess, sys, time\n"
        "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\n"
        f"open({str(child_pid_file)!r}, 'w').write(str(child.pid))\n"
        "time.sleep(120)\n"
    )
    runner = SubprocessToolRunner(commands={"duarouter": _script(tmp_path, body)})
    started = time.monotonic()
    with pytest.raises(BuilderError) as caught:
        runner.run("duarouter", [], cwd=tmp_path, deadline=started + 1.5)
    assert caught.value.code == "DEMAND_BUILD_TIMEOUT"
    assert caught.value.retryable is True
    assert time.monotonic() - started < 20
    child_pid = int(child_pid_file.read_text())
    for _ in range(50):  # the killed group's orphan is reaped asynchronously
        if not _alive(child_pid):
            break
        time.sleep(0.1)
    assert not _alive(child_pid)


def test_deadline_already_passed_starts_nothing(tmp_path: Path) -> None:
    marker = tmp_path / "ran"
    runner = SubprocessToolRunner(
        commands={"od2trips": _script(tmp_path, f"open({str(marker)!r}, 'w').close()\n")}
    )
    with pytest.raises(BuilderError) as caught:
        runner.run("od2trips", [], cwd=tmp_path, deadline=time.monotonic() - 1)
    assert caught.value.code == "DEMAND_BUILD_TIMEOUT"
    assert not marker.exists()


def test_non_zero_exit_names_the_tool_and_leaks_no_output(tmp_path: Path) -> None:
    planted = "PLANTED-SECRET-TOKEN-123"
    body = f"import sys\nprint({planted!r})\nprint({planted!r}, file=sys.stderr)\nsys.exit(3)\n"
    runner = SubprocessToolRunner(commands={"od2trips": _script(tmp_path, body)})
    with pytest.raises(BuilderError) as caught:
        runner.run("od2trips", [], cwd=tmp_path, deadline=time.monotonic() + 30)
    err = caught.value
    assert err.code == "DEMAND_TOOL_FAILED"
    assert err.details == {"tool": "od2trips"}
    assert "od2trips" in err.message
    assert planted not in err.message
    assert planted not in repr(err.details)
    assert planted in (tmp_path / "od2trips.stdout").read_text()  # output stays in files only


def test_successful_run_returns_none(tmp_path: Path) -> None:
    runner = SubprocessToolRunner(commands={"duarouter": _script(tmp_path, "pass\n")})
    assert runner.run("duarouter", [], cwd=tmp_path, deadline=time.monotonic() + 30) is None


def test_missing_executable_is_a_tool_failure(tmp_path: Path) -> None:
    runner = SubprocessToolRunner(commands={"od2trips": [str(tmp_path / "does-not-exist")]})
    with pytest.raises(BuilderError) as caught:
        runner.run("od2trips", [], cwd=tmp_path, deadline=time.monotonic() + 30)
    assert caught.value.code == "DEMAND_TOOL_FAILED"


@pytest.mark.sumo
def test_sumo_version_of_the_real_tools() -> None:
    version = sumo_version(dict(os.environ))
    assert version == "1.28.0"  # pinned eclipse-sumo wheel (1.1)


def test_sumo_version_rejects_disagreement(tmp_path: Path) -> None:
    commands = {
        "od2trips": _script(tmp_path, "print('Eclipse SUMO od2trips 1.28.0')\n"),
        "duarouter": _script(tmp_path, "print('Eclipse SUMO duarouter 1.27.0')\n"),
    }
    with pytest.raises(BuilderError) as caught:
        sumo_version(dict(os.environ), commands=commands)
    assert caught.value.code == "DEMAND_TOOL_FAILED"


def test_sumo_version_rejects_unparsable_output(tmp_path: Path) -> None:
    commands = {
        "od2trips": _script(tmp_path, "print('no version here')\n"),
        "duarouter": _script(tmp_path, "print('Eclipse SUMO duarouter 1.28.0')\n"),
    }
    with pytest.raises(BuilderError) as caught:
        sumo_version(dict(os.environ), commands=commands)
    assert caught.value.code == "DEMAND_TOOL_FAILED"
    assert caught.value.details == {"tool": "od2trips"}


def test_templates_match_committed_snapshot() -> None:
    committed = COMMITTED_SNAPSHOTS.get(__version__)
    assert committed is not None, (
        f"Generator_Version {__version__} has no committed option snapshot; add one"
    )
    assert {k: tuple(v) for k, v in TOOL_OPTIONS_SNAPSHOT.items()} == committed


def test_seed_is_passed_and_random_is_never_used() -> None:
    assert (
        od2trips_args("truck", ["a.txt", "b.txt"], 42)[
            od2trips_args("truck", ["a.txt"], 42).index("--seed") + 1
        ]
        == "42"
    )
    for args in (od2trips_args("truck", ["a.txt", "b.txt"], 42), duarouter_args(42)):
        assert "--seed" in args
        assert args[args.index("--seed") + 1] == "42"
        assert "--random" not in args
    od = od2trips_args("truck", ["a.txt", "b.txt"], 1)
    assert od[od.index("--od-matrix-files") + 1] == "a.txt,b.txt"
    assert "--with-taz" not in duarouter_args(1)
    assert "--junction-taz" not in duarouter_args(1)
