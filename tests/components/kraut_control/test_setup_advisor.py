"""Tests for Setup Capabilities Matrix, Unmet-Demand counters, and Hardware Advisor (#18)."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
)
from custom_components.kraut_control.advisors.setup import (
    build_capability_matrix,
    evaluate_setup_advisor,
    format_setup_advisor_markdown,
)
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_SENSOR,
    CONF_ZONE_NAME,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    TickSnapshot,
    UnmetDemandCounters,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.runs.export import (
    async_build_growbox_export,
    format_export_markdown,
)


def test_engine_tracks_unmet_demand_hours_and_store_roundtrip() -> None:
    """Verify engine accumulates unmet climate demand hours and persists them in Store."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = PersistentCounters(last_tick_utc=now - timedelta(minutes=10))
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # Warm & humid tent with hotter/wetter lung room -> both cooling & drying saturated
    res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.5, 68.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 29.0, 72.0),
            counters=prev,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        )
    )
    ud = res.counters.unmet_demand
    assert ud.observed_hours == pytest.approx(10.0 / 60.0, abs=1e-3)
    assert ud.unmet_dehumidify_hours > 0.1
    assert ud.unmet_cooling_hours > 0.1
    assert ud.unmet_heating_hours == 0.0

    # Store roundtrip + pre-v1.4 backwards-compatibility (missing unmet_demand defaults cleanly)
    state = StoredGrowboxState(counters=res.counters)
    raw = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.counters.unmet_demand == ud

    legacy_raw = dict(raw)
    legacy_raw.pop("unmet_demand")
    legacy_state = StoredGrowboxState.from_dict(legacy_raw)
    assert legacy_state.counters.unmet_demand == UnmetDemandCounters()


