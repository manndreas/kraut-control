"""Tests for KrautControl Home Assistant Assist intent handlers."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import Any, Final, cast
from unittest.mock import AsyncMock, MagicMock, patch

from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_ON
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import intent
from homeassistant.setup import async_setup_component
from pytest_homeassistant.common import MockUser, mock_component

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_FIRE_DETECTORS,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.models import (
    GrowthPhase,
    OperatingMode,
    PriorityTier,
    SafetyEvent,
)
from custom_components.kraut_control.identifiers import growbox_device_identifier
from custom_components.kraut_control.intent import (
    INTENT_INSPECTION_LIGHT,
    INTENT_MAINTENANCE_PAUSE,
    INTENT_STATUS,
    _error_speech_for_action,
    _format_phase_speech,
)

from ._helpers import async_noop_service, make_growbox_entry

_FROZEN_DAY_UTC: Final = "2026-12-09T12:00:00+00:00"
_FROZEN_NIGHT_UTC: Final = "2026-12-09T02:00:00+00:00"


def _register_noop_services(hass: HomeAssistant) -> None:
    """Register minimal actuator services so growbox ticks run without hardware errors."""
    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("valve", ("open_valve", "close_valve")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, async_noop_service)


async def _setup_growbox(
    hass: HomeAssistant,
    *,
    entry_id: str = "01KRAUTINTENTENTRY0000001",
    unique_id: str = "intent_tent_1",
    name: str = "Main Tent",
    temp: str = "24.5",
    humidity: str = "55.0",
    initial_phase: str = "early_veg",
    operating_mode: str = "autopilot",
    with_light: bool = True,
    options: dict[str, object] | None = None,
    subentries_data: list[dict[str, object]] | None = None,
) -> KrautControlCoordinator:
    """Set up a loaded KrautControl config entry and return its coordinator."""
    await hass.config.async_set_time_zone("UTC")
    _register_noop_services(hass)
    temp_eid = f"sensor.{unique_id}_temp"
    rh_eid = f"sensor.{unique_id}_rh"
    light_eid = f"light.{unique_id}_led"
    exhaust_eid = f"fan.{unique_id}_exhaust"

    hass.states.async_set(temp_eid, temp)
    hass.states.async_set(rh_eid, humidity)
    hass.states.async_set(exhaust_eid, "on", {"percentage": 35, "supported_features": 1})
    if with_light:
        hass.states.async_set(
            light_eid,
            "on",
            {"brightness": 200, "supported_color_modes": ["brightness"]},
        )

    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=unique_id,
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(rh_eid,),
        genetics_type="photoperiod",
        initial_phase=initial_phase,
        phase_day=5,
        grow_light=light_eid if with_light else None,
        lights_on_time="06:00:00",
        exhaust_fan=exhaust_eid,
        operating_mode=operating_mode,
        options=options or {},
        subentries_data=subentries_data or [],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord: KrautControlCoordinator = entry.runtime_data.coordinator
    return coord


async def _handle_intent(
    hass: HomeAssistant,
    intent_type: str,
    slots: dict[str, dict[str, object]] | None = None,
    *,
    language: str = "en",
    context: Context | None = None,
    assistant: str | None = None,
) -> intent.IntentResponse:
    """Invoke a registered Assist intent through Home Assistant's intent helper."""
    return await intent.async_handle(
        hass,
        platform="test",
        intent_type=intent_type,
        slots=slots or {},
        language=language,
        context=context,
        assistant=assistant,
    )


def _plain_speech(response: intent.IntentResponse) -> str:
    """Extract plain spoken text from an ``IntentResponse``."""
    return str(response.speech["plain"]["speech"])


async def _setup_intent_component(hass: HomeAssistant) -> None:
    """Set up HA's intent component with a stubbed HTTP layer for platform discovery."""
    mock_component(hass, "http")
    hass.http = MagicMock()
    assert await async_setup_component(hass, "intent", {})
    await hass.async_block_till_done()


