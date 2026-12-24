"""Generate compact, high-quality README screenshots of KrautControl using local HA + Playwright."""

from __future__ import annotations

import argparse
import asyncio
import fnmatch
import io
import json
import math
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from concurrent.futures import Future, ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import aiohttp
from PIL import Image
from playwright.async_api import Browser, BrowserContext, Page, async_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
DEMO_CONFIG_DIR = REPO_ROOT / "tools" / "demo_config"
OUTPUT_DIR = REPO_ROOT / "docs" / "images" / "screenshots"
BASE_URL = "http://127.0.0.1:18123"
CLIENT_ID = f"{BASE_URL}/"

# Fixed daytime anchor inside Flower Tent 1's 06:00-18:00 window (10:00 CET = 09:00 UTC)
# so light-cycle markers, 24h climate charts, journal dates, and activity logs stay
# deterministic across runs, dates, and developer timezones.
DEMO_TIMEZONE = "Europe/Berlin"
DEMO_FIXED_NOW = datetime(2026, 12, 19, 10, 0, 0, tzinfo=ZoneInfo(DEMO_TIMEZONE))
DEMO_FIXED_NOW_UTC = DEMO_FIXED_NOW.astimezone(UTC)

WIDTH_WIDE = 1200
WIDTH_CARD = 560
WIDTH_DIALOG = 1000
MEASURE_HEIGHT = 3600
FIT_PAD_BOTTOM = 24
DEFAULT_WORKERS_PER_THEME = 3
WEBP_LOSSLESS_QUALITY = 90
WEBP_LOSSLESS_METHOD = 6

ALL_SHOT_NAMES: tuple[str, ...] = (
    "dashboard-overview",
    "dashboard-tent",
    "dashboard-camera",
    "dashboard-irrigation",
    "dashboard-drying",
    "subview-journal",
    "subview-devices",
    "dashboard-lung-room",
    "dashboard-settings",
    "field-guide-diagnostics",
    "field-guide-calculators",
    "field-guide-targets",
    "field-guide-handbook",
    "field-guide-setup",
    "field-guide-ai-check",
    "integration-overview",
    "setup-step1",
    "device-growbox",
    "device-irrigation-zone",
)


