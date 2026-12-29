"""Shared stdlib helpers for deterministic code generators under ``tools/``."""

from __future__ import annotations

import argparse
import ast
import difflib
import json
import os
import stat
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Final

from tools._atomic_io import write_text_atomic

__all__ = (
    "build_check_parser",
    "check_or_write_text",
    "display_path",
    "dump_ts_json",
    "format_diff_preview",
    "is_not_required",
    "read_regular_utf8_text",
    "require_regular_file",
    "run_codegen_cli",
)

_ENCODING: Final[str] = "utf-8"
_NEWLINE: Final[str] = "\n"
_EXIT_OK: Final[int] = 0
_EXIT_ERROR: Final[int] = 1
_DEFAULT_DIFF_LINES: Final[int] = 40

_NOT_REQUIRED_QUALIFIER: Final[str] = "NotRequired"
_READ_ONLY_QUALIFIER: Final[str] = "ReadOnly"
_ANNOTATED_QUALIFIER: Final[str] = "Annotated"
_MIN_ANNOTATED_ARGS: Final[int] = 2


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`run_codegen_cli`."""

    check: bool = False


def _subscript_qualifier_name(expr: ast.expr) -> str | None:
    """Return the terminal identifier for ``Name`` or dotted ``pkg.mod.Name``."""
    if isinstance(expr, ast.Name):
        return expr.id
    if isinstance(expr, ast.Attribute):
        base = expr.value
        while isinstance(base, ast.Attribute):
            base = base.value
        if isinstance(base, ast.Name):
            return expr.attr
    return None


def is_not_required(node: ast.expr) -> bool:
    """Return True if an annotation AST node marks a ``TypedDict`` field ``NotRequired``.

    Recognizes unqualified and module-qualified ``NotRequired[T]`` as well as nested
    ``ReadOnly[...]`` and ``Annotated[T, ...]`` wrappers (PEP 655 / PEP 705 / PEP 593).
    """
    current: ast.expr = node
    while isinstance(current, ast.Subscript):
        name = _subscript_qualifier_name(current.value)
        if name == _NOT_REQUIRED_QUALIFIER:
            # PEP 655: NotRequired accepts exactly one type argument (never a tuple slice).
            return not isinstance(current.slice, ast.Tuple)
        if name == _READ_ONLY_QUALIFIER:
            if isinstance(current.slice, ast.Tuple):
                return False
            current = current.slice
            continue
        if name == _ANNOTATED_QUALIFIER:
            # PEP 593: Annotated requires (T, metadata, ...); only the first element is the type.
            if (
                not isinstance(current.slice, ast.Tuple)
                or len(current.slice.elts) < _MIN_ANNOTATED_ARGS
            ):
                return False
            current = current.slice.elts[0]
            continue
        return False
    return False


def build_check_parser(*, description: str, check_help: str) -> argparse.ArgumentParser:
    """Build a strict CLI argument parser supporting only ``--check`` and ``--help``."""
    # Disable prefix abbreviation so partial flags like ``--ch`` are rejected explicitly.
    parser = argparse.ArgumentParser(description=description, allow_abbrev=False)
    parser.add_argument("--check", action="store_true", help=check_help)
    return parser


def display_path(path: Path, repo_root: Path, *, basename_fallback: bool = False) -> str:
    """Return a POSIX path relative to ``repo_root`` when inside it, else fallback."""
    try:
        return path.relative_to(repo_root).as_posix()
    except ValueError:
        return path.name if basename_fallback else path.as_posix()


def require_regular_file(st: os.stat_result, label: str) -> None:
    """Reject symlinks and non-regular files (directories, FIFOs, sockets)."""
    if stat.S_ISLNK(st.st_mode):
        raise OSError(f"{label}: is a symlink; expected a regular file")
    if not stat.S_ISREG(st.st_mode):
        raise OSError(f"{label}: is not a regular file")


def read_regular_utf8_text(path: Path, *, label: str) -> str:
    """Read a regular UTF-8 file without universal-newline translation, rejecting symlinks."""
    st = path.lstat()
    require_regular_file(st, label)
    # newline="" preserves raw CR/CRLF bytes so line-ending drift is never masked.
    with path.open("r", encoding=_ENCODING, newline="") as handle:
        return handle.read()


def dump_ts_json(payload: object) -> str:
    """Serialize JSON safely for embedding in a TypeScript ``as const`` literal."""
    # Escape U+2028/U+2029 so embedded TS literals remain safe across all JS/TS parsers.
    return (
        json.dumps(payload, ensure_ascii=False, indent=2)
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def format_diff_preview(
    current: str,
    expected: str,
    *,
    label: str,
    max_lines: int = _DEFAULT_DIFF_LINES,
) -> str:
    """Return a bounded deterministic unified diff between ``current`` and ``expected``."""
    diff_lines = list(
        difflib.unified_diff(
            current.splitlines(),
            expected.splitlines(),
            fromfile=f"a/{label}",
            tofile=f"b/{label}",
            lineterm="",
        )
    )
    if not diff_lines:
        return ""
    if max_lines > 0 and len(diff_lines) > max_lines:
        omitted = len(diff_lines) - max_lines
        diff_lines = [*diff_lines[:max_lines], f"... ({omitted} more diff lines omitted)"]
    return "\n".join(diff_lines)


def check_or_write_text(
    path: Path,
    expected: str,
    *,
    check_only: bool,
    label: str,
    allow_invalid_utf8_drift: bool = False,
) -> bool:
    """Verify or atomically update a UTF-8 LF file; return True if already in sync."""
    try:
        st: os.stat_result | None = path.lstat()
    except FileNotFoundError:
        st = None

    if st is not None:
        require_regular_file(st, label)
        try:
            with path.open("r", encoding=_ENCODING, newline="") as handle:
                current: str | None = handle.read()
        except UnicodeDecodeError:
            if not allow_invalid_utf8_drift:
                raise
            current = None
        if current == expected:
            return True

    if not check_only:
        write_text_atomic(path, expected, encoding=_ENCODING, newline=_NEWLINE)
    return False


def _check_existing_mode(
    st: os.stat_result,
    *,
    rel_out: str,
    sync_command: str | None,
) -> str | None:
    """Return an error message when ``st`` is a symlink or non-regular file, else ``None``."""
    hint = f" — remove it and run `{sync_command}`." if sync_command is not None else "."
    if stat.S_ISLNK(st.st_mode):
        return f"ERROR: {rel_out} is a symlink; expected a regular file{hint}"
    if not stat.S_ISREG(st.st_mode):
        return f"ERROR: {rel_out} is not a regular file{hint}"
    return None


def _check_output(
    *,
    output_path: Path,
    rel_out: str,
    source_label: str,
    sync_command: str,
    rendered: str,
    show_diff: bool,
) -> int:
    """Verify ``output_path`` is a regular UTF-8 LF file matching ``rendered`` byte-for-byte."""
    # Emit status and ERROR lines to stdout to stay compatible with existing CLI/CI callers.
    try:
        st = output_path.lstat()
    except FileNotFoundError:
        print(
            f"ERROR: {rel_out} is missing (out of sync with {source_label}) — run `{sync_command}`."
        )
        return _EXIT_ERROR
    except OSError as exc:
        print(f"ERROR: Cannot inspect {rel_out}: {exc}")
        return _EXIT_ERROR

    if (
        mode_err := _check_existing_mode(st, rel_out=rel_out, sync_command=sync_command)
    ) is not None:
        print(mode_err)
        return _EXIT_ERROR

    try:
        # newline="" disables universal-newline translation so CRLF drift fails --check.
        with output_path.open("r", encoding=_ENCODING, newline="") as fh:
            current = fh.read()
    except (OSError, UnicodeDecodeError) as exc:
        print(f"ERROR: Failed to read {rel_out}: {exc}")
        return _EXIT_ERROR

    if current != rendered:
        print(f"ERROR: {rel_out} is out of sync with {source_label} — run `{sync_command}`.")
        if show_diff:
            preview = format_diff_preview(current, rendered, label=rel_out)
            if preview:
                print(preview)
        return _EXIT_ERROR

    print(f"OK: {rel_out} is in sync ({len(rendered.splitlines())} lines).")
    return _EXIT_OK


def _write_output(*, output_path: Path, rel_out: str, rendered: str) -> int:
    """Atomically write ``rendered`` unless ``output_path`` is a symlink or non-regular file."""
    try:
        st: os.stat_result | None = output_path.lstat()
    except FileNotFoundError:
        st = None
    except OSError as exc:
        print(f"ERROR: Cannot inspect {rel_out}: {exc}")
        return _EXIT_ERROR

    if (
        st is not None
        and (mode_err := _check_existing_mode(st, rel_out=rel_out, sync_command=None)) is not None
    ):
        print(mode_err)
        return _EXIT_ERROR

    try:
        write_text_atomic(output_path, rendered, encoding=_ENCODING, newline=_NEWLINE)
    except OSError as exc:
        print(f"ERROR: Failed to write {rel_out}: {exc}")
        return _EXIT_ERROR

    print(f"Generated {rel_out} ({len(rendered.splitlines())} lines)")
    return _EXIT_OK


def run_codegen_cli(
    *,
    argv: Sequence[str] | None,
    description: str,
    check_help: str,
    output_path: Path,
    repo_root: Path,
    source_label: str,
    sync_command: str,
    render: Callable[[], str],
    show_diff: bool = False,
) -> int:
    """Shared ``--check`` / atomic-write CLI entrypoint for deterministic generated files."""
    parser = build_check_parser(description=description, check_help=check_help)
    args = parser.parse_args(argv, namespace=_CliArgs())

    rendered = render()
    rel_out = display_path(output_path, repo_root)
    if args.check:
        return _check_output(
            output_path=output_path,
            rel_out=rel_out,
            source_label=source_label,
            sync_command=sync_command,
            rendered=rendered,
            show_diff=show_diff,
        )
    return _write_output(output_path=output_path, rel_out=rel_out, rendered=rendered)
