"""Standalone multi-day coupled Growbox + Lung-Room physics & controller simulator."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta

from custom_components.kraut_control.const import DEFAULT_NOMINAL_PPFD_UMOL
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    absolute_humidity_g_m3,
    evaluate_tick,
    resolve_effective_targets,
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


def _rh_from_ah(temp_c: float, ah_g_m3: float) -> float:
    # Inverse of absolute_humidity_g_m3: 2166.74 = (M_w / R) * 1000 in (g*K)/(m^3*kPa).
    ea_kpa = (ah_g_m3 * (temp_c + 273.15)) / 2166.74
    es_kpa = saturation_vapor_pressure_kpa(temp_c)
    # Clamp to [1, 100]% to stay in the valid psychrometric domain (avoids log(0) in dew point).
    return min(100.0, max(1.0, (ea_kpa / es_kpa) * 100.0))


def run_simulation(
    *,
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    hours: int = 24,
    step_seconds: int = 60,
    lung_temp_c: float = 20.5,
    lung_rh_pct: float = 46.0,
    temp_sensor_outage_hours: tuple[float, float] | None = None,
    lung_rh_available: bool = True,
) -> SimulationSummary:
    """Simulate coupled tent thermodynamics driven by ``evaluate_tick`` over ``hours``."""
    if hours <= 0:
        msg = f"hours must be > 0 (got {hours})"
        raise ValueError(msg)
    if step_seconds <= 0:
        msg = f"step_seconds must be > 0 (got {step_seconds})"
        raise ValueError(msg)

    targets = resolve_effective_targets(phase, genetics=genetics)
    cfg = ControllerConfig(
        lights_on_time=time(6, 0),
        min_cycle_on_seconds=120.0,
        nominal_ppfd_umol=DEFAULT_NOMINAL_PPFD_UMOL,
    )

    now = datetime(2026, 12, 10, 6, 0, tzinfo=UTC)
    tent_temp = 22.0
    tent_ah = absolute_humidity_g_m3(tent_temp, 52.0)
    lung_ah = absolute_humidity_g_m3(lung_temp_c, lung_rh_pct)

    act_state: dict[str, ActuatorStateSnapshot] = {
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        "fan.exhaust": ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 25.0),
        "fan.circ": ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
        "hum.tent": ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        "dehum.tent": ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        "heater.tent": ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        "cooler.tent": ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
    }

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
        observed_lung_rh = lung_rh_pct if lung_rh_available else None

        snap = TickSnapshot(
            now_utc=now,
            local_time=now.time(),
            local_dt=now,
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, observed_tent_temp, round(tent_rh, 2)),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, lung_temp_c, observed_lung_rh),
            actuators=tuple(act_state.values()),
            counters=counters,
            config=cfg,
        )
        res = evaluate_tick(snap)
        counters = res.counters
        status_counts[res.status.value] = status_counts.get(res.status.value, 0) + 1
        if res.growbox_metrics is not None:
            vpd_sum += res.growbox_metrics.leaf_vpd_kpa
            vpd_count += 1

        # Apply commands and verify mutual-exclusion invariants
        cmd_by_role = {c.role: c for c in res.commands}
        heater_cmd = cmd_by_role.get(ActuatorRole.HEATER)
        cooler_cmd = cmd_by_role.get(ActuatorRole.COOLER)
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

        for cmd in res.commands:
            prev = act_state[cmd.actuator_id]
            changed_at = now if prev.is_on != cmd.turn_on else (prev.last_changed_at or now)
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
            )

        # First-order lumped tent energy & moisture balance (bounded mixing for large dt)
        light_pct = (
            (act_state["light.led"].level_pct or 0.0) if act_state["light.led"].is_on else 0.0
        )
        exh_pct = (
            (act_state["fan.exhaust"].level_pct or 0.0) if act_state["fan.exhaust"].is_on else 0.0
        )
        air_exchange_rate = 0.04 + 0.45 * (exh_pct / 100.0)
        mix_fraction = min(1.0, air_exchange_rate * dt_min)

        led_heat_c_min = 0.42 * (light_pct / 100.0)
        heater_c_min = 0.35 if act_state["heater.tent"].is_on else 0.0
        cooler_c_min = -0.45 if act_state["cooler.tent"].is_on else 0.0
        dehum_heat_c_min = 0.14 if act_state["dehum.tent"].is_on else 0.0
        hum_cool_c_min = -0.04 if act_state["hum.tent"].is_on else 0.0

        tent_temp += (lung_temp_c - tent_temp) * mix_fraction + (
            led_heat_c_min + heater_c_min + cooler_c_min + dehum_heat_c_min + hum_cool_c_min
        ) * dt_min

        transpiration_g_m3_min = 0.32 if light_pct > 0.0 else 0.09
        hum_add = 0.55 if act_state["hum.tent"].is_on else 0.0
        dehum_remove = -0.65 if act_state["dehum.tent"].is_on else 0.0
        # Floor at 2.0 g/m^3 so aggressive dehumidification or large step_seconds cannot go <= 0.
        tent_ah = max(
            2.0,
            tent_ah
            + (lung_ah - tent_ah) * mix_fraction
            + (transpiration_g_m3_min + hum_add + dehum_remove) * dt_min,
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