@dataclass(slots=True)
class _DemoClient:
    """Persistent keep-alive HTTP and WebSocket client for the local demo HA instance."""

    session: aiohttp.ClientSession
    token: str | None = None
    _ws: aiohttp.ClientWebSocketResponse | None = None
    _ws_id: int = 0
    _ws_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def close(self) -> None:
        if self._ws is not None and not self._ws.closed:
            await self._ws.close()
        self._ws = None

    async def http_json(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        *,
        token: str | None = None,
    ) -> Any:
        auth_token = token if token is not None else self.token
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        async with self.session.request(
            method,
            f"{BASE_URL}{path}",
            json=payload,
            headers=headers,
        ) as resp:
            body = await resp.text()
            if resp.status >= 400:
                raise RuntimeError(f"HTTP {resp.status} on {method} {path}: {body}")
            return json.loads(body) if body else {}

    async def post_form(self, path: str, form: dict[str, str]) -> Any:
        async with self.session.post(f"{BASE_URL}{path}", data=form) as resp:
            body = await resp.text()
            if resp.status >= 400:
                raise RuntimeError(f"HTTP {resp.status} on POST {path}: {body}")
            return json.loads(body) if body else {}

    async def post_template(self, template: str) -> str:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        async with self.session.post(
            f"{BASE_URL}/api/template",
            json={"template": template},
            headers=headers,
        ) as resp:
            body = await resp.text()
            if resp.status >= 400:
                raise RuntimeError(f"HTTP {resp.status} on POST /api/template: {body}")
            return body.strip()

    async def ws_command(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Send an authenticated WebSocket command over a reused connection."""
        async with self._ws_lock:
            if self._ws is None or self._ws.closed:
                if not self.token:
                    raise RuntimeError("WS command requires an authenticated access token")
                ws_url = BASE_URL.replace("http://", "ws://") + "/api/websocket"
                ws = await self.session.ws_connect(ws_url)
                hello = await ws.receive_json()
                if hello.get("type") != "auth_required":
                    await ws.close()
                    raise RuntimeError(f"Unexpected WS hello: {hello}")
                await ws.send_json({"type": "auth", "access_token": self.token})
                auth_res = await ws.receive_json()
                if auth_res.get("type") != "auth_ok":
                    await ws.close()
                    raise RuntimeError(f"WS auth failed: {auth_res}")
                self._ws = ws
                self._ws_id = 0

            self._ws_id += 1
            msg_id = self._ws_id
            await self._ws.send_json({"id": msg_id, **payload})
            while True:
                msg: dict[str, Any] = await self._ws.receive_json()
                if msg.get("id") == msg_id:
                    if not msg.get("success"):
                        raise RuntimeError(f"WS command failed: {msg}")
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
        target = DEMO_CONFIG_DIR / name
        if target.exists() or target.is_symlink():
            if target.is_dir() and not target.is_symlink():
                shutil.rmtree(target, ignore_errors=True)
            else:
                target.unlink(missing_ok=True)
    for pattern in ("home-assistant_v2.db*", "home-assistant.log*"):
        for f in DEMO_CONFIG_DIR.glob(pattern):
            f.unlink(missing_ok=True)
    cc_dir = DEMO_CONFIG_DIR / "custom_components"
    if cc_dir.is_dir():
        demo_ai = cc_dir / "demo_ai_task"
        if demo_ai.exists():
            shutil.rmtree(demo_ai, ignore_errors=True)
        link_path = cc_dir / "kraut_control"
        if link_path.is_symlink():
            link_path.unlink(missing_ok=True)
        elif link_path.exists():
            shutil.rmtree(link_path, ignore_errors=True)
        if not any(cc_dir.iterdir()):
            cc_dir.rmdir()


def _prepare_demo_dir() -> None:
    """Reset runtime state so every screenshot run is deterministic."""
    _cleanup_demo_dir()
    (DEMO_CONFIG_DIR / "automations.yaml").write_text("[]\n", encoding="utf-8")

    cc_dir = DEMO_CONFIG_DIR / "custom_components"
    cc_dir.mkdir(exist_ok=True)
    link_path = cc_dir / "kraut_control"
    link_path.symlink_to(REPO_ROOT / "custom_components" / "kraut_control")
    _write_demo_ai_task_component(cc_dir / "demo_ai_task")


def _write_demo_ai_task_component(target_dir: Path) -> None:
    """Create a deterministic offline mock ai_task integration synced with demo telemetry."""
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)
    (target_dir / "manifest.json").write_text(
        json.dumps(
            {
                "domain": "demo_ai_task",
                "name": "Demo AI Task (Offline)",
                "version": "1.0.0",
                "config_flow": True,
                "dependencies": ["ai_task"],
                "iot_class": "calculated",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (target_dir / "__init__.py").write_text(
        '"""Deterministic offline AI Task integration for KrautControl demo screenshots."""\n\n'
        "from __future__ import annotations\n\n"
        "from homeassistant.config_entries import ConfigEntry\n"
        "from homeassistant.core import HomeAssistant\n\n"
        "DOMAIN = 'demo_ai_task'\n\n"
        "async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:\n"
        "    await hass.config_entries.async_forward_entry_setups(entry, ['ai_task'])\n"
        "    return True\n\n"
        "async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:\n"
        "    return await hass.config_entries.async_unload_platforms(entry, ['ai_task'])\n",
        encoding="utf-8",
    )
    (target_dir / "config_flow.py").write_text(
        '"""Single-click config flow for offline Demo AI Task."""\n\n'
        "from __future__ import annotations\n\n"
        "from typing import Any\n\n"
        "from homeassistant.config_entries import ConfigFlow, ConfigFlowResult\n\n"
        "class DemoAITaskConfigFlow(ConfigFlow, domain='demo_ai_task'):\n"
        "    VERSION = 1\n\n"
        "    async def async_step_user(\n"
        "        self, user_input: dict[str, Any] | None = None\n"
        "    ) -> ConfigFlowResult:\n"
        "        del user_input\n"
        "        return self.async_create_entry(title='Demo Advisor', data={})\n",
        encoding="utf-8",
    )
    (target_dir / "ai_task.py").write_text(
        '"""Offline mock AITaskEntity returning structured Markdown synced with Late Flower targets."""\n\n'
        "from __future__ import annotations\n\n"
        "from homeassistant.components.ai_task import (\n"
        "    AITaskEntity,\n"
        "    AITaskEntityFeature,\n"
        "    GenDataTask,\n"
        "    GenDataTaskResult,\n"
        ")\n"
        "from homeassistant.components.conversation import ChatLog\n"
        "from homeassistant.config_entries import ConfigEntry\n"
        "from homeassistant.core import HomeAssistant\n"
        "from homeassistant.helpers.entity_platform import AddEntitiesCallback\n\n"
        "_DEMO_RESPONSE = '''### Climate & Ripening Assessment\n\n"
        "- **Canopy climate dialed in:** **22.6 °C** fused air (**23.4 °C** canopy / **21.8 °C** lower), "
        "**22.0 °C** leaf (IR), **47.0% RH**, and **1.35 kPa Leaf VPD** sit cleanly inside your "
        "Late Flower targets (**22–24 °C**, **42–48% RH** / **52% max**, **1.30–1.60 kPa VPD**).\n"
        "- **Botrytis margin is wide:** Dew-point spread (**11.3 °C**) stays well above the **3.5 °C** Late Flower "
        "floor, vertical stratification (`ΔT 1.6 °C`) is well mixed, and **Grow Room** intake "
        "(**20.8 °C / 46.5% RH**) keeps passive exhaust drying effective.\n"
        "- **Harvest window open (Flower Day 59):** Your latest trichome log (**80% cloudy / 15% amber**) "
        "and **Drying Tent 60/60** readiness (**19.2 °C / 59.5% RH**) point toward harvest within 3–4 days.\n\n"
        "### Telemetry Snapshot\n\n"
        "| Metric | Live | Late Flower Target | Status |\n"
        "| --- | --- | --- | --- |\n"
        "| Leaf VPD | **1.35 kPa** | 1.30–1.60 kPa | Optimal |\n"
        "| Canopy Temp / RH | **22.6 °C / 47.0%** | 22–24 °C / 42–48% (max 52%) | Optimal |\n"
        "| Canopy PPFD / CO₂ | **900 µmol/m²/s · 620 ppm** | 810–1042 µmol/m²/s | Optimal |\n"
        "| Coco Drip VWC | **46.5%** | 35–62% | Optimal |\n\n"
        "### Practical Next Checks\n\n"
        "1. Keep **Pre-Dark Purge** enabled so night-time RH remains safely below **52%** during final ripening.\n"
        "2. Recheck upper-bract trichomes in 48 hours to confirm your **Day 63** target harvest slot.\n"
        "3. Burp **Jar #2 · Lower Buds** (**65.2% RH**) in **Drying Tent 60/60** before clearing space for the new harvest.\n"
        "'''\n\n"
        "class DemoAdvisorAITaskEntity(AITaskEntity):\n"
        "    _attr_name = 'Demo Advisor'\n"
        "    _attr_unique_id = 'demo_ai_task_advisor'\n"
        "    _attr_supported_features = (\n"
        "        AITaskEntityFeature.GENERATE_DATA | AITaskEntityFeature.SUPPORT_ATTACHMENTS\n"
        "    )\n\n"
        "    async def _async_generate_data(\n"
        "        self,\n"
        "        task: GenDataTask,\n"
        "        chat_log: ChatLog,\n"
        "    ) -> GenDataTaskResult:\n"
        "        del task\n"
        "        return GenDataTaskResult(\n"
        "            conversation_id=chat_log.conversation_id,\n"
        "            data=_DEMO_RESPONSE,\n"
        "        )\n\n"
        "async def async_setup_entry(\n"
        "    hass: HomeAssistant,\n"
        "    entry: ConfigEntry,\n"
        "    async_add_entities: AddEntitiesCallback,\n"
        ") -> None:\n"
        "    del hass, entry\n"
        "    async_add_entities([DemoAdvisorAITaskEntity()])\n",
        encoding="utf-8",
    )


async def _wait_for_ha(client: _DemoClient, timeout_s: float = 90.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            await client.http_json("GET", "/api/onboarding", token="")
            return
        except aiohttp.ClientConnectorError as err:
            if isinstance(err.os_error, PermissionError):
                raise err.os_error from err
            await asyncio.sleep(0.15)
        except PermissionError:
            raise
        except OSError, aiohttp.ClientError, json.JSONDecodeError, ValueError, RuntimeError:
            await asyncio.sleep(0.15)
    raise TimeoutError("Home Assistant did not become ready in time")


async def _complete_onboarding(client: _DemoClient) -> dict[str, Any]:
    user_resp = await client.http_json(
        "POST",
        "/api/onboarding/users",
        {
            "client_id": CLIENT_ID,
            "name": "KrautControl Demo",
            "username": "demo",
            "password": "demo-password-123",
            "language": "en",
        },
        token="",
    )
    tokens = await client.post_form(
        "/auth/token",
        {
            "grant_type": "authorization_code",
            "code": user_resp["auth_code"],
            "client_id": CLIENT_ID,
        },
    )
    client.token = str(tokens["access_token"])
    await client.http_json("POST", "/api/onboarding/core_config", {})
    await client.http_json("POST", "/api/onboarding/analytics", {})
    await client.http_json(
        "POST",
        "/api/onboarding/integration",
        {"client_id": CLIENT_ID, "redirect_uri": CLIENT_ID},
    )
    # Promote migrated YAML http.server_port from pending -> stable so HA's
    # <dialog-http-pending-config> confirmation overlay never intercepts Playwright clicks.
    try:
        await client.ws_command({"type": "http/config/promote"})
    except RuntimeError:
        pass
    return dict(tokens)


async def _wait_for_entities(
    client: _DemoClient, entity_ids: list[str], timeout_s: float = 30.0
) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        states = await client.http_json("GET", "/api/states")
        present = {s["entity_id"] for s in states}
        if all(eid in present for eid in entity_ids):
            return
        await asyncio.sleep(0.15)
    raise TimeoutError(f"Missing expected demo entities: {entity_ids}")


async def _wait_for_populated_states(
    client: _DemoClient, entity_ids: list[str], timeout_s: float = 30.0
) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        states = {s["entity_id"]: s["state"] for s in await client.http_json("GET", "/api/states")}
        if all(states.get(eid) not in (None, "unknown", "unavailable") for eid in entity_ids):
            return
        await asyncio.sleep(0.15)


def _build_recorder_curves(steps: int) -> dict[str, Any]:
    """Return deterministic 24h sensor curve functions converging to live demo states."""

    def _temp_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        diurnal = math.cos(rem * 2.0 * math.pi)
        ripple = -0.14 * math.sin(rem * 10.0 * math.pi)
        return round(20.9 + 1.7 * diurnal + ripple, 2)

    def _rh_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        diurnal = -math.cos(rem * 2.0 * math.pi)
        ripple = 0.45 * math.sin(rem * 8.0 * math.pi)
        return round(48.6 + 1.6 * diurnal + ripple, 1)

    def _vpd_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        diurnal = math.cos(rem * 2.0 * math.pi)
        ripple = -0.02 * math.sin(rem * 12.0 * math.pi)
        return round(1.20 + 0.15 * diurnal + ripple, 2)

    def _dry_temp_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        return round(19.2 - 0.25 * math.sin(rem * 6.0 * math.pi), 2)

    def _dry_rh_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        return round(59.5 + 0.5 * math.sin(rem * 6.0 * math.pi), 1)

    def _dry_vpd_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        return round(0.90 - 0.02 * math.sin(rem * 6.0 * math.pi), 2)

    def _room_temp_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        diurnal = math.cos(rem * 2.0 * math.pi)
        ripple = -0.1 * math.sin(rem * 8.0 * math.pi)
        return round(20.1 + 0.7 * diurnal + ripple, 2)

    def _room_rh_curve(i: int) -> float:
        rem = 1.0 - i / (steps - 1)
        diurnal = -math.cos(rem * 2.0 * math.pi)
        ripple = 0.4 * math.sin(rem * 6.0 * math.pi)
        return round(48.7 + 2.2 * diurnal + ripple, 1)

    return {
        "sensor.flower_tent_1_canopy_temperature": _temp_curve,
        "sensor.flower_tent_1_canopy_humidity": _rh_curve,
        "sensor.flower_tent_1_leaf_vpd": _vpd_curve,
        "sensor.tent_1_temperature": lambda i: round(_temp_curve(i) + 0.4, 2),
        "sensor.tent_1_humidity": lambda i: round(_rh_curve(i) - 0.8, 1),
        "sensor.tent_1_lower_temperature": lambda i: round(_temp_curve(i) - 1.2, 2),
        "sensor.tent_1_lower_humidity": lambda i: round(_rh_curve(i) + 2.2, 1),
        "sensor.drying_tent_60_60_canopy_temperature": _dry_temp_curve,
        "sensor.drying_tent_60_60_canopy_humidity": _dry_rh_curve,
        "sensor.drying_tent_60_60_leaf_vpd": _dry_vpd_curve,
        "sensor.lung_room_temperature": _room_temp_curve,
        "sensor.lung_room_humidity": _room_rh_curve,
    }


def _seed_recorder_history() -> None:
    """Insert 24h of realistic 30-min telemetry into Recorder SQLite for crisp sparklines."""
    db_path = DEMO_CONFIG_DIR / "home-assistant_v2.db"
    if not db_path.exists():
        return

    now_ts = DEMO_FIXED_NOW_UTC.timestamp()
    steps = 49
    step_s = 1800  # 30 minutes across 48 intervals -> full 24h window
    curves = _build_recorder_curves(steps)

    conn = sqlite3.connect(str(db_path), timeout=15)
    try:
        for entity_id, fn in curves.items():
            row = conn.execute(
                "SELECT metadata_id FROM states_meta WHERE entity_id = ?",
                (entity_id,),
            ).fetchone()
            if row is None:
                continue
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

            rows_to_insert = []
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

        def _seed_logbook_chain(entity_id: str, events: list[tuple[float, str]]) -> None:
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

        # Anchor: DEMO_FIXED_NOW is 10:00 AM CET.
        # 03:15 AM dehumidify -> 03:50 AM idle -> 07:20 AM window opened (paused) ->
        # 07:35 AM window closed (ventilation boost) -> 08:10 AM idle (passive).
        for lr_meta in conn.execute(
            "SELECT entity_id FROM states_meta WHERE entity_id LIKE '%grow_room%status%'"
        ).fetchall():
            _seed_logbook_chain(
                lr_meta[0],
                [
                    (7 * 3600, "idle"),
                    (6 * 3600 + 45 * 60, "dehumidifying"),
                    (6 * 3600 + 10 * 60, "idle"),
                    (2 * 3600 + 40 * 60, "paused_window_open"),
                    (2 * 3600 + 25 * 60, "ventilation_boost"),
                    (1 * 3600 + 50 * 60, "idle"),
                ],
            )
        _seed_logbook_chain(
            "switch.room_dehumidifier",
            [
                (7 * 3600, "off"),
                (6 * 3600 + 45 * 60, "on"),
                (6 * 3600 + 10 * 60, "off"),
            ],
        )
        _seed_logbook_chain(
            "binary_sensor.window",
            [
                (3 * 3600, "off"),
                (2 * 3600 + 40 * 60, "on"),
                (2 * 3600 + 25 * 60, "off"),
            ],
        )
        conn.commit()
    finally:
        conn.close()


def _recorder_entities_ready() -> bool:
    """Return True once Recorder SQLite has committed initial rows for seeded demo entities."""
    db_path = DEMO_CONFIG_DIR / "home-assistant_v2.db"
    if not db_path.exists():
        return False
    required = (
        "sensor.flower_tent_1_canopy_temperature",
        "sensor.flower_tent_1_leaf_vpd",
        "sensor.drying_tent_60_60_canopy_temperature",
        "sensor.lung_room_temperature",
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


async def _wait_for_recorder_ready(timeout_s: float = 10.0) -> None:
    """Poll Recorder SQLite until live entity rows are flushed instead of sleeping blindly."""
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if await asyncio.to_thread(_recorder_entities_ready):
            return
        await asyncio.sleep(0.15)


async def _create_demo_camera(client: _DemoClient) -> str:
    """Create a local_file camera entity backed by the hops demo image."""
    flow = await client.http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "local_file"},
    )
    await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow['flow_id']}",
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


def _demo_lights_on_time() -> str:
    """Return Flower Tent 1's fixed 12/12 lights-on time (DEMO_FIXED_NOW is 10:00 CET)."""
    return "06:00:00"


def _seed_snapshot_journal_entries(
    now_utc: datetime, camera_entity_id: str
) -> list[dict[str, Any]]:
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

    entries: list[dict[str, Any]] = []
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
        if not src_img_path.is_file():
            src_img_path = DEMO_CONFIG_DIR / "hops_tent.jpg"
        rel_path = f"{rel_dir}/day{run_day:03d}_{phase}.jpg"
        shutil.copyfile(src_img_path, export_dir / rel_path)
        captured_at = now_utc - timedelta(days=days_ago)
        rec: dict[str, Any] = {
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


def _patch_tent_1_store(
    store_path: Path,
    *,
    steady_stability: float,
    camera_entity_id: str,
) -> None:
    """Patch Flower Tent 1's v1.2 store file on disk while the entry is disabled."""
    raw = json.loads(store_path.read_text(encoding="utf-8"))
    data = raw["data"]
    counters = data.setdefault("counters", {})
    energy = counters.setdefault("energy", {})
    unmet = counters.setdefault("unmet_demand", {})

    now_utc = DEMO_FIXED_NOW_UTC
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
    history: list[dict[str, Any]] = []
    phase_entries: list[dict[str, Any]] = []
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

    data["active_phase"] = "late_flower"
    data["flower_started_at"] = (flower_started or phase_started).isoformat()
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
    seeded_journal = [
        item
        for item in (existing_journal if isinstance(existing_journal, list) else [])
        if not (isinstance(item, dict) and "phase_change" in (item.get("tags") or []))
    ]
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

    store_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")


def _wait_for_store_file_sync(store_path: Path, timeout_s: float = 10.0) -> None:
    deadline = time.monotonic() + timeout_s
    while not store_path.exists() and time.monotonic() < deadline:
        time.sleep(0.1)


async def _wait_for_store_file(store_path: Path, timeout_s: float = 10.0) -> None:
    await asyncio.to_thread(_wait_for_store_file_sync, store_path, timeout_s)


async def _seed_multi_phase_run_history(
    client: _DemoClient, entry_id: str, camera_entity_id: str
) -> None:
    """Seed a cohesive 95-day (Flower Day 59) v1.2 run history, energy, telemetry & snapshots."""
    steady_stability = 95.0
    try:
        stab_state = await client.http_json(
            "GET",
            "/api/states/sensor.flower_tent_1_stability_score",
        )
        instant = stab_state.get("attributes", {}).get("instant_score")
        if isinstance(instant, int | float):
            steady_stability = round(float(instant), 2)
    except RuntimeError:
        pass

    # Disable the entry first so HA unloads & flushes cleanly before we patch v1.2 storage on disk.
    await client.ws_command(
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": "user"}
    )
    store_path = DEMO_CONFIG_DIR / ".storage" / f"kraut_control.{entry_id}"
    await _wait_for_store_file(store_path)
    await asyncio.to_thread(
        _patch_tent_1_store,
        store_path,
        steady_stability=steady_stability,
        camera_entity_id=camera_entity_id,
    )

    # Re-enable so HA loads the patched v1.2 state cleanly into memory.
    await client.ws_command(
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None}
    )


def _patch_drying_tent_store(store_path: Path) -> None:
    """Patch Drying Tent 60/60's v1.2 store file on disk while the entry is disabled."""
    raw = json.loads(store_path.read_text(encoding="utf-8"))
    counters = raw["data"].setdefault("counters", {})
    counters["drying_equilibrium_hours"] = 14.5
    counters["stability_score_ema"] = 96.4
    counters["run_stability_sum_hours"] = 9254.4
    counters["run_stability_hours"] = 96.0
    store_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")


async def _seed_drying_tent_state(client: _DemoClient, entry_id: str) -> None:
    """Seed realistic 60/60 drying equilibrium progress into Drying Tent 60/60's v1.2 store."""
    await client.ws_command(
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": "user"}
    )
    store_path = DEMO_CONFIG_DIR / ".storage" / f"kraut_control.{entry_id}"
    await _wait_for_store_file(store_path)
    await asyncio.to_thread(_patch_drying_tent_store, store_path)

    await client.ws_command(
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None}
    )


