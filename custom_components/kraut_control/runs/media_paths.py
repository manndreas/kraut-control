"""Shared POSIX path validation and symlink-guard helpers for snapshot media."""

from __future__ import annotations

from pathlib import Path, PurePosixPath
from typing import Final

from ..const import SNAPSHOTS_SUBDIR_NAME

__all__ = [
    "ALLOWED_SNAPSHOT_SUFFIXES",
    "has_symlink_component",
    "normalize_relative_path",
]

ALLOWED_SNAPSHOT_SUFFIXES: Final[frozenset[str]] = frozenset({".jpg", ".jpeg", ".gif"})


def normalize_relative_path(raw: str) -> str | None:
    """Normalize a relative snapshot POSIX path and reject traversal or absolute paths."""
    if (
        not raw
        or "\\" in raw
        or ":" in raw
        or "%" in raw
        or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw)
    ):
        return None
    stripped = raw.strip()
    segments = stripped.split("/")
    # Validate raw '/' segments before PurePosixPath collapses '.', '//', or trailing '/'.
    if (
        len(segments) < 2
        or segments[0] != SNAPSHOTS_SUBDIR_NAME
        or any(
            not part or part.startswith(".") or part.endswith(".") or part != part.strip()
            for part in segments
        )
    ):
        return None
    pure = PurePosixPath(*segments)
    if pure.suffix.lower() not in ALLOWED_SNAPSHOT_SUFFIXES:
        return None
    return pure.as_posix()


def has_symlink_component(root: Path, rel: PurePosixPath) -> bool:
    """Return True if any path segment under ``root`` along ``rel`` is a symlink."""
    current = root
    for part in rel.parts:
        current = current / part
        if current.is_symlink():
            return True
    return False
