"""CLI argument parsing, plan rendering, and end-to-end deployment orchestration."""

from __future__ import annotations

import argparse
import math
import os
import re
import secrets
import shlex
import sys
import tempfile
import urllib.parse
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Final

from .archives import build_clean_tar_gz, compute_diff, read_min_ha_version
from .config import build_deploy_config, compare_versions, load_env_values
from .ha_api import HaApiClient, filter_domain_log_lines, wait_for_ha_restart
from .models import (
    DEFAULT_RESTART_TIMEOUT_SECONDS,
    SSH_TIMEOUT_SECONDS,
    DeployConfig,
    DeployConfigError,
    DeployPlan,
    DeployRuntimeError,
    DeploySpec,
    FileDiff,
    HaApiConfig,
    HaInstanceInfo,
    RemoteState,
    SourcePayload,
    Transport,
)
from .sources import (
    prepare_git_release_payload,
    prepare_github_release_payload,
    prepare_local_payload,
    prepare_rollback_payload,
)
from .transports import LocalTransport, SshTransport

__all__ = [
    "classify_action",
    "confirm_apply",
    "main",
    "perform_restart_and_verify",
]

# Strip 7-bit/8-bit OSC/DCS/SOS/PM/APC, CSI, and 2-byte ESC terminal control sequences.
_ANSI_STRING_RE: Final[re.Pattern[str]] = re.compile(
    r"(?:\x1b[PX^_\]]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c\r\n]*(?:\x07|\x1b\\|\x9c)?"
)
_ANSI_CSI_RE: Final[re.Pattern[str]] = re.compile(r"(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]")
_ANSI_ESC_RE: Final[re.Pattern[str]] = re.compile(r"\x1b[\x20-\x2f]*[\x30-\x7e]")
_CONTROL_RUN_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x1f\x7f-\x9f]+")
_NON_PRINTABLE_MULTILINE_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")

_BACKUP_VERSION_UNSAFE_RE: Final[re.Pattern[str]] = re.compile(r"[^A-Za-z0-9._-]")
_MULTI_DOT_RE: Final[re.Pattern[str]] = re.compile(r"\.{2,}")
_MULTI_UNDERSCORE_RE: Final[re.Pattern[str]] = re.compile(r"_{2,}")
_MAX_BACKUP_VERSION_CHARS: Final[int] = 64
_MAX_BACKUP_PATH_ATTEMPTS: Final[int] = 100
_MAX_ERROR_LOG_LINES_DISPLAYED: Final[int] = 15
_TOKEN_ENV_KEYS: Final[tuple[str, ...]] = ("HA_TOKEN", "GITHUB_TOKEN", "GH_TOKEN")
_PASSWORD_ENV_KEY: Final[str] = "SSH_PASSWORD"
_AUTH_HEADER_RE: Final[re.Pattern[str]] = re.compile(
    r"(?i)\b((?:proxy-)?authorization\s*[:=]\s*(?:bearer|basic|token)\s+|bearer\s+)[^\s,;\"']+"
)


def _collect_secrets(
    env_values: Mapping[str, str] | None, cfg: DeployConfig | None
) -> tuple[str, ...]:
    """Collect configured tokens and SSH passwords (raw and URL-encoded) for output redaction."""
    candidates: set[str] = set()

    def _add(secret: str | None) -> None:
        if not secret or secret.isspace():
            return
        candidates.add(secret)
        quoted = urllib.parse.quote(secret, safe="")
        if quoted != secret:
            candidates.add(quoted)

    sources: tuple[Mapping[str, str], ...] = (
        (env_values, os.environ) if env_values is not None else (os.environ,)
    )
    for mapping in sources:
        for key in _TOKEN_ENV_KEYS:
            raw = mapping.get(key)
            if raw:
                _add(raw)
                _add(raw.strip())
        _add(mapping.get(_PASSWORD_ENV_KEY))

    if cfg is not None:
        if cfg.ha_api is not None:
            _add(cfg.ha_api.token)
        if cfg.ssh is not None:
            _add(cfg.ssh.password)

    return tuple(sorted(candidates, key=len, reverse=True))


def _redact_secrets(text: str, secret_values: Sequence[str]) -> str:
    """Replace known credentials and Authorization/Bearer header values with ``***``."""
    for secret in secret_values:
        if secret in text:
            text = text.replace(secret, "***")
    return _AUTH_HEADER_RE.sub(r"\1***", text)


