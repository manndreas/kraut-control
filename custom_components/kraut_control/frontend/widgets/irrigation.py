"""Live irrigation & root-zone widget payload builder."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...coercion import ensure_utc as _ensure_utc
from ...coercion import is_strict_int as _is_strict_int
from ...coercion import opt_str as _opt_str
from ...coercion import strict_finite_float as _strict_finite_float
from ...const import (
    CONF_EC_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_PH_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAX_EC_MS_CM,
    DEFAULT_MAX_PH,
    DEFAULT_MAX_WATER_TEMP_C,
    DEFAULT_MIN_EC_MS_CM,
    DEFAULT_MIN_PH,
    DEFAULT_MIN_WATER_TEMP_C,
)
from ...coordinator.irrigation import (
    IrrigationZoneRuntime,
    irrigation_zone_config_from_subentry,
)
from ...engine import (
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    SubstrateType,
    has_custom_vwc_band,
    resolve_zone_vwc_band,
)
from ...engine.irrigation import effective_pulse_seconds, next_eligible_interval_utc
from ...entity_state import is_missing_or_unavailable
from ...i18n import format_number, t_or, t_section
from ...runs.entry_runs import is_irrigation_lockout_condition_active
from ...telemetry import read_binary
from ..schemas import (
    IrrigationMetricReading,
    IrrigationOverviewPayload,
    IrrigationSeverity,
    IrrigationZonePayload,
    NumberBand,
)
from .common import WidgetContext, classify_band_value, resolve_widget_context

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator

_MIN_VALID_VWC_PCT: Final = 0.0
_MAX_VALID_VWC_PCT: Final = 100.0
_NO_IRRIGATION_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)
_LOCKED_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.LOCKED_FIRE,
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    }
)
_WARNING_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
        IrrigationZoneStatus.SENSOR_UNAVAILABLE,
    }
)
_PULSING_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.PULSING,
        IrrigationZoneStatus.MANUAL_PULSE,
    }
)
_INFO_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.SOAKING,
        IrrigationZoneStatus.DARK_WINDOW_BLOCKED,
        IrrigationZoneStatus.STANDBY,
    }
)
_NON_SCHEDULABLE_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.STANDBY,
        IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
        IrrigationZoneStatus.SENSOR_UNAVAILABLE,
    }
)


@dataclass(frozen=True, slots=True)
class _ZoneRuntimeInputs:
    """Resolved live-or-fallback status, state, telemetry, and advisor fields for one zone."""

    status: IrrigationZoneStatus
    state: IrrigationZonePersistentState
    target_vwc_band: NumberBand
    vwc_pct: float | None
    nutrient_drift: bool
    advisor_recommendation: str | None
    next_transition_utc: datetime | None
    ec_ms_cm: float | None
    ph: float | None
    water_temp_c: float | None


@dataclass(frozen=True, slots=True)
class _ZoneSafetyState:
    """Resolved live safety sensor flags and lockout-clearing state for one zone."""

    leak_detected: bool
    leak_sensor_unavailable: bool
    reservoir_empty: bool
    reservoir_sensor_unavailable: bool
    actuator_unavailable: bool
    actuator_excluded: bool
    lockout_condition_active: bool


def _finite_float(value: object) -> float | None:
    """Return finite non-bool float normalized so ``-0.0`` becomes ``0.0``, else ``None``."""
    parsed = _strict_finite_float(value)
    return parsed + 0.0 if parsed is not None else None


def _non_negative_finite(value: object) -> float:
    """Return finite non-negative float (normalizing ``-0.0``), falling back to ``0.0``."""
    parsed = _finite_float(value)
    return parsed if (parsed is not None and parsed > 0.0) else 0.0


def _round1(value: float) -> float:
    """Round a finite float to 1 decimal place and normalize ``-0.0`` to ``0.0``."""
    return round(value, 1) + 0.0


def _safe_non_negative_int(value: object) -> int:
    """Return non-negative strict ``int`` (rejecting ``bool``), else ``0``."""
    return max(0, value) if _is_strict_int(value) else 0


def _sanitize_vwc_pct(value: object) -> float | None:
    """Return finite VWC within physical ``[0, 100]%`` rounded to 1 decimal, else ``None``."""
    parsed = _finite_float(value)
    if parsed is None or not (_MIN_VALID_VWC_PCT <= parsed <= _MAX_VALID_VWC_PCT):
        return None
    return _round1(parsed)


def _normalize_band(
    low: float,
    high: float,
    *,
    fallback_low: float,
    fallback_high: float,
) -> tuple[float, float]:
    """Return ordered finite ``(low, high)`` bounds, falling back per side if non-finite."""
    safe_low = _finite_float(low)
    safe_high = _finite_float(high)
    lo = safe_low if safe_low is not None else fallback_low
    hi = safe_high if safe_high is not None else fallback_high
    if lo > hi:
        lo, hi = hi, lo
    return lo + 0.0, hi + 0.0


def _format_utc_iso(value: datetime | None) -> str | None:
    """Normalize an optional ``datetime`` to a UTC ISO-8601 string."""
    return _ensure_utc(value).isoformat() if value is not None else None


def _compute_daily_budget_pct(daily_runtime_s: float, daily_max_s: float) -> float:
    """Compute finite daily-budget percentage, capping float overflow to ``100.0``."""
    if daily_max_s <= 0.0 or daily_runtime_s <= 0.0:
        return 0.0
    raw_pct = (daily_runtime_s / daily_max_s) * 100.0
    if not math.isfinite(raw_pct):
        return 100.0
    return _round1(raw_pct)


def _status_severity(status: IrrigationZoneStatus) -> IrrigationSeverity:
    """Classify an irrigation zone status into its semantic widget severity."""
    if status in _LOCKED_STATUSES:
        return "error"
    if status in _WARNING_STATUSES:
        return "warning"
    if status in _PULSING_STATUSES:
        return "active"
    if status in _INFO_STATUSES:
        return "info"
    return "ok"


def _build_metric_reading(
    *,
    configured_sensor: str | None,
    entity_id: str | None,
    value: float | None,
    min_val: float,
    max_val: float,
    default_min: float,
    default_max: float,
    unit: str,
    decimals: int,
) -> IrrigationMetricReading | None:
    """Serialize one optional reservoir metric when a sensor is configured."""
    clean_sensor = _opt_str(configured_sensor)
    if clean_sensor is None:
        return None
    safe_min, safe_max = _normalize_band(
        min_val,
        max_val,
        fallback_low=default_min,
        fallback_high=default_max,
    )
    rounded, rounded_min, rounded_max, status = classify_band_value(
        value, low=safe_min, high=safe_max, decimals=decimals
    )
    return {
        "value": rounded,
        "min": rounded_min,
        "max": rounded_max,
        "unit": unit,
        "status": status,
        "entity_id": _opt_str(entity_id) or clean_sensor,
    }


def _format_advisor_recommendation(
    *,
    irr_labels: Mapping[str, str],
    reason_key: str | None,
    pulse_seconds: float | None,
    fallback: str | None,
) -> str | None:
    """Format an Advisor watering suggestion cleanly in the active UI language."""
    clean_reason = _opt_str(reason_key)
    safe_pulse = _finite_float(pulse_seconds)
    if clean_reason is not None and safe_pulse is not None and safe_pulse > 0.0:
        reason_label = irr_labels.get(f"advisor_reason_{clean_reason}", clean_reason)
        return irr_labels["advisor_action"].format(
            seconds=max(1, round(safe_pulse)),
            reason=reason_label,
        )
    return _opt_str(fallback)


def _format_mode_label(
    cfg: IrrigationZoneConfig,
    *,
    irr_labels: Mapping[str, str],
    language: str,
) -> str:
    """Format the localized irrigation mode label for one zone."""
    if cfg.mode is IrrigationMode.MOISTURE_AUTOPILOT:
        return irr_labels["mode_moisture_autopilot"]
    raw_interval = _finite_float(cfg.interval_hours)
    safe_interval = (
        raw_interval
        if (raw_interval is not None and raw_interval > 0.0)
        else float(DEFAULT_INTERVAL_HOURS)
    )
    return irr_labels["mode_interval"].format(hours=format_number(safe_interval, language))


def _compute_next_interval_iso(
    *,
    now_utc: datetime,
    last_watered_utc: datetime,
    interval_hours: float,
    substrate: SubstrateType,
    coord_data: GrowboxCoordinatorData | None,
    coord: KrautControlCoordinator | None = None,
) -> str | None:
    """Return next eligible automatic interval timestamp (engine-owned window rule)."""
    safe_now_utc = _ensure_utc(now_utc)
    safe_last_utc = _ensure_utc(last_watered_utc)
    safe_interval_h = _finite_float(interval_hours)
    if safe_interval_h is None or safe_interval_h <= 0.0:
        return None
    if coord_data is None:
        try:
            candidate_utc = safe_last_utc + timedelta(hours=safe_interval_h)
        except OverflowError:
            return None
        eval_utc = candidate_utc if candidate_utc > safe_now_utc else safe_now_utc
        return eval_utc.isoformat()
    targets = coord_data.snapshot.targets
    if coord is not None:
        resolved_photo = coord.resolve_effective_photoperiod(safe_now_utc)
        lights_on_time = resolved_photo.effective_lights_on_time
        hours_on = resolved_photo.effective_hours_on
    else:
        lights_on_time = coord_data.snapshot.config.lights_on_time
        hours_on = targets.hours_on
    try:
        result = next_eligible_interval_utc(
            now_utc=safe_now_utc,
            last_watered_utc=safe_last_utc,
            interval_hours=safe_interval_h,
            substrate=substrate,
            lights_on_time=lights_on_time,
            hours_on=hours_on,
            lock_light_off=targets.lock_light_off,
            to_local=dt_util.as_local,
        )
    except OverflowError:
        return None
    return _format_utc_iso(result)


def _is_actuator_unavailable(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    actuator_id: str | None,
) -> bool:
    """Return True when the zone pump/valve or any composite helper entity is offline."""
    clean_id = _opt_str(actuator_id)
    if clean_id is None:
        return False
    adapter = coord.adapters.get(clean_id)
    watched_ids = adapter.watched_entity_ids if adapter is not None else (clean_id,)
    return any(is_missing_or_unavailable(hass, eid) for eid in watched_ids)


def _is_lockout_condition_active(
    ctx: WidgetContext,
    *,
    zone_id: str,
    status: IrrigationZoneStatus,
    is_locked: bool,
    leak_detected: bool,
    leak_sensor_unavailable: bool,
    reservoir_empty: bool,
    reservoir_sensor_unavailable: bool,
) -> bool:
    """Return True when active or offline safety sensors block clearing a zone lockout."""
    if not is_locked:
        return False
    # Delegate live HA sensor checks to runs/entry_runs.py, then apply matching fail-closed
    # checks to telemetry fallbacks when a safety sensor is not configured in entry data.
    if is_irrigation_lockout_condition_active(ctx.hass, ctx.entry, zone_id, status):
        return True
    if leak_detected:
        return True
    if status is IrrigationZoneStatus.LOCKED_LEAK:
        return leak_sensor_unavailable
    if status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR:
        return reservoir_empty or reservoir_sensor_unavailable
    return False


def _resolve_zone_safety_state(
    ctx: WidgetContext,
    *,
    sub: ConfigSubentry,
    rt: IrrigationZoneRuntime | None,
    status: IrrigationZoneStatus,
    is_locked: bool,
    actuator_id: str | None,
    now_utc: datetime,
) -> _ZoneSafetyState:
    """Resolve live safety flags aligned with ``entry_runs`` and ``coordinator.irrigation``."""
    hass = ctx.hass
    coord = ctx.coordinator
    leak_eid = _opt_str(ctx.entry.options.get(CONF_LEAK_SENSOR))
    res_eid = _opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR))

    # Prefer live HA binary-sensor state whenever a safety sensor is configured so UI
    # gates match coordinator/irrigation.py and runs/entry_runs.py between ticks too.
    if leak_eid is not None:
        leak_detected = read_binary(hass, leak_eid)
        leak_sensor_unavailable = is_missing_or_unavailable(hass, leak_eid)
    elif rt is not None:
        leak_detected = bool(rt.telemetry.leak_detected)
        leak_sensor_unavailable = bool(rt.telemetry.leak_sensor_unavailable)
    else:
        leak_detected = False
        leak_sensor_unavailable = False

    if res_eid is not None:
        reservoir_empty = read_binary(hass, res_eid)
        reservoir_sensor_unavailable = is_missing_or_unavailable(hass, res_eid)
    elif rt is not None:
        reservoir_empty = bool(rt.telemetry.reservoir_empty)
        reservoir_sensor_unavailable = False
    else:
        reservoir_empty = False
        reservoir_sensor_unavailable = False

    actuator_unavailable = _is_actuator_unavailable(hass, coord, actuator_id)
    actuator_excluded = bool(
        actuator_id is not None and coord.override_tracker.is_excluded(actuator_id, now_utc=now_utc)
    )
    lockout_condition_active = _is_lockout_condition_active(
        ctx,
        zone_id=sub.subentry_id,
        status=status,
        is_locked=is_locked,
        leak_detected=leak_detected,
        leak_sensor_unavailable=leak_sensor_unavailable,
        reservoir_empty=reservoir_empty,
        reservoir_sensor_unavailable=reservoir_sensor_unavailable,
    )
    return _ZoneSafetyState(
        leak_detected=leak_detected,
        leak_sensor_unavailable=leak_sensor_unavailable,
        reservoir_empty=reservoir_empty,
        reservoir_sensor_unavailable=reservoir_sensor_unavailable,
        actuator_unavailable=actuator_unavailable,
        actuator_excluded=actuator_excluded,
        lockout_condition_active=lockout_condition_active,
    )


def _resolve_pulse_end_iso(
    *,
    status: IrrigationZoneStatus,
    z_state: IrrigationZonePersistentState,
    next_trans: datetime | None,
    safe_pulse_s: float,
) -> str | None:
    """Resolve active pulse end timestamp in UTC ISO-8601, handling overflow safely."""
    if status not in _PULSING_STATUSES:
        return None
    if next_trans is not None:
        return _format_utc_iso(next_trans)
    if z_state.pulse_started_at is None:
        return None
    raw_target = _finite_float(z_state.pulse_target_seconds)
    dur = raw_target if (raw_target is not None and raw_target > 0.0) else safe_pulse_s
    try:
        return (_ensure_utc(z_state.pulse_started_at) + timedelta(seconds=dur)).isoformat()
    except OverflowError:
        return None


def _resolve_zone_timing_isos(
    *,
    cfg: IrrigationZoneConfig,
    status: IrrigationZoneStatus,
    z_state: IrrigationZonePersistentState,
    next_trans: datetime | None,
    coord: KrautControlCoordinator,
    now_utc: datetime,
    operating_mode: OperatingMode,
    can_schedule_next_interval: bool,
    safe_pulse_s: float,
) -> tuple[str | None, str | None, str | None, str | None]:
    """Compute ``(pulse_ends_at, soak_until, last_watered, next_interval_at)`` ISO timestamps."""
    pulse_ends_at_iso = _resolve_pulse_end_iso(
        status=status,
        z_state=z_state,
        next_trans=next_trans,
        safe_pulse_s=safe_pulse_s,
    )
    soak_until_iso = (
        _format_utc_iso(next_trans if next_trans is not None else z_state.soak_until)
        if status is IrrigationZoneStatus.SOAKING
        else None
    )
    last_watered_iso = _format_utc_iso(z_state.last_completed_watering_at)
    next_interval_at_iso = (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=z_state.last_completed_watering_at,
            interval_hours=cfg.interval_hours,
            substrate=cfg.substrate,
            coord_data=coord.data,
            coord=coord,
        )
        if (
            can_schedule_next_interval
            and cfg.mode is IrrigationMode.INTERVAL
            and operating_mode.is_active_control
            and z_state.last_completed_watering_at is not None
        )
        else None
    )
    return pulse_ends_at_iso, soak_until_iso, last_watered_iso, next_interval_at_iso


def _resolve_zone_inputs(
    *,
    cfg: IrrigationZoneConfig,
    rt: IrrigationZoneRuntime | None,
    stored_zone_state: IrrigationZonePersistentState,
    active_phase: GrowthPhase,
    operating_mode: OperatingMode,
    irr_labels: Mapping[str, str],
) -> _ZoneRuntimeInputs:
    """Resolve runtime or cold-boot fallback inputs for one irrigation zone."""
    if rt is not None:
        # RangeBand enforces finite low <= high in __post_init__; _round1 drops -0.0.
        rt_band = rt.result.target_vwc_band
        return _ZoneRuntimeInputs(
            status=rt.result.status,
            state=rt.result.state,
            target_vwc_band=(_round1(rt_band.low), _round1(rt_band.high)),
            vwc_pct=_sanitize_vwc_pct(rt.telemetry.soil_moisture_vwc_pct),
            nutrient_drift=bool(rt.result.nutrient_drift_detected),
            advisor_recommendation=_format_advisor_recommendation(
                irr_labels=irr_labels,
                reason_key=rt.result.advisor_reason_key,
                pulse_seconds=rt.result.advisor_pulse_seconds,
                fallback=rt.result.advisor_recommendation,
            ),
            next_transition_utc=rt.result.next_transition_utc,
            ec_ms_cm=rt.telemetry.ec_ms_cm,
            ph=rt.telemetry.ph,
            water_temp_c=rt.telemetry.water_temp_c,
        )

    stored_locked = (
        stored_zone_state.locked_status
        if stored_zone_state.locked_status in _LOCKED_STATUSES
        else None
    )
    fallback_status = stored_locked or (
        IrrigationZoneStatus.STANDBY
        if (operating_mode is OperatingMode.STANDBY or active_phase in _NO_IRRIGATION_PHASES)
        else IrrigationZoneStatus.IDLE
    )
    fallback_band = resolve_zone_vwc_band(
        cfg.substrate,
        active_phase,
        custom_low_pct=cfg.custom_vwc_low_pct,
        custom_high_pct=cfg.custom_vwc_high_pct,
    )
    return _ZoneRuntimeInputs(
        status=fallback_status,
        state=stored_zone_state,
        target_vwc_band=(_round1(fallback_band.low), _round1(fallback_band.high)),
        vwc_pct=None,
        nutrient_drift=False,
        advisor_recommendation=None,
        next_transition_utc=None,
        ec_ms_cm=None,
        ph=None,
        water_temp_c=None,
    )


def _serialize_zone(
    ctx: WidgetContext,
    *,
    now_utc: datetime,
    irr_labels: Mapping[str, str],
    sub: ConfigSubentry,
    rt: IrrigationZoneRuntime | None,
    stored_zone_state: IrrigationZonePersistentState,
    active_phase: GrowthPhase,
    operating_mode: OperatingMode,
    is_admin: bool = True,
) -> IrrigationZonePayload:
    coord = ctx.coordinator
    resolved_lang = ctx.language
    sid = sub.subentry_id
    d = sub.data
    cfg = rt.config if rt is not None else irrigation_zone_config_from_subentry(sub)

    actuator_id = _opt_str(cfg.actuator_id)
    vwc_sensor_eid = _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR))
    inputs = _resolve_zone_inputs(
        cfg=cfg,
        rt=rt,
        stored_zone_state=stored_zone_state,
        active_phase=active_phase,
        operating_mode=operating_mode,
        irr_labels=irr_labels,
    )
    status = inputs.status
    z_state = inputs.state
    is_locked = status in _LOCKED_STATUSES
    is_pulsing = status in _PULSING_STATUSES
    is_soaking = status is IrrigationZoneStatus.SOAKING
    safety = _resolve_zone_safety_state(
        ctx,
        sub=sub,
        rt=rt,
        status=status,
        is_locked=is_locked,
        actuator_id=actuator_id,
        now_utc=now_utc,
    )

    raw_daily_runtime_s = _non_negative_finite(z_state.daily_runtime_seconds)
    raw_daily_max_s = _non_negative_finite(cfg.daily_max_seconds)
    raw_pulse_s = _non_negative_finite(cfg.pulse_seconds)
    raw_watchdog_s = _non_negative_finite(cfg.max_pulse_watchdog_seconds)

    daily_runtime_s = _round1(raw_daily_runtime_s)
    safe_daily_max_s = _round1(raw_daily_max_s)
    daily_budget_pct = _compute_daily_budget_pct(daily_runtime_s, safe_daily_max_s)
    # Match engine/irrigation.py: a 0 s daily max leaves 0 s remaining budget, never unlimited.
    remaining_budget_s = max(0.0, raw_daily_max_s - raw_daily_runtime_s)
    effective_pulse_raw, pulse_cap_reason = effective_pulse_seconds(
        raw_pulse_s, raw_watchdog_s, remaining_budget_s
    )
    effective_pulse_s = _round1(effective_pulse_raw)
    has_remaining_budget = safe_daily_max_s > 0.0 and daily_runtime_s < safe_daily_max_s

    can_schedule_next = bool(
        not is_locked
        and not is_pulsing
        and not is_soaking
        and not safety.leak_detected
        and not safety.leak_sensor_unavailable
        and not safety.reservoir_empty
        and not safety.actuator_unavailable
        and not safety.actuator_excluded
        and has_remaining_budget
        and effective_pulse_s > 0.0
        and status not in _NON_SCHEDULABLE_STATUSES
    )
    (
        pulse_ends_at_iso,
        soak_until_iso,
        last_watered_iso,
        next_interval_at_iso,
    ) = _resolve_zone_timing_isos(
        cfg=cfg,
        status=status,
        z_state=z_state,
        next_trans=inputs.next_transition_utc,
        coord=coord,
        now_utc=now_utc,
        operating_mode=operating_mode,
        can_schedule_next_interval=can_schedule_next,
        safe_pulse_s=raw_pulse_s,
    )

    water_now_eid = _opt_str(ctx.entity_id("water_now", subentry_id=sid))
    reset_lockout_eid = _opt_str(ctx.entity_id("reset_irrigation_lockout", subentry_id=sid))
    mode_label = _format_mode_label(cfg, irr_labels=irr_labels, language=resolved_lang)
    status_label = irr_labels.get(f"status_{status.value}", status.value)
    severity = _status_severity(status)
    if severity != "error" and (safety.actuator_unavailable or safety.actuator_excluded):
        severity = "warning"

    can_water_now = bool(
        water_now_eid
        and operating_mode is not OperatingMode.ADVISOR
        and not is_locked
        and not is_pulsing
        and not safety.leak_detected
        and not safety.leak_sensor_unavailable
        and not safety.reservoir_empty
        and not safety.reservoir_sensor_unavailable
        and not safety.actuator_unavailable
        and not safety.actuator_excluded
        and effective_pulse_s > 0.0
        and has_remaining_budget
    )
    zone_name = _opt_str(cfg.name) or _opt_str(sub.title) or sid

    return {
        "zone_id": sid,
        "name": zone_name,
        "substrate": cfg.substrate.value,
        "substrate_label": t_or(
            resolved_lang,
            f"guide.substrates.{cfg.substrate.value}.name",
            cfg.substrate.value,
        ),
        "mode": cfg.mode.value,
        "mode_label": mode_label,
        "status": status.value,
        "status_label": status_label,
        "severity": severity,
        "is_locked": is_locked,
        "lockout_reason": (
            t_or(resolved_lang, f"repairs.lockout_reasons.{status.value}", status_label)
            if is_locked
            else None
        ),
        "lockout_condition_active": safety.lockout_condition_active,
        "is_pulsing": is_pulsing,
        "is_soaking": is_soaking,
        "pulse_ends_at_iso": pulse_ends_at_iso,
        "soak_until_iso": soak_until_iso,
        "last_watered_iso": last_watered_iso,
        "next_interval_at_iso": next_interval_at_iso,
        "pulses_in_cycle": _safe_non_negative_int(z_state.pulses_in_current_cycle),
        "advisor_recommendation": inputs.advisor_recommendation,
        "has_vwc_sensor": vwc_sensor_eid is not None,
        "vwc_pct": inputs.vwc_pct,
        "vwc_unavailable": vwc_sensor_eid is not None and inputs.vwc_pct is None,
        "target_vwc_band": inputs.target_vwc_band,
        "custom_vwc_override": has_custom_vwc_band(cfg.custom_vwc_low_pct, cfg.custom_vwc_high_pct),
        "daily_runtime_s": daily_runtime_s,
        "daily_max_s": safe_daily_max_s,
        "daily_budget_pct": daily_budget_pct,
        "pulse_seconds": _round1(raw_pulse_s),
        "effective_pulse_seconds": effective_pulse_s,
        "pulse_cap_reason": pulse_cap_reason,
        "nutrient_drift": inputs.nutrient_drift,
        "reservoir_empty": safety.reservoir_empty,
        "leak_detected": safety.leak_detected,
        "leak_sensor_unavailable": safety.leak_sensor_unavailable,
        "actuator_unavailable": safety.actuator_unavailable,
        "actuator_excluded": safety.actuator_excluded,
        "ec": _build_metric_reading(
            configured_sensor=_opt_str(d.get(CONF_EC_SENSOR)),
            entity_id=ctx.entity_id("reservoir_ec", subentry_id=sid),
            value=inputs.ec_ms_cm,
            min_val=cfg.min_ec_ms_cm,
            max_val=cfg.max_ec_ms_cm,
            default_min=DEFAULT_MIN_EC_MS_CM,
            default_max=DEFAULT_MAX_EC_MS_CM,
            unit="mS/cm",
            decimals=2,
        ),
        "ph": _build_metric_reading(
            configured_sensor=_opt_str(d.get(CONF_PH_SENSOR)),
            entity_id=ctx.entity_id("reservoir_ph", subentry_id=sid),
            value=inputs.ph,
            min_val=cfg.min_ph,
            max_val=cfg.max_ph,
            default_min=DEFAULT_MIN_PH,
            default_max=DEFAULT_MAX_PH,
            unit="",
            decimals=2,
        ),
        "water_temp": _build_metric_reading(
            configured_sensor=_opt_str(d.get(CONF_WATER_TEMP_SENSOR)),
            entity_id=ctx.entity_id("reservoir_water_temperature", subentry_id=sid),
            value=inputs.water_temp_c,
            min_val=cfg.min_water_temp_c,
            max_val=cfg.max_water_temp_c,
            default_min=DEFAULT_MIN_WATER_TEMP_C,
            default_max=DEFAULT_MAX_WATER_TEMP_C,
            unit="°C",
            decimals=1,
        ),
        "entities": {
            "status": _opt_str(ctx.entity_id("irrigation_status", subentry_id=sid)),
            "soil_moisture": _opt_str(ctx.entity_id("soil_moisture", subentry_id=sid))
            or vwc_sensor_eid,
            "daily_runtime": _opt_str(ctx.entity_id("irrigation_daily_runtime", subentry_id=sid)),
            "lockout": _opt_str(ctx.entity_id("irrigation_lockout", subentry_id=sid)),
            "nutrient_drift": _opt_str(ctx.entity_id("reservoir_nutrient_drift", subentry_id=sid)),
            "water_now": water_now_eid,
            "reset_lockout": reset_lockout_eid if is_admin is True else None,
            "actuator": actuator_id,
        },
        "can_water_now": can_water_now,
        "can_reset_lockout": bool(
            is_admin is True
            and is_locked
            and reset_lockout_eid
            and not safety.lockout_condition_active
        ),
    }


def build_irrigation_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    is_admin: bool = True,
) -> IrrigationOverviewPayload:
    """Build live multi-zone irrigation & root-zone overview payload."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "zones": [],
        }

    irr_labels = t_section(resolved_lang, "backend_widgets.irrigation")
    coord = ctx.coordinator
    now_utc = _ensure_utc(dt_util.utcnow())
    active_phase = coord.stored_state.active_phase
    phase_val = active_phase.value
    operating_mode = coord.stored_state.operating_mode
    runtimes = coord.data.irrigation_zones if coord.data is not None else {}

    zones = [
        _serialize_zone(
            ctx,
            now_utc=now_utc,
            irr_labels=irr_labels,
            sub=sub,
            rt=runtimes.get(sub.subentry_id),
            stored_zone_state=coord.stored_state.irrigation_zones.get(
                sub.subentry_id,
                IrrigationZonePersistentState(),
            ),
            active_phase=active_phase,
            operating_mode=operating_mode,
            is_admin=is_admin,
        )
        for sub in coord.irrigation_zone_subentries
    ]

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": ctx.entry.entry_id,
        "growbox": ctx.growbox,
        "phase": phase_val,
        "phase_label": t_or(resolved_lang, f"phases.{phase_val}", phase_val),
        "operating_mode": operating_mode.value,
        "operating_mode_entity_id": _opt_str(ctx.entity_id("operating_mode")),
        "phase_entity_id": _opt_str(ctx.entity_id("growth_phase")),
        "server_now_utc": now_utc.isoformat(),
        "zones": zones,
    }
