"""Deterministic tests for phase/substrate profiles, genetics scaling, and engine purity."""

from __future__ import annotations

import ast
from dataclasses import replace
from datetime import UTC, datetime, time
from pathlib import Path

import pytest

import custom_components.kraut_control.const as const_mod
import custom_components.kraut_control.engine as engine_pkg
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    SubstrateType,
    TickResult,
    ZoneEnvironment,
    ZoneKind,
    get_phase_profile,
    get_substrate_profile,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.engine.profiles import ppfd_from_dli

from ._helpers import make_tick


def test_engine_and_const_are_pure_and_clock_free() -> None:
    """Enforce ADR-5: engine/ and const.py must not import HA, asyncio, or wall-clock APIs."""
    engine_dir = Path(engine_pkg.__file__).resolve().parent
    files = [Path(const_mod.__file__).resolve(), *sorted(engine_dir.glob("*.py"))]

    forbidden_roots = {"homeassistant", "asyncio", "probatio", "voluptuous"}
    forbidden_calls = {
        ("datetime", "now"),
        ("datetime", "utcnow"),
        ("datetime", "today"),
        ("date", "today"),
        ("time", "monotonic"),
        ("time", "time"),
        ("time", "perf_counter"),
    }

    for path in files:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden_roots, f"{path}: {alias.name}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden_roots, f"{path}: {node.module}"
            elif (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name)
            ):
                pair = (node.func.value.id, node.func.attr)
                assert pair not in forbidden_calls, f"{path} calls forbidden clock API {pair}"


def test_range_band_invariants_and_priority_hierarchy() -> None:
    """Validate RangeBand geometry helpers and 5-tier priority ordering."""
    with pytest.raises(ValueError, match="must be <="):
        RangeBand(26.0, 24.0)

    band = RangeBand(1.2, 1.4)
    assert band.midpoint == pytest.approx(1.3)
    assert band.signed_error(1.0) == pytest.approx(-0.2)
    assert band.signed_error(1.3) == 0.0
    assert band.signed_error(1.7) == pytest.approx(0.3)

    # ActuatorStateSnapshot hold/exclusion helpers
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.engine.models import ActuatorRole, ActuatorStateSnapshot

    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    free_act = ActuatorStateSnapshot("fan.a", ActuatorRole.EXHAUST_FAN, True)
    assert free_act.is_manual_hold_active(now) is False
    assert free_act.is_held_or_excluded(now) is False
    held_act = ActuatorStateSnapshot(
        "fan.b", ActuatorRole.EXHAUST_FAN, True, manual_hold_until=now + timedelta(minutes=5)
    )
    assert held_act.is_manual_hold_active(now) is True
    assert held_act.is_held_or_excluded(now) is True
    expired_act = ActuatorStateSnapshot(
        "fan.c", ActuatorRole.EXHAUST_FAN, True, manual_hold_until=now
    )
    assert expired_act.is_manual_hold_active(now) is False
    assert expired_act.is_held_or_excluded(now) is False
    excl_act = ActuatorStateSnapshot("fan.d", ActuatorRole.EXHAUST_FAN, True, excluded=True)
    assert excl_act.is_manual_hold_active(now) is False
    assert excl_act.is_held_or_excluded(now) is True

    clamped = band.shifted(-2.0, floor=0.4, ceiling=2.0)
    assert clamped == RangeBand(0.4, 0.4)

    assert PriorityTier.P0_LIFE_AND_FLOOD_SAFETY.outranks_or_equals(
        PriorityTier.P1_CROP_AND_MOLD_GUARD
    )
    assert PriorityTier.P1_CROP_AND_MOLD_GUARD.outranks_or_equals(
        PriorityTier.P1_CROP_AND_MOLD_GUARD
    )
    assert not PriorityTier.P4_COMFORT_AND_EFFICIENCY.outranks_or_equals(
        PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    )


