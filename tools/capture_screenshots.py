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

VIEWPORT_MAIN = {"width": 1200, "height": 760}
VIEWPORT_OVERVIEW = {"width": 1200, "height": 620}
VIEWPORT_JOURNAL = {"width": 1200, "height": 1420}
VIEWPORT_IRRIGATION = {"width": 560, "height": 640}
VIEWPORT_GUIDE = {"width": 1200, "height": 1040}
VIEWPORT_DIALOG = {"width": 1000, "height": 720}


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


def _prepare_demo_dir() -> None:
    """Reset runtime state so every screenshot run is deterministic."""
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
    ):
        target = DEMO_CONFIG_DIR / name
        if target.exists():
            # rmtree skips plain files (e.g. .HA_VERSION, .ha_run.lock), so fall back to unlink.
            shutil.rmtree(target, ignore_errors=True)
            if target.exists():
                target.unlink()
    for pattern in ("home-assistant_v2.db*", "home-assistant.log*"):
        for f in DEMO_CONFIG_DIR.glob(pattern):
            f.unlink(missing_ok=True)
    (DEMO_CONFIG_DIR / "automations.yaml").write_text("[]\n", encoding="utf-8")

    cc_dir = DEMO_CONFIG_DIR / "custom_components"
    cc_dir.mkdir(exist_ok=True)
    link_path = cc_dir / "kraut_control"
    if link_path.is_symlink() or link_path.exists():
        if link_path.is_symlink():
            link_path.unlink()
        else:
            shutil.rmtree(link_path)
    link_path.symlink_to(REPO_ROOT / "custom_components" / "kraut_control")
    _write_demo_ai_task_component(cc_dir / "demo_ai_task")


def _write_demo_ai_task_component(target_dir: Path) -> None:
    """Create a deterministic offline mock ai_task integration for screenshots."""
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
        '"""Offline mock AITaskEntity returning structured Markdown for screenshots."""\n\n'
        "from __future__ import annotations\n\n"
        "from typing import Any\n\n"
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
        "_DEMO_RESPONSE = '''### Climate & Night-RH Assessment\n\n"
        "- **Canopy climate on target:** **25.4 °C** air, **24.1 °C** leaf (IR sensor), "
        "**54.0% RH**, and **1.25 kPa Leaf VPD** sit cleanly inside your Late Flower targets "
        "(**20–26 °C**, **40–50% RH** / **55% max**, **1.2–1.6 kPa VPD**).\n"
        "- **Dew-point margin is safe:** Leaf dew-point spread stays well above the **2.5 °C** "
        "Botrytis threshold, and your **Grow Room** intake (**20.8 °C / 46.5% RH**) is drier "
        "in absolute humidity (`ΔAH > 0`), so passive exhaust drying remains effective.\n"
        "- **Watch lights-off RH:** At **54% RH** near late-flower upper bounds, keep the "
        "15-minute **Pre-Dark Purge** enabled so night-time RH stays below **55%**.\n\n"
        "### Telemetry Snapshot\n\n"
        "| Metric | Live | Late Flower Target | Status |\n"
        "| --- | --- | --- | --- |\n"
        "| Leaf VPD | **1.25 kPa** | 1.20–1.60 kPa | Optimal |\n"
        "| Canopy RH | **54.0%** | 40–50% (max 55%) | Borderline high |\n"
        "| Canopy PPFD | **780 µmol/m²/s** | 700–900 µmol/m²/s | Optimal |\n"
        "| Coco Drip VWC | **46.5%** | 40–55% | Optimal |\n\n"
        "### Practical Next Checks\n\n"
        "1. Verify **runoff EC & pH** before lowering late-flower feed strength.\n"
        "2. Inspect dense top colas with a **30× loupe** for trichome maturity and hidden moisture.\n"
        "3. Confirm **Grow Room** window stays closed during humid nights to keep intake air dry.\n"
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


