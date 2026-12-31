"""Deterministic tests for phase/substrate profiles, genetics scaling, and engine purity."""

from __future__ import annotations

import ast
import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any

import pytest

import custom_components.kraut_control.const as const_mod
import custom_components.kraut_control.engine as engine_pkg
from custom_components.kraut_control.const import (
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    FLOWER_MIN_DEW_POINT_SPREAD_C,
    LATE_FLOWER_MIN_DEW_POINT_SPREAD_C,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
    PROPAGATION_MIN_DEW_POINT_SPREAD_C,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    EnergyForecastInputs,
    GeneticsType,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    RunType,
    SubstrateType,
    TickResult,
    ZoneEnvironment,
    ZoneKind,
    estimate_remaining_run_days,
    get_phase_profile,
    get_substrate_profile,
    normalize_run_type,
    project_run_electricity_cost,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.engine.power_faults import _ACTUATOR_POWER_FAULT_POLICIES
from custom_components.kraut_control.engine.profiles import (
    PHASE_PROFILES,
    PLAN_PHASES,
    SUBSTRATE_PROFILES,
    ppfd_from_dli,
)

from ._helpers import make_tick

_FLOWERING_PHASES = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)
_POST_HARVEST_PHASES = frozenset({GrowthPhase.DRYING, GrowthPhase.CURING})


def test_engine_and_const_are_pure_and_clock_free() -> None:
    """Enforce ADR-5: engine/ and const.py must not import HA, asyncio, or wall-clock APIs."""
    assert engine_pkg.__file__ is not None
    assert const_mod.__file__ is not None
    engine_dir = Path(engine_pkg.__file__).resolve().parent
    files = [Path(const_mod.__file__).resolve(), *sorted(engine_dir.glob("*.py"))]
    assert len(files) > 5, "Expected const.py and engine modules to be discovered"

    forbidden_roots = {"homeassistant", "asyncio", "probatio", "voluptuous"}
    forbidden_time_imports = {
        "monotonic",
        "monotonic_ns",
        "time",
        "time_ns",
        "perf_counter",
        "perf_counter_ns",
    }
    forbidden_calls = {
        ("datetime", "now"),
        ("datetime", "utcnow"),
        ("datetime", "today"),
        ("date", "today"),
        ("time", "monotonic"),
        ("time", "monotonic_ns"),
        ("time", "time"),
        ("time", "time_ns"),
        ("time", "perf_counter"),
        ("time", "perf_counter_ns"),
    }

    for path in files:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in forbidden_roots, f"{path}: {alias.name}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in forbidden_roots, f"{path}: {node.module}"
                if node.module == "time":
                    for alias in node.names:
                        assert alias.name not in forbidden_time_imports, (
                            f"{path} imports forbidden clock function time.{alias.name}"
                        )
            elif (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name)
            ):
                pair = (node.func.value.id, node.func.attr)
                assert pair not in forbidden_calls, f"{path} calls forbidden clock API {pair}"


def test_range_band_invariants_and_priority_hierarchy() -> None:
    """Validate RangeBand geometry helpers, actuator hold checks, and 5-tier priority ordering."""
    with pytest.raises(ValueError, match="must be <="):
        RangeBand(26.0, 24.0)

    band = RangeBand(1.2, 1.4)
    assert band.midpoint == pytest.approx(1.3)
    assert band.signed_error(1.0) == pytest.approx(-0.2)
    assert band.signed_error(1.3) == 0.0
    assert band.signed_error(1.7) == pytest.approx(0.3)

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


