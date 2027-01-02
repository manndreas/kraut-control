"""Home Assistant demo staging, REST/WS seeding, store patching, and Recorder history."""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import json
import math
import os
import re
import shutil
import socket
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from typing import Final, TextIO, TypedDict
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import aiohttp

from tools._atomic_io import write_text_atomic
from tools._screenshots.fixtures import (
    FixturePreset,
    GrowboxFixtureSpec,
    PostSetupAction,
    _thaw_value,
    get_fixture_preset,
)
from tools._screenshots.imaging import (
    REPO_ROOT,
    _copy_file_atomically,
    _ensure_existing_directory,
    _ensure_existing_regular_file,
    _ensure_regular_or_missing,
    _remove_path_safely,
)

__all__ = (
    "BASE_URL",
    "CLIENT_ID",
    "DEMO_AI_TASK_FIXTURE_DIR",
    "DEMO_CONFIG_DIR",
    "DEMO_FIXED_NOW",
    "DEMO_FIXED_NOW_UTC",
    "DEMO_TIMEZONE",
    "FAST_RELOAD_AFTER_UPDATE_DELAY",
    "HA_PORT",
    "REPO_ROOT",
    "_MAX_ERROR_SNIPPET_CHARS",
    "_MAX_HTTP_RESPONSE_BYTES",
    "_MAX_LOG_TAIL_BYTES",
    "_MAX_WS_MESSAGE_BYTES",
    "_SEEDED_JOURNAL_SPECS",
    "_WS_COMMAND_TIMEOUT_S",
    "_CurveFn",
    "_DemoClient",
    "_JournalEntrySpec",
    "_JsonObject",
    "_JsonPayload",
    "_TokenBundle",
    "_apply_post_setup_actions",
    "_as_json_object",
    "_as_json_object_list",
    "_build_demo_automations",
    "_build_journal_entry_payloads",
    "_build_recorder_curves",
    "_build_recorder_curves_for_preset",
    "_build_tent_1_phase_schedule",
    "_cleanup_demo_dir",
    "_complete_onboarding",
    "_create_demo_ai_task",
    "_create_demo_automations",
    "_create_demo_camera",
    "_create_growbox_from_spec",
    "_create_tent_1_entry",
    "_create_tent_2_entry",
    "_ensure_dict_section",
    "_ensure_grow_room_area_and_device_map",
    "_fast_ha_reload_delay",
    "_load_store_document",
    "_make_diurnal_curve",
    "_open_log_file_safely",
    "_optional_finite_float",
    "_parse_bounding_box",
    "_patch_drying_tent_store",
    "_patch_entry_store",
    "_patch_tent_1_store",
    "_prepare_demo_dir",
    "_read_log_tail",
    "_recorder_entities_ready",
    "_redact_secrets",
    "_remaining_poll_sleep",
    "_require_str",
    "_required_recorder_entities_for_preset",
    "_run_bounded_irrigation_pulse",
    "_run_demo_hass",
    "_run_overlapped_demo_setup",
    "_run_tending_buttons",
    "_seed_curve_entity_history",
    "_seed_demo_journal_and_metadata",
    "_seed_drying_tent_state",
    "_seed_fixture_entries",
    "_seed_logbook_chain",
    "_seed_multi_phase_run_history",
    "_seed_recorder_history",
    "_seed_snapshot_journal_entries",
    "_stage_demo_config_dir",
    "_store_path_for_entry",
    "_submit_flow",
    "_terminate_process",
    "_validate_api_path",
    "_validate_base_url",
    "_validate_entry_id",
    "_wait_for_entities",
    "_wait_for_ha",
    "_wait_for_populated_states",
    "_wait_for_recorder_ready",
    "_wait_for_store_file",
    "_wait_for_store_file_sync",
    "_ws_url_for",
    "find_available_port",
    "staged_demo_config_dir",
)

DEMO_CONFIG_DIR: Path = REPO_ROOT / "tools" / "demo_config"
DEMO_AI_TASK_FIXTURE_DIR: Path = DEMO_CONFIG_DIR / "fixtures" / "demo_ai_task"
HA_PORT: Final = 18123
BASE_URL: str = f"http://127.0.0.1:{HA_PORT}"
CLIENT_ID: str = f"{BASE_URL}/"

# Fixed daytime anchor inside Flower Tent 1's 06:00-18:00 window (10:00 CET = 09:00 UTC)
# so light-cycle markers, 24h climate charts, journal dates, and activity logs stay
# deterministic across runs, dates, and developer timezones.
DEMO_TIMEZONE: Final[str] = "Europe/Berlin"
DEMO_FIXED_NOW: Final[datetime] = datetime(2026, 12, 19, 10, 0, 0, tzinfo=ZoneInfo(DEMO_TIMEZONE))
DEMO_FIXED_NOW_UTC: Final[datetime] = DEMO_FIXED_NOW.astimezone(UTC)

# Shortened HA debounced reload delay during demo seeding to avoid 30s mid-capture stalls.
FAST_RELOAD_AFTER_UPDATE_DELAY: Final[float] = 0.2

_LOOPBACK_HOSTS: Final[frozenset[str]] = frozenset({"127.0.0.1", "::1", "localhost"})
_MAX_HTTP_RESPONSE_BYTES: Final[int] = 4 * 1024 * 1024
_MAX_WS_MESSAGE_BYTES: Final[int] = 4 * 1024 * 1024
_MAX_ERROR_SNIPPET_CHARS: Final[int] = 400
_MAX_LOG_TAIL_BYTES: Final[int] = 64 * 1024
_WS_COMMAND_TIMEOUT_S: Final[float] = 30.0
_FILE_MODE_PRIVATE: Final[int] = 0o600

_BEARER_SECRET_RE: Final[re.Pattern[str]] = re.compile(r"(?i)\bBearer\s+[^\s\"'`,;)}\]]+")
_KV_SECRET_RE: Final[re.Pattern[str]] = re.compile(
    r"""(?i)(["']?(?<![A-Za-z0-9_])(?:access_token|refresh_token|auth_code|password|client_secret|api_key|token|secret)["']?\s*[:=]\s*["']?)([^"'\s,}\]]+)(["']?)"""
)
_ENTRY_ID_RE: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z0-9._-]+$")
_LOOPBACK_SERVER_HOST_RE: Final[re.Pattern[str]] = re.compile(
    r"(?m)^\s*server_host\s*:\s*['\"]?(?:127\.0\.0\.1|::1|localhost)['\"]?\s*(?:#.*)?$"
)
_SERVER_PORT_RE: Final[re.Pattern[str]] = re.compile(r"(?m)^(\s*server_port\s*:\s*)\d+(.*)$")


