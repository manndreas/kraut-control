"""Versioned Home Assistant Store persistence for KrautControl runtime state (ADR-5)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    DOMAIN,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from .engine.irrigation import IrrigationZonePersistentState, IrrigationZoneStatus
from .engine.models import GrowthPhase, OperatingMode, PersistentCounters


@dataclass(frozen=True, slots=True)
class LastRunSummary:
    """Archived summary of the most recently completed grow run."""

    finished_at: datetime
    total_days: int
    flower_days: int
    total_energy_kwh: float
    average_stability_score: float | None = None


@dataclass(slots=True)
class StoredGrowboxState:
    """Mutable coordinator persistence envelope backed by ``KrautControlStore``."""

    active_phase: GrowthPhase = GrowthPhase.EARLY_VEG
    custom_recipe_subentry_id: str | None = None
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT
    counters: PersistentCounters = field(default_factory=PersistentCounters)
    daily_budget_date: str | None = None
    maintenance_pause_until: datetime | None = None
    inspection_light_until: datetime | None = None
    climate_temp_offset_c: float = 0.0
    flower_started_at: datetime | None = None
    completed_flower_days: int = 0
    irrigation_zones: dict[str, IrrigationZonePersistentState] = field(default_factory=dict)
    last_run_summary: LastRunSummary | None = None

    def to_dict(self) -> dict[str, Any]:
        """Serialize runtime state into a JSON-compatible dictionary."""
        return {
            "active_phase": self.active_phase.value,
            "custom_recipe_subentry_id": self.custom_recipe_subentry_id,
            "operating_mode": self.operating_mode.value,
            "run_started_at": _dt_to_iso(self.counters.run_started_at),
            "phase_started_at": _dt_to_iso(self.counters.phase_started_at),
            "flower_started_at": _dt_to_iso(self.flower_started_at),
            "completed_flower_days": max(0, int(self.completed_flower_days)),
            "accumulated_dli_mol_m2_d": round(self.counters.accumulated_dli_mol_m2_d, 4),
            "daily_irrigation_seconds": {
                zone_id: round(seconds, 3)
                for zone_id, seconds in self.counters.daily_irrigation_seconds
            },
            "carbon_filter_wear_hours": round(self.counters.carbon_filter_wear_hours, 4),
            "energy_kwh_current_run": round(self.counters.energy_kwh_current_run, 5),
            "pi_integral_error": round(self.counters.pi_integral_error, 4),
            "drying_equilibrium_hours": round(self.counters.drying_equilibrium_hours, 4),
            "last_door_open_utc": _dt_to_iso(self.counters.last_door_open_utc),
            "last_tick_utc": _dt_to_iso(self.counters.last_tick_utc),
            "stability_score_ema": round(self.counters.stability_score_ema, 2),
            "ppfd_target_dim_pct": (
                round(self.counters.ppfd_target_dim_pct, 2)
                if self.counters.ppfd_target_dim_pct is not None
                else None
            ),
            "daily_budget_date": self.daily_budget_date,
            "maintenance_pause_until": _dt_to_iso(self.maintenance_pause_until),
            "inspection_light_until": _dt_to_iso(self.inspection_light_until),
            "climate_temp_offset_c": round(self.climate_temp_offset_c, 2),
            "irrigation_zones": {
                zone_id: _zone_state_to_dict(z_state)
                for zone_id, z_state in sorted(self.irrigation_zones.items())
            },
            "last_run_summary": (
                {
                    "finished_at": _dt_to_iso(self.last_run_summary.finished_at),
                    "total_days": self.last_run_summary.total_days,
                    "flower_days": self.last_run_summary.flower_days,
                    "total_energy_kwh": round(self.last_run_summary.total_energy_kwh, 4),
                    "average_stability_score": self.last_run_summary.average_stability_score,
                }
                if self.last_run_summary is not None
                else None
            ),
        }

    @classmethod
    def from_dict(
        cls,
        raw: dict[str, Any] | None,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
    ) -> StoredGrowboxState:
        """Deserialize persisted state safely, falling back on invalid or missing fields."""
        if not isinstance(raw, dict):
            return cls(active_phase=default_phase, operating_mode=default_mode)

        phase = _parse_enum(GrowthPhase, raw.get("active_phase"), default_phase)
        mode = _parse_enum(OperatingMode, raw.get("operating_mode"), default_mode)

        raw_irrig = raw.get("daily_irrigation_seconds")
        irrig_pairs: tuple[tuple[str, float], ...] = ()
        if isinstance(raw_irrig, dict):
            irrig_pairs = tuple(
                (str(k), max(0.0, float(v)))
                for k, v in sorted(raw_irrig.items())
                if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
            )

        raw_ppfd_dim = _optional_float(raw.get("ppfd_target_dim_pct"))
        ppfd_dim = min(100.0, max(1.0, raw_ppfd_dim)) if raw_ppfd_dim is not None else None

        counters = PersistentCounters(
            run_started_at=_iso_to_dt(raw.get("run_started_at")),
            phase_started_at=_iso_to_dt(raw.get("phase_started_at")),
            accumulated_dli_mol_m2_d=_non_negative_float(raw.get("accumulated_dli_mol_m2_d")),
            daily_irrigation_seconds=irrig_pairs,
            carbon_filter_wear_hours=_non_negative_float(raw.get("carbon_filter_wear_hours")),
            energy_kwh_current_run=_non_negative_float(raw.get("energy_kwh_current_run")),
            pi_integral_error=_signed_float(raw.get("pi_integral_error")),
            drying_equilibrium_hours=_non_negative_float(raw.get("drying_equilibrium_hours")),
            last_door_open_utc=_iso_to_dt(raw.get("last_door_open_utc")),
            last_tick_utc=_iso_to_dt(raw.get("last_tick_utc")),
            stability_score_ema=_bounded_float(raw.get("stability_score_ema"), 100.0, 0.0, 100.0),
            ppfd_target_dim_pct=ppfd_dim,
        )

        last_run: LastRunSummary | None = None
        raw_summary = raw.get("last_run_summary")
        if isinstance(raw_summary, dict):
            finished_at = _iso_to_dt(raw_summary.get("finished_at"))
            if finished_at is not None:
                last_run = LastRunSummary(
                    finished_at=finished_at,
                    total_days=_non_negative_int(raw_summary.get("total_days")),
                    flower_days=_non_negative_int(raw_summary.get("flower_days")),
                    total_energy_kwh=_non_negative_float(raw_summary.get("total_energy_kwh")),
                    average_stability_score=_optional_float(
                        raw_summary.get("average_stability_score")
                    ),
                )

        raw_date = raw.get("daily_budget_date")
        budget_date = raw_date if isinstance(raw_date, str) and raw_date else None
        raw_recipe = raw.get("custom_recipe_subentry_id")
        recipe_id = raw_recipe if isinstance(raw_recipe, str) and raw_recipe else None

        zones_map: dict[str, IrrigationZonePersistentState] = {}
        raw_zones = raw.get("irrigation_zones")
        if isinstance(raw_zones, dict):
            for z_id, z_payload in raw_zones.items():
                if isinstance(z_payload, dict):
                    zones_map[str(z_id)] = _zone_state_from_dict(z_payload)

        return cls(
            active_phase=phase,
            custom_recipe_subentry_id=recipe_id,
            operating_mode=mode,
            counters=counters,
            daily_budget_date=budget_date,
            maintenance_pause_until=_iso_to_dt(raw.get("maintenance_pause_until")),
            inspection_light_until=_iso_to_dt(raw.get("inspection_light_until")),
            climate_temp_offset_c=_signed_float(raw.get("climate_temp_offset_c")),
            flower_started_at=_iso_to_dt(raw.get("flower_started_at")),
            completed_flower_days=max(
                0, int(_non_negative_float(raw.get("completed_flower_days")))
            ),
            irrigation_zones=zones_map,
            last_run_summary=last_run,
        )


class KrautControlStore:
    """Atomic, versioned ``Store`` wrapper scoped to a single growbox ``ConfigEntry``."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._store: Store[dict[str, Any]] = Store(
            hass,
            STORAGE_VERSION,
            f"{DOMAIN}.{entry_id}",
            minor_version=STORAGE_MINOR_VERSION,
        )

    @property
    def key(self) -> str:
        """Return the underlying storage key."""
        return self._store.key

    async def async_load(
        self,
        *,
        default_phase: GrowthPhase = GrowthPhase.EARLY_VEG,
        default_mode: OperatingMode = OperatingMode.AUTOPILOT,
    ) -> StoredGrowboxState:
        """Load persisted growbox runtime state or initialize clean defaults."""
        raw = await self._store.async_load()
        return StoredGrowboxState.from_dict(
            raw,
            default_phase=default_phase,
            default_mode=default_mode,
        )

    async def async_save(self, state: StoredGrowboxState) -> None:
        """Persist growbox runtime state atomically."""
        await self._store.async_save(state.to_dict())

    async def async_remove(self) -> None:
        """Delete the persisted storage file when the config entry is removed."""
        await self._store.async_remove()


