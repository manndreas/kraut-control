"""Focused tests for the closed-loop coupled climate simulator."""

from __future__ import annotations

from custom_components.kraut_control.engine import ControllerStatus, GrowthPhase
from tools.simulate_climate import run_simulation


def test_run_simulation_reconciles_lung_room_ac_assist() -> None:
    """Lung-Room AC assist reconciles status and role load in coupled simulation."""
    assisted = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
        include_lung_room_ac=True,
        led_heat_c_min=1.25,
    )
    unassisted = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
        include_lung_room_ac=False,
        led_heat_c_min=1.25,
    )

    assert assisted.lung_cool_request_ticks > 0
    assert assisted.status_counts.get(ControllerStatus.COOLING_ACTIVE.value, 0) > 0
    assert assisted.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0) < (
        unassisted.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0)
    )
    assert assisted.max_temp_c < unassisted.max_temp_c


def test_run_simulation_tent_cooler_latent_dehumidification() -> None:
    """Active tent cooler removes latent moisture alongside sensible heat."""
    with_cooler = run_simulation(
        phase=GrowthPhase.LATE_FLOWER,
        hours=6,
        step_seconds=60,
        lung_temp_c=25.5,
        lung_rh_pct=58.0,
        include_tent_cooler=True,
        include_lung_room_ac=False,
        led_heat_c_min=1.1,
    )
    without_cooler = run_simulation(
        phase=GrowthPhase.LATE_FLOWER,
        hours=6,
        step_seconds=60,
        lung_temp_c=25.5,
        lung_rh_pct=58.0,
        include_tent_cooler=False,
        include_lung_room_ac=False,
        led_heat_c_min=1.1,
    )

    assert with_cooler.cooler_on_ticks > 0
    assert with_cooler.max_temp_c < without_cooler.max_temp_c
    # Sensible cooling alone would raise RH; latent condensate removal keeps peak RH controlled.
    assert with_cooler.max_rh_pct <= without_cooler.max_rh_pct + 2.0
