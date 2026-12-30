"""Live drying 60/60 equilibrium & curing containers widget payload builder."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...calibration import is_calibration_due, resolve_sensor_calibration
from ...coercion import days_since as _days_since
from ...coercion import ensure_utc as _ensure_utc
from ...coercion import opt_str as _opt_str
from ...coercion import strict_finite_float as _strict_finite_float
from ...const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_SENSOR_CALIBRATIONS,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
    MAX_VALID_RH_PCT,
    MIN_VALID_RH_PCT,
)
from ...coordinator.read_models import (
    collect_curing_container_states,
    entry_genetics,
    resolve_drying_equilibrium_display,
)
from ...engine import (
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GrowthPhase,
    OperatingMode,
    default_phase_plan_days,
    get_phase_profile,
    resolve_phase_plan_days,
)
from ...engine.counters import drying_equilibrium_state
from ...i18n import t_or
from ...telemetry import read_numeric, read_temperature_c
from ..schemas import (
    CuringClimateCheck,
    CuringContainerPayload,
    CuringDryingPayload,
    CuringEquilibriumState,
    CuringJarRhStatus,
    CuringOverviewPayload,
    NumberBand,
)
from .common import WidgetContext, classify_band_value, resolve_widget_context

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator

_TYPICAL_DRYING_DAYS_BAND: Final[NumberBand] = (10.0, 14.0)
_CURING_TOO_DRY_RH_PCT: Final[float] = float(DEFAULT_CURING_JAR_MIN_RH_PCT)
_DRYING_EQUILIBRIUM_RH_BAND: Final[NumberBand] = (
    float(DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT),
    float(DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT),
)
_DEFAULT_CURING_RH_BAND: Final[NumberBand] = (
    get_phase_profile(GrowthPhase.CURING).target_rh_pct.low,
    get_phase_profile(GrowthPhase.CURING).target_rh_pct.high,
)


def _finite_float(value: object) -> float | None:
    """Return finite non-bool float normalized so ``-0.0`` becomes ``0.0``, else ``None``."""
    parsed = _strict_finite_float(value)
    return parsed + 0.0 if parsed is not None else None


def _round1(value: float) -> float:
    """Round a finite float to 1 decimal place and normalize ``-0.0`` to ``0.0``."""
    return round(value, 1) + 0.0


def _opt_round1(value: float | None) -> float | None:
    """Round an optional finite float to 1 decimal place without ``-0.0``."""
    return _round1(value) if value is not None else None


def _normalize_band(
    low: float,
    high: float,
    *,
    fallback: NumberBand,
) -> NumberBand:
    """Return ordered finite ``(low, high)`` rounded to 1 decimal, falling back if non-finite."""
    safe_low = _finite_float(low)
    safe_high = _finite_float(high)
    if safe_low is None or safe_high is None:
        return (_round1(fallback[0]), _round1(fallback[1]))
    if safe_low > safe_high:
        safe_low, safe_high = safe_high, safe_low
    return (_round1(safe_low), _round1(safe_high))


def _format_utc_iso(value: datetime | None) -> str | None:
    """Normalize an optional ``datetime`` to a UTC ISO-8601 string."""
    return _ensure_utc(value).isoformat() if value is not None else None


def _resolve_effective_targets(
    coord: KrautControlCoordinator,
    *,
    active_phase: GrowthPhase,
    operating_mode: OperatingMode,
) -> EffectivePhaseTargets:
    """Return active phase targets, rebuilding if stored phase or mode moved ahead of last tick."""
    targets = coord.effective_targets()
    if targets.phase is not active_phase or targets.is_manual_targets != (
        operating_mode is OperatingMode.MANUAL
    ):
        return coord.build_effective_targets()
    return targets


def _classify_climate_check(
    *,
    value: float | None,
    low: float,
    high: float,
    unit: str,
    entity_id: str | None,
) -> CuringClimateCheck:
    """Serialize one compact drying 60/60 target-band climate check chip."""
    safe_val = _finite_float(value)
    safe_low = _finite_float(low)
    safe_high = _finite_float(high)
    clean_eid = _opt_str(entity_id)
    if safe_low is None or safe_high is None:
        return {
            "value": _opt_round1(safe_val),
            "band": (0.0, 0.0),
            "unit": unit,
            "status": "unavailable",
            "entity_id": clean_eid,
        }
    if safe_low > safe_high:
        safe_low, safe_high = safe_high, safe_low
    rounded, low_r, high_r, status = classify_band_value(
        safe_val, low=safe_low, high=safe_high, decimals=1
    )
    return {
        "value": _opt_round1(rounded),
        "band": (low_r + 0.0, high_r + 0.0),
        "unit": unit,
        "status": status,
        "entity_id": clean_eid,
    }


def _classify_jar_rh_status(
    *,
    humidity_pct: float | None,
    target_low: float,
    target_high: float,
    burp_needed: bool,
) -> CuringJarRhStatus:
    """Classify curing container humidity with ``burp_needed`` as single burp-alert source."""
    safe_rh = _finite_float(humidity_pct)
    if safe_rh is None:
        return "unavailable"
    if burp_needed:
        return "burp_needed"
    low_r, high_r = _normalize_band(
        target_low,
        target_high,
        fallback=_DEFAULT_CURING_RH_BAND,
    )
    rounded = _round1(safe_rh)
    if rounded > high_r:
        return "elevated"
    if rounded >= low_r:
        return "in_band"
    if rounded >= _CURING_TOO_DRY_RH_PCT:
        return "dry"
    return "too_dry"


def _build_drying_payload(
    ctx: WidgetContext,
    *,
    phase_day: int,
    data: GrowboxCoordinatorData | None,
    eq_hours: float,
    eff_targets: EffectivePhaseTargets,
) -> CuringDryingPayload:
    """Serialize Drying 60/60 equilibrium readiness and live target checks."""
    if data is not None:
        reached: bool | None = data.result.drying_equilibrium_reached
        # Consume the engine's canonical flag so UI status never contradicts equilibrium resets.
        active_moisture_intervention = bool(data.result.active_moisture_intervention)
        grow_metrics = data.result.growbox_metrics
    else:
        reached = None
        active_moisture_intervention = False
        grow_metrics = None

    eq = resolve_drying_equilibrium_display(raw_hours=eq_hours, reached=reached)

    if grow_metrics is not None:
        raw_temp_c = _finite_float(grow_metrics.air_temp_c)
        raw_rh_pct = _finite_float(grow_metrics.relative_humidity_pct)
    else:
        raw_temp_c = None
        raw_rh_pct = None
    canopy_rh_pct = _opt_round1(raw_rh_pct)

    # Classify equilibrium against unrounded raw_rh_pct to match engine/tick_status.py exactly.
    eq_state: CuringEquilibriumState = drying_equilibrium_state(
        raw_rh_pct,
        ready=eq.ready,
        active_moisture_intervention=active_moisture_intervention,
    )

    # Drying runs 0/24 dark (is_lights_on=False), so the controller regulates against night_temp_c.
    # If an axis is disabled in Manual mode, compare against the built-in 60/60 drying benchmark.
    drying_ref = get_phase_profile(GrowthPhase.DRYING)
    raw_temp_band = (
        eff_targets.night_temp_c if eff_targets.control_temperature else drying_ref.night_temp_c
    )
    raw_rh_band = eff_targets.target_rh_pct if eff_targets.control_rh else drying_ref.target_rh_pct
    temp_low, temp_high = _normalize_band(
        raw_temp_band.low,
        raw_temp_band.high,
        fallback=(drying_ref.night_temp_c.low, drying_ref.night_temp_c.high),
    )
    rh_low, rh_high = _normalize_band(
        raw_rh_band.low,
        raw_rh_band.high,
        fallback=(drying_ref.target_rh_pct.low, drying_ref.target_rh_pct.high),
    )

    stored = ctx.coordinator.stored_state
    # Strip whitespace-only run metadata so blank strings do not shadow config-entry genetics.
    genetics = entry_genetics(
        _opt_str(stored.current_run_metadata.genetics_type)
        or ctx.entry.data.get(CONF_GENETICS_TYPE)
    )
    default_drying_days = default_phase_plan_days(genetics)[GrowthPhase.DRYING]
    planned_drying_days = resolve_phase_plan_days(genetics, stored.current_run_phase_plan)[
        GrowthPhase.DRYING
    ]
    return {
        "drying_day": phase_day,
        "typical_days_band": _TYPICAL_DRYING_DAYS_BAND,
        "planned_drying_days": planned_drying_days,
        "planned_drying_is_custom": planned_drying_days != default_drying_days,
        "equilibrium_hours": eq.hours,
        "equilibrium_target_hours": eq.target_hours,
        "equilibrium_pct": eq.pct,
        "equilibrium_ready": eq.ready,
        "equilibrium_state": eq_state,
        "equilibrium_rh_band": _DRYING_EQUILIBRIUM_RH_BAND,
        "canopy_rh_pct": canopy_rh_pct,
        "temp_check": _classify_climate_check(
            value=raw_temp_c,
            low=temp_low,
            high=temp_high,
            unit="°C",
            entity_id=ctx.entity_id("canopy_temperature"),
        ),
        "rh_check": _classify_climate_check(
            value=raw_rh_pct,
            low=rh_low,
            high=rh_high,
            unit="%",
            entity_id=ctx.entity_id("canopy_humidity"),
        ),
        "equilibrium_entity_id": _opt_str(ctx.entity_id("drying_equilibrium_ready")),
    }


def _serialize_container(
    ctx: WidgetContext,
    *,
    sub: ConfigSubentry,
    snap: CuringContainerSnapshot,
    burp_needed: bool,
    target_low: float,
    target_high: float,
    last_burped_at: str | None,
    now_utc: datetime | None = None,
) -> CuringContainerPayload:
    """Serialize one curing jar or Grove Bag subentry row."""
    sid = sub.subentry_id
    safe_hum = _finite_float(snap.humidity_pct)
    safe_temp = _finite_float(snap.temperature_c)
    raw_burp = _finite_float(snap.burp_alert_rh_pct)
    burp_threshold = _round1(
        raw_burp
        if (raw_burp is not None and MIN_VALID_RH_PCT <= raw_burp <= MAX_VALID_RH_PCT)
        else float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    )
    band_low, band_high = _normalize_band(
        target_low,
        target_high,
        fallback=_DEFAULT_CURING_RH_BAND,
    )
    # Keep burp_needed false when humidity is unavailable/non-finite so pill and banner agree.
    effective_burp_needed = bool(burp_needed) and safe_hum is not None
    raw_rh_eid = _opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
    temp_eid = _opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))
    hum_eid = _opt_str(ctx.entity_id("curing_jar_humidity", subentry_id=sid)) or raw_rh_eid
    burp_eid = _opt_str(ctx.entity_id("curing_burp_needed", subentry_id=sid))
    name = (
        _opt_str(snap.name)
        or _opt_str(sub.data.get(CONF_CONTAINER_NAME))
        or _opt_str(sub.title)
        or sid
    )

    # Classify from safe_hum and canonical burp_needed so pill status never contradicts burp_needed.
    rh_status = _classify_jar_rh_status(
        humidity_pct=safe_hum,
        target_low=band_low,
        target_high=band_high,
        burp_needed=effective_burp_needed,
    )

    payload: CuringContainerPayload = {
        "container_id": sid,
        "name": name,
        "humidity_pct": _opt_round1(safe_hum),
        "temperature_c": _opt_round1(safe_temp),
        "has_temp_sensor": temp_eid is not None,
        "target_rh_band": (band_low, band_high),
        "burp_alert_rh_pct": burp_threshold,
        "burp_needed": effective_burp_needed,
        "rh_status": rh_status,
        "last_burped_at": _opt_str(last_burped_at),
        "entities": {
            "humidity": hum_eid,
            "burp_needed": burp_eid,
            "temperature": temp_eid,
        },
    }
    raw_cals = ctx.entry.options.get(CONF_SENSOR_CALIBRATIONS)
    rh_cal = resolve_sensor_calibration(raw_cals, raw_rh_eid, metric="rh")
    temp_cal = resolve_sensor_calibration(raw_cals, temp_eid, metric="temp")
    if rh_cal is not None or temp_cal is not None:
        ref_utc = _ensure_utc(now_utc) if now_utc is not None else _ensure_utc(dt_util.utcnow())
        today = dt_util.as_local(ref_utc).date()
        due = False
        if rh_cal is not None:
            raw_rh = read_numeric(
                ctx.hass,
                raw_rh_eid,
                now_utc=ref_utc,
                max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
            )
            plausible_raw_rh = (
                raw_rh
                if (raw_rh is not None and MIN_VALID_RH_PCT <= raw_rh <= MAX_VALID_RH_PCT)
                else None
            )
            payload["rh_raw_pct"] = _opt_round1(plausible_raw_rh)
            payload["rh_calibration_offset"] = rh_cal.offset
            due = due or is_calibration_due(rh_cal.calibrated_at, today=today)
        if temp_cal is not None:
            raw_temp = read_temperature_c(
                ctx.hass,
                temp_eid,
                now_utc=ref_utc,
                max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
            )
            payload["temp_raw_c"] = _opt_round1(raw_temp)
            payload["temp_calibration_offset"] = temp_cal.offset
            due = due or is_calibration_due(temp_cal.calibrated_at, today=today)
        payload["calibration_due"] = due
    return payload


def build_curing_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> CuringOverviewPayload:
    """Build live drying 60/60 & curing containers payload for ``curing-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "containers": [],
        }

    coord = ctx.coordinator
    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    # Use live wall-clock time so server_now_utc, jar staleness, and phase_day never lag behind ticks.
    now_utc = _ensure_utc(dt_util.utcnow())
    counters = data.result.counters if data is not None else stored.counters
    phase_day = _days_since(counters.phase_started_at, now_utc)

    eff_targets = _resolve_effective_targets(
        coord,
        active_phase=active_phase,
        operating_mode=operating_mode,
    )
    drying_payload: CuringDryingPayload | None = None
    if active_phase is GrowthPhase.DRYING:
        drying_payload = _build_drying_payload(
            ctx,
            phase_day=phase_day,
            data=data,
            eq_hours=counters.drying_equilibrium_hours,
            eff_targets=eff_targets,
        )

    # Sealed jars/Grove Bags always use the built-in curing jar band (58-62%) when Manual mode
    # overrides tent climate so a manual tent RH setpoint never misclassifies curing containers.
    curing_low, curing_high = (
        _normalize_band(
            eff_targets.target_rh_pct.low,
            eff_targets.target_rh_pct.high,
            fallback=_DEFAULT_CURING_RH_BAND,
        )
        if (active_phase is GrowthPhase.CURING and not eff_targets.is_manual_targets)
        else _DEFAULT_CURING_RH_BAND
    )
    container_rows = collect_curing_container_states(hass, coord, data, now_utc)
    containers: list[CuringContainerPayload] = [
        _serialize_container(
            ctx,
            sub=sub,
            snap=snap,
            burp_needed=burp_needed,
            target_low=curing_low,
            target_high=curing_high,
            last_burped_at=_format_utc_iso(stored.curing_last_burped.get(sub.subentry_id)),
            now_utc=now_utc,
        )
        for sub, snap, burp_needed in container_rows
    ]

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": ctx.entry.entry_id,
        "growbox": ctx.growbox,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": phase_day,
        "operating_mode": operating_mode.value,
        "status_entity_id": _opt_str(ctx.entity_id("status")),
        "journal_path": _opt_str(ctx.nav_paths().journal_path),
        "server_now_utc": now_utc.isoformat(),
        "drying": drying_payload,
        "containers": containers,
        "burp_needed_count": sum(1 for c in containers if c["burp_needed"]),
    }
