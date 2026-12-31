"""Comprehensive unit tests for ``coordinator/read_models/alerts.py``."""

from __future__ import annotations

import math
from dataclasses import FrozenInstanceError, replace
from datetime import UTC, datetime, time, timedelta, timezone
from types import SimpleNamespace
from typing import cast

import pytest
from homeassistant.config_entries import ConfigEntry, ConfigSubentry

from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DEVICE_BINDINGS,
    CONF_ZONE_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
)
from custom_components.kraut_control.coordinator.read_models import alerts as alerts_mod
from custom_components.kraut_control.coordinator.read_models.alerts import (
    LIMITING_SENSOR_UNAVAILABLE,
    STABILITY_GOOD_MIN,
    STABILITY_WARN_MIN,
    CarbonFilterWear,
    CuringBurpAlertJar,
    GrowboxAlertSnapshot,
    IrrigationLockoutAlert,
    IrrigationZoneAlertRef,
    MoldAssessment,
    OverrideSummary,
    StabilitySummary,
    _classify_akf_status,
    assess_growbox_mold,
    assess_lung_room_mold,
    classify_stability_level,
    collect_override_summary,
    compute_carbon_filter_wear,
    device_fault_active,
    evaluate_growbox_alerts,
    light_leak_codes,
    reservoir_drift_state,
    resolve_stability_summary,
    sensor_degraded_active,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LungRoomArbitrationResult,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    SubstrateType,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    compute_psychrometrics,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import (
    PsychrometricMetrics,
    SafetyEvent,
    StabilityBreakdown,
)

from ._stubs import NullOffsetTz, is_positive_zero, make_subentry

NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _make_targets(
    *,
    effective_max_rh_pct: float = 60.0,
    min_dew_point_spread_c: float = 2.0,
) -> EffectivePhaseTargets:
    base = resolve_effective_targets(GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.PHOTOPERIOD)
    return replace(
        base,
        effective_max_rh_pct=effective_max_rh_pct,
        min_dew_point_spread_c=min_dew_point_spread_c,
    )


def _make_tick_result(
    *,
    growbox_metrics: PsychrometricMetrics | None = None,
    lung_room_metrics: PsychrometricMetrics | None = None,
    stability_breakdown: StabilityBreakdown | None = None,
    counters: PersistentCounters | None = None,
    safety_events: tuple[SafetyEvent, ...] = (),
    curing_burp_container_ids: tuple[str, ...] = (),
) -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=NOW_UTC + timedelta(seconds=30),
        counters=counters if counters is not None else PersistentCounters(),
        growbox_metrics=growbox_metrics,
        lung_room_metrics=lung_room_metrics,
        stability_breakdown=stability_breakdown,
        curing_burp_container_ids=curing_burp_container_ids,
    )


def _make_coord_data(
    *,
    growbox: ZoneEnvironment | None = None,
    targets: EffectivePhaseTargets | None = None,
    config: ControllerConfig | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    curing_containers: tuple[CuringContainerSnapshot, ...] = (),
    result: TickResult | None = None,
    room_arbitration: LungRoomArbitrationResult | None = None,
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
    sensor_degraded: bool = False,
    in_startup_grace: bool = False,
    room_manual_holds: dict[str, datetime] | None = None,
    room_exclusions: object | None = None,
    device_fault_reasons: tuple[str, ...] = (),
) -> GrowboxCoordinatorData:
    snap = TickSnapshot(
        now_utc=NOW_UTC,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets if targets is not None else _make_targets(),
        growbox=(
            growbox
            if growbox is not None
            else ZoneEnvironment(
                zone=ZoneKind.GROWBOX, temperature_c=24.0, relative_humidity_pct=55.0
            )
        ),
        actuators=actuators,
        config=config if config is not None else ControllerConfig(),
        curing_containers=curing_containers,
    )
    resolved_exclusions = {} if room_exclusions is None else room_exclusions
    return GrowboxCoordinatorData(
        snapshot=snap,
        result=result if result is not None else _make_tick_result(),
        room_arbitration=room_arbitration,
        irrigation_zones={} if irrigation_zones is None else irrigation_zones,
        sensor_degraded=sensor_degraded,
        in_startup_grace=in_startup_grace,
        room_manual_holds={} if room_manual_holds is None else room_manual_holds,
        room_exclusions=resolved_exclusions,  # type: ignore[arg-type]
        device_fault_reasons=device_fault_reasons,
    )


def _make_entry_stub(data: dict[str, object]) -> ConfigEntry:
    return cast(ConfigEntry, SimpleNamespace(data=data))


def _make_irrigation_runtime(
    *,
    zone_id: str = "zone_1",
    locked_status: IrrigationZoneStatus | None = None,
    leak_sensor_unavailable: bool = False,
    ec_ms_cm: float | None = None,
    ph: float | None = None,
    water_temp_c: float | None = None,
    nutrient_drift_detected: bool = False,
) -> IrrigationZoneRuntime:
    cfg = IrrigationZoneConfig(
        zone_id=zone_id,
        name=zone_id,
        actuator_id="valve.zone_1",
        substrate=SubstrateType.STANDARD_SOIL,
        mode=IrrigationMode.INTERVAL,
    )
    telemetry = IrrigationZoneTelemetry(
        leak_sensor_unavailable=leak_sensor_unavailable,
        ec_ms_cm=ec_ms_cm,
        ph=ph,
        water_temp_c=water_temp_c,
    )
    state = IrrigationZonePersistentState(locked_status=locked_status)
    result = IrrigationZoneResult(
        zone_id=zone_id,
        status=locked_status or IrrigationZoneStatus.IDLE,
        command=ActuatorCommand(
            actuator_id="valve.zone_1",
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
        ),
        state=state,
        safety_events=(),
        target_vwc_band=RangeBand(30.0, 50.0),
        nutrient_drift_detected=nutrient_drift_detected,
    )
    return IrrigationZoneRuntime(config=cfg, telemetry=telemetry, result=result)


