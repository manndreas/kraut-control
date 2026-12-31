"""Comprehensive audit tests for tools._ha_deploy.cli."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from types import MappingProxyType
from unittest.mock import MagicMock, patch

import pytest

from tools._ha_deploy import _utils, archives, cli, ha_api, models, transports

_DEPLOY_ENV_VARS = (
    "DEPLOY_TRANSPORT",
    "HA_HOST",
    "HA_PORT",
    "HA_SCHEME",
    "HA_URL",
    "HA_TOKEN",
    "HA_VERIFY_TLS",
    "HA_CA_BUNDLE",
    "HA_CONFIG_DIR",
    "SSH_HOST",
    "SSH_PORT",
    "SSH_USER",
    "SSH_KEY_PATH",
    "SSH_PASSWORD",
    "SSH_STRICT_HOST_KEY_CHECKING",
    "GITHUB_TOKEN",
    "GH_TOKEN",
)


@pytest.fixture(autouse=True)
def _isolate_deploy_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Clear deployment-related environment variables for deterministic offline tests."""
    for var in _DEPLOY_ENV_VARS:
        monkeypatch.delenv(var, raising=False)


def _make_integration_tree(
    root: Path,
    *,
    domain: str = "kraut_control",
    version: str = "0.14.0",
    extra_files: dict[str, str] | None = None,
) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    manifest = {"domain": domain, "name": "KrautControl", "version": version}
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (root / "__init__.py").write_text(f'VERSION = "{version}"\n', encoding="utf-8")
    for rel, content in (extra_files or {}).items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    return root


def _make_blueprints_tree(root: Path, *, version: str = "0.14.0") -> Path:
    bp_dir = root / "blueprints" / "automation" / "kraut_control"
    bp_dir.mkdir(parents=True, exist_ok=True)
    (bp_dir / "alerts.yaml").write_text(
        f"blueprint:\n  name: Safety Alerts {version}\n", encoding="utf-8"
    )
    return bp_dir


def _make_spec(
    repo_root: Path,
    *,
    blueprints_relpath: str | None = "blueprints/automation/kraut_control",
) -> models.DeploySpec:
    return models.DeploySpec(
        domain="kraut_control",
        display_name="KrautControl",
        github_repo="manndreas/kraut-control",
        release_asset_prefix="kraut-control",
        source_relpath="custom_components/kraut_control",
        blueprints_relpath=blueprints_relpath,
        bundle_check_cmd=(),
        frontend_build_cmd=(),
        repo_root=repo_root,
    )


def _make_unvalidated_deploy_config(
    *,
    transport: str,
    config_dir: str,
    ssh: models.SshConfig | None,
    ha_api_cfg: models.HaApiConfig | None = None,
) -> models.DeployConfig:
    cfg = object.__new__(models.DeployConfig)
    object.__setattr__(cfg, "transport", transport)
    object.__setattr__(cfg, "config_dir", config_dir)
    object.__setattr__(cfg, "ssh", ssh)
    object.__setattr__(cfg, "ha_api", ha_api_cfg)
    return cfg