def _seed_recorder_history() -> None:
    """Insert 24h of realistic 30-min telemetry into Recorder SQLite for crisp sparklines."""
    db_path = DEMO_CONFIG_DIR / "home-assistant_v2.db"
    if not db_path.exists():
        return

    now_ts = DEMO_FIXED_NOW_UTC.timestamp()
    steps = 49
    step_s = 1800  # 30 minutes across 48 intervals -> full 24h window

    # All curves use frac = i / (steps - 1) and converge naturally to the live values in
    # demo_config/configuration.yaml at frac == 1.0 (zero end-of-graph spike or flat tail).
    # Flower Tent 1 is always captured during daytime, so cosine peaks (+1) sit at the edges
    # (lights-on) and troughs (-1) sit mid-chart (inside the shaded dark period).
    def _temp_curve(i: int) -> float:
        # Realistic day/night cycle ending smoothly at 25.4 °C
        rem = 1.0 - i / (steps - 1)
        diurnal = math.cos(rem * 2.0 * math.pi)
        ripple = -0.15 * math.sin(rem * 10.0 * math.pi)
        return round(23.4 + 2.0 * diurnal + ripple, 2)

    def _rh_curve(i: int) -> float:
        # Inverse to temperature, ending smoothly at 54.0 %
        rem = 1.0 - i / (steps - 1)
        diurnal = -math.cos(rem * 2.0 * math.pi)
        ripple = 0.5 * math.sin(rem * 8.0 * math.pi)
        return round(56.4 + 2.4 * diurnal + ripple, 1)

    def _vpd_curve(i: int) -> float:
        # Leaf VPD ~0.95 kPa during lights-off -> ~1.25 kPa during lights-on
        rem = 1.0 - i / (steps - 1)
        diurnal = math.cos(rem * 2.0 * math.pi)
        ripple = -0.02 * math.sin(rem * 12.0 * math.pi)
        return round(1.10 + 0.15 * diurnal + ripple, 2)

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

    curves: dict[str, Any] = {
        "sensor.flower_tent_1_canopy_temperature": _temp_curve,
        "sensor.flower_tent_1_canopy_humidity": _rh_curve,
        "sensor.flower_tent_1_leaf_vpd": _vpd_curve,
        "sensor.drying_tent_60_60_canopy_temperature": _dry_temp_curve,
        "sensor.drying_tent_60_60_canopy_humidity": _dry_rh_curve,
        "sensor.drying_tent_60_60_leaf_vpd": _dry_vpd_curve,
        "sensor.lung_room_temperature": _room_temp_curve,
        "sensor.lung_room_humidity": _room_rh_curve,
    }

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


def _seed_multi_phase_run_history(token: str, entry_id: str) -> None:
    """Seed a realistic 6-phase, 85-day run history into Flower Tent 1's store and reload."""
    # Read the steady-state instant stability score before disabling so the seeded EMA stays
    # invariant across 30s ticks instead of drifting between Light and Dark captures.
    steady_stability = 69.8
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

    # Disable the entry first so HA unloads & flushes cleanly before we patch storage on disk.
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

    now_utc = DEMO_FIXED_NOW_UTC
    phase_segments: tuple[tuple[str, int], ...] = (
        ("seedling", 10),
        ("early_veg", 14),
        ("late_veg", 12),
        ("stretch", 14),
        ("early_flower", 21),
        ("late_flower", 14),
    )
    # 1-based ongoing day: 13 full days elapsed + 1 = Day 14 in late_flower (85d total, 49d flower).
    completed_days = sum(days for _, days in phase_segments[:-1])
    ongoing_elapsed = phase_segments[-1][1] - 1
    run_started = now_utc - timedelta(days=completed_days + ongoing_elapsed)

    cursor = run_started
    history: list[dict[str, Any]] = []
    flower_started: datetime | None = None
    phase_started = run_started
    for idx, (phase, days) in enumerate(phase_segments):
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
    data["run_started_at"] = run_started.isoformat()
    data["phase_started_at"] = phase_started.isoformat()
    data["flower_started_at"] = (flower_started or phase_started).isoformat()
    data["completed_flower_days"] = 0
    data["current_run_phase_history"] = history
    data["energy_kwh_current_run"] = 184.6
    data["lifetime_energy_kwh"] = 612.4
    data["carbon_filter_wear_hours"] = 1240.0
    data["accumulated_dli_mol_m2_d"] = 21.4
    # Pin EMA to steady-state instant_score so 30s ticks do not drift between screenshots.
    data["stability_score_ema"] = steady_stability
    # run_stability_sum_hours stores sum(score_pct * hours), so 181356 / 2040 = 88.9% run avg.
    data["run_stability_sum_hours"] = 181356.0
    data["run_stability_hours"] = 2040.0
    store_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")

    # Re-enable so HA loads the patched multi-phase run cleanly into memory.
    _ws_command(
        token,
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None},
    )


def _seed_drying_tent_state(token: str, entry_id: str) -> None:
    """Seed realistic 60/60 drying equilibrium progress into Drying Tent 60/60's store."""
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
    data["drying_equilibrium_hours"] = 14.5
    data["run_stability_sum_hours"] = 9043.2
    data["run_stability_hours"] = 96.0
    store_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")

    _ws_command(
        token,
        {"type": "config_entries/disable", "entry_id": entry_id, "disabled_by": None},
    )