def test_all_phase_and_substrate_preset_invariants() -> None:
    """Verify exhaustive read-only tables, lifecycle ordering, and agronomic preset invariants."""
    assert isinstance(PHASE_PROFILES, MappingProxyType)
    assert isinstance(SUBSTRATE_PROFILES, MappingProxyType)
    assert set(PHASE_PROFILES) == set(GrowthPhase)
    assert set(SUBSTRATE_PROFILES) == set(SubstrateType)
    assert PLAN_PHASES == (
        GrowthPhase.PROPAGATION,
        GrowthPhase.SEEDLING,
        GrowthPhase.EARLY_VEG,
        GrowthPhase.LATE_VEG,
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
        GrowthPhase.DRYING,
    )

    mutable_phases: Any = PHASE_PROFILES
    mutable_substrates: Any = SUBSTRATE_PROFILES
    with pytest.raises(TypeError):
        mutable_phases[GrowthPhase.SEEDLING] = PHASE_PROFILES[GrowthPhase.SEEDLING]
    with pytest.raises(TypeError):
        mutable_substrates[SubstrateType.STANDARD_SOIL] = SUBSTRATE_PROFILES[
            SubstrateType.STANDARD_SOIL
        ]

    for phase, profile in PHASE_PROFILES.items():
        assert profile.phase is phase
        assert get_phase_profile(phase) is profile
        assert 0.0 <= profile.photoperiod_hours_on <= 24.0
        assert MIN_VALID_TEMP_C <= profile.day_temp_c.low <= profile.day_temp_c.high
        assert profile.day_temp_c.high <= MAX_VALID_TEMP_C
        assert MIN_VALID_TEMP_C <= profile.night_temp_c.low <= profile.night_temp_c.high
        assert profile.night_temp_c.high <= MAX_VALID_TEMP_C
        # No built-in preset should schedule night warmer than day.
        assert profile.night_temp_c.low <= profile.day_temp_c.low
        assert profile.night_temp_c.high <= profile.day_temp_c.high
        assert MIN_VALID_RH_PCT <= profile.target_rh_pct.low <= profile.target_rh_pct.high
        assert profile.target_rh_pct.high <= profile.hard_max_rh_pct <= MAX_VALID_RH_PCT

        if phase in _POST_HARVEST_PHASES:
            assert profile.lock_light_off is True
            assert profile.photoperiod_hours_on == 0.0
            assert profile.target_dli_mol_m2_d is None
            assert profile.default_light_intensity_pct == 0.0
            assert profile.allow_circulation_humidity_boost is False
            assert profile.dark_period_light_leak_guard is False
            assert profile.min_dew_point_spread_c == FLOWER_MIN_DEW_POINT_SPREAD_C
        elif phase in _FLOWERING_PHASES:
            assert profile.lock_light_off is False
            assert profile.photoperiod_hours_on == 12.0
            assert profile.dark_period_light_leak_guard is True
            assert profile.target_dli_mol_m2_d is not None
            assert profile.target_leaf_vpd_kpa is not None
            assert 0.0 < profile.default_light_intensity_pct <= 100.0
            expected_spread = (
                LATE_FLOWER_MIN_DEW_POINT_SPREAD_C
                if phase is GrowthPhase.LATE_FLOWER
                else FLOWER_MIN_DEW_POINT_SPREAD_C
            )
            assert profile.min_dew_point_spread_c == expected_spread
        else:
            assert profile.lock_light_off is False
            assert profile.photoperiod_hours_on == 18.0
            assert profile.dark_period_light_leak_guard is False
            assert profile.target_dli_mol_m2_d is not None
            assert profile.target_leaf_vpd_kpa is not None
            assert 0.0 < profile.default_light_intensity_pct <= 100.0
            expected_veg_spread = (
                PROPAGATION_MIN_DEW_POINT_SPREAD_C
                if phase is GrowthPhase.PROPAGATION
                else DEFAULT_MIN_DEW_POINT_SPREAD_C
            )
            assert profile.min_dew_point_spread_c == expected_veg_spread

    # Active cultivation phases progressively tighten mold ceilings and raise VPD through flower.
    active_phases = (
        GrowthPhase.PROPAGATION,
        GrowthPhase.SEEDLING,
        GrowthPhase.EARLY_VEG,
        GrowthPhase.LATE_VEG,
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    )
    rh_ceilings = [PHASE_PROFILES[p].hard_max_rh_pct for p in active_phases]
    assert rh_ceilings == sorted(rh_ceilings, reverse=True)
    assert PHASE_PROFILES[GrowthPhase.LATE_FLOWER].hard_max_rh_pct == 52.0

    vpd_midpoints = [
        PHASE_PROFILES[p].target_leaf_vpd_kpa.midpoint
        for p in active_phases
        if PHASE_PROFILES[p].target_leaf_vpd_kpa is not None
    ]
    assert len(vpd_midpoints) == len(active_phases)
    assert vpd_midpoints == sorted(vpd_midpoints)

    for substrate, sub_profile in SUBSTRATE_PROFILES.items():
        assert sub_profile.substrate is substrate
        assert get_substrate_profile(substrate) is sub_profile
        assert 0.0 < sub_profile.veg_vwc_pct.low <= sub_profile.veg_vwc_pct.high <= 100.0
        assert 0.0 < sub_profile.flower_vwc_pct.low <= sub_profile.flower_vwc_pct.high <= 100.0
        assert sub_profile.pulse_seconds > 0
        assert sub_profile.soak_minutes > 0
        assert sub_profile.post_lights_on_delay_minutes >= 0
        assert sub_profile.pre_lights_off_cutoff_minutes > 0
        assert sub_profile.min_delta_vwc_pct > 0.0
        assert sub_profile.max_unresponsive_pulses >= 1