def _dt_to_iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _iso_to_dt(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    parsed = dt_util.parse_datetime(value)
    if parsed is None:
        return None
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed


def _non_negative_int(value: Any) -> int:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0, int(value))
    return 0


def _optional_float(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return None


def _non_negative_float(value: Any) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0.0, float(value))
    return 0.0


def _signed_float(value: Any) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return 0.0


def _bounded_float(value: Any, default: float, low: float, high: float) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return min(high, max(low, float(value)))
    return default


def _parse_enum[EnumT](enum_cls: type[EnumT], raw_value: Any, fallback: EnumT) -> EnumT:
    if isinstance(raw_value, str):
        try:
            return enum_cls(raw_value)  # type: ignore[call-arg]
        except ValueError:
            return fallback
    return fallback


def _zone_state_to_dict(state: IrrigationZonePersistentState) -> dict[str, Any]:
    return {
        "daily_runtime_seconds": round(state.daily_runtime_seconds, 3),
        "pulse_started_at": _dt_to_iso(state.pulse_started_at),
        "pulse_target_seconds": state.pulse_target_seconds,
        "pulse_is_manual": state.pulse_is_manual,
        "soak_until": _dt_to_iso(state.soak_until),
        "last_completed_watering_at": _dt_to_iso(state.last_completed_watering_at),
        "cycle_baseline_vwc_pct": state.cycle_baseline_vwc_pct,
        "pulses_in_current_cycle": state.pulses_in_current_cycle,
        "locked_status": state.locked_status.value if state.locked_status is not None else None,
        "manual_pulse_requested": state.manual_pulse_requested,
    }


