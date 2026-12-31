"""End-to-end security surface tests for KrautControl.

Covers HTTP views authentication & path-traversal protection, the explicit Admin vs.
Non-Admin authorization matrix across entities and all 15 domain services, input text
bounds, WebSocket subscription caps & live admin revocation, static frontend DOM-sink
allowlist enforcement, and diagnostics/issue-report redaction.
"""

from __future__ import annotations

import asyncio
import os
import re
from datetime import UTC, datetime
from functools import partial
from pathlib import Path
from typing import Any, Final, cast
from unittest.mock import patch

import probatio as vol
import pytest
from homeassistant.auth.models import User
from homeassistant.components import websocket_api
from homeassistant.components.diagnostics import REDACTED
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.auth import async_require_admin_if_user, connection_is_admin
from custom_components.kraut_control.const import (
    CONF_CONTAINER_NAME,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_RECIPE_NAME,
    CONF_ROOM_NAME,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DOMAIN,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_ANALYZE_GROWBOX,
    SERVICE_CAPTURE_SNAPSHOT,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_RESET_CARBON_FILTER_WEAR,
    SERVICE_RESET_SETUP_RECOMMENDATIONS,
    SERVICE_SET_ACTUATOR_EXCLUSION,
    SERVICE_SET_PHASE_DAY,
    SERVICE_SET_PHASE_PLAN,
    SERVICE_SHIFT_LIGHTS_ON_TIME,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.diagnostics import (
    async_get_config_entry_diagnostics,
    scrub_sensitive_text,
)
from custom_components.kraut_control.engine import (
    GrowthPhase,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_CLIMATE_TARGETS,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_GROWBOX_OVERVIEW,
    WS_TYPE_IRRIGATION_OVERVIEW,
    WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
    WS_TYPE_RUN_OVERVIEW,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_STATUS_TELEMETRY,
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
    WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
    WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
    WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
    WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY,
)
from custom_components.kraut_control.frontend.dashboard import (
    build_dashboard_config,
    build_field_guide_payload,
)
from custom_components.kraut_control.frontend.export_zip_view import KrautControlExportZipView
from custom_components.kraut_control.frontend.snapshots_view import KrautControlSnapshotView
from custom_components.kraut_control.frontend.subscriptions import (
    FRONTEND_TOPIC_CONFIG,
    FRONTEND_TOPIC_TICK,
    MAX_SUBSCRIPTIONS_PER_CONNECTION,
    async_notify_frontend_update,
    subscribe_widget_payload,
)
from custom_components.kraut_control.frontend.ws_api import register_ws_commands
from custom_components.kraut_control.issue_report import build_issue_report_url
from custom_components.kraut_control.services.targeting import bounded_text

from ._helpers import (
    CaptureStreamRequest,
    FakeWsConnection,
    invoke_zip_view,
    make_growbox_entry,
    make_jpeg_bytes,
    patch_camera_fetch,
    setup_journal_tent,
    status_entity_id,
)

REPO_ROOT: Final = Path(__file__).resolve().parents[3]
FRONTEND_SRC_DIR: Final = REPO_ROOT / "frontend" / "src"

# Exact audited DOM-sink call sites allowed in frontend/src/**/*.ts (excluding generated/).
# Every site below consumes pre-sanitized Markdown HTML or static botanical/silhouette SVG.
_ALLOWED_DOM_SINK_COUNTS: Final[dict[str, dict[str, int]]] = {
    "frontend/src/cards/field_guide/tabs/ai_check_results.ts": {"unsafeHTML": 1},
    "frontend/src/cards/field_guide/tabs/diagnostics.ts": {"unsafeHTML": 6, "unsafeSVG": 4},
    "frontend/src/cards/journal/render_items.ts": {"unsafeHTML": 1},
}

_RAW_SINK_PATTERNS: Final[tuple[tuple[str, re.Pattern[str]], ...]] = (
    ("unsafeHTML", re.compile(r"\bunsafeHTML\s*\(")),
    ("unsafeSVG", re.compile(r"\bunsafeSVG\s*\(")),
    ("innerHTML", re.compile(r"\.\s*innerHTML\b")),
    ("outerHTML", re.compile(r"\.\s*outerHTML\b")),
    ("insertAdjacentHTML", re.compile(r"\.\s*insertAdjacentHTML\s*\(")),
    ("document.write", re.compile(r"\bdocument\s*\.\s*write(?:ln)?\s*\(")),
    ("dangerouslySetInnerHTML", re.compile(r"\bdangerouslySetInnerHTML\b")),
    ("eval", re.compile(r"(?<![.\w])eval\s*\(")),
    ("new Function", re.compile(r"\bnew\s+Function\s*\(")),
)


async def _create_users(hass: HomeAssistant) -> tuple[User, User]:
    """Create one admin user and one non-admin user in HA's auth registry."""
    admin_user = await hass.auth.async_create_user("Grow Admin", group_ids=["system-admin"])
    regular_user = await hass.auth.async_create_user("Daily Grower", group_ids=["system-users"])
    assert admin_user.is_admin is True
    assert regular_user.is_admin is False
    return admin_user, regular_user


async def test_auth_helpers_strict_fail_closed_semantics(hass: HomeAssistant) -> None:
    """``async_require_admin_if_user`` and ``connection_is_admin`` enforce strict bool checks."""
    admin_user, regular_user = await _create_users(hass)

    # Automations / internal calls without user_id are allowed.
    await async_require_admin_if_user(hass, None)
    await async_require_admin_if_user(hass, Context())
    await async_require_admin_if_user(hass, Context(user_id=admin_user.id))

    # Regular user, unknown user ID, and missing hass fail closed with Unauthorized.
    with pytest.raises(Unauthorized):
        await async_require_admin_if_user(
            hass, Context(user_id=regular_user.id), entity_id="number.test"
        )
    with pytest.raises(Unauthorized):
        await async_require_admin_if_user(hass, Context(user_id="nonexistent-user-id"))
    with pytest.raises(Unauthorized):
        await async_require_admin_if_user(None, Context(user_id=admin_user.id))

    # Connection admin check requires strictly `is True`.
    assert connection_is_admin(FakeWsConnection(is_admin=True)) is True
    assert connection_is_admin(FakeWsConnection(is_admin=False)) is False
    assert connection_is_admin(FakeWsConnection(is_admin=None)) is False
    assert connection_is_admin(FakeWsConnection(is_admin=cast(Any, "yes"))) is False
    assert connection_is_admin(FakeWsConnection(is_admin=cast(Any, 1))) is False
    assert connection_is_admin(object()) is False


async def test_http_views_require_auth_and_block_path_traversal(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """HTTP snapshot and export ZIP views require auth and reject traversal/symlink escapes."""
    assert KrautControlSnapshotView.requires_auth is True
    assert KrautControlExportZipView.requires_auth is True

    entry = await setup_journal_tent(hass, name="HTTP Security Tent")
    hass.config.config_dir = str(tmp_path)

    # Snapshot view blocks invalid entry IDs, path traversal, and symlinks outside snapshots dir.
    snap_view = KrautControlSnapshotView()
    req = CaptureStreamRequest(hass)

    for bad_entry, bad_file in (
        ("../etc", "photo.jpg"),
        ("not-a-real-entry", "photo.jpg"),
        (entry.entry_id, "../secret.txt"),
        (entry.entry_id, "..%2fsecret.txt"),
        (entry.entry_id, "sub/photo.jpg"),
        (entry.entry_id, "photo.txt"),
        (entry.entry_id, "photo.jpg\x00.png"),
    ):
        resp = await snap_view.get(cast(Any, req), bad_entry, bad_file)
        assert resp.status in (400, 404), f"Expected 400/404 for ({bad_entry!r}, {bad_file!r})"

    # Symlink escape inside snapshots directory is rejected.
    secret_file = tmp_path / "outside_secret.jpg"
    secret_file.write_bytes(make_jpeg_bytes())
    snap_dir = tmp_path / "www" / "kraut_control" / "snapshots" / entry.entry_id
    snap_dir.mkdir(parents=True, exist_ok=True)
    link_path = snap_dir / "escaped.jpg"
    link_path.symlink_to(secret_file)
    symlink_resp = await snap_view.get(cast(Any, req), entry.entry_id, "escaped.jpg")
    assert symlink_resp.status in (400, 403, 404)

    # Export ZIP view blocks unknown entries and path-traversal run selections.
    for bad_entry, bad_run in (
        ("../etc", "current"),
        ("unknown-entry-id", "current"),
        (entry.entry_id, "../../etc/passwd"),
        (entry.entry_id, "run-1/../../etc"),
    ):
        status, _, _ = await invoke_zip_view(hass, bad_entry, bad_run)
        assert status in (400, 404)


async def test_entity_authorization_matrix_admin_vs_non_admin(hass: HomeAssistant) -> None:
    """CONFIG entities and lockout reset require admin; climate offset & growth phase allow non-admin."""
    admin_user, regular_user = await _create_users(hass)
    admin_ctx = Context(user_id=admin_user.id)
    user_ctx = Context(user_id=regular_user.id)
    auto_ctx = Context()

    hass.states.async_set("sensor.sec_t", "24.0")
    hass.states.async_set("sensor.sec_h", "55.0")
    hass.states.async_set("sensor.sec_vwc", "42.0")
    hass.states.async_set("valve.sec_pump", "closed")
    hass.states.async_set("fan.sec_exhaust", "on", {"percentage": 50})
    entry = make_growbox_entry(
        name="Matrix Tent",
        temp_sensors=("sensor.sec_t",),
        humidity_sensors=("sensor.sec_h",),
        exhaust_fan="fan.sec_exhaust",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Matrix Bed",
                "unique_id": "irr:matrix_1",
                "data": {
                    CONF_ZONE_NAME: "Matrix Bed",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.sec_vwc",
                    CONF_IRRIGATION_ACTUATOR: "valve.sec_pump",
                    CONF_IRRIGATION_MODE: "moisture_autopilot",
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Seed an active irrigation lockout so we can verify non-admin cannot reset it or mutate timestamp.
    coord = entry.runtime_data.coordinator
    zone_sub = coord.irrigation_zone_subentries[0]
    coord.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        locked_status=IrrigationZoneStatus.LOCKED_LEAK
    )

    # 1) CONFIG Number (day_temp_offset): non-admin blocked BEFORE validation; admin & automation allowed.
    num_eid = "number.matrix_tent_day_temperature_offset"
    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            "number",
            "set_value",
            {"entity_id": num_eid, "value": 1.0},
            blocking=True,
            context=user_ctx,
        )
    assert entry.options.get("day_temp_offset_c") is None
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": num_eid, "value": 1.0},
        blocking=True,
        context=admin_ctx,
    )
    assert entry.options.get("day_temp_offset_c") == 1.0
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": num_eid, "value": 0.5},
        blocking=True,
        context=auto_ctx,
    )
    assert entry.options.get("day_temp_offset_c") == 0.5

    # 2) CONFIG Select (manual_target_axes): non-admin blocked; admin allowed.
    cfg_sel_eid = "select.matrix_tent_manual_target_axes"
    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            "select",
            "select_option",
            {"entity_id": cfg_sel_eid, "option": "temp_rh"},
            blocking=True,
            context=user_ctx,
        )
    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": cfg_sel_eid, "option": "temp_rh"},
        blocking=True,
        context=admin_ctx,
    )

    # 3) CONFIG Switch (quiet_hours_enabled): non-admin blocked; admin allowed.
    ent_reg = er.async_get(hass)
    sw_eid = next(
        e.entity_id
        for e in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if e.domain == "switch" and "quiet_hours_enabled" in e.unique_id
    )
    assert hass.states.get(sw_eid) is not None
    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            "switch",
            "turn_on",
            {"entity_id": sw_eid},
            blocking=True,
            context=user_ctx,
        )
    assert entry.options.get("quiet_hours_enabled") is not True
    await hass.services.async_call(
        "switch",
        "turn_on",
        {"entity_id": sw_eid},
        blocking=True,
        context=admin_ctx,
    )
    assert entry.options.get("quiet_hours_enabled") is True

    # 4) Admin-only Button (reset_irrigation_lockout): non-admin blocked WITHOUT timestamp mutation!
    reset_btn_eid = next(
        e.entity_id
        for e in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if e.domain == "button" and "reset" in e.unique_id
    )
    before_state = hass.states.get(reset_btn_eid)
    assert before_state is not None
    before_val = before_state.state

    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            "button",
            "press",
            {"entity_id": reset_btn_eid},
            blocking=True,
            context=user_ctx,
        )
    # Lockout MUST still be active and button state MUST NOT have recorded a press timestamp!
    assert coord.stored_state.irrigation_zones[zone_sub.subentry_id].locked_status is (
        IrrigationZoneStatus.LOCKED_LEAK
    )
    after_denied = hass.states.get(reset_btn_eid)
    assert after_denied is not None
    assert after_denied.state == before_val

    # Admin press clears the lockout and updates the button state.
    await hass.services.async_call(
        "button",
        "press",
        {"entity_id": reset_btn_eid},
        blocking=True,
        context=admin_ctx,
    )
    assert coord.stored_state.irrigation_zones[zone_sub.subentry_id].locked_status is None
    after_admin = hass.states.get(reset_btn_eid)
    assert after_admin is not None
    assert after_admin.state != before_val

    # 5) Explicitly NON-ADMIN allowed operational entities:
    #    - KrautControlClimateEntity.async_set_temperature()
    #    - KrautControlGrowthPhaseSelect.async_select_option()
    climate_eid = "climate.matrix_tent_climate"
    await hass.services.async_call(
        "climate",
        "set_temperature",
        {"entity_id": climate_eid, "target_temp_low": 24.0, "target_temp_high": 26.0},
        blocking=True,
        context=user_ctx,
    )
    phase_sel_eid = "select.matrix_tent_growth_phase"
    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": phase_sel_eid, "option": GrowthPhase.LATE_VEG.value},
        blocking=True,
        context=user_ctx,
    )
    assert coord.stored_state.active_phase is GrowthPhase.LATE_VEG


