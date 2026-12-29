"""Environment parsing, deployment config validation, and version comparison helpers."""

from __future__ import annotations

import ipaddress
import os
import re
import stat
import sys
import urllib.parse
from collections.abc import Mapping
from pathlib import Path
from typing import Final, Literal

from .models import DeployConfig, DeployConfigError, HaApiConfig, SshConfig

__all__ = [
    "build_deploy_config",
    "compare_versions",
    "load_env_values",
    "parse_env_text",
    "parse_semver",
]

type DeployTransport = Literal["ssh", "local"]
type StrictHostKeyChecking = Literal["yes", "accept-new"]
type SemverKey = tuple[int, int, int, int, tuple[tuple[int, int | str], ...]]

_MAX_ENV_FILE_BYTES: Final[int] = 1 * 1024 * 1024
# Use O_NOFOLLOW + O_NONBLOCK when supported to prevent TOCTOU symlink swaps and FIFO blocking.
_ENV_OPEN_FLAGS: Final[int] = (
    os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
)

# ASCII C0, DEL, and C1 control ranges (prevents terminal escape / header / NUL injection).
_CONTROL_CHAR_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x1f\x7f-\x9f]")
# Raw .env lines allow horizontal tab alongside CR/LF line endings but no other control bytes.
_RAW_ENV_CONTROL_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")
_PASSWORD_FORBIDDEN_RE: Final[re.Pattern[str]] = re.compile(r"[\x00\r\n]")
_ENV_LINE_SPLIT_RE: Final[re.Pattern[str]] = re.compile(r"\r\n|\n|\r")
_ENV_EXPORT_PREFIX_RE: Final[re.Pattern[str]] = re.compile(r"\Aexport[ \t]+")
_ENV_KEY_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z_][A-Za-z0-9_]*\Z")
_ENV_INLINE_COMMENT_RE: Final[re.Pattern[str]] = re.compile(r"[ \t]+#")
_ENV_QUOTED_TRAILING_RE: Final[re.Pattern[str]] = re.compile(r"\A(?:[ \t]*|[ \t]+#.*)\Z")
_DOUBLE_QUOTE_ESCAPE_RE: Final[re.Pattern[str]] = re.compile(r'\\([nrt"\\])')
_ESCAPE_MAP: Final[dict[str, str]] = {"n": "\n", "r": "\r", "t": "\t", '"': '"', "\\": "\\"}

_VALID_HOST_LABEL_RE: Final[re.Pattern[str]] = re.compile(
    r"\A[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\Z"
)
_IPV4_CHARS_RE: Final[re.Pattern[str]] = re.compile(r"\A[0-9.]+\Z")
_ASCII_PORT_RE: Final[re.Pattern[str]] = re.compile(r"\A[1-9][0-9]{0,4}\Z")
_VALID_TOKEN_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z0-9._-]+\Z")
# Disallow leading '-' so SSH destinations cannot be parsed as OpenSSH CLI flags.
_VALID_SSH_USER_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Za-z_][A-Za-z0-9._-]*\Z")
_MULTI_SLASH_RE: Final[re.Pattern[str]] = re.compile(r"/+")
_TRUE_BOOL_TOKENS: Final[frozenset[str]] = frozenset({"1", "true", "yes", "on"})
_FALSE_BOOL_TOKENS: Final[frozenset[str]] = frozenset({"0", "false", "no", "off"})
_PRERELEASE_TOKEN_RE: Final[re.Pattern[str]] = re.compile(r"[0-9]+|[A-Za-z]+")
# Accepts SemVer ("0.14.0-rc.2+build") and HA PEP 440 calendar betas ("2026.12.3b1").
_VERSION_RE: Final[re.Pattern[str]] = re.compile(
    r"\Av?([0-9]+)\.([0-9]+)\.([0-9]+)"
    r"(?:[-.]([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)|([A-Za-z][0-9A-Za-z-]*(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?\Z"
)


def _strip_clean(value: str, *, error_message: str) -> str:
    if _CONTROL_CHAR_RE.search(value):
        raise DeployConfigError(error_message)
    return value.strip()


def _expand_local_path(raw_path: str, *, name: str) -> Path:
    cleaned = _strip_clean(raw_path, error_message=f"Invalid {name}: contains control characters.")
    try:
        expanded = Path(cleaned).expanduser()
    except RuntimeError as err:
        raise DeployConfigError(f"Could not expand {name}: {err}") from err
    if _CONTROL_CHAR_RE.search(str(expanded)):
        raise DeployConfigError(f"Invalid {name}: contains control characters.")
    return expanded


