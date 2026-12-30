"""Derived, typed read models shared by sensors and dashboard widgets.

Widgets must not re-derive domain rules; they ask these functions.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from .alerts import (
    LIMITING_SENSOR_UNAVAILABLE,
    STABILITY_GOOD_MIN,
    STABILITY_WARN_MIN,
    CarbonFilterSeverity,
    CarbonFilterStatus,
    CarbonFilterWear,
    ClassifiedStabilityLevel,
    CuringBurpAlertJar,
    DeviceFaultAlertItem,
    GrowboxAlertSnapshot,
    IrrigationLockoutAlert,
    IrrigationZoneAlertRef,
    MoldAssessment,
    OverrideSummary,
    StabilityLevel,
    StabilitySummary,
    assess_growbox_mold,
    assess_lung_room_mold,
    classify_stability_level,
    collect_override_summary,
    compute_carbon_filter_wear,
    device_fault_active,
    evaluate_growbox_alerts,
    light_leak_codes,
    reservoir_drift_state,
    resolve_stability_summary,
    sensor_degraded_active,
)

# Kept outside __all__ so star-imports stay public while preserving legacy caller imports.
from .alerts import _classify_akf_status as _classify_akf_status
from .energy import (
    RunEnergyProjection,
    collect_completed_phase_rates,
    collect_prior_phase_rates,
    compute_run_energy_projection,
    entry_genetics,
)
from .harvest import (
    DryingEquilibriumDisplay,
    PhasePlanStatus,
    collect_curing_container_states,
    evaluate_coordinator_harvest_readiness,
    evaluate_phase_plan_status,
    has_custom_phase_plan,
    is_harvest_slot_open_one_shot,
    resolve_drying_equilibrium_display,
)

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from ...engine import HarvestReadinessEvaluation, PersistentCounters
    from ...persistence import PhaseRecord


@dataclass(slots=True)
class ReadModelCache:
    """Single-slot per-coordinator cache preventing redundant read-model work within one tick."""

    harvest_key: tuple[object, ...] | None = None
    harvest_value: HarvestReadinessEvaluation | None = None
    prior_rates_key: tuple[object, ...] | None = None
    prior_rates_value: dict[str, float] | None = None
    energy_key: tuple[object, ...] | None = None
    energy_counters: PersistentCounters | None = None
    energy_phase_plan: Mapping[str, int] | None = None
    energy_phase_history: Sequence[PhaseRecord] | None = None
    energy_value: RunEnergyProjection | None = None


__all__ = [
    "LIMITING_SENSOR_UNAVAILABLE",
    "STABILITY_GOOD_MIN",
    "STABILITY_WARN_MIN",
    "CarbonFilterSeverity",
    "CarbonFilterStatus",
    "CarbonFilterWear",
    "ClassifiedStabilityLevel",
    "CuringBurpAlertJar",
    "DeviceFaultAlertItem",
    "DryingEquilibriumDisplay",
    "GrowboxAlertSnapshot",
    "IrrigationLockoutAlert",
    "IrrigationZoneAlertRef",
    "MoldAssessment",
    "OverrideSummary",
    "PhasePlanStatus",
    "ReadModelCache",
    "RunEnergyProjection",
    "StabilityLevel",
    "StabilitySummary",
    "assess_growbox_mold",
    "assess_lung_room_mold",
    "classify_stability_level",
    "collect_completed_phase_rates",
    "collect_curing_container_states",
    "collect_override_summary",
    "collect_prior_phase_rates",
    "compute_carbon_filter_wear",
    "compute_run_energy_projection",
    "device_fault_active",
    "entry_genetics",
    "evaluate_coordinator_harvest_readiness",
    "evaluate_growbox_alerts",
    "evaluate_phase_plan_status",
    "has_custom_phase_plan",
    "is_harvest_slot_open_one_shot",
    "light_leak_codes",
    "reservoir_drift_state",
    "resolve_drying_equilibrium_display",
    "resolve_stability_summary",
    "sensor_degraded_active",
]