async def test_domain_services_admin_vs_non_admin_matrix_and_text_bounds(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """All 9 admin services block non-admin; all 6 daily-tending services allow non-admin."""
    hass.config.config_dir = str(tmp_path)
    admin_user, regular_user = await _create_users(hass)
    admin_ctx = Context(user_id=admin_user.id)
    user_ctx = Context(user_id=regular_user.id)
    auto_ctx = Context()

    entry = await setup_journal_tent(
        hass,
        name="Services Matrix Tent",
        phase=GrowthPhase.EARLY_FLOWER.value,
        with_camera=True,
        with_light=True,
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    # All 10 admin-only domain services MUST raise Unauthorized for a regular user.
    admin_only_calls: tuple[tuple[str, dict[str, Any], bool], ...] = (
        (SERVICE_EXPORT_DASHBOARD_CONFIG, {"format": "json"}, True),
        (SERVICE_START_NEW_RUN, {"entity_id": status_eid, "run_name": "Run 2"}, False),
        (SERVICE_FINISH_RUN, {"entity_id": status_eid}, False),
        (SERVICE_SET_PHASE_DAY, {"entity_id": status_eid, "phase_day": 5}, False),
        (
            SERVICE_SET_PHASE_PLAN,
            {"entity_id": status_eid, "early_flower": 21},
            False,
        ),
        (SERVICE_UPDATE_RUN_METADATA, {"entity_id": status_eid, "cultivar": "Kush"}, False),
        (SERVICE_RESET_CARBON_FILTER_WEAR, {"entity_id": status_eid}, False),
        (SERVICE_RESET_SETUP_RECOMMENDATIONS, {"entity_id": status_eid}, False),
        (
            SERVICE_SHIFT_LIGHTS_ON_TIME,
            {"entity_id": status_eid, "target_time": "07:00"},
            False,
        ),
        (
            SERVICE_SET_ACTUATOR_EXCLUSION,
            {"entity_id": status_eid, "actuator_entity_id": "light.journal_lamp", "excluded": True},
            False,
        ),
    )
    for svc, data, return_response in admin_only_calls:
        with pytest.raises(Unauthorized):
            await hass.services.async_call(
                DOMAIN,
                svc,
                data,
                blocking=True,
                context=user_ctx,
                return_response=return_response,
            )

    # Admin and automation contexts succeed on admin-only services.
    dash_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        {"format": "json"},
        blocking=True,
        context=admin_ctx,
        return_response=True,
    )
    assert isinstance(dash_resp, dict) and "dashboard" in dash_resp
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {"entity_id": status_eid, "phase_day": 7},
        blocking=True,
        context=auto_ctx,
    )
    phase_day_state = hass.states.get("sensor.services_matrix_tent_phase_day")
    assert phase_day_state is not None and phase_day_state.state == "7"

    # All 6 daily-tending services are allowed for authenticated non-admin users:
    # 1-3) Journal add / update / delete.
    add_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "body": "Checked canopy"},
        blocking=True,
        context=user_ctx,
        return_response=True,
    )
    assert isinstance(add_resp, dict)
    entry_id_journal = cast(dict[str, Any], add_resp["entry"])["entry_id"]
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id_journal, "body": "Updated note"},
        blocking=True,
        context=user_ctx,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id_journal},
        blocking=True,
        context=user_ctx,
    )

    # 4) export_run_data allowed for non-admin.
    export_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_RUN_DATA,
        {"entity_id": status_eid, "format": "json"},
        blocking=True,
        context=user_ctx,
        return_response=True,
    )
    assert isinstance(export_resp, dict) and export_resp.get("format") == "json"

    # 5) capture_snapshot allowed for non-admin while STILL enforcing dark-period guard!
    coord = entry.runtime_data.coordinator
    local_tz = dt_util.get_default_time_zone()
    dark_dt = datetime(2026, 6, 15, 22, 0, tzinfo=local_tz).astimezone(UTC)
    day_dt = datetime(2026, 6, 15, 10, 0, tzinfo=local_tz).astimezone(UTC)
    hass.states.async_set("light.journal_lamp", "off")
    with (
        patch("homeassistant.util.dt.utcnow", return_value=dark_dt),
        patch("homeassistant.util.dt.now", return_value=dark_dt),
    ):
        await coord.async_refresh()
        with pytest.raises(HomeAssistantError):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_CAPTURE_SNAPSHOT,
                {"entity_id": status_eid},
                blocking=True,
                context=user_ctx,
            )

    hass.states.async_set("light.journal_lamp", "on", {"brightness": 200})
    with (
        patch_camera_fetch(make_jpeg_bytes()),
        patch("homeassistant.util.dt.utcnow", return_value=day_dt),
        patch("homeassistant.util.dt.now", return_value=day_dt),
    ):
        await coord.async_refresh()
        snap_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {"entity_id": status_eid},
            blocking=True,
            context=user_ctx,
            return_response=True,
        )
        assert isinstance(snap_resp, dict)
        snaps = snap_resp.get("snapshots")
        assert isinstance(snaps, list) and len(snaps) == 1

    # 6) analyze_growbox reaches its AI-task validation (not Unauthorized) for non-admin.
    with pytest.raises(HomeAssistantError) as exc_info:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {"entity_id": status_eid},
            blocking=True,
            context=user_ctx,
            return_response=True,
        )
    assert not isinstance(exc_info.value, Unauthorized)

    # Bounded text validation rejects over-length and control characters.
    single_line = bounded_text(10)
    multi_line = bounded_text(10, allow_newlines=True, strict_str=True)
    assert single_line("ok") == "ok"
    assert multi_line("a\nb\tc") == "a\nb\tc"
    with pytest.raises(vol.Invalid):
        single_line("01234567890")
    with pytest.raises(vol.Invalid):
        single_line("bad\nline")
    with pytest.raises(vol.Invalid):
        single_line("bad\x00nul")
    with pytest.raises(vol.Invalid):
        multi_line("bad\x07bell")
    with pytest.raises(vol.Invalid):
        multi_line(123)