@pytest.mark.parametrize("phase", list(GrowthPhase))
@pytest.mark.parametrize("genetics", list(GeneticsType))
def test_all_phases_resolve_cleanly_for_photoperiod_and_autoflower(
    phase: GrowthPhase, genetics: GeneticsType
) -> None:
    """Every phase/genetics combination resolves with valid light, leak-guard, and RH bounds."""
    resolved = resolve_effective_targets(phase, genetics=genetics)

    assert resolved.phase is phase
    assert resolved.genetics is genetics
    assert resolved.hours_on + resolved.hours_off == pytest.approx(24.0)
    assert resolved.night_temp_c.low <= resolved.day_temp_c.low
    assert resolved.night_temp_c.high <= resolved.day_temp_c.high
    assert resolved.target_rh_pct.high <= resolved.effective_max_rh_pct <= 68.0
    assert resolved.is_manual_targets is False

    if phase in _POST_HARVEST_PHASES:
        assert resolved.lock_light_off is True
        assert resolved.hours_on == 0.0
        assert resolved.hours_off == 24.0
        assert resolved.dark_period_light_leak_guard is False
        assert resolved.target_dli_mol_m2_d is None
        assert resolved.target_ppfd_umol is None
        assert resolved.default_light_intensity_pct == 0.0
    else:
        assert resolved.lock_light_off is False
        assert resolved.hours_on == (
            18.0
            if genetics is GeneticsType.AUTOFLOWER
            else PHASE_PROFILES[phase].photoperiod_hours_on
        )
        expected_leak_guard = phase in _FLOWERING_PHASES and genetics is GeneticsType.PHOTOPERIOD
        assert resolved.dark_period_light_leak_guard is expected_leak_guard
        assert resolved.target_dli_mol_m2_d is not None
        assert resolved.target_ppfd_umol == RangeBand(
            low=ppfd_from_dli(resolved.target_dli_mol_m2_d.low, resolved.hours_on),
            high=ppfd_from_dli(resolved.target_dli_mol_m2_d.high, resolved.hours_on),
        )


@pytest.mark.parametrize(
    ("dli", "hours_on", "expected"),
    [
        (36.0, 10.0, 1000.0),
        (36.0, 24.0, 416.7),
        (36.0, 30.0, 416.7),
        (0.0, 18.0, 0.0),
        (-10.0, 18.0, 0.0),
        (35.0, 0.0, 0.0),
        (35.0, -4.0, 0.0),
        (math.nan, 18.0, 0.0),
        (math.inf, 18.0, 0.0),
        (-math.inf, 18.0, 0.0),
        (35.0, math.nan, 0.0),
        (35.0, math.inf, 0.0),
        (35.0, -math.inf, 0.0),
    ],
)
def test_ppfd_from_dli_boundaries_and_clamping(
    dli: float, hours_on: float, expected: float
) -> None:
    """Validate exact DLI-to-PPFD conversion, 24 h clamping, and non-positive/non-finite guards."""
    assert ppfd_from_dli(dli, hours_on) == expected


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
    assert auto_flower.target_ppfd_umol == RangeBand(
        low=ppfd_from_dli(40.0, 20.0),
        high=ppfd_from_dli(50.0, 20.0),
    )

    # Explicit schedule override and offsets shift hours, day temp, and VPD consistently.
    overridden = resolve_effective_targets(
        get_phase_profile(GrowthPhase.LATE_VEG),
        hours_on_override=19.0,
        day_temp_offset_c=1.0,
        vpd_offset_kpa=0.1,
    )
    assert overridden.hours_on == 19.0
    assert overridden.hours_off == 5.0
    assert overridden.day_temp_c == RangeBand(25.5, 26.5)
    assert overridden.target_leaf_vpd_kpa == RangeBand(1.0, 1.3)
    assert ppfd_from_dli(35.0, 0.0) == 0.0


