"""Comprehensive tests for sensor placement, per-channel safety fusion, and stratification."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import cast

import pytest
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.advisors.setup import evaluate_setup_advisor
from custom_components.kraut_control.const import (
    CONF_FUSION_STRATEGY,
    CONF_SENSOR_PLACEMENTS,
    STORAGE_MINOR_VERSION,
)
from custom_components.kraut_control.coordinator import GrowboxCoordinatorData
from custom_components.kraut_control.coordinator.faults import collect_device_faults
from custom_components.kraut_control.coordinator.read_models import assess_growbox_mold
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    FusionStrategy,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SensorPlacement,
    SensorSample,
    TickSnapshot,
    ZoneKind,
    evaluate_tick,
    fuse_sensor_samples,
    fuse_zone_environment,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.fusion import is_zone_stratified
from custom_components.kraut_control.engine.models import UnmetDemandCounters
from custom_components.kraut_control.frontend.widgets.actuators import (
    build_actuator_overview_response,
)
from custom_components.kraut_control.frontend.widgets.climate import (
    build_climate_targets_response,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence.codec import (
    deserialize_stored_state,
    serialize_stored_state,
)
from custom_components.kraut_control.persistence.store import StoredGrowboxState
from custom_components.kraut_control.telemetry import read_growbox_zone, resolve_sensor_placement

from ._helpers import make_growbox_entry


def test_sensor_placement_enum_and_monitor_only_isolation() -> None:
    """Verify retired AMBIENT, monitor_only isolation, and all-monitor-only degradation."""
    assert not hasattr(SensorPlacement, "AMBIENT")
    assert [p.value for p in SensorPlacement] == [
        "canopy",
        "upper",
        "lower",
        "controller_probe",
        "monitor_only",
    ]

    # Monitor-only probe is excluded from fusion, outlier rejection, spread, and degradation
    res = fuse_sensor_samples(
        [
            SensorSample("canopy_t", 25.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_t", 24.0, placement=SensorPlacement.LOWER),
            SensorSample("jar_t", 42.0, placement=SensorPlacement.MONITOR_ONLY),
            SensorSample(
                "dead_mon",
                None,
                placement=SensorPlacement.MONITOR_ONLY,
                is_available=False,
            ),
        ],
        strategy=FusionStrategy.AVERAGE,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    )
    assert res.value == pytest.approx(24.5)
    assert res.active_sensor_ids == ("canopy_t", "lower_t")
    assert res.monitor_only_sensor_ids == ("jar_t", "dead_mon")
    assert res.rejected_outlier_ids == ()
    assert res.unavailable_sensor_ids == ()
    assert res.degraded is False
    assert res.min_value == pytest.approx(24.0)
    assert res.max_value == pytest.approx(25.0)

    # All monitor-only probes -> no control probes -> degraded with value=None
    only_mon = fuse_sensor_samples(
        [SensorSample("mon_1", 25.0, placement=SensorPlacement.MONITOR_ONLY)],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert only_mon.value is None
    assert only_mon.degraded is True
    assert only_mon.monitor_only_sensor_ids == ("mon_1",)


def test_per_channel_thermal_mold_and_canopy_failure_fallback() -> None:
    """Verify P1/P0 thermal fallback order and conservative P1 mold channel."""
    # Canopy present -> thermal uses canopy (26.0), NOT hot upper probe (34.0)
    # Mold uses worst-case across canopy + lower (min temp 22.0, max RH 66.0)
    env, temp_res, rh_res = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[
            SensorSample("canopy_t", 26.0, placement=SensorPlacement.CANOPY),
            SensorSample("upper_t", 34.0, placement=SensorPlacement.UPPER),
            SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
        ],
        humidity_samples=[
            SensorSample("canopy_rh", 52.0, placement=SensorPlacement.CANOPY),
            SensorSample("upper_rh", 44.0, placement=SensorPlacement.UPPER),
            SensorSample("lower_rh", 63.0, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.AVERAGE,
        is_lights_on=True,
    )
    # Cross-stratum 8 C delta (upper 34 C vs canopy 26 C) stays within the coarse 10 C
    # vertical plausibility ceiling so real hot upper / humid lower strata are never discarded,
    # while thermal_temperature_c still isolates canopy (26 C) from hot upper (34 C).
    assert temp_res.rejected_outlier_ids == ()
    assert env.thermal_temperature_c == pytest.approx(26.0)
    assert env.mold_temperature_c == pytest.approx(22.0)
    assert env.mold_relative_humidity_pct == pytest.approx(63.0)
    assert temp_res.stratification_delta == pytest.approx(12.0)
    assert rh_res.top_value == pytest.approx(44.0)
    assert rh_res.bottom_value == pytest.approx(63.0)
    assert rh_res.stratification_delta == pytest.approx(-19.0)

    # Without outlier rejection (2 probes: canopy=29.0, upper=33.0 -> hot upper does not trip dim!)
    env2, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[
            SensorSample("canopy_t", 29.0, placement=SensorPlacement.CANOPY),
            SensorSample("upper_t", 33.0, placement=SensorPlacement.UPPER),
        ],
        humidity_samples=[
            SensorSample("canopy_rh", 50.0, placement=SensorPlacement.CANOPY),
            SensorSample("upper_rh", 46.0, placement=SensorPlacement.UPPER),
        ],
        strategy=FusionStrategy.AVERAGE,
        is_lights_on=True,
    )
    assert env2.temperature_c == pytest.approx(31.0)
    assert env2.thermal_temperature_c == pytest.approx(29.0)
    assert env2.stratification_temp_delta_c == pytest.approx(4.0)
    assert is_zone_stratified(env2) is True

    # Canopy probe fails -> deterministic fallback upper -> controller_probe -> lower + degraded
    fb_upper = fuse_sensor_samples(
        [
            SensorSample("canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False),
            SensorSample("upper_t", 32.5, placement=SensorPlacement.UPPER),
            SensorSample("ctrl_t", 27.0, placement=SensorPlacement.CONTROLLER_PROBE),
            SensorSample("lower_t", 23.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert fb_upper.thermal_value == pytest.approx(32.5)
    assert fb_upper.degraded is True

    fb_ctrl = fuse_sensor_samples(
        [
            SensorSample("canopy_t", None, placement=SensorPlacement.CANOPY, is_available=False),
            SensorSample("ctrl_t", 27.5, placement=SensorPlacement.CONTROLLER_PROBE),
            SensorSample("lower_t", 23.0, placement=SensorPlacement.LOWER),
        ],
        min_valid=-40.0,
        max_valid=70.0,
    )
    assert fb_ctrl.thermal_value == pytest.approx(27.5)
    assert fb_ctrl.degraded is True

    # Fallback mold channel when neither canopy nor lower exists (only controller_probe)
    only_ctrl_rh = fuse_sensor_samples(
        [SensorSample("ctrl_rh", 63.0, placement=SensorPlacement.CONTROLLER_PROBE)],
        min_valid=1.0,
        max_valid=100.0,
    )
    assert only_ctrl_rh.mold_value == pytest.approx(63.0)
    assert only_ctrl_rh.stratification_delta is None


def test_engine_per_channel_safety_and_stratification_circulation_boost() -> None:
    """Verify P1 mold on lower probe, canopy-first thermal guard, and P3 stratification boost."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=True,
    )

    # 1) Lower probe at 65% RH (> 55% late-flower hard max) while canopy is 43% -> AVERAGE is 54%
    # (below ceiling), yet P1 mold guard MUST engage on lower probe!
    env_mold, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[
            SensorSample("canopy_t", 24.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_t", 21.5, placement=SensorPlacement.LOWER),
        ],
        humidity_samples=[
            SensorSample("canopy_rh", 43.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_rh", 65.0, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.AVERAGE,
        is_lights_on=True,
    )
    assert env_mold.relative_humidity_pct == pytest.approx(54.0)
    assert env_mold.mold_relative_humidity_pct == pytest.approx(65.0)
    snap_mold = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=env_mold,
        actuators=(
            ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ),
        config=ControllerConfig(),
    )
    res_mold = evaluate_tick(snap_mold)
    assert any(ev.code == "botrytis_mold_ceiling" for ev in res_mold.safety_events)
    exh_cmd = next(c for c in res_mold.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh_cmd.reason_key == "mold_guard_purge"

    # Coordinator read-model mold assessment agrees with engine P1 mold guard
    coord_data = GrowboxCoordinatorData(
        snapshot=snap_mold,
        result=res_mold,
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
    )
    mold_assessment = assess_growbox_mold(coord_data)
    assert mold_assessment is not None
    assert mold_assessment.at_risk is True
    assert mold_assessment.rh_pct == pytest.approx(65.0)

    # 2) Hot upper probe (33.5 C) with healthy canopy (29.5 C): thermal dimming must NOT trip
    env_hot_upper, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[
            SensorSample("canopy_t", 29.5, placement=SensorPlacement.CANOPY),
            SensorSample("upper_t", 33.5, placement=SensorPlacement.UPPER),
        ],
        humidity_samples=[
            SensorSample("canopy_rh", 48.0, placement=SensorPlacement.CANOPY),
            SensorSample("upper_rh", 45.0, placement=SensorPlacement.UPPER),
        ],
        strategy=FusionStrategy.AVERAGE,
        is_lights_on=True,
    )
    snap_hot_upper = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolve_effective_targets(GrowthPhase.EARLY_VEG, genetics=GeneticsType.PHOTOPERIOD),
        growbox=env_hot_upper,
        actuators=(
            ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, True, 100.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ),
        config=ControllerConfig(),
    )
    res_hot_upper = evaluate_tick(snap_hot_upper)
    assert not any(ev.code == "high_temperature_dimming" for ev in res_hot_upper.safety_events)

    # 3) Vertical stratification (ΔT = +3.5 C) triggers proportional bounded P3 circulation boost
    #    (+20 pp quantized step above min_circulation=30% -> 50%), respects quiet hours, and tracks hours
    env_strat, _, _ = fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=[
            SensorSample("canopy_t", 25.5, placement=SensorPlacement.CANOPY),
            SensorSample("lower_t", 22.0, placement=SensorPlacement.LOWER),
        ],
        humidity_samples=[
            SensorSample("canopy_rh", 55.0, placement=SensorPlacement.CANOPY),
            SensorSample("lower_rh", 58.0, placement=SensorPlacement.LOWER),
        ],
        strategy=FusionStrategy.CANOPY_PRIORITY,
        is_lights_on=True,
    )
    assert env_strat.stratification_temp_delta_c == pytest.approx(3.5)
    assert is_zone_stratified(env_strat) is True

    veg_targets = resolve_effective_targets(
        GrowthPhase.EARLY_VEG, genetics=GeneticsType.PHOTOPERIOD
    )
    snap_strat = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg_targets,
        growbox=env_strat,
        actuators=(ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),),
        counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        config=ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=75.0),
    )
    res_strat = evaluate_tick(snap_strat)
    circ_cmd = next(c for c in res_strat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_cmd.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert circ_cmd.reason_key == "stratification_mixing_boost"
    assert circ_cmd.level_pct == pytest.approx(50.0)
    assert res_strat.counters.unmet_demand.stratification_hours > 0.0

    # Quiet hours cap bounds the gentle P3 stratification boost
    snap_quiet = TickSnapshot(
        now_utc=now,
        local_time=time(23, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg_targets,
        growbox=env_strat,
        actuators=(ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),),
        config=ControllerConfig(
            min_circulation_pct=30.0,
            max_circulation_pct=75.0,
            quiet_hours_enabled=True,
            quiet_hours_start=time(22, 0),
            quiet_hours_end=time(7, 0),
            quiet_max_circulation_pct=35.0,
        ),
    )
    res_quiet = evaluate_tick(snap_quiet)
    circ_quiet = next(c for c in res_quiet.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_quiet.reason_key == "stratification_mixing_boost"
    assert circ_quiet.level_pct == pytest.approx(35.0)

    # Drying anti-case-hardening lock is NEVER overridden by stratification
    drying_targets = resolve_effective_targets(
        GrowthPhase.DRYING, genetics=GeneticsType.PHOTOPERIOD
    )
    snap_dry = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=drying_targets,
        growbox=env_strat,
        actuators=(ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 25.0),),
        config=ControllerConfig(drying_circulation_pct=25.0),
    )
    res_dry = evaluate_tick(snap_dry)
    circ_dry = next(c for c in res_dry.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_dry.reason_key == "drying_gentle_anti_case_hardening"
    assert circ_dry.level_pct == pytest.approx(25.0)


def test_storage_codec_roundtrips_stratification_hours() -> None:
    """Verify stratification_hours persistence roundtrip and default on missing key."""
    assert STORAGE_MINOR_VERSION == 2
    state = StoredGrowboxState(
        counters=PersistentCounters(
            unmet_demand=UnmetDemandCounters(observed_hours=80.0, stratification_hours=18.5)
        )
    )
    encoded = serialize_stored_state(state)
    decoded = deserialize_stored_state(
        StoredGrowboxState,
        encoded,
        default_phase=GrowthPhase.EARLY_VEG,
        default_mode=OperatingMode.AUTOPILOT,
    )
    assert decoded.counters.unmet_demand.stratification_hours == pytest.approx(18.5)

    # Missing stratification_hours decodes cleanly to 0.0
    del encoded["counters"]["unmet_demand"]["stratification_hours"]
    missing_decoded = deserialize_stored_state(
        StoredGrowboxState,
        encoded,
        default_phase=GrowthPhase.EARLY_VEG,
        default_mode=OperatingMode.AUTOPILOT,
    )
    assert missing_decoded.counters.unmet_demand.stratification_hours == 0.0


async def test_device_grouped_sensor_placement_options_advisor_faults_and_widgets(
    hass: HomeAssistant,
) -> None:
    """End-to-end test for device-grouped options step, advisor, monitor_only faults & widgets."""
    entry = make_growbox_entry(
        name="Placement Tent",
        temp_sensors=("sensor.probe_a_temp", "sensor.probe_b_temp", "sensor.mon_temp"),
        humidity_sensors=("sensor.probe_a_rh", "sensor.probe_b_rh"),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        grow_light="light.tent_led",
        lights_on_time="06:00:00",
        exhaust_fan="fan.tent_exhaust",
        circulation_fans=("fan.tent_circ",),
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={CONF_FUSION_STRATEGY: FusionStrategy.CANOPY_PRIORITY.value},
    )
    entry.add_to_hass(hass)

    # Register Probe A temp + RH on one physical HA device and Probe B on another device
    # BEFORE setting states so HA assigns exact entity IDs without `_2` suffixes.
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev_a = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("test_probe", "probe_a")},
        name="Govee Canopy",
    )
    dev_b = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("test_probe", "probe_b")},
        name="Govee Lower",
    )
    ent_reg.async_get_or_create(
        "sensor", "test_probe", "a_t", suggested_object_id="probe_a_temp", device_id=dev_a.id
    )
    ent_reg.async_get_or_create(
        "sensor", "test_probe", "a_rh", suggested_object_id="probe_a_rh", device_id=dev_a.id
    )
    ent_reg.async_get_or_create(
        "sensor", "test_probe", "b_t", suggested_object_id="probe_b_temp", device_id=dev_b.id
    )
    ent_reg.async_get_or_create(
        "sensor", "test_probe", "b_rh", suggested_object_id="probe_b_rh", device_id=dev_b.id
    )

    hass.states.async_set(
        "sensor.probe_a_temp",
        "27.0",
        {"friendly_name": "Probe A Temp", "unit_of_measurement": "°C"},
    )
    hass.states.async_set(
        "sensor.probe_a_rh", "48.0", {"friendly_name": "Probe A RH", "unit_of_measurement": "%"}
    )
    hass.states.async_set(
        "sensor.probe_b_temp",
        "23.2",
        {"friendly_name": "Probe B Temp", "unit_of_measurement": "°C"},
    )
    hass.states.async_set(
        "sensor.probe_b_rh", "61.0", {"friendly_name": "Probe B RH", "unit_of_measurement": "%"}
    )
    hass.states.async_set(
        "sensor.mon_temp",
        STATE_UNAVAILABLE,
        {"friendly_name": "Shelf Monitor Temp", "unit_of_measurement": "°C"},
    )
    hass.states.async_set("fan.tent_exhaust", "on", {"percentage": 40})
    hass.states.async_set("fan.tent_circ", "on", {"percentage": 30})
    hass.states.async_set("light.tent_led", "on", {"brightness": 200})

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Open OptionsFlow -> sensor_placements: Probe A (2 entities) grouped as 1 field!
    menu = await hass.config_entries.options.async_init(entry.entry_id)
    assert menu.get("type") is FlowResultType.MENU
    form = await hass.config_entries.options.async_configure(
        str(menu["flow_id"]),
        {"next_step_id": "sensor_placements"},
    )
    assert form.get("step_id") == "sensor_placements"
    schema = form.get("data_schema")
    assert schema is not None
    keys = [str(k.schema) for k in schema.schema]
    assert keys == ["Govee Canopy", "Govee Lower", "Shelf Monitor Temp"]

    done = await hass.config_entries.options.async_configure(
        str(form["flow_id"]),
        {
            "Govee Canopy": SensorPlacement.UPPER.value,
            "Govee Lower": SensorPlacement.LOWER.value,
            "Shelf Monitor Temp": SensorPlacement.MONITOR_ONLY.value,
        },
    )
    assert done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    saved = entry.options[CONF_SENSOR_PLACEMENTS]
    assert saved == {
        "sensor.probe_a_temp": "upper",
        "sensor.probe_a_rh": "upper",
        "sensor.probe_b_temp": "lower",
        "sensor.probe_b_rh": "lower",
        "sensor.mon_temp": "monitor_only",
    }

    # Explicit resolve_sensor_placement respects saved map & falls back for unknown IDs
    assert resolve_sensor_placement("sensor.probe_a_temp", index=0, sensor_placements=saved) is (
        SensorPlacement.UPPER
    )
    assert resolve_sensor_placement("sensor.unknown", index=0, sensor_placements=saved) is (
        SensorPlacement.CANOPY
    )

    # Telemetry reads placements & isolates unavailable monitor_only probe (no fault spam!)
    gb_env, temp_res, rh_res = read_growbox_zone(
        hass,
        data=entry.data,
        options=entry.options,
        is_lights_on=True,
        minutes_into_period=60.0,
    )
    assert temp_res.degraded is False
    assert temp_res.monitor_only_sensor_ids == ("sensor.mon_temp",)
    assert gb_env.stratification_temp_delta_c == pytest.approx(3.8)
    assert gb_env.stratification_rh_delta_pct == pytest.approx(-13.0)

    typed_entry = cast(KrautControlConfigEntry, entry)
    coord = typed_entry.runtime_data.coordinator
    assert coord.data is not None
    fault_reasons, fault_entities = collect_device_faults(
        hass,
        entry=entry,
        adapters=coord.adapters,
        domain_arbiter=coord.domain_arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=temp_res,
        rh_res=rh_res,
        result=coord.data.result,
        in_startup_grace=False,
    )
    assert "sensor.mon_temp" not in fault_entities
    assert "sensor_unavailable" not in fault_reasons

    # Setup Advisor immediately flags no_canopy_probe_assigned (since upper+lower+monitor_only)
    # AND after warmup flags vertical_stratification_detected
    report = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(observed_hours=80.0, stratification_hours=20.0),
        active_phase=GrowthPhase.EARLY_FLOWER,
    )
    rec_codes = [r.code for r in report.recommendations]
    assert "no_canopy_probe_assigned" in rec_codes
    assert "vertical_stratification_detected" in rec_codes

    # Climate widget returns probes + stratification metadata
    climate_ws = build_climate_targets_response(hass, language="en", growbox="Placement Tent")
    assert climate_ws["found"] is True
    assert "probes" in climate_ws
    assert len(climate_ws["probes"]) == 5
    mon_probe = next(p for p in climate_ws["probes"] if p["entity_id"] == "sensor.mon_temp")
    assert mon_probe["placement"] == "monitor_only"
    assert mon_probe["is_control"] is False
    strat = climate_ws.get("stratification")
    assert strat is not None
    assert strat["temp_delta_c"] == pytest.approx(3.8)
    assert strat["rh_delta_pct"] == pytest.approx(-13.0)
    assert strat["is_stratified"] is True

    # Actuators widget returns tent sensors with placement labels (omitted for lung_room scope)
    act_ws = build_actuator_overview_response(
        hass, language="de", growbox="Placement Tent", scope="tent"
    )
    assert act_ws["found"] is True
    assert "sensors" in act_ws
    assert len(act_ws["sensors"]) == 5
    mon_row = next(s for s in act_ws["sensors"] if s["entity_id"] == "sensor.mon_temp")
    assert mon_row["placement_label"] == "Nur Überwachung"
    assert mon_row["is_unavailable"] is True

    act_room_ws = build_actuator_overview_response(
        hass, language="en", growbox="Placement Tent", scope="lung_room"
    )
    assert "sensors" not in act_room_ws


