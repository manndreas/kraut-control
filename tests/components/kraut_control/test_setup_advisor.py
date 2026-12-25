"""Tests for Setup Capabilities Matrix, Unmet-Demand counters, and Hardware Advisor."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any

import pytest
from homeassistant.components.fan import FanEntityFeature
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
)
from custom_components.kraut_control.const import (
    CONF_CO2_SENSOR,
    CONF_EC_SENSOR,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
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
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_ZONE_NAME,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    EnergyCounters,
    GrowthPhase,
    PersistentCounters,
    RoleLoadCounters,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import UnmetDemandCounters
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.runs.export import (
    async_build_growbox_export,
    format_export_markdown,
)

from ._helpers import make_growbox_entry, make_tick


def test_engine_tracks_unmet_demand_hours_and_store_roundtrip() -> None:
    """Verify engine accumulates unmet climate demand hours and persists them in Store."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = PersistentCounters(last_tick_utc=now - timedelta(minutes=10))
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # Warm & humid tent with hotter/wetter lung room -> both cooling & drying saturated
    res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=28.5,
            rh_pct=68.0,
            lung_temp_c=29.0,
            lung_rh_pct=72.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
            counters=prev,
        )
    )
    ud = res.counters.unmet_demand
    assert ud.observed_hours == pytest.approx(10.0 / 60.0, abs=1e-3)
    assert ud.unmet_dehumidify_hours > 0.1
    assert ud.unmet_cooling_hours > 0.1
    assert ud.unmet_heating_hours == 0.0

    # Store roundtrip + missing unmet_demand defaults cleanly
    state = StoredGrowboxState(counters=res.counters)
    raw = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.counters.unmet_demand == ud

    missing_unmet_raw = dict(raw)
    missing_unmet_raw["counters"] = {
        k: v for k, v in dict(raw["counters"]).items() if k != "unmet_demand"
    }
    missing_state = StoredGrowboxState.from_dict(missing_unmet_raw)
    assert missing_state.counters.unmet_demand == UnmetDemandCounters()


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
    minimal = make_growbox_entry(
        name="Minimal Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        genetics_type="photoperiod",
        initial_phase="seedling",
        phase_day=1,
        grow_light="light.onoff_led",
        lights_on_time="06:00:00",
        exhaust_fan="fan.onoff_exh",
        carbon_filter_installed=False,
        circulation_fans=("fan.stepped_circ",),
        operating_mode="autopilot",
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
    assert "Boden-Wasserlecksensor" in rep_warm.recommendations[0].title(lang="de")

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
    dim_tent = make_growbox_entry(
        name="Dim Tent",
        initial_phase="seedling",
        grow_light="light.dim_led",
        exhaust_fan="switch.ac_fan",
        carbon_filter_installed=False,
        circulation_fans=("fan.stepped_circ",),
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
    var_tent = make_growbox_entry(
        name="Var Tent",
        initial_phase="seedling",
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        carbon_filter_installed=False,
        circulation_fans=("fan.stepped_circ",),
    )
    rep_cool = evaluate_setup_advisor(
        hass,
        var_tent,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_cooling_hours=10.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "add_cooling_or_shading" in {r.code for r in rep_cool.recommendations}

    # 2) Fully equipped setup after warmup with low unmet demand -> positive confirmation ✓
    equipped = make_growbox_entry(
        name="Pro Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=20,
        grow_light="light.dim_led",
        grow_light_power_switch="switch.led_relay",
        lights_on_time="06:00:00",
        exhaust_fan="fan.var_exh",
        exhaust_mode_select="select.uis_mode",
        carbon_filter_installed=True,
        circulation_fans=("fan.var_exh",),
        humidifier="humidifier.tent_h",
        dehumidifier="humidifier.tent_d",
        heater="climate.tent_heat",
        cooler="climate.tent_ac",
        operating_mode="autopilot",
        options={
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door",
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir",
            CONF_POWER_SENSOR: "sensor.watts",
            CONF_PPFD_SENSOR: "sensor.ppfd",
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent"}],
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
    assert rep_ok.warmup_complete is True
    assert rep_ok.recommendations == ()


async def test_export_includes_setup_advisor_section(hass: HomeAssistant) -> None:
    """Verify JSON and Markdown run exports include capabilities and next-run recommendations."""
    entry = make_growbox_entry(
        name="Export Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=14,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        circulation_fans=(),
        operating_mode="autopilot",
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
    assert rep_de_warm.observed_hours == pytest.approx(12.5)
    assert rep_de_warm.warmup_complete is False

    rep_de_rec = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_dehumidify_hours=10.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "12,5\u00a0%" in rep_de_rec.recommendations[0].reason(lang="de")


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

    entry = make_growbox_entry(
        entry_id="01KRAUTAUTOEXPORTADV0001",
        unique_id="auto_export_adv_1",
        name="Auto Export Tent",
        temp_sensors=("sensor.ar_t",),
        humidity_sensors=("sensor.ar_h",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=30,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        circulation_fans=(),
        operating_mode="autopilot",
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
        energy=EnergyCounters(energy_kwh_current_run=42.0),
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
    entry = make_growbox_entry(
        name="Diag Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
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

    entry = make_growbox_entry(
        name="UIS Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.adv_growlight",
        exhaust_fan="number.adv_exh_on_power_level",
        circulation_fans=("number.adv_circ_on_power_level",),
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
    mon_entry = make_growbox_entry(
        name="Monitor Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
    )
    rep_mon = evaluate_setup_advisor(
        hass,
        mon_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=10.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert rep_mon.setup_stage == STAGE_MONITORING

    # 2) Starter tent (on/off light only) -> STAGE_STARTER
    starter_entry = make_growbox_entry(
        name="Starter Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.onoff_bulb",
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
    prec_entry = make_growbox_entry(
        name="Precision Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="number.pwm_led",
        exhaust_fan="number.uis_exh",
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
    de_caps = {c["subsystem"]: c for c in serialized[0]["i18n"]["de"]["capabilities"]}
    assert de_caps["exhaust"]["tier_code"] == "T3"
    assert de_caps["exhaust"]["tier_label"] == "Mehrstufig"
    assert any(
        c["advisor_status_label"] == "Für diesen Raum nicht nötig"
        for c in serialized[0]["i18n"]["de"]["capabilities"]
    )

    # 4) Drying tent without light/irrigation -> not_needed at bottom, still STAGE_FULL
    dry_entry = make_growbox_entry(
        name="Drying Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        exhaust_fan="number.uis_exh",
        dehumidifier="switch.dehum",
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


def test_setup_advisor_cold_boot_drying_cooling_and_hardware_completeness(
    hass: HomeAssistant,
) -> None:
    """Verify crash-safe tiers, registry fallback, drying cooling, and hardware completeness."""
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

    # Fan with supported_features=None or invalid string & bad number attrs must NOT crash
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

    entry_hw = make_growbox_entry(
        name="HW\nTent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="number.uis_led_on_power_level",
        exhaust_fan="fan.cold_boot_ec_fan",
        circulation_fans=(
            "fan.none_feats",
            "fan.bad_feats",
            "number.nan_num",
            "number.bad_num",
            "input_boolean.circ_fallback",
        ),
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
    entry_pump_explicit = make_growbox_entry(
        name="Pump Power Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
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

    # In DRYING with on/off grow light + high cooling demand, NEVER suggest dimmable light!
    hass.states.async_set("light.onoff_dry", "on", {"supported_color_modes": ["onoff"]})
    hass.states.async_set("fan.onoff_dry_exh", "on", {"supported_features": 0})
    dry_hot_entry = make_growbox_entry(
        name="Hot Dry Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.onoff_dry",
        exhaust_fan="fan.onoff_dry_exh",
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

    # Cooling bottleneck with on/off light must NOT mark cooling or lung_room as room_ok!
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

    # observed_hours=0 is never warmup_complete (even warmup=0); ratio clamps <= 100%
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


def test_setup_advisor_detects_saturated_humidifier_and_cooling_capacity_bottlenecks(
    hass: HomeAssistant,
) -> None:
    """Verify Setup Advisor flags configured humidifiers/coolers running at capacity."""
    from custom_components.kraut_control.advisors.setup import ADVISOR_STATUS_BOTTLENECK

    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("fan.ec_exh", "on", {"supported_features": 1, "percentage": 40})
    hass.states.async_set("humidifier.tent_hum", "on")
    hass.states.async_set("climate.tent_ac", "cool", {"hvac_modes": ["off", "cool"]})
    entry = make_growbox_entry(
        name="Equipped Tent",
        grow_light="light.dim_led",
        exhaust_fan="fan.ec_exh",
        humidifier="humidifier.tent_hum",
        cooler="climate.tent_ac",
    )

    # 1) Configured humidifier saturated or in warm/dry conflict >= 10% -> bottleneck (not all_good)
    rep_hum_sat = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            heat_humidity_conflict_hours=24.0,
        ),
        role_load=(("humidifier", RoleLoadCounters(saturated_hours=18.0)),),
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
        unmet_demand=UnmetDemandCounters(observed_hours=100.0),
        role_load=(("cooler", RoleLoadCounters(saturated_hours=15.0)),),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "cooling_at_capacity" in {r.code for r in rep_cool_sat_only.recommendations}

    rep_cool_both = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            unmet_cooling_hours=12.0,
        ),
        role_load=(("cooler", RoleLoadCounters(saturated_hours=14.0)),),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert "cooling_at_capacity" in {r.code for r in rep_cool_both.recommendations}
    cool_cap = next(c for c in rep_cool_both.capabilities if c.key == "cooling")
    assert cool_cap.advisor_status == ADVISOR_STATUS_BOTTLENECK
    hum_rec = next(
        r
        for r in rep_hum_sat.recommendations
        if r.code == "humidifier_at_capacity_or_heat_conflict"
    )
    assert "Luftbefeuchter am Limit" in hum_rec.title(lang="de")


async def test_outdoor_humidity_sensor_telemetry_advisor_and_redaction(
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
    entry_single = make_growbox_entry(
        name="KWL Tent",
        grow_light="light.dim",
        exhaust_fan="fan.exh",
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
    assert "Außenfeuchte-Sensor" in rep_single.recommendations[0].title(lang="de")

    # Pairing outdoor_humidity_sensor clears the warning and redacts both entities in diagnostics
    entry_paired = make_growbox_entry(
        name="KWL Tent Paired",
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


def test_setup_advisor_prioritizes_raising_user_limits_over_hardware_upgrades(
    hass: HomeAssistant,
) -> None:
    """Verify Setup Advisor recommends raising user limits before buying hardware."""
    hass.states.async_set("fan.ec_exh", "on", {"percentage": 60, "supported_features": 1})
    hass.states.async_set("fan.circ", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})

    entry = make_growbox_entry(
        name="Limited Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        exhaust_fan="fan.ec_exh",
        circulation_fans=("fan.circ",),
        grow_light="light.dim_led",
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
    titles_en = {r.title(lang="en") for r in rep_capped.recommendations}
    titles_de = {r.title(lang="de") for r in rep_capped.recommendations}
    assert "Raise maximum exhaust speed or quiet-hours cap" in titles_en
    assert "Maximale Abluft oder Nachtruhe-Grenze anheben" in titles_de
    assert "Maximale Lichtintensität anheben" in titles_de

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


def test_capacity_and_oversizing_setup_advisor_recommendations(
    hass: HomeAssistant,
) -> None:
    """Verify Setup Advisor saturation & 7-day oversizing recommendations."""
    from custom_components.kraut_control.advisors.setup import ADVISOR_STATUS_BOTTLENECK
    from custom_components.kraut_control.engine import RoleLoadCounters

    hass.states.async_set("fan.ec_exh", "on", {"percentage": 60, "supported_features": 1})
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("switch.dehum", "on")
    hass.states.async_set("switch.heater", "on")

    entry = make_growbox_entry(
        name="Capacity Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        exhaust_fan="fan.ec_exh",
        grow_light="light.dim_led",
        dehumidifier="switch.dehum",
        heater="switch.heater",
    )

    # 1) Saturation across dehumidifier, heater, exhaust, light_too_weak, light_thermally_limited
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

    # EN and DE localization render cleanly
    sat_titles_en = {r.title(lang="en") for r in rep_sat.recommendations}
    sat_titles_de = {r.title(lang="de") for r in rep_sat.recommendations}
    assert "Dehumidifier running at capacity" in sat_titles_en
    assert "Heater running at capacity" in sat_titles_en
    assert "Exhaust fan running at capacity" in sat_titles_en
    assert "Grow light at 100% below PPFD target" in sat_titles_en
    assert "Grow light frequently dimmed by heat protection" in sat_titles_en
    assert "Luftentfeuchter am Kapazitätslimit" in sat_titles_de
    assert "Abluft am Kapazitätslimit" in sat_titles_de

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

    # 3) Oversizing info hints (P4) unlock ONLY at >= 168 h and never paint rows as bottleneck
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
    assert "überwiegend auf Minimalstufe" in by_code["oversized_exhaust_fan"].title(lang="de")


def test_setup_advisor_camera_unavailable_diagnostic_detail(hass: HomeAssistant) -> None:
    """Setup Advisor reports unavailable single & multi cameras without altering control tiers."""
    # 1) Single camera unavailable
    hass.states.async_set("camera.offline_cam", "unavailable")
    single_entry = make_growbox_entry(
        name="Cam Box",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.offline_cam"}]},
    )
    caps_single = {c.key: c for c in build_capability_matrix(hass, single_entry)}
    assert caps_single["safety_sensors"].tier == TIER_PASSIVE
    assert "Camera (unavailable)" in caps_single["safety_sensors"].format_detail(lang="en")
    assert "Kamera (nicht verfügbar)" in caps_single["safety_sensors"].format_detail(lang="de")

    # 2) Multi-camera: 1 available, 1 unavailable
    hass.states.async_set("camera.top_cam", "idle")
    hass.states.async_set("image.side_cam", "unknown")
    multi_entry = make_growbox_entry(
        name="Multi Cam Box",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        options={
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


def test_setup_advisor_pluralizes_fans_and_irrigation_zones_en_and_de(
    hass: HomeAssistant,
) -> None:
    """Setup Advisor renders singular '1 fan'/'1 zone' vs plural '2 fans'/'2 zones' in EN & DE."""
    from custom_components.kraut_control.const import (
        CONF_EC_SENSOR,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    )

    hass.states.async_set("fan.circ_1", "on", {"supported_features": 1, "percentage": 40})
    hass.states.async_set("fan.circ_2", "on", {"supported_features": 1, "percentage": 40})

    # 1 fan + 1 zone (no EC/pH)
    entry_one = make_growbox_entry(
        name="Singular Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        circulation_fans=("fan.circ_1",),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "zone_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone 1",
                        CONF_IRRIGATION_ACTUATOR: "switch.pump_1",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            }
        ],
    )
    caps_one = {c.key: c for c in build_capability_matrix(hass, entry_one)}
    assert caps_one["circulation"].format_detail(lang="en") == "1 fan"
    assert caps_one["circulation"].format_detail(lang="de") == "1 Lüfter"
    assert caps_one["irrigation"].format_detail(lang="en") == "1 zone · Schedule"
    assert caps_one["irrigation"].format_detail(lang="de") == "1 Zone · Intervall"

    # 1 zone with EC/pH
    entry_one_ec = make_growbox_entry(
        name="Singular EC Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "zone_1_ec",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone 1",
                        CONF_IRRIGATION_ACTUATOR: "switch.pump_1",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_EC_SENSOR: "sensor.ec_1",
                    }
                ),
            }
        ],
    )
    caps_one_ec = {c.key: c for c in build_capability_matrix(hass, entry_one_ec)}
    assert caps_one_ec["irrigation"].format_detail(lang="en") == "1 zone · Pulse & soak VWC · EC/pH"
    assert caps_one_ec["irrigation"].format_detail(lang="de") == "1 Zone · Pulse & Soak VWC · EC/pH"

    # 2 fans + 2 zones (both without and with EC/pH)
    entry_two = make_growbox_entry(
        name="Plural Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        circulation_fans=("fan.circ_1", "fan.circ_2"),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone A",
                "unique_id": "zone_a",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone A",
                        CONF_IRRIGATION_ACTUATOR: "switch.pump_a",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone B",
                "unique_id": "zone_b",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone B",
                        CONF_IRRIGATION_ACTUATOR: "switch.pump_b",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            },
        ],
    )
    caps_two = {c.key: c for c in build_capability_matrix(hass, entry_two)}
    assert caps_two["circulation"].format_detail(lang="en") == "2 fans"
    assert caps_two["circulation"].format_detail(lang="de") == "2 Lüfter"
    assert caps_two["irrigation"].format_detail(lang="en") == "2 zones · Schedule"
    assert caps_two["irrigation"].format_detail(lang="de") == "2 Zonen · Intervall"

    entry_two_ec = make_growbox_entry(
        name="Plural EC Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone A",
                "unique_id": "zone_a_ec",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone A",
                        CONF_IRRIGATION_ACTUATOR: "switch.pump_a",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_EC_SENSOR: "sensor.ec_a",
                    }
                ),
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone B",
                "unique_id": "zone_b_ec",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone B",
                        CONF_IRRIGATION_ACTUATOR: "switch.pump_b",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                    }
                ),
            },
        ],
    )
    caps_two_ec = {c.key: c for c in build_capability_matrix(hass, entry_two_ec)}
    assert (
        caps_two_ec["irrigation"].format_detail(lang="en") == "2 zones · Pulse & soak VWC · EC/pH"
    )
    assert (
        caps_two_ec["irrigation"].format_detail(lang="de") == "2 Zonen · Pulse & Soak VWC · EC/pH"
    )


def test_setup_recommendations_lookup_immutability_exports_and_locale_parity() -> None:
    """Verify recommendation lookup tables are read-only and every code is localized in EN & DE."""
    import ast
    import json
    from typing import cast

    from custom_components.kraut_control.advisors.setup import recommendations as rec_mod

    assert rec_mod.__all__ == ["evaluate_setup_advisor"]
    assert isinstance(rec_mod._RECOMMENDATION_SUBSYSTEM, MappingProxyType)
    assert isinstance(rec_mod._PRIORITY_ORDER, MappingProxyType)
    with pytest.raises(TypeError):
        cast(dict[str, str], rec_mod._RECOMMENDATION_SUBSYSTEM)["x"] = "light"
    with pytest.raises(TypeError):
        cast(dict[str, int], rec_mod._PRIORITY_ORDER)["P5"] = 5

    # Extract every recommendation code emitted in recommendations.py via AST.
    rec_path = Path(rec_mod.__file__)
    tree = ast.parse(rec_path.read_text(encoding="utf-8"))
    local_str_vars: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            strings = {
                sub.value
                for sub in ast.walk(node.value)
                if isinstance(sub, ast.Constant) and isinstance(sub.value, str)
            }
            for target in node.targets:
                if isinstance(target, ast.Name) and strings:
                    local_str_vars.setdefault(target.id, set()).update(strings)

    emitted_codes: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if isinstance(node.func, ast.Attribute) and node.func.attr == "emit" and node.args:
            first_arg = node.args[0]
            if isinstance(first_arg, ast.Constant) and isinstance(first_arg.value, str):
                emitted_codes.add(first_arg.value)
            elif isinstance(first_arg, ast.Name) and first_arg.id in local_str_vars:
                emitted_codes.update(local_str_vars[first_arg.id])
        elif isinstance(node.func, ast.Name) and node.func.id == "HardwareRecommendation":
            for kw in node.keywords:
                if (
                    kw.arg == "code"
                    and isinstance(kw.value, ast.Constant)
                    and isinstance(kw.value.value, str)
                ):
                    emitted_codes.add(kw.value.value)

    assert len(emitted_codes) >= 25
    assert set(rec_mod._RECOMMENDATION_SUBSYSTEM) <= emitted_codes

    valid_subsystems = {
        "light",
        "exhaust",
        "circulation",
        "dehumidification",
        "humidification",
        "cooling",
        "heating",
        "irrigation",
        "lung_room",
        "safety_sensors",
    }
    assert set(rec_mod._RECOMMENDATION_SUBSYSTEM.values()) <= valid_subsystems

    locale_dir = rec_path.parents[2] / "locale"
    for lang in ("en", "de"):
        catalog = json.loads((locale_dir / f"{lang}.json").read_text(encoding="utf-8"))
        localized_recs = catalog["advisor"]["recommendations"]
        assert emitted_codes == set(localized_recs), f"{lang}.json advisor.recommendations drift"
        for code in emitted_codes:
            assert localized_recs[code]["title"].strip()
            assert localized_recs[code]["reason"].strip()


def test_setup_advisor_numeric_guards_overflow_bool_and_lung_room_saturation(
    hass: HomeAssistant,
) -> None:
    """Verify NaN/Inf/negative/-0.0/bool/overflow safety across counters, warmup, and oversizing."""
    import math
    from typing import cast

    from custom_components.kraut_control.advisors.setup import recommendations as rec_mod
    from custom_components.kraut_control.const import SETUP_ADVISOR_WARMUP_HOURS
    from custom_components.kraut_control.engine.capacity import lung_room_role_load_key

    # Direct helper guards: NaN, ±Inf, negative, -0.0, bool, non-numeric, and huge ints
    for bad in (
        float("nan"),
        float("inf"),
        float("-inf"),
        -5.0,
        -0.0,
        True,
        False,
        10**400,
        None,
        "10",
    ):
        nonneg = rec_mod._safe_nonneg(bad)
        assert nonneg == 0.0
        assert math.copysign(1.0, nonneg) == 1.0
        assert rec_mod._safe_nonneg_int(bad) == 0

    assert rec_mod._safe_nonneg(12.5) == 12.5
    assert rec_mod._safe_nonneg_int(42) == 42
    assert rec_mod._safe_nonneg_int(3.5) == 0

    # _safe_warmup_hours fails closed to default on non-finite/negative/bool, permits >= 0.0
    for invalid_warmup in (float("nan"), float("inf"), float("-inf"), -1.0, True, False, 10**400):
        assert rec_mod._safe_warmup_hours(invalid_warmup) == SETUP_ADVISOR_WARMUP_HOURS
    zero_warmup = rec_mod._safe_warmup_hours(-0.0)
    assert zero_warmup == 0.0 and math.copysign(1.0, zero_warmup) == 1.0
    assert rec_mod._safe_warmup_hours(24) == 24.0

    # _bounded_pct clamps without overflow on extreme float ratios and rejects bool/non-finite
    assert rec_mod._bounded_pct(1e308, 1e-10) == 100.0
    assert rec_mod._bounded_pct(1e308, 1e308) == 100.0
    assert rec_mod._bounded_pct(True, 10.0) == 0.0
    assert rec_mod._bounded_pct(10.0, True) == 0.0
    assert rec_mod._bounded_pct(-0.0, 100.0) == 0.0
    assert rec_mod._bounded_pct(10.0, 0.0) == 0.0

    hass.states.async_set(
        "fan.var_exh", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("switch.dehum", "on")
    hass.states.async_set("switch.heater", "on")

    entry = make_growbox_entry(
        name="Numeric Guard Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        dehumidifier="switch.dehum",
        heater="switch.heater",
    )

    # Corrupt warmup_hours fails closed to 72h so 20h observed does NOT unlock climate advice
    rep_bad_warmup = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=20.0, unmet_heating_hours=15.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
        warmup_hours=float("nan"),
    )
    assert rep_bad_warmup.warmup_hours == SETUP_ADVISOR_WARMUP_HOURS
    assert rep_bad_warmup.warmup_complete is False
    assert rep_bad_warmup.recommendations == ()

    # Corrupt UnmetDemandCounters (NaN/Inf/negative/-0.0/bool) never crash or trigger false recs
    corrupt_unmet = UnmetDemandCounters(
        observed_hours=100.0,
        unmet_dehumidify_hours=float("nan"),
        unmet_humidify_hours=float("inf"),
        unmet_heating_hours=float("-inf"),
        unmet_cooling_hours=-50.0,
        heat_humidity_conflict_hours=-0.0,
        user_capped_exhaust_hours=cast(float, True),
        user_capped_circulation_hours=cast(float, False),
        user_capped_light_hours=float("nan"),
        user_capped_lung_ventilation_hours=float("inf"),
        stratification_hours=cast(float, True),
    )
    rep_corrupt = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=corrupt_unmet,
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert rep_corrupt.recommendations == ()

    # Non-finite tent saturation must NOT mask valid Lung-Room appliance saturation
    rep_room_sat = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=100.0),
        role_load=(
            ("dehumidifier", RoleLoadCounters(saturated_hours=float("nan"))),
            (
                lung_room_role_load_key(ActuatorRole.DEHUMIDIFIER),
                RoleLoadCounters(saturated_hours=20.0),
            ),
            ("heater", RoleLoadCounters(saturated_hours=float("inf"))),
            (
                lung_room_role_load_key(ActuatorRole.HEATER),
                RoleLoadCounters(saturated_hours=15.0),
            ),
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    by_code_sat = {r.code: r for r in rep_room_sat.recommendations}
    assert by_code_sat["dehumidifier_at_capacity"].observed_pct == 20.0
    assert by_code_sat["heater_at_capacity"].observed_pct == 15.0

    # Oversizing: corrupt cycles/demand do not inflate overshoot pct or raise OverflowError;
    # unconfigured cooler in role_load is ignored; non-finite exhaust counters fail closed
    rep_oversize_corrupt = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=200.0),
        role_load=(
            (
                "heater",
                RoleLoadCounters(
                    demand_hours=float("nan"),
                    idle_overshoot_hours=40.0,
                    cycles=cast(int, float("nan")),
                    cycle_guard_hits=cast(int, True),
                ),
            ),
            (
                "dehumidifier",
                RoleLoadCounters(
                    demand_hours=10.0,
                    idle_overshoot_hours=0.0,
                    cycles=10**400,
                    cycle_guard_hits=20,
                ),
            ),
            (
                "cooler",
                RoleLoadCounters(demand_hours=10.0, cycles=80, cycle_guard_hits=25),
            ),
            (
                "exhaust_fan",
                RoleLoadCounters(
                    lights_on_hours=120.0,
                    lights_on_min_hours=115.0,
                    saturated_hours=float("nan"),
                ),
            ),
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    by_code_ov = {r.code: r for r in rep_oversize_corrupt.recommendations}
    assert set(by_code_ov) == {"oversized_appliance_short_cycling"}
    assert by_code_ov["oversized_appliance_short_cycling"].observed_pct == 20.0

    # Multiple oversized appliances take max pct and clamp huge cycle rates cleanly at 100.0
    rep_oversize_max = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=200.0),
        role_load=(
            ("heater", RoleLoadCounters(demand_hours=10.0, cycles=50, cycle_guard_hits=15)),
            (
                "dehumidifier",
                RoleLoadCounters(demand_hours=10.0, cycles=10**308, cycle_guard_hits=20),
            ),
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert len(rep_oversize_max.recommendations) == 1
    assert rep_oversize_max.recommendations[0].code == "oversized_appliance_short_cycling"
    assert rep_oversize_max.recommendations[0].observed_pct == 100.0


def test_setup_advisor_sensor_placement_defensive_parsing_and_canopy_probe_checks(
    hass: HomeAssistant,
) -> None:
    """Verify bare-str and malformed sensor lists/placements are handled safely."""
    from custom_components.kraut_control.advisors.setup import recommendations as rec_mod
    from custom_components.kraut_control.const import (
        CONF_HUMIDITY_SENSORS,
        CONF_SENSOR_PLACEMENTS,
        CONF_TEMP_SENSORS,
    )

    assert rec_mod._extract_sensor_ids(" sensor.t1 ") == ["sensor.t1"]
    assert rec_mod._extract_sensor_ids("   ") == []
    assert rec_mod._extract_sensor_ids([" sensor.t1 ", "", 123, None]) == ["sensor.t1"]
    assert rec_mod._extract_sensor_ids(b"sensor.t1") == []
    assert rec_mod._extract_sensor_ids(123) == []
    assert rec_mod._extract_sensor_ids({"sensor.t1": "upper"}) == []

    # Bare-string temp/humidity sensors with explicit non-canopy placements MUST flag missing canopy
    bare_entry = MockConfigEntry(
        domain="kraut_control",
        title="Bare String Tent",
        data={
            CONF_TEMP_SENSORS: "sensor.t1",
            CONF_HUMIDITY_SENSORS: "sensor.h1",
        },
        options={
            CONF_SENSOR_PLACEMENTS: {
                "sensor.t1": "upper",
                "sensor.h1": "lower",
            }
        },
    )
    rep_bare = evaluate_setup_advisor(
        hass,
        bare_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=1.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert [r.code for r in rep_bare.recommendations] == ["no_canopy_probe_assigned"]

    # Non-canopy temp probe paired with a canopy RH probe satisfies the canopy-probe check
    has_canopy_entry = make_growbox_entry(
        name="Has Canopy Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        options={
            CONF_SENSOR_PLACEMENTS: {
                "sensor.t1": "upper",
                "sensor.h1": "canopy",
            }
        },
    )
    rep_has_canopy = evaluate_setup_advisor(
        hass,
        has_canopy_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=1.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert rep_has_canopy.recommendations == ()

    # Malformed sensor lists (int/bytes/blank) with placements never crash and return False
    malformed_entry = MockConfigEntry(
        domain="kraut_control",
        title="Malformed Sensors Tent",
        data={
            CONF_TEMP_SENSORS: 12345,
            CONF_HUMIDITY_SENSORS: "   ",
        },
        options={CONF_SENSOR_PLACEMENTS: {"sensor.t1": "upper"}},
    )
    rep_malformed = evaluate_setup_advisor(
        hass,
        malformed_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=1.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert rep_malformed.recommendations == ()

    # Non-mapping CONF_SENSOR_PLACEMENTS is ignored cleanly
    bad_placements = make_growbox_entry(
        name="Bad Placements Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        options={CONF_SENSOR_PLACEMENTS: ["upper"]},
    )
    rep_bad_place = evaluate_setup_advisor(
        hass,
        bad_placements,
        unmet_demand=UnmetDemandCounters(observed_hours=1.0),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert rep_bad_place.recommendations == ()


def test_setup_advisor_priority_ordering_dedup_cooling_caps_stages_and_hints(
    hass: HomeAssistant,
) -> None:
    """Verify P0-P4 sorting, deduplication, cooling cap paths, stages, stratification, & hints."""
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er

    from custom_components.kraut_control.advisors.setup import (
        ADVISOR_STATUS_BOTTLENECK,
        ADVISOR_STATUS_NONE,
        STAGE_FULL,
        STAGE_MONITORING,
        STAGE_PRECISION,
        STAGE_STARTER,
    )
    from custom_components.kraut_control.advisors.setup import recommendations as rec_mod
    from custom_components.kraut_control.advisors.setup.models import (
        HardwareRecommendation,
    )
    from custom_components.kraut_control.const import (
        CONF_PROPAGATION_DOME_USED,
        CONF_SENSOR_PLACEMENTS,
    )

    # Direct unit test for _finalize_recommendations: stable P0-P4 ordering + duplicate removal
    finalized = rec_mod._finalize_recommendations(
        (
            HardwareRecommendation(code="oversized_exhaust_fan", priority="P4", observed_pct=92.0),
            HardwareRecommendation(code="raise_exhaust_limit", priority="P3", observed_pct=12.0),
            HardwareRecommendation(code="add_dehumidifier", priority="P1", observed_pct=20.0),
            HardwareRecommendation(code="raise_exhaust_limit", priority="P2", observed_pct=14.0),
            HardwareRecommendation(code="add_leak_sensor", priority="P0"),
        )
    )
    assert [(r.code, r.priority) for r in finalized] == [
        ("add_leak_sensor", "P0"),
        ("add_dehumidifier", "P1"),
        ("raise_exhaust_limit", "P2"),
        ("oversized_exhaust_fan", "P4"),
    ]

    # Set up variable light/exhaust, cooler, and an ambiguous dual-control circulation device
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set(
        "fan.var_exh", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )
    hass.states.async_set("climate.tent_ac", "cool", {"hvac_modes": ["off", "cool"]})
    hass.states.async_set("fan.onoff_exh", "on", {"supported_features": 0})
    hass.states.async_set("number.uis_exh", "4", {"min": 0, "max": 10, "step": 1})

    ext_entry = MockConfigEntry(domain="ext_ambig", title="Ambiguous Fan")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    ambig_dev = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ext_ambig", "dual_ctrl")},
        name="Dual Ctrl",
    )
    ent_reg.async_get_or_create(
        "fan", "ext_ambig", "c1", suggested_object_id="ambig_c1", device_id=ambig_dev.id
    )
    ent_reg.async_get_or_create(
        "fan", "ext_ambig", "c2", suggested_object_id="ambig_c2", device_id=ambig_dev.id
    )
    ent_reg.async_get_or_create(
        "switch", "ext_ambig", "sw", suggested_object_id="ambig_sw", device_id=ambig_dev.id
    )

    # 1) Combined P0 + P1 + P2 + P3 + P4 scenario verifies strict P0-P4 order and highest-priority
    #    subsystem linkage (light -> P2 light_thermally_limited over P3 light_too_weak;
    #    safety_sensors -> P0 add_leak_sensor over P3 no_canopy_probe_assigned).
    multi_entry = make_growbox_entry(
        name="Priority Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        circulation_fans=("fan.ambig_c1", "fan.ambig_c2", "switch.ambig_sw"),
        options={
            CONF_SENSOR_PLACEMENTS: {"sensor.t1": "upper", "sensor.h1": "lower"},
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pot 1",
                "unique_id": "prio_pot_1",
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
    rep_prio = evaluate_setup_advisor(
        hass,
        multi_entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=180.0,
            unmet_dehumidify_hours=30.0,
            stratification_hours=36.0,
        ),
        role_load=(
            ("grow_light", RoleLoadCounters(saturated_hours=30.0, thermal_dimming_hours=25.0)),
            ("exhaust_fan", RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0)),
        ),
        action_hint_counts=(("open_window_cool", 8),),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    priorities = [r.priority for r in rep_prio.recommendations]
    assert priorities == sorted(priorities, key=lambda p: rec_mod._PRIORITY_ORDER[p])
    rec_codes = [r.code for r in rep_prio.recommendations]
    assert "ambiguous_device_binding" in rec_codes
    assert "no_canopy_probe_assigned" in rec_codes
    assert "vertical_stratification_detected" in rec_codes
    # Active P1-P3 climate recommendations suppress P4 frequent_manual_action_hints
    assert "frequent_manual_action_hints" not in rec_codes
    caps_prio = {c.key: c for c in rep_prio.capabilities}
    assert caps_prio["safety_sensors"].advisor_status == ADVISOR_STATUS_BOTTLENECK
    assert caps_prio["safety_sensors"].recommendation_code == "add_leak_sensor"
    assert caps_prio["light"].advisor_status == ADVISOR_STATUS_BOTTLENECK
    assert caps_prio["light"].recommendation_code == "light_thermally_limited"
    assert caps_prio["circulation"].advisor_status == ADVISOR_STATUS_BOTTLENECK

    # 2) Cooling-only heat stress with user-capped variable exhaust emits P2 raise_exhaust_limit
    #    directly from _append_cooling_recommendations (without dehumidification trigger)
    cool_cap_entry = make_growbox_entry(
        name="Cool Cap Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        cooler="climate.tent_ac",
    )
    rep_cool_cap = evaluate_setup_advisor(
        hass,
        cool_cap_entry,
        unmet_demand=UnmetDemandCounters(
            observed_hours=100.0,
            unmet_cooling_hours=10.0,
            user_capped_exhaust_hours=6.0,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert any(
        r.code == "raise_exhaust_limit" and r.priority == "P2" for r in rep_cool_cap.recommendations
    )

    # 3) Cooling bottleneck >= 8% with configured cooler but sat_cool_pct < 10% emits no cooling
    #    recommendation while suppressing room_ok on lung_room
    rep_cool_nosat = evaluate_setup_advisor(
        hass,
        cool_cap_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=100.0, unmet_cooling_hours=9.0),
        role_load=(("cooler", RoleLoadCounters(saturated_hours=5.0)),),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert rep_cool_nosat.recommendations == ()
    nosat_caps = {c.key: c for c in rep_cool_nosat.capabilities}
    assert nosat_caps["lung_room"].advisor_status == ADVISOR_STATUS_NONE

    # 4) Seedling with propagation dome already used -> add_humidifier (not add_dome_or_humidifier)
    dome_entry = make_growbox_entry(
        name="Dome Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        options={CONF_PROPAGATION_DOME_USED: True},
    )
    rep_dome = evaluate_setup_advisor(
        hass,
        dome_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, unmet_humidify_hours=16.0),
        active_phase=GrowthPhase.SEEDLING,
    )
    assert "add_humidifier" in {r.code for r in rep_dome.recommendations}
    assert "add_dome_or_humidifier" not in {r.code for r in rep_dome.recommendations}

    # 5) Frequent manual climate hints (>= 5) emits P4 when no P1-P3 climate rec exists
    rep_hints = evaluate_setup_advisor(
        hass,
        dome_entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0),
        action_hint_counts=(("open_window_dry", 3), ("open_tent_door_brief", 2)),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert [(r.code, r.priority, r.event_count) for r in rep_hints.recommendations] == [
        ("frequent_manual_action_hints", "P4", 5)
    ]

    # 6) Setup stages: post-harvest monitoring/starter/precision + P0 capping full -> precision
    dry_mon = make_growbox_entry(name="Dry Mon")
    assert (
        evaluate_setup_advisor(
            hass, dry_mon, unmet_demand=UnmetDemandCounters(), active_phase=GrowthPhase.DRYING
        ).setup_stage
        == STAGE_MONITORING
    )

    dry_starter = make_growbox_entry(name="Dry Starter", exhaust_fan="fan.onoff_exh")
    assert (
        evaluate_setup_advisor(
            hass, dry_starter, unmet_demand=UnmetDemandCounters(), active_phase=GrowthPhase.CURING
        ).setup_stage
        == STAGE_STARTER
    )

    dry_prec = make_growbox_entry(
        name="Dry Prec", exhaust_fan="number.uis_exh", dehumidifier="switch.dehum"
    )
    assert (
        evaluate_setup_advisor(
            hass, dry_prec, unmet_demand=UnmetDemandCounters(), active_phase=GrowthPhase.DRYING
        ).setup_stage
        == STAGE_PRECISION
    )

    # Full-capable growbox WITHOUT leak sensor is capped at precision; adding leak unlocks full
    lung_sub = {
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": "Room",
        "unique_id": "stage_room",
        "data": MappingProxyType(
            {
                CONF_ROOM_NAME: "Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            }
        ),
    }
    irr_sub = {
        "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
        "title": "Pot",
        "unique_id": "stage_pot",
        "data": MappingProxyType(
            {
                CONF_ZONE_NAME: "Pot",
                CONF_IRRIGATION_ACTUATOR: "valve.pot",
                CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            }
        ),
    }
    p0_capped = make_growbox_entry(
        name="P0 Capped",
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        subentries_data=[lung_sub, irr_sub],
    )
    assert (
        evaluate_setup_advisor(
            hass, p0_capped, unmet_demand=UnmetDemandCounters(), active_phase=GrowthPhase.EARLY_VEG
        ).setup_stage
        == STAGE_PRECISION
    )

    full_safe = make_growbox_entry(
        name="Full Safe",
        grow_light="light.dim_led",
        exhaust_fan="fan.var_exh",
        options={CONF_LEAK_SENSOR: "binary_sensor.leak"},
        subentries_data=[lung_sub, irr_sub],
    )
    assert (
        evaluate_setup_advisor(
            hass, full_safe, unmet_demand=UnmetDemandCounters(), active_phase=GrowthPhase.EARLY_VEG
        ).setup_stage
        == STAGE_FULL
    )