def test_resolve_effective_targets_overrides_clamping_and_leak_guard_precedence() -> None:
    """Verify schedule overrides, autoflower clamping, leak-guard rules, and extreme offsets."""
    # Photoperiod flowering with finite hours_on_override retains the dark-period light-leak guard.
    photo_override = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        hours_on_override=11.0,
    )
    assert photo_override.hours_on == 11.0
    assert photo_override.hours_off == 13.0
    assert photo_override.dark_period_light_leak_guard is True

    # Autoflower entering flower skips leak guard even when given an explicit 12 h override.
    auto_override = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        hours_on_override=12.0,
    )
    assert auto_override.hours_on == 12.0
    assert auto_override.dark_period_light_leak_guard is False

    # Zero-hour override suppresses PPFD target cleanly without division-by-zero.
    zero_light = resolve_effective_targets(GrowthPhase.LATE_VEG, hours_on_override=0.0)
    assert zero_light.hours_on == 0.0
    assert zero_light.hours_off == 24.0
    assert zero_light.target_dli_mol_m2_d == RangeBand(30.0, 40.0)
    assert zero_light.target_ppfd_umol is None

    # Out-of-range overrides and autoflower hours clamp cleanly ([0, 24] vs [1, 24]).
    assert resolve_effective_targets(GrowthPhase.LATE_VEG, hours_on_override=-5.0).hours_on == 0.0
    assert resolve_effective_targets(GrowthPhase.LATE_VEG, hours_on_override=30.0).hours_on == 24.0
    auto_low = resolve_effective_targets(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=0.0,
    )
    assert auto_low.hours_on == 1.0
    assert auto_low.hours_off == 23.0
    auto_high = resolve_effective_targets(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=30.0,
    )
    assert auto_high.hours_on == 24.0
    assert auto_high.hours_off == 0.0

    # Extreme offsets clamp to physical temperature and VPD limits; stricter dew spread is kept.
    clamped_low = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        day_temp_offset_c=-200.0,
        night_temp_offset_c=-200.0,
        vpd_offset_kpa=-10.0,
    )
    assert clamped_low.day_temp_c == RangeBand(MIN_VALID_TEMP_C, MIN_VALID_TEMP_C)
    assert clamped_low.night_temp_c == RangeBand(MIN_VALID_TEMP_C, MIN_VALID_TEMP_C)
    assert clamped_low.target_leaf_vpd_kpa == RangeBand(0.1, 0.1)

    clamped_high = resolve_effective_targets(
        replace(
            get_phase_profile(GrowthPhase.LATE_FLOWER),
            min_dew_point_spread_c=5.0,
            default_light_intensity_pct=-15.0,
        ),
        day_temp_offset_c=200.0,
        night_temp_offset_c=200.0,
        vpd_offset_kpa=10.0,
    )
    assert clamped_high.day_temp_c == RangeBand(MAX_VALID_TEMP_C, MAX_VALID_TEMP_C)
    assert clamped_high.night_temp_c == RangeBand(MAX_VALID_TEMP_C, MAX_VALID_TEMP_C)
    assert clamped_high.target_leaf_vpd_kpa == RangeBand(3.0, 3.0)
    assert clamped_high.min_dew_point_spread_c == 5.0
    assert clamped_high.default_light_intensity_pct == 0.0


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

    # Without an AKF, Seedling keeps its full 75% ceiling and 65-72% RH target band.
    no_akf = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=False,
    )
    assert no_akf.akf_rh_cap_active is False
    assert no_akf.effective_max_rh_pct == 75.0
    assert no_akf.target_rh_pct == RangeBand(65.0, 72.0)

    # Low custom AKF limit (including sub-1% edge bound) clamps cleanly without ValueError.
    strict_akf = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        akf_max_rh_pct=62.0,
    )
    assert strict_akf.akf_rh_cap_active is True
    assert strict_akf.target_rh_pct == RangeBand(57.0, 60.0)
    zero_akf = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        akf_max_rh_pct=0.2,
    )
    assert zero_akf.akf_rh_cap_active is True
    assert zero_akf.target_rh_pct == RangeBand(1.0, 1.0)
    assert zero_akf.effective_max_rh_pct == 1.0

    # Exact equality boundary (EARLY_VEG 68% == default AKF 68%) does not report cap active,
    # while a 67.9% AKF cap engages immediately.
    veg_at_boundary = resolve_effective_targets(
        GrowthPhase.EARLY_VEG,
        carbon_filter_installed=True,
        akf_max_rh_pct=68.0,
    )
    assert veg_at_boundary.akf_rh_cap_active is False
    assert veg_at_boundary.effective_max_rh_pct == 68.0

    veg_just_capped = resolve_effective_targets(
        GrowthPhase.EARLY_VEG,
        carbon_filter_installed=True,
        akf_max_rh_pct=67.9,
    )
    assert veg_just_capped.akf_rh_cap_active is True
    assert veg_just_capped.effective_max_rh_pct == 67.9

    # Tighter Late Flower mold ceiling (52%) is never raised by a 68% AKF cap,
    # while a stricter 45% AKF cap lowers both ceiling and RH target band.
    late_flower_default_akf = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        carbon_filter_installed=True,
        akf_max_rh_pct=68.0,
    )
    assert late_flower_default_akf.akf_rh_cap_active is False
    assert late_flower_default_akf.effective_max_rh_pct == 52.0
    assert late_flower_default_akf.target_rh_pct == RangeBand(42.0, 48.0)

    late_flower_strict_akf = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        carbon_filter_installed=True,
        akf_max_rh_pct=45.0,
    )
    assert late_flower_strict_akf.akf_rh_cap_active is True
    assert late_flower_strict_akf.effective_max_rh_pct == 45.0
    assert late_flower_strict_akf.target_rh_pct == RangeBand(42.0, 45.0)

    # Custom ceilings above 100% clamp to MAX_VALID_RH_PCT.
    clamped_rh_ceiling = resolve_effective_targets(
        replace(get_phase_profile(GrowthPhase.SEEDLING), hard_max_rh_pct=150.0),
        carbon_filter_installed=False,
    )
    assert clamped_rh_ceiling.effective_max_rh_pct == MAX_VALID_RH_PCT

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
    """Drying/Curing lock lights off even with overrides or Autoflowers; substrates stay distinct."""
    drying = resolve_effective_targets(
        GrowthPhase.DRYING,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
        hours_on_override=18.0,
    )
    assert drying.lock_light_off is True
    assert drying.hours_on == 0.0
    assert drying.hours_off == 24.0
    assert drying.dark_period_light_leak_guard is False
    assert drying.target_dli_mol_m2_d is None
    assert drying.target_ppfd_umol is None
    assert drying.default_light_intensity_pct == 0.0
    assert drying.allow_circulation_humidity_boost is False
    assert drying.enforce_odor_negative_pressure is True

    curing = resolve_effective_targets(
        GrowthPhase.CURING,
        hours_on_override=16.0,
        vpd_offset_kpa=0.25,
    )
    assert curing.lock_light_off is True
    assert curing.hours_on == 0.0
    assert curing.hours_off == 24.0
    assert curing.target_leaf_vpd_kpa is None
    assert curing.enforce_odor_negative_pressure is False

    # A custom recipe with lock_light_off=True overrides even dark_period_light_leak_guard=True.
    custom_locked = resolve_effective_targets(
        replace(
            get_phase_profile(GrowthPhase.EARLY_FLOWER),
            lock_light_off=True,
            dark_period_light_leak_guard=True,
        ),
        hours_on_override=12.0,
    )
    assert custom_locked.lock_light_off is True
    assert custom_locked.hours_on == 0.0
    assert custom_locked.dark_period_light_leak_guard is False
    assert custom_locked.target_dli_mol_m2_d is None
    assert custom_locked.target_ppfd_umol is None
    assert custom_locked.default_light_intensity_pct == 0.0

    standard_soil = get_substrate_profile(SubstrateType.STANDARD_SOIL)
    living_soil = get_substrate_profile(SubstrateType.LIVING_SOIL)
    coco = get_substrate_profile(SubstrateType.COCO_ROCKWOOL)
    assert living_soil.flower_vwc_pct.low > coco.flower_vwc_pct.low
    assert living_soil.flower_vwc_pct.low > standard_soil.flower_vwc_pct.low
    assert coco.pre_lights_off_cutoff_minutes > living_soil.pre_lights_off_cutoff_minutes
    assert living_soil.pre_lights_off_cutoff_minutes > standard_soil.pre_lights_off_cutoff_minutes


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
            EnergyForecastInputs(
                current_energy_kwh=1.5,
                elapsed_hours=12.0,
                price_per_kwh=0.35,
                phase=GrowthPhase.EARLY_VEG,
                genetics=GeneticsType.PHOTOPERIOD,
            )
        )
        is None
    )

    # After 10 days (240 h) at 2.0 kWh/day in EARLY_FLOWER (42 remaining days: 21d early_flower,
    # 7d late_flower @ 95%, 14d drying @ 0% lights) @ 0.30/kWh: phase-aware light-index scaling
    # accounts for late-flower taper & lights-off drying (strictly below flat 104.0 kWh).
    proj = project_run_electricity_cost(
        EnergyForecastInputs(
            current_energy_kwh=20.0,
            elapsed_hours=240.0,
            price_per_kwh=0.30,
            phase=GrowthPhase.EARLY_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
        )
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
        EnergyForecastInputs(
            current_energy_kwh=20.0,
            elapsed_hours=240.0,
            price_per_kwh=0.30,
            phase=GrowthPhase.EARLY_FLOWER,
            genetics=GeneticsType.AUTOFLOWER,
        )
    )
    assert proj_auto is not None
    assert proj_auto.assumed_remaining_days == 33
    assert proj_auto.projected_total_cost < proj.projected_total_cost

    # CURING always has 0 remaining days and returns actual accrued cost immediately
    proj_curing = project_run_electricity_cost(
        EnergyForecastInputs(
            current_energy_kwh=120.0,
            elapsed_hours=0.5,
            price_per_kwh=0.32,
            phase=GrowthPhase.CURING,
            genetics=GeneticsType.PHOTOPERIOD,
        )
    )
    assert proj_curing is not None
    assert proj_curing.assumed_remaining_days == 0
    assert proj_curing.projected_total_cost == 38.4
    assert proj_curing.avg_daily_kwh == 0.0


