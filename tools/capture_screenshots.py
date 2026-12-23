"""Generate compact, high-quality README screenshots of KrautControl using local HA + Playwright."""

from __future__ import annotations

import asyncio
import io
import json
import math
import os
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from PIL import Image
from playwright.sync_api import Page, sync_playwright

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


def _http_json(
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
    *,
    token: str | None = None,
) -> Any:
    url = f"{BASE_URL}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {err.code} on {method} {path}: {detail}") from err


def _post_form(path: str, form: dict[str, str]) -> Any:
    url = f"{BASE_URL}{path}"
    data = urllib.parse.urlencode(form).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _cleanup_demo_dir() -> None:
    """Remove generated HA runtime artifacts while preserving tracked demo_config files."""
    for name in (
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


def _wait_for_ha(timeout_s: float = 90.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            _http_json("GET", "/api/onboarding")
            return
        except OSError, urllib.error.URLError, json.JSONDecodeError, ValueError:
            time.sleep(0.5)
    raise TimeoutError("Home Assistant did not become ready in time")


def _complete_onboarding() -> dict[str, Any]:
    user_resp = _http_json(
        "POST",
        "/api/onboarding/users",
        {
            "client_id": CLIENT_ID,
            "name": "KrautControl Demo",
            "username": "demo",
            "password": "demo-password-123",
            "language": "en",
        },
    )
    tokens = _post_form(
        "/auth/token",
        {
            "grant_type": "authorization_code",
            "code": user_resp["auth_code"],
            "client_id": CLIENT_ID,
        },
    )
    access_token = tokens["access_token"]
    _http_json("POST", "/api/onboarding/core_config", {}, token=access_token)
    _http_json("POST", "/api/onboarding/analytics", {}, token=access_token)
    _http_json(
        "POST",
        "/api/onboarding/integration",
        {"client_id": CLIENT_ID, "redirect_uri": CLIENT_ID},
        token=access_token,
    )
    return dict(tokens)


def _wait_for_entities(token: str, entity_ids: list[str], timeout_s: float = 30.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        states = _http_json("GET", "/api/states", token=token)
        present = {s["entity_id"] for s in states}
        if all(eid in present for eid in entity_ids):
            return
        time.sleep(0.5)
    raise TimeoutError(f"Missing expected demo entities: {entity_ids}")


def _wait_for_populated_states(token: str, entity_ids: list[str], timeout_s: float = 30.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        states = {s["entity_id"]: s["state"] for s in _http_json("GET", "/api/states", token=token)}
        if all(states.get(eid) not in (None, "unknown", "unavailable") for eid in entity_ids):
            return
        time.sleep(0.5)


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
            # Reuse the live row's attributes_id so HA history retains unit and state_class.
            attr_row = conn.execute(
                "SELECT attributes_id FROM states WHERE metadata_id = ? "
                "ORDER BY state_id DESC LIMIT 1",
                (metadata_id,),
            ).fetchone()
            attributes_id = attr_row[0] if attr_row else None

            rows_to_insert = []
            for i in range(steps):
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


def _create_demo_camera(token: str) -> str:
    """Create a local_file camera entity backed by the hops demo image."""
    flow = _http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "local_file"},
        token=token,
    )
    _http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow['flow_id']}",
        {"file_path": str(DEMO_CONFIG_DIR / "hops_tent.jpg")},
        token=token,
    )
    _wait_for_entities(token, ["camera.hops_tent"])
    return "camera.hops_tent"


def _create_demo_ai_task(token: str) -> str:
    """Create the deterministic offline Demo Advisor ai_task entity."""
    _http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "demo_ai_task"},
        token=token,
    )
    _wait_for_entities(token, ["ai_task.demo_advisor"])
    return "ai_task.demo_advisor"


def _demo_lights_on_time() -> str:
    """Return Flower Tent 1's fixed 12/12 lights-on time (DEMO_FIXED_NOW is 10:00 CET)."""
    return "06:00:00"


