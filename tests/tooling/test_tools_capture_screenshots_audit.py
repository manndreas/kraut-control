"""Comprehensive offline unit tests for ``tools/capture_screenshots.py``."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import io
import json
import os
import pickle
import runpy
import sqlite3
import stat
import subprocess
import sys
import time
import types
from collections.abc import Callable, Iterable, Mapping
from concurrent.futures import Future
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from types import TracebackType
from typing import TextIO
from unittest.mock import patch

import aiohttp
import pytest
from PIL import Image

from custom_components.kraut_control.binding_uniqueness import (
    tent_form_actuator_slots,
    validate_actuator_uniqueness,
)
from custom_components.kraut_control.bindings import (
    TENT_FORM_ACTUATOR_KEYS,
    form_draft_to_stored_bindings,
    iter_stored_device_bindings,
)
from custom_components.kraut_control.flows.helpers import (
    build_step_actuators_schema,
    build_step_climate_schema,
    build_step_user_schema,
)
from tools import _screenshots as screenshots_pkg
from tools import capture_screenshots as cs
from tools._screenshots import fixtures as ss_fixtures
from tools._screenshots import imaging as ss_imaging
from tools._screenshots import seeding as ss_seeding


def _make_png_bytes(
    width: int = 24,
    height: int = 24,
    *,
    top_color: tuple[int, int, int] = (20, 140, 80),
    bottom_color: tuple[int, int, int] = (18, 18, 18),
    bottom_rows: int = 4,
) -> bytes:
    """Create a deterministic in-memory PNG image with optional uniform bottom rows."""
    img = Image.new("RGB", (width, height), top_color)
    if bottom_rows > 0:
        for y in range(max(0, height - bottom_rows), height):
            for x in range(width):
                img.putpixel((x, y), bottom_color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _create_recorder_db(
    db_path: Path,
    entity_states: Mapping[str, list[tuple[str, float, int | None]]],
) -> None:
    """Create a minimal Home Assistant Recorder SQLite schema populated with rows."""
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "CREATE TABLE states_meta ("
            "metadata_id INTEGER PRIMARY KEY AUTOINCREMENT, "
            "entity_id TEXT UNIQUE NOT NULL)"
        )
        conn.execute(
            "CREATE TABLE states ("
            "state_id INTEGER PRIMARY KEY AUTOINCREMENT, "
            "state TEXT, "
            "last_changed_ts REAL, "
            "last_reported_ts REAL, "
            "last_updated_ts REAL, "
            "old_state_id INTEGER, "
            "attributes_id INTEGER, "
            "origin_idx INTEGER, "
            "metadata_id INTEGER NOT NULL)"
        )
        for entity_id, rows in entity_states.items():
            cur = conn.execute("INSERT INTO states_meta (entity_id) VALUES (?)", (entity_id,))
            meta_id = cur.lastrowid
            for state_val, ts, attr_id in rows:
                conn.execute(
                    "INSERT INTO states "
                    "(state, last_changed_ts, last_reported_ts, last_updated_ts, "
                    "attributes_id, origin_idx, metadata_id) "
                    "VALUES (?, ?, ?, ?, ?, 0, ?)",
                    (state_val, ts, ts, ts, attr_id, meta_id),
                )
        conn.commit()
    finally:
        conn.close()


class _FakeStreamContent:
    """Chunked async byte stream mimicking ``aiohttp.StreamReader``."""

    def __init__(self, chunks: list[bytes]) -> None:
        self._buf = bytearray(b"".join(chunks))
        self._chunks = list(chunks)

    async def read(self, n: int = -1) -> bytes:
        if not self._chunks:
            return b""
        chunk = self._chunks.pop(0)
        if n >= 0 and len(chunk) > n:
            head, tail = chunk[:n], chunk[n:]
            self._chunks.insert(0, tail)
            return head
        return chunk


class _FakeResponse:
    """Async context manager mimicking ``aiohttp.ClientResponse``."""

    def __init__(self, status: int, body: bytes | str | list[bytes]) -> None:
        self.status = status
        if isinstance(body, list):
            chunks = body
        elif isinstance(body, str):
            chunks = [body.encode("utf-8")]
        else:
            chunks = [body]
        self.content = _FakeStreamContent(chunks)

    async def __aenter__(self) -> _FakeResponse:
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> None:
        return None


class _FakeWebSocket:
    """Scriptable async WebSocket double mimicking ``aiohttp.ClientWebSocketResponse``."""

    def __init__(self, incoming: list[object | BaseException]) -> None:
        self._incoming: list[object | BaseException] = list(incoming)
        self.sent: list[dict[str, object]] = []
        self.closed = False
        self.close_calls = 0

    async def receive_json(self) -> object:
        if not self._incoming:
            raise RuntimeError("No more queued WebSocket messages")
        item = self._incoming.pop(0)
        if isinstance(item, BaseException):
            raise item
        return item

    async def send_json(self, data: dict[str, object]) -> None:
        self.sent.append(data)

    async def close(self) -> None:
        self.closed = True
        self.close_calls += 1


class _FakeHttpSession:
    """Scriptable double mimicking ``aiohttp.ClientSession``."""

    def __init__(
        self,
        *,
        http_handler: Callable[[str, str, object, dict[str, str] | None], _FakeResponse]
        | None = None,
        ws_factory: Callable[[str, int], _FakeWebSocket] | None = None,
    ) -> None:
        self._http_handler = http_handler
        self._ws_factory = ws_factory
        self.requests: list[tuple[str, str, object, dict[str, str] | None]] = []
        self.ws_connect_calls: list[tuple[str, int]] = []

    def request(
        self,
        method: str,
        url: str,
        *,
        json: object = None,
        headers: dict[str, str] | None = None,
    ) -> _FakeResponse:
        self.requests.append((method, url, json, headers))
        assert self._http_handler is not None
        return self._http_handler(method, url, json, headers)

    def post(
        self,
        url: str,
        *,
        json: object = None,
        data: object = None,
        headers: dict[str, str] | None = None,
    ) -> _FakeResponse:
        payload = json if json is not None else data
        self.requests.append(("POST", url, payload, headers))
        assert self._http_handler is not None
        return self._http_handler("POST", url, payload, headers)

    async def ws_connect(self, url: str, *, max_msg_size: int = 0) -> _FakeWebSocket:
        self.ws_connect_calls.append((url, max_msg_size))
        assert self._ws_factory is not None
        return self._ws_factory(url, max_msg_size)


class _SyncExecutor:
    """In-process executor implementing the ``ProcessPoolExecutor`` API without spawning children."""

    def __init__(self) -> None:
        self.submitted: int = 0
        self.cancelled_count: int = 0

    def __enter__(self) -> _SyncExecutor:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> None:
        return None

    def submit(self, fn: Callable[..., object], *args: object, **kwargs: object) -> Future[object]:
        self.submitted += 1
        fut: Future[object] = Future()
        try:
            fut.set_result(fn(*args, **kwargs))
        except BaseException as exc:  # noqa: BLE001
            fut.set_exception(exc)
        return fut

    def map(self, fn: Callable[[str], object], iterable: Iterable[str]) -> list[object]:
        return [fn(item) for item in iterable]


class _FakeClock:
    """Playwright page clock double."""

    def __init__(self, *, fail_with: Exception | None = None) -> None:
        self.fixed_times: list[datetime] = []
        self._fail_with = fail_with

    async def set_fixed_time(self, time: datetime) -> None:
        if self._fail_with is not None:
            raise self._fail_with
        self.fixed_times.append(time)


class _FakeLocator:
    """Playwright locator double supporting chaining and visibility/click tracking."""

    def __init__(
        self,
        page: _FakePage,
        selector: str,
        *,
        count_val: int = 1,
        visible_val: bool = True,
        is_visible_error: Exception | None = None,
        eval_result: object = None,
    ) -> None:
        self._page = page
        self.selector = selector
        self._count_val = count_val
        self._visible_val = visible_val
        self._is_visible_error = is_visible_error
        self._eval_result = eval_result

    @property
    def first(self) -> _FakeLocator:
        return self

    def or_(self, locator: cs._PlaywrightLocator) -> _FakeLocator:
        return self

    async def count(self) -> int:
        return self._count_val

    async def is_visible(self, *, timeout: float | None = None) -> bool:  # noqa: ASYNC109
        if self._is_visible_error is not None:
            raise self._is_visible_error
        return self._visible_val

    async def click(self) -> None:
        self._page.actions.append(("click", self.selector))

    async def wait_for(self, *, timeout: float | None = None) -> None:  # noqa: ASYNC109
        self._page.actions.append(("wait_for", self.selector))

    async def fill(self, value: str) -> None:
        self._page.actions.append(("fill", f"{self.selector}={value}"))

    async def select_option(self, value: str) -> object:
        self._page.actions.append(("select_option", f"{self.selector}={value}"))
        return [value]

    async def evaluate(self, expression: str, arg: object = None) -> object:
        self._page.actions.append(("locator_evaluate", self.selector))
        if callable(self._eval_result):
            return self._eval_result(arg)
        return self._eval_result


class _FakePage:
    """Playwright page double tracking navigations, viewports, waits, and screenshots."""

    def __init__(
        self,
        *,
        clock_error: Exception | None = None,
        bottom_sequence: list[object] | None = None,
        dialog_box: object = None,
        card_box: object = None,
        wait_fn_errors: list[Exception | None] | None = None,
        locator_overrides: Mapping[str, dict[str, object]] | None = None,
    ) -> None:
        self._clock = _FakeClock(fail_with=clock_error)
        self.closed = False
        self.viewports: list[dict[str, int]] = []
        self.gotos: list[tuple[str, str]] = []
        self.wait_fn_calls: list[tuple[str, object, float | None]] = []
        self.screenshots: list[tuple[dict[str, float] | None, str | None]] = []
        self.actions: list[tuple[str, str]] = []
        self._bottom_sequence: list[object] = (
            list(bottom_sequence) if bottom_sequence is not None else [900.0, 900.0]
        )
        self._dialog_box = dialog_box
        self._card_box = (
            card_box
            if card_box is not None
            else {"x": 10.0, "y": 40.0, "width": 520.0, "height": 300.0}
        )
        self._wait_fn_errors: list[Exception | None] = list(wait_fn_errors or [])
        self._locator_overrides = dict(locator_overrides or {})
        self._png_bytes = _make_png_bytes()

    @property
    def clock(self) -> _FakeClock:
        return self._clock

    async def close(self) -> None:
        self.closed = True

    async def set_viewport_size(self, viewport_size: dict[str, int]) -> None:
        self.viewports.append(dict(viewport_size))

    async def goto(self, url: str, *, wait_until: str) -> object:
        self.gotos.append((url, wait_until))
        return None

    async def evaluate(self, expression: str, arg: object = None) -> object:
        if "leafSelectors" in expression:
            if len(self._bottom_sequence) > 1:
                return self._bottom_sequence.pop(0)
            return self._bottom_sequence[0]
        if "ha-adaptive-dialog" in expression:
            return self._dialog_box
        if "pushState" in expression:
            self.actions.append(("pushState", str(arg)))
        return None

    async def wait_for_function(
        self,
        expression: str,
        *,
        arg: object = None,
        timeout: float | None = None,  # noqa: ASYNC109
    ) -> object:
        self.wait_fn_calls.append((expression, arg, timeout))
        if self._wait_fn_errors:
            err = self._wait_fn_errors.pop(0)
            if err is not None:
                raise err
        return True

    async def wait_for_timeout(self, timeout_ms: float, /) -> None:
        self.actions.append(("wait_for_timeout", str(timeout_ms)))

    async def screenshot(
        self,
        *,
        clip: dict[str, float] | None = None,
        animations: str | None = None,
    ) -> bytes:
        self.screenshots.append((dict(clip) if clip is not None else None, animations))
        return self._png_bytes

    def _make_locator(self, key: str) -> _FakeLocator:
        cfg = self._locator_overrides.get(key, {})
        count_val = cfg.get("count", 1)
        visible_val = cfg.get("visible", True)
        is_vis_err = cfg.get("is_visible_error")
        eval_res = cfg.get("eval_result", self._card_box)
        return _FakeLocator(
            self,
            key,
            count_val=count_val if isinstance(count_val, int) else 1,
            visible_val=visible_val if isinstance(visible_val, bool) else True,
            is_visible_error=is_vis_err if isinstance(is_vis_err, Exception) else None,
            eval_result=eval_res,
        )

    def locator(self, selector: str) -> _FakeLocator:
        return self._make_locator(selector)

    def get_by_role(self, role: str, *, name: str) -> _FakeLocator:
        return self._make_locator(f"role:{role}:{name}")

    def get_by_text(self, text: str) -> _FakeLocator:
        return self._make_locator(f"text:{text}")


class _FakeContext:
    """Playwright context double."""

    def __init__(
        self,
        *,
        init_script_error: Exception | None = None,
        close_error: Exception | None = None,
        page_factory: Callable[[], _FakePage] | None = None,
    ) -> None:
        self.init_scripts: list[str] = []
        self.pages: list[_FakePage] = []
        self.closed = False
        self._init_script_error = init_script_error
        self._close_error = close_error
        self._page_factory = page_factory or _FakePage

    async def add_init_script(self, script: str) -> None:
        if self._init_script_error is not None:
            raise self._init_script_error
        self.init_scripts.append(script)

    async def new_page(self) -> _FakePage:
        page = self._page_factory()
        self.pages.append(page)
        return page

    async def close(self) -> None:
        self.closed = True
        if self._close_error is not None:
            raise self._close_error


class _FakeBrowser:
    """Playwright browser double."""

    def __init__(
        self,
        *,
        context_factory: Callable[[dict[str, object]], _FakeContext] | None = None,
        close_error: Exception | None = None,
    ) -> None:
        self.contexts: list[_FakeContext] = []
        self.context_kwargs: list[dict[str, object]] = []
        self.closed = False
        self._context_factory = context_factory or (lambda _kw: _FakeContext())
        self._close_error = close_error

    async def new_context(
        self,
        *,
        viewport: dict[str, int],
        device_scale_factor: int,
        color_scheme: str,
        reduced_motion: str,
        timezone_id: str,
        locale: str,
    ) -> _FakeContext:
        kw: dict[str, object] = {
            "viewport": viewport,
            "device_scale_factor": device_scale_factor,
            "color_scheme": color_scheme,
            "reduced_motion": reduced_motion,
            "timezone_id": timezone_id,
            "locale": locale,
        }
        self.context_kwargs.append(kw)
        ctx = self._context_factory(kw)
        self.contexts.append(ctx)
        return ctx

    async def close(self) -> None:
        self.closed = True
        if self._close_error is not None:
            raise self._close_error


@dataclass
class _FakeProcess:
    """Scriptable ``subprocess.Popen`` double for lifecycle tests."""

    poll_result: int | None = None
    wait_outcomes: list[int | BaseException] = field(default_factory=lambda: [0])
    terminate_error: OSError | None = None
    kill_error: OSError | None = None
    terminated: bool = False
    killed: bool = False
    wait_timeouts: list[float | None] = field(default_factory=list)

    def poll(self) -> int | None:
        return self.poll_result

    def terminate(self) -> None:
        self.terminated = True
        if self.terminate_error is not None:
            raise self.terminate_error

    def kill(self) -> None:
        self.killed = True
        if self.kill_error is not None:
            raise self.kill_error

    def wait(self, timeout: float | None = None) -> int:
        self.wait_timeouts.append(timeout)
        if not self.wait_outcomes:
            return 0
        outcome = self.wait_outcomes.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome


# ---------------------------------------------------------------------------
# Public API, Constants, URL / Path / Entry ID / Secret Validation
# ---------------------------------------------------------------------------


def test_public_exports_and_shot_group_partition() -> None:
    """Public exports are explicit and the 4 capture groups partition all 19 shot names."""
    assert "main" in cs.__all__
    assert "ALL_SHOT_NAMES" in cs.__all__
    assert len(cs.ALL_SHOT_NAMES) == 19
    assert len(set(cs.ALL_SHOT_NAMES)) == 19
    groups = (
        set(cs._GROUP_TENTS_SHOTS),
        set(cs._GROUP_SUBVIEWS_SHOTS),
        set(cs._GROUP_FIELD_GUIDE_SHOTS),
        set(cs._GROUP_CONFIG_SHOTS),
    )
    assert set().union(*groups) == set(cs.ALL_SHOT_NAMES)
    assert sum(len(g) for g in groups) == len(cs.ALL_SHOT_NAMES)
    assert ss_seeding.DEMO_FIXED_NOW_UTC == datetime(2026, 12, 19, 9, 0, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("raw_url", "expected_base", "expected_ws"),
    [
        ("http://127.0.0.1:18123", "http://127.0.0.1:18123", "ws://127.0.0.1:18123/api/websocket"),
        ("http://127.0.0.1:18123/", "http://127.0.0.1:18123", "ws://127.0.0.1:18123/api/websocket"),
        ("https://localhost:8123", "https://localhost:8123", "wss://localhost:8123/api/websocket"),
        ("http://[::1]:18123/", "http://[::1]:18123", "ws://[::1]:18123/api/websocket"),
        ("http://LOCALHOST", "http://LOCALHOST", "ws://LOCALHOST/api/websocket"),
    ],
)
def test_validate_base_url_and_ws_url_accept_loopback(
    raw_url: str, expected_base: str, expected_ws: str
) -> None:
    """Loopback HTTP/HTTPS origins normalize cleanly and derive matching WS(S) URLs."""
    assert ss_seeding._validate_base_url(raw_url) == expected_base
    assert ss_seeding._ws_url_for(raw_url) == expected_ws


@pytest.mark.parametrize(
    "bad_url",
    [
        "ftp://127.0.0.1:18123",
        "javascript:alert(1)",
        "http://user:pass@127.0.0.1:18123",
        "http://127.0.0.1:18123/api",
        "http://127.0.0.1:18123/?a=1",
        "http://127.0.0.1:18123/#frag",
        "http://example.com:18123",
        "http://192.168.1.50:8123",
        "http://0.0.0.0:18123",
        "http://127.0.0.1:0",
        "http://127.0.0.1:99999",
        "http://127.0.0.1:18123\r\n",
        "http://127.0.0.1:18123\x00",
    ],
)
def test_validate_base_url_rejects_unsafe_origins(bad_url: str) -> None:
    """Non-loopback hosts, embedded credentials, bad schemes/ports, and extra paths fail."""
    with pytest.raises(ValueError):
        ss_seeding._validate_base_url(bad_url)


@pytest.mark.parametrize("path", ["/api/states", "/kraut-control/overview", "/auth/token"])
def test_validate_api_path_accepts_root_relative(path: str) -> None:
    """Root-relative HA paths pass validation unchanged."""
    assert ss_seeding._validate_api_path(path) == path


@pytest.mark.parametrize(
    "bad_path",
    [
        "",
        "api/states",
        "//evil.example/api",
        "/api/states\r\nX-Inject: 1",
        "/api/states\n",
        "/api/states\x00",
        "/api/with space",
    ],
)
def test_validate_api_path_rejects_malformed_paths(bad_path: str) -> None:
    """Scheme-relative, non-leading-slash, control-char, and whitespace paths fail."""
    with pytest.raises(ValueError):
        ss_seeding._validate_api_path(bad_path)


@pytest.mark.parametrize("entry_id", ["01JABC12345", "entry_1.test-2"])
def test_validate_entry_id_accepts_safe_ids(entry_id: str) -> None:
    """Standard HA entry IDs pass validation."""
    assert ss_seeding._validate_entry_id(entry_id) == entry_id


@pytest.mark.parametrize("bad_id", ["", ".", "..", "../escape", "a/b", "a\\b", "id with space"])
def test_validate_entry_id_rejects_path_traversal(bad_id: str) -> None:
    """Traversal segments and path separators are rejected for storage filenames."""
    with pytest.raises(ValueError, match="Unsafe config entry ID"):
        ss_seeding._validate_entry_id(bad_id)


def test_redact_secrets_scrubs_known_tokens_bearer_and_kv_pairs() -> None:
    """Secret redaction scrubs explicit secrets, Bearer headers, and JSON credential keys."""
    raw = (
        'Authorization: Bearer live-token-999 {"access_token": "tok_a", '
        '"refresh_token": "tok_r", "auth_code": "code_1", "password": "pw_1"} custom=XYZ_SECRET'
    )
    scrubbed = ss_seeding._redact_secrets(raw, ("", "XYZ_SECRET"))
    for leak in ("live-token-999", "tok_a", "tok_r", "code_1", "pw_1", "XYZ_SECRET"):
        assert leak not in scrubbed
    assert "Bearer [REDACTED]" in scrubbed
    assert "[REDACTED]" in scrubbed


# ---------------------------------------------------------------------------
# JSON Narrowing & Bounding Box Parsing
# ---------------------------------------------------------------------------


def test_json_narrowing_and_bounding_box_helpers() -> None:
    """JSON narrowers enforce object/list/string/float/box invariants cleanly."""
    assert ss_seeding._as_json_object({"a": 1}, context="t") == {"a": 1}
    with pytest.raises(RuntimeError, match="Expected JSON object"):
        ss_seeding._as_json_object([1, 2], context="t")
    with pytest.raises(RuntimeError, match="Expected JSON object"):
        ss_seeding._as_json_object({1: "bad-key"}, context="t")

    assert ss_seeding._as_json_object_list([{"k": "v"}], context="t") == [{"k": "v"}]
    with pytest.raises(RuntimeError, match="Expected JSON list"):
        ss_seeding._as_json_object_list({"k": "v"}, context="t")
    with pytest.raises(RuntimeError, match="Expected JSON object"):
        ss_seeding._as_json_object_list(["not-dict"], context="t")

    assert ss_seeding._require_str({"id": "abc"}, "id", context="t") == "abc"
    with pytest.raises(RuntimeError, match="Missing required string field"):
        ss_seeding._require_str({"id": ""}, "id", context="t")
    with pytest.raises(RuntimeError, match="Missing required string field"):
        ss_seeding._require_str({"id": 123}, "id", context="t")

    assert ss_seeding._optional_finite_float(3) == 3.0
    assert ss_seeding._optional_finite_float(2.5) == 2.5
    assert ss_seeding._optional_finite_float(True) is None
    assert ss_seeding._optional_finite_float(float("nan")) is None
    assert ss_seeding._optional_finite_float(float("inf")) is None
    assert ss_seeding._optional_finite_float("2.5") is None

    box = ss_seeding._parse_bounding_box(
        {"x": 1, "y": 2.5, "width": 100, "height": 50}, context="box"
    )
    assert box == {"x": 1.0, "y": 2.5, "width": 100.0, "height": 50.0}
    with pytest.raises(RuntimeError, match="Invalid bounding box field 'height'"):
        ss_seeding._parse_bounding_box(
            {"x": 0, "y": 0, "width": 10, "height": float("nan")}, context="box"
        )


# ---------------------------------------------------------------------------
# Path / Symlink Safety, Atomic File Writes, Log Tail, Demo Dir Prepare/Cleanup
# ---------------------------------------------------------------------------


def test_lstat_guards_reject_symlinks_and_wrong_file_types(tmp_path: Path) -> None:
    """``lstat()`` helpers distinguish missing, regular files, directories, and symlinks."""
    regular = tmp_path / "file.txt"
    regular.write_text("ok", encoding="utf-8")
    subdir = tmp_path / "subdir"
    subdir.mkdir()
    file_link = tmp_path / "file.lnk"
    file_link.symlink_to(regular)
    dir_link = tmp_path / "dir.lnk"
    dir_link.symlink_to(subdir)
    missing = tmp_path / "missing.txt"

    assert ss_imaging._ensure_regular_or_missing(missing) is None
    assert ss_imaging._ensure_regular_or_missing(regular) is not None
    assert ss_imaging._ensure_existing_regular_file(regular).st_size == 2
    assert stat.S_ISDIR(ss_imaging._ensure_existing_directory(subdir).st_mode)

    with pytest.raises(ValueError, match="symlink"):
        ss_imaging._ensure_regular_or_missing(file_link)
    with pytest.raises(ValueError, match="Expected regular file"):
        ss_imaging._ensure_regular_or_missing(subdir)
    with pytest.raises(ValueError, match="symlink"):
        ss_imaging._ensure_existing_regular_file(file_link)
    with pytest.raises(ValueError, match="Expected regular file"):
        ss_imaging._ensure_existing_regular_file(subdir)
    with pytest.raises(ValueError, match="symlink directory"):
        ss_imaging._ensure_existing_directory(dir_link)
    with pytest.raises(ValueError, match="Expected directory"):
        ss_imaging._ensure_existing_directory(regular)


def test_remove_path_safely_does_not_traverse_symlinked_directories(tmp_path: Path) -> None:
    """Removing a symlink to a directory unlinks only the link and leaves target intact."""
    outside = tmp_path / "outside"
    outside.mkdir()
    keep = outside / "precious.txt"
    keep.write_text("keep", encoding="utf-8")

    link = tmp_path / "linked_dir"
    link.symlink_to(outside)
    real_dir = tmp_path / "real_dir"
    real_dir.mkdir()
    (real_dir / "nested.txt").write_text("bye", encoding="utf-8")
    regular = tmp_path / "file.txt"
    regular.write_text("bye", encoding="utf-8")

    ss_imaging._remove_path_safely(tmp_path / "absent")
    ss_imaging._remove_path_safely(link)
    ss_imaging._remove_path_safely(real_dir)
    ss_imaging._remove_path_safely(regular)

    assert not link.exists() and not link.is_symlink()
    assert keep.read_text(encoding="utf-8") == "keep"
    assert not real_dir.exists()
    assert not regular.exists()


def test_atomic_write_permissions_symlink_guard_and_abort_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Screenshot image writes delegate to tools._atomic_io with fsync, 0600 mode, and symlink guards."""
    src = tmp_path / "src.bin"
    src.write_bytes(b"hello")
    target = tmp_path / "nested" / "out.bin"
    with patch("tools._atomic_io.os.fsync", wraps=os.fsync) as fsync_spy:
        ss_imaging._copy_file_atomically(src, target)
    assert fsync_spy.call_count == 1
    assert target.read_bytes() == b"hello"
    assert stat.S_IMODE(target.lstat().st_mode) == 0o600

    link = tmp_path / "link.bin"
    link.symlink_to(target)
    with pytest.raises(OSError, match="symlink"):
        ss_imaging._copy_file_atomically(src, link)

    # Simulate os.replace failure mid-commit and verify temporary staging file is cleaned up.
    def _boom(_src: Path, _dst: Path) -> None:
        raise OSError("simulated replace failure")

    monkeypatch.setattr(os, "replace", _boom)
    src_new = tmp_path / "src_new.bin"
    src_new.write_bytes(b"partial")
    with pytest.raises(OSError, match="simulated replace failure"):
        ss_imaging._copy_file_atomically(src_new, target)
    assert target.read_bytes() == b"hello"
    assert list(target.parent.glob("*.tmp")) == []