def test_capability_matrix_tiers_and_recommendations_across_scenarios(
    hass: HomeAssistant,
) -> None:
    """Verify all 10 capability tiers, warmup gate, immediate P0 leak, climate advice, & OK state."""
    # Set varied entity states to exercise every _entity_control_tier branch
    hass.states.async_set("light.onoff_led", "on", {"supported_color_modes": ["onoff"]})
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set(
        "fan.stepped_circ",
        "on",
        {"supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    hass.states.async_set("fan.onoff_exh", "on", {"supported_features": 0})
    hass.states.async_set(
        "fan.var_exh",
        "on",
        {"supported_features": int(FanEntityFeature.SET_SPEED)},
    )

    # 1) Minimal setup with interval irrigation & no leak sensor -> P0 advice during warmup
    minimal = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Minimal Tent",
        data={
            CONF_NAME: "Minimal Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "seedling",
            CONF_PHASE_DAY: 1,
            CONF_GROW_LIGHT: "light.onoff_led",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.onoff_exh",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: ["fan.stepped_circ"],
            CONF_OPERATING_MODE: "autopilot",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pot 1",
                "unique_id": "pot_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Pot 1",
                        CONF_IRRIGATION_ACTUATOR: "valve.pot1",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            }
        ],
    )
    caps_min = {c.key: c for c in build_capability_matrix(hass, minimal)}
    assert caps_min["light"].tier == TIER_ON_OFF
    assert caps_min["exhaust"].tier == TIER_ON_OFF
    assert caps_min["circulation"].tier == TIER_STEPPED
    assert caps_min["dehumidification"].tier == TIER_NONE
    assert caps_min["irrigation"].tier == TIER_ON_OFF
    assert caps_min["lung_room"].tier == TIER_NONE
    assert caps_min["safety_sensors"].tier == TIER_PASSIVE

    # During warmup (< 72h): only P0 leak sensor triggers; climate advice waits
    rep_warm = evaluate_setup_advisor(
        hass,
        minimal,
        unmet_demand=UnmetDemandCounters(
            observed_hours=20.0,
            unmet_dehumidify_hours=15.0,
            unmet_humidify_hours=15.0,
        ),
        active_phase=GrowthPhase.SEEDLING,
    )
    assert rep_warm.warmup_complete is False
    assert [r.code for r in rep_warm.recommendations] == ["add_leak_sensor"]
    md_warm_de = format_setup_advisor_markdown([rep_warm], language="de")
    assert "Lernphase" in md_warm_de
    assert "Boden-Wasserlecksensor" in md_warm_de

    # After warmup (>= 72h) in Seedling with dry, humid, cold & hot hours -> all relevant recs fire!
    rep_seedling = evaluate_setup_advisor(
        hass,
        minimal,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            unmet_dehumidify_hours=20.0,
            unmet_humidify_hours=18.0,
            unmet_heating_hours=15.0,
            unmet_cooling_hours=12.0,
        ),
        active_phase=GrowthPhase.SEEDLING,
    )
    codes = {r.code for r in rep_seedling.recommendations}
    assert {
        "add_leak_sensor",
        "add_dehumidifier",
        "add_dome_or_humidifier",
        "add_heater",
        "upgrade_dimmable_light",
        "add_lung_room_sensors",
    } <= codes

    # In Early Flower with dimmable LED + on/off exhaust -> recommends EC exhaust & humidifier
    dim_tent = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Dim Tent",
        data={
            **minimal.data,
            CONF_GROW_LIGHT: "light.dim_led",
            CONF_EXHAUST_FAN: "switch.ac_fan",
        },
    )
    rep_ec = evaluate_setup_advisor(
        hass,
        dim_tent,
        unmet_demand=UnmetDemandCounters(
            observed_hours=80.0,
            unmet_humidify_hours=12.0,
            unmet_cooling_hours=10.0,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert {"add_humidifier", "upgrade_ec_exhaust"} <= {r.code for r in rep_ec.recommendations}

    # With dimmable LED + variable EC exhaust + cooling saturation -> recommends cooling/shading
    var_tent = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Var Tent",
        data={
            **minimal.data,
            CONF_GROW_LIGHT: "light.dim_led",
            CONF_EXHAUST_FAN: "fan.var_exh",
        },
    )
    rep_cool = evaluate_setup_advisor(
        hass,
        var_tent,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_cooling_hours=10.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "add_cooling_or_shading" in {r.code for r in rep_cool.recommendations}

    # 2) Fully equipped setup after warmup with low unmet demand -> positive confirmation ✓
    equipped = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Pro Tent",
        data={
            CONF_NAME: "Pro Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 20,
            CONF_GROW_LIGHT: "light.dim_led",
            CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_relay",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.var_exh",
            CONF_EXHAUST_MODE_SELECT: "select.uis_mode",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.var_exh"],
            CONF_HUMIDIFIER: "humidifier.tent_h",
            CONF_DEHUMIDIFIER: "humidifier.tent_d",
            CONF_HEATER: "climate.tent_heat",
            CONF_COOLER: "climate.tent_ac",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door",
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir",
            CONF_POWER_SENSOR: "sensor.watts",
            CONF_PPFD_SENSOR: "sensor.ppfd",
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
            CONF_TENT_CAMERA: "camera.tent",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Room",
                "unique_id": "room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                        CONF_ROOM_VENTILATION_ENTITY: "select.meltem",
                        CONF_ROOM_DEHUMIDIFIER: "humidifier.room_d",
                        CONF_ROOM_HUMIDIFIER: "humidifier.room_h",
                        CONF_ROOM_CLIMATE: "climate.room_ac",
                        CONF_SHADING_COVERS: ["cover.shade"],
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco",
                "unique_id": "coco",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Coco",
                        CONF_IRRIGATION_ACTUATOR: "valve.coco",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_EC_SENSOR: "sensor.ec",
                    }
                ),
            },
        ],
    )
    rep_ok = evaluate_setup_advisor(
        hass,
        equipped,
        unmet_demand=UnmetDemandCounters(observed_hours=120.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert rep_ok.warmup_complete is True
    assert rep_ok.recommendations == ()
    eq_caps = {c.key: c for c in rep_ok.capabilities}
    assert eq_caps["light"].tier == TIER_VARIABLE
    assert eq_caps["irrigation"].tier == TIER_VARIABLE
    assert eq_caps["lung_room"].tier == TIER_VARIABLE

    md_multi = format_setup_advisor_markdown([rep_seedling, rep_ok], language="en")
    assert "### Minimal Tent" in md_multi
    assert "### Pro Tent" in md_multi
    assert "no hardware upgrade needed ✓" in md_multi


async def test_export_includes_setup_advisor_section(hass: HomeAssistant) -> None:
    """Verify JSON and Markdown run exports include capabilities and next-run recommendations."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Export Tent",
        data={
            CONF_NAME: "Export Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 14,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        counters=PersistentCounters(
            run_started_at=datetime(2026, 6, 1, 0, 0, tzinfo=UTC),
            phase_started_at=datetime(2026, 6, 1, 0, 0, tzinfo=UTC),
            unmet_demand=UnmetDemandCounters(
                observed_hours=96.0,
                unmet_dehumidify_hours=24.0,
            ),
        ),
    )
    payload = await async_build_growbox_export(
        hass,
        entry,
        state,
        include_statistics=False,
        include_timelapse=False,
    )
    assert "setup_advisor" in payload
    assert payload["setup_advisor"]["warmup_complete"] is True
    assert any(r["code"] == "add_dehumidifier" for r in payload["setup_advisor"]["recommendations"])

    md = format_export_markdown([payload])
    assert "### Setup Capabilities & Hardware Recommendations" in md
    assert "Dehumidifier" in md

    # Also verify positive confirmation branch in Markdown export
    state_ok = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        counters=PersistentCounters(
            run_started_at=datetime(2026, 6, 1, 0, 0, tzinfo=UTC),
            phase_started_at=datetime(2026, 6, 1, 0, 0, tzinfo=UTC),
            unmet_demand=UnmetDemandCounters(observed_hours=96.0),
        ),
    )
    payload_ok = await async_build_growbox_export(
        hass,
        entry,
        state_ok,
        include_statistics=False,
        include_timelapse=False,
    )
    md_ok = format_export_markdown([payload_ok])
    assert "no hardware upgrade needed ✓" in md_ok

    # German locale formats decimals with comma in both warmup note and recommendation rationale
    rep_de_warm = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=12.5),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    md_de_warm = format_setup_advisor_markdown([rep_de_warm], language="de")
    assert "`12,5 / 72 h`" in md_de_warm

    rep_de_rec = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_dehumidify_hours=10.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    md_de_rec = format_setup_advisor_markdown([rep_de_rec], language="de")
    assert "12,5 %" in md_de_rec


async def test_start_new_run_auto_export_preserves_previous_unmet_demand(
    hass: HomeAssistant,
    tmp_path: pytest.TempPathFactory,
) -> None:
    """Verify start_new_run with auto-export uses pre-reset unmet_demand for the archived run."""
    import json
    from pathlib import Path

    from custom_components.kraut_control.const import (
        CONF_AUTO_EXPORT_FORMAT,
        CONF_AUTO_EXPORT_ON_FINISH,
        EXPORT_FORMAT_JSON,
    )

    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.ar_t", "24.0")
    hass.states.async_set("sensor.ar_h", "55.0")

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        entry_id="01KRAUTAUTOEXPORTADV0001",
        unique_id="auto_export_adv_1",
        title="Auto Export Tent",
        data={
            CONF_NAME: "Auto Export Tent",
            CONF_TEMP_SENSORS: ["sensor.ar_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ar_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 30,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_AUTO_EXPORT_ON_FINISH: True,
            CONF_AUTO_EXPORT_FORMAT: EXPORT_FORMAT_JSON,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=30),
        phase_started_at=now - timedelta(days=10),
        last_tick_utc=now,
        energy_kwh_current_run=42.0,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            unmet_dehumidify_hours=25.0,
        ),
    )

    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING, run_name="Run 2")
    await hass.async_block_till_done()

    # Counters for the new run are reset, while the exported file kept Run 1's advisor findings
    assert coord.stored_state.counters.unmet_demand == UnmetDemandCounters()
    last_summary = coord.stored_state.last_run_summary
    assert last_summary is not None and last_summary.export_path is not None
    raw_export = await hass.async_add_executor_job(
        Path(last_summary.export_path).read_text,
        "utf-8",
    )
    exported = json.loads(raw_export)
    assert exported["setup_advisor"]["warmup_complete"] is True
    assert exported["setup_advisor"]["observed_hours"] == 100.0
    assert any(
        r["code"] == "add_dehumidifier" for r in exported["setup_advisor"]["recommendations"]
    )


async def test_diagnostics_redaction_export_filenames_and_trv_hvac_modes(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify outdoor weather redaction, unique export filenames, & TRV hvac_modes."""
    from custom_components.kraut_control.const import (
        CONF_OUTDOOR_WEATHER_ENTITY,
        EXPORT_FORMAT_MARKDOWN,
    )
    from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
    from custom_components.kraut_control.runs.export import async_save_export_file

    hass.config.config_dir = str(tmp_path)

    # 1) Diagnostics redacts outdoor_weather_entity (location-identifying reference)
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Diag Tent",
        data={
            CONF_NAME: "Diag Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.s3cr3t_hometown",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "TRV Room",
                "unique_id": "lung_room:trv_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "TRV Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                        CONF_ROOM_CLIMATE: "climate.radiator_trv",
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    diag = await async_get_config_entry_diagnostics(hass, entry)
    assert "s3cr3t" not in str(diag)
    assert diag["entry"]["options"][CONF_OUTDOOR_WEATHER_ENTITY] == "**REDACTED**"

    # 2) Setup Advisor inspects room_climate hvac_modes: heat-only TRV does NOT count as cooling
    hass.states.async_set(
        "climate.radiator_trv",
        "heat",
        {"hvac_modes": ["off", "heat"]},
    )
    rep_trv = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_cooling_hours=10.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    caps_trv = {c.key: c for c in rep_trv.capabilities}
    assert caps_trv["heating"].tier == TIER_VARIABLE
    assert caps_trv["cooling"].tier == TIER_NONE

    # Missing hvac_modes falls back to assuming cooling capability
    hass.states.async_set("climate.radiator_trv", "heat", {})
    caps_fallback = {c.key: c for c in build_capability_matrix(hass, entry)}
    assert caps_fallback["cooling"].tier == TIER_VARIABLE

    # 3) Collision-safe same-second export filenames
    sample_payload: dict[str, Any] = {
        "exported_at": "2026-12-12T12:00:00+00:00",
        "growbox": {
            "name": "Diag Tent",
            "genetics_type": "photoperiod",
            "active_phase": "early_flower",
        },
        "runs": [
            {
                "run_id": "run-001",
                "run_number": 1,
                "run_name": "Test Run",
                "status": "completed",
                "genetics_type": "photoperiod",
                "total_days": 70,
                "flower_days": 50,
                "total_energy_kwh": 100.0,
                "notes": "Clean harvest",
                "statistics": {},
                "snapshots": [],
            }
        ],
    }

    ts = datetime(2026, 12, 12, 12, 0, 0, tzinfo=UTC)
    p1 = await async_save_export_file(
        hass,
        growbox_name="Diag Tent",
        run_label="run-001",
        export_format=EXPORT_FORMAT_MARKDOWN,
        payload=sample_payload,
        now_utc=ts,
    )
    p2 = await async_save_export_file(
        hass,
        growbox_name="Diag Tent",
        run_label="run-001",
        export_format=EXPORT_FORMAT_MARKDOWN,
        payload=sample_payload,
        now_utc=ts,
    )
    assert p1 != p2
    assert p2.endswith("_2.md")


def test_setup_advisor_uis_circulation_and_auto_power_details(hass: HomeAssistant) -> None:
    """Verify Setup Advisor detects auto-discovered UIS controller guard and smart-plug power."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er

    ac_entry = MockConfigEntry(domain="ac_infinity", title="AC Infinity")
    ac_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_exh = dev_reg.async_get_or_create(
        config_entry_id=ac_entry.entry_id,
        identifiers={("ac_infinity", "adv_exh")},
        name="Exhaust",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "adv_exh_spd",
        suggested_object_id="adv_exh_on_power_level",
        device_id=dev_exh.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "adv_exh_mode",
        suggested_object_id="adv_exh_mode",
        device_id=dev_exh.id,
    )

    dev_circ = dev_reg.async_get_or_create(
        config_entry_id=ac_entry.entry_id,
        identifiers={("ac_infinity", "adv_circ")},
        name="Circ",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "adv_circ_spd",
        suggested_object_id="adv_circ_on_power_level",
        device_id=dev_circ.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "adv_circ_mode",
        suggested_object_id="adv_circ_mode",
        device_id=dev_circ.id,
    )

    dev_plug = dev_reg.async_get_or_create(
        config_entry_id=ac_entry.entry_id,
        identifiers={("shelly", "adv_light_plug")},
        name="Light Plug",
    )
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "adv_light",
        suggested_object_id="adv_growlight",
        device_id=dev_plug.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "adv_light_pw",
        suggested_object_id="adv_growlight_power",
        device_id=dev_plug.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="UIS Tent",
        data={
            CONF_NAME: "UIS Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GROW_LIGHT: "light.adv_growlight",
            CONF_EXHAUST_FAN: "number.adv_exh_on_power_level",
            CONF_CIRCULATION_FANS: ["number.adv_circ_on_power_level"],
        },
    )
    entry.add_to_hass(hass)

    caps = {c.key: c for c in build_capability_matrix(hass, entry)}
    assert caps["exhaust"].tier == TIER_VARIABLE
    assert any(d.key == "controller_guard" for d in caps["exhaust"].details)
    assert caps["circulation"].tier == TIER_VARIABLE
    assert any(d.key == "controller_guard" for d in caps["circulation"].details)
    assert any(d.key == "power_kwh" for d in caps["safety_sensors"].details)


def test_setup_advisor_two_axis_tiers_drying_phase_stages_and_72h_coupling(
    hass: HomeAssistant,
) -> None:
    """Verify T0-T4 tiers, 10-step UIS classification, drying-tent importance, stages & 72h status."""
    from custom_components.kraut_control.advisors.setup import (
        ADVISOR_STATUS_BOTTLENECK,
        ADVISOR_STATUS_NOT_NEEDED,
        ADVISOR_STATUS_ROOM_OK,
        IMPORTANCE_CORE,
        IMPORTANCE_HIGH,
        IMPORTANCE_NOT_NEEDED,
        IMPORTANCE_OPTIONAL,
        IMPORTANCE_SITUATIONAL,
        STAGE_FULL,
        STAGE_MONITORING,
        STAGE_PRECISION,
        STAGE_STARTER,
        serialize_setup_advisor_reports,
    )

    # 10-step AC Infinity UIS number entity (0..10 step 1) -> T3 Stepped; 0..100 -> T4 Variable
    hass.states.async_set("number.uis_exh", "4", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("number.pwm_led", "80", {"min": 0, "max": 100, "step": 1})
    hass.states.async_set("light.onoff_bulb", "on", {"supported_color_modes": ["onoff"]})

    # 1) Monitoring-only tent (sensors only) -> STAGE_MONITORING
    mon_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Monitor Tent",
        data={
            CONF_NAME: "Monitor Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
    )
    rep_mon = evaluate_setup_advisor(
        hass,
        mon_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=10.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert rep_mon.setup_stage == STAGE_MONITORING

    # 2) Starter tent (on/off light only) -> STAGE_STARTER
    starter_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Starter Tent",
        data={
            CONF_NAME: "Starter Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GROW_LIGHT: "light.onoff_bulb",
        },
    )
    rep_starter = evaluate_setup_advisor(
        hass,
        starter_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=10.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert rep_starter.setup_stage == STAGE_STARTER

    # 3) Precision tent (0-100 PWM LED = T4, 10-step UIS exhaust = T3) after 72h with no
    #    heat/cooling bottlenecks -> STAGE_PRECISION, importance-sorted, unneeded rows room_ok
    prec_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Precision Tent",
        data={
            CONF_NAME: "Precision Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GROW_LIGHT: "number.pwm_led",
            CONF_EXHAUST_FAN: "number.uis_exh",
        },
    )
    rep_prec = evaluate_setup_advisor(
        hass,
        prec_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=96.0, unmet_dehumidify_hours=20.0),
        active_phase=GrowthPhase.LATE_FLOWER,
        status_entity_id="sensor.precision_tent_controller_status",
    )
    assert rep_prec.setup_stage == STAGE_PRECISION
    by_key = {c.key: c for c in rep_prec.capabilities}
    assert by_key["light"].tier == TIER_VARIABLE
    assert by_key["light"].tier_code == "T4"
    assert by_key["exhaust"].tier == TIER_STEPPED
    assert by_key["exhaust"].tier_code == "T3"
    assert by_key["dehumidification"].advisor_status == ADVISOR_STATUS_BOTTLENECK
    assert by_key["dehumidification"].recommendation_code == "add_dehumidifier"
    assert by_key["heating"].advisor_status == ADVISOR_STATUS_ROOM_OK
    assert by_key["cooling"].advisor_status == ADVISOR_STATUS_ROOM_OK
    imp_seq = [c.importance for c in rep_prec.capabilities]
    assert imp_seq == [
        IMPORTANCE_CORE,
        IMPORTANCE_CORE,
        IMPORTANCE_CORE,
        IMPORTANCE_CORE,
        IMPORTANCE_HIGH,
        IMPORTANCE_HIGH,
        IMPORTANCE_SITUATIONAL,
        IMPORTANCE_SITUATIONAL,
        IMPORTANCE_SITUATIONAL,
        IMPORTANCE_OPTIONAL,
    ]
    serialized = serialize_setup_advisor_reports([rep_prec], locales=("en", "de"))
    assert serialized[0]["setup_stage"] == STAGE_PRECISION
    assert serialized[0]["status_entity_id"] == "sensor.precision_tent_controller_status"
    assert serialized[0]["i18n"]["de"]["setup_stage_label"] == "Präzisions-Autopilot"
    assert serialized[0]["i18n"]["en"]["setup_stage_label"] == "Precision Autopilot"
    md = format_setup_advisor_markdown([rep_prec], language="de")
    assert "Präzisions-Autopilot" in md
    assert "T3 · Mehrstufig" in md
    assert "Für deinen Raum nicht nötig ✓" in md

    # 4) Drying tent without light/irrigation -> not_needed at bottom, still STAGE_FULL
    dry_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Drying Tent",
        data={
            CONF_NAME: "Drying Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_EXHAUST_FAN: "number.uis_exh",
            CONF_DEHUMIDIFIER: "switch.dehum",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room:basement",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Basement",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                    }
                ),
            }
        ],
    )
    rep_dry = evaluate_setup_advisor(
        hass,
        dry_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0),
        active_phase=GrowthPhase.DRYING,
    )
    assert rep_dry.setup_stage == STAGE_FULL
    dry_by_key = {c.key: c for c in rep_dry.capabilities}
    assert dry_by_key["light"].importance == IMPORTANCE_NOT_NEEDED
    assert dry_by_key["light"].advisor_status == ADVISOR_STATUS_NOT_NEEDED
    assert dry_by_key["irrigation"].importance == IMPORTANCE_NOT_NEEDED
    assert dry_by_key["irrigation"].advisor_status == ADVISOR_STATUS_NOT_NEEDED
    assert [c.key for c in rep_dry.capabilities[-2:]] == ["light", "irrigation"]


def test_r9_setup_advisor_cold_boot_drying_cooling_and_hardware_completeness(
    hass: HomeAssistant,
) -> None:
    """Verify R9-02, R9-03, R9-06, R9-08: crash-safe tiers, registry fallback, drying & hardware."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er

    from custom_components.kraut_control.advisors.setup import (
        ADVISOR_STATUS_BOTTLENECK,
        ADVISOR_STATUS_NONE,
        ADVISOR_STATUS_ROOM_OK,
    )
    from custom_components.kraut_control.const import (
        CONF_PUMP_POWER_SENSOR,
        CONF_ROOM_EXTRACT_FAN,
    )

    # R9-02: Fan with supported_features=None or invalid string & bad number attrs must NOT crash
    hass.states.async_set("fan.none_feats", "on", {"supported_features": None})
    hass.states.async_set("fan.bad_feats", "on", {"supported_features": "invalid"})
    hass.states.async_set("number.nan_num", "5", {"min": float("nan"), "max": 10, "step": 1})
    hass.states.async_set("number.bad_num", "5", {"min": "not_a_num", "max": 10, "step": 1})

    ext_entry = MockConfigEntry(domain="ext_hw", title="External HW")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # Unavailable heat-only TRV: entity registry capabilities still mark it heat-only
    ent_reg.async_get_or_create(
        "climate",
        "ext_hw",
        "trv_cold_boot",
        suggested_object_id="cold_boot_trv",
        capabilities={"hvac_modes": ["off", "heat"]},
    )
    hass.states.async_set("climate.cold_boot_trv", "unavailable", {})

    # Variable fan currently unavailable -> registry supported_features still knows SET_SPEED!
    ent_reg.async_get_or_create(
        "fan",
        "ext_hw",
        "ec_cold_boot",
        suggested_object_id="cold_boot_ec_fan",
        supported_features=int(FanEntityFeature.SET_SPEED),
    )
    hass.states.async_set("fan.cold_boot_ec_fan", "unavailable", {})

    # UIS Grow Light (number + sibling mode select) & irrigation pump auto-power
    dev_led = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "uis_led_port")},
        name="UIS Light",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_led_lvl",
        suggested_object_id="uis_led_on_power_level",
        device_id=dev_led.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "uis_led_mode",
        suggested_object_id="uis_led_mode",
        device_id=dev_led.id,
    )
    dev_pump = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "pump_plug")},
        name="Pump Plug",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "pump_sw",
        suggested_object_id="irr_pump",
        device_id=dev_pump.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "pump_pw",
        suggested_object_id="irr_pump_power",
        device_id=dev_pump.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    # Split-KWL extract fan + shading covers in Lung Room
    hass.states.async_set(
        "fan.split_extract", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )

    entry_hw = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="HW\nTent",
        data={
            CONF_NAME: "HW\nTent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GROW_LIGHT: "number.uis_led_on_power_level",
            CONF_EXHAUST_FAN: "fan.cold_boot_ec_fan",
            CONF_CIRCULATION_FANS: [
                "fan.none_feats",
                "fan.bad_feats",
                "number.nan_num",
                "number.bad_num",
                "input_boolean.circ_fallback",
            ],
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Split Room",
                "unique_id": "split_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Split Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                        CONF_ROOM_CLIMATE: "climate.cold_boot_trv",
                        CONF_ROOM_EXTRACT_FAN: "fan.split_extract",
                        CONF_SHADING_COVERS: ["cover.shade"],
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pump Zone",
                "unique_id": "pump_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Pump Zone",
                        CONF_IRRIGATION_ACTUATOR: "switch.irr_pump",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            },
        ],
    )
    caps_hw = {c.key: c for c in build_capability_matrix(hass, entry_hw)}
    assert caps_hw["exhaust"].tier == TIER_VARIABLE
    assert caps_hw["heating"].tier == TIER_VARIABLE
    assert caps_hw["cooling"].tier == TIER_ON_OFF  # only shading_covers, NOT cold_boot_trv!
    assert any(d.key == "controller_guard" for d in caps_hw["light"].details)
    assert caps_hw["lung_room"].tier == TIER_VARIABLE
    assert any(d.key == "kwl_linked" for d in caps_hw["lung_room"].details)
    assert any(d.key == "power_kwh" for d in caps_hw["safety_sensors"].details)

    # Explicit CONF_PUMP_POWER_SENSOR also triggers power_kwh
    entry_pump_explicit = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Pump Power Tent",
        data={
            CONF_NAME: "Pump Power Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Z1",
                "unique_id": "z1_pwr",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Z1",
                        CONF_IRRIGATION_ACTUATOR: "valve.z1",
                        CONF_PUMP_POWER_SENSOR: "sensor.pump_watts",
                    }
                ),
            }
        ],
    )
    caps_pp = {c.key: c for c in build_capability_matrix(hass, entry_pump_explicit)}
    assert any(d.key == "power_kwh" for d in caps_pp["safety_sensors"].details)

    # R9-03: In DRYING with on/off grow light + high cooling demand, NEVER suggest dimmable light!
    hass.states.async_set("light.onoff_dry", "on", {"supported_color_modes": ["onoff"]})
    hass.states.async_set("fan.onoff_dry_exh", "on", {"supported_features": 0})
    dry_hot_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Hot Dry Tent",
        data={
            CONF_NAME: "Hot Dry Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GROW_LIGHT: "light.onoff_dry",
            CONF_EXHAUST_FAN: "fan.onoff_dry_exh",
        },
    )
    rep_dry_hot = evaluate_setup_advisor(
        hass,
        dry_hot_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_cooling_hours=16.0),
        active_phase=GrowthPhase.DRYING,
    )
    dry_codes = {r.code for r in rep_dry_hot.recommendations}
    assert "upgrade_dimmable_light" not in dry_codes
    assert "upgrade_ec_exhaust" in dry_codes

    # R9-03: Cooling bottleneck with on/off light must NOT mark cooling or lung_room as room_ok!
    rep_veg_hot = evaluate_setup_advisor(
        hass,
        dry_hot_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=100.0, unmet_cooling_hours=9.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    veg_caps = {c.key: c for c in rep_veg_hot.capabilities}
    assert veg_caps["light"].advisor_status == ADVISOR_STATUS_BOTTLENECK
    assert veg_caps["cooling"].advisor_status == ADVISOR_STATUS_NONE
    assert veg_caps["lung_room"].advisor_status != ADVISOR_STATUS_ROOM_OK
    assert veg_caps["heating"].advisor_status == ADVISOR_STATUS_ROOM_OK

    # R9-03: observed_hours=0 is never warmup_complete (even warmup=0); ratio clamps <= 100%
    rep_zero = evaluate_setup_advisor(
        hass,
        dry_hot_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=0.0),
        active_phase=GrowthPhase.EARLY_VEG,
        warmup_hours=0.0,
    )
    assert rep_zero.warmup_complete is False

    rep_clamp = evaluate_setup_advisor(
        hass,
        dry_hot_entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=80.0,
            unmet_dehumidify_hours=120.0,
            unmet_heating_hours=float("nan"),
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    dehum_rec = next(r for r in rep_clamp.recommendations if r.code == "add_dehumidifier")
    assert dehum_rec.observed_pct == 100.0

    # R9-08: Multiline growbox name normalized in Markdown headings
    md_two = format_setup_advisor_markdown(
        [
            evaluate_setup_advisor(
                hass,
                entry_hw,
                unmet_demand=UnmetDemandCounters(),
                active_phase=GrowthPhase.EARLY_VEG,
            ),
            rep_zero,
        ],
        language="en",
    )
    assert "### HW Tent —" in md_two


def test_setup_advisor_detects_saturated_humidifier_and_cooling_capacity_bottlenecks(
    hass: HomeAssistant,
) -> None:
    """Verify Setup Advisor flags configured humidifiers/coolers running at capacity."""
    from custom_components.kraut_control.advisors.setup import ADVISOR_STATUS_BOTTLENECK

    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("fan.ec_exh", "on", {"supported_features": 1, "percentage": 40})
    hass.states.async_set("humidifier.tent_hum", "on")
    hass.states.async_set("climate.tent_ac", "cool", {"hvac_modes": ["off", "cool"]})
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Equipped Tent",
        data={
            CONF_NAME: "Equipped Tent",
            CONF_GROW_LIGHT: "light.dim_led",
            CONF_EXHAUST_FAN: "fan.ec_exh",
            CONF_HUMIDIFIER: "humidifier.tent_hum",
            CONF_COOLER: "climate.tent_ac",
        },
    )

    # 1) Configured humidifier saturated or in warm/dry conflict >= 10% -> bottleneck (not all_good)
    rep_hum_sat = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            saturated_humidify_hours=18.0,
            heat_humidity_conflict_hours=24.0,
        ),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    hum_codes = {r.code for r in rep_hum_sat.recommendations}
    assert "humidifier_at_capacity_or_heat_conflict" in hum_codes
    assert "add_humidifier" not in hum_codes
    hum_cap = next(c for c in rep_hum_sat.capabilities if c.key == "humidification")
    assert hum_cap.advisor_status == ADVISOR_STATUS_BOTTLENECK

    # 2) Configured cooler saturated >= 10% (both with and without >= 8% unmet_cooling_hours)
    rep_cool_sat_only = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            saturated_cooling_hours=15.0,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "cooling_at_capacity" in {r.code for r in rep_cool_sat_only.recommendations}

    rep_cool_both = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            unmet_cooling_hours=12.0,
            saturated_cooling_hours=14.0,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "cooling_at_capacity" in {r.code for r in rep_cool_both.recommendations}
    cool_cap = next(c for c in rep_cool_both.capabilities if c.key == "cooling")
    assert cool_cap.advisor_status == ADVISOR_STATUS_BOTTLENECK
    md_de = format_setup_advisor_markdown([rep_hum_sat], language="de")
    assert "Befeuchter am Limit" in md_de