def find_available_port(host: str, preferred: int, *, max_probes: int = 50) -> int:
    """Return ``preferred`` if free on ``host``, otherwise the next available TCP port."""
    if preferred <= 0 or preferred > 65535:
        raise ValueError(f"Preferred port must be in 1..65535, got {preferred}")
    upper = min(65535, preferred + max(1, max_probes) - 1)
    for port in range(preferred, upper + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind((host, port))
            except OSError:
                continue
            return port
    raise OSError(f"No free TCP port found on {host} in range {preferred}..{upper}")


type _JsonObject = dict[str, object]
type _JsonPayload = Mapping[str, object]
type _CurveFn = Callable[[int], float]


class _TokenBundle(TypedDict):
    """OAuth tokens returned by Home Assistant onboarding."""

    access_token: str
    refresh_token: str


def _validate_base_url(base_url: str) -> str:
    """Validate that ``base_url`` targets an HTTP(S) loopback host with no credentials or path."""
    if any(ch in base_url for ch in ("\r", "\n", "\x00")):
        raise ValueError(f"Base URL contains disallowed control characters: {base_url!r}")
    parts = urlsplit(base_url)
    if parts.scheme not in {"http", "https"}:
        raise ValueError(f"Unsupported base URL scheme: {base_url!r}")
    if parts.username is not None or parts.password is not None:
        raise ValueError("Base URL must not embed credentials")
    if parts.query or parts.fragment or parts.path not in {"", "/"}:
        raise ValueError(f"Base URL must not include path, query, or fragment: {base_url!r}")
    host = (parts.hostname or "").lower()
    if host not in _LOOPBACK_HOSTS:
        raise ValueError(f"Refusing non-loopback demo host {host!r}; expected loopback address")
    # Accessing parts.port validates the numeric range 0..65535 when a port is specified.
    port = parts.port
    if port is not None and port <= 0:
        raise ValueError(f"Invalid port in base URL: {base_url!r}")
    return base_url.rstrip("/")


def _ws_url_for(base_url: str) -> str:
    """Derive the authenticated Home Assistant WebSocket URL from a validated base URL."""
    normalized = _validate_base_url(base_url)
    ws_scheme = "wss://" if normalized.startswith("https://") else "ws://"
    rest = normalized.split("://", 1)[1]
    return f"{ws_scheme}{rest}/api/websocket"


def _validate_api_path(path: str) -> str:
    """Validate that an API or SPA route path is relative to the local HA origin."""
    if not path.startswith("/") or path.startswith("//"):
        raise ValueError(f"Expected root-relative path, got: {path!r}")
    if any(ch in path for ch in ("\r", "\n", "\x00")) or any(ch.isspace() for ch in path):
        raise ValueError(f"Path contains disallowed control or whitespace characters: {path!r}")
    return path


def _validate_entry_id(entry_id: str) -> str:
    """Validate that a Home Assistant config entry ID is safe as a single filename segment."""
    if not entry_id or entry_id in {".", ".."} or not _ENTRY_ID_RE.fullmatch(entry_id):
        raise ValueError(f"Unsafe config entry ID: {entry_id!r}")
    return entry_id


def _redact_secrets(text: str, secrets: Sequence[str] = ()) -> str:
    """Scrub known secret tokens and common credential patterns from error or log snippets."""
    redacted = text
    for secret in secrets:
        if secret:
            redacted = redacted.replace(secret, "[REDACTED]")
    redacted = _BEARER_SECRET_RE.sub("Bearer [REDACTED]", redacted)
    return _KV_SECRET_RE.sub(r"\1[REDACTED]\3", redacted)


def _as_json_object(value: object, *, context: str) -> _JsonObject:
    """Narrow an arbitrary decoded JSON value to a string-keyed dictionary."""
    if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
        raise RuntimeError(f"Expected JSON object from {context}")
    return {str(k): v for k, v in value.items()}


def _as_json_object_list(value: object, *, context: str) -> list[_JsonObject]:
    """Narrow an arbitrary decoded JSON value to a list of string-keyed dictionaries."""
    if not isinstance(value, list):
        raise RuntimeError(f"Expected JSON list from {context}")
    return [_as_json_object(item, context=f"{context}[{idx}]") for idx, item in enumerate(value)]


def _require_str(mapping: Mapping[str, object], key: str, *, context: str) -> str:
    """Extract a required non-empty string field from a JSON object."""
    value = mapping.get(key)
    if not isinstance(value, str) or not value:
        raise RuntimeError(f"Missing required string field {key!r} in {context}")
    return value


def _optional_finite_float(value: object) -> float | None:
    """Return a finite float for numeric (non-bool) values, otherwise ``None``."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    result = float(value)
    return result if math.isfinite(result) else None


def _parse_bounding_box(value: object, *, context: str) -> dict[str, float]:
    """Validate a DOM bounding box payload returned by Playwright ``evaluate``."""
    obj = _as_json_object(value, context=context)
    parsed: dict[str, float] = {}
    for key in ("x", "y", "width", "height"):
        num = _optional_finite_float(obj.get(key))
        if num is None:
            raise RuntimeError(f"Invalid bounding box field {key!r} in {context}")
        parsed[key] = num
    return parsed


def _remaining_poll_sleep(deadline: float, interval_s: float) -> float:
    """Return a non-negative sleep duration bounded by the remaining monotonic deadline."""
    return min(interval_s, max(0.0, deadline - time.monotonic()))


@dataclass(slots=True)
class _DemoClient:
    """Persistent keep-alive HTTP and WebSocket client for the local demo HA instance."""

    session: aiohttp.ClientSession
    base_url: str = field(default_factory=lambda: BASE_URL)
    token: str | None = field(default=None, repr=False)
    max_response_bytes: int = _MAX_HTTP_RESPONSE_BYTES
    ws_timeout_s: float = _WS_COMMAND_TIMEOUT_S
    _ws: aiohttp.ClientWebSocketResponse | None = field(default=None, init=False, repr=False)
    _ws_id: int = field(default=0, init=False)
    _ws_lock: asyncio.Lock = field(default_factory=asyncio.Lock, init=False, repr=False)
    _secrets: list[str] = field(default_factory=list, init=False, repr=False)

    def __post_init__(self) -> None:
        self.base_url = _validate_base_url(self.base_url)
        if self.max_response_bytes <= 0:
            raise ValueError("max_response_bytes must be > 0")
        if self.ws_timeout_s <= 0:
            raise ValueError("ws_timeout_s must be > 0")
        if self.token:
            self.register_secret(self.token)

    def register_secret(self, secret: str | None) -> None:
        """Track a secret value so error snippets never leak it."""
        if secret and secret not in self._secrets:
            self._secrets.append(secret)

    def _known_secrets(self) -> tuple[str, ...]:
        secrets = list(self._secrets)
        if self.token and self.token not in secrets:
            secrets.append(self.token)
        return tuple(secrets)

    def _redact(self, text: str) -> str:
        return _redact_secrets(text, self._known_secrets())

    def _auth_headers(self, token: str | None) -> dict[str, str]:
        auth_token = token if token is not None else self.token
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if auth_token:
            self.register_secret(auth_token)
            headers["Authorization"] = f"Bearer {auth_token}"
        return headers

    async def _read_bounded_text(
        self, resp: aiohttp.ClientResponse, *, method: str, path: str
    ) -> str:
        chunks: list[bytes] = []
        total = 0
        limit = self.max_response_bytes + 1
        while total < limit:
            chunk = await resp.content.read(limit - total)
            if not chunk:
                break
            total += len(chunk)
            chunks.append(chunk)
        if total > self.max_response_bytes:
            raise RuntimeError(
                f"HTTP response on {method} {path} exceeded {self.max_response_bytes} bytes"
            )
        body = b"".join(chunks).decode("utf-8", errors="replace")
        if resp.status >= 400:
            snippet = self._redact(body[:_MAX_ERROR_SNIPPET_CHARS])
            raise RuntimeError(f"HTTP {resp.status} on {method} {path}: {snippet}")
        return body

    async def _close_ws(self, ws: aiohttp.ClientWebSocketResponse | None) -> None:
        if ws is not None and not ws.closed:
            await ws.close()

    async def close(self) -> None:
        ws = self._ws
        self._ws = None
        await self._close_ws(ws)

    async def http_json(
        self,
        method: str,
        path: str,
        payload: _JsonPayload | None = None,
        *,
        token: str | None = None,
    ) -> object:
        safe_path = _validate_api_path(path)
        headers = self._auth_headers(token)
        async with self.session.request(
            method,
            f"{self.base_url}{safe_path}",
            json=payload,
            headers=headers,
        ) as resp:
            body = await self._read_bounded_text(resp, method=method, path=safe_path)
            return json.loads(body) if body else {}

    async def http_json_object(
        self,
        method: str,
        path: str,
        payload: _JsonPayload | None = None,
        *,
        token: str | None = None,
    ) -> _JsonObject:
        raw = await self.http_json(method, path, payload, token=token)
        return _as_json_object(raw, context=f"{method} {path}")

    async def http_json_list(
        self,
        method: str,
        path: str,
        payload: _JsonPayload | None = None,
        *,
        token: str | None = None,
    ) -> list[_JsonObject]:
        raw = await self.http_json(method, path, payload, token=token)
        return _as_json_object_list(raw, context=f"{method} {path}")

    async def post_form(self, path: str, form: Mapping[str, str]) -> _JsonObject:
        safe_path = _validate_api_path(path)
        async with self.session.post(f"{self.base_url}{safe_path}", data=dict(form)) as resp:
            body = await self._read_bounded_text(resp, method="POST", path=safe_path)
            parsed: object = json.loads(body) if body else {}
            return _as_json_object(parsed, context=f"POST {safe_path}")

    async def post_template(self, template: str) -> str:
        headers = self._auth_headers(self.token)
        async with self.session.post(
            f"{self.base_url}/api/template",
            json={"template": template},
            headers=headers,
        ) as resp:
            body = await self._read_bounded_text(resp, method="POST", path="/api/template")
            return body.strip()

    async def _ensure_ws_connected(self) -> aiohttp.ClientWebSocketResponse:
        if self._ws is not None and not self._ws.closed:
            return self._ws
        if not self.token:
            raise RuntimeError("WS command requires an authenticated access token")
        self.register_secret(self.token)
        ws_url = _ws_url_for(self.base_url)
        ws = await self.session.ws_connect(ws_url, max_msg_size=_MAX_WS_MESSAGE_BYTES)
        try:
            hello = _as_json_object(await ws.receive_json(), context="WS hello")
            if hello.get("type") != "auth_required":
                raise RuntimeError(f"Unexpected WS hello type: {hello.get('type')!r}")
            await ws.send_json({"type": "auth", "access_token": self.token})
            auth_res = _as_json_object(await ws.receive_json(), context="WS auth response")
            if auth_res.get("type") != "auth_ok":
                reason = self._redact(str(auth_res.get("message") or auth_res.get("type") or ""))
                raise RuntimeError(f"WS auth failed: {reason}")
        except BaseException:
            await self._close_ws(ws)
            raise
        self._ws = ws
        self._ws_id = 0
        return ws

    async def ws_command(
        self, payload: _JsonPayload, *, timeout_s: float | None = None
    ) -> _JsonObject:
        """Send an authenticated WebSocket command over a reused connection with a timeout."""
        effective_timeout = self.ws_timeout_s if timeout_s is None else timeout_s
        if effective_timeout <= 0:
            raise ValueError("timeout_s must be > 0")
        async with self._ws_lock:
            async with asyncio.timeout(effective_timeout):
                ws = await self._ensure_ws_connected()
                self._ws_id += 1
                msg_id = self._ws_id
                try:
                    await ws.send_json({"id": msg_id, **payload})
                    while True:
                        msg = _as_json_object(await ws.receive_json(), context="WS message")
                        if msg.get("id") == msg_id:
                            break
                except BaseException:
                    # Reset broken or timed-out socket so subsequent calls reconnect cleanly.
                    self._ws = None
                    await self._close_ws(ws)
                    raise
                if not msg.get("success"):
                    err_detail = self._redact(str(msg.get("error") or "unknown error"))
                    raise RuntimeError(
                        f"WS command {payload.get('type')!r} failed: "
                        f"{err_detail[:_MAX_ERROR_SNIPPET_CHARS]}"
                    )
                return msg


def _resolve_demo_dir(demo_dir: Path | None) -> Path:
    return DEMO_CONFIG_DIR if demo_dir is None else demo_dir


def _cleanup_demo_dir(target_dir: Path | None = None) -> None:
    """Remove generated HA runtime artifacts while preserving tracked demo_config files."""
    demo_dir = _resolve_demo_dir(target_dir)
    for name in (
        ".cache",
        ".storage",
        ".HA_VERSION",
        ".ha_run.lock",
        "blueprints",
        "deps",
        "tts",
        "www",
        ".cloud",
        "kraut_control_exports",
        "automations.yaml",
        "capture-hass.log",
    ):
        _remove_path_safely(demo_dir / name)
    for pattern in ("home-assistant_v2.db*", "home-assistant.log*"):
        for f in demo_dir.glob(pattern):
            _remove_path_safely(f)
    cc_dir = demo_dir / "custom_components"
    try:
        cc_stat = cc_dir.lstat()
    except FileNotFoundError:
        return
    if stat.S_ISLNK(cc_stat.st_mode):
        cc_dir.unlink(missing_ok=True)
        return
    if stat.S_ISDIR(cc_stat.st_mode):
        _remove_path_safely(cc_dir / "demo_ai_task")
        _remove_path_safely(cc_dir / "kraut_control")
        if not any(cc_dir.iterdir()):
            cc_dir.rmdir()


def _install_demo_custom_components(cc_dir: Path, ai_fixture_dir: Path) -> None:
    """Populate ``cc_dir`` with live ``kraut_control`` link and copied ``demo_ai_task`` fixture."""
    cc_dir.mkdir(exist_ok=True)
    _ensure_existing_directory(cc_dir)
    src_component = REPO_ROOT / "custom_components" / "kraut_control"
    dst_component = cc_dir / "kraut_control"
    try:
        dst_component.symlink_to(src_component, target_is_directory=True)
    except OSError:
        shutil.copytree(
            src_component,
            dst_component,
            symlinks=False,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
            dirs_exist_ok=True,
        )
    shutil.copytree(
        ai_fixture_dir,
        cc_dir / "demo_ai_task",
        symlinks=False,
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        dirs_exist_ok=True,
    )


def _stage_demo_config_dir(
    staging_dir: Path,
    *,
    source_dir: Path | None = None,
    ai_fixture_dir: Path | None = None,
    ha_port: int | None = None,
) -> Path:
    """Populate an isolated temporary HA config dir from tracked ``tools/demo_config/`` assets.

    Copying tracked config and demo JPEG assets into an ephemeral temp directory ensures
    Home Assistant runtime state (``.storage/``, SQLite DB, logs, exports) never pollutes
    ``tools/demo_config/``.
    """
    src_dir = DEMO_CONFIG_DIR if source_dir is None else source_dir
    fixture_dir = (
        src_dir / "fixtures" / "demo_ai_task"
        if ai_fixture_dir is None and source_dir is not None
        else (DEMO_AI_TASK_FIXTURE_DIR if ai_fixture_dir is None else ai_fixture_dir)
    )
    _ensure_existing_directory(src_dir)
    _ensure_existing_directory(fixture_dir)
    _ensure_existing_directory(staging_dir)

    cfg_src = src_dir / "configuration.yaml"
    _ensure_existing_regular_file(cfg_src)
    cfg_text = cfg_src.read_text(encoding="utf-8")
    if not _LOOPBACK_SERVER_HOST_RE.search(cfg_text):
        raise ValueError(
            f"Demo configuration {cfg_src} must explicitly bind http.server_host to loopback"
        )
    if ha_port is not None:
        cfg_text, replaced = _SERVER_PORT_RE.subn(rf"\g<1>{ha_port}\g<2>", cfg_text, count=1)
        if replaced == 0:
            raise ValueError(f"Demo configuration {cfg_src} must declare http.server_port")
    write_text_atomic(staging_dir / "configuration.yaml", cfg_text)

    for img_path in sorted(src_dir.glob("hops_tent*.jpg")):
        try:
            _ensure_existing_regular_file(img_path)
        except OSError, ValueError:
            continue
        _copy_file_atomically(img_path, staging_dir / img_path.name)

    write_text_atomic(staging_dir / "automations.yaml", "[]\n")
    _install_demo_custom_components(staging_dir / "custom_components", fixture_dir)
    return staging_dir


@contextlib.contextmanager
def staged_demo_config_dir(
    *,
    source_dir: Path | None = None,
    ai_fixture_dir: Path | None = None,
    ha_port: int | None = None,
) -> Iterator[Path]:
    """Create and clean up an isolated temporary Home Assistant config directory."""
    with tempfile.TemporaryDirectory(prefix="kraut-demo-config-") as tmp_dir_str:
        yield _stage_demo_config_dir(
            Path(tmp_dir_str),
            source_dir=source_dir,
            ai_fixture_dir=ai_fixture_dir,
            ha_port=ha_port,
        )


def _prepare_demo_dir(target_dir: Path | None = None, *, ha_port: int | None = None) -> Path:
    """Prepare either an isolated staging directory or the legacy demo config directory."""
    if target_dir is not None:
        return _stage_demo_config_dir(target_dir, ha_port=ha_port)
    _ensure_existing_directory(DEMO_CONFIG_DIR)
    _ensure_existing_directory(DEMO_AI_TASK_FIXTURE_DIR)
    _cleanup_demo_dir(DEMO_CONFIG_DIR)
    write_text_atomic(DEMO_CONFIG_DIR / "automations.yaml", "[]\n")
    _install_demo_custom_components(
        DEMO_CONFIG_DIR / "custom_components",
        DEMO_AI_TASK_FIXTURE_DIR,
    )
    return DEMO_CONFIG_DIR


@contextlib.contextmanager
def _fast_ha_reload_delay(
    ha_config_entries: object,
    delay_s: float = FAST_RELOAD_AFTER_UPDATE_DELAY,
) -> Iterator[None]:
    """Temporarily shorten HA's debounced config-entry reload delay and restore on exit."""
    if ha_config_entries is None or not hasattr(ha_config_entries, "RELOAD_AFTER_UPDATE_DELAY"):
        yield
        return
    original = getattr(ha_config_entries, "RELOAD_AFTER_UPDATE_DELAY")
    setattr(ha_config_entries, "RELOAD_AFTER_UPDATE_DELAY", delay_s)
    try:
        yield
    finally:
        setattr(ha_config_entries, "RELOAD_AFTER_UPDATE_DELAY", original)


async def _wait_for_ha(
    client: _DemoClient,
    timeout_s: float = 90.0,
    *,
    poll_interval_s: float = 0.15,
    check_process: Callable[[], int | None] | None = None,
) -> None:
    deadline = time.monotonic() + timeout_s
    while True:
        if check_process is not None:
            exit_code = check_process()
            if exit_code is not None:
                raise RuntimeError(
                    f"Home Assistant demo process exited early with code {exit_code}"
                )
        try:
            await client.http_json("GET", "/api/onboarding", token="")
            return
        except aiohttp.ClientConnectorError as err:
            if isinstance(err.os_error, PermissionError):
                raise err.os_error from err
        except PermissionError:
            raise
        except OSError, aiohttp.ClientError, json.JSONDecodeError, ValueError, RuntimeError:
            pass
        if time.monotonic() >= deadline:
            raise TimeoutError("Home Assistant did not become ready in time")
        await asyncio.sleep(_remaining_poll_sleep(deadline, poll_interval_s))


async def _complete_onboarding(client: _DemoClient) -> _TokenBundle:
    client_id = f"{client.base_url}/"
    user_resp = await client.http_json_object(
        "POST",
        "/api/onboarding/users",
        {
            "client_id": client_id,
            "name": "KrautControl Demo",
            "username": "demo",
            "password": "demo-password-123",
            "language": "en",
        },
        token="",
    )
    auth_code = _require_str(user_resp, "auth_code", context="onboarding user creation")
    client.register_secret(auth_code)
    raw_tokens = await client.post_form(
        "/auth/token",
        {
            "grant_type": "authorization_code",
            "code": auth_code,
            "client_id": client_id,
        },
    )
    access_token = _require_str(raw_tokens, "access_token", context="OAuth token exchange")
    refresh_token = _require_str(raw_tokens, "refresh_token", context="OAuth token exchange")
    client.token = access_token
    client.register_secret(access_token)
    client.register_secret(refresh_token)
    await client.http_json("POST", "/api/onboarding/core_config", {})
    await client.http_json("POST", "/api/onboarding/analytics", {})
    await client.http_json(
        "POST",
        "/api/onboarding/integration",
        {"client_id": client_id, "redirect_uri": client_id},
    )
    # Promote migrated YAML http.server_port from pending -> stable so HA's
    # <dialog-http-pending-config> confirmation overlay never intercepts Playwright clicks.
    try:
        await client.ws_command({"type": "http/config/promote"})
    except RuntimeError:
        pass
    return _TokenBundle(access_token=access_token, refresh_token=refresh_token)


async def _wait_for_entities(
    client: _DemoClient,
    entity_ids: Sequence[str],
    timeout_s: float = 30.0,
    *,
    poll_interval_s: float = 0.15,
) -> None:
    deadline = time.monotonic() + timeout_s
    while True:
        states = await client.http_json_list("GET", "/api/states")
        present = {eid for s in states if isinstance((eid := s.get("entity_id")), str)}
        missing = [eid for eid in entity_ids if eid not in present]
        if not missing:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Missing expected demo entities: {missing}")
        await asyncio.sleep(_remaining_poll_sleep(deadline, poll_interval_s))


async def _wait_for_populated_states(
    client: _DemoClient,
    entity_ids: Sequence[str],
    timeout_s: float = 30.0,
    *,
    poll_interval_s: float = 0.15,
) -> None:
    deadline = time.monotonic() + timeout_s
    while True:
        raw_states = await client.http_json_list("GET", "/api/states")
        states = {
            eid: s.get("state") for s in raw_states if isinstance((eid := s.get("entity_id")), str)
        }
        unpopulated = {
            eid: states.get(eid)
            for eid in entity_ids
            if states.get(eid) in (None, "unknown", "unavailable")
        }
        if not unpopulated:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Timed out waiting for populated states: {unpopulated}")
        await asyncio.sleep(_remaining_poll_sleep(deadline, poll_interval_s))


def _make_diurnal_curve(
    steps: int,
    *,
    base: float,
    diurnal_amp: float = 0.0,
    ripple_amp: float = 0.0,
    ripple_half_cycles: float = 0.0,
    digits: int = 2,
) -> _CurveFn:
    """Build a deterministic 24h diurnal + ripple curve ending smoothly at ``i == steps - 1``."""
    denom = steps - 1

    def _curve(i: int) -> float:
        rem = 1.0 - i / denom
        diurnal = diurnal_amp * math.cos(rem * 2.0 * math.pi) if diurnal_amp else 0.0
        ripple = ripple_amp * math.sin(rem * ripple_half_cycles * math.pi) if ripple_amp else 0.0
        return round(base + diurnal + ripple, digits)

    return _curve


def _build_recorder_curves(steps: int) -> dict[str, _CurveFn]:
    """Return deterministic 24h sensor curve functions converging to live demo states."""
    if steps < 2:
        raise ValueError(f"steps must be >= 2, got {steps}")

    temp_curve = _make_diurnal_curve(
        steps, base=20.9, diurnal_amp=1.7, ripple_amp=-0.14, ripple_half_cycles=10.0, digits=2
    )
    rh_curve = _make_diurnal_curve(
        steps, base=48.6, diurnal_amp=-1.6, ripple_amp=0.45, ripple_half_cycles=8.0, digits=1
    )
    vpd_curve = _make_diurnal_curve(
        steps, base=1.20, diurnal_amp=0.15, ripple_amp=-0.02, ripple_half_cycles=12.0, digits=2
    )
    dry_temp_curve = _make_diurnal_curve(
        steps, base=19.2, ripple_amp=-0.25, ripple_half_cycles=6.0, digits=2
    )
    dry_rh_curve = _make_diurnal_curve(
        steps, base=59.5, ripple_amp=0.5, ripple_half_cycles=6.0, digits=1
    )
    dry_vpd_curve = _make_diurnal_curve(
        steps, base=0.90, ripple_amp=-0.02, ripple_half_cycles=6.0, digits=2
    )
    room_temp_curve = _make_diurnal_curve(
        steps, base=20.1, diurnal_amp=0.7, ripple_amp=-0.1, ripple_half_cycles=8.0, digits=2
    )
    room_rh_curve = _make_diurnal_curve(
        steps, base=48.7, diurnal_amp=-2.2, ripple_amp=0.4, ripple_half_cycles=6.0, digits=1
    )
    room_vpd_curve = _make_diurnal_curve(
        steps, base=1.22, diurnal_amp=0.09, ripple_amp=-0.02, ripple_half_cycles=6.0, digits=2
    )

    return {
        "sensor.flower_tent_1_canopy_temperature": temp_curve,
        "sensor.flower_tent_1_canopy_humidity": rh_curve,
        "sensor.flower_tent_1_leaf_vpd": vpd_curve,
        "sensor.tent_1_temperature": lambda i: round(temp_curve(i) + 0.4, 2),
        "sensor.tent_1_humidity": lambda i: round(rh_curve(i) - 0.8, 1),
        "sensor.tent_1_lower_temperature": lambda i: round(temp_curve(i) - 1.2, 2),
        "sensor.tent_1_lower_humidity": lambda i: round(rh_curve(i) + 2.2, 1),
        "sensor.drying_tent_60_60_canopy_temperature": dry_temp_curve,
        "sensor.drying_tent_60_60_canopy_humidity": dry_rh_curve,
        "sensor.drying_tent_60_60_leaf_vpd": dry_vpd_curve,
        "sensor.lung_room_temperature": room_temp_curve,
        "sensor.lung_room_humidity": room_rh_curve,
        "sensor.grow_room_temperature": room_temp_curve,
        "sensor.grow_room_humidity": room_rh_curve,
        "sensor.grow_room_air_vpd": room_vpd_curve,
    }


def _build_recorder_curves_for_preset(
    preset: FixturePreset,
    steps: int,
) -> dict[str, _CurveFn]:
    """Build deterministic 24h Recorder curves matching the entities created for ``preset``."""
    if preset.seed_full_demo_history:
        return _build_recorder_curves(steps)
    if steps < 2:
        raise ValueError(f"steps must be >= 2, got {steps}")

    primary_slug = preset.primary_growbox.view_slug
    if preset.name == "minimal":
        t_base, rh_base, vpd_base = 23.0, 63.5, 0.96
    elif preset.name == "basic":
        t_base, rh_base, vpd_base = 23.6, 61.5, 1.04
    else:
        t_base, rh_base, vpd_base = 25.8, 60.0, 1.18

    temp_curve = _make_diurnal_curve(
        steps, base=t_base, diurnal_amp=1.4, ripple_amp=-0.12, ripple_half_cycles=8.0, digits=2
    )
    rh_curve = _make_diurnal_curve(
        steps, base=rh_base, diurnal_amp=-1.5, ripple_amp=0.4, ripple_half_cycles=8.0, digits=1
    )
    vpd_curve = _make_diurnal_curve(
        steps, base=vpd_base, diurnal_amp=0.14, ripple_amp=-0.02, ripple_half_cycles=10.0, digits=2
    )
    curves: dict[str, _CurveFn] = {
        f"sensor.{primary_slug}_canopy_temperature": temp_curve,
        f"sensor.{primary_slug}_canopy_humidity": rh_curve,
        f"sensor.{primary_slug}_leaf_vpd": vpd_curve,
        "sensor.tent_1_temperature": temp_curve,
        "sensor.tent_1_humidity": rh_curve,
    }
    if len(preset.primary_growbox.temp_sensors) > 1:
        curves["sensor.tent_1_lower_temperature"] = lambda i: round(temp_curve(i) - 1.2, 2)
    if len(preset.primary_growbox.humidity_sensors) > 1:
        curves["sensor.tent_1_lower_humidity"] = lambda i: round(rh_curve(i) + 2.4, 1)
    if (secondary := preset.secondary_growbox) is not None:
        sec_temp = _make_diurnal_curve(steps, base=20.2, ripple_amp=-0.2, ripple_half_cycles=6.0)
        sec_rh = _make_diurnal_curve(
            steps, base=58.0, ripple_amp=0.5, ripple_half_cycles=6.0, digits=1
        )
        sec_vpd = _make_diurnal_curve(steps, base=0.98, ripple_amp=-0.02, ripple_half_cycles=6.0)
        curves[f"sensor.{secondary.view_slug}_canopy_temperature"] = sec_temp
        curves[f"sensor.{secondary.view_slug}_canopy_humidity"] = sec_rh
        curves[f"sensor.{secondary.view_slug}_leaf_vpd"] = sec_vpd
    return curves


def _seed_curve_entity_history(
    conn: sqlite3.Connection,
    entity_id: str,
    fn: _CurveFn,
    *,
    now_ts: float,
    steps: int,
    step_s: int,
) -> None:
    """Replace transient rows and insert 24h synthetic samples for one numeric entity."""
    row = conn.execute(
        "SELECT metadata_id FROM states_meta WHERE entity_id = ?",
        (entity_id,),
    ).fetchone()
    if row is None:
        return
    metadata_id = row[0]
    # Keep only the newest settled live row for each seeded curve entity so
    # cold-boot transient states never create a vertical wiggle at the right edge.
    live_row = conn.execute(
        "SELECT state_id, attributes_id FROM states WHERE metadata_id = ? "
        "ORDER BY state_id DESC LIMIT 1",
        (metadata_id,),
    ).fetchone()
    latest_state_id = live_row[0] if live_row else None
    attributes_id = live_row[1] if live_row else None
    if latest_state_id is not None:
        conn.execute(
            "DELETE FROM states WHERE metadata_id = ? AND state_id != ?",
            (metadata_id, latest_state_id),
        )

    rows_to_insert: list[tuple[str, float, float, float, object, int, object]] = []
    # Anchor points across the left 24h boundary [now-24h-60s .. now-24h+6m]
    # guarantee curves start flush at x=0 even as tick=True advances 15-60s
    # and HA's in-memory RunHistory skips pre-boot include_start_time_state lookups.
    start_val = str(fn(0))
    for anchor_offset_s in (-60, 0, 10, 20, 30, 45, 60, 120, 180, 240, 300, 360):
        anchor_ts = now_ts - 86400.0 + float(anchor_offset_s)
        rows_to_insert.append(
            (start_val, anchor_ts, anchor_ts, anchor_ts, attributes_id, 0, metadata_id)
        )
    for i in range(1, steps):
        # Offset by 60s so synthetic history strictly predates the live Recorder state.
        ts = now_ts - (steps - 1 - i) * step_s - 60.0
        rows_to_insert.append((str(fn(i)), ts, ts, ts, attributes_id, 0, metadata_id))
    conn.executemany(
        "INSERT INTO states "
        "(state, last_changed_ts, last_reported_ts, last_updated_ts, "
        "attributes_id, origin_idx, metadata_id) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        rows_to_insert,
    )


def _seed_logbook_chain(
    conn: sqlite3.Connection,
    entity_id: str,
    events: Sequence[tuple[float, str]],
    *,
    now_ts: float,
) -> None:
    """Prepend a linked ``old_state_id`` history chain ahead of an entity's first live row."""
    meta_row = conn.execute(
        "SELECT metadata_id FROM states_meta WHERE entity_id = ?",
        (entity_id,),
    ).fetchone()
    if meta_row is None:
        return
    meta_id = meta_row[0]
    live_row = conn.execute(
        "SELECT state_id, attributes_id FROM states WHERE metadata_id = ? "
        "ORDER BY state_id ASC LIMIT 1",
        (meta_id,),
    ).fetchone()
    if live_row is None:
        return
    first_live_id, attr_id = live_row
    prev_id: int | None = None
    for offset_s, state_val in events:
        ts = now_ts - offset_s
        cur = conn.execute(
            "INSERT INTO states "
            "(state, last_changed_ts, last_reported_ts, last_updated_ts, "
            "old_state_id, attributes_id, origin_idx, metadata_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (state_val, ts, ts, ts, prev_id, attr_id, 0, meta_id),
        )
        prev_id = cur.lastrowid
    if prev_id is not None:
        conn.execute(
            "UPDATE states SET old_state_id = ? WHERE state_id = ?",
            (prev_id, first_live_id),
        )


def _seed_recorder_history(
    demo_dir: Path | None = None,
    *,
    preset: FixturePreset | None = None,
) -> None:
    """Insert 24h of realistic 30-min telemetry into Recorder SQLite for crisp sparklines."""
    active_dir = _resolve_demo_dir(demo_dir)
    db_path = active_dir / "home-assistant_v2.db"
    if _ensure_regular_or_missing(db_path) is None:
        return

    active_preset = preset if preset is not None else get_fixture_preset("default")
    now_ts = DEMO_FIXED_NOW_UTC.timestamp()
    steps = 49
    step_s = 1800  # 30 minutes across 48 intervals -> full 24h window
    curves = _build_recorder_curves_for_preset(active_preset, steps)

    conn = sqlite3.connect(str(db_path), timeout=15)
    try:
        for entity_id, fn in curves.items():
            _seed_curve_entity_history(
                conn, entity_id, fn, now_ts=now_ts, steps=steps, step_s=step_s
            )

        if active_preset.has_lung_room:
            # Remove cold-boot "unavailable"/"unknown" blips from Lung Room entities and seed a
            # realistic 24h sequence (night dehumidify cycle + morning window airing + vent boost)
            # so the compact Lung Room Activity card shows meaningful, authentic transitions.
            for lr_row in conn.execute(
                "SELECT metadata_id FROM states_meta "
                "WHERE entity_id LIKE '%grow_room%status%' "
                "OR entity_id IN ('binary_sensor.window', 'fan.room_ventilation', 'switch.room_dehumidifier')"
            ).fetchall():
                conn.execute(
                    "DELETE FROM states WHERE metadata_id = ? AND state IN ('unavailable', 'unknown')",
                    (lr_row[0],),
                )

            # Anchor: DEMO_FIXED_NOW is 10:00 AM CET.
            # 03:15 AM dehumidify -> 03:50 AM idle -> 07:20 AM window opened (paused) ->
            # 07:35 AM window closed (ventilation boost) -> 08:10 AM idle (passive).
            for lr_meta in conn.execute(
                "SELECT entity_id FROM states_meta WHERE entity_id LIKE '%grow_room%status%'"
            ).fetchall():
                _seed_logbook_chain(
                    conn,
                    str(lr_meta[0]),
                    (
                        (7 * 3600, "idle"),
                        (6 * 3600 + 45 * 60, "dehumidifying"),
                        (6 * 3600 + 10 * 60, "idle"),
                        (2 * 3600 + 40 * 60, "paused_window_open"),
                        (2 * 3600 + 25 * 60, "ventilation_boost"),
                        (1 * 3600 + 50 * 60, "idle"),
                    ),
                    now_ts=now_ts,
                )
            _seed_logbook_chain(
                conn,
                "switch.room_dehumidifier",
                (
                    (7 * 3600, "off"),
                    (6 * 3600 + 45 * 60, "on"),
                    (6 * 3600 + 10 * 60, "off"),
                ),
                now_ts=now_ts,
            )
            _seed_logbook_chain(
                conn,
                "binary_sensor.window",
                (
                    (3 * 3600, "off"),
                    (2 * 3600 + 40 * 60, "on"),
                    (2 * 3600 + 25 * 60, "off"),
                ),
                now_ts=now_ts,
            )
        conn.commit()
    finally:
        conn.close()


def _required_recorder_entities_for_preset(preset: FixturePreset) -> tuple[str, ...]:
    """Return Recorder entity IDs that must be flushed before history seeding runs."""
    if preset.seed_full_demo_history:
        return (
            "sensor.flower_tent_1_canopy_temperature",
            "sensor.flower_tent_1_leaf_vpd",
            "sensor.drying_tent_60_60_canopy_temperature",
            "sensor.lung_room_temperature",
            "sensor.grow_room_temperature",
            "sensor.grow_room_humidity",
            "sensor.grow_room_air_vpd",
            "binary_sensor.window",
            "switch.room_dehumidifier",
        )
    primary_slug = preset.primary_growbox.view_slug
    required = [
        f"sensor.{primary_slug}_canopy_temperature",
        f"sensor.{primary_slug}_leaf_vpd",
    ]
    if (secondary := preset.secondary_growbox) is not None:
        required.append(f"sensor.{secondary.view_slug}_canopy_temperature")
    return tuple(required)


def _recorder_entities_ready(
    demo_dir: Path | None = None,
    *,
    preset: FixturePreset | None = None,
) -> bool:
    """Return True once Recorder SQLite has committed initial rows for seeded demo entities."""
    active_dir = _resolve_demo_dir(demo_dir)
    db_path = active_dir / "home-assistant_v2.db"
    try:
        _ensure_existing_regular_file(db_path)
    except OSError, ValueError:
        return False
    active_preset = preset if preset is not None else get_fixture_preset("default")
    required = _required_recorder_entities_for_preset(active_preset)
    try:
        conn = sqlite3.connect(str(db_path), timeout=5)
        try:
            placeholders = ",".join("?" for _ in required)
            rows = conn.execute(
                f"SELECT m.entity_id FROM states_meta m "
                f"WHERE m.entity_id IN ({placeholders}) "
                f"AND EXISTS (SELECT 1 FROM states s WHERE s.metadata_id = m.metadata_id)",
                required,
            ).fetchall()
            if len(rows) < len(required):
                return False
            if not active_preset.has_lung_room:
                return True
            lr = conn.execute(
                "SELECT 1 FROM states_meta m "
                "WHERE m.entity_id LIKE '%grow_room%status%' "
                "AND EXISTS (SELECT 1 FROM states s WHERE s.metadata_id = m.metadata_id) "
                "LIMIT 1"
            ).fetchone()
            return lr is not None
        finally:
            conn.close()
    except sqlite3.Error:
        return False


async def _wait_for_recorder_ready(
    timeout_s: float = 10.0,
    *,
    poll_interval_s: float = 0.15,
    demo_dir: Path | None = None,
    preset: FixturePreset | None = None,
) -> None:
    """Poll Recorder SQLite until live entity rows are flushed instead of sleeping blindly."""
    deadline = time.monotonic() + timeout_s
    while True:
        ready = (
            await asyncio.to_thread(_recorder_entities_ready)
            if demo_dir is None and preset is None
            else await asyncio.to_thread(_recorder_entities_ready, demo_dir, preset=preset)
        )
        if ready:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError("Recorder SQLite did not flush expected demo entities in time")
        await asyncio.sleep(_remaining_poll_sleep(deadline, poll_interval_s))


async def _create_demo_camera(client: _DemoClient, *, demo_dir: Path | None = None) -> str:
    """Create a local_file camera entity backed by the hops demo image."""
    active_dir = _resolve_demo_dir(demo_dir)
    flow = await client.http_json_object(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "local_file"},
    )
    flow_id = _require_str(flow, "flow_id", context="local_file camera flow")
    await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow_id}",
        {"file_path": str(active_dir / "hops_tent.jpg")},
    )
    await _wait_for_entities(client, ["camera.hops_tent"])
    return "camera.hops_tent"


