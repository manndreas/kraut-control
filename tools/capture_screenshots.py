"""Generate compact, high-quality README screenshots of KrautControl using local HA + Playwright."""

from __future__ import annotations

import argparse
import asyncio
import fnmatch
import io
import json
import math
import os
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from concurrent.futures import Future, ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from types import TracebackType
from typing import Final, Protocol, TextIO, TypedDict, cast
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import aiohttp
from PIL import Image, UnidentifiedImageError

__all__ = (
    "ALL_SHOT_NAMES",
    "BASE_URL",
    "CLIENT_ID",
    "DEMO_AI_TASK_FIXTURE_DIR",
    "DEMO_CONFIG_DIR",
    "DEMO_FIXED_NOW",
    "DEMO_FIXED_NOW_UTC",
    "DEMO_TIMEZONE",
    "OUTPUT_DIR",
    "REPO_ROOT",
    "main",
)

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent
DEMO_CONFIG_DIR = REPO_ROOT / "tools" / "demo_config"
DEMO_AI_TASK_FIXTURE_DIR = DEMO_CONFIG_DIR / "fixtures" / "demo_ai_task"
OUTPUT_DIR = REPO_ROOT / "docs" / "images" / "screenshots"
BASE_URL = "http://127.0.0.1:18123"
CLIENT_ID = f"{BASE_URL}/"

# Fixed daytime anchor inside Flower Tent 1's 06:00-18:00 window (10:00 CET = 09:00 UTC)
# so light-cycle markers, 24h climate charts, journal dates, and activity logs stay
# deterministic across runs, dates, and developer timezones.
DEMO_TIMEZONE: Final[str] = "Europe/Berlin"
DEMO_FIXED_NOW: Final[datetime] = datetime(2026, 12, 19, 10, 0, 0, tzinfo=ZoneInfo(DEMO_TIMEZONE))
DEMO_FIXED_NOW_UTC: Final[datetime] = DEMO_FIXED_NOW.astimezone(UTC)

WIDTH_WIDE: Final[int] = 1200
WIDTH_CARD: Final[int] = 560
WIDTH_DIALOG: Final[int] = 1000
MEASURE_HEIGHT: Final[int] = 3600
FIT_PAD_BOTTOM: Final[int] = 24
DEFAULT_WORKERS_PER_THEME: Final[int] = 3
MIN_WORKERS_PER_THEME: Final[int] = 1
MAX_WORKERS_PER_THEME: Final[int] = 6
WEBP_LOSSLESS_QUALITY: Final[int] = 90
WEBP_LOSSLESS_METHOD: Final[int] = 6

_LOOPBACK_HOSTS: Final[frozenset[str]] = frozenset({"127.0.0.1", "::1", "localhost"})
_MAX_HTTP_RESPONSE_BYTES: Final[int] = 4 * 1024 * 1024
_MAX_WS_MESSAGE_BYTES: Final[int] = 4 * 1024 * 1024
_MAX_ERROR_SNIPPET_CHARS: Final[int] = 400
_MAX_LOG_TAIL_BYTES: Final[int] = 64 * 1024
_WS_COMMAND_TIMEOUT_S: Final[float] = 30.0
_WORLD_WRITABLE_BIT: Final[int] = 0o002
_FILE_MODE_PUBLIC: Final[int] = 0o644
_FILE_MODE_PRIVATE: Final[int] = 0o600

_BEARER_SECRET_RE: Final[re.Pattern[str]] = re.compile(r"(?i)\bBearer\s+[^\s\"'`,;)}\]]+")
_KV_SECRET_RE: Final[re.Pattern[str]] = re.compile(
    r"""(?i)(["']?(?:access_token|refresh_token|auth_code|password)["']?\s*[:=]\s*["']?)([^"'\s,}\]]+)(["']?)"""
)
_ENTRY_ID_RE: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z0-9._-]+$")

type _JsonObject = dict[str, object]
type _JsonPayload = Mapping[str, object]
type _CurveFn = Callable[[int], float]
type _AuditRow = tuple[str, int, int, int]
type _EncodeResult = tuple[int, int, _AuditRow | None]
type _PngSubmitter = Callable[[bytes, Path], None]
type _GroupTask = Callable[[_WorkerState], Awaitable[None]]


class _TokenBundle(TypedDict):
    """OAuth tokens returned by Home Assistant onboarding."""

    access_token: str
    refresh_token: str


class _PlaywrightLocator(Protocol):
    """Minimal structural protocol matching Playwright's locator API (uses ``timeout`` kwargs)."""

    @property
    def first(self) -> _PlaywrightLocator: ...
    def or_(self, locator: _PlaywrightLocator) -> _PlaywrightLocator: ...
    async def count(self) -> int: ...
    async def is_visible(self, *, timeout: float | None = None) -> bool: ...  # noqa: ASYNC109
    async def click(self) -> None: ...
    async def wait_for(self, *, timeout: float | None = None) -> None: ...  # noqa: ASYNC109
    async def fill(self, value: str) -> None: ...
    async def select_option(self, value: str) -> object: ...
    async def evaluate(self, expression: str, arg: object = None) -> object: ...


class _PlaywrightClock(Protocol):
    """Minimal structural protocol for Playwright page clock controls."""

    async def set_fixed_time(self, time: datetime) -> None: ...


class _PlaywrightPage(Protocol):
    """Minimal structural protocol matching Playwright's page API."""

    @property
    def clock(self) -> _PlaywrightClock: ...
    async def close(self) -> None: ...
    async def set_viewport_size(self, viewport_size: dict[str, int]) -> None: ...
    async def goto(self, url: str, *, wait_until: str) -> object: ...
    async def evaluate(self, expression: str, arg: object = None) -> object: ...
    async def wait_for_function(
        self,
        expression: str,
        *,
        arg: object = None,
        timeout: float | None = None,  # noqa: ASYNC109
    ) -> object: ...
    async def wait_for_timeout(self, timeout_ms: float, /) -> None: ...
    async def screenshot(
        self, *, clip: dict[str, float] | None = None, animations: str | None = None
    ) -> bytes: ...
    def locator(self, selector: str) -> _PlaywrightLocator: ...
    def get_by_role(self, role: str, *, name: str) -> _PlaywrightLocator: ...
    def get_by_text(self, text: str) -> _PlaywrightLocator: ...


class _PlaywrightContext(Protocol):
    """Minimal structural protocol for a Playwright browser context."""

    async def add_init_script(self, script: str) -> None: ...
    async def new_page(self) -> _PlaywrightPage: ...
    async def close(self) -> None: ...


class _PlaywrightBrowser(Protocol):
    """Minimal structural protocol for a Playwright Chromium browser instance."""

    async def new_context(
        self,
        *,
        viewport: dict[str, int],
        device_scale_factor: int,
        color_scheme: str,
        reduced_motion: str,
        timezone_id: str,
        locale: str,
    ) -> _PlaywrightContext: ...
    async def close(self) -> None: ...


class _PlaywrightChromium(Protocol):
    """Minimal structural protocol for ``playwright.chromium``."""

    async def launch(self, *, headless: bool) -> _PlaywrightBrowser: ...


class _PlaywrightRuntime(Protocol):
    """Minimal structural protocol for the active async Playwright runtime."""

    @property
    def chromium(self) -> _PlaywrightChromium: ...


class _AsyncPlaywrightManager(Protocol):
    """Minimal structural protocol for ``async_playwright()`` context manager."""

    async def __aenter__(self) -> _PlaywrightRuntime: ...
    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> object: ...


type _AsyncPlaywrightFactory = Callable[[], _AsyncPlaywrightManager]


def _load_async_playwright() -> _AsyncPlaywrightFactory:
    """Import ``playwright.async_api.async_playwright`` lazily only when browser capture runs."""
    try:
        from playwright.async_api import async_playwright
    except ImportError as exc:
        raise RuntimeError(
            "Playwright is required for live screenshot capture. "
            "Install it in .venv-screenshots via: "
            ".venv-screenshots/bin/pip install playwright && "
            ".venv-screenshots/bin/playwright install chromium"
        ) from exc
    return cast(_AsyncPlaywrightFactory, async_playwright)


_GROUP_TENTS_SHOTS: Final[tuple[str, ...]] = (
    "dashboard-overview",
    "dashboard-tent",
    "dashboard-camera",
    "dashboard-irrigation",
    "dashboard-drying",
)
_GROUP_SUBVIEWS_SHOTS: Final[tuple[str, ...]] = (
    "subview-journal",
    "subview-devices",
    "dashboard-lung-room",
    "dashboard-settings",
)
_GROUP_FIELD_GUIDE_SHOTS: Final[tuple[str, ...]] = (
    "field-guide-diagnostics",
    "field-guide-calculators",
    "field-guide-targets",
    "field-guide-handbook",
    "field-guide-setup",
    "field-guide-ai-check",
)
_GROUP_CONFIG_SHOTS: Final[tuple[str, ...]] = (
    "integration-overview",
    "setup-step1",
    "device-growbox",
    "device-irrigation-zone",
)

ALL_SHOT_NAMES: Final[tuple[str, ...]] = (
    *_GROUP_TENTS_SHOTS,
    *_GROUP_SUBVIEWS_SHOTS,
    *_GROUP_FIELD_GUIDE_SHOTS,
    *_GROUP_CONFIG_SHOTS,
)


