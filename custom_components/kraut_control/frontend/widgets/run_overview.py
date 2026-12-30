"""Live grow run, energy/cost projection, carbon filter wear & lifecycle widget builder."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...advisors.capabilities import compute_live_growbox_power_watts, has_energy_data
from ...coercion import (
    clamp_finite_float,
    ensure_utc,
    is_strict_int,
    safe_float,
    strict_finite_float,
)
from ...coercion import days_since as _days_since
from ...coercion import opt_str as _opt_str
from ...const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_POWER_SENSOR,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
)
from ...coordinator.read_models import (
    compute_carbon_filter_wear,
    compute_run_energy_projection,
    entry_genetics,
    evaluate_coordinator_harvest_readiness,
    has_custom_phase_plan,
    resolve_stability_summary,
)
from ...engine import (
    PLAN_PHASES,
    ActuatorRole,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    RunType,
    carbon_filter_wear_multiplier,
    default_phase_plan_days,
    is_phase_plan_due,
    normalize_run_type,
    resolve_phase_plan_days,
)
from ...entity_state import is_present_but_unavailable
from ...i18n import t_or
from ...identifiers import entry_display_name
from ...persistence import sum_journal_cuttings
from ...runs.lifecycle import POST_HARVEST_PHASES
from ...runs.metrics import resolve_run_display_name
from ...runs.repository import merged_active_run_journal, runs_of
from ...runs.snapshots import unique_run_media
from ..schemas import (
    RunCarbonFilterPayload,
    RunEnergyPayload,
    RunEnergyRoleItem,
    RunForecastMethod,
    RunHarvestReadinessPayload,
    RunLatestTrichomeReading,
    RunLimitingFactor,
    RunMotherOption,
    RunOverviewPayload,
    RunPhasePlanItem,
    RunPhasePlanPayload,
    RunPhasePlanStatus,
    RunTypeKind,
)
from .common import (
    VALID_LIMITING_FACTORS,
    WidgetContext,
    _loaded_entries,
    is_note_journal_entry,
    resolve_widget_context,
)
from .light_cycle import _serialize_lights_on_shift

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator
    from ...engine import ControllerConfig, EffectivePhaseTargets, PersistentCounters
    from ...engine.harvest import TrichomeTrend
    from ...persistence import StoredGrowboxState

__all__ = ["build_run_overview_response"]

_TRICHOME_PCT_TOTAL: Final = 100


def _optional_utc(value: datetime | None) -> datetime | None:
    """Normalize an optional ``datetime`` to UTC."""
    return ensure_utc(value) if value is not None else None


def _format_utc_iso(value: datetime | None) -> str | None:
    """Normalize an optional ``datetime`` to a UTC ISO-8601 string."""
    utc = _optional_utc(value)
    return utc.isoformat() if utc is not None else None


def _non_negative_finite(value: object, default: float = 0.0) -> float:
    """Return a finite non-negative float (normalizing ``-0.0``), else ``default``."""
    parsed = strict_finite_float(value)
    return parsed + 0.0 if parsed is not None and parsed >= 0.0 else default


def _positive_finite(value: object, default: float) -> float:
    """Return a finite strictly positive float, else ``default``."""
    parsed = strict_finite_float(value)
    return parsed + 0.0 if parsed is not None and parsed > 0.0 else default


def _round_finite_opt(value: object, ndigits: int) -> float | None:
    """Round a finite number to ``ndigits`` decimals (no ``-0.0``), else ``None``."""
    parsed = strict_finite_float(value)
    return round(parsed, ndigits) + 0.0 if parsed is not None else None


def _round_non_negative_opt(value: object, ndigits: int) -> float | None:
    """Round a finite non-negative number to ``ndigits`` decimals (no ``-0.0``), else ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None or parsed < 0.0:
        return None
    return round(parsed, ndigits) + 0.0