async def test_intent_platform_auto_discovery_registers_all_handlers(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify HA's intent component automatically discovers and registers KrautControl intents."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)

    # Setting up KrautControl after intent triggers integration platform auto-discovery.
    await _setup_growbox(hass)

    handlers = {handler.intent_type: handler for handler in intent.async_get(hass)}
    assert INTENT_STATUS in handlers
    assert INTENT_MAINTENANCE_PAUSE in handlers
    assert INTENT_INSPECTION_LIGHT in handlers
    assert handlers[INTENT_STATUS].description
    assert handlers[INTENT_MAINTENANCE_PAUSE].description
    assert handlers[INTENT_INSPECTION_LIGHT].description


async def test_status_intent_no_loaded_growbox_returns_no_valid_targets(
    hass: HomeAssistant,
) -> None:
    """Return NO_VALID_TARGETS in EN and DE when no KrautControl growbox is loaded."""
    await _setup_intent_component(hass)
    from custom_components.kraut_control.intent import async_setup_intents

    await async_setup_intents(hass)

    resp_en = await _handle_intent(hass, INTENT_STATUS, language="en")
    assert resp_en.response_type is intent.IntentResponseType.ERROR
    assert resp_en.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "No active KrautControl growbox" in _plain_speech(resp_en)

    resp_de = await _handle_intent(hass, INTENT_STATUS, language="de-AT")
    assert resp_de.response_type is intent.IntentResponseType.ERROR
    assert resp_de.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "keine aktive KrautControl-Growbox" in _plain_speech(resp_de)


async def test_status_intent_all_metrics_en_and_de(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover every KrautControlStatus metric in English and German including flowering days."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    coord = await _setup_growbox(hass, name="Flower Tent", initial_phase="early_flower")

    # Seed run-average stability hours so stability_with_avg is exercised.
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(
                coord.data.result.counters,
                stability_score_ema=93.4,
                run_stability_hours=10.0,
                run_stability_sum_hours=910.0,
                phase_started_at=datetime(2026, 12, 1, 12, 0, tzinfo=UTC),
                run_started_at=datetime(2026, 11, 1, 12, 0, tzinfo=UTC),
            ),
        ),
    )
    coord.stored_state.flower_started_at = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)

    resp_all_en = await _handle_intent(hass, INTENT_STATUS, language="en")
    assert resp_all_en.response_type is intent.IntentResponseType.QUERY_ANSWER
    speech_all_en = _plain_speech(resp_all_en)
    assert "Flower Tent" in speech_all_en
    assert "24.5 °C" in speech_all_en
    assert "55.0% humidity" in speech_all_en
    assert "Leaf VPD" in speech_all_en
    assert "stability 93.4%" in speech_all_en
    assert "all nominal" in speech_all_en

    resp_all_de = await _handle_intent(hass, INTENT_STATUS, language="de")
    assert resp_all_de.response_type is intent.IntentResponseType.QUERY_ANSWER
    speech_all_de = _plain_speech(resp_all_de)
    assert "24,5\u00a0°C" in speech_all_de
    assert "55,0\u00a0% Luftfeuchte" in speech_all_de
    assert "alles im grünen Bereich" in speech_all_de

    resp_climate = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "climate"}}, language="en"
    )
    assert "24.5 °C" in _plain_speech(resp_climate)
    assert "Leaf VPD" in _plain_speech(resp_climate)

    resp_temp = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "temperature"}}, language="de-AT"
    )
    assert "24,5\u00a0°C" in _plain_speech(resp_temp)

    resp_rh = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "humidity"}}, language="en"
    )
    assert "55.0%" in _plain_speech(resp_rh)

    resp_vpd = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "vpd"}}, language="de"
    )
    assert "Blatt-VPD" in _plain_speech(resp_vpd)
    assert "kPa" in _plain_speech(resp_vpd)

    resp_phase_en = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "phase"}}, language="en"
    )
    assert "flower day 9" in _plain_speech(resp_phase_en)
    assert "run day 39" in _plain_speech(resp_phase_en)

    resp_phase_de = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "phase"}}, language="de"
    )
    assert "Blütetag 9" in _plain_speech(resp_phase_de)

    resp_stab = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "stability"}}, language="en"
    )
    assert "93.4% (good)" in _plain_speech(resp_stab)
    assert "run average 91.0%" in _plain_speech(resp_stab)

    # Without run_stability_hours -> stability_current branch.
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(
                coord.data.result.counters,
                stability_score_ema=76.0,
                run_stability_hours=0.0,
                run_stability_sum_hours=0.0,
            ),
        ),
    )
    resp_stab_no_avg = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "stability"}}, language="en"
    )
    assert "76.0% (fair)" in _plain_speech(resp_stab_no_avg)
    assert "run average" not in _plain_speech(resp_stab_no_avg)

    resp_alerts = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "alerts"}}, language="en"
    )
    assert "No active alerts" in _plain_speech(resp_alerts)


async def test_status_intent_standby_cold_boot_custom_recipe_and_unavailable_metrics(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover Standby mode, custom recipe labels, cold boot (data=None), and partial sensors."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    coord = await _setup_growbox(
        hass,
        name="Dry Tent",
        initial_phase="early_veg",
        operating_mode="standby",
        subentries_data=[
            {
                "subentry_id": "01KRAUTRECIPESUB000000001",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Slow Dry",
                "unique_id": "slow_dry",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Slow Dry",
                        CONF_BASE_PHASE: "drying",
                        CONF_DAY_TEMP_LOW_C: 18.0,
                        CONF_DAY_TEMP_HIGH_C: 20.0,
                        CONF_NIGHT_TEMP_LOW_C: 18.0,
                        CONF_NIGHT_TEMP_HIGH_C: 20.0,
                        CONF_TARGET_VPD_LOW_KPA: 0.8,
                        CONF_TARGET_VPD_HIGH_KPA: 1.0,
                        CONF_PHOTOPERIOD_HOURS_ON: 0.0,
                    }
                ),
            }
        ],
    )
    coord.stored_state.custom_recipe_subentry_id = "01KRAUTRECIPESUB000000001"

    # Standby phase & all summary with custom recipe label.
    resp_phase = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "phase"}}, language="en"
    )
    assert "Standby mode (Slow Dry)" in _plain_speech(resp_phase)

    resp_all_standby = await _handle_intent(hass, INTENT_STATUS, language="en")
    assert "standby (Slow Dry)" in _plain_speech(resp_all_standby)

    # Active non-flowering phase & cold boot (coord.data is None).
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    coord.stored_state.custom_recipe_subentry_id = None
    coord.stored_state.active_phase = GrowthPhase.EARLY_VEG
    coord.data = cast(Any, None)

    resp_phase_veg = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "phase"}}, language="en"
    )
    assert "Early veg" in _plain_speech(resp_phase_veg)
    assert "flower day" not in _plain_speech(resp_phase_veg)

    # Flowering phase with 0 flower days falls back to phase_active branch.
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord.stored_state.flower_started_at = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    coord.stored_state.completed_flower_days = 0
    with patch(
        "custom_components.kraut_control.intent.compute_run_summary_view",
        return_value=type("Summary", (), {"total_days": 5, "flower_days": 0})(),
    ):
        speech_zero_flower = _format_phase_speech(coord, name="Dry Tent", lang="en")
        assert "flower day" not in speech_zero_flower
        assert "run day 5" in speech_zero_flower

    for metric, expected_fragment in (
        ("temperature", "temperature is currently unavailable"),
        ("humidity", "humidity is currently unavailable"),
        ("vpd", "Leaf VPD is currently unavailable"),
        ("climate", "Climate readings are currently unavailable"),
        ("stability", "Climate stability is currently unavailable"),
        ("all", "climate readings unavailable"),
    ):
        resp = await _handle_intent(
            hass, INTENT_STATUS, {"metric": {"value": metric}}, language="en"
        )
        assert resp.response_type is intent.IntentResponseType.QUERY_ANSWER
        assert expected_fragment in _plain_speech(resp)

    # Partial climate: temp available, RH unavailable (growbox_metrics is None).
    hass.states.async_set("sensor.intent_tent_1_rh", "unavailable")
    await coord.async_refresh()
    resp_partial = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "climate"}}, language="en"
    )
    assert "24.5 °C" in _plain_speech(resp_partial)
    assert "Leaf VPD" not in _plain_speech(resp_partial)


