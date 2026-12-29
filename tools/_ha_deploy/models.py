"""Shared data models, constants, exceptions, and Transport protocol for HA deployment."""

from __future__ import annotations

import ipaddress
import re
import urllib.parse
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final, Literal, Protocol

__all__ = [
    "DEFAULT_RESTART_TIMEOUT_SECONDS",
    "GITHUB_API_TIMEOUT_SECONDS",
    "HA_API_LONG_TIMEOUT_SECONDS",
    "HA_API_TIMEOUT_SECONDS",
    "MAX_ARCHIVE_BYTES",
    "MAX_ARCHIVE_FILES",
    "MAX_EXTRACTED_BYTES",
    "REPO_ROOT",
    "SSH_TIMEOUT_SECONDS",
    "DeployConfig",
    "DeployConfigError",
    "DeployPlan",
    "DeployRuntimeError",
    "DeploySpec",
    "FileDiff",
    "HaApiConfig",
    "HaInstanceInfo",
    "RemoteState",
    "SourcePayload",
    "SshConfig",
    "Transport",
]

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent.parent

# ASCII C0, DEL, and C1 control ranges (prevents terminal escape / header / NUL injection).
_CONTROL_CHAR_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_PASSWORD_FORBIDDEN_RE: Final[re.Pattern[str]] = re.compile(r"[\x00\r\n]")
_WINDOWS_DRIVE_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z]:")
_VALID_DOMAIN_RE: Final[re.Pattern[str]] = re.compile(r"\A[a-z0-9](?:[a-z0-9_]*[a-z0-9])?\Z")
# Disallow '.', '..', leading/trailing dots, and leading hyphens to prevent URL/path traversal.
_VALID_GITHUB_REPO_RE: Final[re.Pattern[str]] = re.compile(
    r"\A[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?/"
    r"(?!.*\.\.)[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?\Z"
)
_VALID_ASSET_PREFIX_RE: Final[re.Pattern[str]] = re.compile(
    r"\A(?!.*\.\.)[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?\Z"
)
_VALID_TOKEN_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z0-9._-]+\Z")
# Disallow leading '-' so SSH destinations cannot be parsed as OpenSSH CLI flags.
_VALID_SSH_USER_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z_][A-Za-z0-9._-]*\Z")
_VALID_HOST_LABEL_RE: Final[re.Pattern[str]] = re.compile(
    r"\A[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\Z"
)
_IPV4_CHARS_RE: Final[re.Pattern[str]] = re.compile(r"\A[0-9.]+\Z")

_ALLOWED_STRICT_HOST_KEY_CHECKING: Final[frozenset[str]] = frozenset({"yes", "accept-new"})
_ALLOWED_TRANSPORTS: Final[frozenset[str]] = frozenset({"ssh", "local"})
_ALLOWED_SOURCE_KINDS: Final[frozenset[str]] = frozenset({"local", "release", "rollback"})

GITHUB_API_TIMEOUT_SECONDS: Final[float] = 30.0
HA_API_TIMEOUT_SECONDS: Final[float] = 20.0
HA_API_LONG_TIMEOUT_SECONDS: Final[float] = 60.0
SSH_TIMEOUT_SECONDS: Final[float] = 120.0
DEFAULT_RESTART_TIMEOUT_SECONDS: Final[float] = 180.0
MAX_ARCHIVE_BYTES: Final[int] = 50 * 1024 * 1024
MAX_EXTRACTED_BYTES: Final[int] = 100 * 1024 * 1024
MAX_ARCHIVE_FILES: Final[int] = 5_000


class DeployConfigError(ValueError):
    """Raised for local configuration, .env, or CLI argument errors (exit code 2)."""


class DeployRuntimeError(RuntimeError):
    """Raised for transport, transfer, API, or verification failures (exit code 1)."""


def _validate_non_empty_text(value: str, *, label: str) -> None:
    if not value.strip() or _CONTROL_CHAR_RE.search(value):
        raise DeployConfigError(f"Invalid {label}: {value!r}")


def _validate_local_dir_path(path: Path, *, label: str) -> None:
    raw = str(path)
    if _CONTROL_CHAR_RE.search(raw):
        raise DeployConfigError(f"Invalid {label}: contains control characters: {raw!r}")
    if path.is_symlink():
        raise DeployConfigError(f"Invalid {label}: symbolic link is not allowed: {path}")