def _strip_escape_sequences(text: str) -> str:
    without_strings = _ANSI_STRING_RE.sub("", text)
    without_csi = _ANSI_CSI_RE.sub("", without_strings)
    return _ANSI_ESC_RE.sub("", without_csi)


def _sanitize_single_line(text: str, *, secret_values: Sequence[str] = ()) -> str:
    """Redact secrets, strip ANSI/VT escapes, and collapse control chars into a single safe line."""
    redacted = _redact_secrets(text, secret_values)
    return _CONTROL_RUN_RE.sub(" ", _strip_escape_sequences(redacted)).strip()


def _sanitize_multiline(text: str, *, secret_values: Sequence[str] = ()) -> str:
    """Redact secrets, strip ANSI/VT escapes, and drop unsafe control chars preserving newlines."""
    redacted = _redact_secrets(text, secret_values)
    normalized = redacted.replace("\r\n", "\n")
    return _NON_PRINTABLE_MULTILINE_RE.sub("", _strip_escape_sequences(normalized)).strip()


def _format_seconds(seconds: float) -> str:
    return f"{int(seconds)}s" if seconds.is_integer() else f"{seconds:g}s"


def _validate_positive_timeout(value: float, *, name: str) -> float:
    if isinstance(value, bool) or not math.isfinite(value) or value <= 0:
        raise DeployConfigError(f"{name} must be a finite positive number of seconds.")
    return float(value)


def _sanitize_version_for_filename(version: str | None) -> str:
    """Convert a remote manifest version into a safe, traversal-free filename token."""
    if not version:
        return "unknown"
    stripped = _sanitize_single_line(version)
    cleaned = _BACKUP_VERSION_UNSAFE_RE.sub("_", stripped)
    cleaned = _MULTI_DOT_RE.sub("_", cleaned)
    cleaned = _MULTI_UNDERSCORE_RE.sub("_", cleaned)
    cleaned = cleaned.strip("._-")
    if len(cleaned) > _MAX_BACKUP_VERSION_CHARS:
        cleaned = cleaned[:_MAX_BACKUP_VERSION_CHARS].rstrip("._-")
    return cleaned or "unknown"


def _build_backup_path(backup_dir: Path, stem_prefix: str) -> Path:
    """Allocate a collision-free timestamped ``.tar.gz`` path under ``backup_dir``."""
    if backup_dir.is_symlink():
        raise DeployRuntimeError(f"Refusing symlink backup directory: {backup_dir}")
    stamp = datetime.now(tz=UTC).strftime("%Y%m%dT%H%M%SZ")
    for _ in range(_MAX_BACKUP_PATH_ATTEMPTS):
        # Random suffix prevents same-second overwrite collisions across rapid or parallel runs.
        candidate = backup_dir / f"{stem_prefix}-{stamp}-{secrets.token_hex(4)}.tar.gz"
        if not candidate.exists() and not candidate.is_symlink():
            return candidate
    raise DeployRuntimeError(f"Could not allocate a unique backup filename in {backup_dir}.")


def classify_action(
    payload: SourcePayload,
    remote: RemoteState,
    diff: FileDiff,
    *,
    blueprints_diff: FileDiff | None = None,
) -> str:
    """Return a clear deployment action label (INSTALL / UPDATE / DOWNGRADE / SYNC BLUEPRINTS / UP-TO-DATE)."""
    if not remote.installed:
        return "INSTALL"
    if not diff.has_changes:
        if blueprints_diff is not None and blueprints_diff.has_changes:
            return "SYNC BLUEPRINTS"
        return "UP-TO-DATE"
    if remote.version is None:
        return "UPDATE"
    cmp_val = compare_versions(payload.version, remote.version)
    if cmp_val > 0:
        return "UPDATE"
    if cmp_val < 0:
        return "DOWNGRADE"
    return "SYNC" if payload.source_kind == "release" else "UPDATE (same version)"


def _print_diff_sample(prefix: str, paths: Sequence[str], limit: int = 10) -> None:
    for path in paths[:limit]:
        print(f"  {prefix} {_sanitize_single_line(path)}")
    if len(paths) > limit:
        print(f"  {prefix} ... and {len(paths) - limit} more")


def _print_ha_instance_summary(plan: DeployPlan) -> None:
    if plan.ha_info is None:
        return
    loaded = "loaded" if plan.spec.domain in plan.ha_info.components else "not loaded"
    location_name = _sanitize_single_line(plan.ha_info.location_name) or "Home Assistant"
    ha_version = _sanitize_single_line(plan.ha_info.version)
    ha_state = _sanitize_single_line(plan.ha_info.state) or "unknown"
    print(
        f"HA Instance : {location_name} v{ha_version or 'unknown'} ({ha_state}, integration {loaded})"
    )
    if plan.min_ha_version and ha_version and compare_versions(ha_version, plan.min_ha_version) < 0:
        safe_min = _sanitize_single_line(plan.min_ha_version)
        print(f"WARNING: HA v{ha_version} is older than minimum supported v{safe_min}.")


