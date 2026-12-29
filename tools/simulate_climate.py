"""Standalone multi-day coupled Growbox + Lung-Room physics & controller simulator."""

from __future__ import annotations

import argparse
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from types import MappingProxyType
from typing import Final

from custom_components.kraut_control.const import (
    DEFAULT_NOMINAL_PPFD_UMOL,
    DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES,
    MAX_VALID_RH_PCT,
    MIN_VALID_RH_PCT,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    LungRoomDemand,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RoleLoadCounters,
    SharedLungRoomTargets,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    absolute_humidity_g_m3,
    arbitrate_lung_room,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
    resolve_manual_targets,
    saturation_vapor_pressure_kpa,
    time_to_minutes,
)

__all__ = (
    "MAX_SIMULATION_HOURS",
    "MAX_SIMULATION_STEPS",
    "MAX_STEP_SECONDS",
    "SimulationConfig",
    "SimulationSummary",
    "main",
    "run_simulation",
    "run_simulation_config",
)

MAX_SIMULATION_HOURS: Final[int] = 24 * 30
MAX_STEP_SECONDS: Final[int] = 86_400
MAX_SIMULATION_STEPS: Final[int] = 50_000

_DEFAULT_HOURS: Final[int] = 24
_DEFAULT_STEP_SECONDS: Final[int] = 60
_DEFAULT_LIGHTS_ON_TIME: Final[time] = time(6, 0)
_DEFAULT_LUNG_ROOM_COOLER_ID: Final[str] = "climate.room_ac"
_SIM_START_DATE: Final[date] = date(2026, 12, 10)
_PHASE_CHOICES: Final[tuple[str, ...]] = tuple(phase.value for phase in GrowthPhase)

_SECONDS_PER_HOUR: Final[float] = 3600.0
_SECONDS_PER_MINUTE: Final[float] = 60.0
_MINUTES_PER_DAY: Final[float] = 1440.0
_KELVIN_OFFSET_C: Final[float] = 273.15
# Inverse of absolute_humidity_g_m3: (M_w / R) * 1000 in (g*K)/(m^3*kPa).
_WATER_VAPOR_DENSITY_FACTOR: Final[float] = 2166.74

# Cap explicit Euler substeps so coarse tick intervals cannot overshoot or diverge numerically.
_MAX_EULER_DT_MIN: Final[float] = 15.0
_LUNG_DRIFT_RATE_PER_MIN: Final[float] = 0.03
_LUNG_AC_COOLING_C_PER_MIN: Final[float] = -0.18

_MIN_LUNG_TEMP_C: Final[float] = -40.0
_MAX_LUNG_TEMP_C: Final[float] = 60.0
_MAX_LED_HEAT_C_MIN: Final[float] = 10.0
_MIN_SIM_TEMP_C: Final[float] = -40.0
_MAX_SIM_TEMP_C: Final[float] = 80.0

_INITIAL_TENT_TEMP_C: Final[float] = 22.0
_INITIAL_TENT_RH_PCT: Final[float] = 52.0
_MIN_TENT_AH_G_M3: Final[float] = 2.0
_GROW_LIGHT_NOMINAL_POWER_W: Final[float] = 300.0

_BASE_AIR_EXCHANGE_PER_MIN: Final[float] = 0.04
_MAX_EXHAUST_EXCHANGE_PER_MIN: Final[float] = 0.45
_HEATER_RATE_C_MIN: Final[float] = 0.35
_COOLER_RATE_C_MIN: Final[float] = -0.45
_DEHUM_HEAT_C_MIN: Final[float] = 0.14
_HUM_COOL_C_MIN: Final[float] = -0.04
_LIGHT_TRANSPIRATION_G_M3_MIN: Final[float] = 0.32
_DARK_TRANSPIRATION_G_M3_MIN: Final[float] = 0.09
_HUM_ADD_G_M3_MIN: Final[float] = 0.55
_DEHUM_REMOVE_G_M3_MIN: Final[float] = -0.65
_COOLER_DEHUM_G_M3_MIN: Final[float] = -0.18


def _validate_positive_int(name: str, value: object, *, maximum: int) -> int:
    """Validate a positive bounded integer parameter, rejecting booleans and non-integers."""
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        msg = f"{name} must be > 0 (got {value!r})"
        raise ValueError(msg)
    if value > maximum:
        msg = f"{name} must be <= {maximum} (got {value})"
        raise ValueError(msg)
    return value