def _ws_command(token: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Send a single authenticated WebSocket command to the local demo HA instance."""
    import aiohttp

    async def _run() -> dict[str, Any]:
        ws_url = BASE_URL.replace("http://", "ws://") + "/api/websocket"
        async with aiohttp.ClientSession() as session, session.ws_connect(ws_url) as ws:
            hello = await ws.receive_json()
            if hello.get("type") != "auth_required":
                raise RuntimeError(f"Unexpected WS hello: {hello}")
            await ws.send_json({"type": "auth", "access_token": token})
            auth_res = await ws.receive_json()
            if auth_res.get("type") != "auth_ok":
                raise RuntimeError(f"WS auth failed: {auth_res}")
            await ws.send_json({"id": 1, **payload})
            res: dict[str, Any] = await ws.receive_json()
            if not res.get("success"):
                raise RuntimeError(f"WS command failed: {res}")
            return res

    return asyncio.run(_run())


def _seed_snapshot_files(now_utc: datetime, camera_entity_id: str) -> list[dict[str, Any]]:
    """Create 4 progressive indoor growbox snapshot JPEGs for the Camera Strip & Compare view."""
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

    records: list[dict[str, Any]] = []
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
            "captured_at": captured_at.isoformat(),
            "file_path": rel_path,
            "run_day": run_day,
            "phase": phase,
            "phase_day": phase_day,
            "slot_key": f"{captured_at.date().isoformat()}:solar_noon",
            "canopy_temp_c": temp_c,
            "canopy_rh_pct": rh_pct,
            "leaf_vpd_kpa": vpd_kpa,
            "camera_id": camera_entity_id,
            "camera_label": "Canopy Cam",
        }
        if note:
            rec["note"] = note
        if starred:
            rec["starred"] = True
        records.append(rec)
    return records


def _seed_multi_phase_run_history(token: str, entry_id: str, camera_entity_id: str) -> None:
    """Seed a cohesive 95-day (Flower Day 59) v1.1 run history, energy, telemetry & snapshots."""
    steady_stability = 95.0
    try:
        stab_state = _http_json(
            "GET",
            "/api/states/sensor.flower_tent_1_stability_score",
            token=token,
        )
        instant = stab_state.get("attributes", {}).get("instant_score")
        if isinstance(instant, int | float):
            steady_stability = round(float(instant), 2)
    except RuntimeError:
        pass

    # Disable the entry first so HA unloads & flushes cleanly before we patch v1.1 storage on disk.
    _ws_command(
        token,
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": "user"},
    )
    store_path = DEMO_CONFIG_DIR / ".storage" / f"kraut_control.{entry_id}"
    deadline = time.monotonic() + 10.0
    while not store_path.exists() and time.monotonic() < deadline:
        time.sleep(0.2)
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
    flower_started: datetime | None = None
    phase_started = run_started
    for idx, (phase, days, phase_kwh) in enumerate(phase_segments):
        if phase == "stretch" and flower_started is None:
            flower_started = cursor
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
    data["current_run_snapshots"] = _seed_snapshot_files(now_utc, camera_entity_id)

    # Canonical v1.1 PersistentCounters schema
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

    # Re-enable so HA loads the patched v1.1 state cleanly into memory.
    _ws_command(
        token,
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None},
    )


def _seed_drying_tent_state(token: str, entry_id: str) -> None:
    """Seed realistic 60/60 drying equilibrium progress into Drying Tent 60/60's v1.1 store."""
    _ws_command(
        token,
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": "user"},
    )
    store_path = DEMO_CONFIG_DIR / ".storage" / f"kraut_control.{entry_id}"
    deadline = time.monotonic() + 10.0
    while not store_path.exists() and time.monotonic() < deadline:
        time.sleep(0.2)
    raw = json.loads(store_path.read_text(encoding="utf-8"))
    counters = raw["data"].setdefault("counters", {})
    counters["drying_equilibrium_hours"] = 14.5
    counters["stability_score_ema"] = 96.4
    counters["run_stability_sum_hours"] = 9254.4
    counters["run_stability_hours"] = 96.0
    store_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")

    _ws_command(
        token,
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None},
    )


