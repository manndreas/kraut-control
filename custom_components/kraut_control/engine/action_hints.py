"""Pure, clock-free live action hints for manual interventions (#30 Stages 1-3)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Final

from ..const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS,
    DEFAULT_ACTION_HINT_FILTER_WEAR_RATIO,
    DEFAULT_ACTION_HINT_INEFFECTIVE_COOLDOWN_SECONDS,
    DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES,
    DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES,
    DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS,
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS,
    DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
)
from .capacity import lung_room_role_load_key
from .models import (
    ActionHint,
    ActionHintCode,
    ActionHintSeverity,
    ActuatorRole,
    CapacityState,
    ControllerStatus,
    GrowthPhase,
    IrrigationHintZone,
    OperatingMode,
    PersistentCounters,
    TickResult,
    TickSnapshot,
    VentilationFeasibility,
    ZoneKind,
    is_vpd_control_active,
)
from .photoperiod import is_time_in_window
from .psychrometrics import evaluate_ventilation_feasibility
from .tick_status import compute_raw_dt_seconds

ACTION_HINT_CODES: Final[tuple[ActionHintCode, ...]] = (
    "refill_or_empty_appliance",
    "open_window_dry",
    "open_window_cool",
    "close_window_heat",
    "raise_light",
    "water_manually",
    "check_filter",
    "open_tent_door_brief",
)

ACTION_HINT_CODE_SET: Final[frozenset[str]] = frozenset(ACTION_HINT_CODES)

_CLIMATE_ACTION_HINT_CODES: Final[frozenset[str]] = frozenset(
    {
        "open_window_dry",
        "open_window_cool",
        "close_window_heat",
        "open_tent_door_brief",
    }
)

_PRIORITY_RANK: Final[dict[str, int]] = {code: idx for idx, code in enumerate(ACTION_HINT_CODES)}

_TEMP_ERR_TRIGGER_C: Final = 0.8
_TEMP_ERR_URGENT_C: Final = 2.0
_RH_EXCESS_TRIGGER_PCT: Final = 4.0
_VPD_ERR_DRY_TRIGGER_KPA: Final = -0.15
_DOOR_TEMP_ERR_TRIGGER_C: Final = 1.5
_DOOR_RH_EXCESS_TRIGGER_PCT: Final = 8.0
_IMPROVE_TEMP_C: Final = 0.25
_IMPROVE_RH_PCT: Final = 2.0
_IMPROVE_VWC_PCT: Final = 1.0

_EXHAUST_DRYING_REASONS: Final[frozenset[str]] = frozenset(
    {
        "passive_exhaust_dehumidifying",
        "passive_exhaust_cooling_and_drying",
        "balanced_exhaust_drying_vs_heat",
        "balanced_exhaust_drying_vs_cold",
        "pre_dark_purge",
        "mold_guard_purge",
    }
)
_EXHAUST_COOLING_REASONS: Final[frozenset[str]] = frozenset(
    {
        "passive_exhaust_cooling",
        "passive_exhaust_cooling_and_drying",
        "balanced_exhaust_cooling_vs_humidity",
        "vpd_thermal_headroom_cooling",
        "emergency_thermal_purge",
    }
)


@dataclass(frozen=True, slots=True)
class _CandidateHint:
    code: ActionHintCode
    severity: ActionHintSeverity
    target_zone: ZoneKind = ZoneKind.GROWBOX
    expected_benefit_key: str | None = None
    expected_delta: float | None = None
    window_contact_known: bool = True
    detail_target: str | None = None
    persistence_seconds: float = DEFAULT_ACTION_HINT_PERSISTENCE_SECONDS
    error_metric: float | None = None
    improvement_threshold: float = 0.0


def _is_mode_or_phase_suppressed(snapshot: TickSnapshot) -> bool:
    """Return True when explicit Standby mode or Curing phase clears all active hint state."""
    return (
        snapshot.operating_mode is OperatingMode.STANDBY
        or snapshot.targets.phase is GrowthPhase.CURING
    )


def _is_temporarily_suppressed(result: TickResult) -> bool:
    """Return True during temporary pauses or P0 emergencies where hint state must freeze."""
    return result.status in (
        ControllerStatus.PAUSED_MAINTENANCE,
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
    )


def _freeze_hint_counters(
    prev_counters: PersistentCounters,
    target_counters: PersistentCounters,
) -> PersistentCounters:
    """Carry hint timers, dismissals, snoozes, and baselines unchanged across temporary pauses."""
    return replace(
        target_counters,
        action_hint_pending_seconds=prev_counters.action_hint_pending_seconds,
        action_hint_snoozed_until=prev_counters.action_hint_snoozed_until,
        action_hint_dismissed_codes=prev_counters.action_hint_dismissed_codes,
        action_hint_active_since=prev_counters.action_hint_active_since,
        action_hint_baseline_error=prev_counters.action_hint_baseline_error,
        action_hint_counts=prev_counters.action_hint_counts,
    )


def _compute_outdoor_feasibility(
    snapshot: TickSnapshot,
    *,
    ref_zone: ZoneKind,
    ref_temp_c: float | None,
    ref_rh_pct: float | None,
) -> VentilationFeasibility | None:
    if snapshot.outdoor is None or snapshot.outdoor.temperature_c is None or ref_temp_c is None:
        return None
    return evaluate_ventilation_feasibility(
        source_zone=ZoneKind.OUTDOOR,
        source_temp_c=snapshot.outdoor.temperature_c,
        source_rh_pct=snapshot.outdoor.relative_humidity_pct,
        target_zone=ref_zone,
        target_temp_c=ref_temp_c,
        target_rh_pct=ref_rh_pct,
    )


def _is_drying_unhandled(
    result: TickResult,
    *,
    min_exhaust_pct: float,
    capacity_map: Mapping[str, CapacityState],
    room_assist_active_roles: frozenset[ActuatorRole],
    room_vent_boost_axis: str | None,
    mold_risk: bool,
) -> bool:
    """Return True when automation is not actively holding drying without saturation."""
    # Check dispatched commands only so Monitor-Only (Advisor) mode still gets manual hints.
    cmds = result.commands
    tent_dehum_ok = (
        any(c.role is ActuatorRole.DEHUMIDIFIER and c.turn_on for c in cmds)
        and capacity_map.get(ActuatorRole.DEHUMIDIFIER.value) != "at_capacity"
    )
    room_dehum_ok = (
        ActuatorRole.DEHUMIDIFIER in room_assist_active_roles
        and capacity_map.get(lung_room_role_load_key(ActuatorRole.DEHUMIDIFIER)) != "at_capacity"
    )
    room_vent_ok = room_vent_boost_axis in ("dehumidify", "mold") and capacity_map.get(
        ActuatorRole.ROOM_VENTILATION.value
    ) not in ("at_capacity", "user_limited")
    # Inspect dispatched exhaust commands directly so concurrent cooling/heating/inspection
    # headline statuses never mask active passive drying exhaust.
    exhaust_cmd_drying = any(
        c.role is ActuatorRole.EXHAUST_FAN
        and c.turn_on
        and c.reason_key in _EXHAUST_DRYING_REASONS
        and (c.level_pct is None or c.level_pct > min_exhaust_pct + 0.5)
        for c in cmds
    )
    exhaust_ok = (
        not mold_risk
        and exhaust_cmd_drying
        and capacity_map.get(ActuatorRole.EXHAUST_FAN.value) not in ("at_capacity", "user_limited")
        and result.counters.exhaust_saturated_seconds < DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
    )
    return not (tent_dehum_ok or room_dehum_ok or room_vent_ok or exhaust_ok)


def _is_cooling_unhandled(
    result: TickResult,
    *,
    min_exhaust_pct: float,
    capacity_map: Mapping[str, CapacityState],
    room_assist_active_roles: frozenset[ActuatorRole],
    room_vent_boost_axis: str | None,
    high_temp_override: bool,
) -> bool:
    """Return True when automation is not actively holding cooling without saturation."""
    # Check dispatched commands only so Monitor-Only (Advisor) mode still gets manual hints.
    cmds = result.commands
    tent_cool_ok = (
        any(c.role is ActuatorRole.COOLER and c.turn_on for c in cmds)
        and capacity_map.get(ActuatorRole.COOLER.value) != "at_capacity"
    )
    room_cool_ok = (
        ActuatorRole.COOLER in room_assist_active_roles
        and capacity_map.get(lung_room_role_load_key(ActuatorRole.COOLER)) != "at_capacity"
    )
    room_vent_ok = room_vent_boost_axis == "cool" and capacity_map.get(
        ActuatorRole.ROOM_VENTILATION.value
    ) not in ("at_capacity", "user_limited")
    exhaust_cmd_cooling = any(
        c.role is ActuatorRole.EXHAUST_FAN
        and c.turn_on
        and c.reason_key in _EXHAUST_COOLING_REASONS
        and (c.level_pct is None or c.level_pct > min_exhaust_pct + 0.5)
        for c in cmds
    )
    exhaust_ok = (
        not high_temp_override
        and exhaust_cmd_cooling
        and capacity_map.get(ActuatorRole.EXHAUST_FAN.value) not in ("at_capacity", "user_limited")
        and result.counters.exhaust_saturated_seconds < DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
    )
    return not (tent_cool_ok or room_cool_ok or room_vent_ok or exhaust_ok)


def _evaluate_window_and_climate_candidates(
    snapshot: TickSnapshot,
    result: TickResult,
    *,
    capacity_map: Mapping[str, CapacityState],
    room_assist_active_roles: frozenset[ActuatorRole],
    room_vent_boost_axis: str | None,
) -> dict[ActionHintCode, _CandidateHint]:
    """Evaluate climate, window, light-height, and tent-door action-hint preconditions."""
    gm = result.growbox_metrics
    if gm is None:
        return {}

    cfg = snapshot.config
    targets = snapshot.targets
    temp_band = targets.day_temp_c if result.is_lights_on else targets.night_temp_c
    temp_err = temp_band.signed_error(gm.air_temp_c)
    rh_excess = max(0.0, gm.relative_humidity_pct - targets.target_rh_pct.high)
    vpd_active = is_vpd_control_active(
        is_lights_on=result.is_lights_on,
        phase=targets.phase,
        target_vpd=targets.target_leaf_vpd_kpa,
    )
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(gm.leaf_vpd_kpa)
        if (vpd_active and targets.target_leaf_vpd_kpa is not None)
        else 0.0
    )
    mold_risk = gm.condensation_risk or gm.relative_humidity_pct > targets.effective_max_rh_pct
    room_mold_breach = bool(result.lung_room_demand and result.lung_room_demand.room_mold_breach)
    high_temp_override = (
        gm.air_temp_c > cfg.thermal_dim_start_c
        and cfg.thermal_critical_shutoff_c > cfg.thermal_dim_start_c
    )

    lung = snapshot.lung_room
    window_open = bool(
        (lung is not None and lung.contact_open)
        or (result.lung_room_demand is not None and result.lung_room_demand.window_open)
    )
    window_contact_known = bool(lung is not None and lung.contact_configured)
    room_quiet = cfg.lung_room_quiet_hours_enabled and is_time_in_window(
        snapshot.local_time,
        cfg.lung_room_quiet_hours_start,
        cfg.lung_room_quiet_hours_end,
    )

    ref_zone = (
        ZoneKind.LUNG_ROOM
        if (lung is not None and lung.temperature_c is not None)
        else ZoneKind.GROWBOX
    )
    ref_temp = (
        lung.temperature_c
        if (lung is not None and lung.temperature_c is not None)
        else gm.air_temp_c
    )
    ref_rh = (
        lung.relative_humidity_pct
        if (lung is not None and lung.temperature_c is not None)
        else gm.relative_humidity_pct
    )
    outdoor_feas = _compute_outdoor_feasibility(
        snapshot,
        ref_zone=ref_zone,
        ref_temp_c=ref_temp,
        ref_rh_pct=ref_rh,
    )

    min_exhaust_pct = cfg.min_exhaust_pct if targets.enforce_odor_negative_pressure else 0.0
    drying_unhandled = _is_drying_unhandled(
        result,
        min_exhaust_pct=min_exhaust_pct,
        capacity_map=capacity_map,
        room_assist_active_roles=room_assist_active_roles,
        room_vent_boost_axis=room_vent_boost_axis,
        mold_risk=mold_risk or room_mold_breach,
    )
    cooling_unhandled = _is_cooling_unhandled(
        result,
        min_exhaust_pct=min_exhaust_pct,
        capacity_map=capacity_map,
        room_assist_active_roles=room_assist_active_roles,
        room_vent_boost_axis=room_vent_boost_axis,
        high_temp_override=high_temp_override,
    )

    candidates: dict[ActionHintCode, _CandidateHint] = {}
    target_window_zone = ZoneKind.LUNG_ROOM if lung is not None else ZoneKind.GROWBOX
    outdoor_temp = snapshot.outdoor.temperature_c if snapshot.outdoor is not None else None

    # 1. Open window to dry (avoid recommending cold outdoor air on a cold tent unless mold risk)
    need_dry_hint = (
        mold_risk
        or room_mold_breach
        or rh_excess >= _RH_EXCESS_TRIGGER_PCT
        or (vpd_active and vpd_err <= _VPD_ERR_DRY_TRIGGER_KPA)
    )
    cold_outdoor_blocks_dry = (
        not mold_risk
        and not room_mold_breach
        and temp_err <= -_TEMP_ERR_TRIGGER_C
        and outdoor_temp is not None
        and outdoor_temp < gm.air_temp_c
    )
    if (
        need_dry_hint
        and drying_unhandled
        and not window_open
        and not cold_outdoor_blocks_dry
        and outdoor_feas is not None
        and outdoor_feas.humidity_axis_known
        and outdoor_feas.can_dehumidify_target
        and (not room_quiet or mold_risk or room_mold_breach)
    ):
        ah_delta = round(abs(outdoor_feas.absolute_humidity_delta_g_m3), 1)
        dry_metric = max(rh_excess, abs(vpd_err) * 20.0 if vpd_err < 0.0 else 0.0)
        candidates["open_window_dry"] = _CandidateHint(
            code="open_window_dry",
            severity="warning" if (mold_risk or room_mold_breach) else "info",
            target_zone=target_window_zone,
            expected_benefit_key="outdoor_ah_delta_g_m3" if ah_delta > 0.0 else None,
            expected_delta=ah_delta if ah_delta > 0.0 else None,
            window_contact_known=window_contact_known,
            error_metric=dry_metric,
            improvement_threshold=_IMPROVE_RH_PCT,
        )

    # 2. Open window to cool
    if (
        temp_err >= _TEMP_ERR_TRIGGER_C
        and cooling_unhandled
        and not window_open
        and outdoor_feas is not None
        and outdoor_feas.temp_axis_known
        and outdoor_feas.can_cool_target
        and (not room_quiet or high_temp_override or temp_err >= _TEMP_ERR_URGENT_C)
    ):
        temp_delta = round(abs(outdoor_feas.temp_delta_c), 1)
        candidates["open_window_cool"] = _CandidateHint(
            code="open_window_cool",
            severity="warning"
            if (high_temp_override or temp_err >= _TEMP_ERR_URGENT_C)
            else "info",
            target_zone=target_window_zone,
            expected_benefit_key="outdoor_temp_delta_c" if temp_delta > 0.0 else None,
            expected_delta=temp_delta if temp_delta > 0.0 else None,
            window_contact_known=window_contact_known,
            error_metric=temp_err,
            improvement_threshold=_IMPROVE_TEMP_C,
        )

    # 3. Close window to retain heat
    if (
        window_open
        and temp_err <= -_TEMP_ERR_TRIGGER_C
        and (outdoor_temp is None or ref_temp is None or outdoor_temp < ref_temp)
    ):
        cold_delta = (
            round(ref_temp - outdoor_temp, 1)
            if (outdoor_temp is not None and ref_temp is not None and ref_temp > outdoor_temp)
            else None
        )
        candidates["close_window_heat"] = _CandidateHint(
            code="close_window_heat",
            severity="warning" if temp_err <= -_TEMP_ERR_URGENT_C else "info",
            target_zone=target_window_zone,
            expected_benefit_key="outdoor_temp_delta_c" if cold_delta else None,
            expected_delta=cold_delta,
            window_contact_known=True,
            error_metric=abs(temp_err),
            improvement_threshold=_IMPROVE_TEMP_C,
        )

    # 4. Raise light on persistent P1 thermal dimming (incl. monitor-only setups without bound lamp)
    cmds = result.planned_commands or result.commands
    thermal_dimming = any(
        c.role is ActuatorRole.GROW_LIGHT and c.reason_key == "thermal_light_dimming" for c in cmds
    ) or any(ev.code == "high_temperature_dimming" for ev in result.safety_events)
    if thermal_dimming and temp_err >= _TEMP_ERR_TRIGGER_C and cooling_unhandled:
        candidates["raise_light"] = _CandidateHint(
            code="raise_light",
            severity="warning",
            target_zone=ZoneKind.GROWBOX,
            error_metric=temp_err,
            improvement_threshold=_IMPROVE_TEMP_C,
        )

    # 5. Low-priority fallback: open tent door briefly (NEVER during guarded flowering nights!)
    _maybe_add_tent_door_candidate(
        candidates,
        snapshot=snapshot,
        result=result,
        capacity_map=capacity_map,
        temp_err=temp_err,
        rh_excess=rh_excess,
        cooling_unhandled=cooling_unhandled,
        drying_unhandled=drying_unhandled,
    )
    return candidates


def _maybe_add_tent_door_candidate(
    candidates: dict[ActionHintCode, _CandidateHint],
    *,
    snapshot: TickSnapshot,
    result: TickResult,
    capacity_map: Mapping[str, CapacityState],
    temp_err: float,
    rh_excess: float,
    cooling_unhandled: bool,
    drying_unhandled: bool,
) -> None:
    """Add low-priority open-tent-door hint when room air helps and dark guard is inactive."""
    # Never suggest opening the tent door during guarded flowering dark periods or pre-dark purge.
    if snapshot.targets.dark_period_light_leak_guard and (
        not result.is_lights_on or result.status is ControllerStatus.PRE_DARK_PURGE
    ):
        return
    if (
        snapshot.growbox.contact_open
        or "open_window_cool" in candidates
        or "open_window_dry" in candidates
        or snapshot.lung_room is None
        or snapshot.lung_room.temperature_c is None
        or result.growbox_metrics is None
    ):
        return

    cmds = result.planned_commands or result.commands
    has_exhaust = any(c.role is ActuatorRole.EXHAUST_FAN for c in cmds)
    exhaust_constrained = (
        not has_exhaust
        or capacity_map.get(ActuatorRole.EXHAUST_FAN.value) in ("at_capacity", "user_limited")
        or result.counters.exhaust_saturated_seconds >= DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
    )
    if not exhaust_constrained:
        return

    room_feas = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=snapshot.lung_room.temperature_c,
        source_rh_pct=snapshot.lung_room.relative_humidity_pct,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=result.growbox_metrics.air_temp_c,
        target_rh_pct=result.growbox_metrics.relative_humidity_pct,
    )
    if (
        temp_err >= _DOOR_TEMP_ERR_TRIGGER_C
        and cooling_unhandled
        and room_feas.temp_axis_known
        and room_feas.can_cool_target
    ):
        temp_delta = round(abs(room_feas.temp_delta_c), 1)
        candidates["open_tent_door_brief"] = _CandidateHint(
            code="open_tent_door_brief",
            severity="info",
            target_zone=ZoneKind.GROWBOX,
            expected_benefit_key="room_temp_delta_c" if temp_delta > 0.0 else None,
            expected_delta=temp_delta if temp_delta > 0.0 else None,
            error_metric=temp_err,
            improvement_threshold=_IMPROVE_TEMP_C,
        )
    elif (
        rh_excess >= _DOOR_RH_EXCESS_TRIGGER_PCT
        and drying_unhandled
        and room_feas.humidity_axis_known
        and room_feas.can_dehumidify_target
    ):
        ah_delta = round(abs(room_feas.absolute_humidity_delta_g_m3), 1)
        candidates["open_tent_door_brief"] = _CandidateHint(
            code="open_tent_door_brief",
            severity="info",
            target_zone=ZoneKind.GROWBOX,
            expected_benefit_key="room_ah_delta_g_m3" if ah_delta > 0.0 else None,
            expected_delta=ah_delta if ah_delta > 0.0 else None,
            error_metric=rh_excess,
            improvement_threshold=_IMPROVE_RH_PCT,
        )


def _evaluate_equipment_candidates(
    snapshot: TickSnapshot,
    result: TickResult,
) -> dict[ActionHintCode, _CandidateHint]:
    """Evaluate empty/full appliance tank and carbon-filter maintenance hints."""
    candidates: dict[ActionHintCode, _CandidateHint] = {}

    tank_roles: list[str] = []
    for ev in result.safety_events:
        if ev.code == "humidifier_tank_empty_or_idle" and "humidifier" not in tank_roles:
            tank_roles.append("humidifier")
        elif ev.code == "dehumidifier_tank_empty_or_idle" and "dehumidifier" not in tank_roles:
            tank_roles.append("dehumidifier")
    if tank_roles:
        target = "both" if len(tank_roles) > 1 else tank_roles[0]
        candidates["refill_or_empty_appliance"] = _CandidateHint(
            code="refill_or_empty_appliance",
            severity="warning",
            target_zone=ZoneKind.GROWBOX,
            detail_target=target,
            persistence_seconds=DEFAULT_ACTION_HINT_TANK_PERSISTENCE_SECONDS,
        )

    wear_threshold = CARBON_FILTER_WEAR_RECOMMENDED_HOURS * DEFAULT_ACTION_HINT_FILTER_WEAR_RATIO
    wear_hours = result.counters.carbon_filter_wear_hours
    if snapshot.config.carbon_filter_installed and wear_hours >= wear_threshold:
        wear_pct = round((wear_hours / CARBON_FILTER_WEAR_RECOMMENDED_HOURS) * 100.0, 0)
        candidates["check_filter"] = _CandidateHint(
            code="check_filter",
            severity="warning" if wear_hours >= CARBON_FILTER_WEAR_RECOMMENDED_HOURS else "info",
            target_zone=ZoneKind.GROWBOX,
            expected_benefit_key="filter_wear_pct",
            expected_delta=wear_pct,
        )

    return candidates


def _evaluate_irrigation_candidate(
    snapshot: TickSnapshot,
    irrigation_zones: Sequence[IrrigationHintZone],
) -> _CandidateHint | None:
    """Evaluate manual-watering hint for locked-out or monitor-only dry zones."""
    if snapshot.targets.phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
        return None
    dry_zones = [z for z in irrigation_zones if z.needs_manual_watering]
    if not dry_zones:
        return None
    names = ", ".join(z.name for z in dry_zones if z.name) or None
    max_deficit = max(0.0, max(z.vwc_deficit_pct for z in dry_zones))
    return _CandidateHint(
        code="water_manually",
        severity="warning" if any(z.locked for z in dry_zones) else "info",
        target_zone=ZoneKind.GROWBOX,
        expected_benefit_key="vwc_deficit_pct" if max_deficit > 0.0 else None,
        expected_delta=round(max_deficit, 1) if max_deficit > 0.0 else None,
        detail_target=names,
        error_metric=max_deficit if max_deficit > 0.0 else None,
        improvement_threshold=_IMPROVE_VWC_PCT,
    )


def _evaluate_active_hint_window(
    cand: _CandidateHint,
    *,
    now_utc: datetime,
    was_active_since: datetime | None,
    prev_baseline: float | None,
) -> tuple[bool, datetime, float | None, datetime | None]:
    """Return ``(keep_active, next_since, next_baseline, cooldown_until)`` for Stage 3 tracking."""
    if was_active_since is None:
        return (
            True,
            now_utc,
            (round(cand.error_metric, 3) if cand.error_metric is not None else None),
            None,
        )
    elapsed_active = (now_utc - was_active_since).total_seconds()
    if (
        cand.error_metric is not None
        and prev_baseline is not None
        and elapsed_active >= DEFAULT_ACTION_HINT_EFFECTIVENESS_WINDOW_SECONDS
    ):
        if (prev_baseline - cand.error_metric) < cand.improvement_threshold:
            cooldown_until = now_utc + timedelta(
                seconds=DEFAULT_ACTION_HINT_INEFFECTIVE_COOLDOWN_SECONDS
            )
            return False, was_active_since, None, cooldown_until
        # Making progress: roll baseline window forward for the next 30-min check.
        return True, now_utc, round(cand.error_metric, 3), None
    next_baseline = (
        prev_baseline
        if prev_baseline is not None
        else (round(cand.error_metric, 3) if cand.error_metric is not None else None)
    )
    return True, was_active_since, next_baseline, None


def _reconcile_hint_codes(
    *,
    managed_codes: Sequence[ActionHintCode],
    candidates: Mapping[ActionHintCode, _CandidateHint],
    prev_counters: PersistentCounters,
    target_counters: PersistentCounters,
    now_utc: datetime,
    dt_seconds: float,
) -> tuple[list[ActionHint], PersistentCounters]:
    """Advance hysteresis timers, dismissals, snoozes, and Stage 3 effectiveness checks."""
    safe_dt = max(0.0, dt_seconds)
    managed_set = frozenset(managed_codes)

    # Preserve state for codes outside managed_set (taken from target_counters so staged
    # irrigation merge preserves climate codes updated earlier in the same tick).
    pending_map = {
        k: v for k, v in target_counters.action_hint_pending_seconds if k not in managed_set
    }
    snooze_map = {
        k: v
        for k, v in target_counters.action_hint_snoozed_until
        if k not in managed_set and v > now_utc
    }
    dismissed_set = {k for k in target_counters.action_hint_dismissed_codes if k not in managed_set}
    active_since_map = {
        k: v for k, v in target_counters.action_hint_active_since if k not in managed_set
    }
    baseline_map = {
        k: v for k, v in target_counters.action_hint_baseline_error if k not in managed_set
    }
    counts_map = {k: v for k, v in target_counters.action_hint_counts if k not in managed_set}

    # Always read previous tick's baseline for managed_codes from snapshot.counters so
    # post-arbitration re-evaluation within the same tick never double-advances dt_seconds.
    prev_pending = dict(prev_counters.action_hint_pending_seconds)
    prev_snooze = dict(prev_counters.action_hint_snoozed_until)
    prev_dismissed = set(prev_counters.action_hint_dismissed_codes)
    prev_active_since = dict(prev_counters.action_hint_active_since)
    prev_baseline = dict(prev_counters.action_hint_baseline_error)
    prev_counts = dict(prev_counters.action_hint_counts)

    emitted: list[ActionHint] = []

    for code in managed_codes:
        if (cnt := prev_counts.get(code, 0)) > 0:
            counts_map[code] = cnt
        snooze_until = prev_snooze.get(code)
        snooze_active = snooze_until is not None and snooze_until > now_utc
        if snooze_active and snooze_until is not None:
            snooze_map[code] = snooze_until

        cand = candidates.get(code)
        if cand is None:
            # Condition cleared: decay timer at 2x speed and re-arm any prior dismissal.
            decayed = round(max(0.0, prev_pending.get(code, 0.0) - 2.0 * safe_dt), 2)
            if decayed > 0.0:
                pending_map[code] = decayed
            continue

        if code in prev_dismissed:
            dismissed_set.add(code)
            continue
        if snooze_active:
            continue

        next_sec = round(
            min(cand.persistence_seconds, max(0.0, prev_pending.get(code, 0.0)) + safe_dt), 2
        )
        if next_sec > 0.0:
            pending_map[code] = next_sec

        was_active_since = prev_active_since.get(code)
        if next_sec < cand.persistence_seconds:
            continue

        keep_active, since, next_baseline, cooldown_until = _evaluate_active_hint_window(
            cand,
            now_utc=now_utc,
            was_active_since=was_active_since,
            prev_baseline=prev_baseline.get(code),
        )
        if not keep_active and cooldown_until is not None:
            snooze_map[code] = cooldown_until
            pending_map.pop(code, None)
            continue

        if was_active_since is None:
            counts_map[code] = counts_map.get(code, 0) + 1
        active_since_map[code] = since
        if next_baseline is not None:
            baseline_map[code] = next_baseline

        emitted.append(
            ActionHint(
                code=cand.code,
                severity=cand.severity,
                target_zone=cand.target_zone,
                since_utc=since,
                expected_benefit_key=cand.expected_benefit_key,
                expected_delta=cand.expected_delta,
                window_contact_known=cand.window_contact_known,
                detail_target=cand.detail_target,
            )
        )

    updated = replace(
        target_counters,
        action_hint_pending_seconds=tuple(
            sorted((k, v) for k, v in pending_map.items() if v > 0.0)
        ),
        action_hint_snoozed_until=tuple(sorted(snooze_map.items())),
        action_hint_dismissed_codes=tuple(sorted(dismissed_set)),
        action_hint_active_since=tuple(sorted(active_since_map.items())),
        action_hint_baseline_error=tuple(sorted(baseline_map.items())),
        action_hint_counts=tuple(sorted((k, v) for k, v in counts_map.items() if v > 0)),
    )
    return emitted, updated


def compute_action_hints(
    snapshot: TickSnapshot,
    result: TickResult,
    *,
    room_assist_active_roles: frozenset[ActuatorRole] = frozenset(),
    room_vent_boost_axis: str | None = None,
    irrigation_zones: Sequence[IrrigationHintZone] | None = None,
) -> tuple[tuple[ActionHint, ...], PersistentCounters]:
    """Compute advisory live action hints and updated hint persistence counters."""
    dt_seconds = min(
        600.0, compute_raw_dt_seconds(snapshot.now_utc, snapshot.counters.last_tick_utc)
    )
    if _is_mode_or_phase_suppressed(snapshot):
        _, updated_counters = _reconcile_hint_codes(
            managed_codes=ACTION_HINT_CODES,
            candidates={},
            prev_counters=snapshot.counters,
            target_counters=result.counters,
            now_utc=snapshot.now_utc,
            dt_seconds=dt_seconds,
        )
        return (), updated_counters
    if _is_temporarily_suppressed(result):
        # Preserve dismissals, pending timers, and active baselines across temporary pauses
        # and P0 emergencies so closing the tent door does not re-trigger dismissed hints.
        return (), _freeze_hint_counters(snapshot.counters, result.counters)

    capacity_map = dict(result.capacity_states)
    candidates: dict[ActionHintCode, _CandidateHint] = {}
    candidates.update(
        _evaluate_window_and_climate_candidates(
            snapshot,
            result,
            capacity_map=capacity_map,
            room_assist_active_roles=room_assist_active_roles,
            room_vent_boost_axis=room_vent_boost_axis,
        )
    )
    candidates.update(_evaluate_equipment_candidates(snapshot, result))
    if (
        irrigation_zones
        and (irr_cand := _evaluate_irrigation_candidate(snapshot, irrigation_zones)) is not None
    ):
        candidates["water_manually"] = irr_cand

    emitted, updated_counters = _reconcile_hint_codes(
        managed_codes=ACTION_HINT_CODES,
        candidates=candidates,
        prev_counters=snapshot.counters,
        target_counters=result.counters,
        now_utc=snapshot.now_utc,
        dt_seconds=dt_seconds,
    )
    emitted.sort(
        key=lambda h: (0 if h.severity == "warning" else 1, _PRIORITY_RANK.get(h.code, 99))
    )
    return tuple(emitted), updated_counters


def apply_irrigation_action_hints(
    snapshot: TickSnapshot,
    result: TickResult,
    irrigation_zones: Sequence[IrrigationHintZone],
) -> TickResult:
    """Merge live irrigation-zone manual-watering hints into ``result`` idempotently."""
    if _is_temporarily_suppressed(result):
        frozen_counters = _freeze_hint_counters(snapshot.counters, result.counters)
        stripped = tuple(h for h in result.action_hints if h.code != "water_manually")
        if stripped == result.action_hints and frozen_counters == result.counters:
            return result
        return replace(result, action_hints=stripped, counters=frozen_counters)

    dt_seconds = min(
        600.0, compute_raw_dt_seconds(snapshot.now_utc, snapshot.counters.last_tick_utc)
    )
    candidates: dict[ActionHintCode, _CandidateHint] = {}
    if not _is_mode_or_phase_suppressed(snapshot):
        if (irr_cand := _evaluate_irrigation_candidate(snapshot, irrigation_zones)) is not None:
            candidates["water_manually"] = irr_cand

    emitted_irr, updated_counters = _reconcile_hint_codes(
        managed_codes=("water_manually",),
        candidates=candidates,
        prev_counters=snapshot.counters,
        target_counters=result.counters,
        now_utc=snapshot.now_utc,
        dt_seconds=dt_seconds,
    )
    merged_hints = [h for h in result.action_hints if h.code != "water_manually"]
    merged_hints.extend(emitted_irr)
    merged_hints.sort(
        key=lambda h: (0 if h.severity == "warning" else 1, _PRIORITY_RANK.get(h.code, 99))
    )
    merged_tuple = tuple(merged_hints)
    if merged_tuple == result.action_hints and updated_counters == result.counters:
        return result
    return replace(result, action_hints=merged_tuple, counters=updated_counters)


def apply_action_hint_snooze(
    counters: PersistentCounters,
    *,
    code: str,
    now_utc: datetime,
    snooze_minutes: int = DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    dismiss: bool = False,
) -> PersistentCounters:
    """Snooze or dismiss a live action hint code in ``PersistentCounters``."""
    if code not in ACTION_HINT_CODE_SET:
        msg = f"Unknown action hint code '{code}'"
        raise ValueError(msg)

    pending_map = {k: v for k, v in counters.action_hint_pending_seconds if k != code}
    active_since_map = {k: v for k, v in counters.action_hint_active_since if k != code}
    baseline_map = {k: v for k, v in counters.action_hint_baseline_error if k != code}
    snooze_map = {k: v for k, v in counters.action_hint_snoozed_until if v > now_utc}
    dismissed_set = set(counters.action_hint_dismissed_codes)

    if dismiss:
        dismissed_set.add(code)
        snooze_map.pop(code, None)
    else:
        clamped_min = max(
            DEFAULT_ACTION_HINT_MIN_SNOOZE_MINUTES,
            min(DEFAULT_ACTION_HINT_MAX_SNOOZE_MINUTES, int(snooze_minutes)),
        )
        snooze_map[code] = now_utc + timedelta(minutes=clamped_min)
        dismissed_set.discard(code)

    return replace(
        counters,
        action_hint_pending_seconds=tuple(sorted(pending_map.items())),
        action_hint_snoozed_until=tuple(sorted(snooze_map.items())),
        action_hint_dismissed_codes=tuple(sorted(dismissed_set)),
        action_hint_active_since=tuple(sorted(active_since_map.items())),
        action_hint_baseline_error=tuple(sorted(baseline_map.items())),
    )


def count_climate_action_hints(action_hint_counts: Sequence[tuple[str, int]]) -> int:
    """Return total per-run trigger count of manual climate window/door action hints."""
    return sum(
        max(0, int(count))
        for code, count in action_hint_counts
        if code in _CLIMATE_ACTION_HINT_CODES
    )