def _validate_finite_float(
    name: str,
    value: object,
    *,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float:
    """Validate a finite numeric parameter (excluding booleans) and optional bounds."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        msg = f"{name} must be a finite number (got {value!r})"
        raise ValueError(msg)
    numeric = float(value)
    if minimum is not None and numeric < minimum:
        msg = f"{name} must be >= {minimum} (got {numeric})"
        raise ValueError(msg)
    if maximum is not None and numeric > maximum:
        msg = f"{name} must be <= {maximum} (got {numeric})"
        raise ValueError(msg)
    return numeric


def _clamp_euler_dt_min(dt_min: float) -> float:
    """Clamp an explicit Euler integration step in minutes into ``[0, _MAX_EULER_DT_MIN]``."""
    if not math.isfinite(dt_min) or dt_min <= 0.0:
        return 0.0
    return min(dt_min, _MAX_EULER_DT_MIN)


def _compute_total_steps(
    hours: float,
    step_seconds: float,
    *,
    max_steps: int = MAX_SIMULATION_STEPS,
) -> int:
    """Compute simulation step count clamped cleanly into ``[1, max_steps]``."""
    safe_max = max(1, max_steps)
    if (
        isinstance(hours, bool)
        or isinstance(step_seconds, bool)
        or not (math.isfinite(hours) and math.isfinite(step_seconds))
        or hours <= 0.0
        or step_seconds <= 0.0
    ):
        return 1
    raw_steps = (hours * _SECONDS_PER_HOUR) // step_seconds
    if not math.isfinite(raw_steps):
        return safe_max
    return max(1, min(safe_max, int(raw_steps)))


@dataclass(frozen=True, slots=True)
class SimulationConfig:
    """Validated immutable configuration for a closed-loop climate simulation."""

    phase: GrowthPhase = GrowthPhase.LATE_FLOWER
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT
    manual_target_mode: ManualTargetMode = ManualTargetMode.TEMP_VPD
    manual_target_temp_c: float = 24.0
    manual_target_rh_pct: float = 55.0
    manual_target_vpd_kpa: float = 1.1
    manual_night_temp_drop_c: float = 0.0
    hours: int = _DEFAULT_HOURS
    step_seconds: int = _DEFAULT_STEP_SECONDS
    lung_temp_c: float = 20.5
    lung_rh_pct: float = 46.0
    temp_sensor_outage_hours: tuple[float, float] | None = None
    lung_rh_available: bool = True
    exhaust_hold_pct: float | None = None
    include_tent_cooler: bool = True
    include_lung_room_ac: bool = False
    led_heat_c_min: float = 0.42
    lights_on_time: time = _DEFAULT_LIGHTS_ON_TIME
    lung_room_cooler_id: str = _DEFAULT_LUNG_ROOM_COOLER_ID

    def __post_init__(self) -> None:
        _validate_positive_int("hours", self.hours, maximum=MAX_SIMULATION_HOURS)
        _validate_positive_int("step_seconds", self.step_seconds, maximum=MAX_STEP_SECONDS)
        _validate_finite_float(
            "lung_temp_c", self.lung_temp_c, minimum=_MIN_LUNG_TEMP_C, maximum=_MAX_LUNG_TEMP_C
        )
        _validate_finite_float(
            "lung_rh_pct", self.lung_rh_pct, minimum=MIN_VALID_RH_PCT, maximum=MAX_VALID_RH_PCT
        )
        _validate_finite_float(
            "led_heat_c_min", self.led_heat_c_min, minimum=0.0, maximum=_MAX_LED_HEAT_C_MIN
        )
        _validate_finite_float("manual_target_temp_c", self.manual_target_temp_c)
        _validate_finite_float("manual_target_rh_pct", self.manual_target_rh_pct)
        _validate_finite_float("manual_target_vpd_kpa", self.manual_target_vpd_kpa)
        _validate_finite_float("manual_night_temp_drop_c", self.manual_night_temp_drop_c)
        if self.exhaust_hold_pct is not None:
            _validate_finite_float(
                "exhaust_hold_pct", self.exhaust_hold_pct, minimum=0.0, maximum=100.0
            )
        if self.temp_sensor_outage_hours is not None:
            start_h, end_h = self.temp_sensor_outage_hours
            start_val = _validate_finite_float("temp_sensor_outage_hours[0]", start_h, minimum=0.0)
            end_val = _validate_finite_float("temp_sensor_outage_hours[1]", end_h, minimum=0.0)
            if start_val > end_val:
                msg = f"temp_sensor_outage_hours start ({start_val}) must be <= end ({end_val})"
                raise ValueError(msg)
        cleaned_cooler_id = self.lung_room_cooler_id.strip()
        if not cleaned_cooler_id:
            msg = "lung_room_cooler_id must be a non-empty string"
            raise ValueError(msg)
        object.__setattr__(self, "lung_room_cooler_id", cleaned_cooler_id)
        # Strip any tzinfo so lights_on_time always represents naive local wall-clock time.
        object.__setattr__(self, "lights_on_time", self.lights_on_time.replace(tzinfo=None))


@dataclass(frozen=True, slots=True)
class SimulationSummary:
    """Aggregated immutable outcome of a multi-day closed-loop growbox simulation."""

    steps: int
    simulated_hours: float
    min_temp_c: float
    max_temp_c: float
    min_rh_pct: float
    max_rh_pct: float
    mean_leaf_vpd_kpa: float
    final_dli_mol_m2_d: float
    final_stability_score: float
    simultaneous_heat_and_cool_ticks: int
    simultaneous_hum_and_dehum_ticks: int
    status_counts: Mapping[str, int]
    max_exhaust_pct: float = 0.0
    cooler_on_ticks: int = 0
    cooler_transitions: int = 0
    lung_cool_request_ticks: int = 0
    lung_ac_transitions: int = 0
    min_lung_cool_setpoint_c: float | None = None
    exhaust_min_drop_while_warm_ticks: int = 0
    sunrise_heater_ticks: int = 0
    final_lamp_warmup_rise_c: float | None = None
    at_capacity_ticks: int = 0
    action_hint_ticks: int = 0
    final_role_load: tuple[tuple[str, RoleLoadCounters], ...] = ()

    def __post_init__(self) -> None:
        # Copy into a MappingProxyType so callers cannot mutate summary status counts.
        frozen_counts: Mapping[str, int] = MappingProxyType(dict[str, int](self.status_counts))
        object.__setattr__(self, "status_counts", frozen_counts)


@dataclass(slots=True)
class _TickMetrics:
    """Internal per-tick telemetry accumulator converted into :class:`SimulationSummary`."""

    min_temp_c: float = math.inf
    max_temp_c: float = -math.inf
    min_rh_pct: float = math.inf
    max_rh_pct: float = -math.inf
    vpd_sum: float = 0.0
    vpd_count: int = 0
    heat_cool_conflicts: int = 0
    hum_dehum_conflicts: int = 0
    max_exhaust_pct: float = 0.0
    cooler_on_ticks: int = 0
    cooler_transitions: int = 0
    lung_cool_request_ticks: int = 0
    lung_ac_transitions: int = 0
    min_lung_cool_setpoint_c: float | None = None
    exhaust_min_drop_while_warm_ticks: int = 0
    sunrise_heater_ticks: int = 0
    at_capacity_ticks: int = 0
    action_hint_ticks: int = 0
    status_counts: dict[str, int] = field(default_factory=dict)

    def record_environment(self, tent_temp_c: float, tent_rh_pct: float) -> None:
        """Record observed growbox temperature and humidity extrema for the current tick."""
        self.min_temp_c = min(self.min_temp_c, tent_temp_c)
        self.max_temp_c = max(self.max_temp_c, tent_temp_c)
        self.min_rh_pct = min(self.min_rh_pct, tent_rh_pct)
        self.max_rh_pct = max(self.max_rh_pct, tent_rh_pct)

    def record_tick(
        self,
        res: TickResult,
        *,
        targets: EffectivePhaseTargets,
        cfg: ControllerConfig,
        observed_tent_temp: float | None,
        cur_lung_temp: float,
        local_time: time,
        sunrise_window_min: float,
    ) -> None:
        """Accumulate status, VPD, lung-room demand, and command-invariant telemetry."""
        self.at_capacity_ticks += int(
            any(state == "at_capacity" for _, state in res.capacity_states)
        )
        self.action_hint_ticks += int(bool(res.action_hints))
        status_key = res.status.value
        self.status_counts[status_key] = self.status_counts.get(status_key, 0) + 1
        if res.growbox_metrics is not None and math.isfinite(res.growbox_metrics.leaf_vpd_kpa):
            self.vpd_sum += res.growbox_metrics.leaf_vpd_kpa
            self.vpd_count += 1

        demand = res.lung_room_demand
        if demand is not None and demand.request_cool:
            self.lung_cool_request_ticks += 1
            target_room_temp = demand.target_room_temp_c
            if target_room_temp is not None and math.isfinite(target_room_temp):
                self.min_lung_cool_setpoint_c = (
                    target_room_temp
                    if self.min_lung_cool_setpoint_c is None
                    else min(self.min_lung_cool_setpoint_c, target_room_temp)
                )

        self._record_commands(
            res,
            targets=targets,
            cfg=cfg,
            observed_tent_temp=observed_tent_temp,
            cur_lung_temp=cur_lung_temp,
            local_time=local_time,
            sunrise_window_min=sunrise_window_min,
        )

    def _record_commands(
        self,
        res: TickResult,
        *,
        targets: EffectivePhaseTargets,
        cfg: ControllerConfig,
        observed_tent_temp: float | None,
        cur_lung_temp: float,
        local_time: time,
        sunrise_window_min: float,
    ) -> None:
        """Verify mutual-exclusion invariants and update exhaust/sunrise/cooler counters."""
        cmd_by_role = {cmd.role: cmd for cmd in res.commands}
        exh_cmd = cmd_by_role.get(ActuatorRole.EXHAUST_FAN)
        if exh_cmd is not None and exh_cmd.level_pct is not None:
            self.max_exhaust_pct = max(self.max_exhaust_pct, exh_cmd.level_pct)
            active_band = targets.day_temp_c if res.is_lights_on else targets.night_temp_c
            if (
                targets.control_temperature
                and observed_tent_temp is not None
                and observed_tent_temp > active_band.high + 0.2
                and observed_tent_temp > cur_lung_temp + 0.55
                and exh_cmd.level_pct <= cfg.min_exhaust_pct + 0.1
            ):
                self.exhaust_min_drop_while_warm_ticks += 1

        heater_cmd = cmd_by_role.get(ActuatorRole.HEATER)
        cooler_cmd = cmd_by_role.get(ActuatorRole.COOLER)
        self.sunrise_heater_ticks += int(
            heater_cmd is not None
            and heater_cmd.turn_on
            and res.is_lights_on
            and _is_in_sunrise_window(
                local_time,
                lights_on_time=cfg.lights_on_time,
                window_minutes=sunrise_window_min,
            )
        )
        if cooler_cmd is not None and cooler_cmd.turn_on:
            self.cooler_on_ticks += 1
        if (
            heater_cmd is not None
            and cooler_cmd is not None
            and heater_cmd.turn_on
            and cooler_cmd.turn_on
        ):
            self.heat_cool_conflicts += 1

        hum_cmd = cmd_by_role.get(ActuatorRole.HUMIDIFIER)
        dehum_cmd = cmd_by_role.get(ActuatorRole.DEHUMIDIFIER)
        if hum_cmd is not None and dehum_cmd is not None and hum_cmd.turn_on and dehum_cmd.turn_on:
            self.hum_dehum_conflicts += 1

    def to_summary(
        self,
        *,
        total_steps: int,
        step_seconds: int,
        counters: PersistentCounters,
    ) -> SimulationSummary:
        """Freeze accumulated counters into a :class:`SimulationSummary`."""
        return SimulationSummary(
            steps=total_steps,
            simulated_hours=round((total_steps * step_seconds) / _SECONDS_PER_HOUR, 2),
            min_temp_c=round(self.min_temp_c, 2),
            max_temp_c=round(self.max_temp_c, 2),
            min_rh_pct=round(self.min_rh_pct, 2),
            max_rh_pct=round(self.max_rh_pct, 2),
            mean_leaf_vpd_kpa=round(self.vpd_sum / max(1, self.vpd_count), 3),
            final_dli_mol_m2_d=counters.accumulated_dli_mol_m2_d,
            final_stability_score=counters.stability_score_ema,
            simultaneous_heat_and_cool_ticks=self.heat_cool_conflicts,
            simultaneous_hum_and_dehum_ticks=self.hum_dehum_conflicts,
            status_counts=self.status_counts,
            max_exhaust_pct=round(self.max_exhaust_pct, 1),
            cooler_on_ticks=self.cooler_on_ticks,
            cooler_transitions=self.cooler_transitions,
            lung_cool_request_ticks=self.lung_cool_request_ticks,
            lung_ac_transitions=self.lung_ac_transitions,
            min_lung_cool_setpoint_c=self.min_lung_cool_setpoint_c,
            exhaust_min_drop_while_warm_ticks=self.exhaust_min_drop_while_warm_ticks,
            sunrise_heater_ticks=self.sunrise_heater_ticks,
            final_lamp_warmup_rise_c=counters.lamp_warmup_rise_c,
            at_capacity_ticks=self.at_capacity_ticks,
            action_hint_ticks=self.action_hint_ticks,
            final_role_load=counters.role_load,
        )


def _rh_from_ah(temp_c: float, ah_g_m3: float) -> float:
    """Convert absolute humidity (g/m^3) at ``temp_c`` back to clamped RH% in ``[1, 100]``."""
    if not math.isfinite(ah_g_m3) or ah_g_m3 <= 0.0:
        return MIN_VALID_RH_PCT
    es_kpa = saturation_vapor_pressure_kpa(temp_c)
    if not math.isfinite(es_kpa):
        return MIN_VALID_RH_PCT
    if es_kpa <= 0.0:
        # Below ~-237 °C Magnus SVP underflows to 0.0; any positive moisture is fully saturated.
        return MAX_VALID_RH_PCT
    ea_kpa = (ah_g_m3 * (temp_c + _KELVIN_OFFSET_C)) / _WATER_VAPOR_DENSITY_FACTOR
    # Clamp to [1, 100]% to stay in the valid psychrometric domain (avoids log(0) in dew point).
    return min(MAX_VALID_RH_PCT, max(MIN_VALID_RH_PCT, (ea_kpa / es_kpa) * 100.0))


def _is_in_sunrise_window(
    local_time: time,
    *,
    lights_on_time: time,
    window_minutes: float,
) -> bool:
    """Return True when ``local_time`` is inside ``[0, window_minutes)`` after ``lights_on_time``."""
    if not math.isfinite(window_minutes) or window_minutes <= 0.0:
        return False
    elapsed_minutes = (
        time_to_minutes(local_time) - time_to_minutes(lights_on_time)
    ) % _MINUTES_PER_DAY
    return elapsed_minutes < window_minutes


def _clamp_sim_temp(temp_c: float) -> float:
    """Clamp simulated air temperature into the valid Magnus psychrometric domain."""
    return min(_MAX_SIM_TEMP_C, max(_MIN_SIM_TEMP_C, temp_c))


def _integrate_lung_temp(
    cur_lung_temp: float,
    *,
    baseline_lung_temp: float,
    dt_min: float,
    ac_state: ActuatorStateSnapshot | None = None,
) -> float:
    """Advance lung-room temperature by one stability-clamped Euler step.

    Relaxes passively toward ``baseline_lung_temp`` when AC is absent or idle, and applies
    setpoint-clamped active cooling while AC is running above its target setpoint.
    """
    safe_dt = _clamp_euler_dt_min(dt_min)
    if safe_dt == 0.0:
        return _clamp_sim_temp(cur_lung_temp)
    drift_fraction = min(1.0, _LUNG_DRIFT_RATE_PER_MIN * safe_dt)
    passive_temp = cur_lung_temp + (baseline_lung_temp - cur_lung_temp) * drift_fraction
    if ac_state is None or not ac_state.is_on:
        return _clamp_sim_temp(passive_temp)
    setpoint = ac_state.level_pct
    if setpoint is not None:
        if not math.isfinite(setpoint) or cur_lung_temp <= setpoint:
            return _clamp_sim_temp(passive_temp)
        cooled_temp = passive_temp + _LUNG_AC_COOLING_C_PER_MIN * safe_dt
        # Prevent coarse Euler steps from overshooting below the AC thermostat setpoint,
        # while still honoring passive drift if ambient is colder than the setpoint.
        return _clamp_sim_temp(max(min(passive_temp, setpoint), cooled_temp))
    return _clamp_sim_temp(passive_temp + _LUNG_AC_COOLING_C_PER_MIN * safe_dt)


def _step_lung_room_ac(
    demand: LungRoomDemand,
    room_targets: SharedLungRoomTargets,
    room_ac_state: ActuatorStateSnapshot,
    *,
    now: datetime,
    cfg: ControllerConfig,
    cur_lung_temp: float,
    baseline_lung_temp: float,
    dt_min: float,
) -> tuple[ActuatorStateSnapshot, float, bool, LungRoomArbitrationResult]:
    """Arbitrate and integrate one coupled Lung-Room AC tick for closed-loop simulation."""
    cooler_id = room_targets.cooler_id
    actuator_states: dict[str, ActuatorStateSnapshot] = (
        {cooler_id: room_ac_state} if cooler_id else {}
    )
    arb = arbitrate_lung_room(
        (demand,),
        room_targets,
        actuator_states=actuator_states,
        now_utc=now,
        min_cycle_on_seconds=cfg.min_cycle_on_seconds,
        min_cycle_off_seconds=cfg.min_cycle_off_seconds,
    )
    if not cooler_id:
        next_lung_temp = _integrate_lung_temp(
            cur_lung_temp,
            baseline_lung_temp=baseline_lung_temp,
            dt_min=dt_min,
        )
        return room_ac_state, next_lung_temp, False, arb
    ac_cmd = next((c for c in arb.commands if c.actuator_id == cooler_id), None)
    transitioned = False
    next_state = room_ac_state
    if ac_cmd is not None:
        transitioned = ac_cmd.turn_on != room_ac_state.is_on
        next_state = ActuatorStateSnapshot(
            cooler_id,
            ActuatorRole.COOLER,
            ac_cmd.turn_on,
            ac_cmd.level_pct,
            last_changed_at=now if transitioned else room_ac_state.last_changed_at,
        )
    next_lung_temp = _integrate_lung_temp(
        cur_lung_temp,
        baseline_lung_temp=baseline_lung_temp,
        dt_min=dt_min,
        ac_state=next_state,
    )
    return next_state, next_lung_temp, transitioned, arb


def _apply_sim_commands(
    act_state: dict[str, ActuatorStateSnapshot],
    commands: Sequence[ActuatorCommand],
    *,
    now: datetime,
) -> int:
    """Apply tick commands to simulated actuator states; return cooler transition count."""
    cooler_toggles = 0
    for cmd in commands:
        prev = act_state[cmd.actuator_id]
        # Mirror adapters/base.py: P2/P3 commands are skipped while a manual hold is active.
        if (
            prev.manual_hold_until is not None
            and prev.manual_hold_until > now
            and not cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ):
            continue
        changed_at = now if prev.is_on != cmd.turn_on else (prev.last_changed_at or now)
        if cmd.role is ActuatorRole.COOLER and prev.is_on != cmd.turn_on:
            cooler_toggles += 1
        level_pct = 100.0 if cmd.level_pct is None else cmd.level_pct
        power_w = (
            _GROW_LIGHT_NOMINAL_POWER_W * (level_pct / 100.0)
            if (cmd.role is ActuatorRole.GROW_LIGHT and cmd.turn_on)
            else None
        )
        act_state[cmd.actuator_id] = ActuatorStateSnapshot(
            actuator_id=cmd.actuator_id,
            role=cmd.role,
            is_on=cmd.turn_on,
            level_pct=cmd.level_pct,
            power_w=power_w,
            last_changed_at=changed_at,
            manual_hold_until=prev.manual_hold_until,
        )
    return cooler_toggles


def _step_tent_physics(
    tent_temp_c: float,
    tent_ah_g_m3: float,
    *,
    lung_temp_c: float,
    lung_ah_g_m3: float,
    act_state: Mapping[str, ActuatorStateSnapshot],
    led_heat_c_min: float,
    dt_min: float,
) -> tuple[float, float]:
    """Advance lumped tent temperature and absolute humidity by one clamped Euler step."""
    safe_dt = _clamp_euler_dt_min(dt_min)
    light_act = act_state["light.led"]
    exh_act = act_state["fan.exhaust"]
    light_pct = (light_act.level_pct or 0.0) if light_act.is_on else 0.0
    exh_pct = (exh_act.level_pct or 0.0) if exh_act.is_on else 0.0

    air_exchange_rate = _BASE_AIR_EXCHANGE_PER_MIN + _MAX_EXHAUST_EXCHANGE_PER_MIN * (
        exh_pct / 100.0
    )
    mix_fraction = min(1.0, air_exchange_rate * safe_dt)

    led_heat_c_min_eff = led_heat_c_min * (light_pct / 100.0)
    heater_c_min = _HEATER_RATE_C_MIN if act_state["heater.tent"].is_on else 0.0
    cooler_act = act_state.get("cooler.tent")
    cooler_on = cooler_act is not None and cooler_act.is_on
    cooler_c_min = _COOLER_RATE_C_MIN if cooler_on else 0.0
    dehum_heat_c_min = _DEHUM_HEAT_C_MIN if act_state["dehum.tent"].is_on else 0.0
    hum_cool_c_min = _HUM_COOL_C_MIN if act_state["hum.tent"].is_on else 0.0

    raw_temp = (
        tent_temp_c
        + (lung_temp_c - tent_temp_c) * mix_fraction
        + (led_heat_c_min_eff + heater_c_min + cooler_c_min + dehum_heat_c_min + hum_cool_c_min)
        * safe_dt
    )
    next_temp = _clamp_sim_temp(raw_temp)

    transpiration_g_m3_min = (
        _LIGHT_TRANSPIRATION_G_M3_MIN if light_pct > 0.0 else _DARK_TRANSPIRATION_G_M3_MIN
    )
    hum_add = _HUM_ADD_G_M3_MIN if act_state["hum.tent"].is_on else 0.0
    dehum_remove = _DEHUM_REMOVE_G_M3_MIN if act_state["dehum.tent"].is_on else 0.0
    # Active cooling coils condense moisture from tent air alongside sensible cooling.
    cooler_dehum_remove = _COOLER_DEHUM_G_M3_MIN if cooler_on else 0.0
    # Floor at 2.0 g/m^3 so aggressive dehumidification or coarse steps cannot go <= 0.
    next_ah = max(
        _MIN_TENT_AH_G_M3,
        tent_ah_g_m3
        + (lung_ah_g_m3 - tent_ah_g_m3) * mix_fraction
        + (transpiration_g_m3_min + hum_add + dehum_remove + cooler_dehum_remove) * safe_dt,
    )
    return next_temp, next_ah


def _resolve_simulation_targets(config: SimulationConfig) -> EffectivePhaseTargets:
    """Resolve effective phase targets for autopilot/standby or manual target mode."""
    base_targets = resolve_effective_targets(config.phase, genetics=config.genetics)
    if config.operating_mode is OperatingMode.MANUAL:
        return resolve_manual_targets(
            base_targets,
            target_mode=config.manual_target_mode,
            target_temp_c=config.manual_target_temp_c,
            target_rh_pct=config.manual_target_rh_pct,
            target_vpd_kpa=config.manual_target_vpd_kpa,
            night_temp_drop_c=config.manual_night_temp_drop_c,
        )
    return base_targets


def _build_initial_actuators(
    config: SimulationConfig,
    *,
    hold_until: datetime | None,
) -> dict[str, ActuatorStateSnapshot]:
    """Create deterministic initial actuator snapshots for the simulated growbox."""
    act_state: dict[str, ActuatorStateSnapshot] = {
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        "fan.exhaust": ActuatorStateSnapshot(
            "fan.exhaust",
            ActuatorRole.EXHAUST_FAN,
            config.exhaust_hold_pct is None or config.exhaust_hold_pct > 0.0,
            25.0 if config.exhaust_hold_pct is None else config.exhaust_hold_pct,
            manual_hold_until=hold_until,
        ),
        "fan.circ": ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        "hum.tent": ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        "dehum.tent": ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        "heater.tent": ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    }
    if config.include_tent_cooler:
        act_state["cooler.tent"] = ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False)
    return act_state


def run_simulation_config(config: SimulationConfig) -> SimulationSummary:
    """Simulate coupled tent thermodynamics driven by ``evaluate_tick`` for ``config``."""
    targets = _resolve_simulation_targets(config)
    cfg = ControllerConfig(
        lights_on_time=config.lights_on_time,
        min_cycle_on_seconds=120.0,
        nominal_ppfd_umol=DEFAULT_NOMINAL_PPFD_UMOL,
    )
    sunrise_window_min = (
        max(0.0, cfg.sunrise_ramp_minutes) + DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES
    )

    now = datetime.combine(_SIM_START_DATE, config.lights_on_time, tzinfo=UTC)
    tent_temp = _INITIAL_TENT_TEMP_C
    tent_ah = absolute_humidity_g_m3(tent_temp, _INITIAL_TENT_RH_PCT)
    cur_lung_temp = config.lung_temp_c
    lung_ah = absolute_humidity_g_m3(cur_lung_temp, config.lung_rh_pct)

    total_steps = _compute_total_steps(config.hours, config.step_seconds)
    dt_min = config.step_seconds / _SECONDS_PER_MINUTE
    hold_until = (
        now + timedelta(seconds=(total_steps + 1) * config.step_seconds)
        if config.exhaust_hold_pct is not None
        else None
    )

    room_targets: SharedLungRoomTargets | None = None
    room_ac_state: ActuatorStateSnapshot | None = None
    if config.include_lung_room_ac:
        room_targets = SharedLungRoomTargets(cooler_id=config.lung_room_cooler_id)
        room_ac_state = ActuatorStateSnapshot(
            config.lung_room_cooler_id,
            ActuatorRole.COOLER,
            False,
            None,
            last_changed_at=now - timedelta(minutes=10),
        )

    act_state = _build_initial_actuators(config, hold_until=hold_until)
    counters = PersistentCounters(run_started_at=now, phase_started_at=now)
    metrics = _TickMetrics()

    for step_idx in range(total_steps):
        tent_rh = _rh_from_ah(tent_temp, tent_ah)
        metrics.record_environment(tent_temp, tent_rh)

        elapsed_h = (step_idx * config.step_seconds) / _SECONDS_PER_HOUR
        temp_outage = (
            config.temp_sensor_outage_hours is not None
            and config.temp_sensor_outage_hours[0] <= elapsed_h < config.temp_sensor_outage_hours[1]
        )
        observed_tent_temp = None if temp_outage else round(tent_temp, 2)
        cur_lung_rh = _rh_from_ah(cur_lung_temp, lung_ah)
        observed_lung_rh = round(cur_lung_rh, 2) if config.lung_rh_available else None

        snap = TickSnapshot(
            now_utc=now,
            local_time=now.time(),
            local_dt=now,
            operating_mode=config.operating_mode,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, observed_tent_temp, round(tent_rh, 2)),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, round(cur_lung_temp, 2), observed_lung_rh
            ),
            actuators=tuple(act_state.values()),
            counters=counters,
            config=cfg,
        )
        res = evaluate_tick(snap)
        if (
            room_targets is not None
            and room_ac_state is not None
            and res.lung_room_demand is not None
        ):
            room_ac_state, next_lung_temp, ac_toggled, arb = _step_lung_room_ac(
                res.lung_room_demand,
                room_targets,
                room_ac_state,
                now=now,
                cfg=cfg,
                cur_lung_temp=cur_lung_temp,
                baseline_lung_temp=config.lung_temp_c,
                dt_min=dt_min,
            )
            metrics.lung_ac_transitions += int(ac_toggled)
            res = reconcile_lung_room_assist(
                res,
                snapshot=snap,
                assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
            )
        else:
            # Continue relaxing lung-room temperature toward ambient or the active AC setpoint
            # when demand is absent rather than freezing cur_lung_temp indefinitely.
            next_lung_temp = _integrate_lung_temp(
                cur_lung_temp,
                baseline_lung_temp=config.lung_temp_c,
                dt_min=dt_min,
                ac_state=room_ac_state,
            )

        counters = res.counters
        metrics.record_tick(
            res,
            targets=targets,
            cfg=cfg,
            observed_tent_temp=observed_tent_temp,
            cur_lung_temp=cur_lung_temp,
            local_time=now.time(),
            sunrise_window_min=sunrise_window_min,
        )
        metrics.cooler_transitions += _apply_sim_commands(act_state, res.commands, now=now)
        tent_temp, tent_ah = _step_tent_physics(
            tent_temp,
            tent_ah,
            lung_temp_c=cur_lung_temp,
            lung_ah_g_m3=lung_ah,
            act_state=act_state,
            led_heat_c_min=config.led_heat_c_min,
            dt_min=dt_min,
        )
        cur_lung_temp = next_lung_temp
        now += timedelta(seconds=config.step_seconds)

    return metrics.to_summary(
        total_steps=total_steps,
        step_seconds=config.step_seconds,
        counters=counters,
    )


def run_simulation(
    *,
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    manual_target_mode: ManualTargetMode = ManualTargetMode.TEMP_VPD,
    manual_target_temp_c: float = 24.0,
    manual_target_rh_pct: float = 55.0,
    manual_target_vpd_kpa: float = 1.1,
    manual_night_temp_drop_c: float = 0.0,
    hours: int = _DEFAULT_HOURS,
    step_seconds: int = _DEFAULT_STEP_SECONDS,
    lung_temp_c: float = 20.5,
    lung_rh_pct: float = 46.0,
    temp_sensor_outage_hours: tuple[float, float] | None = None,
    lung_rh_available: bool = True,
    exhaust_hold_pct: float | None = None,
    include_tent_cooler: bool = True,
    include_lung_room_ac: bool = False,
    led_heat_c_min: float = 0.42,
    lights_on_time: time = _DEFAULT_LIGHTS_ON_TIME,
    lung_room_cooler_id: str = _DEFAULT_LUNG_ROOM_COOLER_ID,
) -> SimulationSummary:
    """Simulate coupled tent thermodynamics driven by ``evaluate_tick`` over ``hours``."""
    return run_simulation_config(
        SimulationConfig(
            phase=phase,
            genetics=genetics,
            operating_mode=operating_mode,
            manual_target_mode=manual_target_mode,
            manual_target_temp_c=manual_target_temp_c,
            manual_target_rh_pct=manual_target_rh_pct,
            manual_target_vpd_kpa=manual_target_vpd_kpa,
            manual_night_temp_drop_c=manual_night_temp_drop_c,
            hours=hours,
            step_seconds=step_seconds,
            lung_temp_c=lung_temp_c,
            lung_rh_pct=lung_rh_pct,
            temp_sensor_outage_hours=temp_sensor_outage_hours,
            lung_rh_available=lung_rh_available,
            exhaust_hold_pct=exhaust_hold_pct,
            include_tent_cooler=include_tent_cooler,
            include_lung_room_ac=include_lung_room_ac,
            led_heat_c_min=led_heat_c_min,
            lights_on_time=lights_on_time,
            lung_room_cooler_id=lung_room_cooler_id,
        )
    )


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`main`."""

    phase: str = GrowthPhase.LATE_FLOWER.value
    hours: int = _DEFAULT_HOURS


def _parse_positive_hours(raw: str) -> int:
    """Parse and validate a positive bounded CLI ``--hours`` integer argument."""
    try:
        hours = int(raw)
    except ValueError as err:
        msg = f"invalid integer value: {raw!r}"
        raise argparse.ArgumentTypeError(msg) from err
    if not (1 <= hours <= MAX_SIMULATION_HOURS):
        msg = f"must be between 1 and {MAX_SIMULATION_HOURS} (got {hours})"
        raise argparse.ArgumentTypeError(msg)
    return hours


def _build_parser() -> argparse.ArgumentParser:
    """Build the strict CLI parser for standalone climate simulations."""
    # Disable prefix abbreviation so partial flags like ``--ho`` fail explicitly.
    parser = argparse.ArgumentParser(
        description="Simulate KrautControl climate autopilot.",
        allow_abbrev=False,
    )
    parser.add_argument(
        "--phase",
        choices=_PHASE_CHOICES,
        default=GrowthPhase.LATE_FLOWER.value,
    )
    parser.add_argument(
        "--hours",
        type=_parse_positive_hours,
        default=_DEFAULT_HOURS,
        help=f"Simulation duration in hours (1..{MAX_SIMULATION_HOURS}, default: {_DEFAULT_HOURS}).",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for running deterministic scenario simulations."""
    parser = _build_parser()
    args = parser.parse_args(argv, namespace=_CliArgs())
    phase = GrowthPhase(args.phase)

    summary = run_simulation(phase=phase, hours=args.hours)
    optimal_status = ControllerStatus.OPTIMAL.value
    print(
        f"Phase={phase.value} Hours={summary.simulated_hours} "
        f"Temp=[{summary.min_temp_c}, {summary.max_temp_c}]°C "
        f"RH=[{summary.min_rh_pct}, {summary.max_rh_pct}]% "
        f"MeanLeafVPD={summary.mean_leaf_vpd_kpa} kPa "
        f"DLI={summary.final_dli_mol_m2_d} mol/m²/d "
        f"Stability={summary.final_stability_score}% "
        f"Status={optimal_status}:{summary.status_counts.get(optimal_status, 0)}"
    )
    if summary.simultaneous_heat_and_cool_ticks > 0 or summary.simultaneous_hum_and_dehum_ticks > 0:
        print(
            f"ERROR: mutual-exclusion conflict detected "
            f"(heat/cool={summary.simultaneous_heat_and_cool_ticks}, "
            f"hum/dehum={summary.simultaneous_hum_and_dehum_ticks})"
        )
        return 1
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