class TestExportsAndPureHelpers:
    """Tests for module exports, terminal sanitization, timeout formatting, and backup paths."""

    def test_module_all_is_sorted_and_complete(self) -> None:
        assert cli.__all__ == sorted(cli.__all__)
        assert cli.__all__ == [
            "classify_action",
            "confirm_apply",
            "main",
            "perform_restart_and_verify",
        ]
        for name in cli.__all__:
            assert callable(getattr(cli, name))

    def test_terminal_sanitization_strips_ansi_osc_csi_esc_and_control_bytes(self) -> None:
        payload = (
            "\x1b]0;spoofed-title\x07"
            "\x1b]8;;https://evil.invalid\x1b\\Click\x1b]8;;\x1b\\"
            "\x9d0;c1-osc\x9c"
            "\x1bP1$r\x1b\\"
            "\x1b[31mRed\x1b[0m"
            "\x9b2J"
            "\x1bc"
            "\x1b(B"
            "\r\n\tLine2\x00\x0b\x0c\x7f\x85\rSpoof"
        )
        multiline = cli._sanitize_multiline(payload)
        assert multiline == "ClickRed\n\tLine2Spoof"
        assert "\x1b" not in multiline
        assert "\r" not in multiline
        assert "\x00" not in multiline
        assert "\x9b" not in multiline

        single_line = cli._sanitize_single_line(payload)
        assert single_line == "ClickRed Line2 Spoof"
        assert "\n" not in single_line
        assert "\t" not in single_line
        assert "\x1b" not in single_line

    @pytest.mark.parametrize(
        ("seconds", "expected"),
        [
            (180.0, "180s"),
            (1.0, "1s"),
            (0.5, "0.5s"),
            (1.25, "1.25s"),
            (0.05, "0.05s"),
        ],
    )
    def test_format_seconds_preserves_subsecond_values(self, seconds: float, expected: str) -> None:
        assert _utils.format_seconds(seconds) == expected

    @pytest.mark.parametrize("bad_value", [True, False, 0, 0.0, -1.5, float("nan"), float("inf")])
    def test_validate_positive_timeout_rejects_invalid_values(self, bad_value: float) -> None:
        with pytest.raises(models.DeployConfigError, match="finite positive"):
            _utils.validate_positive_timeout(bad_value, name="timeout")

    def test_validate_positive_timeout_accepts_positive_numbers(self) -> None:
        assert _utils.validate_positive_timeout(0.25, name="timeout") == 0.25
        assert _utils.validate_positive_timeout(5, name="timeout") == 5.0

    @pytest.mark.parametrize(
        ("raw_version", "expected"),
        [
            (None, "unknown"),
            ("", "unknown"),
            ("   ", "unknown"),
            ("..", "unknown"),
            ("....", "unknown"),
            ("._.-", "unknown"),
            ("\x1b[31m\x1b[0m", "unknown"),
            ("0.15.0", "0.15.0"),
            ("0.15.0-rc.1", "0.15.0-rc.1"),
            ("0.14..0", "0.14_0"),
            ("../../etc/passwd", "etc_passwd"),
            ("0.15.0+build/meta", "0.15.0_build_meta"),
            ("\x1b[31m1.2.3\x1b[0m", "1.2.3"),
            ("a" * 80, "a" * 64),
            ("a" * 63 + ".b", "a" * 63),
        ],
    )
    def test_sanitize_version_for_filename(self, raw_version: str | None, expected: str) -> None:
        sanitized = cli._sanitize_version_for_filename(raw_version)
        assert sanitized == expected
        assert ".." not in sanitized
        assert "/" not in sanitized
        assert "\\" not in sanitized

    def test_build_backup_path_prevents_collisions_and_rejects_symlinks(
        self, tmp_path: Path
    ) -> None:
        real_dir = tmp_path / "backups"
        real_dir.mkdir()
        sym_dir = tmp_path / "sym_backups"
        sym_dir.symlink_to(real_dir)

        with pytest.raises(models.DeployRuntimeError, match="symlink backup directory"):
            cli._build_backup_path(sym_dir, "kraut_control-v0.14.0")

        fixed_now = datetime(2026, 12, 29, 14, 24, 22, tzinfo=UTC)
        with patch("tools._ha_deploy.cli.datetime") as mock_dt:
            mock_dt.now.return_value = fixed_now
            first = cli._build_backup_path(real_dir, "kraut_control-v0.14.0")
            second = cli._build_backup_path(real_dir, "kraut_control-v0.14.0")
        assert first != second
        assert first.name.startswith("kraut_control-v0.14.0-20261229T142422Z-")
        assert first.name.endswith(".tar.gz")

        # Existing file collision and dangling symlink collision are both skipped.
        existing = real_dir / "kraut_control-v0.14.0-20261229T142422Z-11111111.tar.gz"
        existing.write_bytes(b"old")
        dangling = real_dir / "kraut_control-v0.14.0-20261229T142422Z-22222222.tar.gz"
        dangling.symlink_to(tmp_path / "does-not-exist")
        with (
            patch("tools._ha_deploy.cli.datetime") as mock_dt,
            patch(
                "tools._ha_deploy.cli.secrets.token_hex",
                side_effect=["11111111", "22222222", "33333333"],
            ),
        ):
            mock_dt.now.return_value = fixed_now
            chosen = cli._build_backup_path(real_dir, "kraut_control-v0.14.0")
        assert chosen.name == "kraut_control-v0.14.0-20261229T142422Z-33333333.tar.gz"

        # Exhausted retry loop raises DeployRuntimeError.
        with (
            patch("tools._ha_deploy.cli.datetime") as mock_dt,
            patch("tools._ha_deploy.cli.secrets.token_hex", return_value="11111111"),
            pytest.raises(models.DeployRuntimeError, match="Could not allocate a unique backup"),
        ):
            mock_dt.now.return_value = fixed_now
            cli._build_backup_path(real_dir, "kraut_control-v0.14.0")

    def test_format_display_path_handles_inside_and_outside_repo_root(self, tmp_path: Path) -> None:
        repo = tmp_path / "repo"
        inside = repo / "tmp" / "ha-backups" / "backup.tar.gz"
        outside = tmp_path / "external" / "backup.tar.gz"
        assert cli._format_display_path(inside, repo) == "tmp/ha-backups/backup.tar.gz"
        assert cli._format_display_path(outside, repo) == str(outside)


