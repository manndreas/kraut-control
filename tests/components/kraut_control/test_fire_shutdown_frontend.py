"""Tests for P0 fire shutdown WS API, widget payloads, alerts, actuators, and Settings Hub."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast

import pytest
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError, Unauthorized
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_FIRE_DETECTORS,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.read_models import evaluate_growbox_alerts
from custom_components.kraut_control.coordinator.run_actions import FireShutdownInspection
from custom_components.kraut_control.frontend.const import WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN
from custom_components.kraut_control.frontend.schemas import (
    FireShutdownBannerPayload,
    GrowboxOverviewPayload,
    StatusTelemetryPayload,
)
from custom_components.kraut_control.frontend.widgets import (
    build_actuator_overview_response,
    build_growbox_overview_response,
    build_settings_catalog_response,
    build_status_telemetry_response,
)
from custom_components.kraut_control.frontend.widgets.actuators import _resolve_reason_label
from custom_components.kraut_control.frontend.widgets.alerts import (
    build_active_growbox_alerts,
    build_fire_shutdown_banner,
)
from custom_components.kraut_control.frontend.widgets.common import resolve_widget_context
from custom_components.kraut_control.frontend.ws_api import _send_ws_action_error

from ._helpers import FakeWsConnection, assert_matches_typeddict, make_growbox_entry


async def _setup_fire_tent(
    hass: HomeAssistant,
    name: str,
    *,
    options: dict[str, Any] | None = None,
    subentries_data: list[ConfigSubentryData] | None = None,
) -> MockConfigEntry:
    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set("fan.exhaust", "on", {"percentage": 40})
    entry = make_growbox_entry(
        name=name,
        grow_light="light.led",
        exhaust_fan="fan.exhaust",
        options=options,
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _call_ack_ws(
    hass: HomeAssistant,
    msg: dict[str, Any],
    *,
    is_admin: bool = True,
) -> FakeWsConnection:
    handler, schema = hass.data["websocket_api"][WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN]
    conn = FakeWsConnection(is_admin=is_admin, user_id="admin-1" if is_admin else "user-1")
    validated = schema(msg)
    handler(hass, cast(websocket_api.ActiveConnection, conn), validated)
    await hass.async_block_till_done(wait_background_tasks=True)
    return conn


async def test_ws_acknowledge_fire_shutdown_admin_and_error_paths(hass: HomeAssistant) -> None:
    """Verify admin gate, active/unavailable refusals, override, and not-found errors."""
    hass.states.async_set(
        "binary_sensor.tent_smoke", "off", {"friendly_name": "Tent Smoke Detector"}
    )
    entry = await _setup_fire_tent(
        hass,
        "Fire WS Tent",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]},
    )

    # Non-admin refused by @require_admin decorator and inner defense-in-depth guard.
    with pytest.raises(Unauthorized):
        await _call_ack_ws(
            hass,
            {"id": 1, "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN, "entry_id": entry.entry_id},
            is_admin=False,
        )
    handler, schema = hass.data["websocket_api"][WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN]
    inner_conn = FakeWsConnection(is_admin=False, user_id="user-1")
    await handler.__wrapped__.__wrapped__(
        hass,
        cast(websocket_api.ActiveConnection, inner_conn),
        schema({"id": 10, "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN, "entry_id": entry.entry_id}),
    )
    assert inner_conn.errors == [(10, websocket_api.ERR_UNAUTHORIZED, "Unauthorized")]

    # Non-existent growbox refused cleanly.
    missing = await _call_ack_ws(
        hass,
        {"id": 2, "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN, "growbox": "Ghost Tent"},
    )
    assert missing.errors[0][0] == 2
    assert missing.errors[0][1] == "growbox_not_found"

    # Trip alarm -> active detector blocks acknowledgement with localized detector name.
    hass.states.async_set(
        "binary_sensor.tent_smoke", "on", {"friendly_name": "Tent Smoke Detector"}
    )
    await entry.runtime_data.coordinator.async_refresh()
    still_on = await _call_ack_ws(
        hass,
        {
            "id": 3,
            "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            "entry_id": entry.entry_id,
            "language": "en",
        },
    )
    assert still_on.errors[0][1] == "fire_detector_still_active"
    assert "Tent Smoke Detector" in still_on.errors[0][2]

    # Detector goes unavailable -> blocked without allow_unavailable, allowed with allow_unavailable.
    hass.states.async_set(
        "binary_sensor.tent_smoke", "unavailable", {"friendly_name": "Tent Smoke Detector"}
    )
    await entry.runtime_data.coordinator.async_refresh()
    unavail_blocked = await _call_ack_ws(
        hass,
        {
            "id": 4,
            "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            "entry_id": entry.entry_id,
            "allow_unavailable": False,
            "language": "de",
        },
    )
    assert unavail_blocked.errors[0][1] == "fire_detector_unavailable_ack_blocked"
    assert "Tent Smoke Detector" in unavail_blocked.errors[0][2]

    unavail_ok = await _call_ack_ws(
        hass,
        {
            "id": 5,
            "type": WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
            "entry_id": entry.entry_id,
            "allow_unavailable": True,
            "language": "en",
        },
    )
    assert unavail_ok.results == [(5, {"acknowledged": True})]
    assert entry.runtime_data.coordinator.is_fire_shutdown_active() is False


def test_send_ws_action_error_handles_malformed_placeholders() -> None:
    """ServiceValidationError with missing placeholders falls back safely to template text."""
    conn = FakeWsConnection(is_admin=True)
    err = ServiceValidationError(
        translation_domain="kraut_control",
        translation_key="fire_detector_still_active",
        translation_placeholders={"growbox": "Tent"},
    )
    _send_ws_action_error(
        cast(websocket_api.ActiveConnection, conn),
        99,
        err,
        command=WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
        lang="en",
    )
    assert conn.errors[0][0] == 99
    assert conn.errors[0][1] == "fire_detector_still_active"
    assert "{detectors}" in conn.errors[0][2]


async def test_fire_shutdown_omitted_when_inactive_and_pinned_when_active(
    hass: HomeAssistant,
) -> None:
    """Healthy payloads omit ``fire_shutdown``; active fire alerts pin #1 above all alerts."""
    hass.states.async_set("binary_sensor.smoke_a", "off", {"friendly_name": "Smoke Sensor A"})
    entry = await _setup_fire_tent(
        hass,
        "Banner Tent",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.smoke_a"]},
    )

    # Healthy: zero fire_shutdown key in both payloads.
    healthy_status = build_status_telemetry_response(
        hass, growbox="Banner Tent", language="en", is_admin=True
    )
    healthy_overview = build_growbox_overview_response(
        hass, growbox="Banner Tent", language="en", is_admin=True
    )
    assert "fire_shutdown" not in healthy_status
    assert "fire_shutdown" not in healthy_overview

    # Trigger alarm: banner populated, alert pinned #1, actuator rows show P0 reason.
    hass.states.async_set("binary_sensor.smoke_a", "on", {"friendly_name": "Smoke Sensor A"})
    await entry.runtime_data.coordinator.async_refresh()

    status_admin = build_status_telemetry_response(
        hass, growbox="Banner Tent", language="en", is_admin=True
    )
    overview_non_admin = build_growbox_overview_response(
        hass, growbox="Banner Tent", language="de", is_admin=False
    )
    assert_matches_typeddict(status_admin, StatusTelemetryPayload, label="fire_status")
    assert_matches_typeddict(overview_non_admin, GrowboxOverviewPayload, label="fire_overview")

    fire_st = status_admin["fire_shutdown"]
    assert fire_st is not None
    assert fire_st["active"] is True
    assert fire_st["origin_zone"] == "growbox"
    assert fire_st["triggered_by_names"] == ["Smoke Sensor A"]
    assert fire_st["active_alarm_names"] == ["Smoke Sensor A"]
    assert fire_st["can_acknowledge"] is False
    assert fire_st["is_admin"] is True
    assert fire_st.get("entity_id") is not None

    fire_ov = overview_non_admin["fire_shutdown"]
    assert fire_ov is not None
    assert fire_ov["is_admin"] is False
    assert status_admin["alerts"][0]["kind"] == "fire_shutdown"
    assert overview_non_admin["alerts"][0]["kind"] == "fire_shutdown"

    # Actuator overview displays concise P0 fire shutdown reason even over mode_conflict.
    act_en = build_actuator_overview_response(hass, growbox="Banner Tent", language="en")
    assert any(d["reason_label"] == "Emergency fire shutdown (P0)" for d in act_en["devices"])
    assert (
        _resolve_reason_label(
            lang="de",
            mode_conflict=True,
            is_unavailable=False,
            reason_key="emergency_fire_shutdown",
            operating_mode="standby",
        )
        == "Brand-Notabschaltung (P0)"
    )

    # Cold-boot read model (data=None) still surfaces active fire shutdown alert.
    cold_snap = evaluate_growbox_alerts(entry.runtime_data.coordinator, None)
    assert cold_snap.fire_shutdown_active is True
    assert cold_snap.fire_shutdown_detector_names == ("Smoke Sensor A",)