def _make_coord_stub(
    *,
    entry_data: dict[str, object] | None = None,
    stored_counters: PersistentCounters | None = None,
    include_stored_state: bool = True,
    lung_room_subentry: ConfigSubentry | None = None,
    irrigation_zone_subentries: tuple[ConfigSubentry, ...] = (),
    curing_container_subentries: tuple[ConfigSubentry, ...] = (),
) -> KrautControlCoordinator:
    attrs: dict[str, object] = {
        "entry": _make_entry_stub({} if entry_data is None else entry_data),
        "lung_room_subentry": lung_room_subentry,
        "irrigation_zone_subentries": irrigation_zone_subentries,
        "curing_container_subentries": curing_container_subentries,
    }
    if include_stored_state:
        attrs["stored_state"] = SimpleNamespace(
            counters=stored_counters if stored_counters is not None else PersistentCounters()
        )
    return cast(KrautControlCoordinator, SimpleNamespace(**attrs))


# ---------------------------------------------------------------------------
# Module exports and dataclass immutability
# ---------------------------------------------------------------------------


def test_module_all_exports_and_frozen_slotted_dataclasses() -> None:
    """Every symbol listed in ``__all__`` exists and read-model records are frozen/slotted."""
    for name in alerts_mod.__all__:
        assert hasattr(alerts_mod, name), f"Missing exported symbol: {name}"

    instances: tuple[object, ...] = (
        StabilitySummary(90.0, "good", 88.5, 88.52, "optimal", 92.0, False),
        MoldAssessment(55.0, 60.0, False, 5.0, 2.0),
        OverrideSummary(None, (), ()),
        CarbonFilterWear(100.0, 8000.0, 1.3, "ok"),
        IrrigationLockoutAlert("z1", "Pot 1", "locked_leak"),
        IrrigationZoneAlertRef("z1", "Pot 1"),
        CuringBurpAlertJar("j1", "Jar 1", 66.0, 65.0),
        GrowboxAlertSnapshot(),
    )
    for inst in instances:
        assert not hasattr(inst, "__dict__")
        first_field = inst.__slots__[0]  # type: ignore[attr-defined]
        with pytest.raises(FrozenInstanceError):
            setattr(inst, first_field, None)


# ---------------------------------------------------------------------------
# Stability classification & resolution
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("score", "expected"),
    [
        (100.0, "good"),
        (STABILITY_GOOD_MIN, "good"),
        (84.99, "warn"),
        (STABILITY_WARN_MIN, "warn"),
        (69.99, "poor"),
        (0.0, "poor"),
        (-10.0, "poor"),
        (float("nan"), "poor"),
        (float("inf"), "poor"),
        (float("-inf"), "poor"),
        (cast(float, True), "poor"),
        (cast(float, False), "poor"),
        (cast(float, 10**400), "poor"),
    ],
)
def test_classify_stability_level_bounds_and_non_finite(score: float, expected: str) -> None:
    """Valid thresholds map to good/warn/poor while non-finite or bool scores fail to poor."""
    assert classify_stability_level(score) == expected


def test_resolve_stability_summary_unknown_without_tick_or_breakdown() -> None:
    """Missing tick or breakdown yields unknown while still sanitizing run averages."""
    no_tick = resolve_stability_summary(None, PersistentCounters(stability_score_ema=88.456))
    assert no_tick == StabilitySummary(
        current_pct=None,
        level="unknown",
        run_avg_pct=None,
        run_avg_score=88.46,
        limiting_factor=None,
        instant_score=None,
        unavailable=True,
    )

    no_breakdown = resolve_stability_summary(
        _make_tick_result(stability_breakdown=None),
        PersistentCounters(run_stability_hours=4.0, run_stability_sum_hours=360.0),
    )
    assert no_breakdown.level == "unknown"
    assert no_breakdown.unavailable is True
    assert no_breakdown.run_avg_pct == 90.0
    assert no_breakdown.run_avg_score == 90.0
    assert no_breakdown.limiting_factor is None
    assert no_breakdown.instant_score is None


def test_resolve_stability_summary_unavailable_conditions() -> None:
    """Missing metrics, sensor_unavailable limiting factor, or sensor override hide EMA."""
    counters = PersistentCounters(
        stability_score_ema=95.0,
        run_stability_hours=10.0,
        run_stability_sum_hours=912.34,
    )
    valid_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)

    by_missing_metrics = resolve_stability_summary(
        _make_tick_result(
            growbox_metrics=None,
            stability_breakdown=StabilityBreakdown(90.0, 0.0, 0.0, 0.0, "optimal"),
        ),
        counters,
    )
    assert by_missing_metrics.current_pct is None
    assert by_missing_metrics.level == "poor"
    assert by_missing_metrics.limiting_factor == LIMITING_SENSOR_UNAVAILABLE
    assert by_missing_metrics.unavailable is True
    assert by_missing_metrics.run_avg_pct == 91.2
    assert by_missing_metrics.run_avg_score == 91.23

    by_limiting = resolve_stability_summary(
        _make_tick_result(
            growbox_metrics=valid_metrics,
            stability_breakdown=StabilityBreakdown(
                None, 0.0, 0.0, 0.0, LIMITING_SENSOR_UNAVAILABLE
            ),
        ),
        counters,
    )
    assert by_limiting.current_pct is None
    assert by_limiting.level == "poor"
    assert by_limiting.instant_score is None
    assert by_limiting.unavailable is True

    by_flag = resolve_stability_summary(
        _make_tick_result(
            growbox_metrics=valid_metrics,
            stability_breakdown=StabilityBreakdown(80.0, 5.0, 0.0, 0.0, "temp"),
        ),
        counters,
        climate_sensors_unavailable=True,
    )
    assert by_flag.current_pct is None
    assert by_flag.level == "poor"
    assert by_flag.limiting_factor == LIMITING_SENSOR_UNAVAILABLE
    assert by_flag.unavailable is True