def _validate_base_url(base_url: str) -> str:
    """Validate that ``base_url`` targets an HTTP(S) loopback host with no credentials or path."""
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


def _ensure_regular_or_missing(path: Path) -> os.stat_result | None:
    """Verify ``path`` is either absent or a non-symlink regular file using ``lstat()``."""
    try:
        st = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(st.st_mode):
        raise ValueError(f"Refusing to follow symlink: {path}")
    if not stat.S_ISREG(st.st_mode):
        raise ValueError(f"Expected regular file: {path}")
    return st


def _ensure_existing_regular_file(path: Path) -> os.stat_result:
    """Verify ``path`` exists and is a non-symlink regular file using ``lstat()``."""
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode):
        raise ValueError(f"Refusing to follow symlink: {path}")
    if not stat.S_ISREG(st.st_mode):
        raise ValueError(f"Expected regular file: {path}")
    return st


def _ensure_existing_directory(path: Path) -> os.stat_result:
    """Verify ``path`` exists and is a non-symlink directory using ``lstat()``."""
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode):
        raise ValueError(f"Refusing to follow symlink directory: {path}")
    if not stat.S_ISDIR(st.st_mode):
        raise ValueError(f"Expected directory: {path}")
    return st


def _remove_path_safely(target: Path) -> None:
    """Remove a file, symlink, or real directory without traversing symlinks."""
    try:
        st = target.lstat()
    except FileNotFoundError:
        return
    # lstat() marks symlinks to directories as S_ISLNK, never S_ISDIR, so rmtree never traverses.
    if stat.S_ISDIR(st.st_mode):
        shutil.rmtree(target, ignore_errors=True)
    else:
        target.unlink(missing_ok=True)


def _write_bytes_atomically(path: Path, data: bytes, *, mode: int = _FILE_MODE_PUBLIC) -> None:
    """Write bytes atomically via a same-directory temporary file with explicit permissions."""
    if mode & _WORLD_WRITABLE_BIT:
        raise ValueError(f"Refusing world-writable file mode: {oct(mode)}")
    _ensure_regular_or_missing(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(data)
            tmp.flush()
        os.chmod(tmp_path, mode)
        os.replace(tmp_path, path)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def _write_text_atomically(path: Path, content: str, *, mode: int = _FILE_MODE_PUBLIC) -> None:
    """Write UTF-8 text atomically via :func:`_write_bytes_atomically`."""
    _write_bytes_atomically(path, content.encode("utf-8"), mode=mode)


def _copy_file_atomically(src: Path, dst: Path, *, mode: int = _FILE_MODE_PUBLIC) -> None:
    """Copy a regular file atomically without following symlinks on source or destination."""
    _ensure_existing_regular_file(src)
    _write_bytes_atomically(dst, src.read_bytes(), mode=mode)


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


def _cleanup_demo_dir() -> None:
    """Remove generated HA runtime artifacts while preserving tracked demo_config files."""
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
        _remove_path_safely(DEMO_CONFIG_DIR / name)
    for pattern in ("home-assistant_v2.db*", "home-assistant.log*"):
        for f in DEMO_CONFIG_DIR.glob(pattern):
            _remove_path_safely(f)
    cc_dir = DEMO_CONFIG_DIR / "custom_components"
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


def _prepare_demo_dir() -> None:
    """Reset runtime state so every screenshot run is deterministic."""
    _ensure_existing_directory(DEMO_CONFIG_DIR)
    _ensure_existing_directory(DEMO_AI_TASK_FIXTURE_DIR)
    _cleanup_demo_dir()
    _write_text_atomically(DEMO_CONFIG_DIR / "automations.yaml", "[]\n")

    cc_dir = DEMO_CONFIG_DIR / "custom_components"
    cc_dir.mkdir(exist_ok=True)
    _ensure_existing_directory(cc_dir)
    link_path = cc_dir / "kraut_control"
    link_path.symlink_to(REPO_ROOT / "custom_components" / "kraut_control")
    shutil.copytree(
        DEMO_AI_TASK_FIXTURE_DIR,
        cc_dir / "demo_ai_task",
        symlinks=False,
        dirs_exist_ok=True,
    )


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


def _seed_recorder_history() -> None:
    """Insert 24h of realistic 30-min telemetry into Recorder SQLite for crisp sparklines."""
    db_path = DEMO_CONFIG_DIR / "home-assistant_v2.db"
    if _ensure_regular_or_missing(db_path) is None:
        return

    now_ts = DEMO_FIXED_NOW_UTC.timestamp()
    steps = 49
    step_s = 1800  # 30 minutes across 48 intervals -> full 24h window
    curves = _build_recorder_curves(steps)

    conn = sqlite3.connect(str(db_path), timeout=15)
    try:
        for entity_id, fn in curves.items():
            _seed_curve_entity_history(
                conn, entity_id, fn, now_ts=now_ts, steps=steps, step_s=step_s
            )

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


def _recorder_entities_ready() -> bool:
    """Return True once Recorder SQLite has committed initial rows for seeded demo entities.

    Includes the coupled Lung Room climate sensors (temperature, humidity, and air VPD)
    so the Lung Room climate history chart always receives complete 24h seeded curves.
    """
    db_path = DEMO_CONFIG_DIR / "home-assistant_v2.db"
    try:
        _ensure_existing_regular_file(db_path)
    except OSError, ValueError:
        return False
    required = (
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
    timeout_s: float = 10.0, *, poll_interval_s: float = 0.15
) -> None:
    """Poll Recorder SQLite until live entity rows are flushed instead of sleeping blindly."""
    deadline = time.monotonic() + timeout_s
    while True:
        if await asyncio.to_thread(_recorder_entities_ready):
            return
        if time.monotonic() >= deadline:
            raise TimeoutError("Recorder SQLite did not flush expected demo entities in time")
        await asyncio.sleep(_remaining_poll_sleep(deadline, poll_interval_s))


async def _create_demo_camera(client: _DemoClient) -> str:
    """Create a local_file camera entity backed by the hops demo image."""
    flow = await client.http_json_object(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "local_file"},
    )
    flow_id = _require_str(flow, "flow_id", context="local_file camera flow")
    await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow_id}",
        {"file_path": str(DEMO_CONFIG_DIR / "hops_tent.jpg")},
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


def _seed_snapshot_journal_entries(now_utc: datetime, camera_entity_id: str) -> list[_JsonObject]:
    """Create 4 progressive indoor growbox snapshot JPEGs as unified journal entries."""
    export_dir = DEMO_CONFIG_DIR / "kraut_control_exports"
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
        src_img_path = DEMO_CONFIG_DIR / src_name
        if not src_img_path.is_file() or src_img_path.is_symlink():
            src_img_path = DEMO_CONFIG_DIR / "hops_tent.jpg"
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
    seeded_journal.extend(_seed_snapshot_journal_entries(now_utc, camera_entity_id))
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

    _write_text_atomically(store_path, json.dumps(raw, indent=2) + "\n")


def _store_path_for_entry(entry_id: str) -> Path:
    """Resolve the HA ``.storage`` path for a validated ``kraut_control`` config entry."""
    safe_id = _validate_entry_id(entry_id)
    storage_dir = DEMO_CONFIG_DIR / ".storage"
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
) -> None:
    """Disable ``entry_id``, patch its v1.2 store file on disk, and re-enable it."""
    store_path = _store_path_for_entry(entry_id)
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
    client: _DemoClient, entry_id: str, camera_entity_id: str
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
        ),
    )


def _patch_drying_tent_store(store_path: Path) -> None:
    """Patch Drying Tent 60/60's v1.2 store file on disk while the entry is disabled."""
    raw, data = _load_store_document(store_path)
    counters = _ensure_dict_section(data, "counters")
    counters["drying_equilibrium_hours"] = 14.5
    counters["stability_score_ema"] = 96.4
    counters["run_stability_sum_hours"] = 9254.4
    counters["run_stability_hours"] = 96.0
    _write_text_atomically(store_path, json.dumps(raw, indent=2) + "\n")


async def _seed_drying_tent_state(client: _DemoClient, entry_id: str) -> None:
    """Seed realistic 60/60 drying equilibrium progress into Drying Tent 60/60's v1.2 store."""
    await _patch_entry_store(client, entry_id, _patch_drying_tent_store)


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