def test_repair_flow_migrates_and_prunes_sensor_placements() -> None:
    """Rebinding or unbinding a missing sensor carries over or prunes its placement map."""
    from custom_components.kraut_control.repairs.flows import (
        _remove_entity_in_mapping,
        _replace_entity_in_mapping,
    )

    opts: dict[str, object] = {
        CONF_SENSOR_PLACEMENTS: {
            "sensor.old_temp": "upper",
            "sensor.keep_temp": "canopy",
        }
    }
    assert _replace_entity_in_mapping(opts, "sensor.old_temp", "sensor.new_temp") is True
    assert opts[CONF_SENSOR_PLACEMENTS] == {
        "sensor.keep_temp": "canopy",
        "sensor.new_temp": "upper",
    }

    # Unbinding prunes one key, and removing the last key drops the empty dict cleanly.
    assert _remove_entity_in_mapping(opts, "sensor.new_temp") is True
    assert opts[CONF_SENSOR_PLACEMENTS] == {"sensor.keep_temp": "canopy"}
    assert _remove_entity_in_mapping(opts, "sensor.keep_temp") is True
    assert CONF_SENSOR_PLACEMENTS not in opts


def test_sensor_placement_groups_avoid_literal_numbered_name_collisions(
    hass: HomeAssistant,
) -> None:
    """Ensure a device literally named 'Sensor (2)' never collides with a duplicate 'Sensor'."""
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import CONF_TEMP_SENSORS
    from custom_components.kraut_control.flows.options_schemas import (
        build_options_sensor_placements_schema,
        build_sensor_placement_groups,
    )

    ext = MockConfigEntry(domain="esphome", title="Sensors")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_a = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "probe_a")},
        name="Sensor",
    )
    dev_b = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "probe_b")},
        name="Sensor (2)",
    )
    dev_c = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "probe_c")},
        name="Sensor",
    )

    ent_a = ent_reg.async_get_or_create(
        "sensor", "esphome", "uid_a", device_id=dev_a.id, config_entry=ext
    )
    ent_b = ent_reg.async_get_or_create(
        "sensor", "esphome", "uid_b", device_id=dev_b.id, config_entry=ext
    )
    ent_c = ent_reg.async_get_or_create(
        "sensor", "esphome", "uid_c", device_id=dev_c.id, config_entry=ext
    )

    groups_fwd = build_sensor_placement_groups(
        hass,
        {CONF_TEMP_SENSORS: [ent_a.entity_id, ent_b.entity_id, ent_c.entity_id]},
        {},
    )
    keys_fwd = [g.field_key for g in groups_fwd]
    assert keys_fwd == ["Sensor", "Sensor (2)", "Sensor (3)"]
    assert len(set(keys_fwd)) == 3
    schema_fwd = build_options_sensor_placements_schema(groups_fwd)
    assert len(schema_fwd.schema) == 3

    # Reverse order ("Sensor (2)" before two "Sensor" devices) also produces distinct keys
    groups_rev = build_sensor_placement_groups(
        hass,
        {CONF_TEMP_SENSORS: [ent_b.entity_id, ent_a.entity_id, ent_c.entity_id]},
        {},
    )
    keys_rev = [g.field_key for g in groups_rev]
    assert keys_rev == ["Sensor (2)", "Sensor", "Sensor (3)"]
    assert len(set(keys_rev)) == 3