def _resolve_existing_file(raw_path: str, *, name: str) -> str | None:
    cleaned = _strip_clean(raw_path, error_message=f"Invalid {name}: contains control characters.")
    if not cleaned:
        return None
    expanded = _expand_local_path(cleaned, name=name)
    if not expanded.is_file():
        raise DeployConfigError(f"{name} file does not exist: {expanded}")
    return str(expanded)


def parse_env_text(text: str) -> dict[str, str]:
    """Parse a .env file using POSIX-compatible KEY=VALUE rules without external packages."""
    values: dict[str, str] = {}
    body = text.removeprefix("\ufeff")
    for line_no, raw_line in enumerate(_ENV_LINE_SPLIT_RE.split(body), start=1):
        if _RAW_ENV_CONTROL_RE.search(raw_line):
            raise DeployConfigError(
                f"Invalid .env syntax at line {line_no}: control characters are not allowed."
            )
        line = raw_line.strip(" \t")
        if not line or line.startswith("#"):
            continue
        line = _ENV_EXPORT_PREFIX_RE.sub("", line, count=1)
        if "=" not in line:
            raise DeployConfigError(f"Invalid .env syntax at line {line_no}: missing '='.")
        key, raw_value = line.split("=", 1)
        key = key.strip(" \t")
        if not _ENV_KEY_RE.fullmatch(key):
            raise DeployConfigError(f"Invalid .env variable name at line {line_no}: {key!r}.")
        values[key] = _unquote_env_value(raw_value, line_no)
    return values


def _parse_quoted_env_value(value: str, line_no: int) -> str:
    quote = value[0]
    escaped = False
    end_idx: int | None = None
    for idx in range(1, len(value)):
        ch = value[idx]
        if quote == '"' and escaped:
            escaped = False
            continue
        if quote == '"' and ch == "\\":
            escaped = True
            continue
        if ch == quote:
            end_idx = idx
            break
    if end_idx is None:
        raise DeployConfigError(f"Unterminated quote in .env at line {line_no}.")
    if not _ENV_QUOTED_TRAILING_RE.fullmatch(value[end_idx + 1 :]):
        raise DeployConfigError(f"Unexpected trailing characters in .env at line {line_no}.")
    inner = value[1:end_idx]
    if quote == '"':
        return _DOUBLE_QUOTE_ESCAPE_RE.sub(lambda m: _ESCAPE_MAP[m.group(1)], inner)
    return inner


def _unquote_env_value(raw_value: str, line_no: int) -> str:
    stripped = raw_value.strip(" \t")
    if not stripped:
        return ""
    if stripped[0] in {"'", '"'}:
        return _parse_quoted_env_value(stripped, line_no)
    # Split on unquoted raw_value before stripping so "KEY= # comment" resolves to "".
    return _ENV_INLINE_COMMENT_RE.split(raw_value, maxsplit=1)[0].strip(" \t")


def _read_env_file(env_file: Path, *, explicit_env_file: bool) -> str | None:
    expanded = _expand_local_path(str(env_file), name="env file")
    if expanded.is_symlink():
        raise DeployConfigError(f"Refusing symbolic link env file: {expanded}")
    try:
        fd = os.open(expanded, _ENV_OPEN_FLAGS)
        try:
            fstat_res = os.fstat(fd)
            if not stat.S_ISREG(fstat_res.st_mode):
                raise DeployConfigError(f"Env file is not a regular file: {expanded}")
            if sys.platform != "win32" and (fstat_res.st_mode & stat.S_IWOTH):
                raise DeployConfigError(
                    f"Refusing world-writable env file (run chmod 600): {expanded}"
                )
        except BaseException:
            os.close(fd)
            raise
        with os.fdopen(fd, "rb") as handle:
            raw_bytes = handle.read(_MAX_ENV_FILE_BYTES + 1)
    except FileNotFoundError:
        if explicit_env_file:
            raise DeployConfigError(f"Specified env file does not exist: {expanded}") from None
        return None
    except OSError as err:
        raise DeployConfigError(f"Failed to read env file {expanded}: {err}") from err
    if len(raw_bytes) > _MAX_ENV_FILE_BYTES:
        raise DeployConfigError(
            f"Env file exceeds maximum allowed size ({_MAX_ENV_FILE_BYTES // 1024} KiB): {expanded}"
        )
    try:
        return raw_bytes.decode("utf-8")
    except UnicodeDecodeError as err:
        raise DeployConfigError(f"Env file is not valid UTF-8: {expanded}: {err}") from err