def test_copy_file_atomically_checks_source_and_dest(tmp_path: Path) -> None:
    """Atomic copy transfers regular files and refuses symlinked source or destination."""
    src = tmp_path / "src.jpg"
    src.write_bytes(b"\xff\xd8\xff\xd9")
    dst = tmp_path / "sub" / "dst.jpg"
    ss_imaging._copy_file_atomically(src, dst)
    assert dst.read_bytes() == b"\xff\xd8\xff\xd9"

    src_link = tmp_path / "src_link.jpg"
    src_link.symlink_to(src)
    with pytest.raises(ValueError, match="symlink"):
        ss_imaging._copy_file_atomically(src_link, tmp_path / "other.jpg")


def test_open_log_file_safely_and_read_log_tail(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Log file creation enforces private permissions, blocks symlinks, and redacts tails."""
    log_path = tmp_path / "capture-hass.log"
    with ss_seeding._open_log_file_safely(log_path) as fh:
        fh.write("line1\nBearer topsecret123\n" + ("x" * 200) + "\nfinal_line\n")
    assert stat.S_IMODE(log_path.lstat().st_mode) == 0o600

    tail = ss_seeding._read_log_tail(log_path, max_lines=3, max_bytes=4096)
    assert "Bearer [REDACTED]" in "\n".join(tail)
    assert "topsecret123" not in "\n".join(tail)
    assert tail[-1] == "final_line"
    assert ss_seeding._read_log_tail(log_path, max_lines=0) == []

    # Bounded read seeks to trailing window on oversized logs.
    bounded_tail = ss_seeding._read_log_tail(log_path, max_lines=5, max_bytes=20)
    assert bounded_tail[-1] == "final_line"
    assert "line1" not in bounded_tail

    # Symlink log is rejected by both open and tail reader.
    link_log = tmp_path / "link.log"
    link_log.symlink_to(log_path)
    with pytest.raises(ValueError, match="symlink"):
        ss_seeding._open_log_file_safely(link_log)
    assert ss_seeding._read_log_tail(link_log) == []
    assert ss_seeding._read_log_tail(tmp_path / "missing.log") == []

    # Simulate OSError during os.open, os.fstat, non-regular fd, and os.fdopen in _read_log_tail.
    monkeypatch.setattr(os, "open", lambda *_a, **_kw: (_ for _ in ()).throw(OSError("unreadable")))
    assert ss_seeding._read_log_tail(log_path) == []
    assert ss_seeding._read_log_tail(log_path, max_bytes=0) == []
    monkeypatch.undo()

    real_open = os.open
    real_fstat = os.fstat
    real_close = os.close
    closed_tail_fds: list[int] = []

    def _track_tail_close(fd: int) -> None:
        closed_tail_fds.append(fd)
        real_close(fd)

    monkeypatch.setattr(os, "close", _track_tail_close)
    monkeypatch.setattr(os, "fstat", lambda _fd: (_ for _ in ()).throw(OSError("fstat fail")))
    assert ss_seeding._read_log_tail(log_path) == []
    assert len(closed_tail_fds) == 1
    monkeypatch.undo()

    closed_tail_fds.clear()
    monkeypatch.setattr(os, "close", _track_tail_close)
    monkeypatch.setattr(
        os,
        "fstat",
        lambda fd: types.SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_size=0),
    )
    assert ss_seeding._read_log_tail(log_path) == []
    assert len(closed_tail_fds) == 1
    monkeypatch.undo()

    closed_tail_fds.clear()
    monkeypatch.setattr(os, "close", _track_tail_close)
    monkeypatch.setattr(os, "fdopen", lambda *_a, **_kw: (_ for _ in ()).throw(OSError("fdopen")))
    with pytest.raises(OSError, match="fdopen"):
        ss_seeding._read_log_tail(log_path)
    assert len(closed_tail_fds) == 1
    monkeypatch.undo()
    assert real_open is os.open and real_fstat is os.fstat

    # Simulate failure after os.open so fd is closed cleanly without leaking.
    closed_fds: list[int] = []

    def _track_close(fd: int) -> None:
        closed_fds.append(fd)
        real_close(fd)

    monkeypatch.setattr(os, "fchmod", lambda _fd, _mode: (_ for _ in ()).throw(OSError("chmod")))
    monkeypatch.setattr(os, "close", _track_close)
    with pytest.raises(OSError, match="chmod"):
        ss_seeding._open_log_file_safely(tmp_path / "fail.log")
    assert len(closed_fds) == 1


def test_prepare_and_cleanup_demo_dir_preserves_tracked_files_and_handles_symlinks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Prepare/cleanup manages runtime artifacts without touching tracked files or symlinks."""
    demo_dir = tmp_path / "demo_config"
    fixture_dir = demo_dir / "fixtures" / "demo_ai_task"
    fixture_dir.mkdir(parents=True)
    (fixture_dir / "__init__.py").write_text("# fixture\n", encoding="utf-8")
    tracked = demo_dir / "configuration.yaml"
    tracked.write_text("homeassistant: {}\n", encoding="utf-8")

    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", demo_dir)
    monkeypatch.setattr(ss_seeding, "DEMO_AI_TASK_FIXTURE_DIR", fixture_dir)

    ss_seeding._prepare_demo_dir()
    assert (demo_dir / "automations.yaml").read_text(encoding="utf-8") == "[]\n"
    assert (demo_dir / "custom_components" / "kraut_control").is_symlink()
    assert (demo_dir / "custom_components" / "demo_ai_task" / "__init__.py").is_file()

    # Add synthetic runtime files including a glob-matched directory and db files.
    (demo_dir / "home-assistant_v2.db").write_text("db", encoding="utf-8")
    (demo_dir / "home-assistant.log.1").write_text("log", encoding="utf-8")
    (demo_dir / ".storage").mkdir()
    (demo_dir / ".storage" / "auth").write_text("{}", encoding="utf-8")

    ss_seeding._cleanup_demo_dir()
    assert tracked.is_file()
    assert not (demo_dir / "automations.yaml").exists()
    assert not (demo_dir / "home-assistant_v2.db").exists()
    assert not (demo_dir / "home-assistant.log.1").exists()
    assert not (demo_dir / "custom_components").exists()

    # Calling cleanup when custom_components is a symlink unlinks the symlink without traversing.
    external_dir = tmp_path / "external_cc"
    external_dir.mkdir()
    sentinel = external_dir / "keep.txt"
    sentinel.write_text("safe", encoding="utf-8")
    (demo_dir / "custom_components").symlink_to(external_dir)
    ss_seeding._cleanup_demo_dir()
    assert not (demo_dir / "custom_components").is_symlink()
    assert sentinel.read_text(encoding="utf-8") == "safe"

    # Calling cleanup again when custom_components is absent is a clean no-op.
    ss_seeding._cleanup_demo_dir()


# ---------------------------------------------------------------------------
# _DemoClient HTTP & WebSocket Behavior
# ---------------------------------------------------------------------------


async def test_demo_client_validation_and_token_hidden_in_repr() -> None:
    """``_DemoClient`` validates config bounds and never exposes access tokens in ``repr()``."""
    session = _FakeHttpSession()
    client = ss_seeding._DemoClient(
        session=session,  # type: ignore[arg-type]
        base_url="http://127.0.0.1:18123/",
        token="super-secret-jwt",
    )
    assert client.base_url == "http://127.0.0.1:18123"
    assert "super-secret-jwt" not in repr(client)

    with pytest.raises(ValueError, match="non-loopback"):
        ss_seeding._DemoClient(session=session, base_url="http://evil.invalid:8123")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="max_response_bytes"):
        ss_seeding._DemoClient(session=session, max_response_bytes=0)  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="ws_timeout_s"):
        ss_seeding._DemoClient(session=session, ws_timeout_s=0.0)  # type: ignore[arg-type]


async def test_demo_client_http_bounded_reads_and_secret_redaction() -> None:
    """HTTP helpers handle chunked reads, empty bodies, size limits, and secret redaction."""

    def _handler(
        method: str, url: str, payload: object, headers: dict[str, str] | None
    ) -> _FakeResponse:
        if url.endswith("/api/empty"):
            return _FakeResponse(200, b"")
        if url.endswith("/api/chunked"):
            return _FakeResponse(200, [b'{"ok":', b" true}"])
        if url.endswith("/api/list"):
            return _FakeResponse(200, '[{"entity_id": "sensor.x"}]')
        if url.endswith("/api/huge"):
            return _FakeResponse(200, [b"a" * 80, b"b" * 80])
        if url.endswith("/api/error"):
            return _FakeResponse(
                401,
                '{"error": "Bearer tok_leak_123", "access_token": "tok_a", "note": "MY_SECRET"}',
            )
        if url.endswith("/auth/token"):
            return _FakeResponse(200, '{"access_token": "at", "refresh_token": "rt"}')
        if url.endswith("/api/template"):
            return _FakeResponse(200, "  dev-123 \n")
        return _FakeResponse(404, "not found")

    session = _FakeHttpSession(http_handler=_handler)
    client = ss_seeding._DemoClient(
        session=session,  # type: ignore[arg-type]
        token="MY_SECRET",
        max_response_bytes=120,
    )

    assert await client.http_json("GET", "/api/empty", token="") == {}
    assert "Authorization" not in (session.requests[-1][3] or {})

    assert await client.http_json_object("GET", "/api/chunked") == {"ok": True}
    assert (session.requests[-1][3] or {})["Authorization"] == "Bearer MY_SECRET"

    assert await client.http_json_list("GET", "/api/list") == [{"entity_id": "sensor.x"}]
    assert await client.post_form("/auth/token", {"code": "c"}) == {
        "access_token": "at",
        "refresh_token": "rt",
    }
    assert await client.post_template("{{ 1 }}") == "dev-123"

    with pytest.raises(RuntimeError, match="exceeded 120 bytes"):
        await client.http_json("GET", "/api/huge")

    with pytest.raises(RuntimeError) as err_info:
        await client.http_json("GET", "/api/error")
    err_msg = str(err_info.value)
    assert "HTTP 401" in err_msg
    assert "MY_SECRET" not in err_msg
    assert "tok_leak_123" not in err_msg
    assert "tok_a" not in err_msg


async def test_demo_client_ws_lifecycle_reuse_errors_and_reconnect() -> None:
    """WebSocket client authenticates, skips events, redacts errors, and resets on drop."""
    sockets: list[_FakeWebSocket] = [
        _FakeWebSocket(
            [
                {"type": "auth_required"},
                {"type": "auth_ok"},
                {"type": "event", "id": 999},
                {"id": 1, "type": "result", "success": True, "result": ["ok"]},
                {
                    "id": 2,
                    "type": "result",
                    "success": False,
                    "error": {"message": "bad token MY_WS_SECRET"},
                },
                RuntimeError("socket dropped"),
            ]
        ),
        _FakeWebSocket(
            [
                {"type": "auth_required"},
                {"type": "auth_ok"},
                {"id": 1, "type": "result", "success": True, "result": "reconnected"},
            ]
        ),
    ]

    def _ws_factory(_url: str, _max_msg_size: int) -> _FakeWebSocket:
        return sockets.pop(0)

    session = _FakeHttpSession(ws_factory=_ws_factory)
    client = ss_seeding._DemoClient(session=session)  # type: ignore[arg-type]

    with pytest.raises(RuntimeError, match="authenticated access token"):
        await client.ws_command({"type": "ping"})
    with pytest.raises(ValueError, match="timeout_s"):
        await client.ws_command({"type": "ping"}, timeout_s=0.0)

    client.token = "MY_WS_SECRET"
    res1 = await client.ws_command({"type": "test/one"})
    assert res1["result"] == ["ok"]
    assert session.ws_connect_calls[0] == (
        "ws://127.0.0.1:18123/api/websocket",
        ss_seeding._MAX_WS_MESSAGE_BYTES,
    )

    # Application failure raises redacted RuntimeError but keeps healthy connection open.
    with pytest.raises(RuntimeError) as cmd_err:
        await client.ws_command({"type": "test/fail"})
    assert "MY_WS_SECRET" not in str(cmd_err.value)
    assert "[REDACTED]" in str(cmd_err.value)

    # Transport error closes & resets socket; subsequent command reconnects cleanly.
    with pytest.raises(RuntimeError, match="socket dropped"):
        await client.ws_command({"type": "test/drop"})
    assert client._ws is None

    res2 = await client.ws_command({"type": "test/two"})
    assert res2["result"] == "reconnected"
    assert len(session.ws_connect_calls) == 2

    await client.close()
    assert client._ws is None
    await client.close()  # Idempotent


