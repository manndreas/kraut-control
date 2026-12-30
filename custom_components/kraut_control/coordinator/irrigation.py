"""Irrigation zone runtime evaluation and daily budget rollover helpers."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import date, datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..coercion import ensure_utc
from ..coercion import opt_float as _opt_float
from ..coercion import opt_str as _opt_str
from ..coercion import safe_enum as _safe_enum
from ..coercion import safe_float as _safe_float
from ..const import (
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_PULSE_SECONDS,
    DOMAIN,
    MAX_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_CUSTOM_VWC_SPAN_PCT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine import (
    EffectivePhaseTargets,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    OperatingMode,
    PhotoperiodWindow,
    SubstrateType,
    evaluate_irrigation_zone,
)
from ..entity_state import is_missing_or_unavailable
from ..runs.entry_runs import (
    cleared_irrigation_zone_state,
    is_irrigation_lockout_condition_active,
)
from ..telemetry import (
    read_binary,
    read_numeric,
    read_temperature_c,
)

if TYPE_CHECKING:
    from . import KrautControlCoordinator

__all__ = (
    "IrrigationZoneRuntime",
    "async_clear_zone_lockout",
    "async_water_zone_now",
    "evaluate_all_irrigation_zones",
    "irrigation_zone_config_from_subentry",
    "rollover_daily_budget_if_needed",
)

_MIN_VALID_VWC_PCT: Final = 0.0
_MAX_VALID_VWC_PCT: Final = 100.0
_MIN_VALID_EC_MS_CM: Final = 0.0
_MIN_VALID_PH: Final = 0.0
_MAX_VALID_PH: Final = 14.0
_MIN_VALID_PUMP_POWER_W: Final = 0.0
# Cap persisted durations well below datetime/timedelta overflow limits.
_MAX_INTERVAL_HOURS: Final = 8760.0
_MAX_IRRIGATION_SECONDS: Final = 86_400.0

_LOCKOUT_STATUSES: Final[frozenset[IrrigationZoneStatus]] = frozenset(
    {
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    }
)


@dataclass(frozen=True, slots=True)
class IrrigationZoneRuntime:
    """Latest runtime telemetry and evaluation result for one irrigation zone."""

    config: IrrigationZoneConfig
    telemetry: IrrigationZoneTelemetry
    result: IrrigationZoneResult


def _parse_iso_date(raw: object) -> date | None:
    """Parse a strict ASCII ``YYYY-MM-DD`` date string, or return ``None``."""
    if (
        not isinstance(raw, str)
        or len(raw) != 10
        or raw[4] != "-"
        or raw[7] != "-"
        or not raw.isascii()
    ):
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        return None


def _is_daily_rollover_due(prev_date_raw: object, today: date) -> bool:
    """Return True when ``prev_date_raw`` is unset, corrupt, or strictly earlier than ``today``."""
    prev_date = _parse_iso_date(prev_date_raw)
    return prev_date is None or prev_date < today


def _zone_display_name(sub: ConfigSubentry) -> str:
    """Return user-facing zone name (``CONF_ZONE_NAME`` > subentry title > subentry ID)."""
    return _opt_str(sub.data.get(CONF_ZONE_NAME)) or _opt_str(sub.title) or sub.subentry_id


def _safe_str_enum[EnumT: StrEnum](cls: type[EnumT], raw: object, fallback: EnumT) -> EnumT:
    """Parse ``raw`` (trimming/lowercasing strings) into ``cls``, else return ``fallback``."""
    if isinstance(raw, cls):
        return raw
    if isinstance(raw, str):
        # Use str.__str__ so legacy (str, Enum) subclasses yield their value instead of "Cls.MEMBER".
        token = str.__str__(raw).strip().lower()
        return _safe_enum(cls, token, fallback) if token else fallback
    return fallback


def _positive_interval_hours(raw: object, default: float) -> float:
    """Parse positive finite interval hours, falling back on non-positive or invalid values."""
    val = _opt_float(raw)
    # Non-positive interval_hours would trigger watering on every tick; fall back safely.
    if val is None or val <= 0.0:
        return float(default) + 0.0
    return min(_MAX_INTERVAL_HOURS, val) + 0.0


def _non_negative_duration_s(raw: object, default: float) -> float:
    """Parse finite duration in seconds, clamping negatives to ``0.0`` (fail-closed)."""
    val = _opt_float(raw)
    if val is None:
        return float(default) + 0.0
    return min(_MAX_IRRIGATION_SECONDS, max(0.0, val)) + 0.0


def _parse_custom_vwc_bounds(
    raw_low: object,
    raw_high: object,
) -> tuple[float | None, float | None]:
    """Return validated ``(low, high)`` custom VWC override, or ``(None, None)`` if unset/invalid."""
    low = _opt_float(raw_low)
    high = _opt_float(raw_high)
    if (
        low is None
        or high is None
        or not (MIN_CUSTOM_VWC_PCT <= low <= MAX_CUSTOM_VWC_PCT)
        or not (MIN_CUSTOM_VWC_PCT <= high <= MAX_CUSTOM_VWC_PCT)
        or (high - low) < MIN_CUSTOM_VWC_SPAN_PCT
    ):
        return None, None
    return low + 0.0, high + 0.0


def _plausible_float(
    value: float | None,
    *,
    minimum: float,
    maximum: float | None = None,
) -> float | None:
    """Return finite ``value`` within ``[minimum, maximum]`` (dropping ``-0.0``), else ``None``."""
    if value is None or not math.isfinite(value) or value < minimum:
        return None
    if maximum is not None and value > maximum:
        return None
    return value + 0.0


def rollover_daily_budget_if_needed(
    coordinator: KrautControlCoordinator,
    today_iso: str,
) -> bool:
    """Reset daily irrigation runtime caps monotonically on local midnight rollover.

    Latched safety lockouts (including ``LOCKED_DAILY_CAP``) intentionally remain
    active across midnight until explicitly cleared after grower inspection.
    """
    today = _parse_iso_date(today_iso)
    # Reject invalid dates and monotonic clock rollbacks so daily caps cannot reset early.
    if today is None or not _is_daily_rollover_due(
        coordinator.stored_state.daily_budget_date, today
    ):
        return False
    coordinator.stored_state.daily_budget_date = today.isoformat()
    coordinator.stored_state.counters = replace(
        coordinator.stored_state.counters,
        daily_irrigation_seconds=(),
    )
    for z_id, z_st in list(coordinator.stored_state.irrigation_zones.items()):
        coordinator.stored_state.irrigation_zones[z_id] = replace(
            z_st,
            daily_runtime_seconds=0.0,
        )
    return True


def irrigation_zone_config_from_subentry(sub: ConfigSubentry) -> IrrigationZoneConfig:
    """Build an :class:`IrrigationZoneConfig` from a persisted irrigation-zone subentry."""
    d = sub.data
    custom_low, custom_high = _parse_custom_vwc_bounds(
        d.get(CONF_CUSTOM_VWC_LOW_PCT),
        d.get(CONF_CUSTOM_VWC_HIGH_PCT),
    )
    return IrrigationZoneConfig(
        zone_id=sub.subentry_id,
        name=_zone_display_name(sub),
        actuator_id=_opt_str(d.get(CONF_IRRIGATION_ACTUATOR)) or "",
        substrate=_safe_str_enum(
            SubstrateType,
            d.get(CONF_SUBSTRATE_TYPE),
            SubstrateType.STANDARD_SOIL,
        ),
        mode=_safe_str_enum(
            IrrigationMode,
            d.get(CONF_IRRIGATION_MODE),
            IrrigationMode.INTERVAL,
        ),
        interval_hours=_positive_interval_hours(
            d.get(CONF_INTERVAL_HOURS),
            DEFAULT_INTERVAL_HOURS,
        ),
        pulse_seconds=_non_negative_duration_s(
            d.get(CONF_PULSE_SECONDS),
            DEFAULT_PULSE_SECONDS,
        ),
        max_pulse_watchdog_seconds=_non_negative_duration_s(
            d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS),
            DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
        ),
        daily_max_seconds=_non_negative_duration_s(
            d.get(CONF_DAILY_MAX_SECONDS),
            DEFAULT_DAILY_MAX_SECONDS,
        ),
        custom_vwc_low_pct=custom_low,
        custom_vwc_high_pct=custom_high,
    )


def _read_zone_telemetry(
    coordinator: KrautControlCoordinator,
    *,
    sub: ConfigSubentry,
    actuator_id: str,
    now_utc: datetime,
    tent_leak_detected: bool,
    leak_sensor_unavailable: bool,
    fire_shutdown_active: bool = False,
) -> IrrigationZoneTelemetry:
    """Read live, staleness-checked, physically bounded telemetry for one irrigation zone."""
    hass = coordinator.hass
    d = sub.data
    adapter = coordinator.adapters.get(actuator_id) if actuator_id else None
    act_snap = adapter.read_snapshot(now_utc=now_utc) if adapter is not None else None
    return IrrigationZoneTelemetry(
        soil_moisture_vwc_pct=_plausible_float(
            read_numeric(hass, _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR)), now_utc=now_utc),
            minimum=_MIN_VALID_VWC_PCT,
            maximum=_MAX_VALID_VWC_PCT,
        ),
        leak_detected=bool(tent_leak_detected),
        leak_sensor_unavailable=leak_sensor_unavailable,
        fire_shutdown_active=bool(fire_shutdown_active),
        reservoir_empty=read_binary(hass, _opt_str(d.get(CONF_RESERVOIR_EMPTY_SENSOR))),
        actuator_is_on=bool(act_snap and act_snap.is_on),
        pump_power_w=_plausible_float(
            act_snap.power_w if act_snap is not None else None,
            minimum=_MIN_VALID_PUMP_POWER_W,
        ),
        ec_ms_cm=_plausible_float(
            read_numeric(hass, _opt_str(d.get(CONF_EC_SENSOR)), now_utc=now_utc),
            minimum=_MIN_VALID_EC_MS_CM,
        ),
        ph=_plausible_float(
            read_numeric(hass, _opt_str(d.get(CONF_PH_SENSOR)), now_utc=now_utc),
            minimum=_MIN_VALID_PH,
            maximum=_MAX_VALID_PH,
        ),
        water_temp_c=read_temperature_c(
            hass,
            _opt_str(d.get(CONF_WATER_TEMP_SENSOR)),
            now_utc=now_utc,
        ),
    )


def evaluate_all_irrigation_zones(
    coordinator: KrautControlCoordinator,
    *,
    now_utc: datetime,
    dt_seconds: float,
    targets: EffectivePhaseTargets,
    photoperiod: PhotoperiodWindow,
    tent_leak_detected: bool,
    fire_shutdown_active: bool = False,
) -> tuple[dict[str, IrrigationZoneRuntime], datetime | None]:
    """Evaluate all configured irrigation zone subentries and compute next pulse wakeup."""
    subentries = coordinator.irrigation_zone_subentries
    if not subentries:
        return {}, None

    safe_now_utc = ensure_utc(now_utc)
    leak_eid = _opt_str(coordinator.entry.options.get(CONF_LEAK_SENSOR))
    leak_sensor_unavailable = leak_eid is not None and is_missing_or_unavailable(
        coordinator.hass, leak_eid
    )
    runtimes: dict[str, IrrigationZoneRuntime] = {}
    earliest_wakeup: datetime | None = None

    for sub in subentries:
        cfg = irrigation_zone_config_from_subentry(sub)
        telemetry = _read_zone_telemetry(
            coordinator,
            sub=sub,
            actuator_id=cfg.actuator_id,
            now_utc=safe_now_utc,
            tent_leak_detected=tent_leak_detected,
            leak_sensor_unavailable=leak_sensor_unavailable,
            fire_shutdown_active=fire_shutdown_active,
        )
        prev_state = coordinator.stored_state.irrigation_zones.get(
            sub.subentry_id,
            IrrigationZonePersistentState(),
        )
        irr_res = evaluate_irrigation_zone(
            now_utc=safe_now_utc,
            operating_mode=coordinator.stored_state.operating_mode,
            phase=targets.phase,
            photoperiod=photoperiod,
            config=cfg,
            telemetry=telemetry,
            state=prev_state,
            dt_seconds=dt_seconds,
        )
        coordinator.stored_state.irrigation_zones[sub.subentry_id] = irr_res.state
        runtimes[sub.subentry_id] = IrrigationZoneRuntime(
            config=cfg,
            telemetry=telemetry,
            result=irr_res,
        )
        if irr_res.next_transition_utc is not None and (
            earliest_wakeup is None or irr_res.next_transition_utc < earliest_wakeup
        ):
            earliest_wakeup = irr_res.next_transition_utc

    return runtimes, earliest_wakeup


def _manual_water_block_reason(
    coord: KrautControlCoordinator,
    *,
    sub: ConfigSubentry,
    cfg: IrrigationZoneConfig,
    prev: IrrigationZonePersistentState,
    now_utc: datetime,
) -> str | None:
    """Return the safety lockout/condition code blocking manual watering, or ``None``."""
    # P0 fire shutdown and live floor leak take strict precedence over lower-tier lockouts.
    if coord.is_fire_shutdown_active():
        return IrrigationZoneStatus.LOCKED_FIRE.value
    if coord.is_live_leak_detected():
        return IrrigationZoneStatus.LOCKED_LEAK.value
    if prev.locked_status is not None and prev.locked_status in _LOCKOUT_STATUSES:
        return prev.locked_status.value
    if (
        leak_eid := _opt_str(coord.entry.options.get(CONF_LEAK_SENSOR))
    ) is not None and is_missing_or_unavailable(coord.hass, leak_eid):
        return IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE.value
    today_local = dt_util.as_local(now_utc).date()
    effective_daily_s = (
        0.0
        if _is_daily_rollover_due(coord.stored_state.daily_budget_date, today_local)
        else max(0.0, _safe_float(prev.daily_runtime_seconds, 0.0))
    )
    if effective_daily_s >= cfg.daily_max_seconds:
        return IrrigationZoneStatus.LOCKED_DAILY_CAP.value
    res_eid = _opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR))
    # Fail closed on offline float switches too (matches lockout-clear guard in entry_runs.py).
    if res_eid is not None and (
        read_binary(coord.hass, res_eid) or is_missing_or_unavailable(coord.hass, res_eid)
    ):
        return IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR.value
    return None


def _validate_manual_water_actuator(
    coord: KrautControlCoordinator,
    *,
    actuator_id: str,
    growbox_name: str,
    zone_name: str,
    now_utc: datetime,
) -> str | None:
    """Validate linked pump/valve availability and exclusion; return normalized ID or ``None``."""
    if not actuator_id:
        return None
    adapter = coord.adapters.get(actuator_id)
    watched_ids = adapter.watched_entity_ids if adapter is not None else (actuator_id,)
    for watched_eid in watched_ids:
        if is_missing_or_unavailable(coord.hass, watched_eid):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="irrigation_actuator_unavailable",
                translation_placeholders={
                    "growbox": growbox_name,
                    "zone": zone_name,
                    "entity_id": watched_eid,
                },
            )
    if coord.override_tracker.is_excluded(actuator_id, now_utc=now_utc):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="irrigation_actuator_excluded",
            translation_placeholders={
                "growbox": growbox_name,
                "zone": zone_name,
                "entity_id": actuator_id,
            },
        )
    return actuator_id


async def _async_persist_zone_state(
    coord: KrautControlCoordinator,
    subentry_id: str,
    new_state: IrrigationZonePersistentState,
) -> None:
    """Persist ``new_state`` for ``subentry_id``, rolling back in-memory state on save failure."""
    zones = coord.stored_state.irrigation_zones
    prev_state = zones.get(subentry_id)
    zones[subentry_id] = new_state
    try:
        await coord.store.async_save(coord.stored_state)
    except BaseException:
        if prev_state is not None:
            zones[subentry_id] = prev_state
        else:
            zones.pop(subentry_id, None)
        raise


async def async_water_zone_now(coord: KrautControlCoordinator, subentry_id: str) -> None:
    """Trigger a single watchdog-bounded manual watering pulse on ``subentry_id``."""
    async with coord.tick_lock:
        growbox_name = coord.growbox_display_name()
        sub = coord.entry.subentries.get(subentry_id)
        if sub is None or sub.subentry_type != SUBENTRY_TYPE_IRRIGATION_ZONE:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="irrigation_zone_not_found",
                translation_placeholders={"growbox": growbox_name, "zone": subentry_id},
            )
        zone_name = _zone_display_name(sub)
        if coord.stored_state.operating_mode is OperatingMode.ADVISOR:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="advisor_mode_irrigation_blocked",
                translation_placeholders={"growbox": growbox_name},
            )
        now_utc = ensure_utc(dt_util.utcnow())
        prev = coord.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        cfg = irrigation_zone_config_from_subentry(sub)
        if (
            block_reason := _manual_water_block_reason(
                coord,
                sub=sub,
                cfg=cfg,
                prev=prev,
                now_utc=now_utc,
            )
        ) is not None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="irrigation_zone_locked_blocked",
                translation_placeholders={
                    "growbox": growbox_name,
                    "zone": zone_name,
                    "reason": block_reason,
                },
            )
        # Refuse manual watering if the linked pump/valve or any composite helper entity
        # (power switch / mode select) is offline or paused so the UI never fakes a countdown.
        act_id = _validate_manual_water_actuator(
            coord,
            actuator_id=cfg.actuator_id,
            growbox_name=growbox_name,
            zone_name=zone_name,
            now_utc=now_utc,
        )
        await _async_persist_zone_state(
            coord,
            subentry_id,
            replace(prev, manual_pulse_requested=True),
        )
        # Clear manual hold only after persistence succeeds so failed saves never drop holds.
        if act_id is not None:
            coord.override_tracker.clear_hold(act_id)
    await coord.async_refresh()


async def async_clear_zone_lockout(coord: KrautControlCoordinator, subentry_id: str) -> None:
    """Reset a latched irrigation lockout on ``subentry_id`` after grower inspection."""
    async with coord.tick_lock:
        growbox_name = coord.growbox_display_name()
        sub = coord.entry.subentries.get(subentry_id)
        zone_name = (
            _zone_display_name(sub)
            if sub is not None and sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
            else subentry_id
        )
        prev = coord.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        if is_irrigation_lockout_condition_active(
            coord.hass, coord.entry, subentry_id, prev.locked_status
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="irrigation_lockout_condition_active",
                translation_placeholders={"growbox": growbox_name, "zone": zone_name},
            )
        await _async_persist_zone_state(
            coord,
            subentry_id,
            cleared_irrigation_zone_state(prev),
        )
    await coord.async_refresh()
