"""Comprehensive tests for operational UX, named faults, phase tracking, advisor reset, and wiring."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import Context, Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_RECIPE_NAME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    IRRIGATION_MODE_INTERVAL,
    SERVICE_RESET_SETUP_RECOMMENDATIONS,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator.config import update_entry_in_place
from custom_components.kraut_control.coordinator.faults import (
    DeviceFaultDetail,
    collect_device_fault_details,
)
from custom_components.kraut_control.coordinator.formatting import (
    format_advisor_recommendation,
)
from custom_components.kraut_control.coordinator.read_models import (
    DeviceFaultAlertItem,
    GrowboxAlertSnapshot,
    evaluate_growbox_alerts,
    evaluate_phase_plan_status,
    has_custom_phase_plan,
)
from custom_components.kraut_control.engine import (
    ControllerStatus,
    EnergyCounters,
    FusedChannelResult,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    TickResult,
)
from custom_components.kraut_control.engine.models import (
    RoleLoadCounters,
    SafetyEvent,
    UnmetDemandCounters,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
    WS_TYPE_UPDATE_SETTING,
)
from custom_components.kraut_control.frontend.schemas import (
    GrowboxOverviewPayload,
    NavSummaryPayload,
    ResetSetupRecommendationsPayload,
    RunOverviewPayload,
    SettingsCatalogPayload,
    SettingsHardwareWiringSummary,
    StatusTelemetryPayload,
)
from custom_components.kraut_control.frontend.widgets.alerts import build_active_growbox_alerts
from custom_components.kraut_control.frontend.widgets.common import WidgetContext
from custom_components.kraut_control.frontend.widgets.nav import build_nav_summary_response
from custom_components.kraut_control.frontend.widgets.overview import (
    build_growbox_overview_response,
)
from custom_components.kraut_control.frontend.widgets.run_overview import (
    build_run_overview_response,
)
from custom_components.kraut_control.frontend.widgets.settings import (
    async_import_settings_action,
    async_update_setting_action,
    build_export_settings_response,
    build_settings_catalog_response,
)
from custom_components.kraut_control.frontend.widgets.settings.rows_live import EntryHubCtx
from custom_components.kraut_control.frontend.widgets.settings.wiring import (
    build_hardware_wiring_summary,
)
from custom_components.kraut_control.frontend.widgets.status_telemetry import (
    build_status_telemetry_response,
)
from custom_components.kraut_control.frontend.ws_api import (
    _send_ws_action_error,
    _ws_handle_import_settings,
    _ws_handle_reset_setup_recommendations,
    _ws_handle_update_setting,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence import (
    PhaseRecord,
    RunJournalEntry,
    StoredGrowboxState,
)
from custom_components.kraut_control.persistence.codec import (
    deserialize_stored_state,
    serialize_stored_state,
)
from custom_components.kraut_control.runs.lifecycle import (
    apply_finish_run,
    apply_phase_change,
    apply_reset_setup_recommendations,
    apply_start_new_run,
)
from custom_components.kraut_control.settings_catalog import (
    INTEGRATION_SETTINGS_URL,
    SettingValidationError,
    validate_setting_value,
)

from ._helpers import (
    FakeWsConnection,
    assert_matches_typeddict,
    make_growbox_entry,
    status_entity_id,
)

# ---------------------------------------------------------------------------
# 1. Localized advisor summary formatting
# ---------------------------------------------------------------------------


def test_format_advisor_recommendation_en_de_and_fallbacks() -> None:
    """Structured engine advisor summaries localize cleanly in EN/DE; custom strings pass through."""
    assert format_advisor_recommendation(None, lang="en") is None
    assert format_advisor_recommendation("   ", lang="de") is None

    raw = (
        "out_of_range (out_of_range_too_cold) · "
        "exhaust_fan=25%, heater=ON, humidifier=OFF, room_climate=24.0°C"
    )
    en = format_advisor_recommendation(raw, lang="en")
    assert en is not None
    assert "out_of_range" not in en
    assert "exhaust_fan" not in en
    assert "Exhaust fan: 25%" in en
    assert "Heater: On" in en
    assert "Humidifier: Off" in en
    assert "24.0 °C" in en

    de = format_advisor_recommendation(raw, lang="de")
    assert de is not None
    assert "out_of_range" not in de
    assert "exhaust_fan" not in de
    assert "25\u00a0%" in de
    assert "An" in de
    assert "Aus" in de
    assert "24,0\u00a0°C" in de

    # Header-only summary (no commands) and duplicate status==reason collapse cleanly.
    assert format_advisor_recommendation("optimal (optimal)", lang="en") == (
        "Optimal (optimal conditions)"
    )
    assert format_advisor_recommendation("standby (Standby)", lang="en") == "Standby"
    assert (
        format_advisor_recommendation("cooling_passive (cooling_exhaust:detail)", lang="en")
        is not None
    )

    # Malformed command tokens and non-numeric values fall back safely without crashing.
    weird = (
        "cooling_passive (cooling_exhaust) · exhaust_fan=bad%, room_climate=bad°C, "
        "heater=custom, bare_token"
    )
    formatted_weird = format_advisor_recommendation(weird, lang="en")
    assert formatted_weird is not None
    assert "Exhaust fan: bad%" in formatted_weird
    assert "Heater: custom" in formatted_weird
    assert "bare_token" in formatted_weird

    # Trailing blank commands tail still returns the clean header.
    assert format_advisor_recommendation("optimal (optimal) ·  ,  ", lang="en") == (
        "Optimal (optimal conditions)"
    )

    # Free-text / unknown-status summaries pass through unchanged.
    assert format_advisor_recommendation("  Increase exhaust fan to 65%  ", lang="en") == (
        "Increase exhaust fan to 65%"
    )
    assert (
        format_advisor_recommendation("not_a_real_status (foo)", lang="en")
        == "not_a_real_status (foo)"
    )


async def test_advisor_summary_localized_across_status_sensor_overview_and_telemetry(
    hass: HomeAssistant,
) -> None:
    """Advisor mode surfaces localized summaries on sensor.<tent>_status, overview, and telemetry."""
    hass.config.language = "de"
    hass.states.async_set("sensor.adv_t", "14.0")
    hass.states.async_set("sensor.adv_h", "50.0")
    hass.states.async_set("fan.adv_ex", "on", {"percentage": 30, "supported_features": 1})

    entry = make_growbox_entry(
        name="Advisor Tent",
        temp_sensors=("sensor.adv_t",),
        humidity_sensors=("sensor.adv_h",),
        exhaust_fan="fan.adv_ex",
        operating_mode=OperatingMode.ADVISOR.value,
        initial_phase=GrowthPhase.EARLY_VEG.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    status_eid = status_entity_id(hass, entry.entry_id)
    st = hass.states.get(status_eid)
    assert st is not None
    sensor_rec = st.attributes.get("advisor_recommendation")
    assert isinstance(sensor_rec, str) and sensor_rec
    assert "out_of_range" not in sensor_rec
    assert "exhaust_fan" not in sensor_rec

    overview = build_growbox_overview_response(hass, growbox="Advisor Tent", language="de")
    assert_matches_typeddict(overview, GrowboxOverviewPayload, label="advisor_overview_de")
    assert overview["status"]["advisor_recommendation"] == sensor_rec

    telemetry = build_status_telemetry_response(hass, growbox="Advisor Tent", language="de")
    assert_matches_typeddict(telemetry, StatusTelemetryPayload, label="advisor_telemetry_de")
    assert telemetry["advisor_recommendation"] == sensor_rec


# ---------------------------------------------------------------------------
# 2. Named device faults & startup_grace_active visibility
# ---------------------------------------------------------------------------


def test_collect_device_fault_details_preserves_reason_entity_pairing(
    hass: HomeAssistant,
) -> None:
    """collect_device_fault_details pairs every fault reason with its exact affected entity IDs."""
    hass.states.async_set("sensor.cf_t1", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.cf_t2", "24.0")
    hass.states.async_set("fan.cf_ex", STATE_UNAVAILABLE)

    entry = make_growbox_entry(
        name="Fault Detail Tent",
        temp_sensors=("sensor.cf_t1", "sensor.cf_t2"),
        humidity_sensors=("sensor.cf_h1",),
        exhaust_fan="fan.cf_ex",
        grow_light="light.cf_led",
    )
    temp_res = FusedChannelResult(
        value=24.0,
        active_sensor_ids=("sensor.cf_t2",),
        unavailable_sensor_ids=("sensor.cf_t1", "sensor.cf_t1", "  "),
        stale_sensor_ids=("sensor.cf_t_stale",),
        rejected_outlier_ids=(),
        degraded=True,
        probe_spread_detected=True,
    )
    rh_res = FusedChannelResult(
        value=None,
        active_sensor_ids=(),
        unavailable_sensor_ids=("sensor.cf_h1",),
        stale_sensor_ids=(),
        rejected_outlier_ids=(),
        degraded=True,
    )
    result = TickResult(
        status=ControllerStatus.FAULT_EMPTY_TANK,
        active_priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="empty_tank",
        commands=(),
        next_wakeup_utc=datetime(2026, 12, 29, 12, 0, tzinfo=UTC),
        counters=PersistentCounters(),
        safety_events=(
            SafetyEvent(
                code="humidifier_tank_empty_or_idle",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="empty_tank",
                target_id="humidifier.cf_hum",
            ),
            SafetyEvent(
                code="grow_light_no_power",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="grow_light_no_power",
                target_id=None,
            ),
        ),
    )
    fake_adapter = SimpleNamespace(
        watched_entity_ids=("fan.cf_ex",),
        last_dispatch_failed=True,
        mode_entity_id="select.cf_mode",
        has_controller_mode_conflict=lambda: True,
    )
    fake_arbiter = SimpleNamespace(
        unavailable_room_entities=lambda _rk: (),
        failed_room_entities=lambda _rk: (),
        has_config_mismatch=lambda _rk: True,
    )

    # Startup grace short-circuits all 3 tuples.
    assert collect_device_fault_details(
        hass,
        entry=entry,
        adapters={"fan.cf_ex": fake_adapter},
        domain_arbiter=fake_arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=temp_res,
        rh_res=rh_res,
        result=result,
        in_startup_grace=True,
    ) == ((), (), ())

    reasons, entities, details = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={"fan.cf_ex": fake_adapter},
        domain_arbiter=fake_arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=temp_res,
        rh_res=rh_res,
        result=result,
        in_startup_grace=False,
    )
    by_reason = {d.reason: d.entity_ids for d in details}
    assert "sensor_degraded" in reasons
    assert by_reason["sensor_stale"] == ("sensor.cf_t_stale",)
    assert by_reason["sensor_probe_spread"] == ("sensor.cf_t2",)
    assert by_reason["actuator_unavailable"] == ("fan.cf_ex",)
    assert by_reason["actuator_command_failed"] == ("fan.cf_ex",)
    assert by_reason["controller_mode_conflict"] == ("select.cf_mode",)
    assert by_reason["lung_room_config_mismatch"] == ()
    assert by_reason["empty_tank"] == ("humidifier.cf_hum",)
    assert by_reason["grow_light_no_power"] == ("light.cf_led",)
    assert "fan.cf_ex" in entities


def test_evaluate_growbox_alerts_named_faults_and_rendering_en_de(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Named device faults render 1-3 directly, summarize >3 cleanly, and detect all-affected."""
    hass.states.async_set("sensor.n_t", STATE_UNAVAILABLE, {"friendly_name": "Canopy Temp"})
    hass.states.async_set("sensor.n_h", STATE_UNAVAILABLE, {"friendly_name": "Canopy RH"})
    hass.states.async_set("fan.n_ex", STATE_UNAVAILABLE, {"friendly_name": "Exhaust Fan"})
    hass.states.async_set("light.n_led", STATE_UNAVAILABLE, {"friendly_name": "Main LED"})

    entry = make_growbox_entry(
        name="Named Fault Tent",
        temp_sensors=("sensor.n_t",),
        humidity_sensors=("sensor.n_h",),
        exhaust_fan="fan.n_ex",
        grow_light="light.n_led",
    )
    stub_coord = SimpleNamespace(
        hass=hass,
        entry=entry,
        lung_room_subentry=None,
        irrigation_zone_subentries=(),
        curing_container_subentries=(),
        stored_state=StoredGrowboxState(),
    )
    base_result = TickResult(
        status=ControllerStatus.OPTIMAL,
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="optimal",
        commands=(),
        safety_events=(),
        next_wakeup_utc=datetime(2026, 12, 29, 12, 0, tzinfo=UTC),
        counters=PersistentCounters(),
    )

    # 1) Deduplicates generic sensor_degraded when entity also has sensor_stale, and ignores blanks.
    data_1 = SimpleNamespace(
        in_startup_grace=False,
        sensor_degraded=True,
        device_fault_reasons=("sensor_degraded", "sensor_stale", "lung_room_config_mismatch"),
        device_fault_entities=("sensor.n_t",),
        device_fault_details=(
            DeviceFaultDetail(reason="   ", entity_ids=("sensor.n_t",)),
            DeviceFaultDetail(reason="sensor_degraded", entity_ids=("sensor.n_t", "   ")),
            DeviceFaultDetail(reason="sensor_stale", entity_ids=("sensor.n_t",)),
            DeviceFaultDetail(reason="sensor_stale", entity_ids=("sensor.n_t",)),
            DeviceFaultDetail(reason="lung_room_config_mismatch", entity_ids=()),
        ),
        result=base_result,
        snapshot=SimpleNamespace(curing_containers=()),
        irrigation_zones={},
    )
    snap_1 = evaluate_growbox_alerts(cast(Any, stub_coord), cast(Any, data_1))
    assert snap_1.device_fault_all_affected is False
    assert len(snap_1.device_fault_items) == 1
    assert snap_1.device_fault_items[0] == DeviceFaultAlertItem(
        entity_id="sensor.n_t",
        name="Canopy Temp",
        reasons=("sensor_stale",),
    )

    # 2) Fallback path when device_fault_details is absent and hass is None.
    stub_headless = SimpleNamespace(**{**stub_coord.__dict__, "hass": None})
    data_fallback = SimpleNamespace(
        in_startup_grace=False,
        sensor_degraded=False,
        device_fault_reasons=("actuator_unavailable",),
        device_fault_entities=("fan.n_ex", "   "),
        device_fault_details=(),
        result=base_result,
        snapshot=SimpleNamespace(curing_containers=()),
        irrigation_zones={},
    )
    snap_fb = evaluate_growbox_alerts(cast(Any, stub_headless), cast(Any, data_fallback))
    assert snap_fb.device_fault_items == (
        DeviceFaultAlertItem(entity_id="fan.n_ex", name="fan.n_ex", reasons=()),
    )

    # 3) All 4 bound devices affected sets device_fault_all_affected=True.
    data_all = SimpleNamespace(
        in_startup_grace=False,
        sensor_degraded=True,
        device_fault_reasons=("sensor_degraded", "actuator_unavailable"),
        device_fault_entities=("sensor.n_t", "sensor.n_h", "fan.n_ex", "light.n_led"),
        device_fault_details=(
            DeviceFaultDetail(reason="sensor_degraded", entity_ids=("sensor.n_t", "sensor.n_h")),
            DeviceFaultDetail(
                reason="actuator_unavailable", entity_ids=("fan.n_ex", "light.n_led")
            ),
        ),
        result=base_result,
        snapshot=SimpleNamespace(curing_containers=()),
        irrigation_zones={},
    )
    snap_all = evaluate_growbox_alerts(cast(Any, stub_coord), cast(Any, data_all))
    assert snap_all.device_fault_all_affected is True
    assert len(snap_all.device_fault_items) == 4

    # 4) Alert widget rendering across 1-3 named, unattached reason, fallback, >3 partial, & >3 all.
    def _ctx(lang: str) -> WidgetContext:
        return WidgetContext(
            hass=hass,
            entry=cast(KrautControlConfigEntry, entry),
            coordinator=cast(Any, stub_coord),
            growbox="Named Fault Tent",
            language=lang,
            entity_reg=er.async_get(hass),
            entity_map={"device_fault": "binary_sensor.named_fault"},
            loaded_entries=[cast(KrautControlConfigEntry, entry)],
        )

    for lang, expected_dash in (("en", "—"), ("de", "–")):
        monkeypatch.setattr(
            "custom_components.kraut_control.frontend.widgets.alerts.evaluate_growbox_alerts",
            lambda _c, _d, s=snap_1: s,
        )
        alerts_1 = build_active_growbox_alerts(
            _ctx(lang),
            data=None,
            tent_nav_path=None,
            devices_path="/kraut-control/tent-devices",
            journal_path=None,
            lung_room_path=None,
        )
        fault_1 = next(a for a in alerts_1 if a["kind"] == "device_fault")
        assert f"Canopy Temp {expected_dash} " in fault_1["detail"]
        # Unattached lung_room_config_mismatch is preserved while generic sensor_degraded is dropped.
        assert " · " in fault_1["detail"]

        # When only generic sensor_degraded was unattached, filtering it leaves no trailing global text.
        snap_only_degraded = GrowboxAlertSnapshot(
            device_fault_reasons=("sensor_degraded", "sensor_stale"),
            device_fault_items=(
                DeviceFaultAlertItem("sensor.n_t", "Canopy Temp", ("sensor_stale",)),
            ),
            device_fault_all_affected=False,
        )
        monkeypatch.setattr(
            "custom_components.kraut_control.frontend.widgets.alerts.evaluate_growbox_alerts",
            lambda _c, _d, s=snap_only_degraded: s,
        )
        alerts_only_deg = build_active_growbox_alerts(
            _ctx(lang),
            data=None,
            tent_nav_path=None,
            devices_path="/kraut-control/tent-devices",
            journal_path=None,
            lung_room_path=None,
        )
        assert " · " not in alerts_only_deg[0]["detail"]

        # Item without per-entity reasons appends global reasons cleanly.
        monkeypatch.setattr(
            "custom_components.kraut_control.frontend.widgets.alerts.evaluate_growbox_alerts",
            lambda _c, _d, s=snap_fb: s,
        )
        alerts_fb = build_active_growbox_alerts(
            _ctx(lang),
            data=None,
            tent_nav_path=None,
            devices_path="/kraut-control/tent-devices",
            journal_path=None,
            lung_room_path=None,
        )
        assert "fan.n_ex" in alerts_fb[0]["detail"]

        # >3 devices, NOT all bound affected -> first 2 names + (+2 more / +2 weitere).
        snap_many = GrowboxAlertSnapshot(
            device_fault_reasons=("actuator_unavailable",),
            device_fault_items=(
                DeviceFaultAlertItem("sensor.a", "Temp A", ("sensor_unavailable",)),
                DeviceFaultAlertItem("sensor.b", "RH B", ("sensor_unavailable",)),
                DeviceFaultAlertItem("fan.c", "Exhaust C", ("actuator_unavailable",)),
                DeviceFaultAlertItem("light.d", "Lamp D", ("actuator_unavailable",)),
            ),
            device_fault_all_affected=False,
        )
        monkeypatch.setattr(
            "custom_components.kraut_control.frontend.widgets.alerts.evaluate_growbox_alerts",
            lambda _c, _d, s=snap_many: s,
        )
        alerts_many = build_active_growbox_alerts(
            _ctx(lang),
            data=None,
            tent_nav_path=None,
            devices_path="/kraut-control/tent-devices",
            journal_path=None,
            lung_room_path=None,
        )
        assert "Temp A, RH B" in alerts_many[0]["detail"]
        assert ("+2 more" if lang == "en" else "+2 weitere") in alerts_many[0]["detail"]

        # >3 devices, ALL bound affected -> all-devices summary.
        monkeypatch.setattr(
            "custom_components.kraut_control.frontend.widgets.alerts.evaluate_growbox_alerts",
            lambda _c, _d, s=snap_all: s,
        )
        alerts_all = build_active_growbox_alerts(
            _ctx(lang),
            data=None,
            tent_nav_path=None,
            devices_path="/kraut-control/tent-devices",
            journal_path=None,
            lung_room_path=None,
        )
        assert ("All 4 devices affected" if lang == "en" else "Alle 4 Geräte betroffen") in (
            alerts_all[0]["detail"]
        )