async def _create_tent_1_entry(client: _DemoClient, *, camera_entity_id: str) -> str:
    """Create Flower Tent 1 + auxiliary sensors, camera, Lung Room, and Irrigation subentries."""
    # Tent 1: Flower Tent 1 (late_flower, day 10, dual canopy/lower probes + full actuators)
    res1 = await _submit_flow(
        client,
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
        (
            {
                "name": "Flower Tent 1",
                "temp_sensors": ["sensor.tent_1_temperature", "sensor.tent_1_lower_temperature"],
                "humidity_sensors": ["sensor.tent_1_humidity", "sensor.tent_1_lower_humidity"],
                "genetics_type": "photoperiod",
                "initial_phase": "late_flower",
                "phase_day": 10,
            },
            {
                "grow_light": "light.grow_light",
                "lights_on_time": "06:00:00",
                "exhaust_fan": "fan.exhaust_fan",
                "carbon_filter_installed": True,
                "circulation_fans": ["fan.circulation_fan"],
                "advanced_exhaust": {
                    "exhaust_power_sensor": "sensor.tent_1_power",
                },
            },
            {
                "humidifier": "switch.humidifier",
                "dehumidifier": "switch.dehumidifier",
                "operating_mode": "autopilot",
            },
        ),
    )
    entry1_result = _as_json_object(res1.get("result"), context="Flower Tent 1 flow result")
    entry1_id = _validate_entry_id(
        _require_str(entry1_result, "entry_id", context="Flower Tent 1 entry")
    )

    # Enrich Tent 1 via OptionsFlow -> auxiliary_sensors (leaf temp, PPFD, CO2, power, door, leak)
    await _submit_flow(
        client,
        "/api/config/config_entries/options/flow",
        {"handler": entry1_id},
        (
            {"next_step_id": "auxiliary_sensors"},
            {
                "ir_leaf_temp_sensor": "sensor.tent_1_leaf_temperature",
                "ppfd_sensor": "sensor.tent_1_ppfd",
                "co2_sensor": "sensor.tent_1_co2",
                "tent_door_sensor": "binary_sensor.tent_1_door",
                "leak_sensor": "binary_sensor.tent_1_leak",
                "ai_task_entity": "ai_task.demo_advisor",
                "power_and_lux": {
                    "power_sensor": "sensor.tent_1_power",
                },
            },
        ),
    )

    # Enrich Tent 1 via OptionsFlow -> camera with friendly "Canopy Cam" label
    await _submit_flow(
        client,
        "/api/config/config_entries/options/flow",
        {"handler": entry1_id},
        (
            {"next_step_id": "camera"},
            {
                "tent_camera": camera_entity_id,
                "tent_camera_label": "Canopy Cam",
            },
        ),
    )

    # Subentry 1: Lung Room
    await _submit_flow(
        client,
        "/api/config/config_entries/subentries/flow",
        {"handler": [entry1_id, "lung_room"]},
        (
            {
                "room_name": "Grow Room",
                "room_temp_sensors": ["sensor.lung_room_temperature"],
                "room_humidity_sensors": ["sensor.lung_room_humidity"],
                "lung_room_ventilation": {
                    "window_sensors": ["binary_sensor.window"],
                    "room_ventilation_entity": "fan.room_ventilation",
                    "ventilation_recovery_type": "heat_recovery",
                },
                "lung_room_appliances": {
                    "room_dehumidifier": "switch.room_dehumidifier",
                },
            },
        ),
    )

    # Subentry 2: Irrigation Zone (recommended 12s Coco pulse -> zero synthetic deviation warning)
    await _submit_flow(
        client,
        "/api/config/config_entries/subentries/flow",
        {"handler": [entry1_id, "irrigation_zone"]},
        (
            {
                "zone_name": "Coco Drip Zone",
                "irrigation_actuator": "switch.irrigation_pump",
                "substrate_type": "coco_rockwool",
                "irrigation_mode": "moisture_autopilot",
                "soil_moisture_sensor": "sensor.tent_1_soil_moisture",
                "irrigation_schedule": {
                    "pulse_seconds": 12,
                },
                "irrigation_sensors": {
                    "ec_sensor": "sensor.tent_1_reservoir_ec",
                    "ph_sensor": "sensor.tent_1_reservoir_ph",
                    "water_temp_sensor": "sensor.tent_1_reservoir_water_temp",
                },
            },
        ),
    )

    return entry1_id


async def _create_tent_2_entry(client: _DemoClient) -> str:
    """Create Drying Tent 60/60 and its two Curing Jar subentries."""
    # Tent 2: Drying Tent 60/60 (drying phase, day 4) -> enables Multi-Tent Overview
    res2 = await _submit_flow(
        client,
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
        (
            {
                "name": "Drying Tent 60/60",
                "temp_sensors": ["sensor.tent_2_temperature"],
                "humidity_sensors": ["sensor.tent_2_humidity"],
                "genetics_type": "photoperiod",
                "initial_phase": "drying",
                "phase_day": 4,
            },
            {
                "lights_on_time": "06:00:00",
                "exhaust_fan": "fan.tent_2_exhaust_fan",
                "carbon_filter_installed": True,
            },
            {
                "operating_mode": "autopilot",
            },
        ),
    )
    entry2_result = _as_json_object(res2.get("result"), context="Drying Tent 60/60 flow result")
    entry2_id = _validate_entry_id(
        _require_str(entry2_result, "entry_id", context="Drying Tent 60/60 entry")
    )

    # Curing Jars on Drying Tent 60/60 (1 optimal in 58-62%, 1 needing burp at 65.2%)
    for jar_name, hum_eid, temp_eid in (
        ("Jar #1 · Main Colas", "sensor.jar_1_humidity", "sensor.jar_1_temperature"),
        ("Jar #2 · Lower Buds", "sensor.jar_2_humidity", "sensor.jar_2_temperature"),
    ):
        await _submit_flow(
            client,
            "/api/config/config_entries/subentries/flow",
            {"handler": [entry2_id, "curing_container"]},
            (
                {
                    "container_name": jar_name,
                    "container_humidity_sensor": hum_eid,
                    "container_temp_sensor": temp_eid,
                    "burp_alert_rh_pct": 64.0,
                },
            ),
        )

    return entry2_id


async def _ensure_grow_room_area_and_device_map(client: _DemoClient) -> dict[str, str]:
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
    assign_names = {"Flower Tent 1", "Grow Room", "Coco Drip Zone", "Drying Tent 60/60"}
    device_map: dict[str, str] = {}
    for dev in devices:
        name = dev.get("name")
        dev_id = dev.get("id")
        if isinstance(name, str) and isinstance(dev_id, str):
            device_map[name] = dev_id
            if name in assign_names:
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


def _build_auth_init_script(
    tokens: _TokenBundle, *, dark: bool = False, base_url: str | None = None
) -> str:
    """Build the Playwright init script that pre-populates HA auth and theme in localStorage."""
    normalized_url = _validate_base_url(BASE_URL if base_url is None else base_url)
    client_id = f"{normalized_url}/"
    hass_tokens = json.dumps(
        {
            "hassUrl": normalized_url,
            "clientId": client_id,
            "expires": int(DEMO_FIXED_NOW_UTC.timestamp() * 1000) + 1800_000,
            "access_token": tokens["access_token"],
            "refresh_token": tokens["refresh_token"],
            "token_type": "Bearer",
        }
    )
    selected_theme = json.dumps({"dark": dark})
    return (
        f"\n"
        f"        localStorage.setItem('hassTokens', {json.dumps(hass_tokens)});\n"
        f"        localStorage.setItem('selectedTheme', {json.dumps(selected_theme)});\n"
        f"        localStorage.setItem('dockedSidebar', '\"always_hidden\"');\n"
        f"        "
    )


async def _inject_auth(
    context: _PlaywrightContext,
    tokens: _TokenBundle,
    *,
    dark: bool = False,
    base_url: str | None = None,
) -> None:
    await context.add_init_script(_build_auth_init_script(tokens, dark=dark, base_url=base_url))


async def _dismiss_http_confirm_if_present(page: _PlaywrightPage) -> None:
    confirm_btn = page.get_by_role("button", name="Confirm")
    try:
        if await confirm_btn.count() > 0 and await confirm_btn.first.is_visible():
            await confirm_btn.first.click()
            await page.wait_for_timeout(150)
    except Exception:  # noqa: BLE001  # Playwright locator/timeout errors inherit from Exception.
        pass


_SHADOW_DOM_FIND_FIRST_JS = """
    function findFirst(root, tags) {
        const queue = [root];
        while (queue.length) {
            const node = queue.shift();
            if (!node) continue;
            if (node.nodeType === 1) {
                const tag = node.tagName.toLowerCase();
                if (tags.includes(tag)) {
                    const r = node.getBoundingClientRect();
                    if (r.width > 0 && r.height > 0) return node;
                }
                if (node.shadowRoot) queue.push(node.shadowRoot);
            }
            const children = node.children || [];
            for (const child of children) queue.push(child);
        }
        return null;
    }
"""

