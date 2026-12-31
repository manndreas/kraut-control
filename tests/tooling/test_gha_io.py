"""Unit tests for the shared stdlib-only GitHub Actions I/O helpers in ``tools._gha_io``."""

from __future__ import annotations

import os
import stat
from pathlib import Path

import pytest

from tools import _gha_io
from tools._gha_io import (
    append_github_file,
    emit_github_outputs,
    env_or_arg,
    resolve_github_output,
    resolve_optional_path,
    validate_repo,
)


class _CustomError(RuntimeError):
    """Custom exception type verifying caller-controlled error wrapping."""


def test_env_or_arg_and_path_resolution(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify env_or_arg, resolve_optional_path, and resolve_github_output precedence."""
    assert set(_gha_io.__all__) == {
        "REPO_RE",
        "append_github_file",
        "emit_github_outputs",
        "env_or_arg",
        "resolve_github_output",
        "resolve_optional_path",
        "validate_repo",
    }

    monkeypatch.setenv("TEST_GHA_VAR", "from-env")
    assert env_or_arg(None, "TEST_GHA_VAR") == "from-env"
    assert env_or_arg("explicit", "TEST_GHA_VAR") == "explicit"
    assert env_or_arg("", "TEST_GHA_VAR") == ""
    monkeypatch.delenv("TEST_GHA_VAR", raising=False)
    assert env_or_arg(None, "TEST_GHA_VAR") == ""
    assert env_or_arg(None, "TEST_GHA_VAR", "fallback") == "fallback"

    out_path = tmp_path / "out.txt"
    monkeypatch.setenv("GITHUB_OUTPUT", f"  {out_path}  ")
    assert resolve_github_output() == out_path
    assert resolve_github_output("   ") is None
    assert resolve_github_output(str(tmp_path / "override.txt")) == tmp_path / "override.txt"
    monkeypatch.delenv("GITHUB_OUTPUT", raising=False)
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    assert resolve_github_output() is None
    assert resolve_optional_path(None, "GITHUB_STEP_SUMMARY") is None


def test_validate_repo_accepts_valid_and_rejects_malformed() -> None:
    """Verify GitHub repository validation and custom error_cls propagation."""
    assert validate_repo("  owner/repo-name.1_2  ") == "owner/repo-name.1_2"

    for bad in ("", "owner", "owner/repo/extra", "owner/../repo", "owner/repo;rm"):
        with pytest.raises(ValueError, match="Invalid GitHub repository"):
            validate_repo(bad)
        with pytest.raises(_CustomError, match="Invalid GitHub repository"):
            validate_repo(bad, error_cls=_CustomError)


def test_append_github_file_and_emit_github_outputs(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Verify symlink refusal, line-boundary preservation, newline guards, and OSError wrapping."""
    out_file = tmp_path / "gh_output.txt"
    emit_github_outputs({"a": "1", "b": "two"}, out_file)
    assert out_file.read_text(encoding="utf-8") == "a=1\nb=two\n"
    assert capsys.readouterr().out == "a=1\nb=two\n"
    if os.name == "posix":
        assert stat.S_IMODE(out_file.lstat().st_mode) == 0o600

    # Appending when existing file lacks a trailing newline inserts a separator newline.
    no_nl = tmp_path / "no_nl.txt"
    no_nl.write_text("prior=0", encoding="utf-8")
    append_github_file(no_nl, "next=1\n")
    assert no_nl.read_text(encoding="utf-8") == "prior=0\nnext=1\n"

    # Empty file gets no spurious leading blank line.
    empty_file = tmp_path / "empty.txt"
    empty_file.write_text("", encoding="utf-8")
    append_github_file(empty_file, "first=1\n")
    assert empty_file.read_text(encoding="utf-8") == "first=1\n"

    # Stdout-only mode when github_output is None.
    emit_github_outputs({"only": "stdout"}, None)
    assert capsys.readouterr().out == "only=stdout\n"

    # Rejects newlines in keys or values using caller's error_cls.
    for bad_entries in ({"bad\nkey": "1"}, {"k": "v\rinjected"}):
        with pytest.raises(_CustomError, match="Invalid newline"):
            emit_github_outputs(bad_entries, out_file, error_cls=_CustomError)

    # Missing parent directory wraps OSError in error_cls.
    with pytest.raises(_CustomError, match="Failed to write GITHUB_OUTPUT"):
        emit_github_outputs(
            {"k": "v"}, tmp_path / "missing" / "gh_output.txt", error_cls=_CustomError
        )

    # Symlink targets are refused without modifying the link target.
    if os.name == "posix":
        real_target = tmp_path / "real.txt"
        real_target.write_text("untouched\n", encoding="utf-8")
        link = tmp_path / "link.txt"
        link.symlink_to(real_target)
        with pytest.raises(OSError, match="symlink"):
            append_github_file(link, "injected=1\n")
        with pytest.raises(_CustomError, match="Failed to write GITHUB_OUTPUT"):
            emit_github_outputs({"k": "v"}, link, error_cls=_CustomError)
        assert real_target.read_text(encoding="utf-8") == "untouched\n"
