"""Unit tests for ``tools/check_changed.py`` and shared ``tools/_codegen.py`` CLI helpers."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from tools import _codegen, check_changed


def test_classify_changes_covers_global_python_docs_frontend_and_non_pr_events() -> None:
    """Verify CI path classification across PR scopes and push/dispatch events."""
    # Non-PR events or empty diffs always run full checks
    assert check_changed.classify_changes(["README.md"], event_name="push") == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": True,
    }
    assert check_changed.classify_changes([], event_name="pull_request")["python"] is True

    # Global files trigger every check (including Makefile)
    assert check_changed.classify_changes(["Makefile"]) == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": True,
    }

    # Docs-only PR skips full Python & Frontend but enables docs_only_py and docs
    assert check_changed.classify_changes(["docs/SETUP.md"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": True,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # README.md triggers ha_meta + docs_only_py + docs
    assert check_changed.classify_changes(["README.md"]) == {
        "ha_meta": True,
        "python": False,
        "docs_only_py": True,
        "frontend": False,
        "frontend_browser": False,
        "docs": True,
    }

    # Frontend card source triggers frontend + frontend_browser only
    assert check_changed.classify_changes(["frontend/src/cards/run/run-card.ts"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": False,
    }

    # Shared browser-safe TS test fixtures trigger frontend + frontend_browser
    assert check_changed.classify_changes(["frontend/tests/fixtures/payloads.ts"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": False,
    }

    # Shared codegen helper triggers python + frontend; check_changed.py itself is global
    assert check_changed.classify_changes(["tools/_codegen.py"]) == {
        "ha_meta": False,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }
    assert check_changed.classify_changes(["tools/check_changed.py"]) == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
        "docs": True,
    }

    # Backend engine module triggers ha_meta + python only
    assert check_changed.classify_changes(
        ["custom_components/kraut_control/engine/controller.py"]
    ) == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": False,
        "frontend_browser": False,
        "docs": False,
    }


def test_select_targets_and_stale_screenshot_triggers() -> None:
    """Verify local target selection and non-blocking screenshot staleness detection."""
    assert check_changed.select_targets([], include_browser=False, quiet=False) == ([], False)
    assert check_changed.select_targets(["Makefile"], include_browser=False, quiet=True) == (
        ["check-ai"],
        False,
    )
    assert check_changed.select_targets(["Makefile"], include_browser=True, quiet=True) == (
        ["check-full"],
        False,
    )
    assert check_changed.select_targets(["docs/SETUP.md"], include_browser=True, quiet=False) == (
        ["hygiene", "docs-lint"],
        True,
    )
    assert check_changed.select_targets(
        ["frontend/src/cards/nav/nav-card.ts"], include_browser=True, quiet=False
    ) == (["hygiene", "export-schema-check", "i18n-check", "js-check", "test-browser"], False)

    # Screenshot staleness triggers when UI/locale/field-guide changed without screenshots
    assert check_changed.find_stale_screenshot_triggers(
        [
            "frontend/src/cards/run/run-card.ts",
            "custom_components/kraut_control/frontend/field_guide.py",
            "custom_components/kraut_control/strings.json",
        ]
    ) == [
        "frontend/src/cards/run/run-card.ts",
        "custom_components/kraut_control/frontend/field_guide.py",
        "custom_components/kraut_control/strings.json",
    ]
    assert (
        check_changed.find_stale_screenshot_triggers(
            [
                "frontend/src/cards/run/run-card.ts",
                "docs/images/screenshots/dashboard-tent-light.webp",
            ]
        )
        == []
    )
    assert (
        check_changed.find_stale_screenshot_triggers(
            ["custom_components/kraut_control/engine/controller.py"]
        )
        == []
    )


def test_check_hygiene_passes_on_repo_and_flags_missing_codeql_or_bad_exec_bits(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify hygiene guard passes on the repo and catches missing CodeQL or bad 100755 bits."""
    assert check_changed.check_hygiene() == []
    assert check_changed.main(["--hygiene"]) == 0

    # Synthetic repo missing codeql.yml and containing a non-shebang executable file
    (tmp_path / "data.txt").write_bytes(b"plain text without shebang\n")
    (tmp_path / "script.sh").write_bytes(b"#!/usr/bin/env bash\necho ok\n")

    def _fake_run(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        stdout = (
            "100755 abcdef 0\tdata.txt\n100755 abcdef 0\tscript.sh\n100644 abcdef 0\tREADME.md\n"
        )
        return subprocess.CompletedProcess(["git", "ls-files", "-s"], 0, stdout=stdout, stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_run)
    errors = check_changed.check_hygiene(tmp_path)
    assert any("CodeQL" in err for err in errors)
    assert any("data.txt" in err for err in errors)
    assert not any("script.sh" in err for err in errors)


def test_emit_github_outputs_writes_flags_and_screenshot_summary(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify --github-output writes GITHUB_OUTPUT flags and screenshot staleness summary."""
    gh_out = tmp_path / "github_output"
    gh_sum = tmp_path / "step_summary"

    monkeypatch.setattr(
        check_changed,
        "collect_pr_changed_files",
        lambda *_a, **_kw: ["frontend/src/cards/status/status-card.ts"],
    )
    flags = check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=gh_out,
        step_summary=gh_sum,
    )
    assert flags["frontend"] is True
    assert flags["frontend_browser"] is True
    assert flags["python"] is False
    out_text = gh_out.read_text(encoding="utf-8")
    assert "frontend=true\n" in out_text
    assert "python=false\n" in out_text
    assert "Screenshots May Be Stale" in gh_sum.read_text(encoding="utf-8")
    assert "::notice title=Screenshots may be stale::" in capsys.readouterr().out

    # Clean PR writes positive summary without notice
    gh_sum_clean = tmp_path / "step_summary_clean"
    monkeypatch.setattr(
        check_changed,
        "collect_pr_changed_files",
        lambda *_a, **_kw: ["custom_components/kraut_control/engine/controller.py"],
    )
    check_changed.emit_github_outputs(
        event_name="pull_request",
        base_sha="aaa",
        head_sha="bbb",
        github_output=None,
        step_summary=gh_sum_clean,
    )
    assert "no unreflected UI/locale changes" in gh_sum_clean.read_text(encoding="utf-8")


def test_shared_codegen_cli_write_and_check_modes(tmp_path: Path) -> None:
    """Verify shared codegen CLI writes output and detects in-sync vs out-of-sync files."""
    out_file = tmp_path / "gen" / "sample.ts"

    # Out of sync before file exists
    rc_missing = _codegen.run_codegen_cli(
        argv=["--check"],
        description="test",
        check_help="check",
        output_path=out_file,
        repo_root=tmp_path,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "export type A = string;\n",
    )
    assert rc_missing == 1

    # Write mode creates parent dirs and writes file
    rc_write = _codegen.run_codegen_cli(
        argv=[],
        description="test",
        check_help="check",
        output_path=out_file,
        repo_root=tmp_path,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "export type A = string;\n",
    )
    assert rc_write == 0
    assert out_file.read_text(encoding="utf-8") == "export type A = string;\n"

    # Check mode now succeeds
    rc_ok = _codegen.run_codegen_cli(
        argv=["--check"],
        description="test",
        check_help="check",
        output_path=out_file,
        repo_root=tmp_path,
        source_label="src.py",
        sync_command="make sync",
        render=lambda: "export type A = string;\n",
    )
    assert rc_ok == 0
