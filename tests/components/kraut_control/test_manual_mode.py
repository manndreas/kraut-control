"""Unit and integration tests for OperatingMode.MANUAL (direct VPD / Temp / RH targets)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest
from homeassistant.components.climate import (
    ATTR_HVAC_ACTION,
    ATTR_HVAC_MODE,
    ATTR_TARGET_TEMP_HIGH,
    ATTR_TARGET_TEMP_LOW,
    HVACAction,
    HVACMode,
)
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.ai import build_live_context_markdown
from custom_components.kraut_control.const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_MAX_ROOM_RH_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DOMAIN,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    LungRoomAssistContext,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.engine.psychrometrics import leaf_vpd_kpa, rh_pct_for_leaf_vpd
from custom_components.kraut_control.frontend.dashboard.guide_context import (
    _build_tent_guide_targets,
)
from custom_components.kraut_control.frontend.dashboard.sections_climate import (
    _build_cockpit_section,
    _build_fine_offsets_section,
)
from custom_components.kraut_control.frontend.field_guide import (
    build_phase_tip_payload,
    compute_tent_guide_deviations,
)
from custom_components.kraut_control.frontend.widgets import (
    build_climate_targets_response,
    build_curing_overview_response,
    build_growbox_overview_response,
    build_settings_catalog_response,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.runs.export import (
    async_build_growbox_export,
    format_export_markdown,
)
from custom_components.kraut_control.system_health import system_health_info
from tools.simulate_climate import run_simulation

from ._helpers import make_growbox_entry, make_tick, require_state


def _entity_id(entity_reg: er.EntityRegistry, entry_id: str, domain: str, key: str) -> str:
    """Resolve a required KrautControl entity ID from the entity registry."""
    eid = entity_reg.async_get_entity_id(domain, DOMAIN, entity_unique_id(entry_id, key))
    assert eid is not None
    return eid


def _operating_mode(entry: MockConfigEntry) -> OperatingMode:
    """Read current operating mode cleanly without mypy narrowing across async mutations."""
    mode: OperatingMode = entry.runtime_data.coordinator.stored_state.operating_mode
    return mode


def _manual_snapshot(
    *,
    target_mode: ManualTargetMode,
    temp_c: float,
    rh_pct: float,
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    local_time: time = time(12, 0),
    target_temp_c: float = 24.0,
    target_rh_pct: float = 55.0,
    target_vpd_kpa: float = 1.1,
    night_temp_drop_c: float = 0.0,
    carbon_filter_installed: bool = True,
    propagation_dome_used: bool = False,
    lung_room: ZoneEnvironment | None = None,
    outdoor: ZoneEnvironment | None = None,
    counters: PersistentCounters | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] | None = None,
    leak_detected: bool = False,
    inspection_light_until: datetime | None = None,
) -> TickSnapshot:
    base = resolve_effective_targets(
        phase,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
    )
    targets = resolve_manual_targets(
        base,
        target_mode=target_mode,
        target_temp_c=target_temp_c,
        target_rh_pct=target_rh_pct,
        target_vpd_kpa=target_vpd_kpa,
        night_temp_drop_c=night_temp_drop_c,
        carbon_filter_installed=carbon_filter_installed,
        propagation_dome_used=propagation_dome_used,
    )
    now = datetime(2026, 12, 10, local_time.hour, local_time.minute, tzinfo=UTC)
    default_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, local_time.hour < 18, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        ActuatorStateSnapshot("heat.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("cool.tent", ActuatorRole.COOLER, False),
    )
    return make_tick(
        now,
        local_time=local_time,
        operating_mode=OperatingMode.MANUAL,
        targets=targets,
        temp_c=temp_c,
        rh_pct=rh_pct,
        leak_detected=leak_detected,
        lung_room=lung_room,
        outdoor=outdoor,
        actuators=default_acts if actuators is None else actuators,
        counters=counters or PersistentCounters(run_started_at=now, phase_started_at=now),
        config=ControllerConfig(lights_on_time=time(6, 0)),
        inspection_light_until=inspection_light_until,
        local_dt=now,
    )


def test_rh_pct_for_leaf_vpd_round_trip_and_clamping() -> None:
    """Analytic Magnus VPD inversion matches leaf_vpd_kpa and respects bounds."""
    rh = rh_pct_for_leaf_vpd(25.0, 23.5, 1.0)
    assert abs(leaf_vpd_kpa(25.0, rh, 23.5) - 1.0) < 0.01

    # Cap limits high implied RH (e.g. low VPD with AKF cap)
    capped = rh_pct_for_leaf_vpd(24.0, 24.0, 0.2, max_rh_pct=66.0)
    assert capped == 66.0

    # Extreme VPD floors at MIN_VALID_RH_PCT
    assert rh_pct_for_leaf_vpd(15.0, 14.0, 5.0) == 1.0

    # Non-finite inputs fail safe to MIN_VALID_RH_PCT; negative VPD clamps to cap
    assert rh_pct_for_leaf_vpd(24.0, 23.0, float("nan")) == 1.0
    assert rh_pct_for_leaf_vpd(float("nan"), 23.0, 1.0) == 1.0
    assert rh_pct_for_leaf_vpd(24.0, 24.0, -0.5, max_rh_pct=68.0) == 68.0


def test_resolve_manual_targets_all_modes_akf_and_safety_inheritance() -> None:
    """All 5 ManualTargetMode combinations enforce physics, AKF caps, and phase safety flags."""
    base_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=True,
    )

    t_vpd = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_VPD,
        target_temp_c=25.0,
        target_vpd_kpa=1.0,
        night_temp_drop_c=3.0,
        carbon_filter_installed=True,
    )
    assert t_vpd.is_manual_targets is True
    assert t_vpd.manual_target_mode is ManualTargetMode.TEMP_VPD
    assert t_vpd.control_temperature is True
    assert t_vpd.control_rh is False
    assert t_vpd.vpd_control_24h is True
    assert (t_vpd.day_temp_c.low, t_vpd.day_temp_c.high) == (24.5, 25.5)
    assert (t_vpd.night_temp_c.low, t_vpd.night_temp_c.high) == (21.5, 22.5)
    assert t_vpd.target_leaf_vpd_kpa is not None
    assert (t_vpd.target_leaf_vpd_kpa.low, t_vpd.target_leaf_vpd_kpa.high) == (0.9, 1.1)
    assert t_vpd.effective_max_rh_pct == 68.0
    assert t_vpd.akf_rh_cap_active is True
    assert t_vpd.dark_period_light_leak_guard is True
    assert t_vpd.hours_on == 12.0

    # Stale propagation_dome_used=True in LATE_FLOWER must NOT bypass the 68% AKF cap,
    # whereas in SEEDLING it legitimately permits high-RH dome propagation.
    t_dome_flower = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_VPD,
        target_temp_c=24.0,
        target_vpd_kpa=1.0,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert t_dome_flower.effective_max_rh_pct == 68.0
    assert t_dome_flower.akf_rh_cap_active is True

    base_seedling = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    t_dome_seedling = resolve_manual_targets(
        base_seedling,
        target_mode=ManualTargetMode.TEMP_RH,
        target_temp_c=25.0,
        target_rh_pct=78.0,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert t_dome_seedling.effective_max_rh_pct == 84.0
    assert t_dome_seedling.akf_rh_cap_active is False

    # Low manual RH target in LATE_FLOWER preserves the tighter 52% phase Botrytis ceiling,
    # and night_temp_c.low never drops below ClimateEntity min_temp (12.0 °C).
    t_low_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_temp_c=13.0,
        target_rh_pct=45.0,
        night_temp_drop_c=6.0,
        carbon_filter_installed=False,
    )
    assert t_low_rh.effective_max_rh_pct == 52.0
    assert t_low_rh.night_temp_c.low == 12.0

    # Explicit RH target > AKF 68% clips band and flags akf_rh_cap_active
    t_rh_akf = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_temp_c=22.0,
        target_rh_pct=70.0,
        carbon_filter_installed=True,
    )
    assert t_rh_akf.control_temperature is True
    assert t_rh_akf.control_rh is True
    assert t_rh_akf.target_leaf_vpd_kpa is None
    assert t_rh_akf.vpd_control_24h is False
    assert t_rh_akf.akf_rh_cap_active is True
    assert t_rh_akf.target_rh_pct == RangeBand(63.0, 66.0)
    assert t_rh_akf.effective_max_rh_pct == 68.0

    # Without carbon filter (or with dome), high RH target keeps >=4% headroom
    t_rh_no_akf = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.RH_ONLY,
        target_rh_pct=74.0,
        carbon_filter_installed=False,
    )
    assert t_rh_no_akf.control_temperature is False
    assert t_rh_no_akf.control_rh is True
    assert t_rh_no_akf.akf_rh_cap_active is False
    assert (t_rh_no_akf.target_rh_pct.low, t_rh_no_akf.target_rh_pct.high) == (72.0, 76.0)
    assert t_rh_no_akf.effective_max_rh_pct == 80.0

    # VPD_ONLY floats temperature & direct RH while preserving AKF cap and light-leak guard
    t_vpd_only_akf = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_vpd_kpa=1.1,
        carbon_filter_installed=True,
    )
    assert t_vpd_only_akf.manual_target_mode is ManualTargetMode.VPD_ONLY
    assert t_vpd_only_akf.control_temperature is False
    assert t_vpd_only_akf.control_rh is False
    assert t_vpd_only_akf.vpd_control_24h is True
    assert t_vpd_only_akf.target_leaf_vpd_kpa is not None
    assert (t_vpd_only_akf.target_leaf_vpd_kpa.low, t_vpd_only_akf.target_leaf_vpd_kpa.high) == (
        1.0,
        1.2,
    )
    assert t_vpd_only_akf.effective_max_rh_pct == 68.0
    assert t_vpd_only_akf.akf_rh_cap_active is True
    assert t_vpd_only_akf.dark_period_light_leak_guard is True

    t_vpd_only_no_akf = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_vpd_kpa=1.1,
        carbon_filter_installed=False,
    )
    assert t_vpd_only_no_akf.effective_max_rh_pct == 75.0
    assert t_vpd_only_no_akf.akf_rh_cap_active is False

    # Non-finite values fall back safely; TEMP_ONLY preserves the 52% LATE_FLOWER mold ceiling
    t_nan = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_ONLY,
        target_temp_c=float("nan"),
        target_rh_pct=float("inf"),
        target_vpd_kpa=float("nan"),
        night_temp_drop_c=float("nan"),
        carbon_filter_installed=False,
    )
    assert t_nan.control_temperature is True
    assert t_nan.control_rh is False
    assert t_nan.target_leaf_vpd_kpa is None
    assert t_nan.day_temp_c.midpoint == 24.0
    assert t_nan.effective_max_rh_pct == 52.0


def test_manual_vpd_only_floats_temperature_runs_24h_and_keeps_p0_p1_safety() -> None:
    """vpd_only ignores ambient temperature drift, tracks VPD 24/7, and keeps P1/P0 heat guards."""
    # Warm 28.5 °C ambient with VPD in band (~1.07 kPa at 64% RH, leaf 27 °C) -> OPTIMAL, no cooling
    snap_warm = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=28.5,
        rh_pct=64.0,
        target_vpd_kpa=1.1,
    )
    res_warm = evaluate_tick(snap_warm)
    assert res_warm.status is ControllerStatus.OPTIMAL
    assert res_warm.stability_breakdown is not None
    assert res_warm.stability_breakdown.temp_penalty == 0.0
    assert not any(c.role is ActuatorRole.COOLER and c.turn_on for c in res_warm.commands)

    # Cool 17.5 °C ambient with high VPD -> humidifies (analytical RH target), NEVER heats
    snap_dry = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=17.5,
        rh_pct=30.0,
        target_vpd_kpa=0.8,
    )
    res_dry = evaluate_tick(snap_dry)
    assert res_dry.status is ControllerStatus.HUMIDIFYING
    hum_cmd = next(c for c in res_dry.commands if c.role is ActuatorRole.HUMIDIFIER)
    assert hum_cmd.turn_on is True
    assert hum_cmd.level_pct is not None and 50.0 <= hum_cmd.level_pct <= 66.0
    assert not any(c.role is ActuatorRole.HEATER and c.turn_on for c in res_dry.commands)

    # Nighttime (22:00, lights off): 24/7 VPD still controls air VPD (leaf offset -> 0 °C)
    snap_night = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=22.0,
        rh_pct=35.0,
        local_time=time(22, 0),
        target_vpd_kpa=1.0,
    )
    res_night = evaluate_tick(snap_night)
    assert res_night.is_lights_on is False
    assert res_night.status is ControllerStatus.HUMIDIFYING

    # P1 thermal dimming (> 31 °C) & cooling still override in vpd_only
    snap_hot = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=33.5,
        rh_pct=55.0,
        target_vpd_kpa=1.2,
    )
    res_hot = evaluate_tick(snap_hot)
    light_cmd = next(c for c in res_hot.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert light_cmd.level_pct is not None and light_cmd.level_pct < 100.0
    cool_cmd = next(c for c in res_hot.commands if c.role is ActuatorRole.COOLER)
    assert cool_cmd.turn_on is True
    assert cool_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cool_cmd.level_pct == 29.0


def test_manual_mode_preserves_p0_cutoffs_and_dark_period_light_leak_guard() -> None:
    """Manual mode preserves P0 leak/thermal cutoffs and flowering dark-period light-leak guard."""
    # 1) P0 emergency leak lockout closes irrigation valves and raises P0 safety event in MANUAL
    snap_leak = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_RH,
        temp_c=24.0,
        rh_pct=55.0,
        target_temp_c=24.0,
        target_rh_pct=55.0,
        leak_detected=True,
        actuators=(
            ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
            ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ActuatorStateSnapshot("valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0),
        ),
    )
    res_leak = evaluate_tick(snap_leak)
    assert res_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert res_leak.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    valve_cmd = next(c for c in res_leak.commands if c.role is ActuatorRole.IRRIGATION_VALVE)
    assert valve_cmd.turn_on is False
    assert valve_cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert valve_cmd.reason_key == "emergency_leak_lockout"
    assert any(
        ev.code == "water_leak_detected" and ev.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        for ev in res_leak.safety_events
    )

    # 2) P0 emergency thermal shutoff (>= 43 °C) turns off grow light even in vpd_only (temp axis off)
    snap_thermal = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=44.0,
        rh_pct=55.0,
        target_vpd_kpa=1.2,
    )
    res_thermal = evaluate_tick(snap_thermal)
    assert res_thermal.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert res_thermal.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    light_thermal = next(c for c in res_thermal.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_thermal.turn_on is False
    assert light_thermal.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # 3) Flowering dark-period light-leak guard blocks inspection light in MANUAL mode
    dark_now = datetime(2026, 12, 10, 22, 0, tzinfo=UTC)
    snap_dark = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_VPD,
        phase=GrowthPhase.EARLY_FLOWER,
        temp_c=22.0,
        rh_pct=50.0,
        local_time=time(22, 0),
        inspection_light_until=dark_now + timedelta(minutes=10),
    )
    res_dark = evaluate_tick(snap_dark)
    assert res_dark.is_lights_on is False
    assert res_dark.status is not ControllerStatus.INSPECTION_LIGHT
    light_dark = next(c for c in res_dark.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_dark.turn_on is False


def test_manual_temp_only_and_rh_only_and_curing_active_control() -> None:
    """temp_only ignores dry RH but enforces P1 mold; rh_only ignores temp; CURING+MANUAL controls."""
    # temp_only: dry 25% RH in band temp -> OPTIMAL, no humidifying, zero vpd_penalty
    snap_temp_dry = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_ONLY,
        temp_c=24.0,
        rh_pct=25.0,
        target_temp_c=24.0,
    )
    res_td = evaluate_tick(snap_temp_dry)
    assert res_td.status is ControllerStatus.OPTIMAL
    assert res_td.stability_breakdown is not None
    assert res_td.stability_breakdown.vpd_penalty == 0.0
    assert not any(c.role is ActuatorRole.HUMIDIFIER and c.turn_on for c in res_td.commands)

    # temp_only: P1 phase mold ceiling (58% in EARLY_FLOWER) STILL purges & engages dehumidifier
    snap_temp_mold = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_ONLY,
        temp_c=24.0,
        rh_pct=73.0,
        target_temp_c=24.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 45.0),
    )
    res_tm = evaluate_tick(snap_temp_mold)
    assert res_tm.status is ControllerStatus.DEHUMIDIFYING
    assert res_tm.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    dehum_cmd = next(c for c in res_tm.commands if c.role is ActuatorRole.DEHUMIDIFIER)
    assert dehum_cmd.turn_on is True
    assert dehum_cmd.level_pct == 53.0

    # temp_only P1 dehumidifier hysteresis: latched ON stays active down to ceiling - 3% (55%),
    # then releases cleanly once dried below 55% instead of chattering at 57.9% <-> 58.1%.
    snap_temp_latch = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_ONLY,
        temp_c=24.0,
        rh_pct=56.5,
        target_temp_c=24.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 45.0),
        counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
    )
    res_tl = evaluate_tick(snap_temp_latch)
    assert any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in res_tl.commands)
    snap_temp_release = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_ONLY,
        temp_c=24.0,
        rh_pct=54.5,
        target_temp_c=24.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 45.0),
        counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
    )
    res_tr = evaluate_tick(snap_temp_release)
    assert not any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in res_tr.commands)

    # rh_only: ignores cold temperature, dries high RH cleanly
    snap_rh = _manual_snapshot(
        target_mode=ManualTargetMode.RH_ONLY,
        temp_c=16.5,
        rh_pct=63.0,
        target_rh_pct=55.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 58.0),
    )
    res_rh = evaluate_tick(snap_rh)
    assert res_rh.status is ControllerStatus.DEHUMIDIFYING
    assert not any(c.role is ActuatorRole.HEATER and c.turn_on for c in res_rh.commands)
    assert res_rh.stability_breakdown is not None
    assert res_rh.stability_breakdown.temp_penalty == 0.0

    # CURING + MANUAL actively controls climate while keeping grow lights locked off
    snap_curing_manual = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_RH,
        phase=GrowthPhase.CURING,
        temp_c=19.0,
        rh_pct=65.0,
        target_temp_c=19.0,
        target_rh_pct=60.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 72.0),
    )
    res_cm = evaluate_tick(snap_curing_manual)
    assert res_cm.status is ControllerStatus.COOLING_ACTIVE
    light_cmd = next(c for c in res_cm.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_cmd.turn_on is False
    cool_cm = next(c for c in res_cm.commands if c.role is ActuatorRole.COOLER)
    assert cool_cm.turn_on is True
    assert cool_cm.reason_key == "active_cooling_dehumidify"


def test_manual_temp_vpd_pre_dark_purge_and_lung_room_arbitration() -> None:
    """Pre-dark purge, Lung Room demand, arbitration, and action hints honor ManualTargetMode."""
    # Pre-dark window (17:50 before 18:00 lights-off) with 6 °C night drop in temp_vpd checks max RH
    snap_purge = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_VPD,
        temp_c=26.0,
        rh_pct=60.0,
        local_time=time(17, 50),
        target_temp_c=26.0,
        target_vpd_kpa=1.0,
        night_temp_drop_c=6.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
    )
    res_purge = evaluate_tick(snap_purge)
    assert res_purge.status is ControllerStatus.PRE_DARK_PURGE

    # Lung Room arbitration treats OperatingMode.MANUAL as active control and reconciles assist
    snap_vpd_lung = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=25.0,
        rh_pct=66.0,
        target_vpd_kpa=1.4,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.0, 64.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
        actuators=(
            ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        ),
    )
    res_lung = evaluate_tick(snap_vpd_lung, growbox_id="tent_manual")
    assert res_lung.lung_room_demand is not None
    assert res_lung.lung_room_demand.request_dehumidify is True
    assert res_lung.lung_room_demand.target_room_dehum_rh_pct is not None

    room_targets = SharedLungRoomTargets(dehumidifier_id="humidifier.room_dehum")
    arb = arbitrate_lung_room((res_lung.lung_room_demand,), room_targets)
    assert arb.all_standby is False
    assert arb.winning_growbox_id == "tent_manual"
    assert any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in arb.commands)

    reconciled = reconcile_lung_room_assist(
        res_lung,
        snapshot=snap_vpd_lung,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
    )
    assert reconciled.status is ControllerStatus.DEHUMIDIFYING
    assert reconciled.reason_key == "lung_room_dehumidifying_assist"

    # vpd_only at 28 °C with cool outdoor air does NOT suggest open_window_cool (temp axis off)
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    snap_hint = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=28.0,
        rh_pct=58.0,
        target_vpd_kpa=1.1,
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 15.0, 80.0),
        counters=PersistentCounters(
            run_started_at=now - timedelta(hours=1),
            phase_started_at=now - timedelta(hours=1),
            last_tick_utc=now - timedelta(seconds=600),
        ),
        actuators=(ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),),
    )
    res_hint = evaluate_tick(snap_hint)
    assert not any(h.code == "open_window_cool" for h in res_hint.action_hints)


def test_simulate_climate_manual_modes_zero_conflicts() -> None:
    """Closed-loop 24h simulator converges cleanly in MANUAL vpd_only and temp_rh modes."""
    sim_vpd = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.MANUAL,
        manual_target_mode=ManualTargetMode.VPD_ONLY,
        manual_target_vpd_kpa=1.1,
        hours=12,
    )
    assert sim_vpd.simultaneous_heat_and_cool_ticks == 0
    assert sim_vpd.simultaneous_hum_and_dehum_ticks == 0
    assert 0.9 <= sim_vpd.mean_leaf_vpd_kpa <= 1.35

    sim_trh = run_simulation(
        phase=GrowthPhase.DRYING,
        operating_mode=OperatingMode.MANUAL,
        manual_target_mode=ManualTargetMode.TEMP_RH,
        manual_target_temp_c=19.0,
        manual_target_rh_pct=58.0,
        hours=12,
    )
    assert sim_trh.simultaneous_heat_and_cool_ticks == 0
    assert sim_trh.simultaneous_hum_and_dehum_ticks == 0
    assert sim_trh.final_stability_score >= 85.0


async def _setup_manual_tent(
    hass: HomeAssistant,
) -> tuple[MockConfigEntry, dict[str, str]]:
    """Set up a late-flower Manual Tent config entry with lung room and entity IDs."""
    hass.states.async_set("sensor.m_t", "24.0")
    hass.states.async_set("sensor.m_h", "55.0")
    hass.states.async_set("sensor.m_room_t", "21.0")
    hass.states.async_set("sensor.m_room_h", "48.0")
    hass.states.async_set("fan.m_exh", "on", {"percentage": 30})
    hass.states.async_set("light.m_led", "on", {"brightness": 200})

    entry = make_growbox_entry(
        name="Manual Tent",
        temp_sensors=("sensor.m_t",),
        humidity_sensors=("sensor.m_h",),
        initial_phase="late_flower",
        operating_mode="autopilot",
        exhaust_fan="fan.m_exh",
        grow_light="light.m_led",
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Study",
                "unique_id": "lung_room:study",
                "data": {
                    CONF_ROOM_NAME: "Study",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.m_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.m_room_h"],
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                    CONF_ROOM_DEHUMIDIFIER: "switch.room_dehum",
                    CONF_ROOM_CLIMATE: "climate.room_ac",
                },
            },
        ),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    entity_reg = er.async_get(hass)
    eids = {
        "op": _entity_id(entity_reg, entry.entry_id, "select", "operating_mode"),
        "axis": _entity_id(entity_reg, entry.entry_id, "select", "manual_target_mode"),
        "temp": _entity_id(entity_reg, entry.entry_id, "number", "manual_target_temp"),
        "rh": _entity_id(entity_reg, entry.entry_id, "number", "manual_target_rh"),
        "vpd": _entity_id(entity_reg, entry.entry_id, "number", "manual_target_vpd"),
        "climate": _entity_id(entity_reg, entry.entry_id, "climate", "growbox_climate"),
        "maint": _entity_id(entity_reg, entry.entry_id, "button", "maintenance_pause"),
    }
    return entry, eids


async def test_manual_mode_ha_entities_smart_seeding_and_climate_entity(
    hass: HomeAssistant,
) -> None:
    """End-to-end HA test: Smart Seeding, live entity writes, maintenance pause, and ClimateEntity."""
    entry, eids = await _setup_manual_tent(hass)
    coord = entry.runtime_data.coordinator

    # Seed non-zero PI integral, latch, and learned room gain before switching to verify
    # mode change clears PI/latches while preserving learned room_to_tent_gain.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=7.5,
            cooler_latched=True,
            room_to_tent_gain=0.65,
        ),
    )

    # 1) First switch to manual seeds unset manual targets from late_flower midpoints (23 °C, 45%, 1.45 kPa)
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["op"], "option": OperatingMode.MANUAL.value},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert _operating_mode(entry) is OperatingMode.MANUAL
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 23.0
    assert entry.options[OPT_MANUAL_TARGET_RH_PCT] == 45.0
    assert entry.options[OPT_MANUAL_TARGET_VPD_KPA] == 1.45
    assert 0.0 <= coord.stored_state.counters.climate_loop.pi_integral_error < 1.0
    assert coord.stored_state.counters.climate_loop.cooler_latched is False
    assert coord.stored_state.counters.climate_loop.room_to_tent_gain == pytest.approx(0.65)

    # System health counts MANUAL as active control
    health = await system_health_info(hass)
    assert health["autopilot_growboxes"] == 1

    # Maintenance pause works in MANUAL mode
    await hass.services.async_call(
        "button", "press", {ATTR_ENTITY_ID: eids["maint"]}, blocking=True
    )
    await hass.async_block_till_done()
    assert coord.stored_state.maintenance_pause_until is not None

    # 2) Live number & select writes update targets immediately without reload
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: eids["temp"], "value": 25.5},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: eids["rh"], "value": 58.0},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: eids["vpd"], "value": 1.05},
        blocking=True,
    )
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["axis"], "option": ManualTargetMode.TEMP_RH.value},
        blocking=True,
    )
    await hass.async_block_till_done()

    eff = coord.build_effective_targets()
    assert eff.is_manual_targets is True
    assert eff.control_temperature is True
    assert eff.control_rh is True
    assert eff.target_leaf_vpd_kpa is None
    assert eff.day_temp_c.midpoint == 25.5
    assert eff.target_rh_pct.midpoint == 58.0

    # Invalid manual target mode option raises ServiceValidationError
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            "select",
            "select_option",
            {ATTR_ENTITY_ID: eids["axis"], "option": "invalid_axis"},
            blocking=True,
        )

    # 3) ClimateEntity shows AUTO and edits manual_target_temp directly (not day_temp_offset)
    clim_state = require_state(hass, eids["climate"])
    assert clim_state.state == HVACMode.AUTO
    assert clim_state.attributes[ATTR_TARGET_TEMP_LOW] == 25.0
    assert clim_state.attributes[ATTR_TARGET_TEMP_HIGH] == 26.0

    # Bundled hvac_mode=AUTO on set_temperature preserves OperatingMode.MANUAL
    await hass.services.async_call(
        "climate",
        "set_temperature",
        {
            ATTR_ENTITY_ID: eids["climate"],
            ATTR_TARGET_TEMP_LOW: 21.0,
            ATTR_TARGET_TEMP_HIGH: 22.0,
            ATTR_HVAC_MODE: HVACMode.AUTO,
        },
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 21.5
    assert _operating_mode(entry) is OperatingMode.MANUAL

    # Switch to vpd_only -> ClimateEntity hides target temp range and rejects set_temperature
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["axis"], "option": ManualTargetMode.VPD_ONLY.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    clim_vpd = require_state(hass, eids["climate"])
    assert clim_vpd.attributes.get(ATTR_TARGET_TEMP_LOW) is None
    assert clim_vpd.attributes.get(ATTR_TARGET_TEMP_HIGH) is None

    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            "climate",
            "set_temperature",
            {
                ATTR_ENTITY_ID: eids["climate"],
                ATTR_TARGET_TEMP_LOW: 21.5,
                ATTR_TARGET_TEMP_HIGH: 22.5,
            },
            blocking=True,
        )

    # 4) MANUAL -> ADVISOR clears lingering inspection timer and resets climate loop latches;
    # ClimateEntity OFF/AUTO transitions cleanly to STANDBY / AUTOPILOT.
    coord.stored_state.inspection_light_until = datetime(2026, 12, 10, 14, 0, tzinfo=UTC)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(pi_integral_error=5.0, heater_latched=True),
    )
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["op"], "option": OperatingMode.ADVISOR.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert _operating_mode(entry) is OperatingMode.ADVISOR
    assert coord.stored_state.inspection_light_until is None
    assert coord.stored_state.counters.climate_loop.heater_latched is False
    assert require_state(hass, eids["climate"]).state == HVACMode.OFF

    await hass.services.async_call(
        "climate",
        "set_hvac_mode",
        {ATTR_ENTITY_ID: eids["climate"], ATTR_HVAC_MODE: HVACMode.AUTO},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert _operating_mode(entry) is OperatingMode.AUTOPILOT

    await hass.services.async_call(
        "climate",
        "set_hvac_mode",
        {ATTR_ENTITY_ID: eids["climate"], ATTR_HVAC_MODE: HVACMode.OFF},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert _operating_mode(entry) is OperatingMode.STANDBY


async def test_manual_mode_widgets_dashboard_guide_hub_and_run_lifecycle(
    hass: HomeAssistant,
) -> None:
    """End-to-end HA test: widgets, Dashboard, Settings Hub, Field Guide, AI context & start_new_run."""
    entry, eids = await _setup_manual_tent(hass)
    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)

    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["op"], "option": OperatingMode.MANUAL.value},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: eids["temp"], "value": 21.5},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: eids["rh"], "value": 58.0},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: eids["vpd"], "value": 1.05},
        blocking=True,
    )
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["axis"], "option": ManualTargetMode.VPD_ONLY.value},
        blocking=True,
    )
    await hass.async_block_till_done()

    # 1) Widgets, Dashboard, Settings Hub, Field Guide, and AI Context reflect manual targets
    climate_ws = build_climate_targets_response(hass, growbox="Manual Tent", language="de")
    assert climate_ws["found"] is True
    assert climate_ws["targets"]["day_temp_c"] is None
    assert climate_ws["targets"]["night_temp_c"] is None
    assert climate_ws["targets"]["rh_pct"] is None
    assert climate_ws["targets"]["vpd_kpa"] == (0.95, 1.15)

    overview_ws = build_growbox_overview_response(hass, growbox="Manual Tent", language="de")
    assert overview_ws["found"] is True
    assert overview_ws["operating_mode"] == "manual"
    assert overview_ws["operating_mode_label"] == "Manuell"
    assert overview_ws["metrics"]["temp"]["target_band"] is None
    assert overview_ws["metrics"]["rh"]["target_band"] is None
    assert overview_ws["metrics"]["vpd"]["target_band"] == (0.95, 1.15)

    hub_manual = build_settings_catalog_response(hass, language="de")
    climate_group = next(
        g for g in hub_manual["growboxes"][0]["groups"] if g["key"] == "climate_vpd"
    )
    row_by_key = {r["key"]: r for r in climate_group["rows"]}
    assert row_by_key["manual_target_mode"]["entity_control"] is not None
    assert "ignoriert" in (row_by_key["day_temp_offset"].get("effective_hint") or "")

    # Dashboard Cockpit & Fine Offsets include manual tiles
    labels = t_section("de", "dashboard")
    cockpit = _build_cockpit_section(entity_reg, entry, name="Manual Tent", labels=labels)
    assert any(c.get("entity") == eids["axis"] for c in cockpit["cards"])
    fine = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=2)
    assert fine is not None
    assert any(c.get("entity") == eids["axis"] for c in fine["cards"])

    # Field guide deviations + tip + AI context report manual axes accurately
    eff_vpd_only = coord.build_effective_targets()
    devs = compute_tent_guide_deviations(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        effective_targets=eff_vpd_only,
    )
    assert any(d["key"] == "day_temp" and d["i18n"]["en"]["source"] == "Manual mode" for d in devs)
    assert any(
        d["key"] == "target_rh" and d["i18n"]["de"]["configured"] == "Nicht geregelt" for d in devs
    )

    tip = build_phase_tip_payload(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        substrates=(),
        language="de",
        effective_targets=eff_vpd_only,
    )
    assert not any(tgt["key"] == "temp" for tgt in tip["targets"])
    assert any(tgt["key"] == "vpd" for tgt in tip["targets"])

    ai_md = build_live_context_markdown(hass, coord, selected_sections=["live_climate"])
    assert "manual target mode `vpd_only`" in ai_md
    assert "Temp disabled" in ai_md
    assert "RH disabled" in ai_md

    # 2) Switching back to autopilot preserves user's manual values and shows inactive hint in Hub
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["op"], "option": OperatingMode.AUTOPILOT.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 21.5

    hub_auto = build_settings_catalog_response(hass, language="en")
    climate_group_auto = next(
        g for g in hub_auto["growboxes"][0]["groups"] if g["key"] == "climate_vpd"
    )
    row_by_key_auto = {r["key"]: r for r in climate_group_auto["rows"]}
    assert "Manual" in (row_by_key_auto["manual_target_temp"].get("effective_hint") or "")

    # Re-entering manual does NOT overwrite already-set options
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: eids["op"], "option": OperatingMode.MANUAL.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 21.5

    # Disabled manual_target_mode entity & invalid stored option fallback in Hub / Select
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            OPT_MANUAL_TARGET_MODE: "bogus_val",
            OPT_MANUAL_NIGHT_TEMP_DROP_C: 2.0,
        },
    )
    entity_reg.async_update_entity(eids["axis"], disabled_by=er.RegistryEntryDisabler.USER)
    hub_disabled = build_settings_catalog_response(hass, language="en")
    grp_dis = next(g for g in hub_disabled["growboxes"][0]["groups"] if g["key"] == "climate_vpd")
    row_dis = next(r for r in grp_dis["rows"] if r["key"] == "manual_target_mode")
    assert row_dis["entity_control"] is not None
    assert row_dis["entity_control"]["disabled_in_registry"] is True
    assert row_dis["is_modified"] is False
    assert row_dis["value_display"] == row_dis["default_display"]
    assert coord.build_effective_targets().manual_target_mode is ManualTargetMode.TEMP_VPD

    # 3) start_new_run without operating_mode resets MANUAL -> AUTOPILOT
    await hass.async_block_till_done()
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {ATTR_ENTITY_ID: eids["op"], "initial_phase": "seedling"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.runtime_data.coordinator.stored_state.operating_mode is OperatingMode.AUTOPILOT
    assert entry.runtime_data.coordinator.stored_state.active_phase is GrowthPhase.SEEDLING


def test_manual_p1_capacity_action_hints_pre_dark_vpd_and_two_tent_arbitration() -> None:
    """Verify P1 residual errors for capacity/hints, TEMP_VPD pre-dark purge, and 2-tent arbitration."""
    # 1) TEMP_VPD with night drop purges before lights-off when predicted night RH breaches night VPD low
    # (26 °C / 48% RH -> at 21 °C night temp predicts ~64.5% RH (< 68% AKF!) -> VPD ~0.88 kPa < 1.20 kPa)
    snap_vpd_purge = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_VPD,
        temp_c=26.0,
        rh_pct=48.0,
        local_time=time(17, 50),
        target_temp_c=26.0,
        target_vpd_kpa=1.30,
        night_temp_drop_c=5.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 35.0),
    )
    res_vpd_purge = evaluate_tick(snap_vpd_purge)
    assert res_vpd_purge.status is ControllerStatus.PRE_DARK_PURGE

    # 2) P1 mold breach in TEMP_ONLY (control_rh=False) still drives capacity saturation & action hints
    now_t = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    snap_p1_mold = _manual_snapshot(
        target_mode=ManualTargetMode.TEMP_ONLY,
        phase=GrowthPhase.LATE_FLOWER,
        temp_c=24.0,
        rh_pct=65.0,  # +13% above LATE_FLOWER 52% P1 ceiling
        target_temp_c=24.0,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 70.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 35.0),
        counters=PersistentCounters(
            last_tick_utc=now_t - timedelta(seconds=60),
            saturation_active_seconds=(("dehumidifier", 1900.0),),
        ),
    )
    res_p1_mold = evaluate_tick(snap_p1_mold)
    cap_map = dict(res_p1_mold.capacity_states)
    assert cap_map.get("dehumidifier") == "at_capacity"
    assert any(h.code == "open_window_dry" for h in res_p1_mold.action_hints)

    # 3) P1 thermal breach (> 31 °C) in VPD_ONLY (control_temperature=False) keeps lung_room:cooler saturation
    snap_p1_heat = _manual_snapshot(
        target_mode=ManualTargetMode.VPD_ONLY,
        temp_c=33.5,
        rh_pct=66.0,
        target_vpd_kpa=1.5,
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 29.0, 50.0),
        actuators=(
            ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0),
        ),
        counters=PersistentCounters(
            last_tick_utc=now_t - timedelta(seconds=60),
            saturation_active_seconds=(("room_assist:cooler", 1900.0),),
        ),
    )
    res_p1_heat = evaluate_tick(snap_p1_heat, growbox_id="manual_tent")
    assert res_p1_heat.climate_conflict is None
    room_targets = SharedLungRoomTargets(
        cooler_id="climate.room_ac",
        dehumidifier_id="switch.room_dehum",
    )
    assert res_p1_heat.lung_room_demand is not None
    # Two-tent arbitration: Manual VPD-only tent + Autopilot tent competing in the same Lung Room
    auto_base = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    snap_auto = make_tick(
        now_t,
        targets=auto_base,
        temp_c=27.5,
        rh_pct=62.0,
        lung_temp_c=29.0,
        lung_rh_pct=50.0,
        actuators=snap_p1_heat.actuators,
    )
    res_auto = evaluate_tick(snap_auto, growbox_id="auto_tent")
    assert res_auto.lung_room_demand is not None
    arb = arbitrate_lung_room(
        (res_p1_heat.lung_room_demand, res_auto.lung_room_demand),
        room_targets,
    )
    assert arb.all_standby is False
    assert any(c.role is ActuatorRole.COOLER and c.turn_on for c in arb.commands)
    reconciled = reconcile_lung_room_assist(
        res_p1_heat,
        snapshot=snap_p1_heat,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
    )
    assert dict(reconciled.capacity_states).get("lung_room:cooler") == "at_capacity"


async def test_manual_mode_edge_cases_ha_lifecycle_curing_guide_and_export(
    hass: HomeAssistant,
) -> None:
    """Verify CURING seeding, finish_run reset, dark-period ClimateEntity, PI axis reset, Curing/Guide/Export."""
    hass.states.async_set("sensor.ec_t", "19.0")
    hass.states.async_set("sensor.ec_h", "60.0")
    hass.states.async_set("sensor.ec_jar_h", "60.0")
    hass.states.async_set("fan.ec_exh", "on", {"percentage": 20})
    hass.states.async_set("light.ec_led", "off")

    # 1) Direct initial setup in CURING -> switching to MANUAL seeds temp_rh & analytical VPD (~0.90 kPa)
    entry = make_growbox_entry(
        name="Edge Tent",
        temp_sensors=("sensor.ec_t",),
        humidity_sensors=("sensor.ec_h",),
        initial_phase="curing",
        operating_mode="standby",
        exhaust_fan="fan.ec_exh",
        grow_light="light.ec_led",
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "jar_1",
                "data": {
                    CONF_CONTAINER_NAME: "Jar 1",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.ec_jar_h",
                },
            },
        ),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    entity_reg = er.async_get(hass)
    op_eid = _entity_id(entity_reg, entry.entry_id, "select", "operating_mode")
    axis_eid = _entity_id(entity_reg, entry.entry_id, "select", "manual_target_mode")
    rh_eid = _entity_id(entity_reg, entry.entry_id, "number", "manual_target_rh")
    night_drop_eid = _entity_id(entity_reg, entry.entry_id, "number", "manual_night_temp_drop")
    climate_eid = _entity_id(entity_reg, entry.entry_id, "climate", "growbox_climate")

    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: op_eid, "option": OperatingMode.MANUAL.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options[OPT_MANUAL_TARGET_MODE] == ManualTargetMode.TEMP_RH.value
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 19.0
    assert entry.options[OPT_MANUAL_TARGET_RH_PCT] == 60.0
    assert entry.options[OPT_MANUAL_TARGET_VPD_KPA] == 0.9

    # 2) CURING + MANUAL with manual tent RH = 45% must NOT alter sealed curing jar target band (58-62%)
    await hass.services.async_call(
        "number",
        "set_value",
        {ATTR_ENTITY_ID: rh_eid, "value": 45.0},
        blocking=True,
    )
    await hass.async_block_till_done()
    curing_ws = build_curing_overview_response(hass, growbox="Edge Tent", language="en")
    assert curing_ws["found"] is True
    assert curing_ws["containers"][0]["target_rh_band"] == (58.0, 62.0)
    assert curing_ws["containers"][0]["rh_status"] == "in_band"

    # 3) Switching manual_target_mode inside MANUAL resets PI integral & latches
    coord = entry.runtime_data.coordinator
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        climate_loop=ClimateLoopState(
            pi_integral_error=9.5,
            heater_latched=True,
            room_to_tent_gain=0.55,
        ),
    )
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: axis_eid, "option": ManualTargetMode.VPD_ONLY.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert 0.0 <= coord.stored_state.counters.climate_loop.pi_integral_error < 1.0
    assert coord.stored_state.counters.climate_loop.heater_latched is False
    assert coord.stored_state.counters.climate_loop.room_to_tent_gain == pytest.approx(0.55)

    # 4) Guide targets emit explicit None for disabled axes; Settings Hub shows axis-disabled hints
    guide_tgts = _build_tent_guide_targets(coord.build_effective_targets())
    assert guide_tgts["day_temp_c"] is None
    assert guide_tgts["night_temp_c"] is None
    assert guide_tgts["rh_pct"] is None
    assert guide_tgts["vpd_kpa"] == [0.8, 1.0]

    entity_reg.async_update_entity(night_drop_eid, disabled_by=None)
    hub_manual = build_settings_catalog_response(hass, language="en")
    grp_m = next(g for g in hub_manual["growboxes"][0]["groups"] if g["key"] == "climate_vpd")
    rows_m = {r["key"]: r for r in grp_m["rows"]}
    assert "Not regulated" in (rows_m["manual_target_temp"].get("effective_hint") or "")
    assert "Not regulated" in (rows_m["manual_night_temp_drop"].get("effective_hint") or "")
    assert "Not regulated" in (rows_m["manual_target_rh"].get("effective_hint") or "")
    assert rows_m["manual_target_vpd"].get("effective_hint") is None

    # 5) ClimateEntity during INSPECTION_LIGHT in vpd_only reports IDLE (never falsely COOLING)
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, status=ControllerStatus.INSPECTION_LIGHT),
    )
    coord.async_update_listeners()
    await hass.async_block_till_done()
    clim_insp = require_state(hass, climate_eid)
    assert clim_insp.attributes.get(ATTR_HVAC_ACTION) == HVACAction.IDLE

    # 6) ClimateEntity.async_set_temperature during dark period with night_temp_drop adds drop back to day target
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: axis_eid, "option": ManualTargetMode.TEMP_RH.value},
        blocking=True,
    )
    await coord.async_update_option_value(OPT_MANUAL_NIGHT_TEMP_DROP_C, 3.0)
    await hass.async_block_till_done()
    # CURING is 0/24 dark -> _is_scheduled_day_period() is False; setting 19.5..20.5 sets day target = 23.0
    await hass.services.async_call(
        "climate",
        "set_temperature",
        {ATTR_ENTITY_ID: climate_eid, ATTR_TARGET_TEMP_LOW: 19.5, ATTR_TARGET_TEMP_HIGH: 20.5},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options[OPT_MANUAL_TARGET_TEMP_C] == 23.0

    # 7) Markdown export includes Operating mode in growbox header
    export_payload = await async_build_growbox_export(
        hass,
        entry,
        entry.runtime_data.coordinator.stored_state,
        run_selection="current",
        include_statistics=False,
    )
    export_md = format_export_markdown([export_payload])
    assert "**Operating mode:** `manual`" in export_md

    # 8) finish_run(next_phase=drying) from active MANUAL resets MANUAL -> AUTOPILOT for 60/60 drying safety
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {ATTR_ENTITY_ID: op_eid, "initial_phase": "late_flower", "operating_mode": "manual"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert _operating_mode(entry) is OperatingMode.MANUAL
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {ATTR_ENTITY_ID: op_eid, "next_phase": "drying"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.runtime_data.coordinator.stored_state.active_phase is GrowthPhase.DRYING
    assert _operating_mode(entry) is OperatingMode.AUTOPILOT

    # DRYING + MANUAL vpd_only keeps 60/60 drying reference bands on curing card checks
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: op_eid, "option": OperatingMode.MANUAL.value},
        blocking=True,
    )
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: axis_eid, "option": ManualTargetMode.VPD_ONLY.value},
        blocking=True,
    )
    await hass.async_block_till_done()
    dry_ws = build_curing_overview_response(hass, growbox="Edge Tent", language="en")
    assert dry_ws["found"] is True
    assert dry_ws["drying"] is not None
    assert dry_ws["drying"]["temp_check"]["band"] == (18.0, 20.0)
    assert dry_ws["drying"]["rh_check"]["band"] == (55.0, 60.0)

    # 9) Direct ConfigEntry boot with operating_mode="manual" seeds missing manual options immediately
    entry_direct = make_growbox_entry(
        name="Direct Manual",
        temp_sensors=("sensor.ec_t",),
        humidity_sensors=("sensor.ec_h",),
        initial_phase="early_veg",
        operating_mode="manual",
    )
    entry_direct.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_direct.entry_id)
    await hass.async_block_till_done()
    assert entry_direct.options[OPT_MANUAL_TARGET_TEMP_C] == 25.0
    assert entry_direct.options[OPT_MANUAL_TARGET_VPD_KPA] == 0.9