def _print_blueprints_summary(plan: DeployPlan) -> None:
    if (
        plan.blueprints_diff is None
        or plan.blueprints_remote is None
        or not plan.spec.blueprints_relpath
    ):
        return
    bp_diff = plan.blueprints_diff
    bp_status = "installed" if plan.blueprints_remote.installed else "not installed"
    print(
        f"Blueprints  : {plan.spec.blueprints_relpath} ({bp_status}) — "
        f"+{len(bp_diff.added)} added, ~{len(bp_diff.modified)} modified, -{len(bp_diff.removed)} removed"
    )
    _print_diff_sample("+", bp_diff.added)
    _print_diff_sample("~", bp_diff.modified)
    _print_diff_sample("-", bp_diff.removed)


def _print_plan_summary(plan: DeployPlan) -> None:
    spec, payload, remote, diff = plan.spec, plan.payload, plan.remote, plan.diff
    safe_source = _sanitize_single_line(payload.source_label)
    safe_version = _sanitize_single_line(payload.version)
    safe_target = _sanitize_single_line(plan.target_desc)
    safe_action = _sanitize_single_line(plan.action)
    print(f"Integration : {spec.display_name} ({spec.domain})")
    print(f"Source      : {safe_source} — v{safe_version} ({len(payload.files)} files)")
    print(f"Target      : {safe_target}")
    if remote.installed:
        installed_version = _sanitize_single_line(remote.version) if remote.version else ""
        print(f"Installed   : v{installed_version or 'unknown'} ({len(remote.files)} files)")
    else:
        print("Installed   : not installed")
    print(f"Action      : {safe_action}")
    _print_ha_instance_summary(plan)
    if plan.action == "DOWNGRADE":
        print(
            "WARNING: Downgrading to an older version. If a newer dev build migrated "
            "ConfigEntry or .storage schemas, check HA logs carefully after restart."
        )
    print(
        f"File diff   : +{len(diff.added)} added, ~{len(diff.modified)} modified, -{len(diff.removed)} removed"
    )
    _print_diff_sample("+", diff.added)
    _print_diff_sample("~", diff.modified)
    _print_diff_sample("-", diff.removed)
    _print_blueprints_summary(plan)


def confirm_apply(action: str, domain: str, version: str, *, restart: bool, yes: bool) -> bool:
    """Ask for interactive confirmation before writing to HA unless ``--yes`` was given."""
    if yes:
        return True
    if sys.stdin is None or not sys.stdin.isatty():
        raise DeployConfigError(
            "Live --apply requires an interactive terminal (or pass --yes explicitly)."
        )
    restart_note = " + HA Core restart" if restart else " (no HA restart)"
    safe_action = _sanitize_single_line(action)
    safe_domain = _sanitize_single_line(domain)
    safe_version = _sanitize_single_line(version)
    prompt = f"Proceed with {safe_action} of {safe_domain} v{safe_version}{restart_note}? [y/N]: "
    try:
        answer = input(prompt).strip().lower()
    except EOFError:
        return False
    return answer in {"y", "yes"}


def _fetch_post_restart_domain_logs(
    domain: str, api: HaApiClient, transport: Transport
) -> tuple[list[str] | None, str]:
    """Fetch filtered domain log lines via HA API, falling back to ``ha core logs``."""
    log_lines = api.get_domain_error_lines(domain)
    if log_lines is not None:
        return log_lines, "/api/error_log"
    try:
        cli_res = transport.run_ha_cli(["core", "logs"], timeout=SSH_TIMEOUT_SECONDS)
    except DeployRuntimeError:
        cli_res = None
    if cli_res is not None and cli_res[0] == 0:
        return filter_domain_log_lines(cli_res[1], domain), "ha core logs"
    return None, ""


