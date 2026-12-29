"""Offline unit tests for tools/deploy_ha.py and tools/_ha_deploy/."""

from __future__ import annotations

import hashlib
import http.client
import io
import json
import os
import runpy
import shlex
import ssl
import stat
import subprocess
import sys
import tarfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

import pytest

from tools import deploy_ha
from tools._ha_deploy import archives, cli, config, ha_api, models, sources, transports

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
    """Clear deployment-related environment variables so tests do not depend on host shell state."""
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
    bundle_dir = root / "frontend" / "bundle" / "chunks"
    bundle_dir.mkdir(parents=True, exist_ok=True)
    (root / "frontend" / "bundle" / "kraut-control-strategy.js").write_text(
        f"// entry {version}\n", encoding="utf-8"
    )
    (bundle_dir / f"chunk-{version}.js").write_text(f"// chunk {version}\n", encoding="utf-8")
    for rel, content in (extra_files or {}).items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    return root


def _make_blueprints_tree(root: Path, *, version: str = "0.14.0") -> Path:
    bp_dir = root / "blueprints" / "automation" / "kraut_control"
    bp_dir.mkdir(parents=True, exist_ok=True)
    (bp_dir / "critical_safety_alerts.yaml").write_text(
        f"blueprint:\n  name: Critical Safety Alerts {version}\n", encoding="utf-8"
    )
    (bp_dir / "ai_grow_check.yaml").write_text(
        f"blueprint:\n  name: AI Grow Check {version}\n", encoding="utf-8"
    )
    return bp_dir


def _make_spec(
    repo_root: Path,
    *,
    blueprints_relpath: str | None = "blueprints/automation/kraut_control",
    bundle_check_cmd: tuple[str, ...] = (),
    frontend_build_cmd: tuple[str, ...] = (),
) -> models.DeploySpec:
    return models.DeploySpec(
        domain="kraut_control",
        display_name="KrautControl",
        github_repo="manndreas/kraut-control",
        release_asset_prefix="kraut-control",
        source_relpath="custom_components/kraut_control",
        blueprints_relpath=blueprints_relpath,
        bundle_check_cmd=bundle_check_cmd,
        frontend_build_cmd=frontend_build_cmd,
        repo_root=repo_root,
    )


def _build_release_zip(
    zip_path: Path,
    *,
    version: str = "0.14.0",
    domain: str = "kraut_control",
    prefix: str = "",
    include_blueprints: bool = True,
) -> Path:
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        base = f"{prefix}custom_components/{domain}"
        manifest = json.dumps({"domain": domain, "name": "KrautControl", "version": version})
        zf.writestr(f"{base}/manifest.json", manifest + "\n")
        zf.writestr(f"{base}/__init__.py", f'VERSION = "{version}"\n')
        zf.writestr(f"{prefix}hacs.json", json.dumps({"homeassistant": "2026.12.3"}))
        if include_blueprints:
            zf.writestr(
                f"{prefix}blueprints/automation/{domain}/critical_safety_alerts.yaml",
                f"blueprint:\n  name: Critical Safety Alerts {version}\n",
            )
    return zip_path


def _make_http_error(url: str, code: int, msg: str, body: bytes = b"") -> urllib.error.HTTPError:
    return urllib.error.HTTPError(url, code, msg, http.client.HTTPMessage(), io.BytesIO(body))


class _FakeHttpResponse:
    """Minimal context-manager HTTP response double for urllib opener tests."""

    def __init__(self, status: int, body: str | bytes) -> None:
        self.status = status
        self._body = body.encode("utf-8") if isinstance(body, str) else body

    def read(self, size: int = -1) -> bytes:
        if size < 0:
            return self._body
        return self._body[:size]

    def __enter__(self) -> _FakeHttpResponse:
        return self

    def __exit__(self, *args: object) -> None:
        return None