def test_non_finite_guards_and_immutable_fault_policy_table() -> None:
    """Reject non-finite RangeBand/DLI/cost inputs and keep policy tables read-only."""
    with pytest.raises(ValueError, match="finite"):
        RangeBand(math.nan, 25.0)
    with pytest.raises(ValueError, match="finite"):
        RangeBand(20.0, math.inf)

    assert ppfd_from_dli(math.nan, 18.0) == 0.0
    assert ppfd_from_dli(35.0, math.inf) == 0.0
    assert (
        project_run_electricity_cost(
            EnergyForecastInputs(
                current_energy_kwh=math.nan,
                elapsed_hours=48.0,
                price_per_kwh=0.30,
                phase=GrowthPhase.EARLY_VEG,
                genetics=GeneticsType.PHOTOPERIOD,
            )
        )
        is None
    )
    assert (
        project_run_electricity_cost(
            EnergyForecastInputs(
                current_energy_kwh=10.0,
                elapsed_hours=48.0,
                price_per_kwh=math.inf,
                phase=GrowthPhase.CURING,
                genetics=GeneticsType.PHOTOPERIOD,
            )
        )
        is None
    )
    assert isinstance(_ACTUATOR_POWER_FAULT_POLICIES, MappingProxyType)


def test_profile_tables_immutability_and_edge_case_sanitization() -> None:
    """Verify safe fallbacks for non-finite overrides and malformed custom profile inputs."""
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
    assert safe_auto.target_leaf_vpd_kpa == RangeBand(0.4, 0.85)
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