def _restart_via_api(
    spec: DeploySpec,
    api: HaApiClient,
    transport: Transport,
    *,
    was_installed: bool,
    timeout_seconds: float,
    secret_values: Sequence[str] = (),
) -> int:
    validated_timeout = _validate_positive_timeout(timeout_seconds, name="timeout_seconds")
    print("==> Checking Home Assistant configuration via API...", flush=True)
    valid, errors = api.check_config()
    if not valid:
        detail = _sanitize_multiline(errors, secret_values=secret_values) if errors else ""
        print(
            "ERROR: Home Assistant config check failed; aborting restart:\n"
            f"{detail or 'No error details returned.'}",
            file=sys.stderr,
        )
        return 1
    print("==> Triggering Home Assistant Core restart...", flush=True)
    already_down = api.trigger_restart()
    print(
        f"==> Waiting for Home Assistant to return (timeout {_format_seconds(validated_timeout)})...",
        flush=True,
    )
    info = wait_for_ha_restart(api, timeout_seconds=validated_timeout, saw_down=already_down)
    loaded = spec.domain in info.components
    version_label = _sanitize_single_line(info.version) or "unknown"
    state_label = _sanitize_single_line(info.state) or "unknown"
    print(f"==> Home Assistant v{version_label} is back online (state={state_label}).")
    if was_installed and not loaded:
        print(
            f"WARNING: Integration '{spec.domain}' is not listed among loaded components after restart."
        )
    elif not was_installed:
        print(
            f"Next step: Add '{spec.display_name}' under Settings -> Devices & services -> Add integration."
        )
    try:
        log_lines, log_source = _fetch_post_restart_domain_logs(spec.domain, api, transport)
    except DeployRuntimeError as err:
        # Deploy and Core restart already succeeded; degrade /api/error_log failures to a warning.
        detail = _sanitize_single_line(str(err), secret_values=secret_values) or type(err).__name__
        print(
            f"WARNING: Home Assistant restarted, but post-restart /api/error_log check failed: {detail}"
        )
        return 0
    if log_lines is None:
        print(
            "NOTE: Post-restart log check skipped (/api/error_log is unavailable on this Home "
            "Assistant version and 'ha core logs' could not be read). "
            "Check Settings -> System -> Logs manually."
        )
    elif log_lines:
        print(
            f"WARNING: Found {len(log_lines)} warning/error log line(s) for {spec.domain} "
            f"(via {log_source}):"
        )
        if len(log_lines) > _MAX_ERROR_LOG_LINES_DISPLAYED:
            omitted = len(log_lines) - _MAX_ERROR_LOG_LINES_DISPLAYED
            print(
                f"  ... ({omitted} earlier line(s) omitted; "
                f"showing last {_MAX_ERROR_LOG_LINES_DISPLAYED})"
            )
        for line in log_lines[-_MAX_ERROR_LOG_LINES_DISPLAYED:]:
            print(f"  {_sanitize_single_line(line, secret_values=secret_values)}")
    else:
        print(
            f"==> Error log check clean: no warnings/errors for {spec.domain} (via {log_source})."
        )
    return 0


def _restart_via_ha_cli(
    transport: Transport,
    *,
    timeout_seconds: float,
    secret_values: Sequence[str] = (),
) -> int:
    validated_timeout = _validate_positive_timeout(timeout_seconds, name="timeout_seconds")
    print("==> No HA_TOKEN configured; attempting HAOS CLI check & restart via SSH...", flush=True)
    cli_timeout = max(SSH_TIMEOUT_SECONDS, validated_timeout)
    check_res = transport.run_ha_cli(["core", "check"], timeout=cli_timeout)
    if check_res is None:
        print(
            "NOTE: Neither HA_TOKEN nor the 'ha' CLI is available. Restart Home Assistant manually."
        )
        return 0
    rc, stdout_text, stderr_text = check_res
    if rc != 0:
        detail = (
            _sanitize_multiline(stderr_text, secret_values=secret_values)
            or _sanitize_multiline(stdout_text, secret_values=secret_values)
            or f"exit status {rc}"
        )
        print(
            f"ERROR: 'ha core check' failed; aborting restart:\n{detail}",
            file=sys.stderr,
        )
        return 1
    restart_res = transport.run_ha_cli(["core", "restart"], timeout=cli_timeout)
    if restart_res is None:
        print("ERROR: 'ha core restart' failed: 'ha' CLI is unavailable.", file=sys.stderr)
        return 1
    restart_rc, restart_stdout, restart_stderr = restart_res
    if restart_rc != 0:
        detail = (
            _sanitize_multiline(restart_stderr, secret_values=secret_values)
            or _sanitize_multiline(restart_stdout, secret_values=secret_values)
            or f"exit status {restart_rc}"
        )
        print(f"ERROR: 'ha core restart' failed: {detail}", file=sys.stderr)
        return 1
    print(
        "==> Triggered 'ha core restart'. Configure HA_TOKEN in .env for post-restart log checks."
    )
    return 0


