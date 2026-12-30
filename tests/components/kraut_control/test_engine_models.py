"""Unit tests for pure immutable domain models and helpers in ``engine.models``."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta, timezone

import pytest

from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    PriorityTier,
    RangeBand,
    advance_hysteresis_timer,
    by_role,
    command_rank,
    deduplicate_commands,
    has_active_role,
    is_standby_tick,
    is_vpd_control_active,
    lookup_actuator,
)


def test_range_band_validation_rejects_bool_non_finite_and_inverted_bounds() -> None:
    """RangeBand rejects non-finite, boolean, and inverted bounds across all entry points."""
    for bad_low, bad_high in (
        (math.nan, 25.0),
        (20.0, math.nan),
        (math.inf, 25.0),
        (20.0, math.inf),
        (-math.inf, 25.0),
        (True, 2.0),
        (0.0, True),
        (False, True),
    ):
        with pytest.raises(ValueError, match="finite"):
            RangeBand(bad_low, bad_high)

    with pytest.raises(ValueError, match="must be <="):
        RangeBand(26.0, 24.0)

    # Integer bounds remain valid real numbers.
    int_band = RangeBand(20, 24)
    assert int_band.midpoint == pytest.approx(22.0)


def test_range_band_signed_error_and_shifted_edge_cases() -> None:
    """signed_error and shifted validate inputs instead of silently swallowing NaN/Inf/bool."""
    band = RangeBand(1.2, 1.4)
    assert band.midpoint == pytest.approx(1.3)
    assert band.signed_error(1.0) == pytest.approx(-0.2)
    assert band.signed_error(1.2) == 0.0
    assert band.signed_error(1.3) == 0.0
    assert band.signed_error(1.4) == 0.0
    assert band.signed_error(1.7) == pytest.approx(0.3)

    for bad_value in (math.nan, math.inf, -math.inf, True, False):
        with pytest.raises(ValueError, match="finite"):
            band.signed_error(bad_value)

    assert band.shifted(0.5) == RangeBand(1.7, 1.9)
    assert band.shifted(-2.0, floor=0.4) == RangeBand(0.4, 0.4)
    assert band.shifted(2.0, ceiling=2.0) == RangeBand(2.0, 2.0)
    assert band.shifted(-2.0, floor=0.4, ceiling=2.0) == RangeBand(0.4, 0.4)
    assert band.shifted(0.0, floor=1.3, ceiling=1.3) == RangeBand(1.3, 1.3)

    for bad_delta in (math.nan, math.inf, -math.inf, True, False):
        with pytest.raises(ValueError, match="delta"):
            band.shifted(bad_delta, floor=0.4, ceiling=2.0)

    for bad_floor in (math.nan, math.inf, -math.inf, True, False):
        with pytest.raises(ValueError, match="floor"):
            band.shifted(0.0, floor=bad_floor, ceiling=2.0)

    for bad_ceiling in (math.nan, math.inf, -math.inf, True, False):
        with pytest.raises(ValueError, match="ceiling"):
            band.shifted(0.0, floor=0.4, ceiling=bad_ceiling)

    with pytest.raises(ValueError, match="floor"):
        band.shifted(0.0, floor=5.0, ceiling=2.0)


def test_actuator_snapshot_hold_and_timed_exclusion_helpers() -> None:
    """ActuatorStateSnapshot enforces expiry for both manual holds and timed exclusions."""
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)

    free = ActuatorStateSnapshot("fan.a", ActuatorRole.EXHAUST_FAN, True)
    assert free.is_manual_hold_active(now) is False
    assert free.is_excluded_active(now) is False
    assert free.is_held_or_excluded(now) is False

    held = ActuatorStateSnapshot(
        "fan.b", ActuatorRole.EXHAUST_FAN, True, manual_hold_until=now + timedelta(minutes=5)
    )
    assert held.is_manual_hold_active(now) is True
    assert held.is_excluded_active(now) is False
    assert held.is_held_or_excluded(now) is True

    expired_hold = ActuatorStateSnapshot(
        "fan.c", ActuatorRole.EXHAUST_FAN, True, manual_hold_until=now
    )
    assert expired_hold.is_manual_hold_active(now) is False
    assert expired_hold.is_held_or_excluded(now) is False

    indef_excl = ActuatorStateSnapshot("fan.d", ActuatorRole.EXHAUST_FAN, True, excluded=True)
    assert indef_excl.is_excluded_active(now) is True
    assert indef_excl.is_held_or_excluded(now) is True

    timed_excl_active = ActuatorStateSnapshot(
        "fan.e",
        ActuatorRole.EXHAUST_FAN,
        True,
        excluded=True,
        excluded_until=now + timedelta(minutes=10),
    )
    assert timed_excl_active.is_excluded_active(now) is True
    assert timed_excl_active.is_held_or_excluded(now) is True

    timed_excl_expired = ActuatorStateSnapshot(
        "fan.f",
        ActuatorRole.EXHAUST_FAN,
        True,
        excluded=True,
        excluded_until=now,
    )
    assert timed_excl_expired.is_excluded_active(now) is False
    assert timed_excl_expired.is_held_or_excluded(now) is False

    stale_until_only = ActuatorStateSnapshot(
        "fan.g",
        ActuatorRole.EXHAUST_FAN,
        True,
        excluded=False,
        excluded_until=now + timedelta(minutes=10),
    )
    assert stale_until_only.is_excluded_active(now) is False
    assert stale_until_only.is_held_or_excluded(now) is False

    # Mixed naive/offset timestamps normalize safely via ensure_utc; now_utc=None fails safe.
    naive_now = datetime(2026, 6, 1, 12, 0)
    plus2 = timezone(timedelta(hours=2))
    offset_future = datetime(2026, 6, 1, 14, 5, tzinfo=plus2)  # 12:05 UTC
    offset_past = datetime(2026, 6, 1, 13, 55, tzinfo=plus2)  # 11:55 UTC
    mixed_held = ActuatorStateSnapshot(
        "fan.h",
        ActuatorRole.EXHAUST_FAN,
        True,
        manual_hold_until=offset_future,
    )
    assert mixed_held.is_held_at(naive_now) is True
    assert mixed_held.is_held_at(None) is False
    assert mixed_held.is_held_or_excluded_at(naive_now) is True
    assert mixed_held.is_held_or_excluded_at(None) is False

    mixed_excl = ActuatorStateSnapshot(
        "fan.i",
        ActuatorRole.EXHAUST_FAN,
        True,
        excluded=True,
        excluded_until=offset_past,
    )
    assert mixed_excl.is_excluded_at(naive_now) is False
    assert mixed_excl.is_excluded_at(None) is True
    assert mixed_excl.is_held_or_excluded_at(None) is True

    # Shared role-filter and actuator-lookup helpers.
    actuators = (free, timed_excl_active, timed_excl_expired)
    assert by_role(actuators, ActuatorRole.EXHAUST_FAN) == actuators
    assert by_role(actuators, ActuatorRole.HEATER) == ()
    assert has_active_role(actuators, ActuatorRole.EXHAUST_FAN, now) is True
    assert has_active_role((timed_excl_active,), ActuatorRole.EXHAUST_FAN, now) is False
    assert has_active_role((timed_excl_expired,), ActuatorRole.EXHAUST_FAN, now) is True
    assert has_active_role((timed_excl_expired,), ActuatorRole.EXHAUST_FAN, None) is False
    assert has_active_role(actuators, ActuatorRole.HEATER, now) is False

    shared_heat = ActuatorStateSnapshot("climate.combo", ActuatorRole.HEATER, True)
    shared_cool = ActuatorStateSnapshot("climate.combo", ActuatorRole.COOLER, False)
    act_by_key = {
        ("climate.combo", ActuatorRole.HEATER): shared_heat,
        ("climate.combo", ActuatorRole.COOLER): shared_cool,
    }
    act_by_id = {"climate.combo": shared_heat, "fan.a": free}
    assert (
        lookup_actuator(
            ActuatorCommand("climate.combo", ActuatorRole.COOLER, True),
            act_by_key=act_by_key,
            act_by_id=act_by_id,
        )
        is shared_cool
    )
    assert (
        lookup_actuator(
            ActuatorCommand("fan.a", ActuatorRole.EXHAUST_FAN, True),
            act_by_key=act_by_key,
            act_by_id=act_by_id,
        )
        is free
    )
    assert (
        lookup_actuator(
            ActuatorCommand("fan.missing", ActuatorRole.EXHAUST_FAN, True),
            act_by_key=act_by_key,
            act_by_id=act_by_id,
        )
        is None
    )


def test_advance_hysteresis_timer_cap_and_non_finite_guards() -> None:
    """Hysteresis timer clamps pre-existing values to cap and rejects non-finite/bool inputs."""
    # Cap applies when holding on non-positive dt and when decaying from an over-cap baseline.
    assert advance_hysteresis_timer(
        120.0, active=True, dt_seconds=0.0, threshold_seconds=60.0, cap_seconds=60.0
    ) == (60.0, True)
    assert advance_hysteresis_timer(
        120.0, active=False, dt_seconds=10.0, threshold_seconds=60.0, cap_seconds=60.0
    ) == (40.0, False)
    assert advance_hysteresis_timer(
        50.0, active=True, dt_seconds=30.0, threshold_seconds=60.0, cap_seconds=60.0
    ) == (60.0, True)
    assert advance_hysteresis_timer(
        50.0, active=True, dt_seconds=30.0, threshold_seconds=60.0, cap_seconds=-10.0
    ) == (0.0, False)
    assert advance_hysteresis_timer(
        50.0, active=True, dt_seconds=30.0, threshold_seconds=60.0, cap_seconds=math.nan
    ) == (80.0, True)

    # Non-finite thresholds never falsely trigger (including -inf).
    for bad_threshold in (math.nan, math.inf, -math.inf, True, False):
        value, reached = advance_hysteresis_timer(
            10.0, active=True, dt_seconds=5.0, threshold_seconds=bad_threshold
        )
        assert value == 15.0
        assert reached is False
        held_val, held_reached = advance_hysteresis_timer(
            10.0, active=False, dt_seconds=0.0, threshold_seconds=bad_threshold
        )
        assert held_val == 10.0
        assert held_reached is False

    # Boolean numeric arguments are treated as invalid rather than 0/1 seconds.
    assert advance_hysteresis_timer(True, active=True, dt_seconds=10.0, threshold_seconds=5.0) == (
        10.0,
        True,
    )
    assert advance_hysteresis_timer(10.0, active=True, dt_seconds=True, threshold_seconds=5.0) == (
        10.0,
        True,
    )
    assert advance_hysteresis_timer(
        10.0, active=False, dt_seconds=5.0, threshold_seconds=20.0, decay_rate=True
    ) == (10.0, False)


def test_enum_predicates_target_helpers_and_command_ranking() -> None:
    """Verify mode predicates, photoperiod split helper, and priority command ranking."""
    assert OperatingMode.AUTOPILOT.is_active_control is True
    assert OperatingMode.MANUAL.is_active_control is True
    assert OperatingMode.ADVISOR.is_active_control is False
    assert OperatingMode.STANDBY.is_active_control is False

    assert ManualTargetMode.TEMP_VPD.controls_temperature is True
    assert ManualTargetMode.TEMP_VPD.controls_vpd is True
    assert ManualTargetMode.TEMP_VPD.controls_rh is False
    assert ManualTargetMode.TEMP_RH.controls_temperature is True
    assert ManualTargetMode.TEMP_RH.controls_vpd is False
    assert ManualTargetMode.TEMP_RH.controls_rh is True
    assert ManualTargetMode.VPD_ONLY.controls_temperature is False
    assert ManualTargetMode.VPD_ONLY.controls_vpd is True
    assert ManualTargetMode.RH_ONLY.controls_rh is True
    assert ManualTargetMode.TEMP_ONLY.controls_temperature is True
    assert ManualTargetMode.TEMP_ONLY.controls_vpd is False
    assert ManualTargetMode.TEMP_ONLY.controls_rh is False

    assert is_standby_tick(OperatingMode.STANDBY, GrowthPhase.EARLY_VEG) is True
    assert is_standby_tick(OperatingMode.AUTOPILOT, GrowthPhase.CURING) is True
    assert is_standby_tick(OperatingMode.ADVISOR, GrowthPhase.CURING) is True
    assert is_standby_tick(OperatingMode.MANUAL, GrowthPhase.CURING) is False
    assert is_standby_tick(OperatingMode.AUTOPILOT, GrowthPhase.EARLY_FLOWER) is False

    vpd = RangeBand(1.0, 1.3)
    assert is_vpd_control_active(is_lights_on=True, phase=GrowthPhase.EARLY_VEG, target_vpd=vpd)
    assert not is_vpd_control_active(
        is_lights_on=False, phase=GrowthPhase.EARLY_VEG, target_vpd=vpd
    )
    assert is_vpd_control_active(is_lights_on=False, phase=GrowthPhase.DRYING, target_vpd=vpd)
    assert is_vpd_control_active(
        is_lights_on=False, phase=GrowthPhase.EARLY_VEG, target_vpd=vpd, vpd_control_24h=True
    )
    assert not is_vpd_control_active(
        is_lights_on=True, phase=GrowthPhase.EARLY_VEG, target_vpd=None
    )

    def _targets(hours_on: float, *, lock_light_off: bool = False) -> EffectivePhaseTargets:
        return EffectivePhaseTargets(
            phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            hours_on=hours_on,
            hours_off=24.0 - hours_on,
            day_temp_c=RangeBand(24.0, 26.0),
            night_temp_c=RangeBand(20.0, 22.0),
            target_rh_pct=RangeBand(55.0, 65.0),
            effective_max_rh_pct=68.0,
            akf_rh_cap_active=False,
            target_leaf_vpd_kpa=vpd,
            target_dli_mol_m2_d=None,
            target_ppfd_umol=None,
            min_dew_point_spread_c=2.0,
            lock_light_off=lock_light_off,
            dark_period_light_leak_guard=False,
            allow_circulation_humidity_boost=True,
            enforce_odor_negative_pressure=True,
        )

    assert _targets(18.0).is_split_photoperiod is True
    assert _targets(24.0).is_split_photoperiod is False
    assert _targets(0.0).is_split_photoperiod is False
    assert _targets(18.0, lock_light_off=True).is_split_photoperiod is False

    # Priority ranking: P0 cutoff beats P1 ON; active P0/P1 ON beats same-tier safety OFF (combo HVAC).
    p0_off = ActuatorCommand(
        "climate.combo",
        ActuatorRole.HEATER,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_leak_lockout",
    )
    p0_on = ActuatorCommand(
        "climate.combo",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="active_cooling",
    )
    p1_on = ActuatorCommand(
        "climate.combo",
        ActuatorRole.DEHUMIDIFIER,
        True,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="mold_guard",
    )
    p3_on = ActuatorCommand(
        "climate.combo",
        ActuatorRole.COOLER,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="active_cooling",
    )
    assert command_rank(p0_on) < command_rank(p0_off) < command_rank(p1_on) < command_rank(p3_on)
    assert deduplicate_commands((p3_on, p1_on, p0_off)) == (p0_off,)
    assert deduplicate_commands((p0_off, p0_on)) == (p0_on,)
    assert deduplicate_commands((p3_on,), existing={"climate.combo": p0_off}) == (p0_off,)
