"""Irrigation zone runtime evaluation and daily budget rollover helpers."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigSubentry
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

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
from ..telemetry import (
    read_binary,
    read_numeric,
    read_temperature_c,
)

if TYPE_CHECKING:
    from . import KrautControlCoordinator


@dataclass(frozen=True, slots=True)
class IrrigationZoneRuntime:
    """Latest runtime telemetry and evaluation result for one irrigation zone."""

    config: IrrigationZoneConfig
    telemetry: IrrigationZoneTelemetry
    result: IrrigationZoneResult


def rollover_daily_budget_if_needed(
    coordinator: KrautControlCoordinator,
    today_iso: str,
) -> bool:
    """Reset daily irrigation runtime caps monotonically on local midnight rollover.

    Latched safety lockouts (including ``LOCKED_DAILY_CAP``) intentionally remain
    active across midnight until explicitly cleared after grower inspection.
    """
    prev_date = coordinator.stored_state.daily_budget_date
    # Monotonic YYYY-MM-DD guard prevents clock rollback from resetting the daily cap early.
    if prev_date and prev_date >= today_iso:
        return False
    coordinator.stored_state.daily_budget_date = today_iso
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
    return IrrigationZoneConfig(
        zone_id=sub.subentry_id,
        name=str(d.get(CONF_ZONE_NAME, sub.title)),
        actuator_id=str(d.get(CONF_IRRIGATION_ACTUATOR, "")),
        substrate=_safe_enum(
            SubstrateType,
            d.get(CONF_SUBSTRATE_TYPE),
            SubstrateType.STANDARD_SOIL,
        ),
        mode=_safe_enum(
            IrrigationMode,
            d.get(CONF_IRRIGATION_MODE),
            IrrigationMode.INTERVAL,
        ),
        interval_hours=_safe_float(d.get(CONF_INTERVAL_HOURS), DEFAULT_INTERVAL_HOURS),
        pulse_seconds=_safe_float(d.get(CONF_PULSE_SECONDS), DEFAULT_PULSE_SECONDS),
        max_pulse_watchdog_seconds=_safe_float(
            d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS), DEFAULT_MAX_PULSE_WATCHDOG_SECONDS
        ),
        daily_max_seconds=_safe_float(d.get(CONF_DAILY_MAX_SECONDS), DEFAULT_DAILY_MAX_SECONDS),
        custom_vwc_low_pct=_opt_float(d.get(CONF_CUSTOM_VWC_LOW_PCT)),
        custom_vwc_high_pct=_opt_float(d.get(CONF_CUSTOM_VWC_HIGH_PCT)),
    )


def evaluate_all_irrigation_zones(
    coordinator: KrautControlCoordinator,
    *,
    now_utc: datetime,
    dt_seconds: float,
    targets: EffectivePhaseTargets,
    photoperiod: PhotoperiodWindow,
    tent_leak_detected: bool,
) -> tuple[dict[str, IrrigationZoneRuntime], datetime | None]:
    """Evaluate all configured irrigation zone subentries and compute next pulse wakeup."""
    runtimes: dict[str, IrrigationZoneRuntime] = {}
    earliest_wakeup: datetime | None = None

    for sub in coordinator.irrigation_zone_subentries:
        d = sub.data
        cfg = irrigation_zone_config_from_subentry(sub)
        act_id = cfg.actuator_id

        adapter = coordinator.adapters.get(act_id)
        act_snap = adapter.read_snapshot(now_utc=now_utc) if adapter is not None else None
        leak_eid = _opt_str(coordinator.entry.options.get(CONF_LEAK_SENSOR))
        telemetry = IrrigationZoneTelemetry(
            soil_moisture_vwc_pct=read_numeric(
                coordinator.hass,
                _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR)),
                now_utc=now_utc,
            ),
            leak_detected=tent_leak_detected,
            leak_sensor_unavailable=(
                leak_eid is not None and is_missing_or_unavailable(coordinator.hass, leak_eid)
            ),
            reservoir_empty=read_binary(
                coordinator.hass, _opt_str(d.get(CONF_RESERVOIR_EMPTY_SENSOR))
            ),
            actuator_is_on=bool(act_snap and act_snap.is_on),
            pump_power_w=act_snap.power_w if act_snap is not None else None,
            ec_ms_cm=read_numeric(coordinator.hass, _opt_str(d.get(CONF_EC_SENSOR))),
            ph=read_numeric(coordinator.hass, _opt_str(d.get(CONF_PH_SENSOR))),
            water_temp_c=read_temperature_c(
                coordinator.hass, _opt_str(d.get(CONF_WATER_TEMP_SENSOR))
            ),
        )

        prev_state = coordinator.stored_state.irrigation_zones.get(
            sub.subentry_id,
            IrrigationZonePersistentState(),
        )
        irr_res = evaluate_irrigation_zone(
            now_utc=now_utc,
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


async def async_water_zone_now(coord: KrautControlCoordinator, subentry_id: str) -> None:
    """Trigger a single watchdog-bounded manual watering pulse on ``subentry_id``."""
    growbox_name = coord.growbox_display_name()
    sub = coord.entry.subentries.get(subentry_id)
    if sub is None or sub.subentry_type != SUBENTRY_TYPE_IRRIGATION_ZONE:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="irrigation_zone_not_found",
            translation_placeholders={"growbox": growbox_name, "zone": subentry_id},
        )
    zone_name = str(sub.data.get(CONF_ZONE_NAME, sub.title))
    async with coord.tick_lock:
        if coord.stored_state.operating_mode is OperatingMode.ADVISOR:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="advisor_mode_irrigation_blocked",
                translation_placeholders={"growbox": growbox_name},
            )
        prev = coord.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        block_reason: str | None = None
        if prev.locked_status is not None:
            block_reason = prev.locked_status.value
        elif coord.is_live_leak_detected():
            block_reason = IrrigationZoneStatus.LOCKED_LEAK.value
        elif (
            leak_eid := _opt_str(coord.entry.options.get(CONF_LEAK_SENSOR))
        ) is not None and is_missing_or_unavailable(coord.hass, leak_eid):
            block_reason = IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE.value
        else:
            res_eid = _opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR))
            if res_eid is not None and read_binary(coord.hass, res_eid):
                block_reason = IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR.value
        if block_reason is not None:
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
        if (act_id := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None:
            adapter = coord.adapters.get(act_id)
            watched_ids = adapter.watched_entity_ids if adapter is not None else (act_id,)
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
            if coord.override_tracker.is_excluded(act_id, now_utc=dt_util.utcnow()):
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="irrigation_actuator_excluded",
                    translation_placeholders={
                        "growbox": growbox_name,
                        "zone": zone_name,
                        "entity_id": act_id,
                    },
                )
            coord.override_tracker.clear_hold(act_id)
        coord.stored_state.irrigation_zones[subentry_id] = replace(
            prev,
            manual_pulse_requested=True,
        )
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()


async def async_clear_zone_lockout(coord: KrautControlCoordinator, subentry_id: str) -> None:
    """Reset a latched irrigation lockout on ``subentry_id`` after grower inspection."""
    growbox_name = coord.growbox_display_name()
    sub = coord.entry.subentries.get(subentry_id)
    zone_name = str(sub.data.get(CONF_ZONE_NAME, sub.title)) if sub is not None else subentry_id
    async with coord.tick_lock:
        prev = coord.stored_state.irrigation_zones.get(
            subentry_id,
            IrrigationZonePersistentState(),
        )
        if prev.locked_status is IrrigationZoneStatus.LOCKED_LEAK and coord.is_live_leak_detected():
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="irrigation_lockout_condition_active",
                translation_placeholders={"growbox": growbox_name, "zone": zone_name},
            )
        res_eid = _opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR)) if sub is not None else None
        if (
            prev.locked_status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
            and res_eid is not None
            and read_binary(coord.hass, res_eid)
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="irrigation_lockout_condition_active",
                translation_placeholders={"growbox": growbox_name, "zone": zone_name},
            )
        # Only zero daily runtime when clearing a daily-cap lockout (else it would re-trip
        # immediately); preserve actual daily budget spent when clearing other lockouts.
        reset_daily_cap = prev.locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
        coord.stored_state.irrigation_zones[subentry_id] = IrrigationZonePersistentState(
            daily_runtime_seconds=0.0 if reset_daily_cap else prev.daily_runtime_seconds,
            last_completed_watering_at=prev.last_completed_watering_at,
        )
        await coord.store.async_save(coord.stored_state)
    await coord.async_refresh()
