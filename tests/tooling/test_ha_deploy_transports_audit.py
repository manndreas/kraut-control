"""Security, POSIX script, and edge-case audit tests for tools/_ha_deploy/transports.py."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import shlex
import stat
import subprocess
import tarfile
from pathlib import Path
from unittest.mock import patch

import pytest

from tools._ha_deploy import archives, models, transports


def _make_tar_gz_entries(entries: list[tuple[str, bytes, bytes, str]]) -> bytes:
    """Build a deterministic gzipped tar archive from ``(name, tar_type, payload, linkname)``."""
    buf = io.BytesIO()
    with (
        gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0) as gz,
        tarfile.open(fileobj=gz, mode="w:", format=tarfile.PAX_FORMAT) as tar,
    ):
        for name, tar_type, payload, linkname in entries:
            info = tarfile.TarInfo(name=name)
            info.type = tar_type
            info.mode = 0o755 if tar_type == tarfile.DIRTYPE else 0o644
            if tar_type in {tarfile.SYMTYPE, tarfile.LNKTYPE}:
                info.linkname = linkname
                tar.addfile(info)
            elif tar_type == tarfile.REGTYPE:
                info.size = len(payload)
                tar.addfile(info, io.BytesIO(payload))
            else:
                tar.addfile(info)
    return buf.getvalue()


def _make_sample_tree(root: Path, *, version: str = "1.0.0") -> tuple[bytes, dict[str, str]]:
    """Create a minimal integration tree and return ``(tar_gz_bytes, file_hashes)``."""
    root.mkdir(parents=True, exist_ok=True)
    manifest = json.dumps({"domain": "kraut_control", "name": "KrautControl", "version": version})
    (root / "manifest.json").write_text(manifest + "\n", encoding="utf-8")
    (root / "__init__.py").write_text(f'VERSION = "{version}"\n', encoding="utf-8")
    hashes = archives.collect_directory_hashes(root)
    return archives.build_clean_tar_gz(root, hashes), hashes


def _run_posix_sh_command(
    remote_command: str,
    *,
    stdin_bytes: bytes | None = None,
    timeout: float = 120.0,
) -> subprocess.CompletedProcess[bytes]:
    """Execute ``SshTransport``'s generated ``sh -c ...`` command locally via ``/bin/sh``."""
    del timeout
    parts = shlex.split(remote_command)
    assert parts[:2] == ["sh", "-c"]
    return subprocess.run(
        ["/bin/sh", "-c", parts[2]],
        input=stdin_bytes,
        capture_output=True,
        check=False,
    )