def perform_restart_and_verify(
    spec: DeploySpec,
    api: HaApiClient | None,
    transport: Transport,
    *,
    was_installed: bool,
    timeout_seconds: float,
    secrets: Sequence[str] = (),
) -> int:
    """Validate HA configuration, restart HA Core, and verify post-restart health."""
    validated_timeout = _validate_positive_timeout(timeout_seconds, name="timeout_seconds")
    if api is not None:
        return _restart_via_api(
            spec,
            api,
            transport,
            was_installed=was_installed,
            timeout_seconds=validated_timeout,
            secret_values=secrets,
        )
    return _restart_via_ha_cli(transport, timeout_seconds=validated_timeout, secret_values=secrets)


def _build_parser(spec: DeploySpec) -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            f"Install, update, rollback, or restore an official release of {spec.display_name} "
            f"({spec.domain}) on a Home Assistant instance. Defaults to a read-only dry run."
        )
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        default=None,
        help="Path to .env file (default: .env in repo root).",
    )
    parser.add_argument(
        "--transport",
        choices=("ssh", "local"),
        default=None,
        help="Override DEPLOY_TRANSPORT from .env ('ssh' or 'local').",
    )
    parser.add_argument(
        "--config-dir",
        default=None,
        help="Override HA_CONFIG_DIR from .env (remote POSIX path or local mounted path).",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Apply changes to Home Assistant (without --apply, only a read-only dry run runs).",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip interactive confirmation prompt (only valid with --apply).",
    )
    parser.add_argument(
        "--restart",
        action="store_true",
        help="Run HA config check, restart Home Assistant Core, and verify logs (requires --apply).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Redeploy even when remote files are already identical (requires --apply).",
    )
    parser.add_argument(
        "--build",
        action="store_true",
        help="Rebuild the frontend bundle before packaging local files.",
    )
    parser.add_argument(
        "--skip-build-check",
        action="store_true",
        help="Skip verifying that the committed frontend bundle matches frontend/src/.",
    )
    parser.add_argument(
        "--blueprints",
        action="store_true",
        help="Also sync automation blueprints (when configured by this repository).",
    )
    parser.add_argument(
        "--release",
        nargs="?",
        const="latest",
        default=None,
        metavar="TAG",
        help="Deploy the latest official release (or a specific tag such as v0.14.0).",
    )
    parser.add_argument(
        "--release-source",
        choices=("github", "git"),
        default=None,
        help="Where --release fetches files from: GitHub Releases ZIP (default) or local Git tag.",
    )
    parser.add_argument(
        "--rollback",
        type=Path,
        default=None,
        metavar="BACKUP_TAR_GZ",
        help="Restore a previously saved local backup archive from tmp/ha-backups/.",
    )
    parser.add_argument(
        "--no-backup",
        action="store_true",
        help="Skip downloading a pre-deploy backup archive when updating an existing install.",
    )
    parser.add_argument(
        "--no-api",
        action="store_true",
        help="Skip Home Assistant REST API calls even when HA_TOKEN is present in .env or shell.",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Run local packaging and validation only without contacting SSH or HA API.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=None,
        help=(
            "Seconds to wait for Home Assistant after --restart "
            f"(default: {_format_seconds(DEFAULT_RESTART_TIMEOUT_SECONDS)})."
        ),
    )
    return parser


def _validate_mode_and_timeout_args(args: argparse.Namespace) -> None:
    if args.yes and not args.apply:
        raise DeployConfigError("--yes requires --apply.")
    if args.restart and not args.apply:
        raise DeployConfigError("--restart requires --apply.")
    if args.force and not args.apply:
        raise DeployConfigError("--force requires --apply.")
    if args.offline and args.apply:
        raise DeployConfigError("--offline cannot be combined with --apply.")
    if args.timeout is not None:
        _validate_positive_timeout(args.timeout, name="--timeout")
        if args.offline:
            raise DeployConfigError("--timeout cannot be combined with --offline.")
        if not args.restart:
            raise DeployConfigError("--timeout requires --restart.")


def _validate_source_args(spec: DeploySpec, args: argparse.Namespace) -> None:
    if args.release_source is not None and args.release is None:
        raise DeployConfigError("--release-source requires --release.")
    if args.release is not None and args.rollback is not None:
        raise DeployConfigError("--release and --rollback cannot be used together.")
    if args.blueprints and spec.blueprints_relpath is None:
        raise DeployConfigError(
            f"{spec.display_name} does not configure blueprints; omit --blueprints."
        )
    if args.blueprints and args.rollback is not None:
        raise DeployConfigError("--blueprints cannot be combined with --rollback.")
    if args.build and (args.release is not None or args.rollback is not None):
        raise DeployConfigError("--build only applies when deploying from the local working tree.")
    if args.build and args.skip_build_check:
        raise DeployConfigError("--build cannot be combined with --skip-build-check.")


