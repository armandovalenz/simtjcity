"""Deterministic bytes for uploaded outputs (design "Trajectories" and "Result manifest").

SUMO starts every XML output with a comment naming the generation time and the absolute
paths of its configuration, and no option switches it off (checked against 1.28.0). Two runs
of the same inputs therefore differ in their first bytes. ``strip_generated_comment`` removes
that one comment, and ``deterministic_gzip`` compresses without a file name or a timestamp, so
equal content always gives equal bytes and equal checksums (requirement 10.6).

Two outputs hold wall-clock measurements that no option removes (checked against 1.28.0): the
per-step ``duration`` attribute of ``summary.xml`` and the ``<performance>`` clock fields of
``stats.xml``. Their bytes differ between runs of identical inputs. The deterministic results
are ``tripinfo.xml``, ``fcd.xml`` and, derived from them, ``metrics.json`` and the trajectory
chunks.
"""

from __future__ import annotations

import gzip
import io
import re
from typing import Final

_XML_DECLARATION: Final[re.Pattern[bytes]] = re.compile(rb"\A<\?xml[^>]*\?>\s*")
_FIRST_COMMENT: Final[re.Pattern[bytes]] = re.compile(rb"\A<!--.*?-->\s*", re.DOTALL)
GZIP_LEVEL: Final[int] = 6


def strip_generated_comment(data: bytes) -> bytes:
    """Remove the comment SUMO writes right after the XML declaration. Nothing else changes;
    a file without that comment comes back unchanged."""
    declaration = _XML_DECLARATION.match(data)
    head = declaration.group(0) if declaration else b""
    rest = data[len(head) :]
    comment = _FIRST_COMMENT.match(rest)
    if comment is None:
        return data
    return head + rest[comment.end() :]


def deterministic_gzip(data: bytes) -> bytes:
    """gzip with ``mtime=0``, level 6 and no file name in the header."""
    buffer = io.BytesIO()
    with gzip.GzipFile(
        filename="", mode="wb", fileobj=buffer, compresslevel=GZIP_LEVEL, mtime=0
    ) as gz:
        gz.write(data)
    return buffer.getvalue()
