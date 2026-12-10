"""Deterministic tests for phase/substrate profiles, genetics scaling, and engine purity."""

from __future__ import annotations

import ast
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
    SafetyEvent,
    SubstrateType,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    dli_from_ppfd,
    get_phase_profile,
    get_substrate_profile,
    ppfd_from_dli,
    resolve_effective_targets,
)


def test_engine_and_const_are_pure_and_clock_free() -> None:
    """Enforce ADR-5: engine/ and const.py must not import HA, asyncio, or wall-clock APIs."""
    engine_dir = Path(engine_pkg.__file__).resolve().parent
    files = [Path(const_mod.__file__).resolve(), *sorted(engine_dir.glob("*.py"))]

    forbidden_roots = {"homeassistant", "asyncio", "probatio", "voluptuous"}
    forbidden_calls = {("datetime", "now"), ("datetime", "utcnow"), ("time", "monotonic")}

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
    assert band.contains(1.3) is True
    assert band.contains(1.45, tolerance=0.06) is True
    assert band.signed_error(1.0) == pytest.approx(-0.2)
    assert band.signed_error(1.3) == 0.0
    assert band.signed_error(1.7) == pytest.approx(0.3)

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
    assert dli_from_ppfd(auto_flower.target_ppfd_umol.low, 20.0) == pytest.approx(40.0, abs=0.1)

    # Explicit schedule override and zero-boundary DLI/PPFD helpers
    overridden = resolve_effective_targets(
        get_phase_profile(GrowthPhase.LATE_VEG),
        hours_on_override=19.0,
        day_temp_offset_c=1.0,
        vpd_offset_kpa=0.1,
    )
    assert overridden.hours_on == 19.0
    assert overridden.day_temp_c == RangeBand(25.5, 26.5)
    assert dli_from_ppfd(0.0, 18.0) == 0.0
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

    with_dome = resolve_effective_targets(
        GrowthPhase.SEEDLING,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert with_dome.akf_rh_cap_active is False
    assert with_dome.target_rh_pct == RangeBand(65.0, 72.0)
    assert with_dome.effective_max_rh_pct == 75.0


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
    snap = TickSnapshot(
        now_utc=now,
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