async def _create_demo_ai_task(client: _DemoClient) -> str:
    """Create the deterministic offline Demo Advisor ai_task entity."""
    await client.http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "demo_ai_task"},
    )
    await _wait_for_entities(client, ["ai_task.demo_advisor"])
    return "ai_task.demo_advisor"


def _seed_snapshot_journal_entries(
    now_utc: datetime,
    camera_entity_id: str,
    *,
    demo_dir: Path | None = None,
) -> list[_JsonObject]:
    """Create 4 progressive indoor growbox snapshot JPEGs as unified journal entries."""
    active_dir = _resolve_demo_dir(demo_dir)
    export_dir = active_dir / "kraut_control_exports"
    rel_dir = "snapshots/flower_tent_1/run-001"
    abs_dir = export_dir / rel_dir
    abs_dir.mkdir(parents=True, exist_ok=True)

    # Four distinct lifecycle frames (days 12, 34, 58, 80) + live Day 95 frame added via Journal
    # -> 5 photos spanning full growth from young plants to late-flower ripening & leaf senescence.
    specs: tuple[tuple[int, str, int, int, str, float, float, float, bool, str | None], ...] = (
        (
            12,
            "early_veg",
            2,
            83,
            "hops_tent_day12.jpg",
            25.2,
            68.0,
            0.95,
            False,
            "Young plants established in 70/30 Coco",
        ),
        (
            34,
            "late_veg",
            10,
            61,
            "hops_tent_day34.jpg",
            24.6,
            60.5,
            1.12,
            False,
            "SCROG trellis fitted — even canopy",
        ),
        (
            58,
            "early_flower",
            8,
            37,
            "hops_tent_day58.jpg",
            24.2,
            52.0,
            1.26,
            False,
            "Post-stretch bud sites forming",
        ),
        (
            80,
            "early_flower",
            30,
            15,
            "hops_tent_day80.jpg",
            23.4,
            48.5,
            1.34,
            True,
            "Heavy bract stacking across all tops",
        ),
    )

    entries: list[_JsonObject] = []
    for (
        run_day,
        phase,
        phase_day,
        days_ago,
        src_name,
        temp_c,
        rh_pct,
        vpd_kpa,
        starred,
        note,
    ) in specs:
        src_img_path = active_dir / src_name
        if not src_img_path.is_file() or src_img_path.is_symlink():
            src_img_path = active_dir / "hops_tent.jpg"
        rel_path = f"{rel_dir}/day{run_day:03d}_{phase}.jpg"
        _copy_file_atomically(src_img_path, export_dir / rel_path)
        captured_at = now_utc - timedelta(days=days_ago)
        rec: _JsonObject = {
            "entry_id": f"demo-snap-d{run_day:03d}",
            "timestamp_utc": captured_at.isoformat(),
            "run_day": run_day,
            "phase": phase,
            "phase_day": phase_day,
            "tags": ["snapshot"],
            "text": note or "",
            "canopy_temp_c": temp_c,
            "canopy_rh_pct": rh_pct,
            "leaf_vpd_kpa": vpd_kpa,
            "media": [
                {
                    "file_path": rel_path,
                    "captured_at": captured_at.isoformat(),
                    "source": "camera",
                    "slot_key": f"{captured_at.date().isoformat()}:solar_noon",
                    "camera_id": camera_entity_id,
                    "camera_label": "Canopy Cam",
                    "exclude_from_timelapse": False,
                }
            ],
        }
        if starred:
            rec["starred"] = True
        entries.append(rec)
    return entries


