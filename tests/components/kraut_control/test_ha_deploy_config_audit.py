"""Comprehensive security and edge-case audit tests for tools._ha_deploy.config."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import MappingProxyType
from unittest.mock import patch

import pytest

from tools._ha_deploy import config, models


class TestEnvTextParsing:
    """Audit .env syntax, BOM, quoting, comments, duplicates, and control characters."""

    def test_empty_bom_and_line_endings(self) -> None:
        assert config.parse_env_text("") == {}
        assert config.parse_env_text("\ufeff") == {}
        assert config.parse_env_text("\ufeff   \r\n# comment\r\n\t\r\n") == {}
        assert config.parse_env_text("\ufeffA=1\r\nB=2\rC=3\n") == {
            "A": "1",
            "B": "2",
            "C": "3",
        }

    def test_duplicate_bom_is_rejected(self) -> None:
        with pytest.raises(models.DeployConfigError, match="Invalid .env variable name"):
            config.parse_env_text("\ufeff\ufeffHA_HOST=ha.local\n")

    def test_export_prefix_variants(self) -> None:
        raw = (
            "export HA_HOST=ha.local\n"
            "export\tHA_PORT=8123\n"
            "export   SSH_USER = root\n"
            "export=literal_export_key\n"
            "export_dir=/tmp\n"
        )
        assert config.parse_env_text(raw) == {
            "HA_HOST": "ha.local",
            "HA_PORT": "8123",
            "SSH_USER": "root",
            "export": "literal_export_key",
            "export_dir": "/tmp",
        }

        with pytest.raises(models.DeployConfigError, match="Invalid .env variable name"):
            config.parse_env_text("export export HA_HOST=ha.local\n")
        with pytest.raises(models.DeployConfigError, match="missing '='"):
            config.parse_env_text("export\n")

    def test_inline_comments_empty_values_and_hashes(self) -> None:
        raw = (
            "EMPTY_PLAIN=\n"
            "EMPTY_SPACES=   \t  \n"
            "EMPTY_COMMENT= # inline comment after empty\n"
            "EMPTY_TAB_COMMENT=\t# tab inline comment\n"
            "HASH_LITERAL=#not-a-comment\n"
            "EMBEDDED_HASH=foo#bar # real comment\n"
            "EQUALS_IN_VAL=a=b=c==\n"
            'QUOTED_EMPTY=""\n'
            "SINGLE_EMPTY=''\n"
            'QUOTED_SPACES="  keep  "\n'
            "SINGLE_SPACES='  keep  '\n"
            'QUOTED_HASH="val # kept" # trailing comment\n'
            "SINGLE_HASH='val # kept'\t# trailing comment\n"
            'QUOTED_TRAILING_SPACES="val"   \n'
        )
        assert config.parse_env_text(raw) == {
            "EMPTY_PLAIN": "",
            "EMPTY_SPACES": "",
            "EMPTY_COMMENT": "",
            "EMPTY_TAB_COMMENT": "",
            "HASH_LITERAL": "#not-a-comment",
            "EMBEDDED_HASH": "foo#bar",
            "EQUALS_IN_VAL": "a=b=c==",
            "QUOTED_EMPTY": "",
            "SINGLE_EMPTY": "",
            "QUOTED_SPACES": "  keep  ",
            "SINGLE_SPACES": "  keep  ",
            "QUOTED_HASH": "val # kept",
            "SINGLE_HASH": "val # kept",
            "QUOTED_TRAILING_SPACES": "val",
        }

    def test_double_and_single_quote_escaping(self) -> None:
        raw = (
            r'ESCAPES="line1\nline2\r\t\"quoted\"\\"'
            "\n"
            r'UNKNOWN_ESC="keep\xliteral"'
            "\n"
            r'TRIPLE_BS="a\\\"b"'
            "\n"
            r"SINGLE_LITERAL='no\nescape\t\\'"
            "\n"
            'MIXED_D="\'"\n'
            "MIXED_S='\"'\n"
        )
        assert config.parse_env_text(raw) == {
            "ESCAPES": 'line1\nline2\r\t"quoted"\\',
            "UNKNOWN_ESC": r"keep\xliteral",
            "TRIPLE_BS": r"a\"b",
            "SINGLE_LITERAL": r"no\nescape\t\\",
            "MIXED_D": "'",
            "MIXED_S": '"',
        }

    def test_duplicate_keys_use_posix_last_wins_semantics(self) -> None:
        raw = "HA_HOST=first.local\nHA_HOST=second.local\nHA_TOKEN=secret\nHA_TOKEN=\n"
        assert config.parse_env_text(raw) == {
            "HA_HOST": "second.local",
            "HA_TOKEN": "",
        }

    @pytest.mark.parametrize(
        ("bad_env", "match"),
        [
            ("MISSING_EQUALS", "missing '='"),
            ("=value", "Invalid .env variable name"),
            ("123KEY=value", "Invalid .env variable name"),
            ("BAD-KEY=value", "Invalid .env variable name"),
            ("KEY NAME=value", "Invalid .env variable name"),
            ('KEY="', "Unterminated quote"),
            ("KEY='unterminated", "Unterminated quote"),
            (r'KEY="escaped\"', "Unterminated quote"),
            (r'KEY="trailing\\', "Unterminated quote"),
            ('KEY="val" extra', "Unexpected trailing"),
            ('KEY="val"#no-space-comment', "Unexpected trailing"),
            ("KEY='a\\'b'", "Unexpected trailing"),
            ("KEY=secret\x00value", "control characters"),
            ("KEY=secret\x1b[31mvalue", "control characters"),
            ("KEY=val1\x85OTHER=val2", "control characters"),
            ("KEY=val\x0bnext", "control characters"),
            ("KEY=val\x7f", "control characters"),
            ("# comment with \x1b escape\nKEY=ok", "control characters"),
        ],
    )
    def test_parse_env_text_rejects_malformed_and_control_char_inputs(
        self, bad_env: str, match: str
    ) -> None:
        with pytest.raises(models.DeployConfigError, match=match) as exc_info:
            config.parse_env_text(bad_env)
        assert "secret" not in str(exc_info.value)

    def test_quoted_error_messages_do_not_leak_secrets(self) -> None:
        with pytest.raises(models.DeployConfigError, match="Unterminated quote") as exc_info:
            config.parse_env_text('SSH_PASSWORD="top_secret_pw')
        assert "top_secret_pw" not in str(exc_info.value)

        with pytest.raises(models.DeployConfigError, match="Unexpected trailing") as exc_info:
            config.parse_env_text('SSH_PASSWORD="top" secret_suffix')
        assert "secret_suffix" not in str(exc_info.value)


class TestLoadEnvValues:
    """Audit .env file loading: symlinks, permissions, types, size, encoding, and precedence."""

    def test_file_overrides_fallback_and_accepts_readonly_mapping(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        env_file = tmp_path / ".env"
        env_file.write_bytes(b"\xef\xbb\xbfSSH_HOST=from-file.local\r\nHA_TOKEN=\r\n")
        fallback = MappingProxyType(
            {
                "SSH_HOST": "stale.local",
                "HA_TOKEN": "stale-token",
                "SSH_USER": "shell-user",
            }
        )
        loaded = config.load_env_values(env_file, explicit_env_file=True, fallback_environ=fallback)
        assert loaded == {
            "SSH_HOST": "from-file.local",
            "HA_TOKEN": "",
            "SSH_USER": "shell-user",
        }

        # Empty .env file is valid and preserves fallback values.
        empty_file = tmp_path / "empty.env"
        empty_file.write_text("", encoding="utf-8")
        assert config.load_env_values(
            empty_file, explicit_env_file=True, fallback_environ={"A": "1"}
        ) == {"A": "1"}

        # fallback_environ=None reads process os.environ.
        monkeypatch.setenv("SSH_HOST", "from-os-env.local")
        from_os = config.load_env_values(tmp_path / "missing.env", explicit_env_file=False)
        assert from_os["SSH_HOST"] == "from-os-env.local"

    def test_tilde_expansion_and_invalid_env_file_paths(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("HOME", str(tmp_path))
        env_file = tmp_path / "shared.env"
        env_file.write_text("SSH_HOST=tilde.local\n", encoding="utf-8")
        loaded = config.load_env_values(
            Path("~/shared.env"), explicit_env_file=True, fallback_environ={}
        )
        assert loaded == {"SSH_HOST": "tilde.local"}

        with pytest.raises(models.DeployConfigError, match="Could not expand env file"):
            config.load_env_values(
                Path("~nonexistent_user_99999/.env"), explicit_env_file=True, fallback_environ={}
            )

        with pytest.raises(models.DeployConfigError, match="contains control characters"):
            config.load_env_values(
                Path("/tmp/bad\n.env"), explicit_env_file=True, fallback_environ={}
            )

        monkeypatch.setenv("HOME", f"{tmp_path}/bad\nhome")
        with pytest.raises(models.DeployConfigError, match="contains control characters"):
            config.load_env_values(
                Path("~/shared.env"), explicit_env_file=True, fallback_environ={}
            )

    def test_missing_env_file_explicit_vs_optional(self, tmp_path: Path) -> None:
        missing = tmp_path / "absent.env"
        assert config.load_env_values(
            missing, explicit_env_file=False, fallback_environ={"X": "1"}
        ) == {"X": "1"}
        with pytest.raises(models.DeployConfigError, match="does not exist"):
            config.load_env_values(missing, explicit_env_file=True, fallback_environ={})

    def test_rejects_symlinks_directories_and_fifos(self, tmp_path: Path) -> None:
        real_env = tmp_path / "real.env"
        real_env.write_text("SSH_HOST=ha.local\n", encoding="utf-8")

        sym_env = tmp_path / "sym.env"
        sym_env.symlink_to(real_env)
        for explicit in (False, True):
            with pytest.raises(models.DeployConfigError, match="symbolic link"):
                config.load_env_values(sym_env, explicit_env_file=explicit, fallback_environ={})

        dangling_sym = tmp_path / "dangling.env"
        dangling_sym.symlink_to(tmp_path / "missing.env")
        with pytest.raises(models.DeployConfigError, match="symbolic link"):
            config.load_env_values(dangling_sym, explicit_env_file=False, fallback_environ={})

        dir_env = tmp_path / "env_dir"
        dir_env.mkdir()
        with pytest.raises(models.DeployConfigError, match="not a regular file"):
            config.load_env_values(dir_env, explicit_env_file=True, fallback_environ={})

        fifo_env = tmp_path / "fifo.env"
        os.mkfifo(fifo_env)
        with pytest.raises(models.DeployConfigError, match="not a regular file"):
            config.load_env_values(fifo_env, explicit_env_file=True, fallback_environ={})

    def test_permissions_os_errors_oversize_and_invalid_utf8(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        world_writable = tmp_path / "ww.env"
        world_writable.write_text("SSH_HOST=ha.local\n", encoding="utf-8")
        world_writable.chmod(0o646)
        try:
            with pytest.raises(models.DeployConfigError, match="world-writable"):
                config.load_env_values(world_writable, explicit_env_file=True, fallback_environ={})

            # On Windows, st_mode S_IWOTH does not represent Unix world-writability.
            monkeypatch.setattr(sys, "platform", "win32")
            assert config.load_env_values(
                world_writable, explicit_env_file=True, fallback_environ={}
            ) == {"SSH_HOST": "ha.local"}
        finally:
            world_writable.chmod(0o600)

        monkeypatch.undo()
        good_env = tmp_path / "good.env"
        good_env.write_text("SSH_HOST=ha.local\n", encoding="utf-8")
        good_env.chmod(0o600)
        with (
            patch("tools._ha_deploy.config.os.open", side_effect=PermissionError("denied")),
            pytest.raises(models.DeployConfigError, match="Failed to read env file"),
        ):
            config.load_env_values(good_env, explicit_env_file=True, fallback_environ={})

        bad_utf8 = tmp_path / "bad_utf8.env"
        bad_utf8.write_bytes(b"SSH_HOST=\xff\xfe\n")
        with pytest.raises(models.DeployConfigError, match="not valid UTF-8"):
            config.load_env_values(bad_utf8, explicit_env_file=True, fallback_environ={})

        oversized = tmp_path / "huge.env"
        oversized.write_bytes(b"A=" + b"x" * (1 * 1024 * 1024) + b"\n")
        with pytest.raises(models.DeployConfigError, match="exceeds maximum allowed size"):
            config.load_env_values(oversized, explicit_env_file=True, fallback_environ={})


class TestHostnameAndUrlValidation:
    """Audit hostname and HA_URL parsing, IPv6 scope-ID defense, DNS root dot, and netlocs."""

    @pytest.mark.parametrize(
        ("raw_host", "expected"),
        [
            ("ha.local", "ha.local"),
            ("  ha.local  ", "ha.local"),
            ("ha.local.", "ha.local."),
            ("HA-01.example.com", "HA-01.example.com"),
            ("192.168.1.50", "192.168.1.50"),
            ("fd00::1", "fd00::1"),
            ("[2001:0db8::0001]", "2001:db8::1"),
            ("a" * 63 + ".local", "a" * 63 + ".local"),
        ],
    )
    def test_validate_hostname_accepts_valid_inputs(self, raw_host: str, expected: str) -> None:
        assert config._validate_hostname(raw_host, "HA_HOST") == expected

    @pytest.mark.parametrize(
        ("bad_host", "match"),
        [
            ("", "Set HA_HOST"),
            ("   ", "Set HA_HOST"),
            ("ha.local\n", "valid hostname"),
            ("ha\x00.local", "valid hostname"),
            ("fe80::1%;id", "valid hostname"),
            ("fe80::1%;id\n", "valid hostname"),
            ("[fe80::1%eth0]", "valid hostname"),
            ("[fe80::1%25eth0]", "valid hostname"),
            ("ha%local", "valid hostname"),
            ("[fd00::1", "valid hostname"),
            ("fd00::1]", "valid hostname"),
            ("[ha.local]", "valid hostname"),
            ("[127.0.0.1]", "valid hostname"),
            ("[]", "valid hostname"),
            ("192.168.1.1:22", "without port"),
            (":::", "without port"),
            ("999.999.999.999", "valid hostname"),
            ("192.168.1.1.", "valid hostname"),
            ("01.2.3.4", "valid hostname"),
            ("12345", "valid hostname"),
            (".", "valid hostname"),
            ("..", "valid hostname"),
            ("ha.local..", "valid hostname"),
            ("ha.local...", "valid hostname"),
            ("ha..local", "valid hostname"),
            ("-bad.local", "valid hostname"),
            ("bad-.local", "valid hostname"),
            ("a" * 64 + ".local", "valid hostname"),
            (("a" * 50 + ".") * 5 + "com", "valid hostname"),
        ],
    )
    def test_validate_hostname_rejects_invalid_and_injection_inputs(
        self, bad_host: str, match: str
    ) -> None:
        with pytest.raises(models.DeployConfigError, match=match):
            config._validate_hostname(bad_host, "HA_HOST")

    @pytest.mark.parametrize(
        ("raw_url", "expected"),
        [
            ("http://ha.local:8123", "http://ha.local:8123"),
            ("https://ha.local/", "https://ha.local"),
            ("HTTPS://HA.LOCAL.:8123/", "https://ha.local.:8123"),
            ("https://[fd00::1]", "https://[fd00::1]"),
            ("http://[2001:0db8::0001]:8123/", "http://[2001:db8::1]:8123"),
            ("http://192.168.1.20:08123", "http://192.168.1.20:8123"),
        ],
    )
    def test_parse_ha_url_origin_accepts_valid_origins(self, raw_url: str, expected: str) -> None:
        assert config._parse_ha_url_origin(raw_url) == expected

    @pytest.mark.parametrize(
        ("bad_url", "match"),
        [
            ("http://[ha.local]", "Invalid HA_URL"),
            ("http://[127.0.0.1]:8123", "Invalid HA_URL"),
            ("http://[::1", "Invalid HA_URL"),
            ("http://[[::1]]", "Invalid HA_URL"),
            ("http://[]", "Invalid HA_URL"),
            ("http://ha\t.local:8123", "control characters"),
            ("http://ha.local:8123\r\n", "control characters"),
            ("http://ha.local:", "empty port"),
            ("https://[fd00::1]:", "empty port"),
            ("http://ha.local:99999", "Invalid port"),
            ("http://ha.local:abc", "Invalid port"),
            ("http://ha.local:+8123", "Invalid port"),
            ("http://ha.local:-1", "Invalid port"),
            ("http://ha.local:٨١٢٣", "Invalid port"),
            ("http://ha.local:0", "1 to 65535"),
            ("ftp://ha.local:8123", "plain http:// or https://"),
            ("http:///path", "plain http:// or https://"),
            ("http://:8123", "plain http:// or https://"),
            ("http://user:pw@ha.local:8123", "credentials"),
            ("http://@ha.local:8123", "credentials"),
            ("http://user:@ha.local", "credentials"),
            ("http://ha.local/api", "credentials, path, query, or hash"),
            ("http://ha.local//", "credentials, path, query, or hash"),
            ("http://ha.local?x=1", "credentials, path, query, or hash"),
            ("http://ha.local?", "credentials, path, query, or hash"),
            ("http://ha.local#frag", "credentials, path, query, or hash"),
            ("http://ha.local#", "credentials, path, query, or hash"),
            ("https://[fe80::1%25eth0]:8123", "valid hostname"),
            ("https://ha.local..", "valid hostname"),
        ],
    )
    def test_parse_ha_url_origin_rejects_malformed_urls(self, bad_url: str, match: str) -> None:
        with pytest.raises(models.DeployConfigError, match=match):
            config._parse_ha_url_origin(bad_url)


class TestPortAndBoolParsing:
    """Audit port and boolean parsers including bool-as-int and non-ASCII digit rejection."""

    def test_validate_port_valid_and_default_cases(self) -> None:
        assert config._validate_port(None, default=22, name="SSH_PORT") == 22
        assert config._validate_port("", default=8123, name="HA_PORT") == 8123
        assert config._validate_port("   ", default=8123, name="HA_PORT") == 8123
        assert config._validate_port("1", default=22, name="SSH_PORT") == 1
        assert config._validate_port(" 65535 ", default=22, name="SSH_PORT") == 65535

    @pytest.mark.parametrize(
        ("raw_port", "default"),
        [
            (None, True),
            (None, False),
            (None, 0),
            (None, 65536),
            ("0", 22),
            ("022", 22),
            ("65536", 22),
            ("99999", 22),
            ("100000", 22),
            ("-1", 22),
            ("+22", 22),
            ("22_0", 22),
            ("22.0", 22),
            ("true", 22),
            ("٨١٢٣", 8123),
            ("22\n", 22),
            ("22\x00", 22),
        ],
    )
    def test_validate_port_rejects_invalid_tokens_and_bool_default(
        self, raw_port: str | None, default: int
    ) -> None:
        with pytest.raises(models.DeployConfigError, match="1 to 65535"):
            config._validate_port(raw_port, default=default, name="SSH_PORT")

    @pytest.mark.parametrize(
        ("raw_value", "default", "expected"),
        [
            (None, True, True),
            (None, False, False),
            ("", True, True),
            ("   ", False, False),
            ("1", False, True),
            ("true", False, True),
            ("YES", False, True),
            (" On ", False, True),
            ("0", True, False),
            ("false", True, False),
            ("NO", True, False),
            (" Off ", True, False),
        ],
    )
    def test_parse_bool_valid_tokens(
        self, raw_value: str | None, default: bool, expected: bool
    ) -> None:
        assert config._parse_bool(raw_value, default=default, name="HA_VERIFY_TLS") is expected

    @pytest.mark.parametrize("bad_bool", ["maybe", "2", "y", "n", "true\n", "\x00"])
    def test_parse_bool_rejects_invalid_tokens(self, bad_bool: str) -> None:
        with pytest.raises(models.DeployConfigError, match="Invalid boolean"):
            config._parse_bool(bad_bool, default=True, name="HA_VERIFY_TLS")


class TestBuildDeployConfigAndPrecedence:
    """Audit CLI override precedence, path normalization, strict_host narrowing, and secrets."""

    def test_cli_override_precedence_and_empty_override_rejection(self, tmp_path: Path) -> None:
        env = MappingProxyType(
            {
                "DEPLOY_TRANSPORT": "invalid-in-env",
                "HA_CONFIG_DIR": "/ignored/from/env",
                "HA_TOKEN": "bad token!",
            }
        )
        cfg = config.build_deploy_config(
            env,
            transport_override="local",
            config_dir_override=str(tmp_path),
            disable_api=True,
        )
        assert cfg.transport == "local"
        assert cfg.config_dir == str(tmp_path)
        assert cfg.ssh is None
        assert cfg.ha_api is None

        # Explicit empty/whitespace/control overrides never silently fall back to .env.
        for bad_transport in ("", "   ", "ftp", "local\n"):
            with pytest.raises(models.DeployConfigError, match="DEPLOY_TRANSPORT"):
                config.build_deploy_config(
                    {"DEPLOY_TRANSPORT": "local", "HA_CONFIG_DIR": str(tmp_path)},
                    transport_override=bad_transport,
                )

        for bad_dir in ("", "   "):
            with pytest.raises(models.DeployConfigError, match="--config-dir must not be empty"):
                config.build_deploy_config(
                    {"DEPLOY_TRANSPORT": "local", "HA_CONFIG_DIR": str(tmp_path)},
                    config_dir_override=bad_dir,
                )
            with pytest.raises(models.DeployConfigError, match="--config-dir must not be empty"):
                config.build_deploy_config(
                    {"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "/config"},
                    config_dir_override=bad_dir,
                )

        with pytest.raises(models.DeployConfigError, match="control characters"):
            config.build_deploy_config(
                {"SSH_HOST": "ha.local"},
                config_dir_override="/config\n",
            )

    def test_ssh_config_normalization_strict_host_and_secret_handling(self, tmp_path: Path) -> None:
        key_file = tmp_path / "id_ed25519"
        key_file.write_text("dummy", encoding="utf-8")

        cfg_accept_new = config.build_deploy_config(
            {
                "HA_HOST": "ha.local.",
                "HA_CONFIG_DIR": "///srv//ha///",
                "SSH_USER": "",
                "SSH_KEY_PATH": str(key_file),
                "SSH_PASSWORD": " secret with spaces ",
                "SSH_STRICT_HOST_KEY_CHECKING": "ACCEPT-NEW",
                "HA_TOKEN": "tok_secret_value",
                "HA_SCHEME": "HTTP",
                "HA_PORT": "8123",
            }
        )
        assert cfg_accept_new.ssh is not None
        assert cfg_accept_new.ssh.host == "ha.local."
        assert cfg_accept_new.ssh.user == "root"
        assert cfg_accept_new.ssh.config_dir == "/srv/ha"
        assert cfg_accept_new.config_dir == "/srv/ha"
        assert cfg_accept_new.ssh.password == " secret with spaces "
        assert cfg_accept_new.ssh.strict_host_key_checking == "accept-new"
        assert cfg_accept_new.ha_api is not None
        assert cfg_accept_new.ha_api.origin == "http://ha.local.:8123"
        assert "secret with spaces" not in repr(cfg_accept_new)
        assert "tok_secret_value" not in repr(cfg_accept_new)

        cfg_root_dir = config.build_deploy_config(
            {
                "SSH_HOST": "ha.local",
                "HA_CONFIG_DIR": "///",
                "SSH_STRICT_HOST_KEY_CHECKING": "",
            }
        )
        assert cfg_root_dir.ssh is not None
        assert cfg_root_dir.ssh.config_dir == "/"
        assert cfg_root_dir.ssh.strict_host_key_checking == "yes"

        # Default transport when DEPLOY_TRANSPORT is blank resolves to ssh with /config.
        cfg_default = config.build_deploy_config(
            {
                "DEPLOY_TRANSPORT": "  ",
                "SSH_HOST": "ha.local",
                "HA_TOKEN": "tok_url",
                "HA_URL": "https://ha.local:8123/",
            }
        )
        assert cfg_default.transport == "ssh"
        assert cfg_default.config_dir == "/config"
        assert cfg_default.ha_api is not None
        assert cfg_default.ha_api.origin == "https://ha.local:8123"

    def test_ssh_and_api_config_error_edges_and_secret_redaction(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        ca_dir = tmp_path / "ca_dir"
        ca_dir.mkdir()
        broken_link = tmp_path / "broken.pem"
        broken_link.symlink_to(tmp_path / "missing.pem")

        cases: list[tuple[dict[str, str], str, str | None]] = [
            ({"DEPLOY_TRANSPORT": "ssh\n", "SSH_HOST": "ha.local"}, "DEPLOY_TRANSPORT", None),
            ({"DEPLOY_TRANSPORT": "local"}, "Local transport requires HA_CONFIG_DIR", None),
            ({"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "relative/path"}, "absolute POSIX", None),
            ({"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "/config/../etc"}, "segments", None),
            ({"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "/config/."}, "segments", None),
            ({"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "/config\\sub"}, "backslashes", None),
            ({"SSH_HOST": "ha.local", "HA_CONFIG_DIR": "/config\n"}, "control characters", None),
            ({"SSH_HOST": "\n", "HA_HOST": "fallback.local"}, "valid hostname", None),
            ({"SSH_HOST": "ha.local", "SSH_USER": "-oProxyCommand=id"}, "SSH_USER", None),
            ({"SSH_HOST": "ha.local", "SSH_USER": "root\n"}, "SSH_USER", None),
            (
                {"SSH_HOST": "ha.local", "SSH_STRICT_HOST_KEY_CHECKING": "no"},
                "not permitted",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "SSH_STRICT_HOST_KEY_CHECKING": "yes\n"},
                "not permitted",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "SSH_PASSWORD": "my_pw\nline2"},
                "NUL or newline",
                "my_pw",
            ),
            (
                {"SSH_HOST": "ha.local", "SSH_PASSWORD": "my_pw\x00tail"},
                "NUL or newline",
                "my_pw",
            ),
            ({"SSH_HOST": "ha.local", "SSH_KEY_PATH": str(ca_dir)}, "SSH_KEY_PATH", None),
            ({"SSH_HOST": "ha.local", "SSH_KEY_PATH": str(broken_link)}, "SSH_KEY_PATH", None),
            (
                {"SSH_HOST": "ha.local", "SSH_KEY_PATH": "~nonexistent_user_99999/key"},
                "Could not expand SSH_KEY_PATH",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "SSH_KEY_PATH": "/tmp/key\n"},
                "control characters",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "HA_TOKEN": "bad secret!"},
                "HA_TOKEN",
                "bad secret!",
            ),
            (
                {"SSH_HOST": "ha.local", "HA_TOKEN": "super_secret\n"},
                "HA_TOKEN",
                "super_secret",
            ),
            (
                {"SSH_HOST": "ha.local", "HA_TOKEN": "\n"},
                "HA_TOKEN",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "HA_TOKEN": "tok"},
                "HA_URL or HA_HOST",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "HA_TOKEN": "tok", "HA_URL": "http://ha\t.local"},
                "control characters",
                None,
            ),
            (
                {"SSH_HOST": "ha.local", "HA_TOKEN": "tok", "HA_HOST": "ha.local\n"},
                "valid hostname",
                None,
            ),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_HOST": "ha.local",
                    "HA_SCHEME": "ftp",
                },
                "HA_SCHEME",
                None,
            ),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_HOST": "ha.local",
                    "HA_SCHEME": "http\n",
                },
                "HA_SCHEME",
                None,
            ),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_HOST": "ha.local",
                    "HA_CA_BUNDLE": str(ca_dir),
                },
                "HA_CA_BUNDLE",
                None,
            ),
            (
                {
                    "SSH_HOST": "ha.local",
                    "HA_TOKEN": "tok",
                    "HA_HOST": "ha.local",
                    "HA_CA_BUNDLE": "/tmp/ca\n.pem",
                },
                "control characters",
                None,
            ),
            (
                {"DEPLOY_TRANSPORT": "local", "HA_CONFIG_DIR": "~nonexistent_user_99999/cfg"},
                "Could not expand HA_CONFIG_DIR",
                None,
            ),
            (
                {"DEPLOY_TRANSPORT": "local", "HA_CONFIG_DIR": "/mnt/ha\n"},
                "control characters",
                None,
            ),
        ]
        for env, match, forbidden_secret in cases:
            with pytest.raises(models.DeployConfigError, match=match) as exc_info:
                config.build_deploy_config(env)
            if forbidden_secret is not None:
                assert forbidden_secret not in str(exc_info.value)

        # Local transport expands ~ and honors HA_SCHEME default when blank.
        monkeypatch.setenv("HOME", str(tmp_path))
        local_cfg = config.build_deploy_config(
            {
                "DEPLOY_TRANSPORT": "local",
                "HA_CONFIG_DIR": "~/mounted-ha",
                "HA_HOST": "fd00::5",
                "HA_SCHEME": "",
                "HA_TOKEN": "valid_tok",
            }
        )
        assert local_cfg.config_dir == str(tmp_path / "mounted-ha")
        assert local_cfg.ha_api is not None
        assert local_cfg.ha_api.origin == "https://[fd00::5]:8123"


class TestVersionComparisonAndExports:
    """Audit SemVer / HA PEP 440 parsing, precedence rules, and module exports."""

    def test_parse_semver_and_compare_versions_precedence(self) -> None:
        assert config.compare_versions("v0.14.0", "0.14.0") == 0
        assert config.compare_versions("0.14.0+build.1", "0.14.0+build.2") == 0
        assert config.compare_versions("0.14.0-RC.1", "0.14.0-rc.1") == 0
        assert config.compare_versions("0.14.0-1", "0.14.0-alpha") == -1
        assert config.compare_versions("0.14.0-alpha", "0.14.0-alpha.1") == -1
        assert config.compare_versions("2026.12.3.dev0", "2026.12.3b0") == 1
        assert config.compare_versions("2026.12.3b0.dev1", "2026.12.3") == -1
        assert config.compare_versions("0.14.0", "not-semver") == -1
        assert config.compare_versions("not-semver", "0.14.0") == 1
        assert config.compare_versions("custom", "custom") == 0

    @pytest.mark.parametrize(
        "bad_version",
        [
            "",
            "1.2",
            "not-semver",
            "0.14.0\n",
            "0.14.0\x00",
            "٢.٠.٠",
            "0.14.0-",
            "0.14.0-.",
            "0.14.0-rc..1",
            "0.14.0-rc.",
            "0.14.0+",
            "0.14.0+..",
            "0.14.0+build.",
        ],
    )
    def test_parse_semver_rejects_malformed_versions(self, bad_version: str) -> None:
        with pytest.raises(models.DeployConfigError, match="Unrecognized version"):
            config.parse_semver(bad_version)

    def test_module_exports(self) -> None:
        assert set(config.__all__) == {
            "build_deploy_config",
            "compare_versions",
            "load_env_values",
            "parse_env_text",
            "parse_semver",
        }