class TestExportsHelpersAndValidation:
    """Verify public exports, protocol conformance, helpers, and independent input validation."""

    def test_exports_protocol_and_formatting_helpers(self, tmp_path: Path) -> None:
        assert transports.__all__ == [
            "LocalTransport",
            "SshTransport",
            "parse_remote_inspect_output",
        ]
        for name in transports.__all__:
            assert hasattr(transports, name)

        local_t: models.Transport = transports.LocalTransport(str(tmp_path))
        ssh_t: models.Transport = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        assert local_t.describe_target() == f"local:{tmp_path}"
        assert ssh_t.describe_target() == "ssh://root@ha.local:22/config"

        assert transports._format_seconds(5.0) == "5s"
        assert transports._format_seconds(0.5) == "0.5s"
        assert transports._normalize_posix_dir("/") == "/"
        assert transports._normalize_posix_dir("/config/") == "/config"
        assert transports._join_posix("/", "themes") == "/themes"
        assert transports._join_posix("/config/", "themes") == "/config/themes"

        long_subdir = "/".join(["segment"] * 20)
        slug = transports._safe_staging_slug(long_subdir)
        assert len(slug) == transports._MAX_SLUG_CHARS
        assert "/" not in slug

        raw_ansi = "\x1b]0;evil-title\x07\x1b[31merr\x1b[0m\tcol\nline2\x00\x85\x1b]2;st\x1b\\ok"
        assert transports._strip_terminal_escapes(raw_ansi) == "err\tcol\nline2ok"
        assert transports._sanitize_error_text(raw_ansi) == "err col line2 ok"

    def test_local_transport_init_rejects_invalid_config_dir(self, tmp_path: Path) -> None:
        real_dir = tmp_path / "real"
        real_dir.mkdir()
        sym_dir = tmp_path / "sym"
        sym_dir.symlink_to(real_dir)

        for bad in ("", "   ", "/tmp/bad\n", "/tmp/bad\x00", "/tmp/bad\x1b[31m"):
            with pytest.raises(models.DeployConfigError, match="Invalid local HA config directory"):
                transports.LocalTransport(bad)

        with pytest.raises(models.DeployConfigError, match="symbolic link is not allowed"):
            transports.LocalTransport(str(sym_dir))

    @pytest.mark.parametrize(
        "bad_domain",
        [
            "",
            "../etc",
            "bad-domain",
            "_private",
            "trailing_",
            "UPPER",
            "kraut\ncontrol",
            "kraut\x1b",
        ],
    )
    def test_both_transports_independently_reject_invalid_domain(
        self, tmp_path: Path, bad_domain: str
    ) -> None:
        local_t = transports.LocalTransport(str(tmp_path))
        ssh_t = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        dest = tmp_path / "backup.tar.gz"
        for transport in (local_t, ssh_t):
            with pytest.raises(models.DeployConfigError, match="Invalid integration domain"):
                transport.inspect_remote(bad_domain)
            with pytest.raises(models.DeployConfigError, match="Invalid integration domain"):
                transport.backup_remote(bad_domain, dest)
            with pytest.raises(models.DeployConfigError, match="Invalid integration domain"):
                transport.deploy_archive(bad_domain, b"x", 1, "abc")

    @pytest.mark.parametrize(
        "bad_subdir",
        [
            "",
            "/",
            "/etc/passwd",
            "custom_components/",
            "custom_components//kraut_control",
            ".",
            "..",
            "../escape",
            "custom_components/../escape",
            "custom_components/./kraut_control",
            "custom_components/foo..bar",
            ".storage",
            "custom_components/.ha-deploy",
            "-flag/sub",
            ":(top)custom_components",
            "custom_components/foo.",
            "custom_components/ leading",
            "custom_components/trailing ",
            "custom_components\\kraut_control",
            "C:custom_components",
            "custom_components/C:sub",
            "custom_components/kraut\n",
            "custom_components/kraut\x00",
            "custom_components/kraut\x1b[31m",
        ],
    )
    def test_both_transports_independently_reject_invalid_rel_subdir(
        self, tmp_path: Path, bad_subdir: str
    ) -> None:
        local_t = transports.LocalTransport(str(tmp_path))
        ssh_t = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        dest = tmp_path / "backup.tar.gz"
        for transport in (local_t, ssh_t):
            with pytest.raises(models.DeployConfigError, match="Invalid target subdirectory"):
                transport.inspect_subdir(bad_subdir)
            with pytest.raises(models.DeployConfigError, match="Invalid target subdirectory"):
                transport.backup_subdir(bad_subdir, dest)
            with pytest.raises(models.DeployConfigError, match="Invalid target subdirectory"):
                transport.deploy_subdir_archive(bad_subdir, b"x", 1, "manifest.json", "abc")

    @pytest.mark.parametrize(
        "bad_count",
        [True, False, 0, -1, models.MAX_ARCHIVE_FILES + 1],
    )
    def test_both_transports_reject_invalid_expected_file_count(
        self, tmp_path: Path, bad_count: int
    ) -> None:
        local_t = transports.LocalTransport(str(tmp_path))
        ssh_t = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        for transport in (local_t, ssh_t):
            with pytest.raises(models.DeployConfigError, match="expected_file_count"):
                transport.deploy_subdir_archive(
                    "custom_components/kraut_control", b"x", bad_count, "manifest.json", "abc"
                )

    @pytest.mark.parametrize(
        "bad_check_file",
        [
            "",
            "/etc/passwd",
            "../etc/passwd",
            "sub/../../etc/passwd",
            ".",
            "..",
            "./manifest.json",
            "sub/",
            "sub//file.json",
            "sub\\file.json",
            "C:manifest.json",
            "sub/C:manifest.json",
            "manifest\n.json",
            "manifest\x00.json",
            "manifest\x1b.json",
        ],
    )
    def test_both_transports_reject_invalid_check_file(
        self, tmp_path: Path, bad_check_file: str
    ) -> None:
        local_t = transports.LocalTransport(str(tmp_path))
        ssh_t = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        for transport in (local_t, ssh_t):
            with pytest.raises(models.DeployConfigError, match="Invalid check_file path"):
                transport.deploy_subdir_archive(
                    "custom_components/kraut_control", b"x", 1, bad_check_file, "abc"
                )

    @pytest.mark.parametrize(
        "bad_sha",
        ["", "   ", "ABCDEF", "not-hex", "abc 123", "abc\n", "abc;id"],
    )
    def test_both_transports_reject_invalid_check_sha256_and_oversized_archives(
        self, tmp_path: Path, bad_sha: str
    ) -> None:
        local_t = transports.LocalTransport(str(tmp_path))
        ssh_t = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        for transport in (local_t, ssh_t):
            with pytest.raises(models.DeployConfigError, match="Invalid check_sha256"):
                transport.deploy_subdir_archive(
                    "custom_components/kraut_control", b"x", 1, "manifest.json", bad_sha
                )

        with patch("tools._ha_deploy.transports.MAX_ARCHIVE_BYTES", 4):
            for transport in (local_t, ssh_t):
                with pytest.raises(models.DeployRuntimeError, match="maximum allowed size"):
                    transport.deploy_subdir_archive(
                        "custom_components/kraut_control", b"12345", 1, "manifest.json", "abc"
                    )

    def test_both_transports_validate_destination_archive_and_ha_cli_inputs(
        self, tmp_path: Path
    ) -> None:
        local_t = transports.LocalTransport(str(tmp_path))
        ssh_t = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )

        real_file = tmp_path / "real.tar.gz"
        real_file.write_bytes(b"data")
        sym_dest = tmp_path / "sym.tar.gz"
        sym_dest.symlink_to(real_file)

        for transport in (local_t, ssh_t):
            with pytest.raises(models.DeployConfigError, match="Invalid backup archive path"):
                transport.backup_subdir("custom_components/kraut_control", Path("   "))
            with pytest.raises(models.DeployConfigError, match="Invalid backup archive path"):
                transport.backup_subdir("custom_components/kraut_control", Path("/tmp/bad\n.tar"))
            with pytest.raises(models.DeployRuntimeError, match="symlink backup destination"):
                transport.backup_subdir("custom_components/kraut_control", sym_dest)

            with pytest.raises(models.DeployConfigError, match="non-empty sequence"):
                transport.run_ha_cli("core check")
            with pytest.raises(models.DeployConfigError, match="non-empty sequence"):
                transport.run_ha_cli([])
            with pytest.raises(models.DeployConfigError, match="Invalid HA CLI argument"):
                transport.run_ha_cli(["core", ""])
            with pytest.raises(models.DeployConfigError, match="Invalid HA CLI argument"):
                transport.run_ha_cli(["core", "check\n"])
            for bad_timeout in (True, False, 0.0, -1.0, float("nan"), float("inf")):
                with pytest.raises(models.DeployConfigError, match="finite positive"):
                    transport.run_ha_cli(["core", "check"], timeout=bad_timeout)