async def test_ws_subscription_cap_allowlists_and_live_admin_revocation(
    hass: HomeAssistant,
) -> None:
    """Enforce 64-subscription cap, WS input allowlists, settings gate, and live admin revocation."""
    hass.states.async_set("sensor.ws_sec_t", "24.0")
    hass.states.async_set("sensor.ws_sec_h", "55.0")
    hass.states.async_set("sensor.ws_sec_vwc", "40.0")
    hass.states.async_set("valve.ws_sec_pump", "closed")
    entry = make_growbox_entry(
        name="WS Security Tent",
        temp_sensors=("sensor.ws_sec_t",),
        humidity_sensors=("sensor.ws_sec_h",),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "WS Bed",
                "unique_id": "irr:ws_sec_1",
                "data": {
                    CONF_ZONE_NAME: "WS Bed",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.ws_sec_vwc",
                    CONF_IRRIGATION_ACTUATOR: "valve.ws_sec_pump",
                    CONF_IRRIGATION_MODE: "moisture_autopilot",
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    ws_coord = entry.runtime_data.coordinator
    ws_zone = ws_coord.irrigation_zone_subentries[0]
    ws_coord.stored_state.irrigation_zones[ws_zone.subentry_id] = IrrigationZonePersistentState(
        locked_status=IrrigationZoneStatus.LOCKED_LEAK
    )
    await ws_coord.async_refresh()
    await hass.async_block_till_done()
    register_ws_commands(hass)

    # 1) MAX_SUBSCRIPTIONS_PER_CONNECTION = 64 without listener leaks.
    def _static_payload(idx: int) -> dict[str, object]:
        return {"ok": True, "n": idx}

    conn = FakeWsConnection(is_admin=True)
    for msg_id in range(1, MAX_SUBSCRIPTIONS_PER_CONNECTION + 1):
        subscribe_widget_payload(
            hass,
            cast(Any, conn),
            msg_id,
            topics=frozenset({FRONTEND_TOPIC_TICK}),
            build_payload=partial(_static_payload, msg_id),
        )
    assert len(conn.subscriptions) == MAX_SUBSCRIPTIONS_PER_CONNECTION
    assert len(conn.errors) == 0

    # 65th distinct subscription is rejected cleanly.
    subscribe_widget_payload(
        hass,
        cast(Any, conn),
        MAX_SUBSCRIPTIONS_PER_CONNECTION + 1,
        topics=frozenset({FRONTEND_TOPIC_TICK}),
        build_payload=lambda: {"ok": True},
    )
    assert len(conn.subscriptions) == MAX_SUBSCRIPTIONS_PER_CONNECTION
    assert conn.errors[-1] == (
        MAX_SUBSCRIPTIONS_PER_CONNECTION + 1,
        "too_many_subscriptions",
        "Maximum KrautControl subscriptions per connection reached.",
    )

    # Replacing an existing msg_id at the cap succeeds without growing count.
    subscribe_widget_payload(
        hass,
        cast(Any, conn),
        1,
        topics=frozenset({FRONTEND_TOPIC_TICK}),
        build_payload=lambda: {"ok": True, "replaced": True},
    )
    assert len(conn.subscriptions) == MAX_SUBSCRIPTIONS_PER_CONNECTION

    # Unsubscribing frees a slot cleanly (mimics HA ActiveConnection popping the sub entry).
    conn.subscriptions.pop(1)()
    assert len(conn.subscriptions) == MAX_SUBSCRIPTIONS_PER_CONNECTION - 1
    subscribe_widget_payload(
        hass,
        cast(Any, conn),
        999,
        topics=frozenset({FRONTEND_TOPIC_TICK}),
        build_payload=lambda: {"ok": True},
    )
    assert len(conn.subscriptions) == MAX_SUBSCRIPTIONS_PER_CONNECTION
    for sub_id in list(conn.subscriptions):
        conn.subscriptions.pop(sub_id)()
    assert len(conn.subscriptions) == 0

    # 2) WS bounded strings & explicit allowlists for view, section, and scope.
    dash_handler, dash_schema = hass.data["websocket_api"][WS_TYPE_DASHBOARD_CONFIG]
    with pytest.raises(vol.Invalid):
        dash_schema({"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "view": "unknown_view"})
    with pytest.raises(vol.Invalid):
        dash_schema({"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "section": "unknown_section"})
    with pytest.raises(vol.Invalid):
        dash_schema({"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "growbox": "bad\x00name"})
    with pytest.raises(vol.Invalid):
        dash_schema({"id": 1, "type": WS_TYPE_DASHBOARD_CONFIG, "language": "x" * 64})

    _, act_schema = hass.data["websocket_api"][WS_TYPE_ACTUATOR_OVERVIEW]
    with pytest.raises(vol.Invalid):
        act_schema({"id": 1, "type": WS_TYPE_ACTUATOR_OVERVIEW, "scope": "invalid"})
    _, clim_schema = hass.data["websocket_api"][WS_TYPE_CLIMATE_TARGETS]
    with pytest.raises(vol.Invalid):
        clim_schema({"id": 1, "type": WS_TYPE_CLIMATE_TARGETS, "scope": "invalid"})
    _, set_schema = hass.data["websocket_api"][WS_TYPE_SETTINGS_CATALOG]
    with pytest.raises(vol.Invalid):
        set_schema({"id": 1, "type": WS_TYPE_SETTINGS_CATALOG, "scope": "invalid"})

    # 3) Standalone view='settings' / section='settings' blocked for non-admin, allowed for admin.
    non_admin_conn = FakeWsConnection(is_admin=False)
    for req_msg in (
        {"id": 20, "type": WS_TYPE_DASHBOARD_CONFIG, "view": "settings"},
        {"id": 21, "type": WS_TYPE_DASHBOARD_CONFIG, "section": "settings"},
    ):
        dash_handler(hass, non_admin_conn, dash_schema(req_msg))
        assert non_admin_conn.last["success"] is False
        assert non_admin_conn.last["error"]["code"] == websocket_api.ERR_UNAUTHORIZED

    admin_conn = FakeWsConnection(is_admin=True)
    dash_handler(
        hass,
        admin_conn,
        dash_schema({"id": 22, "type": WS_TYPE_DASHBOARD_CONFIG, "view": "settings"}),
    )
    assert admin_conn.last["success"] is True

    # Reset setup recommendations WS command strictly requires admin.
    reset_handler, reset_schema = hass.data["websocket_api"][WS_TYPE_RESET_SETUP_RECOMMENDATIONS]
    reset_msg = reset_schema(
        {
            "id": 23,
            "type": WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
            "growbox": entry.title,
        }
    )
    with pytest.raises(Unauthorized):
        reset_handler(hass, FakeWsConnection(is_admin=False), reset_msg)
    with pytest.raises(Unauthorized):
        reset_handler(hass, FakeWsConnection(is_admin=None), reset_msg)
    reset_admin = FakeWsConnection(is_admin=True)
    reset_handler(hass, reset_admin, reset_msg)
    await hass.async_block_till_done()
    assert reset_admin.last["success"] is True
    assert reset_admin.last["result"]["ok"] is True

    # Default dashboard & field guide builders fail closed (omit settings when not requested).
    assert "settings" not in [v["path"] for v in build_dashboard_config(hass)["views"]]
    assert "settings_view_path" not in build_field_guide_payload(hass)

    # 4) Live per-push is_admin re-evaluation on admin-only settings subscription.
    with patch(
        "custom_components.kraut_control.frontend.subscriptions._COALESCE_DELAY_SECONDS",
        0.0,
    ):
        live_conn = FakeWsConnection(is_admin=True)
        sub_set_handler, sub_set_schema = hass.data["websocket_api"][
            WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG
        ]
        sub_set_handler(
            hass,
            live_conn,
            sub_set_schema(
                {"id": 30, "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG, "language": "en"}
            ),
        )
        assert 30 in live_conn.subscriptions
        initial_count = len(live_conn.messages)

        # Revoke admin live on the active connection and trigger config update.
        assert live_conn.user is not None
        live_conn.user.is_admin = False
        async_notify_frontend_update(hass, topic=FRONTEND_TOPIC_CONFIG)
        await asyncio.sleep(0)
        await hass.async_block_till_done()
        assert 30 not in live_conn.subscriptions
        assert len(live_conn.messages) == initial_count

        # 5) Live per-push is_admin stripping on mixed-audience widget subscriptions.
        mixed_specs: tuple[tuple[str, str], ...] = (
            (WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW, "settings_path"),
            (WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW, "settings_path"),
            (WS_TYPE_SUBSCRIBE_RUN_OVERVIEW, "settings_path"),
            (WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY, "settings_path"),
        )
        for idx, (ws_sub_type, key_name) in enumerate(mixed_specs, start=40):
            c = FakeWsConnection(is_admin=True)
            sub_h, sub_s = hass.data["websocket_api"][ws_sub_type]
            sub_h(
                hass,
                c,
                sub_s({"id": idx, "type": ws_sub_type, "growbox": entry.title, "language": "en"}),
            )
            assert c.messages, f"Expected initial push for {ws_sub_type}"
            first_event = c.messages[-1]["event"]
            assert first_event.get(key_name), (
                f"Admin should receive {key_name} on {ws_sub_type}: {first_event!r}"
            )

            assert c.user is not None
            c.user.is_admin = False
            async_notify_frontend_update(hass, topic=FRONTEND_TOPIC_TICK)
            async_notify_frontend_update(hass, topic=FRONTEND_TOPIC_CONFIG)
            await asyncio.sleep(0)
            await hass.async_block_till_done()
            latest_event = c.messages[-1]["event"]
            assert latest_event.get(key_name) is None, (
                f"Revoked non-admin still received {key_name} on {ws_sub_type}: {latest_event!r}"
            )
            if idx in c.subscriptions:
                c.subscriptions.pop(idx)()

        # Live per-push is_admin stripping on irrigation lockout reset metadata.
        irr_conn = FakeWsConnection(is_admin=True)
        irr_h, irr_s = hass.data["websocket_api"][WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW]
        irr_h(
            hass,
            irr_conn,
            irr_s(
                {
                    "id": 55,
                    "type": WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
                    "growbox": entry.title,
                    "language": "en",
                }
            ),
        )
        assert irr_conn.messages
        irr_admin_zone = irr_conn.messages[-1]["event"]["zones"][0]
        assert irr_admin_zone["can_reset_lockout"] is True
        assert irr_admin_zone["entities"]["reset_lockout"] is not None

        assert irr_conn.user is not None
        irr_conn.user.is_admin = False
        async_notify_frontend_update(hass, topic=FRONTEND_TOPIC_TICK)
        await asyncio.sleep(0)
        await hass.async_block_till_done()
        irr_revoked_zone = irr_conn.messages[-1]["event"]["zones"][0]
        assert irr_revoked_zone["can_reset_lockout"] is False
        assert irr_revoked_zone["entities"]["reset_lockout"] is None
        if 55 in irr_conn.subscriptions:
            irr_conn.subscriptions.pop(55)()

    # Sanity check one-shot non-admin field guide / overview omit/null settings paths too.
    fg_h, fg_s = hass.data["websocket_api"][WS_TYPE_FIELD_GUIDE_CONFIG]
    fg_conn = FakeWsConnection(is_admin=False)
    fg_h(hass, fg_conn, fg_s({"id": 60, "type": WS_TYPE_FIELD_GUIDE_CONFIG, "language": "en"}))
    assert fg_conn.last["result"].get("settings_view_path") is None

    for one_shot_type in (
        WS_TYPE_ACTUATOR_OVERVIEW,
        WS_TYPE_GROWBOX_OVERVIEW,
        WS_TYPE_RUN_OVERVIEW,
        WS_TYPE_STATUS_TELEMETRY,
    ):
        oh, osch = hass.data["websocket_api"][one_shot_type]
        nc = FakeWsConnection(is_admin=False)
        oh(hass, nc, osch({"id": 70, "type": one_shot_type, "growbox": entry.title}))
        assert nc.last["result"].get("settings_path") is None

    irr_oh, irr_osch = hass.data["websocket_api"][WS_TYPE_IRRIGATION_OVERVIEW]
    irr_nc = FakeWsConnection(is_admin=False)
    irr_oh(
        hass,
        irr_nc,
        irr_osch({"id": 71, "type": WS_TYPE_IRRIGATION_OVERVIEW, "growbox": entry.title}),
    )
    assert irr_nc.last["result"]["zones"][0]["can_reset_lockout"] is False
    assert irr_nc.last["result"]["zones"][0]["entities"]["reset_lockout"] is None


def test_frontend_static_dom_sink_allowlist() -> None:
    """Raw DOM sinks in ``frontend/src/**/*.ts`` are restricted to the 12 audited call sites."""
    actual: dict[str, dict[str, int]] = {}
    generated_dir = (FRONTEND_SRC_DIR / "generated").resolve()

    for dirpath, dirnames, filenames in os.walk(FRONTEND_SRC_DIR, followlinks=False):
        current = Path(dirpath).resolve()
        if current == generated_dir or current.is_relative_to(generated_dir):
            dirnames.clear()
            continue
        dirnames[:] = sorted(d for d in dirnames if not (current / d).is_symlink())
        for fname in sorted(filenames):
            if not fname.endswith(".ts"):
                continue
            fpath = current / fname
            if fpath.is_symlink():
                continue
            rel = fpath.relative_to(REPO_ROOT).as_posix()
            text = fpath.read_text(encoding="utf-8")
            counts: dict[str, int] = {}
            for sink_name, pattern in _RAW_SINK_PATTERNS:
                hits = len(pattern.findall(text))
                if hits:
                    counts[sink_name] = hits
            if counts:
                actual[rel] = counts

    assert actual == _ALLOWED_DOM_SINK_COUNTS, (
        "Unexpected raw DOM sink usage outside the audited allowlist:\n"
        f"expected={_ALLOWED_DOM_SINK_COUNTS}\n"
        f"actual={actual}"
    )
    total_sinks = sum(sum(file_counts.values()) for file_counts in actual.values())
    assert total_sinks == 12


async def test_diagnostics_and_issue_report_redaction_end_to_end(hass: HomeAssistant) -> None:
    """Diagnostics and issue-report payloads scrub user-chosen labels, URLs, secrets, and paths."""
    entry = make_growbox_entry(
        entry_id="01_SEC_DIAG_1",
        name="Personal Livingroom Box",
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.home_cam", "label": "Livingroom Cam"},
            ],
            "api_key": "sk-secret1234567890abcdef1234",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "My Private Room",
                "unique_id": "lr:sec",
                "data": {CONF_ROOM_NAME: "My Private Room"},
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "My Private Zone",
                "unique_id": "iz:sec",
                "data": {CONF_ZONE_NAME: "My Private Zone"},
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "My Private Jar",
                "unique_id": "cc:sec",
                "data": {CONF_CONTAINER_NAME: "My Private Jar"},
            },
            {
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "My Private Recipe",
                "unique_id": "pr:sec",
                "data": {CONF_RECIPE_NAME: "My Private Recipe"},
            },
        ],
    )
    entry.add_to_hass(hass)
    entry.mock_state(hass, ConfigEntryState.NOT_LOADED)

    diag = await async_get_config_entry_diagnostics(hass, entry)
    assert diag["entry"]["title"] == REDACTED
    assert diag["entry"]["data"][CONF_NAME] == REDACTED
    assert diag["entry"]["options"]["api_key"] == REDACTED
    assert diag["entry"]["options"][CONF_TENT_CAMERAS][0]["label"] == REDACTED
    for sub in diag["entry"]["subentries"]:
        assert sub["title"] == REDACTED
    diag_str = str(diag)
    for leaked in (
        "Personal Livingroom Box",
        "Livingroom Cam",
        "My Private Room",
        "My Private Zone",
        "My Private Jar",
        "My Private Recipe",
        "sk-secret1234567890",
    ):
        assert leaked not in diag_str

    # Value-level text scrubbing catches URLs, credentials, API keys, JWTs, emails, and host paths.
    samples = (
        "rtsp://admin:hunter2@192.168.1.55:554/stream1",
        "https://user:secretpass@cam.local/live",
        "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturevalue123",
        "sk-1234567890abcdefghij",
        "AIzaSyD-1234567890abcdefghij12345",
        "ghp_1234567890abcdefghij1234567890",
        "github_pat_1234567890_abcdefghijklmnopqrst",
        "grower@example.com",
        "/config/custom_components/kraut_control/secret.json",
        "/Users/alice/Documents/grow.txt",
        r"C:\Users\alice\grow.log",
    )
    for raw in samples:
        scrubbed = scrub_sensitive_text(f"prefix {raw} suffix")
        assert REDACTED in scrubbed
        assert raw not in scrubbed

    # Issue report also omits all personal names from the same entry.
    issue_url = build_issue_report_url(hass)
    for leaked in (
        "Personal Livingroom Box",
        "Livingroom Cam",
        "My Private Room",
        "My Private Zone",
        "My Private Jar",
        "My Private Recipe",
        "sk-secret1234567890",
    ):
        assert leaked not in issue_url