def _load_store_document(store_path: Path) -> tuple[_JsonObject, _JsonObject]:
    """Load and validate a regular-file HA v1.2 store document and its ``data`` section."""
    _ensure_existing_regular_file(store_path)
    raw = _as_json_object(
        json.loads(store_path.read_text(encoding="utf-8")),
        context=f"store file {store_path.name}",
    )
    data = _as_json_object(raw.get("data"), context=f"{store_path.name}.data")
    raw["data"] = data
    return raw, data


def _ensure_dict_section(parent: _JsonObject, key: str) -> _JsonObject:
    """Return a mutable nested dict section under ``parent[key]``, initializing it if absent."""
    existing = parent.get(key)
    if existing is None:
        section: _JsonObject = {}
        parent[key] = section
        return section
    section = _as_json_object(existing, context=f"store section {key!r}")
    parent[key] = section
    return section


def _build_tent_1_phase_schedule(
    now_utc: datetime,
) -> tuple[datetime, datetime, datetime, list[_JsonObject], list[_JsonObject]]:
    """Build Flower Tent 1's deterministic 95-day (Flower Day 59) phase history and markers."""
    # 10+14+12+14+35+10 = 95 days total; 14+35+10 = 59 flower days (cleanly inside 56–70 d window).
    phase_segments: tuple[tuple[str, int, float], ...] = (
        ("seedling", 10, 14.2),
        ("early_veg", 14, 29.8),
        ("late_veg", 12, 31.4),
        ("stretch", 14, 38.6),
        ("early_flower", 35, 96.2),
        ("late_flower", 10, 38.2),
    )
    completed_days = sum(days for _, days, _ in phase_segments[:-1])
    ongoing_elapsed = phase_segments[-1][1] - 1
    run_started = now_utc - timedelta(days=completed_days + ongoing_elapsed)

    cursor = run_started
    history: list[_JsonObject] = []
    phase_entries: list[_JsonObject] = []
    phase_run_day = 1
    flower_started: datetime | None = None
    phase_started = run_started
    for idx, (phase, days, phase_kwh) in enumerate(phase_segments):
        if phase == "stretch" and flower_started is None:
            flower_started = cursor
        phase_entries.append(
            {
                "entry_id": f"demo-phase-{idx + 1:02d}-{phase}",
                "timestamp_utc": cursor.isoformat(),
                "run_day": phase_run_day,
                "phase": phase,
                "phase_day": 1,
                "tags": ["phase_change"],
                "text": "",
                "canopy_temp_c": None,
                "canopy_rh_pct": None,
                "leaf_vpd_kpa": None,
            }
        )
        if idx < len(phase_segments) - 1:
            end_dt = cursor + timedelta(days=days)
            history.append(
                {
                    "phase": phase,
                    "started_at": cursor.isoformat(),
                    "ended_at": end_dt.isoformat(),
                    "duration_days": days,
                    "custom_recipe_name": None,
                    "energy_kwh": phase_kwh,
                }
            )
            cursor = end_dt
            phase_run_day += days
        else:
            phase_started = cursor
            history.append(
                {
                    "phase": phase,
                    "started_at": cursor.isoformat(),
                    "ended_at": None,
                    "duration_days": None,
                    "custom_recipe_name": None,
                }
            )
    return run_started, phase_started, (flower_started or phase_started), history, phase_entries