async def test_cg12_outdoor_humidity_sensor_telemetry_advisor_and_redaction(
    hass: HomeAssistant,
) -> None:
    """Verify outdoor_humidity_sensor merging, Setup Advisor KWL hint, and diagnostics redaction."""
    from custom_components.kraut_control.const import (
        CONF_OUTDOOR_HUMIDITY_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_ROOM_NAME,
        CONF_ROOM_VENTILATION_ENTITY,
    )
    from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
    from custom_components.kraut_control.telemetry import read_outdoor_zone

    hass.states.async_set(
        "sensor.outdoor_t",
        "14.5",
        {"unit_of_measurement": "°C", "device_class": "temperature"},
    )
    hass.states.async_set(
        "sensor.outdoor_rh",
        "48.0",
        {"unit_of_measurement": "%", "device_class": "humidity"},
    )
    hass.states.async_set("weather.local", "cloudy", {"temperature": 16.0})

    # 1) read_outdoor_zone combines temp-only sensor.* + outdoor_humidity_sensor
    combined = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "sensor.outdoor_t",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.outdoor_rh",
        },
    )
    assert combined is not None
    assert combined.temperature_c == 14.5
    assert combined.relative_humidity_pct == 48.0

    # Dedicated outdoor humidity sensor alone also works; weather.* without humidity is complemented
    hum_only = read_outdoor_zone(hass, {CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.outdoor_rh"})
    assert hum_only is not None
    assert hum_only.temperature_c is None
    assert hum_only.relative_humidity_pct == 48.0

    weather_plus_hum = read_outdoor_zone(
        hass,
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.local",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.outdoor_rh",
        },
    )
    assert weather_plus_hum is not None
    assert weather_plus_hum.temperature_c == 16.0
    assert weather_plus_hum.relative_humidity_pct == 48.0

    # 2) Setup Advisor warns immediately when a KWL Lung Room has a single outdoor sensor.*
    kwl_sub = {
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": "Grow Room",
        "unique_id": "lr_kwl",
        "data": MappingProxyType(
            {
                CONF_ROOM_NAME: "Grow Room",
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl",
            }
        ),
    }
    entry_single = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="KWL Tent",
        data={CONF_NAME: "KWL Tent", CONF_GROW_LIGHT: "light.dim", CONF_EXHAUST_FAN: "fan.exh"},
        options={CONF_OUTDOOR_WEATHER_ENTITY: "sensor.outdoor_t"},
        subentries_data=[kwl_sub],
    )
    rep_single = evaluate_setup_advisor(
        hass,
        entry_single,
        unmet_demand=UnmetDemandCounters(observed_hours=2.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert [r.code for r in rep_single.recommendations] == ["add_outdoor_humidity_sensor"]
    sec_single = next(c for c in rep_single.capabilities if c.key == "safety_sensors")
    assert "single sensor" in sec_single.format_detail(lang="en").lower()
    assert "Außenfeuchte-Sensor" in format_setup_advisor_markdown([rep_single], language="de")

    # Pairing outdoor_humidity_sensor clears the warning and redacts both entities in diagnostics
    entry_paired = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="KWL Tent Paired",
        data={CONF_NAME: "KWL Tent Paired"},
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "sensor.outdoor_t",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.outdoor_rh",
        },
        subentries_data=[kwl_sub],
    )
    rep_paired = evaluate_setup_advisor(
        hass,
        entry_paired,
        unmet_demand=UnmetDemandCounters(observed_hours=2.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert rep_paired.recommendations == ()
    diag = await async_get_config_entry_diagnostics(hass, entry_paired)
    assert diag["entry"]["options"][CONF_OUTDOOR_WEATHER_ENTITY] == "**REDACTED**"
    assert diag["entry"]["options"][CONF_OUTDOOR_HUMIDITY_SENSOR] == "**REDACTED**"


def test_idea25_setup_advisor_prioritizes_raising_user_limits_over_hardware_upgrades(
    hass: HomeAssistant,
) -> None:
    """Verify Setup Advisor recommends raising user limits before buying hardware (#25)."""
    hass.states.async_set("fan.ec_exh", "on", {"percentage": 60, "supported_features": 1})
    hass.states.async_set("fan.circ", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Limited Tent",
        data={
            CONF_NAME: "Limited Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_EXHAUST_FAN: "fan.ec_exh",
            CONF_CIRCULATION_FANS: ["fan.circ"],
            CONF_GROW_LIGHT: "light.dim_led",
        },
    )

    # 1) Cooling & dehum bottlenecks while exhaust is user-capped -> recommend raising exhaust limit (P2)
    #    instead of buying a dehumidifier or AC!
    rep_capped = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            unmet_cooling_hours=15.0,
            unmet_dehumidify_hours=18.0,
            user_capped_exhaust_hours=14.0,
            user_capped_circulation_hours=12.0,
            user_capped_light_hours=16.0,
            user_capped_lung_ventilation_hours=15.0,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    rec_codes = [r.code for r in rep_capped.recommendations]
    assert "raise_exhaust_limit" in rec_codes
    assert "add_dehumidifier" not in rec_codes
    assert "add_cooling_or_shading" not in rec_codes
    assert "raise_circulation_limit" in rec_codes
    assert "raise_light_limit" in rec_codes
    assert "raise_lung_ventilation_limit" in rec_codes

    # Verify EN and DE localization renders cleanly
    md_en = format_setup_advisor_markdown([rep_capped], language="en")
    md_de = format_setup_advisor_markdown([rep_capped], language="de")
    assert "Raise maximum exhaust speed" in md_en
    assert "Maximale Abluft oder Nachtruhe-Grenze anheben" in md_de
    assert "Maximale Grow-Licht-Intensität anheben" in md_de

    # 2) Standalone exhaust cap >= 10% without unmet cool/dehum still emits P3 raise_exhaust_limit
    rep_standalone = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            user_capped_exhaust_hours=12.0,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert [(r.code, r.priority) for r in rep_standalone.recommendations] == [
        ("raise_exhaust_limit", "P3")
    ]


def test_idea28_capacity_and_oversizing_setup_advisor_recommendations(
    hass: HomeAssistant,
) -> None:
    """Verify Setup Advisor Stage 1 saturation & Stage 2 7-day oversizing recommendations (#28)."""
    from custom_components.kraut_control.advisors.setup import ADVISOR_STATUS_BOTTLENECK
    from custom_components.kraut_control.const import (
        CONF_DEHUMIDIFIER,
        CONF_HEATER,
    )
    from custom_components.kraut_control.engine import RoleLoadCounters

    hass.states.async_set("fan.ec_exh", "on", {"percentage": 60, "supported_features": 1})
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("switch.dehum", "on")
    hass.states.async_set("switch.heater", "on")

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Capacity Tent",
        data={
            CONF_NAME: "Capacity Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_EXHAUST_FAN: "fan.ec_exh",
            CONF_GROW_LIGHT: "light.dim_led",
            CONF_DEHUMIDIFIER: "switch.dehum",
            CONF_HEATER: "switch.heater",
        },
    )

    # 1) Stage 1 saturation across dehumidifier, heater, exhaust, light_too_weak, light_thermally_limited
    rep_sat = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=100.0),
        role_load=(
            ("dehumidifier", RoleLoadCounters(saturated_hours=15.0)),
            ("heater", RoleLoadCounters(saturated_hours=12.0)),
            ("exhaust_fan", RoleLoadCounters(saturated_hours=14.0)),
            ("grow_light", RoleLoadCounters(saturated_hours=11.0, thermal_dimming_hours=13.0)),
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    sat_codes = {r.code for r in rep_sat.recommendations}
    assert {
        "dehumidifier_at_capacity",
        "heater_at_capacity",
        "exhaust_at_capacity",
        "light_too_weak",
        "light_thermally_limited",
    } <= sat_codes

    # EN and DE markdown render cleanly
    md_en = format_setup_advisor_markdown([rep_sat], language="en")
    md_de = format_setup_advisor_markdown([rep_sat], language="de")
    assert "Dehumidifier running at capacity" in md_en
    assert "Heater running at capacity" in md_en
    assert "Exhaust fan running at capacity" in md_en
    assert "Grow light at 100% below PPFD target" in md_en
    assert "Grow light frequently dimmed by heat protection" in md_en
    assert "Luftentfeuchter am Kapazitätslimit" in md_de
    assert "Abluft am Kapazitätslimit" in md_de

    # 2) User cap suppresses exhaust_at_capacity and light_too_weak
    rep_user_capped = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            user_capped_exhaust_hours=12.0,
            user_capped_light_hours=12.0,
        ),
        role_load=(
            ("exhaust_fan", RoleLoadCounters(saturated_hours=14.0)),
            ("grow_light", RoleLoadCounters(saturated_hours=14.0)),
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    capped_codes = {r.code for r in rep_user_capped.recommendations}
    assert "exhaust_at_capacity" not in capped_codes
    assert "light_too_weak" not in capped_codes
    assert "raise_exhaust_limit" in capped_codes
    assert "raise_light_limit" in capped_codes

    # 3) Stage 2 oversizing info hints (P4) unlock ONLY at >= 168 h and never paint rows as bottleneck
    oversize_roles = (
        ("heater", RoleLoadCounters(demand_hours=10.0, cycles=60, cycle_guard_hits=20)),
        ("exhaust_fan", RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0)),
    )
    rep_pre_7d = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=120.0),
        role_load=oversize_roles,
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert rep_pre_7d.recommendations == ()

    rep_7d = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=180.0),
        role_load=oversize_roles,
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    by_code = {r.code: r for r in rep_7d.recommendations}
    assert set(by_code) == {"oversized_appliance_short_cycling", "oversized_exhaust_fan"}
    assert by_code["oversized_appliance_short_cycling"].priority == "P4"
    assert by_code["oversized_exhaust_fan"].priority == "P4"
    assert all(c.advisor_status != ADVISOR_STATUS_BOTTLENECK for c in rep_7d.capabilities)
    assert "überwiegend auf Minimalstufe" in format_setup_advisor_markdown([rep_7d], language="de")