class TestLocalTransportSecurityAndEdgeCases:
    """Verify LocalTransport symlink/TOCTOU defenses, empty backups, and manifest reading."""

    def test_local_transport_blocks_post_init_symlink_config_dir_and_ancestors(
        self, tmp_path: Path
    ) -> None:
        ha_config = tmp_path / "ha_config"
        ha_config.mkdir()
        outside = tmp_path / "outside"
        outside.mkdir()
        transport = transports.LocalTransport(str(ha_config))

        # Symlinked intermediate parent directory inside config_dir must never be traversed.
        cc_link = ha_config / "custom_components"
        cc_link.symlink_to(outside)
        with pytest.raises(models.DeployRuntimeError, match="symlink parent directory"):
            transport.inspect_remote("kraut_control")
        with pytest.raises(models.DeployRuntimeError, match="symlink parent directory"):
            transport.backup_remote("kraut_control", tmp_path / "b.tar.gz")
        with pytest.raises(models.DeployRuntimeError, match="symlink parent directory"):
            transport.deploy_archive("kraut_control", b"x", 1, "abc")
        cc_link.unlink()

        # Non-directory intermediate parent file is rejected on inspect/deploy and skipped on backup.
        cc_file = ha_config / "custom_components"
        cc_file.write_text("not a dir", encoding="utf-8")
        with pytest.raises(models.DeployRuntimeError, match="Parent path exists"):
            transport.inspect_remote("kraut_control")
        with pytest.raises(models.DeployRuntimeError, match="Parent path exists"):
            transport.deploy_archive("kraut_control", b"x", 1, "abc")
        assert transport.backup_remote("kraut_control", tmp_path / "b.tar.gz") is False
        cc_file.unlink()

        # Post-init TOCTOU swap of config_dir itself into a symlink is blocked everywhere.
        ha_config.rmdir()
        ha_config.symlink_to(outside)
        with pytest.raises(models.DeployRuntimeError, match="symlink HA config directory"):
            transport.inspect_remote("kraut_control")
        with pytest.raises(models.DeployRuntimeError, match="symlink HA config directory"):
            transport.backup_remote("kraut_control", tmp_path / "b.tar.gz")
        with pytest.raises(models.DeployRuntimeError, match="symlink HA config directory"):
            transport.deploy_archive("kraut_control", b"x", 1, "abc")

    def test_local_backup_handles_missing_empty_symlink_only_and_noise_only_dirs(
        self, tmp_path: Path
    ) -> None:
        missing_transport = transports.LocalTransport(str(tmp_path / "missing_cfg"))
        missing_dest = tmp_path / "missing_cfg_backup.tar.gz"
        assert missing_transport.backup_remote("kraut_control", missing_dest) is False
        assert not missing_dest.exists()

        ha_config = tmp_path / "ha_config"
        target = ha_config / "custom_components" / "kraut_control"
        target.mkdir(parents=True)
        transport = transports.LocalTransport(str(ha_config))

        # Empty directory returns False without creating an empty un-restorable archive.
        empty_dest = tmp_path / "empty.tar.gz"
        assert transport.backup_remote("kraut_control", empty_dest) is False
        assert not empty_dest.exists()

        # Symlink-only directory returns False without creating an archive.
        outside_file = tmp_path / "secret.txt"
        outside_file.write_text("secret", encoding="utf-8")
        (target / "escape_link").symlink_to(outside_file)
        sym_only_dest = tmp_path / "sym_only.tar.gz"
        assert transport.backup_remote("kraut_control", sym_only_dest) is False
        assert not sym_only_dest.exists()

        # Noise-only + empty subdir also returns False.
        (target / ".DS_Store").write_text("junk", encoding="utf-8")
        (target / "._appledouble").write_text("junk", encoding="utf-8")
        (target / "__MACOSX").mkdir()
        (target / "__MACOSX" / "ignored.py").write_text("junk", encoding="utf-8")
        (target / "empty_sub").mkdir()
        noise_dest = tmp_path / "noise_only.tar.gz"
        assert transport.backup_remote("kraut_control", noise_dest) is False
        assert not noise_dest.exists()

        # Adding a regular file produces a clean 0600 backup excluding the stray symlink and noise.
        (target / "manifest.json").write_text('{"version":"1.0.0"}\n', encoding="utf-8")
        good_dest = tmp_path / "good.tar.gz"
        assert transport.backup_remote("kraut_control", good_dest) is True
        assert stat.S_IMODE(good_dest.stat().st_mode) == 0o600
        with tarfile.open(good_dest, "r:gz") as tar:
            assert [m.name for m in tar.getmembers()] == ["manifest.json"]

    def test_local_deploy_staging_permissions_cleanup_and_toctou_swap_guards(
        self, tmp_path: Path
    ) -> None:
        ha_config = tmp_path / "ha_config"
        ha_config.mkdir()
        transport = transports.LocalTransport(str(ha_config))
        tar_bytes, hashes = _make_sample_tree(tmp_path / "src", version="1.2.3")

        # Verify staging dir is created and finalized with owner-only 0700 permissions.
        observed_staging_modes: list[int] = []
        orig_extract = archives.safe_extract_tar

        def _spy_extract(stream: io.BytesIO | Path, dest: Path) -> None:
            observed_staging_modes.append(stat.S_IMODE(dest.stat().st_mode))
            orig_extract(stream, dest)

        with patch("tools._ha_deploy.transports.safe_extract_tar", side_effect=_spy_extract):
            transport.deploy_archive(
                "kraut_control", tar_bytes, len(hashes), hashes["manifest.json"]
            )
        assert observed_staging_modes == [0o700]
        target = ha_config / "custom_components" / "kraut_control"
        assert stat.S_IMODE(target.stat().st_mode) == 0o700

        # Failure BEFORE staging.mkdir leaves staging_created=False cleanly.
        with (
            patch.object(Path, "mkdir", side_effect=OSError("mkdir blocked")),
            pytest.raises(models.DeployRuntimeError, match="Local deploy failed"),
        ):
            transport.deploy_archive(
                "kraut_control", tar_bytes, len(hashes), hashes["manifest.json"]
            )

        # Parent swapped to a symlink mid-deploy is caught by pre-swap re-verification.
        outside = tmp_path / "outside_swap"
        outside.mkdir()
        swap_config = tmp_path / "swap_config"
        (swap_config / "custom_components").mkdir(parents=True)
        swap_transport = transports.LocalTransport(str(swap_config))

        def _swap_parent_during_extract(stream: io.BytesIO | Path, dest: Path) -> None:
            orig_extract(stream, dest)
            cc = swap_config / "custom_components"
            cc.rmdir()
            cc.symlink_to(outside)

        with (
            patch(
                "tools._ha_deploy.transports.safe_extract_tar",
                side_effect=_swap_parent_during_extract,
            ),
            pytest.raises(models.DeployRuntimeError, match="symlink parent directory"),
        ):
            swap_transport.deploy_archive(
                "kraut_control", tar_bytes, len(hashes), hashes["manifest.json"]
            )
        assert not list(swap_config.glob(".ha-deploy-*"))
        assert not (outside / "kraut_control").exists()

        # Direct _atomic_swap_dirs TOCTOU safety checks.
        staging_dir = ha_config / ".staging_test"
        staging_dir.mkdir()
        prev_dir = ha_config / ".prev_test"

        sym_target = tmp_path / "sym_target"
        sym_target.symlink_to(target)
        with pytest.raises(models.DeployRuntimeError, match="symlink target"):
            transports.LocalTransport._atomic_swap_dirs(sym_target, staging_dir, prev_dir)

        file_target = tmp_path / "file_target"
        file_target.write_text("file", encoding="utf-8")
        with pytest.raises(models.DeployRuntimeError, match="non-directory target"):
            transports.LocalTransport._atomic_swap_dirs(file_target, staging_dir, prev_dir)

        prev_dir.mkdir()
        with pytest.raises(models.DeployRuntimeError, match="existing backup path"):
            transports.LocalTransport._atomic_swap_dirs(target, staging_dir, prev_dir)
        prev_dir.rmdir()

        # Fresh install swap failure reports "no previous directory existed" (not manual recovery).
        fresh_target = ha_config / "custom_components" / "brand_new"
        with (
            patch.object(Path, "rename", side_effect=OSError("EXDEV")),
            pytest.raises(models.DeployRuntimeError, match="no previous directory existed"),
        ):
            transports.LocalTransport._atomic_swap_dirs(fresh_target, staging_dir, prev_dir)

    def test_local_manifest_reader_and_control_char_filename_guards(self, tmp_path: Path) -> None:
        ha_config = tmp_path / "ha_config"
        target = ha_config / "custom_components" / "kraut_control"
        target.mkdir(parents=True)
        (target / "__init__.py").write_text("x = 1\n", encoding="utf-8")
        transport = transports.LocalTransport(str(ha_config))

        # Symlink manifest.json degrades to version=None.
        outside_manifest = tmp_path / "outside_manifest.json"
        outside_manifest.write_text('{"version": "9.9.9"}', encoding="utf-8")
        manifest_path = target / "manifest.json"
        manifest_path.symlink_to(outside_manifest)
        assert transport.inspect_remote("kraut_control").version is None
        manifest_path.unlink()

        # Directory named manifest.json degrades to version=None.
        manifest_path.mkdir()
        assert transport.inspect_remote("kraut_control").version is None
        manifest_path.rmdir()

        # FIFO named manifest.json must not block and degrades to version=None.
        os.mkfifo(manifest_path)
        assert transport.inspect_remote("kraut_control").version is None
        manifest_path.unlink()

        # Oversized manifest.json degrades to version=None.
        with patch("tools._ha_deploy.transports._MAX_MANIFEST_BYTES", 16):
            manifest_path.write_text('{"version": "1.2.3", "pad": "0123456789"}', encoding="utf-8")
            assert transport.inspect_remote("kraut_control").version is None

        # Control characters in manifest.json version degrade cleanly to version=None.
        for bad_ver in ("1.0.0\x1b[31m", "1.0.0\n", "1.0.0\x00", "1.0.0\x85", "   "):
            manifest_path.write_text(json.dumps({"version": bad_ver}), encoding="utf-8")
            state = transport.inspect_remote("kraut_control")
            assert state.installed is True
            assert state.version is None

        # Non-dict JSON manifest degrades to version=None.
        manifest_path.write_text("[]", encoding="utf-8")
        assert transport.inspect_remote("kraut_control").version is None

        # Valid manifest succeeds; control char filename wraps RemoteState failure as RuntimeError.
        manifest_path.write_text('{"version": "2.0.0"}', encoding="utf-8")
        assert transport.inspect_remote("kraut_control").version == "2.0.0"

        with (
            patch(
                "tools._ha_deploy.transports.collect_directory_hashes",
                return_value={"bad\x1bfile.py": "abc123"},
            ),
            pytest.raises(models.DeployRuntimeError, match="Failed to inspect target directory"),
        ):
            transport.inspect_remote("kraut_control")


