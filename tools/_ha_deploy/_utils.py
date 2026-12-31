"""Shared stdlib-only validation, formatting, and terminal-escape sanitization helpers."""

from __future__ import annotations

import math
import re
from typing import Final

from .models import DeployConfigError

__all__ = [
    "format_byte_limit",
    "format_seconds",
    "sanitize_error_text",
    "strip_escape_sequences",
    "strip_terminal_escapes",
    "validate_positive_timeout",
]

# Strip 7-bit/8-bit OSC/DCS/SOS/PM/APC, CSI, and 2-byte ESC terminal control sequences.
_ANSI_STRING_RE: Final[re.Pattern[str]] = re.compile(
    r"(?:\x1b[PX^_\]]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c\r\n]*(?:\x07|\x1b\\|\x9c)?"
)
_ANSI_CSI_RE: Final[re.Pattern[str]] = re.compile(r"(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]")
_ANSI_ESC_RE: Final[re.Pattern[str]] = re.compile(r"\x1b[\x20-\x2f]*[\x30-\x7e]")
_CONTROL_RUN_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x1f\x7f-\x9f]+")
_NON_PRINTABLE_CHAR_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")


def strip_escape_sequences(text: str) -> str:
    """Remove 7-bit/8-bit OSC/DCS/SOS/PM/APC, CSI, and 2-byte ESC terminal sequences."""
    without_strings = _ANSI_STRING_RE.sub("", text)
    without_csi = _ANSI_CSI_RE.sub("", without_strings)
    return _ANSI_ESC_RE.sub("", without_csi)


def strip_terminal_escapes(text: str) -> str:
    """Remove ANSI/VT escape sequences and non-whitespace control chars (preserving newlines/tabs)."""
    return _NON_PRINTABLE_CHAR_RE.sub("", strip_escape_sequences(text))


def sanitize_error_text(text: str) -> str:
    """Collapse ANSI/VT escapes and control characters into a safe single-line summary."""
    return _CONTROL_RUN_RE.sub(" ", strip_escape_sequences(text)).strip()


def format_seconds(seconds: float) -> str:
    """Format a duration in seconds concisely (e.g. ``5s`` or ``0.5s``)."""
    return f"{int(seconds)}s" if seconds.is_integer() else f"{seconds:g}s"


def validate_positive_timeout(value: float, *, name: str) -> float:
    """Validate that ``value`` is a finite positive timeout in seconds."""
    if isinstance(value, bool) or not math.isfinite(value) or value <= 0:
        raise DeployConfigError(f"{name} must be a finite positive number of seconds.")
    return float(value)


def format_byte_limit(max_bytes: int) -> str:
    """Format a byte limit as whole MiB when >= 1 MiB, otherwise in bytes."""
    if max_bytes >= 1024 * 1024:
        return f"{max_bytes // (1024 * 1024)} MiB"
    return f"{max_bytes} bytes"