async def test_status_intent_active_alerts_coverage(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify alerts and all-summary surface fire, light leak, mold, lockout, fault, and burp."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)

    hass.states.async_set("binary_sensor.alert_fire", STATE_ON)
    hass.states.async_set("binary_sensor.alert_leak", STATE_ON)
    hass.states.async_set("sensor.alert_room_t", "20.0")
    hass.states.async_set("sensor.alert_room_h", "85.0")
    hass.states.async_set("valve.alert_pot", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.alert_vwc", "45.0")
    hass.states.async_set("sensor.alert_jar_rh", "70.0")

    coord = await _setup_growbox(
        hass,
        name="Alert Tent",
        temp="25.0",
        humidity="85.0",
        initial_phase="late_flower",
        options={
            CONF_FIRE_DETECTORS: ["binary_sensor.alert_fire"],
            CONF_LEAK_SENSOR: "binary_sensor.alert_leak",
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTALERTLUNG000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "alert_lung",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Lung Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.alert_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.alert_room_h"],
                        CONF_MAX_ROOM_RH_PCT: 60.0,
                        CONF_STANDBY_RELEASE_POLICY: "release_only",
                        CONF_STANDBY_BASELINE_PRESET: "low",
                    }
                ),
            },
            {
                "subentry_id": "01KRAUTALERTIRR0000000001",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "alert_irr",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone 1",
                        CONF_IRRIGATION_ACTUATOR: "valve.alert_pot",
                        CONF_SUBSTRATE_TYPE: "soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.alert_vwc",
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 10,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_id": "01KRAUTALERTJAR0000000001",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar A",
                "unique_id": "alert_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Jar A",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.alert_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            },
        ],
    )
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        in_startup_grace=False,
        device_fault_reasons=("sensor_stale",),
        result=replace(
            coord.data.result,
            safety_events=(
                *coord.data.result.safety_events,
                SafetyEvent(
                    code="flowering_dark_period_light_on",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="dark_period_light_leak_guard",
                ),
            ),
        ),
    )

    resp_alerts = await _handle_intent(
        hass, INTENT_STATUS, {"metric": {"value": "alerts"}}, language="en"
    )
    speech = _plain_speech(resp_alerts)
    assert "P0 emergency fire shutdown" in speech
    assert "flowering dark-period light leak" in speech
    assert "mold or condensation risk" in speech
    assert "irrigation safety lockout" in speech
    assert "device or sensor fault" in speech
    assert "curing jar burp needed" in speech

    resp_all = await _handle_intent(hass, INTENT_STATUS, language="de")
    speech_de = _plain_speech(resp_all)
    assert "Warnungen:" in speech_de
    assert "P0-Feuer-Notabschaltung" in speech_de


async def test_multi_growbox_targeting_exact_substring_custom_name_and_errors(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify multi-tent summary, exact/substring/name_by_user matching, and error handling."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)

    coord_veg = await _setup_growbox(
        hass,
        entry_id="01KRAUTMULTI0000000000001",
        unique_id="multi_veg",
        name="Veg Tent",
        temp="25.0",
        humidity="62.0",
    )
    coord_flower = await _setup_growbox(
        hass,
        entry_id="01KRAUTMULTI0000000000002",
        unique_id="multi_flower",
        name="Flower Tent",
        temp="23.0",
        humidity="48.0",
    )

    # Assign a custom device name_by_user on Veg Tent.
    dev_reg = dr.async_get(hass)
    veg_device = dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(coord_veg.entry.entry_id),
        coord_veg.entry.entry_id,
    )
    assert veg_device is not None
    dev_reg.async_update_device(veg_device.id, name_by_user="Greenhouse Left")

    # Unnamed read-only status covers all loaded growboxes.
    resp_all = await _handle_intent(hass, INTENT_STATUS, language="en")
    assert resp_all.response_type is intent.IntentResponseType.QUERY_ANSWER
    speech_all = _plain_speech(resp_all)
    assert "Greenhouse Left:" in speech_all
    assert "Flower Tent:" in speech_all

    # Exact match against custom name_by_user (case & whitespace insensitive).
    resp_custom = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "  greenhouse   left  "}, "metric": {"value": "temperature"}},
        language="en",
    )
    assert resp_custom.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Greenhouse Left: Canopy temperature is 25.0 °C." == _plain_speech(resp_custom)

    # Unambiguous substring match.
    resp_sub = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "flower"}, "metric": {"value": "temperature"}},
        language="en",
    )
    assert resp_sub.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Flower Tent: Canopy temperature is 23.0 °C." == _plain_speech(resp_sub)

    # Ambiguous substring ("tent" matches both "Veg Tent" and "Flower Tent").
    resp_ambig = await _handle_intent(
        hass, INTENT_STATUS, {"name": {"value": "tent"}}, language="en"
    )
    assert resp_ambig.response_type is intent.IntentResponseType.ERROR
    assert resp_ambig.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Multiple growboxes match tent" in _plain_speech(resp_ambig)

    # Unknown name returns NO_VALID_TARGETS.
    resp_unknown = await _handle_intent(
        hass, INTENT_STATUS, {"name": {"value": "Attic"}}, language="en"
    )
    assert resp_unknown.response_type is intent.IntentResponseType.ERROR
    assert resp_unknown.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "No growbox matching Attic" in _plain_speech(resp_unknown)

    # Exact duplicate name_by_user across two tents refuses ambiguity.
    flower_device = dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(coord_flower.entry.entry_id),
        coord_flower.entry.entry_id,
    )
    assert flower_device is not None
    dev_reg.async_update_device(flower_device.id, name_by_user="Greenhouse Left")
    resp_dup = await _handle_intent(
        hass, INTENT_STATUS, {"name": {"value": "Greenhouse Left"}}, language="en"
    )
    assert resp_dup.response_type is intent.IntentResponseType.ERROR
    assert resp_dup.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Multiple growboxes match Greenhouse Left" in _plain_speech(resp_dup)

    # Missing device registry entry falls back cleanly to entry_display_name.
    dev_reg.async_remove_device(flower_device.id)
    resp_fallback = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "Flower Tent"}, "metric": {"value": "temperature"}},
        language="en",
    )
    assert "Flower Tent: Canopy temperature is 23.0 °C." == _plain_speech(resp_fallback)


