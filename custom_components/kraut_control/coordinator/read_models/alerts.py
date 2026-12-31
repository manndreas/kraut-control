"""Stability, mold, override, carbon-filter, and growbox alert read models."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final, Literal

from ...bindings import (
    collect_referenced_actuator_entities,
    collect_referenced_sensor_entities,
    has_role_binding,
)
from ...coercion import ensure_utc, is_finite_number, opt_str, safe_float, strict_finite_float
from ...const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_ZONE_NAME,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
)
from ...engine import (
    LIGHT_LEAK_EVENT_CODES,
    ActuatorRole,
    ActuatorStateSnapshot,
    LungRoomStatus,
    PersistentCounters,
    TickResult,
    compute_psychrometrics,
)
from ...identifiers import friendly_entity_name, strip_actuator_role_prefix

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry

    from .. import GrowboxCoordinatorData, KrautControlCoordinator
    from ..irrigation import IrrigationZoneRuntime

__all__ = [
    "LIMITING_SENSOR_UNAVAILABLE",
    "STABILITY_GOOD_MIN",
    "STABILITY_WARN_MIN",
    "CarbonFilterSeverity",
    "CarbonFilterStatus",
    "CarbonFilterWear",
    "ClassifiedStabilityLevel",
    "CuringBurpAlertJar",
    "DeviceFaultAlertItem",
    "GrowboxAlertSnapshot",
    "IrrigationLockoutAlert",
    "IrrigationZoneAlertRef",
    "MoldAssessment",
    "OverrideSummary",
    "StabilityLevel",
    "StabilitySummary",
    "_classify_akf_status",
    "assess_growbox_mold",
    "assess_lung_room_mold",
    "classify_stability_level",
    "collect_override_summary",
    "compute_carbon_filter_wear",
    "device_fault_active",
    "evaluate_growbox_alerts",
    "light_leak_codes",
    "reservoir_drift_state",
    "resolve_stability_summary",
    "sensor_degraded_active",
]

STABILITY_GOOD_MIN: Final = 85.0
STABILITY_WARN_MIN: Final = 70.0
LIMITING_SENSOR_UNAVAILABLE: Final = "sensor_unavailable"

_DEFAULT_STABILITY_FALLBACK: Final = 100.0
_LIGHT_ON_LEAK_CODE: Final = "flowering_dark_period_light_on"
_AKF_WARN_MIN_PCT: Final = 80.0
_AKF_REPLACE_MIN_PCT: Final = 95.0
_AKF_OVERDUE_MIN_PCT: Final = 100.0
_AKF_THRESHOLD_BOUNDARIES: Final[tuple[float, ...]] = (
    _AKF_WARN_MIN_PCT,
    _AKF_REPLACE_MIN_PCT,
    _AKF_OVERDUE_MIN_PCT,
)

type ClassifiedStabilityLevel = Literal["good", "warn", "poor"]
type StabilityLevel = Literal["good", "warn", "poor", "unknown"]
type CarbonFilterStatus = Literal["ok", "warning", "replace"]
type CarbonFilterSeverity = Literal["ok", "warning", "error"]


def _clamp_score(value: object, *, decimals: int) -> float | None:
    """Clamp a finite numeric score to ``[0.0, 100.0]`` rounded to ``decimals``."""
    raw = strict_finite_float(value)
    if raw is None:
        return None
    return round(min(100.0, max(0.0, raw)), decimals) + 0.0


def _resolve_run_avg_raw(counters: PersistentCounters) -> float | None:
    """Return finite non-negative ``run_stability_sum_hours / run_stability_hours``."""
    hours = strict_finite_float(counters.run_stability_hours)
    sum_hours = strict_finite_float(counters.run_stability_sum_hours)
    if hours is None or sum_hours is None or hours <= 0.0 or sum_hours < 0.0:
        return None
    ratio = sum_hours / hours
    return ratio if math.isfinite(ratio) else None


def classify_stability_level(score: float) -> ClassifiedStabilityLevel:
    """Map a finite 0-100 stability score to ``good`` / ``warn`` / ``poor``."""
    if not is_finite_number(score):
        return "poor"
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
    level: StabilityLevel
    """``unknown`` (no tick/EMA yet), ``poor`` (sensors unavailable) or good/warn/poor."""
    run_avg_pct: float | None
    """Run average (0-100, 1 decimal); ``None`` before any stability hours."""
    run_avg_score: float
    """Clamped run average (0-100, 2 decimals), falling back to the EMA (sensor attributes)."""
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
    unavailable, the engine reports ``sensor_unavailable`` as limiting factor, or the persisted
    EMA itself is non-finite.
    """
    run_avg_raw = _resolve_run_avg_raw(counters)
    if run_avg_raw is not None:
        clamped_avg = min(100.0, max(0.0, run_avg_raw))
        run_avg_pct: float | None = round(clamped_avg, 1) + 0.0
        run_avg_score = round(clamped_avg, 2) + 0.0
    else:
        run_avg_pct = None
        ema_fallback = _clamp_score(counters.stability_score_ema, decimals=2)
        # Match PersistentCounters and runs/metrics.py by defaulting corrupt EMA fallbacks to 100.0.
        run_avg_score = ema_fallback if ema_fallback is not None else _DEFAULT_STABILITY_FALLBACK

    if result is None or result.stability_breakdown is None:
        return StabilitySummary(
            None, "unknown", run_avg_pct, run_avg_score, None, None, unavailable=True
        )

    breakdown = result.stability_breakdown
    limiting = breakdown.limiting_factor
    instant = _clamp_score(breakdown.instant_score, decimals=2)
    unavailable = (
        climate_sensors_unavailable
        or result.growbox_metrics is None
        or limiting == LIMITING_SENSOR_UNAVAILABLE
    )
    if unavailable:
        return StabilitySummary(
            None,
            "poor",
            run_avg_pct,
            run_avg_score,
            LIMITING_SENSOR_UNAVAILABLE,
            instant,
            unavailable=True,
        )

    current = _clamp_score(counters.stability_score_ema, decimals=1)
    if current is None:
        return StabilitySummary(
            None, "unknown", run_avg_pct, run_avg_score, limiting, instant, unavailable=True
        )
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
    latched: bool = False

    @property
    def at_risk(self) -> bool:
        """True on condensation risk, active mold hysteresis latch, or finite RH above ceiling."""
        return (
            bool(self.condensation_risk)
            or bool(self.latched)
            or (
                is_finite_number(self.rh_pct)
                and is_finite_number(self.max_rh_pct)
                and self.rh_pct > self.max_rh_pct
            )
        )


