"""Stability, mold, override, carbon-filter, and growbox alert read models."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from ...bindings import has_role_binding
from ...coercion import safe_float
from ...const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_ZONE_NAME,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
)
from ...engine import (
    LIGHT_LEAK_EVENT_CODES,
    ActuatorRole,
    PersistentCounters,
    TickResult,
    compute_psychrometrics,
)
from ...identifiers import strip_actuator_role_prefix

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry

    from .. import GrowboxCoordinatorData, KrautControlCoordinator
    from ..irrigation import IrrigationZoneRuntime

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
            None,
            "poor",
            run_avg_pct,
            run_avg_score,
            LIMITING_SENSOR_UNAVAILABLE,
            instant,
            unavailable=True,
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
        if act.is_manual_hold_active(now_utc) and act.manual_hold_until is not None:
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
type CarbonFilterSeverity = Literal["ok", "warning", "error"]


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
        if not math.isfinite(self.wear_pct):
            return 0
        return max(0, math.floor(self.wear_pct))

    @property
    def severity(self) -> CarbonFilterSeverity:
        """Unified AKF severity: ``error`` when overdue (>= 100%), ``warning`` at 80–99%."""
        if self.wear_pct >= 100.0:
            return "error"
        if self.wear_pct >= 80.0:
            return "warning"
        return "ok"

    @property
    def alert_severity(self) -> Literal["warning", "error"]:
        """Tier-1 alert severity: ``warning`` (amber) at 95–99% and ``error`` (red) at >= 100%."""
        return "error" if self.wear_pct >= 100.0 else "warning"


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
    raw_hours = (
        counters.carbon_filter_wear_hours
        if math.isfinite(counters.carbon_filter_wear_hours)
        else 0.0
    )
    raw_hours = max(0.0, raw_hours)
    max_hours = float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)
    raw_pct = (raw_hours / max_hours) * 100.0 if max_hours > 0.0 else 0.0
    wear_hours = round(raw_hours, 1)
    wear_pct = round(raw_pct, 1)
    # Never let 1-decimal rounding push wear across the 80% / 95% / 100% thresholds early.
    for boundary in (80.0, 95.0, 100.0):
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
    """Evaluate all growbox P0/P1/advisory alerts once as a domain read model."""
    leaks = light_leak_codes(data)
    if data is None:
        stored = getattr(coord, "stored_state", None)
        wear = (
            compute_carbon_filter_wear(coord.entry, stored.counters) if stored is not None else None
        )
        filter_replace = wear if wear is not None and wear.status == "replace" else None
        return GrowboxAlertSnapshot(
            light_leak_codes=leaks,
            carbon_filter_replace=filter_replace,
        )

    lung_sub = coord.lung_room_subentry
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
    for irr_sub in coord.irrigation_zone_subentries:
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
        for jar_sub in coord.curing_container_subentries:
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

    return GrowboxAlertSnapshot(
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