def _patch_tent_1_store(
    store_path: Path,
    *,
    steady_stability: float,
    camera_entity_id: str,
    demo_dir: Path | None = None,
) -> None:
    """Patch Flower Tent 1's v1.2 store file on disk while the entry is disabled."""
    raw, data = _load_store_document(store_path)
    counters = _ensure_dict_section(data, "counters")
    energy = _ensure_dict_section(counters, "energy")
    unmet = _ensure_dict_section(counters, "unmet_demand")

    now_utc = DEMO_FIXED_NOW_UTC
    run_started, phase_started, flower_started, history, phase_entries = (
        _build_tent_1_phase_schedule(now_utc)
    )

    data["active_phase"] = "late_flower"
    data["flower_started_at"] = flower_started.isoformat()
    data["completed_flower_days"] = 0
    data["current_run_phase_history"] = history
    # Align plan with Late Flower = 14 d so Day 10/14 shows healthy progress (no overdue banner).
    data["current_run_phase_plan"] = {
        "seedling": 10,
        "early_veg": 14,
        "late_veg": 12,
        "stretch": 14,
        "early_flower": 35,
        "late_flower": 14,
        "drying": 10,
    }
    existing_journal = data.get("current_run_journal")
    seeded_journal: list[_JsonObject] = []
    if isinstance(existing_journal, list):
        for item in existing_journal:
            if isinstance(item, dict):
                tags = item.get("tags")
                if not (isinstance(tags, list) and "phase_change" in tags):
                    seeded_journal.append({str(k): v for k, v in item.items()})
    seeded_journal.extend(phase_entries)
    seeded_journal.extend(
        _seed_snapshot_journal_entries(now_utc, camera_entity_id, demo_dir=demo_dir)
    )
    seeded_journal.sort(
        key=lambda item: (str(item.get("timestamp_utc") or ""), str(item.get("entry_id") or ""))
    )
    data["current_run_journal"] = seeded_journal
    data.pop("current_run_snapshots", None)

    # Canonical v1.2 PersistentCounters schema
    counters["run_started_at"] = run_started.isoformat()
    counters["phase_started_at"] = phase_started.isoformat()
    counters["carbon_filter_wear_hours"] = 1420.0
    # 4 hours into 06:00-18:00 at 900 µmol/m²/s -> 900 * 4 * 0.0036 = 12.96 mol/m²/d.
    counters["accumulated_dli_mol_m2_d"] = 12.96
    counters["stability_score_ema"] = steady_stability
    # 92.4% run average across 95 days (2280 hours).
    counters["run_stability_sum_hours"] = 210672.0
    counters["run_stability_hours"] = 2280.0

    energy["energy_kwh_current_run"] = 248.4
    energy["lifetime_energy_kwh"] = 712.8
    energy["phase_energy_kwh"] = 38.2
    energy["phase_energy_hours"] = 216.0
    energy["role_energy_kwh"] = {
        "grow_light": 176.4,
        "exhaust_fan": 34.8,
        "dehumidifier": 24.6,
        "circulation_fan": 12.6,
    }

    # Populate 168 h (> 72 h warmup) so Field Guide "My Setup" shows active telemetry analysis.
    unmet["observed_hours"] = 168.0
    unmet["unmet_dehumidify_hours"] = 2.4
    unmet["unmet_humidify_hours"] = 0.0
    unmet["unmet_heating_hours"] = 0.3
    unmet["unmet_cooling_hours"] = 0.6
    unmet["heat_humidity_conflict_hours"] = 0.8
    unmet["stratification_hours"] = 4.2

    write_text_atomic(store_path, json.dumps(raw, indent=2) + "\n")