class TestModelsAndSpec:
    """Tests for DeploySpec validation and shared model helpers."""

    @pytest.mark.parametrize(
        ("kwargs", "match"),
        [
            ({"domain": "bad-domain"}, "Invalid integration domain"),
            ({"domain": "_private"}, "Invalid integration domain"),
            ({"domain": "trailing_"}, "Invalid integration domain"),
            ({"domain": ".."}, "Invalid integration domain"),
            ({"domain": "kraut_control\n"}, "Invalid integration domain"),
            ({"display_name": ""}, "Invalid display_name"),
            ({"display_name": "   "}, "Invalid display_name"),
            ({"display_name": "Kraut\nControl"}, "Invalid display_name"),
            ({"display_name": "Kraut\x1b[31m"}, "Invalid display_name"),
            ({"github_repo": "not-a-repo"}, "Invalid github_repo"),
            ({"github_repo": "../.."}, "Invalid github_repo"),
            ({"github_repo": "./."}, "Invalid github_repo"),
            ({"github_repo": "owner/.."}, "Invalid github_repo"),
            ({"github_repo": "owner/."}, "Invalid github_repo"),
            ({"github_repo": "../repo"}, "Invalid github_repo"),
            ({"github_repo": "./repo"}, "Invalid github_repo"),
            ({"github_repo": "owner/.hidden"}, "Invalid github_repo"),
            ({"github_repo": ".hidden/repo"}, "Invalid github_repo"),
            ({"github_repo": "owner/foo..bar"}, "Invalid github_repo"),
            ({"github_repo": "owner/repo."}, "Invalid github_repo"),
            ({"github_repo": "-owner/repo"}, "Invalid github_repo"),
            ({"github_repo": "owner/-repo"}, "Invalid github_repo"),
            ({"github_repo": "owner/repo\n"}, "Invalid github_repo"),
            ({"release_asset_prefix": "bad prefix!"}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": ".."}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": "."}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": ".hidden"}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": "foo..bar"}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": "foo."}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": "-flag"}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": "flag-"}, "Invalid release_asset_prefix"),
            ({"release_asset_prefix": "kraut\n"}, "Invalid release_asset_prefix"),
            ({"source_relpath": ""}, "Invalid source_relpath"),
            ({"source_relpath": "/abs/path"}, "Invalid source_relpath"),
            ({"source_relpath": "../escape"}, "Invalid source_relpath"),
            ({"source_relpath": "."}, "Invalid source_relpath"),
            ({"source_relpath": "./custom_components"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components/.hidden"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components/foo..bar"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components/foo."}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components\\..\\etc"}, "Invalid source_relpath"),
            ({"source_relpath": "C:custom_components"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components/kraut_control/"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components//kraut_control"}, "Invalid source_relpath"),
            ({"source_relpath": "-flag/kraut_control"}, "Invalid source_relpath"),
            ({"source_relpath": ":(top)custom_components"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components/ kraut"}, "Invalid source_relpath"),
            ({"source_relpath": "custom_components/kraut\n"}, "Invalid source_relpath"),
            ({"blueprints_relpath": "../escape"}, "Invalid blueprints_relpath"),
            ({"blueprints_relpath": "other/path"}, "Invalid blueprints_relpath"),
            ({"blueprints_relpath": "other/automation/kraut"}, "Invalid blueprints_relpath"),
            ({"blueprints_relpath": "blueprints/"}, "Invalid blueprints_relpath"),
            ({"blueprints_relpath": "blueprints/automation"}, "Invalid blueprints_relpath"),
            ({"blueprints_relpath": "blueprints/automation/.."}, "Invalid blueprints_relpath"),
            ({"blueprints_relpath": "blueprints/automation/.hidden"}, "Invalid blueprints_relpath"),
            ({"bundle_check_cmd": "node build.mjs"}, "expected tuple"),
            ({"bundle_check_cmd": ("   ",)}, "empty executable"),
            ({"bundle_check_cmd": ("node", "")}, "Invalid bundle_check_cmd"),
            ({"bundle_check_cmd": ("node", "build\n.mjs")}, "Invalid bundle_check_cmd"),
            ({"frontend_build_cmd": ("node", "build\x00.mjs")}, "Invalid frontend_build_cmd"),
            ({"repo_root": Path("bad\x00repo")}, "control characters"),
        ],
    )
    def test_deploy_spec_rejects_invalid_fields(self, kwargs: dict[str, Any], match: str) -> None:
        base: dict[str, Any] = {
            "domain": "kraut_control",
            "display_name": "KrautControl",
            "github_repo": "manndreas/kraut-control",
            "release_asset_prefix": "kraut-control",
            "source_relpath": "custom_components/kraut_control",
        }
        base.update(kwargs)
        with pytest.raises(models.DeployConfigError, match=match):
            models.DeploySpec(**base)

    def test_deploy_spec_rejects_symlink_repo_root_and_accepts_valid_slugs(
        self, tmp_path: Path
    ) -> None:
        real_repo = tmp_path / "real_repo"
        real_repo.mkdir()
        sym_repo = tmp_path / "sym_repo"
        sym_repo.symlink_to(real_repo)

        with pytest.raises(models.DeployConfigError, match="symbolic link"):
            _make_spec(sym_repo)

        compact = models.DeploySpec(
            domain="a",
            display_name="Integration A",
            github_repo="a/b.io",
            release_asset_prefix="a.b",
            source_relpath="src",
            repo_root=real_repo,
        )
        assert compact.backup_dir == real_repo / "tmp" / "ha-backups"
        assert compact.release_cache_dir == real_repo / "tmp" / "ha-releases"

    def test_deploy_spec_paths_and_file_diff(self, tmp_path: Path) -> None:
        spec = _make_spec(tmp_path)
        assert spec.backup_dir == tmp_path / "tmp" / "ha-backups"
        assert spec.release_cache_dir == tmp_path / "tmp" / "ha-releases"
        assert not models.FileDiff((), (), ()).has_changes
        assert models.FileDiff(("a.py",), (), ()).has_changes

    @pytest.mark.parametrize(
        ("kwargs", "match"),
        [
            ({"origin": ""}, "Invalid origin"),
            ({"origin": " https://ha.local"}, "Invalid origin"),
            ({"origin": "https://ha.local\n"}, "Invalid origin"),
            ({"origin": "ftp://ha.local"}, "http:// or https://"),
            ({"origin": "HTTP://ha.local"}, "http:// or https://"),
            ({"origin": "https://[ha.local]"}, "Invalid origin"),
            ({"origin": "https://[127.0.0.1]"}, "Invalid origin"),
            ({"origin": "https://ha.local:99999"}, "Invalid origin"),
            ({"origin": "https://ha.local:abc"}, "Invalid origin"),
            ({"origin": "https://ha.local:0"}, "Invalid port"),
            ({"origin": "https://"}, "Invalid origin"),
            ({"origin": "https://user:pw@ha.local"}, "credentials"),
            ({"origin": "https://@ha.local"}, "credentials"),
            ({"origin": "https://ha.local:"}, "empty port"),
            ({"origin": "https://ha.local/"}, "path, query, or fragment"),
            ({"origin": "https://ha.local/api"}, "path, query, or fragment"),
            ({"origin": "https://ha.local?x=1"}, "path, query, or fragment"),
            ({"origin": "https://ha.local#frag"}, "path, query, or fragment"),
            ({"origin": "https://-bad.local"}, "Invalid host"),
            ({"origin": "https://[fe80::1%25eth0]"}, "Invalid host"),
            ({"origin": "https://999.999.999.999"}, "Invalid host"),
            ({"origin": "https://ha..local"}, "Invalid host"),
            ({"token": ""}, "Invalid token"),
            ({"token": "tok\r\nX-Evil: 1"}, "Invalid token"),
            ({"verify_tls": 1}, "expected bool"),
            ({"ca_bundle": ""}, "Invalid ca_bundle"),
            ({"ca_bundle": "/etc/ca\n.pem"}, "Invalid ca_bundle"),
        ],
    )
    def test_ha_api_config_validation_and_secret_repr(
        self, kwargs: dict[str, Any], match: str
    ) -> None:
        base: dict[str, Any] = {"origin": "https://ha.local:8123", "token": "tok_secret_123"}
        base.update(kwargs)
        with pytest.raises(models.DeployConfigError, match=match):
            models.HaApiConfig(**base)

        valid = models.HaApiConfig(origin="https://ha.local.:8123", token="tok_secret_123")
        assert "tok_secret_123" not in repr(valid)
        assert valid.token == "tok_secret_123"

    @pytest.mark.parametrize(
        ("kwargs", "match"),
        [
            ({"host": ""}, "Invalid host"),
            ({"host": " ha.local"}, "Invalid host"),
            ({"host": "ha\n.local"}, "Invalid host"),
            ({"host": "fe80::1%;id"}, "Invalid host"),
            ({"host": "[fd00::1]"}, "Invalid host"),
            ({"host": "192.168.1.1:22"}, "Invalid host"),
            ({"host": ":::"}, "Invalid host"),
            ({"host": "999.999.999.999"}, "Invalid host"),
            ({"host": "."}, "Invalid host"),
            ({"host": ".."}, "Invalid host"),
            ({"host": "-bad.local"}, "Invalid host"),
            ({"host": "ha.local.."}, "Invalid host"),
            ({"host": f"{'a' * 64}.local"}, "Invalid host"),
            ({"host": f"{('a' * 50 + '.') * 5}com"}, "Invalid host"),
            ({"port": True}, "Invalid port"),
            ({"port": False}, "Invalid port"),
            ({"port": 0}, "Invalid port"),
            ({"port": 65536}, "Invalid port"),
            ({"port": "22"}, "Invalid port"),
            ({"user": ""}, "Invalid user"),
            ({"user": "-oProxyCommand=id"}, "Invalid user"),
            ({"user": "root@host"}, "Invalid user"),
            ({"config_dir": "relative/config"}, "Invalid config_dir"),
            ({"config_dir": "/config/../etc"}, "Invalid config_dir"),
            ({"config_dir": "/config/."}, "Invalid config_dir"),
            ({"config_dir": "/config\\sub"}, "Invalid config_dir"),
            ({"config_dir": "/config\n"}, "Invalid config_dir"),
            ({"key_path": "   "}, "Invalid key_path"),
            ({"key_path": "/tmp/id\x00"}, "Invalid key_path"),
            ({"password": ""}, "Invalid password"),
            ({"password": "pw\nnext"}, "Invalid password"),
            ({"password": "pw\rnext"}, "Invalid password"),
            ({"password": "pw\x00next"}, "Invalid password"),
            ({"strict_host_key_checking": "no"}, "Invalid strict_host_key_checking"),
        ],
    )
    def test_ssh_config_validation_and_secret_repr(
        self, kwargs: dict[str, Any], match: str
    ) -> None:
        base: dict[str, Any] = {
            "host": "ha.local",
            "port": 22,
            "user": "root",
            "config_dir": "/config",
        }
        base.update(kwargs)
        with pytest.raises(models.DeployConfigError, match=match):
            models.SshConfig(**base)

        valid = models.SshConfig(
            host="192.168.1.50",
            port=2222,
            user="root",
            config_dir="/config",
            password="very-secret-password",
            strict_host_key_checking="accept-new",
        )
        assert "very-secret-password" not in repr(valid)
        assert valid.password == "very-secret-password"

    def test_deploy_config_validation(self) -> None:
        ssh_cfg = models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        bad_transport: Any = "ftp"
        with pytest.raises(models.DeployConfigError, match="Invalid transport"):
            models.DeployConfig(
                transport=bad_transport, config_dir="/config", ssh=None, ha_api=None
            )
        with pytest.raises(models.DeployConfigError, match="Invalid config_dir"):
            models.DeployConfig(transport="ssh", config_dir="relative", ssh=None, ha_api=None)
        with pytest.raises(models.DeployConfigError, match="Invalid config_dir"):
            models.DeployConfig(transport="local", config_dir="  ", ssh=None, ha_api=None)
        with pytest.raises(models.DeployConfigError, match="ssh settings must be None"):
            models.DeployConfig(transport="local", config_dir="/config", ssh=ssh_cfg, ha_api=None)
        with pytest.raises(models.DeployConfigError, match="does not match ssh.config_dir"):
            models.DeployConfig(transport="ssh", config_dir="/other", ssh=ssh_cfg, ha_api=None)

    def test_source_payload_remote_state_and_file_diff_guards(self, tmp_path: Path) -> None:
        real_dir = tmp_path / "src"
        real_dir.mkdir()
        sym_dir = tmp_path / "sym_src"
        sym_dir.symlink_to(real_dir)
        bp_dir = tmp_path / "bp"
        bp_dir.mkdir()

        raw_files = {"manifest.json": "abc123"}
        raw_bp = {"alert.yaml": "def456"}
        payload = models.SourcePayload(
            source_kind="local",
            source_label="Local",
            version="0.14.0",
            domain="kraut_control",
            root_dir=real_dir,
            files=raw_files,
            blueprints_dir=bp_dir,
            blueprint_files=raw_bp,
        )
        raw_files["mutated.py"] = "zzz"
        raw_bp["mutated.yaml"] = "zzz"
        assert "mutated.py" not in payload.files
        assert "mutated.yaml" not in payload.blueprint_files

        bad_payload_cases: list[tuple[dict[str, Any], str]] = [
            ({"source_kind": "ftp"}, "Invalid source_kind"),
            ({"source_label": ""}, "Invalid source_label"),
            ({"version": "0.14.0\x1b"}, "Invalid version"),
            ({"domain": "_bad"}, "Invalid domain"),
            ({"root_dir": sym_dir}, "symbolic link"),
            ({"files": {}}, "must not be empty"),
            ({"files": {"../secret.py": "abc"}}, "Invalid relative file path"),
            ({"files": {"/etc/passwd": "abc"}}, "Invalid relative file path"),
            ({"files": {"a/./b.py": "abc"}}, "Invalid relative file path"),
            ({"files": {"a\\b.py": "abc"}}, "Invalid relative file path"),
            ({"files": {"C:a.py": "abc"}}, "Invalid relative file path"),
            ({"files": {"a\x00.py": "abc"}}, "Invalid relative file path"),
            ({"files": {"manifest.json": ""}}, "Invalid file digest"),
            ({"files": {"manifest.json": "abc\n"}}, "Invalid file digest"),
            ({"blueprints_dir": sym_dir, "blueprint_files": {"a.yaml": "123"}}, "symbolic link"),
            ({"blueprints_dir": bp_dir, "blueprint_files": {}}, "both set or both empty"),
            (
                {"blueprints_dir": None, "blueprint_files": {"a.yaml": "123"}},
                "both set or both empty",
            ),
        ]
        for overrides, match in bad_payload_cases:
            base: dict[str, Any] = {
                "source_kind": "local",
                "source_label": "Local",
                "version": "0.14.0",
                "domain": "kraut_control",
                "root_dir": real_dir,
                "files": {"manifest.json": "abc123"},
            }
            base.update(overrides)
            with pytest.raises(models.DeployConfigError, match=match):
                models.SourcePayload(**base)

        remote_files = {"manifest.json": "abc123"}
        remote = models.RemoteState(installed=True, version="0.14.0", files=remote_files)
        remote_files["extra.py"] = "zzz"
        assert "extra.py" not in remote.files

        bad_installed: Any = 1
        with pytest.raises(models.DeployConfigError, match="expected bool"):
            models.RemoteState(installed=bad_installed, version=None, files={})
        with pytest.raises(models.DeployConfigError, match="Invalid version"):
            models.RemoteState(installed=True, version="  ", files={})
        with pytest.raises(models.DeployConfigError, match="Invalid relative file path"):
            models.RemoteState(installed=True, version="0.14.0", files={"../escape.py": "abc"})
        with pytest.raises(models.DeployConfigError, match="uninstalled state"):
            models.RemoteState(installed=False, version="0.14.0", files={})
        with pytest.raises(models.DeployConfigError, match="uninstalled state"):
            models.RemoteState(installed=False, version=None, files={"manifest.json": "abc"})

        bad_added: Any = "a.py"
        with pytest.raises(models.DeployConfigError, match="expected tuple"):
            models.FileDiff(added=bad_added, modified=(), removed=())
        with pytest.raises(models.DeployConfigError, match="Invalid relative file path"):
            models.FileDiff(added=("../escape.py",), modified=(), removed=())
        with pytest.raises(models.DeployConfigError, match="Duplicate or overlapping"):
            models.FileDiff(added=("a.py", "a.py"), modified=(), removed=())
        with pytest.raises(models.DeployConfigError, match="Duplicate or overlapping"):
            models.FileDiff(added=("a.py",), modified=(), removed=("a.py",))

    def test_ha_instance_info_deploy_plan_slots_and_exports(self, tmp_path: Path) -> None:
        info = models.HaInstanceInfo(version="", location_name="", state="", components=frozenset())
        assert info.components == frozenset()

        with pytest.raises(models.DeployConfigError, match="control characters"):
            models.HaInstanceInfo(
                version="2026.12.3\x1b",
                location_name="Home",
                state="RUNNING",
                components=frozenset(),
            )
        bad_components: Any = {"kraut_control"}
        with pytest.raises(models.DeployConfigError, match="expected frozenset"):
            models.HaInstanceInfo(
                version="2026.12.3",
                location_name="Home",
                state="RUNNING",
                components=bad_components,
            )
        with pytest.raises(models.DeployConfigError, match="Invalid component"):
            models.HaInstanceInfo(
                version="2026.12.3",
                location_name="Home",
                state="RUNNING",
                components=frozenset({"  "}),
            )

        spec = _make_spec(tmp_path)
        payload = models.SourcePayload(
            source_kind="local",
            source_label="Local",
            version="0.14.0",
            domain="kraut_control",
            root_dir=tmp_path,
            files={"manifest.json": "abc123"},
        )
        other_payload = models.SourcePayload(
            source_kind="local",
            source_label="Local",
            version="0.14.0",
            domain="other_domain",
            root_dir=tmp_path,
            files={"manifest.json": "abc123"},
        )
        remote = models.RemoteState(installed=False, version=None, files={})
        diff = models.FileDiff(added=("manifest.json",), modified=(), removed=())

        plan = models.DeployPlan(
            spec=spec,
            target_desc="local:/config",
            payload=payload,
            remote=remote,
            diff=diff,
            action="INSTALL",
            ha_info=None,
            min_ha_version=None,
        )
        assert plan.min_ha_version is None

        with pytest.raises(models.DeployConfigError, match="does not match spec domain"):
            models.DeployPlan(
                spec=spec,
                target_desc="local:/config",
                payload=other_payload,
                remote=remote,
                diff=diff,
                action="INSTALL",
                ha_info=None,
                min_ha_version="2026.12.3",
            )
        with pytest.raises(models.DeployConfigError, match="Invalid min_ha_version"):
            models.DeployPlan(
                spec=spec,
                target_desc="local:/config",
                payload=payload,
                remote=remote,
                diff=diff,
                action="INSTALL",
                ha_info=None,
                min_ha_version="  ",
            )
        with pytest.raises(models.DeployConfigError, match="both set or both None"):
            models.DeployPlan(
                spec=spec,
                target_desc="local:/config",
                payload=payload,
                remote=remote,
                diff=diff,
                action="INSTALL",
                ha_info=None,
                min_ha_version=None,
                blueprints_remote=remote,
                blueprints_diff=None,
            )

        # Verify every model dataclass is frozen+slotted and listed in __all__.
        model_classes = (
            models.DeploySpec,
            models.HaApiConfig,
            models.SshConfig,
            models.DeployConfig,
            models.SourcePayload,
            models.RemoteState,
            models.FileDiff,
            models.HaInstanceInfo,
            models.DeployPlan,
        )
        for cls in model_classes:
            assert cls.__name__ in models.__all__
            assert hasattr(cls, "__slots__")
        with pytest.raises(AttributeError):
            setattr(plan, "action", "OTHER")