def _validate_spec_relpath(
    relpath: str,
    *,
    field_name: str,
    required_root: str | None = None,
    min_parts: int = 1,
) -> None:
    if (
        not relpath
        or "\\" in relpath
        or _CONTROL_CHAR_RE.search(relpath)
        or _WINDOWS_DRIVE_RE.match(relpath)
    ):
        raise DeployConfigError(f"Invalid {field_name} in DeploySpec: {relpath!r}")
    parts = relpath.split("/")
    if len(parts) < min_parts or (required_root is not None and parts[0] != required_root):
        raise DeployConfigError(f"Invalid {field_name} in DeploySpec: {relpath!r}")
    for part in parts:
        if (
            not part
            or part != part.strip()
            or part.startswith((".", "-", ":"))
            or part.endswith(".")
            or ".." in part
        ):
            raise DeployConfigError(f"Invalid {field_name} in DeploySpec: {relpath!r}")


def _validate_file_relpath(relpath: str, *, field_name: str) -> None:
    if (
        not relpath
        or "\\" in relpath
        or _CONTROL_CHAR_RE.search(relpath)
        or _WINDOWS_DRIVE_RE.match(relpath)
    ):
        raise DeployConfigError(f"Invalid relative file path in {field_name}: {relpath!r}")
    for part in relpath.split("/"):
        if not part or part in {".", ".."}:
            raise DeployConfigError(f"Invalid relative file path in {field_name}: {relpath!r}")


def _validate_file_map(files: dict[str, str], *, field_name: str) -> dict[str, str]:
    copied: dict[str, str] = {}
    for rel_path, digest in files.items():
        _validate_file_relpath(rel_path, field_name=field_name)
        if not digest.strip() or _CONTROL_CHAR_RE.search(digest):
            raise DeployConfigError(f"Invalid file digest in {field_name} for {rel_path!r}")
        copied[rel_path] = digest
    return copied


def _validate_cmd_tuple(cmd: tuple[str, ...], *, field_name: str) -> None:
    if not isinstance(cmd, tuple):
        raise DeployConfigError(f"Invalid {field_name} in DeploySpec: expected tuple of strings.")
    if not cmd:
        return
    if not cmd[0].strip():
        raise DeployConfigError(f"Invalid {field_name} in DeploySpec: empty executable.")
    for arg in cmd:
        if not arg or _CONTROL_CHAR_RE.search(arg):
            raise DeployConfigError(f"Invalid {field_name} in DeploySpec: {cmd!r}")


def _validate_host(host: str, *, label: str) -> None:
    # Reject '%' before IPv6 parsing because stdlib IPv6Address accepts arbitrary scope_id text.
    if not host or host != host.strip() or _CONTROL_CHAR_RE.search(host) or "%" in host:
        raise DeployConfigError(f"Invalid {label}: {host!r}")
    if ":" in host:
        try:
            ipaddress.IPv6Address(host)
        except ValueError as err:
            raise DeployConfigError(f"Invalid {label}: {host!r}") from err
        return
    if _IPV4_CHARS_RE.fullmatch(host):
        try:
            ipaddress.IPv4Address(host)
        except ValueError as err:
            raise DeployConfigError(f"Invalid {label}: {host!r}") from err
        return
    bare = host.removesuffix(".")
    labels = bare.split(".")
    if len(host) > 253 or any(
        not part or len(part) > 63 or not _VALID_HOST_LABEL_RE.fullmatch(part) for part in labels
    ):
        raise DeployConfigError(f"Invalid {label}: {host!r}")


def _validate_origin(origin: str) -> None:
    if (
        not origin
        or origin != origin.strip()
        or _CONTROL_CHAR_RE.search(origin)
        or not origin.startswith(("http://", "https://"))
    ):
        raise DeployConfigError(
            f"Invalid origin in HaApiConfig: {origin!r}; must be an http:// or https:// origin."
        )
    try:
        parsed = urllib.parse.urlsplit(origin)
        parsed_port = parsed.port
    except ValueError as err:
        raise DeployConfigError(f"Invalid origin in HaApiConfig: {origin!r}: {err}") from err
    if (
        not parsed.hostname
        or "@" in parsed.netloc
        or parsed.netloc.endswith(":")
        or parsed.path
        or parsed.query
        or parsed.fragment
    ):
        raise DeployConfigError(
            f"Invalid origin in HaApiConfig: {origin!r}; "
            "must not contain credentials, empty port, path, query, or fragment."
        )
    if parsed_port is not None and not (1 <= parsed_port <= 65535):
        raise DeployConfigError(
            f"Invalid port in HaApiConfig.origin: {parsed_port}; must be 1..65535."
        )
    _validate_host(parsed.hostname, label="host in HaApiConfig.origin")