def test_setup_advisor_camera_unavailable_diagnostic_detail(hass: HomeAssistant) -> None:
    """Setup Advisor reports unavailable single & multi cameras without altering control tiers (#24)."""
    from custom_components.kraut_control.const import CONF_TENT_CAMERAS

    # 1) Single camera unavailable
    hass.states.async_set("camera.offline_cam", "unavailable")
    single_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Cam Box",
        data={
            CONF_NAME: "Cam Box",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
        options={CONF_TENT_CAMERA: "camera.offline_cam"},
    )
    caps_single = {c.key: c for c in build_capability_matrix(hass, single_entry)}
    assert caps_single["safety_sensors"].tier == TIER_PASSIVE
    assert "Camera (unavailable)" in caps_single["safety_sensors"].format_detail(lang="en")
    assert "Kamera (nicht verfügbar)" in caps_single["safety_sensors"].format_detail(lang="de")

    # 2) Multi-camera: 1 available, 1 unavailable
    hass.states.async_set("camera.top_cam", "idle")
    hass.states.async_set("image.side_cam", "unknown")
    multi_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Multi Cam Box",
        data={
            CONF_NAME: "Multi Cam Box",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
        options={
            CONF_TENT_CAMERA: "camera.top_cam",
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.top_cam", "label": "Top"},
                {"entity_id": "image.side_cam", "label": "Side"},
            ],
        },
    )
    caps_multi_unavail = {c.key: c for c in build_capability_matrix(hass, multi_entry)}
    assert "2 cameras (1 unavailable)" in caps_multi_unavail["safety_sensors"].format_detail(
        lang="en"
    )
    assert "2 Kameras (1 nicht verfügbar)" in caps_multi_unavail["safety_sensors"].format_detail(
        lang="de"
    )

    # 3) Multi-camera: both available
    hass.states.async_set("image.side_cam", "2026-06-15T12:00:00+00:00")
    caps_multi_ok = {c.key: c for c in build_capability_matrix(hass, multi_entry)}
    assert "2 cameras" in caps_multi_ok["safety_sensors"].format_detail(lang="en")
    assert "unavailable" not in caps_multi_ok["safety_sensors"].format_detail(lang="en")
    assert "2 Kameras" in caps_multi_ok["safety_sensors"].format_detail(lang="de")