@pytest.mark.parametrize(
    ("hours", "sum_hours"),
    [
        (0.0, 100.0),
        (-2.0, 100.0),
        (2.0, -10.0),
        (float("nan"), 100.0),
        (float("inf"), 100.0),
        (2.0, float("nan")),
        (2.0, float("inf")),
        (1e-308, 1e308),
        (cast(float, True), 80.0),
        (2.0, cast(float, True)),
    ],
)
def test_resolve_stability_summary_rejects_corrupt_or_overflow_run_average(
    hours: float,
    sum_hours: float,
) -> None:
    """Non-finite, bool, negative, or overflowing run-average accumulators fall back safely."""
    valid_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)
    res = _make_tick_result(
        growbox_metrics=valid_metrics,
        stability_breakdown=StabilityBreakdown(88.0, 2.0, 0.0, 0.0, "temp"),
    )
    counters = PersistentCounters(
        stability_score_ema=82.346,
        run_stability_hours=hours,
        run_stability_sum_hours=sum_hours,
    )
    summary = resolve_stability_summary(res, counters)
    assert summary.run_avg_pct is None
    assert summary.run_avg_score == 82.35
    assert summary.current_pct == 82.3
    assert summary.level == "warn"
    assert summary.unavailable is False


@pytest.mark.parametrize(
    "bad_ema",
    [float("nan"), float("inf"), float("-inf"), cast(float, True), cast(float, 10**400)],
)
def test_resolve_stability_summary_corrupt_ema_hides_current_and_defaults_run_score(
    bad_ema: float,
) -> None:
    """Non-finite or bool EMA never fabricates a 100% live score and defaults fallback to 100.0."""
    valid_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)
    res = _make_tick_result(
        growbox_metrics=valid_metrics,
        stability_breakdown=StabilityBreakdown(91.5, 0.0, 0.0, 0.0, "optimal"),
    )
    summary = resolve_stability_summary(res, PersistentCounters(stability_score_ema=bad_ema))
    assert summary.current_pct is None
    assert summary.level == "unknown"
    assert summary.unavailable is True
    assert summary.run_avg_pct is None
    assert summary.run_avg_score == 100.0
    assert summary.limiting_factor == "optimal"
    assert summary.instant_score == 91.5


def test_resolve_stability_summary_clamping_and_signed_zero_normalization() -> None:
    """Out-of-range scores clamp to [0, 100] and ``-0.0`` normalizes to ``+0.0``."""
    valid_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)

    high = resolve_stability_summary(
        _make_tick_result(
            growbox_metrics=valid_metrics,
            stability_breakdown=StabilityBreakdown(140.0, 0.0, 0.0, 0.0, "optimal"),
        ),
        PersistentCounters(
            stability_score_ema=125.0,
            run_stability_hours=2.0,
            run_stability_sum_hours=260.0,
        ),
    )
    assert high.current_pct == 100.0
    assert high.level == "good"
    assert high.run_avg_pct == 100.0
    assert high.run_avg_score == 100.0
    assert high.instant_score == 100.0

    neg_zero = resolve_stability_summary(
        _make_tick_result(
            growbox_metrics=valid_metrics,
            stability_breakdown=StabilityBreakdown(-0.0, 0.0, 0.0, 0.0, "mold"),
        ),
        PersistentCounters(
            stability_score_ema=-0.0,
            run_stability_hours=2.0,
            run_stability_sum_hours=0.0,
        ),
    )
    assert neg_zero.current_pct is not None and is_positive_zero(neg_zero.current_pct)
    assert neg_zero.run_avg_pct is not None and is_positive_zero(neg_zero.run_avg_pct)
    assert is_positive_zero(neg_zero.run_avg_score)
    assert neg_zero.instant_score is not None and is_positive_zero(neg_zero.instant_score)
    assert neg_zero.level == "poor"

    bad_instant = resolve_stability_summary(
        _make_tick_result(
            growbox_metrics=valid_metrics,
            stability_breakdown=StabilityBreakdown(float("nan"), 0.0, 0.0, 0.0, "temp"),
        ),
        PersistentCounters(stability_score_ema=-5.0),
    )
    assert bad_instant.current_pct == 0.0
    assert bad_instant.instant_score is None
    assert bad_instant.run_avg_score == 0.0


# ---------------------------------------------------------------------------
# Mold assessments (tent and Lung Room)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("rh", "max_rh", "cond", "expected"),
    [
        (55.0, 60.0, False, False),
        (60.0, 60.0, False, False),
        (60.1, 60.0, False, True),
        (45.0, 60.0, True, True),
        (float("nan"), 60.0, False, False),
        (float("inf"), 60.0, False, False),
        (float("-inf"), 60.0, False, False),
        (55.0, float("-inf"), False, False),
        (55.0, float("nan"), False, False),
        (cast(float, True), 0.0, False, False),
        (55.0, cast(float, False), False, False),
        (float("nan"), float("nan"), True, True),
    ],
)
def test_mold_assessment_at_risk_guards_non_finite_and_bool(
    rh: float,
    max_rh: float,
    cond: bool,
    expected: bool,
) -> None:
    """``MoldAssessment.at_risk`` ignores non-finite/bool RH bounds while honoring condensation."""
    assessment = MoldAssessment(
        rh_pct=rh,
        max_rh_pct=max_rh,
        condensation_risk=cond,
        dew_point_spread_c=4.0,
        min_dew_point_spread_c=2.0,
    )
    assert assessment.at_risk is expected


def test_assess_growbox_mold_missing_or_corrupt_base_fields() -> None:
    """Returns ``None`` when growbox metrics are absent or any required metric/threshold is bad."""
    assert (
        assess_growbox_mold(_make_coord_data(result=_make_tick_result(growbox_metrics=None)))
        is None
    )

    base_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)
    bad_metric_cases = (
        replace(base_metrics, relative_humidity_pct=float("nan")),
        replace(base_metrics, relative_humidity_pct=float("inf")),
        replace(base_metrics, relative_humidity_pct=cast(float, True)),
        replace(base_metrics, air_temp_c=float("nan")),
        replace(base_metrics, air_temp_c=cast(float, False)),
        replace(base_metrics, leaf_dew_point_spread_c=float("nan")),
        replace(base_metrics, leaf_dew_point_spread_c=float("-inf")),
    )
    for bad_metrics in bad_metric_cases:
        data = _make_coord_data(result=_make_tick_result(growbox_metrics=bad_metrics))
        assert assess_growbox_mold(data) is None

    for bad_targets in (
        _make_targets(effective_max_rh_pct=float("nan")),
        _make_targets(effective_max_rh_pct=cast(float, False)),
        _make_targets(min_dew_point_spread_c=float("inf")),
        _make_targets(min_dew_point_spread_c=cast(float, True)),
    ):
        data = _make_coord_data(
            targets=bad_targets,
            result=_make_tick_result(growbox_metrics=base_metrics),
        )
        assert assess_growbox_mold(data) is None