def _validate_posix_abs_dir(path: str, *, label: str) -> None:
    if (
        not path.startswith("/")
        or path != path.strip()
        or "\\" in path
        or _CONTROL_CHAR_RE.search(path)
        or any(part in {".", ".."} for part in path.split("/"))
    ):
        raise DeployConfigError(f"Invalid {label}: {path!r}")


@dataclass(frozen=True, slots=True)
class DeploySpec:
    """Repository-specific metadata for deploying a Home Assistant custom integration."""

    domain: str
    display_name: str
    github_repo: str
    release_asset_prefix: str
    source_relpath: str
    blueprints_relpath: str | None = None
    bundle_check_cmd: tuple[str, ...] = ()
    frontend_build_cmd: tuple[str, ...] = ()
    repo_root: Path = REPO_ROOT

    def __post_init__(self) -> None:
        if not _VALID_DOMAIN_RE.fullmatch(self.domain):
            raise DeployConfigError(f"Invalid integration domain in DeploySpec: {self.domain!r}")
        _validate_non_empty_text(self.display_name, label="display_name in DeploySpec")
        if not _VALID_GITHUB_REPO_RE.fullmatch(self.github_repo):
            raise DeployConfigError(f"Invalid github_repo in DeploySpec: {self.github_repo!r}")
        if not _VALID_ASSET_PREFIX_RE.fullmatch(self.release_asset_prefix):
            raise DeployConfigError(
                f"Invalid release_asset_prefix in DeploySpec: {self.release_asset_prefix!r}"
            )
        _validate_spec_relpath(self.source_relpath, field_name="source_relpath")
        if self.blueprints_relpath is not None:
            # Require blueprints/<domain>/<namespace> so atomic swaps cannot wipe shared HA dirs.
            _validate_spec_relpath(
                self.blueprints_relpath,
                field_name="blueprints_relpath",
                required_root="blueprints",
                min_parts=3,
            )
        _validate_cmd_tuple(self.bundle_check_cmd, field_name="bundle_check_cmd")
        _validate_cmd_tuple(self.frontend_build_cmd, field_name="frontend_build_cmd")
        _validate_local_dir_path(self.repo_root, label="repo_root in DeploySpec")

    @property
    def backup_dir(self) -> Path:
        """Default local pre-deploy backup directory under this repository."""
        return self.repo_root / "tmp" / "ha-backups"

    @property
    def release_cache_dir(self) -> Path:
        """Default local GitHub release ZIP cache directory under this repository."""
        return self.repo_root / "tmp" / "ha-releases"


@dataclass(frozen=True, slots=True)
class HaApiConfig:
    """Validated Home Assistant REST API connection settings."""

    origin: str
    token: str = field(repr=False)
    verify_tls: bool = True
    ca_bundle: str | None = None

    def __post_init__(self) -> None:
        _validate_origin(self.origin)
        if not _VALID_TOKEN_RE.fullmatch(self.token):
            raise DeployConfigError("Invalid token in HaApiConfig.")
        if not isinstance(self.verify_tls, bool):
            raise DeployConfigError("Invalid verify_tls in HaApiConfig: expected bool.")
        if self.ca_bundle is not None:
            _validate_non_empty_text(self.ca_bundle, label="ca_bundle in HaApiConfig")


@dataclass(frozen=True, slots=True)
class SshConfig:
    """Validated SSH connection settings."""

    host: str
    port: int
    user: str
    config_dir: str
    key_path: str | None = None
    password: str | None = field(default=None, repr=False)
    strict_host_key_checking: str = "yes"

    def __post_init__(self) -> None:
        _validate_host(self.host, label="host in SshConfig")
        if (
            isinstance(self.port, bool)
            or not isinstance(self.port, int)
            or not (1 <= self.port <= 65535)
        ):
            raise DeployConfigError(
                f"Invalid port in SshConfig: {self.port!r}; expected integer 1..65535."
            )
        if not _VALID_SSH_USER_RE.fullmatch(self.user):
            raise DeployConfigError(f"Invalid user in SshConfig: {self.user!r}")
        _validate_posix_abs_dir(self.config_dir, label="config_dir in SshConfig")
        if self.key_path is not None:
            _validate_non_empty_text(self.key_path, label="key_path in SshConfig")
        if self.password is not None and (
            not self.password or _PASSWORD_FORBIDDEN_RE.search(self.password)
        ):
            raise DeployConfigError(
                "Invalid password in SshConfig: must be non-empty without NUL or newline characters."
            )
        if self.strict_host_key_checking not in _ALLOWED_STRICT_HOST_KEY_CHECKING:
            raise DeployConfigError(
                f"Invalid strict_host_key_checking in SshConfig: {self.strict_host_key_checking!r}; "
                "must be 'yes' or 'accept-new'."
            )


