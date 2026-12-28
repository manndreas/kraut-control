"""Tests for phase-aware electricity forecasting and gain-aware Lung-Room pre-cooling."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_POWER_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_ROOM_TO_TENT_GAIN,
    MAX_ROOM_TO_TENT_GAIN,
    MIN_ROOM_TO_TENT_GAIN,
    STORAGE_MINOR_VERSION,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.read_models import (
    collect_completed_phase_rates,
    collect_prior_phase_rates,
    compute_run_energy_projection,
)
from custom_components.kraut_control.engine import (
    PLAN_PHASES,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    estimate_remaining_run_days,
    evaluate_tick,
    project_run_electricity_cost,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.energy_forecast import (
    DEFAULT_PHOTOPERIOD_PHASE_DAYS,
    interpolate_dim_curve_watts,
    phase_light_index,
)
from custom_components.kraut_control.engine.profiles import PHASE_PROFILES
from custom_components.kraut_control.frontend.widgets.run_overview import (
    build_run_overview_response,
)
from custom_components.kraut_control.persistence import (
    LastRunSummary,
    PhaseRecord,
    RunMetadata,
    StoredGrowboxState,
)
from custom_components.kraut_control.runs.export import async_build_growbox_export
from custom_components.kraut_control.runs.lifecycle import (
    apply_finish_run,
    apply_phase_change,
    apply_start_new_run,
    archive_active_cultivation_run,
)

from ._helpers import make_growbox_entry, make_tick


def _simulate_true_run_kwh_per_day(
    phase: GrowthPhase,
    *,
    lamp_full_watts: float = 300.0,
    baseline_watts: float = 45.0,
) -> float:
    """Return realistic daily kWh for one phase under a 300 W dimmable LED + 45 W constant fans."""
    prof = PHASE_PROFILES[phase]
    hours_on = 0.0 if prof.lock_light_off else prof.photoperiod_hours_on
    light_w = lamp_full_watts * (prof.default_light_intensity_pct / 100.0)
    return (light_w * hours_on + baseline_watts * 24.0) / 1000.0


def test_multiphase_forecast_beats_flat_average_at_day_3_30_and_70() -> None:
    """Phase-aware forecast strictly beats flat run-average at days 3, 30, 70 and stays monotonic."""
    daily_kwh_by_phase = {p: _simulate_true_run_kwh_per_day(p) for p in PLAN_PHASES}
    true_total_kwh = sum(
        daily_kwh_by_phase[p] * DEFAULT_PHOTOPERIOD_PHASE_DAYS[p] for p in PLAN_PHASES
    )

    cumulative_kwh = 0.0
    total_day = 0
    completed_rates: dict[str, float] = {}
    checkpoints: dict[int, tuple[float, float]] = {}

    for phase in PLAN_PHASES:
        planned = DEFAULT_PHOTOPERIOD_PHASE_DAYS[phase]
        phase_kwh = 0.0
        for p_day in range(1, planned + 1):
            total_day += 1
            day_kwh = daily_kwh_by_phase[phase]
            cumulative_kwh += day_kwh
            phase_kwh += day_kwh
            elapsed_hours = total_day * 24.0

            proj = project_run_electricity_cost(
                current_energy_kwh=cumulative_kwh,
                elapsed_hours=elapsed_hours,
                price_per_kwh=0.32,
                phase=phase,
                genetics=GeneticsType.PHOTOPERIOD,
                phase_day=p_day,
                phase_energy_kwh=phase_kwh,
                phase_energy_hours=p_day * 24.0,
                completed_phase_rates=completed_rates or None,
            )
            assert proj is not None
            # Monotonicity invariant: projected total can never drop below consumed energy.
            assert proj.projected_total_kwh >= round(cumulative_kwh, 2) - 0.01
            assert (
                proj.projected_total_cost_low
                <= proj.projected_total_cost
                <= proj.projected_total_cost_high
            )

            if total_day in (3, 30, 70, 91):
                rem = estimate_remaining_run_days(phase, GeneticsType.PHOTOPERIOD, phase_day=p_day)
                flat_kwh = cumulative_kwh + (cumulative_kwh / total_day) * rem
                checkpoints[total_day] = (
                    abs(proj.projected_total_kwh - true_total_kwh),
                    abs(flat_kwh - true_total_kwh),
                )
        completed_rates[phase.value] = phase_kwh / planned

    for day in (3, 30, 70, 91):
        phase_err, flat_err = checkpoints[day]
        assert phase_err < flat_err, (
            f"Day {day}: phase_err={phase_err:.2f} >= flat_err={flat_err:.2f}"
        )


def test_per_role_energy_accounting_shared_sensor_unavailable_and_dim_curve() -> None:
    """Per-role kWh skips unavailable ticks, groups shared sensors under other, and learns dim curve."""
    t0 = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    cfg = ControllerConfig(lights_on_time=time(6, 0))
    counters = PersistentCounters(run_started_at=t0, phase_started_at=t0, last_tick_utc=t0)

    # 1) Mixed actuators: dedicated light (200 W @ 80%), exhaust (30 W), circ (15 W),
    #    shared plug (100 W on both dehum + heater -> counted once as "other"), unavailable cooler.
    actuators = (
        ActuatorStateSnapshot(
            "light.led",
            ActuatorRole.GROW_LIGHT,
            True,
            level_pct=80.0,
            power_w=200.0,
            power_sensor_id="sensor.led_power",
            power_sensor_shared=False,
        ),
        ActuatorStateSnapshot(
            "fan.exhaust",
            ActuatorRole.EXHAUST_FAN,
            True,
            level_pct=50.0,
            power_w=30.0,
            power_sensor_id="sensor.exh_power",
        ),
        ActuatorStateSnapshot(
            "fan.circ",
            ActuatorRole.CIRCULATION_FAN,
            True,
            level_pct=30.0,
            power_w=15.0,
            power_sensor_id="sensor.circ_power",
        ),
        ActuatorStateSnapshot(
            "switch.dehum",
            ActuatorRole.DEHUMIDIFIER,
            True,
            power_w=100.0,
            power_sensor_id="sensor.shared_strip",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "switch.heater",
            ActuatorRole.HEATER,
            False,
            power_w=100.0,
            power_sensor_id="sensor.shared_strip",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "switch.cooler",
            ActuatorRole.COOLER,
            False,
            power_w=None,
            power_sensor_id="sensor.unavail_power",
        ),
        ActuatorStateSnapshot(
            "switch.nan_act",
            ActuatorRole.HUMIDIFIER,
            False,
            power_w=math.nan,
        ),
    )

    # Tick 1 (+60 s): registers bucket 80% with 0 s stable so far (bucket transition)
    res1 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=60),
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=actuators,
            counters=counters,
            config=cfg,
            local_dt=t0 + timedelta(seconds=60),
        )
    )
    c1 = res1.counters
    # Total power = 200 + 30 + 15 + 100 = 345 W over 1/60 h = 0.00575 kWh
    assert c1.energy.energy_kwh_current_run == pytest.approx(0.00575, abs=1e-5)
    assert c1.energy.phase_energy_kwh == pytest.approx(0.00575, abs=1e-5)
    assert c1.energy.phase_energy_hours == pytest.approx(1.0 / 60.0, abs=1e-4)
    role_map = dict(c1.energy.role_energy_kwh)
    assert role_map["grow_light"] == pytest.approx(200.0 / 60000.0, abs=1e-5)
    assert role_map["exhaust_fan"] == pytest.approx(30.0 / 60000.0, abs=1e-5)
    assert role_map["circulation_fan"] == pytest.approx(15.0 / 60000.0, abs=1e-5)
    assert role_map["other"] == pytest.approx(100.0 / 60000.0, abs=1e-5)
    assert "dehumidifier" not in role_map
    assert c1.energy.light_dim_stable_bucket == 80
    assert c1.energy.light_dim_stable_seconds == 0.0
    assert c1.energy.light_dim_curve == ()

    # Tick 2 (+300 s): stable >= 5 min at bucket 80% -> records 200.0 W
    res2 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=360),
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=actuators,
            counters=c1,
            config=cfg,
            local_dt=t0 + timedelta(seconds=360),
        )
    )
    c2 = res2.counters
    assert dict(c2.energy.light_dim_curve) == {80: 200.0}

    # Tick 3 (+60 s at 220 W): EMA updates bucket 80% toward 220 W (0.75*200 + 0.25*220 = 205 W)
    actuators_warm = (
        ActuatorStateSnapshot(
            "light.led",
            ActuatorRole.GROW_LIGHT,
            True,
            level_pct=80.0,
            power_w=220.0,
            power_sensor_id="sensor.led_power",
            power_sensor_shared=False,
        ),
    )
    res3 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=420),
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=actuators_warm,
            counters=c2,
            config=cfg,
            local_dt=t0 + timedelta(seconds=420),
        )
    )
    assert dict(res3.counters.energy.light_dim_curve) == {80: 205.0}

    # Tick 4 (+60 s with all power sensors unavailable): must NOT advance phase_energy_hours or kWh
    res4 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=480),
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0, None),
            ),
            counters=res3.counters,
            config=cfg,
            local_dt=t0 + timedelta(seconds=480),
        )
    )
    assert res4.counters.energy.phase_energy_hours == res3.counters.energy.phase_energy_hours
    assert (
        res4.counters.energy.energy_kwh_current_run == res3.counters.energy.energy_kwh_current_run
    )
    assert res4.counters.energy.light_dim_stable_bucket is None
    assert dict(res4.counters.energy.light_dim_curve) == {80: 205.0}


def test_dim_curve_interpolation_prior_history_and_edge_cases() -> None:
    """Cover dim-curve interpolation, prior-run blending, drying/curing modes, and edge guards."""
    assert interpolate_dim_curve_watts({}, 50.0) is None
    assert interpolate_dim_curve_watts({50: 140.0}, math.nan) is None
    assert interpolate_dim_curve_watts({50: 140.0}, 0.0) == 0.0
    assert interpolate_dim_curve_watts({50: 140.0, 100: 300.0}, 25.0) == pytest.approx(70.0)
    assert interpolate_dim_curve_watts({50: 140.0, 100: 300.0}, 75.0) == pytest.approx(220.0)
    assert interpolate_dim_curve_watts({50: 140.0}, 100.0) == pytest.approx(280.0)

    # Light index for drying is 0 and autoflower uses custom hours_on
    assert phase_light_index(GrowthPhase.DRYING, genetics=GeneticsType.PHOTOPERIOD) == 0.0
    assert phase_light_index(
        GrowthPhase.EARLY_FLOWER, genetics=GeneticsType.AUTOFLOWER, autoflower_hours_on=20.0
    ) == pytest.approx(20.0)

    # Dim-curve projection
    proj_dim = project_run_electricity_cost(
        current_energy_kwh=8.0,
        elapsed_hours=72.0,
        price_per_kwh=0.35,
        phase=GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=3,
        phase_energy_kwh=8.0,
        phase_energy_hours=72.0,
        role_energy_kwh=(("grow_light", 5.5), ("exhaust_fan", 2.5)),
        light_dim_curve=((30, 90.0), (100, 320.0)),
    )
    assert proj_dim is not None
    assert proj_dim.forecast_method == "dim_curve"
    assert any(seg.source == "dim_curve" for seg in proj_dim.phase_breakdown)

    # Prior-run phase_history blending (matching genetics preferred + drying included)
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    archived = (
        LastRunSummary(
            finished_at=now - timedelta(days=10),
            total_days=90,
            flower_days=48,
            total_energy_kwh=250.0,
            metadata=RunMetadata(genetics_type="photoperiod"),
            phase_history=(
                PhaseRecord(
                    "early_veg",
                    now - timedelta(days=90),
                    now - timedelta(days=75),
                    15,
                    energy_kwh=37.5,
                ),
                PhaseRecord(
                    "early_flower",
                    now - timedelta(days=40),
                    now - timedelta(days=20),
                    21,
                    energy_kwh=84.0,
                ),
            ),
            drying_days=7,
            drying_energy_kwh=7.0,
        ),
        LastRunSummary(
            finished_at=now - timedelta(days=100),
            total_days=72,
            flower_days=31,
            total_energy_kwh=180.0,
            metadata=RunMetadata(genetics_type="autoflower"),
            phase_history=(
                PhaseRecord(
                    "early_flower",
                    now - timedelta(days=140),
                    now - timedelta(days=126),
                    14,
                    energy_kwh=98.0,
                ),
            ),
        ),
    )
    prior_photo = collect_prior_phase_rates(archived, genetics=GeneticsType.PHOTOPERIOD)
    assert prior_photo["early_flower"] == pytest.approx(4.0)
    assert prior_photo["drying"] == pytest.approx(1.0)
    assert collect_completed_phase_rates(archived[0].phase_history)["early_veg"] == pytest.approx(
        2.5
    )

    proj_prior = project_run_electricity_cost(
        current_energy_kwh=6.0,
        elapsed_hours=72.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=3,
        prior_phase_rates=prior_photo,
    )
    assert proj_prior is not None
    assert proj_prior.forecast_method == "phase_history"
    assert any(seg.source == "prior_history" for seg in proj_prior.phase_breakdown)

    # Drying phase without direct rate uses prior drying rate or 20% baseline
    proj_dry_prior = project_run_electricity_cost(
        current_energy_kwh=200.0,
        elapsed_hours=2000.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.DRYING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=1,
        prior_phase_rates={"drying": 0.9},
    )
    assert proj_dry_prior is not None
    assert proj_dry_prior.phase_breakdown[0].source == "prior_history"

    proj_dry_fallback = project_run_electricity_cost(
        current_energy_kwh=200.0,
        elapsed_hours=2000.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.DRYING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=2,
    )
    assert proj_dry_fallback is not None
    assert proj_dry_fallback.phase_breakdown[0].projected_daily_kwh < 1.0


def test_store_energy_and_gain_roundtrip_and_lifecycle_preservation(hass: HomeAssistant) -> None:
    """Energy & gain counter fields roundtrip cleanly, clamp safely, and survive lifecycle transitions."""
    assert STORAGE_MINOR_VERSION == 2
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    entry = make_growbox_entry(
        name="Forecast Tent",
        genetics_type="photoperiod",
        options={CONF_ELECTRICITY_PRICE_PER_KWH: 0.32},
    )
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(
            run_started_at=now - timedelta(days=20),
            phase_started_at=now - timedelta(days=10),
            energy=EnergyCounters(
                energy_kwh_current_run=42.5,
                lifetime_energy_kwh=142.5,
                phase_energy_kwh=25.0,
                phase_energy_hours=240.0,
                role_energy_kwh=(("exhaust_fan", 7.5), ("grow_light", 35.0)),
                light_dim_curve=((40, 120.0), (80, 240.0)),
                light_dim_stable_bucket=80,
                light_dim_stable_seconds=300.0,
            ),
            climate_loop=ClimateLoopState(
                room_to_tent_gain=0.62,
                lung_cool_baseline_room_temp_c=21.5,
                lung_cool_baseline_tent_temp_c=27.2,
            ),
            last_tick_utc=now,
        ),
        current_run_phase_history=[
            PhaseRecord(
                phase="seedling",
                started_at=now - timedelta(days=20),
                ended_at=now - timedelta(days=10),
                duration_days=10,
                energy_kwh=17.5,
            ),
            PhaseRecord(
                phase="early_veg",
                started_at=now - timedelta(days=10),
            ),
        ],
    )

    raw = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.counters.energy.phase_energy_kwh == pytest.approx(25.0)
    assert reloaded.counters.energy.phase_energy_hours == pytest.approx(240.0)
    assert dict(reloaded.counters.energy.role_energy_kwh) == {
        "exhaust_fan": 7.5,
        "grow_light": 35.0,
    }
    assert dict(reloaded.counters.energy.light_dim_curve) == {40: 120.0, 80: 240.0}
    assert reloaded.counters.energy.light_dim_stable_bucket == 80
    assert reloaded.counters.energy.light_dim_stable_seconds == 300.0
    assert reloaded.counters.climate_loop.room_to_tent_gain == pytest.approx(0.62)
    assert reloaded.counters.climate_loop.lung_cool_baseline_room_temp_c == pytest.approx(21.5)
    assert reloaded.counters.climate_loop.lung_cool_baseline_tent_temp_c == pytest.approx(27.2)
    assert reloaded.current_run_phase_history[0].energy_kwh == pytest.approx(17.5)

    # Missing optional counter blocks default cleanly & corrupt values are clamped
    stripped = {
        **raw,
        "counters": {
            k: v for k, v in raw["counters"].items() if k not in {"energy", "climate_loop"}
        },
    }
    upgraded = StoredGrowboxState.from_dict(stripped)
    assert upgraded.counters.climate_loop.room_to_tent_gain == pytest.approx(
        DEFAULT_ROOM_TO_TENT_GAIN
    )
    assert upgraded.counters.energy.role_energy_kwh == ()
    assert upgraded.counters.energy.light_dim_curve == ()

    corrupt = {
        **raw,
        "counters": {
            **raw["counters"],
            "climate_loop": {
                **raw["counters"]["climate_loop"],
                "room_to_tent_gain": 9.0,
            },
            "energy": {
                **raw["counters"]["energy"],
                "light_dim_curve": {"bad": 100.0, "0": 50.0, "50": 150.0, "150": 400.0},
                "light_dim_stable_bucket": 200,
            },
        },
    }
    clamped = StoredGrowboxState.from_dict(corrupt)
    assert clamped.counters.climate_loop.room_to_tent_gain == pytest.approx(MAX_ROOM_TO_TENT_GAIN)
    assert dict(clamped.counters.energy.light_dim_curve) == {50: 150.0}
    assert clamped.counters.energy.light_dim_stable_bucket is None

    # Phase transition records phase_energy_kwh on closed PhaseRecord & preserves dim curve / gain
    apply_phase_change(state, now=now, next_phase=GrowthPhase.LATE_VEG)
    assert state.current_run_phase_history[1].energy_kwh == pytest.approx(25.0)
    assert state.counters.energy.phase_energy_kwh == 0.0
    assert state.counters.energy.phase_energy_hours == 0.0
    assert dict(state.counters.energy.role_energy_kwh) == {"exhaust_fan": 7.5, "grow_light": 35.0}
    assert dict(state.counters.energy.light_dim_curve) == {40: 120.0, 80: 240.0}
    assert state.counters.climate_loop.room_to_tent_gain == pytest.approx(0.62)

    # Archive & finish_run preserve dim curve + gain and persist role_energy_kwh on LastRunSummary
    archived = archive_active_cultivation_run(hass, entry, state, now=now + timedelta(days=5))
    assert dict(archived.role_energy_kwh) == {"exhaust_fan": 7.5, "grow_light": 35.0}
    reloaded_archive = StoredGrowboxState.from_dict(state.to_dict())
    assert reloaded_archive.last_run_summary is not None
    assert dict(reloaded_archive.last_run_summary.role_energy_kwh) == {
        "exhaust_fan": 7.5,
        "grow_light": 35.0,
    }

    apply_finish_run(hass, entry, state, now=now + timedelta(days=6), next_phase=GrowthPhase.DRYING)
    assert dict(state.counters.energy.light_dim_curve) == {40: 120.0, 80: 240.0}
    assert state.counters.climate_loop.room_to_tent_gain == pytest.approx(0.62)
    assert state.counters.energy.role_energy_kwh == ()

    apply_start_new_run(hass, entry, state, now=now + timedelta(days=14))
    assert dict(state.counters.energy.light_dim_curve) == {40: 120.0, 80: 240.0}
    assert state.counters.climate_loop.room_to_tent_gain == pytest.approx(0.62)


def test_gain_aware_lung_room_precooling_capacity_freeze_and_floors() -> None:
    """Verify gain-aware pre-cooling learning, at_capacity freeze, poor-coupling taper, and hard floors."""
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 -> base cool 22.5 °C
    exh = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),)

    # 1) Gain learning EMA: room drops 1.0 °C (22.0 -> 21.0), tent drops 0.9 °C (27.5 -> 26.6)
    c_start = PersistentCounters(
        last_tick_utc=t0,
        climate_loop=ClimateLoopState(
            pi_integral_error=40.0,
            exhaust_saturated_seconds=180.0,
            lung_cool_assist_latched=True,
            lung_cool_setpoint_offset_c=1.0,
            room_to_tent_gain=0.75,
            lung_cool_baseline_room_temp_c=22.0,
            lung_cool_baseline_tent_temp_c=27.5,
        ),
    )
    res_learn = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=10),
            targets=targets,
            temp_c=26.6,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=c_start,
            local_dt=t0 + timedelta(minutes=10),
        )
    )
    # observed gain = 0.9 / 1.0 = 0.90 -> EMA = 0.8 * 0.75 + 0.2 * 0.90 = 0.78
    assert res_learn.counters.climate_loop.room_to_tent_gain == pytest.approx(0.78)
    assert res_learn.counters.climate_loop.lung_cool_baseline_room_temp_c == pytest.approx(21.0)
    assert res_learn.counters.climate_loop.lung_cool_baseline_tent_temp_c == pytest.approx(26.6)
    assert res_learn.lung_room_demand is not None
    assert res_learn.lung_room_demand.pre_cooling_offset_c > 0.0
    assert res_learn.lung_room_demand.base_cool_room_temp_c == pytest.approx(22.5)

    # 2) Poor coupling (room drops 1.0 °C with 0 tent drop): gain drops & deeper stepping freezes
    res_no_benefit = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=10),
            targets=targets,
            temp_c=27.6,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=c_start,
            local_dt=t0 + timedelta(minutes=10),
        )
    )
    assert res_no_benefit.counters.climate_loop.room_to_tent_gain < 0.75
    assert res_no_benefit.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(1.0)

    # 3) Room cooler at_capacity: offset freezes at prev_offset instead of pushing deeper
    c_at_cap = PersistentCounters(
        last_tick_utc=t0,
        climate_loop=ClimateLoopState(
            pi_integral_error=40.0,
            exhaust_saturated_seconds=180.0,
            lung_cool_assist_latched=True,
            lung_cool_setpoint_offset_c=1.5,
        ),
        saturation_active_seconds=(("room_assist:cooler", DEFAULT_APPLIANCE_SATURATION_SECONDS),),
    )
    res_cap = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=10),
            targets=targets,
            temp_c=28.0,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=c_at_cap,
            local_dt=t0 + timedelta(minutes=10),
        )
    )
    assert res_cap.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(1.5)

    # 4) Low gain (< 0.5) tapers extra pre-cool depth vs high gain; hard floors always hold
    c_low_gain = PersistentCounters(
        last_tick_utc=t0,
        climate_loop=ClimateLoopState(
            pi_integral_error=40.0,
            exhaust_saturated_seconds=180.0,
            room_to_tent_gain=MIN_ROOM_TO_TENT_GAIN,
        ),
    )
    c_high_gain = PersistentCounters(
        last_tick_utc=t0,
        climate_loop=ClimateLoopState(
            pi_integral_error=40.0,
            exhaust_saturated_seconds=180.0,
            room_to_tent_gain=MAX_ROOM_TO_TENT_GAIN,
        ),
    )
    # Run 60 min (6 steps of 10 min) so both converge to their respective targets
    for step in range(1, 7):
        now = t0 + timedelta(minutes=10 * step)
        snap_args: dict[str, Any] = {
            "now_utc": now,
            "local_time": time(12 + (10 * step) // 60, (10 * step) % 60),
            "local_dt": now,
            "operating_mode": OperatingMode.AUTOPILOT,
            "targets": targets,
            "growbox": ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            "lung_room": ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 45.0),
            "actuators": exh,
        }
        c_low_gain = evaluate_tick(TickSnapshot(counters=c_low_gain, **snap_args)).counters
        c_high_gain = evaluate_tick(TickSnapshot(counters=c_high_gain, **snap_args)).counters
    assert c_low_gain.climate_loop.lung_cool_setpoint_offset_c < 1.5
    assert c_high_gain.climate_loop.lung_cool_setpoint_offset_c <= 1.0

    # 5) Arbiter surfaces pre-cooling metadata when room cooler is engaged with offset > 0
    arb = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=19.5,
                pre_cooling_offset_c=3.0,
                base_cool_room_temp_c=22.5,
            ),
        ),
        SharedLungRoomTargets(cooler_id="climate.room_ac"),
    )
    assert arb.pre_cooling_active is True
    assert arb.pre_cooling_offset_c == pytest.approx(3.0)
    assert arb.pre_cooling_target_temp_c == pytest.approx(19.5)
    assert arb.pre_cooling_base_temp_c == pytest.approx(22.5)


async def test_sensor_widget_and_export_surface_forecast_roles_and_precool_detail(
    hass: HomeAssistant,
) -> None:
    """Verify HA sensors, Run widget, and export payload expose forecast and pre-cooling end-to-end."""
    hass.states.async_set("sensor.tent_temp", "28.0")
    hass.states.async_set("sensor.tent_rh", "50.0")
    hass.states.async_set("sensor.room_temp", "21.0")
    hass.states.async_set("sensor.room_rh", "48.0")
    hass.states.async_set("sensor.tent_power", "240")
    hass.states.async_set("light.grow_led", "on", {"brightness": 255})
    hass.states.async_set("fan.exhaust", "on", {"percentage": 100})
    hass.states.async_set("climate.room_ac", "cool", {"temperature": 21.0})

    entry = make_growbox_entry(
        name="Energy Tent",
        temp_sensors=("sensor.tent_temp",),
        humidity_sensors=("sensor.tent_rh",),
        genetics_type=GeneticsType.PHOTOPERIOD.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        grow_light="light.grow_led",
        exhaust_fan="fan.exhaust",
        options={
            CONF_POWER_SENSOR: "sensor.tent_power",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.32,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Room",
                "unique_id": "basement_room",
                "data": {
                    CONF_ROOM_NAME: "Basement Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_temp"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_rh"],
                    CONF_ROOM_CLIMATE: "climate.room_ac",
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                    CONF_MIN_ROOM_TEMP_C: 16.0,
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = coord.data.snapshot.now_utc
    # Seed 48 h runtime + role energy + saturated exhaust + active pre-cooling offset
    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(hours=48),
        phase_started_at=now - timedelta(hours=48),
        energy=EnergyCounters(
            energy_kwh_current_run=10.0,
            lifetime_energy_kwh=10.0,
            phase_energy_kwh=10.0,
            phase_energy_hours=48.0,
            role_energy_kwh=(("exhaust_fan", 2.0), ("grow_light", 7.5), ("other", 0.5)),
        ),
        climate_loop=ClimateLoopState(
            exhaust_saturated_seconds=180.0,
            pi_integral_error=40.0,
            lung_cool_assist_latched=True,
            lung_cool_setpoint_offset_c=2.5,
            room_to_tent_gain=0.82,
        ),
        last_tick_utc=now - timedelta(seconds=60),
    )
    await coord.async_refresh()
    await hass.async_block_till_done()

    # 1) Projected cost sensor attributes
    proj_state = hass.states.get("sensor.energy_tent_projected_run_electricity_cost")
    assert proj_state is not None
    assert proj_state.attributes["warmup_complete"] is True
    assert proj_state.attributes["forecast_method"] == "light_index"
    assert (
        proj_state.attributes["projected_total_cost_low"]
        <= float(proj_state.state)
        <= proj_state.attributes["projected_total_cost_high"]
    )
    assert proj_state.attributes["role_energy_kwh"]["grow_light"] >= 7.5
    assert proj_state.attributes["role_energy_kwh"]["other"] >= 0.5
    assert len(proj_state.attributes["phase_breakdown"]) >= 2

    # 2) Lung-Room status sensor exposes pre-cooling detail in EN and DE
    lung_state = hass.states.get("sensor.basement_room_status")
    assert lung_state is not None
    assert lung_state.attributes["pre_cooling_active"] is True
    assert lung_state.attributes["room_to_tent_gain"] == pytest.approx(0.82)
    assert "Pre-cooling Lung Room" in str(lung_state.attributes["pre_cooling_detail"])
    assert lung_state.attributes["status_reason"] == lung_state.attributes["pre_cooling_detail"]

    hass.config.language = "de"
    await coord.async_refresh()
    await hass.async_block_till_done()
    lung_state_de = hass.states.get("sensor.basement_room_status")
    assert lung_state_de is not None
    assert "Kühlt Lung Room zur Zelt-Unterstützung vor" in str(
        lung_state_de.attributes["pre_cooling_detail"]
    )
    hass.config.language = "en"

    # 3) Run widget payload exposes range, forecast_method, and role_breakdown
    run_payload = build_run_overview_response(hass, language="en", growbox="Energy Tent")
    assert run_payload["found"] is True
    energy = run_payload["energy"]
    assert energy is not None
    assert energy["forecast_method"] == "light_index"
    assert energy["projected_cost"] is not None
    assert energy["projected_cost_low"] is not None
    assert energy["projected_cost_high"] is not None
    assert energy["projected_cost_low"] <= energy["projected_cost"] <= energy["projected_cost_high"]
    roles = energy.get("role_breakdown") or []
    assert roles[0]["role"] == "grow_light"
    assert sum(r["pct"] for r in roles) == pytest.approx(100.0, abs=0.5)

    # 4) Export includes phase energy_kwh and role_energy_kwh
    export_payload = await async_build_growbox_export(
        hass, entry, coord.stored_state, run_selection="current", include_statistics=False
    )
    run_export = export_payload["runs"][0]
    assert run_export["role_energy_kwh"]["grow_light"] >= 7.5
    phase_kwh = run_export["phase_history"][0].get("energy_kwh")
    assert phase_kwh is not None
    assert phase_kwh >= 10.0

    # 5) compute_run_energy_projection directly with minimal args still works
    direct = compute_run_energy_projection(
        counters=coord.stored_state.counters,
        now_utc=now,
        active_phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=0.32,
    )
    assert direct.projection is not None

    # 6) Target-only pre-cooling detail fallback when room is already at target temp
    from custom_components.kraut_control.sensor import _format_pre_cooling_detail

    assert (
        _format_pre_cooling_detail(
            lang="en", room_temp_c=19.0, base_temp_c=19.0, target_temp_c=19.5
        )
        == "Pre-cooling Lung Room (19.5 °C) to assist tent"
    )
    assert (
        _format_pre_cooling_detail(
            lang="de", room_temp_c=None, base_temp_c=None, target_temp_c=None
        )
        is None
    )

    # 7) Standalone 0 W advances phase_energy_hours (valid dark reading), unavailable skips it.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        energy=replace(coord.stored_state.counters.energy, phase_energy_hours=10.0),
        last_tick_utc=coord.data.snapshot.now_utc - timedelta(seconds=600),
    )
    hass.states.async_set("sensor.light_power", "unavailable")
    hass.states.async_set("sensor.exhaust_power", "unavailable")
    hass.states.async_set("sensor.tent_power", "0", {"unit_of_measurement": "W"})
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert coord.stored_state.counters.energy.phase_energy_hours > 10.0

    hours_after_zero = coord.stored_state.counters.energy.phase_energy_hours
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        last_tick_utc=coord.data.snapshot.now_utc - timedelta(seconds=600),
    )
    hass.states.async_set("sensor.tent_power", "unavailable")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert coord.stored_state.counters.energy.phase_energy_hours == pytest.approx(hours_after_zero)

    # 8) collect_prior_phase_rates does not double-count drying when both phase_history and
    #    drying_energy_kwh are populated on the same archived run.
    t0 = datetime(2026, 3, 1, tzinfo=UTC)
    run_with_both = LastRunSummary(
        finished_at=t0 + timedelta(days=90),
        total_days=90,
        flower_days=50,
        total_energy_kwh=200.0,
        run_id="run-1",
        run_number=1,
        metadata=RunMetadata(run_name="R1", genetics_type="photoperiod"),
        started_at=t0,
        phase_history=(
            PhaseRecord(
                phase="drying",
                started_at=t0 + timedelta(days=83),
                ended_at=t0 + timedelta(days=90),
                duration_days=7,
                energy_kwh=7.0,  # 1.0 kWh/day
            ),
        ),
        drying_days=7,
        drying_energy_kwh=7.0,
    )
    run_with_drying_only = LastRunSummary(
        finished_at=t0 + timedelta(days=90),
        total_days=90,
        flower_days=50,
        total_energy_kwh=210.0,
        run_id="run-2",
        run_number=2,
        metadata=RunMetadata(run_name="R2", genetics_type="photoperiod"),
        started_at=t0,
        drying_days=7,
        drying_energy_kwh=21.0,  # 3.0 kWh/day
    )
    prior_rates = collect_prior_phase_rates(
        [run_with_both, run_with_drying_only],
        genetics=GeneticsType.PHOTOPERIOD,
    )
    # Median of [1.0, 3.0] is 2.0 (would be 1.0 if run_with_both were double-counted!).
    assert prior_rates["drying"] == pytest.approx(2.0)


def test_lung_cool_no_benefit_latch_persists_across_ticks_clears_and_roundtrips() -> None:
    """no_cooling_benefit latches across ticks to hold offset steady until tent drops or assist ends."""
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    exh = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),)

    # Tick 1: Room dropped 1.0 °C (22.0 -> 21.0) with zero tent drop (27.5 -> 27.6) -> latch True
    c0 = PersistentCounters(
        last_tick_utc=t0,
        climate_loop=ClimateLoopState(
            pi_integral_error=40.0,
            exhaust_saturated_seconds=180.0,
            lung_cool_assist_latched=True,
            lung_cool_setpoint_offset_c=1.0,
            room_to_tent_gain=0.75,
            lung_cool_baseline_room_temp_c=22.0,
            lung_cool_baseline_tent_temp_c=27.5,
        ),
    )
    r1 = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=10),
            targets=targets,
            temp_c=27.6,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=c0,
            local_dt=t0 + timedelta(minutes=10),
        )
    )
    assert r1.counters.climate_loop.lung_cool_no_benefit is True
    assert r1.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(1.0)

    # Tick 2: Room holds steady (room_drop=0.0 < 0.5) and tent still hasn't cooled -> stays latched!
    r2 = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=20),
            targets=targets,
            temp_c=27.6,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=r1.counters,
            local_dt=t0 + timedelta(minutes=20),
        )
    )
    assert r2.counters.climate_loop.lung_cool_no_benefit is True
    assert r2.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(1.0)

    # Tick 3: Tent finally starts dropping (27.6 -> 27.2, tent_drop > 0) -> clears latch & resumes!
    r3 = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=30),
            targets=targets,
            temp_c=27.2,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=r2.counters,
            local_dt=t0 + timedelta(minutes=30),
        )
    )
    assert r3.counters.climate_loop.lung_cool_no_benefit is False
    assert r3.counters.climate_loop.lung_cool_setpoint_offset_c > 1.0

    # Assist ending clears latch cleanly
    r_end = evaluate_tick(
        make_tick(
            t0 + timedelta(minutes=30),
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=21.0,
            lung_rh_pct=48.0,
            actuators=exh,
            counters=r2.counters,
            local_dt=t0 + timedelta(minutes=30),
        )
    )
    assert r_end.counters.climate_loop.lung_cool_no_benefit is False

    # Persistence codec roundtrip + backward-compatible False default when missing
    st = StoredGrowboxState(active_phase=GrowthPhase.EARLY_FLOWER, counters=r2.counters)
    raw = st.to_dict()
    assert raw["counters"]["climate_loop"]["lung_cool_no_benefit"] is True
    assert StoredGrowboxState.from_dict(raw).counters.climate_loop.lung_cool_no_benefit is True
    raw["counters"]["climate_loop"].pop("lung_cool_no_benefit")
    assert StoredGrowboxState.from_dict(raw).counters.climate_loop.lung_cool_no_benefit is False


def test_energy_forecast_edge_cases_dim_curve_linear_fit_and_drying_fallback() -> None:
    """Cover invalid dim buckets, steep/flat linear fits, bad completed rates, and Drying fallback."""
    from custom_components.kraut_control.engine.energy_forecast import (
        interpolate_dim_curve_watts,
        project_run_electricity_cost,
    )

    # 1) Dim curve with only out-of-range / non-positive entries returns None
    assert interpolate_dim_curve_watts({0: 50.0, 150: 100.0, 50: -10.0}, 50.0) is None

    # 2) Steep completed phase rates trigger min_base intercept floor; invalid/unknown entries skipped
    proj_steep = project_run_electricity_cost(
        current_energy_kwh=100.0,
        elapsed_hours=240.0,
        price_per_kwh=0.35,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=3,
        phase_energy_kwh=20.0,
        phase_energy_hours=48.0,  # direct_daily = 10.0 kWh/d at L=12.0
        completed_phase_rates={
            "seedling": 0.5,  # low rate at L=9.0 -> negative raw intercept -> clamped to min_base
            "unknown_phase": 4.0,
            "early_veg": -1.0,
        },
    )
    assert proj_steep is not None
    assert proj_steep.forecast_method == "phase_history"
    assert proj_steep.projected_total_kwh >= 100.0

    # 3) Flat light-index completed phases (var_x < 0.5) fall back cleanly to light_share split
    proj_flat = project_run_electricity_cost(
        current_energy_kwh=30.0,
        elapsed_hours=120.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=2,
        completed_phase_rates={"early_veg": 6.0},
    )
    assert proj_flat is not None
    assert proj_flat.projected_total_kwh >= 30.0

    # 4) Drying without >= 12h direct rate and without role split uses run_avg * baseline factor
    proj_dry = project_run_electricity_cost(
        current_energy_kwh=120.0,
        elapsed_hours=480.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.DRYING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=1,
        phase_energy_kwh=1.0,
        phase_energy_hours=4.0,  # < 12h -> no direct rate; cur_light_index == 0.0
    )
    assert proj_dry is not None
    assert proj_dry.assumed_remaining_days == 14
    assert proj_dry.phase_breakdown[0].projected_daily_kwh > 0.0


def test_phase_light_schedule_sanitizes_overrides_and_non_finite_autoflower_hours() -> None:
    """Non-finite autoflower hours fall back to 18 h; overrides clamp cleanly without -0.0."""
    from custom_components.kraut_control.engine.energy_forecast import phase_light_schedule

    # Non-finite autoflower hours fall back to DEFAULT_AUTOFLOWER_HOURS_ON (18.0 h)
    for bad_hours in (math.nan, math.inf, -math.inf):
        hours, intensity = phase_light_schedule(
            GrowthPhase.EARLY_FLOWER,
            genetics=GeneticsType.AUTOFLOWER,
            autoflower_hours_on=bad_hours,
        )
        assert hours == 18.0
        assert intensity == 100.0

    # Non-finite overrides fall back to genetics / profile defaults
    assert phase_light_schedule(
        GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        autoflower_hours_on=20.0,
        hours_on_override=math.nan,
        intensity_override_pct=math.inf,
    ) == (20.0, 100.0)

    # Finite overrides clamp to [0, 24] / [0, 100] and normalize -0.0 to +0.0
    h_neg_zero, i_neg_zero = phase_light_schedule(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        hours_on_override=-0.0,
        intensity_override_pct=-0.0,
    )
    assert h_neg_zero == 0.0 and math.copysign(1.0, h_neg_zero) == 1.0
    assert i_neg_zero == 0.0 and math.copysign(1.0, i_neg_zero) == 1.0
    assert phase_light_schedule(
        GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        hours_on_override=30.0,
        intensity_override_pct=150.0,
    ) == (24.0, 100.0)
    assert phase_light_schedule(
        GrowthPhase.DRYING,
        genetics=GeneticsType.AUTOFLOWER,
        hours_on_override=18.0,
        intensity_override_pct=80.0,
    ) == (0.0, 0.0)


def test_dim_curve_inferred_baseline_uncertainty_sigma_and_flat_ols_fallback() -> None:
    """Cover dim-curve baseline inference, role-split sigma, flat OLS var_x, and invalid curves."""
    # Invalid-only dim curve returns None even at 0% intensity; bool entries are ignored
    assert interpolate_dim_curve_watts({0: 50.0, 150: 100.0, 50: -10.0}, 0.0) is None
    assert interpolate_dim_curve_watts({True: 100.0, 50: True}, 50.0) is None
    assert interpolate_dim_curve_watts(((50, 140.0), (100, 300.0)), 75.0) == pytest.approx(220.0)
    zero_w = interpolate_dim_curve_watts({50: 140.0}, -0.0)
    assert zero_w == 0.0 and math.copysign(1.0, zero_w) == 1.0
    assert interpolate_dim_curve_watts({1: 1e308}, 100.0) is None

    # Dim curve WITHOUT role_energy_kwh infers dim_baseline from cur_daily_kwh - lamp kWh
    proj_dim_inferred = project_run_electricity_cost(
        current_energy_kwh=12.0,
        elapsed_hours=72.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=3,
        light_dim_curve=((30, 90.0), (100, 300.0)),
    )
    assert proj_dim_inferred is not None
    assert proj_dim_inferred.forecast_method == "dim_curve"
    assert any(seg.source == "dim_curve" for seg in proj_dim_inferred.phase_breakdown)

    # Light-index method with measured role split uses narrower +-15% uncertainty than +-20%
    proj_uncalibrated = project_run_electricity_cost(
        current_energy_kwh=20.0,
        elapsed_hours=240.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    proj_role_split = project_run_electricity_cost(
        current_energy_kwh=20.0,
        elapsed_hours=240.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        role_energy_kwh=(
            ("grow_light", 15.0),
            ("exhaust_fan", 5.0),
            ("", 9.0),
            ("other", -1.0),
            ("heater", math.nan),
        ),
    )
    assert proj_uncalibrated is not None and proj_role_split is not None
    assert proj_role_split.forecast_method == "light_index"
    band_uncal = (
        proj_uncalibrated.projected_total_cost_high - proj_uncalibrated.projected_total_cost
    )
    band_role = proj_role_split.projected_total_cost_high - proj_role_split.projected_total_cost
    assert band_role < band_uncal

    # >= 2 OLS points with identical light index (var_x == 0 < 0.5) fall back to light-share split
    proj_flat_two_points = project_run_electricity_cost(
        current_energy_kwh=30.0,
        elapsed_hours=120.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=2,
        phase_energy_kwh=12.0,
        phase_energy_hours=48.0,
        completed_phase_rates={"early_veg": 6.0},
    )
    assert proj_flat_two_points is not None
    assert proj_flat_two_points.forecast_method == "phase_history"
    assert proj_flat_two_points.projected_total_kwh >= 30.0

    # Zero / negative tariff stays finite with 0.0 projected cost; CURING >= 1h computes avg daily
    proj_free = project_run_electricity_cost(
        current_energy_kwh=20.0,
        elapsed_hours=48.0,
        price_per_kwh=-0.0,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    assert proj_free is not None
    assert proj_free.projected_total_cost == 0.0
    assert math.copysign(1.0, proj_free.projected_total_cost) == 1.0
    assert proj_free.projected_total_kwh > 20.0

    proj_curing_24h = project_run_electricity_cost(
        current_energy_kwh=24.0,
        elapsed_hours=48.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.CURING,
        genetics=GeneticsType.PHOTOPERIOD,
    )
    assert proj_curing_24h is not None
    assert proj_curing_24h.avg_daily_kwh == 12.0
    assert proj_curing_24h.avg_daily_cost == 3.6


def test_energy_forecast_overflow_and_non_finite_guards() -> None:
    """Extreme finite inputs must never leak inf or NaN through forecast outputs."""
    # CURING cost overflow -> None
    assert (
        project_run_electricity_cost(
            current_energy_kwh=1e308,
            elapsed_hours=48.0,
            price_per_kwh=10.0,
            phase=GrowthPhase.CURING,
            genetics=GeneticsType.PHOTOPERIOD,
        )
        is None
    )

    # Active run_avg_daily_kwh overflow (1e308 over 1h) -> None
    assert (
        project_run_electricity_cost(
            current_energy_kwh=1e308,
            elapsed_hours=1.0,
            min_warmup_hours=1.0,
            price_per_kwh=0.30,
            phase=GrowthPhase.SEEDLING,
            genetics=GeneticsType.PHOTOPERIOD,
        )
        is None
    )

    # Segment / total overflow (including price == 0.0 where inf * 0.0 would be NaN) -> None
    assert (
        project_run_electricity_cost(
            current_energy_kwh=10.0,
            elapsed_hours=48.0,
            price_per_kwh=0.0,
            phase=GrowthPhase.SEEDLING,
            genetics=GeneticsType.PHOTOPERIOD,
            prior_phase_rates={"early_flower": 1e308},
        )
        is None
    )

    # OLS cov_xy / slope overflow falls back cleanly to light-share split
    proj_ols_overflow = project_run_electricity_cost(
        current_energy_kwh=20.0,
        elapsed_hours=48.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        completed_phase_rates={"seedling": 1e307, "early_veg": 1e308},
    )
    assert proj_ols_overflow is not None
    assert math.isfinite(proj_ols_overflow.projected_total_kwh)
    assert math.isfinite(proj_ols_overflow.projected_total_cost)

    # Huge daily kWh with tiny light index triggers light-share slope overflow fallback safely
    proj_slope_overflow = project_run_electricity_cost(
        current_energy_kwh=1e307,
        elapsed_hours=24.0,
        price_per_kwh=0.0,
        phase=GrowthPhase.DRYING,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=14,
        phase_plan={"drying": 14},
    )
    assert proj_slope_overflow is not None
    assert math.isfinite(proj_slope_overflow.projected_total_kwh)

    proj_tiny_li_slope = project_run_electricity_cost(
        current_energy_kwh=1e305,
        elapsed_hours=24.0,
        price_per_kwh=0.0,
        phase=GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_day=7,
        phase_plan={"late_flower": 7, "drying": 1},
        active_hours_on=0.01,
        active_light_intensity_pct=1.0,  # cur_light_index = 0.0001 -> slope overflows to inf
        role_energy_kwh=(("grow_light", 1e308), ("exhaust_fan", 1e308)),
    )
    assert proj_tiny_li_slope is not None
    assert math.isfinite(proj_tiny_li_slope.projected_total_kwh)

    # Dim-curve upward extrapolation overflow falls back cleanly without inf
    proj_dim_overflow = project_run_electricity_cost(
        current_energy_kwh=10.0,
        elapsed_hours=48.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.SEEDLING,
        genetics=GeneticsType.PHOTOPERIOD,
        light_dim_curve={1: 1e308},
    )
    assert proj_dim_overflow is not None
    assert proj_dim_overflow.forecast_method == "light_index"
    assert math.isfinite(proj_dim_overflow.projected_total_cost)

    # Overflowing direct phase rate falls back cleanly to run average
    proj_direct_overflow = project_run_electricity_cost(
        current_energy_kwh=10.0,
        elapsed_hours=48.0,
        price_per_kwh=0.30,
        phase=GrowthPhase.EARLY_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        phase_energy_kwh=1e308,
        phase_energy_hours=12.0,
    )
    assert proj_direct_overflow is not None
    assert math.isfinite(proj_direct_overflow.projected_total_kwh)
