"""Path of the committed Fixture_Suite (design "Exported fixture paths").

Resolves inside the monorepo, where this member is an editable install. For tests only:
wheels built for Lambda or containers do not ship fixtures, and nothing at runtime reads
them.
"""

from pathlib import Path
from typing import Final

FIXTURES_DIR: Final[Path] = Path(__file__).resolve().parents[3] / "fixtures"

__all__ = ("FIXTURES_DIR",)
