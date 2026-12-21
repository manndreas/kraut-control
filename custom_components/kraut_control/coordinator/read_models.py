"""Derived, typed read models shared by sensors and dashboard widgets (TD-08).

Widgets must not re-derive domain rules; they ask these functions.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from ..coercion import days_since
from ..engine import (
    GeneticsType,
    GrowthPhase,
    PersistentCounters,
    ProjectedRunCost,
    TickResult,
    estimate_remaining_run_days,
    project_run_electricity_cost,
)
from ..identifiers import strip_actuator_role_prefix

if TYPE_CHECKING:
    from . import GrowboxCoordinatorData

STABILITY_GOOD_MIN = 85.0
STABILITY_WARN_MIN = 70.0
LIMITING_SENSOR_UNAVAILABLE = "sensor_unavailable"


def classify_stability_level(score: float) -> Literal["good", "warn", "poor"]:
    """Map a 0-100 stability score to ``good`` / ``warn`` / ``poor``."""
    if score >= STABILITY_GOOD_MIN:
        return "good"
    if score >= STABILITY_WARN_MIN:
        return "warn"
    return "poor"


@dataclass(frozen=True, slots=True)
class StabilitySummary:
    """Single resolved stability view of one growbox tick."""

    current_pct: float | None
    """EMA score (0-100, 1 decimal); ``None`` when no trustworthy value exists."""
    level: Literal["good", "warn", "poor", "unknown"]
    """``unknown`` (no tick yet), ``poor`` (sensors unavailable) or good/warn/poor."""
    run_avg_pct: float | None
    """Run average (0-100, 1 decimal); ``None`` before any stability hours."""
    run_avg_score: float
    """Unclamped run average, 2 decimals, falling back to the EMA (sensor attributes)."""
    limiting_factor: str | None
    instant_score: float | None
    unavailable: bool


def resolve_stability_summary(
    result: TickResult | None,
    counters: PersistentCounters,
    *,
    climate_sensors_unavailable: bool = False,
) -> StabilitySummary:
    """Resolve the one stability rule used by sensor, overview and run card.

    The EMA is hidden when there is no tick yet, no growbox metrics, the climate sensors are
    unavailable, or the engine reports ``sensor_unavailable`` as limiting factor.
    """
    breakdown = result.stability_breakdown if result is not None else None
    hours = counters.run_stability_hours
    run_avg_raw = counters.run_stability_sum_hours / hours if hours > 0.0 else None
    run_avg_pct = round(max(0.0, min(100.0, run_avg_raw)), 1) if run_avg_raw is not None else None
    run_avg_score = round(
        run_avg_raw if run_avg_raw is not None else counters.stability_score_ema, 2
    )
    limiting = breakdown.limiting_factor if breakdown is not None else None
    instant = breakdown.instant_score if breakdown is not None else None
    if breakdown is None:
        return StabilitySummary(
            None, "unknown", run_avg_pct, run_avg_score, limiting, instant, unavailable=True
        )
    unavailable = (
        climate_sensors_unavailable
        or result is None
        or result.growbox_metrics is None
        or limiting == LIMITING_SENSOR_UNAVAILABLE
    )
    if unavailable:
        return StabilitySummary(
            None, "poor", run_avg_pct, run_avg_score, limiting, instant, unavailable=True
        )
    current = round(max(0.0, min(100.0, counters.stability_score_ema)), 1)
    return StabilitySummary(
        current,
        classify_stability_level(current),
        run_avg_pct,
        run_avg_score,
        limiting,
        instant,
        unavailable=False,
    )


@dataclass(frozen=True, slots=True)
class MoldAssessment:
    """Mold / condensation rule outcome for the tent or the Lung Room."""

    rh_pct: float
    max_rh_pct: float
    condensation_risk: bool
    dew_point_spread_c: float
    min_dew_point_spread_c: float

    @property
    def at_risk(self) -> bool:
        """True on condensation risk or RH above the effective ceiling."""
        return self.condensation_risk or self.rh_pct > self.max_rh_pct


def assess_growbox_mold(data: GrowboxCoordinatorData) -> MoldAssessment | None:
    """Return the tent mold assessment, or ``None`` without growbox metrics."""
    m = data.result.growbox_metrics
    if m is None:
        return None
    targets = data.snapshot.targets
    return MoldAssessment(
        rh_pct=m.relative_humidity_pct,
        max_rh_pct=targets.effective_max_rh_pct,
        condensation_risk=m.condensation_risk,
        dew_point_spread_c=m.leaf_dew_point_spread_c,
        min_dew_point_spread_c=targets.min_dew_point_spread_c,
    )


def assess_lung_room_mold(data: GrowboxCoordinatorData) -> MoldAssessment | None:
    """Return the Lung Room mold assessment, or ``None`` without room metrics."""
    m = data.result.lung_room_metrics
    if m is None:
        return None
    max_rh = (
        data.room_arbitration.effective_max_room_rh_pct
        if data.room_arbitration is not None
        else data.snapshot.config.lung_room_max_rh_pct
    )
    return MoldAssessment(
        rh_pct=m.relative_humidity_pct,
        max_rh_pct=max_rh,
        condensation_risk=m.condensation_risk,
        dew_point_spread_c=m.leaf_dew_point_spread_c,
        min_dew_point_spread_c=data.snapshot.targets.min_dew_point_spread_c,
    )


@dataclass(frozen=True, slots=True)
class OverrideSummary:
    """Active manual holds and autopilot exclusions (tent and Lung Room)."""

    latest_hold_until: datetime | None
    held_entity_ids: tuple[str, ...]
    excluded_entity_ids: tuple[str, ...]


def collect_override_summary(data: Any, now_utc: datetime) -> OverrideSummary:
    """Collect active manual holds and excluded actuators, deduplicated by entity id."""
    latest_hold: datetime | None = None
    held_ids: list[str] = []
    for act in data.snapshot.actuators:
        if act.manual_hold_until is not None and act.manual_hold_until > now_utc:
            if latest_hold is None or act.manual_hold_until > latest_hold:
                latest_hold = act.manual_hold_until
            eid = strip_actuator_role_prefix(act.actuator_id)
            if eid not in held_ids:
                held_ids.append(eid)
    for room_act_id, room_until in sorted(data.room_manual_holds.items()):
        if room_until > now_utc:
            if latest_hold is None or room_until > latest_hold:
                latest_hold = room_until
            if room_act_id not in held_ids:
                held_ids.append(room_act_id)
    excluded_ids: list[str] = []
    for act in data.snapshot.actuators:
        if act.excluded:
            eid = strip_actuator_role_prefix(act.actuator_id)
            if eid not in excluded_ids:
                excluded_ids.append(eid)
    for room_act_id in sorted(data.room_exclusions):
        if room_act_id not in excluded_ids:
            excluded_ids.append(room_act_id)
    return OverrideSummary(latest_hold, tuple(held_ids), tuple(excluded_ids))


@dataclass(frozen=True, slots=True)
class RunEnergyProjection:
    """Electricity cost forecast of the active run (``projection`` is ``None`` during warmup)."""

    projection: ProjectedRunCost | None
    elapsed_hours: float
    phase_day: int
    assumed_remaining_days: int

    @property
    def warmup_complete(self) -> bool:
        """True once the engine produced a forecast."""
        return self.projection is not None

    @property
    def warmup_remaining_hours(self) -> float:
        """Hours until the 24 h warmup completes (0 when done)."""
        return 0.0 if self.warmup_complete else round(max(0.0, 24.0 - self.elapsed_hours), 1)


def entry_genetics(raw: Any) -> GeneticsType:
    """Normalize a stored genetics value to :class:`GeneticsType`."""
    return (
        GeneticsType.AUTOFLOWER
        if raw == GeneticsType.AUTOFLOWER.value
        else GeneticsType.PHOTOPERIOD
    )


def compute_run_energy_projection(
    *,
    counters: PersistentCounters,
    now_utc: datetime,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    price_per_kwh: float,
) -> RunEnergyProjection:
    """Compute the run-cost forecast used by the projected-cost sensor and the run card."""
    elapsed_hours = (
        max(0.0, (now_utc - counters.run_started_at).total_seconds() / 3600.0)
        if counters.run_started_at is not None
        else 0.0
    )
    phase_day = days_since(counters.phase_started_at, now_utc)
    projection = project_run_electricity_cost(
        current_energy_kwh=max(0.0, counters.energy_kwh_current_run),
        elapsed_hours=elapsed_hours,
        price_per_kwh=price_per_kwh,
        phase=active_phase,
        genetics=genetics,
        phase_day=phase_day,
    )
    remaining = (
        projection.assumed_remaining_days
        if projection is not None
        else estimate_remaining_run_days(active_phase, genetics, phase_day=phase_day)
    )
    return RunEnergyProjection(projection, elapsed_hours, phase_day, remaining)


def device_fault_active(data: GrowboxCoordinatorData) -> bool:
    """True when device faults are present outside the startup grace window."""
    return not data.in_startup_grace and bool(data.device_fault_reasons)


def sensor_degraded_active(data: GrowboxCoordinatorData) -> bool:
    """True when sensors are degraded outside the startup grace window."""
    return data.sensor_degraded and not data.in_startup_grace


def reservoir_drift_state(runtime: Any) -> bool | None:
    """Return nutrient-drift state for one irrigation zone runtime.

    ``None`` (unknown) when every configured reservoir sensor is offline.
    """
    tel = runtime.telemetry
    if tel.ec_ms_cm is None and tel.ph is None and tel.water_temp_c is None:
        return None
    return bool(runtime.result.nutrient_drift_detected)