def _create_growbox_entries(token: str, *, camera_entity_id: str) -> tuple[str, str]:
    """Create 2 Growbox entries + Lung Room + Irrigation + Curing subentries via REST flow API."""
    # Tent 1: Flower Tent 1 (late_flower, day 10, dual canopy/lower probes + full actuators)
    flow1 = _http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
        token=token,
    )
    flow1 = _http_json(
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
        token=token,
    )
    flow1 = _http_json(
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
        token=token,
    )
    res1 = _http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow1['flow_id']}",
        {
            "humidifier": "switch.humidifier",
            "dehumidifier": "switch.dehumidifier",
            "operating_mode": "autopilot",
        },
        token=token,
    )
    entry1_id = str(res1["result"]["entry_id"])

    # Enrich Tent 1 via OptionsFlow -> auxiliary_sensors (leaf temp, PPFD, CO2, power, door, leak)
    opt1 = _http_json(
        "POST",
        "/api/config/config_entries/options/flow",
        {"handler": entry1_id},
        token=token,
    )
    opt1 = _http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1['flow_id']}",
        {"next_step_id": "auxiliary_sensors"},
        token=token,
    )
    _http_json(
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
        token=token,
    )

    # Enrich Tent 1 via OptionsFlow -> camera with friendly "Canopy Cam" label
    opt1_cam = _http_json(
        "POST",
        "/api/config/config_entries/options/flow",
        {"handler": entry1_id},
        token=token,
    )
    opt1_cam = _http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1_cam['flow_id']}",
        {"next_step_id": "camera"},
        token=token,
    )
    _http_json(
        "POST",
        f"/api/config/config_entries/options/flow/{opt1_cam['flow_id']}",
        {
            "tent_camera": camera_entity_id,
            "tent_camera_label": "Canopy Cam",
        },
        token=token,
    )

    # Subentry 1: Lung Room
    sub_lr = _http_json(
        "POST",
        "/api/config/config_entries/subentries/flow",
        {"handler": [entry1_id, "lung_room"]},
        token=token,
    )
    _http_json(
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
        token=token,
    )

    # Subentry 2: Irrigation Zone (recommended 12s Coco pulse -> zero synthetic deviation warning)
    sub_irr = _http_json(
        "POST",
        "/api/config/config_entries/subentries/flow",
        {"handler": [entry1_id, "irrigation_zone"]},
        token=token,
    )
    _http_json(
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
        token=token,
    )

    # Tent 2: Drying Tent 60/60 (drying phase, day 4) -> enables Multi-Tent Overview
    flow2 = _http_json(
        "POST",
        "/api/config/config_entries/flow",
        {"handler": "kraut_control"},
        token=token,
    )
    flow2 = _http_json(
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
        token=token,
    )
    flow2 = _http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow2['flow_id']}",
        {
            "lights_on_time": "06:00:00",
            "exhaust_fan": "fan.tent_2_exhaust_fan",
            "carbon_filter_installed": True,
        },
        token=token,
    )
    res2 = _http_json(
        "POST",
        f"/api/config/config_entries/flow/{flow2['flow_id']}",
        {
            "operating_mode": "autopilot",
        },
        token=token,
    )
    entry2_id = str(res2["result"]["entry_id"])

    # Curing Jars on Drying Tent 60/60 (1 optimal in 58-62%, 1 needing burp at 65.2%)
    for jar_name, hum_eid, temp_eid in (
        ("Jar #1 · Main Colas", "sensor.jar_1_humidity", "sensor.jar_1_temperature"),
        ("Jar #2 · Lower Buds", "sensor.jar_2_humidity", "sensor.jar_2_temperature"),
    ):
        sub_jar = _http_json(
            "POST",
            "/api/config/config_entries/subentries/flow",
            {"handler": [entry2_id, "curing_container"]},
            token=token,
        )
        _http_json(
            "POST",
            f"/api/config/config_entries/subentries/flow/{sub_jar['flow_id']}",
            {
                "container_name": jar_name,
                "container_humidity_sensor": hum_eid,
                "container_temp_sensor": temp_eid,
                "burp_alert_rh_pct": 64.0,
            },
            token=token,
        )

    return entry1_id, entry2_id


