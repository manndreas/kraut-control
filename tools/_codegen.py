"""Shared stdlib helpers for AST-driven schema code generators under ``tools/``."""

from __future__ import annotations

import argparse
import ast
import os
import stat
import tempfile
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Final

__all__ = (
    "is_not_required",
    "run_codegen_cli",
)

_ENCODING: Final[str] = "utf-8"
_NEWLINE: Final[str] = "\n"
_EXIT_OK: Final[int] = 0
_EXIT_ERROR: Final[int] = 1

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


def _build_parser(*, description: str, check_help: str) -> argparse.ArgumentParser:
    """Build a strict CLI argument parser supporting only ``--check`` and ``--help``."""
    # Disable prefix abbreviation so partial flags like ``--ch`` are rejected explicitly.
    parser = argparse.ArgumentParser(description=description, allow_abbrev=False)
    parser.add_argument("--check", action="store_true", help=check_help)
    return parser


def _format_display_path(output_path: Path, repo_root: Path) -> str:
    """Return a POSIX path relative to ``repo_root`` when possible, else ``output_path``."""
    try:
        return output_path.relative_to(repo_root).as_posix()
    except ValueError:
        return output_path.as_posix()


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


def _write_text_atomically(output_path: Path, content: str) -> None:
    """Write UTF-8 LF text atomically via a same-directory temp file and ``os.replace``."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        # Stage in output_path.parent so os.replace is an atomic same-filesystem rename.
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding=_ENCODING,
            newline=_NEWLINE,
            dir=output_path.parent,
            prefix=f".{output_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(content)
            tmp.flush()
        os.replace(tmp_path, output_path)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def _check_output(
    *,
    output_path: Path,
    rel_out: str,
    source_label: str,
    sync_command: str,
    rendered: str,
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
        _write_text_atomically(output_path, rendered)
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
) -> int:
    """Shared ``--check`` / write CLI entrypoint for deterministic generated files."""
    parser = _build_parser(description=description, check_help=check_help)
    args = parser.parse_args(argv, namespace=_CliArgs())

    rendered = render()
    rel_out = _format_display_path(output_path, repo_root)
    if args.check:
        return _check_output(
            output_path=output_path,
            rel_out=rel_out,
            source_label=source_label,
            sync_command=sync_command,
            rendered=rendered,
        )
    return _write_output(output_path=output_path, rel_out=rel_out, rendered=rendered)