async def test_demo_client_ws_handshake_failure_closes_socket() -> None:
    """Failed WS hello or auth always closes the newly opened socket cleanly."""
    bad_hello_ws = _FakeWebSocket([{"type": "unexpected"}])
    bad_auth_ws = _FakeWebSocket(
        [
            {"type": "auth_required"},
            {"type": "auth_invalid", "message": "Invalid token SECRET_TOK"},
        ]
    )
    queue = [bad_hello_ws, bad_auth_ws]
    session = _FakeHttpSession(ws_factory=lambda _u, _m: queue.pop(0))
    client = ss_seeding._DemoClient(session=session, token="SECRET_TOK")  # type: ignore[arg-type]

    with pytest.raises(RuntimeError, match="Unexpected WS hello type"):
        await client.ws_command({"type": "ping"})
    assert bad_hello_ws.closed

    with pytest.raises(RuntimeError) as auth_err:
        await client.ws_command({"type": "ping"})
    assert bad_auth_ws.closed
    assert "SECRET_TOK" not in str(auth_err.value)


# ---------------------------------------------------------------------------
# Polling, Onboarding, HA Setup Flows, Automations, Journal Payloads
# ---------------------------------------------------------------------------


async def test_wait_for_ha_retries_fail_fast_permission_and_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``_wait_for_ha`` handles retries, early HA exit, PermissionError, and timeout."""
    attempts = 0

    def _handler(_m: str, _u: str, _p: object, _h: dict[str, str] | None) -> _FakeResponse:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise OSError("connection refused")
        if attempts == 2:
            return _FakeResponse(503, "starting")
        return _FakeResponse(200, "[]")

    client = ss_seeding._DemoClient(session=_FakeHttpSession(http_handler=_handler))  # type: ignore[arg-type]
    await ss_seeding._wait_for_ha(
        client, timeout_s=2.0, poll_interval_s=0.001, check_process=lambda: None
    )
    assert attempts == 3

    # Fail fast when HA subprocess exits early.
    with pytest.raises(RuntimeError, match="exited early with code 1"):
        await ss_seeding._wait_for_ha(client, timeout_s=2.0, check_process=lambda: 1)

    # Direct PermissionError re-raises immediately.
    def _perm_handler(_m: str, _u: str, _p: object, _h: dict[str, str] | None) -> _FakeResponse:
        raise PermissionError("sandbox blocked")

    perm_client = ss_seeding._DemoClient(session=_FakeHttpSession(http_handler=_perm_handler))  # type: ignore[arg-type]
    with pytest.raises(PermissionError, match="sandbox blocked"):
        await ss_seeding._wait_for_ha(perm_client, timeout_s=1.0, poll_interval_s=0.001)

    # ClientConnectorError wrapping PermissionError also re-raises immediately.
    conn_key = aiohttp.client_reqrep.ConnectionKey(
        "127.0.0.1", 18123, False, True, None, None, None
    )

    def _conn_perm_handler(
        _m: str, _u: str, _p: object, _h: dict[str, str] | None
    ) -> _FakeResponse:
        raise aiohttp.ClientConnectorError(conn_key, PermissionError("net denied"))

    conn_perm_client = ss_seeding._DemoClient(
        session=_FakeHttpSession(http_handler=_conn_perm_handler)  # type: ignore[arg-type]
    )
    with pytest.raises(PermissionError, match="net denied"):
        await ss_seeding._wait_for_ha(conn_perm_client, timeout_s=1.0, poll_interval_s=0.001)

    # ClientConnectorError wrapping ordinary OSError retries until timeout.
    def _conn_refused_handler(
        _m: str, _u: str, _p: object, _h: dict[str, str] | None
    ) -> _FakeResponse:
        raise aiohttp.ClientConnectorError(conn_key, ConnectionRefusedError("refused"))

    refused_client = ss_seeding._DemoClient(
        session=_FakeHttpSession(http_handler=_conn_refused_handler)  # type: ignore[arg-type]
    )
    with pytest.raises(TimeoutError, match="did not become ready"):
        await ss_seeding._wait_for_ha(refused_client, timeout_s=0.0, poll_interval_s=0.001)


async def test_complete_onboarding_and_promote_fallback() -> None:
    """Onboarding exchanges auth code for tokens, sets client token, and tolerates promote error."""
    ws_results = [
        {"type": "auth_required"},
        {"type": "auth_ok"},
        {"id": 1, "type": "result", "success": False, "error": {"code": "not_found"}},
    ]

    def _handler(_m: str, url: str, _p: object, _h: dict[str, str] | None) -> _FakeResponse:
        if url.endswith("/api/onboarding/users"):
            return _FakeResponse(200, '{"auth_code": "code_xyz"}')
        if url.endswith("/auth/token"):
            return _FakeResponse(200, '{"access_token": "acc_1", "refresh_token": "ref_1"}')
        return _FakeResponse(200, "{}")

    session = _FakeHttpSession(
        http_handler=_handler,
        ws_factory=lambda _u, _m: _FakeWebSocket(ws_results),
    )
    client = ss_seeding._DemoClient(session=session)  # type: ignore[arg-type]
    tokens = await ss_seeding._complete_onboarding(client)
    assert tokens == {"access_token": "acc_1", "refresh_token": "ref_1"}
    assert client.token == "acc_1"
    assert "code_xyz" in client._known_secrets()
    assert "ref_1" in client._known_secrets()


async def test_wait_for_entities_and_populated_states_success_and_timeout() -> None:
    """Entity presence and populated-state waiters retry cleanly and raise descriptive timeouts."""
    poll = 0

    def _handler(_m: str, _u: str, _p: object, _h: dict[str, str] | None) -> _FakeResponse:
        nonlocal poll
        poll += 1
        if poll == 1:
            return _FakeResponse(200, '[{"entity_id": "sensor.a", "state": "unknown"}]')
        return _FakeResponse(
            200,
            '[{"entity_id": "sensor.a", "state": "22.5"}, {"entity_id": "sensor.b", "state": "ok"}]',
        )

    client = ss_seeding._DemoClient(session=_FakeHttpSession(http_handler=_handler))  # type: ignore[arg-type]
    await ss_seeding._wait_for_entities(
        client, ["sensor.a", "sensor.b"], timeout_s=1.0, poll_interval_s=0.001
    )

    poll = 0
    await ss_seeding._wait_for_populated_states(
        client, ["sensor.a", "sensor.b"], timeout_s=1.0, poll_interval_s=0.001
    )

    stuck_client = ss_seeding._DemoClient(
        session=_FakeHttpSession(
            http_handler=lambda _m, _u, _p, _h: _FakeResponse(
                200, '[{"entity_id": "sensor.a", "state": "unavailable"}]'
            )
        )  # type: ignore[arg-type]
    )
    with pytest.raises(TimeoutError, match="sensor.b"):
        await ss_seeding._wait_for_entities(stuck_client, ["sensor.a", "sensor.b"], timeout_s=0.0)
    with pytest.raises(TimeoutError, match="sensor.a"):
        await ss_seeding._wait_for_populated_states(stuck_client, ["sensor.a"], timeout_s=0.0)


async def test_ha_setup_flows_registry_automations_journal_and_tending() -> None:
    """Verify demo camera, AI task, Tent 1/2 flows, area/device WS, automations, and buttons."""
    flow_seq = 0
    light_polls = 0
    irr_polls = 0
    posted_automations: list[str] = []
    posted_journal: list[object] = []

    def _handler(
        method: str, url: str, payload: object, _h: dict[str, str] | None
    ) -> _FakeResponse:
        nonlocal flow_seq, light_polls, irr_polls
        if url.endswith("/api/states"):
            return _FakeResponse(
                200,
                json.dumps(
                    [
                        {"entity_id": "camera.hops_tent", "state": "idle"},
                        {"entity_id": "ai_task.demo_advisor", "state": "idle"},
                        {
                            "entity_id": "sensor.drying_tent_60_60_canopy_temperature",
                            "state": "19.2",
                        },
                        {"entity_id": "sensor.drying_tent_60_60_leaf_vpd", "state": "0.9"},
                    ]
                ),
            )
        if "/api/config/config_entries/" in url:
            flow_seq += 1
            return _FakeResponse(
                200,
                json.dumps(
                    {"flow_id": f"f{flow_seq}", "result": {"entry_id": f"entry_{flow_seq}"}}
                ),
            )
        if url.endswith("/api/template"):
            assert isinstance(payload, dict)
            tmpl = str(payload.get("template", ""))
            return _FakeResponse(200, "dev_growbox" if "leaf_vpd" in tmpl else "dev_irr")
        if "/api/config/automation/config/" in url:
            posted_automations.append(url.rsplit("/", 1)[-1])
            return _FakeResponse(200, "{}")
        if url.endswith("/api/services/kraut_control/add_journal_entry"):
            posted_journal.append(payload)
            return _FakeResponse(200, "{}")
        if url.endswith("/api/services/button/press"):
            assert isinstance(payload, dict)
            if "inspection_light" in str(payload.get("entity_id", "")):
                return _FakeResponse(400, "blocked by dark guard")
            return _FakeResponse(200, "{}")
        if url.endswith("/api/states/light.grow_light"):
            light_polls += 1
            brightness = 120 if light_polls == 1 else 255
            return _FakeResponse(200, json.dumps({"attributes": {"brightness": brightness}}))
        if url.endswith("/api/states/sensor.coco_drip_zone_irrigation_status"):
            irr_polls += 1
            return _FakeResponse(
                200, json.dumps({"state": "manual_pulse" if irr_polls == 1 else "idle"})
            )
        return _FakeResponse(200, "{}")

    ws_msgs: list[object] = [
        {"type": "auth_required"},
        {"type": "auth_ok"},
        {"id": 1, "type": "result", "success": True, "result": []},
        {"id": 2, "type": "result", "success": True, "result": {"area_id": "area_grow"}},
        {
            "id": 3,
            "type": "result",
            "success": True,
            "result": [
                {"name": "Flower Tent 1", "id": "dev_t1"},
                {"name": "Other Device", "id": "dev_other"},
                {"name": None, "id": "dev_skip"},
            ],
        },
        {"id": 4, "type": "result", "success": True, "result": {}},
    ]
    session = _FakeHttpSession(
        http_handler=_handler, ws_factory=lambda _u, _m: _FakeWebSocket(ws_msgs)
    )
    client = ss_seeding._DemoClient(session=session, token="tok")  # type: ignore[arg-type]

    assert await ss_seeding._create_demo_camera(client) == "camera.hops_tent"
    assert await ss_seeding._create_demo_ai_task(client) == "ai_task.demo_advisor"
    e1 = await ss_seeding._create_tent_1_entry(client, camera_entity_id="camera.hops_tent")
    e2 = await ss_seeding._create_tent_2_entry(client)
    assert e1.startswith("entry_") and e2.startswith("entry_")

    dev_map = await ss_seeding._ensure_grow_room_area_and_device_map(client)
    assert dev_map == {"Flower Tent 1": "dev_t1", "Other Device": "dev_other"}

    await ss_seeding._create_demo_automations(client)
    assert len(posted_automations) == 4
    await ss_seeding._seed_demo_journal_and_metadata(client)
    assert len(posted_journal) == len(ss_seeding._SEEDED_JOURNAL_SPECS)

    await ss_seeding._run_tending_buttons(client, light_timeout_s=1.0, poll_interval_s=0.001)
    assert light_polls == 2

    await ss_seeding._run_bounded_irrigation_pulse(
        client,
        pulse_started=0.0,
        bump_delay_s=0.0,
        idle_timeout_s=1.0,
        poll_interval_s=0.001,
    )
    assert irr_polls == 2


async def test_tending_buttons_and_irrigation_pulse_error_and_timeout_paths(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Tending/pulse helpers propagate non-inspection button errors and raise on timeout."""
    # Non-inspection button RuntimeError propagates.
    fail_client = ss_seeding._DemoClient(
        session=_FakeHttpSession(http_handler=lambda _m, _u, _p, _h: _FakeResponse(500, "boom"))  # type: ignore[arg-type]
    )
    with pytest.raises(RuntimeError, match="HTTP 500"):
        await ss_seeding._run_tending_buttons(fail_client)

    # Light never reaches 250 -> TimeoutError.
    dim_client = ss_seeding._DemoClient(
        session=_FakeHttpSession(
            http_handler=lambda _m, url, _p, _h: _FakeResponse(
                200,
                '{"attributes": {"brightness": 100}}' if "light.grow_light" in url else "{}",
            )
        )  # type: ignore[arg-type]
    )
    with pytest.raises(TimeoutError, match="brightness >= 250"):
        await ss_seeding._run_tending_buttons(
            dim_client, light_timeout_s=0.0, poll_interval_s=0.001
        )

    # Irrigation stays pulsing -> TimeoutError (deterministic fake clock avoids real sleeps).
    fake_clock = 100.0
    slept: list[float] = []

    async def _fake_sleep(delay: float) -> None:
        nonlocal fake_clock
        slept.append(delay)
        fake_clock += delay

    monkeypatch.setattr(time, "monotonic", lambda: fake_clock)
    monkeypatch.setattr(asyncio, "sleep", _fake_sleep)
    stuck_irr_client = ss_seeding._DemoClient(
        session=_FakeHttpSession(
            http_handler=lambda _m, url, _p, _h: _FakeResponse(
                200, '{"state": "manual_pulse"}' if "irrigation_status" in url else "{}"
            )
        )  # type: ignore[arg-type]
    )
    with pytest.raises(TimeoutError, match="irrigation pulse"):
        await ss_seeding._run_bounded_irrigation_pulse(
            stuck_irr_client,
            pulse_started=100.0,
            bump_delay_s=0.5,
            idle_timeout_s=0.0,
            poll_interval_s=0.001,
        )
    assert slept == [pytest.approx(0.5)]


async def test_ensure_grow_room_area_reuses_existing_area() -> None:
    """Existing Grow Room area is reused without calling ``area_registry/create``."""
    ws = _FakeWebSocket(
        [
            {"type": "auth_required"},
            {"type": "auth_ok"},
            {
                "id": 1,
                "type": "result",
                "success": True,
                "result": [{"name": "Grow Room", "area_id": "existing_area"}],
            },
            {"id": 2, "type": "result", "success": True, "result": []},
        ]
    )
    client = ss_seeding._DemoClient(
        session=_FakeHttpSession(ws_factory=lambda _u, _m: ws),  # type: ignore[arg-type]
        token="tok",
    )
    assert await ss_seeding._ensure_grow_room_area_and_device_map(client) == {}
    sent_types = [msg["type"] for msg in ws.sent]
    assert "config/area_registry/create" not in sent_types


# ---------------------------------------------------------------------------
# Recorder Curves, SQLite Seeding & Readiness
# ---------------------------------------------------------------------------


def test_build_recorder_curves_validation_and_determinism() -> None:
    """Curve generator rejects ``steps < 2`` and yields 15 deterministic 24h sensor curves."""
    with pytest.raises(ValueError, match="steps must be >= 2"):
        ss_seeding._build_recorder_curves(1)

    curves = ss_seeding._build_recorder_curves(49)
    assert len(curves) == 15
    assert curves["sensor.flower_tent_1_canopy_temperature"](48) == 22.6
    assert curves["sensor.flower_tent_1_canopy_humidity"](48) == 47.0
    assert curves["sensor.flower_tent_1_leaf_vpd"](48) == 1.35
    assert curves["sensor.drying_tent_60_60_canopy_temperature"](48) == 19.2
    assert curves["sensor.tent_1_temperature"](48) == 23.0
    assert curves["sensor.tent_1_lower_humidity"](48) == 49.2