_VIEW_READY_JS = (
    "({ scopeTags, requiredTags, requiredText, waitForImages }) => {\n"
    + _SHADOW_DOM_FIND_FIRST_JS
    + """
    const scope = findFirst(document, scopeTags);
    if (!scope) return false;

    const foundRequired = new Set();
    let textMatched = !requiredText;
    let busy = false;
    const busyTags = new Set(['ha-circular-progress', 'ha-spinner', 'mwc-circular-progress']);
    const skelClasses = ['kc-skeleton', 'kc-skel-box', 'fg-skeleton', 'sh-skel-rows', 'cc-plot-skeleton'];

    function walk(node) {
        if (!node || busy) return;
        if (node.nodeType === 1) {
            const style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return;
            const tag = node.tagName.toLowerCase();
            const r = node.getBoundingClientRect();
            const visible = r.width > 0 && r.height > 0;

            if (visible && requiredTags.includes(tag)) {
                if (tag.startsWith('kraut-control-') && tag.endsWith('-card')) {
                    const impl = node.querySelector(`${tag}-impl`);
                    if (node.shadowRoot || (impl && impl.shadowRoot)) {
                        foundRequired.add(tag);
                    } else {
                        busy = true;
                        return;
                    }
                } else {
                    foundRequired.add(tag);
                }
            }

            if (visible && tag.startsWith('kraut-control-') && tag.endsWith('-card')) {
                const impl = node.querySelector(`${tag}-impl`);
                if (!node.shadowRoot && !(impl && impl.shadowRoot)) {
                    busy = true;
                    return;
                }
            }

            if (visible && node.getAttribute('aria-busy') === 'true') {
                busy = true;
                return;
            }
            if (visible && busyTags.has(tag)) {
                busy = true;
                return;
            }
            if (visible && skelClasses.some((cls) => node.classList.contains(cls))) {
                busy = true;
                return;
            }
            if (waitForImages && visible && tag === 'img') {
                if (!node.complete || node.naturalWidth === 0) {
                    busy = true;
                    return;
                }
            }
            if (waitForImages && visible && node.hasAttribute('data-media-path')) {
                const inObserverWindow = r.bottom >= -200 && r.top <= window.innerHeight + 200;
                if (inObserverWindow) {
                    const failed =
                        node.getAttribute('data-media-failed') === 'true'
                        || Boolean(
                            node.querySelector(
                                '[data-media-failed="true"], ha-icon[icon="mdi:image-broken-variant"]'
                            )
                        );
                    const img = tag === 'img' ? node : node.querySelector('img');
                    if (!failed && (!img || !img.complete || img.naturalWidth === 0)) {
                        busy = true;
                        return;
                    }
                }
            }
            if (
                waitForImages
                && visible
                && node.classList.contains('cam-thumb-placeholder')
                && node.getAttribute('data-media-failed') !== 'true'
            ) {
                busy = true;
                return;
            }
            if (!textMatched && requiredText && node.textContent && node.textContent.includes(requiredText)) {
                textMatched = true;
            }
            if (node.shadowRoot) walk(node.shadowRoot);
        }
        const children = node.children || [];
        for (const child of children) walk(child);
    }

    walk(scope);
    if (busy || !textMatched) return false;
    return requiredTags.every((t) => foundRequired.has(t));
}"""
)