def _validate_args(spec: DeploySpec, args: argparse.Namespace) -> None:
    _validate_mode_and_timeout_args(args)
    _validate_source_args(spec, args)


def _prepare_source_payload(
    spec: DeploySpec,
    args: argparse.Namespace,
    temp_dir: Path,
    *,
    env_values: Mapping[str, str] | None = None,
) -> SourcePayload:
    include_bp = bool(args.blueprints)
    if args.rollback is not None:
        return prepare_rollback_payload(spec, args.rollback, temp_dir)
    if args.release is not None:
        if (args.release_source or "github") == "git":
            return prepare_git_release_payload(
                spec, args.release, temp_dir, include_blueprints=include_bp
            )
        return prepare_github_release_payload(
            spec, args.release, temp_dir, env_values=env_values, include_blueprints=include_bp
        )
    return prepare_local_payload(
        spec,
        run_build=bool(args.build),
        skip_build_check=bool(args.skip_build_check),
        include_blueprints=include_bp,
    )


def _create_transport(cfg: DeployConfig) -> Transport:
    if cfg.transport == "local":
        if cfg.ssh is not None:
            raise DeployConfigError(
                "Invalid DeployConfig: SSH settings must be None for local transport."
            )
        return LocalTransport(cfg.config_dir)
    if cfg.transport == "ssh":
        if cfg.ssh is None:
            raise DeployConfigError("SSH configuration missing for SSH transport.")
        if cfg.config_dir != cfg.ssh.config_dir:
            raise DeployConfigError(
                "Invalid DeployConfig: config_dir does not match ssh.config_dir."
            )
        return SshTransport(cfg.ssh)
    raise DeployConfigError(f"Unsupported deployment transport: {cfg.transport!r}")


def _warn_api_transport_security(api_cfg: HaApiConfig) -> None:
    if api_cfg.origin.startswith("http://"):
        safe_origin = _sanitize_single_line(api_cfg.origin)
        print(
            f"WARNING: Connecting to Home Assistant API over unencrypted http:// ({safe_origin}); "
            "HA_TOKEN will be sent in cleartext. Prefer https:// or an SSH tunnel."
        )
    elif not api_cfg.verify_tls:
        print("WARNING: HA_VERIFY_TLS=false disables TLS certificate verification.")


def _format_display_path(path: Path, repo_root: Path) -> str:
    raw = str(path.relative_to(repo_root)) if path.is_relative_to(repo_root) else str(path)
    return _sanitize_single_line(raw)


def _print_backup_recovery_hint(backup_path: Path | None, repo_root: Path) -> None:
    """Emit a clear rollback hint to stderr whenever a pre-deploy backup was saved."""
    if backup_path is None:
        return
    display = _format_display_path(backup_path, repo_root)
    print(
        f"NOTE: Pre-deploy backup is saved at {display} "
        f"(restore with --rollback {shlex.quote(display)} --apply).",
        file=sys.stderr,
    )


def _backup_and_deploy_integration(
    spec: DeploySpec,
    transport: Transport,
    payload: SourcePayload,
    remote: RemoteState,
    *,
    effective_action: str,
    no_backup: bool,
) -> Path | None:
    manifest_sha = payload.files.get("manifest.json")
    if manifest_sha is None:
        raise DeployConfigError("Deploy payload is missing manifest.json.")
    saved_backup: Path | None = None
    if remote.installed and not no_backup:
        safe_ver = _sanitize_version_for_filename(remote.version)
        backup_path = _build_backup_path(spec.backup_dir, f"{spec.domain}-v{safe_ver}")
        print(
            f"==> Backing up current remote integration to {_format_display_path(backup_path, spec.repo_root)}...",
            flush=True,
        )
        if transport.backup_remote(spec.domain, backup_path):
            saved_backup = backup_path
        else:
            print(
                "WARNING: Remote directory disappeared before backup could be created "
                "(or contained no regular files); no backup archive was saved."
            )

    archive_bytes = build_clean_tar_gz(payload.root_dir, payload.files)
    print(
        f"==> Deploying {len(payload.files)} files ({len(archive_bytes) // 1024} KiB compressed)...",
        flush=True,
    )
    try:
        transport.deploy_archive(spec.domain, archive_bytes, len(payload.files), manifest_sha)
    except DeployRuntimeError:
        _print_backup_recovery_hint(saved_backup, spec.repo_root)
        raise
    safe_version = _sanitize_single_line(payload.version)
    safe_action = _sanitize_single_line(effective_action)
    print(f"==> Successfully deployed {spec.domain} v{safe_version} ({safe_action}).")
    return saved_backup