async def _create_tent_1_entry(client: _DemoClient, *, camera_entity_id: str) -> str:
    """Create Flower Tent 1 + auxiliary sensors, camera, Lung Room, and Irrigation subentries."""
    # Tent 1: Flower Tent 1 (late_flower, day 10, dual canopy/lower probes + full actuators)
    flow1 = await client.http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
    )
    flow1 = await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow1['flow_id']}",
        {
            "name": "Flower Tent 1",
            "temp_sensors": ["sensor.tent_1_temperature", "sensor.tent_1_lower_temperature"],
            "humidity_sensors": ["sensor.tent_1_humidity", "sensor.tent_1_lower_humidity"],
            "genetics_type": "photoperiod",
            "initial_phase": "late_flower",
            "phase_day": 10,
        },
    )
    flow1 = await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow1['flow_id']}",
        {
            "grow_light": "light.grow_light",
            "lights_on_time": _demo_lights_on_time(),
            "exhaust_fan": "fan.exhaust_fan",
            "carbon_filter_installed": True,
            "circulation_fans": ["fan.circulation_fan"],
            "advanced_exhaust": {
                "exhaust_power_sensor": "sensor.tent_1_power",
            },
        },
    )
    res1 = await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow1['flow_id']}",
        {
            "humidifier": "switch.humidifier",
            "dehumidifier": "switch.dehumidifier",
            "operating_mode": "autopilot",
        },
    )
    entry1_id = str(res1["result"]["entry_id"])

    # Enrich Tent 1 via OptionsFlow -> auxiliary_sensors (leaf temp, PPFD, CO2, power, door, leak)
    opt1 = await client.http_json(
        "POST",
        "/api/config/config_entries/options/flow",
        {"handler": entry1_id},
    )
    opt1 = await client.http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1['flow_id']}",
        {"next_step_id": "auxiliary_sensors"},
    )
    await client.http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1['flow_id']}",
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
    )

    # Enrich Tent 1 via OptionsFlow -> camera with friendly "Canopy Cam" label
    opt1_cam = await client.http_json(
        "POST",
        "/api/config/config_entries/options/flow",
        {"handler": entry1_id},
    )
    opt1_cam = await client.http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1_cam['flow_id']}",
        {"next_step_id": "camera"},
    )
    await client.http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1_cam['flow_id']}",
        {
            "tent_camera": camera_entity_id,
            "tent_camera_label": "Canopy Cam",
        },
    )

    # Subentry 1: Lung Room
    sub_lr = await client.http_json(
        "POST",
        "/api/config/config_entries/subentries/flow",
        {"handler": [entry1_id, "lung_room"]},
    )
    await client.http_json(
        "POST",
        f"/api/config/config_entries/subentries/flow/{sub_lr['flow_id']}",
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
    )

    # Subentry 2: Irrigation Zone (recommended 12s Coco pulse -> zero synthetic deviation warning)
    sub_irr = await client.http_json(
        "POST",
        "/api/config/config_entries/subentries/flow",
        {"handler": [entry1_id, "irrigation_zone"]},
    )
    await client.http_json(
        "POST",
        f"/api/config/config_entries/subentries/flow/{sub_irr['flow_id']}",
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
    )

    return entry1_id