def test_photoperiod_vs_autoflower_decoupling_and_dli_ppfd_scaling() -> None:
    """Autoflowers entering flower keep 20/4 light, scale PPFD down for DLI, and skip leak guard."""
    photo_flower = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    auto_flower = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
    )

    assert photo_flower.hours_on == 12.0
    assert photo_flower.hours_off == 12.0
    assert photo_flower.dark_period_light_leak_guard is True

    assert auto_flower.hours_on == 20.0
    assert auto_flower.hours_off == 4.0
    assert auto_flower.dark_period_light_leak_guard is False
    assert auto_flower.target_leaf_vpd_kpa == photo_flower.target_leaf_vpd_kpa

    assert photo_flower.target_ppfd_umol is not None
    assert auto_flower.target_ppfd_umol is not None
    assert auto_flower.target_ppfd_umol.high < photo_flower.target_ppfd_umol.high
    assert auto_flower.target_ppfd_umol.low == pytest.approx(ppfd_from_dli(40.0, 20.0), abs=0.5)

    # Explicit schedule override and zero-boundary DLI/PPFD helpers
    overridden = resolve_effective_targets(
        get_phase_profile(GrowthPhase.LATE_VEG),
        hours_on_override=19.0,
        day_temp_offset_c=1.0,
        vpd_offset_kpa=0.1,
    )
    assert overridden.hours_on == 19.0
    assert overridden.day_temp_c == RangeBand(25.5, 26.5)
    assert ppfd_from_dli(35.0, 0.0) == 0.0


def test_seedling_carbon_filter_moisture_protection_cap() -> None:
    """Activated carbon (AKF) caps Seedling RH at 68% unless a propagation dome is used."""
    akf_protected = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        propagation_dome_used=False,
    )
    assert akf_protected.akf_rh_cap_active is True
    assert akf_protected.effective_max_rh_pct == 68.0
    assert akf_protected.target_rh_pct == RangeBand(65.0, 68.0)

    # Low custom AKF limit (including sub-1% edge bound) clamps cleanly without ValueError
    strict_akf = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        akf_max_rh_pct=62.0,
    )
    assert strict_akf.target_rh_pct == RangeBand(62.0, 62.0)
    zero_akf = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        akf_max_rh_pct=0.2,
    )
    assert zero_akf.target_rh_pct == RangeBand(1.0, 1.0)
    assert zero_akf.effective_max_rh_pct == 1.0

    with_dome = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert with_dome.akf_rh_cap_active is False
    assert with_dome.target_rh_pct == RangeBand(65.0, 72.0)
    assert with_dome.effective_max_rh_pct == 75.0

    # Stale propagation_dome_used=True outside SEEDLING must never bypass the AKF RH cap,
    # even when a custom phase recipe sets hard_max_rh_pct above 68%.
    high_rh_flower = replace(
        get_phase_profile(GrowthPhase.EARLY_FLOWER),
        target_rh_pct=RangeBand(55.0, 72.0),
        hard_max_rh_pct=75.0,
    )
    flower_with_stale_dome = resolve_effective_targets(
        high_rh_flower,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert flower_with_stale_dome.akf_rh_cap_active is True
    assert flower_with_stale_dome.effective_max_rh_pct == 68.0
    assert flower_with_stale_dome.target_rh_pct == RangeBand(55.0, 68.0)


def test_connoisseur_drying_and_curing_invariants_and_substrate_profiles() -> None:
    """Drying locks lights off even for Autoflowers and disables circulation RH boost."""
    drying = resolve_effective_targets(
        GrowthPhase.DRYING,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
    )
    assert drying.lock_light_off is True
    assert drying.hours_on == 0.0
    assert drying.target_ppfd_umol is None
    assert drying.allow_circulation_humidity_boost is False
    assert drying.enforce_odor_negative_pressure is True

    curing = resolve_effective_targets(GrowthPhase.CURING)
    assert curing.target_leaf_vpd_kpa is None
    assert curing.enforce_odor_negative_pressure is False

    living_soil = get_substrate_profile(SubstrateType.LIVING_SOIL)
    coco = get_substrate_profile(SubstrateType.COCO_ROCKWOOL)
    assert living_soil.flower_vwc_pct.low > coco.flower_vwc_pct.low
    assert coco.pre_lights_off_cutoff_minutes > living_soil.pre_lights_off_cutoff_minutes


def test_immutable_tick_snapshot_and_result_contract() -> None:
    """Verify immutable snapshot-in / decision-out data structures for engine ticks."""
    now = datetime(2026, 12, 9, 20, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    snap = make_tick(
        now,
        local_time=time(21, 0),
        operating_mode=OperatingMode.ADVISOR,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.2, 46.0, leaf_temperature_c=21.7),
        actuators=(ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 40.0),),
        counters=PersistentCounters(accumulated_dli_mol_m2_d=38.4),
    )
    res = TickResult(
        status=ControllerStatus.ADVISOR_OBSERVING,
        reason_key="vpd_in_target_band",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(
            ActuatorCommand(
                actuator_id="fan.exhaust",
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=40.0,
            ),
        ),
        safety_events=(SafetyEvent("none", PriorityTier.P4_COMFORT_AND_EFFICIENCY, "ok"),),
        next_wakeup_utc=now,
        counters=snap.counters,
        advisor_recommendation="Hold exhaust at 40%",
    )
    assert res.status is ControllerStatus.ADVISOR_OBSERVING
    assert res.commands[0].level_pct == 40.0