def test_assess_growbox_mold_canopy_and_lower_probes_with_safety_guards() -> None:
    """Combines worst-case canopy + lower probes while ignoring non-finite/bool probe values."""
    base_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)

    # Healthy canopy with no lower probes -> fast path, no risk.
    clean = assess_growbox_mold(
        _make_coord_data(
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0),
            result=_make_tick_result(growbox_metrics=base_metrics),
        )
    )
    assert clean is not None
    assert clean.rh_pct == 55.0
    assert clean.at_risk is False

    # Corrupt lower-probe values (NaN, +/-inf, bool False==0.0°C, bool True==1%) are ignored.
    for bad_probe_rh, bad_probe_t in (
        (float("nan"), float("nan")),
        (float("inf"), float("-inf")),
        (cast(float, True), cast(float, False)),
    ):
        data = _make_coord_data(
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.0,
                55.0,
                mold_relative_humidity_pct=bad_probe_rh,
                mold_temperature_c=bad_probe_t,
            ),
            result=_make_tick_result(growbox_metrics=base_metrics),
        )
        res = assess_growbox_mold(data)
        assert res == clean

    # Cooler & more humid lower probe triggers condensation risk and lowers dew-point spread.
    humid_probe = assess_growbox_mold(
        _make_coord_data(
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.0,
                55.0,
                mold_relative_humidity_pct=88.0,
                mold_temperature_c=19.0,
            ),
            result=_make_tick_result(growbox_metrics=base_metrics),
        )
    )
    assert humid_probe is not None
    assert humid_probe.rh_pct == 88.0
    assert humid_probe.condensation_risk is True
    assert humid_probe.dew_point_spread_c < base_metrics.leaf_dew_point_spread_c
    assert humid_probe.at_risk is True


def test_assess_growbox_mold_leaf_temp_fallbacks_and_magnus_pole_guard() -> None:
    """Non-finite leaf temp, leaf-delta overflow, and sub-pole probe temp never emit NaN."""
    base_metrics = compute_psychrometrics(24.0, 55.0, leaf_temp_c=22.0)

    # 1) Non-finite leaf_temp_c falls back to mold_temp during recomputation.
    nan_leaf = replace(base_metrics, leaf_temp_c=float("nan"))
    res_nan_leaf = assess_growbox_mold(
        _make_coord_data(
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, mold_relative_humidity_pct=92.0),
            result=_make_tick_result(growbox_metrics=nan_leaf),
        )
    )
    assert res_nan_leaf is not None
    assert math.isfinite(res_nan_leaf.dew_point_spread_c)
    assert res_nan_leaf.condensation_risk is True

    # 2) Overflow in (leaf_temp - air_temp) falls back to mold_temp.
    overflow_delta_metrics = replace(base_metrics, air_temp_c=1e308, leaf_temp_c=-1e308)
    res_overflow_delta = assess_growbox_mold(
        _make_coord_data(
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, mold_temperature_c=20.0),
            result=_make_tick_result(growbox_metrics=overflow_delta_metrics),
        )
    )
    assert res_overflow_delta is not None
    assert math.isfinite(res_overflow_delta.dew_point_spread_c)

    # 3) Overflow in (mold_temp + leaf_delta) falls back to mold_temp.
    overflow_proj_metrics = replace(base_metrics, air_temp_c=1e307, leaf_temp_c=-1e308)
    res_overflow_proj = assess_growbox_mold(
        _make_coord_data(
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, mold_temperature_c=-1e308),
            result=_make_tick_result(growbox_metrics=overflow_proj_metrics),
        )
    )
    assert res_overflow_proj is not None
    assert math.isfinite(res_overflow_proj.dew_point_spread_c)

    # 4) Finite probe temp below Magnus pole (-243.04 °C) yields NaN spread in psychrometrics
    #    and must leave base dew_point_spread_c and condensation_risk intact.
    sub_pole = assess_growbox_mold(
        _make_coord_data(
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, mold_temperature_c=-250.0),
            result=_make_tick_result(growbox_metrics=base_metrics),
        )
    )
    assert sub_pole is not None
    assert sub_pole.dew_point_spread_c == base_metrics.leaf_dew_point_spread_c
    assert sub_pole.condensation_risk is False


def test_assess_lung_room_mold_arbitration_fallback_and_non_finite_guards() -> None:
    """Uses arbitration ceiling with config fallback and rejects non-finite room telemetry."""
    assert (
        assess_lung_room_mold(_make_coord_data(result=_make_tick_result(lung_room_metrics=None)))
        is None
    )

    room_metrics = compute_psychrometrics(21.0, 62.0, leaf_temp_c=21.0)

    # Without arbitration -> uses config.lung_room_max_rh_pct.
    no_arb = assess_lung_room_mold(
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=60.0),
            result=_make_tick_result(lung_room_metrics=room_metrics),
        )
    )
    assert no_arb is not None
    assert no_arb.max_rh_pct == 60.0
    assert no_arb.at_risk is True

    # With finite arbitration ceiling -> arbitration ceiling wins.
    arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="gb1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=65.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.IDLE,
    )
    with_arb = assess_lung_room_mold(
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=55.0),
            room_arbitration=arb,
            result=_make_tick_result(lung_room_metrics=room_metrics),
        )
    )
    assert with_arb is not None
    assert with_arb.max_rh_pct == 65.0
    assert with_arb.at_risk is False

    # Corrupt arbitration ceiling falls back to finite config ceiling.
    bad_arb = replace(arb, effective_max_room_rh_pct=float("nan"))
    fallback_arb = assess_lung_room_mold(
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=58.0),
            room_arbitration=bad_arb,
            result=_make_tick_result(lung_room_metrics=room_metrics),
        )
    )
    assert fallback_arb is not None
    assert fallback_arb.max_rh_pct == 58.0
    assert fallback_arb.at_risk is True

    # Lung-Room mold spread threshold always uses DEFAULT_MIN_DEW_POINT_SPREAD_C (2.5 °C),
    # independent of the growbox's phase dew-point spread (e.g. Propagation 0.5 °C).
    prop_lung = assess_lung_room_mold(
        _make_coord_data(
            targets=_make_targets(min_dew_point_spread_c=0.5),
            result=_make_tick_result(lung_room_metrics=room_metrics),
        )
    )
    assert prop_lung is not None
    assert prop_lung.min_dew_point_spread_c == 2.5

    # Non-finite metrics or ceilings return None cleanly.
    for bad_case in (
        _make_coord_data(
            result=_make_tick_result(
                lung_room_metrics=replace(room_metrics, relative_humidity_pct=float("nan"))
            )
        ),
        _make_coord_data(
            result=_make_tick_result(
                lung_room_metrics=replace(room_metrics, leaf_dew_point_spread_c=float("inf"))
            )
        ),
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=float("nan")),
            result=_make_tick_result(lung_room_metrics=room_metrics),
        ),
    ):
        assert assess_lung_room_mold(bad_case) is None