async def test_fire_shutdown_banner_fallback_branches(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Cover non-callable inspect stub and unknown origin_zone normalization."""
    entry = await _setup_fire_tent(hass, "Fallback Fire Tent")
    ctx, _, _ = resolve_widget_context(hass, growbox="Fallback Fire Tent", language="en")
    assert ctx is not None

    stub_ctx = SimpleNamespace(
        hass=ctx.hass,
        language="en",
        entry=ctx.entry,
        coordinator=SimpleNamespace(),
        entity_id=lambda _k: None,
    )
    assert build_fire_shutdown_banner(cast(Any, stub_ctx), is_admin=True) is None

    fake_inspection = FireShutdownInspection(
        active=True,
        latch=None,
        origin_zone=cast(Any, "unexpected"),
        triggered_at_utc=datetime(2026, 12, 30, 10, 0, tzinfo=UTC),
        triggered_by_entities=("binary_sensor.smoke_x",),
        bound_detector_entities=("binary_sensor.smoke_x",),
        active_alarm_entities=(),
        unavailable_detector_entities=("binary_sensor.smoke_x",),
        unavailable_trigger_entities=("binary_sensor.smoke_x",),
        can_acknowledge=True,
        requires_unavailable_confirm=True,
    )
    monkeypatch.setattr(
        entry.runtime_data.coordinator,
        "inspect_fire_shutdown_state",
        lambda: fake_inspection,
    )
    banner = build_fire_shutdown_banner(ctx, is_admin=True)
    assert banner is not None
    assert_matches_typeddict(banner, FireShutdownBannerPayload, label="fallback_banner")
    assert banner["origin_zone"] == "growbox"
    assert banner["requires_unavailable_confirm"] is True
    assert "entity_id" not in banner

    # Alert list places fire_shutdown before any other error alert.
    alerts = build_active_growbox_alerts(
        ctx,
        data=entry.runtime_data.coordinator.data,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    assert alerts[0]["kind"] == "fire_shutdown"


async def test_settings_hub_rows_and_wiring_include_fire_detectors_only_when_configured(
    hass: HomeAssistant,
) -> None:
    """Settings Hub displays tent & room fire detectors only when configured and lists them in wiring."""
    hass.states.async_set("sensor.room_t", "21.0")
    hass.states.async_set("sensor.room_rh", "50.0")
    hass.states.async_set("binary_sensor.tent_smoke", "off", {"friendly_name": "Tent Smoke"})
    hass.states.async_set("binary_sensor.room_smoke", "off", {"friendly_name": "Room Smoke"})

    # 1. Without fire detectors -> rows omitted cleanly.
    plain_entry = await _setup_fire_tent(
        hass,
        "Plain Settings Tent",
        subentries_data=[
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Plain Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_rh"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Plain Room",
                unique_id="lung_room_plain",
            )
        ],
    )
    plain_cat = build_settings_catalog_response(hass, growbox="Plain Settings Tent", language="en")
    plain_gb = next(g for g in plain_cat["growboxes"] if g["entry_id"] == plain_entry.entry_id)
    plain_row_keys = {r["key"] for grp in plain_gb["groups"] for r in grp["rows"]}
    assert "fire_detectors" not in plain_row_keys
    assert "lung_room_fire_detectors" not in plain_row_keys
    assert all(s["metric"] != "fire_detector" for s in plain_gb["hardware_wiring"]["sensors"])

    # 2. With fire detectors -> rows and wiring include both tent and room detectors.
    fire_entry = await _setup_fire_tent(
        hass,
        "Fire Settings Tent",
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]},
        subentries_data=[
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Fire Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_rh"],
                    CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.room_smoke"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Fire Room",
                unique_id="lung_room_fire",
            )
        ],
    )
    fire_cat = build_settings_catalog_response(hass, growbox="Fire Settings Tent", language="en")
    fire_gb = next(g for g in fire_cat["growboxes"] if g["entry_id"] == fire_entry.entry_id)
    groups_by_key = {grp["key"]: grp for grp in fire_gb["groups"]}
    sensor_rows = {r["key"]: r for r in groups_by_key["sensors_placement"]["rows"]}
    lung_rows = {r["key"]: r for r in groups_by_key["lung_room"]["rows"]}

    assert "fire_detectors" in sensor_rows
    assert sensor_rows["fire_detectors"]["value_display"] == "Tent Smoke"
    assert "lung_room_fire_detectors" in lung_rows
    assert lung_rows["lung_room_fire_detectors"]["value_display"] == "Room Smoke"

    wiring = fire_gb["hardware_wiring"]
    assert any(
        s["entity_id"] == "binary_sensor.tent_smoke" and s["metric"] == "fire_detector"
        for s in wiring["sensors"]
    )
    lung_sub_wiring = next(
        sub for sub in wiring["subentries"] if sub["subentry_type"] == SUBENTRY_TYPE_LUNG_ROOM
    )
    assert "binary_sensor.room_smoke" in lung_sub_wiring["entity_ids"]