def _resolve_mold_leaf_temp(
    mold_temp: float,
    air_temp: float,
    leaf_temp: float | None,
) -> float:
    """Project canopy leaf-air delta onto a cooler mold probe, falling back to ``mold_temp``."""
    if leaf_temp is None:
        return mold_temp
    leaf_delta = leaf_temp - air_temp
    if not math.isfinite(leaf_delta):
        return mold_temp
    projected = mold_temp + leaf_delta
    if not math.isfinite(projected):
        return mold_temp
    return min(mold_temp, projected)


def assess_growbox_mold(data: GrowboxCoordinatorData) -> MoldAssessment | None:
    """Return the tent mold assessment, or ``None`` without valid finite growbox metrics."""
    m = data.result.growbox_metrics
    if m is None:
        return None
    targets = data.snapshot.targets
    base_rh = strict_finite_float(m.relative_humidity_pct)
    air_temp = strict_finite_float(m.air_temp_c)
    dew_point_spread_c = strict_finite_float(m.leaf_dew_point_spread_c)
    max_rh = strict_finite_float(targets.effective_max_rh_pct)
    min_spread = strict_finite_float(targets.min_dew_point_spread_c)
    if (
        base_rh is None
        or air_temp is None
        or dew_point_spread_c is None
        or max_rh is None
        or min_spread is None
    ):
        return None

    gb = data.snapshot.growbox
    # Mirror the engine's conservative P1 mold channel across canopy + lower probes,
    # ignoring non-finite or bool probe artifacts so they never mask or falsify risk.
    probe_rh = strict_finite_float(gb.mold_relative_humidity_pct)
    rh_pct = max(base_rh, probe_rh) if probe_rh is not None else base_rh
    probe_temp = strict_finite_float(gb.mold_temperature_c)
    mold_temp = min(air_temp, probe_temp) if probe_temp is not None else air_temp

    condensation_risk = bool(m.condensation_risk)
    if rh_pct > base_rh or mold_temp < air_temp:
        leaf_temp = strict_finite_float(m.leaf_temp_c)
        mold_leaf_temp = _resolve_mold_leaf_temp(mold_temp, air_temp, leaf_temp)
        mold_psych = compute_psychrometrics(
            mold_temp,
            rh_pct,
            leaf_temp_c=mold_leaf_temp,
            min_dew_point_spread_c=min_spread,
        )
        mold_spread = strict_finite_float(mold_psych.leaf_dew_point_spread_c)
        if mold_spread is not None:
            condensation_risk = condensation_risk or bool(mold_psych.condensation_risk)
            dew_point_spread_c = min(dew_point_spread_c, mold_spread)
    latched = bool(
        data.snapshot.operating_mode.is_active_control
        and data.result.counters.climate_loop.mold_guard_latched
    )
    return MoldAssessment(
        rh_pct=rh_pct,
        max_rh_pct=max_rh,
        condensation_risk=condensation_risk,
        dew_point_spread_c=dew_point_spread_c,
        min_dew_point_spread_c=min_spread,
        latched=latched,
    )