async def _create_tent_2_entry(client: _DemoClient) -> str:
    """Create Drying Tent 60/60 and its two Curing Jar subentries."""
    # Tent 2: Drying Tent 60/60 (drying phase, day 4) -> enables Multi-Tent Overview
    flow2 = await client.http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
    )
    flow2 = await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow2['flow_id']}",
        {
            "name": "Drying Tent 60/60",
            "temp_sensors": ["sensor.tent_2_temperature"],
            "humidity_sensors": ["sensor.tent_2_humidity"],
            "genetics_type": "photoperiod",
            "initial_phase": "drying",
            "phase_day": 4,
        },
    )
    flow2 = await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow2['flow_id']}",
        {
            "lights_on_time": "06:00:00",
            "exhaust_fan": "fan.tent_2_exhaust_fan",
            "carbon_filter_installed": True,
        },
    )
    res2 = await client.http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow2['flow_id']}",
        {
            "operating_mode": "autopilot",
        },
    )
    entry2_id = str(res2["result"]["entry_id"])

    # Curing Jars on Drying Tent 60/60 (1 optimal in 58-62%, 1 needing burp at 65.2%)
    for jar_name, hum_eid, temp_eid in (
        ("Jar #1 · Main Colas", "sensor.jar_1_humidity", "sensor.jar_1_temperature"),
        ("Jar #2 · Lower Buds", "sensor.jar_2_humidity", "sensor.jar_2_temperature"),
    ):
        sub_jar = await client.http_json(
            "POST",
            "/api/config/config_entries/subentries/flow",
            {"handler": [entry2_id, "curing_container"]},
        )
        await client.http_json(
            "POST",
            f"/api/config/config_entries/subentries/flow/{sub_jar['flow_id']}",
            {
                "container_name": jar_name,
                "container_humidity_sensor": hum_eid,
                "container_temp_sensor": temp_eid,
                "burp_alert_rh_pct": 64.0,
            },
        )

    return entry2_id