def _create_growbox_entries(token: str, *, camera_entity_id: str) -> tuple[str, str]:
    """Create 2 Growbox entries + Lung Room + Irrigation subentries via REST flow API."""
    # Tent 1: Flower Tent 1 (late_flower, day 35, full actuators + sensors)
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
            "temp_sensors": ["sensor.tent_1_temperature"],
            "humidity_sensors": ["sensor.tent_1_humidity"],
            "genetics_type": "photoperiod",
            "initial_phase": "late_flower",
            "phase_day": 35,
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
    entry1_id = res1["result"]["entry_id"]

    # Enrich Tent 1 via OptionsFlow -> auxiliary_sensors (leaf temp, PPFD, power, door, leak)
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
            "tent_door_sensor": "binary_sensor.tent_1_door",
            "leak_sensor": "binary_sensor.tent_1_leak",
            "ai_task_entity": "ai_task.demo_advisor",
            "power_and_lux": {
                "power_sensor": "sensor.tent_1_power",
            },
        },
        token=token,
    )

    # Enrich Tent 1 via OptionsFlow -> camera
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

    # Subentry 2: Irrigation Zone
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
                "pulse_seconds": 6,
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
    entry2_id = res2["result"]["entry_id"]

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


def _capture_theme(
    page: Page,
    *,
    mode: str,
    device_map: dict[str, str],
) -> dict[str, str]:
    """Capture the complete set of dashboard, Field Guide, and config screenshots for one theme."""
    # 1) Dashboard: Multi-Tent Overview
    page.set_viewport_size(VIEWPORT_OVERVIEW)
    page.goto(f"{BASE_URL}/kraut-control/overview")
    page.locator("hui-view, hui-sections-view").first.wait_for(timeout=20000)
    _dismiss_http_confirm_if_present(page)
    _settle_ui(page, 1400)
    page.screenshot(path=str(OUTPUT_DIR / f"dashboard-overview-{mode}.png"))

    # 2) Dashboard: Flower Tent 1 Cockpit (clean 1-screen tab with Climate Chart & Light Cycle)
    page.set_viewport_size(VIEWPORT_MAIN)
    page.goto(f"{BASE_URL}/kraut-control/flower_tent_1")
    page.locator("hui-view, hui-sections-view").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    page.screenshot(path=str(OUTPUT_DIR / f"dashboard-tent-{mode}.png"))

    # 2a) Dashboard: Irrigation & Root-Zone Card (cleanly framed single-column section crop)
    page.set_viewport_size(VIEWPORT_IRRIGATION)
    irr_card = page.locator("kraut-control-irrigation-card").first
    irr_card.wait_for(timeout=20000)
    irr_card.evaluate(
        """(el) => {
            const section = el.closest('hui-grid-section') || el;
            section.scrollIntoView({ behavior: 'instant', block: 'center' });
        }"""
    )
    page.wait_for_timeout(450)
    irr_box = irr_card.evaluate(
        """(el) => {
            const section = el.closest('hui-grid-section') || el;
            const r = section.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
        }"""
    )
    clip_y = max(0.0, float(irr_box["y"]) - 64.0)
    clip_h = min(float(VIEWPORT_IRRIGATION["height"]) - clip_y, float(irr_box["height"]) + 88.0)
    page.screenshot(
        path=str(OUTPUT_DIR / f"dashboard-irrigation-{mode}.png"),
        clip={
            "x": 0.0,
            "y": clip_y,
            "width": float(VIEWPORT_IRRIGATION["width"]),
            "height": clip_h,
        },
    )

    # 2b) Dashboard: Drying Tent 60/60 (Drying & Curing Card with 60/60 equilibrium & curing jars)
    page.set_viewport_size(VIEWPORT_MAIN)
    page.goto(f"{BASE_URL}/kraut-control/drying_tent_60_60")
    page.locator("kraut-control-curing-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    page.screenshot(path=str(OUTPUT_DIR / f"dashboard-drying-{mode}.png"))

    # 2c) Subview: Grow Journal & Interactive Timeline (plus complete Run & Maintenance sidebar)
    page.set_viewport_size(VIEWPORT_JOURNAL)
    page.goto(f"{BASE_URL}/kraut-control/flower_tent_1-journal")
    page.locator("kraut-control-journal-card").first.wait_for(timeout=20000)
    page.locator("kraut-control-run-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    page.screenshot(path=str(OUTPUT_DIR / f"subview-journal-{mode}.png"))

    # 2d) Subview: Regulated Devices & Fine Offsets
    page.set_viewport_size(VIEWPORT_MAIN)
    page.goto(f"{BASE_URL}/kraut-control/flower_tent_1-devices")
    page.locator("kraut-control-actuators-card").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    page.screenshot(path=str(OUTPUT_DIR / f"subview-devices-{mode}.png"))

    # 3) Dashboard: Dedicated Lung Room Tab
    page.goto(f"{BASE_URL}/kraut-control/lung-rooms")
    page.locator("hui-view, hui-sections-view").first.wait_for(timeout=20000)
    _settle_ui(page, 1400)
    page.screenshot(path=str(OUTPUT_DIR / f"dashboard-lung-room-{mode}.png"))

    # 4-8) Interactive Field Guide Tabs (with SVG charts, AI tab & Setup Advisor)
    page.set_viewport_size(VIEWPORT_GUIDE)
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
        page.locator(f"#{tab_id}").first.click()
        page.wait_for_timeout(500)
        page.screenshot(path=str(OUTPUT_DIR / f"{shot_name}-{mode}.png"))

    # 8b) AI Grow Check 2.0 (Dedicated AI Tab + Prompt Chip + Offline Demo AI Markdown Response)
    page.locator("#tab-ai_check").first.click()
    page.locator(".ai-workspace").first.wait_for(timeout=15000)
    page.locator('[data-ai-chip="climate"]').first.click()
    page.wait_for_timeout(200)
    page.locator("#btn-run-ai").first.click()
    page.locator(".ai-result-box .ai-md").first.wait_for(timeout=15000)
    page.wait_for_timeout(400)
    page.screenshot(path=str(OUTPUT_DIR / f"field-guide-ai-check-{mode}.png"))

    # 9) Integration overview page (entries + subentries)
    page.set_viewport_size(VIEWPORT_MAIN)
    page.goto(f"{BASE_URL}/config/integrations/integration/kraut_control")
    page.locator("ha-config-integration-page").first.wait_for(timeout=20000)
    # Wait for HA's async config_subentries translations ("+ Add Lung Room" labels);
    # reload once if HA mounted the page before its translation bundle resolved.
    try:
        page.get_by_text("Add Lung Room").first.wait_for(timeout=4000)
    except Exception:  # noqa: BLE001
        page.reload()
        page.locator("ha-config-integration-page").first.wait_for(timeout=20000)
        page.get_by_text("Add Lung Room").first.wait_for(timeout=15000)
    _settle_ui(page, 1200)
    page.screenshot(path=str(OUTPUT_DIR / f"integration-overview-{mode}.png"))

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

    # 10-11) Device pages (Growbox & Irrigation Zone)
    for dev_name, prefix in (
        ("Flower Tent 1", "device-growbox"),
        ("Coco Drip Zone", "device-irrigation-zone"),
    ):
        dev_id = device_map.get(dev_name)
        if dev_id:
            page.goto(f"{BASE_URL}/config/devices/device/{dev_id}")
            page.locator("ha-config-device-page").first.wait_for(timeout=20000)
            _settle_ui(page, 1500)
            page.screenshot(path=str(OUTPUT_DIR / f"{prefix}-{mode}.png"))

    # 12) Setup Wizard Step 1 (framed tightly via VIEWPORT_DIALOG)
    page.set_viewport_size(VIEWPORT_DIALOG)
    page.goto(f"{BASE_URL}/config/integrations/integration/kraut_control")
    page.locator("ha-config-integration-page").first.wait_for(timeout=20000)
    _settle_ui(page, 1000)
    # HA varies the "Add ..." button label by integration_type and Core version.
    add_btn = (
        page.get_by_role("button", name="Add service")
        .or_(page.get_by_role("button", name="Add device"))
        .or_(page.get_by_role("button", name="Add entry"))
        .or_(page.get_by_role("button", name="Add hub"))
    )
    add_btn.first.click()
    page.get_by_text("Temperature sensors").first.wait_for(timeout=15000)
    _settle_ui(page, 1000)
    page.screenshot(path=str(OUTPUT_DIR / f"setup-step1-{mode}.png"))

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

    from PIL import Image

    current_size = path.stat().st_size
    with Image.open(path) as img:
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True, compress_level=9)
        data = buf.getvalue()
    if len(data) < current_size:
        path.write_bytes(data)

    return before, path.stat().st_size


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


def _capture_all(tokens: dict[str, Any]) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        device_map: dict[str, str] = {}

        for mode, dark in (("light", False), ("dark", True)):
            print(f"Capturing {mode} mode screenshots...")
            ctx = browser.new_context(
                viewport=VIEWPORT_MAIN,
                device_scale_factor=1,
                color_scheme="dark" if dark else "light",
                timezone_id=DEMO_TIMEZONE,
                locale="en-US",
            )
            page = ctx.new_page()
            # Pin Date.now() / new Date() in Chromium without freezing timers or WS heartbeats.
            page.clock.set_fixed_time(DEMO_FIXED_NOW)
            _inject_auth(page, tokens, dark=dark)
            device_map = _capture_theme(page, mode=mode, device_map=device_map)
            ctx.close()

        browser.close()

    _optimize_screenshots(OUTPUT_DIR)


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

    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "tools.capture_screenshots",
            "--run-demo-hass",
            str(DEMO_CONFIG_DIR),
            DEMO_FIXED_NOW.isoformat(),
        ],
        stdout=subprocess.PIPE,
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
        print("Seeding multi-phase 85-day run history for Flower Tent 1...")
        _seed_multi_phase_run_history(token, entry1_id)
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
        # Press tending buttons once and resume autopilot so button tiles show
        # real timestamps instead of HA's default unpressed "Unknown" state.
        # Inspection light is intentionally refused during flowering dark hours.
        for btn in (
            "button.flower_tent_1_maintenance_pause_30_min",
            "button.flower_tent_1_inspection_light_10_min",
            "button.flower_tent_1_resume_autopilot",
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
        # Run one short bounded irrigation pulse and bump simulated VWC mid-pulse (41.5 -> 46.5%)
        # to satisfy the ΔVWC watchdog and show realistic Activity & daily runtime.
        _http_json(
            "POST",
            "/api/services/button/press",
            {"entity_id": "button.coco_drip_zone_water_now_bounded_pulse"},
            token=token,
        )
        time.sleep(2.5)
        _http_json(
            "POST",
            "/api/services/input_number/set_value",
            {"entity_id": "input_number.tent_1_soil_vwc_sim", "value": 46.5},
            token=token,
        )
        irr_deadline = time.monotonic() + 15.0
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
        # Seed rich run metadata + staggered multi-day Grow Journal entries + snapshot photo.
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
            },
            token=token,
        )
        now_utc = DEMO_FIXED_NOW_UTC
        seeded_entries: tuple[tuple[str, str, timedelta | None, bool], ...] = (
            (
                "training",
                "Topped main stems above the 5th node and started gentle LST tie-downs.",
                timedelta(days=67, hours=2),
                False,
            ),
            (
                "training",
                "Installed SCROG trellis at 35 cm and tucked upper shoots evenly across the canopy.",
                timedelta(days=53, hours=3),
                False,
            ),
            (
                "defoliation",
                "Cleaned shaded lower leaves below trellis for smooth airflow and lower RH.",
                timedelta(days=41, hours=2),
                False,
            ),
            (
                "ipm",
                "Preventive underside leaf check with 30x loupe — zero pests, clean foliage.",
                timedelta(days=24, hours=5),
                False,
            ),
            (
                "milestone",
                "Dense bract stacking across all four tops; aromatic resin production picking up.",
                timedelta(days=6, hours=4),
                False,
            ),
            (
                "watering_feeding",
                "Runoff EC 1.8 mS/cm, pH 6.0 — canopy praying nicely after coco fertigation.",
                timedelta(hours=6),
                False,
            ),
            (
                "note",
                "Trichome check: ~85% cloudy, 15% amber on upper bracts. Tapering DLI slightly for final ripening.",
                None,
                True,
            ),
        )
        for category, text, offset, attach_snap in seeded_entries:
            payload: dict[str, Any] = {
                "entity_id": "sensor.flower_tent_1_controller_status",
                "category": category,
                "text": text,
            }
            if offset is not None:
                payload["timestamp"] = (now_utc - offset).isoformat()
            if attach_snap:
                payload["attach_snapshot"] = True
            _http_json(
                "POST",
                "/api/services/kraut_control/add_journal_entry",
                payload,
                token=token,
            )
        print("Capturing screenshots with Playwright...")
        _capture_all(tokens)
        print(f"Done! Screenshots saved to {OUTPUT_DIR}")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        exports_dir = DEMO_CONFIG_DIR / "kraut_control_exports"
        if exports_dir.exists():
            shutil.rmtree(exports_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