async def test_maintenance_pause_intent_start_resume_and_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Maintenance Pause start/resume, ambiguity refusal, fire guard, and errors."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    coord = await _setup_growbox(hass, name="Main Tent", operating_mode="autopilot")

    # Start maintenance pause (default action="start") in EN.
    resp_start = await _handle_intent(hass, INTENT_MAINTENANCE_PAUSE, language="en")
    assert resp_start.response_type is intent.IntentResponseType.ACTION_DONE
    assert "Maintenance pause started for 30 minutes" in _plain_speech(resp_start)
    assert coord.stored_state.maintenance_pause_until is not None

    # Resume autopilot in DE.
    resp_resume = await _handle_intent(
        hass,
        INTENT_MAINTENANCE_PAUSE,
        {"action": {"value": "resume"}},
        language="de",
    )
    assert resp_resume.response_type is intent.IntentResponseType.ACTION_DONE
    assert "Autopilot wurde fortgesetzt" in _plain_speech(resp_resume)
    assert coord.stored_state.maintenance_pause_until is None

    # Standby mode -> coordinator raises ServiceValidationError(maintenance_pause_requires_autopilot).
    coord.stored_state.operating_mode = OperatingMode.STANDBY
    resp_standby = await _handle_intent(
        hass, INTENT_MAINTENANCE_PAUSE, {"action": {"value": "start"}}, language="en"
    )
    assert resp_standby.response_type is intent.IntentResponseType.ERROR
    assert resp_standby.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "only available while Autopilot or Manual control is active" in _plain_speech(
        resp_standby
    )
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

    # P0 fire shutdown guard refuses before mutating state.
    with patch.object(coord, "is_fire_shutdown_active", return_value=True):
        resp_fire = await _handle_intent(hass, INTENT_MAINTENANCE_PAUSE, language="de")
        assert resp_fire.response_type is intent.IntentResponseType.ERROR
        assert resp_fire.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert "P0-Feuer-Notabschaltung" in _plain_speech(resp_fire)

    # Generic HomeAssistantError caught cleanly.
    with patch.object(
        coord,
        "async_start_maintenance_pause",
        AsyncMock(side_effect=HomeAssistantError("store write failed")),
    ):
        resp_err = await _handle_intent(hass, INTENT_MAINTENANCE_PAUSE, language="en")
        assert resp_err.response_type is intent.IntentResponseType.ERROR
        assert resp_err.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert "could not be completed" in _plain_speech(resp_err)

    # Adding a second tent forces explicit name disambiguation (never pauses all tents!).
    await _setup_growbox(
        hass,
        entry_id="01KRAUTPAUSE0000000000002",
        unique_id="pause_tent_2",
        name="Second Tent",
    )
    resp_multi = await _handle_intent(hass, INTENT_MAINTENANCE_PAUSE, language="en")
    assert resp_multi.response_type is intent.IntentResponseType.ERROR
    assert resp_multi.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Please specify which growbox" in _plain_speech(resp_multi)