def _post_template(token: str, template: str) -> str:
    url = f"{BASE_URL}/api/template"
    data = json.dumps({"template": template}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return str(resp.read().decode("utf-8")).strip()


def _create_demo_automations(token: str) -> None:
    """Create sample KrautControl automations so device 'Related' panels are populated."""
    growbox_device_id = _post_template(token, "{{ device_id('sensor.flower_tent_1_leaf_vpd') }}")
    irrigation_device_id = _post_template(
        token, "{{ device_id('sensor.coco_drip_zone_irrigation_status') }}"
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
        _http_json(
            "POST",
            f"/api/config/automation/config/{auto_id}",
            payload,
            token=token,
        )


def _inject_auth(page: Page, tokens: dict[str, Any], *, dark: bool = False) -> None:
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
    page.add_init_script(
        f"""
        localStorage.setItem('hassTokens', {json.dumps(hass_tokens)});
        localStorage.setItem('selectedTheme', {json.dumps(selected_theme)});
        localStorage.setItem('dockedSidebar', '"always_hidden"');
        """
    )


def _dismiss_http_confirm_if_present(page: Page) -> None:
    confirm_btn = page.get_by_role("button", name="Confirm")
    try:
        confirm_btn.wait_for(timeout=3000)
        confirm_btn.click()
        page.wait_for_timeout(500)
    except Exception:  # noqa: BLE001
        pass


def _settle_ui(page: Page, extra_ms: int = 1200) -> None:
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(extra_ms)


def _measure_content_bottom(
    page: Page,
    *,
    scope_tags: tuple[str, ...],
    leaf_selectors: tuple[str, ...],
) -> float:
    """Measure the exact rendered bottom pixel across open Shadow DOM roots inside ``scope_tags``."""
    result: float = page.evaluate(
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


def _capture_fitted(
    page: Page,
    output_path: Path,
    *,
    width: int = WIDTH_WIDE,
    scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
    leaf_selectors: tuple[str, ...] = ("ha-card", "hui-card", "hui-grid-section"),
    pad_bottom: int = FIT_PAD_BOTTOM,
    min_height: int = 440,
    max_height: int = MEASURE_HEIGHT,
) -> None:
    """Measure true content height without clipping, resize viewport cleanly, and screenshot."""
    # Expand viewport first so HA's internal scroll containers lay out every card completely.
    page.set_viewport_size({"width": width, "height": max_height})
    page.wait_for_timeout(350)
    bottom = _measure_content_bottom(page, scope_tags=scope_tags, leaf_selectors=leaf_selectors)
    target_h = max(min_height, min(max_height, math.ceil(bottom) + pad_bottom))

    page.set_viewport_size({"width": width, "height": target_h})
    page.wait_for_timeout(300)
    # Re-measure once in case responsive charts/grids shifted slightly after resize.
    bottom2 = _measure_content_bottom(page, scope_tags=scope_tags, leaf_selectors=leaf_selectors)
    if bottom2 > target_h - 10 and target_h < max_height:
        target_h = min(max_height, math.ceil(bottom2) + pad_bottom)
        page.set_viewport_size({"width": width, "height": target_h})
        page.wait_for_timeout(200)

    page.screenshot(path=str(output_path))


def _capture_card_crop(
    page: Page,
    card_selector: str,
    output_path: Path,
    *,
    width: int = WIDTH_CARD,
    include_section: bool = True,
    include_preceding_heading: bool = False,
    pad: int = 8,
) -> None:
    """Capture a single card, card+heading pair, or grid section cleanly across Shadow DOM."""
    page.set_viewport_size({"width": width, "height": MEASURE_HEIGHT})
    card = page.locator(card_selector).first
    card.wait_for(timeout=20000)
    page.wait_for_timeout(450)
    box: dict[str, float] = card.evaluate(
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
    page.screenshot(
        path=str(output_path),
        clip={
            "x": 0.0,
            "y": clip_y,
            "width": float(width),
            "height": clip_h,
        },
    )


def _capture_dialog_crop(page: Page, output_path: Path, *, width: int = WIDTH_DIALOG) -> None:
    """Crop tightly and symmetrically around an active Home Assistant dialog."""
    dialog_vh = 1400
    page.set_viewport_size({"width": width, "height": dialog_vh})
    page.wait_for_timeout(350)
    box: dict[str, float] | None = page.evaluate(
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
    if box is None:
        page.set_viewport_size({"width": width, "height": 760})
        page.wait_for_timeout(200)
        page.screenshot(path=str(output_path))
        return

    margin = 20.0
    clip_x = max(0.0, float(box["x"]) - margin)
    clip_y = max(0.0, float(box["y"]) - margin)
    clip_w = min(float(width) - clip_x, float(box["width"]) + margin * 2.0)
    clip_h = min(float(dialog_vh) - clip_y, float(box["height"]) + margin * 2.0)
    page.screenshot(
        path=str(output_path),
        clip={"x": clip_x, "y": clip_y, "width": clip_w, "height": clip_h},
    )


def _capture_theme(
    page: Page,
    *,
    mode: str,
    entry1_id: str,
    device_map: dict[str, str],
) -> dict[str, str]:
    """Capture the complete set of dashboard, Field Guide, Settings, and config screenshots."""
    # 1) Dashboard: Multi-Tent Overview
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/overview")
    page.locator("hui-view, hui-sections-view").first.wait_for(timeout=20000)
    _dismiss_http_confirm_if_present(page)
    _settle_ui(page, 1400)
    _capture_fitted(page, OUTPUT_DIR / f"dashboard-overview-{mode}.png")

    # 2) Dashboard: Flower Tent 1 Cockpit (balanced 3-column cockpit with Camera in Column 3)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/flower_tent_1")
    page.locator("hui-view, hui-sections-view").first.wait_for(timeout=20000)
    page.locator("kraut-control-camera-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    _capture_fitted(page, OUTPUT_DIR / f"dashboard-tent-{mode}.png")

    # 2a) Dashboard: Dedicated Camera Card (heading + Canopy Cam, 5-photo strip, Compare & Timelapse)
    _capture_card_crop(
        page,
        "kraut-control-camera-card",
        OUTPUT_DIR / f"dashboard-camera-{mode}.png",
        include_section=False,
        include_preceding_heading=True,
    )

    # 2b) Dashboard: Irrigation & Root-Zone Card (heading + irrigation card inside Column 2)
    _capture_card_crop(
        page,
        "kraut-control-irrigation-card",
        OUTPUT_DIR / f"dashboard-irrigation-{mode}.png",
        include_section=False,
        include_preceding_heading=True,
    )

    # 2c) Dashboard: Drying Tent 60/60 (3 balanced columns: Cockpit, Canopy, Drying & Curing)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/drying_tent_60_60")
    page.locator("kraut-control-curing-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    _capture_fitted(page, OUTPUT_DIR / f"dashboard-drying-{mode}.png")

    # 2d) Subview: Grow Journal & Timeline + complete Run & Maintenance (Harvest Readiness & Power)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/flower_tent_1-journal")
    page.locator("kraut-control-journal-card").first.wait_for(timeout=20000)
    page.locator("kraut-control-run-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    show_all_btn = page.locator('[data-show-all="true"]').first
    if show_all_btn.count() > 0:
        show_all_btn.click()
        _settle_ui(page, 700)
    _capture_fitted(page, OUTPUT_DIR / f"subview-journal-{mode}.png")

    # 2e) Subview: Regulated Devices (Canopy + Lower probes & P0-P4 priority badges)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/flower_tent_1-devices")
    page.locator("kraut-control-actuators-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    _capture_fitted(page, OUTPUT_DIR / f"subview-devices-{mode}.png")

    # 3) Dashboard: Dedicated Lung Room Tab (clean bottom framing)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/lung-rooms")
    page.locator("hui-view, hui-sections-view").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    _capture_fitted(page, OUTPUT_DIR / f"dashboard-lung-room-{mode}.png")

    # 3b) Dashboard: Searchable Admin Settings Hub (Flower Tent 1 · Climate & Leaf VPD)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/settings")
    page.locator("kraut-control-settings-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1200)
    scope_sel = page.locator("[data-scope-select]").first
    if scope_sel.count() > 0:
        scope_sel.select_option(entry1_id)
        page.wait_for_timeout(250)
    climate_tab = page.locator('[data-nav-tab="group:climate_vpd"]').first
    if climate_tab.count() > 0:
        climate_tab.click()
        page.wait_for_timeout(350)
    _capture_fitted(
        page,
        OUTPUT_DIR / f"dashboard-settings-{mode}.png",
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

    # 4-8) Interactive Field Guide Tabs (each auto-fitted to its exact tab content height)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/kraut-control/field-guide")
    page.locator("#tab-diagnostics").first.wait_for(timeout=20000)
    _settle_ui(page, 1200)
    for tab_id, shot_name in (
        ("tab-diagnostics", "field-guide-diagnostics"),
        ("tab-calculators", "field-guide-calculators"),
        ("tab-targets", "field-guide-targets"),
        ("tab-chapters", "field-guide-handbook"),
        ("tab-setup", "field-guide-setup"),
    ):
        page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
        page.locator(f"#{tab_id}").first.click()
        page.wait_for_timeout(500)
        _capture_fitted(
            page,
            OUTPUT_DIR / f"{shot_name}-{mode}.png",
            scope_tags=("kraut-control-field-guide-card",),
            leaf_selectors=("ha-card", ".fg-footer", ".fg-support"),
        )

    # 8b) AI Grow Check (Dedicated AI Tab + Prompt Chip + Synced Offline Demo Markdown Response)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.locator("#tab-ai_check").first.click()
    page.locator(".ai-workspace").first.wait_for(timeout=15000)
    page.locator('[data-ai-chip="climate"]').first.click()
    page.wait_for_timeout(200)
    page.locator("#btn-run-ai").first.click()
    page.locator(".ai-result-box .ai-md").first.wait_for(timeout=15000)
    page.wait_for_timeout(400)
    _capture_fitted(
        page,
        OUTPUT_DIR / f"field-guide-ai-check-{mode}.png",
        scope_tags=("kraut-control-field-guide-card",),
        leaf_selectors=("ha-card", ".fg-footer", ".fg-support"),
    )

    # 9) Integration overview page (both growboxes & all subentries fitted cleanly)
    page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
    page.goto(f"{BASE_URL}/config/integrations/integration/kraut_control")
    page.locator("ha-config-integration-page").first.wait_for(timeout=20000)
    try:
        page.get_by_text("Add Lung Room").first.wait_for(timeout=4000)
    except Exception:  # noqa: BLE001
        page.reload()
        page.locator("ha-config-integration-page").first.wait_for(timeout=20000)
        page.get_by_text("Add Lung Room").first.wait_for(timeout=15000)
    _settle_ui(page, 1200)
    _capture_fitted(
        page,
        OUTPUT_DIR / f"integration-overview-{mode}.png",
        scope_tags=("ha-config-integration-page",),
        leaf_selectors=("ha-card", "ha-expansion-panel", "ha-config-entry-row"),
    )

    # Area/Device registries are WebSocket-only, so resolve & assign them once on the first pass.
    if not device_map:
        device_map = page.evaluate(
            """async () => {
                const ha = document.querySelector('home-assistant');
                const areas = await ha.hass.callWS({ type: 'config/area_registry/list' });
                let growArea = areas.find(a => a.name === 'Grow Room');
                if (!growArea) {
                    growArea = await ha.hass.callWS({
                        type: 'config/area_registry/create',
                        name: 'Grow Room',
                        icon: 'mdi:sprout',
                    });
                }
                const devices = await ha.hass.callWS({ type: 'config/device_registry/list' });
                const out = {};
                for (const d of devices) {
                    if (d.name && d.id) {
                        out[d.name] = d.id;
                        if (['Flower Tent 1', 'Grow Room', 'Coco Drip Zone', 'Drying Tent 60/60'].includes(d.name)) {
                            await ha.hass.callWS({
                                type: 'config/device_registry/update',
                                device_id: d.id,
                                area_id: growArea.area_id,
                            });
                        }
                    }
                }
                return out;
            }"""
        )

    # 10-11) Device pages (Growbox & Irrigation Zone — auto-fitted without bottom card cutoffs)
    for dev_name, prefix, max_h in (
        ("Flower Tent 1", "device-growbox", MEASURE_HEIGHT),
        ("Coco Drip Zone", "device-irrigation-zone", 1800),
    ):
        dev_id = device_map.get(dev_name)
        if dev_id:
            page.set_viewport_size({"width": WIDTH_WIDE, "height": MEASURE_HEIGHT})
            page.goto(f"{BASE_URL}/config/devices/device/{dev_id}")
            page.locator("ha-config-device-page").first.wait_for(timeout=20000)
            _settle_ui(page, 1500)
            _capture_fitted(
                page,
                OUTPUT_DIR / f"{prefix}-{mode}.png",
                scope_tags=("ha-config-device-page",),
                leaf_selectors=("ha-card", "ha-device-entities-card"),
                max_height=max_h,
            )

    # 12) Setup Wizard Step 1 (tightly cropped dialog with realistic example name pre-filled)
    page.set_viewport_size({"width": WIDTH_DIALOG, "height": 1200})
    page.goto(f"{BASE_URL}/config/integrations/integration/kraut_control")
    page.locator("ha-config-integration-page").first.wait_for(timeout=20000)
    _settle_ui(page, 1000)
    add_btn = (
        page.get_by_role("button", name="Add service")
        .or_(page.get_by_role("button", name="Add device"))
        .or_(page.get_by_role("button", name="Add entry"))
        .or_(page.get_by_role("button", name="Add hub"))
    )
    add_btn.first.click()
    page.get_by_text("Tent temperature sensor").first.wait_for(timeout=15000)
    _settle_ui(page, 800)
    name_input = page.locator('input[name="name"]').first
    try:
        if name_input.is_visible(timeout=2000):
            name_input.fill("Flower Tent 2")
            page.wait_for_timeout(200)
    except Exception:  # noqa: BLE001
        pass
    _capture_dialog_crop(page, OUTPUT_DIR / f"setup-step1-{mode}.png")

    return device_map


def _optimize_png(path: Path) -> tuple[int, int]:
    """Optimize a PNG losslessly without ever reducing bit depth or color space."""
    before = path.stat().st_size

    oxipng = shutil.which("oxipng")
    if oxipng:
        subprocess.run(
            [oxipng, "-o", "4", "--strip", "safe", "--nb", "--nc", "--quiet", str(path)],
            check=False,
            capture_output=True,
        )
        return before, path.stat().st_size

    optipng = shutil.which("optipng")
    if optipng:
        subprocess.run(
            [optipng, "-o2", "-nb", "-nc", "-quiet", str(path)],
            check=False,
            capture_output=True,
        )
        return before, path.stat().st_size

    current_size = path.stat().st_size
    with Image.open(path) as img:
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True, compress_level=9)
        data = buf.getvalue()
    if len(data) < current_size:
        path.write_bytes(data)

    return before, path.stat().st_size


def _audit_screenshot_framing(directory: Path = OUTPUT_DIR) -> None:
    """Report dimensions and warn if any screenshot has excessive empty bottom margin."""
    targets = sorted(p for p in directory.glob("*-dark.png"))
    if not targets:
        return
    print("Screenshot framing audit (dark mode):")
    for png in targets:
        with Image.open(png) as img:
            rgb = img.convert("RGB")
            w, h = rgb.size
            bg = rgb.getpixel((w - 1, h - 1))
            empty_bottom = 0
            for y in range(h - 1, -1, -1):
                row_matches = all(rgb.getpixel((x, y)) == bg for x in range(0, w, max(1, w // 40)))
                if row_matches:
                    empty_bottom += 1
                else:
                    break
            flag = " [WARN: >80px blank bottom]" if empty_bottom > 80 else ""
            print(f"  {png.name:<38} {w:4d}x{h:<4d} (bottom margin ~{empty_bottom:3d}px){flag}")


def _optimize_screenshots(directory: Path = OUTPUT_DIR) -> None:
    """Losslessly optimize all generated light/dark PNG screenshots in ``directory``."""
    targets = sorted(
        p for p in directory.glob("*.png") if p.name.endswith(("-light.png", "-dark.png"))
    )
    if not targets:
        return
    total_before = 0
    total_after = 0
    for png in targets:
        b, a = _optimize_png(png)
        total_before += b
        total_after += a
    saved_pct = (100.0 * (total_before - total_after) / total_before) if total_before else 0.0
    print(
        f"Optimized {len(targets)} PNGs (lossless truecolor): "
        f"{total_before / 1024:.0f} KB -> {total_after / 1024:.0f} KB (-{saved_pct:.0f}%)"
    )


def _capture_all(tokens: dict[str, Any], *, entry1_id: str) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        device_map: dict[str, str] = {}

        for mode, dark in (("light", False), ("dark", True)):
            print(f"Capturing {mode} mode screenshots...")
            ctx = browser.new_context(
                viewport={"width": WIDTH_WIDE, "height": MEASURE_HEIGHT},
                device_scale_factor=1,
                color_scheme="dark" if dark else "light",
                timezone_id=DEMO_TIMEZONE,
                locale="en-US",
            )
            page = ctx.new_page()
            # Pin Date.now() / new Date() in Chromium without freezing timers or WS heartbeats.
            page.clock.set_fixed_time(DEMO_FIXED_NOW)
            _inject_auth(page, tokens, dark=dark)
            device_map = _capture_theme(
                page,
                mode=mode,
                entry1_id=entry1_id,
                device_map=device_map,
            )
            ctx.close()

        browser.close()

    _optimize_screenshots(OUTPUT_DIR)
    _audit_screenshot_framing(OUTPUT_DIR)


def _seed_demo_journal_and_metadata(token: str) -> None:
    """Seed run metadata (incl. harvest target) and structured Grow Journal entries."""
    _http_json(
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
        token=token,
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
            "category": entry_spec["category"],
            "text": entry_spec["text"],
        }
        if "offset" in entry_spec:
            payload["timestamp"] = (now_utc - entry_spec["offset"]).isoformat()
        if entry_spec.get("attach_snapshot"):
            payload["attach_snapshot"] = True
        for pct_key in ("trichome_clear_pct", "trichome_cloudy_pct", "trichome_amber_pct"):
            if pct_key in entry_spec:
                payload[pct_key] = entry_spec[pct_key]
        _http_json(
            "POST",
            "/api/services/kraut_control/add_journal_entry",
            payload,
            token=token,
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


def main() -> int:
    if "--optimize-only" in sys.argv[1:]:
        _optimize_screenshots(OUTPUT_DIR)
        _audit_screenshot_framing(OUTPUT_DIR)
        return 0

    if len(sys.argv) >= 4 and sys.argv[1] == "--run-demo-hass":
        return _run_demo_hass(sys.argv[2], sys.argv[3])

    hass_bin = Path(sys.executable).parent / "hass"
    if not hass_bin.exists():
        print(f"ERROR: hass binary not found at {hass_bin}", file=sys.stderr)
        return 1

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
        print("Starting local Home Assistant demo instance...")
        _wait_for_ha(timeout_s=90.0)
        print("Completing onboarding...")
        tokens = _complete_onboarding()
        token = tokens["access_token"]
        print("Waiting for mock entities...")
        _wait_for_entities(
            token,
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
        camera_entity_id = _create_demo_camera(token)
        _create_demo_ai_task(token)
        print("Configuring KrautControl demo entries & subentries...")
        entry1_id, entry2_id = _create_growbox_entries(token, camera_entity_id=camera_entity_id)
        _wait_for_populated_states(
            token,
            [
                "sensor.flower_tent_1_leaf_vpd",
                "sensor.coco_drip_zone_irrigation_status",
                "sensor.drying_tent_60_60_canopy_temperature",
                "sensor.drying_tent_60_60_leaf_vpd",
            ],
        )
        print("Seeding multi-phase 95-day (Flower Day 59) v1.1 run history for Flower Tent 1...")
        _seed_multi_phase_run_history(token, entry1_id, camera_entity_id)
        print("Seeding 60/60 equilibrium progress for Drying Tent 60/60...")
        _seed_drying_tent_state(token, entry2_id)
        _wait_for_populated_states(
            token,
            [
                "sensor.flower_tent_1_leaf_vpd",
                "sensor.coco_drip_zone_irrigation_status",
                "sensor.drying_tent_60_60_leaf_vpd",
            ],
        )
        print("Creating demo KrautControl automations...")
        _create_demo_automations(token)
        # Press tending buttons once so button tiles show real timestamps instead of HA's
        # default "Unknown" state, restore the simulated dimmer to 100%, and THEN resume
        # autopilot so manual-hold detection clears cleanly and Light/Dark both show Optimal.
        for btn in (
            "button.flower_tent_1_maintenance_pause_30_min",
            "button.flower_tent_1_inspection_light_10_min",
        ):
            try:
                _http_json(
                    "POST",
                    "/api/services/button/press",
                    {"entity_id": btn},
                    token=token,
                )
            except RuntimeError:
                if "inspection_light" not in btn:
                    raise
        _http_json(
            "POST",
            "/api/services/input_number/set_value",
            {"entity_id": "input_number.tent_1_light_pct_sim", "value": 100},
            token=token,
        )
        light_deadline = time.monotonic() + 15.0
        while time.monotonic() < light_deadline:
            lst = _http_json("GET", "/api/states/light.grow_light", token=token)
            if int(lst.get("attributes", {}).get("brightness") or 0) >= 250:
                break
            time.sleep(0.3)
        _http_json(
            "POST",
            "/api/services/button/press",
            {"entity_id": "button.flower_tent_1_resume_autopilot"},
            token=token,
        )
        # Run one bounded 12s irrigation pulse and bump simulated VWC mid-pulse (41.5 -> 46.5%)
        # to satisfy the ΔVWC watchdog and show realistic Activity & daily runtime.
        _http_json(
            "POST",
            "/api/services/button/press",
            {"entity_id": "button.coco_drip_zone_water_now_bounded_pulse"},
            token=token,
        )
        time.sleep(3.5)
        _http_json(
            "POST",
            "/api/services/input_number/set_value",
            {"entity_id": "input_number.tent_1_soil_vwc_sim", "value": 46.5},
            token=token,
        )
        irr_deadline = time.monotonic() + 25.0
        while time.monotonic() < irr_deadline:
            st = _http_json(
                "GET",
                "/api/states/sensor.coco_drip_zone_irrigation_status",
                token=token,
            )
            if st.get("state") == "idle":
                break
            time.sleep(0.5)
        _wait_for_populated_states(
            token,
            [
                "sensor.flower_tent_1_leaf_vpd",
                "sensor.drying_tent_60_60_canopy_temperature",
                "sensor.drying_tent_60_60_leaf_vpd",
            ],
        )
        # Let Recorder flush live entity rows to SQLite before seeding 24h history against them.
        time.sleep(2.0)
        print("Seeding 24h Recorder history for sparkline graphs...")
        _seed_recorder_history()
        # Seed rich run metadata (incl. harvest target day 63) + staggered Grow Journal entries.
        _seed_demo_journal_and_metadata(token)
        print("Capturing screenshots with Playwright...")
        _capture_all(tokens, entry1_id=entry1_id)
        print(f"Done! Screenshots saved to {OUTPUT_DIR}")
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
