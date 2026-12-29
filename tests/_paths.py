"""Repository paths shared across test packages."""

from __future__ import annotations

from pathlib import Path
from typing import Final

__all__ = [
    "CUSTOM_COMPONENT_DIR",
    "DOCS_DIR",
    "FRONTEND_DIR",
    "REPO_ROOT",
    "TOOLS_DIR",
]

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent
CUSTOM_COMPONENT_DIR: Final[Path] = REPO_ROOT / "custom_components" / "kraut_control"
FRONTEND_DIR: Final[Path] = REPO_ROOT / "frontend"
DOCS_DIR: Final[Path] = REPO_ROOT / "docs"
TOOLS_DIR: Final[Path] = REPO_ROOT / "tools"