# ---------------------------------------------------------------------------
# Override summary (manual holds & exclusions)
# ---------------------------------------------------------------------------


def test_collect_override_summary_exclusions_holds_dedup_and_timezones() -> None:
    """Honors active/expired timed exclusions, dual-role deduplication, and mixed timezones."""
    tz_plus2 = timezone(timedelta(hours=2))
    naive_future = datetime(2026, 6, 15, 12, 30)  # 12:30 UTC
    naive_past = datetime(2026, 6, 15, 11, 59)  # 11:59 UTC
    aware_plus2_future = datetime(2026, 6, 15, 14, 45, tzinfo=tz_plus2)  # 12:45 UTC
    aware_plus2_earlier = datetime(2026, 6, 15, 14, 15, tzinfo=tz_plus2)  # 12:15 UTC
    null_tz_future = datetime(2026, 6, 15, 12, 20, tzinfo=NullOffsetTz())  # 12:20 UTC

    actuators = (
        # Blank actuator ID with future hold must be skipped completely.
        ActuatorStateSnapshot(
            actuator_id="   ",
            role=ActuatorRole.HEATER,
            is_on=False,
            manual_hold_until=NOW_UTC + timedelta(hours=2),
            excluded=True,
        ),
        # Dual-role slot 1: later hold (12:45 UTC) + expired timed exclusion.
        ActuatorStateSnapshot(
            actuator_id="heater:climate.tent",
            role=ActuatorRole.HEATER,
            is_on=True,
            manual_hold_until=aware_plus2_future,
            excluded=True,
            excluded_until=NOW_UTC,  # Exact boundary -> expired.
        ),
        # Dual-role slot 2: earlier hold (12:15 UTC) + indefinite exclusion.
        ActuatorStateSnapshot(
            actuator_id="cooler:climate.tent",
            role=ActuatorRole.COOLER,
            is_on=False,
            manual_hold_until=aware_plus2_earlier,
            excluded=True,
            excluded_until=None,
        ),
        # Naive manual_hold_until (active) + naive excluded_until (expired).
        ActuatorStateSnapshot(
            actuator_id="fan.exhaust",
            role=ActuatorRole.EXHAUST_FAN,
            is_on=True,
            manual_hold_until=naive_future,
            excluded=True,
            excluded_until=naive_past,
        ),
        # Naive expired hold + naive active timed exclusion.
        ActuatorStateSnapshot(
            actuator_id="fan.circ",
            role=ActuatorRole.CIRCULATION_FAN,
            is_on=True,
            manual_hold_until=naive_past,
            excluded=True,
            excluded_until=null_tz_future,
        ),
        # Aware expired hold + excluded=False with future excluded_until -> neither active.
        ActuatorStateSnapshot(
            actuator_id="humidifier.tent",
            role=ActuatorRole.HUMIDIFIER,
            is_on=False,
            manual_hold_until=NOW_UTC - timedelta(minutes=1),
            excluded=False,
            excluded_until=NOW_UTC + timedelta(minutes=30),
        ),
        # No hold, active aware timed exclusion.
        ActuatorStateSnapshot(
            actuator_id="dehumidifier.tent",
            role=ActuatorRole.DEHUMIDIFIER,
            is_on=False,
            excluded=True,
            excluded_until=NOW_UTC + timedelta(minutes=10),
        ),
    )

    data = _make_coord_data(
        actuators=actuators,
        room_manual_holds={
            "   ": NOW_UTC + timedelta(hours=3),
            "cooler:climate.room": naive_future,  # 12:30 UTC (<= 12:45 UTC)
            "heater:climate.room": NOW_UTC + timedelta(minutes=50),  # 12:50 UTC (new max)
            "switch.room_expired": NOW_UTC,  # Exact boundary -> expired
        },
        room_exclusions={
            "": None,
            "cooler:climate.room": None,
            "heater:climate.room": NOW_UTC + timedelta(minutes=5),
            "switch.room_excl_expired": naive_past,
            "switch.room_excl_active": naive_future,
        },
    )

    # Also pass a naive now_utc to prove ensure_utc normalizes both sides safely.
    summary = collect_override_summary(data, datetime(2026, 6, 15, 12, 0))
    assert summary.latest_hold_until == NOW_UTC + timedelta(minutes=50)
    assert summary.latest_hold_until.tzinfo is UTC
    assert summary.held_entity_ids == ("climate.tent", "fan.exhaust", "climate.room")
    assert summary.excluded_entity_ids == (
        "climate.tent",
        "fan.circ",
        "dehumidifier.tent",
        "climate.room",
        "switch.room_excl_active",
    )


def test_collect_override_summary_legacy_set_room_exclusions_and_empty_case() -> None:
    """Supports legacy set/iterable ``room_exclusions`` and empty overrides cleanly."""
    empty = collect_override_summary(_make_coord_data(), NOW_UTC)
    assert empty == OverrideSummary(None, (), ())

    legacy_data = _make_coord_data(
        room_exclusions=frozenset(
            {"", "fan.room_b", "cooler:climate.room_a", "heater:climate.room_a"}
        ),
    )
    summary = collect_override_summary(legacy_data, NOW_UTC)
    assert summary.latest_hold_until is None
    assert summary.held_entity_ids == ()
    assert summary.excluded_entity_ids == ("climate.room_a", "fan.room_b")