class TestEnvAndConfig:
    """Tests for .env parsing, deployment config validation, and version comparison."""

    def test_parse_env_text_handles_quotes_escapes_comments_bom_and_export(self) -> None:
        raw = (
            "\ufeff"
            + r"""
        # comment line
        export HA_HOST=ha.local   # inline comment
        HA_PORT="8123" # quoted inline comment
        SSH_USER='root' # "quoted comment"
        SSH_PASSWORD="p@ss\"word\n"
        WIN_PATH="C:\\new\\ha\\t1"
        EMPTY_VAL=
        """
        )
        assert config.parse_env_text(raw) == {
            "HA_HOST": "ha.local",
            "HA_PORT": "8123",
            "SSH_USER": "root",
            "SSH_PASSWORD": 'p@ss"word\n',
            "WIN_PATH": r"C:\new\ha\t1",
            "EMPTY_VAL": "",
        }

    @pytest.mark.parametrize(
        ("bad_env", "match"),
        [
            ("NO_EQUALS", "missing '='"),
            ("123BAD=val", "Invalid .env variable name"),
            ('UNTERMINATED="abc', "Unterminated quote"),
            ('TRAILING="abc" extra', "Unexpected trailing"),
        ],
    )
    def test_parse_env_text_rejects_invalid_syntax(self, bad_env: str, match: str) -> None:
        with pytest.raises(models.DeployConfigError, match=match):
            config.parse_env_text(bad_env)

    def test_load_env_values_file_precedence_and_missing_handling(self, tmp_path: Path) -> None:
        env_file = tmp_path / ".env"
        env_file.write_text("SSH_HOST=from-file.local\nHA_TOKEN=\n", encoding="utf-8")
        values = config.load_env_values(
            env_file,
            explicit_env_file=True,
            fallback_environ={
                "SSH_HOST": "stale.local",
                "HA_TOKEN": "stale-shell-token",
                "SSH_USER": "from-shell",
            },
        )
        assert values["SSH_HOST"] == "from-file.local"
        assert values["HA_TOKEN"] == ""
        assert values["SSH_USER"] == "from-shell"

        fallback_only = config.load_env_values(
            tmp_path / "absent.env",
            explicit_env_file=False,
            fallback_environ={"SSH_HOST": "env-only.local"},
        )
        assert fallback_only == {"SSH_HOST": "env-only.local"}

        with pytest.raises(models.DeployConfigError, match="does not exist"):
            config.load_env_values(tmp_path / "missing.env", explicit_env_file=True)

    def test_build_deploy_config_ssh_ha_copilot_compatible(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        key_file = tmp_path / "id_ed25519"
        key_file.write_text("dummy-key", encoding="utf-8")
        ca_dir = tmp_path / "home"
        ca_dir.mkdir()
        ca_file = ca_dir / "ca.pem"
        ca_file.write_text("dummy-ca", encoding="utf-8")
        monkeypatch.setenv("HOME", str(ca_dir))

        cfg = config.build_deploy_config(
            {
                "HA_HOST": "ha.example.local",
                "HA_PORT": "8123",
                "HA_TOKEN": "eyJ0eXAiOiJKV1Qi.abc_123-xyz",
                "HA_VERIFY_TLS": "yes",
                "HA_CA_BUNDLE": "~/ca.pem",
                "SSH_HOST": "192.168.1.50",
                "SSH_PORT": "2222",
                "SSH_USER": "root",
                "SSH_KEY_PATH": str(key_file),
            }
        )
        assert cfg.transport == "ssh"
        assert cfg.ssh is not None
        assert cfg.ssh.host == "192.168.1.50"
        assert cfg.ssh.port == 2222
        assert cfg.ssh.key_path == str(key_file)
        assert cfg.ssh.strict_host_key_checking == "yes"
        assert cfg.ha_api is not None
        assert cfg.ha_api.origin == "https://ha.example.local:8123"
        assert cfg.ha_api.verify_tls is True
        assert cfg.ha_api.ca_bundle == str(ca_file)

    def test_build_deploy_config_supports_ha_url_ipv6_and_local_transport(
        self, tmp_path: Path
    ) -> None:
        cfg_url = config.build_deploy_config(
            {
                "HA_HOST": "homeassistant.local",
                "HA_URL": "http://192.168.1.20:8123",
                "HA_TOKEN": "abc.123_XYZ",
                "HA_VERIFY_TLS": "false",
            }
        )
        assert cfg_url.ssh is not None
        assert cfg_url.ssh.host == "homeassistant.local"
        assert cfg_url.ha_api is not None
        assert cfg_url.ha_api.origin == "http://192.168.1.20:8123"
        assert cfg_url.ha_api.verify_tls is False

        cfg_ipv6_url = config.build_deploy_config(
            {
                "SSH_HOST": "[fd00::1]",
                "HA_URL": "https://[fd00::2]",
                "HA_TOKEN": "tok_ipv6",
            }
        )
        assert cfg_ipv6_url.ssh is not None
        assert cfg_ipv6_url.ssh.host == "fd00::1"
        assert cfg_ipv6_url.ha_api is not None
        assert cfg_ipv6_url.ha_api.origin == "https://[fd00::2]"

        cfg_ipv6_host = config.build_deploy_config(
            {
                "HA_HOST": "fd00::3",
                "HA_TOKEN": "tok_ipv6",
            }
        )
        assert cfg_ipv6_host.ha_api is not None
        assert cfg_ipv6_host.ha_api.origin == "https://[fd00::3]:8123"

        cfg_local = config.build_deploy_config(
            {"DEPLOY_TRANSPORT": "local", "HA_CONFIG_DIR": str(tmp_path)}
        )
        assert cfg_local.transport == "local"
        assert cfg_local.ssh is None
        assert cfg_local.config_dir == str(tmp_path)

    @pytest.mark.parametrize(
        ("env", "match"),
        [
            ({"DEPLOY_TRANSPORT": "ftp"}, "DEPLOY_TRANSPORT"),
            ({"DEPLOY_TRANSPORT": "local"}, "HA_CONFIG_DIR"),
            ({"SSH_HOST": ""}, "Set SSH_HOST"),
            ({"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "relative/path"}, "absolute POSIX"),
            ({"SSH_HOST": "ha.local", "SSH_USER": "-oProxyCommand=id"}, "SSH_USER"),
            ({"SSH_HOST": "ha.local", "SSH_STRICT_HOST_KEY_CHECKING": "no"}, "not permitted"),
            ({"SSH_HOST": "ha.local", "SSH_PORT": "99999"}, "1 to 65535"),
            ({"SSH_HOST": "ha.local", "SSH_PORT": "abc"}, "1 to 65535"),
            ({"SSH_HOST": "ha.local", "SSH_PORT": "0"}, "1 to 65535"),
            ({"SSH_HOST": "ha.local", "SSH_KEY_PATH": "/nonexistent/key"}, "SSH_KEY_PATH"),
            ({"SSH_HOST": "ha.local", "HA_TOKEN": "bad token!"}, "HA_TOKEN"),
            (
                {"SSH_HOST": "ha.local", "HA_URL": "ftp://ha.local", "HA_TOKEN": "tok"},
                "plain http:// or https://",
            ),
            (
                {"SSH_HOST": "ha.local", "HA_URL": "https://user:pw@ha.local", "HA_TOKEN": "tok"},
                "credentials",
            ),
            (
                {"SSH_HOST": "ha.local", "HA_URL": "http://ha.local:99999", "HA_TOKEN": "tok"},
                "Invalid port",
            ),
            (
                {"SSH_HOST": "ha.local", "HA_URL": "http://ha.local:0", "HA_TOKEN": "tok"},
                "1 to 65535",
            ),
            (
                {"SSH_HOST": "ha.local", "HA_URL": "http://@ha.local:8123", "HA_TOKEN": "tok"},
                "credentials",
            ),
            ({"SSH_HOST": "192.168.1.50:2222"}, "without port"),
            ({"SSH_HOST": ":::"}, "without port"),
            ({"SSH_HOST": "[fd00::1"}, "valid hostname"),
            ({"SSH_HOST": "[ha.local]"}, "valid hostname"),
            ({"SSH_HOST": "999.999.999.999"}, "valid hostname"),
            ({"SSH_HOST": "-bad.local"}, "valid hostname"),
            ({"SSH_HOST": "ha.local", "HA_TOKEN": "tok"}, "HA_URL or HA_HOST"),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_SCHEME": "ftp",
                },
                "HA_SCHEME",
            ),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_VERIFY_TLS": "maybe",
                },
                "Invalid boolean",
            ),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_CA_BUNDLE": "/nonexistent/ca.pem",
                },
                "HA_CA_BUNDLE",
            ),
        ],
    )
    def test_build_deploy_config_rejects_invalid_values(
        self, env: dict[str, str], match: str
    ) -> None:
        with pytest.raises(models.DeployConfigError, match=match):
            config.build_deploy_config(env)

    def test_compare_versions_handles_semver_prereleases_ha_betas_and_fallback(self) -> None:
        assert config.compare_versions("0.14.0", "0.13.0") == 1
        assert config.compare_versions("0.14.0", "0.15.0") == -1
        assert config.compare_versions("0.15.0", "0.15.0-rc.1") == 1
        assert config.compare_versions("0.15.0-rc.10", "0.15.0-rc.2") == 1
        assert config.compare_versions("2026.12.3b1", "2026.12.3") == -1
        assert config.compare_versions("2026.4.0b1", "2026.12.3") == -1
        assert config.compare_versions("2026.12.10b0", "2026.12.3") == 1
        assert config.compare_versions("0.14.0", "0.14.0") == 0

        # Non-SemVer strings fall back to deterministic lexicographical comparison.
        assert config.compare_versions("alpha", "alpha") == 0
        assert config.compare_versions("alpha", "beta") == -1
        assert config.compare_versions("beta", "alpha") == 1
        with pytest.raises(models.DeployConfigError, match="Unrecognized version"):
            config.parse_semver("not-semver")