async def test_inspection_light_intent_success_dark_period_guard_and_errors(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Inspection Light honors dark-period light-leak guard, P0 fire, and capability."""
    # Daytime in early veg -> inspection light succeeds.
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    coord = await _setup_growbox(
        hass,
        entry_id="01KRAUTINSP00000000000001",
        unique_id="insp_tent_1",
        name="Bloom Box",
        initial_phase="early_veg",
        operating_mode="autopilot",
    )

    resp_ok = await _handle_intent(hass, INTENT_INSPECTION_LIGHT, language="en")
    assert resp_ok.response_type is intent.IntentResponseType.ACTION_DONE
    assert "Gentle inspection light turned on" in _plain_speech(resp_ok)
    assert coord.stored_state.inspection_light_until is not None

    # Flowering dark period (02:00 UTC when lights_on_time=06:00) -> dark-period guard blocks!
    freezer.move_to(_FROZEN_NIGHT_UTC)
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord.stored_state.inspection_light_until = None
    await coord.async_refresh()

    resp_dark_en = await _handle_intent(hass, INTENT_INSPECTION_LIGHT, language="en")
    assert resp_dark_en.response_type is intent.IntentResponseType.ERROR
    assert resp_dark_en.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "flowering dark-period light-leak guard" in _plain_speech(resp_dark_en)
    assert coord.stored_state.inspection_light_until is None

    resp_dark_de = await _handle_intent(hass, INTENT_INSPECTION_LIGHT, language="de")
    assert resp_dark_de.response_type is intent.IntentResponseType.ERROR
    assert resp_dark_de.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "Lichtleck-Schutz der Blüte-Dunkelphase" in _plain_speech(resp_dark_de)

    # Advisor mode refusal.
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    resp_advisor = await _handle_intent(hass, INTENT_INSPECTION_LIGHT, language="en")
    assert resp_advisor.response_type is intent.IntentResponseType.ERROR
    assert resp_advisor.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "Advisor mode" in _plain_speech(resp_advisor)
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

    # P0 fire shutdown guard.
    with patch.object(coord, "is_fire_shutdown_active", return_value=True):
        resp_fire = await _handle_intent(hass, INTENT_INSPECTION_LIGHT, language="en")
        assert resp_fire.response_type is intent.IntentResponseType.ERROR
        assert resp_fire.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert "P0 emergency fire shutdown" in _plain_speech(resp_fire)

    # Emergency lockout error mapping helper covers lockout & fallback keys.
    lockout_err = ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="emergency_lockout_action_blocked",
    )
    assert "emergency safety lockout" in _error_speech_for_action(
        lockout_err, name="Bloom Box", lang="en"
    )
    other_err = ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="some_other_key",
    )
    assert "could not be completed" in _error_speech_for_action(
        other_err, name="Bloom Box", lang="en"
    )

    # Growbox without a bound grow light -> refused with clear message.
    await _setup_growbox(
        hass,
        entry_id="01KRAUTINSP00000000000002",
        unique_id="insp_tent_nolight",
        name="Cure Closet",
        with_light=False,
    )
    resp_no_light = await _handle_intent(
        hass,
        INTENT_INSPECTION_LIGHT,
        {"name": {"value": "Cure Closet"}},
        language="en",
    )
    assert resp_no_light.response_type is intent.IntentResponseType.ERROR
    assert resp_no_light.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "No grow light is configured" in _plain_speech(resp_no_light)

    # Unnamed call with 2 growboxes refuses ambiguity.
    resp_ambig = await _handle_intent(hass, INTENT_INSPECTION_LIGHT, language="en")
    assert resp_ambig.response_type is intent.IntentResponseType.ERROR
    assert resp_ambig.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Multiple growboxes are configured" in _plain_speech(resp_ambig)


async def test_status_intent_uses_hass_config_language_fallback_and_ignores_expired_lockout(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Fall back to hass.config.language when intent_obj.language is empty."""
    freezer.move_to(_FROZEN_DAY_UTC)
    hass.config.language = "de"
    await _setup_intent_component(hass)
    coord = await _setup_growbox(hass, name="Zelt Eins")
    assert coord.data is not None
    # Verify non-expiring timestamp anchor does not break phase_day math.
    coord.stored_state.maintenance_pause_until = datetime(2026, 12, 9, 12, 0, tzinfo=UTC) - (
        timedelta(minutes=5)
    )

    resp = await _handle_intent(hass, INTENT_STATUS, language="")
    assert resp.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Zelt Eins:" in _plain_speech(resp)
    assert "alles im grünen Bereich" in _plain_speech(resp)


async def test_intents_enforce_rbac_and_non_admin_resume_preserves_exclusions(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify RBAC entity checks (read/control), unknown user denial, and exclusion preservation."""
    from custom_components.kraut_control.const import CONF_ROOM_VENTILATION_ENTITY
    from custom_components.kraut_control.identifiers import entity_unique_id

    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    hass.states.async_set("sensor.rbac_room_t", "21.0")
    hass.states.async_set("sensor.rbac_room_h", "50.0")
    hass.states.async_set("fan.rbac_room_vent", "on", {"percentage": 40, "supported_features": 1})

    coord_a = await _setup_growbox(
        hass,
        entry_id="01KRAUTRBAC00000000000001",
        unique_id="rbac_tent_a",
        name="Alpha Tent",
        subentries_data=[
            {
                "subentry_id": "01KRAUTRBACLR000000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Room",
                "unique_id": "rbac_shared_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Shared Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rbac_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rbac_room_h"],
                        CONF_ROOM_VENTILATION_ENTITY: "fan.rbac_room_vent",
                        CONF_MAX_ROOM_RH_PCT: 60.0,
                        CONF_STANDBY_RELEASE_POLICY: "release_only",
                        CONF_STANDBY_BASELINE_PRESET: "low",
                    }
                ),
            }
        ],
    )
    coord_b = await _setup_growbox(
        hass,
        entry_id="01KRAUTRBAC00000000000002",
        unique_id="rbac_tent_b",
        name="Beta Tent",
    )

    ent_reg = er.async_get(hass)
    status_a = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(coord_a.entry.entry_id, "status")
    )
    status_b = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(coord_b.entry.entry_id, "status")
    )
    pause_a = ent_reg.async_get_entity_id(
        "button", DOMAIN, entity_unique_id(coord_a.entry.entry_id, "maintenance_pause")
    )
    resume_a = ent_reg.async_get_entity_id(
        "button", DOMAIN, entity_unique_id(coord_a.entry.entry_id, "resume_autopilot")
    )
    insp_a = ent_reg.async_get_entity_id(
        "button", DOMAIN, entity_unique_id(coord_a.entry.entry_id, "inspection_light")
    )
    assert status_a and status_b and pause_a and resume_a and insp_a

    # 1) Unknown / revoked user_id -> refused across all 3 intents.
    unknown_ctx = Context(user_id="nonexistent-user-id")
    unknown_cases: tuple[tuple[str, dict[str, dict[str, object]] | None], ...] = (
        (INTENT_STATUS, None),
        (INTENT_MAINTENANCE_PAUSE, {"name": {"value": "Alpha Tent"}}),
        (INTENT_INSPECTION_LIGHT, {"name": {"value": "Alpha Tent"}}),
    )
    for intent_type, slots in unknown_cases:
        resp_unk = await _handle_intent(
            hass, intent_type, slots, language="en", context=unknown_ctx
        )
        assert resp_unk.response_type is intent.IntentResponseType.ERROR
        assert resp_unk.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert "permission" in _plain_speech(resp_unk).lower()

    # 2) Non-admin user with READ on Alpha only, NO control on pause/inspection, CONTROL on resume.
    limited_user = MockUser(
        name="Guest",
        is_owner=False,
        groups=[],
    ).add_to_hass(hass)
    assert not limited_user.is_admin
    limited_user.mock_policy(
        {
            "entities": {
                "entity_ids": {
                    status_a: {"read": True},
                    status_b: {"read": False},
                    pause_a: {"read": True, "control": False},
                    resume_a: {"read": True, "control": True},
                    insp_a: {"read": True, "control": False},
                }
            }
        }
    )
    guest_ctx = Context(user_id=limited_user.id)

    # Unnamed status only returns Alpha Tent (never leaks Beta Tent).
    resp_guest_all = await _handle_intent(hass, INTENT_STATUS, language="en", context=guest_ctx)
    assert resp_guest_all.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Alpha Tent:" in _plain_speech(resp_guest_all)
    assert "Beta Tent" not in _plain_speech(resp_guest_all)

    # Named status on denied Beta Tent -> FAILED_TO_HANDLE unauthorized.
    resp_guest_b = await _handle_intent(
        hass, INTENT_STATUS, {"name": {"value": "Beta Tent"}}, language="de", context=guest_ctx
    )
    assert resp_guest_b.response_type is intent.IntentResponseType.ERROR
    assert resp_guest_b.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "Berechtigung" in _plain_speech(resp_guest_b)

    # Denied control on maintenance pause & inspection light -> FAILED_TO_HANDLE unauthorized.
    resp_deny_pause = await _handle_intent(
        hass,
        INTENT_MAINTENANCE_PAUSE,
        {"name": {"value": "Alpha Tent"}, "action": {"value": "start"}},
        language="en",
        context=guest_ctx,
    )
    assert resp_deny_pause.response_type is intent.IntentResponseType.ERROR
    assert resp_deny_pause.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "permission" in _plain_speech(resp_deny_pause).lower()

    resp_deny_insp = await _handle_intent(
        hass,
        INTENT_INSPECTION_LIGHT,
        {"name": {"value": "Alpha Tent"}},
        language="en",
        context=guest_ctx,
    )
    assert resp_deny_insp.response_type is intent.IntentResponseType.ERROR
    assert resp_deny_insp.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "permission" in _plain_speech(resp_deny_insp).lower()

    # 3) Non-admin user resuming Autopilot clears pause/inspection/holds but PRESERVES admin
    #    actuator exclusions on both the tent and shared Lung Room!
    now_utc = datetime(2026, 12, 9, 12, 0, tzinfo=UTC)
    coord_a.stored_state.maintenance_pause_until = now_utc + timedelta(minutes=20)
    coord_a.stored_state.inspection_light_until = now_utc + timedelta(minutes=5)
    coord_a.stored_state.excluded_actuators["fan.rbac_tent_a_exhaust"] = None
    coord_a.override_tracker.set_exclusion("fan.rbac_tent_a_exhaust", None)
    assert coord_a.room_key is not None
    coord_a.domain_arbiter.set_room_exclusion(coord_a.room_key, "fan.rbac_room_vent", None)
    coord_a.stored_state.excluded_actuators["fan.rbac_room_vent"] = None

    resp_guest_resume = await _handle_intent(
        hass,
        INTENT_MAINTENANCE_PAUSE,
        {"name": {"value": "Alpha Tent"}, "action": {"value": "resume"}},
        language="en",
        context=guest_ctx,
    )
    assert resp_guest_resume.response_type is intent.IntentResponseType.ACTION_DONE
    assert coord_a.stored_state.maintenance_pause_until is None
    assert coord_a.stored_state.inspection_light_until is None
    assert "fan.rbac_tent_a_exhaust" in coord_a.stored_state.excluded_actuators
    assert "fan.rbac_room_vent" in coord_a.stored_state.excluded_actuators
    assert "fan.rbac_room_vent" in coord_a.active_room_exclusions(now_utc=now_utc)

    # 4) Admin user resuming Autopilot clears exclusions as before.
    admin_user = MockUser(name="Admin", is_owner=True).add_to_hass(hass)
    assert admin_user.is_admin
    resp_admin_resume = await _handle_intent(
        hass,
        INTENT_MAINTENANCE_PAUSE,
        {"name": {"value": "Alpha Tent"}, "action": {"value": "resume"}},
        language="en",
        context=Context(user_id=admin_user.id),
    )
    assert resp_admin_resume.response_type is intent.IntentResponseType.ACTION_DONE
    assert not coord_a.stored_state.excluded_actuators
    assert not coord_a.active_room_exclusions(now_utc=now_utc)


async def test_intents_respect_voice_assistant_exposure_filtering(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Unexposed growboxes are hidden from Assist queries and actions without leaking names."""
    from homeassistant.components.homeassistant import exposed_entities
    from homeassistant.components.homeassistant.const import DATA_EXPOSED_ENTITIES

    from custom_components.kraut_control.identifiers import entity_unique_id

    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)

    coord_pub = await _setup_growbox(
        hass,
        entry_id="01KRAUTEXP000000000000001",
        unique_id="exp_public",
        name="Public Tent",
    )
    coord_priv = await _setup_growbox(
        hass,
        entry_id="01KRAUTEXP000000000000002",
        unique_id="exp_private",
        name="Secret Tent",
    )

    exp_mgr = exposed_entities.ExposedEntities(hass)
    await exp_mgr.async_initialize()
    hass.data[DATA_EXPOSED_ENTITIES] = exp_mgr

    ent_reg = er.async_get(hass)
    priv_climate = ent_reg.async_get_entity_id(
        "climate", DOMAIN, entity_unique_id(coord_priv.entry.entry_id, "growbox_climate")
    )
    priv_status = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(coord_priv.entry.entry_id, "status")
    )
    pub_climate = ent_reg.async_get_entity_id(
        "climate", DOMAIN, entity_unique_id(coord_pub.entry.entry_id, "growbox_climate")
    )
    assert priv_climate and priv_status and pub_climate

    # Unexpose Secret Tent completely from Assist ("conversation").
    exposed_entities.async_expose_entity(hass, "conversation", priv_climate, False)
    exposed_entities.async_expose_entity(hass, "conversation", priv_status, False)

    # Unnamed status only sees Public Tent (Secret Tent is hidden).
    resp_all = await _handle_intent(hass, INTENT_STATUS, language="en", assistant="conversation")
    assert resp_all.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Public Tent:" in _plain_speech(resp_all)
    assert "Secret Tent" not in _plain_speech(resp_all)

    # Named query for Secret Tent does not find or leak Secret Tent.
    resp_priv = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "Secret Tent"}},
        language="en",
        assistant="conversation",
    )
    assert resp_priv.response_type is intent.IntentResponseType.ERROR
    assert resp_priv.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Secret Tent" not in _plain_speech(resp_priv).split("Available growboxes:")[-1]

    # Expose ONLY Secret Tent's status sensor (climate remains unexposed):
    # Status succeeds, while Maintenance Pause still refuses Secret Tent!
    exposed_entities.async_expose_entity(hass, "conversation", priv_status, True)
    resp_priv_status = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "Secret Tent"}},
        language="en",
        assistant="conversation",
    )
    assert resp_priv_status.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Secret Tent:" in _plain_speech(resp_priv_status)

    resp_priv_pause = await _handle_intent(
        hass,
        INTENT_MAINTENANCE_PAUSE,
        {"name": {"value": "Secret Tent"}},
        language="en",
        assistant="conversation",
    )
    assert resp_priv_pause.response_type is intent.IntentResponseType.ERROR
    assert resp_priv_pause.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS


async def test_intent_matches_entity_names_and_aliases(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify entity friendly names and custom aliases resolve growboxes cleanly."""
    from custom_components.kraut_control.identifiers import entity_unique_id

    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    coord = await _setup_growbox(
        hass,
        entry_id="01KRAUTENTNAME00000000001",
        unique_id="ent_name_flower",
        name="Flower Tent",
    )
    await _setup_growbox(
        hass,
        entry_id="01KRAUTENTNAME00000000002",
        unique_id="ent_name_veg",
        name="Veg Tent",
    )

    ent_reg = er.async_get(hass)
    climate_eid = ent_reg.async_get_entity_id(
        "climate", DOMAIN, entity_unique_id(coord.entry.entry_id, "growbox_climate")
    )
    assert climate_eid is not None
    ent_reg.async_update_entity(climate_eid, aliases=["Blütezelt Klima"])

    # Match by full entity friendly name ("Flower Tent Climate") and alias ("Blütezelt Klima").
    from custom_components.kraut_control.intent import _growbox_match_candidates

    ent_reg.async_update_entity(climate_eid, name="Bloom Climate", aliases=["Blütezelt Klima"])
    assert "bloom climate" in _growbox_match_candidates(hass, coord.entry)
    assert "blütezelt klima" in _growbox_match_candidates(hass, coord.entry)

    resp_friendly = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "Flower Tent Bloom Climate"}, "metric": {"value": "temperature"}},
        language="en",
    )
    assert resp_friendly.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Flower Tent:" in _plain_speech(resp_friendly)

    resp_alias = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "Blütezelt Klima"}, "metric": {"value": "temperature"}},
        language="de",
    )
    assert resp_alias.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Flower Tent:" in _plain_speech(resp_alias)

    # Substring match on custom entity alias ("blütezelt") resolves cleanly.
    resp_alias_sub = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "blütezelt"}, "metric": {"value": "temperature"}},
        language="de",
    )
    assert resp_alias_sub.response_type is intent.IntentResponseType.QUERY_ANSWER
    assert "Flower Tent:" in _plain_speech(resp_alias_sub)

    # Ambiguous entity name shared by both tents ("Controller status") refuses ambiguity.
    resp_ambig_ent = await _handle_intent(
        hass,
        INTENT_STATUS,
        {"name": {"value": "Controller status"}},
        language="en",
    )
    assert resp_ambig_ent.response_type is intent.IntentResponseType.ERROR
    assert resp_ambig_ent.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Multiple growboxes match" in _plain_speech(resp_ambig_ent)

    # Disabled entity is ignored during matching & RBAC/exposure fallback.
    status_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(coord.entry.entry_id, "status")
    )
    assert status_eid is not None
    ent_reg.async_update_entity(status_eid, disabled_by=er.RegistryEntryDisabler.USER)
    assert "flower tent controller status" not in _growbox_match_candidates(hass, coord.entry)

    # Unloading coordinator is treated as unavailable/reloading even while state is LOADED.
    with patch.object(coord, "_unloading", True):
        resp_unloading = await _handle_intent(
            hass,
            INTENT_STATUS,
            {"name": {"value": "Flower Tent"}},
            language="en",
        )
        assert resp_unloading.response_type is intent.IntentResponseType.ERROR
        assert resp_unloading.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert "unavailable or reloading" in _plain_speech(resp_unloading)


def test_docs_custom_sentences_parse_with_hassil() -> None:
    """Extract and validate EN/DE custom_sentences YAML blocks in docs/HA_ECOSYSTEM.md."""
    import re
    from pathlib import Path

    from hassil import Intents, recognize
    from homeassistant.util.yaml import parse_yaml

    docs_path = Path(__file__).resolve().parents[3] / "docs" / "HA_ECOSYSTEM.md"
    docs_text = docs_path.read_text(encoding="utf-8")
    yaml_blocks = re.findall(r"```yaml\n(.*?)```", docs_text, re.DOTALL)
    sentence_docs = [
        parsed
        for block in yaml_blocks
        if "intents:" in block and isinstance((parsed := parse_yaml(block)), dict)
    ]
    assert {doc["language"] for doc in sentence_docs} == {"de", "en"}

    for doc in sentence_docs:
        parsed_intents = Intents.from_dict(doc)
        if doc["language"] == "en":
            match = recognize("What is the temperature in Flower Tent", parsed_intents)
            assert match is not None
            assert match.intent.name == INTENT_STATUS
            assert match.entities["name"].value == "Flower Tent"
            assert match.entities["metric"].value == "temperature"

            match_pause = recognize("Start a maintenance pause for Flower Tent", parsed_intents)
            assert match_pause is not None
            assert match_pause.intent.name == INTENT_MAINTENANCE_PAUSE
            assert match_pause.entities["name"].value == "Flower Tent"
            assert match_pause.entities["action"].value == "start"
        else:
            match_de = recognize("Wie ist die Temperatur in Blütezelt", parsed_intents)
            assert match_de is not None
            assert match_de.intent.name == INTENT_STATUS
            assert match_de.entities["name"].value == "Blütezelt"
            assert match_de.entities["metric"].value == "temperature"

            match_insp = recognize("Inspektionslicht für Blütezelt", parsed_intents)
            assert match_insp is not None
            assert match_insp.intent.name == INTENT_INSPECTION_LIGHT
            assert match_insp.entities["name"].value == "Blütezelt"


async def test_resume_guards_and_reloading_multi_tent_disambiguation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify resume Standby/Advisor/non-fire P0 guards and reloading multi-tent safety."""
    freezer.move_to(_FROZEN_DAY_UTC)
    await _setup_intent_component(hass)
    coord_1 = await _setup_growbox(
        hass,
        entry_id="01KRAUTD50000000000000001",
        unique_id="d5_tent_1",
        name="North Tent",
        options={CONF_LEAK_SENSOR: "binary_sensor.d5_leak"},
    )

    # 1) Resume in Standby and Advisor refuses without falsely claiming Autopilot resumed.
    for mode in (OperatingMode.STANDBY, OperatingMode.ADVISOR):
        coord_1.stored_state.operating_mode = mode
        resp_mode = await _handle_intent(
            hass, INTENT_MAINTENANCE_PAUSE, {"action": {"value": "resume"}}, language="en"
        )
        assert resp_mode.response_type is intent.IntentResponseType.ERROR
        assert resp_mode.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert "Standby or Advisor" in _plain_speech(resp_mode)
    coord_1.stored_state.operating_mode = OperatingMode.AUTOPILOT

    # 2) Resume during non-fire P0 lockout (live leak) refuses cleanly.
    hass.states.async_set("binary_sensor.d5_leak", STATE_ON)
    resp_leak = await _handle_intent(
        hass, INTENT_MAINTENANCE_PAUSE, {"action": {"value": "resume"}}, language="en"
    )
    assert resp_leak.response_type is intent.IntentResponseType.ERROR
    assert resp_leak.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
    assert "emergency safety lockout" in _plain_speech(resp_leak)
    hass.states.async_set("binary_sensor.d5_leak", "off")

    # 3) Add a second non-disabled growbox that is NOT loaded (simulating reload in progress).
    reloading_entry = make_growbox_entry(
        entry_id="01KRAUTD50000000000000002",
        unique_id="d5_tent_2",
        name="South Tent",
        temp_sensors=("sensor.d5_tent_2_temp",),
        humidity_sensors=("sensor.d5_tent_2_rh",),
    )
    reloading_entry.add_to_hass(hass)
    assert reloading_entry.state is not ConfigEntryState.LOADED

    # Unnamed mutating intent MUST NOT fall through to North Tent!
    resp_unnamed_pause = await _handle_intent(hass, INTENT_MAINTENANCE_PAUSE, language="en")
    assert resp_unnamed_pause.response_type is intent.IntentResponseType.ERROR
    assert resp_unnamed_pause.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Please specify which growbox" in _plain_speech(resp_unnamed_pause)
    assert coord_1.stored_state.maintenance_pause_until is None

    # Substring matching both North Tent (loaded) and South Tent (reloading) refuses ambiguity.
    resp_ambig_reload = await _handle_intent(
        hass, INTENT_MAINTENANCE_PAUSE, {"name": {"value": "tent"}}, language="en"
    )
    assert resp_ambig_reload.response_type is intent.IntentResponseType.ERROR
    assert resp_ambig_reload.error_code is intent.IntentResponseErrorCode.NO_VALID_TARGETS
    assert "Multiple growboxes match" in _plain_speech(resp_ambig_reload)

    # Named intent targeting the reloading South Tent reports unavailable/reloading (EN & DE).
    for intent_type, lang, expected_phrase in (
        (INTENT_STATUS, "en", "unavailable or reloading"),
        (INTENT_MAINTENANCE_PAUSE, "de", "nicht verfügbar oder wird neu geladen"),
        (INTENT_INSPECTION_LIGHT, "en", "unavailable or reloading"),
    ):
        resp_unavail = await _handle_intent(
            hass,
            intent_type,
            {"name": {"value": "South Tent"}},
            language=lang,
        )
        assert resp_unavail.response_type is intent.IntentResponseType.ERROR
        assert resp_unavail.error_code is intent.IntentResponseErrorCode.FAILED_TO_HANDLE
        assert expected_phrase in _plain_speech(resp_unavail)