@dataclass(frozen=True, slots=True)
class DeployConfig:
    """Resolved deployment configuration loaded from .env and CLI overrides."""

    transport: Literal["ssh", "local"]
    config_dir: str
    ssh: SshConfig | None
    ha_api: HaApiConfig | None

    def __post_init__(self) -> None:
        if self.transport not in _ALLOWED_TRANSPORTS:
            raise DeployConfigError(f"Invalid transport in DeployConfig: {self.transport!r}")
        if self.transport == "ssh":
            _validate_posix_abs_dir(self.config_dir, label="config_dir in DeployConfig")
        else:
            _validate_non_empty_text(self.config_dir, label="config_dir in DeployConfig")
        if self.transport == "local" and self.ssh is not None:
            raise DeployConfigError(
                "Invalid DeployConfig: ssh settings must be None for local transport."
            )
        if self.ssh is not None and self.config_dir != self.ssh.config_dir:
            raise DeployConfigError(
                f"Invalid DeployConfig: config_dir {self.config_dir!r} does not match "
                f"ssh.config_dir {self.ssh.config_dir!r}."
            )


@dataclass(frozen=True, slots=True)
class SourcePayload:
    """Prepared local/release/rollback integration payload ready for diff and packaging."""

    source_kind: Literal["local", "release", "rollback"]
    source_label: str
    version: str
    domain: str
    root_dir: Path
    files: dict[str, str]
    blueprints_dir: Path | None = None
    blueprint_files: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.source_kind not in _ALLOWED_SOURCE_KINDS:
            raise DeployConfigError(f"Invalid source_kind in SourcePayload: {self.source_kind!r}")
        _validate_non_empty_text(self.source_label, label="source_label in SourcePayload")
        _validate_non_empty_text(self.version, label="version in SourcePayload")
        if not _VALID_DOMAIN_RE.fullmatch(self.domain):
            raise DeployConfigError(f"Invalid domain in SourcePayload: {self.domain!r}")
        _validate_local_dir_path(self.root_dir, label="root_dir in SourcePayload")
        if not self.files:
            raise DeployConfigError("Invalid files in SourcePayload: must not be empty.")
        object.__setattr__(
            self, "files", _validate_file_map(self.files, field_name="SourcePayload.files")
        )
        if self.blueprints_dir is not None:
            _validate_local_dir_path(self.blueprints_dir, label="blueprints_dir in SourcePayload")
        object.__setattr__(
            self,
            "blueprint_files",
            _validate_file_map(self.blueprint_files, field_name="SourcePayload.blueprint_files"),
        )
        if (self.blueprints_dir is None) != (not self.blueprint_files):
            raise DeployConfigError(
                "Invalid SourcePayload: blueprints_dir and blueprint_files must be either both set "
                "or both empty."
            )


@dataclass(frozen=True, slots=True)
class RemoteState:
    """Read-only snapshot of a target HA directory."""

    installed: bool
    version: str | None
    files: dict[str, str]

    def __post_init__(self) -> None:
        if not isinstance(self.installed, bool):
            raise DeployConfigError("Invalid installed flag in RemoteState: expected bool.")
        if self.version is not None:
            _validate_non_empty_text(self.version, label="version in RemoteState")
        object.__setattr__(
            self, "files", _validate_file_map(self.files, field_name="RemoteState.files")
        )
        if not self.installed and (self.version is not None or self.files):
            raise DeployConfigError(
                "Invalid RemoteState: uninstalled state must have version=None and empty files."
            )