def test_resolve_manual_targets_all_modes_and_akf_ceilings() -> None:
    """Cover every ManualTargetMode axis combination, RH headroom, VPD clamping, and AKF caps."""
    base_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER, carbon_filter_installed=True)

    # TEMP_RH: low RH keeps Late Flower's 52% mold ceiling; high RH adds 4% headroom up to AKF.
    low_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_temp_c=23.0,
        night_temp_drop_c=3.0,
        target_rh_pct=45.0,
        carbon_filter_installed=True,
    )
    assert low_rh.is_manual_targets is True
    assert low_rh.manual_target_mode is ManualTargetMode.TEMP_RH
    assert low_rh.control_temperature is True
    assert low_rh.control_rh is True
    assert low_rh.vpd_control_24h is False
    assert low_rh.day_temp_c == RangeBand(22.5, 23.5)
    assert low_rh.night_temp_c == RangeBand(19.5, 20.5)
    assert low_rh.target_rh_pct == RangeBand(43.0, 47.0)
    assert low_rh.effective_max_rh_pct == 52.0
    assert low_rh.akf_rh_cap_active is False
    assert low_rh.target_leaf_vpd_kpa is None

    # TEMP_RH with higher target gets >=4% headroom when still below AKF, and clamps when above AKF.
    mid_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_rh_pct=60.0,
        carbon_filter_installed=True,
    )
    assert mid_rh.target_rh_pct == RangeBand(58.0, 62.0)
    assert mid_rh.effective_max_rh_pct == 66.0
    assert mid_rh.akf_rh_cap_active is False

    capped_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_rh_pct=70.0,
        carbon_filter_installed=True,
    )
    assert capped_rh.akf_rh_cap_active is True
    assert capped_rh.effective_max_rh_pct == 68.0
    assert capped_rh.target_rh_pct == RangeBand(63.0, 66.0)

    uncapped_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_rh_pct=95.0,
        carbon_filter_installed=False,
    )
    assert uncapped_rh.akf_rh_cap_active is False
    assert uncapped_rh.target_rh_pct == RangeBand(78.0, 82.0)
    assert uncapped_rh.effective_max_rh_pct == 86.0

    # RH_ONLY preserves base day/night temps even when different temp/drop kwargs are supplied.
    rh_only = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.RH_ONLY,
        target_temp_c=30.0,
        night_temp_drop_c=6.0,
        target_rh_pct=10.0,
        carbon_filter_installed=True,
    )
    assert rh_only.control_temperature is False
    assert rh_only.control_rh is True
    assert rh_only.vpd_control_24h is False
    assert rh_only.day_temp_c == base_flower.day_temp_c
    assert rh_only.night_temp_c == base_flower.night_temp_c
    assert rh_only.target_rh_pct == RangeBand(23.0, 27.0)
    assert rh_only.effective_max_rh_pct == 52.0
    assert rh_only.target_leaf_vpd_kpa is None

    # VPD_ONLY preserves base day/night temps, clamps VPD into [0.3, 2.2] midpoint range,
    # and respects AKF vs no-AKF ceilings without clamping base_targets.target_rh_pct.
    vpd_only_akf = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_temp_c=30.0,
        target_vpd_kpa=0.0,
        carbon_filter_installed=True,
    )
    assert vpd_only_akf.control_temperature is False
    assert vpd_only_akf.control_rh is False
    assert vpd_only_akf.vpd_control_24h is True
    assert vpd_only_akf.day_temp_c == base_flower.day_temp_c
    assert vpd_only_akf.night_temp_c == base_flower.night_temp_c
    assert vpd_only_akf.target_leaf_vpd_kpa == RangeBand(0.2, 0.4)
    assert vpd_only_akf.effective_max_rh_pct == 68.0
    assert vpd_only_akf.akf_rh_cap_active is True
    assert vpd_only_akf.target_rh_pct == base_flower.target_rh_pct

    vpd_only_no_akf = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.VPD_ONLY,
        target_vpd_kpa=5.0,
        carbon_filter_installed=False,
    )
    assert vpd_only_no_akf.target_leaf_vpd_kpa == RangeBand(2.1, 2.3)
    assert vpd_only_no_akf.effective_max_rh_pct == 75.0
    assert vpd_only_no_akf.akf_rh_cap_active is False

    # Non-finite manual RH and VPD values fall back to calibrated manual defaults.
    nan_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.RH_ONLY,
        target_rh_pct=math.nan,
        carbon_filter_installed=True,
    )
    assert nan_rh.target_rh_pct == RangeBand(53.0, 57.0)
    assert nan_rh.effective_max_rh_pct == 61.0

    nan_vpd = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_VPD,
        target_vpd_kpa=math.nan,
        carbon_filter_installed=True,
    )
    assert nan_vpd.target_leaf_vpd_kpa == RangeBand(1.0, 1.2)

    # TEMP_ONLY preserves base mold ceiling and retains fallback_akf_cap_active from Seedling.
    seedling_akf = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        propagation_dome_used=False,
    )
    temp_only_seedling = resolve_manual_targets(
        seedling_akf,
        target_mode=ManualTargetMode.TEMP_ONLY,
        target_temp_c=24.0,
        carbon_filter_installed=True,
    )
    assert temp_only_seedling.control_temperature is True
    assert temp_only_seedling.control_rh is False
    assert temp_only_seedling.vpd_control_24h is False
    assert temp_only_seedling.target_leaf_vpd_kpa is None
    assert temp_only_seedling.effective_max_rh_pct == 68.0
    assert temp_only_seedling.akf_rh_cap_active is True

    # Seedling propagation dome relaxes AKF cap in manual RH mode, but Flower never does.
    seedling_dome_rh = resolve_manual_targets(
        seedling_akf,
        target_mode=ManualTargetMode.TEMP_RH,
        target_rh_pct=75.0,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert seedling_dome_rh.akf_rh_cap_active is False
    assert seedling_dome_rh.target_rh_pct == RangeBand(73.0, 77.0)
    assert seedling_dome_rh.effective_max_rh_pct == 81.0

    flower_stale_dome_rh = resolve_manual_targets(
        base_flower,
        target_mode=ManualTargetMode.TEMP_RH,
        target_rh_pct=75.0,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert flower_stale_dome_rh.akf_rh_cap_active is True
    assert flower_stale_dome_rh.effective_max_rh_pct == 68.0
    assert flower_stale_dome_rh.target_rh_pct == RangeBand(63.0, 66.0)


@pytest.mark.parametrize(
    ("target_temp_c", "night_temp_drop_c", "expected_day", "expected_night"),
    [
        (10.0, 0.0, RangeBand(12.0, 13.0), RangeBand(12.0, 13.0)),
        (12.2, 3.0, RangeBand(12.0, 13.0), RangeBand(12.0, 13.0)),
        (14.0, 5.0, RangeBand(13.5, 14.5), RangeBand(12.0, 13.0)),
        (25.0, 10.0, RangeBand(24.5, 25.5), RangeBand(16.5, 17.5)),
        (40.0, -3.0, RangeBand(31.5, 32.5), RangeBand(31.5, 32.5)),
        (math.nan, math.inf, RangeBand(23.5, 24.5), RangeBand(23.5, 24.5)),
        (-math.inf, math.nan, RangeBand(23.5, 24.5), RangeBand(23.5, 24.5)),
    ],
)
def test_resolve_manual_targets_night_day_non_inversion(
    target_temp_c: float,
    night_temp_drop_c: float,
    expected_day: RangeBand,
    expected_night: RangeBand,
) -> None:
    """Manual temp/drop clamping never drops below 12 °C or inverts night above day."""
    base_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    resolved = resolve_manual_targets(
        base_targets,
        target_mode=ManualTargetMode.TEMP_VPD,
        target_temp_c=target_temp_c,
        night_temp_drop_c=night_temp_drop_c,
    )
    assert resolved.day_temp_c == expected_day
    assert resolved.night_temp_c == expected_night
    assert resolved.day_temp_c.low >= 12.0
    assert resolved.night_temp_c.low >= 12.0
    assert resolved.night_temp_c.low <= resolved.day_temp_c.low
    assert resolved.night_temp_c.high <= resolved.day_temp_c.high


@pytest.mark.parametrize("mode", list(ManualTargetMode))
def test_resolve_manual_targets_preserves_light_and_safety_invariants(
    mode: ManualTargetMode,
) -> None:
    """Manual climate overlay never weakens lock_light_off, leak guard, or dew-point margins."""
    drying_base = resolve_effective_targets(GrowthPhase.DRYING)
    drying_manual = resolve_manual_targets(drying_base, target_mode=mode)
    assert drying_manual.is_manual_targets is True
    assert drying_manual.manual_target_mode is mode
    assert drying_manual.lock_light_off is True
    assert drying_manual.hours_on == 0.0
    assert drying_manual.hours_off == 24.0
    assert drying_manual.target_dli_mol_m2_d is None
    assert drying_manual.target_ppfd_umol is None
    assert drying_manual.default_light_intensity_pct == 0.0
    assert drying_manual.allow_circulation_humidity_boost is False
    assert drying_manual.enforce_odor_negative_pressure is True
    assert drying_manual.min_dew_point_spread_c == drying_base.min_dew_point_spread_c

    flower_base = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    flower_manual = resolve_manual_targets(flower_base, target_mode=mode)
    assert flower_manual.dark_period_light_leak_guard is True
    assert flower_manual.hours_on == 12.0
    assert flower_manual.hours_off == 12.0
    assert flower_manual.min_dew_point_spread_c == LATE_FLOWER_MIN_DEW_POINT_SPREAD_C


def test_propagation_profile_and_dome_carbon_filter_interaction() -> None:
    """Propagation profile relaxes carbon-filter RH ceiling only when a dome is used."""
    prof = get_phase_profile(GrowthPhase.PROPAGATION)
    assert prof.photoperiod_hours_on == 18.0
    assert prof.day_temp_c == RangeBand(24.5, 26.0)
    assert prof.night_temp_c == RangeBand(22.0, 23.5)
    assert prof.target_rh_pct == RangeBand(75.0, 85.0)
    assert prof.hard_max_rh_pct == 88.0
    assert prof.target_leaf_vpd_kpa == RangeBand(0.3, 0.6)
    assert prof.target_dli_mol_m2_d == RangeBand(6.0, 12.0)
    assert prof.min_dew_point_spread_c == PROPAGATION_MIN_DEW_POINT_SPREAD_C
    assert prof.default_light_intensity_pct == 25.0

    # With carbon filter and no dome: RH target preserves 2% headroom below 68% cap
    # and upper VPD widens so a feasible daytime operating corridor exists.
    capped = resolve_effective_targets(
        GrowthPhase.PROPAGATION,
        carbon_filter_installed=True,
        propagation_dome_used=False,
    )
    assert capped.akf_rh_cap_active is True
    assert capped.effective_max_rh_pct == 68.0
    assert capped.target_rh_pct == RangeBand(63.0, 66.0)
    assert capped.target_leaf_vpd_kpa == RangeBand(0.3, 0.9)

    # With propagation dome active: full 75-85% RH target, 0.3-0.6 kPa VPD, and 88% ceiling apply.
    with_dome = resolve_effective_targets(
        GrowthPhase.PROPAGATION,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert with_dome.akf_rh_cap_active is False
    assert with_dome.effective_max_rh_pct == 88.0
    assert with_dome.target_rh_pct == RangeBand(75.0, 85.0)
    assert with_dome.target_leaf_vpd_kpa == RangeBand(0.3, 0.6)

    # Without carbon filter: full 75-85% RH target and 88% ceiling apply even without dome.
    no_filter = resolve_effective_targets(
        GrowthPhase.PROPAGATION,
        carbon_filter_installed=False,
        propagation_dome_used=False,
    )
    assert no_filter.akf_rh_cap_active is False
    assert no_filter.effective_max_rh_pct == 88.0
    assert no_filter.target_rh_pct == RangeBand(75.0, 85.0)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (RunType.MOTHER, RunType.MOTHER),
        (RunType.STANDARD, RunType.STANDARD),
        ("mother", RunType.MOTHER),
        ("  MOTHER \t", RunType.MOTHER),
        ("standard", RunType.STANDARD),
        ("unknown", RunType.STANDARD),
        ("", RunType.STANDARD),
        (None, RunType.STANDARD),
        (123, RunType.STANDARD),
        (True, RunType.STANDARD),
    ],
)
def test_normalize_run_type(raw: object, expected: RunType) -> None:
    """Verify RunType normalization handles enums, strings, whitespace, and invalid values."""
    assert normalize_run_type(raw) is expected
