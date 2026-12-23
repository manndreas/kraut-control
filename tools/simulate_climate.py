"""Standalone multi-day coupled Growbox + Lung-Room physics & controller simulator."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta

from custom_components.kraut_control.const import DEFAULT_NOMINAL_PPFD_UMOL
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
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
)


@dataclass(frozen=True, slots=True)
class SimulationSummary:
    """Aggregated outcome of a multi-day closed-loop growbox simulation."""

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
    status_counts: dict[str, int]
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


def _rh_from_ah(temp_c: float, ah_g_m3: float) -> float:
    # Inverse of absolute_humidity_g_m3: 2166.74 = (M_w / R) * 1000 in (g*K)/(m^3*kPa).
    ea_kpa = (ah_g_m3 * (temp_c + 273.15)) / 2166.74
    es_kpa = saturation_vapor_pressure_kpa(temp_c)
    # Clamp to [1, 100]% to stay in the valid psychrometric domain (avoids log(0) in dew point).
    return min(100.0, max(1.0, (ea_kpa / es_kpa) * 100.0))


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
    arb = arbitrate_lung_room(
        (demand,),
        room_targets,
        actuator_states={"climate.room_ac": room_ac_state},
        now_utc=now,
        min_cycle_on_seconds=cfg.min_cycle_on_seconds,
        min_cycle_off_seconds=cfg.min_cycle_off_seconds,
    )
    ac_cmd = next((c for c in arb.commands if c.actuator_id == "climate.room_ac"), None)
    transitioned = False
    next_state = room_ac_state
    if ac_cmd is not None:
        transitioned = ac_cmd.turn_on != room_ac_state.is_on
        next_state = ActuatorStateSnapshot(
            "climate.room_ac",
            ActuatorRole.COOLER,
            ac_cmd.turn_on,
            ac_cmd.level_pct,
            last_changed_at=now if transitioned else room_ac_state.last_changed_at,
        )
    ac_cooling = (
        -0.18
        if (
            next_state.is_on
            and (next_state.level_pct is None or cur_lung_temp > next_state.level_pct)
        )
        else 0.0
    )
    next_lung_temp = (
        cur_lung_temp + ((baseline_lung_temp - cur_lung_temp) * 0.03 + ac_cooling) * dt_min
    )
    return next_state, next_lung_temp, transitioned, arb


def _apply_sim_commands(
    act_state: dict[str, ActuatorStateSnapshot],
    commands: tuple[ActuatorCommand, ...],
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
            300.0 * (level_pct / 100.0)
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
    hours: int = 24,
    step_seconds: int = 60,
    lung_temp_c: float = 20.5,
    lung_rh_pct: float = 46.0,
    temp_sensor_outage_hours: tuple[float, float] | None = None,
    lung_rh_available: bool = True,
    exhaust_hold_pct: float | None = None,
    include_tent_cooler: bool = True,
    include_lung_room_ac: bool = False,
    led_heat_c_min: float = 0.42,
) -> SimulationSummary:
    """Simulate coupled tent thermodynamics driven by ``evaluate_tick`` over ``hours``."""
    if hours <= 0:
        msg = f"hours must be > 0 (got {hours})"
        raise ValueError(msg)
    if step_seconds <= 0:
        msg = f"step_seconds must be > 0 (got {step_seconds})"
        raise ValueError(msg)

    base_targets = resolve_effective_targets(phase, genetics=genetics)
    targets = (
        resolve_manual_targets(
            base_targets,
            target_mode=manual_target_mode,
            target_temp_c=manual_target_temp_c,
            target_rh_pct=manual_target_rh_pct,
            target_vpd_kpa=manual_target_vpd_kpa,
            night_temp_drop_c=manual_night_temp_drop_c,
        )
        if operating_mode is OperatingMode.MANUAL
        else base_targets
    )
    cfg = ControllerConfig(
        lights_on_time=time(6, 0),
        min_cycle_on_seconds=120.0,
        nominal_ppfd_umol=DEFAULT_NOMINAL_PPFD_UMOL,
    )

    now = datetime(2026, 12, 10, 6, 0, tzinfo=UTC)
    tent_temp = 22.0
    tent_ah = absolute_humidity_g_m3(tent_temp, 52.0)
    cur_lung_temp = lung_temp_c
    lung_ah = absolute_humidity_g_m3(cur_lung_temp, lung_rh_pct)
    hold_until = now + timedelta(hours=hours + 1) if exhaust_hold_pct is not None else None
    room_targets = (
        SharedLungRoomTargets(cooler_id="climate.room_ac") if include_lung_room_ac else None
    )
    room_ac_state = ActuatorStateSnapshot(
        "climate.room_ac",
        ActuatorRole.COOLER,
        False,
        None,
        last_changed_at=now - timedelta(minutes=10),
    )

    act_state: dict[str, ActuatorStateSnapshot] = {
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        "fan.exhaust": ActuatorStateSnapshot(
            "fan.exhaust",
            ActuatorRole.EXHAUST_FAN,
            (exhaust_hold_pct is None or exhaust_hold_pct > 0.0),
            25.0 if exhaust_hold_pct is None else exhaust_hold_pct,
            manual_hold_until=hold_until,
        ),
        "fan.circ": ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        "hum.tent": ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        "dehum.tent": ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        "heater.tent": ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    }
    if include_tent_cooler:
        act_state["cooler.tent"] = ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False)

    counters = PersistentCounters(run_started_at=now, phase_started_at=now)
    total_steps = max(1, int((hours * 3600) // step_seconds))
    dt_min = step_seconds / 60.0

    min_t = 999.0
    max_t = -999.0
    min_rh = 999.0
    max_rh = -999.0
    vpd_sum = 0.0
    vpd_count = 0
    heat_cool_conflicts = 0
    hum_dehum_conflicts = 0
    max_exhaust_pct = 0.0
    cooler_on_ticks = 0
    cooler_transitions = 0
    lung_cool_request_ticks = 0
    lung_ac_transitions = 0
    min_lung_cool_setpoint_c: float | None = None
    exhaust_min_drop_while_warm_ticks = 0
    sunrise_heater_ticks = 0
    at_capacity_ticks = 0
    action_hint_ticks = 0
    status_counts: dict[str, int] = {}

    for step_idx in range(total_steps):
        tent_rh = _rh_from_ah(tent_temp, tent_ah)
        min_t = min(min_t, tent_temp)
        max_t = max(max_t, tent_temp)
        min_rh = min(min_rh, tent_rh)
        max_rh = max(max_rh, tent_rh)

        elapsed_h = (step_idx * step_seconds) / 3600.0
        temp_outage = (
            temp_sensor_outage_hours is not None
            and temp_sensor_outage_hours[0] <= elapsed_h < temp_sensor_outage_hours[1]
        )
        observed_tent_temp = None if temp_outage else round(tent_temp, 2)
        cur_lung_rh = _rh_from_ah(cur_lung_temp, lung_ah)
        observed_lung_rh = round(cur_lung_rh, 2) if lung_rh_available else None

        snap = TickSnapshot(
            now_utc=now,
            local_time=now.time(),
            local_dt=now,
            operating_mode=operating_mode,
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
        next_lung_temp = cur_lung_temp
        if room_targets is not None and res.lung_room_demand is not None:
            room_ac_state, next_lung_temp, ac_toggled, arb = _step_lung_room_ac(
                res.lung_room_demand,
                room_targets,
                room_ac_state,
                now=now,
                cfg=cfg,
                cur_lung_temp=cur_lung_temp,
                baseline_lung_temp=lung_temp_c,
                dt_min=dt_min,
            )
            lung_ac_transitions += int(ac_toggled)
            res = reconcile_lung_room_assist(
                res,
                snapshot=snap,
                assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
            )
        counters = res.counters
        at_capacity_ticks += int(any(state == "at_capacity" for _, state in res.capacity_states))
        action_hint_ticks += int(bool(res.action_hints))
        status_counts[res.status.value] = status_counts.get(res.status.value, 0) + 1
        if res.growbox_metrics is not None:
            vpd_sum += res.growbox_metrics.leaf_vpd_kpa
            vpd_count += 1

        if res.lung_room_demand is not None and res.lung_room_demand.request_cool:
            lung_cool_request_ticks += 1
            if res.lung_room_demand.target_room_temp_c is not None:
                min_lung_cool_setpoint_c = (
                    res.lung_room_demand.target_room_temp_c
                    if min_lung_cool_setpoint_c is None
                    else min(min_lung_cool_setpoint_c, res.lung_room_demand.target_room_temp_c)
                )

        # Apply commands and verify mutual-exclusion invariants
        cmd_by_role = {c.role: c for c in res.commands}
        exh_cmd = cmd_by_role.get(ActuatorRole.EXHAUST_FAN)
        if exh_cmd is not None and exh_cmd.level_pct is not None:
            max_exhaust_pct = max(max_exhaust_pct, exh_cmd.level_pct)
            active_band = targets.day_temp_c if res.is_lights_on else targets.night_temp_c
            if (
                targets.control_temperature
                and observed_tent_temp is not None
                and observed_tent_temp > active_band.high + 0.2
                and observed_tent_temp > cur_lung_temp + 0.55
                and exh_cmd.level_pct <= cfg.min_exhaust_pct + 0.1
            ):
                exhaust_min_drop_while_warm_ticks += 1
        heater_cmd = cmd_by_role.get(ActuatorRole.HEATER)
        cooler_cmd = cmd_by_role.get(ActuatorRole.COOLER)
        sunrise_heater_ticks += int(
            heater_cmd is not None
            and heater_cmd.turn_on
            and res.is_lights_on
            and ((now.hour * 60 + now.minute - 360) % 1440) < 30
        )
        if cooler_cmd is not None and cooler_cmd.turn_on:
            cooler_on_ticks += 1
        if (
            heater_cmd is not None
            and cooler_cmd is not None
            and heater_cmd.turn_on
            and cooler_cmd.turn_on
        ):
            heat_cool_conflicts += 1
        hum_cmd = cmd_by_role.get(ActuatorRole.HUMIDIFIER)
        dehum_cmd = cmd_by_role.get(ActuatorRole.DEHUMIDIFIER)
        if hum_cmd is not None and dehum_cmd is not None and hum_cmd.turn_on and dehum_cmd.turn_on:
            hum_dehum_conflicts += 1

        cooler_transitions += _apply_sim_commands(act_state, res.commands, now=now)

        # First-order lumped tent energy & moisture balance (bounded mixing for large dt)
        light_pct = (
            (act_state["light.led"].level_pct or 0.0) if act_state["light.led"].is_on else 0.0
        )
        exh_pct = (
            (act_state["fan.exhaust"].level_pct or 0.0) if act_state["fan.exhaust"].is_on else 0.0
        )
        air_exchange_rate = 0.04 + 0.45 * (exh_pct / 100.0)
        mix_fraction = min(1.0, air_exchange_rate * dt_min)

        led_heat_c_min_eff = led_heat_c_min * (light_pct / 100.0)
        heater_c_min = 0.35 if act_state["heater.tent"].is_on else 0.0
        cooler_act = act_state.get("cooler.tent")
        cooler_c_min = -0.45 if (cooler_act is not None and cooler_act.is_on) else 0.0
        dehum_heat_c_min = 0.14 if act_state["dehum.tent"].is_on else 0.0
        hum_cool_c_min = -0.04 if act_state["hum.tent"].is_on else 0.0

        tent_temp += (cur_lung_temp - tent_temp) * mix_fraction + (
            led_heat_c_min_eff + heater_c_min + cooler_c_min + dehum_heat_c_min + hum_cool_c_min
        ) * dt_min
        cur_lung_temp = next_lung_temp

        transpiration_g_m3_min = 0.32 if light_pct > 0.0 else 0.09
        hum_add = 0.55 if act_state["hum.tent"].is_on else 0.0
        dehum_remove = -0.65 if act_state["dehum.tent"].is_on else 0.0
        # Active cooling coils condense moisture from tent air alongside sensible cooling.
        cooler_dehum_remove = -0.18 if (cooler_act is not None and cooler_act.is_on) else 0.0
        # Floor at 2.0 g/m^3 so aggressive dehumidification or large step_seconds cannot go <= 0.
        tent_ah = max(
            2.0,
            tent_ah
            + (lung_ah - tent_ah) * mix_fraction
            + (transpiration_g_m3_min + hum_add + dehum_remove + cooler_dehum_remove) * dt_min,
        )
        now += timedelta(seconds=step_seconds)

    return SimulationSummary(
        steps=total_steps,
        simulated_hours=round((total_steps * step_seconds) / 3600.0, 2),
        min_temp_c=round(min_t, 2),
        max_temp_c=round(max_t, 2),
        min_rh_pct=round(min_rh, 2),
        max_rh_pct=round(max_rh, 2),
        mean_leaf_vpd_kpa=round(vpd_sum / max(1, vpd_count), 3),
        final_dli_mol_m2_d=counters.accumulated_dli_mol_m2_d,
        final_stability_score=counters.stability_score_ema,
        simultaneous_heat_and_cool_ticks=heat_cool_conflicts,
        simultaneous_hum_and_dehum_ticks=hum_dehum_conflicts,
        status_counts=status_counts,
        max_exhaust_pct=round(max_exhaust_pct, 1),
        cooler_on_ticks=cooler_on_ticks,
        cooler_transitions=cooler_transitions,
        lung_cool_request_ticks=lung_cool_request_ticks,
        lung_ac_transitions=lung_ac_transitions,
        min_lung_cool_setpoint_c=min_lung_cool_setpoint_c,
        exhaust_min_drop_while_warm_ticks=exhaust_min_drop_while_warm_ticks,
        sunrise_heater_ticks=sunrise_heater_ticks,
        final_lamp_warmup_rise_c=counters.lamp_warmup_rise_c,
        at_capacity_ticks=at_capacity_ticks,
        action_hint_ticks=action_hint_ticks,
        final_role_load=counters.role_load,
    )


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for running deterministic scenario simulations."""
    parser = argparse.ArgumentParser(description="Simulate KrautControl climate autopilot.")
    parser.add_argument(
        "--phase",
        choices=[p.value for p in GrowthPhase],
        default=GrowthPhase.LATE_FLOWER.value,
    )
    parser.add_argument("--hours", type=int, default=24)
    args = parser.parse_args(argv)

    summary = run_simulation(phase=GrowthPhase(args.phase), hours=args.hours)
    print(
        f"Phase={args.phase} Hours={summary.simulated_hours} "
        f"Temp=[{summary.min_temp_c}, {summary.max_temp_c}]°C "
        f"RH=[{summary.min_rh_pct}, {summary.max_rh_pct}]% "
        f"MeanLeafVPD={summary.mean_leaf_vpd_kpa} kPa "
        f"DLI={summary.final_dli_mol_m2_d} mol/m²/d "
        f"Stability={summary.final_stability_score}% "
        f"Status={ControllerStatus.OPTIMAL.value}:{summary.status_counts.get('optimal', 0)}"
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