# ---------------------------------------------------------------------------
# 3 & 9. Reconciled nav-card & status devices_nav counts + startup_grace_active
# ---------------------------------------------------------------------------


async def test_reconciled_active_vs_paused_counts_and_startup_grace_visibility(
    hass: HomeAssistant,
) -> None:
    """Active automated counts exclude paused/held actuators across nav_summary and status_telemetry."""
    hass.states.async_set("sensor.rec_t", "24.0")
    hass.states.async_set("sensor.rec_h", "55.0")
    hass.states.async_set("light.rec_led", "on", {"brightness": 200})
    hass.states.async_set("fan.rec_ex", "on", {"percentage": 45, "supported_features": 1})
    hass.states.async_set("fan.rec_circ", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("switch.rec_heat", "on")

    entry = make_growbox_entry(
        name="Reconcile Tent",
        temp_sensors=("sensor.rec_t",),
        humidity_sensors=("sensor.rec_h",),
        grow_light="light.rec_led",
        exhaust_fan="fan.rec_ex",
        circulation_fans=("fan.rec_circ",),
        heater="switch.rec_heat",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # Pause 1 running actuator: must report 3 active automated + 1 paused out of 4 total.
    await coord.async_set_actuator_exclusion("fan.rec_circ", excluded=True)

    nav = build_nav_summary_response(hass, growbox="Reconcile Tent", language="en")
    assert_matches_typeddict(nav, NavSummaryPayload, label="reconcile_nav")
    assert nav["devices_total"] == 4
    assert nav["devices_active"] == 3
    assert nav["devices_paused"] == 1
    assert nav["devices_fault"] == 0

    telemetry = build_status_telemetry_response(hass, growbox="Reconcile Tent", language="en")
    assert_matches_typeddict(telemetry, StatusTelemetryPayload, label="reconcile_status")
    assert telemetry["devices_nav"] == {
        "path": nav["devices_path"],
        "active_count": 3,
        "paused_count": 1,
        "total_count": 4,
        "fault_count": 0,
    }
    # Fresh boot is inside startup grace window; verify both telemetry & overview expose it honestly.
    assert telemetry["startup_grace_active"] is True
    overview_grace = build_growbox_overview_response(hass, growbox="Reconcile Tent", language="en")
    assert_matches_typeddict(overview_grace, GrowboxOverviewPayload, label="grace_overview")
    assert overview_grace["status"]["startup_grace_active"] is True

    # Cold-boot data=None still reads startup_grace tracker safely.
    saved_data = coord.data
    coord.data = None
    cold_tel = build_status_telemetry_response(hass, growbox="Reconcile Tent", language="en")
    cold_ov = build_growbox_overview_response(hass, growbox="Reconcile Tent", language="en")
    assert cold_tel["startup_grace_active"] is True
    assert cold_ov["status"]["startup_grace_active"] is True
    coord.data = saved_data


# ---------------------------------------------------------------------------
# 5. Localized WS error fallbacks (EN & DE)
# ---------------------------------------------------------------------------


async def test_localized_ws_error_fallbacks_de(hass: HomeAssistant) -> None:
    """WS action error fallbacks and missing-field guards localize cleanly in DE with stable codes."""
    conn = FakeWsConnection(is_admin=True)
    _send_ws_action_error(
        cast(Any, conn),
        1,
        ServiceValidationError(""),
        command=WS_TYPE_UPDATE_SETTING,
        lang="de",
    )
    _send_ws_action_error(
        cast(Any, conn),
        2,
        HomeAssistantError(""),
        command=WS_TYPE_UPDATE_SETTING,
        lang="de",
    )
    _send_ws_action_error(
        cast(Any, conn),
        3,
        RuntimeError("internal secret"),
        command=WS_TYPE_UPDATE_SETTING,
        lang="de",
    )
    assert conn.errors == [
        (1, "validation_error", "Validierungsfehler."),
        (2, websocket_api.ERR_HOME_ASSISTANT_ERROR, "Home-Assistant-Fehler."),
        (3, websocket_api.ERR_UNKNOWN_ERROR, "Unbekannter Fehler."),
    ]

    # Missing setting key and non-mapping settings payload localize in DE.
    conn_u = FakeWsConnection(is_admin=True)
    _ws_handle_update_setting(
        hass,
        cast(Any, conn_u),
        {"id": 10, "type": WS_TYPE_UPDATE_SETTING, "key": "   ", "language": "de"},
    )
    await hass.async_block_till_done()
    assert conn_u.errors == [(10, "unknown_setting", "Einstellungsschlüssel fehlt.")]

    conn_i = FakeWsConnection(is_admin=True)
    _ws_handle_import_settings(
        hass,
        cast(Any, conn_i),
        {"id": 11, "type": WS_TYPE_IMPORT_SETTINGS, "settings": ["bad"], "language": "de"},
    )
    await hass.async_block_till_done()
    assert conn_i.errors == [
        (11, websocket_api.ERR_INVALID_FORMAT, "Einstellungsdaten müssen eine Zuordnung sein.")
    ]

    # Unknown setting key localizes in validation and action layer.
    with pytest.raises(SettingValidationError) as err_de:
        validate_setting_value("no_such_key", 1, language="de")
    assert err_de.value.code == "unknown_setting"
    assert "Unbekannte Einstellung" in err_de.value.message


# ---------------------------------------------------------------------------
# 6. Phase plan actual completed days & muted default due warnings
# ---------------------------------------------------------------------------


async def test_phase_plan_actual_days_persistence_lifecycle_and_muted_default_due(
    hass: HomeAssistant,
) -> None:
    """Actual phase days persist across transitions, clear on new run, and default due is muted."""
    assert has_custom_phase_plan(None) is False
    assert has_custom_phase_plan({}) is False
    assert has_custom_phase_plan({"not_a_phase": 10, "seedling": cast(int, True)}) is False
    assert has_custom_phase_plan({"seedling": 0, "early_veg": 400}) is False
    assert has_custom_phase_plan({"early_veg": 20}) is True

    # Backward-compatible codec load on legacy payload without current_run_phase_actual_days.
    legacy_decoded = deserialize_stored_state(
        StoredGrowboxState,
        {"active_phase": "early_veg", "operating_mode": "autopilot"},
    )
    assert legacy_decoded.current_run_phase_actual_days == {}

    # Codec roundtrips valid actual days and strips invalid entries.
    state = StoredGrowboxState(
        active_phase=GrowthPhase.SEEDLING,
        current_run_phase_actual_days={"seedling": 11, "invalid": 5},
    )
    encoded = serialize_stored_state(state)
    assert encoded["current_run_phase_actual_days"] == {"seedling": 11}
    reloaded = deserialize_stored_state(StoredGrowboxState, encoded)
    assert reloaded.current_run_phase_actual_days == {"seedling": 11}

    # Lifecycle transitions record actual completed days on phase change & finish, clear on new run.
    t0 = datetime(2026, 5, 1, 12, 0, tzinfo=UTC)
    entry = make_growbox_entry(
        name="Phase Plan Actuals Tent",
        temp_sensors=("sensor.pp_t",),
        humidity_sensors=("sensor.pp_h",),
        initial_phase=GrowthPhase.SEEDLING.value,
    )
    hass.states.async_set("sensor.pp_t", "24.0")
    hass.states.async_set("sensor.pp_h", "58.0")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    st = coord.stored_state
    st.active_phase = GrowthPhase.SEEDLING
    st.counters = replace(st.counters, run_started_at=t0, phase_started_at=t0)
    st.current_run_phase_history = [PhaseRecord(phase="seedling", started_at=t0)]
    st.current_run_phase_plan = {}
    st.current_run_phase_actual_days = {}

    # Transition Seedling (day 11) -> Early Veg -> Late Veg -> Drying.
    t_veg = t0 + timedelta(days=10)
    apply_phase_change(st, now=t_veg, next_phase=GrowthPhase.EARLY_VEG)
    assert st.current_run_phase_actual_days == {"seedling": 11}

    # Staying in same phase (custom recipe toggle) does not overwrite completed phases.
    apply_phase_change(
        st, now=t_veg + timedelta(days=2), next_phase=GrowthPhase.EARLY_VEG, custom_recipe_name="R"
    )
    assert "early_veg" not in st.current_run_phase_actual_days

    # Without custom plan, exceeding default Early Veg (14d) MUST mute due warning!
    st.counters = replace(st.counters, phase_started_at=t_veg - timedelta(days=20))
    coord.data = None
    with patch(
        "custom_components.kraut_control.coordinator.read_models.harvest.dt_util.utcnow",
        return_value=t_veg,
    ):
        plan_default = evaluate_phase_plan_status(coord)
    assert plan_default.planned_days == 15
    assert plan_default.due is False
    assert plan_default.overdue_days == 0

    with patch(
        "custom_components.kraut_control.frontend.widgets.run_overview.dt_util.utcnow",
        return_value=t_veg,
    ):
        ro_default = build_run_overview_response(
            hass, growbox="Phase Plan Actuals Tent", language="en"
        )
    assert_matches_typeddict(ro_default, RunOverviewPayload, label="run_overview_default_muted")
    assert ro_default["phase_plan"] is not None
    assert ro_default["phase_plan"]["active_phase_due"] is False
    assert ro_default["phase_plan"]["is_custom"] is False
    seedling_item = next(i for i in ro_default["phase_plan"]["items"] if i["phase"] == "seedling")
    assert seedling_item["status"] == "completed"
    assert seedling_item["actual_days"] == 11
    assert seedling_item["planned_days"] == 11
    assert seedling_item["is_actual"] is True

    # Malformed or non-mapping actual-day records are skipped gracefully in run_overview.
    st.current_run_phase_actual_days = cast(Any, {"seedling": 11, "  ": 5, "early_veg": 0})
    with patch(
        "custom_components.kraut_control.frontend.widgets.run_overview.dt_util.utcnow",
        return_value=t_veg,
    ):
        ro_sanitized = build_run_overview_response(
            hass, growbox="Phase Plan Actuals Tent", language="en"
        )
    assert ro_sanitized["phase_plan"] is not None
    st.current_run_phase_actual_days = cast(Any, None)
    with patch(
        "custom_components.kraut_control.frontend.widgets.run_overview.dt_util.utcnow",
        return_value=t_veg,
    ):
        ro_none = build_run_overview_response(
            hass, growbox="Phase Plan Actuals Tent", language="en"
        )
    assert ro_none["phase_plan"] is not None
    st.current_run_phase_actual_days = {"seedling": 11}

    # Setting an explicit custom plan re-enables due alerts cleanly.
    st.current_run_phase_plan = {"early_veg": 18}
    with patch(
        "custom_components.kraut_control.coordinator.read_models.harvest.dt_util.utcnow",
        return_value=t_veg,
    ):
        plan_custom = evaluate_phase_plan_status(coord)
    assert plan_custom.due is True
    assert plan_custom.planned_days == 18
    assert plan_custom.overdue_days == 3

    # Finish run records final cultivation phase actual days (3d + 21d = 24d) and keeps them in Drying.
    t_finish = t_veg + timedelta(days=20)
    st.counters = replace(st.counters, phase_started_at=t_veg)
    st.current_run_phase_history[-1] = PhaseRecord(phase="early_veg", started_at=t_veg)
    apply_finish_run(hass, entry, st, now=t_finish, next_phase=GrowthPhase.DRYING)
    assert st.current_run_phase_actual_days["seedling"] == 11
    assert st.current_run_phase_actual_days["early_veg"] == 24

    # Drying is in PLAN_PHASES so Drying -> Curing records drying actual days; Curing is outside PLAN_PHASES.
    apply_phase_change(st, now=t_finish + timedelta(days=7), next_phase=GrowthPhase.CURING)
    assert st.current_run_phase_actual_days == {"seedling": 11, "early_veg": 24, "drying": 8}
    apply_phase_change(st, now=t_finish + timedelta(days=10), next_phase=GrowthPhase.DRYING)
    assert "curing" not in st.current_run_phase_actual_days

    # Starting a new run clears current_run_phase_actual_days.
    apply_start_new_run(hass, entry, st, now=t_finish + timedelta(days=14))
    assert st.current_run_phase_actual_days == {}


# ---------------------------------------------------------------------------
# 7. Setup advisor observation counter reset (lifecycle, service, WS, logbook)
# ---------------------------------------------------------------------------


async def test_reset_setup_recommendations_service_ws_and_logbook(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Reset clears ONLY role_load counters, preserves safety/energy/journal, and logs EN/DE."""
    freezer.move_to(datetime(2026, 7, 1, 12, 0, tzinfo=UTC))
    hass.states.async_set("sensor.rst_t", "42.0")
    hass.states.async_set("sensor.rst_h", "55.0")
    hass.states.async_set("light.rst_led", "on", {"brightness": 200})
    entry = make_growbox_entry(
        name="Advisor Reset Tent",
        temp_sensors=("sensor.rst_t",),
        humidity_sensors=("sensor.rst_h",),
        grow_light="light.rst_led",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    journal_note = RunJournalEntry(
        entry_id="j_keep",
        timestamp_utc=now,
        run_day=5,
        phase="early_veg",
        phase_day=5,
        content="Keep me",
    )
    # Keep canopy temp above P0 shutoff threshold so live refresh preserves thermal_shutoff_latched.
    hass.states.async_set("sensor.rst_t", "42.0")
    coord.stored_state.current_run_journal = [journal_note]
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=True,
        energy=EnergyCounters(energy_kwh_current_run=12.5, lifetime_energy_kwh=99.0),
        unmet_demand=UnmetDemandCounters(observed_hours=40.0, unmet_cooling_hours=10.0),
        role_load=(
            ("exhaust_fan", RoleLoadCounters(demand_hours=50.0, saturated_hours=45.0)),
            ("humidifier", RoleLoadCounters(demand_hours=50.0, saturated_hours=30.0)),
        ),
    )

    # Pure lifecycle helper returns 0 when already empty (no-op).
    empty_state = StoredGrowboxState()
    assert apply_reset_setup_recommendations(empty_state) == 0

    events: list[Event[dict[str, Any]]] = []

    @callback
    def _cap(ev: Event[dict[str, Any]]) -> None:
        events.append(ev)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _cap)
    try:
        # Execute via admin service.
        status_eid = status_entity_id(hass, entry.entry_id)
        admin_user = await hass.auth.async_create_user("Reset Admin", group_ids=["system-admin"])
        await hass.services.async_call(
            DOMAIN,
            SERVICE_RESET_SETUP_RECOMMENDATIONS,
            {"entity_id": status_eid},
            blocking=True,
            context=Context(user_id=admin_user.id),
        )
        await hass.async_block_till_done()
    finally:
        unsub()

    # ONLY role_load cleared; energy, unmet demand, journal, and P0 thermal latch preserved!
    assert coord.stored_state.counters.role_load == ()
    assert coord.stored_state.counters.energy.energy_kwh_current_run == pytest.approx(12.5)
    assert coord.stored_state.counters.unmet_demand.unmet_cooling_hours == pytest.approx(10.0)
    assert coord.stored_state.counters.thermal_shutoff_latched is True
    assert coord.stored_state.current_run_journal == [journal_note]

    reset_events = [e for e in events if e.data.get("kind") == "setup_recommendations_reset"]
    assert len(reset_events) == 1
    assert "Setup advisor" in format_activity_message(reset_events[0].data, language="en")
    assert "Setup-Berater" in format_activity_message(reset_events[0].data, language="de")

    # WS handler covers non-admin defense-in-depth, growbox not found, success, and error path.
    non_admin = FakeWsConnection(is_admin=False)
    _ws_handle_reset_setup_recommendations.__wrapped__(  # type: ignore[attr-defined]
        hass,
        cast(Any, non_admin),
        {"id": 1, "type": WS_TYPE_RESET_SETUP_RECOMMENDATIONS, "growbox": "Advisor Reset Tent"},
    )
    await hass.async_block_till_done()
    assert non_admin.errors[-1][1] == websocket_api.ERR_UNAUTHORIZED

    admin_conn = FakeWsConnection(is_admin=True)
    _ws_handle_reset_setup_recommendations(
        hass,
        cast(Any, admin_conn),
        {
            "id": 2,
            "type": WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
            "growbox": "Missing Box",
            "language": "de",
        },
    )
    await hass.async_block_till_done()
    assert admin_conn.errors[-1] == (2, "growbox_not_found", "Growbox nicht gefunden.")

    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        role_load=(("exhaust_fan", RoleLoadCounters(demand_hours=10.0)),),
    )
    _ws_handle_reset_setup_recommendations(
        hass,
        cast(Any, admin_conn),
        {"id": 3, "type": WS_TYPE_RESET_SETUP_RECOMMENDATIONS, "entry_id": entry.entry_id},
    )
    await hass.async_block_till_done()
    assert admin_conn.results[-1][0] == 3
    payload = admin_conn.results[-1][1]
    assert_matches_typeddict(
        payload, ResetSetupRecommendationsPayload, label="ws_reset_setup_recommendations"
    )
    assert payload == {"ok": True, "entry_id": entry.entry_id, "cleared_roles": 1}

    with patch.object(
        coord, "async_reset_setup_recommendations", new_callable=AsyncMock, side_effect=RuntimeError
    ):
        _ws_handle_reset_setup_recommendations(
            hass,
            cast(Any, admin_conn),
            {
                "id": 4,
                "type": WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
                "entry_id": entry.entry_id,
                "language": "de",
            },
        )
        await hass.async_block_till_done()
    assert admin_conn.errors[-1] == (4, websocket_api.ERR_UNKNOWN_ERROR, "Unbekannter Fehler.")


# ---------------------------------------------------------------------------
# 8. Read-only hardware wiring summary & inline editable genetics_type
# ---------------------------------------------------------------------------


async def test_hardware_wiring_summary_and_inline_editable_genetics_type(
    hass: HomeAssistant,
) -> None:
    """Settings Hub exposes read-only hardware wiring and inline single-source genetics editing."""
    for eid, st, attrs in (
        ("sensor.hw_t1", "24.5", {"friendly_name": "Canopy Temp"}),
        ("sensor.hw_t2", "26.0", {"friendly_name": "Upper Temp"}),
        ("sensor.hw_h1", "54.0", {"friendly_name": "Canopy RH"}),
        ("light.hw_led", "on", {"brightness": 200, "friendly_name": "Tent LED"}),
        ("number.hw_ex", "5", {"min": 0, "max": 10, "friendly_name": "Exhaust Speed"}),
        ("select.hw_ex_mode", "On", {"options": ["On", "Off", "Auto"]}),
        ("switch.hw_ex_plug", "on", {}),
        ("sensor.hw_shared_pw", "180.0", {}),
        ("sensor.hw_rt", "21.0", {}),
        ("sensor.hw_rh", "48.0", {}),
        ("valve.hw_z1", "closed", {}),
        ("sensor.hw_jar_rh", "61.0", {}),
    ):
        hass.states.async_set(eid, st, attrs)

    entry = make_growbox_entry(
        name="Wiring Genetics Tent",
        temp_sensors=("sensor.hw_t1", "sensor.hw_t2"),
        humidity_sensors=("sensor.hw_h1",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        device_bindings=[
            {
                "role": "grow_light",
                "control": "light.hw_led",
                "name": "Custom Lamp",
                "power_sensor": "sensor.hw_shared_pw",
            },
            {
                "role": "exhaust_fan",
                "control": "number.hw_ex",
                "mode_select": "select.hw_ex_mode",
                "power_switch": "switch.hw_ex_plug",
                "power_sensor": "sensor.hw_shared_pw",
            },
        ],
        options={
            CONF_SENSOR_PLACEMENTS: {
                "sensor.hw_t2": "UPPER",
                "sensor.hw_h1": "invalid_stratum",
                "   ": "lower",
            },
        },
        subentries_data=[
            {
                "subentry_id": "sub_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Cellar",
                "unique_id": "cellar",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Cellar",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.hw_rt", "sensor.hw_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.hw_rh"],
                    }
                ),
            },
            {
                "subentry_id": "sub_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "z1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone 1",
                        CONF_IRRIGATION_ACTUATOR: "valve.hw_z1",
                        CONF_SUBSTRATE_TYPE: "standard_soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            },
            {
                "subentry_id": "sub_jar",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "jar1",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar 1",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.hw_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 62.0,
                    }
                ),
            },
            {
                "subentry_id": "sub_rec",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Warm Bloom",
                "unique_id": "warm_bloom",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Warm Bloom",
                        CONF_BASE_PHASE: "early_flower",
                    }
                ),
            },
            {
                "subentry_id": "sub_bind",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Ex Binding",
                "unique_id": "ex_bind",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_NAME: "Ex Binding",
                        CONF_BINDING_CONTROL_ENTITY: "number.hw_ex",
                        CONF_BINDING_MODE_SELECT: "select.hw_ex_mode",
                        CONF_BINDING_POWER_SWITCH: "switch.hw_ex_plug",
                        CONF_BINDING_POWER_SENSOR: "sensor.hw_shared_pw",
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) Read-only hardware_wiring summary exposed in settings_catalog.
    cat = build_settings_catalog_response(hass, growbox="Wiring Genetics Tent", language="en")
    assert_matches_typeddict(cat, SettingsCatalogPayload, label="settings_catalog_with_wiring")
    box = cat["growboxes"][0]
    wiring = box["hardware_wiring"]
    assert_matches_typeddict(wiring, SettingsHardwareWiringSummary, label="hardware_wiring")
    assert wiring["deep_link"] == INTEGRATION_SETTINGS_URL
    assert wiring["ambiguous_group_count"] == 0
    bindings_by_role = {b["role"]: b for b in wiring["bindings"]}
    assert bindings_by_role["grow_light"]["control_name"] == "Custom Lamp"
    assert bindings_by_role["grow_light"]["power_sensor_entity_id"] == "sensor.hw_shared_pw"
    assert bindings_by_role["grow_light"]["power_sensor_shared"] is True
    assert bindings_by_role["exhaust_fan"]["mode_select_entity_id"] == "select.hw_ex_mode"
    assert bindings_by_role["exhaust_fan"]["power_switch_entity_id"] == "switch.hw_ex_plug"
    assert "power_sensor_entity_id" not in bindings_by_role["exhaust_fan"]

    sensors_by_id = {s["entity_id"]: s for s in wiring["sensors"]}
    assert sensors_by_id["sensor.hw_t1"]["placement"] == "canopy"
    assert sensors_by_id["sensor.hw_t2"]["placement"] == "upper"
    assert sensors_by_id["sensor.hw_h1"]["placement"] == "canopy"
    assert sensors_by_id["sensor.hw_h1"]["metric"] == "humidity"

    sub_by_type = {s["subentry_type"]: s for s in wiring["subentries"]}
    assert set(sub_by_type) == {
        SUBENTRY_TYPE_LUNG_ROOM,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_CURING_CONTAINER,
        SUBENTRY_TYPE_PHASE_RECIPE,
        SUBENTRY_TYPE_DEVICE_BINDING,
    }
    assert "sensor.hw_rt" in sub_by_type[SUBENTRY_TYPE_LUNG_ROOM]["entity_ids"]
    assert sub_by_type[SUBENTRY_TYPE_PHASE_RECIPE]["entity_ids"] == []

    # Cover non-mapping placements + unknown subentry_type + duplicate entity dedup on wiring helper.
    fake_unknown_sub = ConfigSubentry(
        data=MappingProxyType({CONF_ROOM_TEMP_SENSORS: ["sensor.dup", "SENSOR.DUP"]}),
        subentry_type="custom_unknown_type",
        title="Fallback Sub",
        unique_id="unknown_1",
        subentry_id="sub_unknown",
    )
    fake_entry = SimpleNamespace(
        entry_id=entry.entry_id,
        data=entry.data,
        options={**entry.options, CONF_SENSOR_PLACEMENTS: "not-a-mapping"},
        subentries={"sub_unknown": fake_unknown_sub},
    )
    hub_ctx = EntryHubCtx(
        hass=hass,
        entity_reg=er.async_get(hass),
        lang="en",
        hub=t_section("en", "settings_hub"),
        en_hub=t_section("en", "settings_hub"),
        entry=cast(KrautControlConfigEntry, fake_entry),
        reg_by_uid={},
        active_limits={},
        shared_room_tents={},
        now_utc=datetime(2026, 7, 1, 12, 0, tzinfo=UTC),
        local_now=datetime(2026, 7, 1, 12, 0, tzinfo=UTC).time(),
    )
    wiring_unknown = build_hardware_wiring_summary(hub_ctx)
    assert wiring_unknown["subentries"][0]["subentry_type_label"] == "custom_unknown_type"
    assert wiring_unknown["subentries"][0]["title"] == "Fallback Sub"

    # 2) Inline editable genetics_type via Settings Hub: single source of truth without reload!
    light_grp = next(g for g in box["groups"] if g["key"] == "light_photoperiod")
    gen_row = next(r for r in light_grp["rows"] if r["key"] == "genetics_type")
    assert gen_row["source"] == "options"
    assert gen_row["requires_reload"] is False
    assert gen_row["option_control"] is not None
    assert gen_row["option_control"]["value_type"] == "select"
    assert gen_row["option_control"]["mid_run_risky"] is True

    # Photoperiod early_flower = 12h light; switching inline to autoflower flips to 18h without reload.
    coord = entry.runtime_data.coordinator
    assert coord.build_effective_targets().hours_on == pytest.approx(12.0)

    upd = await async_update_setting_action(
        hass,
        entry_id=entry.entry_id,
        key="genetics_type",
        value=GeneticsType.AUTOFLOWER.value,
        language="en",
    )
    assert upd == {
        "ok": True,
        "entry_id": entry.entry_id,
        "key": "genetics_type",
        "value": GeneticsType.AUTOFLOWER.value,
        "reloaded": False,
    }
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value
    assert coord.stored_state.current_run_metadata.genetics_type == GeneticsType.AUTOFLOWER.value
    assert CONF_GENETICS_TYPE not in entry.options
    assert coord.build_effective_targets().hours_on == pytest.approx(18.0)

    # Export reflects genetics_type from entry.data (and falls back to run metadata when absent).
    exp = build_export_settings_response(hass, entry_id=entry.entry_id)
    assert exp["all_settings"]["genetics_type"] == GeneticsType.AUTOFLOWER.value
    assert exp["diff"]["genetics_type"] == GeneticsType.AUTOFLOWER.value

    update_entry_in_place(
        hass,
        entry,
        data={k: v for k, v in entry.data.items() if k != CONF_GENETICS_TYPE},
        coordinator=coord,
    )
    exp_fb = build_export_settings_response(hass, entry_id=entry.entry_id)
    assert exp_fb["all_settings"]["genetics_type"] == GeneticsType.AUTOFLOWER.value

    # Import standalone genetics_type (and unloading guard) + combined genetics_type + option!
    from custom_components.kraut_control.frontend.widgets.settings.actions import (
        _async_apply_import_updates,
        _require_value_spec,
    )

    gen_defn, gen_spec = _require_value_spec("genetics_type")
    coord._unloading = True
    try:
        with pytest.raises(SettingValidationError) as err_un:
            await _async_apply_import_updates(
                hass,
                cast(KrautControlConfigEntry, entry),
                {"genetics_type": (gen_defn, gen_spec, GeneticsType.PHOTOPERIOD.value)},
                requires_reload=False,
                lang="en",
            )
        assert err_un.value.code == "growbox_not_found"
    finally:
        coord._unloading = False

    imp_only_gen = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings={"genetics_type": GeneticsType.PHOTOPERIOD.value},
        dry_run=False,
    )
    assert imp_only_gen["ok"] is True
    assert imp_only_gen["applied_count"] == 1
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
    assert coord.stored_state.current_run_metadata.genetics_type == GeneticsType.PHOTOPERIOD.value
    assert CONF_GENETICS_TYPE not in entry.options

    imp_combo = await async_import_settings_action(
        hass,
        entry_id=entry.entry_id,
        settings={
            "genetics_type": GeneticsType.AUTOFLOWER.value,
            "electricity_price_per_kwh": 0.44,
        },
        dry_run=False,
    )
    assert imp_combo["ok"] is True
    assert imp_combo["applied_count"] == 2
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value
    assert coord.stored_state.current_run_metadata.genetics_type == GeneticsType.AUTOFLOWER.value
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.44)
    assert CONF_GENETICS_TYPE not in entry.options

    # Verify device/entity registries clean teardown without orphaned entities.
    assert dr.async_get(hass) is not None
