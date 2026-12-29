"""Unit tests for shared AST codegen helpers in ``tools/_codegen.py``."""

from __future__ import annotations

import ast
import os
import sys
import tempfile
from pathlib import Path

import pytest

from tools import _codegen
from tools._codegen import is_not_required, run_codegen_cli


def _parse_expr(source: str) -> ast.expr:
    """Parse a single Python expression string into its AST node."""
    return ast.parse(source, mode="eval").body


def _invoke_cli(
    *,
    argv: list[str] | tuple[str, ...] | None,
    output_path: Path,
    repo_root: Path,
    rendered: str = "export type A = string;\n",
) -> int:
    """Invoke ``run_codegen_cli`` with standard test labels and a fixed renderer."""
    return run_codegen_cli(
        argv=argv,
        description="Generate sample schema output.",
        check_help="Check whether sample output is in sync.",
        output_path=output_path,
        repo_root=repo_root,
        source_label="schemas/sample.py",
        sync_command="make sample-sync",
        render=lambda: rendered,
    )


def test_public_exports() -> None:
    """Module exports only the documented public helpers via ``__all__``."""
    assert _codegen.__all__ == (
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
    for name in _codegen.__all__:
        assert callable(getattr(_codegen, name))


@pytest.mark.parametrize(
    "annotation",
    [
        "NotRequired[str]",
        "NotRequired[str | None]",
        "NotRequired[list[dict[str, int]]]",
        "typing.NotRequired[str]",
        "typing_extensions.NotRequired[int]",
        "pkg.sub.typing.NotRequired[bool]",
        "ReadOnly[NotRequired[str]]",
        "typing.ReadOnly[typing.NotRequired[str]]",
        "NotRequired[ReadOnly[str]]",
        "Annotated[NotRequired[str], 'meta']",
        "typing.Annotated[typing.NotRequired[str], 'meta', 1]",
        "Annotated[ReadOnly[NotRequired[str]], 'meta']",
        "ReadOnly[Annotated[NotRequired[str], 'meta']]",
        "Annotated[Annotated[ReadOnly[NotRequired[str]], 'm1'], 'm2']",
        "NotRequired[Annotated[str, 'meta']]",
    ],
)
def test_is_not_required_matches_valid_forms(annotation: str) -> None:
    """Recognize direct, qualified, and ReadOnly/Annotated-wrapped ``NotRequired`` nodes."""
    assert is_not_required(_parse_expr(annotation)) is True


@pytest.mark.parametrize(
    "annotation",
    [
        "str",
        "NotRequired",
        "typing.NotRequired",
        "Required[str]",
        "Required[NotRequired[str]]",
        "ReadOnly[str]",
        "ReadOnly[Required[str]]",
        "Annotated[str, 'meta']",
        "Annotated[str, NotRequired[int]]",
        "Annotated[ReadOnly[str], 'meta']",
        "list[NotRequired[str]]",
        "Optional[NotRequired[str]]",
        "NotRequired[str] | None",
        "'NotRequired[str]'",
        "NotRequired[int, str]",
        "NotRequired[()]",
        "NotRequired[int,]",
        "ReadOnly[NotRequired[str], 'extra']",
        "Annotated[NotRequired[str]]",
        "Annotated[NotRequired[str],]",
        "Annotated[()]",
        "get_typing().NotRequired[str]",
        "factory()[str]",
    ],
)
def test_is_not_required_rejects_non_matching_or_malformed_forms(annotation: str) -> None:
    """Reject non-optional, metadata-only, union-wrapped, and malformed annotations."""
    assert is_not_required(_parse_expr(annotation)) is False


def test_is_not_required_handles_deep_nesting_without_recursion_error() -> None:
    """Iterative unwrapping tolerates nesting deeper than Python's recursion limit."""
    positive: ast.expr = _parse_expr("NotRequired[int]")
    negative: ast.expr = _parse_expr("int")
    for idx in range(1200):
        if idx % 2 == 0:
            positive = ast.Subscript(
                value=ast.Name(id="ReadOnly", ctx=ast.Load()),
                slice=positive,
                ctx=ast.Load(),
            )
            negative = ast.Subscript(
                value=ast.Name(id="ReadOnly", ctx=ast.Load()),
                slice=negative,
                ctx=ast.Load(),
            )
        else:
            positive = ast.Subscript(
                value=ast.Name(id="Annotated", ctx=ast.Load()),
                slice=ast.Tuple(elts=[positive, ast.Constant(value="meta")], ctx=ast.Load()),
                ctx=ast.Load(),
            )
            negative = ast.Subscript(
                value=ast.Name(id="Annotated", ctx=ast.Load()),
                slice=ast.Tuple(elts=[negative, ast.Constant(value="meta")], ctx=ast.Load()),
                ctx=ast.Load(),
            )

    assert is_not_required(positive) is True
    assert is_not_required(negative) is False


@pytest.mark.parametrize("bad_argv", [["--unknown"], ["--ch"], ["unexpected_arg"]])
def test_cli_rejects_unknown_abbreviated_or_positional_args(
    bad_argv: list[str],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Reject unknown flags, abbreviated flags, and positional args before calling ``render``."""
    called = False

    def fail_render() -> str:
        nonlocal called
        called = True
        return "should not run\n"

    with pytest.raises(SystemExit) as exc_info:
        run_codegen_cli(
            argv=bad_argv,
            description="Sample generator",
            check_help="Check sync",
            output_path=tmp_path / "out.ts",
            repo_root=tmp_path,
            source_label="src.py",
            sync_command="make sync",
            render=fail_render,
        )

    assert exc_info.value.code == 2
    assert called is False
    assert capsys.readouterr().err


def test_cli_help_exits_zero_without_invoking_render(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``--help`` prints description and check help and exits cleanly without rendering."""
    called = False

    def fail_render() -> str:
        nonlocal called
        called = True
        return ""

    with pytest.raises(SystemExit) as exc_info:
        run_codegen_cli(
            argv=["--help"],
            description="Custom codegen description",
            check_help="Verify generated file without writing",
            output_path=tmp_path / "out.ts",
            repo_root=tmp_path,
            source_label="src.py",
            sync_command="make sync",
            render=fail_render,
        )

    assert exc_info.value.code == 0
    assert called is False
    out = capsys.readouterr().out
    assert "Custom codegen description" in out
    assert "Verify generated file without writing" in out


def test_cli_uses_sys_argv_when_argv_is_none(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Passing ``argv=None`` reads CLI flags from ``sys.argv[1:]``."""
    out_file = tmp_path / "sample.ts"
    content = "export type X = number;\n"
    out_file.write_bytes(content.encode("utf-8"))
    monkeypatch.setattr(sys, "argv", ["generate_sample.py", "--check"])

    rc = _invoke_cli(argv=None, output_path=out_file, repo_root=tmp_path, rendered=content)
    assert rc == 0
    assert "OK: sample.ts is in sync (1 lines)." in capsys.readouterr().out


def test_write_and_check_enforce_utf8_and_lf_byte_parity(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Write mode emits UTF-8 LF bytes; ``--check`` rejects content, CRLF, and BOM drift."""
    out_file = tmp_path / "nested" / "types.ts"
    rendered = "// KrautControl — 24 °C, 850 μmol/m²/s\nexport type Value = string;\n"

    # Tuple argv is accepted because argv is typed as Sequence[str] | None.
    assert _invoke_cli(argv=(), output_path=out_file, repo_root=tmp_path, rendered=rendered) == 0
    assert out_file.read_bytes() == rendered.encode("utf-8")
    assert b"\r\n" not in out_file.read_bytes()
    assert list(out_file.parent.glob("*.tmp")) == []
    assert "Generated nested/types.ts (2 lines)" in capsys.readouterr().out

    assert (
        _invoke_cli(argv=("--check",), output_path=out_file, repo_root=tmp_path, rendered=rendered)
        == 0
    )
    assert "OK: nested/types.ts is in sync (2 lines)." in capsys.readouterr().out

    # CRLF drift must fail --check even though universal-newline reads would hide it.
    crlf_bytes = rendered.replace("\n", "\r\n").encode("utf-8")
    out_file.write_bytes(crlf_bytes)
    assert (
        _invoke_cli(argv=["--check"], output_path=out_file, repo_root=tmp_path, rendered=rendered)
        == 1
    )
    out = capsys.readouterr().out
    assert "nested/types.ts is out of sync" in out
    assert "make sample-sync" in out
    assert out_file.read_bytes() == crlf_bytes

    # UTF-8 BOM drift must fail --check.
    out_file.write_bytes(b"\xef\xbb\xbf" + rendered.encode("utf-8"))
    assert (
        _invoke_cli(argv=["--check"], output_path=out_file, repo_root=tmp_path, rendered=rendered)
        == 1
    )
    assert "is out of sync" in capsys.readouterr().out

    # Overwriting an existing regular file atomically repairs drift.
    assert _invoke_cli(argv=[], output_path=out_file, repo_root=tmp_path, rendered=rendered) == 0
    assert out_file.read_bytes() == rendered.encode("utf-8")
    assert (
        _invoke_cli(argv=["--check"], output_path=out_file, repo_root=tmp_path, rendered=rendered)
        == 0
    )


def test_check_missing_file_fails_even_for_empty_rendered_output(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Missing target fails ``--check`` even when ``render()`` returns an empty string."""
    missing_file = tmp_path / "empty.ts"

    rc_missing = _invoke_cli(
        argv=["--check"],
        output_path=missing_file,
        repo_root=tmp_path,
        rendered="",
    )
    assert rc_missing == 1
    assert not missing_file.exists()
    out = capsys.readouterr().out
    assert "empty.ts is missing" in out
    assert "make sample-sync" in out

    # Once an empty regular file actually exists, empty rendered output matches.
    missing_file.write_bytes(b"")
    rc_present = _invoke_cli(
        argv=["--check"],
        output_path=missing_file,
        repo_root=tmp_path,
        rendered="",
    )
    assert rc_present == 0
    assert "OK: empty.ts is in sync (0 lines)." in capsys.readouterr().out


def test_display_path_falls_back_when_output_is_outside_repo_root(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Paths outside ``repo_root`` render cleanly as POSIX paths instead of raising ValueError."""
    repo_root = tmp_path / "repo"
    repo_root.mkdir()
    outside = tmp_path / "external" / "out.ts"

    assert _invoke_cli(argv=[], output_path=outside, repo_root=repo_root) == 0
    assert f"Generated {outside.as_posix()} (1 lines)" in capsys.readouterr().out


def test_symlink_and_dangling_symlink_are_rejected_in_check_and_write_modes(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Both valid and dangling symlinks fail ``--check`` and are never overwritten."""
    content = "export type A = string;\n"
    target = tmp_path / "real_target.ts"
    target.write_bytes(content.encode("utf-8"))
    link_path = tmp_path / "linked.ts"
    link_path.symlink_to(target)

    # Even when the symlink target matches rendered content byte-for-byte, --check must fail.
    assert (
        _invoke_cli(argv=["--check"], output_path=link_path, repo_root=tmp_path, rendered=content)
        == 1
    )
    out = capsys.readouterr().out
    assert "linked.ts is a symlink" in out
    assert "make sample-sync" in out

    # Write mode refuses to follow or replace the symlink and preserves the target untouched.
    assert (
        _invoke_cli(
            argv=[], output_path=link_path, repo_root=tmp_path, rendered="export type B = number;\n"
        )
        == 1
    )
    assert "linked.ts is a symlink" in capsys.readouterr().out
    assert link_path.is_symlink()
    assert target.read_bytes() == content.encode("utf-8")

    # Dangling symlink must also be rejected without creating its target.
    dangling_target = tmp_path / "nonexistent.ts"
    dangling_link = tmp_path / "dangling.ts"
    dangling_link.symlink_to(dangling_target)

    assert (
        _invoke_cli(
            argv=["--check"], output_path=dangling_link, repo_root=tmp_path, rendered=content
        )
        == 1
    )
    assert "dangling.ts is a symlink" in capsys.readouterr().out

    assert (
        _invoke_cli(argv=[], output_path=dangling_link, repo_root=tmp_path, rendered=content) == 1
    )
    assert "dangling.ts is a symlink" in capsys.readouterr().out
    assert not dangling_target.exists()


def test_directory_target_is_rejected_in_check_and_write_modes(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Non-regular targets (such as a directory) fail cleanly in both ``--check`` and write."""
    dir_target = tmp_path / "generated.ts"
    dir_target.mkdir()

    assert _invoke_cli(argv=["--check"], output_path=dir_target, repo_root=tmp_path) == 1
    assert "generated.ts is not a regular file" in capsys.readouterr().out

    assert _invoke_cli(argv=[], output_path=dir_target, repo_root=tmp_path) == 1
    assert "generated.ts is not a regular file" in capsys.readouterr().out
    assert dir_target.is_dir()


def test_check_handles_invalid_utf8_and_read_oserror(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Corrupt UTF-8 bytes and ``OSError`` during read return exit code 1 with error output."""
    out_file = tmp_path / "corrupt.ts"
    out_file.write_bytes(b"\xff\xfe\x80\x81")

    assert _invoke_cli(argv=["--check"], output_path=out_file, repo_root=tmp_path) == 1
    assert "Failed to read corrupt.ts" in capsys.readouterr().out

    out_file.write_bytes(b"export type A = string;\n")

    def fail_open(self: Path, *args: object, **kwargs: object) -> object:
        raise PermissionError("permission denied")

    monkeypatch.setattr(Path, "open", fail_open)
    assert _invoke_cli(argv=["--check"], output_path=out_file, repo_root=tmp_path) == 1
    assert "Failed to read corrupt.ts: permission denied" in capsys.readouterr().out


def test_inspect_oserror_handled_in_check_and_write_modes(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``OSError`` during ``lstat`` (e.g. file-as-parent) fails cleanly in both modes."""
    blocker = tmp_path / "blocker"
    blocker.write_text("not a directory\n", encoding="utf-8")
    blocked_out = blocker / "out.ts"

    assert _invoke_cli(argv=["--check"], output_path=blocked_out, repo_root=tmp_path) == 1
    assert "Cannot inspect blocker/out.ts" in capsys.readouterr().out

    assert _invoke_cli(argv=[], output_path=blocked_out, repo_root=tmp_path) == 1
    assert "Cannot inspect blocker/out.ts" in capsys.readouterr().out


def test_atomic_write_cleans_up_temp_file_and_preserves_original_on_replace_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Failed ``os.replace`` removes the staged temp file and leaves the existing file intact."""
    out_file = tmp_path / "atomic.ts"
    original = "export type Old = string;\n"
    out_file.write_bytes(original.encode("utf-8"))

    def fail_replace(src: object, dst: object) -> None:
        raise OSError("simulated rename failure")

    monkeypatch.setattr(os, "replace", fail_replace)

    rc = _invoke_cli(
        argv=[],
        output_path=out_file,
        repo_root=tmp_path,
        rendered="export type New = number;\n",
    )
    assert rc == 1
    assert "Failed to write atomic.ts: simulated rename failure" in capsys.readouterr().out
    assert out_file.read_bytes() == original.encode("utf-8")
    assert list(tmp_path.glob("*.tmp")) == []


def test_atomic_write_handles_tempfile_creation_error_and_encode_error_cleanup(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Failed temp creation returns exit code 1; mid-write non-OS errors clean up and propagate."""
    out_file = tmp_path / "staged.ts"

    # 1) Non-OSError mid-write (lone surrogate fails UTF-8 encoding): temp file is cleaned up
    #    and UnicodeEncodeError propagates rather than being swallowed.
    with pytest.raises(UnicodeEncodeError):
        _invoke_cli(argv=[], output_path=out_file, repo_root=tmp_path, rendered="\ud800")
    assert not out_file.exists()
    assert list(tmp_path.glob("*.tmp")) == []

    # 2) OSError before temp file path is created (mkstemp fails): returns 1 cleanly.
    def fail_mkstemp(*args: object, **kwargs: object) -> object:
        raise PermissionError("read-only directory")

    monkeypatch.setattr(tempfile, "mkstemp", fail_mkstemp)
    rc = _invoke_cli(argv=[], output_path=out_file, repo_root=tmp_path)
    assert rc == 1
    assert "Failed to write staged.ts: read-only directory" in capsys.readouterr().out
    assert not out_file.exists()


def test_shared_text_diff_and_ts_json_helpers(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify shared display, diff preview, regular-file read, TS JSON, and check-or-write helpers."""
    repo_root = tmp_path / "repo"
    repo_root.mkdir()
    outside = tmp_path / "external" / "sample.ts"
    assert _codegen.display_path(outside, repo_root) == outside.as_posix()
    assert _codegen.display_path(outside, repo_root, basename_fallback=True) == "sample.ts"

    # dump_ts_json escapes U+2028/U+2029 line separators safely for JS/TS parsers.
    ts_json = _codegen.dump_ts_json({"text": "a\u2028b\u2029c"})
    assert "\\u2028" in ts_json and "\u2028" not in ts_json
    assert "\\u2029" in ts_json and "\u2029" not in ts_json

    # format_diff_preview handles empty diff, normal diff, truncation, and unbounded max_lines=0.
    assert _codegen.format_diff_preview("a\nb\n", "a\nb\n", label="f.ts") == ""
    full_diff = _codegen.format_diff_preview("a\n", "b\n", label="f.ts", max_lines=0)
    assert "--- a/f.ts" in full_diff and "+b" in full_diff
    short_diff = _codegen.format_diff_preview(
        "1\n2\n3\n4\n", "a\nb\nc\nd\n", label="f.ts", max_lines=3
    )
    assert "more diff lines omitted" in short_diff

    # read_regular_utf8_text preserves raw CRLF and rejects symlinks/directories.
    raw_file = repo_root / "raw.txt"
    raw_file.write_bytes(b"line1\r\nline2\n")
    assert _codegen.read_regular_utf8_text(raw_file, label="raw.txt") == "line1\r\nline2\n"
    sym_file = repo_root / "sym.txt"
    sym_file.symlink_to(raw_file)
    with pytest.raises(OSError, match="is a symlink"):
        _codegen.read_regular_utf8_text(sym_file, label="sym.txt")
    sub_dir = repo_root / "sub"
    sub_dir.mkdir()
    with pytest.raises(OSError, match="is not a regular file"):
        _codegen.read_regular_utf8_text(sub_dir, label="sub")

    # check_or_write_text handles missing, in-sync, corrupt UTF-8, and atomic writes.
    gen_file = repo_root / "gen.txt"
    assert _codegen.check_or_write_text(gen_file, "ok\n", check_only=True, label="gen.txt") is False
    assert not gen_file.exists()
    assert (
        _codegen.check_or_write_text(gen_file, "ok\n", check_only=False, label="gen.txt") is False
    )
    assert _codegen.check_or_write_text(gen_file, "ok\n", check_only=True, label="gen.txt") is True
    gen_file.write_bytes(b"\xff\xfe")
    with pytest.raises(UnicodeDecodeError):
        _codegen.check_or_write_text(gen_file, "ok\n", check_only=True, label="gen.txt")
    assert (
        _codegen.check_or_write_text(
            gen_file, "ok\n", check_only=True, label="gen.txt", allow_invalid_utf8_drift=True
        )
        is False
    )
    assert (
        _codegen.check_or_write_text(
            gen_file, "ok\n", check_only=False, label="gen.txt", allow_invalid_utf8_drift=True
        )
        is False
    )
    assert gen_file.read_bytes() == b"ok\n"

    # run_codegen_cli with show_diff=True prints unified diff on content drift and omits it on CRLF-only drift.
    gen_file.write_bytes(b"old\n")
    rc = run_codegen_cli(
        argv=["--check"],
        description="Sample",
        check_help="Check",
        output_path=gen_file,
        repo_root=repo_root,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "new\n",
        show_diff=True,
    )
    assert rc == 1
    diff_out = capsys.readouterr().out
    assert "-old" in diff_out and "+new" in diff_out

    gen_file.write_bytes(b"new\r\n")
    rc_crlf = run_codegen_cli(
        argv=["--check"],
        description="Sample",
        check_help="Check",
        output_path=gen_file,
        repo_root=repo_root,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "new\n",
        show_diff=True,
    )
    assert rc_crlf == 1
    crlf_out = capsys.readouterr().out
    assert "out of sync" in crlf_out and "@@" not in crlf_out


def test_render_exception_propagates_without_creating_parent_dirs(tmp_path: Path) -> None:
    """Schema/renderer errors fail loudly before any filesystem side effects occur."""
    out_file = tmp_path / "never_created" / "out.ts"

    def broken_render() -> str:
        raise ValueError("unsupported schema AST")

    with pytest.raises(ValueError, match="unsupported schema AST"):
        run_codegen_cli(
            argv=[],
            description="Sample",
            check_help="Check",
            output_path=out_file,
            repo_root=tmp_path,
            source_label="src.py",
            sync_command="make sync",
            render=broken_render,
        )

    assert not out_file.parent.exists()