def _deploy_blueprints_if_needed(
    spec: DeploySpec,
    transport: Transport,
    payload: SourcePayload,
    bp_remote: RemoteState | None,
    bp_diff: FileDiff | None,
    *,
    force: bool,
    no_backup: bool,
) -> None:
    if (
        not spec.blueprints_relpath
        or payload.blueprints_dir is None
        or not payload.blueprint_files
        or bp_diff is None
    ):
        return
    if not bp_diff.has_changes and not force:
        return
    saved_bp_backup: Path | None = None
    if bp_remote is not None and bp_remote.installed and not no_backup:
        bp_backup = _build_backup_path(spec.backup_dir, f"{spec.domain}-blueprints")
        print(
            f"==> Backing up current remote blueprints to {_format_display_path(bp_backup, spec.repo_root)}...",
            flush=True,
        )
        if transport.backup_subdir(spec.blueprints_relpath, bp_backup):
            saved_bp_backup = bp_backup
        else:
            print(
                "WARNING: Remote blueprints directory disappeared or contained no regular files; "
                "no blueprint backup archive was saved."
            )
    bp_archive = build_clean_tar_gz(payload.blueprints_dir, payload.blueprint_files)
    check_file = sorted(payload.blueprint_files)[0]
    print(
        f"==> Deploying {len(payload.blueprint_files)} blueprint(s) to {spec.blueprints_relpath}...",
        flush=True,
    )
    try:
        transport.deploy_subdir_archive(
            spec.blueprints_relpath,
            bp_archive,
            len(payload.blueprint_files),
            check_file,
            payload.blueprint_files[check_file],
        )
    except DeployRuntimeError:
        if saved_bp_backup is not None:
            print(
                f"NOTE: Pre-deploy blueprints backup is saved at "
                f"{_format_display_path(saved_bp_backup, spec.repo_root)}.",
                file=sys.stderr,
            )
        raise
    print(f"==> Successfully synced blueprints ({spec.blueprints_relpath}).")


def _execute_deploy(
    spec: DeploySpec,
    args: argparse.Namespace,
    payload: SourcePayload,
    cfg: DeployConfig,
    *,
    secret_values: Sequence[str] = (),
) -> int:
    transport = _create_transport(cfg)
    api: HaApiClient | None = None
    ha_info: HaInstanceInfo | None = None
    if cfg.ha_api is not None:
        _warn_api_transport_security(cfg.ha_api)
        api = HaApiClient(cfg.ha_api)
        api.check_api_root()
        ha_info = api.get_instance_info()

    remote = transport.inspect_remote(spec.domain)
    diff = compute_diff(payload.files, remote.files)

    bp_remote: RemoteState | None = None
    bp_diff: FileDiff | None = None
    if args.blueprints and spec.blueprints_relpath and payload.blueprint_files:
        bp_remote = transport.inspect_subdir(spec.blueprints_relpath)
        bp_diff = compute_diff(payload.blueprint_files, bp_remote.files)

    action = classify_action(payload, remote, diff, blueprints_diff=bp_diff)
    _print_plan_summary(
        DeployPlan(
            spec=spec,
            target_desc=transport.describe_target(),
            payload=payload,
            remote=remote,
            diff=diff,
            action=action,
            ha_info=ha_info,
            min_ha_version=read_min_ha_version(spec.repo_root),
            blueprints_remote=bp_remote,
            blueprints_diff=bp_diff,
        )
    )

    if not args.apply:
        print(
            "\nDry run complete — no changes were made. Pass --apply to deploy (add --restart to restart HA)."
        )
        return 0
    if action == "UP-TO-DATE" and not args.force:
        print(
            "\nTarget is already up to date (0 file differences). "
            "Pass --force to redeploy (and --restart to restart HA)."
        )
        return 0

    effective_action = (
        "REDEPLOY" if args.force and action in {"UP-TO-DATE", "SYNC BLUEPRINTS"} else action
    )
    if not confirm_apply(
        effective_action,
        spec.domain,
        payload.version,
        restart=bool(args.restart),
        yes=bool(args.yes),
    ):
        print("Aborted.")
        return 1

    backup_path: Path | None = None
    if diff.has_changes or args.force:
        backup_path = _backup_and_deploy_integration(
            spec,
            transport,
            payload,
            remote,
            effective_action=effective_action,
            no_backup=bool(args.no_backup),
        )

    try:
        _deploy_blueprints_if_needed(
            spec,
            transport,
            payload,
            bp_remote,
            bp_diff,
            force=bool(args.force),
            no_backup=bool(args.no_backup),
        )

        if not args.restart:
            print(
                "NOTE: Restart Home Assistant Core for changes to take effect "
                "(or re-run with --apply --force --restart)."
            )
            return 0
        timeout_seconds = (
            DEFAULT_RESTART_TIMEOUT_SECONDS if args.timeout is None else float(args.timeout)
        )
        rc = perform_restart_and_verify(
            spec,
            api,
            transport,
            was_installed=remote.installed,
            timeout_seconds=timeout_seconds,
            secrets=secret_values,
        )
    except DeployRuntimeError:
        _print_backup_recovery_hint(backup_path, spec.repo_root)
        raise
    if rc != 0:
        _print_backup_recovery_hint(backup_path, spec.repo_root)
    return rc