def test_projected_run_electricity_cost_model() -> None:
    """Verify genetics-aware remaining-day estimates & 24h warmup / Curing=0 cost projection."""
    from custom_components.kraut_control.engine import (
        estimate_remaining_run_days,
        project_run_electricity_cost,
    )

    assert estimate_remaining_run_days(GrowthPhase.SEEDLING, GeneticsType.PHOTOPERIOD) == 102
    assert estimate_remaining_run_days(GrowthPhase.SEEDLING, GeneticsType.AUTOFLOWER) == 79
    assert estimate_remaining_run_days(GrowthPhase.DRYING, GeneticsType.PHOTOPERIOD) == 14
    assert estimate_remaining_run_days(GrowthPhase.DRYING, GeneticsType.AUTOFLOWER) == 14
    assert estimate_remaining_run_days(GrowthPhase.CURING, GeneticsType.PHOTOPERIOD) == 0
    assert estimate_remaining_run_days(GrowthPhase.CURING, GeneticsType.AUTOFLOWER) == 0
    # Elapsed phase days reduce remaining estimate down to the next phase's floor (or 1d in Drying)
    assert (
        estimate_remaining_run_days(GrowthPhase.LATE_FLOWER, GeneticsType.PHOTOPERIOD, phase_day=1)
        == 21
    )
    assert (
        estimate_remaining_run_days(GrowthPhase.LATE_FLOWER, GeneticsType.PHOTOPERIOD, phase_day=5)
        == 17
    )
    assert (
        estimate_remaining_run_days(GrowthPhase.LATE_FLOWER, GeneticsType.PHOTOPERIOD, phase_day=14)
        == 14
    )
    assert (
        estimate_remaining_run_days(GrowthPhase.DRYING, GeneticsType.PHOTOPERIOD, phase_day=4) == 11
    )
    assert (
        estimate_remaining_run_days(GrowthPhase.DRYING, GeneticsType.PHOTOPERIOD, phase_day=14) == 1
    )
    assert (
        estimate_remaining_run_days(GrowthPhase.CURING, GeneticsType.PHOTOPERIOD, phase_day=10) == 0
    )

    # Under 24 h warmup in active cultivation -> None (avoids noisy early extrapolation)
    assert (
        project_run_electricity_cost(
            current_energy_kwh=1.5,
            elapsed_hours=12.0,
            price_per_kwh=0.35,
            phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
        )
        is None
    )

    # After 10 days (240 h) at 2.0 kWh/day in EARLY_FLOWER (42 remaining days: 21d early_flower,
    # 7d late_flower @ 95%, 14d drying @ 0% lights) @ 0.30/kWh: phase-aware light-index scaling
    # accounts for late-flower taper & lights-off drying (strictly below flat 104.0 kWh).
    proj = project_run_electricity_cost(
        current_energy_kwh=20.0,
        elapsed_hours=240.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    assert proj is not None
    assert proj.assumed_remaining_days == 42
    assert proj.avg_daily_kwh == 2.0
    assert proj.avg_daily_cost == 0.6
    assert proj.forecast_method == "light_index"
    assert 75.0 < proj.projected_total_kwh < 92.0
    assert proj.projected_total_cost == round(proj.projected_total_kwh * 0.30, 2)
    assert (
        proj.projected_total_cost_low <= proj.projected_total_cost <= proj.projected_total_cost_high
    )
    assert [seg.phase for seg in proj.phase_breakdown] == [
        "early_flower",
        "late_flower",
        "drying",
    ]

    # Autoflower uses shorter remaining days (33 vs 42 in EARLY_FLOWER)
    proj_auto = project_run_electricity_cost(
        current_energy_kwh=20.0,
        elapsed_hours=240.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
    )
    assert proj_auto is not None
    assert proj_auto.assumed_remaining_days == 33
    assert proj_auto.projected_total_cost < proj.projected_total_cost

    # CURING always has 0 remaining days and returns actual accrued cost immediately
    proj_curing = project_run_electricity_cost(
        current_energy_kwh=120.0,
        elapsed_hours=0.5,
        price_per_kwh=0.32,
        phase=GrowthPhase.CURING,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    assert proj_curing is not None
    assert proj_curing.assumed_remaining_days == 0
    assert proj_curing.projected_total_cost == 38.4
    assert proj_curing.avg_daily_kwh == 0.0


def test_non_finite_guards_and_immutable_fault_policy_table() -> None:
    """Reject non-finite RangeBand/DLI/cost inputs and keep policy tables read-only."""
    import math
    from types import MappingProxyType

    from custom_components.kraut_control.engine import project_run_electricity_cost
    from custom_components.kraut_control.engine.power_faults import _ACTUATOR_POWER_FAULT_POLICIES

    with pytest.raises(ValueError, match="finite"):
        RangeBand(math.nan, 25.0)
    with pytest.raises(ValueError, match="finite"):
        RangeBand(20.0, math.inf)

    assert ppfd_from_dli(math.nan, 18.0) == 0.0
    assert ppfd_from_dli(35.0, math.inf) == 0.0
    assert (
        project_run_electricity_cost(
            current_energy_kwh=math.nan,
            elapsed_hours=48.0,
            price_per_kwh=0.30,
            phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
        )
        is None
    )
    assert (
        project_run_electricity_cost(
            current_energy_kwh=10.0,
            elapsed_hours=48.0,
            price_per_kwh=math.inf,
            phase=GrowthPhase.CURING,
            genetics=GeneticsType.PHOTOPERIOD,
        )
        is None
    )
    assert isinstance(_ACTUATOR_POWER_FAULT_POLICIES, MappingProxyType)


def test_profile_tables_immutability_and_edge_case_sanitization() -> None:
    """Verify read-only exhaustive tables and safe fallbacks for non-finite/custom profile inputs."""
    import math
    from types import MappingProxyType

    from custom_components.kraut_control.engine import ManualTargetMode, resolve_manual_targets
    from custom_components.kraut_control.engine.profiles import (
        PHASE_PROFILES,
        PLAN_PHASES,
        SUBSTRATE_PROFILES,
    )

    # Built-in tables must be read-only and cover every enum member.
    assert isinstance(PHASE_PROFILES, MappingProxyType)
    assert isinstance(SUBSTRATE_PROFILES, MappingProxyType)
    assert set(PHASE_PROFILES) == set(GrowthPhase)
    assert set(SUBSTRATE_PROFILES) == set(SubstrateType)
    assert set(PLAN_PHASES) == set(GrowthPhase) - {GrowthPhase.CURING}

    # Non-finite overrides, offsets, and AKF caps must never crash, blank lights, or bypass AKF.
    safe_auto = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=math.nan,
        hours_on_override=math.inf,
        carbon_filter_installed=True,
        akf_max_rh_pct=math.nan,
        day_temp_offset_c=math.nan,
        night_temp_offset_c=math.inf,
        vpd_offset_kpa=math.nan,
    )
    assert safe_auto.hours_on == 18.0
    assert safe_auto.hours_off == 6.0
    assert safe_auto.day_temp_c == PHASE_PROFILES[GrowthPhase.SEEDLING].day_temp_c
    assert safe_auto.night_temp_c == PHASE_PROFILES[GrowthPhase.SEEDLING].night_temp_c
    assert safe_auto.target_leaf_vpd_kpa == PHASE_PROFILES[GrowthPhase.SEEDLING].target_leaf_vpd_kpa
    assert safe_auto.akf_rh_cap_active is True
    assert safe_auto.effective_max_rh_pct == 68.0
    assert safe_auto.target_rh_pct == RangeBand(65.0, 68.0)

    # Custom profile sanitization: out-of-range photoperiod, inverted RH vs ceiling, weakened
    # dew-point spread, and out-of-range light intensity are clamped/restored safely.
    bad_custom_flower = replace(
        get_phase_profile(GrowthPhase.LATE_FLOWER),
        photoperiod_hours_on=30.0,
        target_rh_pct=RangeBand(50.0, 62.0),
        hard_max_rh_pct=52.0,
        min_dew_point_spread_c=0.5,
        default_light_intensity_pct=140.0,
    )
    resolved_flower = resolve_effective_targets(
        bad_custom_flower,
        carbon_filter_installed=False,
    )
    assert resolved_flower.hours_on == 24.0
    assert resolved_flower.hours_off == 0.0
    assert resolved_flower.target_rh_pct == RangeBand(50.0, 52.0)
    assert resolved_flower.effective_max_rh_pct == 52.0
    assert resolved_flower.min_dew_point_spread_c == 3.5
    assert resolved_flower.default_light_intensity_pct == 100.0

    # Non-finite custom profile fields fall back to calibrated phase defaults.
    nan_custom_flower = replace(
        get_phase_profile(GrowthPhase.LATE_FLOWER),
        photoperiod_hours_on=math.nan,
        hard_max_rh_pct=math.nan,
        min_dew_point_spread_c=math.nan,
        default_light_intensity_pct=math.nan,
    )
    resolved_nan_flower = resolve_effective_targets(
        nan_custom_flower,
        carbon_filter_installed=False,
    )
    assert resolved_nan_flower.hours_on == 12.0
    assert resolved_nan_flower.effective_max_rh_pct == 52.0
    assert resolved_nan_flower.min_dew_point_spread_c == 3.5
    assert resolved_nan_flower.default_light_intensity_pct == 95.0

    # Custom DRYING recipe with non-zero light intensity / DLI still forces lights & DLI off.
    custom_drying = replace(
        get_phase_profile(GrowthPhase.DRYING),
        target_dli_mol_m2_d=RangeBand(10.0, 20.0),
        default_light_intensity_pct=100.0,
    )
    resolved_drying = resolve_effective_targets(custom_drying)
    assert resolved_drying.lock_light_off is True
    assert resolved_drying.hours_on == 0.0
    assert resolved_drying.target_dli_mol_m2_d is None
    assert resolved_drying.target_ppfd_umol is None
    assert resolved_drying.default_light_intensity_pct == 0.0

    # Manual targets: minimum temp slider (12.0 °C) keeps day/night lows >= 12.0 °C without
    # night rising above day, and non-finite AKF/base ceilings never bypass the 68% AKF cap.
    base_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    cold_manual = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_VPD,
        target_temp_c=12.0,
        night_temp_drop_c=0.0,
        carbon_filter_installed=True,
        akf_max_rh_pct=math.inf,
    )
    assert cold_manual.day_temp_c == RangeBand(12.0, 13.0)
    assert cold_manual.night_temp_c == RangeBand(12.0, 13.0)
    assert cold_manual.night_temp_c.high <= cold_manual.day_temp_c.high
    assert cold_manual.akf_rh_cap_active is True
    assert cold_manual.effective_max_rh_pct == 68.0

    nan_base_manual = resolve_manual_targets(
        replace(base_flower, effective_max_rh_pct=math.nan),
        target_mode=ManualTargetMode.TEMP_ONLY,
        carbon_filter_installed=False,
    )
    assert nan_base_manual.effective_max_rh_pct == 52.0