class TestArchives:
    """Tests for directory hashing, manifest/hacs readers, packaging, and safe archive extraction."""

    def test_collect_directory_hashes_filters_noise_handles_symlinks_and_non_regular_files(
        self, tmp_path: Path
    ) -> None:
        assert archives._is_excluded_path(Path("pkg/__pycache__/mod.py")) is True
        assert archives._is_excluded_path(Path("._appledouble")) is True
        assert archives._is_excluded_path(Path("mod.pyo")) is True

        with pytest.raises(models.DeployConfigError, match="does not exist"):
            archives.collect_directory_hashes(tmp_path / "missing")

        src = _make_integration_tree(
            tmp_path / "src",
            extra_files={
                "__pycache__/mod.cpython-314.pyc": "bytecode",
                "stale.pyc": "pyc",
                ".DS_Store": "macos",
                "Thumbs.db": "win",
                "._resource": "appledouble",
            },
        )
        hashes = archives.collect_directory_hashes(src)
        assert "manifest.json" in hashes
        assert not any("__pycache__" in k or k.endswith(".pyc") for k in hashes)
        assert ".DS_Store" not in hashes
        assert "Thumbs.db" not in hashes
        assert "._resource" not in hashes

        # Symlinked root is rejected by default.
        sym_root = tmp_path / "sym_root"
        sym_root.symlink_to(src)
        with pytest.raises(models.DeployConfigError, match="Symbolic link"):
            archives.collect_directory_hashes(sym_root)

        # Symlinked file inside source: rejected by default, recorded as 'symlink' when allowed.
        file_link = src / "evil_link"
        file_link.symlink_to(src / "manifest.json")
        with pytest.raises(models.DeployConfigError, match="Symbolic link"):
            archives.collect_directory_hashes(src)
        allowed = archives.collect_directory_hashes(src, allow_symlinks=True)
        assert allowed["evil_link"] == "symlink"
        file_link.unlink()

        # Symlinked directory inside source: rejected by default, skipped when allowed.
        other_dir = tmp_path / "other_dir"
        other_dir.mkdir()
        dir_link = src / "link_dir"
        dir_link.symlink_to(other_dir)
        with pytest.raises(models.DeployConfigError, match="Symbolic link"):
            archives.collect_directory_hashes(src)
        assert "link_dir" not in archives.collect_directory_hashes(src, allow_symlinks=True)
        dir_link.unlink()

        # Non-regular file (FIFO) on POSIX: rejected by default, skipped when allowed.
        fifo_path = src / "named_pipe"
        os.mkfifo(fifo_path)
        with pytest.raises(models.DeployConfigError, match="Unsupported non-regular file"):
            archives.collect_directory_hashes(src)
        assert "named_pipe" not in archives.collect_directory_hashes(src, allow_symlinks=True)
        fifo_path.unlink()

    def test_read_manifest_and_min_ha_version_edge_cases(self, tmp_path: Path) -> None:
        empty_dir = tmp_path / "empty"
        empty_dir.mkdir()
        with pytest.raises(models.DeployConfigError, match="Missing manifest.json"):
            archives.read_manifest(empty_dir)

        (empty_dir / "manifest.json").write_text("{bad json", encoding="utf-8")
        with pytest.raises(models.DeployConfigError, match="Invalid JSON"):
            archives.read_manifest(empty_dir)

        (empty_dir / "manifest.json").write_text("[]", encoding="utf-8")
        with pytest.raises(models.DeployConfigError, match="Expected JSON object"):
            archives.read_manifest(empty_dir)

        assert archives.read_min_ha_version(empty_dir) is None
        (empty_dir / "hacs.json").write_text("{invalid", encoding="utf-8")
        assert archives.read_min_ha_version(empty_dir) is None
        (empty_dir / "hacs.json").write_text(json.dumps({"homeassistant": "  "}), encoding="utf-8")
        assert archives.read_min_ha_version(empty_dir) is None
        (empty_dir / "hacs.json").write_text(
            json.dumps({"homeassistant": "2026.12.3"}), encoding="utf-8"
        )
        assert archives.read_min_ha_version(empty_dir) == "2026.12.3"

    def test_safe_extract_zip_valid_and_security_rejections(self, tmp_path: Path) -> None:
        valid_zip = tmp_path / "valid.zip"
        with zipfile.ZipFile(valid_zip, "w") as zf:
            zf.writestr("./", "")
            zf.writestr("subdir/", "")
            zf.writestr("subdir/hello.txt", "world")
        out_ok = tmp_path / "out_ok"
        archives.safe_extract_zip(valid_zip, out_ok)
        assert (out_ok / "subdir" / "hello.txt").read_text(encoding="utf-8") == "world"

        abs_zip = tmp_path / "abs.zip"
        with zipfile.ZipFile(abs_zip, "w") as zf:
            zf.writestr("/etc/passwd", "nope")
        with pytest.raises(models.DeployRuntimeError, match="absolute path"):
            archives.safe_extract_zip(abs_zip, tmp_path / "out_abs")

        drive_zip = tmp_path / "drive.zip"
        with zipfile.ZipFile(drive_zip, "w") as zf:
            zf.writestr("C:\\Windows\\win.ini", "nope")
        with pytest.raises(models.DeployRuntimeError, match="absolute path"):
            archives.safe_extract_zip(drive_zip, tmp_path / "out_drive")

        bad_zip = tmp_path / "traversal.zip"
        with zipfile.ZipFile(bad_zip, "w") as zf:
            zf.writestr("../escape.txt", "boom")
        with pytest.raises(models.DeployRuntimeError, match="traversal"):
            archives.safe_extract_zip(bad_zip, tmp_path / "out1")

        sym_zip = tmp_path / "symlink.zip"
        with zipfile.ZipFile(sym_zip, "w") as zf:
            info = zipfile.ZipInfo("link")
            info.external_attr = (stat.S_IFLNK | 0o755) << 16
            zf.writestr(info, "/etc/passwd")
        with pytest.raises(models.DeployRuntimeError, match="symlink"):
            archives.safe_extract_zip(sym_zip, tmp_path / "out2")

        fifo_zip = tmp_path / "fifo.zip"
        with zipfile.ZipFile(fifo_zip, "w") as zf:
            info = zipfile.ZipInfo("pipe")
            info.external_attr = (stat.S_IFIFO | 0o600) << 16
            zf.writestr(info, "")
        with pytest.raises(models.DeployRuntimeError, match="unsupported Unix file mode"):
            archives.safe_extract_zip(fifo_zip, tmp_path / "out3")

        bomb_zip = tmp_path / "bomb.zip"
        with zipfile.ZipFile(bomb_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("big.txt", "a" * 2048)
        with pytest.raises(models.DeployRuntimeError, match="maximum safe extracted size"):
            archives.safe_extract_zip(bomb_zip, tmp_path / "out4", max_bytes=1024)

        corrupt_zip = tmp_path / "corrupt.zip"
        corrupt_zip.write_bytes(b"not-a-zip")
        with pytest.raises(models.DeployRuntimeError, match="Failed to extract zip"):
            archives.safe_extract_zip(corrupt_zip, tmp_path / "out5")

        # Defensive escape check when resolve() points outside dest_resolved.
        with (
            patch.object(Path, "is_relative_to", return_value=False),
            pytest.raises(models.DeployRuntimeError, match="escapes target directory"),
        ):
            archives._resolve_safe_member_target(tmp_path.resolve(), "normal.txt", is_symlink=False)

    def test_safe_extract_tar_security_and_error_cases(self, tmp_path: Path) -> None:
        buf_valid = io.BytesIO()
        with tarfile.open(fileobj=buf_valid, mode="w:gz") as tar:
            dot_info = tarfile.TarInfo(name=".")
            dot_info.type = tarfile.DIRTYPE
            tar.addfile(dot_info)
            sub_info = tarfile.TarInfo(name="nested")
            sub_info.type = tarfile.DIRTYPE
            tar.addfile(sub_info)
            f_info = tarfile.TarInfo(name="nested/file.txt")
            f_info.size = 2
            tar.addfile(f_info, io.BytesIO(b"ok"))
        out_ok = tmp_path / "tar_ok"
        archives.safe_extract_tar(io.BytesIO(buf_valid.getvalue()), out_ok)
        assert (out_ok / "nested" / "file.txt").read_bytes() == b"ok"

        buf_trav = io.BytesIO()
        with tarfile.open(fileobj=buf_trav, mode="w:gz") as tar:
            info = tarfile.TarInfo(name="../escape.txt")
            info.size = 4
            tar.addfile(info, io.BytesIO(b"boom"))
        with pytest.raises(models.DeployRuntimeError, match="traversal"):
            archives.safe_extract_tar(io.BytesIO(buf_trav.getvalue()), tmp_path / "out1")

        buf_sym = io.BytesIO()
        with tarfile.open(fileobj=buf_sym, mode="w:gz") as tar:
            info = tarfile.TarInfo(name="link")
            info.type = tarfile.SYMTYPE
            info.linkname = "/etc/passwd"
            tar.addfile(info)
        with pytest.raises(models.DeployRuntimeError, match="symlink"):
            archives.safe_extract_tar(io.BytesIO(buf_sym.getvalue()), tmp_path / "out2")

        buf_fifo = io.BytesIO()
        with tarfile.open(fileobj=buf_fifo, mode="w:gz") as tar:
            info = tarfile.TarInfo(name="pipe")
            info.type = tarfile.FIFOTYPE
            tar.addfile(info)
        with pytest.raises(models.DeployRuntimeError, match="special tar entry"):
            archives.safe_extract_tar(io.BytesIO(buf_fifo.getvalue()), tmp_path / "out_fifo")

        buf_count = io.BytesIO()
        with tarfile.open(fileobj=buf_count, mode="w:gz") as tar:
            for idx in range(3):
                info = tarfile.TarInfo(name=f"f{idx}.txt")
                info.size = 1
                tar.addfile(info, io.BytesIO(b"x"))
        with pytest.raises(models.DeployRuntimeError, match="maximum safe entry count"):
            archives.safe_extract_tar(
                io.BytesIO(buf_count.getvalue()), tmp_path / "out3", max_files=2
            )

        with pytest.raises(models.DeployRuntimeError, match="Failed to extract tar"):
            archives.safe_extract_tar(io.BytesIO(b"not-a-tar"), tmp_path / "out_corrupt")

    def test_write_atomic_archive_and_sanitize_backup_edge_cases(self, tmp_path: Path) -> None:
        dest = tmp_path / "backups" / "out.tar.gz"
        with (
            patch.object(Path, "replace", side_effect=OSError("disk full")),
            pytest.raises(models.DeployRuntimeError, match="Failed to write backup archive"),
        ):
            archives.write_atomic_archive(dest, b"payload")
        assert not list(dest.parent.glob("*.part"))

        with pytest.raises(models.DeployRuntimeError, match="was empty"):
            archives.sanitize_and_validate_tar_gz_backup(b"")

        empty_tar = io.BytesIO()
        with tarfile.open(fileobj=empty_tar, mode="w:gz"):
            pass
        with pytest.raises(models.DeployRuntimeError, match="contains no entries"):
            archives.sanitize_and_validate_tar_gz_backup(empty_tar.getvalue())

        # Directory-only backup (no regular files, no symlinks) passes through cleanly.
        dir_only_tar = io.BytesIO()
        with tarfile.open(fileobj=dir_only_tar, mode="w:gz") as tar:
            d_info = tarfile.TarInfo("sub")
            d_info.type = tarfile.DIRTYPE
            tar.addfile(d_info)
        assert (
            archives.sanitize_and_validate_tar_gz_backup(dir_only_tar.getvalue())
            == dir_only_tar.getvalue()
        )

        # Backup with symlink + directory + regular file + special entry strips link and special.
        mixed_tar = io.BytesIO()
        with tarfile.open(fileobj=mixed_tar, mode="w:gz") as tar:
            d_info = tarfile.TarInfo("sub")
            d_info.type = tarfile.DIRTYPE
            tar.addfile(d_info)
            m_info = tarfile.TarInfo("manifest.json")
            m_data = b'{"domain":"kraut_control","version":"0.14.0"}\n'
            m_info.size = len(m_data)
            tar.addfile(m_info, io.BytesIO(m_data))
            s_info = tarfile.TarInfo("stray_link")
            s_info.type = tarfile.SYMTYPE
            s_info.linkname = "/etc/passwd"
            tar.addfile(s_info)
            f_info = tarfile.TarInfo("stray_fifo")
            f_info.type = tarfile.FIFOTYPE
            tar.addfile(f_info)

        cleaned = archives.sanitize_and_validate_tar_gz_backup(mixed_tar.getvalue())
        with tarfile.open(fileobj=io.BytesIO(cleaned), mode="r:gz") as out_tar:
            names = [m.name for m in out_tar.getmembers()]
        assert names == ["sub", "manifest.json"]


class TestLocalTransport:
    """Tests for LocalTransport inspect, backup, deploy, atomic swap, and error paths."""

    def test_local_transport_install_update_backup_rollback_and_broken_install_repair(
        self, tmp_path: Path
    ) -> None:
        ha_config = tmp_path / "ha_config"
        ha_config.mkdir()
        backup_dir = tmp_path / "backups"

        repo_v1 = tmp_path / "repo_v1"
        _make_integration_tree(repo_v1 / "custom_components" / "kraut_control", version="0.14.0")
        payload_v1 = sources.prepare_local_payload(
            deploy_ha.SPEC, repo_root=repo_v1, skip_build_check=True
        )
        transport = transports.LocalTransport(str(ha_config))
        assert transport.describe_target() == f"local:{ha_config}"
        assert transport.run_ha_cli(["core", "check"]) is None

        cc_dir = ha_config / "custom_components"
        cc_dir.mkdir()
        broken_file = cc_dir / "kraut_control"
        broken_file.write_text("oops", encoding="utf-8")
        with pytest.raises(models.DeployRuntimeError, match="not a directory"):
            transport.inspect_remote("kraut_control")
        broken_file.unlink()

        assert transport.inspect_remote("kraut_control").installed is False
        assert transport.backup_remote("kraut_control", backup_dir / "unused.tar.gz") is False

        tar_v1 = archives.build_clean_tar_gz(payload_v1.root_dir, payload_v1.files)
        transport.deploy_archive(
            "kraut_control", tar_v1, len(payload_v1.files), payload_v1.files["manifest.json"]
        )
        state1 = transport.inspect_remote("kraut_control")
        assert state1.installed is True
        assert state1.version == "0.14.0"
        assert not archives.compute_diff(payload_v1.files, state1.files).has_changes
        assert not list(ha_config.glob(".ha-deploy-*"))

        (cc_dir / "kraut_control" / "manifest.json").unlink()
        broken_state = transport.inspect_remote("kraut_control")
        assert broken_state.installed is True
        assert broken_state.version is None
        transport.deploy_archive(
            "kraut_control", tar_v1, len(payload_v1.files), payload_v1.files["manifest.json"]
        )

        backup_archive = backup_dir / "kraut_control-v0.14.0.tar.gz"
        assert transport.backup_remote("kraut_control", backup_archive) is True
        assert backup_archive.is_file()

        repo_v2 = tmp_path / "repo_v2"
        _make_integration_tree(
            repo_v2 / "custom_components" / "kraut_control",
            version="0.15.0",
            extra_files={"new_module.py": "x = 1\n"},
        )
        payload_v2 = sources.prepare_local_payload(
            deploy_ha.SPEC, repo_root=repo_v2, skip_build_check=True
        )
        diff = archives.compute_diff(payload_v2.files, state1.files)
        assert "new_module.py" in diff.added
        assert "frontend/bundle/chunks/chunk-0.14.0.js" in diff.removed

        tar_v2 = archives.build_clean_tar_gz(payload_v2.root_dir, payload_v2.files)
        transport.deploy_archive(
            "kraut_control", tar_v2, len(payload_v2.files), payload_v2.files["manifest.json"]
        )
        state2 = transport.inspect_remote("kraut_control")
        assert state2.version == "0.15.0"
        assert "frontend/bundle/chunks/chunk-0.14.0.js" not in state2.files
        assert "new_module.py" in state2.files

        rb_payload = sources.prepare_rollback_payload(
            deploy_ha.SPEC, backup_archive, tmp_path / "rb_tmp"
        )
        assert rb_payload.version == "0.14.0"
        rb_tar = archives.build_clean_tar_gz(rb_payload.root_dir, rb_payload.files)
        transport.deploy_archive(
            "kraut_control", rb_tar, len(rb_payload.files), rb_payload.files["manifest.json"]
        )
        state3 = transport.inspect_remote("kraut_control")
        assert state3.version == "0.14.0"
        assert "new_module.py" not in state3.files
        assert "frontend/bundle/chunks/chunk-0.14.0.js" in state3.files

    def test_local_transport_error_paths_and_verification_checks(self, tmp_path: Path) -> None:
        missing_transport = transports.LocalTransport(str(tmp_path / "no_such_dir"))
        with pytest.raises(models.DeployRuntimeError, match="HA config directory not found"):
            missing_transport.inspect_remote("kraut_control")
        with pytest.raises(models.DeployRuntimeError, match="HA config directory not found"):
            missing_transport.deploy_archive("kraut_control", b"", 1, "abc")

        ha_config = tmp_path / "ha_config"
        cc_dir = ha_config / "custom_components"
        cc_dir.mkdir(parents=True)
        real_dir = tmp_path / "real_dir"
        real_dir.mkdir()
        sym_target = cc_dir / "kraut_control"
        sym_target.symlink_to(real_dir)

        transport = transports.LocalTransport(str(ha_config))
        with pytest.raises(models.DeployRuntimeError, match="symlink target"):
            transport.inspect_remote("kraut_control")
        with pytest.raises(models.DeployRuntimeError, match="symlink target"):
            transport.deploy_archive("kraut_control", b"", 1, "abc")
        assert transport.backup_remote("kraut_control", tmp_path / "b.tar.gz") is False
        sym_target.unlink()

        file_target = cc_dir / "kraut_control"
        file_target.write_text("not a dir", encoding="utf-8")
        with pytest.raises(models.DeployRuntimeError, match="non-directory target"):
            transport.deploy_archive("kraut_control", b"", 1, "abc")
        file_target.unlink()

        src = _make_integration_tree(tmp_path / "src", version="0.14.0")
        files = archives.collect_directory_hashes(src)
        tar_bytes = archives.build_clean_tar_gz(src, files)

        with pytest.raises(models.DeployRuntimeError, match="Staged file count mismatch"):
            transport.deploy_archive("kraut_control", tar_bytes, 999, files["manifest.json"])
        with pytest.raises(models.DeployRuntimeError, match="SHA-256 verification failed"):
            transport.deploy_archive("kraut_control", tar_bytes, len(files), "0" * 64)
        assert not list(ha_config.glob(".ha-deploy-*"))

        with (
            patch("tools._ha_deploy.transports.os.chmod", side_effect=OSError("EPERM")),
            pytest.raises(models.DeployRuntimeError, match="Local deploy failed"),
        ):
            transport.deploy_archive("kraut_control", tar_bytes, len(files), files["manifest.json"])
        assert not list(ha_config.glob(".ha-deploy-*"))

        # Corrupt UTF-8 manifest returns version=None; OSError in hashing wraps as DeployRuntimeError.
        installed_dir = _make_integration_tree(cc_dir / "kraut_control", version="0.14.0")
        (installed_dir / "manifest.json").write_bytes(b"\xff\xfe")
        assert transport.inspect_remote("kraut_control").version is None

        with (
            patch(
                "tools._ha_deploy.transports.collect_directory_hashes",
                side_effect=OSError("permission denied"),
            ),
            pytest.raises(models.DeployRuntimeError, match="Failed to inspect"),
        ):
            transport.inspect_remote("kraut_control")

        with (
            patch(
                "tools._ha_deploy.transports.build_clean_tar_gz",
                side_effect=OSError("disk error"),
            ),
            pytest.raises(models.DeployRuntimeError, match="Failed to create local backup"),
        ):
            transport.backup_remote("kraut_control", tmp_path / "fail.tar.gz")

    def test_local_transport_atomic_swap_rollback_manual_recovery_and_rmtree_warning(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        ha_config = tmp_path / "ha_config"
        target = _make_integration_tree(
            ha_config / "custom_components" / "kraut_control", version="0.14.0"
        )
        staging = _make_integration_tree(ha_config / ".staging", version="0.15.0")
        prev = ha_config / ".prev"

        orig_rename = Path.rename

        def _fail_staging_rename(self: Path, dest: Path) -> Path:
            if self == staging:
                raise OSError("simulated rename failure")
            return orig_rename(self, dest)

        with (
            patch.object(Path, "rename", _fail_staging_rename),
            pytest.raises(models.DeployRuntimeError, match="previous directory was restored"),
        ):
            transports.LocalTransport._atomic_swap_dirs(target, staging, prev)
        assert target.is_dir()
        assert (
            json.loads((target / "manifest.json").read_text(encoding="utf-8"))["version"]
            == "0.14.0"
        )

        # When both staging -> target and prev -> target fail, report manual recovery path.
        def _fail_staging_and_restore(self: Path, dest: Path) -> Path:
            if self in {staging, prev}:
                raise OSError("simulated double rename failure")
            return orig_rename(self, dest)

        with (
            patch.object(Path, "rename", _fail_staging_and_restore),
            pytest.raises(models.DeployRuntimeError, match="manual recovery needed"),
        ):
            transports.LocalTransport._atomic_swap_dirs(target, staging, prev)
        # Restore target for the subsequent SMB rmtree warning check.
        prev.rename(target)

        with patch("tools._ha_deploy.transports.shutil.rmtree", side_effect=OSError("EBUSY")):
            transports.LocalTransport._atomic_swap_dirs(target, staging, prev)
        assert "WARNING: Deployed successfully, but could not remove" in capsys.readouterr().err


class TestSshTransport:
    """Tests for SshTransport POSIX scripts, askpass, CLI wrapping, and output parsing."""

    def test_ssh_transport_posix_scripts_work_for_integration_and_blueprints(
        self, tmp_path: Path
    ) -> None:
        """Execute SshTransport's generated POSIX shell scripts locally via /bin/sh."""
        ha_config = tmp_path / "remote_config"
        ha_config.mkdir()
        ssh_cfg = models.SshConfig(
            host="fd00::1",
            port=22,
            user="root",
            config_dir=str(ha_config),
            password="secret-password",
        )
        transport = transports.SshTransport(ssh_cfg)
        assert transport.describe_target() == f"ssh://root@[fd00::1]:22{ha_config}"

        def _fake_run_ssh(
            remote_command: str,
            *,
            stdin_bytes: bytes | None = None,
            timeout: float = 120.0,
        ) -> subprocess.CompletedProcess[bytes]:
            del timeout
            parts = shlex.split(remote_command)
            assert parts[:2] == ["sh", "-c"]
            return subprocess.run(
                ["/bin/sh", "-c", parts[2]], input=stdin_bytes, capture_output=True, check=False
            )

        with patch.object(transport, "_run_ssh", side_effect=_fake_run_ssh):
            assert transport.inspect_remote("kraut_control").installed is False
            assert transport.backup_remote("kraut_control", tmp_path / "none.tar.gz") is False

            src_v1 = _make_integration_tree(
                tmp_path / "src_v1",
                version="0.14.0",
                extra_files={"dir with spaces/file [1].txt": "hello\n"},
            )
            files_v1 = archives.collect_directory_hashes(src_v1)
            tar_v1 = archives.build_clean_tar_gz(src_v1, files_v1)
            transport.deploy_archive(
                "kraut_control", tar_v1, len(files_v1), files_v1["manifest.json"]
            )

            inspected = transport.inspect_remote("kraut_control")
            assert inspected.installed is True
            assert inspected.version == "0.14.0"
            assert inspected.files == files_v1

            bp_rel = "blueprints/automation/kraut_control"
            assert transport.inspect_subdir(bp_rel).installed is False
            bp_src = _make_blueprints_tree(tmp_path / "bp_src", version="0.14.0")
            bp_files = archives.collect_directory_hashes(bp_src)
            bp_tar = archives.build_clean_tar_gz(bp_src, bp_files)
            check_bp = sorted(bp_files)[0]
            transport.deploy_subdir_archive(
                bp_rel, bp_tar, len(bp_files), check_bp, bp_files[check_bp]
            )
            bp_inspected = transport.inspect_subdir(bp_rel)
            assert bp_inspected.installed is True
            assert bp_inspected.files == bp_files

            backup_path = tmp_path / "ssh-backup.tar.gz"
            assert transport.backup_remote("kraut_control", backup_path) is True
            rb = sources.prepare_rollback_payload(
                deploy_ha.SPEC, backup_path, tmp_path / "rb_extract"
            )
            assert rb.version == "0.14.0"
            assert rb.files == files_v1

            (ha_config / "custom_components" / "kraut_control" / "manifest.json").write_text(
                "{broken", encoding="utf-8"
            )
            broken = transport.inspect_remote("kraut_control")
            assert broken.installed is True
            assert broken.version is None

        with (
            patch.object(
                transport,
                "_run_ssh",
                return_value=subprocess.CompletedProcess(["ssh"], 0, b"", b""),
            ),
            pytest.raises(models.DeployRuntimeError, match="DEPLOY_OK"),
        ):
            transport.deploy_archive("kraut_control", b"ignored", 1, "abc")

    def test_ssh_transport_command_flags_and_subprocess_errors(self) -> None:
        key_only = transports.SshTransport(
            models.SshConfig(
                host="ha.local",
                port=22,
                user="root",
                config_dir="/config",
                key_path="/tmp/id_ed25519",
            )
        )
        key_cmd = key_only._base_ssh_cmd()
        assert "-i" in key_cmd
        assert "IdentitiesOnly=yes" in key_cmd
        assert "BatchMode=yes" in key_cmd
        assert "PubkeyAuthentication=no" not in key_cmd
        assert key_only._redact("plain text") == "plain text"

        key_and_pw = transports.SshTransport(
            models.SshConfig(
                host="ha.local",
                port=22,
                user="root",
                config_dir="/config",
                key_path="/tmp/id_ed25519",
                password="pw",
            )
        )
        both_cmd = key_and_pw._base_ssh_cmd()
        assert "BatchMode=no" in both_cmd
        assert "PubkeyAuthentication=no" not in both_cmd

        with patch(
            "tools._ha_deploy.transports.subprocess.run",
            return_value=subprocess.CompletedProcess(["ssh"], 0, b"ok", b""),
        ) as mock_run:
            proc = key_only._run_ssh("true")
        assert proc.returncode == 0
        assert mock_run.call_args.kwargs["start_new_session"] is False

        with (
            patch("tools._ha_deploy.transports.subprocess.run", side_effect=FileNotFoundError),
            pytest.raises(models.DeployRuntimeError, match="not found on PATH"),
        ):
            key_only._run_ssh("true")

        with (
            patch(
                "tools._ha_deploy.transports.subprocess.run",
                side_effect=subprocess.TimeoutExpired(["ssh"], 5),
            ),
            pytest.raises(models.DeployRuntimeError, match="timed out after 5s"),
        ):
            key_only._run_ssh("true", timeout=5.0)

    def test_ssh_transport_askpass_guards_and_backup_validation(self, tmp_path: Path) -> None:
        ssh_cfg = models.SshConfig(
            host="ha.local",
            port=2222,
            user="root",
            config_dir="/config",
            password="super-secret-value",
        )
        transport = transports.SshTransport(ssh_cfg)
        captured_env: dict[str, str] = {}
        captured_cmd: list[str] = []
        real_run = subprocess.run

        def _fake_subprocess_run(
            cmd: list[str], **kwargs: Any
        ) -> subprocess.CompletedProcess[bytes]:
            captured_cmd.extend(cmd)
            captured_env.update(kwargs["env"])
            assert kwargs["start_new_session"] is True
            askpass = Path(kwargs["env"]["SSH_ASKPASS"])
            assert askpass.is_file()
            yesno_res = real_run(
                [str(askpass), "Are you sure you want to continue connecting (yes/no)?"],
                env=kwargs["env"],
                capture_output=True,
                check=False,
            )
            assert yesno_res.returncode == 1
            pw_res = real_run(
                [str(askpass), "root@ha.local's password:"],
                env=kwargs["env"],
                capture_output=True,
                text=True,
                check=False,
            )
            assert pw_res.returncode == 0
            assert pw_res.stdout == "super-secret-value\n"
            return subprocess.CompletedProcess(
                cmd, 255, b"", b"Permission denied: super-secret-value"
            )

        with patch("tools._ha_deploy.transports.subprocess.run", side_effect=_fake_subprocess_run):
            proc = transport._run_ssh("true")

        assert "-T" in captured_cmd
        assert "RequestTTY=no" in captured_cmd
        assert "StrictHostKeyChecking=yes" in captured_cmd
        assert "BatchMode=no" in captured_cmd
        assert "NumberOfPasswordPrompts=1" in captured_cmd
        assert "PubkeyAuthentication=no" in captured_cmd
        assert "PreferredAuthentications=keyboard-interactive,password" in captured_cmd
        assert "--" in captured_cmd
        assert captured_cmd[captured_cmd.index("--") + 1] == "root@ha.local"
        assert captured_env["SSH_ASKPASS_REQUIRE"] == "force"
        assert not Path(captured_env["SSH_ASKPASS"]).exists()

        sym_tar = io.BytesIO()
        with tarfile.open(fileobj=sym_tar, mode="w:gz") as tar:
            m_info = tarfile.TarInfo("manifest.json")
            m_data = b'{"domain":"kraut_control","version":"0.14.0"}\n'
            m_info.size = len(m_data)
            tar.addfile(m_info, io.BytesIO(m_data))
            s_info = tarfile.TarInfo("stray_link")
            s_info.type = tarfile.SYMTYPE
            s_info.linkname = "/etc/passwd"
            tar.addfile(s_info)
        sanitized_backup = tmp_path / "sanitized.tar.gz"
        with patch.object(
            transport,
            "_run_ssh",
            return_value=subprocess.CompletedProcess(["ssh"], 0, sym_tar.getvalue(), b""),
        ):
            assert transport.backup_remote("kraut_control", sanitized_backup) is True
        rb_clean = sources.prepare_rollback_payload(
            deploy_ha.SPEC, sanitized_backup, tmp_path / "rb_clean"
        )
        assert rb_clean.version == "0.14.0"
        assert "stray_link" not in rb_clean.files

        with pytest.raises(models.DeployRuntimeError) as exc_info:
            transport._check_ssh_rc(proc, "test")
        assert "super-secret-value" not in str(exc_info.value)
        assert "***" in str(exc_info.value)

        with (
            patch.object(
                transport,
                "_run_ssh",
                return_value=subprocess.CompletedProcess(["ssh"], 0, b"Welcome to HAOS!\n", b""),
            ),
            pytest.raises(models.DeployRuntimeError, match="valid gzipped tar"),
        ):
            transport.backup_remote("kraut_control", tmp_path / "bad.tar.gz")

    def test_ssh_transport_run_ha_cli_and_inspect_output_parsing(self) -> None:
        ssh_cfg = models.SshConfig(
            host="ha.local", port=22, user="root", config_dir="/config", password="pw!"
        )
        transport = transports.SshTransport(ssh_cfg)
        with patch.object(
            transport,
            "_run_ssh",
            return_value=subprocess.CompletedProcess(["ssh"], 127, b"", b""),
        ):
            assert transport.run_ha_cli(["core", "check"]) is None

        with patch.object(
            transport,
            "_run_ssh",
            return_value=subprocess.CompletedProcess(["ssh"], 1, b"out pw!", b"err pw!"),
        ):
            res = transport.run_ha_cli(["core", "check"], timeout=150.0)
        assert res == (1, "out ***", "err ***")

        with (
            patch.object(
                transport,
                "_run_ssh",
                return_value=subprocess.CompletedProcess(["ssh"], 255, b"", b"ssh down pw!"),
            ),
            pytest.raises(models.DeployRuntimeError, match=r"ssh down \*\*\*"),
        ):
            transport.run_ha_cli(["core", "check"])

        # Output parsing edge cases: stray lines, malformed file rows, non-string manifest version.
        with pytest.raises(models.DeployRuntimeError, match="Unexpected remote inspection"):
            transports.parse_remote_inspect_output("GARBAGE")
        with pytest.raises(models.DeployRuntimeError, match="empty output"):
            transports.parse_remote_inspect_output("")

        parsed = transports.parse_remote_inspect_output(
            "\n".join(
                [
                    "STATUS=PRESENT",
                    "IGNORED_NOISE",
                    "MANIFEST_BEGIN",
                    '{"version": 123}',
                    "MANIFEST_END",
                    "FILES_BEGIN",
                    "malformed_without_tab",
                    "deadbeef\t",
                    "\\abc123\tmanifest.json",
                    "FILES_END",
                ]
            )
        )
        assert parsed.installed is True
        assert parsed.version is None
        assert parsed.files == {"manifest.json": "abc123"}


class TestOfficialReleaseAndLocalSources:
    """Tests for --release via GitHub Releases ZIP, offline Git tags, rollback, and local build."""

    def test_github_release_downloads_verifies_digest_blueprints_and_recovers_cache(
        self, tmp_path: Path
    ) -> None:
        release_zip = _build_release_zip(tmp_path / "source.zip", version="0.14.0")
        zip_bytes = release_zip.read_bytes()
        zip_sha = hashlib.sha256(zip_bytes).hexdigest()
        calls: list[str] = []

        def _fake_opener(req: urllib.request.Request, timeout: float) -> bytes:
            del timeout
            calls.append(req.full_url)
            if req.full_url.endswith("/releases/latest"):
                assert req.headers["Authorization"] == "Bearer env-gh-token"
                return json.dumps(
                    {
                        "tag_name": "v0.14.0",
                        "assets": [
                            "ignore-non-dict",
                            {"name": "other.zip"},
                            {
                                "name": "kraut-control-v0.14.0.zip",
                                "size": len(zip_bytes),
                                "digest": f"sha256:{zip_sha}",
                                "browser_download_url": "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/kraut-control-v0.14.0.zip",
                            },
                        ],
                    }
                ).encode("utf-8")
            if req.full_url.endswith("kraut-control-v0.14.0.zip"):
                assert "Authorization" not in req.headers
                return zip_bytes
            raise AssertionError(f"Unexpected URL: {req.full_url}")

        spec = _make_spec(tmp_path / "repo")
        env_values = {"GITHUB_TOKEN": "env-gh-token"}
        extract_dir = tmp_path / "extract1"
        # Pre-create release extract dir to exercise clean re-extraction path.
        (extract_dir / "release-v0.14.0").mkdir(parents=True)
        payload1 = sources.prepare_github_release_payload(
            spec,
            "latest",
            extract_dir,
            env_values=env_values,
            opener=_fake_opener,
            include_blueprints=True,
        )
        assert payload1.version == "0.14.0"
        assert "critical_safety_alerts.yaml" in payload1.blueprint_files
        assert len(calls) == 2

        # Second call reuses the verified cached ZIP without re-downloading.
        payload2 = sources.prepare_github_release_payload(
            spec,
            "latest",
            tmp_path / "extract2",
            env_values=env_values,
            opener=_fake_opener,
        )
        assert payload2.version == "0.14.0"
        assert payload2.blueprint_files == {}
        assert len(calls) == 3

        # Corrupted cached ZIP is unlinked and re-downloaded transparently.
        cached_zip = spec.release_cache_dir / "kraut-control-v0.14.0.zip"
        cached_zip.write_bytes(b"corrupt")
        payload3 = sources.prepare_github_release_payload(
            spec,
            "latest",
            tmp_path / "extract3",
            env_values=env_values,
            opener=_fake_opener,
        )
        assert payload3.version == "0.14.0"
        assert len(calls) == 5

        # Oversized cached ZIP is also evicted and re-downloaded.
        with patch("tools._ha_deploy.sources.MAX_ARCHIVE_BYTES", len(zip_bytes) - 1):
            payload4 = sources._try_cached_release(
                spec,
                cached_zip,
                tmp_path / "extract4",
                sources._ReleaseAsset(
                    url="https://github.com/x", expected_size=None, expected_sha256=None
                ),
                "v0.14.0",
            )
        assert payload4 is None
        assert not cached_zip.exists()

    def test_github_release_rejects_traversal_tag_untrusted_urls_and_redirects(
        self, tmp_path: Path
    ) -> None:
        with pytest.raises(models.DeployConfigError, match="Invalid release version"):
            sources._normalize_release_tag("not-a-semver")

        with pytest.raises(models.DeployRuntimeError, match="missing a valid 'tag_name'"):
            sources._validate_github_tag_name("", "latest")
        with pytest.raises(models.DeployRuntimeError, match="unexpected literal tag_name"):
            sources._validate_github_tag_name("latest", "latest")
        with pytest.raises(models.DeployRuntimeError, match="tag mismatch"):
            sources._validate_github_tag_name("v0.13.0", "v0.14.0")

        def _evil_tag_opener(req: urllib.request.Request, timeout: float) -> bytes:
            del req, timeout
            return json.dumps({"tag_name": "../../etc/evil", "assets": []}).encode("utf-8")

        with pytest.raises(models.DeployRuntimeError, match="invalid tag_name"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "latest",
                tmp_path / "ext",
                cache_dir=tmp_path / "c",
                opener=_evil_tag_opener,
            )

        def _evil_url_opener(req: urllib.request.Request, timeout: float) -> bytes:
            del req, timeout
            return json.dumps(
                {
                    "tag_name": "v0.14.0",
                    "assets": [
                        {
                            "name": "kraut-control-v0.14.0.zip",
                            "browser_download_url": "http://evil.invalid/kraut-control-v0.14.0.zip",
                        }
                    ],
                }
            ).encode("utf-8")

        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "latest",
                tmp_path / "ext2",
                cache_dir=tmp_path / "c2",
                opener=_evil_url_opener,
            )

        with pytest.raises(models.DeployRuntimeError, match="trusted HTTPS ZIP"):
            sources._select_release_asset(
                deploy_ha.SPEC, {"tag_name": "v0.14.0", "assets": "not-a-list"}, "v0.14.0"
            )

        handler = sources.SafeGitHubRedirectHandler()
        req = urllib.request.Request(
            "https://api.github.com/repos/manndreas/kraut-control/zipball/v0.14.0",
            headers={"Authorization": "Bearer secret"},
        )
        redirected = handler.redirect_request(
            req,
            None,
            302,
            "Found",
            {},
            "https://codeload.github.com/manndreas/kraut-control/legacy.zip/v0.14.0",
        )
        assert redirected is not None
        assert not redirected.has_header("Authorization")

        same_origin = handler.redirect_request(
            req,
            None,
            302,
            "Found",
            {},
            "https://api.github.com/repos/manndreas/kraut-control/zipball/v0.14.0",
        )
        assert same_origin is not None
        assert same_origin.get_header("Authorization") == "Bearer secret"

        with patch.object(
            urllib.request.HTTPRedirectHandler, "redirect_request", return_value=None
        ):
            assert (
                handler.redirect_request(
                    req,
                    None,
                    302,
                    "Found",
                    {},
                    "https://codeload.github.com/manndreas/kraut-control/legacy.zip/v0.14.0",
                )
                is None
            )

        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            handler.redirect_request(req, None, 302, "Found", {}, "http://github.com/downgrade")

        opener = sources._build_github_opener()
        handler_names = {type(h).__name__ for h in getattr(opener, "handlers", ())}
        assert "FileHandler" not in handler_names
        assert "FTPHandler" not in handler_names

        # Verify default opener path and max_bytes enforcement in _read_bounded_http_response.
        mock_opener = MagicMock()
        mock_opener.open.return_value = _FakeHttpResponse(200, b"123456")
        with patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener):
            assert sources._read_bounded_http_response(req, 5.0, max_bytes=10) == b"123456"
            with pytest.raises(models.DeployRuntimeError, match="exceeds maximum allowed size"):
                sources._read_bounded_http_response(req, 5.0, max_bytes=4)

    def test_github_release_zipball_fallback_errors_and_integrity_checks(
        self, tmp_path: Path
    ) -> None:
        zipball = _build_release_zip(
            tmp_path / "zipball.zip", version="0.13.0", prefix="manndreas-kraut-control-abc123/"
        )
        zipball_bytes = zipball.read_bytes()

        def _zipball_opener(req: urllib.request.Request, timeout: float) -> bytes:
            del timeout
            assert req.headers["Authorization"] == "Bearer zipball-tok"
            if "/releases/tags/v0.13.0" in req.full_url:
                return json.dumps(
                    {
                        "tag_name": "v0.13.0",
                        "assets": [],
                        "zipball_url": "https://api.github.com/repos/manndreas/kraut-control/zipball/v0.13.0",
                    }
                ).encode("utf-8")
            return zipball_bytes

        payload = sources.prepare_github_release_payload(
            deploy_ha.SPEC,
            "0.13.0",
            tmp_path / "extract",
            cache_dir=tmp_path / "cache",
            env_values={"GH_TOKEN": "zipball-tok"},
            opener=_zipball_opener,
            include_blueprints=True,
        )
        assert payload.version == "0.13.0"
        assert "critical_safety_alerts.yaml" in payload.blueprint_files

        # HTTP 404, HTTP 500, network error, invalid JSON, and unexpected JSON payload.
        with pytest.raises(models.DeployRuntimeError, match="was not found"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v9.9.9",
                tmp_path / "ext404",
                opener=lambda req, _t: (_ for _ in ()).throw(
                    _make_http_error(req.full_url, 404, "Not Found")
                ),
            )

        with pytest.raises(models.DeployRuntimeError, match="HTTP 500"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v0.14.0",
                tmp_path / "ext500",
                opener=lambda req, _t: (_ for _ in ()).throw(
                    _make_http_error(req.full_url, 500, "Server Error")
                ),
            )

        with pytest.raises(models.DeployRuntimeError, match="Unable to reach GitHub"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v0.14.0",
                tmp_path / "extnet",
                opener=lambda _req, _t: (_ for _ in ()).throw(urllib.error.URLError("offline")),
            )

        with pytest.raises(models.DeployRuntimeError, match="invalid JSON"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v0.14.0",
                tmp_path / "extbadjson",
                opener=lambda _req, _t: b"{not json",
            )

        with pytest.raises(models.DeployRuntimeError, match="Unexpected response payload"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v0.14.0",
                tmp_path / "extbadpayload",
                opener=lambda _req, _t: b"[]",
            )

        # Download error after metadata succeeds.
        def _dl_fail_opener(req: urllib.request.Request, timeout: float) -> bytes:
            del timeout
            if "/releases/tags/" in req.full_url:
                return json.dumps(
                    {
                        "tag_name": "v0.14.0",
                        "assets": [
                            {
                                "name": "kraut-control-v0.14.0.zip",
                                "browser_download_url": "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/kraut-control-v0.14.0.zip",
                            }
                        ],
                    }
                ).encode("utf-8")
            raise urllib.error.URLError("connection reset")

        with pytest.raises(models.DeployRuntimeError, match="Failed to download release archive"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v0.14.0",
                tmp_path / "ext_dl_fail",
                cache_dir=tmp_path / "cache_dl_fail",
                opener=_dl_fail_opener,
            )

        # Asset size and SHA-256 verification failures.
        with pytest.raises(models.DeployRuntimeError, match="size mismatch"):
            sources._verify_downloaded_asset(
                b"abc",
                sources._ReleaseAsset(
                    "https://github.com/x", expected_size=10, expected_sha256=None
                ),
                "v0.14.0",
            )
        with pytest.raises(models.DeployRuntimeError, match="SHA-256 mismatch"):
            sources._verify_downloaded_asset(
                b"abc",
                sources._ReleaseAsset(
                    "https://github.com/x", expected_size=3, expected_sha256="0" * 64
                ),
                "v0.14.0",
            )

        # Version mismatch between release tag and manifest.json.
        bad_zip = _build_release_zip(tmp_path / "mismatch.zip", version="9.9.9")
        bad_bytes = bad_zip.read_bytes()

        def _bad_opener(req: urllib.request.Request, timeout: float) -> bytes:
            del timeout
            if "/releases/tags/v0.14.0" in req.full_url:
                return json.dumps(
                    {
                        "tag_name": "v0.14.0",
                        "assets": [
                            {
                                "name": "kraut-control-v0.14.0.zip",
                                "browser_download_url": "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/kraut-control-v0.14.0.zip",
                            }
                        ],
                    }
                ).encode("utf-8")
            return bad_bytes

        cache_bad = tmp_path / "cache_bad"
        with pytest.raises(models.DeployRuntimeError, match="integrity mismatch"):
            sources.prepare_github_release_payload(
                deploy_ha.SPEC,
                "v0.14.0",
                tmp_path / "extract_bad",
                cache_dir=cache_bad,
                opener=_bad_opener,
            )
        assert not list(cache_bad.glob("*.part"))

    def test_locate_extracted_root_and_verified_payload_errors(self, tmp_path: Path) -> None:
        # Nested single directory containing manifest.json directly.
        nested = tmp_path / "nested_root" / "wrapper"
        _make_integration_tree(nested, version="0.14.0")
        base, integ = sources._locate_extracted_root(tmp_path / "nested_root", "kraut_control")
        assert base == nested
        assert integ == nested

        # Archive missing manifest.json anywhere.
        empty_root = tmp_path / "empty_root"
        empty_root.mkdir()
        with pytest.raises(models.DeployRuntimeError, match="does not contain"):
            sources._locate_extracted_root(empty_root, "kraut_control")

        # Domain mismatch, missing version, missing blueprints dir, empty blueprints dir.
        wrong_domain = _make_integration_tree(tmp_path / "wrong_dom", domain="other_domain")
        with pytest.raises(models.DeployConfigError, match="Manifest domain mismatch"):
            sources._build_verified_payload(
                deploy_ha.SPEC, wrong_domain, source_kind="local", source_label="test"
            )

        no_ver = _make_integration_tree(tmp_path / "no_ver")
        (no_ver / "manifest.json").write_text(
            json.dumps({"domain": "kraut_control"}), encoding="utf-8"
        )
        with pytest.raises(models.DeployConfigError, match="missing a 'version'"):
            sources._build_verified_payload(
                deploy_ha.SPEC, no_ver, source_kind="local", source_label="test"
            )

        valid_dir = _make_integration_tree(tmp_path / "valid_integ")
        bp_missing_root = tmp_path / "no_bp_root"
        bp_missing_root.mkdir()
        with pytest.raises(models.DeployConfigError, match="Blueprints directory not found"):
            sources._build_verified_payload(
                deploy_ha.SPEC,
                valid_dir,
                source_kind="local",
                source_label="test",
                blueprints_root=bp_missing_root,
            )

        bp_empty_root = tmp_path / "empty_bp_root"
        (bp_empty_root / "blueprints" / "automation" / "kraut_control").mkdir(parents=True)
        with pytest.raises(models.DeployConfigError, match="No blueprint files found"):
            sources._build_verified_payload(
                deploy_ha.SPEC,
                valid_dir,
                source_kind="local",
                source_label="test",
                blueprints_root=bp_empty_root,
            )

    def test_git_release_rollback_and_local_build_paths(self, tmp_path: Path) -> None:
        fake_git = tmp_path / "fake_git"
        _make_integration_tree(fake_git / "custom_components" / "kraut_control", version="0.14.0")
        _make_blueprints_tree(fake_git, version="0.14.0")
        tar_buf = io.BytesIO()
        with tarfile.open(fileobj=tar_buf, mode="w") as tar:
            for file_path in sorted(fake_git.rglob("*")):
                if file_path.is_file():
                    rel = file_path.relative_to(fake_git)
                    tar.add(file_path, arcname=rel.as_posix())
        tar_bytes = tar_buf.getvalue()

        def _fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[Any]:
            del kwargs
            if cmd[:3] == ["git", "tag", "-l"]:
                return subprocess.CompletedProcess(
                    cmd, 0, "v0.9.2\nv0.14.0\nv0.15.0-rc.1\nv0.13.0\n", ""
                )
            if cmd[:3] == ["git", "rev-parse", "--verify"]:
                assert "refs/tags/v0.14.0^{commit}" in cmd
                return subprocess.CompletedProcess(cmd, 0, "deadbeef\n", "")
            if cmd[:3] == ["git", "archive", "--format=tar"]:
                assert "refs/tags/v0.14.0" in cmd
                assert "blueprints/automation/kraut_control" in cmd
                return subprocess.CompletedProcess(cmd, 0, tar_bytes, b"")
            raise AssertionError(f"Unexpected git command: {cmd}")

        with patch("tools._ha_deploy.sources.subprocess.run", side_effect=_fake_run):
            payload = sources.prepare_git_release_payload(
                deploy_ha.SPEC,
                "latest",
                tmp_path / "git_extract",
                repo_root=tmp_path,
                include_blueprints=True,
            )
        assert payload.version == "0.14.0"
        assert payload.source_label == "Git tag v0.14.0"
        assert "ai_grow_check.yaml" in payload.blueprint_files

        # Git helper error branches: missing git, tag list error, no stable tags, missing tag, archive fail.
        with (
            patch("tools._ha_deploy.sources.subprocess.run", side_effect=FileNotFoundError),
            pytest.raises(models.DeployRuntimeError, match="not found on PATH"),
        ):
            sources.resolve_latest_stable_git_tag(tmp_path)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["git"], 1, "", "fatal: not a repo"),
            ),
            pytest.raises(models.DeployRuntimeError, match="not a repo"),
        ):
            sources.resolve_latest_stable_git_tag(tmp_path)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["git"], 0, "v0.15.0-rc.1\n", ""),
            ),
            pytest.raises(models.DeployRuntimeError, match="No stable vX.Y.Z"),
        ):
            sources.resolve_latest_stable_git_tag(tmp_path)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["git"], 1, "", ""),
            ),
            pytest.raises(models.DeployRuntimeError, match="was not found locally"),
        ):
            sources.prepare_git_release_payload(
                deploy_ha.SPEC, "v9.9.9", tmp_path / "g1", repo_root=tmp_path
            )

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=[
                    subprocess.CompletedProcess(["git"], 0, "deadbeef\n", ""),
                    FileNotFoundError(),
                ],
            ),
            pytest.raises(models.DeployRuntimeError, match="not found on PATH"),
        ):
            sources.prepare_git_release_payload(
                deploy_ha.SPEC, "v0.14.0", tmp_path / "g2", repo_root=tmp_path
            )

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=[
                    subprocess.CompletedProcess(["git"], 0, "deadbeef\n", ""),
                    subprocess.CompletedProcess(["git"], 1, b"", b"pathspec missing"),
                ],
            ),
            pytest.raises(models.DeployRuntimeError, match="git archive failed"),
        ):
            sources.prepare_git_release_payload(
                deploy_ha.SPEC, "v0.14.0", tmp_path / "g3", repo_root=tmp_path
            )

        # Rollback missing archive.
        with pytest.raises(models.DeployConfigError, match="backup archive not found"):
            sources.prepare_rollback_payload(
                deploy_ha.SPEC, tmp_path / "missing.tar.gz", tmp_path / "rb"
            )

        # Local build and bundle-check error/success paths.
        no_build_spec = _make_spec(fake_git, frontend_build_cmd=())
        with pytest.raises(models.DeployConfigError, match="does not configure a frontend build"):
            sources.prepare_local_payload(no_build_spec, run_build=True)

        with (
            patch("tools._ha_deploy.sources.subprocess.run", side_effect=FileNotFoundError),
            pytest.raises(models.DeployConfigError, match="not found on PATH"),
        ):
            sources.prepare_local_payload(deploy_ha.SPEC, repo_root=fake_git)

        with (
            patch("tools._ha_deploy.sources.subprocess.run", side_effect=FileNotFoundError),
            pytest.raises(models.DeployRuntimeError, match="not found on PATH"),
        ):
            sources.prepare_local_payload(deploy_ha.SPEC, repo_root=fake_git, run_build=True)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["node"], 1, "", "stale bundle"),
            ),
            pytest.raises(models.DeployConfigError, match="Frontend bundle is out of date"),
        ):
            sources.prepare_local_payload(deploy_ha.SPEC, repo_root=fake_git)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["node"], 1),
            ),
            pytest.raises(models.DeployRuntimeError, match="Frontend build failed"),
        ):
            sources.prepare_local_payload(deploy_ha.SPEC, repo_root=fake_git, run_build=True)

        # Successful --build and clean/dirty git source labels.
        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess(["node"], 0),
                subprocess.CompletedProcess(["git"], 0, "main\n", ""),
                subprocess.CompletedProcess(["git"], 0, "abc1234\n", ""),
                subprocess.CompletedProcess(["git"], 0, " M foo.py\n", ""),
            ],
        ):
            built = sources.prepare_local_payload(
                deploy_ha.SPEC, repo_root=fake_git, run_build=True
            )
        assert built.source_label == "Local (main @ abc1234, dirty)"

        with patch("tools._ha_deploy.sources.subprocess.run", side_effect=FileNotFoundError):
            assert sources._describe_local_git_source(fake_git) == "Local working tree"