def assess_lung_room_mold(data: GrowboxCoordinatorData) -> MoldAssessment | None:
    """Return the Lung Room mold assessment, or ``None`` without valid finite room metrics."""
    m = data.result.lung_room_metrics
    if m is None:
        return None
    rh_pct = strict_finite_float(m.relative_humidity_pct)
    dew_point_spread_c = strict_finite_float(m.leaf_dew_point_spread_c)
    arb_max_rh = (
        strict_finite_float(data.room_arbitration.effective_max_room_rh_pct)
        if data.room_arbitration is not None
        else None
    )
    max_rh = (
        arb_max_rh
        if arb_max_rh is not None
        else strict_finite_float(data.snapshot.config.lung_room_max_rh_pct)
    )
    # Match engine/controller.py, which always evaluates lung_room_metrics with the standard
    # room dew-point spread rather than the active growbox phase margin (e.g. Propagation 0.5 °C).
    min_spread = float(DEFAULT_MIN_DEW_POINT_SPREAD_C)
    if rh_pct is None or dew_point_spread_c is None or max_rh is None:
        return None
    demand = data.result.lung_room_demand
    latched = bool(
        (
            data.room_arbitration is not None
            and data.room_arbitration.status is LungRoomStatus.MOLD_GUARD
        )
        or (
            demand is not None
            and demand.operating_mode.is_active_control
            and demand.room_mold_breach
        )
    )
    return MoldAssessment(
        rh_pct=rh_pct,
        max_rh_pct=max_rh,
        condensation_risk=bool(m.condensation_risk),
        dew_point_spread_c=dew_point_spread_c,
        min_dew_point_spread_c=min_spread,
        latched=latched,
    )


@dataclass(frozen=True, slots=True)
class OverrideSummary:
    """Active manual holds and autopilot exclusions (tent and Lung Room)."""

    latest_hold_until: datetime | None
    held_entity_ids: tuple[str, ...]
    excluded_entity_ids: tuple[str, ...]


def _is_tz_aware(dt: datetime) -> bool:
    """Return True when ``dt`` carries a concrete UTC offset."""
    return dt.tzinfo is not None and dt.utcoffset() is not None


def _active_manual_hold_utc(act: ActuatorStateSnapshot, now: datetime) -> datetime | None:
    """Return UTC-normalized manual-hold deadline for ``act`` when active at ``now``."""
    until = act.manual_hold_until
    if until is None:
        return None
    until_utc = ensure_utc(until)
    if _is_tz_aware(until):
        return until_utc if act.is_manual_hold_active(now) else None
    return until_utc if until_utc > now else None