def _load_offline_env_values(spec: DeploySpec, args: argparse.Namespace) -> dict[str, str] | None:
    needs_github = args.release is not None and (args.release_source or "github") == "github"
    if args.env_file is None and not needs_github:
        return None
    env_path = args.env_file if args.env_file is not None else (spec.repo_root / ".env")
    return load_env_values(env_path, explicit_env_file=args.env_file is not None)


def _run_offline_dry_run(
    spec: DeploySpec,
    args: argparse.Namespace,
    *,
    env_values: Mapping[str, str] | None,
) -> int:
    with tempfile.TemporaryDirectory(prefix="ha-deploy-src-") as tmp_name:
        payload = _prepare_source_payload(spec, args, Path(tmp_name), env_values=env_values)
        archive_bytes = build_clean_tar_gz(payload.root_dir, payload.files)
        bp_note = ""
        if payload.blueprints_dir is not None:
            build_clean_tar_gz(payload.blueprints_dir, payload.blueprint_files)
            bp_note = f" + {len(payload.blueprint_files)} blueprint(s)"
        print(
            f"Offline dry run OK: {spec.display_name} ({spec.domain}) "
            f"v{_sanitize_single_line(payload.version)} "
            f"from {_sanitize_single_line(payload.source_label)} — "
            f"{len(payload.files)} files{bp_note} "
            f"({len(archive_bytes) // 1024} KiB compressed)."
        )
        return 0


def main(spec: DeploySpec, argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for deploying ``spec`` to a Home Assistant instance."""
    env_values: dict[str, str] | None = None
    cfg: DeployConfig | None = None
    try:
        if isinstance(argv, str):
            raise DeployConfigError(
                "CLI argv must be a sequence of argument strings, not a single string."
            )
        args = _build_parser(spec).parse_args(argv)
        _validate_args(spec, args)
        if args.offline:
            env_values = _load_offline_env_values(spec, args)
            return _run_offline_dry_run(spec, args, env_values=env_values)
        env_path = args.env_file if args.env_file is not None else (spec.repo_root / ".env")
        env_values = load_env_values(env_path, explicit_env_file=args.env_file is not None)
        cfg = build_deploy_config(
            env_values,
            transport_override=args.transport,
            config_dir_override=args.config_dir,
            disable_api=bool(args.no_api),
        )
        secret_values = _collect_secrets(env_values, cfg)
        with tempfile.TemporaryDirectory(prefix="ha-deploy-src-") as tmp_name:
            payload = _prepare_source_payload(spec, args, Path(tmp_name), env_values=env_values)
            return _execute_deploy(spec, args, payload, cfg, secret_values=secret_values)
    except KeyboardInterrupt:
        print("\nAborted.", file=sys.stderr)
        return 130
    except DeployConfigError as err:
        detail = (
            _sanitize_multiline(str(err), secret_values=_collect_secrets(env_values, cfg))
            or type(err).__name__
        )
        print(f"CONFIG ERROR: {detail}", file=sys.stderr)
        return 2
    except DeployRuntimeError as err:
        detail = (
            _sanitize_multiline(str(err), secret_values=_collect_secrets(env_values, cfg))
            or type(err).__name__
        )
        print(f"ERROR: {detail}", file=sys.stderr)
        return 1
