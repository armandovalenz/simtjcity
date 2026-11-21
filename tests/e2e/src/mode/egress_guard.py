"""Python egress guard: records and refuses name lookups of cloud hosts.

Import it first in a Python child (`python -c 'import egress_guard'` via PYTHONPATH). Keeps the
suffix list equal to src/mode/egress-guard.ts (a unit test checks it).
"""

from __future__ import annotations

import json
import os
import re
import socket

SUFFIXES = (".amazonaws.com", ".amazoncognito.com")
_ORIG = socket.getaddrinfo


def is_cloud_host(host: object) -> bool:
    if not isinstance(host, str):
        return False
    h = re.sub(r":\d+$", "", host.strip().lower()).rstrip(".")
    return any(h.endswith(s) for s in SUFFIXES)


def _report(host: str) -> None:
    path = os.environ.get("SIMTJ_EGRESS_SOCKET")
    if not path:
        return
    try:
        s = socket.socket(socket.AF_UNIX)
        s.connect(path)
        s.sendall((json.dumps({"host": host, "source": "python-host"}) + "\n").encode())
        s.close()
    except OSError:
        pass


def _guarded(host, *args, **kwargs):  # type: ignore[no-untyped-def]
    if is_cloud_host(host):
        _report(host)
        raise socket.gaierror(socket.EAI_NONAME, f"blocked by E2E egress guard: {host}")
    return _ORIG(host, *args, **kwargs)


socket.getaddrinfo = _guarded  # type: ignore[assignment]