async def _wait_for_paint(page: _PlaywrightPage) -> None:
    await page.evaluate(
        "() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )


async def _wait_for_view_ready(
    page: _PlaywrightPage,
    *,
    scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
    required_tags: tuple[str, ...] = (),
    required_text: str | None = None,
    wait_for_images: bool = True,
    timeout_ms: int = 20000,
) -> None:
    """Wait deterministically until shadow-DOM cards, images, charts, and fonts finish rendering."""
    await page.wait_for_function(
        _VIEW_READY_JS,
        arg={
            "scopeTags": list(scope_tags),
            "requiredTags": list(required_tags),
            "requiredText": required_text,
            "waitForImages": wait_for_images,
        },
        timeout=timeout_ms,
    )
    await page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
    await _wait_for_paint(page)


_MEASURE_CONTENT_BOTTOM_JS = (
    "({ scopeTags, leafSelectors }) => {\n"
    "    const vw = window.innerWidth;\n"
    "    const vh = window.innerHeight;\n"
    + _SHADOW_DOM_FIND_FIRST_JS
    + """
    const scope = findFirst(document, scopeTags) || document.body;
    let maxBottom = 0;

    function walk(node) {
        if (!node) return;
        if (node.nodeType === 1) {
            const style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return;
            const tag = node.tagName.toLowerCase();
            const matchesLeaf = leafSelectors.some((sel) => {
                if (sel.startsWith('.')) return node.classList.contains(sel.slice(1));
                return tag === sel;
            });
            if (matchesLeaf) {
                const r = node.getBoundingClientRect();
                // Ignore empty elements or full-viewport backdrop wrappers.
                if (
                    r.width > 20 &&
                    r.height > 12 &&
                    r.bottom > 0 &&
                    r.right > 0 &&
                    r.left < vw &&
                    !(r.top <= 4 && r.height >= vh - 8)
                ) {
                    if (r.bottom > maxBottom) maxBottom = r.bottom;
                }
            }
            if (node.shadowRoot) walk(node.shadowRoot);
        }
        const children = node.children || [];
        for (const child of children) walk(child);
    }

    walk(scope);
    if (maxBottom <= 0) {
        const r = scope.getBoundingClientRect();
        maxBottom = r.bottom;
    }
    return maxBottom;
}"""
)


async def _measure_content_bottom(
    page: _PlaywrightPage,
    *,
    scope_tags: tuple[str, ...],
    leaf_selectors: tuple[str, ...],
) -> float:
    """Measure the exact rendered bottom pixel across open Shadow DOM roots inside ``scope_tags``."""
    raw = await page.evaluate(
        _MEASURE_CONTENT_BOTTOM_JS,
        {"scopeTags": list(scope_tags), "leafSelectors": list(leaf_selectors)},
    )
    measured = _optional_finite_float(raw)
    if measured is None:
        raise RuntimeError(f"Non-finite content bottom measurement: {raw!r}")
    return measured


async def _wait_for_stable_bottom(
    page: _PlaywrightPage,
    *,
    scope_tags: tuple[str, ...],
    leaf_selectors: tuple[str, ...],
    interval_ms: int = 80,
    max_checks: int = 8,
) -> float:
    """Poll content bottom until two consecutive measurements agree within 2 px."""
    prev = await _measure_content_bottom(page, scope_tags=scope_tags, leaf_selectors=leaf_selectors)
    for _ in range(max_checks):
        await page.wait_for_timeout(interval_ms)
        cur = await _measure_content_bottom(
            page, scope_tags=scope_tags, leaf_selectors=leaf_selectors
        )
        if abs(cur - prev) <= 2.0 and cur > 0:
            return cur
        prev = cur
    return prev


@dataclass(slots=True)
class _WorkerState:
    """Tracks SPA initialization and current viewport on one reusable Playwright page."""

    page: _PlaywrightPage
    mode: str
    selected: set[str]
    submit_png: _PngSubmitter
    base_url: str = field(default_factory=lambda: BASE_URL)
    initialized: bool = False
    viewport_width: int = WIDTH_WIDE
    viewport_height: int = MEASURE_HEIGHT

    def __post_init__(self) -> None:
        self.base_url = _validate_base_url(self.base_url)

    def wants(self, shot_name: str) -> bool:
        return shot_name in self.selected

    async def ensure_viewport(self, width: int, height: int) -> None:
        if self.viewport_width != width or self.viewport_height != height:
            await self.page.set_viewport_size({"width": width, "height": height})
            self.viewport_width = width
            self.viewport_height = height
            await _wait_for_paint(self.page)

    async def navigate(
        self,
        path: str,
        *,
        scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
        required_tags: tuple[str, ...] = (),
        required_text: str | None = None,
        wait_for_images: bool = True,
    ) -> None:
        """Navigate via HA's client-side SPA router after the first cold load."""
        safe_path = _validate_api_path(path)
        await self.ensure_viewport(WIDTH_WIDE, MEASURE_HEIGHT)
        was_initialized = self.initialized
        if not was_initialized:
            await self.page.goto(f"{self.base_url}{safe_path}", wait_until="domcontentloaded")
            self.initialized = True
        else:
            await self.page.evaluate(
                """(targetPath) => {
                    window.history.pushState(null, "", targetPath);
                    window.dispatchEvent(
                        new CustomEvent("location-changed", { detail: { replace: false } })
                    );
                }""",
                safe_path,
            )
            try:
                await self.page.wait_for_function(
                    "(p) => window.location.pathname === p",
                    arg=safe_path,
                    timeout=3000,
                )
            except Exception:  # noqa: BLE001  # Playwright timeout/error inherits from Exception.
                await self.page.goto(f"{self.base_url}{safe_path}", wait_until="domcontentloaded")

        try:
            await _wait_for_view_ready(
                self.page,
                scope_tags=scope_tags,
                required_tags=required_tags,
                required_text=required_text,
                wait_for_images=wait_for_images,
                timeout_ms=12000 if was_initialized else 20000,
            )
        except Exception:  # noqa: BLE001  # Playwright timeout/error inherits from Exception.
            # Fallback to a full navigation if HA's SPA router skipped re-mounting a view.
            await self.page.goto(f"{self.base_url}{safe_path}", wait_until="domcontentloaded")
            await _wait_for_view_ready(
                self.page,
                scope_tags=scope_tags,
                required_tags=required_tags,
                required_text=required_text,
                wait_for_images=wait_for_images,
                timeout_ms=20000,
            )
        await _dismiss_http_confirm_if_present(self.page)

    async def capture_fitted(
        self,
        shot_name: str,
        *,
        width: int = WIDTH_WIDE,
        scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
        leaf_selectors: tuple[str, ...] = ("ha-card", "hui-card", "hui-grid-section"),
        pad_bottom: int = FIT_PAD_BOTTOM,
        min_height: int = 440,
        max_height: int = MEASURE_HEIGHT,
    ) -> None:
        """Measure true content height and capture via single-pass clip without double reflow."""
        await self.ensure_viewport(width, max_height)
        bottom = await _wait_for_stable_bottom(
            self.page, scope_tags=scope_tags, leaf_selectors=leaf_selectors
        )
        target_h = max(min_height, min(max_height, math.ceil(bottom) + pad_bottom))
        output_path = OUTPUT_DIR / f"{shot_name}-{self.mode}.webp"
        png_bytes = await self.page.screenshot(
            clip={"x": 0.0, "y": 0.0, "width": float(width), "height": float(target_h)},
            animations="disabled",
        )
        self.submit_png(png_bytes, output_path)

    async def capture_card_crop(
        self,
        card_selector: str,
        shot_name: str,
        *,
        width: int = WIDTH_CARD,
        include_section: bool = True,
        include_preceding_heading: bool = False,
        pad: int = 8,
    ) -> None:
        """Capture a single card, card+heading pair, or grid section cleanly across Shadow DOM."""
        await self.ensure_viewport(width, MEASURE_HEIGHT)
        card = self.page.locator(card_selector).first
        await card.wait_for(timeout=20000)
        await _wait_for_paint(self.page)
        await self.page.wait_for_timeout(120)
        raw_box = await card.evaluate(
            """(el, opts) => {
                function findAncestorAcrossShadow(node, tagName) {
                    let cur = node;
                    while (cur) {
                        if (cur.nodeType === 1 && cur.tagName.toLowerCase() === tagName) return cur;
                        if (cur.parentElement) {
                            cur = cur.parentElement;
                        } else {
                            const root = cur.getRootNode && cur.getRootNode();
                            cur = root && root.host ? root.host : null;
                        }
                    }
                    return null;
                }
                if (opts.includePrecedingHeading) {
                    const huiCard = findAncestorAcrossShadow(el, 'hui-card') || el;
                    const rCard = huiCard.getBoundingClientRect();
                    const prev = huiCard.previousElementSibling;
                    const rPrev = prev ? prev.getBoundingClientRect() : rCard;
                    const top = Math.min(rPrev.y, rCard.y);
                    const bottom = Math.max(rPrev.bottom, rCard.bottom);
                    return { x: rCard.x, y: top, width: rCard.width, height: bottom - top };
                }
                const target = opts.includeSection
                    ? (findAncestorAcrossShadow(el, 'hui-grid-section') || el)
                    : el;
                const r = target.getBoundingClientRect();
                return { x: r.x, y: r.y, width: r.width, height: r.height };
            }""",
            {
                "includeSection": include_section,
                "includePrecedingHeading": include_preceding_heading,
            },
        )
        box = _parse_bounding_box(raw_box, context=f"card crop {shot_name}")
        clip_y = max(0.0, box["y"] - float(pad))
        clip_h = min(float(MEASURE_HEIGHT) - clip_y, box["height"] + float(pad) * 2.0)
        if clip_h <= 0.0:
            raise RuntimeError(f"Degenerate card crop height ({clip_h}) for {shot_name}: {box}")
        output_path = OUTPUT_DIR / f"{shot_name}-{self.mode}.webp"
        png_bytes = await self.page.screenshot(
            clip={
                "x": 0.0,
                "y": clip_y,
                "width": float(width),
                "height": clip_h,
            },
            animations="disabled",
        )
        self.submit_png(png_bytes, output_path)

    async def capture_dialog_crop(self, shot_name: str, *, width: int = WIDTH_DIALOG) -> None:
        """Crop tightly and symmetrically around an active Home Assistant dialog."""
        dialog_vh = 1400
        await self.ensure_viewport(width, dialog_vh)
        await _wait_for_paint(self.page)
        await self.page.wait_for_timeout(120)
        raw_box = await self.page.evaluate(
            """() => {
                const targets = ['ha-dialog', 'ha-adaptive-dialog', 'wa-dialog'];
                const queue = [document];
                let best = null;
                while (queue.length) {
                    const node = queue.shift();
                    if (!node) continue;
                    if (node.nodeType === 1) {
                        const tag = node.tagName.toLowerCase();
                        if (
                            targets.includes(tag) ||
                            node.classList.contains('mdc-dialog__surface') ||
                            node.classList.contains('dialog')
                        ) {
                            const r = node.getBoundingClientRect();
                            if (r.width >= 320 && r.height >= 260 && r.width < window.innerWidth - 20) {
                                if (!best || (r.width * r.height < best.width * best.height)) {
                                    best = { x: r.x, y: r.y, width: r.width, height: r.height };
                                }
                            }
                        }
                        if (node.shadowRoot) queue.push(node.shadowRoot);
                    }
                    const children = node.children || [];
                    for (const child of children) queue.push(child);
                }
                return best;
            }"""
        )
        output_path = OUTPUT_DIR / f"{shot_name}-{self.mode}.webp"
        if raw_box is None:
            await self.ensure_viewport(width, 760)
            png_bytes = await self.page.screenshot(animations="disabled")
            self.submit_png(png_bytes, output_path)
            return

        box = _parse_bounding_box(raw_box, context=f"dialog crop {shot_name}")
        margin = 20.0
        clip_x = max(0.0, box["x"] - margin)
        clip_y = max(0.0, box["y"] - margin)
        clip_w = min(float(width) - clip_x, box["width"] + margin * 2.0)
        clip_h = min(float(dialog_vh) - clip_y, box["height"] + margin * 2.0)
        if clip_w <= 0.0 or clip_h <= 0.0:
            await self.ensure_viewport(width, 760)
            png_bytes = await self.page.screenshot(animations="disabled")
            self.submit_png(png_bytes, output_path)
            return

        png_bytes = await self.page.screenshot(
            clip={"x": clip_x, "y": clip_y, "width": clip_w, "height": clip_h},
            animations="disabled",
        )
        self.submit_png(png_bytes, output_path)


async def _capture_group_tents(worker: _WorkerState) -> None:
    """Capture Overview, Flower Tent 1 (+ camera & irrigation crops), and Drying Tent."""
    if worker.wants("dashboard-overview"):
        await worker.navigate(
            "/kraut-control/overview",
            required_tags=("kraut-control-overview-card",),
        )
        await worker.capture_fitted("dashboard-overview")

    if any(
        worker.wants(name)
        for name in ("dashboard-tent", "dashboard-camera", "dashboard-irrigation")
    ):
        await worker.navigate(
            "/kraut-control/flower_tent_1",
            required_tags=("kraut-control-camera-card", "kraut-control-irrigation-card"),
        )
        if worker.wants("dashboard-tent"):
            await worker.capture_fitted("dashboard-tent")
        if worker.wants("dashboard-camera"):
            await worker.capture_card_crop(
                "kraut-control-camera-card",
                "dashboard-camera",
                include_section=False,
                include_preceding_heading=True,
            )
        if worker.wants("dashboard-irrigation"):
            await worker.capture_card_crop(
                "kraut-control-irrigation-card",
                "dashboard-irrigation",
                include_section=False,
                include_preceding_heading=True,
            )

    if worker.wants("dashboard-drying"):
        await worker.navigate(
            "/kraut-control/drying_tent_60_60",
            required_tags=("kraut-control-curing-card",),
        )
        await worker.capture_fitted("dashboard-drying")


async def _capture_group_subviews(worker: _WorkerState, *, entry1_id: str) -> None:
    """Capture Journal, Regulated Devices, Lung Room, and Admin Settings Hub."""
    if worker.wants("subview-journal"):
        await worker.navigate(
            "/kraut-control/flower_tent_1-journal",
            required_tags=("kraut-control-journal-card", "kraut-control-run-card"),
        )
        show_all_btn = worker.page.locator('[data-show-all="true"]').first
        if await show_all_btn.count() > 0:
            await show_all_btn.click()
            await _wait_for_view_ready(
                worker.page,
                required_tags=("kraut-control-journal-card", "kraut-control-run-card"),
            )
        await worker.capture_fitted("subview-journal")

    if worker.wants("subview-devices"):
        await worker.navigate(
            "/kraut-control/flower_tent_1-devices",
            required_tags=("kraut-control-actuators-card",),
        )
        await worker.capture_fitted("subview-devices")

    if worker.wants("dashboard-lung-room"):
        await worker.navigate(
            "/kraut-control/lung-rooms",
            required_tags=(
                "kraut-control-status-card",
                "kraut-control-actuators-card",
                "kraut-control-climate-chart-card",
            ),
        )
        await worker.capture_fitted("dashboard-lung-room")

    if worker.wants("dashboard-settings"):
        await worker.navigate(
            "/kraut-control/settings",
            required_tags=("kraut-control-settings-card",),
        )
        scope_sel = worker.page.locator("[data-scope-select]").first
        if await scope_sel.count() > 0:
            await scope_sel.select_option(entry1_id)
            await _wait_for_paint(worker.page)
        climate_tab = worker.page.locator('[data-nav-tab="group:climate_vpd"]').first
        if await climate_tab.count() > 0:
            await climate_tab.click()
            await _wait_for_view_ready(
                worker.page,
                scope_tags=("kraut-control-settings-card",),
            )
        await worker.capture_fitted(
            "dashboard-settings",
            scope_tags=("kraut-control-settings-card",),
            leaf_selectors=(
                "ha-card",
                ".sh-rail",
                ".sh-detail",
                ".sh-group",
                ".sh-inactive-block",
                ".sh-hardware-block",
                ".sh-unconfigured",
            ),
        )


@dataclass(slots=True)
class _AiCheckGate:
    """Serialize AI Grow Check calls across parallel themes honoring backend 2s cooldown."""

    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    last_started: float | None = None
    min_interval_s: float = 2.2

    async def acquire_slot(self) -> None:
        if self.last_started is not None:
            wait_s = self.min_interval_s - (time.monotonic() - self.last_started)
            if wait_s > 0.0:
                await asyncio.sleep(wait_s)
        self.last_started = time.monotonic()


async def _capture_ai_check_tab(worker: _WorkerState, ai_gate: _AiCheckGate) -> None:
    await worker.page.locator("#tab-ai_check").first.click()
    await worker.page.locator(".ai-workspace").first.wait_for(timeout=15000)
    await worker.page.locator('[data-ai-chip="climate"]').first.click()
    # Backend enforces single-flight + 2.0s cooldown per growbox (AI_MIN_REQUEST_INTERVAL_SECONDS).
    async with ai_gate.lock:
        await ai_gate.acquire_slot()
        await worker.page.locator("#btn-run-ai").first.click()
        await worker.page.locator(".ai-result-box .ai-md").first.wait_for(timeout=15000)
    await _wait_for_view_ready(
        worker.page,
        scope_tags=("kraut-control-field-guide-card",),
    )
    await worker.capture_fitted(
        "field-guide-ai-check",
        scope_tags=("kraut-control-field-guide-card",),
        leaf_selectors=("ha-card", ".fg-footer", ".fg-support"),
    )


async def _capture_group_field_guide(
    worker: _WorkerState,
    *,
    ai_gate: _AiCheckGate,
) -> None:
    """Capture all selected Interactive Field Guide tabs + AI Grow Check on one page."""
    tabs: tuple[tuple[str, str], ...] = (
        ("tab-diagnostics", "field-guide-diagnostics"),
        ("tab-calculators", "field-guide-calculators"),
        ("tab-targets", "field-guide-targets"),
        ("tab-chapters", "field-guide-handbook"),
        ("tab-setup", "field-guide-setup"),
    )
    wants_ai = worker.wants("field-guide-ai-check")
    if not wants_ai and not any(worker.wants(name) for _, name in tabs):
        return

    await worker.navigate(
        "/kraut-control/field-guide",
        required_tags=("kraut-control-field-guide-card",),
    )
    await worker.page.locator("#tab-diagnostics").first.wait_for(timeout=20000)

    # Stagger Light (AI first) vs Dark (AI last) so the backend 2s cooldown overlaps
    # naturally with the 5 other Field Guide tabs instead of adding idle wait time.
    if wants_ai and worker.mode == "light":
        await _capture_ai_check_tab(worker, ai_gate)

    for tab_id, shot_name in tabs:
        if not worker.wants(shot_name):
            continue
        await worker.page.locator(f"#{tab_id}").first.click()
        await _wait_for_view_ready(
            worker.page,
            scope_tags=("kraut-control-field-guide-card",),
        )
        await worker.capture_fitted(
            shot_name,
            scope_tags=("kraut-control-field-guide-card",),
            leaf_selectors=("ha-card", ".fg-footer", ".fg-support"),
        )

    if wants_ai and worker.mode != "light":
        await _capture_ai_check_tab(worker, ai_gate)


async def _capture_group_config(worker: _WorkerState, *, device_map: dict[str, str]) -> None:
    """Capture Device pages, Integration Overview, and Setup Step 1 dialog without double load."""
    for dev_name, shot_name, max_h in (
        ("Flower Tent 1", "device-growbox", MEASURE_HEIGHT),
        ("Coco Drip Zone", "device-irrigation-zone", 1800),
    ):
        if not worker.wants(shot_name):
            continue
        dev_id = device_map.get(dev_name)
        if not dev_id:
            continue
        await worker.navigate(
            f"/config/devices/device/{dev_id}",
            scope_tags=("ha-config-device-page",),
            required_text=dev_name,
        )
        await worker.capture_fitted(
            shot_name,
            scope_tags=("ha-config-device-page",),
            leaf_selectors=("ha-card", "ha-device-entities-card"),
            max_height=max_h,
        )

    wants_overview = worker.wants("integration-overview")
    wants_setup = worker.wants("setup-step1")
    if not (wants_overview or wants_setup):
        return

    await worker.navigate(
        "/config/integrations/integration/kraut_control",
        scope_tags=("ha-config-integration-page",),
        required_text="Add Lung Room",
    )
    if wants_overview:
        await worker.capture_fitted(
            "integration-overview",
            scope_tags=("ha-config-integration-page",),
            leaf_selectors=("ha-card", "ha-expansion-panel", "ha-config-entry-row"),
        )

    if wants_setup:
        await worker.ensure_viewport(WIDTH_DIALOG, 1400)
        add_btn = (
            worker.page.get_by_role("button", name="Add service")
            .or_(worker.page.get_by_role("button", name="Add device"))
            .or_(worker.page.get_by_role("button", name="Add entry"))
            .or_(worker.page.get_by_role("button", name="Add hub"))
        )
        await add_btn.first.click()
        await worker.page.get_by_text("Tent temperature sensor").first.wait_for(timeout=15000)
        name_input = worker.page.locator('input[name="name"]').first
        try:
            if await name_input.is_visible(timeout=2000):
                await name_input.fill("Flower Tent 2")
                await _wait_for_paint(worker.page)
        except Exception:  # noqa: BLE001  # Playwright timeout/error inherits from Exception.
            pass
        await worker.capture_dialog_crop("setup-step1")


def _audit_dark_rgb(name: str, rgb: Image.Image) -> _AuditRow | None:
    """Measure trailing uniform-color rows at the bottom of a dark-mode image using row bytes."""
    if not name.endswith("-dark.webp"):
        return None
    w, h = rgb.size
    if w <= 0 or h <= 0:
        return None
    raw = rgb.tobytes()
    stride = w * 3
    bg = raw[(h * stride) - 3 : h * stride]
    step = max(1, w // 40)
    sample_offsets = tuple(x * 3 for x in range(0, w, step))
    empty_bottom = 0
    for y in range(h - 1, -1, -1):
        row_start = y * stride
        if all(raw[row_start + off : row_start + off + 3] == bg for off in sample_offsets):
            empty_bottom += 1
        else:
            break
    return (name, w, h, empty_bottom)


def _encode_rgb_webp_and_audit(img: Image.Image, name: str) -> tuple[bytes, _AuditRow | None]:
    """Encode an open Pillow image to lossless RGB WebP bytes and run the dark framing audit."""
    rgb = img.convert("RGB")
    buf = io.BytesIO()
    rgb.save(
        buf,
        format="WEBP",
        lossless=True,
        quality=WEBP_LOSSLESS_QUALITY,
        method=WEBP_LOSSLESS_METHOD,
    )
    return buf.getvalue(), _audit_dark_rgb(name, rgb)


def _encode_webp_and_audit_worker(png_bytes: bytes, path_str: str) -> _EncodeResult:
    """Top-level picklable worker: encode raw PNG bytes to lossless RGB WebP and audit framing."""
    path = Path(path_str)
    if not png_bytes:
        raise ValueError(f"Empty PNG payload for {path.name}")
    _ensure_regular_or_missing(path)
    try:
        with Image.open(io.BytesIO(png_bytes)) as img:
            data, audit = _encode_rgb_webp_and_audit(img, path.name)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise RuntimeError(f"Failed to encode WebP {path.name}: {exc}") from exc
    _write_bytes_atomically(path, data)
    return len(png_bytes), len(data), audit


def _reoptimize_webp_and_audit_worker(path_str: str) -> _EncodeResult:
    """Top-level picklable worker: re-encode an existing WebP losslessly and audit dark framing."""
    path = Path(path_str)
    before = _ensure_existing_regular_file(path).st_size
    try:
        with Image.open(path) as img:
            data, audit = _encode_rgb_webp_and_audit(img, path.name)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise RuntimeError(f"Failed to re-optimize WebP {path.name}: {exc}") from exc
    if len(data) < before:
        _write_bytes_atomically(path, data)
        return before, len(data), audit
    return before, before, audit


def _create_image_executor() -> ProcessPoolExecutor:
    """Use a process pool to encode lossless WebP across CPU cores without GIL contention."""
    max_workers = max(1, min(os.cpu_count() or 4, 8))
    return ProcessPoolExecutor(max_workers=max_workers)


def _report_optimization_and_audit(results: Sequence[_EncodeResult]) -> None:
    if not results:
        return
    total_before = sum(b for b, _, _ in results)
    total_after = sum(a for _, a, _ in results)
    saved_pct = (100.0 * (total_before - total_after) / total_before) if total_before else 0.0
    print(
        f"Encoded {len(results)} WebPs (lossless RGB): "
        f"{total_before / 1024:.0f} KB -> {total_after / 1024:.0f} KB (-{saved_pct:.0f}%)"
    )
    audits = sorted((a for _, _, a in results if a is not None), key=lambda item: item[0])
    if audits:
        print("Screenshot framing audit (dark mode):")
        for name, w, h, empty_bottom in audits:
            flag = " [WARN: >80px blank bottom]" if empty_bottom > 80 else ""
            print(f"  {name:<39} {w:4d}x{h:<4d} (bottom margin ~{empty_bottom:3d}px){flag}")


def _list_regular_theme_webps(directory: Path) -> list[Path]:
    """Return sorted regular light/dark WebP files in ``directory``, ignoring symlinks."""
    _ensure_existing_directory(directory)
    targets: list[Path] = []
    for candidate in sorted(directory.glob("*.webp")):
        if not candidate.name.endswith(("-light.webp", "-dark.webp")):
            continue
        try:
            _ensure_existing_regular_file(candidate)
        except OSError, ValueError:
            continue
        targets.append(candidate)
    return targets


def _optimize_screenshots(directory: Path | None = None) -> None:
    """Losslessly re-optimize and audit all generated light/dark WebP screenshots in parallel."""
    target_dir = OUTPUT_DIR if directory is None else directory
    targets = _list_regular_theme_webps(target_dir)
    if not targets:
        return
    with _create_image_executor() as executor:
        results = list(executor.map(_reoptimize_webp_and_audit_worker, (str(p) for p in targets)))
    _report_optimization_and_audit(results)


async def _create_theme_context(
    browser: _PlaywrightBrowser,
    tokens: _TokenBundle,
    *,
    dark: bool,
    base_url: str | None = None,
) -> _PlaywrightContext:
    ctx = await browser.new_context(
        viewport={"width": WIDTH_WIDE, "height": MEASURE_HEIGHT},
        device_scale_factor=1,
        color_scheme="dark" if dark else "light",
        reduced_motion="reduce",
        timezone_id=DEMO_TIMEZONE,
        locale="en-US",
    )
    try:
        await _inject_auth(ctx, tokens, dark=dark, base_url=base_url)
    except BaseException:
        await ctx.close()
        raise
    return ctx


def _select_group_tasks(
    selected: set[str],
    *,
    entry1_id: str,
    device_map: dict[str, str],
    ai_gate: _AiCheckGate,
) -> list[_GroupTask]:
    """Build capture group coroutines only for groups that contain at least one selected shot."""
    tasks: list[_GroupTask] = []
    if not selected.isdisjoint(_GROUP_TENTS_SHOTS):
        tasks.append(_capture_group_tents)
    if not selected.isdisjoint(_GROUP_SUBVIEWS_SHOTS):
        tasks.append(partial(_capture_group_subviews, entry1_id=entry1_id))
    if not selected.isdisjoint(_GROUP_FIELD_GUIDE_SHOTS):
        tasks.append(partial(_capture_group_field_guide, ai_gate=ai_gate))
    if not selected.isdisjoint(_GROUP_CONFIG_SHOTS):
        tasks.append(partial(_capture_group_config, device_map=device_map))
    return tasks


async def _capture_theme_parallel(
    context: _PlaywrightContext,
    *,
    mode: str,
    entry1_id: str,
    device_map: dict[str, str],
    selected: set[str],
    workers_per_theme: int,
    submit_png: _PngSubmitter,
    ai_gate: _AiCheckGate,
) -> None:
    """Run selected view groups across ``workers_per_theme`` reusable SPA pages."""
    group_tasks = _select_group_tasks(
        selected, entry1_id=entry1_id, device_map=device_map, ai_gate=ai_gate
    )
    if not group_tasks:
        return

    queue: asyncio.Queue[_GroupTask] = asyncio.Queue()
    for task_fn in group_tasks:
        queue.put_nowait(task_fn)

    async def _run_worker() -> None:
        page = await context.new_page()
        try:
            # Pin Date.now() / new Date() in Chromium without freezing timers or WS heartbeats.
            await page.clock.set_fixed_time(DEMO_FIXED_NOW)
            worker = _WorkerState(page=page, mode=mode, selected=selected, submit_png=submit_png)
            while True:
                try:
                    task_fn = queue.get_nowait()
                except asyncio.QueueEmpty:
                    break
                await task_fn(worker)
        finally:
            await page.close()

    num_pages = max(1, min(workers_per_theme, len(group_tasks)))
    await asyncio.gather(*(_run_worker() for _ in range(num_pages)))


async def _capture_all_async(
    contexts: Mapping[str, _PlaywrightContext],
    *,
    entry1_id: str,
    device_map: dict[str, str],
    selected: set[str],
    workers_per_theme: int,
    image_executor: ProcessPoolExecutor,
) -> tuple[float, float]:
    """Capture selected themes in parallel while pipelining lossless WebP encoding."""
    await asyncio.to_thread(OUTPUT_DIR.mkdir, parents=True, exist_ok=True)
    await asyncio.to_thread(_ensure_existing_directory, OUTPUT_DIR)
    futures: list[Future[_EncodeResult]] = []

    def _submit(png_bytes: bytes, path: Path) -> None:
        futures.append(image_executor.submit(_encode_webp_and_audit_worker, png_bytes, str(path)))

    t_cap_start = time.monotonic()
    theme_names = ", ".join(contexts.keys())
    print(
        f"Capturing {len(selected)} view(s) in {theme_names} mode "
        f"({workers_per_theme} worker page(s)/theme)..."
    )
    ai_gate = _AiCheckGate()
    try:
        await asyncio.gather(
            *(
                _capture_theme_parallel(
                    ctx,
                    mode=mode,
                    entry1_id=entry1_id,
                    device_map=device_map,
                    selected=selected,
                    workers_per_theme=workers_per_theme,
                    submit_png=_submit,
                    ai_gate=ai_gate,
                )
                for mode, ctx in contexts.items()
            )
        )
        capture_elapsed = time.monotonic() - t_cap_start

        t_opt_wait = time.monotonic()
        results = [await asyncio.to_thread(fut.result) for fut in futures]
        opt_wait_elapsed = time.monotonic() - t_opt_wait
    except BaseException:
        for fut in futures:
            fut.cancel()
        raise
    _report_optimization_and_audit(results)
    return capture_elapsed, opt_wait_elapsed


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
            "text": spec.text,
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

    # Remove REPO_ROOT from sys.path so Home Assistant resolves `custom_components`
    # from `config_dir` (which holds both the kraut_control symlink and demo_ai_task).
    repo_str = str(REPO_ROOT)
    sys.path[:] = [p for p in sys.path if p not in ("", repo_str)]

    # tick=True preserves asyncio, OAuth tokens, Recorder flushes, and coordinator ticks while
    # anchoring wall-clock time to DEMO_FIXED_NOW; monotonic clocks remain untouched.
    with time_machine.travel(iso_timestamp, tick=True):
        sys.argv = ["hass", "-c", config_dir]
        return int(ha_main() or 0)


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`_parse_args`."""

    optimize_only: bool = False
    workers: int = DEFAULT_WORKERS_PER_THEME
    theme: str = "both"
    only: list[str]
    run_demo_hass: list[str] | None = None

    def __init__(self) -> None:
        super().__init__()
        self.only = []


def _build_arg_parser() -> argparse.ArgumentParser:
    """Build a strict CLI argument parser with prefix abbreviation disabled."""
    parser = argparse.ArgumentParser(
        description="Generate deterministic KrautControl README screenshots via local HA + Playwright.",
        allow_abbrev=False,
    )
    parser.add_argument(
        "--optimize-only",
        action="store_true",
        help="Losslessly re-optimize existing light/dark WebPs and run framing audit without HA.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=DEFAULT_WORKERS_PER_THEME,
        help=f"Parallel Playwright worker pages per theme (default: {DEFAULT_WORKERS_PER_THEME}).",
    )
    parser.add_argument(
        "--theme",
        choices=("both", "light", "dark"),
        default="both",
        help="Theme(s) to capture (default: both).",
    )
    parser.add_argument(
        "--only",
        action="append",
        default=[],
        help=(
            "Restrict capture to matching screenshot base names (glob or substring, repeatable "
            "or comma-separated, e.g. --only dashboard-tent --only 'field-guide-*')."
        ),
    )
    parser.add_argument(
        "--run-demo-hass",
        nargs=2,
        metavar=("CONFIG_DIR", "ISO_TIMESTAMP"),
        help=argparse.SUPPRESS,
    )
    return parser


def _parse_args(argv: Sequence[str] | None = None) -> _CliArgs:
    parser = _build_arg_parser()
    return parser.parse_args(argv, namespace=_CliArgs())


def _clamp_workers(raw_workers: int) -> int:
    """Clamp requested parallel Playwright pages per theme to ``[1, 6]``."""
    return max(MIN_WORKERS_PER_THEME, min(MAX_WORKERS_PER_THEME, int(raw_workers)))


def _resolve_themes(theme: str) -> tuple[tuple[str, bool], ...]:
    """Map CLI ``--theme`` selection to ordered ``(mode, dark)`` pairs."""
    if theme == "both":
        return (("light", False), ("dark", True))
    if theme in {"light", "dark"}:
        return ((theme, theme == "dark"),)
    raise ValueError(f"Unsupported theme: {theme!r}")


def _resolve_selected_shots(only_filters: Sequence[str]) -> set[str]:
    if not only_filters:
        return set(ALL_SHOT_NAMES)
    patterns = [part.strip() for raw in only_filters for part in raw.split(",") if part.strip()]
    if not patterns:
        return set(ALL_SHOT_NAMES)
    matched = {
        name
        for name in ALL_SHOT_NAMES
        if any(fnmatch.fnmatch(name, pat) or pat in name for pat in patterns)
    }
    if not matched:
        raise ValueError(
            f"--only patterns {patterns!r} matched no screenshots. "
            f"Valid names: {', '.join(ALL_SHOT_NAMES)}"
        )
    return matched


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
    await _seed_drying_tent_state(client, entry2_id)
    await _wait_for_populated_states(client, ["sensor.drying_tent_60_60_leaf_vpd"])
    await _create_demo_automations(client)
    device_map = await _ensure_grow_room_area_and_device_map(client)
    await _seed_demo_journal_and_metadata(client)
    return device_map


async def _close_browser_resources(
    browser: _PlaywrightBrowser | None,
    contexts: Mapping[str, _PlaywrightContext],
    *,
    suppress_errors: bool = False,
) -> None:
    """Close every created Playwright context and browser without leaving Chromium orphaned."""
    first_error: Exception | None = None
    for ctx in contexts.values():
        try:
            await ctx.close()
        except Exception as exc:  # noqa: BLE001  # Playwright close errors inherit from Exception.
            if first_error is None:
                first_error = exc
    if browser is not None:
        try:
            await browser.close()
        except Exception as exc:  # noqa: BLE001  # Playwright close errors inherit from Exception.
            if first_error is None:
                first_error = exc
    if first_error is not None and not suppress_errors:
        raise first_error


async def _run_demo_session(
    *,
    selected: set[str],
    themes: tuple[tuple[str, bool], ...],
    workers_per_theme: int,
    t_total_start: float,
    check_process: Callable[[], int | None] | None = None,
) -> None:
    timeout = aiohttp.ClientTimeout(total=30)
    connector = aiohttp.TCPConnector(limit=16)
    async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
        client = _DemoClient(session=session)
        try:
            print("Starting local Home Assistant demo instance...")
            await _wait_for_ha(client, timeout_s=90.0, check_process=check_process)
            t_ha_ready = time.monotonic()

            print("Completing onboarding...")
            tokens = await _complete_onboarding(client)
            print("Waiting for mock entities...")
            await _wait_for_entities(
                client,
                [
                    "sensor.tent_1_temperature",
                    "sensor.tent_1_humidity",
                    "sensor.tent_1_lower_temperature",
                    "sensor.tent_1_lower_humidity",
                    "sensor.tent_1_co2",
                    "light.grow_light",
                    "fan.exhaust_fan",
                    "switch.humidifier",
                    "switch.dehumidifier",
                    "switch.irrigation_pump",
                    "sensor.tent_1_reservoir_ec",
                    "sensor.tent_1_reservoir_ph",
                    "sensor.tent_1_reservoir_water_temp",
                    "sensor.jar_1_humidity",
                    "sensor.jar_2_humidity",
                    "sensor.lung_room_temperature",
                    "binary_sensor.window",
                    "fan.room_ventilation",
                ],
            )
            print("Creating demo hops camera & offline AI advisor...")
            camera_entity_id, _ = await asyncio.gather(
                _create_demo_camera(client),
                _create_demo_ai_task(client),
            )
            print("Configuring Flower Tent 1 & seeding 95-day (Flower Day 59) run history...")
            entry1_id = await _create_tent_1_entry(client, camera_entity_id=camera_entity_id)
            await _wait_for_populated_states(
                client,
                [
                    "sensor.flower_tent_1_leaf_vpd",
                    "sensor.coco_drip_zone_irrigation_status",
                ],
            )
            await _seed_multi_phase_run_history(client, entry1_id, camera_entity_id)
            await _wait_for_populated_states(
                client,
                [
                    "sensor.flower_tent_1_leaf_vpd",
                    "sensor.coco_drip_zone_irrigation_status",
                ],
            )
            await _run_tending_buttons(client)

            # Start the real 12s bounded irrigation pulse early and overlap all remaining
            # setup work + Chromium/context startup behind it.
            await client.http_json(
                "POST",
                "/api/services/button/press",
                {"entity_id": "button.coco_drip_zone_water_now_bounded_pulse"},
            )
            pulse_started = time.monotonic()

            pw_factory = _load_async_playwright()
            async with pw_factory() as pw:
                with _create_image_executor() as image_executor:
                    browser: _PlaywrightBrowser | None = None
                    contexts: dict[str, _PlaywrightContext] = {}

                    async def _launch_browser_and_contexts() -> None:
                        nonlocal browser
                        browser = await pw.chromium.launch(headless=True)
                        for mode, dark in themes:
                            contexts[mode] = await _create_theme_context(
                                browser, tokens, dark=dark, base_url=client.base_url
                            )

                    succeeded = False
                    try:
                        _, device_map, _ = await asyncio.gather(
                            _run_bounded_irrigation_pulse(client, pulse_started),
                            _run_overlapped_demo_setup(client),
                            _launch_browser_and_contexts(),
                        )
                        await _wait_for_populated_states(
                            client,
                            [
                                "sensor.flower_tent_1_leaf_vpd",
                                "sensor.drying_tent_60_60_canopy_temperature",
                                "sensor.drying_tent_60_60_leaf_vpd",
                            ],
                        )
                        await _wait_for_recorder_ready()
                        print("Seeding 24h Recorder history for sparkline graphs...")
                        await asyncio.to_thread(_seed_recorder_history)
                        t_seed_done = time.monotonic()

                        capture_s, opt_wait_s = await _capture_all_async(
                            contexts,
                            entry1_id=entry1_id,
                            device_map=device_map,
                            selected=selected,
                            workers_per_theme=workers_per_theme,
                            image_executor=image_executor,
                        )
                        succeeded = True
                    finally:
                        await _close_browser_resources(
                            browser, contexts, suppress_errors=not succeeded
                        )

            total_s = time.monotonic() - t_total_start
            print(
                f"Timings: HA boot {t_ha_ready - t_total_start:.1f}s | "
                f"seeding {t_seed_done - t_ha_ready:.1f}s | "
                f"capture {capture_s:.1f}s | "
                f"WebP wait {opt_wait_s:.1f}s | "
                f"total {total_s:.1f}s"
            )
            print(f"Done! Screenshots saved to {OUTPUT_DIR}")
        finally:
            await client.close()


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
    """Read at most the trailing ``max_bytes`` of a regular log file and redact secrets."""
    try:
        st = _ensure_existing_regular_file(log_path)
    except OSError, ValueError:
        return []
    start = max(0, st.st_size - max_bytes)
    try:
        with log_path.open("rb") as fh:
            if start:
                fh.seek(start)
            raw = fh.read(max_bytes)
    except OSError:
        return []
    text = _redact_secrets(raw.decode("utf-8", errors="replace"), secrets)
    lines = text.splitlines()
    return lines[-max_lines:] if max_lines > 0 else []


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


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for generating or re-optimizing KrautControl README screenshots."""
    args = _parse_args(argv)
    if args.run_demo_hass is not None:
        return _run_demo_hass(args.run_demo_hass[0], args.run_demo_hass[1])

    if args.optimize_only:
        t0 = time.monotonic()
        _optimize_screenshots(OUTPUT_DIR)
        print(f"Optimize-only finished in {time.monotonic() - t0:.2f}s")
        return 0

    try:
        selected = _resolve_selected_shots(args.only)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    themes = _resolve_themes(args.theme)
    workers_per_theme = _clamp_workers(args.workers)

    t_total_start = time.monotonic()
    _prepare_demo_dir()
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["TZ"] = DEMO_TIMEZONE

    # Stream HA output to a log file rather than an unread PIPE so verbose startup cannot deadlock.
    log_path = DEMO_CONFIG_DIR / "capture-hass.log"
    log_fh: TextIO | None = None
    proc: subprocess.Popen[str] | None = None
    try:
        log_fh = _open_log_file_safely(log_path)
        proc = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "tools.capture_screenshots",
                "--run-demo-hass",
                str(DEMO_CONFIG_DIR),
                DEMO_FIXED_NOW.isoformat(),
            ],
            cwd=str(REPO_ROOT),
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            text=True,
            close_fds=True,
            env=env,
        )
        asyncio.run(
            _run_demo_session(
                selected=selected,
                themes=themes,
                workers_per_theme=workers_per_theme,
                t_total_start=t_total_start,
                check_process=proc.poll,
            )
        )
        return 0
    except BaseException:
        if log_fh is not None:
            log_fh.flush()
        tail = _read_log_tail(log_path, max_lines=50)
        if tail:
            print("--- Last 50 lines of capture-hass.log ---", file=sys.stderr)
            print("\n".join(tail), file=sys.stderr)
        raise
    finally:
        try:
            if proc is not None:
                _terminate_process(proc)
        finally:
            if log_fh is not None:
                log_fh.close()
            _cleanup_demo_dir()


if __name__ == "__main__":
    raise SystemExit(main())
