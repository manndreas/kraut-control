"""Derived, typed read models shared by sensors and dashboard widgets.

Widgets must not re-derive domain rules; they ask these functions.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from statistics import median
from typing import TYPE_CHECKING, Any, Literal

from ..bindings import has_role_binding
from ..coercion import days_since, safe_enum, safe_float
from ..const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_GENETICS_TYPE,
    CONF_ZONE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
)
from ..engine import (
    LIGHT_LEAK_EVENT_CODES,
    PLAN_PHASES,
    ActuatorRole,
    GeneticsType,
    GrowthPhase,
    HarvestReadinessEvaluation,
    PersistentCounters,
    ProjectedRunCost,
    TickResult,
    TrichomeSample,
    compute_psychrometrics,
    estimate_remaining_run_days,
    evaluate_harvest_readiness,
    is_phase_plan_due,
    project_run_electricity_cost,
    resolve_phase_plan_days,
)
from ..identifiers import strip_actuator_role_prefix

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry

    from ..engine import (
        ControllerConfig,
        EffectivePhaseTargets,
        ZoneEnvironment,
    )
    from ..engine.models import PsychrometricMetrics
    from ..persistence import LastRunSummary, PhaseRecord
    from . import GrowboxCoordinatorData, KrautControlCoordinator
    from .irrigation import IrrigationZoneRuntime

STABILITY_GOOD_MIN = 85.0
STABILITY_WARN_MIN = 70.0
LIMITING_SENSOR_UNAVAILABLE = "sensor_unavailable"


@dataclass(slots=True)
class ReadModelCache:
    """Single-slot per-coordinator cache preventing redundant read-model work within one tick."""

    alerts_data: GrowboxCoordinatorData | None = None
    alerts_key: tuple[object, ...] | None = None
    alerts_value: GrowboxAlertSnapshot | None = None
    harvest_key: tuple[object, ...] | None = None
    harvest_value: HarvestReadinessEvaluation | None = None
    prior_rates_key: tuple[object, ...] | None = None
    prior_rates_value: dict[str, float] | None = None
    energy_key: tuple[object, ...] | None = None
    energy_value: RunEnergyProjection | None = None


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
    gb = data.snapshot.growbox
    # Mirror the engine's conservative P1 mold channel across canopy + lower probes.
    rh_pct = (
        max(m.relative_humidity_pct, gb.mold_relative_humidity_pct)
        if gb.mold_relative_humidity_pct is not None
        else m.relative_humidity_pct
    )
    mold_temp = (
        min(m.air_temp_c, gb.mold_temperature_c)
        if gb.mold_temperature_c is not None
        else m.air_temp_c
    )
    condensation_risk = m.condensation_risk
    dew_point_spread_c = m.leaf_dew_point_spread_c
    if rh_pct > m.relative_humidity_pct or mold_temp < m.air_temp_c:
        leaf_delta = m.leaf_temp_c - m.air_temp_c
        mold_psych = compute_psychrometrics(
            mold_temp,
            rh_pct,
            leaf_temp_c=min(mold_temp, mold_temp + leaf_delta),
            min_dew_point_spread_c=targets.min_dew_point_spread_c,
        )
        condensation_risk = condensation_risk or mold_psych.condensation_risk
        dew_point_spread_c = min(dew_point_spread_c, mold_psych.leaf_dew_point_spread_c)
    return MoldAssessment(
        rh_pct=rh_pct,
        max_rh_pct=targets.effective_max_rh_pct,
        condensation_risk=condensation_risk,
        dew_point_spread_c=dew_point_spread_c,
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


def collect_override_summary(
    data: GrowboxCoordinatorData,
    now_utc: datetime,
) -> OverrideSummary:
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


def entry_genetics(raw: object) -> GeneticsType:
    """Normalize a stored genetics value to :class:`GeneticsType`."""
    return safe_enum(GeneticsType, raw, GeneticsType.PHOTOPERIOD)


def collect_completed_phase_rates(
    phase_history: Sequence[PhaseRecord] | None,
) -> dict[str, float]:
    """Derive observed daily kWh/day per closed phase from current-run ``phase_history``."""
    if not phase_history:
        return {}
    totals: dict[str, tuple[float, int]] = {}
    for rec in phase_history:
        if rec.ended_at is None:
            continue
        kwh = rec.energy_kwh
        days = rec.duration_days
        phase = rec.phase
        if phase and kwh is not None and kwh > 0.0 and days is not None and days >= 1:
            prev_kwh, prev_days = totals.get(phase, (0.0, 0))
            totals[phase] = (prev_kwh + float(kwh), prev_days + days)
    return {p: round(kwh / days, 4) for p, (kwh, days) in totals.items() if days > 0}


def collect_prior_phase_rates(
    run_history: Sequence[LastRunSummary] | None,
    *,
    genetics: GeneticsType,
) -> dict[str, float]:
    """Derive median daily kWh/day per phase from archived runs (preferring matching genetics)."""
    if not run_history:
        return {}
    same_gen_samples: dict[str, list[float]] = {}
    all_samples: dict[str, list[float]] = {}
    for summary in run_history:
        gen_match = summary.metadata.genetics_type == genetics.value
        has_drying_phase_record = False
        for rec in summary.phase_history:
            kwh = rec.energy_kwh
            days = rec.duration_days
            phase = rec.phase
            if phase and kwh is not None and kwh > 0.0 and days is not None and days >= 1:
                rate = float(kwh) / days
                all_samples.setdefault(phase, []).append(rate)
                if gen_match:
                    same_gen_samples.setdefault(phase, []).append(rate)
                if phase == GrowthPhase.DRYING.value:
                    has_drying_phase_record = True
        dry_kwh = summary.drying_energy_kwh
        dry_days = summary.drying_days
        if (
            not has_drying_phase_record
            and dry_kwh is not None
            and dry_kwh > 0.0
            and dry_days is not None
            and dry_days >= 1
        ):
            dry_rate = float(dry_kwh) / dry_days
            all_samples.setdefault(GrowthPhase.DRYING.value, []).append(dry_rate)
            if gen_match:
                same_gen_samples.setdefault(GrowthPhase.DRYING.value, []).append(dry_rate)

    resolved: dict[str, float] = {}
    for phase_key, values in all_samples.items():
        chosen = same_gen_samples.get(phase_key) or values
        resolved[phase_key] = round(float(median(chosen)), 4)
    return resolved


def compute_run_energy_projection(
    *,
    counters: PersistentCounters,
    now_utc: datetime,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    price_per_kwh: float,
    phase_plan: Mapping[str, int] | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    active_hours_on: float | None = None,
    active_light_intensity_pct: float | None = None,
    phase_history: Sequence[PhaseRecord] | None = None,
    run_history: Sequence[LastRunSummary] | None = None,
    cache: ReadModelCache | None = None,
) -> RunEnergyProjection:
    """Compute the phase-aware run-cost forecast used by sensors and the run card."""
    energy = counters.energy
    run_history_key: tuple[object, ...] = (
        tuple(
            (
                summary.run_id,
                summary.finished_at,
                summary.metadata.genetics_type,
                summary.drying_days,
                summary.drying_energy_kwh,
                summary.phase_history,
            )
            for summary in run_history
        )
        if run_history
        else ()
    )
    energy_key: tuple[object, ...] | None = None
    if cache is not None:
        phase_history_key: tuple[object, ...] = (
            tuple(
                (rec.phase, rec.ended_at, rec.duration_days, rec.energy_kwh)
                for rec in phase_history
            )
            if phase_history
            else ()
        )
        energy_key = (
            now_utc,
            energy.energy_kwh_current_run,
            energy.phase_energy_kwh,
            energy.phase_energy_hours,
            energy.role_energy_kwh,
            energy.light_dim_curve,
            counters.run_started_at,
            counters.phase_started_at,
            active_phase.value,
            price_per_kwh,
            genetics.value,
            autoflower_hours_on,
            active_hours_on,
            active_light_intensity_pct,
            tuple(sorted(phase_plan.items())) if phase_plan else (),
            phase_history_key,
            run_history_key,
        )
        if cache.energy_key == energy_key and cache.energy_value is not None:
            return cache.energy_value

    elapsed_hours = (
        max(0.0, (now_utc - counters.run_started_at).total_seconds() / 3600.0)
        if counters.run_started_at is not None
        else 0.0
    )
    phase_day = days_since(counters.phase_started_at, now_utc)
    completed_rates = collect_completed_phase_rates(phase_history)

    if cache is not None:
        prior_key: tuple[object, ...] = (genetics.value, run_history_key)
        if cache.prior_rates_key == prior_key and cache.prior_rates_value is not None:
            prior_rates = cache.prior_rates_value
        else:
            prior_rates = collect_prior_phase_rates(run_history, genetics=genetics)
            cache.prior_rates_key = prior_key
            cache.prior_rates_value = prior_rates
    else:
        prior_rates = collect_prior_phase_rates(run_history, genetics=genetics)

    projection = project_run_electricity_cost(
        current_energy_kwh=max(0.0, energy.energy_kwh_current_run),
        elapsed_hours=elapsed_hours,
        price_per_kwh=price_per_kwh,
        phase=active_phase,
        genetics=genetics,
        phase_day=phase_day,
        phase_plan=phase_plan,
        autoflower_hours_on=autoflower_hours_on,
        active_hours_on=active_hours_on,
        active_light_intensity_pct=active_light_intensity_pct,
        phase_energy_kwh=energy.phase_energy_kwh,
        phase_energy_hours=energy.phase_energy_hours,
        role_energy_kwh=energy.role_energy_kwh,
        completed_phase_rates=completed_rates or None,
        prior_phase_rates=prior_rates or None,
        light_dim_curve=energy.light_dim_curve or None,
    )
    remaining = (
        projection.assumed_remaining_days
        if projection is not None
        else estimate_remaining_run_days(
            active_phase, genetics, phase_day=phase_day, phase_plan=phase_plan
        )
    )
    forecast = RunEnergyProjection(projection, elapsed_hours, phase_day, remaining)
    if cache is not None and energy_key is not None:
        cache.energy_key = energy_key
        cache.energy_value = forecast
    return forecast


def device_fault_active(data: GrowboxCoordinatorData) -> bool:
    """True when device faults are present outside the startup grace window."""
    return not data.in_startup_grace and bool(data.device_fault_reasons)


def sensor_degraded_active(data: GrowboxCoordinatorData) -> bool:
    """True when sensors are degraded outside the startup grace window."""
    return data.sensor_degraded and not data.in_startup_grace


def reservoir_drift_state(runtime: IrrigationZoneRuntime) -> bool | None:
    """Return nutrient-drift state for one irrigation zone runtime.

    ``None`` (unknown) when every configured reservoir sensor is offline.
    """
    tel = runtime.telemetry
    if tel.ec_ms_cm is None and tel.ph is None and tel.water_temp_c is None:
        return None
    return bool(runtime.result.nutrient_drift_detected)


def light_leak_codes(data: GrowboxCoordinatorData | None) -> frozenset[str]:
    """Return active dark-period light-leak safety event codes for one tick."""
    if data is None:
        return frozenset()
    return frozenset(
        ev.code for ev in data.result.safety_events if ev.code in LIGHT_LEAK_EVENT_CODES
    )


type CarbonFilterStatus = Literal["ok", "warning", "replace"]


@dataclass(frozen=True, slots=True)
class CarbonFilterWear:
    """Computed humidity-weighted carbon filter wear summary."""

    wear_hours: float
    max_hours: float
    wear_pct: float
    status: CarbonFilterStatus


def _classify_akf_status(wear_pct: float) -> CarbonFilterStatus:
    if wear_pct >= 95.0:
        return "replace"
    if wear_pct >= 80.0:
        return "warning"
    return "ok"


def compute_carbon_filter_wear(
    entry: ConfigEntry[Any],
    counters: PersistentCounters,
) -> CarbonFilterWear | None:
    """Return wear summary when exhaust + activated-carbon filter are enabled."""
    has_akf = has_role_binding(entry.data, ActuatorRole.EXHAUST_FAN) and bool(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )
    if not has_akf:
        return None
    wear_hours = round(max(0.0, counters.carbon_filter_wear_hours), 1)
    max_hours = float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)
    wear_pct = round((wear_hours / max_hours) * 100.0, 1) if max_hours > 0.0 else 0.0
    return CarbonFilterWear(
        wear_hours=wear_hours,
        max_hours=max_hours,
        wear_pct=wear_pct,
        status=_classify_akf_status(wear_pct),
    )


@dataclass(frozen=True, slots=True)
class IrrigationLockoutAlert:
    """Active latched irrigation lockout for one zone."""

    subentry_id: str
    zone_name: str
    lockout_key: str


@dataclass(frozen=True, slots=True)
class IrrigationZoneAlertRef:
    """Zone reference for grouped irrigation warnings (offline leak sensor / nutrient drift)."""

    subentry_id: str
    zone_name: str


@dataclass(frozen=True, slots=True)
class CuringBurpAlertJar:
    """Single curing jar currently above its burp RH threshold."""

    subentry_id: str
    jar_name: str
    rh_pct: float | None
    threshold_rh_pct: float


@dataclass(frozen=True, slots=True)
class GrowboxAlertSnapshot:
    """Single domain evaluation of all active growbox P0/P1/maintenance alerts."""

    light_leak_codes: frozenset[str] = frozenset()
    device_fault_reasons: tuple[str, ...] = ()
    growbox_mold: MoldAssessment | None = None
    lung_room_mold: MoldAssessment | None = None
    lung_room_subentry_id: str | None = None
    irrigation_lockouts: tuple[IrrigationLockoutAlert, ...] = ()
    leak_sensor_unavailable_zones: tuple[IrrigationZoneAlertRef, ...] = ()
    reservoir_drift_zones: tuple[IrrigationZoneAlertRef, ...] = ()
    sensor_degraded: bool = False
    curing_burp_jars: tuple[CuringBurpAlertJar, ...] = ()
    carbon_filter_replace: CarbonFilterWear | None = None

    @property
    def lamp_on_in_guarded_dark(self) -> bool:
        """True when the grow light itself is reported ON during a guarded dark period."""
        return "flowering_dark_period_light_on" in self.light_leak_codes


def evaluate_growbox_alerts(
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
) -> GrowboxAlertSnapshot:
    """Evaluate all growbox P0/P1/advisory alerts once as a memoized domain read model."""
    leaks = light_leak_codes(data)
    if data is None:
        return GrowboxAlertSnapshot(light_leak_codes=leaks)

    cache = coord.read_model_cache
    lung_sub = coord.lung_room_subentry
    irr_subs = coord.irrigation_zone_subentries
    jar_subs = coord.curing_container_subentries
    has_exhaust = has_role_binding(coord.entry.data, ActuatorRole.EXHAUST_FAN)
    carbon_installed = bool(
        coord.entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )
    irr_key = tuple(
        (
            sub.subentry_id,
            str(sub.data.get(CONF_ZONE_NAME, sub.title)).strip(),
            (
                (
                    rt.result.state.locked_status,
                    rt.telemetry.leak_sensor_unavailable,
                    rt.result.nutrient_drift_detected,
                    rt.telemetry.ec_ms_cm,
                    rt.telemetry.ph,
                    rt.telemetry.water_temp_c,
                )
                if (rt := data.irrigation_zones.get(sub.subentry_id)) is not None
                else None
            ),
        )
        for sub in irr_subs
    )
    jar_key = tuple(
        (
            sub.subentry_id,
            str(sub.data.get(CONF_CONTAINER_NAME, sub.title)).strip(),
            safe_float(
                sub.data.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT),
                DEFAULT_CURING_JAR_BURP_RH_PCT,
            ),
        )
        for sub in jar_subs
    )
    alerts_key: tuple[object, ...] = (
        data.snapshot.now_utc,
        data.in_startup_grace,
        data.sensor_degraded,
        data.device_fault_reasons,
        data.result.safety_events,
        data.result.curing_burp_container_ids,
        data.result.counters.carbon_filter_wear_hours,
        lung_sub.subentry_id if lung_sub is not None else None,
        has_exhaust,
        carbon_installed,
        irr_key,
        jar_key,
    )
    if (
        cache.alerts_data is data
        and cache.alerts_key == alerts_key
        and cache.alerts_value is not None
    ):
        return cache.alerts_value

    fault_reasons = tuple(data.device_fault_reasons) if device_fault_active(data) else ()

    mold = assess_growbox_mold(data)
    active_mold = mold if mold is not None and mold.at_risk else None

    room_mold = assess_lung_room_mold(data) if lung_sub is not None else None
    active_room_mold = room_mold if room_mold is not None and room_mold.at_risk else None
    lung_sub_id = (
        lung_sub.subentry_id if active_room_mold is not None and lung_sub is not None else None
    )

    lockouts: list[IrrigationLockoutAlert] = []
    leak_unavail: list[IrrigationZoneAlertRef] = []
    drift_zones: list[IrrigationZoneAlertRef] = []
    for irr_sub in irr_subs:
        sid = irr_sub.subentry_id
        rt = data.irrigation_zones.get(sid)
        if rt is None:
            continue
        zone_name = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)).strip()
        if rt.result.state.locked_status is not None:
            lockouts.append(
                IrrigationLockoutAlert(
                    subentry_id=sid,
                    zone_name=zone_name,
                    lockout_key=rt.result.state.locked_status.value,
                )
            )
        elif rt.telemetry.leak_sensor_unavailable:
            leak_unavail.append(IrrigationZoneAlertRef(subentry_id=sid, zone_name=zone_name))
        if reservoir_drift_state(rt):
            drift_zones.append(IrrigationZoneAlertRef(subentry_id=sid, zone_name=zone_name))

    burp_jars: list[CuringBurpAlertJar] = []
    burp_ids = set(data.result.curing_burp_container_ids)
    if burp_ids:
        jar_by_id = {jar.container_id: jar for jar in data.snapshot.curing_containers}
        for jar_sub in jar_subs:
            sid = jar_sub.subentry_id
            if sid not in burp_ids:
                continue
            jar_name = str(jar_sub.data.get(CONF_CONTAINER_NAME, jar_sub.title)).strip()
            jar_snap = jar_by_id.get(sid)
            threshold = safe_float(
                jar_sub.data.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT),
                DEFAULT_CURING_JAR_BURP_RH_PCT,
            )
            burp_jars.append(
                CuringBurpAlertJar(
                    subentry_id=sid,
                    jar_name=jar_name,
                    rh_pct=jar_snap.humidity_pct if jar_snap is not None else None,
                    threshold_rh_pct=threshold,
                )
            )

    wear = compute_carbon_filter_wear(coord.entry, data.result.counters)
    filter_replace = wear if wear is not None and wear.status == "replace" else None

    snapshot = GrowboxAlertSnapshot(
        light_leak_codes=leaks,
        device_fault_reasons=fault_reasons,
        growbox_mold=active_mold,
        lung_room_mold=active_room_mold,
        lung_room_subentry_id=lung_sub_id,
        irrigation_lockouts=tuple(lockouts),
        leak_sensor_unavailable_zones=tuple(leak_unavail),
        reservoir_drift_zones=tuple(drift_zones),
        sensor_degraded=sensor_degraded_active(data),
        curing_burp_jars=tuple(burp_jars),
        carbon_filter_replace=filter_replace,
    )
    cache.alerts_data = data
    cache.alerts_key = alerts_key
    cache.alerts_value = snapshot
    return snapshot


def evaluate_coordinator_harvest_readiness(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
    cfg: ControllerConfig | None = None,
    targets: EffectivePhaseTargets | None = None,
    counters: PersistentCounters | None = None,
    lung_env: ZoneEnvironment | None = None,
    lung_metrics: PsychrometricMetrics | None = None,
) -> HarvestReadinessEvaluation:
    """Evaluate advisory Harvest Readiness once as a memoized shared read model."""
    from ..runs.metrics import compute_run_summary_view

    cache = coord.read_model_cache
    stored = coord.stored_state
    data = coord.data
    resolved_counters = (
        counters
        if counters is not None
        else (data.result.counters if data is not None else stored.counters)
    )
    meta = stored.current_run_metadata
    genetics = entry_genetics(meta.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE))

    resolved_cfg = cfg if cfg is not None else coord.build_controller_config()
    resolved_targets = targets if targets is not None else coord.build_effective_targets()

    lung_sub = coord.lung_room_subentry
    resolved_lung_metrics = (
        lung_metrics
        if lung_metrics is not None
        else (data.result.lung_room_metrics if data is not None else None)
    )
    resolved_lung_env = (
        lung_env
        if lung_env is not None
        else (data.snapshot.lung_room if data is not None else None)
    )
    room_temp = (
        resolved_lung_metrics.air_temp_c
        if resolved_lung_metrics is not None
        else (resolved_lung_env.temperature_c if resolved_lung_env is not None else None)
    )
    room_rh = (
        resolved_lung_metrics.relative_humidity_pct
        if resolved_lung_metrics is not None
        else (resolved_lung_env.relative_humidity_pct if resolved_lung_env is not None else None)
    )

    trichome_key = tuple(
        (item.timestamp_utc, item.run_day, item.trichome_reading)
        for item in stored.current_run_journal
        if item.trichome_reading is not None
    )
    tick_completed_on = data.result.completed_lights_on_time if data is not None else None
    harvest_key: tuple[object, ...] = (
        now_utc,
        local_dt,
        stored.active_phase,
        stored.flower_started_at,
        stored.completed_flower_days,
        stored.harvest_ready_marked,
        meta,
        genetics,
        resolved_counters.run_started_at,
        resolved_counters.phase_started_at,
        resolved_counters.lights_on_shift,
        resolved_cfg.lights_on_time,
        resolved_cfg.pre_dark_purge_minutes,
        resolved_targets.hours_on,
        resolved_targets.lock_light_off,
        tick_completed_on,
        lung_sub is not None,
        room_temp,
        room_rh,
        trichome_key,
    )
    if cache.harvest_key == harvest_key and cache.harvest_value is not None:
        return cache.harvest_value

    view = compute_run_summary_view(
        now=now_utc,
        counters=resolved_counters,
        active_phase=stored.active_phase,
        flower_started_at=stored.flower_started_at,
        completed_flower_days=stored.completed_flower_days,
    )
    resolved_photo = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=resolved_cfg,
        targets=resolved_targets,
        counters=resolved_counters,
    )
    projected_next_lights_on_utc = (
        resolved_photo.next_transition_utc if not resolved_photo.window.is_lights_on else None
    )
    samples = [
        TrichomeSample(
            timestamp_utc=ts_utc,
            run_day=r_day,
            clear_pct=reading.clear_pct,
            cloudy_pct=reading.cloudy_pct,
            amber_pct=reading.amber_pct,
        )
        for ts_utc, r_day, reading in trichome_key
    ]

    evaluation = evaluate_harvest_readiness(
        active_phase=stored.active_phase,
        genetics=genetics,
        run_day=view.total_days,
        flower_day=view.flower_days,
        expected_harvest_day=meta.expected_harvest_day,
        harvest_slot_preference=meta.harvest_slot_preference,
        harvest_ready_marked=stored.harvest_ready_marked,
        trichome_samples=samples,
        now_utc=now_utc,
        local_dt=local_dt,
        lights_on_time=resolved_photo.effective_lights_on_time,
        hours_on=resolved_photo.effective_hours_on,
        lock_light_off=resolved_targets.lock_light_off,
        next_light_transition_utc=projected_next_lights_on_utc,
        has_lung_room=lung_sub is not None,
        lung_room_temp_c=room_temp,
        lung_room_rh_pct=room_rh,
    )
    cache.harvest_key = harvest_key
    cache.harvest_value = evaluation
    return evaluation


def is_harvest_slot_open_one_shot(
    coord: KrautControlCoordinator,
    *,
    now_utc: datetime,
    local_dt: datetime,
) -> tuple[bool, HarvestReadinessEvaluation]:
    """Return ``(is_open_one_shot, evaluation)`` for the ``harvest_slot_open`` binary sensor."""
    ev = evaluate_coordinator_harvest_readiness(coord, now_utc=now_utc, local_dt=local_dt)
    stored = coord.stored_state
    active_end = stored.harvest_slot_active_window_end
    if (
        not ev.slot_trigger_eligible
        or stored.harvest_slot_fired_at is None
        or active_end is None
        or ev.slot_window.window_end_utc is None
    ):
        return False, ev
    # Stay ON only for the single slot window that latched harvest_slot_fired_at (one-shot).
    same_window = abs((ev.slot_window.window_end_utc - active_end).total_seconds()) <= 60.0
    return same_window and now_utc < active_end, ev


@dataclass(frozen=True, slots=True)
class PhasePlanStatus:
    """Resolved phase-plan progress and due state shared by sensors and binary sensors."""

    due: bool
    phase_day: int
    planned_days: int | None
    overdue_days: int
    phase_plan_days: dict[str, int]


def evaluate_phase_plan_status(coord: KrautControlCoordinator) -> PhasePlanStatus:
    """Compute active phase-plan progress and due state once for sensors and binary sensors."""
    state = coord.stored_state
    data = coord.data
    now_utc = data.snapshot.now_utc
    phase_day = days_since(data.result.counters.phase_started_at, now_utc)
    genetics = entry_genetics(
        state.current_run_metadata.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE)
    )
    due, planned_days = is_phase_plan_due(
        active_phase=state.active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=state.current_run_phase_plan,
    )
    resolved = resolve_phase_plan_days(genetics, state.current_run_phase_plan)
    overdue_days = max(0, phase_day - planned_days) if (due and planned_days is not None) else 0
    return PhasePlanStatus(
        due=due,
        phase_day=phase_day,
        planned_days=planned_days,
        overdue_days=overdue_days,
        phase_plan_days={phase.value: resolved[phase] for phase in PLAN_PHASES},
    )