def _is_actuator_excluded_active(act: ActuatorStateSnapshot, now: datetime) -> bool:
    """Return True when ``act`` has an active exclusion at ``now`` (TZ-safe)."""
    until = act.excluded_until
    if until is None or _is_tz_aware(until):
        return act.is_excluded_active(now)
    return act.excluded and ensure_utc(until) > now


def _iter_active_room_exclusion_ids(
    room_exclusions: Mapping[str, datetime | None] | Iterable[str],
    now: datetime,
) -> list[str]:
    """Return sorted active Lung-Room exclusion actuator IDs at ``now``."""
    if isinstance(room_exclusions, Mapping):
        return [
            room_act_id
            for room_act_id, room_until in sorted(room_exclusions.items())
            if room_until is None or ensure_utc(room_until) > now
        ]
    # Back-compat for stubs/callers passing a bare set/iterable of entity IDs.
    return sorted(room_exclusions)


def _normalized_entity_id(actuator_id: str) -> str:
    """Strip whitespace and any ``role:`` prefix from an actuator identifier."""
    return strip_actuator_role_prefix(actuator_id.strip())


def _record_unique_id(target: list[str], seen: set[str], entity_id: str) -> None:
    """Append ``entity_id`` once while preserving insertion order."""
    if entity_id not in seen:
        seen.add(entity_id)
        target.append(entity_id)


def _max_datetime(current: datetime | None, candidate: datetime) -> datetime:
    """Return the later of ``current`` and ``candidate``."""
    return candidate if current is None or candidate > current else current


def collect_override_summary(
    data: GrowboxCoordinatorData,
    now_utc: datetime,
) -> OverrideSummary:
    """Collect active manual holds and excluded actuators, deduplicated by entity id."""
    now = ensure_utc(now_utc)
    latest_hold: datetime | None = None
    held_ids: list[str] = []
    held_seen: set[str] = set()
    excluded_ids: list[str] = []
    excluded_seen: set[str] = set()

    for act in data.snapshot.actuators:
        if not (eid := _normalized_entity_id(act.actuator_id)):
            continue
        if (hold_until := _active_manual_hold_utc(act, now)) is not None:
            latest_hold = _max_datetime(latest_hold, hold_until)
            _record_unique_id(held_ids, held_seen, eid)
        if _is_actuator_excluded_active(act, now):
            _record_unique_id(excluded_ids, excluded_seen, eid)

    for room_act_id, room_until in sorted(data.room_manual_holds.items()):
        if not (eid := _normalized_entity_id(room_act_id)):
            continue
        room_until_utc = ensure_utc(room_until)
        if room_until_utc > now:
            latest_hold = _max_datetime(latest_hold, room_until_utc)
            _record_unique_id(held_ids, held_seen, eid)

    for room_act_id in _iter_active_room_exclusion_ids(data.room_exclusions, now):
        if eid := _normalized_entity_id(room_act_id):
            _record_unique_id(excluded_ids, excluded_seen, eid)

    return OverrideSummary(latest_hold, tuple(held_ids), tuple(excluded_ids))


def device_fault_active(data: GrowboxCoordinatorData) -> bool:
    """True when device faults are present outside the startup grace window."""
    return not data.in_startup_grace and bool(data.device_fault_reasons)


def sensor_degraded_active(data: GrowboxCoordinatorData) -> bool:
    """True when sensors are degraded outside the startup grace window."""
    return bool(data.sensor_degraded) and not data.in_startup_grace


def reservoir_drift_state(runtime: IrrigationZoneRuntime) -> bool | None:
    """Return nutrient-drift state for one irrigation zone runtime.

    ``None`` (unknown) when every configured reservoir sensor is offline or non-finite.
    """
    tel = runtime.telemetry
    if (
        strict_finite_float(tel.ec_ms_cm) is None
        and strict_finite_float(tel.ph) is None
        and strict_finite_float(tel.water_temp_c) is None
    ):
        return None
    return bool(runtime.result.nutrient_drift_detected)


