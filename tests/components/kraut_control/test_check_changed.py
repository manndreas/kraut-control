"""Unit tests for CI/tooling scripts (check_changed, _codegen, ship_pr, ws_types, i18n)."""

from __future__ import annotations

import ast
import json
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest

from tools import _codegen, check_changed, generate_ws_types, ship_pr, sync_translations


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

    # manifest.json embeds __KC_BUILD_VERSION__ in build.mjs so it must trigger frontend=True
    assert check_changed.classify_changes(["custom_components/kraut_control/manifest.json"]) == {
        "ha_meta": True,
        "python": True,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": False,
        "docs": False,
    }

    # vitest.browser.config.ts must trigger both frontend and frontend_browser
    assert check_changed.classify_changes(["vitest.browser.config.ts"]) == {
        "ha_meta": False,
        "python": False,
        "docs_only_py": False,
        "frontend": True,
        "frontend_browser": True,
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

    # Screenshot staleness triggers when UI/panel/locale/field-guide changed without screenshots
    assert check_changed.find_stale_screenshot_triggers(
        [
            "frontend/src/cards/run/run-card.ts",
            "custom_components/kraut_control/frontend/panel.py",
            "custom_components/kraut_control/frontend/field_guide.py",
            "custom_components/kraut_control/strings.json",
        ]
    ) == [
        "frontend/src/cards/run/run-card.ts",
        "custom_components/kraut_control/frontend/panel.py",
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


def test_check_hygiene_validates_github_action_sha_pinning(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify check_hygiene accepts 40-char SHAs and ./ local actions, and flags unpinned refs."""
    workflows = tmp_path / ".github" / "workflows"
    workflows.mkdir(parents=True)
    (workflows / "codeql.yml").write_text(
        "steps:\n"
        "  - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7\n"
        "  - uses: ./.github/actions/local-step\n",
        encoding="utf-8",
    )

    def _fake_git_clean(*_args: object, **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(["git", "ls-files", "-s"], 0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_git_clean)
    assert check_changed.check_hygiene(tmp_path) == []

    (workflows / "ci.yml").write_text(
        "steps:\n"
        "  - uses: actions/checkout@v7\n"
        "  - uses: 'org/tool@deadbeef'\n"
        "  - uses: ./.github/actions/helper\n"
        "  - uses: actions/setup-python@abcdef0123456789abcdef0123456789abcdef01\n",
        encoding="utf-8",
    )
    errors = check_changed.check_hygiene(tmp_path)
    assert len(errors) == 1
    assert "Unpinned GitHub Actions" in errors[0]
    assert "ci.yml:2 (actions/checkout@v7)" in errors[0]
    assert "ci.yml:3 (org/tool@deadbeef)" in errors[0]
    assert "./.github/actions/helper" not in errors[0]
    assert "actions/setup-python@" not in errors[0]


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


class TestShipPrTool:
    @pytest.mark.parametrize("branch", ["main", "master", "HEAD"])
    def test_refuses_default_or_detached_branch(
        self, branch: str, capsys: pytest.CaptureFixture[str]
    ) -> None:
        with patch.object(ship_pr, "_current_branch", return_value=branch):
            assert ship_pr.main([]) == 2
        assert f"Refusing to ship from '{branch}'" in capsys.readouterr().err

    def test_refuses_dirty_tree_without_commit_flag(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=True),
        ):
            assert ship_pr.main(["--skip-check"]) == 2
        assert "uncommitted changes" in capsys.readouterr().err

    def test_dry_run_sync_full_commit_and_custom_pr_flags(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=True),
        ):
            rc = ship_pr.main(
                [
                    "--sync",
                    "--full",
                    "--commit",
                    "feat: demo",
                    "--title",
                    "Demo PR",
                    "--body",
                    "Body text",
                    "--no-auto-merge",
                    "--dry-run",
                ]
            )
        assert rc == 0
        out = capsys.readouterr().out
        assert "[dry-run] make sync" in out
        assert "[dry-run] make check-full" in out
        assert "[dry-run] git add -A" in out
        assert "[dry-run] git commit -m feat: demo" in out
        assert "[dry-run] git push -u origin feat/demo" in out
        assert "[dry-run] gh pr create --title Demo PR --body Body text" in out
        assert "gh pr merge" not in out

    def test_reuses_existing_open_pr_and_propagates_step_failures(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        cmds: list[list[str]] = []

        def fake_run(
            cmd: list[str], *, env: dict[str, str] | None = None, dry_run: bool = False
        ) -> int:
            cmds.append(cmd)
            return 0

        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=False),
            patch.object(ship_pr, "_existing_pr_url", return_value="https://example.invalid/pr/1"),
            patch.object(ship_pr, "_run", side_effect=fake_run),
        ):
            assert ship_pr.main([]) == 0
        assert ["make", "check-ai"] in cmds
        assert ["git", "push", "-u", "origin", "feat/demo"] in cmds
        assert ["gh", "pr", "merge", "--auto", "--squash"] in cmds
        assert not any(cmd[:3] == ["gh", "pr", "create"] for cmd in cmds)
        assert "Using existing open PR: https://example.invalid/pr/1" in capsys.readouterr().out

        with (
            patch.object(ship_pr, "_current_branch", return_value="feat/demo"),
            patch.object(ship_pr, "_working_tree_dirty", return_value=False),
            patch.object(ship_pr, "_run", return_value=1),
        ):
            assert ship_pr.main(["--skip-check"]) == 1


class TestCodegenAndTranslationTools:
    def test_generate_ws_types_rejects_unsupported_ast_and_detects_drift(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        assert generate_ws_types.main(["--check"]) == 0

        unsupported_expr = ast.parse("set[str]", mode="eval").body
        with pytest.raises(ValueError, match="Unsupported schema annotation AST"):
            generate_ws_types._convert_annotation(unsupported_expr)

        schemas_dir = tmp_path / "schemas"
        schemas_dir.mkdir()
        (schemas_dir / "bad.py").write_text(
            "from typing import TypedDict\n\nclass Bad(TypedDict):\n    x: set[str]\n",
            encoding="utf-8",
        )
        with pytest.raises(ValueError, match="Unsupported schema annotation AST"):
            generate_ws_types.generate_ts_source(schemas_dir)

        out_file = tmp_path / "ws_types.ts"
        out_file.write_text("// stale\n", encoding="utf-8")
        monkeypatch.setattr(generate_ws_types, "REPO_ROOT", tmp_path)
        monkeypatch.setattr(generate_ws_types, "OUTPUT_PATH", out_file)

        assert generate_ws_types.main(["--check"]) == 1
        assert "out of sync" in capsys.readouterr().out

        assert generate_ws_types.main([]) == 0
        assert out_file.read_text(encoding="utf-8") == generate_ws_types.generate_ts_source()

    def test_sync_translations_reports_counter_multiplicity_and_tree_errors(
        self, tmp_path: Path
    ) -> None:
        base = tmp_path / "en.json"
        bad_root = tmp_path / "bad_root.json"
        bad_tree = tmp_path / "de.json"
        base.write_text(
            json.dumps(
                {
                    "title": "Hello {name}",
                    "repeat": "Compare {x} with {x}",
                    "items": ["{count} rooms", {"nested": "{y}"}],
                    "flag": True,
                }
            ),
            encoding="utf-8",
        )
        bad_root.write_text(json.dumps(["not", "an", "object"]), encoding="utf-8")
        bad_tree.write_text(
            json.dumps(
                {
                    "title": "Hallo '{wrong}'",
                    "repeat": "Vergleiche {x}",
                    "items": ["only-one"],
                    "flag": "wrong-type",
                    "extra": "x",
                }
            ),
            encoding="utf-8",
        )

        root_errors = sync_translations.validate_json_tree_parity(bad_root, [base])
        assert any("root must be a JSON object" in err for err in root_errors)

        parity_errors = sync_translations.validate_json_tree_parity(base, [bad_root, bad_tree])
        assert any("root must be a JSON object" in err for err in parity_errors)
        assert any("extra 1 keys" in err for err in parity_errors)
        assert any(
            "[repeat]: placeholder mismatch" in err and "{'x': 2}" in err and "{'x': 1}" in err
            for err in parity_errors
        )
        assert any("list length mismatch" in err for err in parity_errors)
        assert any("type mismatch" in err for err in parity_errors)

        hassfest_errors = sync_translations.validate_hassfest_strings([bad_tree])
        assert any("quoted placeholder forbidden by Hassfest" in err for err in hassfest_errors)

    def test_sync_translations_check_reports_drift_and_cross_dir_locale_mismatch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        translations_dir = tmp_path / "translations"
        locale_dir = tmp_path / "locale"
        fg_dir = locale_dir / "field_guide"
        translations_dir.mkdir()
        fg_dir.mkdir(parents=True)

        strings_path = tmp_path / "strings.json"
        strings_path.write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        en_trans = translations_dir / "en.json"
        en_trans.write_text(json.dumps({"a": "stale"}), encoding="utf-8")
        (translations_dir / "de.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "en.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "de.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "fr.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (fg_dir / "en.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (fg_dir / "de.json").write_text(json.dumps({"a": "ok"}), encoding="utf-8")

        monkeypatch.setattr(sync_translations, "STRINGS_PATH", strings_path)
        monkeypatch.setattr(sync_translations, "EN_TRANSLATION_PATH", en_trans)
        monkeypatch.setattr(sync_translations, "TRANSLATIONS_DIR", translations_dir)
        monkeypatch.setattr(sync_translations, "LOCALE_DIR", locale_dir)
        monkeypatch.setattr(sync_translations, "FIELD_GUIDE_LOCALE_DIR", fg_dir)
        monkeypatch.setattr(sync_translations, "sync_card_i18n", lambda *, check_only=False: False)

        assert sync_translations.main(["--check"]) == 1
        err_out = capsys.readouterr().err
        assert "translations/en.json is out of sync" in err_out
        assert "frontend/src/generated/i18n/ is out of sync" in err_out
        assert "Locale code mismatch across translations/" in err_out

        # Matching translations/ and locale/ but missing a language in locale/field_guide/ also fails
        en_trans.write_text(json.dumps({"a": "ok"}), encoding="utf-8")
        (locale_dir / "fr.json").unlink()
        (fg_dir / "de.json").unlink()
        monkeypatch.setattr(sync_translations, "sync_card_i18n", lambda *, check_only=False: True)
        assert sync_translations.main(["--check"]) == 1
        assert "Locale code mismatch across translations/" in capsys.readouterr().err
