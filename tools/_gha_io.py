"""Stdlib-only GitHub Actions I/O and repository validation helpers."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Final

__all__ = [
    "REPO_RE",
    "append_github_file",
    "emit_github_outputs",
    "env_or_arg",
    "resolve_github_output",
    "resolve_optional_path",
    "validate_repo",
]

REPO_RE: Final = re.compile(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$")
_O_NOFOLLOW: Final[int] = int(getattr(os, "O_NOFOLLOW", 0))
_O_BINARY: Final[int] = int(getattr(os, "O_BINARY", 0))


def env_or_arg(value: str | None, env_var: str, default: str = "") -> str:
    """Return ``value`` when provided explicitly, otherwise ``os.environ[env_var]`` or ``default``."""
    return os.environ.get(env_var, default) if value is None else value


def resolve_optional_path(explicit: str | None, env_var: str) -> Path | None:
    """Resolve an optional path from an explicit CLI string or environment variable."""
    raw = os.environ.get(env_var, "") if explicit is None else explicit
    cleaned = raw.strip()
    return Path(cleaned) if cleaned else None


def resolve_github_output(explicit: str | None = None) -> Path | None:
    """Resolve the ``GITHUB_OUTPUT`` path from an explicit argument or environment variable."""
    return resolve_optional_path(explicit, "GITHUB_OUTPUT")


def validate_repo(repo: str, *, error_cls: type[Exception] = ValueError) -> str:
    """Validate and return a GitHub ``owner/name`` repository slug."""
    cleaned = repo.strip()
    if not REPO_RE.fullmatch(cleaned) or ".." in cleaned:
        raise error_cls(f"Invalid GitHub repository {repo!r}; expected 'owner/name'.")
    return cleaned


def append_github_file(path: Path, content: str) -> None:
    """Append UTF-8 text to ``path`` without following symlinks, preserving line boundaries."""
    if path.is_symlink():
        raise OSError(f"Refusing to write through symlink: {path}")
    flags = os.O_RDWR | os.O_CREAT | os.O_APPEND | _O_NOFOLLOW | _O_BINARY
    fd = os.open(path, flags, 0o600)
    payload = content.encode("utf-8", errors="replace")
    with os.fdopen(fd, "r+b") as fh:
        fh.seek(0, os.SEEK_END)
        if fh.tell() > 0:
            fh.seek(-1, os.SEEK_END)
            if fh.read(1) != b"\n":
                payload = b"\n" + payload
        fh.write(payload)


def emit_github_outputs(
    entries: Mapping[str, str],
    github_output: Path | None,
    *,
    error_cls: type[Exception] = RuntimeError,
) -> None:
    """Write ``key=value`` lines to ``GITHUB_OUTPUT`` when configured and echo to stdout."""
    lines: list[str] = []
    for key, value in entries.items():
        if "\n" in key or "\r" in key or "\n" in value or "\r" in value:
            raise error_cls(f"Invalid newline in GitHub output entry {key!r}.")
        lines.append(f"{key}={value}")

    if github_output is not None:
        try:
            append_github_file(github_output, "\n".join(lines) + "\n")
        except OSError as exc:
            raise error_cls(f"Failed to write GITHUB_OUTPUT ({github_output}): {exc}") from exc

    for line in lines:
        print(line)