def test_climate_widget_stratification_tier_fallbacks_and_live_fusion() -> None:
    """Cover upper+canopy, canopy+lower tier pairs and live-fusion fallback on stale snapshot."""
    from custom_components.kraut_control.frontend.widgets.climate import (
        _resolve_channel_stratification,
        _resolve_vertical_tier_values,
    )

    upper_canopy = (
        SensorSample("sensor.u", 27.0, placement=SensorPlacement.UPPER),
        SensorSample("sensor.c", 24.5, placement=SensorPlacement.CANOPY),
    )
    assert _resolve_vertical_tier_values(upper_canopy, min_valid=-40.0, max_valid=70.0) == (
        27.0,
        24.5,
    )

    canopy_lower = (
        SensorSample("sensor.c", 25.0, placement=SensorPlacement.CANOPY),
        SensorSample("sensor.l", 22.0, placement=SensorPlacement.LOWER),
    )
    assert _resolve_vertical_tier_values(canopy_lower, min_valid=-40.0, max_valid=70.0) == (
        25.0,
        22.0,
    )

    # Matching snapshot delta reuses precomputed delta; mismatched/None delta falls back to fusion.
    assert _resolve_channel_stratification(
        upper_canopy,
        snapshot_delta=2.5,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (2.5, 27.0, 24.5)
    assert _resolve_channel_stratification(
        canopy_lower,
        snapshot_delta=None,
        min_valid=-40.0,
        max_valid=70.0,
        max_outlier_deviation=4.0,
    ) == (3.0, 25.0, 22.0)
