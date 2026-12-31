"""Security, determinism, and edge-case tests for tools/_ha_deploy/archives.py."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import stat
import tarfile
import zipfile
from collections.abc import Iterator, Mapping
from pathlib import Path
from types import MappingProxyType
from unittest.mock import patch

import pytest

from tools._ha_deploy import _utils, archives, models


class _ReadOnlyMapping(Mapping[str, str]):
    """Minimal read-only Mapping implementation to verify non-dict Mapping callers."""

    def __init__(self, items: dict[str, str]) -> None:
        self._items = dict(items)

    def __getitem__(self, key: str) -> str:
        return self._items[key]

    def __iter__(self) -> Iterator[str]:
        return iter(self._items)

    def __len__(self) -> int:
        return len(self._items)


def _make_tar_gz_bytes(
    entries: list[tuple[str, bytes, bytes, str]],
    *,
    mode_override: int | None = None,
) -> bytes:
    """Build a gzipped tar archive from ``(name, tar_type, payload, linkname)`` tuples."""
    buf = io.BytesIO()
    with (
        gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0) as gz,
        tarfile.open(fileobj=gz, mode="w:", format=tarfile.PAX_FORMAT) as tar,
    ):
        for name, tar_type, payload, linkname in entries:
            info = tarfile.TarInfo(name=name)
            info.type = tar_type
            if mode_override is not None:
                info.mode = mode_override
            if tar_type in {tarfile.SYMTYPE, tarfile.LNKTYPE}:
                info.linkname = linkname
                tar.addfile(info)
            elif tar_type == tarfile.REGTYPE:
                info.size = len(payload)
                tar.addfile(info, io.BytesIO(payload))
            else:
                tar.addfile(info)
    return buf.getvalue()


class TestExportsAndLimits:
    """Verify public exports, limit validation, and byte-limit formatting."""

    def test_public_exports_exist_and_format_byte_limit(self) -> None:
        for name in archives.__all__:
            assert hasattr(archives, name)
        assert _utils.format_byte_limit(512) == "512 bytes"
        assert _utils.format_byte_limit(2 * 1024 * 1024) == "2 MiB"

    @pytest.mark.parametrize(
        ("kwargs", "match"),
        [
            ({"max_files": 0}, "max_files"),
            ({"max_files": -5}, "max_files"),
            ({"max_files": True}, "max_files"),
            ({"max_bytes": 0}, "max_bytes"),
            ({"max_bytes": -1}, "max_bytes"),
            ({"max_bytes": False}, "max_bytes"),
            ({"max_compression_ratio": 0.0}, "max_compression_ratio"),
            ({"max_compression_ratio": -10.0}, "max_compression_ratio"),
            ({"max_compression_ratio": float("nan")}, "max_compression_ratio"),
            ({"max_compression_ratio": float("inf")}, "max_compression_ratio"),
            ({"max_compression_ratio": True}, "max_compression_ratio"),
        ],
    )
    def test_invalid_extraction_limits_rejected(
        self,
        tmp_path: Path,
        kwargs: dict[str, int | float | bool],
        match: str,
    ) -> None:
        dummy_zip = tmp_path / "dummy.zip"
        with zipfile.ZipFile(dummy_zip, "w") as zf:
            zf.writestr("a.txt", "ok")

        max_files = kwargs.get("max_files", 10)
        max_bytes = kwargs.get("max_bytes", 1024)
        ratio = kwargs.get("max_compression_ratio", 100.0)
        assert isinstance(max_files, int)
        assert isinstance(max_bytes, int)
        assert isinstance(ratio, (int, float))

        with pytest.raises(models.DeployConfigError, match=match):
            archives.safe_extract_zip(
                dummy_zip,
                tmp_path / "out_zip",
                max_files=max_files,
                max_bytes=max_bytes,
                max_compression_ratio=ratio,
            )
        with pytest.raises(models.DeployConfigError, match=match):
            archives.safe_extract_tar(
                io.BytesIO(b""),
                tmp_path / "out_tar",
                max_files=max_files,
                max_bytes=max_bytes,
                max_compression_ratio=ratio,
            )
        with pytest.raises(models.DeployConfigError, match=match):
            archives.sanitize_and_validate_tar_gz_backup(
                b"x",
                max_files=max_files,
                max_bytes=max_bytes,
                max_compression_ratio=ratio,
            )

    def test_tracker_rejects_negative_declared_size(self) -> None:
        tracker = archives._ExtractionTracker(max_files=10, max_bytes=1024, compressed_size=64)
        with pytest.raises(models.DeployRuntimeError, match="negative size"):
            tracker.check_declared_size(-1)


class TestDirectoryHashingAndReaders:
    """Verify directory hashing, macOS filtering, manifest reading, and hacs.json parsing."""

    def test_collect_directory_hashes_filters_macos_uppercase_and_handles_symlinks(
        self, tmp_path: Path
    ) -> None:
        src = tmp_path / "src"
        (src / "__MACOSX" / "nested").mkdir(parents=True)
        (src / "__MACOSX" / "nested" / "ignored.py").write_text("junk", encoding="utf-8")
        (src / "UPPER.PYC").write_text("bytecode", encoding="utf-8")
        (src / "UPPER.PYO").write_text("bytecode", encoding="utf-8")
        (src / "._appledouble").write_text("fork", encoding="utf-8")
        (src / "good.py").write_bytes(b"print('ok')\n")

        hashes = archives.collect_directory_hashes(src)
        assert hashes == {"good.py": hashlib.sha256(b"print('ok')\n").hexdigest()}

        sym_root = tmp_path / "sym_root"
        sym_root.symlink_to(src)
        assert archives.collect_directory_hashes(sym_root, allow_symlinks=True) == hashes

    def test_collect_directory_hashes_propagates_walk_stat_and_open_errors(
        self, tmp_path: Path
    ) -> None:
        src = tmp_path / "src"
        sub = src / "sub"
        sub.mkdir(parents=True)
        target_file = sub / "mod.py"
        target_file.write_text("x = 1\n", encoding="utf-8")

        def _failing_walk(
            top: Path, *, followlinks: bool = False, onerror: object = None
        ) -> Iterator[tuple[str, list[str], list[str]]]:
            del top, followlinks
            assert callable(onerror)
            onerror(PermissionError(13, "Permission denied", str(sub)))
            return iter(())

        with (
            patch("tools._ha_deploy.archives.os.walk", side_effect=_failing_walk),
            pytest.raises(models.DeployConfigError, match="Failed to scan directory"),
        ):
            archives.collect_directory_hashes(src)

        with (
            patch.object(Path, "lstat", side_effect=OSError("stat failed")),
            pytest.raises(models.DeployConfigError, match="Failed to stat source file"),
        ):
            archives.collect_directory_hashes(src)

        with (
            patch("tools._ha_deploy.archives.os.open", side_effect=PermissionError("denied")),
            pytest.raises(models.DeployConfigError, match="Failed to read source file"),
        ):
            archives.collect_directory_hashes(src)

    def test_read_manifest_rejects_symlinks_invalid_utf8_and_os_errors(
        self, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside.json"
        outside.write_text('{"domain": "kraut_control"}', encoding="utf-8")

        root = tmp_path / "integ"
        root.mkdir()
        manifest = root / "manifest.json"
        manifest.symlink_to(outside)
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            archives.read_manifest(root)
        manifest.unlink()

        manifest.write_bytes(b"\xff\xfe")
        with pytest.raises(models.DeployConfigError, match="Invalid JSON"):
            archives.read_manifest(root)

        manifest.write_text('{"domain": "kraut_control", "version": "1.2.3"}', encoding="utf-8")
        assert archives.read_manifest(root) == {"domain": "kraut_control", "version": "1.2.3"}

        with (
            patch.object(Path, "read_text", side_effect=OSError("disk error")),
            pytest.raises(models.DeployConfigError, match="Failed to read"),
        ):
            archives.read_manifest(root)

    def test_read_min_ha_version_edge_cases(self, tmp_path: Path) -> None:
        outside = tmp_path / "outside_hacs.json"
        outside.write_text(json.dumps({"homeassistant": "2026.12.3"}), encoding="utf-8")

        repo = tmp_path / "repo"
        repo.mkdir()
        hacs = repo / "hacs.json"
        hacs.symlink_to(outside)
        assert archives.read_min_ha_version(repo) is None
        hacs.unlink()

        hacs.write_bytes(b"\xff\xfe")
        assert archives.read_min_ha_version(repo) is None

        hacs.write_text('["not", "an", "object"]', encoding="utf-8")
        assert archives.read_min_ha_version(repo) is None

        hacs.write_text(json.dumps({"homeassistant": 2026}), encoding="utf-8")
        assert archives.read_min_ha_version(repo) is None

        hacs.write_text(json.dumps({"homeassistant": "2026.12.3\n"}), encoding="utf-8")
        assert archives.read_min_ha_version(repo) is None

        hacs.write_text(json.dumps({"homeassistant": " 2026.12.3 "}), encoding="utf-8")
        assert archives.read_min_ha_version(repo) == "2026.12.3"


class TestPackagingAndDiff:
    """Verify deterministic tar.gz creation, Mapping widening, and path/symlink guards."""

    def test_build_clean_tar_gz_and_compute_diff_accept_readonly_mappings_and_are_deterministic(
        self, tmp_path: Path
    ) -> None:
        src = tmp_path / "src"
        (src / "pkg" / "sub").mkdir(parents=True)
        (src / "manifest.json").write_text('{"version":"1.0.0"}\n', encoding="utf-8")
        (src / "pkg" / "sub" / "a.py").write_text("a = 1\n", encoding="utf-8")
        (src / "pkg" / "sub" / "b.py").write_text("b = 2\n", encoding="utf-8")

        raw_hashes = archives.collect_directory_hashes(src)
        proxy_files: Mapping[str, str] = MappingProxyType(raw_hashes)
        custom_remote: Mapping[str, str] = _ReadOnlyMapping(
            {
                "manifest.json": raw_hashes["manifest.json"],
                "pkg/sub/a.py": "different",
                "old.py": "1",
            }
        )

        diff = archives.compute_diff(proxy_files, custom_remote)
        assert diff == models.FileDiff(
            added=("pkg/sub/b.py",),
            modified=("pkg/sub/a.py",),
            removed=("old.py",),
        )

        with patch("time.time", return_value=1_700_000_000.0):
            archive_one = archives.build_clean_tar_gz(src, proxy_files)
        with patch("time.time", return_value=1_800_000_000.0):
            archive_two = archives.build_clean_tar_gz(src, _ReadOnlyMapping(raw_hashes))

        # Both calls must be byte-identical with gzip header mtime == 0.
        assert archive_one == archive_two
        assert archive_one[4:8] == b"\x00\x00\x00\x00"

        with tarfile.open(fileobj=io.BytesIO(archive_one), mode="r:gz") as tar:
            members = tar.getmembers()
        assert [m.name for m in members] == [
            "manifest.json",
            "pkg",
            "pkg/sub",
            "pkg/sub/a.py",
            "pkg/sub/b.py",
        ]
        for member in members:
            assert member.mtime == 0
            assert member.uid == 0
            assert member.gid == 0
            assert member.uname == ""
            assert member.gname == ""
            expected_mode = 0o755 if member.isdir() else 0o644
            assert member.mode == expected_mode

    @pytest.mark.parametrize(
        "bad_path",
        [
            "",
            "/etc/passwd",
            "../escape.py",
            "pkg/../escape.py",
            "pkg/./a.py",
            "pkg//a.py",
            "pkg/a.py/",
            "pkg\\a.py",
            "C:a.py",
            "pkg/D:a.py",
            "a\x00b.py",
            "a\nb.py",
        ],
    )
    def test_build_clean_tar_gz_rejects_unsafe_relative_paths(
        self, tmp_path: Path, bad_path: str
    ) -> None:
        src = tmp_path / "src"
        src.mkdir()
        with pytest.raises(models.DeployConfigError, match="Invalid archive relative path"):
            archives.build_clean_tar_gz(src, {bad_path: "abc"})

    def test_build_clean_tar_gz_rejects_bad_roots_symlinks_non_regular_and_unreadable_files(
        self, tmp_path: Path
    ) -> None:
        real_root = tmp_path / "real"
        real_root.mkdir()
        sym_root = tmp_path / "sym_root"
        sym_root.symlink_to(real_root)

        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            archives.build_clean_tar_gz(sym_root, {})
        with pytest.raises(models.DeployConfigError, match="does not exist"):
            archives.build_clean_tar_gz(tmp_path / "missing", {})

        outside_dir = tmp_path / "outside"
        outside_dir.mkdir()
        (outside_dir / "secret.py").write_text("secret", encoding="utf-8")
        (real_root / "linked_dir").symlink_to(outside_dir)
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            archives.build_clean_tar_gz(real_root, {"linked_dir/secret.py": "abc"})

        (real_root / "linked_file.py").symlink_to(outside_dir / "secret.py")
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            archives.build_clean_tar_gz(real_root, {"linked_file.py": "abc"})

        with pytest.raises(models.DeployConfigError, match="Missing or unreadable"):
            archives.build_clean_tar_gz(real_root, {"nonexistent.py": "abc"})

        fifo_path = real_root / "pipe"
        os.mkfifo(fifo_path)
        with pytest.raises(models.DeployConfigError, match="Unsupported non-regular file"):
            archives.build_clean_tar_gz(real_root, {"pipe": "abc"})
        fifo_path.unlink()

        regular = real_root / "good.py"
        regular.write_text("ok = True\n", encoding="utf-8")
        with (
            patch("tools._ha_deploy.archives.os.open", side_effect=PermissionError("denied")),
            pytest.raises(models.DeployConfigError, match="Failed to read archive source file"),
        ):
            archives.build_clean_tar_gz(real_root, {"good.py": "abc"})


class TestZipSecurityAndBombs:
    """Verify safe_extract_zip against traversal, control chars, mode spoofing, and bombs."""

    @pytest.mark.parametrize(
        ("member_name", "match"),
        [
            ("bad\nname.txt", "invalid control characters"),
            ("bad\x1b[31m.txt", "invalid control characters"),
            ("\\\\server\\share\\file.txt", "absolute path"),
            ("./C:/Windows/win.ini", "absolute path"),
            ("sub/D:rel.txt", "absolute path"),
            ("sub\\..\\escape.txt", "path traversal"),
        ],
    )
    def test_safe_extract_zip_rejects_malicious_names(
        self, tmp_path: Path, member_name: str, match: str
    ) -> None:
        zip_path = tmp_path / "evil.zip"
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr(member_name, "boom")
        with pytest.raises(models.DeployRuntimeError, match=match):
            archives.safe_extract_zip(zip_path, tmp_path / "out")

    def test_resolve_safe_member_target_rejects_embedded_null_byte(self, tmp_path: Path) -> None:
        with pytest.raises(models.DeployRuntimeError, match="invalid control characters"):
            archives._resolve_safe_member_target(
                tmp_path.resolve(), "bad\x00name.txt", is_symlink=False
            )

    def test_safe_extract_zip_rejects_symlink_destination_root_entries_and_mode_mismatches(
        self, tmp_path: Path
    ) -> None:
        real_dest = tmp_path / "real_dest"
        real_dest.mkdir()
        sym_dest = tmp_path / "sym_dest"
        sym_dest.symlink_to(real_dest)

        valid_zip = tmp_path / "valid.zip"
        with zipfile.ZipFile(valid_zip, "w") as zf:
            zf.writestr("sub\\", "")
            info = zipfile.ZipInfo("sub/script.py")
            # Attempt setuid + group/world writable bits; extraction must strip them to 0644.
            info.external_attr = (stat.S_IFREG | stat.S_ISUID | 0o755) << 16
            zf.writestr(info, "print(1)\n")

        with pytest.raises(models.DeployRuntimeError, match="symlink destination"):
            archives.safe_extract_zip(valid_zip, sym_dest)

        extracted_dir = tmp_path / "extracted_ok"
        archives.safe_extract_zip(valid_zip, extracted_dir)
        extracted_file = extracted_dir / "sub" / "script.py"
        assert extracted_file.read_text(encoding="utf-8") == "print(1)\n"
        file_mode = stat.S_IMODE(extracted_file.stat().st_mode)
        assert file_mode & (stat.S_ISUID | stat.S_ISGID | stat.S_IXUSR | stat.S_IWOTH) == 0

        # Non-directory root entry named "." as regular file.
        dot_file_zip = tmp_path / "dot_file.zip"
        with zipfile.ZipFile(dot_file_zip, "w") as zf:
            zf.writestr(".", "evil")
        with pytest.raises(models.DeployRuntimeError, match="non-directory root zip entry"):
            archives.safe_extract_zip(dot_file_zip, tmp_path / "out_dot")

        # Root "./" entry spoofed with S_IFREG mode.
        dot_reg_zip = tmp_path / "dot_reg.zip"
        with zipfile.ZipFile(dot_reg_zip, "w") as zf:
            info = zipfile.ZipInfo("./")
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            zf.writestr(info, "")
        with pytest.raises(models.DeployRuntimeError, match="non-directory root zip entry"):
            archives.safe_extract_zip(dot_reg_zip, tmp_path / "out_dot_reg")

        # S_IFDIR without trailing slash.
        dir_no_slash = tmp_path / "dir_no_slash.zip"
        with zipfile.ZipFile(dir_no_slash, "w") as zf:
            info = zipfile.ZipInfo("spoofed")
            info.external_attr = (stat.S_IFDIR | 0o755) << 16
            zf.writestr(info, "payload")
        with pytest.raises(models.DeployRuntimeError, match="inconsistent directory mode"):
            archives.safe_extract_zip(dir_no_slash, tmp_path / "out_dir_no_slash")

        # S_IFREG with trailing slash.
        reg_with_slash = tmp_path / "reg_with_slash.zip"
        with zipfile.ZipFile(reg_with_slash, "w") as zf:
            info = zipfile.ZipInfo("spoofed/")
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            zf.writestr(info, "")
        with pytest.raises(models.DeployRuntimeError, match="inconsistent directory mode"):
            archives.safe_extract_zip(reg_with_slash, tmp_path / "out_reg_with_slash")

        # Duplicate file entries must be rejected (prevents shadowing/smuggling).
        dup_zip = tmp_path / "dup.zip"
        with (
            pytest.warns(UserWarning, match="Duplicate name"),
            zipfile.ZipFile(dup_zip, "w") as zf,
        ):
            zf.writestr("manifest.json", '{"v": 1}')
            zf.writestr("manifest.json", '{"v": 2}')
        with pytest.raises(models.DeployRuntimeError, match="duplicate file entry"):
            archives.safe_extract_zip(dup_zip, tmp_path / "out_dup")

        # Encrypted ZIP entry fails cleanly as DeployRuntimeError.
        enc_zip = tmp_path / "encrypted.zip"
        with zipfile.ZipFile(enc_zip, "w") as zf:
            zf.writestr("secret.txt", "ciphertext")
        raw_zip = bytearray(enc_zip.read_bytes())
        # Set bit 0 (encrypted) in both local file header (+6) and central directory header (+8).
        raw_zip[6] |= 0x01
        cd_offset = raw_zip.index(b"PK\x01\x02")
        raw_zip[cd_offset + 8] |= 0x01
        enc_zip.write_bytes(bytes(raw_zip))
        with pytest.raises(models.DeployRuntimeError, match="Failed to extract zip"):
            archives.safe_extract_zip(enc_zip, tmp_path / "out_enc")

    def test_safe_extract_zip_stops_lying_header_bomb_and_high_compression_ratio_bomb(
        self, tmp_path: Path
    ) -> None:
        # 1) Streaming byte cap catches an over-limit stream even when declared size was bypassed.
        tracker = archives._ExtractionTracker(max_files=10, max_bytes=1024, compressed_size=64)
        stream_target = tmp_path / "out_stream" / "big.bin"
        with pytest.raises(models.DeployRuntimeError, match="maximum safe extracted size"):
            tracker.copy_file(io.BytesIO(b"A" * 2048), stream_target, member_name="big.bin")
        assert not stream_target.exists()

        # 2) Tampered ZIP header declaring file_size=0 fails mid-read and cleans up partial output.
        lying_zip = tmp_path / "lying.zip"
        with zipfile.ZipFile(lying_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("big.bin", b"A" * 2048)

        orig_infolist = zipfile.ZipFile.infolist

        def _spoofed_infolist(self: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
            infos = orig_infolist(self)
            for info in infos:
                info.file_size = 0
            return infos

        out_lying = tmp_path / "out_lying"
        with (
            patch.object(zipfile.ZipFile, "infolist", _spoofed_infolist),
            pytest.raises(models.DeployRuntimeError, match="Failed to extract zip"),
        ):
            archives.safe_extract_zip(lying_zip, out_lying, max_bytes=1024)
        assert not (out_lying / "big.bin").exists()

        # 3) Compression-ratio zip bomb: 2 MiB of zeros compresses to ~2 KiB (> 100:1).
        ratio_zip = tmp_path / "ratio_bomb.zip"
        with zipfile.ZipFile(ratio_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("zeros.bin", b"\x00" * (2 * 1024 * 1024))
        out_ratio = tmp_path / "out_ratio"
        with pytest.raises(models.DeployRuntimeError, match="compression ratio"):
            archives.safe_extract_zip(ratio_zip, out_ratio)
        assert not (out_ratio / "zeros.bin").exists()

        # 4) Declared size exceeding >= 1 MiB limit reports MiB.
        with pytest.raises(models.DeployRuntimeError, match="1 MiB"):
            archives.safe_extract_zip(ratio_zip, tmp_path / "out_mib", max_bytes=1024 * 1024)

    def test_safe_extract_zip_rejects_preexisting_symlink_escape(self, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        dest = tmp_path / "dest"
        dest.mkdir()
        (dest / "sub").symlink_to(outside)

        zip_path = tmp_path / "escape.zip"
        with zipfile.ZipFile(zip_path, "w") as zf:
            zf.writestr("sub/pwned.txt", "nope")

        with pytest.raises(models.DeployRuntimeError, match="escapes target directory"):
            archives.safe_extract_zip(zip_path, dest)
        assert not (outside / "pwned.txt").exists()


class TestTarSecurityAndGzipIntegrity:
    """Verify safe_extract_tar against hardlinks, bombs, and gzip corruption."""

    def test_safe_extract_tar_rejects_hardlinks_root_files_duplicates_and_symlink_dest(
        self, tmp_path: Path
    ) -> None:
        real_dest = tmp_path / "real_dest"
        real_dest.mkdir()
        sym_dest = tmp_path / "sym_dest"
        sym_dest.symlink_to(real_dest)

        valid_bytes = _make_tar_gz_bytes([("a.txt", tarfile.REGTYPE, b"ok", "")])
        with pytest.raises(models.DeployRuntimeError, match="symlink destination"):
            archives.safe_extract_tar(io.BytesIO(valid_bytes), sym_dest)

        hardlink_bytes = _make_tar_gz_bytes([("hl", tarfile.LNKTYPE, b"", "a.txt")])
        with pytest.raises(models.DeployRuntimeError, match="hardlink"):
            archives.safe_extract_tar(io.BytesIO(hardlink_bytes), tmp_path / "out_hl")

        root_reg_bytes = _make_tar_gz_bytes([(".", tarfile.REGTYPE, b"x", "")])
        with pytest.raises(models.DeployRuntimeError, match="non-directory root tar entry"):
            archives.safe_extract_tar(io.BytesIO(root_reg_bytes), tmp_path / "out_root_reg")

        dup_bytes = _make_tar_gz_bytes(
            [
                ("dup.txt", tarfile.REGTYPE, b"one", ""),
                ("dup.txt", tarfile.REGTYPE, b"two", ""),
            ]
        )
        with pytest.raises(models.DeployRuntimeError, match="duplicate file entry"):
            archives.safe_extract_tar(io.BytesIO(dup_bytes), tmp_path / "out_dup")

        # PAX extended header with embedded null byte must fail as DeployRuntimeError, not ValueError.
        null_pax_bytes = _make_tar_gz_bytes([("café/bad\x00name.txt", tarfile.REGTYPE, b"hi", "")])
        with pytest.raises(models.DeployRuntimeError, match="invalid control characters"):
            archives.safe_extract_tar(io.BytesIO(null_pax_bytes), tmp_path / "out_null_pax")

        # Fail closed if TarFile.extractfile unexpectedly returns None.
        with (
            patch.object(tarfile.TarFile, "extractfile", return_value=None),
            pytest.raises(models.DeployRuntimeError, match="Failed to read tar entry payload"),
        ):
            archives.safe_extract_tar(io.BytesIO(valid_bytes), tmp_path / "out_none")

    def test_safe_extract_tar_catches_gzip_corruption_trailing_bomb_and_plain_tar(
        self, tmp_path: Path
    ) -> None:
        good_gz = _make_tar_gz_bytes([("manifest.json", tarfile.REGTYPE, b"{}\n", "")])

        bad_crc = good_gz[:-8] + bytes([good_gz[-8] ^ 0xFF]) + good_gz[-7:]
        with pytest.raises(models.DeployRuntimeError, match="Failed to extract tar"):
            archives.safe_extract_tar(io.BytesIO(bad_crc), tmp_path / "out_bad_crc")

        truncated = good_gz[:-4]
        with pytest.raises(models.DeployRuntimeError, match="Failed to extract tar"):
            archives.safe_extract_tar(io.BytesIO(truncated), tmp_path / "out_trunc")

        trailing_junk = good_gz + b"TRAILING_GARBAGE"
        with pytest.raises(models.DeployRuntimeError, match="Failed to extract tar"):
            archives.safe_extract_tar(io.BytesIO(trailing_junk), tmp_path / "out_junk")

        # Trailing gzip bomb appended after a valid small tar member.
        trailing_bomb = good_gz + gzip.compress(b"\x00" * (2 * 1024 * 1024))
        with pytest.raises(models.DeployRuntimeError, match="uncompressed stream size"):
            archives.safe_extract_tar(io.BytesIO(trailing_bomb), tmp_path / "out_trailing_bomb")

        # High compression-ratio tar.gz bomb inside a regular file.
        ratio_bomb = _make_tar_gz_bytes(
            [("zeros.bin", tarfile.REGTYPE, b"\x00" * (2 * 1024 * 1024), "")]
        )
        out_ratio = tmp_path / "out_ratio"
        with pytest.raises(models.DeployRuntimeError, match="compression ratio"):
            archives.safe_extract_tar(io.BytesIO(ratio_bomb), out_ratio)
        assert not (out_ratio / "zeros.bin").exists()

        # Plain uncompressed tar extracted from a Path succeeds without gzip draining.
        plain_tar = tmp_path / "plain.tar"
        with tarfile.open(plain_tar, "w:") as tar:
            info = tarfile.TarInfo("hello.txt")
            info.size = 5
            tar.addfile(info, io.BytesIO(b"world"))
        out_plain = tmp_path / "out_plain"
        archives.safe_extract_tar(plain_tar, out_plain)
        assert (out_plain / "hello.txt").read_bytes() == b"world"


class TestAtomicWriteAndBackupSanitization:
    """Verify write_atomic_archive and sanitize_and_validate_tar_gz_backup invariants."""

    def test_write_atomic_archive_permissions_symlink_guard_and_mkdir_error(
        self, tmp_path: Path
    ) -> None:
        dest = tmp_path / "backups" / "backup.tar.gz"
        archives.write_atomic_archive(dest, b"archive-data")
        assert dest.read_bytes() == b"archive-data"
        assert stat.S_IMODE(dest.stat().st_mode) == 0o600
        assert not list(dest.parent.glob("*.part"))

        sym_dest = tmp_path / "sym_backup.tar.gz"
        sym_dest.symlink_to(dest)
        with pytest.raises(models.DeployRuntimeError, match="symlink backup destination"):
            archives.write_atomic_archive(sym_dest, b"new")

        # Parent path is a regular file so mkdir fails before any .part file is created.
        blocking_file = tmp_path / "not_a_dir"
        blocking_file.write_text("file", encoding="utf-8")
        with pytest.raises(models.DeployRuntimeError, match="Failed to write backup archive"):
            archives.write_atomic_archive(blocking_file / "out.tar.gz", b"payload")

    def test_sanitize_backup_drains_full_gzip_stream_when_clean(self) -> None:
        good = _make_tar_gz_bytes(
            [
                ("./", tarfile.DIRTYPE, b"", ""),
                ("./manifest.json", tarfile.REGTYPE, b'{"version":"1.0.0"}\n', ""),
            ]
        )
        assert archives.sanitize_and_validate_tar_gz_backup(good) == good

        # Corrupted CRC32 trailer must fail even when has_links=False.
        bad_crc = good[:-8] + bytes([good[-8] ^ 0xFF]) + good[-7:]
        with pytest.raises(models.DeployRuntimeError, match="valid gzipped tar"):
            archives.sanitize_and_validate_tar_gz_backup(bad_crc)

        # Truncated gzip trailer must fail.
        truncated = good[:-4]
        with pytest.raises(models.DeployRuntimeError, match="valid gzipped tar"):
            archives.sanitize_and_validate_tar_gz_backup(truncated)

        # Trailing non-gzip SSH logout noise must fail.
        trailing_noise = good + b"logout\n"
        with pytest.raises(models.DeployRuntimeError, match="valid gzipped tar"):
            archives.sanitize_and_validate_tar_gz_backup(trailing_noise)

        # Corrupted second gzip frame must fail.
        bad_second_frame = good + b"\x1f\x8b\x08\x00\x00\x00\x00\x00\x00\x03CORRUPT"
        with pytest.raises(models.DeployRuntimeError, match="valid gzipped tar"):
            archives.sanitize_and_validate_tar_gz_backup(bad_second_frame)

        # Trailing gzip bomb after valid entries must fail.
        trailing_bomb = good + gzip.compress(b"\x00" * (2 * 1024 * 1024))
        with pytest.raises(models.DeployRuntimeError, match="uncompressed stream size"):
            archives.sanitize_and_validate_tar_gz_backup(trailing_bomb)

    @pytest.mark.parametrize(
        "entries",
        [
            [("only_sym", tarfile.SYMTYPE, b"", "/etc/passwd")],
            [("only_hl", tarfile.LNKTYPE, b"", "manifest.json")],
            [("only_fifo", tarfile.FIFOTYPE, b"", "")],
            [
                (".", tarfile.DIRTYPE, b"", ""),
                ("only_sym", tarfile.SYMTYPE, b"", "/etc/passwd"),
                ("only_fifo", tarfile.FIFOTYPE, b"", ""),
            ],
        ],
    )
    def test_sanitize_backup_rejects_archives_empty_after_sanitization(
        self, entries: list[tuple[str, bytes, bytes, str]]
    ) -> None:
        raw = _make_tar_gz_bytes(entries)
        with pytest.raises(models.DeployRuntimeError, match="no valid entries after sanitization"):
            archives.sanitize_and_validate_tar_gz_backup(raw)

    def test_sanitize_backup_strips_special_entries_normalizes_headers_and_rejects_unsafe_paths(
        self,
    ) -> None:
        # Special entry WITHOUT symlinks still triggers sanitization and deterministic rewrite.
        fifo_plus_file = _make_tar_gz_bytes(
            [
                ("./sub", tarfile.DIRTYPE, b"", ""),
                ("./sub/manifest.json", tarfile.REGTYPE, b'{"version":"1.0.0"}\n', ""),
                ("stray_fifo", tarfile.FIFOTYPE, b"", ""),
            ],
            mode_override=stat.S_ISUID | 0o755,
        )
        cleaned = archives.sanitize_and_validate_tar_gz_backup(fifo_plus_file)
        assert cleaned[4:8] == b"\x00\x00\x00\x00"
        with tarfile.open(fileobj=io.BytesIO(cleaned), mode="r:gz") as tar:
            members = tar.getmembers()
        assert [m.name for m in members] == ["sub", "sub/manifest.json"]
        assert members[0].mode == 0o755
        assert members[1].mode == 0o644
        assert all(m.mtime == 0 and m.uid == 0 and m.gid == 0 for m in members)

        # Unsafe paths, root regular files, duplicates, and bombs inside backup streams are rejected.
        traversal = _make_tar_gz_bytes([("../escape.py", tarfile.REGTYPE, b"x", "")])
        with pytest.raises(models.DeployRuntimeError, match="path traversal"):
            archives.sanitize_and_validate_tar_gz_backup(traversal)

        root_reg = _make_tar_gz_bytes([(".", tarfile.REGTYPE, b"x", "")])
        with pytest.raises(models.DeployRuntimeError, match="non-directory root tar entry"):
            archives.sanitize_and_validate_tar_gz_backup(root_reg)

        duplicate = _make_tar_gz_bytes(
            [
                ("a.txt", tarfile.REGTYPE, b"1", ""),
                ("./a.txt", tarfile.REGTYPE, b"2", ""),
            ]
        )
        with pytest.raises(models.DeployRuntimeError, match="duplicate file entry"):
            archives.sanitize_and_validate_tar_gz_backup(duplicate)

        too_many = _make_tar_gz_bytes(
            [(f"f{idx}.txt", tarfile.REGTYPE, b"x", "") for idx in range(3)]
        )
        with pytest.raises(models.DeployRuntimeError, match="maximum safe entry count"):
            archives.sanitize_and_validate_tar_gz_backup(too_many, max_files=2)

        too_large = _make_tar_gz_bytes([("big.txt", tarfile.REGTYPE, b"a" * 2048, "")])
        with pytest.raises(models.DeployRuntimeError, match="maximum safe extracted size"):
            archives.sanitize_and_validate_tar_gz_backup(too_large, max_bytes=1024)

        ratio_bomb = _make_tar_gz_bytes(
            [("zeros.bin", tarfile.REGTYPE, b"\x00" * (2 * 1024 * 1024), "")]
        )
        with pytest.raises(models.DeployRuntimeError, match="compression ratio"):
            archives.sanitize_and_validate_tar_gz_backup(ratio_bomb)