def light_leak_codes(data: GrowboxCoordinatorData | None) -> frozenset[str]:
    """Return active dark-period light-leak safety event codes for one tick."""
    if data is None:
        return frozenset()
    return frozenset(
        ev.code for ev in data.result.safety_events if ev.code in LIGHT_LEAK_EVENT_CODES
    )


@dataclass(frozen=True, slots=True)
class CarbonFilterWear:
    """Computed humidity-weighted carbon filter wear summary."""

    wear_hours: float
    max_hours: float
    wear_pct: float
    status: CarbonFilterStatus

    @property
    def display_pct(self) -> int:
        """Floored integer percentage matching frontend ``akfDisplayPercent``."""
        if not is_finite_number(self.wear_pct):
            return 0
        return max(0, math.floor(self.wear_pct))

    @property
    def severity(self) -> CarbonFilterSeverity:
        """Unified AKF severity: ``error`` when overdue (>= 100%), ``warning`` at 80–99%."""
        if not is_finite_number(self.wear_pct):
            return "ok"
        if self.wear_pct >= _AKF_OVERDUE_MIN_PCT:
            return "error"
        if self.wear_pct >= _AKF_WARN_MIN_PCT:
            return "warning"
        return "ok"

    @property
    def alert_severity(self) -> Literal["warning", "error"]:
        """Tier-1 alert severity: ``warning`` (amber) at 95–99% and ``error`` (red) at >= 100%."""
        return (
            "error"
            if is_finite_number(self.wear_pct) and self.wear_pct >= _AKF_OVERDUE_MIN_PCT
            else "warning"
        )


def _classify_akf_status(wear_pct: float) -> CarbonFilterStatus:
    if not is_finite_number(wear_pct):
        return "ok"
    if wear_pct >= _AKF_REPLACE_MIN_PCT:
        return "replace"
    if wear_pct >= _AKF_WARN_MIN_PCT:
        return "warning"
    return "ok"


def compute_carbon_filter_wear(
    entry: ConfigEntry,
    counters: PersistentCounters,
) -> CarbonFilterWear | None:
    """Return wear summary when exhaust + activated-carbon filter are enabled."""
    has_akf = has_role_binding(entry.data, ActuatorRole.EXHAUST_FAN) and bool(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )
    if not has_akf:
        return None
    raw_val = strict_finite_float(counters.carbon_filter_wear_hours)
    raw_hours = raw_val if raw_val is not None and raw_val > 0.0 else 0.0
    max_hours = float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)
    raw_pct = (raw_hours / max_hours) * 100.0
    wear_hours = round(raw_hours, 1) + 0.0
    wear_pct = round(raw_pct, 1) + 0.0
    # Never let 1-decimal rounding push wear across the 80% / 95% / 100% thresholds early.
    for boundary in _AKF_THRESHOLD_BOUNDARIES:
        if raw_pct < boundary <= wear_pct:
            wear_pct = round(boundary - 0.1, 1)
            break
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


_SPECIFIC_SENSOR_FAULT_REASONS: Final[frozenset[str]] = frozenset(
    {
        "sensor_stale",
        "sensor_probe_spread",
        "sensor_unavailable",
        "sensor_implausible",
        "sensor_saturated_rh",
        "sensor_flatline",
        "sensor_implausible_jump",
        "lung_room_sensor_unavailable",
        "lung_room_sensor_stale",
        "lung_room_sensor_implausible",
    }
)
_SPECIFIC_PLAUSIBILITY_FAULT_REASONS: Final[frozenset[str]] = frozenset(
    {
        "sensor_saturated_rh",
        "sensor_flatline",
        "sensor_implausible_jump",
    }
)


@dataclass(frozen=True, slots=True)
class DeviceFaultAlertItem:
    """Single affected entity paired with its friendly name and active fault reasons."""

    entity_id: str
    name: str
    reasons: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class GrowboxAlertSnapshot:
    """Single domain evaluation of all active growbox P0/P1/maintenance alerts."""

    fire_shutdown_active: bool = False
    fire_shutdown_detector_names: tuple[str, ...] = ()
    light_leak_codes: frozenset[str] = frozenset()
    device_fault_reasons: tuple[str, ...] = ()
    device_fault_items: tuple[DeviceFaultAlertItem, ...] = ()
    device_fault_all_affected: bool = False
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
        return _LIGHT_ON_LEAK_CODE in self.light_leak_codes