def load_env_values(
    env_file: Path,
    *,
    explicit_env_file: bool,
    fallback_environ: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Load configuration from ``env_file`` (preferred) falling back to process environment."""
    base = dict(os.environ if fallback_environ is None else fallback_environ)
    text = _read_env_file(env_file, explicit_env_file=explicit_env_file)
    if text is not None:
        # Any key present in .env (even when empty) overrides stale shell environment values.
        base.update(parse_env_text(text))
    return base


def _parse_bool(value: str | None, *, default: bool, name: str) -> bool:
    if value is None:
        return default
    normalized = _strip_clean(
        value,
        error_message=f"Invalid boolean for {name}: expected true/false.",
    ).lower()
    if not normalized:
        return default
    if normalized in _TRUE_BOOL_TOKENS:
        return True
    if normalized in _FALSE_BOOL_TOKENS:
        return False
    raise DeployConfigError(f"Invalid boolean for {name}: expected true/false.")


def _validate_hostname(host: str, name: str) -> str:
    cleaned = _strip_clean(
        host,
        error_message=f"Set {name} to a valid hostname or IP address in .env.",
    )
    if not cleaned:
        raise DeployConfigError(f"Set {name} in .env (or pass --env-file).")
    has_left = cleaned.startswith("[")
    has_right = cleaned.endswith("]")
    if has_left != has_right:
        raise DeployConfigError(f"Set {name} to a valid hostname or IP address in .env.")
    bare = cleaned[1:-1] if has_left else cleaned
    # Reject '%' before IPv6 parsing because stdlib IPv6Address accepts arbitrary scope_id text.
    if "%" in bare:
        raise DeployConfigError(f"Set {name} to a valid hostname or IP address in .env.")
    if ":" in bare:
        try:
            ip = ipaddress.IPv6Address(bare)
        except ValueError as err:
            raise DeployConfigError(
                f"Set {name} to a valid hostname or IP address (without port) in .env."
            ) from err
        return str(ip)
    if has_left:
        raise DeployConfigError(f"Set {name} to a valid hostname or IP address in .env.")
    if _IPV4_CHARS_RE.fullmatch(bare):
        try:
            return str(ipaddress.IPv4Address(bare))
        except ValueError as err:
            raise DeployConfigError(
                f"Set {name} to a valid hostname or IP address in .env."
            ) from err
    labels = bare.removesuffix(".").split(".")
    if len(bare) > 253 or any(
        not label or len(label) > 63 or not _VALID_HOST_LABEL_RE.fullmatch(label)
        for label in labels
    ):
        raise DeployConfigError(f"Set {name} to a valid hostname or IP address in .env.")
    return bare


def _validate_port(raw_port: str | None, *, default: int, name: str) -> int:
    if isinstance(default, bool) or not (1 <= default <= 65535):
        raise DeployConfigError(f"Set {name} to an integer from 1 to 65535.")
    if raw_port is None:
        return default
    text = _strip_clean(
        raw_port,
        error_message=f"Set {name} to an integer from 1 to 65535.",
    )
    if not text:
        return default
    if not _ASCII_PORT_RE.fullmatch(text):
        raise DeployConfigError(f"Set {name} to an integer from 1 to 65535.")
    port = int(text)
    if port > 65535:
        raise DeployConfigError(f"Set {name} to an integer from 1 to 65535.")
    return port


def _parse_ha_url_origin(raw_url: str) -> str:
    # Reject control characters before urlsplit because stdlib silently strips TAB/CR/LF.
    cleaned = _strip_clean(raw_url, error_message="HA_URL contains control characters.")
    try:
        parsed = urllib.parse.urlsplit(cleaned)
    except ValueError as err:
        raise DeployConfigError(f"Invalid HA_URL: {err}") from err
    if parsed.netloc.endswith(":"):
        raise DeployConfigError("Invalid port in HA_URL: empty port.")
    try:
        parsed_port = parsed.port
    except ValueError as err:
        raise DeployConfigError(f"Invalid port in HA_URL: {err}") from err
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise DeployConfigError("HA_URL must be a plain http:// or https:// origin.")
    if "@" in parsed.netloc or parsed.path not in {"", "/"} or "?" in cleaned or "#" in cleaned:
        raise DeployConfigError("HA_URL must not contain credentials, path, query, or hash.")
    if parsed_port is not None and not (1 <= parsed_port <= 65535):
        raise DeployConfigError("HA_URL port must be an integer from 1 to 65535.")
    validated_host = _validate_hostname(parsed.hostname, "HA_URL")
    port_part = f":{parsed_port}" if parsed_port is not None else ""
    host_part = f"[{validated_host}]" if ":" in validated_host else validated_host
    return f"{parsed.scheme}://{host_part}{port_part}"


def _build_ha_api_config(env: Mapping[str, str]) -> HaApiConfig | None:
    token = _strip_clean(
        env.get("HA_TOKEN", ""),
        error_message="HA_TOKEN contains characters not valid in a Home Assistant token.",
    )
    if not token:
        return None
    if not _VALID_TOKEN_RE.fullmatch(token):
        raise DeployConfigError("HA_TOKEN contains characters not valid in a Home Assistant token.")

    raw_url = _strip_clean(
        env.get("HA_URL", ""),
        error_message="HA_URL contains control characters.",
    )
    if raw_url:
        origin = _parse_ha_url_origin(raw_url)
    else:
        raw_host = _strip_clean(
            env.get("HA_HOST", ""),
            error_message="Set HA_HOST to a valid hostname or IP address in .env.",
        )
        if not raw_host:
            raise DeployConfigError("HA_TOKEN is set, so set either HA_URL or HA_HOST in .env.")
        host = _validate_hostname(raw_host, "HA_HOST")
        port = _validate_port(env.get("HA_PORT"), default=8123, name="HA_PORT")
        scheme = (
            _strip_clean(
                env.get("HA_SCHEME", "https"),
                error_message="HA_SCHEME must be 'http' or 'https'.",
            ).lower()
            or "https"
        )
        if scheme not in {"http", "https"}:
            raise DeployConfigError("HA_SCHEME must be 'http' or 'https'.")
        host_part = f"[{host}]" if ":" in host else host
        origin = f"{scheme}://{host_part}:{port}"

    verify_tls = _parse_bool(env.get("HA_VERIFY_TLS"), default=True, name="HA_VERIFY_TLS")
    ca_bundle = _resolve_existing_file(env.get("HA_CA_BUNDLE", ""), name="HA_CA_BUNDLE")
    return HaApiConfig(origin=origin, token=token, verify_tls=verify_tls, ca_bundle=ca_bundle)


def _normalize_remote_config_dir(remote_config_dir: str) -> str:
    cleaned = _strip_clean(
        remote_config_dir,
        error_message="HA_CONFIG_DIR for SSH transport must not contain control characters.",
    )
    if not cleaned.startswith("/"):
        raise DeployConfigError("HA_CONFIG_DIR for SSH transport must be an absolute POSIX path.")
    if "\\" in cleaned or any(part in {".", ".."} for part in cleaned.split("/")):
        raise DeployConfigError(
            "HA_CONFIG_DIR for SSH transport must not contain backslashes or '.'/'..' segments."
        )
    return _MULTI_SLASH_RE.sub("/", cleaned).rstrip("/") or "/"


def _parse_strict_host_key_checking(env: Mapping[str, str]) -> StrictHostKeyChecking:
    raw_strict = (
        _strip_clean(
            env.get("SSH_STRICT_HOST_KEY_CHECKING", "yes"),
            error_message=(
                "SSH_STRICT_HOST_KEY_CHECKING must be 'yes' (recommended) or 'accept-new'; "
                "disabling host-key verification is not permitted."
            ),
        ).lower()
        or "yes"
    )
    if raw_strict == "yes":
        return "yes"
    if raw_strict == "accept-new":
        return "accept-new"
    raise DeployConfigError(
        "SSH_STRICT_HOST_KEY_CHECKING must be 'yes' (recommended) or 'accept-new'; "
        "disabling host-key verification is not permitted."
    )


def _build_ssh_config(env: Mapping[str, str], remote_config_dir: str) -> SshConfig:
    normalized_config_dir = _normalize_remote_config_dir(remote_config_dir)
    raw_ssh_host = _strip_clean(
        env.get("SSH_HOST", ""),
        error_message="Set SSH_HOST to a valid hostname or IP address in .env.",
    )
    ssh_host = _validate_hostname(raw_ssh_host or env.get("HA_HOST", ""), "SSH_HOST")
    ssh_port = _validate_port(env.get("SSH_PORT"), default=22, name="SSH_PORT")
    ssh_user = (
        _strip_clean(
            env.get("SSH_USER", "root"),
            error_message="SSH_USER contains invalid characters.",
        )
        or "root"
    )
    if not _VALID_SSH_USER_RE.fullmatch(ssh_user):
        raise DeployConfigError("SSH_USER contains invalid characters.")
    ssh_key = _resolve_existing_file(env.get("SSH_KEY_PATH", ""), name="SSH_KEY_PATH")
    ssh_password = env.get("SSH_PASSWORD", "") or None
    if ssh_password is not None and _PASSWORD_FORBIDDEN_RE.search(ssh_password):
        raise DeployConfigError("SSH_PASSWORD must not contain NUL or newline characters.")
    strict_host = _parse_strict_host_key_checking(env)
    return SshConfig(
        host=ssh_host,
        port=ssh_port,
        user=ssh_user,
        config_dir=normalized_config_dir,
        key_path=ssh_key,
        password=ssh_password,
        strict_host_key_checking=strict_host,
    )


def _parse_transport(env: Mapping[str, str], *, transport_override: str | None) -> DeployTransport:
    if transport_override is not None:
        raw_transport = _strip_clean(
            transport_override,
            error_message="DEPLOY_TRANSPORT must be 'ssh' or 'local'.",
        ).lower()
    else:
        raw_transport = (
            _strip_clean(
                env.get("DEPLOY_TRANSPORT", ""),
                error_message="DEPLOY_TRANSPORT must be 'ssh' or 'local'.",
            ).lower()
            or "ssh"
        )
    if raw_transport == "ssh":
        return "ssh"
    if raw_transport == "local":
        return "local"
    raise DeployConfigError("DEPLOY_TRANSPORT must be 'ssh' or 'local'.")


def _resolve_config_dir(
    env: Mapping[str, str],
    *,
    transport: DeployTransport,
    config_dir_override: str | None,
) -> str:
    if config_dir_override is not None:
        cleaned = _strip_clean(
            config_dir_override,
            error_message="Invalid --config-dir: contains control characters.",
        )
        if not cleaned:
            raise DeployConfigError("--config-dir must not be empty.")
    else:
        cleaned = _strip_clean(
            env.get("HA_CONFIG_DIR", ""),
            error_message="Invalid HA_CONFIG_DIR: contains control characters.",
        )
    if transport == "local":
        if not cleaned:
            raise DeployConfigError(
                "Local transport requires HA_CONFIG_DIR (or --config-dir) pointing to HA's config folder."
            )
        return str(_expand_local_path(cleaned, name="HA_CONFIG_DIR"))
    return cleaned or "/config"


def build_deploy_config(
    env: Mapping[str, str],
    *,
    transport_override: str | None = None,
    config_dir_override: str | None = None,
    disable_api: bool = False,
) -> DeployConfig:
    """Validate and assemble the full deployment configuration."""
    transport = _parse_transport(env, transport_override=transport_override)
    config_dir = _resolve_config_dir(
        env,
        transport=transport,
        config_dir_override=config_dir_override,
    )
    ha_api = None if disable_api else _build_ha_api_config(env)

    if transport == "local":
        return DeployConfig(
            transport="local",
            config_dir=config_dir,
            ssh=None,
            ha_api=ha_api,
        )

    ssh = _build_ssh_config(env, config_dir)
    return DeployConfig(transport="ssh", config_dir=ssh.config_dir, ssh=ssh, ha_api=ha_api)


def _tokenize_prerelease(raw: str) -> tuple[tuple[int, int | str], ...]:
    return tuple(
        (0, int(part)) if part.isdigit() else (1, part)
        for part in _PRERELEASE_TOKEN_RE.findall(raw.lower())
    )


def parse_semver(version: str) -> SemverKey:
    """Convert SemVer or HA PEP 440 calendar version into a sortable tuple (stable > prerelease)."""
    cleaned = _strip_clean(version, error_message=f"Unrecognized version: {version!r}")
    match = _VERSION_RE.fullmatch(cleaned)
    if not match:
        raise DeployConfigError(f"Unrecognized version: {version!r}")
    major, minor, patch = int(match.group(1)), int(match.group(2)), int(match.group(3))
    prerelease = match.group(4) or match.group(5) or ""
    return (major, minor, patch, 0 if prerelease else 1, _tokenize_prerelease(prerelease))


def compare_versions(target: str, installed: str) -> Literal[-1, 0, 1]:
    """Compare two version strings, returning -1, 0, or 1 (falls back to lexicographical)."""
    try:
        t_key = parse_semver(target)
        i_key = parse_semver(installed)
    except DeployConfigError:
        if target == installed:
            return 0
        return -1 if target < installed else 1
    if t_key == i_key:
        return 0
    return -1 if t_key < i_key else 1