class TestSshTransportSecurityAndPosixScripts:
    """Verify SshTransport flags, askpass, redaction, and POSIX/BusyBox script safety."""

    def test_ssh_flags_askpass_and_subprocess_error_sanitization(self) -> None:
        canary_input = "-n %s \\n 'quoted' $HOME"
        cfg = models.SshConfig(
            host="ha.local",
            port=2222,
            user="root",
            config_dir="/config",
            password=canary_input,
        )
        transport = transports.SshTransport(cfg)
        cmd = transport._base_ssh_cmd()
        assert "ForwardAgent=no" in cmd
        assert "ForwardX11=no" in cmd
        assert "ClearAllForwardings=yes" in cmd
        assert canary_input not in " ".join(cmd)

        # Verify askpass blocks all host-key prompts and prints tricky password literally.
        real_run = subprocess.run

        def _check_askpass(argv: list[str], **kwargs: object) -> subprocess.CompletedProcess[bytes]:
            env = kwargs["env"]
            assert isinstance(env, dict)
            helper = Path(str(env["SSH_ASKPASS"]))
            assert stat.S_IMODE(helper.stat().st_mode) == 0o700
            for blocked_prompt in (
                "Are you sure you want to continue connecting (yes/no)?",
                "ED25519 key fingerprint is SHA256:abc",
                "Are you sure you want to continue connecting?",
            ):
                blocked = real_run([str(helper), blocked_prompt], env=env, capture_output=True)
                assert blocked.returncode == 1
                assert blocked.stdout == b""

            ok = real_run(
                [str(helper), "root@ha.local's password:"],
                env=env,
                capture_output=True,
                text=True,
            )
            assert ok.returncode == 0
            assert ok.stdout == f"{canary_input}\n"
            return subprocess.CompletedProcess(argv, 0, b"", b"")

        with patch("tools._ha_deploy.transports.subprocess.run", side_effect=_check_askpass):
            transport._run_ssh("true")

        # Validate timeout errors and fractional timeout formatting.
        for bad_timeout in (True, False, 0.0, -2.0, float("nan"), float("inf")):
            with pytest.raises(models.DeployConfigError, match="finite positive"):
                transport._run_ssh("true", timeout=bad_timeout)

        with (
            patch(
                "tools._ha_deploy.transports.subprocess.run",
                side_effect=subprocess.TimeoutExpired(["ssh"], 0.5),
            ),
            pytest.raises(models.DeployRuntimeError, match=r"timed out after 0\.5s"),
        ):
            transport._run_ssh("true", timeout=0.5)

        # Non-FileNotFoundError OSError redacts credential and strips terminal escapes.
        with (
            patch(
                "tools._ha_deploy.transports.subprocess.run",
                side_effect=PermissionError(f"\x1b[31mDenied {canary_input}\x1b[0m"),
            ),
            pytest.raises(models.DeployRuntimeError) as exc_info,
        ):
            transport._run_ssh("true")
        err_text = str(exc_info.value)
        assert canary_input not in err_text
        assert "\x1b" not in err_text
        assert "Denied ***" in err_text

        # Empty OSError message falls back cleanly to exception class name.
        with (
            patch("tools._ha_deploy.transports.subprocess.run", side_effect=PermissionError()),
            pytest.raises(models.DeployRuntimeError, match="PermissionError"),
        ):
            transport._run_ssh("true")

        # Stale _HA_DEPLOY_SSH_PW, SSH_ASKPASS, and SSH_ASKPASS_REQUIRE are stripped when password=None.
        key_transport = transports.SshTransport(
            models.SshConfig(host="ha.local", port=22, user="root", config_dir="/config")
        )
        captured_env: dict[str, str] = {}

        def _capture_env(argv: list[str], **kwargs: object) -> subprocess.CompletedProcess[bytes]:
            env = kwargs["env"]
            assert isinstance(env, dict)
            captured_env.update({str(k): str(v) for k, v in env.items()})
            return subprocess.CompletedProcess(argv, 0, b"", b"")

        with (
            patch.dict(
                os.environ,
                {
                    "_HA_DEPLOY_SSH_PW": "leaked",
                    "SSH_ASKPASS": "/usr/bin/askpass",
                    "SSH_ASKPASS_REQUIRE": "force",
                },
            ),
            patch("tools._ha_deploy.transports.subprocess.run", side_effect=_capture_env),
        ):
            key_transport._run_ssh("true")
        assert "_HA_DEPLOY_SSH_PW" not in captured_env
        assert "SSH_ASKPASS" not in captured_env
        assert "SSH_ASKPASS_REQUIRE" not in captured_env

        # _emit_remote_warnings emits only sanitized, redacted WARNING: lines to stderr.
        err_stream = io.StringIO()
        with patch("tools._ha_deploy.transports.sys.stderr", err_stream):
            transport._emit_remote_warnings(
                f"info line ignored\nWARNING: \x1b[33mcleanup failed for {canary_input}\x1b[0m\n".encode()
            )
        emitted = err_stream.getvalue()
        assert "info line ignored" not in emitted
        assert canary_input not in emitted
        assert "\x1b" not in emitted
        assert "WARNING: cleanup failed for ***" in emitted

        # _check_ssh_rc strips CSI/OSC escapes, bounds length, redacts credential, handles empty.
        noisy_stderr = (
            f"\x1b]0;title\x07\x1b[31mFail {canary_input}\x1b[0m\r\n" + ("x" * 2000)
        ).encode("utf-8")
        with pytest.raises(models.DeployRuntimeError) as rc_exc:
            transport._check_ssh_rc(
                subprocess.CompletedProcess(["ssh"], 1, b"", noisy_stderr), "deploy"
            )
        rc_msg = str(rc_exc.value)
        assert canary_input not in rc_msg
        assert "\x1b" not in rc_msg
        assert "Fail ***" in rc_msg
        assert len(rc_msg) < transports._MAX_SSH_ERROR_CHARS + 100

        with pytest.raises(models.DeployRuntimeError, match="no details"):
            transport._check_ssh_rc(
                subprocess.CompletedProcess(["ssh"], 1, b"", b"\x1b[31m\x1b[0m\n"), "deploy"
            )

    def test_ssh_inspect_and_backup_exclusion_parity_and_symlink_guards(
        self, tmp_path: Path
    ) -> None:
        real_config = tmp_path / "homeassistant"
        real_config.mkdir()
        # Simulate HAOS /config -> /homeassistant root symlink (must remain allowed).
        config_link = tmp_path / "config"
        config_link.symlink_to(real_config)

        target = real_config / "custom_components" / "kraut_control"
        target.mkdir(parents=True)
        (target / "manifest.json").write_text('{"version": "1.2.3"}\n', encoding="utf-8")
        (target / "__init__.py").write_text("X = 1\n", encoding="utf-8")
        (target / "sub").mkdir()
        (target / "sub" / "mod.py").write_text("Y = 2\n", encoding="utf-8")

        # Add every artifact excluded by archives.py to verify 100% parity.
        (target / "__pycache__").mkdir()
        (target / "__pycache__" / "mod.cpython-314.pyc").write_text("pyc", encoding="utf-8")
        (target / "__MACOSX").mkdir()
        (target / "__MACOSX" / "._manifest.json").write_text("mac", encoding="utf-8")
        (target / "sub" / "__MACOSX").mkdir()
        (target / "sub" / "__MACOSX" / "._mod.py").write_text("mac", encoding="utf-8")
        (target / "._appledouble").write_text("fork", encoding="utf-8")
        (target / ".DS_Store").write_text("ds", encoding="utf-8")
        (target / "Thumbs.db").write_text("thumbs", encoding="utf-8")
        (target / "stale.pyc").write_text("pyc", encoding="utf-8")
        (target / "stale.pyo").write_text("pyo", encoding="utf-8")
        (target / "UPPER.PYC").write_text("pyc", encoding="utf-8")
        (target / "UPPER.PYO").write_text("pyo", encoding="utf-8")

        expected_hashes = archives.collect_directory_hashes(target)
        assert sorted(expected_hashes) == ["__init__.py", "manifest.json", "sub/mod.py"]

        ssh_cfg = models.SshConfig(
            host="ha.local",
            port=22,
            user="root",
            config_dir=str(config_link),
            password="manifest-secret-pw",
        )
        transport = transports.SshTransport(ssh_cfg)

        with patch.object(transport, "_run_ssh", side_effect=_run_posix_sh_command):
            inspected = transport.inspect_remote("kraut_control")
            assert inspected.installed is True
            assert inspected.version == "1.2.3"
            assert inspected.files == expected_hashes

            backup_file = tmp_path / "ssh_parity_backup.tar.gz"
            assert transport.backup_remote("kraut_control", backup_file) is True
            with tarfile.open(backup_file, "r:gz") as tar:
                regular_names = sorted(
                    m.name.removeprefix("./") for m in tar.getmembers() if m.isreg()
                )
            assert regular_names == ["__init__.py", "manifest.json", "sub/mod.py"]

            # Empty existing target directory inspects cleanly as installed with 0 files.
            empty_target = real_config / "blueprints" / "automation" / "empty_ns"
            empty_target.mkdir(parents=True)
            empty_state = transport.inspect_subdir("blueprints/automation/empty_ns")
            assert empty_state == models.RemoteState(installed=True, version=None, files={})

            # Remote manifest with control characters degrades cleanly to version=None.
            (target / "manifest.json").write_text(
                json.dumps({"version": "1.2.3\x1b[31m"}), encoding="utf-8"
            )
            assert transport.inspect_remote("kraut_control").version is None

            # Symlinked intermediate ancestor inside config_dir is rejected on inspect & backup.
            outside = tmp_path / "outside"
            outside.mkdir()
            (real_config / "evil_parent").symlink_to(outside)
            with pytest.raises(models.DeployRuntimeError, match="ANCESTOR_IS_SYMLINK"):
                transport.inspect_subdir("evil_parent/target")
            with pytest.raises(models.DeployRuntimeError, match="ANCESTOR_IS_SYMLINK"):
                transport.backup_subdir("evil_parent/target", tmp_path / "never.tar.gz")

            # Empty directory backup over SSH fails closed during backup sanitization.
            with pytest.raises(models.DeployRuntimeError, match="no valid entries"):
                transport.backup_subdir(
                    "blueprints/automation/empty_ns", tmp_path / "empty_ssh.tar.gz"
                )

        # Unexpected stdout containing password redacts password in raised DeployRuntimeError.
        with (
            patch.object(
                transport,
                "_run_ssh",
                return_value=subprocess.CompletedProcess(
                    ["ssh"], 0, b"BANNER manifest-secret-pw\n", b""
                ),
            ),
            pytest.raises(models.DeployRuntimeError) as parse_exc,
        ):
            transport.inspect_remote("kraut_control")
        assert "manifest-secret-pw" not in str(parse_exc.value)
        assert "***" in str(parse_exc.value)

        # Short password matching a hex substring must NOT corrupt parsed SHA-256 digests.
        short_pw_transport = transports.SshTransport(
            models.SshConfig(
                host="ha.local",
                port=22,
                user="root",
                config_dir=str(config_link),
                password="ab",
            )
        )
        fake_digest = "ab" * 32
        with patch.object(
            short_pw_transport,
            "_run_ssh",
            return_value=subprocess.CompletedProcess(
                ["ssh"],
                0,
                f"STATUS=PRESENT\nFILES_BEGIN\n{fake_digest}\tmanifest.json\nFILES_END\n".encode(),
                b"",
            ),
        ):
            parsed_short = short_pw_transport.inspect_remote("kraut_control")
        assert parsed_short.files == {"manifest.json": fake_digest}

    def test_ssh_deploy_unique_staging_one_part_subdir_and_security_rejections(
        self, tmp_path: Path
    ) -> None:
        ha_config = tmp_path / "remote_config"
        ha_config.mkdir()
        ssh_cfg = models.SshConfig(
            host="ha.local",
            port=22,
            user="root",
            config_dir=f"{ha_config}/",
        )
        transport = transports.SshTransport(ssh_cfg)
        tar_v1, hashes_v1 = _make_sample_tree(tmp_path / "src_v1", version="1.0.0")
        tar_v2, hashes_v2 = _make_sample_tree(tmp_path / "src_v2", version="2.0.0")

        # Capture generated scripts across back-to-back calls even with identical time_ns.
        scripts: list[str] = []

        def _recording_sh(
            remote_command: str,
            *,
            stdin_bytes: bytes | None = None,
            timeout: float = 120.0,
        ) -> subprocess.CompletedProcess[bytes]:
            parts = shlex.split(remote_command)
            scripts.append(parts[2])
            return _run_posix_sh_command(remote_command, stdin_bytes=stdin_bytes, timeout=timeout)

        with (
            patch("tools._ha_deploy.transports.time.time_ns", return_value=1_700_000_000_000_000),
            patch.object(transport, "_run_ssh", side_effect=_recording_sh),
        ):
            # Deploy a 1-part subdir ("themes") and then update it immediately in the same ns.
            transport.deploy_subdir_archive(
                "themes", tar_v1, len(hashes_v1), "manifest.json", hashes_v1["manifest.json"]
            )
            transport.deploy_subdir_archive(
                "themes", tar_v2, len(hashes_v2), "manifest.json", hashes_v2["manifest.json"]
            )

        assert len(scripts) == 2
        stamps = [re.search(r'STAMP="\$\$-"([0-9a-f-]+)', s) for s in scripts]
        assert stamps[0] is not None and stamps[1] is not None
        assert stamps[0].group(1) != stamps[1].group(1)
        assert "$(date +%s)" not in scripts[0]
        assert not list(ha_config.glob(".ha-deploy-*"))

        themes_dir = ha_config / "themes"
        assert stat.S_IMODE(themes_dir.stat().st_mode) == 0o755
        assert json.loads((themes_dir / "manifest.json").read_text())["version"] == "2.0.0"

        # Staged archive containing a symlink is rejected and leaves previous install untouched.
        symlink_tar = _make_tar_gz_entries(
            [
                ("manifest.json", tarfile.REGTYPE, b'{"version":"3.0.0"}\n', ""),
                ("evil_link", tarfile.SYMTYPE, b"", "/etc/passwd"),
            ]
        )
        manifest_sha = hashlib.sha256(b'{"version":"3.0.0"}\n').hexdigest()
        with (
            patch.object(transport, "_run_ssh", side_effect=_run_posix_sh_command),
            pytest.raises(models.DeployRuntimeError, match="unsupported non-regular entry"),
        ):
            transport.deploy_subdir_archive("themes", symlink_tar, 1, "manifest.json", manifest_sha)
        assert json.loads((themes_dir / "manifest.json").read_text())["version"] == "2.0.0"
        assert not list(ha_config.glob(".ha-deploy-*"))

        # File-count mismatch, SHA mismatch, missing check_file, and symlink ancestor clean up staging.
        with patch.object(transport, "_run_ssh", side_effect=_run_posix_sh_command):
            with pytest.raises(models.DeployRuntimeError, match="Staged file count mismatch"):
                transport.deploy_subdir_archive(
                    "themes", tar_v2, 99, "manifest.json", hashes_v2["manifest.json"]
                )
            with pytest.raises(models.DeployRuntimeError, match="SHA-256 mismatch"):
                transport.deploy_subdir_archive(
                    "themes", tar_v2, len(hashes_v2), "manifest.json", "0" * 64
                )
            with pytest.raises(models.DeployRuntimeError, match="Staged archive missing"):
                transport.deploy_subdir_archive(
                    "themes", tar_v2, len(hashes_v2), "missing.json", "0" * 64
                )
            outside = tmp_path / "outside_ssh_deploy"
            outside.mkdir()
            (ha_config / "sym_parent").symlink_to(outside)
            with pytest.raises(models.DeployRuntimeError, match="ANCESTOR_IS_SYMLINK"):
                transport.deploy_subdir_archive(
                    "sym_parent/target",
                    tar_v2,
                    len(hashes_v2),
                    "manifest.json",
                    hashes_v2["manifest.json"],
                )
        assert not list(ha_config.glob(".ha-deploy-*"))
        assert not (outside / "target").exists()

        # Wrong count in DEPLOY_OK stdout marker is rejected even on exit 0.
        with (
            patch.object(
                transport,
                "_run_ssh",
                return_value=subprocess.CompletedProcess(["ssh"], 0, b"DEPLOY_OK count=999\n", b""),
            ),
            pytest.raises(models.DeployRuntimeError, match="DEPLOY_OK"),
        ):
            transport.deploy_subdir_archive(
                "themes", tar_v2, len(hashes_v2), "manifest.json", hashes_v2["manifest.json"]
            )

    def test_ssh_run_ha_cli_sanitizes_terminal_escapes_and_quotes_args(self) -> None:
        cfg = models.SshConfig(
            host="ha.local", port=22, user="root", config_dir="/config", password="pw!"
        )
        transport = transports.SshTransport(cfg)
        captured_cmd: list[str] = []

        def _fake_run(
            remote_command: str,
            *,
            stdin_bytes: bytes | None = None,
            timeout: float = 120.0,
        ) -> subprocess.CompletedProcess[bytes]:
            del stdin_bytes, timeout
            captured_cmd.append(remote_command)
            return subprocess.CompletedProcess(
                ["ssh"],
                0,
                b"\x1b[32mOK\x1b[0m\tline1\n\x1b]0;evil\x07pw!\x00",
                b"\x1b[31mwarn pw!\x1b[0m\n",
            )

        with patch.object(transport, "_run_ssh", side_effect=_fake_run):
            res = transport.run_ha_cli(["core", "check", "arg with space;id"])

        assert res == (0, "OK\tline1\n***", "warn ***\n")
        inner_script = shlex.split(captured_cmd[0])[2]
        assert "exec ha core check 'arg with space;id'" in inner_script