def _store_path_for_entry(entry_id: str, *, demo_dir: Path | None = None) -> Path:
    """Resolve the HA ``.storage`` path for a validated ``kraut_control`` config entry."""
    safe_id = _validate_entry_id(entry_id)
    storage_dir = _resolve_demo_dir(demo_dir) / ".storage"
    return storage_dir / f"kraut_control.{safe_id}"


def _wait_for_store_file_sync(
    store_path: Path, timeout_s: float = 10.0, *, poll_interval_s: float = 0.1
) -> None:
    deadline = time.monotonic() + timeout_s
    while True:
        if _ensure_regular_or_missing(store_path) is not None:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Store file did not appear within {timeout_s:.1f}s: {store_path}")
        time.sleep(_remaining_poll_sleep(deadline, poll_interval_s))


async def _wait_for_store_file(
    store_path: Path, timeout_s: float = 10.0, *, poll_interval_s: float = 0.1
) -> None:
    await asyncio.to_thread(
        _wait_for_store_file_sync, store_path, timeout_s, poll_interval_s=poll_interval_s
    )


async def _patch_entry_store(
    client: _DemoClient,
    entry_id: str,
    patch_fn: Callable[[Path], None],
    *,
    demo_dir: Path | None = None,
) -> None:
    """Disable ``entry_id``, patch its v1.2 store file on disk, and re-enable it."""
    store_path = _store_path_for_entry(entry_id, demo_dir=demo_dir)
    # Disable the entry first so HA unloads & flushes cleanly before we patch storage on disk.
    await client.ws_command(
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": "user"}
    )
    await _wait_for_store_file(store_path)
    await asyncio.to_thread(patch_fn, store_path)
    await client.ws_command(
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None}
    )


async def _seed_multi_phase_run_history(
    client: _DemoClient,
    entry_id: str,
    camera_entity_id: str,
    *,
    demo_dir: Path | None = None,
) -> None:
    """Seed a cohesive 95-day (Flower Day 59) v1.2 run history, energy, telemetry & snapshots."""
    steady_stability = 95.0
    try:
        stab_state = await client.http_json_object(
            "GET",
            "/api/states/sensor.flower_tent_1_stability_score",
        )
        attrs = stab_state.get("attributes")
        instant = attrs.get("instant_score") if isinstance(attrs, dict) else None
        instant_val = _optional_finite_float(instant)
        if instant_val is not None:
            steady_stability = round(instant_val, 2)
    except RuntimeError:
        pass

    await _patch_entry_store(
        client,
        entry_id,
        partial(
            _patch_tent_1_store,
            steady_stability=steady_stability,
            camera_entity_id=camera_entity_id,
            demo_dir=demo_dir,
        ),
        demo_dir=demo_dir,
    )


def _patch_drying_tent_store(store_path: Path) -> None:
    """Patch Drying Tent 60/60's v1.2 store file on disk while the entry is disabled."""
    raw, data = _load_store_document(store_path)
    counters = _ensure_dict_section(data, "counters")
    counters["drying_equilibrium_hours"] = 14.5
    counters["stability_score_ema"] = 96.4
    counters["run_stability_sum_hours"] = 9254.4
    counters["run_stability_hours"] = 96.0
    write_text_atomic(store_path, json.dumps(raw, indent=2) + "\n")


async def _seed_drying_tent_state(
    client: _DemoClient,
    entry_id: str,
    *,
    demo_dir: Path | None = None,
) -> None:
    """Seed realistic 60/60 drying equilibrium progress into Drying Tent 60/60's v1.2 store."""
    await _patch_entry_store(client, entry_id, _patch_drying_tent_store, demo_dir=demo_dir)


async def _submit_flow(
    client: _DemoClient,
    endpoint: str,
    start_payload: _JsonPayload,
    step_payloads: Sequence[_JsonPayload],
) -> _JsonObject:
    """Start a Home Assistant config/options/subentry flow and advance through each step."""
    state = await client.http_json_object("POST", endpoint, start_payload)
    for step_payload in step_payloads:
        flow_id = _require_str(state, "flow_id", context=f"flow {endpoint}")
        state = await client.http_json_object("POST", f"{endpoint}/{flow_id}", step_payload)
    return state


async def _create_growbox_from_spec(
    client: _DemoClient,
    spec: GrowboxFixtureSpec,
    *,
    camera_entity_id: str | None = None,
) -> str:
    """Create a growbox ConfigEntry plus any configured OptionsFlow and SubentryFlow items."""
    res = await _submit_flow(
        client,
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
        (
            spec.build_step_user_payload(),
            spec.build_step_actuators_payload(),
            spec.build_step_climate_payload(),
        ),
    )
    entry_result = _as_json_object(res.get("result"), context=f"{spec.name} flow result")
    entry_id = _validate_entry_id(
        _require_str(entry_result, "entry_id", context=f"{spec.name} entry")
    )

    for opt_step in spec.options_steps:
        await _submit_flow(
            client,
            "/api/config/config_entries/options/flow",
            {"handler": entry_id},
            (
                {"next_step_id": opt_step.step_id},
                opt_step.build_payload(camera_entity_id=camera_entity_id),
            ),
        )

    for sub in spec.subentries:
        await _submit_flow(
            client,
            "/api/config/config_entries/subentries/flow",
            {"handler": [entry_id, sub.subentry_type]},
            (sub.build_flow_payload(),),
        )

    return entry_id


async def _create_tent_1_entry(client: _DemoClient, *, camera_entity_id: str) -> str:
    """Create Flower Tent 1 + auxiliary sensors, camera, Lung Room, and Irrigation subentries."""
    default_preset = get_fixture_preset("default")
    return await _create_growbox_from_spec(
        client,
        default_preset.primary_growbox,
        camera_entity_id=camera_entity_id,
    )


async def _create_tent_2_entry(client: _DemoClient) -> str:
    """Create Drying Tent 60/60 and its two Curing Jar subentries."""
    default_preset = get_fixture_preset("default")
    secondary = default_preset.secondary_growbox
    assert secondary is not None
    return await _create_growbox_from_spec(client, secondary)


async def _apply_post_setup_actions(
    client: _DemoClient,
    post_setup: PostSetupAction,
) -> None:
    """Apply debug fixture helper overrides, unavailable-sensor states, and service calls."""
    if post_setup.is_empty:
        return
    for entity_id, value in post_setup.input_numbers.items():
        await client.http_json(
            "POST",
            "/api/services/input_number/set_value",
            {"entity_id": entity_id, "value": value},
        )
    for entity_id, enabled in post_setup.input_booleans.items():
        service = "turn_on" if enabled else "turn_off"
        await client.http_json(
            "POST",
            f"/api/services/input_boolean/{service}",
            {"entity_id": entity_id},
        )
    for entity_id in post_setup.unavailable_entities:
        await client.http_json(
            "POST",
            f"/api/states/{entity_id}",
            {"state": "unavailable"},
        )
    for domain, service, payload in post_setup.service_calls:
        thawed_payload: dict[str, object] = {
            str(key): _thaw_value(val) for key, val in payload.items()
        }
        await client.http_json(
            "POST",
            f"/api/services/{domain}/{service}",
            thawed_payload,
        )