# ---------------------------------------------------------------------------
# Simple predicates: faults, sensor degradation, reservoir drift, light leaks
# ---------------------------------------------------------------------------


def test_device_fault_and_sensor_degraded_respect_startup_grace() -> None:
    """Startup grace suppresses device faults and sensor degradation flags."""
    assert (
        device_fault_active(
            _make_coord_data(device_fault_reasons=("fan_no_power",), in_startup_grace=True)
        )
        is False
    )
    assert (
        device_fault_active(_make_coord_data(device_fault_reasons=(), in_startup_grace=False))
        is False
    )
    assert (
        device_fault_active(
            _make_coord_data(device_fault_reasons=("fan_no_power",), in_startup_grace=False)
        )
        is True
    )

    assert (
        sensor_degraded_active(_make_coord_data(sensor_degraded=True, in_startup_grace=True))
        is False
    )
    assert (
        sensor_degraded_active(_make_coord_data(sensor_degraded=False, in_startup_grace=False))
        is False
    )
    assert (
        sensor_degraded_active(_make_coord_data(sensor_degraded=True, in_startup_grace=False))
        is True
    )


def test_reservoir_drift_state_offline_non_finite_and_active() -> None:
    """Returns ``None`` when all reservoir sensors are missing/non-finite/bool, else bool drift."""
    assert reservoir_drift_state(_make_irrigation_runtime(nutrient_drift_detected=True)) is None
    assert (
        reservoir_drift_state(
            _make_irrigation_runtime(
                ec_ms_cm=float("nan"),
                ph=float("inf"),
                water_temp_c=cast(float, True),
                nutrient_drift_detected=True,
            )
        )
        is None
    )
    assert (
        reservoir_drift_state(_make_irrigation_runtime(ec_ms_cm=0.0, nutrient_drift_detected=False))
        is False
    )
    assert (
        reservoir_drift_state(_make_irrigation_runtime(ph=6.8, nutrient_drift_detected=True))
        is True
    )
    assert (
        reservoir_drift_state(
            _make_irrigation_runtime(water_temp_c=23.5, nutrient_drift_detected=True)
        )
        is True
    )


def test_light_leak_codes_and_snapshot_lamp_property() -> None:
    """Extracts only dark-period light-leak codes and exposes ``lamp_on_in_guarded_dark``."""
    assert light_leak_codes(None) == frozenset()

    door_only_data = _make_coord_data(
        result=_make_tick_result(
            safety_events=(
                SafetyEvent("botrytis_mold_ceiling", PriorityTier.P1_CROP_AND_MOLD_GUARD, "mold"),
                SafetyEvent(
                    "flowering_dark_period_door_open",
                    PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    "door",
                ),
            )
        )
    )
    door_codes = light_leak_codes(door_only_data)
    assert door_codes == frozenset({"flowering_dark_period_door_open"})
    assert GrowboxAlertSnapshot(light_leak_codes=door_codes).lamp_on_in_guarded_dark is False

    lamp_snap = GrowboxAlertSnapshot(light_leak_codes=frozenset({"flowering_dark_period_light_on"}))
    assert lamp_snap.lamp_on_in_guarded_dark is True


# ---------------------------------------------------------------------------
# Carbon filter wear
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("wear_pct", "expected_status", "expected_sev", "expected_alert_sev", "expected_display"),
    [
        (0.0, "ok", "ok", "warning", 0),
        (-5.0, "ok", "ok", "warning", 0),
        (79.9, "ok", "ok", "warning", 79),
        (80.0, "warning", "warning", "warning", 80),
        (94.9, "warning", "warning", "warning", 94),
        (95.0, "replace", "warning", "warning", 95),
        (99.9, "replace", "warning", "warning", 99),
        (100.0, "replace", "error", "error", 100),
        (115.7, "replace", "error", "error", 115),
        (float("nan"), "ok", "ok", "warning", 0),
        (float("inf"), "ok", "ok", "warning", 0),
        (float("-inf"), "ok", "ok", "warning", 0),
        (cast(float, True), "ok", "ok", "warning", 0),
    ],
)
def test_carbon_filter_wear_properties_and_classifier(
    wear_pct: float,
    expected_status: str,
    expected_sev: str,
    expected_alert_sev: str,
    expected_display: int,
) -> None:
    """AKF status, severity, alert_severity, and display_pct agree and guard non-finite/bool."""
    status = _classify_akf_status(wear_pct)
    assert status == expected_status
    wear = CarbonFilterWear(wear_hours=0.0, max_hours=8000.0, wear_pct=wear_pct, status=status)
    assert wear.severity == expected_sev
    assert wear.alert_severity == expected_alert_sev
    assert wear.display_pct == expected_display


def test_compute_carbon_filter_wear_enablement_boundaries_and_sanitization() -> None:
    """Computes wear only when exhaust+AKF active, prevents early rounding crossings, guards bad inputs."""
    no_exhaust = _make_entry_stub({CONF_CARBON_FILTER_INSTALLED: True})
    assert (
        compute_carbon_filter_wear(no_exhaust, PersistentCounters(carbon_filter_wear_hours=100.0))
        is None
    )

    akf_disabled = _make_entry_stub(
        {
            CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
            CONF_CARBON_FILTER_INSTALLED: False,
        }
    )
    assert (
        compute_carbon_filter_wear(akf_disabled, PersistentCounters(carbon_filter_wear_hours=100.0))
        is None
    )

    # Key omitted defaults to installed when exhaust fan is bound.
    akf_entry = _make_entry_stub(
        {CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}]}
    )

    for bad_hours in (
        -0.0,
        -100.0,
        float("nan"),
        float("inf"),
        float("-inf"),
        cast(float, True),
        cast(float, 10**400),
    ):
        sanitized = compute_carbon_filter_wear(
            akf_entry, PersistentCounters(carbon_filter_wear_hours=bad_hours)
        )
        assert sanitized is not None
        assert is_positive_zero(sanitized.wear_hours)
        assert is_positive_zero(sanitized.wear_pct)
        assert sanitized.status == "ok"

    # Boundary guards keep sub-threshold hours below 80 / 95 / 100 after 1-decimal rounding.
    for hours, expected_pct, expected_status in (
        (CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.79995, 79.9, "ok"),
        (CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.94995, 94.9, "warning"),
        (CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.99995, 99.9, "replace"),
        (CARBON_FILTER_WEAR_RECOMMENDED_HOURS, 100.0, "replace"),
    ):
        wear = compute_carbon_filter_wear(
            akf_entry, PersistentCounters(carbon_filter_wear_hours=hours)
        )
        assert wear is not None
        assert wear.wear_pct == expected_pct
        assert wear.status == expected_status