class TestHaApiAndLogs:
    """Tests for HaApiClient, restart waiting, redirect blocking, and log filtering."""

    def test_filter_domain_log_lines_handles_loader_notice_info_unrelated_and_tracebacks(
        self,
    ) -> None:
        assert ha_api.filter_domain_log_lines("", "kraut_control") == []
        log = "\n".join(
            [
                "orphan line before any timestamp header",
                "2026-12-24 23:00:01.100 WARNING (SyncWorker_0) [homeassistant.loader] "
                "We found a custom integration kraut_control which has not been tested by Home Assistant.",
                "2026-12-24 23:00:01.500 WARNING (MainThread) [homeassistant.components.mqtt] "
                "Unrelated broker warning",
                "2026-12-24 23:00:02.000 INFO (MainThread) [custom_components.kraut_control] "
                "Tick complete value_errors=0 read_error=None",
                "2026-12-24 23:00:03.000 WARNING (MainThread) [custom_components.kraut_control.coordinator] "
                "Sensor reading stale",
                "2026-12-24 23:00:04.000 ERROR (MainThread) [homeassistant.core] "
                "Error doing job: Task exception was never retrieved",
                "Traceback (most recent call last):",
                '  File "/config/custom_components/kraut_control/coordinator/core.py", line 42, in _tick',
                "RuntimeError: boom",
            ]
        )
        lines = ha_api.filter_domain_log_lines(log, "kraut_control")
        assert len(lines) == 2
        assert "Sensor reading stale" in lines[0]
        assert "Error doing job" in lines[1]
        assert "core.py" in lines[1]

    def test_ha_api_client_requests_tls_truncation_restart_and_errors(self) -> None:
        # verify_tls=False configures SSL context with hostname check off and CERT_NONE.
        created_contexts: list[ssl.SSLContext] = []
        real_create_ctx = ssl.create_default_context

        def _capture_ctx(*args: Any, **kwargs: Any) -> ssl.SSLContext:
            ctx = real_create_ctx(*args, **kwargs)
            created_contexts.append(ctx)
            return ctx

        with patch("tools._ha_deploy.ha_api.ssl.create_default_context", side_effect=_capture_ctx):
            ha_api.HaApiClient(
                models.HaApiConfig(origin="https://ha.local:8123", token="tok", verify_tls=False)
            )
        assert len(created_contexts) == 1
        assert created_contexts[0].verify_mode == ssl.CERT_NONE
        assert created_contexts[0].check_hostname is False

        cfg = models.HaApiConfig(origin="https://ha.local:8123", token="tok_123")
        api = ha_api.HaApiClient(cfg)
        handler_names = {type(h).__name__ for h in getattr(api._opener, "handlers", ())}
        assert "FileHandler" not in handler_names
        assert "FTPHandler" not in handler_names

        responses: list[tuple[int, str] | Exception] = [
            (200, json.dumps({"message": "API running."})),
            (200, json.dumps({"message": "Wrong payload"})),
            (
                200,
                json.dumps(
                    {
                        "version": "2026.12.3",
                        "location_name": "Home",
                        "state": "RUNNING",
                        "components": ["kraut_control", "recorder"],
                    }
                ),
            ),
            (200, json.dumps({"result": "valid", "errors": None})),
            http.client.RemoteDisconnected("Remote end closed connection without response"),
            (200, json.dumps({"version": "2026.12.3", "state": "RUNNING", "components": []})),
            (200, json.dumps({"version": "2026.12.3", "state": "STOPPING", "components": []})),
            urllib.error.URLError("Connection refused"),
            (200, json.dumps({"version": "2026.12.3", "state": "STARTING", "components": []})),
            (
                200,
                json.dumps(
                    {
                        "version": "2026.12.3",
                        "location_name": "Home",
                        "state": "RUNNING",
                        "components": ["kraut_control"],
                    }
                ),
            ),
            (200, "2026-12-24 23:00:03 WARNING [custom_components.kraut_control] warn1\n"),
            (200, json.dumps([])),  # trigger_restart returning cleanly without disconnect
            _make_http_error(
                "https://ha.local:8123/api/services/homeassistant/restart",
                401,
                "Unauthorized",
                b"bad token",
            ),
            ssl.SSLError("WRONG_VERSION_NUMBER"),
            (200, "not-json"),
            (200, "[]"),
        ]

        def _fake_open(req: urllib.request.Request, timeout: float = 20.0) -> _FakeHttpResponse:
            del timeout
            assert req.headers["Authorization"] == "Bearer tok_123"
            nxt = responses.pop(0)
            if isinstance(nxt, Exception):
                raise nxt
            return _FakeHttpResponse(nxt[0], nxt[1])

        api._opener = MagicMock()
        api._opener.open.side_effect = _fake_open

        assert api.check_api_root() == "API running."
        with pytest.raises(models.DeployRuntimeError, match="unexpected payload"):
            api.check_api_root()

        info = api.get_instance_info()
        assert info.version == "2026.12.3"
        assert api.check_config() == (True, None)
        assert api.trigger_restart() is True

        now = [0.0]
        restarted = ha_api.wait_for_ha_restart(
            api,
            timeout_seconds=30.0,
            poll_interval=2.0,
            sleep_fn=lambda s: now.__setitem__(0, now[0] + s),
            monotonic_fn=lambda: now[0],
        )
        assert restarted.state == "RUNNING"
        assert "kraut_control" in restarted.components

        error_lines = api.get_domain_error_lines("kraut_control")
        assert error_lines is not None
        assert len(error_lines) == 1
        assert api.trigger_restart() is False
        with pytest.raises(models.DeployRuntimeError, match="HTTP 401: bad token"):
            api.trigger_restart()
        with pytest.raises(models.DeployRuntimeError, match="HA_SCHEME=http"):
            api.check_api_root()
        with pytest.raises(models.DeployRuntimeError, match="non-JSON"):
            api.check_config()
        with pytest.raises(models.DeployRuntimeError, match="non-object"):
            api.check_config()

        # Oversized responses are bounded cleanly; unreadable HTTPError bodies degrade to empty detail.
        api._opener.open.side_effect = None
        api._opener.open.return_value = _FakeHttpResponse(200, "x" * 50)
        with patch("tools._ha_deploy.ha_api._MAX_HA_RESPONSE_BYTES", 16):
            status, body = api._request("GET", "/api/error_log")
        assert status == 200
        assert len(body) == 16

        broken_err = _make_http_error("https://ha.local:8123/api/", 500, "Err")
        with patch.object(broken_err, "read", side_effect=OSError("closed")):
            assert ha_api._safe_read_http_error(broken_err) == ""

    def test_wait_for_ha_restart_timeouts(self) -> None:
        api = MagicMock(spec=ha_api.HaApiClient)
        api.get_instance_info.return_value = models.HaInstanceInfo(
            version="2026.12.3", location_name="Home", state="RUNNING", components=frozenset()
        )
        now = [0.0]
        with pytest.raises(models.DeployRuntimeError, match="never left RUNNING"):
            ha_api.wait_for_ha_restart(
                api,
                timeout_seconds=3.0,
                poll_interval=1.0,
                sleep_fn=lambda s: now.__setitem__(0, now[0] + s),
                monotonic_fn=lambda: now[0],
            )

        api.get_instance_info.side_effect = models.DeployRuntimeError("Connection refused")
        now[0] = 0.0
        with pytest.raises(models.DeployRuntimeError, match="come back online"):
            ha_api.wait_for_ha_restart(
                api,
                timeout_seconds=3.0,
                poll_interval=1.0,
                saw_down=True,
                sleep_fn=lambda s: now.__setitem__(0, now[0] + s),
                monotonic_fn=lambda: now[0],
            )

    def test_no_redirect_handler_blocks_token_leak(self) -> None:
        handler = ha_api.NoRedirectHandler()
        req = urllib.request.Request("https://ha.local:8123/api/")
        with pytest.raises(models.DeployRuntimeError, match="unexpected redirect"):
            handler.redirect_request(req, None, 302, "Found", {}, "https://evil.invalid/")