def _carbon_filter_replace_alert(
    entry: ConfigEntry,
    counters: PersistentCounters,
) -> CarbonFilterWear | None:
    """Return carbon-filter wear summary only when replacement threshold is reached."""
    wear = compute_carbon_filter_wear(entry, counters)
    return wear if wear is not None and wear.status == "replace" else None


def _collect_irrigation_alerts(
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> tuple[
    tuple[IrrigationLockoutAlert, ...],
    tuple[IrrigationZoneAlertRef, ...],
    tuple[IrrigationZoneAlertRef, ...],
]:
    """Collect active lockouts, offline leak sensors, and nutrient-drift zones."""
    lockouts: list[IrrigationLockoutAlert] = []
    leak_unavail: list[IrrigationZoneAlertRef] = []
    drift_zones: list[IrrigationZoneAlertRef] = []
    for irr_sub in coord.irrigation_zone_subentries:
        sid = irr_sub.subentry_id
        rt = data.irrigation_zones.get(sid)
        if rt is None:
            continue
        zone_name = opt_str(irr_sub.data.get(CONF_ZONE_NAME)) or opt_str(irr_sub.title) or ""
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
    return tuple(lockouts), tuple(leak_unavail), tuple(drift_zones)


def _collect_curing_burp_alerts(
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> tuple[CuringBurpAlertJar, ...]:
    """Collect curing jars currently flagged for burping with finite RH readings."""
    burp_ids = set(data.result.curing_burp_container_ids)
    if not burp_ids:
        return ()
    jar_by_id = {jar.container_id: jar for jar in data.snapshot.curing_containers}
    burp_jars: list[CuringBurpAlertJar] = []
    for jar_sub in coord.curing_container_subentries:
        sid = jar_sub.subentry_id
        if sid not in burp_ids:
            continue
        jar_name = opt_str(jar_sub.data.get(CONF_CONTAINER_NAME)) or opt_str(jar_sub.title) or ""
        jar_snap = jar_by_id.get(sid)
        threshold = (
            safe_float(jar_sub.data.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT)
            + 0.0
        )
        burp_jars.append(
            CuringBurpAlertJar(
                subentry_id=sid,
                jar_name=jar_name,
                rh_pct=strict_finite_float(jar_snap.humidity_pct) if jar_snap is not None else None,
                threshold_rh_pct=threshold,
            )
        )
    return tuple(burp_jars)


def _collect_device_fault_alert_items(
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> tuple[tuple[DeviceFaultAlertItem, ...], bool]:
    """Build per-entity named fault items and detect when all bound devices are affected."""
    reasons_by_entity: dict[str, list[str]] = {}
    details = getattr(data, "device_fault_details", ())
    if details:
        for detail in details:
            reason = opt_str(detail.reason)
            if reason is None:
                continue
            for raw_eid in detail.entity_ids:
                eid = opt_str(raw_eid)
                if eid is None:
                    continue
                norm = eid.lower()
                bucket = reasons_by_entity.setdefault(norm, [])
                if reason not in bucket:
                    bucket.append(reason)
    else:
        for raw_eid in getattr(data, "device_fault_entities", ()):
            eid = opt_str(raw_eid)
            if eid is None:
                continue
            reasons_by_entity.setdefault(eid.lower(), [])

    if not reasons_by_entity:
        return (), False

    hass = getattr(coord, "hass", None)
    items: list[DeviceFaultAlertItem] = []
    for eid, raw_reasons in reasons_by_entity.items():
        # Drop generic sensor_degraded / sensor_implausible when a more specific reason applies.
        filtered_list = list(raw_reasons)
        if "sensor_degraded" in filtered_list and any(
            r in _SPECIFIC_SENSOR_FAULT_REASONS for r in filtered_list
        ):
            filtered_list = [r for r in filtered_list if r != "sensor_degraded"]
        if "sensor_implausible" in filtered_list and any(
            r in _SPECIFIC_PLAUSIBILITY_FAULT_REASONS for r in filtered_list
        ):
            filtered_list = [r for r in filtered_list if r != "sensor_implausible"]
        filtered = tuple(filtered_list)
        name = friendly_entity_name(hass, eid) if hass is not None else eid
        items.append(DeviceFaultAlertItem(entity_id=eid, name=name, reasons=filtered))

    bound_entities = {
        eid.lower()
        for eid in (
            collect_referenced_sensor_entities(coord.entry, include_optional_auxiliary=False)
            | collect_referenced_actuator_entities(coord.entry)
        )
        if eid.strip()
    }
    all_affected = len(bound_entities) >= 2 and bound_entities.issubset(reasons_by_entity)
    return tuple(items), all_affected


def _inspect_fire_shutdown_alert(
    coord: KrautControlCoordinator,
) -> tuple[bool, tuple[str, ...]]:
    """Return ``(active, friendly_detector_names)`` for any active P0 fire shutdown."""
    inspect_fn = getattr(coord, "inspect_fire_shutdown_state", None)
    if not callable(inspect_fn):
        return False, ()
    inspection = inspect_fn()
    if not getattr(inspection, "active", False):
        return False, ()
    hass = getattr(coord, "hass", None)
    raw_ids = getattr(inspection, "triggered_by_entities", ()) or ()
    names = tuple(
        friendly_entity_name(hass, eid) if hass is not None else eid
        for raw in raw_ids
        if (eid := opt_str(raw)) is not None
    )
    return True, names


def evaluate_growbox_alerts(
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
) -> GrowboxAlertSnapshot:
    """Evaluate all growbox P0/P1/advisory alerts once as a domain read model."""
    fire_active, fire_detectors = _inspect_fire_shutdown_alert(coord)
    if data is None:
        stored = getattr(coord, "stored_state", None)
        filter_replace = (
            _carbon_filter_replace_alert(coord.entry, stored.counters)
            if stored is not None
            else None
        )
        return GrowboxAlertSnapshot(
            fire_shutdown_active=fire_active,
            fire_shutdown_detector_names=fire_detectors,
            carbon_filter_replace=filter_replace,
        )

    leaks = light_leak_codes(data)
    if device_fault_active(data):
        fault_reasons = tuple(data.device_fault_reasons)
        fault_items, all_affected = _collect_device_fault_alert_items(coord, data)
    else:
        fault_reasons = ()
        fault_items = ()
        all_affected = False

    mold = assess_growbox_mold(data)
    active_mold = mold if mold is not None and mold.at_risk else None

    lung_sub = coord.lung_room_subentry
    active_room_mold: MoldAssessment | None = None
    lung_sub_id: str | None = None
    if lung_sub is not None:
        room_mold = assess_lung_room_mold(data)
        if room_mold is not None and room_mold.at_risk:
            active_room_mold = room_mold
            lung_sub_id = lung_sub.subentry_id

    lockouts, leak_unavail, drift_zones = _collect_irrigation_alerts(coord, data)
    burp_jars = _collect_curing_burp_alerts(coord, data)
    filter_replace = _carbon_filter_replace_alert(coord.entry, data.result.counters)

    return GrowboxAlertSnapshot(
        fire_shutdown_active=fire_active,
        fire_shutdown_detector_names=fire_detectors,
        light_leak_codes=leaks,
        device_fault_reasons=fault_reasons,
        device_fault_items=fault_items,
        device_fault_all_affected=all_affected,
        growbox_mold=active_mold,
        lung_room_mold=active_room_mold,
        lung_room_subentry_id=lung_sub_id,
        irrigation_lockouts=lockouts,
        leak_sensor_unavailable_zones=leak_unavail,
        reservoir_drift_zones=drift_zones,
        sensor_degraded=sensor_degraded_active(data),
        curing_burp_jars=burp_jars,
        carbon_filter_replace=filter_replace,
    )