async def _ensure_grow_room_area_and_device_map(client: _DemoClient) -> dict[str, str]:
    """Create the Grow Room area and assign demo devices via WS before Playwright runs."""
    areas_res = await client.ws_command({"type": "config/area_registry/list"})
    areas: list[dict[str, Any]] = areas_res.get("result") or []
    grow_area = next((a for a in areas if a.get("name") == "Grow Room"), None)
    if grow_area is None:
        created = await client.ws_command(
            {
                "type": "config/area_registry/create",
                "name": "Grow Room",
                "icon": "mdi:sprout",
            }
        )
        grow_area = created["result"]
    area_id = str(grow_area["area_id"])

    devices_res = await client.ws_command({"type": "config/device_registry/list"})
    devices: list[dict[str, Any]] = devices_res.get("result") or []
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


async def _create_demo_automations(client: _DemoClient) -> None:
    """Create sample KrautControl automations so device 'Related' panels are populated."""
    growbox_device_id = await client.post_template(
        "{{ device_id('sensor.flower_tent_1_leaf_vpd') }}"
    )
    irrigation_device_id = await client.post_template(
        "{{ device_id('sensor.coco_drip_zone_irrigation_status') }}"
    )

    automations = [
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
    ]

    for auto_id, payload in automations:
        await client.http_json(
            "POST",
            f"/api/config/automation/config/{auto_id}",
            payload,
        )


async def _inject_auth(
    context: BrowserContext, tokens: dict[str, Any], *, dark: bool = False
) -> None:
    hass_tokens = json.dumps(
        {
            "hassUrl": BASE_URL,
            "clientId": CLIENT_ID,
            "expires": int(DEMO_FIXED_NOW_UTC.timestamp() * 1000) + 1800_000,
            "access_token": tokens["access_token"],
            "refresh_token": tokens["refresh_token"],
            "token_type": "Bearer",
        }
    )
    selected_theme = json.dumps({"dark": dark})
    await context.add_init_script(
        f"""
        localStorage.setItem('hassTokens', {json.dumps(hass_tokens)});
        localStorage.setItem('selectedTheme', {json.dumps(selected_theme)});
        localStorage.setItem('dockedSidebar', '"always_hidden"');
        """
    )


async def _dismiss_http_confirm_if_present(page: Page) -> None:
    confirm_btn = page.get_by_role("button", name="Confirm")
    try:
        if await confirm_btn.count() > 0 and await confirm_btn.first.is_visible():
            await confirm_btn.first.click()
            await page.wait_for_timeout(150)
    except Exception:  # noqa: BLE001
        pass