async def _ensure_grow_room_area_and_device_map(
    client: _DemoClient,
    *,
    assign_names: frozenset[str] | None = None,
) -> dict[str, str]:
    """Create the Grow Room area and assign demo devices via WS before Playwright runs."""
    areas_res = await client.ws_command({"type": "config/area_registry/list"})
    areas = _as_json_object_list(areas_res.get("result") or [], context="area registry list")
    grow_area = next((a for a in areas if a.get("name") == "Grow Room"), None)
    if grow_area is None:
        created = await client.ws_command(
            {
                "type": "config/area_registry/create",
                "name": "Grow Room",
                "icon": "mdi:sprout",
            }
        )
        grow_area = _as_json_object(created.get("result"), context="area registry create")
    area_id = _require_str(grow_area, "area_id", context="Grow Room area")

    devices_res = await client.ws_command({"type": "config/device_registry/list"})
    devices = _as_json_object_list(devices_res.get("result") or [], context="device registry list")
    target_names = (
        assign_names
        if assign_names is not None
        else frozenset({"Flower Tent 1", "Grow Room", "Coco Drip Zone", "Drying Tent 60/60"})
    )
    device_map: dict[str, str] = {}
    for dev in devices:
        name = dev.get("name")
        dev_id = dev.get("id")
        if isinstance(name, str) and isinstance(dev_id, str):
            device_map[name] = dev_id
            if name in target_names:
                await client.ws_command(
                    {
                        "type": "config/device_registry/update",
                        "device_id": dev_id,
                        "area_id": area_id,
                    }
                )
    return device_map


def _build_demo_automations(
    growbox_device_id: str, irrigation_device_id: str
) -> tuple[tuple[str, _JsonObject], ...]:
    """Build deterministic KrautControl demo automation definitions for device 'Related' panels."""
    return (
        (
            "kraut_demo_mold_alert",
            {
                "alias": "Grow: Alert on condensation / mold risk",
                "description": "Notify if canopy dew-point spread enters the mold danger zone.",
                "triggers": [
                    {
                        "trigger": "kraut_control.condensation_risk",
                        "target": {"device_id": growbox_device_id},
                        "options": {"behavior": "each", "for": "00:05:00"},
                    }
                ],
                "conditions": [],
                "actions": [
                    {
                        "action": "persistent_notification.create",
                        "data": {
                            "title": "KrautControl · Mold Risk",
                            "message": "Check airflow and dehumidification in Flower Tent 1.",
                        },
                    }
                ],
                "mode": "single",
            },
        ),
        (
            "kraut_demo_device_fault",
            {
                "alias": "Grow: Alert on device or sensor fault",
                "description": "Notify when a sensor, actuator, or tank reports an outage.",
                "triggers": [
                    {
                        "trigger": "kraut_control.device_fault",
                        "target": {"device_id": growbox_device_id},
                        "options": {"behavior": "each", "for": "00:02:00"},
                    }
                ],
                "conditions": [],
                "actions": [
                    {
                        "action": "persistent_notification.create",
                        "data": {
                            "title": "KrautControl · Device or Sensor Fault",
                            "message": "Check KrautControl diagnostics for affected entities.",
                        },
                    }
                ],
                "mode": "single",
            },
        ),
        (
            "kraut_demo_irrigation_lockout",
            {
                "alias": "Grow: Critical alert on irrigation lockout",
                "description": "Immediately notify on leak, empty reservoir, or ΔVWC watchdog.",
                "triggers": [
                    {
                        "trigger": "kraut_control.irrigation_lockout",
                        "target": {"device_id": irrigation_device_id},
                        "options": {"behavior": "each", "for": "00:00:00"},
                    }
                ],
                "conditions": [],
                "actions": [
                    {
                        "action": "persistent_notification.create",
                        "data": {
                            "title": "KrautControl · Irrigation Locked Out",
                            "message": "Inspect drippers, soil probe, and reservoir level.",
                        },
                    }
                ],
                "mode": "single",
            },
        ),
        (
            "kraut_demo_irrigation_pulse_done",
            {
                "alias": "Grow: Log completed Coco Drip Zone watering",
                "description": "Record a notification when a watering pulse completes.",
                "triggers": [
                    {
                        "trigger": "state",
                        "entity_id": "sensor.coco_drip_zone_irrigation_status",
                        "from": "manual_pulse",
                        "to": "idle",
                    }
                ],
                "conditions": [
                    {
                        "condition": "not",
                        "conditions": [
                            {
                                "condition": "kraut_control.irrigation_lockout",
                                "target": {"device_id": irrigation_device_id},
                                "options": {"behavior": "any", "for": "00:00:00"},
                            }
                        ],
                    }
                ],
                "actions": [
                    {
                        "action": "persistent_notification.create",
                        "data": {
                            "title": "KrautControl · Watering Complete",
                            "message": "Coco Drip Zone finished its bounded watering pulse.",
                        },
                    }
                ],
                "mode": "single",
            },
        ),
    )


async def _create_demo_automations(client: _DemoClient) -> None:
    """Create sample KrautControl automations so device 'Related' panels are populated."""
    growbox_device_id = await client.post_template(
        "{{ device_id('sensor.flower_tent_1_leaf_vpd') }}"
    )
    irrigation_device_id = await client.post_template(
        "{{ device_id('sensor.coco_drip_zone_irrigation_status') }}"
    )

    for auto_id, payload in _build_demo_automations(growbox_device_id, irrigation_device_id):
        await client.http_json(
            "POST",
            f"/api/config/automation/config/{auto_id}",
            payload,
        )


@dataclass(frozen=True, slots=True)
class _JournalEntrySpec:
    """Declarative specification for one seeded Grow Journal entry."""

    category: str
    text: str
    offset: timedelta | None = None
    attach_snapshot: bool = False
    trichome_clear_pct: int | None = None
    trichome_cloudy_pct: int | None = None
    trichome_amber_pct: int | None = None


_SEEDED_JOURNAL_SPECS: Final[tuple[_JournalEntrySpec, ...]] = (
    _JournalEntrySpec(
        category="milestone",
        text="Four Northern Kraut seeds germinated cleanly in buffered coco plugs under 24 °C dome.",
        offset=timedelta(days=93, hours=18),
    ),
    _JournalEntrySpec(
        category="note",
        text="Removed humidity dome gradually; sturdy first true leaves, 240 µmol/m²/s PPFD.",
        offset=timedelta(days=89, hours=4),
    ),
    _JournalEntrySpec(
        category="transplant",
        text="Transplanted all four seedlings into 15 L fabric pots with buffered 70/30 Coco/Perlite.",
        offset=timedelta(days=84, hours=3),
    ),
    _JournalEntrySpec(
        category="watering_feeding",
        text="Enabled automated Coco Drip pulses (EC 1.1 mS/cm, pH 5.8, Cal-Mag supplemented).",
        offset=timedelta(days=80, hours=2),
    ),
    _JournalEntrySpec(
        category="training",
        text="Topped main stems above the 5th node and started gentle LST tie-downs.",
        offset=timedelta(days=77, hours=2),
    ),
    _JournalEntrySpec(
        category="note",
        text="Strong lateral branching across all four canopies; raised light to 480 µmol/m²/s.",
        offset=timedelta(days=72, hours=5),
    ),
    _JournalEntrySpec(
        category="watering_feeding",
        text="Stepped veg feed to EC 1.4 mS/cm (pH 5.9); clean 15% runoff with stable root-zone EC.",
        offset=timedelta(days=67, hours=3),
    ),
    _JournalEntrySpec(
        category="training",
        text="Installed SCROG trellis at 35 cm and tucked upper shoots evenly across the canopy.",
        offset=timedelta(days=63, hours=3),
    ),
    _JournalEntrySpec(
        category="milestone",
        text="Flipped photoperiod to 12/12 (06:00–18:00) with 20 min sunrise/sunset ramps.",
        offset=timedelta(days=58, hours=4),
    ),
    _JournalEntrySpec(
        category="defoliation",
        text="Cleaned shaded lower leaves below trellis for smooth airflow and lower RH.",
        offset=timedelta(days=51, hours=2),
    ),
    _JournalEntrySpec(
        category="note",
        text="Stretch tapering off at 65 cm canopy height; dialed Leaf VPD to 1.25 kPa.",
        offset=timedelta(days=46, hours=3),
    ),
    _JournalEntrySpec(
        category="watering_feeding",
        text="Transitioned to bloom nutrient ratio (EC 1.8 mS/cm, pH 6.0); peak transpiration uptake.",
        offset=timedelta(days=40, hours=2),
    ),
    _JournalEntrySpec(
        category="ipm",
        text="Preventive underside leaf check with 30x loupe — zero pests, clean foliage.",
        offset=timedelta(days=34, hours=5),
    ),
    _JournalEntrySpec(
        category="defoliation",
        text="Selective upper fan-leaf tucking to open light channels to mid-canopy bud sites.",
        offset=timedelta(days=27, hours=3),
    ),
    _JournalEntrySpec(
        category="note",
        text="Pre-Dark Purge keeping post-sunset humidity spike cleanly below 52% RH ceiling.",
        offset=timedelta(days=21, hours=2),
    ),
    _JournalEntrySpec(
        category="milestone",
        text="Dense bract stacking across all four tops; aromatic resin production peaking.",
        offset=timedelta(days=13, hours=4),
    ),
    _JournalEntrySpec(
        category="trichome_check",
        text="Upper colas mostly cloudy with clear tips remaining — about one week out.",
        offset=timedelta(days=6, hours=1),
        trichome_clear_pct=30,
        trichome_cloudy_pct=65,
        trichome_amber_pct=5,
    ),
    _JournalEntrySpec(
        category="watering_feeding",
        text="Runoff EC 1.8 mS/cm, pH 6.0 — tapering feed strength for final ripening.",
        offset=timedelta(hours=6),
    ),
    _JournalEntrySpec(
        category="trichome_check",
        text="80% cloudy, 15% amber on upper bracts — entering peak harvest window.",
        attach_snapshot=True,
        trichome_clear_pct=5,
        trichome_cloudy_pct=80,
        trichome_amber_pct=15,
    ),
)