def _plausible_rh(value: object) -> float | None:
    """Return finite RH percentage in ``[0.0, 100.0]`` (no ``-0.0``), else ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None or not 0.0 <= parsed <= 100.0:
        return None
    return parsed + 0.0


def _round_rh_opt(value: object) -> float | None:
    """Round a plausible finite RH percentage to 1 decimal (no ``-0.0``), else ``None``."""
    parsed = _plausible_rh(value)
    return round(parsed, 1) + 0.0 if parsed is not None else None


def _non_negative_int(value: object, default: int = 0) -> int:
    """Return strict int ``>= 0``, falling back to ``default`` on invalid or bool values."""
    return value if is_strict_int(value) and value >= 0 else default


def _optional_positive_int(value: object) -> int | None:
    """Return strict int ``>= 1``, else ``None``."""
    return value if is_strict_int(value) and value >= 1 else None


def _optional_non_negative_int(value: object) -> int | None:
    """Return strict int ``>= 0``, else ``None``."""
    return value if is_strict_int(value) and value >= 0 else None


def _resolve_live_power(
    hass: HomeAssistant,
    *,
    coord: KrautControlCoordinator,
    power_sensor_eid: str | None,
    data: GrowboxCoordinatorData | None,
) -> tuple[float | None, str | None, bool, list[str]]:
    """Return ``(live_power_w, clickable_entity_id, is_unavailable, all_power_sensor_eids)``."""
    live = compute_live_growbox_power_watts(
        hass, coord=coord, power_sensor_eid=power_sensor_eid, data=data
    )
    configured_eids = [
        eid for raw in live.configured_sensor_ids if (eid := _opt_str(raw)) is not None
    ]
    watts = None if live.is_unavailable else _round_non_negative_opt(live.total_w, 0)
    is_unavailable = bool(live.is_unavailable) or (bool(configured_eids) and watts is None)
    return watts, _opt_str(live.clickable_entity_id), is_unavailable, configured_eids


def _build_role_energy_breakdown(
    role_energy_kwh: Sequence[tuple[str, float]],
    *,
    lang: str,
) -> list[RunEnergyRoleItem]:
    """Build sorted percentage breakdown of accumulated run energy by device role."""
    totals: dict[str, float] = {}
    for raw_role, raw_kwh in role_energy_kwh:
        cleaned_role = _opt_str(raw_role)
        kwh = strict_finite_float(raw_kwh)
        if cleaned_role is None or kwh is None or kwh <= 0.0:
            continue
        role_key = cleaned_role.lower()
        totals[role_key] = totals.get(role_key, 0.0) + kwh

    total = sum(totals.values())
    if not math.isfinite(total) or total <= 0.0:
        return []
    # Drop sub-0.05% rounding dust so legends never display misleading "0%" entries.
    meaningful = [
        (role, kwh) for role, kwh in totals.items() if round((kwh / total) * 100.0, 1) > 0.0
    ]
    if not meaningful:
        return []
    meaningful_total = sum(kwh for _, kwh in meaningful)
    meaningful.sort(key=lambda item: (-item[1], item[0]))
    other_label = t_or(lang, "backend_widgets.run.role_other", "Other / shared")
    return [
        {
            "role": role,
            "label": (
                other_label
                if role == "other"
                else t_or(lang, f"logbook.roles.{role}", role.replace("_", " "))
            ),
            "kwh": round(kwh, 2) + 0.0,
            "pct": round((kwh / meaningful_total) * 100.0, 1) + 0.0,
        }
        for role, kwh in meaningful
    ]


def _build_energy_payload(
    ctx: WidgetContext,
    *,
    counters: PersistentCounters,
    now_utc: datetime,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    run_type: RunType,
    targets: EffectivePhaseTargets,
    custom_plan: Mapping[str, int] | None,
    data: GrowboxCoordinatorData | None,
) -> RunEnergyPayload:
    """Serialize run/lifetime energy, costs, live wattage, and transparent forecast."""
    hass = ctx.hass
    coord = ctx.coordinator
    entry = ctx.entry
    lang = ctx.language
    price = (
        max(
            0.0,
            safe_float(
                entry.options.get(
                    CONF_ELECTRICITY_PRICE_PER_KWH,
                    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
                ),
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            ),
        )
        + 0.0
    )
    autoflower_h = safe_float(
        entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON),
        DEFAULT_AUTOFLOWER_HOURS_ON,
    )
    raw_run_kwh = _non_negative_finite(counters.energy.energy_kwh_current_run)
    run_kwh = round(raw_run_kwh, 2) + 0.0
    raw_lifetime_kwh = _non_negative_finite(counters.energy.lifetime_energy_kwh)
    lifetime_kwh = round(max(raw_run_kwh, raw_lifetime_kwh), 2) + 0.0
    # Match KrautControlRunCostSensor and project_run_electricity_cost by multiplying unrounded kWh.
    raw_cost = raw_run_kwh * price
    run_cost = round(raw_cost, 2) + 0.0 if math.isfinite(raw_cost) else 0.0

    stored = coord.stored_state
    forecast = compute_run_energy_projection(
        counters=counters,
        now_utc=now_utc,
        active_phase=active_phase,
        genetics=genetics,
        price_per_kwh=price,
        phase_plan=custom_plan,
        autoflower_hours_on=autoflower_h,
        active_hours_on=targets.hours_on,
        active_light_intensity_pct=targets.default_light_intensity_pct,
        phase_history=stored.current_run_phase_history,
        run_history=stored.run_history,
        cache=coord.read_model_cache,
        state_revision=coord.state_revision,
        run_type=run_type,
    )
    projection = forecast.projection
    projected_cost = (
        _round_non_negative_opt(projection.projected_total_cost, 2)
        if projection is not None
        else None
    )
    forecast_method: RunForecastMethod | None
    if projection is not None and projected_cost is not None:
        projected_cost_low = _round_non_negative_opt(projection.projected_total_cost_low, 2)
        projected_cost_high = _round_non_negative_opt(projection.projected_total_cost_high, 2)
        projected_total_kwh = _round_non_negative_opt(projection.projected_total_kwh, 2)
        forecast_method = projection.forecast_method
        avg_daily_cost = _round_non_negative_opt(projection.avg_daily_cost, 2)
    else:
        projected_cost_low = None
        projected_cost_high = None
        projected_total_kwh = None
        forecast_method = None
        avg_daily_cost = None

    remaining_days = _non_negative_int(forecast.assumed_remaining_days)
    warmup_complete = bool(forecast.warmup_complete) and projected_cost is not None
    warmup_remaining_h = _non_negative_finite(forecast.warmup_remaining_hours)

    role_breakdown = _build_role_energy_breakdown(counters.energy.role_energy_kwh, lang=lang)

    power_sensor_eid = _opt_str(entry.options.get(CONF_POWER_SENSOR))
    live_power_w, live_power_eid, live_power_unavail, power_sensor_eids = _resolve_live_power(
        hass,
        coord=coord,
        power_sensor_eid=power_sensor_eid,
        data=data,
    )
    currency = _opt_str(getattr(getattr(hass, "config", None), "currency", None)) or "EUR"

    payload: RunEnergyPayload = {
        "live_power_w": live_power_w,
        "live_power_entity_id": live_power_eid,
        "live_power_unavailable": live_power_unavail,
        "power_sensor_entity_ids": power_sensor_eids,
        "run_energy_kwh": run_kwh,
        "lifetime_energy_kwh": lifetime_kwh,
        "run_cost": run_cost,
        "projected_cost": projected_cost,
        "projected_cost_low": projected_cost_low,
        "projected_cost_high": projected_cost_high,
        "projected_total_kwh": projected_total_kwh,
        "forecast_method": forecast_method,
        "avg_daily_cost": avg_daily_cost,
        "assumed_remaining_days": remaining_days,
        "warmup_complete": warmup_complete,
        "warmup_remaining_hours": warmup_remaining_h,
        "currency": currency,
        "tariff_per_kwh": round(price, 4) + 0.0,
        "run_energy_entity_id": _opt_str(ctx.entity_id("run_energy")),
        "lifetime_energy_entity_id": _opt_str(ctx.entity_id("lifetime_energy")),
        "run_cost_entity_id": _opt_str(ctx.entity_id("run_electricity_cost")),
        "projected_cost_entity_id": _opt_str(ctx.entity_id("projected_run_electricity_cost")),
    }
    if role_breakdown:
        payload["role_breakdown"] = role_breakdown
    return payload


def _build_phase_plan_payload(
    ctx: WidgetContext,
    *,
    stored: StoredGrowboxState,
    custom_plan: Mapping[str, int] | None,
    active_phase: GrowthPhase,
    phase_day: int,
    genetics: GeneticsType,
) -> RunPhasePlanPayload:
    """Serialize editable per-run phase-duration timeline and advisory due indicator."""
    lang = ctx.language
    defaults = default_phase_plan_days(genetics)
    resolved = resolve_phase_plan_days(genetics, custom_plan)
    custom_plan_configured = has_custom_phase_plan(custom_plan)
    raw_due, active_planned = is_phase_plan_due(
        active_phase=active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=custom_plan,
    )
    active_due = raw_due and custom_plan_configured

    completed_days_by_phase: dict[str, int] = {}
    for rec in stored.current_run_phase_history:
        if rec.ended_at is None or not is_strict_int(rec.duration_days):
            continue
        phase_key = _opt_str(rec.phase)
        if phase_key is None:
            continue
        norm_key = phase_key.lower()
        completed_days_by_phase[norm_key] = completed_days_by_phase.get(norm_key, 0) + max(
            1, rec.duration_days
        )
    # Overlay persisted completed-phase actual durations so post-harvest phases keep them.
    raw_actual_days = getattr(stored, "current_run_phase_actual_days", None)
    if isinstance(raw_actual_days, Mapping):
        for raw_key, raw_days in raw_actual_days.items():
            phase_key = _opt_str(raw_key)
            if phase_key is not None and is_strict_int(raw_days) and 1 <= raw_days <= 365:
                completed_days_by_phase[phase_key.lower()] = raw_days

    include_propagation = (
        active_phase is GrowthPhase.PROPAGATION
        or GrowthPhase.PROPAGATION.value in completed_days_by_phase
        or (isinstance(custom_plan, Mapping) and GrowthPhase.PROPAGATION.value in custom_plan)
    )
    # Keep standard seed runs on their 7-phase timeline unless propagation is active/used/planned.
    visible_phases = (
        PLAN_PHASES
        if include_propagation
        else tuple(phase for phase in PLAN_PHASES if phase is not GrowthPhase.PROPAGATION)
    )

    active_idx = (
        visible_phases.index(active_phase)
        if active_phase in visible_phases
        else len(visible_phases)
    )
    items: list[RunPhasePlanItem] = []
    for idx, phase in enumerate(visible_phases):
        planned = resolved[phase]
        is_custom = planned != defaults[phase]
        status: RunPhasePlanStatus
        actual_days: int | None
        is_actual = False
        if phase is active_phase:
            status = "active"
            actual_days = phase_day
        elif idx < active_idx:
            status = "completed"
            actual_days = completed_days_by_phase.get(phase.value)
            if actual_days is not None:
                planned = actual_days
                is_actual = True
        else:
            status = "upcoming"
            actual_days = None
        items.append(
            {
                "phase": phase.value,
                "label": t_or(lang, f"phases.{phase.value}", phase.value),
                "planned_days": planned,
                "actual_days": actual_days,
                "is_actual": is_actual,
                "status": status,
                "is_custom": is_custom,
                "due": phase is active_phase and active_due,
            }
        )

    return {
        "items": items,
        "total_planned_days": sum(item["planned_days"] for item in items),
        "is_custom": any(item["is_custom"] for item in items),
        "active_phase_due": active_due,
        "active_planned_days": active_planned,
        "phase_plan_due_entity_id": _opt_str(ctx.entity_id("phase_plan_due")),
    }


def _serialize_latest_trichomes(tr: TrichomeTrend) -> RunLatestTrichomeReading | None:
    """Serialize the latest structured trichome reading when all fields are valid."""
    if (
        is_strict_int(tr.latest_clear_pct)
        and is_strict_int(tr.latest_cloudy_pct)
        and is_strict_int(tr.latest_amber_pct)
        and is_strict_int(tr.latest_run_day)
        and tr.latest_timestamp_utc is not None
        and 0 <= tr.latest_clear_pct <= _TRICHOME_PCT_TOTAL
        and 0 <= tr.latest_cloudy_pct <= _TRICHOME_PCT_TOTAL
        and 0 <= tr.latest_amber_pct <= _TRICHOME_PCT_TOTAL
        and tr.latest_clear_pct + tr.latest_cloudy_pct + tr.latest_amber_pct == _TRICHOME_PCT_TOTAL
        and tr.latest_run_day >= 1
    ):
        return {
            "clear_pct": tr.latest_clear_pct,
            "cloudy_pct": tr.latest_cloudy_pct,
            "amber_pct": tr.latest_amber_pct,
            "timestamp_utc": ensure_utc(tr.latest_timestamp_utc).isoformat(),
            "run_day": tr.latest_run_day,
        }
    return None


def _build_harvest_readiness_payload(
    ctx: WidgetContext,
    *,
    counters: PersistentCounters,
    now_utc: datetime,
    local_dt: datetime,
    cfg: ControllerConfig,
    targets: EffectivePhaseTargets,
) -> RunHarvestReadinessPayload | None:
    """Serialize advisory harvest readiness section during flowering (or when checks exist)."""
    ev = evaluate_coordinator_harvest_readiness(
        ctx.coordinator,
        now_utc=now_utc,
        local_dt=local_dt,
        cfg=cfg,
        targets=targets,
        counters=counters,
    )
    if not ev.is_relevant:
        return None
    tr = ev.trichome_trend
    slot = ev.slot_window
    return {
        "reference_basis": ev.reference_basis,
        "current_day": _optional_positive_int(ev.current_day) or 1,
        "window_start_day": _optional_positive_int(ev.window_start_day) or 1,
        "window_end_day": _optional_positive_int(ev.window_end_day) or 1,
        "expected_harvest_day": _optional_positive_int(ev.expected_harvest_day),
        "window_status": ev.window_status,
        "progress_pct": round(clamp_finite_float(ev.progress_pct, minimum=0.0, maximum=100.0), 1)
        + 0.0,
        "trichome_count": _non_negative_int(tr.sample_count),
        "latest_trichomes": _serialize_latest_trichomes(tr),
        "trichome_stage": tr.stage,
        "estimated_days_to_target": _optional_non_negative_int(tr.estimated_days_to_target),
        "harvest_slot_preference": slot.preference,
        "harvest_ready_marked": bool(ev.harvest_ready_marked),
        "slot_available": bool(slot.is_available),
        "slot_open_now": bool(slot.is_open_now),
        "slot_start_utc": _format_utc_iso(slot.window_start_utc),
        "slot_end_utc": _format_utc_iso(slot.window_end_utc),
        "drying_readiness_status": ev.drying_readiness.status,
        "drying_room_temp_c": _round_finite_opt(ev.drying_readiness.temp_c, 1),
        "drying_room_rh_pct": _round_rh_opt(ev.drying_readiness.rh_pct),
        "harvest_slot_entity_id": _opt_str(ctx.entity_id("harvest_slot_open")),
    }


def _build_carbon_filter_payload(
    ctx: WidgetContext,
    *,
    counters: PersistentCounters,
    data: GrowboxCoordinatorData | None,
) -> RunCarbonFilterPayload | None:
    """Serialize humidity-weighted carbon filter wear bar when exhaust + AKF are enabled."""
    wear = compute_carbon_filter_wear(ctx.entry, counters)
    if wear is None:
        return None

    grow_metrics = data.result.growbox_metrics if data is not None else None
    raw_rh = _plausible_rh(grow_metrics.relative_humidity_pct) if grow_metrics is not None else None
    canopy_rh = round(raw_rh, 1) + 0.0 if raw_rh is not None else None
    # Wear only accumulates while exhaust runs; avoid warning of active high-RH wear in Standby/off.
    exhaust_on = data is not None and any(
        act.role is ActuatorRole.EXHAUST_FAN and act.is_on for act in data.snapshot.actuators
    )
    multiplier = (
        round(carbon_filter_wear_multiplier(raw_rh), 2) + 0.0
        if exhaust_on and raw_rh is not None
        else 1.0
    )

    return {
        "wear_hours": _non_negative_finite(wear.wear_hours),
        "max_hours": _positive_finite(wear.max_hours, float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)),
        "wear_pct": _non_negative_finite(wear.wear_pct),
        "status": wear.status,
        "severity": wear.severity,
        "current_multiplier": multiplier,
        "canopy_rh_pct": canopy_rh,
        "entity_id": _opt_str(ctx.entity_id("carbon_filter_wear_hours")),
    }


def _collect_available_mothers(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
    lang: str,
) -> list[RunMotherOption]:
    """Return active mother-plant growboxes from other loaded entries for lineage linking."""
    options: list[RunMotherOption] = []
    for other in _loaded_entries(hass):
        if other.entry_id == exclude_entry_id:
            continue
        other_state = other.runtime_data.coordinator.stored_state
        other_meta = other_state.current_run_metadata
        if (
            normalize_run_type(other_meta.run_type) is not RunType.MOTHER
            or other_state.active_phase in POST_HARVEST_PHASES
            or runs_of(other_state).current_already_archived
            or other_state.operating_mode is OperatingMode.STANDBY
        ):
            continue
        gb_name = entry_display_name(other)
        run_number = _optional_positive_int(other_state.run_counter) or 1
        other_run_id = _opt_str(other_state.current_run_id) or f"run-{run_number:03d}"
        cultivar = _opt_str(other_meta.cultivar)
        run_name = _opt_str(other_meta.run_name)
        display_name = resolve_run_display_name(
            run_name=run_name,
            cultivar=cultivar,
            started_at=_optional_utc(other_state.counters.run_started_at),
            run_number=run_number,
            run_id=other_run_id,
            lang=lang,
        )
        subject = cultivar or run_name
        label = f"{gb_name} · {subject}" if subject else gb_name
        option: RunMotherOption = {
            "entry_id": other.entry_id,
            "run_id": other_run_id,
            "growbox": gb_name,
            "display_name": display_name,
            "label": label,
        }
        if cultivar is not None:
            option["cultivar"] = cultivar
        options.append(option)
    options.sort(key=lambda item: (item["growbox"].casefold(), item["entry_id"]))
    return options


def build_run_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    is_admin: bool = True,
) -> RunOverviewPayload:
    """Build live run, stability, energy/cost, and carbon-filter payload for ``run-card``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
        }

    entry = ctx.entry
    coord = ctx.coordinator
    stored = coord.stored_state
    data = coord.data
    active_phase = stored.active_phase
    # Use live wall-clock time so server_now_utc, day counters, harvest slots, and shifts agree.
    now_utc = ensure_utc(dt_util.utcnow())
    local_dt = dt_util.as_local(now_utc)
    counters = data.result.counters if data is not None else stored.counters

    run_number = _optional_positive_int(stored.run_counter) or 1
    run_id = _opt_str(stored.current_run_id) or f"run-{run_number:03d}"
    run_name = _opt_str(stored.current_run_metadata.run_name)
    display_name = resolve_run_display_name(
        run_name=run_name,
        cultivar=_opt_str(stored.current_run_metadata.cultivar),
        started_at=_optional_utc(counters.run_started_at),
        run_number=run_number,
        run_id=run_id,
        lang=resolved_lang,
    )
    phase_day = _days_since(counters.phase_started_at, now_utc)
    run_day = _days_since(counters.run_started_at, now_utc)

    # Strip whitespace-only run metadata so blank strings never shadow config-entry genetics.
    meta = stored.current_run_metadata
    run_type = normalize_run_type(meta.run_type)
    run_type_kind: RunTypeKind = "mother" if run_type is RunType.MOTHER else "standard"
    genetics = entry_genetics(_opt_str(meta.genetics_type) or entry.data.get(CONF_GENETICS_TYPE))

    temp_unavail = is_present_but_unavailable(hass, ctx.entity_id("canopy_temperature"))
    rh_unavail = is_present_but_unavailable(hass, ctx.entity_id("canopy_humidity"))
    stability = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
        climate_sensors_unavailable=temp_unavail and rh_unavail,
    )
    raw_limiting = _opt_str(stability.limiting_factor) or "optimal"
    limiting_factor: RunLimitingFactor = VALID_LIMITING_FACTORS.get(raw_limiting, "optimal")
    stability_current = _round_non_negative_opt(stability.current_pct, 1)
    stability_run_avg = _round_non_negative_opt(stability.run_avg_pct, 1)

    cfg = coord.build_controller_config()
    targets = coord.build_effective_targets()
    custom_plan: Mapping[str, int] | None = (
        stored.current_run_phase_plan
        if isinstance(stored.current_run_phase_plan, Mapping)
        else None
    )

    energy_payload = (
        _build_energy_payload(
            ctx,
            counters=counters,
            now_utc=now_utc,
            active_phase=active_phase,
            genetics=genetics,
            run_type=run_type,
            targets=targets,
            custom_plan=custom_plan,
            data=data,
        )
        if has_energy_data(coord, counters)
        else None
    )

    carbon_filter_payload = _build_carbon_filter_payload(
        ctx,
        counters=counters,
        data=data,
    )
    phase_plan_payload = (
        None
        if run_type is RunType.MOTHER
        else _build_phase_plan_payload(
            ctx,
            stored=stored,
            custom_plan=custom_plan,
            active_phase=active_phase,
            phase_day=phase_day,
            genetics=genetics,
        )
    )
    harvest_readiness_payload = (
        None
        if run_type is RunType.MOTHER
        else _build_harvest_readiness_payload(
            ctx,
            counters=counters,
            now_utc=now_utc,
            local_dt=local_dt,
            cfg=cfg,
            targets=targets,
        )
    )
    active_shift = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
        counters=counters,
        fresh_config=True,
    ).active_shift
    lights_on_shift_payload = _serialize_lights_on_shift(active_shift)
    nav = ctx.nav_paths()
    journal_entry_count = sum(
        1 for item in stored.current_run_journal if is_note_journal_entry(item)
    )
    journal_photo_count = len(unique_run_media(stored.current_run_journal))
    cuttings_journal = (
        stored.current_run_journal
        if active_phase in POST_HARVEST_PHASES
        else merged_active_run_journal(stored)
    )
    total_cuttings = sum_journal_cuttings(cuttings_journal)
    available_mothers = (
        _collect_available_mothers(
            hass,
            exclude_entry_id=entry.entry_id,
            lang=resolved_lang,
        )
        if is_admin is True
        else []
    )

    payload: RunOverviewPayload = {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "run_id": run_id,
        "run_name": run_name,
        "display_name": display_name,
        "phase": active_phase.value,
        "phase_label": t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value),
        "phase_day": phase_day,
        "run_day": run_day,
        "genetics_type": genetics.value,
        "run_type": run_type_kind,
        "stability_current_pct": stability_current,
        "stability_run_avg_pct": stability_run_avg,
        "stability_level": stability.level,
        "limiting_factor": limiting_factor,
        "energy": energy_payload,
        "carbon_filter": carbon_filter_payload,
        "phase_plan": phase_plan_payload,
        "harvest_readiness": harvest_readiness_payload,
        "lights_on_shift": lights_on_shift_payload,
        "entities": {
            "status": _opt_str(ctx.entity_id("status")),
            "growth_phase": _opt_str(ctx.entity_id("growth_phase")),
            "phase_day": _opt_str(ctx.entity_id("phase_day")),
            "run_day": _opt_str(ctx.entity_id("run_day")),
            "stability_score": _opt_str(ctx.entity_id("stability_score")),
        },
        "journal_entry_count": journal_entry_count,
        "journal_photo_count": journal_photo_count,
        "journal_path": _opt_str(nav.journal_path),
        "devices_path": _opt_str(nav.devices_path),
        "settings_path": _opt_str(nav.settings_path) if is_admin is True else None,
        "server_now_utc": now_utc.isoformat(),
    }
    if (source_entry_id := _opt_str(meta.source_mother_entry_id)) is not None:
        payload["source_mother_entry_id"] = source_entry_id
    if (source_run_id := _opt_str(meta.source_mother_run_id)) is not None:
        payload["source_mother_run_id"] = source_run_id
    if (source_label := _opt_str(meta.source_mother_label)) is not None:
        payload["source_mother_label"] = source_label
    if run_type is RunType.MOTHER or total_cuttings > 0:
        payload["total_cuttings_taken"] = total_cuttings
    if available_mothers:
        payload["available_mothers"] = available_mothers
    return payload