_VIEW_READY_JS = """({ scopeTags, requiredTags, requiredText, waitForImages }) => {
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


async def _wait_for_paint(page: Page) -> None:
    await page.evaluate(
        "() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )


async def _wait_for_view_ready(
    page: Page,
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


async def _measure_content_bottom(
    page: Page,
    *,
    scope_tags: tuple[str, ...],
    leaf_selectors: tuple[str, ...],
) -> float:
    """Measure the exact rendered bottom pixel across open Shadow DOM roots inside ``scope_tags``."""
    result: float = await page.evaluate(
        """({ scopeTags, leafSelectors }) => {
            const vw = window.innerWidth;
            const vh = window.innerHeight;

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
        }""",
        {"scopeTags": list(scope_tags), "leafSelectors": list(leaf_selectors)},
    )
    return float(result)


async def _wait_for_stable_bottom(
    page: Page,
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

    page: Page
    mode: str
    selected: set[str]
    submit_png: Any
    initialized: bool = False
    viewport_width: int = WIDTH_WIDE
    viewport_height: int = MEASURE_HEIGHT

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
        await self.ensure_viewport(WIDTH_WIDE, MEASURE_HEIGHT)
        if not self.initialized:
            await self.page.goto(f"{BASE_URL}{path}", wait_until="domcontentloaded")
            self.initialized = True
        else:
            await self.page.evaluate(
                """(targetPath) => {
                    window.history.pushState(null, "", targetPath);
                    window.dispatchEvent(
                        new CustomEvent("location-changed", { detail: { replace: false } })
                    );
                }""",
                path,
            )
            try:
                await self.page.wait_for_function(
                    "(p) => window.location.pathname === p",
                    arg=path,
                    timeout=3000,
                )
            except Exception:  # noqa: BLE001
                await self.page.goto(f"{BASE_URL}{path}", wait_until="domcontentloaded")

        try:
            await _wait_for_view_ready(
                self.page,
                scope_tags=scope_tags,
                required_tags=required_tags,
                required_text=required_text,
                wait_for_images=wait_for_images,
                timeout_ms=12000 if self.initialized else 20000,
            )
        except Exception:  # noqa: BLE001
            # Fallback to a full navigation if HA's SPA router skipped re-mounting a view.
            await self.page.goto(f"{BASE_URL}{path}", wait_until="domcontentloaded")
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
        box: dict[str, float] = await card.evaluate(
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
        clip_y = max(0.0, float(box["y"]) - float(pad))
        clip_h = min(float(MEASURE_HEIGHT) - clip_y, float(box["height"]) + float(pad) * 2.0)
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
        box: dict[str, float] | None = await self.page.evaluate(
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
        if box is None:
            await self.ensure_viewport(width, 760)
            png_bytes = await self.page.screenshot(animations="disabled")
            self.submit_png(png_bytes, output_path)
            return

        margin = 20.0
        clip_x = max(0.0, float(box["x"]) - margin)
        clip_y = max(0.0, float(box["y"]) - margin)
        clip_w = min(float(width) - clip_x, float(box["width"]) + margin * 2.0)
        clip_h = min(float(dialog_vh) - clip_y, float(box["height"]) + margin * 2.0)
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
        await worker.navigate("/kraut-control/lung-rooms")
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
    last_started: float = 0.0
    min_interval_s: float = 2.2

    async def acquire_slot(self) -> None:
        if self.last_started > 0.0:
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
        except Exception:  # noqa: BLE001
            pass
        await worker.capture_dialog_crop("setup-step1")


def _audit_dark_rgb(name: str, rgb: Image.Image) -> tuple[str, int, int, int] | None:
    """Measure trailing uniform-color rows at the bottom of a dark-mode image using row bytes."""
    if not name.endswith("-dark.webp"):
        return None
    w, h = rgb.size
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


def _encode_webp_and_audit_worker(
    png_bytes: bytes, path_str: str
) -> tuple[int, int, tuple[str, int, int, int] | None]:
    """Top-level picklable worker: encode raw PNG bytes to lossless RGB WebP and audit framing."""
    path = Path(path_str)
    with Image.open(io.BytesIO(png_bytes)) as img:
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(
            buf,
            format="WEBP",
            lossless=True,
            quality=WEBP_LOSSLESS_QUALITY,
            method=WEBP_LOSSLESS_METHOD,
        )
        data = buf.getvalue()
        audit = _audit_dark_rgb(path.name, rgb)
    path.write_bytes(data)
    return len(png_bytes), len(data), audit


def _reoptimize_webp_and_audit_worker(
    path_str: str,
) -> tuple[int, int, tuple[str, int, int, int] | None]:
    """Top-level picklable worker: re-encode an existing WebP losslessly and audit dark framing."""
    path = Path(path_str)
    before = path.stat().st_size
    with Image.open(path) as img:
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(
            buf,
            format="WEBP",
            lossless=True,
            quality=WEBP_LOSSLESS_QUALITY,
            method=WEBP_LOSSLESS_METHOD,
        )
        data = buf.getvalue()
        audit = _audit_dark_rgb(path.name, rgb)
    if len(data) < before:
        path.write_bytes(data)
    return before, path.stat().st_size, audit


def _create_image_executor() -> ProcessPoolExecutor:
    """Use a process pool to encode lossless WebP across CPU cores without GIL contention."""
    max_workers = max(1, min(os.cpu_count() or 4, 8))
    return ProcessPoolExecutor(max_workers=max_workers)


def _report_optimization_and_audit(
    results: list[tuple[int, int, tuple[str, int, int, int] | None]],
) -> None:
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


def _optimize_screenshots(directory: Path = OUTPUT_DIR) -> None:
    """Losslessly re-optimize and audit all generated light/dark WebP screenshots in parallel."""
    targets = sorted(
        p for p in directory.glob("*.webp") if p.name.endswith(("-light.webp", "-dark.webp"))
    )
    if not targets:
        return
    with _create_image_executor() as executor:
        results = list(executor.map(_reoptimize_webp_and_audit_worker, (str(p) for p in targets)))
    _report_optimization_and_audit(results)


async def _create_theme_context(
    browser: Browser,
    tokens: dict[str, Any],
    *,
    dark: bool,
) -> BrowserContext:
    ctx = await browser.new_context(
        viewport={"width": WIDTH_WIDE, "height": MEASURE_HEIGHT},
        device_scale_factor=1,
        color_scheme="dark" if dark else "light",
        reduced_motion="reduce",
        timezone_id=DEMO_TIMEZONE,
        locale="en-US",
    )
    await _inject_auth(ctx, tokens, dark=dark)
    return ctx


async def _capture_theme_parallel(
    context: BrowserContext,
    *,
    mode: str,
    entry1_id: str,
    device_map: dict[str, str],
    selected: set[str],
    workers_per_theme: int,
    submit_png: Any,
    ai_gate: _AiCheckGate,
) -> None:
    """Run selected view groups across ``workers_per_theme`` reusable SPA pages."""
    group_tasks: list[Any] = [
        lambda w: _capture_group_tents(w),
        lambda w: _capture_group_subviews(w, entry1_id=entry1_id),
        lambda w: _capture_group_field_guide(w, ai_gate=ai_gate),
        lambda w: _capture_group_config(w, device_map=device_map),
    ]
    queue: asyncio.Queue[Any] = asyncio.Queue()
    for task_fn in group_tasks:
        queue.put_nowait(task_fn)

    async def _run_worker() -> None:
        page = await context.new_page()
        # Pin Date.now() / new Date() in Chromium without freezing timers or WS heartbeats.
        await page.clock.set_fixed_time(DEMO_FIXED_NOW)
        worker = _WorkerState(page=page, mode=mode, selected=selected, submit_png=submit_png)
        try:
            while not queue.empty():
                task_fn = queue.get_nowait()
                await task_fn(worker)
        finally:
            await page.close()

    num_pages = max(1, min(workers_per_theme, len(group_tasks)))
    await asyncio.gather(*(_run_worker() for _ in range(num_pages)))


async def _capture_all_async(
    contexts: dict[str, BrowserContext],
    *,
    entry1_id: str,
    device_map: dict[str, str],
    selected: set[str],
    workers_per_theme: int,
    image_executor: ProcessPoolExecutor,
) -> tuple[float, float]:
    """Capture selected themes in parallel while pipelining lossless WebP encoding."""
    await asyncio.to_thread(OUTPUT_DIR.mkdir, parents=True, exist_ok=True)
    futures: list[Future[tuple[int, int, tuple[str, int, int, int] | None]]] = []

    def _submit(png_bytes: bytes, path: Path) -> None:
        futures.append(image_executor.submit(_encode_webp_and_audit_worker, png_bytes, str(path)))

    t_cap_start = time.perf_counter()
    theme_names = ", ".join(contexts.keys())
    print(
        f"Capturing {len(selected)} view(s) in {theme_names} mode "
        f"({workers_per_theme} worker page(s)/theme)..."
    )
    ai_gate = _AiCheckGate()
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
    capture_elapsed = time.perf_counter() - t_cap_start

    t_opt_wait = time.perf_counter()
    results = [await asyncio.to_thread(fut.result) for fut in futures]
    opt_wait_elapsed = time.perf_counter() - t_opt_wait
    _report_optimization_and_audit(results)
    return capture_elapsed, opt_wait_elapsed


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
    now_utc = DEMO_FIXED_NOW_UTC
    seeded_entries: tuple[dict[str, Any], ...] = (
        {
            "category": "milestone",
            "text": "Four Northern Kraut seeds germinated cleanly in buffered coco plugs under 24 °C dome.",
            "offset": timedelta(days=93, hours=18),
        },
        {
            "category": "note",
            "text": "Removed humidity dome gradually; sturdy first true leaves, 240 µmol/m²/s PPFD.",
            "offset": timedelta(days=89, hours=4),
        },
        {
            "category": "transplant",
            "text": "Transplanted all four seedlings into 15 L fabric pots with buffered 70/30 Coco/Perlite.",
            "offset": timedelta(days=84, hours=3),
        },
        {
            "category": "watering_feeding",
            "text": "Enabled automated Coco Drip pulses (EC 1.1 mS/cm, pH 5.8, Cal-Mag supplemented).",
            "offset": timedelta(days=80, hours=2),
        },
        {
            "category": "training",
            "text": "Topped main stems above the 5th node and started gentle LST tie-downs.",
            "offset": timedelta(days=77, hours=2),
        },
        {
            "category": "note",
            "text": "Strong lateral branching across all four canopies; raised light to 480 µmol/m²/s.",
            "offset": timedelta(days=72, hours=5),
        },
        {
            "category": "watering_feeding",
            "text": "Stepped veg feed to EC 1.4 mS/cm (pH 5.9); clean 15% runoff with stable root-zone EC.",
            "offset": timedelta(days=67, hours=3),
        },
        {
            "category": "training",
            "text": "Installed SCROG trellis at 35 cm and tucked upper shoots evenly across the canopy.",
            "offset": timedelta(days=63, hours=3),
        },
        {
            "category": "milestone",
            "text": "Flipped photoperiod to 12/12 (06:00–18:00) with 20 min sunrise/sunset ramps.",
            "offset": timedelta(days=58, hours=4),
        },
        {
            "category": "defoliation",
            "text": "Cleaned shaded lower leaves below trellis for smooth airflow and lower RH.",
            "offset": timedelta(days=51, hours=2),
        },
        {
            "category": "note",
            "text": "Stretch tapering off at 65 cm canopy height; dialed Leaf VPD to 1.25 kPa.",
            "offset": timedelta(days=46, hours=3),
        },
        {
            "category": "watering_feeding",
            "text": "Transitioned to bloom nutrient ratio (EC 1.8 mS/cm, pH 6.0); peak transpiration uptake.",
            "offset": timedelta(days=40, hours=2),
        },
        {
            "category": "ipm",
            "text": "Preventive underside leaf check with 30x loupe — zero pests, clean foliage.",
            "offset": timedelta(days=34, hours=5),
        },
        {
            "category": "defoliation",
            "text": "Selective upper fan-leaf tucking to open light channels to mid-canopy bud sites.",
            "offset": timedelta(days=27, hours=3),
        },
        {
            "category": "note",
            "text": "Pre-Dark Purge keeping post-sunset humidity spike cleanly below 52% RH ceiling.",
            "offset": timedelta(days=21, hours=2),
        },
        {
            "category": "milestone",
            "text": "Dense bract stacking across all four tops; aromatic resin production peaking.",
            "offset": timedelta(days=13, hours=4),
        },
        {
            "category": "trichome_check",
            "text": "Upper colas mostly cloudy with clear tips remaining — about one week out.",
            "offset": timedelta(days=6, hours=1),
            "trichome_clear_pct": 30,
            "trichome_cloudy_pct": 65,
            "trichome_amber_pct": 5,
        },
        {
            "category": "watering_feeding",
            "text": "Runoff EC 1.8 mS/cm, pH 6.0 — tapering feed strength for final ripening.",
            "offset": timedelta(hours=6),
        },
        {
            "category": "trichome_check",
            "text": "80% cloudy, 15% amber on upper bracts — entering peak harvest window.",
            "attach_snapshot": True,
            "trichome_clear_pct": 5,
            "trichome_cloudy_pct": 80,
            "trichome_amber_pct": 15,
        },
    )
    for entry_spec in seeded_entries:
        payload: dict[str, Any] = {
            "entity_id": "sensor.flower_tent_1_controller_status",
            "tags": [entry_spec["category"]],
            "text": entry_spec["text"],
        }
        if "offset" in entry_spec:
            payload["timestamp"] = (now_utc - entry_spec["offset"]).isoformat()
        if entry_spec.get("attach_snapshot"):
            payload["attach_snapshot"] = True
        for pct_key in ("trichome_clear_pct", "trichome_cloudy_pct", "trichome_amber_pct"):
            if pct_key in entry_spec:
                payload[pct_key] = entry_spec[pct_key]
        await client.http_json(
            "POST",
            "/api/services/kraut_control/add_journal_entry",
            payload,
        )


def _run_demo_hass(config_dir: str, iso_timestamp: str) -> int:
    """Launch Home Assistant with its wall clock anchored to ``iso_timestamp``."""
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


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate deterministic KrautControl README screenshots via local HA + Playwright."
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
    return parser.parse_args(argv)


def _resolve_selected_shots(only_filters: list[str]) -> set[str]:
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


async def _run_tending_buttons(client: _DemoClient) -> None:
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
    light_deadline = time.monotonic() + 15.0
    while time.monotonic() < light_deadline:
        lst = await client.http_json("GET", "/api/states/light.grow_light")
        if int(lst.get("attributes", {}).get("brightness") or 0) >= 250:
            break
        await asyncio.sleep(0.1)
    await client.http_json(
        "POST",
        "/api/services/button/press",
        {"entity_id": "button.flower_tent_1_resume_autopilot"},
    )


async def _run_bounded_irrigation_pulse(client: _DemoClient, pulse_started: float) -> None:
    """Bump simulated VWC mid-pulse (41.5 -> 46.5%) and wait for the 12s pulse to complete."""
    remaining_bump = 3.5 - (time.monotonic() - pulse_started)
    if remaining_bump > 0:
        await asyncio.sleep(remaining_bump)
    await client.http_json(
        "POST",
        "/api/services/input_number/set_value",
        {"entity_id": "input_number.tent_1_soil_vwc_sim", "value": 46.5},
    )
    irr_deadline = time.monotonic() + 25.0
    while time.monotonic() < irr_deadline:
        st = await client.http_json("GET", "/api/states/sensor.coco_drip_zone_irrigation_status")
        if st.get("state") == "idle":
            return
        await asyncio.sleep(0.15)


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


async def _run_demo_session(
    *,
    selected: set[str],
    themes: tuple[tuple[str, bool], ...],
    workers_per_theme: int,
    t_total_start: float,
) -> None:
    timeout = aiohttp.ClientTimeout(total=30)
    connector = aiohttp.TCPConnector(limit=16)
    async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
        client = _DemoClient(session=session)
        try:
            print("Starting local Home Assistant demo instance...")
            await _wait_for_ha(client, timeout_s=90.0)
            t_ha_ready = time.perf_counter()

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

            async with async_playwright() as pw:
                with _create_image_executor() as image_executor:

                    async def _launch_browser_and_contexts() -> tuple[
                        Browser, dict[str, BrowserContext]
                    ]:
                        browser = await pw.chromium.launch(headless=True)
                        ctxs: dict[str, BrowserContext] = {}
                        for mode, dark in themes:
                            ctxs[mode] = await _create_theme_context(browser, tokens, dark=dark)
                        return browser, ctxs

                    _, device_map, (browser, contexts) = await asyncio.gather(
                        _run_bounded_irrigation_pulse(client, pulse_started),
                        _run_overlapped_demo_setup(client),
                        _launch_browser_and_contexts(),
                    )
                    try:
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
                        t_seed_done = time.perf_counter()

                        capture_s, opt_wait_s = await _capture_all_async(
                            contexts,
                            entry1_id=entry1_id,
                            device_map=device_map,
                            selected=selected,
                            workers_per_theme=workers_per_theme,
                            image_executor=image_executor,
                        )
                    finally:
                        for ctx in contexts.values():
                            await ctx.close()
                        await browser.close()

            total_s = time.perf_counter() - t_total_start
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


def main() -> int:
    if len(sys.argv) >= 4 and sys.argv[1] == "--run-demo-hass":
        return _run_demo_hass(sys.argv[2], sys.argv[3])

    args = _parse_args(sys.argv[1:])
    if args.optimize_only:
        t0 = time.perf_counter()
        _optimize_screenshots(OUTPUT_DIR)
        print(f"Optimize-only finished in {time.perf_counter() - t0:.2f}s")
        return 0

    selected = _resolve_selected_shots(args.only)
    themes: tuple[tuple[str, bool], ...] = (
        (("light", False), ("dark", True))
        if args.theme == "both"
        else ((args.theme, args.theme == "dark"),)
    )
    workers_per_theme = max(1, min(6, int(args.workers)))

    hass_bin = Path(sys.executable).parent / "hass"
    if not hass_bin.exists():
        print(f"ERROR: hass binary not found at {hass_bin}", file=sys.stderr)
        return 1

    t_total_start = time.perf_counter()
    _prepare_demo_dir()
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["TZ"] = DEMO_TIMEZONE

    # Stream HA output to a log file rather than an unread PIPE so verbose startup cannot deadlock.
    log_path = DEMO_CONFIG_DIR / "capture-hass.log"
    log_fh = log_path.open("w", encoding="utf-8")
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "tools.capture_screenshots",
            "--run-demo-hass",
            str(DEMO_CONFIG_DIR),
            DEMO_FIXED_NOW.isoformat(),
        ],
        stdout=log_fh,
        stderr=subprocess.STDOUT,
        text=True,
        env=env,
    )
    try:
        asyncio.run(
            _run_demo_session(
                selected=selected,
                themes=themes,
                workers_per_theme=workers_per_theme,
                t_total_start=t_total_start,
            )
        )
        return 0
    except BaseException:
        log_fh.flush()
        if log_path.is_file():
            tail = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-50:]
            if tail:
                print("--- Last 50 lines of capture-hass.log ---", file=sys.stderr)
                print("\n".join(tail), file=sys.stderr)
        raise
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        log_fh.close()
        _cleanup_demo_dir()


if __name__ == "__main__":
    raise SystemExit(main())
