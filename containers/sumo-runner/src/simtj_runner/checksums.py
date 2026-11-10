"""SHA-256 checksums in the contract form ``sha256:<64 hex>``."""

from __future__ import annotations

import hashlib


def sha256_checksum(data: bytes) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"