async def test_recorder_readiness_and_seeding_sqlite(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Recorder SQLite readiness checks and history seeding handle all states cleanly."""
    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", tmp_path)
    db_path = tmp_path / "home-assistant_v2.db"

    # Missing DB -> not ready, seeding is a clean no-op, waiter times out.
    assert ss_seeding._recorder_entities_ready() is False
    ss_seeding._seed_recorder_history()
    with pytest.raises(TimeoutError, match="Recorder SQLite"):
        await ss_seeding._wait_for_recorder_ready(timeout_s=0.0, poll_interval_s=0.001)

    # Corrupt DB -> sqlite3.Error returns False cleanly.
    db_path.write_bytes(b"not a sqlite database")
    assert ss_seeding._recorder_entities_ready() is False
    db_path.unlink()

    # Symlink DB -> _recorder_entities_ready returns False, _seed_recorder_history refuses.
    real_other = tmp_path / "real.db"
    real_other.write_bytes(b"")
    db_path.symlink_to(real_other)
    assert ss_seeding._recorder_entities_ready() is False
    with pytest.raises(ValueError, match="symlink"):
        ss_seeding._seed_recorder_history()
    db_path.unlink()

    # Incomplete DB (missing grow_room status row).
    now_ts = ss_seeding.DEMO_FIXED_NOW_UTC.timestamp()
    base_entities: dict[str, list[tuple[str, float, int | None]]] = {
        "sensor.flower_tent_1_canopy_temperature": [
            ("20.0", now_ts - 10, 1),
            ("22.6", now_ts, 2),
        ],
        "sensor.flower_tent_1_leaf_vpd": [("1.35", now_ts, 3)],
        "sensor.drying_tent_60_60_canopy_temperature": [("19.2", now_ts, 4)],
        "sensor.lung_room_temperature": [("20.8", now_ts, 5)],
        "sensor.grow_room_temperature": [("20.8", now_ts, 6)],
        "sensor.grow_room_humidity": [("46.5", now_ts, 7)],
        "sensor.grow_room_air_vpd": [("1.25", now_ts, 8)],
        "binary_sensor.window": [("unavailable", now_ts - 5, 9), ("off", now_ts, 9)],
        "switch.room_dehumidifier": [("unknown", now_ts - 5, 10), ("off", now_ts, 10)],
    }
    _create_recorder_db(db_path, base_entities)
    assert ss_seeding._recorder_entities_ready() is False

    # Add grow_room status entity (plus an entity with empty states to hit missing-live branch).
    conn = sqlite3.connect(str(db_path))
    try:
        cur = conn.execute(
            "INSERT INTO states_meta (entity_id) VALUES (?)",
            ("sensor.grow_room_status",),
        )
        conn.execute(
            "INSERT INTO states (state, last_changed_ts, last_reported_ts, last_updated_ts, "
            "attributes_id, origin_idx, metadata_id) VALUES ('idle', ?, ?, ?, 11, 0, ?)",
            (now_ts, now_ts, now_ts, cur.lastrowid),
        )
        conn.execute(
            "INSERT INTO states_meta (entity_id) VALUES (?)",
            ("sensor.grow_room_empty_status",),
        )
        conn.commit()
    finally:
        conn.close()

    assert ss_seeding._recorder_entities_ready() is True
    await ss_seeding._wait_for_recorder_ready(timeout_s=1.0, poll_interval_s=0.001)

    ss_seeding._seed_recorder_history()
    conn = sqlite3.connect(str(db_path))
    try:
        # 1 settled live row + 12 anchor rows + 48 step rows = 61 rows.
        temp_count = conn.execute(
            "SELECT COUNT(*) FROM states s JOIN states_meta m ON s.metadata_id = m.metadata_id "
            "WHERE m.entity_id = 'sensor.flower_tent_1_canopy_temperature'"
        ).fetchone()[0]
        assert temp_count == 61

        # Unavailable/unknown blips removed from window & dehumidifier.
        bad_states = conn.execute(
            "SELECT COUNT(*) FROM states WHERE state IN ('unavailable', 'unknown')"
        ).fetchone()[0]
        assert bad_states == 0

        # Live grow_room_status row now links via old_state_id to seeded chain.
        linked = conn.execute(
            "SELECT old_state_id FROM states s JOIN states_meta m ON s.metadata_id = m.metadata_id "
            "WHERE m.entity_id = 'sensor.grow_room_status' ORDER BY s.state_id ASC LIMIT 1"
        ).fetchone()[0]
        assert linked is not None
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Store Patching & Snapshot Journal Entries
# ---------------------------------------------------------------------------


async def test_store_patching_snapshots_and_wait_helpers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Store patching writes canonical v1.2 counters/journal/snapshots atomically."""
    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", tmp_path)
    (tmp_path / "hops_tent.jpg").write_bytes(b"\xff\xd8fallback\xff\xd9")
    (tmp_path / "hops_tent_day12.jpg").write_bytes(b"\xff\xd8day12\xff\xd9")

    storage = tmp_path / ".storage"
    storage.mkdir()
    store_t1 = storage / "kraut_control.tent1"
    store_t1.write_text(
        json.dumps(
            {
                "version": 1,
                "data": {
                    "current_run_snapshots": ["legacy"],
                    "current_run_journal": [
                        {
                            "entry_id": "keep-1",
                            "timestamp_utc": "2026-01-01T00:00:00+00:00",
                            "tags": ["note"],
                        },
                        {
                            "entry_id": "drop-1",
                            "timestamp_utc": "2026-01-02T00:00:00+00:00",
                            "tags": ["phase_change"],
                        },
                    ],
                },
            }
        ),
        encoding="utf-8",
    )

    ss_seeding._patch_tent_1_store(
        store_t1, steady_stability=94.25, camera_entity_id="camera.hops_tent"
    )
    patched = json.loads(store_t1.read_text(encoding="utf-8"))
    data = patched["data"]
    assert data["active_phase"] == "late_flower"
    assert "current_run_snapshots" not in data
    assert data["counters"]["stability_score_ema"] == 94.25
    assert data["counters"]["energy"]["energy_kwh_current_run"] == 248.4
    assert data["counters"]["unmet_demand"]["observed_hours"] == 168.0
    ids = {item["entry_id"] for item in data["current_run_journal"]}
    assert "keep-1" in ids
    assert "drop-1" not in ids
    assert "demo-snap-d012" in ids and "demo-snap-d080" in ids
    assert (
        tmp_path / "kraut_control_exports" / "snapshots/flower_tent_1/run-001/day012_early_veg.jpg"
    ).read_bytes() == b"\xff\xd8day12\xff\xd9"
    assert (
        tmp_path / "kraut_control_exports" / "snapshots/flower_tent_1/run-001/day034_late_veg.jpg"
    ).read_bytes() == b"\xff\xd8fallback\xff\xd9"

    # Patch drying tent store + existing counters section.
    store_t2 = storage / "kraut_control.tent2"
    store_t2.write_text(json.dumps({"data": {"counters": {"existing": 1}}}), encoding="utf-8")
    ss_seeding._patch_drying_tent_store(store_t2)
    dry_data = json.loads(store_t2.read_text(encoding="utf-8"))["data"]["counters"]
    assert dry_data["existing"] == 1
    assert dry_data["drying_equilibrium_hours"] == 14.5

    # _wait_for_store_file timeout path.
    with pytest.raises(TimeoutError, match="Store file did not appear"):
        await ss_seeding._wait_for_store_file(
            storage / "kraut_control.missing", timeout_s=0.0, poll_interval_s=0.001
        )

    # _seed_multi_phase_run_history & _seed_drying_tent_state via WS disable/re-enable.
    ws_msgs: list[object] = [
        {"type": "auth_required"},
        {"type": "auth_ok"},
        {"id": 1, "type": "result", "success": True, "result": {}},
        {"id": 2, "type": "result", "success": True, "result": {}},
        {"id": 3, "type": "result", "success": True, "result": {}},
        {"id": 4, "type": "result", "success": True, "result": {}},
    ]
    call_count = 0

    def _stab_handler(_m: str, _u: str, _p: object, _h: dict[str, str] | None) -> _FakeResponse:
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return _FakeResponse(200, '{"attributes": {"instant_score": 97.346}}')
        return _FakeResponse(500, "unavailable")

    client = ss_seeding._DemoClient(
        session=_FakeHttpSession(
            http_handler=_stab_handler,
            ws_factory=lambda _u, _m: _FakeWebSocket(ws_msgs),
        ),  # type: ignore[arg-type]
        token="tok",
    )
    await ss_seeding._seed_multi_phase_run_history(client, "tent1", "camera.hops_tent")
    assert (
        json.loads(store_t1.read_text(encoding="utf-8"))["data"]["counters"]["stability_score_ema"]
        == 97.35
    )

    # Second run hits RuntimeError fallback -> 95.0.
    ws2 = _FakeWebSocket(
        [
            {"type": "auth_required"},
            {"type": "auth_ok"},
            {"id": 1, "type": "result", "success": True, "result": {}},
            {"id": 2, "type": "result", "success": True, "result": {}},
        ]
    )
    client._ws = None
    client.session = _FakeHttpSession(  # type: ignore[assignment]
        http_handler=_stab_handler, ws_factory=lambda _u, _m: ws2
    )
    await ss_seeding._seed_multi_phase_run_history(client, "tent1", "camera.hops_tent")
    assert (
        json.loads(store_t1.read_text(encoding="utf-8"))["data"]["counters"]["stability_score_ema"]
        == 95.0
    )

    # Drying tent wrapper.
    ws3 = _FakeWebSocket(
        [
            {"type": "auth_required"},
            {"type": "auth_ok"},
            {"id": 1, "type": "result", "success": True, "result": {}},
            {"id": 2, "type": "result", "success": True, "result": {}},
        ]
    )
    client._ws = None
    client.session = _FakeHttpSession(ws_factory=lambda _u, _m: ws3)  # type: ignore[assignment]
    await ss_seeding._seed_drying_tent_state(client, "tent2")


# ---------------------------------------------------------------------------
# Playwright Lazy Loader, Auth Script, WorkerState, Capture Groups, AiGate
# ---------------------------------------------------------------------------


def test_load_async_playwright_missing_and_present(monkeypatch: pytest.MonkeyPatch) -> None:
    """Lazy Playwright loader gives actionable error when absent and returns factory when present."""
    monkeypatch.setitem(sys.modules, "playwright", None)
    monkeypatch.setitem(sys.modules, "playwright.async_api", None)
    with pytest.raises(RuntimeError, match="Playwright is required"):
        cs._load_async_playwright()

    fake_pkg = types.ModuleType("playwright")
    fake_api = types.ModuleType("playwright.async_api")
    sentinel = object()
    fake_api.async_playwright = sentinel  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "playwright", fake_pkg)
    monkeypatch.setitem(sys.modules, "playwright.async_api", fake_api)
    assert cs._load_async_playwright() is sentinel


async def test_auth_init_script_dismiss_dialog_and_bottom_measurement() -> None:
    """Auth init script encodes tokens/theme, confirm dismisses safely, bottom measurement validates."""
    script = cs._build_auth_init_script(
        {"access_token": "at_1", "refresh_token": "rt_1"},
        dark=True,
        base_url="http://127.0.0.1:18123",
    )
    assert '"dark": true' in script.replace('\\"', '"')
    assert "hassTokens" in script

    ctx = _FakeContext()
    await cs._inject_auth(ctx, {"access_token": "at_1", "refresh_token": "rt_1"}, dark=False)
    assert len(ctx.init_scripts) == 1

    # Confirm visible -> clicked; confirm hidden -> not clicked; confirm raises -> swallowed.
    page_vis = _FakePage(locator_overrides={"role:button:Confirm": {"count": 1, "visible": True}})
    await cs._dismiss_http_confirm_if_present(page_vis)
    assert ("click", "role:button:Confirm") in page_vis.actions

    page_err = _FakePage(
        locator_overrides={
            "role:button:Confirm": {"count": 1, "is_visible_error": RuntimeError("detached")}
        }
    )
    await cs._dismiss_http_confirm_if_present(page_err)

    # Bottom measurement: finite float succeeds, non-finite raises.
    page_ok = _FakePage(bottom_sequence=[700.0, 740.0, 741.5])
    stable = await cs._wait_for_stable_bottom(
        page_ok, scope_tags=("hui-view",), leaf_selectors=("ha-card",), max_checks=4
    )
    assert stable == 741.5

    page_drift = _FakePage(bottom_sequence=[100.0, 200.0, 300.0])
    drifted = await cs._wait_for_stable_bottom(
        page_drift, scope_tags=("hui-view",), leaf_selectors=("ha-card",), max_checks=2
    )
    assert drifted == 300.0

    page_nan = _FakePage(bottom_sequence=[float("nan")])
    with pytest.raises(RuntimeError, match="Non-finite content bottom"):
        await cs._measure_content_bottom(
            page_nan, scope_tags=("hui-view",), leaf_selectors=("ha-card",)
        )