# ---------------------------------------------------------------------------
# Aggregate growbox alert snapshot
# ---------------------------------------------------------------------------


def test_evaluate_growbox_alerts_cold_start_none_data() -> None:
    """When ``data is None``, surfaces only persisted AKF replacement alerts if available."""
    akf_data = {
        CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
        CONF_CARBON_FILTER_INSTALLED: True,
    }
    no_store_coord = _make_coord_stub(entry_data=akf_data, include_stored_state=False)
    assert evaluate_growbox_alerts(no_store_coord, None) == GrowboxAlertSnapshot()

    low_wear_coord = _make_coord_stub(
        entry_data=akf_data,
        stored_counters=PersistentCounters(carbon_filter_wear_hours=1000.0),
    )
    assert evaluate_growbox_alerts(low_wear_coord, None) == GrowboxAlertSnapshot()

    overdue_coord = _make_coord_stub(
        entry_data=akf_data,
        stored_counters=PersistentCounters(
            carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.96
        ),
    )
    cold = evaluate_growbox_alerts(overdue_coord, None)
    assert cold.carbon_filter_replace is not None
    assert cold.carbon_filter_replace.status == "replace"
    assert cold.light_leak_codes == frozenset()


def test_evaluate_growbox_alerts_clean_tick_no_active_alerts() -> None:
    """Healthy metrics below risk ceilings produce an empty alert snapshot."""
    lung_sub = make_subentry(
        subentry_id="lr_1", subentry_type=SUBENTRY_TYPE_LUNG_ROOM, title="Room"
    )
    coord = _make_coord_stub(
        entry_data={
            CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
            CONF_CARBON_FILTER_INSTALLED: True,
        },
        lung_room_subentry=lung_sub,
    )
    data = _make_coord_data(
        result=_make_tick_result(
            growbox_metrics=compute_psychrometrics(24.0, 50.0, leaf_temp_c=22.0),
            lung_room_metrics=compute_psychrometrics(21.0, 48.0, leaf_temp_c=21.0),
            counters=PersistentCounters(carbon_filter_wear_hours=500.0),
        ),
    )
    snap = evaluate_growbox_alerts(coord, data)
    assert snap == GrowboxAlertSnapshot()

    # Also cover lung_room_subentry=None and growbox_metrics=None.
    no_lung_coord = _make_coord_stub(lung_room_subentry=None)
    assert evaluate_growbox_alerts(no_lung_coord, _make_coord_data()) == GrowboxAlertSnapshot()

    # Lung room configured but lung_room_metrics=None.
    assert evaluate_growbox_alerts(coord, _make_coord_data()) == GrowboxAlertSnapshot()


def test_evaluate_growbox_alerts_all_alert_channels_and_name_fallbacks() -> None:
    """Populates every P0/P1/maintenance channel with safe name and RH sanitization."""
    lung_sub = make_subentry(
        subentry_id="lr_main", subentry_type=SUBENTRY_TYPE_LUNG_ROOM, title="Basement"
    )
    irr_missing = make_subentry(
        subentry_id="z_missing", subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE, title="Missing"
    )
    irr_locked = make_subentry(
        subentry_id="z_locked",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Locked Title",
        data={CONF_ZONE_NAME: None},
    )
    irr_unavail = make_subentry(
        subentry_id="z_unavail",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Fallback Title",
        data={CONF_ZONE_NAME: "   "},
    )
    irr_clean = make_subentry(
        subentry_id="z_clean",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="",
        data={CONF_ZONE_NAME: "  Pot 3  "},
    )
    jar_ok = make_subentry(
        subentry_id="j_ok", subentry_type=SUBENTRY_TYPE_CURING_CONTAINER, title="Dry Jar"
    )
    jar_burp_valid = make_subentry(
        subentry_id="j_valid",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Title Jar",
        data={CONF_CONTAINER_NAME: None, CONF_BURP_ALERT_RH_PCT: 63.0},
    )
    jar_burp_bad_rh = make_subentry(
        subentry_id="j_bad_rh",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="",
        data={CONF_CONTAINER_NAME: "   ", CONF_BURP_ALERT_RH_PCT: "invalid"},
    )
    jar_burp_missing_snap = make_subentry(
        subentry_id="j_missing_snap",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Ghost Jar",
        data={CONF_BURP_ALERT_RH_PCT: -0.0},
    )

    coord = _make_coord_stub(
        entry_data={
            CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
            CONF_CARBON_FILTER_INSTALLED: True,
        },
        lung_room_subentry=lung_sub,
        irrigation_zone_subentries=(irr_missing, irr_locked, irr_unavail, irr_clean),
        curing_container_subentries=(
            jar_ok,
            jar_burp_valid,
            jar_burp_bad_rh,
            jar_burp_missing_snap,
        ),
    )

    data = _make_coord_data(
        curing_containers=(
            CuringContainerSnapshot("j_ok", "Dry Jar", humidity_pct=58.0),
            CuringContainerSnapshot("j_valid", "Title Jar", humidity_pct=66.5),
            CuringContainerSnapshot("j_bad_rh", "Bad Jar", humidity_pct=float("nan")),
        ),
        irrigation_zones={
            # Locked + leak_sensor_unavailable: lockout dominates via elif, drift still independent.
            "z_locked": _make_irrigation_runtime(
                zone_id="z_locked",
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                leak_sensor_unavailable=True,
                ec_ms_cm=2.5,
                nutrient_drift_detected=True,
            ),
            "z_unavail": _make_irrigation_runtime(
                zone_id="z_unavail",
                leak_sensor_unavailable=True,
            ),
            "z_clean": _make_irrigation_runtime(
                zone_id="z_clean",
                ph=6.1,
                nutrient_drift_detected=False,
            ),
        },
        sensor_degraded=True,
        in_startup_grace=False,
        device_fault_reasons=("exhaust_fan_failure",),
        result=_make_tick_result(
            growbox_metrics=compute_psychrometrics(24.0, 72.0, leaf_temp_c=22.0),
            lung_room_metrics=compute_psychrometrics(20.0, 70.0, leaf_temp_c=20.0),
            counters=PersistentCounters(
                carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS
            ),
            safety_events=(
                SafetyEvent(
                    "flowering_dark_period_light_on",
                    PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    "lamp",
                ),
            ),
            curing_burp_container_ids=("j_valid", "j_bad_rh", "j_missing_snap"),
        ),
    )

    snap = evaluate_growbox_alerts(coord, data)
    assert snap.light_leak_codes == frozenset({"flowering_dark_period_light_on"})
    assert snap.lamp_on_in_guarded_dark is True
    assert snap.device_fault_reasons == ("exhaust_fan_failure",)
    assert snap.growbox_mold is not None and snap.growbox_mold.at_risk is True
    assert snap.lung_room_mold is not None and snap.lung_room_mold.at_risk is True
    assert snap.lung_room_subentry_id == "lr_main"
    assert snap.irrigation_lockouts == (
        IrrigationLockoutAlert("z_locked", "Locked Title", "locked_leak"),
    )
    assert snap.leak_sensor_unavailable_zones == (
        IrrigationZoneAlertRef("z_unavail", "Fallback Title"),
    )
    assert snap.reservoir_drift_zones == (IrrigationZoneAlertRef("z_locked", "Locked Title"),)
    assert snap.sensor_degraded is True
    assert snap.curing_burp_jars == (
        CuringBurpAlertJar("j_valid", "Title Jar", 66.5, 63.0),
        CuringBurpAlertJar("j_bad_rh", "", None, DEFAULT_CURING_JAR_BURP_RH_PCT),
        CuringBurpAlertJar("j_missing_snap", "Ghost Jar", None, 0.0),
    )
    assert is_positive_zero(snap.curing_burp_jars[2].threshold_rh_pct)
    assert snap.carbon_filter_replace is not None
    assert snap.carbon_filter_replace.alert_severity == "error"


