"""Irrigation zone runtime evaluation and daily budget rollover helpers."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING

from ..const import (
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
)
from ..engine import (
    EffectivePhaseTargets,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneTelemetry,
    PhotoperiodWindow,
    SubstrateType,
    evaluate_irrigation_zone,
)
from ..telemetry import (
    is_binary_unavailable,
    read_binary,
    read_numeric,
    read_temperature_c,
)
from ..telemetry import (
    opt_str as _opt_str,
)
from ..telemetry import (
    safe_enum as _safe_enum,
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
        act_id = str(d.get(CONF_IRRIGATION_ACTUATOR, ""))
        cfg = IrrigationZoneConfig(
            zone_id=sub.subentry_id,
            name=str(d.get(CONF_ZONE_NAME, sub.title)),
            actuator_id=act_id,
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
            interval_hours=float(d.get(CONF_INTERVAL_HOURS, DEFAULT_INTERVAL_HOURS)),
            pulse_seconds=float(d.get(CONF_PULSE_SECONDS, DEFAULT_PULSE_SECONDS)),
            max_pulse_watchdog_seconds=float(
                d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS, DEFAULT_MAX_PULSE_WATCHDOG_SECONDS)
            ),
            daily_max_seconds=float(d.get(CONF_DAILY_MAX_SECONDS, DEFAULT_DAILY_MAX_SECONDS)),
        )

        adapter = coordinator.adapters.get(act_id)
        act_snap = adapter.read_snapshot(now_utc=now_utc) if adapter is not None else None
        telemetry = IrrigationZoneTelemetry(
            soil_moisture_vwc_pct=read_numeric(
                coordinator.hass, _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR))
            ),
            leak_detected=tent_leak_detected,
            leak_sensor_unavailable=is_binary_unavailable(
                coordinator.hass, _opt_str(coordinator.entry.options.get(CONF_LEAK_SENSOR))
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