def _zone_state_from_dict(raw: dict[str, Any]) -> IrrigationZonePersistentState:
    baseline = _optional_float(raw.get("cycle_baseline_vwc_pct"))
    raw_target = _optional_float(raw.get("pulse_target_seconds"))
    pulse_target = max(0.0, raw_target) if raw_target is not None else None
    raw_lock = raw.get("locked_status")
    locked: IrrigationZoneStatus | None = None
    if isinstance(raw_lock, str):
        try:
            locked = IrrigationZoneStatus(raw_lock)
        except ValueError:
            locked = None

    return IrrigationZonePersistentState(
        daily_runtime_seconds=_non_negative_float(raw.get("daily_runtime_seconds")),
        pulse_started_at=_iso_to_dt(raw.get("pulse_started_at")),
        pulse_target_seconds=pulse_target,
        pulse_is_manual=bool(raw.get("pulse_is_manual", False)),
        soak_until=_iso_to_dt(raw.get("soak_until")),
        last_completed_watering_at=_iso_to_dt(raw.get("last_completed_watering_at")),
        cycle_baseline_vwc_pct=baseline,
        pulses_in_current_cycle=_non_negative_int(raw.get("pulses_in_current_cycle")),
        locked_status=locked,
        manual_pulse_requested=bool(raw.get("manual_pulse_requested", False)),
    )