def test_mold_assessment_hysteresis_latch_growbox_and_lung_room() -> None:
    """MoldAssessment.at_risk includes latched state for active control and Lung-Room MOLD_GUARD."""
    from custom_components.kraut_control.engine import (
        ClimateLoopState,
        LungRoomDemand,
        LungRoomStatus,
    )

    in_band_gb = compute_psychrometrics(22.0, 66.8, leaf_temp_c=21.5)
    latched_counters = PersistentCounters(climate_loop=ClimateLoopState(mold_guard_latched=True))
    # Active control with latched mold_guard_latched marks at_risk=True even at 66.8 <= 68.0%.
    gb_active_data = _make_coord_data(
        targets=_make_targets(effective_max_rh_pct=68.0),
        result=_make_tick_result(
            growbox_metrics=in_band_gb,
            counters=latched_counters,
        ),
    )
    gb_active = assess_growbox_mold(gb_active_data)
    assert gb_active is not None
    assert gb_active.latched is True
    assert gb_active.at_risk is True

    # Advisor mode ignores frozen mold_guard_latched so read-only alerts never pin.
    gb_advisor = assess_growbox_mold(
        replace(
            gb_active_data,
            snapshot=replace(gb_active_data.snapshot, operating_mode=OperatingMode.ADVISOR),
        )
    )
    assert gb_advisor is not None
    assert gb_advisor.latched is False
    assert gb_advisor.at_risk is False

    # Lung room: MOLD_GUARD arbitration status or demand.room_mold_breach sets latched=True.
    room_in_band = compute_psychrometrics(20.0, 59.0, leaf_temp_c=20.0)
    lr_from_arb = assess_lung_room_mold(
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=60.0),
            result=_make_tick_result(lung_room_metrics=room_in_band),
            room_arbitration=LungRoomArbitrationResult(
                winning_growbox_id="tent_1",
                winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                effective_max_room_rh_pct=60.0,
                window_open_paused=False,
                transient_ventilation_throttled=False,
                all_standby=False,
                commands=(),
                status=LungRoomStatus.MOLD_GUARD,
            ),
        )
    )
    assert lr_from_arb is not None
    assert lr_from_arb.latched is True
    assert lr_from_arb.at_risk is True

    lr_from_demand = assess_lung_room_mold(
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=60.0),
            result=replace(
                _make_tick_result(lung_room_metrics=room_in_band),
                lung_room_demand=LungRoomDemand(
                    growbox_id="tent_1",
                    operating_mode=OperatingMode.AUTOPILOT,
                    phase=GrowthPhase.EARLY_VEG,
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    room_mold_breach=True,
                ),
            ),
        )
    )
    assert lr_from_demand is not None
    assert lr_from_demand.latched is True
    assert lr_from_demand.at_risk is True

    # Stateless ADVISOR growbox demand must not falsely latch shared Lung-Room mold alert.
    room_61 = compute_psychrometrics(20.0, 61.0, leaf_temp_c=20.0)
    lr_advisor_shared = assess_lung_room_mold(
        _make_coord_data(
            config=ControllerConfig(lung_room_max_rh_pct=60.0),
            result=replace(
                _make_tick_result(lung_room_metrics=room_61),
                lung_room_demand=LungRoomDemand(
                    growbox_id="tent_advisor",
                    operating_mode=OperatingMode.ADVISOR,
                    phase=GrowthPhase.EARLY_VEG,
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    room_mold_breach=True,
                ),
            ),
            room_arbitration=LungRoomArbitrationResult(
                winning_growbox_id="tent_auto",
                winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
                effective_max_room_rh_pct=65.0,
                window_open_paused=False,
                transient_ventilation_throttled=False,
                all_standby=False,
                commands=(),
                status=LungRoomStatus.IDLE,
            ),
        )
    )
    assert lr_advisor_shared is not None
    assert lr_advisor_shared.latched is False
    assert lr_advisor_shared.at_risk is False
