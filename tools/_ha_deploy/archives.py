"""Directory hashing, manifest reading, deterministic packaging, and safe archive extraction."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import math
import os
import re
import stat
import tarfile
import tempfile
import zipfile
import zlib
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Final, Protocol

from .models import (
    MAX_ARCHIVE_FILES,
    MAX_EXTRACTED_BYTES,
    REPO_ROOT,
    DeployConfigError,
    DeployRuntimeError,
    FileDiff,
)

__all__ = [
    "MAX_COMPRESSION_RATIO",
    "build_clean_tar_gz",
    "collect_directory_hashes",
    "compute_diff",
    "read_manifest",
    "read_min_ha_version",
    "safe_extract_tar",
    "safe_extract_zip",
    "sanitize_and_validate_tar_gz_backup",
    "write_atomic_archive",
]

MAX_COMPRESSION_RATIO: Final[float] = 100.0

_EXCLUDED_DIR_NAMES: Final[frozenset[str]] = frozenset({"__pycache__", "__MACOSX"})
_EXCLUDED_FILE_NAMES: Final[frozenset[str]] = frozenset({".DS_Store", "Thumbs.db"})
_EXCLUDED_SUFFIXES: Final[frozenset[str]] = frozenset({".pyc", ".pyo"})
_COPY_CHUNK_SIZE: Final[int] = 65_536
# Only enforce compression ratio once decompressed bytes exceed 1 MiB so tiny repetitive files pass.
_RATIO_CHECK_MIN_BYTES: Final[int] = 1024 * 1024
_TAR_HEADER_OVERHEAD_PER_ENTRY: Final[int] = 2048
_TAR_TRAILER_SLACK_BYTES: Final[int] = 65_536
# ASCII C0, DEL, and C1 control ranges (blocks NUL crashes and terminal escape injection).
_CONTROL_CHAR_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_WINDOWS_DRIVE_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z]:")
_O_NOFOLLOW: Final[int] = getattr(os, "O_NOFOLLOW", 0)


class _BinaryReader(Protocol):
    """Minimal readable binary stream accepted by bounded copy helpers."""

    def read(self, size: int, /) -> bytes: ...


def _format_byte_limit(max_bytes: int) -> str:
    if max_bytes >= 1024 * 1024:
        return f"{max_bytes // (1024 * 1024)} MiB"
    return f"{max_bytes} bytes"


def _validate_extraction_limits(
    *, max_files: int, max_bytes: int, max_compression_ratio: float
) -> None:
    if isinstance(max_files, bool) or max_files < 1:
        raise DeployConfigError(f"max_files must be a positive integer, got {max_files!r}.")
    if isinstance(max_bytes, bool) or max_bytes < 1:
        raise DeployConfigError(f"max_bytes must be a positive integer, got {max_bytes!r}.")
    if (
        isinstance(max_compression_ratio, bool)
        or not math.isfinite(max_compression_ratio)
        or max_compression_ratio <= 0
    ):
        raise DeployConfigError(
            f"max_compression_ratio must be a finite positive number, got {max_compression_ratio!r}."
        )


def _max_tar_stream_bytes(
    *,
    max_files: int,
    max_bytes: int,
    archive_size: int,
    max_compression_ratio: float,
) -> int:
    structural_cap = (
        max_bytes + max_files * _TAR_HEADER_OVERHEAD_PER_ENTRY + _TAR_TRAILER_SLACK_BYTES
    )
    ratio_cap = max(_RATIO_CHECK_MIN_BYTES, int(archive_size * max_compression_ratio))
    return min(structural_cap, ratio_cap)


@dataclass(slots=True)
class _ExtractionTracker:
    """Tracks bounded entry count, extracted bytes, expansion ratio, and duplicate targets."""

    max_files: int
    max_bytes: int
    compressed_size: int
    max_compression_ratio: float = MAX_COMPRESSION_RATIO
    ratio_min_bytes: int = _RATIO_CHECK_MIN_BYTES
    entries: int = 0
    total_bytes: int = 0
    seen_files: set[Path] = field(default_factory=set)

    def count_entry(self) -> None:
        self.entries += 1
        if self.entries > self.max_files:
            raise DeployRuntimeError(
                f"Archive exceeds maximum safe entry count ({self.max_files})."
            )

    def register_file(self, key: Path, *, member_name: str) -> None:
        if key in self.seen_files:
            raise DeployRuntimeError(f"Refusing archive with duplicate file entry: {member_name!r}")
        self.seen_files.add(key)

    def check_declared_size(self, declared_size: int) -> None:
        if declared_size < 0:
            raise DeployRuntimeError(f"Refusing archive entry with negative size: {declared_size}.")
        if self.total_bytes + declared_size > self.max_bytes:
            raise DeployRuntimeError(
                f"Archive exceeds maximum safe extracted size ({_format_byte_limit(self.max_bytes)})."
            )

    def record_bytes(self, byte_count: int) -> None:
        self.total_bytes += byte_count
        if self.total_bytes > self.max_bytes:
            raise DeployRuntimeError(
                f"Archive exceeds maximum safe extracted size ({_format_byte_limit(self.max_bytes)})."
            )
        if (
            self.total_bytes >= self.ratio_min_bytes
            and self.total_bytes > self.compressed_size * self.max_compression_ratio
        ):
            raise DeployRuntimeError(
                f"Archive exceeds maximum safe compression ratio ({self.max_compression_ratio:.0f}:1)."
            )

    def copy_file(self, src: _BinaryReader, target: Path, *, member_name: str) -> None:
        self.register_file(target, member_name=member_name)
        self.count_entry()
        target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        # O_CREAT | O_EXCL | O_NOFOLLOW blocks symlink races and pre-existing file clobbering.
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | _O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(fd, "wb") as dst:
                while True:
                    remaining = self.max_bytes - self.total_bytes
                    chunk = src.read(min(_COPY_CHUNK_SIZE, remaining + 1))
                    if not chunk:
                        break
                    self.record_bytes(len(chunk))
                    dst.write(chunk)
        except BaseException:
            target.unlink(missing_ok=True)
            raise


def _is_excluded_path(rel_path: Path) -> bool:
    if any(part in _EXCLUDED_DIR_NAMES for part in rel_path.parts[:-1]):
        return True
    name = rel_path.name
    return (
        name in _EXCLUDED_FILE_NAMES
        or name.startswith("._")
        or rel_path.suffix.lower() in _EXCLUDED_SUFFIXES
    )


def _prune_walk_dirs(current: Path, dirnames: list[str], *, allow_symlinks: bool) -> list[str]:
    kept_dirs: list[str] = []
    for dirname in sorted(dirnames):
        candidate = current / dirname
        if candidate.is_symlink():
            if allow_symlinks:
                continue
            raise DeployConfigError(f"Symbolic link not allowed in deploy source: {candidate}")
        if dirname not in _EXCLUDED_DIR_NAMES:
            kept_dirs.append(dirname)
    return kept_dirs


def _hash_regular_file(file_path: Path) -> str:
    try:
        fd = os.open(file_path, os.O_RDONLY | _O_NOFOLLOW)
        with os.fdopen(fd, "rb") as handle:
            return hashlib.file_digest(handle, "sha256").hexdigest()
    except OSError as err:
        raise DeployConfigError(f"Failed to read source file {file_path}: {err}") from err


def collect_directory_hashes(root: Path, *, allow_symlinks: bool = False) -> dict[str, str]:
    """Collect relative POSIX paths -> SHA-256 hex digests, rejecting symlinks by default."""
    if root.is_symlink() and not allow_symlinks:
        raise DeployConfigError(f"Symbolic link not allowed in deploy source: {root}")
    if not root.is_dir():
        raise DeployConfigError(f"Source directory does not exist: {root}")

    def _on_walk_error(err: OSError) -> None:
        raise DeployConfigError(f"Failed to scan directory {err.filename or root}: {err}") from err

    hashes: dict[str, str] = {}
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False, onerror=_on_walk_error):
        current = Path(dirpath)
        dirnames[:] = _prune_walk_dirs(current, dirnames, allow_symlinks=allow_symlinks)
        for filename in sorted(filenames):
            file_path = current / filename
            rel = file_path.relative_to(root)
            try:
                mode = file_path.lstat().st_mode
            except OSError as err:
                raise DeployConfigError(f"Failed to stat source file {file_path}: {err}") from err
            if stat.S_ISLNK(mode):
                if allow_symlinks:
                    hashes[rel.as_posix()] = "symlink"
                    continue
                raise DeployConfigError(f"Symbolic link not allowed in deploy source: {file_path}")
            if _is_excluded_path(rel):
                continue
            if not stat.S_ISREG(mode):
                if allow_symlinks:
                    continue
                raise DeployConfigError(f"Unsupported non-regular file in source: {file_path}")
            hashes[rel.as_posix()] = _hash_regular_file(file_path)
    return hashes


def read_manifest(root: Path) -> dict[str, object]:
    """Read and validate ``manifest.json`` inside an integration directory."""
    manifest_path = root / "manifest.json"
    if manifest_path.is_symlink():
        raise DeployConfigError(f"Symbolic link not allowed for manifest.json: {manifest_path}")
    if not manifest_path.is_file():
        raise DeployConfigError(f"Missing manifest.json in {root}")
    try:
        raw_text = manifest_path.read_text(encoding="utf-8")
        data: object = json.loads(raw_text)
    except (json.JSONDecodeError, UnicodeDecodeError) as err:
        raise DeployConfigError(f"Invalid JSON in {manifest_path}: {err}") from err
    except OSError as err:
        raise DeployConfigError(f"Failed to read {manifest_path}: {err}") from err
    if not isinstance(data, dict):
        raise DeployConfigError(f"Expected JSON object in {manifest_path}")
    result: dict[str, object] = {str(key): value for key, value in data.items()}
    return result


def read_min_ha_version(repo_root: Path = REPO_ROOT) -> str | None:
    """Read minimum Home Assistant version from ``hacs.json`` when available."""
    hacs_path = repo_root / "hacs.json"
    if hacs_path.is_symlink() or not hacs_path.is_file():
        return None
    try:
        data: object = json.loads(hacs_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError, UnicodeDecodeError, OSError:
        return None
    if not isinstance(data, dict):
        return None
    version = data.get("homeassistant")
    if not isinstance(version, str) or _CONTROL_CHAR_RE.search(version):
        return None
    stripped = version.strip()
    return stripped or None


def _validate_clean_archive_relpath(rel_posix: str) -> tuple[str, ...]:
    if (
        not rel_posix
        or "\\" in rel_posix
        or _CONTROL_CHAR_RE.search(rel_posix)
        or _WINDOWS_DRIVE_RE.match(rel_posix)
    ):
        raise DeployConfigError(f"Invalid archive relative path: {rel_posix!r}")
    parts = tuple(rel_posix.split("/"))
    if any(not part or part in {".", ".."} or _WINDOWS_DRIVE_RE.match(part) for part in parts):
        raise DeployConfigError(f"Invalid archive relative path: {rel_posix!r}")
    return parts


def _make_deterministic_tar_info(name: str, *, is_dir: bool, size: int = 0) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name=name)
    info.type = tarfile.DIRTYPE if is_dir else tarfile.REGTYPE
    info.mode = 0o755 if is_dir else 0o644
    info.size = 0 if is_dir else size
    info.mtime = 0
    info.uid = 0
    info.gid = 0
    info.uname = ""
    info.gname = ""
    return info


def _add_regular_file_to_tar(tar: tarfile.TarFile, source_path: Path, rel_posix: str) -> None:
    try:
        st = source_path.lstat()
    except OSError as err:
        raise DeployConfigError(
            f"Missing or unreadable archive source file: {source_path}"
        ) from err
    if stat.S_ISLNK(st.st_mode):
        raise DeployConfigError(f"Symbolic link not allowed in archive source: {source_path}")
    if not stat.S_ISREG(st.st_mode):
        raise DeployConfigError(f"Unsupported non-regular file in archive source: {source_path}")
    try:
        fd = os.open(source_path, os.O_RDONLY | _O_NOFOLLOW)
        with os.fdopen(fd, "rb") as src_handle:
            size = os.fstat(src_handle.fileno()).st_size
            tar.addfile(
                _make_deterministic_tar_info(rel_posix, is_dir=False, size=size),
                src_handle,
            )
    except OSError as err:
        raise DeployConfigError(f"Failed to read archive source file {source_path}: {err}") from err


def build_clean_tar_gz(root: Path, files: Mapping[str, str]) -> bytes:
    """Build a deterministic gzipped tar archive containing only the verified source files."""
    if root.is_symlink():
        raise DeployConfigError(f"Symbolic link not allowed as archive source root: {root}")
    if not root.is_dir():
        raise DeployConfigError(f"Archive source directory does not exist: {root}")
    root_resolved = root.resolve()
    buffer = io.BytesIO()
    with (
        # Pin gzip header mtime=0 so identical file sets yield byte-identical archives.
        gzip.GzipFile(filename="", mode="wb", fileobj=buffer, mtime=0) as gz,
        tarfile.open(fileobj=gz, mode="w:", format=tarfile.PAX_FORMAT) as tar,
    ):
        seen_dirs: set[str] = set()
        for rel_posix in sorted(files):
            parts = _validate_clean_archive_relpath(rel_posix)
            cursor = root_resolved
            for depth in range(1, len(parts)):
                parent = "/".join(parts[:depth])
                cursor = cursor / parts[depth - 1]
                if cursor.is_symlink():
                    raise DeployConfigError(
                        f"Symbolic link not allowed in archive source: {cursor}"
                    )
                if parent not in seen_dirs:
                    tar.addfile(_make_deterministic_tar_info(parent, is_dir=True))
                    seen_dirs.add(parent)
            _add_regular_file_to_tar(tar, cursor / parts[-1], rel_posix)
    return buffer.getvalue()


def compute_diff(local_files: Mapping[str, str], remote_files: Mapping[str, str]) -> FileDiff:
    """Compute added, modified, and removed relative paths between source and remote."""
    local_keys = local_files.keys()
    remote_keys = remote_files.keys()
    added = tuple(sorted(local_keys - remote_keys))
    removed = tuple(sorted(remote_keys - local_keys))
    modified = tuple(
        sorted(key for key in (local_keys & remote_keys) if local_files[key] != remote_files[key])
    )
    return FileDiff(added=added, modified=modified, removed=removed)


def _normalize_safe_member_relpath(member_name: str) -> Path | None:
    if _CONTROL_CHAR_RE.search(member_name):
        raise DeployRuntimeError(
            f"Refusing archive entry with invalid control characters: {member_name!r}"
        )
    normalized = member_name.replace("\\", "/")
    if normalized.startswith("/") or any(
        _WINDOWS_DRIVE_RE.match(part) for part in normalized.split("/")
    ):
        raise DeployRuntimeError(f"Refusing archive with absolute path: {member_name!r}")
    rel = Path(normalized)
    if any(part == ".." for part in rel.parts):
        raise DeployRuntimeError(f"Refusing archive with path traversal: {member_name!r}")
    if not rel.parts:
        return None
    return rel


def _resolve_safe_member_target(
    dest_resolved: Path, member_name: str, *, is_symlink: bool
) -> Path | None:
    if is_symlink:
        raise DeployRuntimeError(f"Refusing archive containing symlink: {member_name!r}")
    rel = _normalize_safe_member_relpath(member_name)
    if rel is None:
        return None
    target = (dest_resolved / rel).resolve()
    if not target.is_relative_to(dest_resolved):
        raise DeployRuntimeError(f"Archive entry escapes target directory: {member_name!r}")
    return target


def _extract_zip_entry(
    zf: zipfile.ZipFile,
    info: zipfile.ZipInfo,
    dest_resolved: Path,
    tracker: _ExtractionTracker,
) -> None:
    mode = (info.external_attr >> 16) & 0o170000
    target = _resolve_safe_member_target(
        dest_resolved, info.filename, is_symlink=(mode == stat.S_IFLNK)
    )
    if mode not in {0, stat.S_IFREG, stat.S_IFDIR}:
        raise DeployRuntimeError(
            f"Refusing archive entry with unsupported Unix file mode: {info.filename!r}"
        )
    is_dir_name = info.is_dir() or info.filename.endswith("\\")
    if target is None:
        if mode == stat.S_IFREG or not is_dir_name:
            raise DeployRuntimeError(f"Refusing non-directory root zip entry: {info.filename!r}")
        return
    if (mode == stat.S_IFDIR and not is_dir_name) or (mode == stat.S_IFREG and is_dir_name):
        raise DeployRuntimeError(
            f"Refusing archive entry with inconsistent directory mode: {info.filename!r}"
        )
    if is_dir_name:
        tracker.count_entry()
        target.mkdir(mode=0o755, parents=True, exist_ok=True)
        return
    tracker.check_declared_size(info.file_size)
    with zf.open(info, "r") as src:
        tracker.copy_file(src, target, member_name=info.filename)


def safe_extract_zip(
    zip_path: Path,
    destination: Path,
    *,
    max_files: int = MAX_ARCHIVE_FILES,
    max_bytes: int = MAX_EXTRACTED_BYTES,
    max_compression_ratio: float = MAX_COMPRESSION_RATIO,
) -> None:
    """Safely extract a zip archive rejecting Zip-Slip, symlinks, special modes, and bombs."""
    _validate_extraction_limits(
        max_files=max_files,
        max_bytes=max_bytes,
        max_compression_ratio=max_compression_ratio,
    )
    if destination.is_symlink():
        raise DeployRuntimeError(f"Refusing to extract into symlink destination: {destination}")
    dest_resolved = destination.resolve()
    try:
        archive_size = max(1, zip_path.stat().st_size)
        tracker = _ExtractionTracker(
            max_files=max_files,
            max_bytes=max_bytes,
            compressed_size=archive_size,
            max_compression_ratio=max_compression_ratio,
        )
        with zipfile.ZipFile(zip_path, "r") as zf:
            for info in zf.infolist():
                _extract_zip_entry(zf, info, dest_resolved, tracker)
    except DeployRuntimeError:
        raise
    except (
        zipfile.BadZipFile,
        zlib.error,
        EOFError,
        OSError,
        NotImplementedError,
        RuntimeError,
    ) as err:
        raise DeployRuntimeError(f"Failed to extract zip archive {zip_path.name}: {err}") from err


def _drain_gzip_stream(gz: gzip.GzipFile, *, max_stream_bytes: int) -> None:
    """Read a GzipFile to EOF so trailing frames, CRC32, and ISIZE are verified within bounds."""
    while gz.read(_COPY_CHUNK_SIZE):
        if gz.tell() > max_stream_bytes:
            raise DeployRuntimeError(
                "Archive gzip stream exceeds maximum safe uncompressed stream size."
            )


def _open_tar_regular_file(tar: tarfile.TarFile, member: tarfile.TarInfo) -> IO[bytes]:
    extracted = tar.extractfile(member)
    if extracted is None:
        raise DeployRuntimeError(f"Failed to read tar entry payload: {member.name!r}")
    return extracted


def _extract_tar_members(
    tar: tarfile.TarFile, dest_resolved: Path, tracker: _ExtractionTracker
) -> None:
    for member in tar:
        if member.islnk():
            raise DeployRuntimeError(f"Refusing archive containing hardlink: {member.name!r}")
        target = _resolve_safe_member_target(dest_resolved, member.name, is_symlink=member.issym())
        if target is None:
            if not member.isdir():
                raise DeployRuntimeError(f"Refusing non-directory root tar entry: {member.name!r}")
            continue
        if member.isdir():
            tracker.count_entry()
            target.mkdir(mode=0o755, parents=True, exist_ok=True)
        elif member.isreg():
            tracker.check_declared_size(member.size)
            with _open_tar_regular_file(tar, member) as extracted:
                tracker.copy_file(extracted, target, member_name=member.name)
        else:
            raise DeployRuntimeError(f"Refusing special tar entry: {member.name!r}")


def safe_extract_tar(
    tar_stream: io.BytesIO | Path,
    destination: Path,
    *,
    max_files: int = MAX_ARCHIVE_FILES,
    max_bytes: int = MAX_EXTRACTED_BYTES,
    max_compression_ratio: float = MAX_COMPRESSION_RATIO,
) -> None:
    """Safely extract a tar/tar.gz archive rejecting traversal, symlinks, special files, and bombs."""
    _validate_extraction_limits(
        max_files=max_files,
        max_bytes=max_bytes,
        max_compression_ratio=max_compression_ratio,
    )
    if destination.is_symlink():
        raise DeployRuntimeError(f"Refusing to extract into symlink destination: {destination}")
    dest_resolved = destination.resolve()
    try:
        if isinstance(tar_stream, Path):
            archive_size = max(1, tar_stream.stat().st_size)
            tar_ctx = tarfile.open(tar_stream, "r:*")
        else:
            with tar_stream.getbuffer() as view:
                archive_size = max(1, view.nbytes - tar_stream.tell())
            tar_ctx = tarfile.open(fileobj=tar_stream, mode="r:*")
        tracker = _ExtractionTracker(
            max_files=max_files,
            max_bytes=max_bytes,
            compressed_size=archive_size,
            max_compression_ratio=max_compression_ratio,
        )
        with tar_ctx as tar:
            _extract_tar_members(tar, dest_resolved, tracker)
            if isinstance(tar.fileobj, gzip.GzipFile):
                _drain_gzip_stream(
                    tar.fileobj,
                    max_stream_bytes=_max_tar_stream_bytes(
                        max_files=max_files,
                        max_bytes=max_bytes,
                        archive_size=archive_size,
                        max_compression_ratio=max_compression_ratio,
                    ),
                )
    except (tarfile.TarError, zlib.error, EOFError, OSError) as err:
        raise DeployRuntimeError(f"Failed to extract tar archive: {err}") from err


def write_atomic_archive(destination: Path, archive_bytes: bytes) -> None:
    """Atomically write an archive with ``0600`` permissions via an exclusive ``.part`` sibling."""
    if destination.is_symlink():
        raise DeployRuntimeError(f"Refusing to overwrite symlink backup destination: {destination}")
    part_path: Path | None = None
    try:
        destination.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        fd, raw_part = tempfile.mkstemp(
            prefix=f".{destination.name}.",
            suffix=".part",
            dir=destination.parent,
        )
        part_path = Path(raw_part)
        with os.fdopen(fd, "wb") as handle:
            handle.write(archive_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        part_path.replace(destination)
    except OSError as err:
        if part_path is not None:
            part_path.unlink(missing_ok=True)
        raise DeployRuntimeError(f"Failed to write backup archive {destination}: {err}") from err


def _inspect_backup_members(
    tar: tarfile.TarFile, tracker: _ExtractionTracker
) -> tuple[list[tuple[tarfile.TarInfo, str]], bool]:
    kept_members: list[tuple[tarfile.TarInfo, str]] = []
    needs_sanitize = False
    for member in tar:
        tracker.count_entry()
        tracker.check_declared_size(member.size)
        tracker.record_bytes(member.size)
        if not (member.isreg() or member.isdir()):
            needs_sanitize = True
            continue
        rel = _normalize_safe_member_relpath(member.name)
        if rel is None:
            if not member.isdir():
                raise DeployRuntimeError(f"Refusing non-directory root tar entry: {member.name!r}")
            continue
        if member.isreg():
            tracker.register_file(rel, member_name=member.name)
        kept_members.append((member, rel.as_posix()))
    return kept_members, needs_sanitize


def _write_sanitized_tar_gz(
    tar: tarfile.TarFile, kept_members: list[tuple[tarfile.TarInfo, str]]
) -> bytes:
    cleaned = io.BytesIO()
    with (
        gzip.GzipFile(filename="", mode="wb", fileobj=cleaned, mtime=0) as out_gz,
        tarfile.open(fileobj=out_gz, mode="w:", format=tarfile.PAX_FORMAT) as out_tar,
    ):
        for member, clean_name in kept_members:
            if member.isreg():
                with _open_tar_regular_file(tar, member) as extracted:
                    out_tar.addfile(
                        _make_deterministic_tar_info(clean_name, is_dir=False, size=member.size),
                        extracted,
                    )
            else:
                out_tar.addfile(_make_deterministic_tar_info(clean_name, is_dir=True))
    return cleaned.getvalue()


def sanitize_and_validate_tar_gz_backup(
    archive_bytes: bytes,
    *,
    max_files: int = MAX_ARCHIVE_FILES,
    max_bytes: int = MAX_EXTRACTED_BYTES,
    max_compression_ratio: float = MAX_COMPRESSION_RATIO,
) -> bytes:
    """Validate a gzipped tar backup stream and strip stray links/special entries for rollback."""
    _validate_extraction_limits(
        max_files=max_files,
        max_bytes=max_bytes,
        max_compression_ratio=max_compression_ratio,
    )
    if not archive_bytes:
        raise DeployRuntimeError("Remote backup stream was empty.")
    tracker = _ExtractionTracker(
        max_files=max_files,
        max_bytes=max_bytes,
        compressed_size=len(archive_bytes),
        max_compression_ratio=max_compression_ratio,
    )
    try:
        with (
            gzip.GzipFile(fileobj=io.BytesIO(archive_bytes), mode="rb") as gz,
            tarfile.open(fileobj=gz, mode="r:") as tar,
        ):
            kept_members, needs_sanitize = _inspect_backup_members(tar, tracker)
            # Drain to gzip EOF so trailing corruption, truncated frames, and CRC errors never slip past.
            _drain_gzip_stream(
                gz,
                max_stream_bytes=_max_tar_stream_bytes(
                    max_files=max_files,
                    max_bytes=max_bytes,
                    archive_size=len(archive_bytes),
                    max_compression_ratio=max_compression_ratio,
                ),
            )
            if tracker.entries == 0:
                raise DeployRuntimeError("Remote backup archive contains no entries.")
            if not kept_members:
                raise DeployRuntimeError(
                    "Remote backup archive contains no valid entries after sanitization."
                )
            if not needs_sanitize:
                return archive_bytes
            return _write_sanitized_tar_gz(tar, kept_members)
    except (tarfile.TarError, zlib.error, EOFError, OSError) as err:
        raise DeployRuntimeError(
            f"Remote backup stream is not a valid gzipped tar archive (check SSH MOTD/shell noise): {err}"
        ) from err