class TestClassifyActionAndPlanRendering:
    """Tests for action classification (including blueprint-only changes) and plan rendering."""

    def test_classify_action_distinguishes_blueprint_only_changes(self, tmp_path: Path) -> None:
        src = _make_integration_tree(tmp_path / "src", version="0.14.0")
        files = archives.collect_directory_hashes(src)
        payload = models.SourcePayload(
            source_kind="local",
            source_label="Local",
            version="0.14.0",
            domain="kraut_control",
            root_dir=src,
            files=files,
        )
        installed_remote = models.RemoteState(installed=True, version="0.14.0", files=files)
        empty_diff = models.FileDiff((), (), ())
        bp_changed = models.FileDiff(added=("alerts.yaml",), modified=(), removed=())

        assert (
            cli.classify_action(payload, installed_remote, empty_diff, blueprints_diff=None)
            == "UP-TO-DATE"
        )
        assert (
            cli.classify_action(payload, installed_remote, empty_diff, blueprints_diff=empty_diff)
            == "UP-TO-DATE"
        )
        assert (
            cli.classify_action(payload, installed_remote, empty_diff, blueprints_diff=bp_changed)
            == "SYNC BLUEPRINTS"
        )

    def test_print_plan_summary_covers_compatible_ha_empty_fields_and_sanitization(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        spec = _make_spec(tmp_path)
        src = _make_integration_tree(tmp_path / "src", version="0.14.0")
        files = archives.collect_directory_hashes(src)
        payload = models.SourcePayload(
            source_kind="local",
            source_label="Local (main @ abc1234)",
            version="0.14.0",
            domain="kraut_control",
            root_dir=src,
            files=files,
        )
        remote = models.RemoteState(installed=True, version=None, files=files)
        bp_remote = models.RemoteState(installed=True, version=None, files={"alerts.yaml": "abc"})
        bp_diff = models.FileDiff(added=(), modified=("alerts.yaml",), removed=())

        # Compatible HA version (>= min_ha_version) prints no compatibility warning.
        plan_ok = models.DeployPlan(
            spec=spec,
            target_desc="local:/config",
            payload=payload,
            remote=remote,
            diff=models.FileDiff((), (), ()),
            action="SYNC BLUEPRINTS",
            ha_info=models.HaInstanceInfo(
                version="2026.12.3",
                location_name="Greenhouse",
                state="RUNNING",
                components=frozenset({"kraut_control"}),
            ),
            min_ha_version="2026.12.3",
            blueprints_remote=bp_remote,
            blueprints_diff=bp_diff,
        )
        cli._print_plan_summary(plan_ok)
        out_ok = capsys.readouterr().out
        assert "Installed   : vunknown" in out_ok
        assert "Action      : SYNC BLUEPRINTS" in out_ok
        assert "HA Instance : Greenhouse v2026.12.3 (RUNNING, integration loaded)" in out_ok
        assert "older than minimum supported" not in out_ok
        assert "Blueprints  : blueprints/automation/kraut_control (installed)" in out_ok

        # Empty HA instance fields render fallbacks cleanly without version warnings.
        plan_empty_ha = models.DeployPlan(
            spec=spec,
            target_desc="local:/config",
            payload=payload,
            remote=remote,
            diff=models.FileDiff((), (), ()),
            action="UP-TO-DATE",
            ha_info=models.HaInstanceInfo(
                version="",
                location_name="",
                state="",
                components=frozenset(),
            ),
            min_ha_version="2026.12.3",
        )
        cli._print_plan_summary(plan_empty_ha)
        out_empty = capsys.readouterr().out
        assert (
            "HA Instance : Home Assistant vunknown (unknown, integration not loaded)" in out_empty
        )
        assert "older than minimum supported" not in out_empty

        # Defensive sanitization strips ANSI escapes even on bypassed model attributes.
        unvalidated_info = object.__new__(models.HaInstanceInfo)
        object.__setattr__(unvalidated_info, "version", "\x1b[31m2026.4.0\x1b[0m")
        object.__setattr__(unvalidated_info, "location_name", "\x1b]0;pwn\x07Lab")
        object.__setattr__(unvalidated_info, "state", "RUNNING\x9b2J")
        object.__setattr__(unvalidated_info, "components", frozenset())

        plan_sanitized = models.DeployPlan(
            spec=spec,
            target_desc="local:/config",
            payload=payload,
            remote=remote,
            diff=models.FileDiff((), (), ()),
            action="UPDATE",
            ha_info=unvalidated_info,
            min_ha_version="2026.12.3",
        )
        cli._print_plan_summary(plan_sanitized)
        out_sanitized = capsys.readouterr().out
        assert "HA Instance : Lab v2026.4.0 (RUNNING, integration not loaded)" in out_sanitized
        assert "WARNING: HA v2026.4.0 is older than minimum supported v2026.12.3." in out_sanitized
        assert "\x1b" not in out_sanitized
        assert "\x9b" not in out_sanitized


class TestConfirmApplyTransportAndSecurityWarnings:
    """Tests for confirmation prompt guards, transport config validation, and API warnings."""

    def test_confirm_apply_handles_none_stdin_and_sanitizes_prompt(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("tools._ha_deploy.cli.sys.stdin", None)
        with pytest.raises(models.DeployConfigError, match="interactive terminal"):
            cli.confirm_apply("UPDATE", "kraut_control", "0.14.0", restart=False, yes=False)

        captured_prompts: list[str] = []

        def _fake_input(prompt: str) -> str:
            captured_prompts.append(prompt)
            return "YES"

        monkeypatch.setattr("tools._ha_deploy.cli.sys.stdin", MagicMock(isatty=lambda: True))
        with patch("builtins.input", side_effect=_fake_input):
            assert (
                cli.confirm_apply(
                    "\x1b[31mSYNC BLUEPRINTS\x1b[0m",
                    "kraut_control",
                    "0.14.0\x1b]0;title\x07",
                    restart=False,
                    yes=False,
                )
                is True
            )
        assert captured_prompts == [
            "Proceed with SYNC BLUEPRINTS of kraut_control v0.14.0 (no HA restart)? [y/N]: "
        ]

    def test_create_transport_defensively_validates_mismatched_configs(
        self, tmp_path: Path
    ) -> None:
        ssh_cfg = models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")

        local_with_ssh = _make_unvalidated_deploy_config(
            transport="local", config_dir=str(tmp_path), ssh=ssh_cfg
        )
        with pytest.raises(models.DeployConfigError, match="SSH settings must be None"):
            cli._create_transport(local_with_ssh)

        ssh_missing = models.DeployConfig(
            transport="ssh", config_dir="/config", ssh=None, ha_api=None
        )
        with pytest.raises(models.DeployConfigError, match="SSH configuration missing"):
            cli._create_transport(ssh_missing)

        ssh_dir_mismatch = _make_unvalidated_deploy_config(
            transport="ssh", config_dir="/other", ssh=ssh_cfg
        )
        with pytest.raises(models.DeployConfigError, match="does not match ssh.config_dir"):
            cli._create_transport(ssh_dir_mismatch)

        bad_transport = _make_unvalidated_deploy_config(
            transport="ftp", config_dir="/config", ssh=None
        )
        with pytest.raises(models.DeployConfigError, match="Unsupported deployment transport"):
            cli._create_transport(bad_transport)

    def test_warn_api_transport_security_warns_on_cleartext_http_and_disabled_tls(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        cli._warn_api_transport_security(
            models.HaApiConfig(origin="http://192.168.1.20:8123", token="tok_secret")
        )
        out_http = capsys.readouterr().out
        assert "unencrypted http:// (http://192.168.1.20:8123)" in out_http
        assert "HA_TOKEN will be sent in cleartext" in out_http
        assert "tok_secret" not in out_http

        cli._warn_api_transport_security(
            models.HaApiConfig(origin="http://127.0.0.1:8123", token="tok_secret", verify_tls=False)
        )
        out_loopback = capsys.readouterr().out
        assert "unencrypted http:// (http://127.0.0.1:8123)" in out_loopback
        assert "HA_VERIFY_TLS=false" not in out_loopback

        cli._warn_api_transport_security(
            models.HaApiConfig(origin="https://ha.local:8123", token="tok_secret", verify_tls=False)
        )
        out_insecure_tls = capsys.readouterr().out
        assert "HA_VERIFY_TLS=false disables TLS certificate verification." in out_insecure_tls
        assert "unencrypted http://" not in out_insecure_tls

        cli._warn_api_transport_security(
            models.HaApiConfig(origin="https://ha.local:8123", token="tok_secret", verify_tls=True)
        )
        assert capsys.readouterr().out == ""


class TestRestartAndVerifyEdgeCases:
    """Tests for sub-second timeouts, /api/error_log degradation, and HA CLI sanitization."""

    def test_restart_via_api_formats_subsecond_timeout_and_sanitizes_errors_and_logs(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        spec = _make_spec(tmp_path)
        transport = MagicMock(spec=models.Transport)
        api = MagicMock(spec=ha_api.HaApiClient)

        with pytest.raises(models.DeployConfigError, match="finite positive"):
            cli.perform_restart_and_verify(
                spec, api, transport, was_installed=True, timeout_seconds=0.0
            )

        # Invalid config with errors=None prints explicit fallback instead of "None".
        api.check_config.return_value = (False, None)
        assert (
            cli.perform_restart_and_verify(
                spec, api, transport, was_installed=True, timeout_seconds=0.5
            )
            == 1
        )
        err_none = capsys.readouterr().err
        assert "No error details returned." in err_none
        assert "\nNone" not in err_none

        # Invalid config with ANSI escapes in errors is sanitized.
        api.check_config.return_value = (
            False,
            "\x1b[31mInvalid YAML\x1b[0m\r\n\x1b]0;pwn\x07line 2",
        )
        assert (
            cli.perform_restart_and_verify(
                spec, api, transport, was_installed=True, timeout_seconds=0.5
            )
            == 1
        )
        err_ansi = capsys.readouterr().err
        assert "Invalid YAML\nline 2" in err_ansi
        assert "\x1b" not in err_ansi

        # Sub-second timeout prints "0.5s" (not "0s") and slices/sanitizes > 15 log lines.
        api.check_config.return_value = (True, None)
        api.trigger_restart.return_value = True
        api.get_domain_error_lines.return_value = [
            f"\x1b[33mWARNING line {idx}\x1b[0m\x07" for idx in range(1, 20)
        ]
        with patch(
            "tools._ha_deploy.cli.wait_for_ha_restart",
            return_value=models.HaInstanceInfo("", "Home", "", frozenset({"kraut_control"})),
        ):
            assert (
                cli.perform_restart_and_verify(
                    spec, api, transport, was_installed=True, timeout_seconds=0.5
                )
                == 0
            )
        out_ok = capsys.readouterr().out
        assert "(timeout 0.5s)" in out_ok
        assert "(timeout 0s)" not in out_ok
        assert "Home Assistant vunknown is back online (state=unknown)." in out_ok
        assert (
            "Found 19 warning/error log line(s) for kraut_control (via /api/error_log):" in out_ok
        )
        assert "4 earlier line(s) omitted; showing last 15" in out_ok
        assert "WARNING line 4" not in out_ok
        assert "WARNING line 5" in out_ok
        assert "WARNING line 19" in out_ok
        assert "\x1b" not in out_ok
        assert "\x07" not in out_ok

    def test_restart_via_api_falls_back_to_ha_core_logs_on_404_410(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        spec = _make_spec(tmp_path)
        transport = MagicMock(spec=models.Transport)
        api = MagicMock(spec=ha_api.HaApiClient)
        api.check_config.return_value = (True, None)
        api.trigger_restart.return_value = False
        api.get_domain_error_lines.return_value = None

        running = models.HaInstanceInfo(
            "2026.12.3", "Home", "RUNNING", frozenset({"kraut_control"})
        )

        # 1. ha core logs succeeds with a matching domain warning (redacting secrets too).
        transport.run_ha_cli.return_value = (
            0,
            "2026-12-24 23:00:03 ERROR [custom_components.kraut_control] Token tok_secret_99 failed\n",
            "",
        )
        with patch("tools._ha_deploy.cli.wait_for_ha_restart", return_value=running):
            rc = cli.perform_restart_and_verify(
                spec,
                api,
                transport,
                was_installed=True,
                timeout_seconds=30.0,
                secrets=("tok_secret_99",),
            )
        assert rc == 0
        transport.run_ha_cli.assert_called_with(
            ["core", "logs"], timeout=models.SSH_TIMEOUT_SECONDS
        )
        out_fallback = capsys.readouterr().out
        assert "(via ha core logs)" in out_fallback
        assert "Token *** failed" in out_fallback
        assert "tok_secret_99" not in out_fallback

        # 2. ha core logs succeeds with clean output.
        transport.run_ha_cli.return_value = (
            0,
            "2026-12-24 23:00:03 INFO [homeassistant.core] OK\n",
            "",
        )
        with patch("tools._ha_deploy.cli.wait_for_ha_restart", return_value=running):
            assert (
                cli.perform_restart_and_verify(
                    spec, api, transport, was_installed=True, timeout_seconds=30.0
                )
                == 0
            )
        assert (
            "Error log check clean: no warnings/errors for kraut_control (via ha core logs)."
            in (capsys.readouterr().out)
        )

        # 3. ha core logs unavailable (None), non-zero exit, or raises DeployRuntimeError -> skip NOTE.
        for side_effect in (
            [None],
            [(1, "", "permission denied")],
            models.DeployRuntimeError("ssh timeout"),
        ):
            transport.run_ha_cli.side_effect = side_effect
            with patch("tools._ha_deploy.cli.wait_for_ha_restart", return_value=running):
                assert (
                    cli.perform_restart_and_verify(
                        spec, api, transport, was_installed=True, timeout_seconds=30.0
                    )
                    == 0
                )
            assert "Post-restart log check skipped" in capsys.readouterr().out

    def test_restart_via_api_degrades_error_log_failure_to_warning(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        spec = _make_spec(tmp_path)
        transport = MagicMock(spec=models.Transport)
        api = MagicMock(spec=ha_api.HaApiClient)
        api.check_config.return_value = (True, None)
        api.trigger_restart.return_value = False
        api.get_domain_error_lines.side_effect = models.DeployRuntimeError(
            "GET /api/error_log returned HTTP 404 \x1b[31mNot Found\x1b[0m"
        )

        with patch(
            "tools._ha_deploy.cli.wait_for_ha_restart",
            return_value=models.HaInstanceInfo(
                "2026.12.3", "Home", "RUNNING", frozenset({"kraut_control"})
            ),
        ):
            rc = cli.perform_restart_and_verify(
                spec, api, transport, was_installed=True, timeout_seconds=30.0
            )
        assert rc == 0
        out = capsys.readouterr().out
        assert "post-restart /api/error_log check failed" in out
        assert "HTTP 404 Not Found" in out
        assert "\x1b" not in out

        # Empty error message falls back to exception class name cleanly.
        api.get_domain_error_lines.side_effect = models.DeployRuntimeError("")
        with patch(
            "tools._ha_deploy.cli.wait_for_ha_restart",
            return_value=models.HaInstanceInfo(
                "2026.12.3", "Home", "RUNNING", frozenset({"kraut_control"})
            ),
        ):
            rc_empty = cli.perform_restart_and_verify(
                spec, api, transport, was_installed=True, timeout_seconds=30.0
            )
        assert rc_empty == 0
        assert "DeployRuntimeError" in capsys.readouterr().out

    def test_restart_via_ha_cli_sanitizes_output_and_handles_missing_restart_cli(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        spec = _make_spec(tmp_path)
        transport = MagicMock(spec=models.Transport)

        # Escape sequences in stderr of 'ha core check' are stripped.
        transport.run_ha_cli.return_value = (
            1,
            "",
            "\x1b[31mConfig invalid\x1b[0m\r\n\x1b]0;spoof\x07details",
        )
        assert (
            cli.perform_restart_and_verify(
                spec, None, transport, was_installed=True, timeout_seconds=30.0
            )
            == 1
        )
        err_check = capsys.readouterr().err
        assert "Config invalid\ndetails" in err_check
        assert "\x1b" not in err_check
        assert "\x07" not in err_check

        # Escape-only stderr falls back to sanitized stdout.
        transport.run_ha_cli.return_value = (1, "\x1b[33mstdout reason\x1b[0m", "\x1b[31m\x1b[0m")
        assert (
            cli.perform_restart_and_verify(
                spec, None, transport, was_installed=True, timeout_seconds=30.0
            )
            == 1
        )
        err_stdout = capsys.readouterr().err
        assert "stdout reason" in err_stdout
        assert "\x1b" not in err_stdout

        # Completely empty output falls back to exit status.
        transport.run_ha_cli.return_value = (2, "", "")
        assert (
            cli.perform_restart_and_verify(
                spec, None, transport, was_installed=True, timeout_seconds=30.0
            )
            == 1
        )
        assert "exit status 2" in capsys.readouterr().err

        # 'ha core restart' returning None fails cleanly.
        transport.run_ha_cli.side_effect = [(0, "ok", ""), None]
        assert (
            cli.perform_restart_and_verify(
                spec, None, transport, was_installed=True, timeout_seconds=30.0
            )
            == 1
        )
        assert "'ha' CLI is unavailable" in capsys.readouterr().err

        # 'ha core restart' failure sanitizes stderr and falls back to stdout / exit status.
        transport.run_ha_cli.side_effect = [
            (0, "ok", ""),
            (3, "\x9b31mrestart stdout\x9b0m", "\x1b]0;title\x07"),
        ]
        assert (
            cli.perform_restart_and_verify(
                spec, None, transport, was_installed=True, timeout_seconds=30.0
            )
            == 1
        )
        err_restart = capsys.readouterr().err
        assert "restart stdout" in err_restart
        assert "\x1b" not in err_restart
        assert "\x9b" not in err_restart


class TestFlagValidationAndOfflineEnvLoading:
    """Tests for --timeout flag rules, Sequence argv, and --offline --release .env loading."""

    @pytest.mark.parametrize(
        ("argv", "expected_err"),
        [
            (["--timeout", "60"], "--timeout requires --restart"),
            (["--apply", "--timeout", "60"], "--timeout requires --restart"),
            (["--offline", "--timeout", "60"], "--timeout cannot be combined with --offline"),
            (["--apply", "--restart", "--timeout", "-1"], "finite positive"),
            (["--apply", "--restart", "--timeout", "0"], "finite positive"),
            (["--apply", "--restart", "--timeout", "nan"], "finite positive"),
            (["--apply", "--restart", "--timeout", "inf"], "finite positive"),
            (["--apply", "--restart", "--timeout=-inf"], "finite positive"),
        ],
    )
    def test_timeout_flag_validation_rejects_invalid_combinations(
        self,
        tmp_path: Path,
        argv: list[str],
        expected_err: str,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        spec = _make_spec(tmp_path)
        assert cli.main(spec, argv) == 2
        assert expected_err in capsys.readouterr().err

    def test_main_accepts_tuple_argv_rejects_bare_str_and_sanitizes_errors(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        spec = _make_spec(repo)

        # Sequence[str] tuple works cleanly.
        assert cli.main(spec, ("--offline",)) == 0
        assert "Offline dry run OK" in capsys.readouterr().out

        # Bare string argv is rejected with exit code 2 instead of splitting characters.
        assert cli.main(spec, "--offline") == 2
        assert "not a single string" in capsys.readouterr().err

        # ANSI escapes in exception messages are sanitized; empty error falls back to class name.
        with patch(
            "tools._ha_deploy.cli._prepare_source_payload",
            side_effect=models.DeployConfigError("\x1b[31mbad cfg\x1b[0m"),
        ):
            assert cli.main(spec, ["--offline"]) == 2
        err_cfg = capsys.readouterr().err
        assert "CONFIG ERROR: bad cfg" in err_cfg
        assert "\x1b" not in err_cfg

        with patch(
            "tools._ha_deploy.cli._prepare_source_payload",
            side_effect=models.DeployRuntimeError(""),
        ):
            assert cli.main(spec, ["--offline"]) == 1
        assert "ERROR: DeployRuntimeError" in capsys.readouterr().err

    def test_offline_release_loads_dotenv_for_github_only(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        src = _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(repo, version="0.14.0")
        (repo / ".env").write_text("GITHUB_TOKEN=dotenv-gh-tok\n", encoding="utf-8")
        spec = _make_spec(repo)
        files = archives.collect_directory_hashes(src)
        fake_payload = models.SourcePayload(
            source_kind="release",
            source_label="GitHub Release v0.14.0",
            version="0.14.0",
            domain="kraut_control",
            root_dir=src,
            files=files,
        )

        # --offline --release (default GitHub source) loads repo .env for GITHUB_TOKEN.
        with patch(
            "tools._ha_deploy.cli.prepare_github_release_payload",
            return_value=fake_payload,
        ) as mock_gh:
            assert cli.main(spec, ["--offline", "--release"]) == 0
        passed_env = mock_gh.call_args.kwargs["env_values"]
        assert passed_env is not None
        assert passed_env["GITHUB_TOKEN"] == "dotenv-gh-tok"
        assert "Offline dry run OK" in capsys.readouterr().out

        # Missing repo .env does NOT fail --offline --release.
        (repo / ".env").unlink()
        with patch(
            "tools._ha_deploy.cli.prepare_github_release_payload",
            return_value=fake_payload,
        ) as mock_gh_no_env:
            assert cli.main(spec, ["--offline", "--release"]) == 0
        assert mock_gh_no_env.call_args.kwargs["env_values"] is not None

        # Broken repo .env is NOT touched by --offline --release --release-source git or local --offline.
        (repo / ".env").write_text("BROKEN_LINE_WITHOUT_EQUALS\n", encoding="utf-8")
        with patch(
            "tools._ha_deploy.cli.prepare_git_release_payload",
            return_value=fake_payload,
        ) as mock_git:
            assert cli.main(spec, ["--offline", "--release", "--release-source", "git"]) == 0
        mock_git.assert_called_once()
        assert cli.main(spec, ["--offline", "--blueprints"]) == 0

    def test_prepare_source_payload_accepts_readonly_mapping_env_values(
        self, tmp_path: Path
    ) -> None:
        spec = _make_spec(tmp_path)
        parser = cli._build_parser(spec)
        ro_env = MappingProxyType({"GITHUB_TOKEN": "tok"})
        with patch("tools._ha_deploy.cli.prepare_github_release_payload") as mock_gh:
            cli._prepare_source_payload(
                spec, parser.parse_args(["--release"]), tmp_path, env_values=ro_env
            )
        assert mock_gh.call_args.kwargs["env_values"] is ro_env


class TestEndToEndOrchestrationFlows:
    """End-to-end orchestration tests for blueprints, backups, cleartext HTTP, and timeouts."""

    def test_blueprint_only_dry_run_apply_and_force_labels(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(repo, version="0.14.0")
        spec = _make_spec(repo)

        ha_config = tmp_path / "ha_cfg"
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(ha_config, version="0.13.0")

        # Dry run labels blueprint-only changes as SYNC BLUEPRINTS instead of UP-TO-DATE.
        assert (
            cli.main(
                spec,
                [
                    "--transport",
                    "local",
                    "--config-dir",
                    str(ha_config),
                    "--no-api",
                    "--blueprints",
                ],
            )
            == 0
        )
        dry_out = capsys.readouterr().out
        assert "Action      : SYNC BLUEPRINTS" in dry_out
        assert "Action      : UP-TO-DATE" not in dry_out

        # Interactive --apply prompts with SYNC BLUEPRINTS (not REDEPLOY) and skips integration deploy.
        prompts: list[str] = []

        def _accept_prompt(prompt: str) -> str:
            prompts.append(prompt)
            return "y"

        monkeypatch.setattr("tools._ha_deploy.cli.sys.stdin", MagicMock(isatty=lambda: True))
        with (
            patch("builtins.input", side_effect=_accept_prompt),
            patch.object(transports.LocalTransport, "deploy_archive") as mock_deploy_integ,
        ):
            assert (
                cli.main(
                    spec,
                    [
                        "--transport",
                        "local",
                        "--config-dir",
                        str(ha_config),
                        "--no-api",
                        "--blueprints",
                        "--apply",
                    ],
                )
                == 0
            )
        mock_deploy_integ.assert_not_called()
        assert len(prompts) == 1
        assert "Proceed with SYNC BLUEPRINTS of kraut_control" in prompts[0]
        assert "REDEPLOY" not in prompts[0]

        # When only blueprints change AND --force is passed, effective action is REDEPLOY.
        _make_blueprints_tree(repo, version="0.15.0")
        prompts.clear()
        with patch("builtins.input", side_effect=_accept_prompt):
            assert (
                cli.main(
                    spec,
                    [
                        "--transport",
                        "local",
                        "--config-dir",
                        str(ha_config),
                        "--no-api",
                        "--blueprints",
                        "--apply",
                        "--force",
                    ],
                )
                == 0
            )
        assert len(prompts) == 1
        assert "Proceed with REDEPLOY of kraut_control" in prompts[0]
        force_out = capsys.readouterr().out
        assert "Successfully deployed kraut_control v0.14.0 (REDEPLOY)." in force_out
        assert "Successfully synced blueprints" in force_out

    def test_blueprint_backup_false_warns_clearly_and_completes_sync(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(repo, version="0.14.0")
        spec = _make_spec(repo)

        ha_config = tmp_path / "ha_cfg"
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.14.0")
        # Remote blueprints directory exists but contains only a symlink (backup_subdir returns False).
        remote_bp = ha_config / "blueprints" / "automation" / "kraut_control"
        remote_bp.mkdir(parents=True)
        outside_file = tmp_path / "outside.yaml"
        outside_file.write_text("dummy: true\n", encoding="utf-8")
        (remote_bp / "stray_link.yaml").symlink_to(outside_file)

        assert (
            cli.main(
                spec,
                [
                    "--transport",
                    "local",
                    "--config-dir",
                    str(ha_config),
                    "--no-api",
                    "--blueprints",
                    "--apply",
                    "--yes",
                ],
            )
            == 0
        )
        out = capsys.readouterr().out
        assert (
            "WARNING: Remote blueprints directory disappeared or contained no regular files" in out
        )
        assert "no blueprint backup archive was saved" in out
        assert "Successfully synced blueprints" in out
        assert not list(spec.backup_dir.glob("kraut_control-blueprints-*.tar.gz"))
        assert (remote_bp / "alerts.yaml").is_file()

    def test_fresh_install_no_backup_collision_avoidance_and_safe_version_filename(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(repo, version="0.14.0")
        spec = _make_spec(repo)
        ha_config = tmp_path / "ha_cfg"
        ha_config.mkdir()

        # Fresh install (--apply when not yet installed) skips backup cleanly.
        assert (
            cli.main(
                spec,
                [
                    "--transport",
                    "local",
                    "--config-dir",
                    str(ha_config),
                    "--no-api",
                    "--blueprints",
                    "--apply",
                    "--yes",
                ],
            )
            == 0
        )
        assert not spec.backup_dir.exists()
        assert (ha_config / "custom_components" / "kraut_control" / "manifest.json").is_file()

        # --no-backup skips backups even when updating an existing install and blueprints.
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.15.0")
        _make_blueprints_tree(repo, version="0.15.0")
        assert (
            cli.main(
                spec,
                [
                    "--transport",
                    "local",
                    "--config-dir",
                    str(ha_config),
                    "--no-api",
                    "--blueprints",
                    "--apply",
                    "--yes",
                    "--no-backup",
                ],
            )
            == 0
        )
        assert not spec.backup_dir.exists()

        # Two rapid deploys within the same UTC second create distinct backups and sanitize '..' in version.
        (ha_config / "custom_components" / "kraut_control" / "manifest.json").write_text(
            json.dumps({"domain": "kraut_control", "version": "../../0.14..0"}), encoding="utf-8"
        )
        fixed_now = datetime(2026, 12, 29, 14, 24, 22, tzinfo=UTC)
        with patch("tools._ha_deploy.cli.datetime") as mock_dt:
            mock_dt.now.return_value = fixed_now
            assert (
                cli.main(
                    spec,
                    [
                        "--transport",
                        "local",
                        "--config-dir",
                        str(ha_config),
                        "--no-api",
                        "--apply",
                        "--force",
                        "--yes",
                    ],
                )
                == 0
            )
            (ha_config / "custom_components" / "kraut_control" / "manifest.json").write_text(
                json.dumps({"domain": "kraut_control", "version": "../../0.14..0"}),
                encoding="utf-8",
            )
            assert (
                cli.main(
                    spec,
                    [
                        "--transport",
                        "local",
                        "--config-dir",
                        str(ha_config),
                        "--no-api",
                        "--apply",
                        "--force",
                        "--yes",
                    ],
                )
                == 0
            )
        backups = sorted(spec.backup_dir.glob("kraut_control-v0.14_0-20261229T142422Z-*.tar.gz"))
        assert len(backups) == 2
        assert backups[0] != backups[1]
        capsys.readouterr()

    def test_main_cleartext_http_warning_and_custom_subsecond_restart_timeout(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        spec = _make_spec(repo)
        ha_config = tmp_path / "ha_cfg"
        ha_config.mkdir()

        env_file = tmp_path / "http.env"
        env_file.write_text(
            f"DEPLOY_TRANSPORT=local\n"
            f"HA_CONFIG_DIR={ha_config}\n"
            f"HA_URL=http://192.168.1.20:8123\n"
            f"HA_TOKEN=secret_token_value\n",
            encoding="utf-8",
        )

        mock_api = MagicMock(spec=ha_api.HaApiClient)
        mock_api.check_api_root.return_value = "API running."
        mock_api.get_instance_info.return_value = models.HaInstanceInfo(
            version="2026.12.3",
            location_name="Home",
            state="RUNNING",
            components=frozenset(),
        )

        with (
            patch("tools._ha_deploy.cli.HaApiClient", return_value=mock_api),
            patch(
                "tools._ha_deploy.cli.perform_restart_and_verify", return_value=0
            ) as mock_restart,
        ):
            rc = cli.main(
                spec,
                [
                    "--env-file",
                    str(env_file),
                    "--apply",
                    "--yes",
                    "--restart",
                    "--timeout",
                    "0.5",
                ],
            )
        assert rc == 0
        out = capsys.readouterr().out
        assert "unencrypted http:// (http://192.168.1.20:8123)" in out
        assert "secret_token_value" not in out
        assert mock_restart.call_args.kwargs["timeout_seconds"] == 0.5

    def test_backup_and_deploy_integration_rejects_missing_manifest(self, tmp_path: Path) -> None:
        spec = _make_spec(tmp_path)
        src = tmp_path / "src"
        src.mkdir()
        (src / "__init__.py").write_text("x = 1\n", encoding="utf-8")
        payload = models.SourcePayload(
            source_kind="local",
            source_label="Local",
            version="0.14.0",
            domain="kraut_control",
            root_dir=src,
            files={"__init__.py": "abc123"},
        )
        remote = models.RemoteState(installed=False, version=None, files={})
        transport = MagicMock(spec=models.Transport)

        with pytest.raises(models.DeployConfigError, match="missing manifest.json"):
            cli._backup_and_deploy_integration(
                spec,
                transport,
                payload,
                remote,
                effective_action="INSTALL",
                no_backup=False,
            )

    def test_cli_wide_secret_redaction_and_rollback_hints_on_failure(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.15.0")
        _make_blueprints_tree(repo, version="0.15.0")
        spec = _make_spec(repo)

        ha_config = tmp_path / "ha_cfg"
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(ha_config, version="0.14.0")

        # 1. _collect_secrets gathers tokens & SSH password (including URL-encoded forms) and ignores blanks.
        monkeypatch.setenv("GH_TOKEN", "  gh_env_tok+1  ")
        collected = cli._collect_secrets(
            {"HA_TOKEN": "ha/tok+2", "SSH_PASSWORD": "   ", "GITHUB_TOKEN": ""},
            models.DeployConfig(
                transport="ssh",
                config_dir="/config",
                ssh=models.SshConfig(
                    host="ha.local",
                    port=22,
                    user="root",
                    config_dir="/config",
                    password="pw!secret",
                ),
                ha_api=models.HaApiConfig(origin="https://ha.local:8123", token="cfg_tok_3"),
            ),
        )
        assert "gh_env_tok+1" in collected
        assert "gh_env_tok%2B1" in collected
        assert "ha/tok+2" in collected
        assert "ha%2Ftok%2B2" in collected
        assert "pw!secret" in collected
        assert "cfg_tok_3" in collected

        # 2. Deploy failure after pre-deploy backup prints rollback hint and redacts secrets on stderr.
        env_file = tmp_path / "secret.env"
        env_file.write_text(
            f"DEPLOY_TRANSPORT=local\nHA_CONFIG_DIR={ha_config}\nHA_TOKEN=tok_super_secret\n",
            encoding="utf-8",
        )
        with patch.object(
            transports.LocalTransport,
            "deploy_archive",
            side_effect=models.DeployRuntimeError(
                "swap failed with tok_super_secret and Bearer extra_tok"
            ),
        ):
            rc_deploy_fail = cli.main(
                spec,
                ["--env-file", str(env_file), "--no-api", "--apply", "--yes"],
            )
        assert rc_deploy_fail == 1
        err_deploy = capsys.readouterr().err
        assert "NOTE: Pre-deploy backup is saved at tmp/ha-backups/" in err_deploy
        assert "--rollback " in err_deploy
        assert "tok_super_secret" not in err_deploy
        assert "extra_tok" not in err_deploy
        assert "Bearer ***" in err_deploy

        # 3. Blueprint deploy failure after integration & blueprint backups prints both recovery hints.
        orig_deploy_subdir = transports.LocalTransport.deploy_subdir_archive

        def _fail_only_blueprints(
            self: transports.LocalTransport,
            rel_subdir: str,
            archive_bytes: bytes,
            expected_file_count: int,
            check_file: str,
            check_sha256: str,
        ) -> None:
            if rel_subdir.startswith("blueprints/"):
                raise models.DeployRuntimeError("blueprint swap failed")
            orig_deploy_subdir(
                self, rel_subdir, archive_bytes, expected_file_count, check_file, check_sha256
            )

        with patch.object(
            transports.LocalTransport,
            "deploy_subdir_archive",
            autospec=True,
            side_effect=_fail_only_blueprints,
        ):
            rc_bp_fail = cli.main(
                spec,
                ["--env-file", str(env_file), "--no-api", "--blueprints", "--apply", "--yes"],
            )
        assert rc_bp_fail == 1
        err_bp = capsys.readouterr().err
        assert "NOTE: Pre-deploy blueprints backup is saved at tmp/ha-backups/" in err_bp
        assert "NOTE: Pre-deploy backup is saved at tmp/ha-backups/" in err_bp

        # 3b. Blueprint deploy failure with --no-backup skips backup hints cleanly.
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.14.0")
        with patch.object(
            transports.LocalTransport,
            "deploy_subdir_archive",
            autospec=True,
            side_effect=_fail_only_blueprints,
        ):
            rc_bp_no_bak = cli.main(
                spec,
                [
                    "--env-file",
                    str(env_file),
                    "--no-api",
                    "--blueprints",
                    "--no-backup",
                    "--apply",
                    "--yes",
                ],
            )
        assert rc_bp_no_bak == 1
        err_bp_no_bak = capsys.readouterr().err
        assert "NOTE: Pre-deploy" not in err_bp_no_bak
        assert "ERROR: blueprint swap failed" in err_bp_no_bak

        # 4. Restart failure returning non-zero prints rollback hint when backup was created.
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.14.0")
        with patch("tools._ha_deploy.cli.perform_restart_and_verify", return_value=1):
            rc_restart_fail = cli.main(
                spec,
                ["--env-file", str(env_file), "--no-api", "--apply", "--yes", "--restart"],
            )
        assert rc_restart_fail == 1
        assert "NOTE: Pre-deploy backup is saved at tmp/ha-backups/" in capsys.readouterr().err

        # 5. DeployConfigError also redacts configured secrets.
        with patch(
            "tools._ha_deploy.cli._prepare_source_payload",
            side_effect=models.DeployConfigError("bad cfg mentioning tok_super_secret"),
        ):
            assert cli.main(spec, ["--env-file", str(env_file), "--no-api"]) == 2
        err_cfg = capsys.readouterr().err
        assert "tok_super_secret" not in err_cfg
        assert "bad cfg mentioning ***" in err_cfg