def _build_journal_entry_payloads(now_utc: datetime) -> list[_JsonObject]:
    """Build deterministic ``kraut_control.add_journal_entry`` service payloads."""
    payloads: list[_JsonObject] = []
    for spec in _SEEDED_JOURNAL_SPECS:
        payload: _JsonObject = {
            "entity_id": "sensor.flower_tent_1_controller_status",
            "tags": [spec.category],
            "content": spec.text,
        }
        if spec.offset is not None:
            payload["timestamp"] = (now_utc - spec.offset).isoformat()
        if spec.attach_snapshot:
            payload["attach_snapshot"] = True
        if spec.trichome_clear_pct is not None:
            payload["trichome_clear_pct"] = spec.trichome_clear_pct
        if spec.trichome_cloudy_pct is not None:
            payload["trichome_cloudy_pct"] = spec.trichome_cloudy_pct
        if spec.trichome_amber_pct is not None:
            payload["trichome_amber_pct"] = spec.trichome_amber_pct
        payloads.append(payload)
    return payloads


async def _seed_demo_journal_and_metadata(client: _DemoClient) -> None:
    """Seed run metadata (incl. harvest target) and structured Grow Journal entries."""
    await client.http_json(
        "POST",
        "/api/services/kraut_control/update_run_metadata",
        {
            "entity_id": "sensor.flower_tent_1_controller_status",
            "run_name": "Winter Run #4",
            "cultivar": "Northern Kraut",
            "breeder": "Alpine Seeds",
            "plant_count": 4,
            "substrate_note": "70/30 Coco/Perlite",
            "expected_harvest_day": 63,
            "harvest_slot_preference": "end_of_dark_period",
        },
    )
    for payload in _build_journal_entry_payloads(DEMO_FIXED_NOW_UTC):
        await client.http_json(
            "POST",
            "/api/services/kraut_control/add_journal_entry",
            payload,
        )


async def _run_tending_buttons(
    client: _DemoClient, *, light_timeout_s: float = 15.0, poll_interval_s: float = 0.1
) -> None:
    """Press tending buttons once, restore dimmer to 100%, and resume autopilot."""
    for btn in (
        "button.flower_tent_1_maintenance_pause_30_min",
        "button.flower_tent_1_inspection_light_10_min",
    ):
        try:
            await client.http_json("POST", "/api/services/button/press", {"entity_id": btn})
        except RuntimeError:
            if "inspection_light" not in btn:
                raise
    await client.http_json(
        "POST",
        "/api/services/input_number/set_value",
        {"entity_id": "input_number.tent_1_light_pct_sim", "value": 100},
    )
    light_deadline = time.monotonic() + light_timeout_s
    while True:
        lst = await client.http_json_object("GET", "/api/states/light.grow_light")
        attrs = lst.get("attributes")
        raw_brightness = attrs.get("brightness") if isinstance(attrs, dict) else None
        brightness = _optional_finite_float(raw_brightness) or 0.0
        if brightness >= 250.0:
            break
        if time.monotonic() >= light_deadline:
            raise TimeoutError(
                f"Timed out waiting for light.grow_light brightness >= 250 (last={brightness})"
            )
        await asyncio.sleep(_remaining_poll_sleep(light_deadline, poll_interval_s))
    await client.http_json(
        "POST",
        "/api/services/button/press",
        {"entity_id": "button.flower_tent_1_resume_autopilot"},
    )


async def _run_bounded_irrigation_pulse(
    client: _DemoClient,
    pulse_started: float,
    *,
    bump_delay_s: float = 3.5,
    idle_timeout_s: float = 25.0,
    poll_interval_s: float = 0.15,
) -> None:
    """Bump simulated VWC mid-pulse (41.5 -> 46.5%) and wait for the 12s pulse to complete."""
    remaining_bump = bump_delay_s - (time.monotonic() - pulse_started)
    if remaining_bump > 0:
        await asyncio.sleep(remaining_bump)
    await client.http_json(
        "POST",
        "/api/services/input_number/set_value",
        {"entity_id": "input_number.tent_1_soil_vwc_sim", "value": 46.5},
    )
    irr_deadline = time.monotonic() + idle_timeout_s
    while True:
        st = await client.http_json_object(
            "GET", "/api/states/sensor.coco_drip_zone_irrigation_status"
        )
        if st.get("state") == "idle":
            return
        if time.monotonic() >= irr_deadline:
            raise TimeoutError(
                f"Timed out waiting for irrigation pulse to finish (last={st.get('state')!r})"
            )
        await asyncio.sleep(_remaining_poll_sleep(irr_deadline, poll_interval_s))


async def _run_overlapped_demo_setup(
    client: _DemoClient,
    *,
    demo_dir: Path | None = None,
) -> dict[str, str]:
    """Configure Tent 2, automations, area/device registry, and journal while Tent 1 pulses."""
    print("Configuring Drying Tent 60/60, automations, registry & journal during pulse...")
    entry2_id = await _create_tent_2_entry(client)
    await _wait_for_populated_states(
        client,
        [
            "sensor.drying_tent_60_60_canopy_temperature",
            "sensor.drying_tent_60_60_leaf_vpd",
        ],
    )
    await _seed_drying_tent_state(client, entry2_id, demo_dir=demo_dir)
    await _wait_for_populated_states(client, ["sensor.drying_tent_60_60_leaf_vpd"])
    await _create_demo_automations(client)
    device_map = await _ensure_grow_room_area_and_device_map(client)
    await _seed_demo_journal_and_metadata(client)
    return device_map


async def _seed_fixture_entries(
    client: _DemoClient,
    preset: FixturePreset,
    *,
    demo_dir: Path | None = None,
) -> tuple[str, dict[str, str]]:
    """Seed a graded debug fixture preset (minimal/basic/degraded) via HA REST/WS flows."""
    camera_entity_id: str | None = None
    if preset.has_camera:
        camera_entity_id = await _create_demo_camera(client, demo_dir=demo_dir)
    if preset.has_ai_task:
        await _create_demo_ai_task(client)

    entry_ids: list[str] = []
    populated_targets: list[str] = []
    for box in preset.growboxes:
        entry_id = await _create_growbox_from_spec(
            client,
            box,
            camera_entity_id=camera_entity_id if box.uses_camera else None,
        )
        entry_ids.append(entry_id)
        populated_targets.append(f"sensor.{box.view_slug}_canopy_temperature")
        populated_targets.append(f"sensor.{box.view_slug}_leaf_vpd")

    await _wait_for_populated_states(client, populated_targets)
    await _apply_post_setup_actions(client, preset.post_setup)
    device_map = await _ensure_grow_room_area_and_device_map(
        client,
        assign_names=preset.device_area_names,
    )
    return entry_ids[0], device_map


def _open_log_file_safely(log_path: Path) -> TextIO:
    """Create or truncate a private regular log file without following symlinks."""
    _ensure_regular_or_missing(log_path)
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(log_path, flags, _FILE_MODE_PRIVATE)
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(fd, _FILE_MODE_PRIVATE)
        return os.fdopen(fd, "w", encoding="utf-8")
    except BaseException:
        os.close(fd)
        raise


def _read_log_tail(
    log_path: Path,
    *,
    max_lines: int = 50,
    max_bytes: int = _MAX_LOG_TAIL_BYTES,
    secrets: Sequence[str] = (),
) -> list[str]:
    """Read at most the trailing ``max_bytes`` of a regular log file with ``O_NOFOLLOW`` and redact."""
    if max_lines <= 0 or max_bytes <= 0:
        return []
    try:
        _ensure_existing_regular_file(log_path)
    except OSError, ValueError:
        return []
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    try:
        fd = os.open(log_path, flags)
    except OSError:
        return []
    try:
        st = os.fstat(fd)
    except OSError:
        os.close(fd)
        return []
    if not stat.S_ISREG(st.st_mode):
        os.close(fd)
        return []
    start = max(0, st.st_size - max_bytes)
    try:
        fh = os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise
    try:
        with fh:
            if start:
                fh.seek(start)
            raw = fh.read(max_bytes)
    except OSError:
        return []
    text = _redact_secrets(raw.decode("utf-8", errors="replace"), secrets)
    return text.splitlines()[-max_lines:]


def _run_demo_hass(config_dir: str, iso_timestamp: str) -> int:
    """Launch Home Assistant with its wall clock anchored to ``iso_timestamp``."""
    try:
        datetime.fromisoformat(iso_timestamp)
    except ValueError:
        print(f"ERROR: Invalid ISO timestamp: {iso_timestamp!r}", file=sys.stderr)
        return 1

    try:
        _ensure_existing_directory(Path(config_dir))
    except (OSError, ValueError) as exc:
        print(f"ERROR: Invalid demo config directory: {exc}", file=sys.stderr)
        return 1

    try:
        import time_machine
    except ImportError:
        print(
            "ERROR: time-machine is required for deterministic screenshots. "
            "Install it in .venv-screenshots via: .venv-screenshots/bin/pip install time-machine",
            file=sys.stderr,
        )
        return 1

    from homeassistant.__main__ import main as ha_main

    try:
        from homeassistant import config_entries as ha_config_entries
    except ImportError:
        ha_config_entries = None  # type: ignore[assignment]

    # Remove REPO_ROOT from sys.path and evict pre-imported custom_components
    # modules so Home Assistant resolves custom_components strictly from
    # config_dir (which holds both the kraut_control symlink and demo_ai_task).
    repo_str = str(REPO_ROOT)
    sys.path[:] = [p for p in sys.path if p not in ("", repo_str)]
    for mod_name in tuple(
        name
        for name in sys.modules
        if name == "custom_components" or name.startswith("custom_components.")
    ):
        sys.modules.pop(mod_name, None)
    importlib.invalidate_caches()

    # tick=True preserves asyncio, OAuth tokens, Recorder flushes, and coordinator ticks while
    # anchoring wall-clock time to DEMO_FIXED_NOW; monotonic clocks remain untouched.
    with (
        _fast_ha_reload_delay(ha_config_entries),
        time_machine.travel(iso_timestamp, tick=True),
    ):
        sys.argv = ["hass", "-c", config_dir]
        return int(ha_main() or 0)


def _terminate_process(
    proc: subprocess.Popen[str],
    *,
    term_timeout_s: float = 15.0,
    kill_timeout_s: float = 5.0,
) -> None:
    """Terminate a child process gracefully, falling back to SIGKILL so no orphan survives."""
    if proc.poll() is not None:
        return
    try:
        proc.terminate()
    except OSError:
        return
    try:
        proc.wait(timeout=term_timeout_s)
        return
    except subprocess.TimeoutExpired:
        pass
    try:
        proc.kill()
    except OSError:
        return
    try:
        proc.wait(timeout=kill_timeout_s)
    except subprocess.TimeoutExpired:
        pass