class TestCliAndOrchestration:
    """Tests for action classification, restart orchestration, flag validation, and CLI flows."""

    def test_classify_action_all_branches(self, tmp_path: Path) -> None:
        src_dir = _make_integration_tree(tmp_path / "src", version="0.14.0")
        files = archives.collect_directory_hashes(src_dir)
        release_payload = models.SourcePayload(
            source_kind="release",
            source_label="GitHub Release v0.14.0",
            version="0.14.0",
            domain="kraut_control",
            root_dir=src_dir,
            files=files,
        )
        local_payload = models.SourcePayload(
            source_kind="local",
            source_label="Local",
            version="0.14.0",
            domain="kraut_control",
            root_dir=src_dir,
            files=files,
        )
        diff_changed = models.FileDiff(added=(), modified=("__init__.py",), removed=())
        diff_same = models.FileDiff(added=(), modified=(), removed=())

        assert (
            cli.classify_action(release_payload, models.RemoteState(False, None, {}), diff_changed)
            == "INSTALL"
        )
        assert (
            cli.classify_action(
                release_payload, models.RemoteState(True, "0.14.0", files), diff_same
            )
            == "UP-TO-DATE"
        )
        assert (
            cli.classify_action(release_payload, models.RemoteState(True, None, {}), diff_changed)
            == "UPDATE"
        )
        assert (
            cli.classify_action(
                release_payload, models.RemoteState(True, "0.13.0", {}), diff_changed
            )
            == "UPDATE"
        )
        assert (
            cli.classify_action(
                release_payload, models.RemoteState(True, "0.15.0", {}), diff_changed
            )
            == "DOWNGRADE"
        )
        assert (
            cli.classify_action(
                release_payload, models.RemoteState(True, "0.14.0", {}), diff_changed
            )
            == "SYNC"
        )
        assert (
            cli.classify_action(local_payload, models.RemoteState(True, "0.14.0", {}), diff_changed)
            == "UPDATE (same version)"
        )

    def test_perform_restart_and_verify_api_and_cli_fallbacks(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        transport = MagicMock()
        api = MagicMock(spec=ha_api.HaApiClient)

        api.check_config.return_value = (False, "Invalid YAML")
        assert (
            cli.perform_restart_and_verify(
                deploy_ha.SPEC, api, transport, was_installed=True, timeout_seconds=60.0
            )
            == 1
        )
        api.trigger_restart.assert_not_called()

        api.check_config.return_value = (True, None)
        api.trigger_restart.return_value = False
        api.get_domain_error_lines.return_value = ["WARNING kraut_control sample"]
        with patch(
            "tools._ha_deploy.cli.wait_for_ha_restart",
            return_value=models.HaInstanceInfo(
                "2026.12.3", "Home", "RUNNING", frozenset({"kraut_control"})
            ),
        ):
            assert (
                cli.perform_restart_and_verify(
                    deploy_ha.SPEC, api, transport, was_installed=True, timeout_seconds=60.0
                )
                == 0
            )
        assert "Found 1 warning/error" in capsys.readouterr().out

        # Clean logs + missing loaded component warning (was_installed=True) and fresh-install hint.
        api.get_domain_error_lines.return_value = []
        with patch(
            "tools._ha_deploy.cli.wait_for_ha_restart",
            return_value=models.HaInstanceInfo("2026.12.3", "Home", "RUNNING", frozenset()),
        ):
            assert (
                cli.perform_restart_and_verify(
                    deploy_ha.SPEC, api, transport, was_installed=True, timeout_seconds=60.0
                )
                == 0
            )
            out_missing = capsys.readouterr().out
            assert "not listed among loaded components" in out_missing
            assert "Error log check clean" in out_missing

            assert (
                cli.perform_restart_and_verify(
                    deploy_ha.SPEC, api, transport, was_installed=False, timeout_seconds=60.0
                )
                == 0
            )
            assert "Settings -> Devices & services" in capsys.readouterr().out

        # HA CLI fallback: check fail, restart fail, success, and unavailable CLI.
        transport.run_ha_cli.return_value = (1, "", "bad config")
        assert (
            cli.perform_restart_and_verify(
                deploy_ha.SPEC, None, transport, was_installed=True, timeout_seconds=60.0
            )
            == 1
        )

        transport.run_ha_cli.side_effect = [(0, "ok", ""), (1, "", "restart failed")]
        assert (
            cli.perform_restart_and_verify(
                deploy_ha.SPEC, None, transport, was_installed=True, timeout_seconds=60.0
            )
            == 1
        )

        transport.run_ha_cli.side_effect = [(0, "ok", ""), (0, "restarted", "")]
        assert (
            cli.perform_restart_and_verify(
                deploy_ha.SPEC, None, transport, was_installed=True, timeout_seconds=200.0
            )
            == 0
        )
        assert transport.run_ha_cli.call_args.kwargs["timeout"] == 200.0

        transport.run_ha_cli.side_effect = None
        transport.run_ha_cli.return_value = None
        assert (
            cli.perform_restart_and_verify(
                deploy_ha.SPEC, None, transport, was_installed=False, timeout_seconds=60.0
            )
            == 0
        )

    def test_confirm_apply_tty_eof_and_abort(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr("tools._ha_deploy.cli.sys.stdin", MagicMock(isatty=lambda: False))
        with pytest.raises(models.DeployConfigError, match="interactive terminal"):
            cli.confirm_apply("UPDATE", "kraut_control", "0.14.0", restart=False, yes=False)

        monkeypatch.setattr("tools._ha_deploy.cli.sys.stdin", MagicMock(isatty=lambda: True))
        with patch("builtins.input", return_value="y"):
            assert (
                cli.confirm_apply("UPDATE", "kraut_control", "0.14.0", restart=True, yes=False)
                is True
            )
        with patch("builtins.input", side_effect=EOFError):
            assert (
                cli.confirm_apply("UPDATE", "kraut_control", "0.14.0", restart=False, yes=False)
                is False
            )

    def test_create_transport_and_source_payload_dispatch(self, tmp_path: Path) -> None:
        with pytest.raises(models.DeployConfigError, match="SSH configuration missing"):
            cli._create_transport(
                models.DeployConfig(transport="ssh", config_dir="/config", ssh=None, ha_api=None)
            )

        ssh_transport = cli._create_transport(
            models.DeployConfig(
                transport="ssh",
                config_dir="/config",
                ssh=models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config"),
                ha_api=None,
            )
        )
        assert isinstance(ssh_transport, transports.SshTransport)

        spec = _make_spec(tmp_path)
        parser = cli._build_parser(spec)
        with patch("tools._ha_deploy.cli.prepare_rollback_payload") as mock_rb:
            cli._prepare_source_payload(
                spec, parser.parse_args(["--rollback", "b.tar.gz"]), tmp_path
            )
            mock_rb.assert_called_once()
        with patch("tools._ha_deploy.cli.prepare_git_release_payload") as mock_git:
            cli._prepare_source_payload(
                spec,
                parser.parse_args(["--release", "v0.14.0", "--release-source", "git"]),
                tmp_path,
            )
            mock_git.assert_called_once()
        with patch("tools._ha_deploy.cli.prepare_github_release_payload") as mock_gh:
            cli._prepare_source_payload(spec, parser.parse_args(["--release"]), tmp_path)
            mock_gh.assert_called_once()

    @pytest.mark.parametrize(
        "argv",
        [
            ["--yes"],
            ["--restart"],
            ["--force"],
            ["--offline", "--apply"],
            ["--release-source", "git"],
            ["--release", "--rollback", "foo.tar.gz"],
            ["--blueprints", "--rollback", "foo.tar.gz"],
            ["--build", "--release"],
            ["--build", "--skip-build-check"],
            ["--timeout", "0"],
            ["--timeout", "nan"],
            ["--timeout", "inf"],
        ],
    )
    def test_main_rejects_invalid_flag_combinations(self, argv: list[str]) -> None:
        assert deploy_ha.main(argv) == 2

    def test_main_dry_run_apply_blueprints_up_to_date_and_force(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        fake_repo = tmp_path / "repo"
        extra = {f"extra_{idx:02d}.py": f"v = {idx}\n" for idx in range(12)}
        _make_integration_tree(
            fake_repo / "custom_components" / "kraut_control",
            version="0.14.0",
            extra_files=extra,
        )
        _make_blueprints_tree(fake_repo, version="0.14.0")
        (fake_repo / "hacs.json").write_text(
            json.dumps({"homeassistant": "2026.12.3"}), encoding="utf-8"
        )
        spec = _make_spec(fake_repo)
        ha_config = tmp_path / "ha_cfg"
        ha_config.mkdir()

        # Offline dry run (including explicit --env-file).
        env_file = tmp_path / "custom.env"
        env_file.write_text("GITHUB_TOKEN=tok\n", encoding="utf-8")
        assert cli.main(spec, ["--offline", "--blueprints", "--env-file", str(env_file)]) == 0
        assert "2 blueprint(s)" in capsys.readouterr().out

        # Dry run against empty HA config prints "not installed".
        assert (
            cli.main(spec, ["--transport", "local", "--config-dir", str(ha_config), "--no-api"])
            == 0
        )
        assert "Installed   : not installed" in capsys.readouterr().out

        # Dry run downgrade prints warning, diff sample truncation, and missing blueprints status.
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.15.0")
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
        assert "Action      : DOWNGRADE" in dry_out
        assert "WARNING: Downgrading" in dry_out
        assert "... and 3 more" in dry_out
        assert "Blueprints  : blueprints/automation/kraut_control (not installed)" in dry_out

        # Interactive abort returns exit code 1.
        monkeypatch.setattr("tools._ha_deploy.cli.sys.stdin", MagicMock(isatty=lambda: True))
        with patch("builtins.input", return_value="n"):
            assert (
                cli.main(
                    spec,
                    ["--transport", "local", "--config-dir", str(ha_config), "--no-api", "--apply"],
                )
                == 1
            )

        # Apply deploys both integration and blueprints, backing up old integration.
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
        assert len(list(spec.backup_dir.glob("kraut_control-v0.15.0-*.tar.gz"))) == 1
        assert (
            ha_config / "blueprints" / "automation" / "kraut_control" / "ai_grow_check.yaml"
        ).is_file()

        # Re-running --apply without changes exits 0 early as UP-TO-DATE.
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
        assert "Target is already up to date" in capsys.readouterr().out

        # Modifying only a blueprint updates blueprints (with backup) while integration is UP-TO-DATE.
        (
            fake_repo / "blueprints" / "automation" / "kraut_control" / "ai_grow_check.yaml"
        ).write_text("blueprint:\n  name: Updated\n", encoding="utf-8")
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
        assert len(list(spec.backup_dir.glob("kraut_control-blueprints-*.tar.gz"))) == 1

        # Re-running with --force uses REDEPLOY label cleanly.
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
        assert "REDEPLOY" in capsys.readouterr().out

        # Blueprints already up to date while integration changes skips blueprint deploy cleanly.
        (fake_repo / "custom_components" / "kraut_control" / "__init__.py").write_text(
            'VERSION = "0.14.0-changed"\n', encoding="utf-8"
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
                    "--blueprints",
                    "--apply",
                    "--yes",
                ],
            )
            == 0
        )

    def test_main_api_preflight_ha_version_warning_restart_and_errors(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        fake_repo = tmp_path / "repo"
        _make_integration_tree(fake_repo / "custom_components" / "kraut_control", version="0.14.0")
        (fake_repo / "hacs.json").write_text(
            json.dumps({"homeassistant": "2026.12.3"}), encoding="utf-8"
        )
        spec = _make_spec(fake_repo)
        ha_config = tmp_path / "ha_cfg"
        _make_integration_tree(ha_config / "custom_components" / "kraut_control", version="0.13.0")

        env_file = tmp_path / "ha.env"
        env_file.write_text(
            f"DEPLOY_TRANSPORT=local\n"
            f"HA_CONFIG_DIR={ha_config}\n"
            f"HA_HOST=ha.local\n"
            f"HA_TOKEN=test_tok\n"
            f"HA_VERIFY_TLS=false\n",
            encoding="utf-8",
        )

        mock_api = MagicMock(spec=ha_api.HaApiClient)
        mock_api.check_api_root.return_value = "API running."
        mock_api.get_instance_info.return_value = models.HaInstanceInfo(
            version="2026.4.0",
            location_name="Lab",
            state="RUNNING",
            components=frozenset({"kraut_control"}),
        )

        with (
            patch("tools._ha_deploy.cli.HaApiClient", return_value=mock_api),
            patch(
                "tools._ha_deploy.cli.perform_restart_and_verify", return_value=0
            ) as mock_restart,
            patch.object(transports.LocalTransport, "backup_remote", return_value=False),
        ):
            rc = cli.main(spec, ["--env-file", str(env_file), "--apply", "--yes", "--restart"])
        assert rc == 0
        out = capsys.readouterr().out
        assert "HA_VERIFY_TLS=false" in out
        assert "older than minimum supported v2026.12.3" in out
        assert "Remote directory disappeared before backup" in out
        mock_restart.assert_called_once()

        # Config and runtime error exit codes plus KeyboardInterrupt (130).
        no_bp_spec = _make_spec(fake_repo, blueprints_relpath=None)
        assert cli.main(no_bp_spec, ["--offline", "--blueprints"]) == 2
        assert cli.main(spec, ["--offline", "--build"]) == 2

        with patch(
            "tools._ha_deploy.cli._prepare_source_payload",
            side_effect=models.DeployRuntimeError("boom"),
        ):
            assert cli.main(spec, ["--offline"]) == 1
        assert "ERROR: boom" in capsys.readouterr().err

        with patch("tools._ha_deploy.cli._prepare_source_payload", side_effect=KeyboardInterrupt):
            assert cli.main(spec, ["--offline"]) == 130

    def test_direct_script_invocation_help(self, monkeypatch: pytest.MonkeyPatch) -> None:
        script_path = models.REPO_ROOT / "tools" / "deploy_ha.py"
        proc = subprocess.run(
            [sys.executable, str(script_path), "--help"],
            capture_output=True,
            text=True,
            check=False,
        )
        assert proc.returncode == 0
        assert "KrautControl" in proc.stdout

        # Also exercise tools/deploy_ha.py __main__ bootstrap in-process for coverage.
        monkeypatch.setattr(sys, "argv", [str(script_path), "--help"])
        monkeypatch.setattr(sys, "path", list(sys.path))
        with pytest.raises(SystemExit) as exc_info:
            runpy.run_path(str(script_path), run_name="__main__")
        assert exc_info.value.code == 0