@dataclass(frozen=True, slots=True)
class FileDiff:
    """File-level difference summary between source payload and target HA instance."""

    added: tuple[str, ...]
    modified: tuple[str, ...]
    removed: tuple[str, ...]

    def __post_init__(self) -> None:
        seen: set[str] = set()
        for field_name, paths in (
            ("added", self.added),
            ("modified", self.modified),
            ("removed", self.removed),
        ):
            if not isinstance(paths, tuple):
                raise DeployConfigError(
                    f"Invalid FileDiff.{field_name}: expected tuple of relative paths."
                )
            for rel_path in paths:
                _validate_file_relpath(rel_path, field_name=f"FileDiff.{field_name}")
                if rel_path in seen:
                    raise DeployConfigError(
                        f"Duplicate or overlapping path in FileDiff.{field_name}: {rel_path!r}"
                    )
                seen.add(rel_path)

    @property
    def has_changes(self) -> bool:
        """Return True if at least one file differs."""
        return bool(self.added or self.modified or self.removed)


@dataclass(frozen=True, slots=True)
class HaInstanceInfo:
    """Metadata read from Home Assistant GET /api/config."""

    version: str
    location_name: str
    state: str
    components: frozenset[str]

    def __post_init__(self) -> None:
        for field_name, value in (
            ("version", self.version),
            ("location_name", self.location_name),
            ("state", self.state),
        ):
            if _CONTROL_CHAR_RE.search(value):
                raise DeployConfigError(
                    f"Invalid {field_name} in HaInstanceInfo: contains control characters."
                )
        if not isinstance(self.components, frozenset):
            raise DeployConfigError("Invalid components in HaInstanceInfo: expected frozenset.")
        for component in self.components:
            _validate_non_empty_text(component, label="component in HaInstanceInfo")


@dataclass(frozen=True, slots=True)
class DeployPlan:
    """Computed preflight plan rendered for the user before any mutation."""

    spec: DeploySpec
    target_desc: str
    payload: SourcePayload
    remote: RemoteState
    diff: FileDiff
    action: str
    ha_info: HaInstanceInfo | None
    min_ha_version: str | None
    blueprints_remote: RemoteState | None = None
    blueprints_diff: FileDiff | None = None

    def __post_init__(self) -> None:
        _validate_non_empty_text(self.target_desc, label="target_desc in DeployPlan")
        _validate_non_empty_text(self.action, label="action in DeployPlan")
        if self.payload.domain != self.spec.domain:
            raise DeployConfigError(
                f"Invalid DeployPlan: payload domain {self.payload.domain!r} does not match "
                f"spec domain {self.spec.domain!r}."
            )
        if self.min_ha_version is not None:
            _validate_non_empty_text(self.min_ha_version, label="min_ha_version in DeployPlan")
        if (self.blueprints_remote is None) != (self.blueprints_diff is None):
            raise DeployConfigError(
                "Invalid DeployPlan: blueprints_remote and blueprints_diff must be either both set "
                "or both None."
            )


class Transport(Protocol):
    """Abstract transport for inspecting, backing up, and atomically swapping HA directories."""

    def describe_target(self) -> str:
        """Return a human-readable, credential-free target description."""

    def inspect_remote(self, domain: str) -> RemoteState:
        """Inspect whether ``custom_components/<domain>`` exists and hash its files."""

    def inspect_subdir(self, rel_subdir: str) -> RemoteState:
        """Inspect a relative directory under HA config root (e.g. ``blueprints/automation/...``)."""

    def backup_remote(self, domain: str, destination_archive: Path) -> bool:
        """Save a gzipped tar archive of existing ``custom_components/<domain>`` locally."""

    def backup_subdir(self, rel_subdir: str, destination_archive: Path) -> bool:
        """Save a gzipped tar archive of an existing relative HA config directory locally."""

    def deploy_archive(
        self,
        domain: str,
        archive_bytes: bytes,
        expected_file_count: int,
        manifest_sha256: str,
    ) -> None:
        """Upload/extract ``custom_components/<domain>`` into staging, verify, and atomically swap."""

    def deploy_subdir_archive(
        self,
        rel_subdir: str,
        archive_bytes: bytes,
        expected_file_count: int,
        check_file: str,
        check_sha256: str,
    ) -> None:
        """Upload/extract an arbitrary relative HA config subdir into staging, verify, and swap."""

    def run_ha_cli(
        self, subcommand: Sequence[str], *, timeout: float = SSH_TIMEOUT_SECONDS
    ) -> tuple[int, str, str] | None:
        """Optionally run ``ha <subcommand>`` on HAOS over SSH; return None if unsupported."""