async def test_worker_state_navigate_timeouts_fallbacks_and_crops(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``_WorkerState`` uses 20s on cold load, 12s on SPA nav, falls back on failure, and validates crops."""
    monkeypatch.setattr(cs, "OUTPUT_DIR", tmp_path)
    submitted: list[tuple[bytes, Path]] = []

    # 1. Cold load gets 20000ms timeout; 2nd nav uses SPA pushState + 12000ms timeout.
    page = _FakePage(
        dialog_box={"x": 100.0, "y": 80.0, "width": 500.0, "height": 400.0},
    )
    worker = cs._WorkerState(
        page=page,
        mode="dark",
        selected=set(cs.ALL_SHOT_NAMES),
        submit_png=lambda b, p: submitted.append((b, p)),
    )
    await worker.navigate("/kraut-control/overview")
    assert page.gotos == [("http://127.0.0.1:18123/kraut-control/overview", "domcontentloaded")]
    assert page.wait_fn_calls[0][2] == 20000

    await worker.navigate("/kraut-control/flower_tent_1")
    assert ("pushState", "/kraut-control/flower_tent_1") in page.actions
    # wait_fn_calls[1] is pathname check (3000ms), wait_fn_calls[2] is _wait_for_view_ready (12000ms).
    assert page.wait_fn_calls[1][2] == 3000
    assert page.wait_fn_calls[2][2] == 12000

    await worker.capture_fitted("dashboard-overview")
    await worker.capture_card_crop("kraut-control-camera-card", "dashboard-camera")
    await worker.capture_dialog_crop("setup-step1")
    assert [p.name for _, p in submitted] == [
        "dashboard-overview-dark.webp",
        "dashboard-camera-dark.webp",
        "setup-step1-dark.webp",
    ]

    # 2. SPA pathname timeout + view-ready timeout both trigger full goto fallback.
    fallback_page = _FakePage(
        wait_fn_errors=[RuntimeError("spa timeout"), RuntimeError("view timeout"), None],
        dialog_box=None,
    )
    worker2 = cs._WorkerState(
        page=fallback_page,
        mode="light",
        selected={"setup-step1"},
        submit_png=lambda b, p: submitted.append((b, p)),
        initialized=True,
    )
    await worker2.navigate("/kraut-control/settings")
    assert len(fallback_page.gotos) == 2

    # Dialog box is None -> falls back to full 760px viewport capture.
    await worker2.capture_dialog_crop("setup-step1")
    assert fallback_page.screenshots[-1][0] is None

    # Degenerate dialog box outside viewport -> falls back to 760px viewport capture.
    degen_dialog_page = _FakePage(
        dialog_box={"x": 2000.0, "y": 2000.0, "width": 100.0, "height": 100.0}
    )
    worker3 = cs._WorkerState(
        page=degen_dialog_page,
        mode="light",
        selected={"setup-step1"},
        submit_png=lambda b, p: submitted.append((b, p)),
    )
    await worker3.capture_dialog_crop("setup-step1")
    assert degen_dialog_page.screenshots[-1][0] is None

    # Degenerate card crop height -> raises RuntimeError.
    degen_card_page = _FakePage(card_box={"x": 0.0, "y": 4000.0, "width": 400.0, "height": 200.0})
    worker4 = cs._WorkerState(
        page=degen_card_page,
        mode="light",
        selected={"dashboard-camera"},
        submit_png=lambda b, p: submitted.append((b, p)),
    )
    with pytest.raises(RuntimeError, match="Degenerate card crop height"):
        await worker4.capture_card_crop("kraut-control-camera-card", "dashboard-camera")


async def test_capture_groups_and_ai_check_gate_ordering(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """All 4 capture groups emit every selected shot and stagger AI Check across themes."""
    monkeypatch.setattr(cs, "OUTPUT_DIR", tmp_path)

    # Exercise _AiCheckGate with controlled monotonic clock including 0.0 edge case.
    clock_val = 0.0
    sleeps: list[float] = []

    async def _fake_sleep(delay: float) -> None:
        nonlocal clock_val
        sleeps.append(delay)
        clock_val += delay

    monkeypatch.setattr(time, "monotonic", lambda: clock_val)
    monkeypatch.setattr(asyncio, "sleep", _fake_sleep)
    gate = cs._AiCheckGate(min_interval_s=2.0)
    await gate.acquire_slot()
    assert sleeps == []
    clock_val = 0.5
    await gate.acquire_slot()
    assert sleeps == [pytest.approx(1.5)]
    clock_val = 10.0
    await gate.acquire_slot()
    assert len(sleeps) == 1

    # Run all 4 groups in both light and dark modes.
    for mode in ("light", "dark"):
        captured: list[str] = []

        def _record_png(_b: bytes, p: Path, cap: list[str] = captured) -> None:
            cap.append(p.name)

        page = _FakePage(
            dialog_box={"x": 100.0, "y": 100.0, "width": 480.0, "height": 420.0},
            locator_overrides=(
                {'input[name="name"]': {"is_visible_error": RuntimeError("hidden")}}
                if mode == "dark"
                else {}
            ),
        )
        worker = cs._WorkerState(
            page=page,
            mode=mode,
            selected=set(cs.ALL_SHOT_NAMES),
            submit_png=_record_png,
        )
        await cs._capture_group_tents(worker)
        await cs._capture_group_subviews(worker, entry1_id="entry_1")
        await cs._capture_group_field_guide(worker, ai_gate=cs._AiCheckGate(min_interval_s=0.0))
        await cs._capture_group_config(
            worker,
            device_map={"Flower Tent 1": "dev_1", "Coco Drip Zone": "dev_2"},
        )
        expected = {f"{name}-{mode}.webp" for name in cs.ALL_SHOT_NAMES}
        assert set(captured) == expected

        # Verify light runs AI Check before tab-diagnostics while dark runs AI Check after tab-setup.
        ai_idx = captured.index(f"field-guide-ai-check-{mode}.webp")
        diag_idx = captured.index(f"field-guide-diagnostics-{mode}.webp")
        if mode == "light":
            assert ai_idx < diag_idx
        else:
            assert ai_idx > diag_idx

    # Empty selections and missing device IDs exit cleanly without navigating.
    idle_page = _FakePage(
        locator_overrides={
            '[data-show-all="true"]': {"count": 0},
            "[data-scope-select]": {"count": 0},
            '[data-nav-tab="group:climate_vpd"]': {"count": 0},
        }
    )
    idle_worker = cs._WorkerState(
        page=idle_page,
        mode="light",
        selected=set(),
        submit_png=lambda _b, _p: None,
    )
    await cs._capture_group_tents(idle_worker)
    await cs._capture_group_subviews(idle_worker, entry1_id="e1")
    await cs._capture_group_field_guide(idle_worker, ai_gate=cs._AiCheckGate())
    await cs._capture_group_config(idle_worker, device_map={})
    assert idle_page.gotos == []

    # Subviews without optional buttons/selects + config with missing device_id still complete.
    partial_worker = cs._WorkerState(
        page=idle_page,
        mode="light",
        selected={"subview-journal", "dashboard-settings", "device-growbox", "field-guide-targets"},
        submit_png=lambda _b, _p: None,
    )
    await cs._capture_group_subviews(partial_worker, entry1_id="e1")
    await cs._capture_group_config(partial_worker, device_map={})
    await cs._capture_group_field_guide(partial_worker, ai_gate=cs._AiCheckGate())


async def test_theme_context_parallel_capture_and_cleanup_on_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Context, page, and future cleanup run deterministically on both success and failure."""
    monkeypatch.setattr(cs, "OUTPUT_DIR", tmp_path)

    # _create_theme_context closes context if _inject_auth fails.
    bad_ctx = _FakeContext(init_script_error=RuntimeError("script fail"))
    browser = _FakeBrowser(context_factory=lambda _kw: bad_ctx)
    with pytest.raises(RuntimeError, match="script fail"):
        await cs._create_theme_context(
            browser, {"access_token": "a", "refresh_token": "r"}, dark=True
        )
    assert bad_ctx.closed

    # _capture_theme_parallel skips page creation when no group matches.
    empty_ctx = _FakeContext()
    await cs._capture_theme_parallel(
        empty_ctx,
        mode="light",
        entry1_id="e1",
        device_map={},
        selected=set(),
        workers_per_theme=3,
        submit_png=lambda _b, _p: None,
        ai_gate=cs._AiCheckGate(),
    )
    assert empty_ctx.pages == []

    # Page closes even if set_fixed_time raises.
    clock_fail_ctx = _FakeContext(page_factory=lambda: _FakePage(clock_error=RuntimeError("clk")))
    with pytest.raises(RuntimeError, match="clk"):
        await cs._capture_theme_parallel(
            clock_fail_ctx,
            mode="light",
            entry1_id="e1",
            device_map={},
            selected={"dashboard-overview"},
            workers_per_theme=2,
            submit_png=lambda _b, _p: None,
            ai_gate=cs._AiCheckGate(),
        )
    assert len(clock_fail_ctx.pages) == 1
    assert clock_fail_ctx.pages[0].closed

    # _capture_all_async pipelines WebP encoding and writes real WebP output.
    good_ctx = _FakeContext()
    executor = _SyncExecutor()
    cap_s, opt_s = await cs._capture_all_async(
        {"dark": good_ctx},
        entry1_id="e1",
        device_map={},
        selected={"dashboard-overview"},
        workers_per_theme=2,
        image_executor=executor,  # type: ignore[arg-type]
    )
    assert cap_s >= 0.0 and opt_s >= 0.0
    assert (tmp_path / "dashboard-overview-dark.webp").is_file()

    # _capture_all_async cancels pending futures when an error occurs.
    with pytest.raises(RuntimeError, match="clk"):
        await cs._capture_all_async(
            {
                "light": _FakeContext(
                    page_factory=lambda: _FakePage(clock_error=RuntimeError("clk"))
                )
            },
            entry1_id="e1",
            device_map={},
            selected={"dashboard-overview"},
            workers_per_theme=1,
            image_executor=_SyncExecutor(),  # type: ignore[arg-type]
        )

    # _close_browser_resources closes every context and browser even when one raises.
    ctx_fail = _FakeContext(close_error=RuntimeError("ctx1 boom"))
    ctx_ok = _FakeContext()
    browser_fail = _FakeBrowser(close_error=RuntimeError("browser boom"))
    with pytest.raises(RuntimeError, match="ctx1 boom"):
        await cs._close_browser_resources(
            browser_fail, {"a": ctx_fail, "b": ctx_ok}, suppress_errors=False
        )
    assert ctx_fail.closed and ctx_ok.closed and browser_fail.closed

    # suppress_errors=True absorbs cleanup errors without masking caller exceptions.
    ctx_fail2 = _FakeContext(close_error=RuntimeError("ctx fail"))
    browser_fail2 = _FakeBrowser(close_error=RuntimeError("browser fail"))
    await cs._close_browser_resources(browser_fail2, {"a": ctx_fail2}, suppress_errors=True)
    assert ctx_fail2.closed and browser_fail2.closed


# ---------------------------------------------------------------------------
# Pillow / WebP Encoding, Dark Framing Audit & Parallel Optimization
# ---------------------------------------------------------------------------


def test_webp_encode_reoptimize_audit_and_error_handling(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """WebP workers encode/reoptimize atomically, audit dark margins, and handle Pillow errors."""
    # Degenerate 0x0 image audit returns None; light image audit returns None.
    assert ss_imaging._audit_dark_rgb("x-light.webp", Image.new("RGB", (4, 4))) is None
    assert ss_imaging._audit_dark_rgb("x-dark.webp", Image.new("RGB", (0, 4))) is None

    # Dark image with 10 trailing uniform rows -> exact audit count = 10; all-uniform = full h.
    dark_png = _make_png_bytes(width=40, height=20, bottom_rows=10)
    dark_path = tmp_path / "shot-dark.webp"
    before, after, audit = ss_imaging._encode_webp_and_audit_worker(dark_png, str(dark_path))
    assert before == len(dark_png) and after > 0
    assert audit == ("shot-dark.webp", 40, 20, 10)
    assert dark_path.is_file()

    uniform_png = _make_png_bytes(width=20, height=12, bottom_rows=12)
    uniform_path = tmp_path / "uniform-dark.webp"
    _, _, uni_audit = ss_imaging._encode_webp_and_audit_worker(uniform_png, str(uniform_path))
    assert uni_audit == ("uniform-dark.webp", 20, 12, 12)

    # Empty PNG payload -> ValueError; corrupted bytes -> RuntimeError.
    with pytest.raises(ValueError, match="Empty PNG payload"):
        ss_imaging._encode_webp_and_audit_worker(b"", str(tmp_path / "empty-dark.webp"))
    with pytest.raises(RuntimeError, match="Failed to encode WebP"):
        ss_imaging._encode_webp_and_audit_worker(b"not-a-png", str(tmp_path / "bad-dark.webp"))
    assert not (tmp_path / "bad-dark.webp").exists()

    # Re-optimize: already optimal stays same size; larger uncompressed WebP shrinks atomically.
    re_before, re_after, _ = ss_imaging._reoptimize_webp_and_audit_worker(str(dark_path))
    assert re_after == re_before

    bloated_path = tmp_path / "bloated-light.webp"
    with Image.open(io.BytesIO(_make_png_bytes(width=64, height=64, bottom_rows=0))) as img:
        img.save(bloated_path, format="WEBP", lossless=True, quality=0, method=0)
    bloated_before = bloated_path.stat().st_size
    # Pad with valid RIFF/WebP? Or save uncompressed-ish RGBA/method=0 -> re-encode at method=6.
    b_before, b_after, b_audit = ss_imaging._reoptimize_webp_and_audit_worker(str(bloated_path))
    assert b_before == bloated_before
    assert b_after <= b_before
    assert b_audit is None

    # Force a strictly larger file by saving lossless=True method=0 on a larger patterned image.
    pat = Image.new("RGB", (128, 128))
    for y in range(128):
        for x in range(128):
            pat.putpixel((x, y), ((x * 7) % 256, (y * 11) % 256, ((x + y) * 5) % 256))
    shrink_path = tmp_path / "shrink-light.webp"
    pat.save(shrink_path, format="WEBP", lossless=True, quality=0, method=0)
    s_before, s_after, _ = ss_imaging._reoptimize_webp_and_audit_worker(str(shrink_path))
    assert s_after < s_before

    # Corrupted WebP -> RuntimeError; symlink WebP -> ValueError.
    corrupt_path = tmp_path / "corrupt-dark.webp"
    corrupt_path.write_bytes(b"garbage-webp")
    with pytest.raises(RuntimeError, match="Failed to re-optimize WebP"):
        ss_imaging._reoptimize_webp_and_audit_worker(str(corrupt_path))
    corrupt_path.unlink()

    sym_webp = tmp_path / "sym-dark.webp"
    sym_webp.symlink_to(dark_path)
    with pytest.raises(ValueError, match="symlink"):
        ss_imaging._reoptimize_webp_and_audit_worker(str(sym_webp))

    # _list_regular_theme_webps ignores non-theme .webp and symlinks.
    (tmp_path / "ignored.webp").write_bytes(b"x")
    listed = ss_imaging._list_regular_theme_webps(tmp_path)
    assert sym_webp not in listed
    assert (tmp_path / "ignored.webp") not in listed
    assert dark_path in listed

    # _report_optimization_and_audit: empty no-op, warning >80px blank bottom, and 0-byte safety.
    ss_imaging._report_optimization_and_audit([])
    assert capsys.readouterr().out == ""
    ss_imaging._report_optimization_and_audit(
        [(0, 0, ("warn-dark.webp", 1200, 900, 95)), (1000, 800, ("ok-dark.webp", 1200, 900, 20))]
    )
    out = capsys.readouterr().out
    assert "[WARN: >80px blank bottom]" in out
    assert "ok-dark.webp" in out

    # _optimize_screenshots uses executor and skips empty directories cleanly.
    empty_dir = tmp_path / "empty_shots"
    empty_dir.mkdir()
    ss_imaging._optimize_screenshots(empty_dir)

    # Verify real _create_image_executor constructs and shuts down cleanly before monkeypatching.
    real_exec = ss_imaging._create_image_executor()
    real_exec.shutdown(wait=True)

    sync_exec = _SyncExecutor()
    monkeypatch.setattr(ss_imaging, "_create_image_executor", lambda max_tasks=None: sync_exec)
    ss_imaging._optimize_screenshots(tmp_path)


# ---------------------------------------------------------------------------
# CLI Parsing, _run_demo_hass, Subprocess Termination, Session & main()
# ---------------------------------------------------------------------------


def test_cli_parsing_strict_abbreviations_and_resolvers() -> None:
    """CLI rejects abbreviated flags, validates hidden runner flag, and resolves filters."""
    defaults = cs._parse_args([])
    assert defaults.optimize_only is False
    assert defaults.workers == cs.DEFAULT_WORKERS_PER_THEME
    assert defaults.theme == "both"
    assert defaults.only == []
    assert defaults.run_demo_hass is None

    parsed = cs._parse_args(
        ["--workers", "2", "--theme", "dark", "--only", "dashboard-tent,field-guide-*"]
    )
    assert parsed.workers == 2
    assert parsed.theme == "dark"
    assert parsed.only == ["dashboard-tent,field-guide-*"]

    runner = cs._parse_args(["--run-demo-hass", "/tmp/demo", "2026-12-19T10:00:00+01:00"])
    assert runner.run_demo_hass == ["/tmp/demo", "2026-12-19T10:00:00+01:00"]

    # Prefix abbreviation disabled via allow_abbrev=False.
    for bad_argv in (["--opt"], ["--work", "2"], ["--th", "dark"], ["--run-demo-hass", "/only1"]):
        with pytest.raises(SystemExit) as exc_info:
            cs._parse_args(bad_argv)
        assert exc_info.value.code == 2

    assert cs._clamp_workers(-2) == 1
    assert cs._clamp_workers(0) == 1
    assert cs._clamp_workers(4) == 4
    assert cs._clamp_workers(99) == 6

    assert cs._resolve_themes("both") == (("light", False), ("dark", True))
    assert cs._resolve_themes("light") == (("light", False),)
    assert cs._resolve_themes("dark") == (("dark", True),)
    with pytest.raises(ValueError, match="Unsupported theme"):
        cs._resolve_themes("sepia")

    assert cs._resolve_selected_shots([]) == set(cs.ALL_SHOT_NAMES)
    assert cs._resolve_selected_shots([" , "]) == set(cs.ALL_SHOT_NAMES)
    assert cs._resolve_selected_shots(["field-guide-*,setup"]) == {
        "field-guide-diagnostics",
        "field-guide-calculators",
        "field-guide-targets",
        "field-guide-handbook",
        "field-guide-setup",
        "field-guide-ai-check",
        "setup-step1",
    }
    with pytest.raises(ValueError, match="matched no screenshots"):
        cs._resolve_selected_shots(["nonexistent-view"])


def test_run_demo_hass_validation_missing_dep_and_mocked_launch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """``_run_demo_hass`` validates timestamp/dir, reports missing time_machine, and invokes HA."""
    assert ss_seeding._run_demo_hass(str(tmp_path), "not-a-timestamp") == 1
    assert "Invalid ISO timestamp" in capsys.readouterr().err

    assert (
        ss_seeding._run_demo_hass(str(tmp_path / "missing"), ss_seeding.DEMO_FIXED_NOW.isoformat())
        == 1
    )
    assert "Invalid demo config directory" in capsys.readouterr().err

    monkeypatch.setitem(sys.modules, "time_machine", None)
    assert ss_seeding._run_demo_hass(str(tmp_path), ss_seeding.DEMO_FIXED_NOW.isoformat()) == 1
    assert "time-machine is required" in capsys.readouterr().err

    # Mock time_machine and homeassistant.__main__.main for full offline success path.
    travel_args: list[tuple[str, bool]] = []
    ha_argv_seen: list[list[str]] = []

    class _FakeTravel:
        def __init__(self, iso: str, *, tick: bool) -> None:
            travel_args.append((iso, tick))

        def __enter__(self) -> None:
            return None

        def __exit__(self, *_a: object) -> None:
            return None

    fake_tm = types.ModuleType("time_machine")
    fake_tm.travel = _FakeTravel  # type: ignore[attr-defined]
    fake_ha_pkg = types.ModuleType("homeassistant")
    fake_ha_main = types.ModuleType("homeassistant.__main__")

    def _fake_ha_main() -> int:
        ha_argv_seen.append(list(sys.argv))
        return 0

    fake_ha_main.main = _fake_ha_main  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "time_machine", fake_tm)
    monkeypatch.setitem(sys.modules, "homeassistant", fake_ha_pkg)
    monkeypatch.setitem(sys.modules, "homeassistant.__main__", fake_ha_main)
    monkeypatch.setattr(sys, "path", ["", str(cs.REPO_ROOT), "/keep/me"])
    monkeypatch.setattr(sys, "argv", ["original"])

    with patch.dict(sys.modules):
        rc = ss_seeding._run_demo_hass(str(tmp_path), ss_seeding.DEMO_FIXED_NOW.isoformat())
    assert rc == 0
    assert travel_args == [(ss_seeding.DEMO_FIXED_NOW.isoformat(), True)]
    assert ha_argv_seen == [["hass", "-c", str(tmp_path)]]
    assert sys.path == ["/keep/me"]


def test_terminate_process_covers_all_exit_and_escalation_paths() -> None:
    """Process termination handles already-exited, graceful SIGTERM, SIGKILL escalation, and errors."""
    already_done = _FakeProcess(poll_result=0)
    ss_seeding._terminate_process(already_done)  # type: ignore[arg-type]
    assert not already_done.terminated and not already_done.killed

    graceful = _FakeProcess(wait_outcomes=[0])
    ss_seeding._terminate_process(graceful)  # type: ignore[arg-type]
    assert graceful.terminated and not graceful.killed

    escalated = _FakeProcess(wait_outcomes=[subprocess.TimeoutExpired("hass", 15), 0])
    ss_seeding._terminate_process(escalated)  # type: ignore[arg-type]
    assert escalated.terminated and escalated.killed
    assert escalated.wait_timeouts == [15.0, 5.0]

    stuck_kill = _FakeProcess(
        wait_outcomes=[
            subprocess.TimeoutExpired("hass", 15),
            subprocess.TimeoutExpired("hass", 5),
        ]
    )
    ss_seeding._terminate_process(stuck_kill)  # type: ignore[arg-type]
    assert stuck_kill.terminated and stuck_kill.killed

    term_err = _FakeProcess(terminate_error=ProcessLookupError("gone"))
    ss_seeding._terminate_process(term_err)  # type: ignore[arg-type]
    assert not term_err.killed

    kill_err = _FakeProcess(
        wait_outcomes=[subprocess.TimeoutExpired("hass", 15)],
        kill_error=ProcessLookupError("gone"),
    )
    ss_seeding._terminate_process(kill_err)  # type: ignore[arg-type]
    assert kill_err.killed


def _make_fake_pw_factory(browser: _FakeBrowser) -> Callable[[], object]:
    """Create a fake ``async_playwright`` factory yielding ``browser`` from ``chromium.launch``."""

    class _FakeChromium:
        async def launch(self, *, headless: bool) -> _FakeBrowser:
            assert headless is True
            return browser

    class _FakeRuntime:
        chromium = _FakeChromium()

    class _FakePwManager:
        async def __aenter__(self) -> _FakeRuntime:
            return _FakeRuntime()

        async def __aexit__(self, *_a: object) -> None:
            return None

    return _FakePwManager


def _patch_demo_session_stubs(monkeypatch: pytest.MonkeyPatch, browser: _FakeBrowser) -> None:
    """Stub HA setup/capture collaborators for offline ``_run_demo_session`` tests."""

    class _FakeSessionCM:
        def __init__(self, **_kw: object) -> None:
            self._inner = _FakeHttpSession(
                http_handler=lambda _m, _u, _p, _h: _FakeResponse(200, "{}")
            )

        async def __aenter__(self) -> _FakeHttpSession:
            return self._inner

        async def __aexit__(self, *_a: object) -> None:
            return None

    async def _noop_async(*_a: object, **_kw: object) -> object:
        return None

    async def _fake_onboarding(_c: ss_seeding._DemoClient) -> ss_seeding._TokenBundle:
        return {"access_token": "at", "refresh_token": "rt"}

    async def _fake_camera(_c: ss_seeding._DemoClient) -> str:
        return "camera.hops_tent"

    async def _fake_ai(_c: ss_seeding._DemoClient) -> str:
        return "ai_task.demo_advisor"

    async def _fake_t1(_c: ss_seeding._DemoClient, *, camera_entity_id: str) -> str:
        return "entry_1"

    async def _fake_overlapped(_c: ss_seeding._DemoClient) -> dict[str, str]:
        return {"Flower Tent 1": "dev_1"}

    monkeypatch.setattr(aiohttp, "ClientSession", _FakeSessionCM)
    monkeypatch.setattr(ss_seeding, "_wait_for_ha", _noop_async)
    monkeypatch.setattr(ss_seeding, "_complete_onboarding", _fake_onboarding)
    monkeypatch.setattr(ss_seeding, "_wait_for_entities", _noop_async)
    monkeypatch.setattr(ss_seeding, "_create_demo_camera", _fake_camera)
    monkeypatch.setattr(ss_seeding, "_create_demo_ai_task", _fake_ai)
    monkeypatch.setattr(ss_seeding, "_create_tent_1_entry", _fake_t1)
    monkeypatch.setattr(ss_seeding, "_wait_for_populated_states", _noop_async)
    monkeypatch.setattr(ss_seeding, "_seed_multi_phase_run_history", _noop_async)
    monkeypatch.setattr(ss_seeding, "_run_tending_buttons", _noop_async)
    monkeypatch.setattr(ss_seeding, "_run_bounded_irrigation_pulse", _noop_async)
    monkeypatch.setattr(ss_seeding, "_run_overlapped_demo_setup", _fake_overlapped)
    monkeypatch.setattr(ss_seeding, "_wait_for_recorder_ready", _noop_async)
    monkeypatch.setattr(ss_seeding, "_seed_recorder_history", lambda: None)
    monkeypatch.setattr(cs, "_load_async_playwright", lambda: _make_fake_pw_factory(browser))
    monkeypatch.setattr(ss_imaging, "_create_image_executor", _SyncExecutor)


async def test_run_demo_session_end_to_end_and_browser_cleanup_on_overlapped_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``_run_demo_session`` orchestrates setup/capture and closes Chromium even on gather failure."""
    monkeypatch.setattr(cs, "OUTPUT_DIR", tmp_path / "out")
    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", tmp_path / "demo")
    (tmp_path / "demo").mkdir()

    fake_clock = 1000.0
    monkeypatch.setattr(time, "monotonic", lambda: fake_clock)

    fake_browser = _FakeBrowser()
    _patch_demo_session_stubs(monkeypatch, fake_browser)

    await cs._run_demo_session(
        selected={"dashboard-overview"},
        themes=(("light", False), ("dark", True)),
        workers_per_theme=1,
        t_total_start=995.0,
    )
    assert fake_browser.closed
    assert len(fake_browser.contexts) == 2
    assert all(ctx.closed for ctx in fake_browser.contexts)
    assert (tmp_path / "out" / "dashboard-overview-light.webp").is_file()
    assert (tmp_path / "out" / "dashboard-overview-dark.webp").is_file()

    # Also verify full demo session propagates explicit isolated demo_dir cleanly.
    seen_demo_dirs: list[Path | None] = []

    async def _cap_cam(_c: ss_seeding._DemoClient, *, demo_dir: Path | None = None) -> str:
        seen_demo_dirs.append(demo_dir)
        return "camera.hops_tent"

    async def _cap_hist(
        _c: ss_seeding._DemoClient, _e: str, _cam: str, *, demo_dir: Path | None = None
    ) -> None:
        seen_demo_dirs.append(demo_dir)

    async def _cap_over(
        _c: ss_seeding._DemoClient, *, demo_dir: Path | None = None
    ) -> dict[str, str]:
        seen_demo_dirs.append(demo_dir)
        return {"Flower Tent 1": "dev_1"}

    async def _cap_wait_rec(**kw: object) -> None:
        raw_dir = kw.get("demo_dir")
        seen_demo_dirs.append(raw_dir if isinstance(raw_dir, Path) else None)

    def _cap_seed_rec(demo_dir: Path | None = None, **_kw: object) -> None:
        seen_demo_dirs.append(demo_dir)

    iso_browser = _FakeBrowser()
    monkeypatch.setattr(ss_seeding, "_create_demo_camera", _cap_cam)
    monkeypatch.setattr(ss_seeding, "_seed_multi_phase_run_history", _cap_hist)
    monkeypatch.setattr(ss_seeding, "_run_overlapped_demo_setup", _cap_over)
    monkeypatch.setattr(ss_seeding, "_wait_for_recorder_ready", _cap_wait_rec)
    monkeypatch.setattr(ss_seeding, "_seed_recorder_history", _cap_seed_rec)
    monkeypatch.setattr(cs, "_load_async_playwright", lambda: _make_fake_pw_factory(iso_browser))
    iso_dir = tmp_path / "isolated_demo"
    iso_dir.mkdir()
    await cs._run_demo_session(
        selected={"dashboard-overview"},
        themes=(("light", False),),
        workers_per_theme=1,
        t_total_start=995.0,
        demo_dir=iso_dir,
    )
    assert seen_demo_dirs == [iso_dir, iso_dir, iso_dir, iso_dir, iso_dir]

    # Verify Chromium + contexts STILL close when overlapped setup raises during gather.
    leaked_guard_browser = _FakeBrowser()

    async def _failing_overlapped(_c: ss_seeding._DemoClient) -> dict[str, str]:
        await asyncio.sleep(0)
        raise RuntimeError("tent2 setup failed")

    monkeypatch.setattr(
        cs, "_load_async_playwright", lambda: _make_fake_pw_factory(leaked_guard_browser)
    )
    monkeypatch.setattr(ss_seeding, "_run_overlapped_demo_setup", _failing_overlapped)
    with pytest.raises(RuntimeError, match="tent2 setup failed"):
        await cs._run_demo_session(
            selected={"dashboard-overview"},
            themes=(("light", False),),
            workers_per_theme=1,
            t_total_start=995.0,
        )
    assert leaked_guard_browser.closed
    assert all(ctx.closed for ctx in leaked_guard_browser.contexts)


async def test_run_overlapped_demo_setup_calls_all_steps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``_run_overlapped_demo_setup`` executes Tent 2, drying seed, automations, registry, journal."""
    order: list[str] = []

    async def _t2(_c: ss_seeding._DemoClient) -> str:
        order.append("t2")
        return "entry_2"

    async def _wait(_c: ss_seeding._DemoClient, _e: object) -> None:
        order.append("wait")

    async def _dry(_c: ss_seeding._DemoClient, eid: str, *, demo_dir: Path | None = None) -> None:
        del demo_dir
        order.append(f"dry:{eid}")

    async def _auto(_c: ss_seeding._DemoClient) -> None:
        order.append("auto")

    async def _dev(_c: ss_seeding._DemoClient) -> dict[str, str]:
        order.append("dev")
        return {"Flower Tent 1": "dev_1"}

    async def _journal(_c: ss_seeding._DemoClient) -> None:
        order.append("journal")

    monkeypatch.setattr(ss_seeding, "_create_tent_2_entry", _t2)
    monkeypatch.setattr(ss_seeding, "_wait_for_populated_states", _wait)
    monkeypatch.setattr(ss_seeding, "_seed_drying_tent_state", _dry)
    monkeypatch.setattr(ss_seeding, "_create_demo_automations", _auto)
    monkeypatch.setattr(ss_seeding, "_ensure_grow_room_area_and_device_map", _dev)
    monkeypatch.setattr(ss_seeding, "_seed_demo_journal_and_metadata", _journal)

    client = ss_seeding._DemoClient(session=_FakeHttpSession())  # type: ignore[arg-type]
    res = await ss_seeding._run_overlapped_demo_setup(client)
    assert res == {"Flower Tent 1": "dev_1"}
    assert order == ["t2", "wait", "dry:entry_2", "wait", "auto", "dev", "journal"]


def test_main_cli_dispatch_subprocess_lifecycle_and_error_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """``main(argv)`` isolates HA config in a temp dir, redacts crash logs, and always cleans up."""
    # 1. --run-demo-hass dispatch
    hass_calls: list[tuple[str, str]] = []

    def _fake_run_hass(cfg: str, ts: str) -> int:
        hass_calls.append((cfg, ts))
        return 0

    monkeypatch.setattr(ss_seeding, "_run_demo_hass", _fake_run_hass)
    assert cs.main(["--run-demo-hass", "/tmp/x", "2026-12-19T10:00:00+01:00"]) == 0
    assert hass_calls == [("/tmp/x", "2026-12-19T10:00:00+01:00")]

    # 2. --optimize-only dispatch (never touches real docs/images/screenshots)
    opt_dirs: list[Path | None] = []
    monkeypatch.setattr(cs, "OUTPUT_DIR", tmp_path / "shots")
    monkeypatch.setattr(ss_imaging, "_optimize_screenshots", lambda d=None: opt_dirs.append(d))
    assert cs.main(["--optimize-only"]) == 0
    assert opt_dirs == [(tmp_path / "shots").resolve()]

    # 3. Invalid --only returns exit code 2 cleanly.
    assert cs.main(["--only", "does-not-exist"]) == 2
    assert "ERROR:" in capsys.readouterr().err

    # 4. Successful capture run stages into isolated TemporaryDirectory (never pollutes demo_config).
    staged_dirs: list[Path] = []
    session_calls = 0

    def _record_prepare(target_dir: Path | None = None, *, ha_port: int | None = None) -> Path:
        assert target_dir is not None
        assert target_dir != ss_seeding.DEMO_CONFIG_DIR
        assert ha_port == ss_seeding.HA_PORT
        staged_dirs.append(target_dir)
        return target_dir

    monkeypatch.setattr(ss_seeding, "_prepare_demo_dir", _record_prepare)
    monkeypatch.setattr(ss_seeding, "find_available_port", lambda _h, port: port)

    popen_kwargs: list[dict[str, object]] = []
    fake_proc = _FakeProcess()

    def _fake_popen(cmd: list[str], *, stdout: TextIO, **kwargs: object) -> _FakeProcess:
        assert isinstance(cmd, list)
        assert kwargs.get("shell") is None
        assert kwargs.get("close_fds") is True
        assert kwargs.get("cwd") == str(cs.REPO_ROOT)
        assert Path(cmd[4]) == staged_dirs[-1]
        popen_kwargs.append({"cmd": cmd, **kwargs})
        stdout.write("HA boot line\nBearer secret_tok_999\n")
        return fake_proc

    async def _ok_session(**_kw: object) -> None:
        nonlocal session_calls
        session_calls += 1

    monkeypatch.setattr(subprocess, "Popen", _fake_popen)
    monkeypatch.setattr(cs, "_run_demo_session", _ok_session)

    assert cs.main(["--theme", "dark", "--workers", "2", "--only", "dashboard-tent"]) == 0
    assert session_calls == 1
    assert fake_proc.terminated is True
    assert not staged_dirs[-1].exists()

    # 5. Session failure prints redacted log tail, terminates proc, closes log, and deletes temp dir.
    fail_proc = _FakeProcess()

    def _fail_popen(cmd: list[str], *, stdout: TextIO, **kwargs: object) -> _FakeProcess:
        stdout.write("fatal startup error with Bearer leak_token_abc\n")
        return fail_proc

    async def _boom_session(**_kw: object) -> None:
        raise RuntimeError("session exploded")

    monkeypatch.setattr(subprocess, "Popen", _fail_popen)
    monkeypatch.setattr(cs, "_run_demo_session", _boom_session)
    with pytest.raises(RuntimeError, match="session exploded"):
        cs.main(["--theme", "light"])
    stderr = capsys.readouterr().err
    assert "Last 50 lines of capture-hass.log" in stderr
    assert "Bearer [REDACTED]" in stderr
    assert "leak_token_abc" not in stderr
    assert fail_proc.terminated is True
    assert not staged_dirs[-1].exists()

    # 6. Popen OSError still closes log handle and removes temp staging dir cleanly.
    def _oserr_popen(_cmd: list[str], **_kwargs: object) -> _FakeProcess:
        raise OSError("spawn failed")

    monkeypatch.setattr(subprocess, "Popen", _oserr_popen)
    with pytest.raises(OSError, match="spawn failed"):
        cs.main([])
    assert not staged_dirs[-1].exists()


def test_build_arg_parser_disables_abbreviation() -> None:
    """Argument parser explicitly sets ``allow_abbrev=False``."""
    parser = cs._build_arg_parser()
    assert isinstance(parser, argparse.ArgumentParser)
    assert parser.allow_abbrev is False


async def test_edge_branches_atomic_cleanup_sqlite_store_capture_and_main(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """Cover remaining defensive edge branches across I/O, SQLite, store, capture, and CLI."""
    # 1. _DemoClient._known_secrets picks up a token mutated after initialization.
    client = ss_seeding._DemoClient(session=_FakeHttpSession())  # type: ignore[arg-type]
    client.token = "late-bound-token"
    assert "late-bound-token" in client._known_secrets()

    # 3. _cleanup_demo_dir leaves custom_components alone if it contains extra files or is a file.
    demo_dir = tmp_path / "demo_edge"
    demo_dir.mkdir()
    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", demo_dir)
    cc_dir = demo_dir / "custom_components"
    cc_dir.mkdir()
    (cc_dir / "other_custom").mkdir()
    ss_seeding._cleanup_demo_dir()
    assert (cc_dir / "other_custom").is_dir()

    cc_file_demo = tmp_path / "demo_cc_file"
    cc_file_demo.mkdir()
    (cc_file_demo / "custom_components").write_text("not a dir", encoding="utf-8")
    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", cc_file_demo)
    ss_seeding._cleanup_demo_dir()
    assert (cc_file_demo / "custom_components").is_file()

    # 4. SQLite helpers: missing live row, missing meta row, empty events, partial required rows.
    db_path = tmp_path / "edge.db"
    _create_recorder_db(
        db_path,
        {
            "sensor.flower_tent_1_canopy_temperature": [],
            "sensor.grow_room_status": [("idle", ss_seeding.DEMO_FIXED_NOW_UTC.timestamp(), 1)],
        },
    )
    monkeypatch.setattr(ss_seeding, "DEMO_CONFIG_DIR", tmp_path)
    (tmp_path / "home-assistant_v2.db").write_bytes(db_path.read_bytes())
    assert ss_seeding._recorder_entities_ready() is False

    conn = sqlite3.connect(str(db_path))
    try:
        curves = ss_seeding._build_recorder_curves(49)
        ss_seeding._seed_curve_entity_history(
            conn,
            "sensor.flower_tent_1_canopy_temperature",
            curves["sensor.flower_tent_1_canopy_temperature"],
            now_ts=ss_seeding.DEMO_FIXED_NOW_UTC.timestamp(),
            steps=49,
            step_s=1800,
        )
        ss_seeding._seed_logbook_chain(
            conn,
            "sensor.does_not_exist",
            ((60.0, "on"),),
            now_ts=ss_seeding.DEMO_FIXED_NOW_UTC.timestamp(),
        )
        ss_seeding._seed_logbook_chain(
            conn, "sensor.grow_room_status", (), now_ts=ss_seeding.DEMO_FIXED_NOW_UTC.timestamp()
        )
        conn.commit()
    finally:
        conn.close()

    # 5. _wait_for_recorder_ready and _wait_for_store_file_sync retry-then-succeed branches.
    rec_checks = iter([False, True])
    monkeypatch.setattr(ss_seeding, "_recorder_entities_ready", lambda: next(rec_checks))
    await ss_seeding._wait_for_recorder_ready(timeout_s=1.0, poll_interval_s=0.001)

    delayed_store = tmp_path / "delayed.store"
    orig_ensure = ss_imaging._ensure_regular_or_missing
    store_polls = 0

    def _delayed_ensure(path: Path) -> os.stat_result | None:
        nonlocal store_polls
        if path == delayed_store:
            store_polls += 1
            if store_polls == 1:
                return None
            delayed_store.write_text("{}", encoding="utf-8")
        return orig_ensure(path)

    monkeypatch.setattr(ss_seeding, "_ensure_regular_or_missing", _delayed_ensure)
    ss_seeding._wait_for_store_file_sync(delayed_store, timeout_s=1.0, poll_interval_s=0.001)
    assert store_polls == 2
    monkeypatch.setattr(ss_seeding, "_ensure_regular_or_missing", orig_ensure)

    # 6. _patch_tent_1_store with missing journal and with non-dict journal elements.
    (tmp_path / "hops_tent.jpg").write_bytes(b"\xff\xd8\xff\xd9")
    store_none = tmp_path / "store_none.json"
    store_none.write_text(json.dumps({"data": {}}), encoding="utf-8")
    ss_seeding._patch_tent_1_store(
        store_none, steady_stability=95.0, camera_entity_id="camera.hops_tent"
    )
    assert (
        json.loads(store_none.read_text(encoding="utf-8"))["data"]["active_phase"] == "late_flower"
    )

    store_bad_item = tmp_path / "store_bad_item.json"
    store_bad_item.write_text(
        json.dumps({"data": {"current_run_journal": ["non-dict-item"]}}), encoding="utf-8"
    )
    ss_seeding._patch_tent_1_store(
        store_bad_item, steady_stability=95.0, camera_entity_id="camera.hops_tent"
    )

    # 7. _seed_multi_phase_run_history when instant_score is None keeps default 95.0.
    storage = tmp_path / ".storage"
    storage.mkdir(exist_ok=True)
    store_def = storage / "kraut_control.t_default"
    store_def.write_text(json.dumps({"data": {}}), encoding="utf-8")
    ws_def = _FakeWebSocket(
        [
            {"type": "auth_required"},
            {"type": "auth_ok"},
            {"id": 1, "type": "result", "success": True, "result": {}},
            {"id": 2, "type": "result", "success": True, "result": {}},
        ]
    )
    client_def = ss_seeding._DemoClient(
        session=_FakeHttpSession(
            http_handler=lambda _m, _u, _p, _h: _FakeResponse(200, '{"attributes": {}}'),
            ws_factory=lambda _u, _m: ws_def,
        ),  # type: ignore[arg-type]
        token="tok",
    )
    await ss_seeding._seed_multi_phase_run_history(client_def, "t_default", "camera.hops_tent")
    assert (
        json.loads(store_def.read_text(encoding="utf-8"))["data"]["counters"]["stability_score_ema"]
        == 95.0
    )

    # 8. _dismiss_http_confirm_if_present when Confirm button is absent.
    no_confirm_page = _FakePage(locator_overrides={"role:button:Confirm": {"count": 0}})
    await cs._dismiss_http_confirm_if_present(no_confirm_page)
    assert no_confirm_page.actions == []

    # 9. Partial tent & config group selections + invisible setup name input.
    monkeypatch.setattr(cs, "OUTPUT_DIR", tmp_path / "shots_out")
    (tmp_path / "shots_out").mkdir()
    for subset in (
        {"dashboard-tent"},
        {"dashboard-camera"},
        {"integration-overview"},
        {"setup-step1"},
    ):
        pg = _FakePage(locator_overrides={'input[name="name"]': {"visible": False}})
        w = cs._WorkerState(page=pg, mode="light", selected=subset, submit_png=lambda _b, _p: None)
        await cs._capture_group_tents(w)
        await cs._capture_group_config(w, device_map={})

    # 10. _report_optimization_and_audit with light-only results (no dark audits).
    ss_imaging._report_optimization_and_audit([(1024, 512, None)])
    out = capsys.readouterr().out
    assert "Encoded 1 WebPs" in out
    assert "framing audit" not in out

    # 11. _select_group_tasks selects all 4 groups when all shots are requested.
    all_tasks = cs._select_group_tasks(
        set(cs.ALL_SHOT_NAMES), entry1_id="e1", device_map={}, ai_gate=cs._AiCheckGate()
    )
    assert len(all_tasks) == 4

    # 12. _capture_all_async cancels queued futures when a later future raises on result().
    class _CancellingExecutor:
        def __init__(self) -> None:
            self.futures: list[Future[ss_imaging._EncodeResult]] = []

        def submit(self, _fn: object, *_args: object) -> Future[ss_imaging._EncodeResult]:
            fut: Future[ss_imaging._EncodeResult] = Future()
            if not self.futures:
                fut.set_exception(RuntimeError("encode failure"))
            self.futures.append(fut)
            return fut

    cancelling_exec = _CancellingExecutor()
    with pytest.raises(RuntimeError, match="encode failure"):
        await cs._capture_all_async(
            {"light": _FakeContext(), "dark": _FakeContext()},
            entry1_id="e1",
            device_map={},
            selected={"dashboard-overview"},
            workers_per_theme=1,
            image_executor=cancelling_exec,  # type: ignore[arg-type]
        )
    assert cancelling_exec.futures[1].cancelled()

    # 13. _close_browser_resources: multiple ctx errors, browser=None, and browser-only error.
    c1 = _FakeContext(close_error=RuntimeError("first"))
    c2 = _FakeContext(close_error=RuntimeError("second"))
    with pytest.raises(RuntimeError, match="first"):
        await cs._close_browser_resources(None, {"1": c1, "2": c2}, suppress_errors=False)
    assert c1.closed and c2.closed

    b_only = _FakeBrowser(close_error=RuntimeError("browser only"))
    with pytest.raises(RuntimeError, match="browser only"):
        await cs._close_browser_resources(b_only, {"ok": _FakeContext()}, suppress_errors=False)
    assert b_only.closed

    # 14. _open_log_file_safely when os.fchmod is unavailable.
    monkeypatch.delattr(os, "fchmod", raising=False)
    with ss_seeding._open_log_file_safely(tmp_path / "no_fchmod.log") as fh:
        fh.write("ok\n")

    # 15. main() failure during _open_log_file_safely still removes temp staging dir cleanly.
    staged_fail_dirs: list[Path] = []

    def _record_fail_prepare(target_dir: Path | None = None, *, ha_port: int | None = None) -> Path:
        assert target_dir is not None
        assert ha_port == ss_seeding.HA_PORT + 1
        staged_fail_dirs.append(target_dir)
        return target_dir

    with monkeypatch.context() as mp:
        mp.setattr(ss_seeding, "_prepare_demo_dir", _record_fail_prepare)
        mp.setattr(ss_seeding, "find_available_port", lambda _h, port: port + 1)
        mp.setattr(
            ss_seeding,
            "_open_log_file_safely",
            lambda _p: (_ for _ in ()).throw(OSError("open blocked")),
        )
        with pytest.raises(OSError, match="open blocked"):
            cs.main([])
    assert len(staged_fail_dirs) == 1
    assert not staged_fail_dirs[0].exists()

    # 16. __main__ entrypoint guard invokes main() and exits with code 2 on unmatched --only.
    monkeypatch.setattr(sys, "argv", ["capture_screenshots.py", "--only", "no-such-shot"])
    with pytest.raises(SystemExit) as main_exc:
        runpy.run_path(str(cs.REPO_ROOT / "tools" / "capture_screenshots.py"), run_name="__main__")
    assert main_exc.value.code == 2

    # 17. find_available_port skips busy ports and _stage_demo_config_dir rewrites server_port.
    busy_ports = {18123, 18124}

    class _FakeSocket:
        def __enter__(self) -> _FakeSocket:
            return self

        def __exit__(self, *_exc: object) -> None:
            return None

        def bind(self, addr: tuple[str, int]) -> None:
            if addr[1] in busy_ports:
                raise OSError("Address already in use")

    monkeypatch.setattr("tools._screenshots.seeding.socket.socket", lambda *_a: _FakeSocket())
    assert ss_seeding.find_available_port("127.0.0.1", 18123) == 18125
    with pytest.raises(OSError, match="No free TCP port"):
        ss_seeding.find_available_port("127.0.0.1", 18123, max_probes=2)
    with pytest.raises(ValueError, match="1\\.\\.65535"):
        ss_seeding.find_available_port("127.0.0.1", 0)

    port_stage = tmp_path / "port_stage"
    port_stage.mkdir()
    ss_seeding._stage_demo_config_dir(
        port_stage,
        source_dir=cs.REPO_ROOT / "tools" / "demo_config",
        ha_port=18125,
    )
    assert "server_port: 18125" in (port_stage / "configuration.yaml").read_text(encoding="utf-8")


# ---------------------------------------------------------------------------
# Package Boundary, Worker Pickling, Graded Fixtures, Responsive Sweeps & Guardrails
# ---------------------------------------------------------------------------


def test_screenshots_package_boundary_and_worker_pickling() -> None:
    """``tools._screenshots`` and ``tools.capture_screenshots`` expose clean public boundaries."""
    assert screenshots_pkg.__all__ == ()
    assert cs.__all__ == ("ALL_SHOT_NAMES", "OUTPUT_DIR", "REPO_ROOT", "main")
    assert not hasattr(screenshots_pkg, "_EXPORTS")
    assert not hasattr(cs, "_LAZY_EXPORTS")

    # Top-level ProcessPoolExecutor workers stay picklable across the package split.
    assert pickle.loads(pickle.dumps(ss_imaging._encode_webp_and_audit_worker)) is (
        ss_imaging._encode_webp_and_audit_worker
    )
    assert pickle.loads(pickle.dumps(ss_imaging._reoptimize_webp_and_audit_worker)) is (
        ss_imaging._reoptimize_webp_and_audit_worker
    )


def test_graded_equipment_fixtures_match_kraut_control_schemas_and_demo_yaml() -> None:
    """Every graded fixture builds valid KrautControl config/subentry schemas and YAML entities."""
    assert ss_fixtures.FIXTURE_PRESET_NAMES == ("default", "minimal", "basic", "degraded", "full")
    assert ss_fixtures.DEBUG_FIXTURE_PRESET_NAMES == ("minimal", "basic", "degraded", "full")

    # Extract declared entity IDs from tools/demo_config/configuration.yaml.
    from tests.tooling.test_demo_config_yaml_audit import (
        _declared_entities,
        _load_demo_config,
    )

    declared_yaml_entities = _declared_entities(_load_demo_config())

    user_schema = build_step_user_schema({})
    actuators_schema = build_step_actuators_schema({})
    climate_schema = build_step_climate_schema({})

    for preset_name in ss_fixtures.FIXTURE_PRESET_NAMES:
        preset = ss_fixtures.get_fixture_preset(preset_name)
        assert preset.name == preset_name
        assert preset.description
        assert preset.required_mock_entities

        # Every mock entity and post-setup helper referenced by the fixture exists in demo YAML.
        for eid in preset.required_mock_entities:
            assert eid in declared_yaml_entities, (
                f"Fixture {preset_name!r} references undeclared entity {eid!r}"
            )
        for eid in preset.post_setup.input_numbers:
            assert eid in declared_yaml_entities
        for eid in preset.post_setup.input_booleans:
            assert eid in declared_yaml_entities
        for eid in preset.post_setup.unavailable_entities:
            assert eid in declared_yaml_entities

        for box in preset.growboxes:
            step1 = box.build_step_user_payload()
            step2 = box.build_step_actuators_payload()
            step3 = box.build_step_climate_payload()
            assert user_schema(step1)["name"] == box.name
            validated_s2 = actuators_schema(step2)
            assert validated_s2["lights_on_time"] == box.lights_on_time
            validated_s3 = climate_schema(step3)
            assert validated_s3["operating_mode"] == box.operating_mode

            # Canonical stored ConfigEntry.data matches real bindings.py serialization & uniqueness.
            entry_data = box.build_config_entry_data()
            stored_bindings = iter_stored_device_bindings(entry_data)
            flat_draft: dict[str, object] = {**step1, **step2, **step3}
            adv_ex = step2.get("advanced_exhaust")
            if isinstance(adv_ex, dict):
                flat_draft.update(adv_ex)
            expected_bindings = form_draft_to_stored_bindings(flat_draft)
            assert entry_data["device_bindings"] == expected_bindings
            assert len(stored_bindings) == len(expected_bindings)

            slots = tent_form_actuator_slots(flat_draft, keys=TENT_FORM_ACTUATOR_KEYS)
            assert validate_actuator_uniqueness(slots, ()) == {}

            # Subentry dicts match real subentry types and non-empty payloads.
            for sub_dict in box.build_subentry_dicts():
                assert sub_dict["subentry_type"] in {
                    "lung_room",
                    "irrigation_zone",
                    "curing_container",
                }
                assert isinstance(sub_dict["title"], str) and sub_dict["title"]
                assert isinstance(sub_dict["data"], dict) and sub_dict["data"]

    # Verify graded equipment-tier differences explicitly.
    minimal = ss_fixtures.get_fixture_preset("minimal")
    assert minimal.equipment_tier == "minimal"
    assert not minimal.has_multi_tent
    assert not minimal.has_lung_room
    assert not minimal.has_irrigation
    assert not minimal.has_camera
    assert not minimal.has_ai_task
    assert not minimal.has_curing
    assert minimal.primary_growbox.humidifier is None
    assert minimal.primary_growbox.dehumidifier is None
    assert minimal.primary_growbox.carbon_filter_installed is False
    assert minimal.primary_growbox.circulation_fans == ()

    basic = ss_fixtures.get_fixture_preset("basic")
    assert basic.equipment_tier == "basic"
    assert not basic.has_multi_tent
    assert basic.primary_growbox.initial_phase == "late_veg"
    assert basic.primary_growbox.humidifier == "switch.humidifier"
    assert basic.primary_growbox.dehumidifier is None
    assert basic.primary_growbox.carbon_filter_installed is True
    assert basic.primary_growbox.circulation_fans == ("fan.circulation_fan",)

    degraded = ss_fixtures.get_fixture_preset("degraded")
    assert degraded.equipment_tier == "degraded"
    assert degraded.has_multi_tent
    assert degraded.secondary_growbox is not None
    assert degraded.secondary_growbox.operating_mode == "advisor"
    assert degraded.post_setup.unavailable_entities == (
        "sensor.tent_1_lower_temperature",
        "sensor.tent_1_lower_humidity",
    )
    assert degraded.post_setup.input_booleans["input_boolean.tent_1_door_open"] is True
    assert len(degraded.post_setup.service_calls) == 1

    default = ss_fixtures.get_fixture_preset("default")
    full = ss_fixtures.get_fixture_preset("full")
    assert default.has_multi_tent and default.has_lung_room and default.has_irrigation
    assert default.has_camera and default.has_ai_task and default.has_curing
    assert default.seed_full_demo_history is True
    assert full.seed_full_demo_history is True
    assert full.growboxes == default.growboxes


def test_fixture_spec_and_resolver_validation_errors() -> None:
    """Fixture dataclasses and resolvers reject unknown names and invalid configurations."""
    with pytest.raises(ValueError, match="Unknown fixture preset"):
        ss_fixtures.get_fixture_preset("nonexistent")
    with pytest.raises(ValueError, match="at least one preset"):
        ss_fixtures.resolve_fixture_presets([" , "])
    assert tuple(
        p.name for p in ss_fixtures.resolve_fixture_presets(["minimal,basic,minimal"])
    ) == (
        "minimal",
        "basic",
    )

    with pytest.raises(ValueError, match="step_id"):
        ss_fixtures.OptionsFlowStepSpec(step_id="", payload={})
    cam_step = ss_fixtures.OptionsFlowStepSpec(
        step_id="camera", payload={"tent_camera": "__DEMO_CAMERA__"}
    )
    with pytest.raises(ValueError, match="camera_entity_id"):
        cam_step.build_payload(camera_entity_id=None)
    assert cam_step.build_payload(camera_entity_id="camera.hops_tent") == {
        "tent_camera": "camera.hops_tent"
    }

    with pytest.raises(ValueError, match="subentry_type"):
        ss_fixtures.SubentryFlowSpec(subentry_type="bogus", title="X", payload={})
    with pytest.raises(ValueError, match="title"):
        ss_fixtures.SubentryFlowSpec(subentry_type="lung_room", title="", payload={})

    with pytest.raises(ValueError, match="must be non-empty"):
        ss_fixtures.GrowboxFixtureSpec(
            key="",
            name="X",
            view_slug="x",
            temp_sensors=("sensor.a",),
            humidity_sensors=("sensor.b",),
        )
    with pytest.raises(ValueError, match="temp_sensor"):
        ss_fixtures.GrowboxFixtureSpec(
            key="x", name="X", view_slug="x", temp_sensors=(), humidity_sensors=("sensor.b",)
        )
    with pytest.raises(ValueError, match="humidity_sensor"):
        ss_fixtures.GrowboxFixtureSpec(
            key="x", name="X", view_slug="x", temp_sensors=("sensor.a",), humidity_sensors=()
        )
    with pytest.raises(ValueError, match="genetics_type"):
        ss_fixtures.GrowboxFixtureSpec(
            key="x",
            name="X",
            view_slug="x",
            temp_sensors=("sensor.a",),
            humidity_sensors=("sensor.b",),
            genetics_type="invalid",
        )
    with pytest.raises(ValueError, match="initial_phase"):
        ss_fixtures.GrowboxFixtureSpec(
            key="x",
            name="X",
            view_slug="x",
            temp_sensors=("sensor.a",),
            humidity_sensors=("sensor.b",),
            initial_phase="invalid",
        )
    with pytest.raises(ValueError, match="operating_mode"):
        ss_fixtures.GrowboxFixtureSpec(
            key="x",
            name="X",
            view_slug="x",
            temp_sensors=("sensor.a",),
            humidity_sensors=("sensor.b",),
            operating_mode="invalid",
        )
    with pytest.raises(ValueError, match="phase_day"):
        ss_fixtures.GrowboxFixtureSpec(
            key="x",
            name="X",
            view_slug="x",
            temp_sensors=("sensor.a",),
            humidity_sensors=("sensor.b",),
            phase_day=0,
        )

    valid_box = ss_fixtures.get_fixture_preset("minimal").primary_growbox
    with pytest.raises(ValueError, match="name"):
        ss_fixtures.FixturePreset(
            name="", description="d", equipment_tier="minimal", growboxes=(valid_box,)
        )
    with pytest.raises(ValueError, match="equipment_tier"):
        ss_fixtures.FixturePreset(
            name="x", description="d", equipment_tier="ultra", growboxes=(valid_box,)
        )
    with pytest.raises(ValueError, match="at least one growbox"):
        ss_fixtures.FixturePreset(name="x", description="d", equipment_tier="minimal", growboxes=())
    with pytest.raises(ValueError, match="duplicate growbox view slugs"):
        ss_fixtures.FixturePreset(
            name="x", description="d", equipment_tier="minimal", growboxes=(valid_box, valid_box)
        )


def test_responsive_breakpoints_views_and_overflow_probe() -> None:
    """Responsive matrix covers 6 widths (360..1280px), filters views, and validates overflow reports."""
    assert tuple(width for _, width in ss_fixtures.RESPONSIVE_BREAKPOINTS) == (
        360,
        412,
        480,
        768,
        1024,
        1280,
    )
    assert ss_fixtures.resolve_breakpoints(None) == ss_fixtures.RESPONSIVE_BREAKPOINTS
    assert ss_fixtures.resolve_breakpoints("mobile-360, 768, 360, desktop-1280") == (
        ("mobile-360", 360),
        ("tablet-768", 768),
        ("desktop-1280", 1280),
    )
    with pytest.raises(ValueError, match="at least one breakpoint"):
        ss_fixtures.resolve_breakpoints(" , ")
    with pytest.raises(ValueError, match="Unknown --breakpoints"):
        ss_fixtures.resolve_breakpoints("mobile-360,999")

    minimal = ss_fixtures.get_fixture_preset("minimal")
    minimal_slugs = [v.slug for v in ss_fixtures.responsive_views_for_preset(minimal)]
    assert minimal_slugs == ["tent", "journal", "devices", "field-guide", "settings"]

    degraded = ss_fixtures.get_fixture_preset("degraded")
    degraded_slugs = [v.slug for v in ss_fixtures.responsive_views_for_preset(degraded)]
    assert degraded_slugs == [
        "overview",
        "tent",
        "secondary-tent",
        "journal",
        "devices",
        "field-guide",
        "settings",
    ]

    full = ss_fixtures.get_fixture_preset("full")
    full_slugs = [v.slug for v in ss_fixtures.responsive_views_for_preset(full)]
    assert full_slugs == [
        "overview",
        "tent",
        "secondary-tent",
        "journal",
        "devices",
        "lung-room",
        "field-guide",
        "settings",
    ]

    assert [v.slug for v in ss_fixtures.resolve_responsive_views(minimal, [])] == minimal_slugs
    assert [v.slug for v in ss_fixtures.resolve_responsive_views(minimal, [" , "])] == minimal_slugs
    assert [v.slug for v in ss_fixtures.resolve_responsive_views(minimal, ["tent,settings"])] == [
        "tent",
        "settings",
    ]
    with pytest.raises(ValueError, match="Unknown --views"):
        ss_fixtures.resolve_responsive_views(minimal, ["not-a-view"])
    with pytest.raises(ValueError, match="matched no views for fixture 'minimal'"):
        ss_fixtures.resolve_responsive_views(minimal, ["lung-room"])

    # Verify _OVERFLOW_CHECK_JS probes document + ha-card scrollWidth <= clientWidth + 1.
    assert (
        "document.documentElement.scrollWidth > window.innerWidth + 1"
        in ss_imaging._OVERFLOW_CHECK_JS
    )
    assert "card.scrollWidth > card.clientWidth + 1" in ss_imaging._OVERFLOW_CHECK_JS
    assert "kraut-control-status-card" in ss_fixtures.KRAUT_CONTROL_CARD_TAGS

    ok_res = ss_imaging.evaluate_overflow_report({"checkedCards": 3, "bad": []}, label="m360/tent")
    assert ok_res.checked_cards == 3 and ok_res.has_overflow is False

    bad_res = ss_imaging.evaluate_overflow_report(
        {"checkedCards": 2, "bad": ["kraut-control-status-card(388>344)"]},
        label="m360/tent",
    )
    assert bad_res.has_overflow is True
    assert bad_res.offenders == ("kraut-control-status-card(388>344)",)

    with pytest.raises(RuntimeError, match="Expected overflow probe object"):
        ss_imaging.evaluate_overflow_report("not-a-dict", label="x")
    with pytest.raises(RuntimeError, match="Invalid checkedCards"):
        ss_imaging.evaluate_overflow_report({"checkedCards": True, "bad": []}, label="x")
    with pytest.raises(RuntimeError, match="Invalid overflow offenders"):
        ss_imaging.evaluate_overflow_report({"checkedCards": 1, "bad": [123]}, label="x")


def test_protected_screenshot_dir_guardrail_and_samefile(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Guardrail blocks non-default fixtures, responsive dirs, symlinks, and samefile aliases."""
    protected = tmp_path / "docs" / "images" / "screenshots"
    protected.mkdir(parents=True)
    outside = tmp_path / "tmp" / "screenshots-debug"
    symlink_to_protected = tmp_path / "alias_shots"
    symlink_to_protected.symlink_to(protected, target_is_directory=True)

    # Lexical and symlink detection.
    assert ss_imaging._is_within_screenshot_dir(protected, protected) is True
    assert ss_imaging._is_within_screenshot_dir(protected / "nested" / "sub", protected) is True
    assert ss_imaging._is_within_screenshot_dir(symlink_to_protected, protected) is True
    assert ss_imaging._is_within_screenshot_dir(symlink_to_protected / "minimal", protected) is True
    assert ss_imaging._is_within_screenshot_dir(outside, protected) is False

    # Verify os.path.samefile fallback catches aliases even when Path.resolve() differs lexically.
    alias_dir = tmp_path / "case_alias"
    alias_dir.mkdir()
    real_samefile = os.path.samefile

    def _fake_samefile(a: object, b: object) -> bool:
        if Path(str(a)) == alias_dir.resolve() and Path(str(b)) == protected.resolve():
            return True
        return real_samefile(str(a), str(b))

    monkeypatch.setattr(os.path, "samefile", _fake_samefile)
    assert ss_imaging._is_within_screenshot_dir(alias_dir / "nested", protected) is True
    monkeypatch.undo()

    # Allowed: default fixture writing desktop shots into protected docs dir.
    out_def, resp_def = ss_imaging._validate_output_paths(
        fixtures=("default",),
        out_dir_arg=None,
        responsive_dir_arg=None,
        responsive_only=False,
        protected_dir=protected,
    )
    assert out_def == protected.resolve() and resp_def is None

    # Refused: every non-default fixture targeting protected docs dir (implicit, explicit, symlink).
    for fixture_name in ("minimal", "basic", "degraded", "full"):
        for target_arg in (None, protected, protected / "sub", symlink_to_protected):
            with pytest.raises(ValueError, match="cannot write into protected directory"):
                ss_imaging._validate_output_paths(
                    fixtures=(fixture_name,),
                    out_dir_arg=target_arg,
                    responsive_dir_arg=None,
                    responsive_only=False,
                    protected_dir=protected,
                )

    # Refused: multi-fixture sweep including default cannot write into protected docs dir.
    with pytest.raises(ValueError, match="cannot write into protected directory"):
        ss_imaging._validate_output_paths(
            fixtures=("default", "minimal"),
            out_dir_arg=None,
            responsive_dir_arg=None,
            responsive_only=False,
            protected_dir=protected,
        )

    # Refused: --responsive-dir inside protected dir (even for default fixture or via symlink).
    for bad_resp in (protected, protected / "mobile", symlink_to_protected):
        with pytest.raises(ValueError, match="Refusing to write responsive screenshots"):
            ss_imaging._validate_output_paths(
                fixtures=("default",),
                out_dir_arg=None,
                responsive_dir_arg=bad_resp,
                responsive_only=True,
                protected_dir=protected,
            )

    # Refused: invalid flag combinations and non-directory file targets.
    regular_file = tmp_path / "not_a_dir.txt"
    regular_file.write_text("x", encoding="utf-8")
    with pytest.raises(ValueError, match="At least one fixture"):
        ss_imaging._validate_output_paths(
            fixtures=(), out_dir_arg=outside, responsive_dir_arg=None, responsive_only=False
        )
    with pytest.raises(ValueError, match="--responsive-dir is not a directory"):
        ss_imaging._validate_output_paths(
            fixtures=("minimal",),
            out_dir_arg=None,
            responsive_dir_arg=regular_file,
            responsive_only=True,
            protected_dir=protected,
        )
    with pytest.raises(ValueError, match="--out-dir is not a directory"):
        ss_imaging._validate_output_paths(
            fixtures=("minimal",),
            out_dir_arg=regular_file,
            responsive_dir_arg=None,
            responsive_only=False,
            protected_dir=protected,
        )
    with pytest.raises(ValueError, match="--responsive-only requires --responsive-dir"):
        ss_imaging._validate_output_paths(
            fixtures=("minimal",),
            out_dir_arg=None,
            responsive_dir_arg=None,
            responsive_only=True,
            protected_dir=protected,
        )
    with pytest.raises(ValueError, match="--responsive-only cannot be combined with --out-dir"):
        ss_imaging._validate_output_paths(
            fixtures=("minimal",),
            out_dir_arg=outside,
            responsive_dir_arg=outside / "resp",
            responsive_only=True,
            protected_dir=protected,
        )

    # Allowed: debug fixtures writing outside docs/images/screenshots/.
    out_dbg, resp_dbg = ss_imaging._validate_output_paths(
        fixtures=("minimal", "basic"),
        out_dir_arg=None,
        responsive_dir_arg=outside,
        responsive_only=True,
        protected_dir=protected,
    )
    assert out_dbg is None and resp_dbg == outside.resolve()

    # CLI refuses protected target with exit code 2 before creating any directory or starting HA.
    monkeypatch.setattr(cs, "OUTPUT_DIR", protected)
    assert cs.main(["--fixture", "minimal"]) == 2
    assert cs.main(["--responsive-only", "--responsive-dir", str(symlink_to_protected)]) == 2
    assert cs.main(["--breakpoints", "360"]) == 2
    assert cs.main(["--views", "tent"]) == 2
    assert cs.main(["--fail-on-overflow"]) == 2
    assert (
        cs.main(
            [
                "--responsive-only",
                "--responsive-dir",
                str(outside),
                "--only",
                "dashboard-tent",
            ]
        )
        == 2
    )
    assert not outside.exists()


def test_isolated_temp_staging_loopback_guard_and_fast_reload_delay(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Temp staging isolates runtime files, enforces loopback YAML, and patches reload delay safely."""
    src_demo = tmp_path / "source_demo_config"
    ai_fixture = src_demo / "fixtures" / "demo_ai_task"
    ai_fixture.mkdir(parents=True)
    (ai_fixture / "__init__.py").write_text("# ai\n", encoding="utf-8")
    (ai_fixture / "__pycache__").mkdir()
    (ai_fixture / "__pycache__" / "cached.pyc").write_bytes(b"pyc")
    (src_demo / "configuration.yaml").write_text(
        "http:\n  server_host: 127.0.0.1\n  server_port: 18123\n", encoding="utf-8"
    )
    (src_demo / "hops_tent.jpg").write_bytes(b"\xff\xd8img\xff\xd9")
    (src_demo / "hops_tent_link.jpg").symlink_to(src_demo / "hops_tent.jpg")

    before_entries = sorted(p.name for p in src_demo.iterdir())
    with ss_seeding.staged_demo_config_dir(
        source_dir=src_demo, ai_fixture_dir=ai_fixture
    ) as staged:
        assert staged != src_demo
        assert (staged / "configuration.yaml").is_file()
        assert (staged / "automations.yaml").read_text(encoding="utf-8") == "[]\n"
        assert (staged / "hops_tent.jpg").read_bytes() == b"\xff\xd8img\xff\xd9"
        assert not (staged / "hops_tent_link.jpg").exists()
        assert (staged / "custom_components" / "kraut_control").exists()
        assert (staged / "custom_components" / "demo_ai_task" / "__init__.py").is_file()
        assert not (staged / "custom_components" / "demo_ai_task" / "__pycache__").exists()
    assert not staged.exists()
    assert sorted(p.name for p in src_demo.iterdir()) == before_entries

    # Non-loopback server_host in configuration.yaml is rejected fail-closed.
    bad_src = tmp_path / "bad_demo_config"
    (bad_src / "fixtures" / "demo_ai_task").mkdir(parents=True)
    (bad_src / "configuration.yaml").write_text(
        "http:\n  server_host: 0.0.0.0\n  server_port: 18123\n", encoding="utf-8"
    )
    with pytest.raises(ValueError, match="server_host to loopback"):
        with ss_seeding.staged_demo_config_dir(source_dir=bad_src):
            pass

    # Fallback to copytree when symlink_to raises OSError.
    orig_symlink_to = Path.symlink_to
    monkeypatch.setattr(
        Path,
        "symlink_to",
        lambda *_a, **_kw: (_ for _ in ()).throw(OSError("symlinks disabled")),
    )
    with ss_seeding.staged_demo_config_dir(
        source_dir=src_demo, ai_fixture_dir=ai_fixture
    ) as copied:
        assert (copied / "custom_components" / "kraut_control" / "manifest.json").is_file()
    monkeypatch.setattr(Path, "symlink_to", orig_symlink_to)

    # _fast_ha_reload_delay sets 0.2s and always restores original value (normal & error exit).
    fake_ce = types.SimpleNamespace(RELOAD_AFTER_UPDATE_DELAY=30)
    with ss_seeding._fast_ha_reload_delay(fake_ce):
        assert fake_ce.RELOAD_AFTER_UPDATE_DELAY == pytest.approx(0.2)
    assert fake_ce.RELOAD_AFTER_UPDATE_DELAY == 30

    with pytest.raises(RuntimeError, match="abort"):
        with ss_seeding._fast_ha_reload_delay(fake_ce):
            assert fake_ce.RELOAD_AFTER_UPDATE_DELAY == pytest.approx(0.2)
            raise RuntimeError("abort")
    assert fake_ce.RELOAD_AFTER_UPDATE_DELAY == 30

    # No-op when module lacks RELOAD_AFTER_UPDATE_DELAY or is None.
    with (
        ss_seeding._fast_ha_reload_delay(None),
        ss_seeding._fast_ha_reload_delay(types.SimpleNamespace()),
    ):
        pass

    # _run_demo_hass wires _fast_ha_reload_delay around ha_main() and restores delay on exit.
    observed_delay: list[float] = []

    class _FakeTravel:
        def __init__(self, _iso: str, *, tick: bool) -> None:
            assert tick is True

        def __enter__(self) -> None:
            return None

        def __exit__(self, *_a: object) -> None:
            return None

    fake_tm = types.ModuleType("time_machine")
    fake_tm.travel = _FakeTravel  # type: ignore[attr-defined]
    fake_ha_pkg = types.ModuleType("homeassistant")
    fake_ha_ce = types.ModuleType("homeassistant.config_entries")
    fake_ha_ce.RELOAD_AFTER_UPDATE_DELAY = 30  # type: ignore[attr-defined]
    fake_ha_pkg.config_entries = fake_ha_ce  # type: ignore[attr-defined]
    fake_ha_main = types.ModuleType("homeassistant.__main__")

    def _check_delay_ha_main() -> int:
        observed_delay.append(float(fake_ha_ce.RELOAD_AFTER_UPDATE_DELAY))
        return 0

    fake_ha_main.main = _check_delay_ha_main  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "time_machine", fake_tm)
    monkeypatch.setitem(sys.modules, "homeassistant", fake_ha_pkg)
    monkeypatch.setitem(sys.modules, "homeassistant.config_entries", fake_ha_ce)
    monkeypatch.setitem(sys.modules, "homeassistant.__main__", fake_ha_main)
    monkeypatch.setattr(sys, "path", list(sys.path))
    monkeypatch.setattr(sys, "argv", list(sys.argv))

    with patch.dict(sys.modules):
        assert ss_seeding._run_demo_hass(str(tmp_path), ss_seeding.DEMO_FIXED_NOW.isoformat()) == 0
    assert observed_delay == [pytest.approx(0.2)]
    assert fake_ha_ce.RELOAD_AFTER_UPDATE_DELAY == 30


async def test_responsive_capture_overflow_reporting_and_fail_on_overflow(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Responsive capture sweeps selected breakpoints/views, reports overflows, and fails when asked."""

    class _ResponsiveFakePage(_FakePage):
        def __init__(self, overflow_payload: Mapping[str, object]) -> None:
            super().__init__()
            self._overflow_payload = dict(overflow_payload)

        async def evaluate(self, expression: str, arg: object = None) -> object:
            if "document.documentElement.scrollWidth" in expression:
                return self._overflow_payload
            return await super().evaluate(expression, arg)

    minimal = ss_fixtures.get_fixture_preset("minimal")
    views = ss_fixtures.resolve_responsive_views(minimal, ["tent,settings"])
    bps = ss_fixtures.resolve_breakpoints("360,768")

    # 1. Clean responsive sweep writes <bp>-<slug>-<mode>.webp and passes fail_on_overflow=True.
    clean_ctx = _FakeContext(
        page_factory=lambda: _ResponsiveFakePage({"checkedCards": 2, "bad": []})
    )
    resp_dir = tmp_path / "resp_clean"
    cap_s, opt_s = await cs._capture_all_async(
        {"light": clean_ctx},
        entry1_id="entry_min",
        device_map={},
        selected=set(),
        workers_per_theme=1,
        image_executor=_SyncExecutor(),  # type: ignore[arg-type]
        out_dir=None,
        preset=minimal,
        responsive_dir=resp_dir,
        breakpoints=bps,
        responsive_views=views,
        fail_on_overflow=True,
    )
    assert cap_s >= 0.0 and opt_s >= 0.0
    expected_files = {
        "mobile-360-tent-light.webp",
        "mobile-360-settings-light.webp",
        "tablet-768-tent-light.webp",
        "tablet-768-settings-light.webp",
    }
    assert {p.name for p in resp_dir.glob("*.webp")} == expected_files
    assert "0 overflow(s)" in capsys.readouterr().out

    # 2. Overflow + zero-card warnings log to stderr and raise when fail_on_overflow=True.
    bad_ctx = _FakeContext(
        page_factory=lambda: _ResponsiveFakePage(
            {"checkedCards": 0, "bad": ["kraut-control-status-card(390>360)"]}
        )
    )
    resp_bad = tmp_path / "resp_bad"
    with pytest.raises(RuntimeError, match="Responsive horizontal overflow detected"):
        await cs._capture_all_async(
            {"dark": bad_ctx},
            entry1_id="entry_min",
            device_map={},
            selected=set(),
            workers_per_theme=1,
            image_executor=_SyncExecutor(),  # type: ignore[arg-type]
            out_dir=None,
            preset=minimal,
            responsive_dir=resp_bad,
            breakpoints=(("mobile-360", 360),),
            responsive_views=ss_fixtures.resolve_responsive_views(minimal, ["tent"]),
            fail_on_overflow=True,
        )
    stderr = capsys.readouterr().err
    assert "found 0 KrautControl cards" in stderr
    assert "horizontal overflow" in stderr


async def test_debug_fixture_seeding_recorder_and_multi_fixture_cli(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Debug fixtures seed flows/post-setup states/recorder curves and support --fixtures sweeps."""
    # 1. _seed_fixture_entries & _apply_post_setup_actions for degraded fixture.
    flow_seq = 0
    post_calls: list[tuple[str, str, object]] = []

    def _handler(
        method: str, url: str, payload: object, _h: dict[str, str] | None
    ) -> _FakeResponse:
        nonlocal flow_seq
        if "/api/config/config_entries/" in url:
            flow_seq += 1
            return _FakeResponse(
                200,
                json.dumps({"flow_id": f"df{flow_seq}", "result": {"entry_id": f"deg_{flow_seq}"}}),
            )
        if url.endswith("/api/states"):
            return _FakeResponse(
                200,
                json.dumps(
                    [
                        {"entity_id": "sensor.degraded_tent_canopy_temperature", "state": "27.6"},
                        {"entity_id": "sensor.degraded_tent_leaf_vpd", "state": "1.32"},
                        {"entity_id": "sensor.standby_tent_canopy_temperature", "state": "19.2"},
                        {"entity_id": "sensor.standby_tent_leaf_vpd", "state": "0.90"},
                    ]
                ),
            )
        post_calls.append((method, url, payload))
        return _FakeResponse(200, "{}")

    ws_msgs: list[object] = [
        {"type": "auth_required"},
        {"type": "auth_ok"},
        {
            "id": 1,
            "type": "result",
            "success": True,
            "result": [{"name": "Grow Room", "area_id": "a1"}],
        },
        {
            "id": 2,
            "type": "result",
            "success": True,
            "result": [{"name": "Degraded Tent", "id": "dev_deg"}],
        },
        {"id": 3, "type": "result", "success": True, "result": {}},
    ]
    client = ss_seeding._DemoClient(
        session=_FakeHttpSession(
            http_handler=_handler, ws_factory=lambda _u, _m: _FakeWebSocket(ws_msgs)
        ),  # type: ignore[arg-type]
        token="tok",
    )
    degraded = ss_fixtures.get_fixture_preset("degraded")
    entry1_id, dev_map = await ss_seeding._seed_fixture_entries(client, degraded, demo_dir=tmp_path)
    assert entry1_id.startswith("deg_")
    assert dev_map == {"Degraded Tent": "dev_deg"}
    urls = [u for _, u, _ in post_calls]
    assert any(u.endswith("/api/services/input_number/set_value") for u in urls)
    assert any(u.endswith("/api/services/input_boolean/turn_on") for u in urls)
    assert any(u.endswith("/api/states/sensor.tent_1_lower_temperature") for u in urls)
    assert any(u.endswith("/api/services/fan/set_percentage") for u in urls)
    for _, _, call_payload in post_calls:
        json.dumps(call_payload)

    # Also verify _run_demo_hass evicts pre-loaded custom_components modules.
    seen_custom_components: list[bool] = []

    def _fake_ha_main() -> int:
        seen_custom_components.append(
            any(k == "custom_components" or k.startswith("custom_components.") for k in sys.modules)
        )
        return 0

    fake_ha_mod = types.ModuleType("homeassistant.__main__")
    setattr(fake_ha_mod, "main", _fake_ha_main)
    fake_tm = types.ModuleType("time_machine")
    setattr(fake_tm, "travel", lambda *_a, **_kw: contextlib.nullcontext())
    demo_cfg = tmp_path / "ha_cfg"
    demo_cfg.mkdir()
    orig_argv = list(sys.argv)
    orig_path = list(sys.path)
    try:
        with patch.dict(
            sys.modules,
            {
                "homeassistant.__main__": fake_ha_mod,
                "time_machine": fake_tm,
                "custom_components": types.ModuleType("custom_components"),
                "custom_components.kraut_control": types.ModuleType(
                    "custom_components.kraut_control"
                ),
            },
        ):
            rc = ss_seeding._run_demo_hass(str(demo_cfg), ss_seeding.DEMO_FIXED_NOW.isoformat())
        assert rc == 0
        assert seen_custom_components == [False]
    finally:
        sys.argv[:] = orig_argv
        sys.path[:] = orig_path

    # Also exercise turn_off branch and empty post_setup no-op.
    await ss_seeding._apply_post_setup_actions(client, ss_fixtures.PostSetupAction())
    await ss_seeding._apply_post_setup_actions(
        client,
        ss_fixtures.PostSetupAction(input_booleans={"input_boolean.tent_1_door_open": False}),
    )
    assert any(u.endswith("/api/services/input_boolean/turn_off") for _, u, _ in post_calls)

    # 2. Recorder curves & readiness for non-default fixtures (minimal, basic, degraded).
    for name in ("minimal", "basic", "degraded"):
        preset = ss_fixtures.get_fixture_preset(name)
        curves = ss_seeding._build_recorder_curves_for_preset(preset, 49)
        assert f"sensor.{preset.primary_growbox.view_slug}_leaf_vpd" in curves
        with pytest.raises(ValueError, match="steps must be >= 2"):
            ss_seeding._build_recorder_curves_for_preset(preset, 1)

    min_preset = ss_fixtures.get_fixture_preset("minimal")
    min_db = tmp_path / "min_dir" / "home-assistant_v2.db"
    min_db.parent.mkdir()
    now_ts = ss_seeding.DEMO_FIXED_NOW_UTC.timestamp()
    _create_recorder_db(
        min_db,
        {
            "sensor.minimal_tent_canopy_temperature": [("24.4", now_ts, 1)],
            "sensor.minimal_tent_leaf_vpd": [("1.05", now_ts, 2)],
        },
    )
    assert ss_seeding._recorder_entities_ready(min_db.parent, preset=min_preset) is True
    await ss_seeding._wait_for_recorder_ready(
        timeout_s=1.0, demo_dir=min_db.parent, preset=min_preset
    )
    ss_seeding._seed_recorder_history(min_db.parent, preset=min_preset)

    # 3. _run_demo_session non-full fixture path (minimal + responsive_dir).
    fake_clock = 500.0
    monkeypatch.setattr(time, "monotonic", lambda: fake_clock)
    fake_browser = _FakeBrowser()
    _patch_demo_session_stubs(monkeypatch, fake_browser)

    async def _fake_seed_fixture(
        _c: ss_seeding._DemoClient, _p: ss_fixtures.FixturePreset, *, demo_dir: Path | None = None
    ) -> tuple[str, dict[str, str]]:
        del demo_dir
        return ("entry_min", {"Minimal Tent": "dev_min"})

    monkeypatch.setattr(ss_seeding, "_seed_fixture_entries", _fake_seed_fixture)
    monkeypatch.setattr(ss_seeding, "_wait_for_recorder_ready", lambda **_kw: asyncio.sleep(0))
    monkeypatch.setattr(ss_seeding, "_seed_recorder_history", lambda *_a, **_kw: None)

    min_out = tmp_path / "min_out"
    await cs._run_demo_session(
        selected={"dashboard-tent"},
        themes=(("light", False),),
        workers_per_theme=1,
        t_total_start=499.0,
        demo_dir=min_db.parent,
        preset=min_preset,
        out_dir=min_out,
    )
    assert (min_out / "dashboard-tent-light.webp").is_file()

    # 4. CLI --fixtures multi-fixture routing + last-flag-wins precedence with --fixture.
    dispatched: list[tuple[str, Path | None, Path | None]] = []

    def _fake_single_fixture(
        *,
        preset: ss_fixtures.FixturePreset,
        out_dir: Path | None,
        responsive_dir: Path | None,
        **_kw: object,
    ) -> None:
        dispatched.append((preset.name, out_dir, responsive_dir))

    monkeypatch.setattr(cs, "_run_single_fixture_process", _fake_single_fixture)
    resp_root = tmp_path / "debug_sweep"
    assert (
        cs.main(
            [
                "--responsive-only",
                "--responsive-dir",
                str(resp_root),
                "--fixtures",
                "minimal,degraded",
                "--views",
                "tent",
                "--breakpoints",
                "360",
            ]
        )
        == 0
    )
    assert dispatched == [
        ("minimal", None, resp_root.resolve() / "minimal"),
        ("degraded", None, resp_root.resolve() / "degraded"),
    ]

    # Last flag wins: --fixtures ... followed by --fixture basic selects ONLY basic directly in resp_root.
    dispatched.clear()
    assert (
        cs.main(
            [
                "--responsive-only",
                "--responsive-dir",
                str(resp_root),
                "--fixtures",
                "minimal,basic,degraded,full",
                "--fixture",
                "basic",
            ]
        )
        == 0
    )
    assert dispatched == [("basic", None, resp_root.resolve())]

    # --optimize-only supports --responsive-dir alongside --out-dir.
    opt_targets: list[Path | None] = []
    monkeypatch.setattr(ss_imaging, "_optimize_screenshots", lambda d=None: opt_targets.append(d))
    assert (
        cs.main(
            [
                "--optimize-only",
                "--out-dir",
                str(tmp_path / "o1"),
                "--responsive-dir",
                str(tmp_path / "r1"),
            ]
        )
        == 0
    )
    assert opt_targets == [(tmp_path / "o1").resolve(), (tmp_path / "r1").resolve()]