class TestParseRemoteInspectOutput:
    """Verify remote inspection parser handles truncation, control chars, and invalid metadata."""

    @pytest.mark.parametrize(
        "truncated_output",
        [
            "STATUS=PRESENT\n",
            "STATUS=PRESENT\nFILES_BEGIN\nabc123\tmanifest.json\n",
            "STATUS=PRESENT\nFILES_END\n",
            "STATUS=PRESENT\nFILES_BEGIN\nFILES_END\nMANIFEST_BEGIN\n{}\n",
        ],
    )
    def test_rejects_truncated_remote_inspect_output(self, truncated_output: str) -> None:
        with pytest.raises(models.DeployRuntimeError, match="truncated before completion"):
            transports.parse_remote_inspect_output(truncated_output)

    def test_sanitizes_unexpected_header_and_handles_missing_status(self) -> None:
        assert transports.parse_remote_inspect_output("STATUS=MISSING\n") == models.RemoteState(
            installed=False, version=None, files={}
        )
        with pytest.raises(models.DeployRuntimeError) as exc_info:
            transports.parse_remote_inspect_output("\x1b]0;pwn\x07\x1b[31mMOTD\x1b[0m")
        assert "\x1b" not in str(exc_info.value)
        assert "MOTD" in str(exc_info.value)

    @pytest.mark.parametrize(
        "manifest_payload",
        [
            json.dumps({"version": "1.0.0\x1b[31m"}),
            json.dumps({"version": "1.0.0\n"}),
            json.dumps({"version": "1.0.0\x00"}),
            json.dumps({"version": "   "}),
            "[]",
        ],
    )
    def test_malformed_manifest_version_degrades_to_none(self, manifest_payload: str) -> None:
        output = "\n".join(
            [
                "STATUS=PRESENT",
                "MANIFEST_BEGIN",
                manifest_payload,
                "MANIFEST_END",
                "FILES_BEGIN",
                "abc123\tmanifest.json",
                "FILES_END",
            ]
        )
        parsed = transports.parse_remote_inspect_output(output)
        assert parsed.installed is True
        assert parsed.version is None
        assert parsed.files == {"manifest.json": "abc123"}

    @pytest.mark.parametrize(
        "bad_file_row",
        [
            "abc123\t../escape.py",
            "abc123\t/etc/passwd",
            "abc123\tbad\x1bfile.py",
            "\tmanifest.json",
            "\\\tmanifest.json",
        ],
    )
    def test_invalid_file_metadata_raises_runtime_error_not_config_error(
        self, bad_file_row: str
    ) -> None:
        output = "\n".join(
            [
                "STATUS=PRESENT",
                "FILES_BEGIN",
                bad_file_row,
                "FILES_END",
            ]
        )
        with pytest.raises(models.DeployRuntimeError, match="invalid file metadata") as exc_info:
            transports.parse_remote_inspect_output(output)
        assert "\x1b" not in str(exc_info.value)
