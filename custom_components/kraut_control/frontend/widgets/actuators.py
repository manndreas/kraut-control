"""Actuator overview widget payload builder for ``kraut_control/actuator_overview``."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...activity_log import priority_code
from ...adapters import (
    HardwareAdapter,
    RoomVentilationAdapter,
)
from ...coercion import ensure_utc, opt_str
from ...const import (
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_NAME,
    CONF_ZONE_NAME,
)
from ...engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    LimitInfo,
    OperatingMode,
    deduplicate_commands,
)
from ...engine.capacity import lung_room_role_load_key
from ...entity_state import live_state
from ...i18n import t_section
from ...identifiers import entity_unique_id, friendly_entity_name, strip_actuator_role_prefix
from ..schemas import (
    ActuatorCapacityState,
    ActuatorLimitInfo,
    ActuatorOverviewDevice,
    ActuatorOverviewPayload,
    ActuatorScope,
)
from .actuators_formatting import (
    _clamp_pct as _clamp_pct,
)
from .actuators_formatting import (
    _first_watched_entity_id as _first_watched_entity_id,
)
from .actuators_formatting import (
    _format_active_level_label as _format_active_level_label,
)
from .actuators_formatting import (
    _format_active_target_label as _format_active_target_label,
)
from .actuators_formatting import (
    _format_actual_state as _format_actual_state,
)
from .actuators_formatting import (
    _format_composite_vent_target as _format_composite_vent_target,
)
from .actuators_formatting import (
    _format_target_hint as _format_target_hint,
)
from .actuators_formatting import (
    _format_target_state as _format_target_state,
)
from .actuators_formatting import (
    _format_uis_step_label as _format_uis_step_label,
)
from .actuators_formatting import (
    _is_adapter_unavailable as _is_adapter_unavailable,
)
from .actuators_formatting import (
    _is_climate_dry_actual as _is_climate_dry_actual,
)
from .actuators_formatting import (
    _live_hvac_mode as _live_hvac_mode,
)
from .actuators_formatting import (
    _read_number_channel_pct as _read_number_channel_pct,
)
from .actuators_formatting import (
    _read_vent_channel_pct as _read_vent_channel_pct,
)
from .actuators_formatting import (
    _resolve_climate_display_role as _resolve_climate_display_role,
)
from .actuators_formatting import (
    _resolve_control_state as _resolve_control_state,
)
from .actuators_formatting import (
    _resolve_display_role as _resolve_display_role,
)
from .actuators_formatting import (
    _resolve_reason_label as _resolve_reason_label,
)
from .actuators_formatting import (
    _resolve_target_capability as _resolve_target_capability,
)
from .actuators_formatting import (
    _role_display as _role_display,
)
from .actuators_formatting import (
    _round_non_negative_float as _round_non_negative_float,
)
from .actuators_formatting import (
    _uis_speed_entity_id as _uis_speed_entity_id,
)
from .actuators_sensors import (
    _build_lung_room_sensor_rows as _build_lung_room_sensor_rows,
)
from .actuators_sensors import (
    _build_tent_sensor_rows as _build_tent_sensor_rows,
)
from .actuators_sensors import (
    _serialize_climate_sensor_rows as _serialize_climate_sensor_rows,
)
from .common import (
    resolve_limit_setting_key,
    resolve_widget_context,
)

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = ["build_actuator_overview_response"]

_VALID_SCOPES: Final[frozenset[str]] = frozenset({"all", "tent", "lung_room"})
_VALID_CAPACITY_STATES: Final[Mapping[str, ActuatorCapacityState]] = MappingProxyType(
    {
        "ok": "ok",
        "at_capacity": "at_capacity",
        "user_limited": "user_limited",
        "idle_overshoot": "idle_overshoot",
    }
)


@dataclass(frozen=True, slots=True)
class _CompositeVentilationInfo:
    display_name: str
    extract_entity_id: str
    actual_is_on: bool
    actual_label: str
    target_label: str


@dataclass(frozen=True, slots=True)
class _OverviewRowContext:
    """Shared per-request serialization inputs for tent and lung-room device rows."""

    hass: HomeAssistant
    now_utc: datetime
    lang: str
    labels: Mapping[str, str]
    entity_reg: er.EntityRegistry
    entry_id: str
    lung_subentry_id: str | None
    entity_map: Mapping[str, str]
    relevant_limit_ids: frozenset[str]
    capacity_by_role: Mapping[str, ActuatorCapacityState]


def _build_composite_ventilation_info(
    hass: HomeAssistant,
    adapter: RoomVentilationAdapter,
    *,
    extract_entity_id: str,
    cmd: ActuatorCommand | None,
    is_unavailable: bool,
    actual_label: str,
    target_label: str,
    lang: str,
    labels: Mapping[str, str],
) -> _CompositeVentilationInfo:
    display_name = opt_str(adapter.display_name) or labels.get(
        "ventilation_composite_name", "Room ventilation (Supply/Extract)"
    )
    supply_on, supply_level_pct = _read_vent_channel_pct(hass, adapter.primary_entity_id)
    extract_on, extract_level_pct = _read_vent_channel_pct(hass, extract_entity_id)
    actual_is_on = supply_on or extract_on

    if not is_unavailable:
        if not actual_is_on:
            actual_label = labels["state_off"]
        elif supply_level_pct is not None and extract_level_pct is not None:
            actual_label = labels.get("vent_in_out", "In {supply}% · Out {extract}%").format(
                supply=round(supply_level_pct),
                extract=round(extract_level_pct),
            )

    if cmd is not None and cmd.turn_on and opt_str(cmd.preset_mode) is None:
        safe_supply = _clamp_pct(cmd.level_pct)
        if safe_supply is not None:
            safe_extract = _clamp_pct(cmd.secondary_level_pct)
            target_label = _format_composite_vent_target(
                safe_supply,
                safe_extract if safe_extract is not None else safe_supply,
                labels,
                lang=lang,
            )

    return _CompositeVentilationInfo(
        display_name=display_name,
        extract_entity_id=extract_entity_id,
        actual_is_on=actual_is_on,
        actual_label=actual_label,
        target_label=target_label,
    )


def _resolve_limit_setting_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    *,
    role: ActuatorRole,
    limit: LimitInfo,
    lung_subentry_id: str | None,
    entity_map: Mapping[str, str],
) -> str | None:
    """Resolve the CONFIG number/switch entity ID governing ``limit`` for one-tap more-info."""
    del entity_reg
    clean_entry_id = opt_str(entry_id)
    key = resolve_limit_setting_key(role, limit, for_entity=True)
    if clean_entry_id is None or key is None:
        return None
    subentry_id: str | None = None
    if role is ActuatorRole.ROOM_VENTILATION:
        subentry_id = opt_str(lung_subentry_id)
        if subentry_id is None:
            return None
    return opt_str(entity_map.get(entity_unique_id(clean_entry_id, key, subentry_id=subentry_id)))


def _build_limit_payload(
    *,
    adapter: HardwareAdapter,
    clean_actuator_id: str,
    cmd: ActuatorCommand | None,
    blocked: bool,
    entity_reg: er.EntityRegistry | None,
    entry_id: str | None,
    lung_subentry_id: str | None,
    entity_map: Mapping[str, str] | None,
    relevant_limit_ids: frozenset[str],
) -> ActuatorLimitInfo | None:
    """Build sanitized ``ActuatorLimitInfo`` when a finite user limit constrains ``cmd``."""
    if blocked or cmd is None or cmd.limit is None:
        return None
    unconstrained = _clamp_pct(cmd.limit.unconstrained_pct)
    applied = _clamp_pct(cmd.limit.applied_pct)
    if unconstrained is None or applied is None:
        return None
    setting_eid = (
        _resolve_limit_setting_entity_id(
            entity_reg,
            entry_id,
            role=adapter.role,
            limit=cmd.limit,
            lung_subentry_id=lung_subentry_id,
            entity_map=entity_map,
        )
        if entity_reg is not None and entry_id is not None and entity_map is not None
        else None
    )
    purge_capped = bool(cmd.limit.safety_purge_capped)
    return {
        "kind": cmd.limit.kind,
        "unconstrained_pct": round(unconstrained, 1) + 0.0,
        "applied_pct": round(applied, 1) + 0.0,
        "safety_purge_capped": purge_capped,
        "relevant": purge_capped or clean_actuator_id in relevant_limit_ids,
        "setting_entity_id": setting_eid,
    }


def _lookup_capacity_state(
    capacity_by_role: Mapping[str, ActuatorCapacityState],
    *,
    role: ActuatorRole,
    scope: ActuatorScope,
) -> ActuatorCapacityState:
    """Look up and validate the capacity state for ``role`` in ``scope``."""
    raw: object = None
    if scope == "lung_room":
        raw = capacity_by_role.get(lung_room_role_load_key(role))
    if raw is None:
        raw = capacity_by_role.get(role.value)
    return _VALID_CAPACITY_STATES.get(raw, "ok") if isinstance(raw, str) else "ok"


def _resolve_capacity_state(
    *,
    role: ActuatorRole,
    scope: ActuatorScope,
    cmd: ActuatorCommand | None,
    blocked: bool,
    limit_payload: ActuatorLimitInfo | None,
    capacity_by_role: Mapping[str, ActuatorCapacityState] | None,
) -> ActuatorCapacityState:
    """Resolve per-row capacity state with strict Literal validation."""
    if blocked:
        return "ok"
    if limit_payload is not None and limit_payload.get("relevant"):
        return "user_limited"
    if capacity_by_role is None:
        return "ok"
    effective_role = cmd.role if (cmd is not None and cmd.turn_on) else role
    validated = _lookup_capacity_state(capacity_by_role, role=effective_role, scope=scope)
    if validated == "at_capacity":
        return "at_capacity" if (cmd is not None and cmd.turn_on) else "ok"
    if validated == "idle_overshoot":
        return "idle_overshoot"
    if validated == "user_limited" and limit_payload is not None:
        return "user_limited"
    return "ok"


def _resolve_override_state(
    snap: ActuatorStateSnapshot,
    utc_now: datetime,
) -> tuple[bool, str | None, bool, str | None]:
    """Return ``(excluded_active, excluded_until_iso, hold_active, hold_until_iso)`` in UTC."""
    excluded_until = ensure_utc(snap.excluded_until) if snap.excluded_until is not None else None
    excluded_active = bool(snap.excluded) and (excluded_until is None or excluded_until > utc_now)
    excluded_iso = (
        excluded_until.isoformat() if (excluded_active and excluded_until is not None) else None
    )
    hold_until = ensure_utc(snap.manual_hold_until) if snap.manual_hold_until is not None else None
    hold_active = hold_until is not None and hold_until > utc_now
    hold_iso = hold_until.isoformat() if (hold_active and hold_until is not None) else None
    return excluded_active, excluded_iso, hold_active, hold_iso


def _serialize_device_row(
    hass: HomeAssistant,
    adapter: HardwareAdapter,
    *,
    scope: ActuatorScope,
    scope_label: str,
    cmd: ActuatorCommand | None,
    operating_mode: str,
    now_utc: datetime,
    lang: str,
    labels: Mapping[str, str],
    entity_reg: er.EntityRegistry | None = None,
    entry_id: str | None = None,
    lung_subentry_id: str | None = None,
    entity_map: Mapping[str, str] | None = None,
    relevant_limit_ids: frozenset[str] = frozenset(),
    capacity_by_role: Mapping[str, ActuatorCapacityState] | None = None,
) -> ActuatorOverviewDevice:
    utc_now = ensure_utc(now_utc)
    snap = adapter.read_snapshot(now_utc=utc_now)
    is_unavail = _is_adapter_unavailable(hass, adapter)
    mode_conflict = adapter.has_controller_mode_conflict()
    excluded_active, excluded_until_iso, hold_active, hold_until_iso = _resolve_override_state(
        snap, utc_now
    )

    control_state = _resolve_control_state(
        excluded=excluded_active,
        hold_active=hold_active,
        is_unavailable=is_unavail,
        mode_conflict=mode_conflict,
        operating_mode=operating_mode,
    )
    reason_key = opt_str(cmd.reason_key) if cmd is not None else None
    reason_label = _resolve_reason_label(
        lang=lang,
        mode_conflict=mode_conflict,
        is_unavailable=is_unavail,
        reason_key=reason_key,
        operating_mode=operating_mode,
    )
    display_role, display_role_label, display_icon = _resolve_display_role(
        hass, adapter, cmd=cmd, lang=lang
    )

    clean_actuator_id = opt_str(adapter.actuator_id) or adapter.actuator_id
    display_name = opt_str(adapter.display_name) or friendly_entity_name(hass, clean_actuator_id)
    base_capability = adapter.ui_capability_kind()
    actual_capability = (
        "binary"
        if _is_climate_dry_actual(hass, adapter, preset_mode=snap.preset_mode)
        else base_capability
    )
    actual_is_on = bool(snap.is_on)
    actual_label = _format_actual_state(
        hass,
        adapter,
        is_on=actual_is_on,
        level_pct=snap.level_pct,
        is_unavailable=is_unavail,
        lang=lang,
        labels=labels,
        capability=actual_capability,
    )
    target_label = _format_target_state(
        cmd,
        role=adapter.role,
        lang=lang,
        labels=labels,
        capability=base_capability,
    )
    target_hint = _format_target_hint(
        cmd,
        adapter_role=adapter.role,
        base_capability=base_capability,
        labels=labels,
    )

    extract_eid: str | None = None
    if (
        isinstance(adapter, RoomVentilationAdapter)
        and (clean_extract := opt_str(adapter.extract_entity_id)) is not None
    ):
        vent_info = _build_composite_ventilation_info(
            hass,
            adapter,
            extract_entity_id=clean_extract.lower(),
            cmd=cmd,
            is_unavailable=is_unavail,
            actual_label=actual_label,
            target_label=target_label,
            lang=lang,
            labels=labels,
        )
        display_name = vent_info.display_name
        extract_eid = vent_info.extract_entity_id
        actual_is_on = vent_info.actual_is_on
        actual_label = vent_info.actual_label
        target_label = vent_info.target_label

    # Avoid showing a "diverged" indicator when idle or already flagged unavailable.
    is_converged = True if (cmd is None or is_unavail) else bool(adapter.is_converged_with(cmd))
    blocked = is_unavail or excluded_active or hold_active
    limit_payload = _build_limit_payload(
        adapter=adapter,
        clean_actuator_id=clean_actuator_id,
        cmd=cmd,
        blocked=blocked,
        entity_reg=entity_reg,
        entry_id=entry_id,
        lung_subentry_id=lung_subentry_id,
        entity_map=entity_map,
        relevant_limit_ids=relevant_limit_ids,
    )
    capacity_state = _resolve_capacity_state(
        role=adapter.role,
        scope=scope,
        cmd=cmd,
        blocked=blocked,
        limit_payload=limit_payload,
        capacity_by_role=capacity_by_role,
    )

    row: ActuatorOverviewDevice = {
        "actuator_id": clean_actuator_id,
        "entity_id": strip_actuator_role_prefix(clean_actuator_id).lower(),
        "name": display_name,
        "scope": scope,
        "scope_label": scope_label,
        "role": display_role,
        "role_label": display_role_label,
        "icon": display_icon,
        "actual_is_on": actual_is_on,
        "actual_label": actual_label,
        "is_unavailable": is_unavail,
        "has_command": cmd is not None,
        "is_converged": is_converged,
        "target_turn_on": cmd.turn_on if cmd is not None else None,
        "target_label": target_label,
        "target_hint": target_hint,
        "priority": priority_code(cmd.priority) if cmd is not None else None,
        "reason_key": reason_key,
        "reason_label": reason_label,
        "control_state": control_state,
        "control_state_label": labels.get(f"ctrl_{control_state}", control_state),
        "excluded": excluded_active,
        "excluded_until": excluded_until_iso,
        "manual_hold_until": hold_until_iso,
        "power_w": _round_non_negative_float(snap.power_w, 1),
        "power_sensor_entity_id": opt_str(adapter.power_sensor_entity_id),
        "extract_entity_id": extract_eid,
        "capacity_state": capacity_state,
    }
    if (mode_eid := opt_str(getattr(adapter, "mode_entity_id", None))) is not None:
        row["mode_select_entity_id"] = mode_eid.lower()
    if (power_sw_eid := opt_str(getattr(adapter, "power_switch_entity_id", None))) is not None:
        norm_sw_eid = power_sw_eid.lower()
        row["power_switch_entity_id"] = norm_sw_eid
        sw_state = live_state(hass, norm_sw_eid)
        row["power_switch_is_on"] = sw_state.state == STATE_ON if sw_state is not None else None
    if limit_payload is not None:
        row["limit"] = limit_payload
    return row


def _collect_ranked_commands(
    commands: Iterable[ActuatorCommand],
    target: dict[str, ActuatorCommand] | None = None,
) -> dict[str, ActuatorCommand]:
    deduped = deduplicate_commands(commands, existing=target)
    if target is not None:
        target.clear()
        target.update((cmd.actuator_id, cmd) for cmd in deduped)
        return target
    return {cmd.actuator_id: cmd for cmd in deduped}


def _collect_overview_commands(
    data: GrowboxCoordinatorData | None,
) -> tuple[dict[str, ActuatorCommand], dict[str, ActuatorCommand]]:
    """Collect deduplicated tent and shared lung-room commands from the latest tick."""
    tent_cmds: dict[str, ActuatorCommand] = {}
    room_cmds: dict[str, ActuatorCommand] = {}
    if data is None:
        return tent_cmds, room_cmds
    # Prefer planned_commands so Advisor/Standby rows still display intended targets.
    _collect_ranked_commands(data.result.planned_commands or data.result.commands, tent_cmds)
    _collect_ranked_commands(
        (rt.result.command for rt in data.irrigation_zones.values()),
        tent_cmds,
    )
    if data.room_arbitration is not None:
        _collect_ranked_commands(data.room_arbitration.commands, room_cmds)
    return tent_cmds, room_cmds


def _collect_irrigation_zone_names(
    coord: KrautControlCoordinator,
    *,
    fallback_label: str,
) -> dict[str, str]:
    """Map normalized irrigation actuator physical entity IDs to localized zone labels."""
    irr_zone_names: dict[str, str] = {}
    for irr_sub in coord.irrigation_zone_subentries:
        act_id = opt_str(irr_sub.data.get(CONF_IRRIGATION_ACTUATOR))
        if act_id is None:
            continue
        zone_name = (
            opt_str(irr_sub.data.get(CONF_ZONE_NAME)) or opt_str(irr_sub.title) or fallback_label
        )
        irr_zone_names[strip_actuator_role_prefix(act_id).lower()] = zone_name
    return irr_zone_names


def _resolve_room_operating_mode(
    data: GrowboxCoordinatorData | None,
    operating_mode: str,
) -> str:
    """Resolve truthful operating mode for shared Lung-Room actuators."""
    # Shared lung-room actuators stay active if any linked tent is in autopilot;
    # only fall back to advisor/standby when arbitration reports all tents idle.
    if data is None or data.room_arbitration is None:
        return operating_mode
    if not data.room_arbitration.all_standby:
        return OperatingMode.AUTOPILOT.value
    if operating_mode == OperatingMode.ADVISOR.value:
        return OperatingMode.ADVISOR.value
    return OperatingMode.STANDBY.value


def _build_tent_device_rows(
    row_ctx: _OverviewRowContext,
    *,
    coord: KrautControlCoordinator,
    tent_cmds: Mapping[str, ActuatorCommand],
    operating_mode: str,
) -> list[ActuatorOverviewDevice]:
    """Serialize configured tent and irrigation-zone actuator rows."""
    irr_zone_names = _collect_irrigation_zone_names(
        coord, fallback_label=row_ctx.labels["scope_irrigation"]
    )
    rows: list[ActuatorOverviewDevice] = []
    for act_id, adapter in coord.adapters.items():
        phys_key = strip_actuator_role_prefix(act_id.strip()).lower()
        is_irrigation = adapter.role is ActuatorRole.IRRIGATION_VALVE or phys_key in irr_zone_names
        dev_scope: ActuatorScope = "irrigation" if is_irrigation else "tent"
        dev_scope_label = (
            irr_zone_names.get(phys_key, row_ctx.labels["scope_irrigation"])
            if is_irrigation
            else row_ctx.labels["scope_tent"]
        )
        rows.append(
            _serialize_device_row(
                row_ctx.hass,
                adapter,
                scope=dev_scope,
                scope_label=dev_scope_label,
                cmd=tent_cmds.get(act_id),
                operating_mode=operating_mode,
                now_utc=row_ctx.now_utc,
                lang=row_ctx.lang,
                labels=row_ctx.labels,
                entity_reg=row_ctx.entity_reg,
                entry_id=row_ctx.entry_id,
                lung_subentry_id=row_ctx.lung_subentry_id,
                entity_map=row_ctx.entity_map,
                relevant_limit_ids=row_ctx.relevant_limit_ids,
                capacity_by_role=row_ctx.capacity_by_role,
            )
        )
    return rows


def _build_room_device_rows(
    row_ctx: _OverviewRowContext,
    *,
    coord: KrautControlCoordinator,
    room_cmds: Mapping[str, ActuatorCommand],
    room_scope_label: str,
    room_operating_mode: str,
) -> list[ActuatorOverviewDevice]:
    """Serialize configured shared Lung-Room actuator rows."""
    return [
        _serialize_device_row(
            row_ctx.hass,
            adapter,
            scope="lung_room",
            scope_label=room_scope_label,
            cmd=room_cmds.get(act_id),
            operating_mode=room_operating_mode,
            now_utc=row_ctx.now_utc,
            lang=row_ctx.lang,
            labels=row_ctx.labels,
            entity_reg=row_ctx.entity_reg,
            entry_id=row_ctx.entry_id,
            lung_subentry_id=row_ctx.lung_subentry_id,
            entity_map=row_ctx.entity_map,
            relevant_limit_ids=row_ctx.relevant_limit_ids,
            capacity_by_role=row_ctx.capacity_by_role,
        )
        for act_id, adapter in coord.room_adapters.items()
    ]


def build_actuator_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    scope: str = "all",
    is_admin: bool = True,
) -> ActuatorOverviewPayload:
    """Build live regulated-device overview & exclusion state for ``kraut_control/actuator_overview``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass,
        language=opt_str(language),
        growbox=opt_str(growbox),
        entity_id=opt_str(entity_id),
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "devices": [],
        }

    card_labels = t_section(resolved_lang, "backend_widgets.actuators")
    raw_scope = opt_str(scope)
    clean_scope = raw_scope.lower() if raw_scope is not None else "all"
    if clean_scope not in _VALID_SCOPES:
        clean_scope = "all"

    entry = ctx.entry
    coord = ctx.coordinator
    now_utc = ensure_utc(dt_util.utcnow())
    data = coord.data
    operating_mode = coord.stored_state.operating_mode.value

    tent_cmds, room_cmds = _collect_overview_commands(data)
    lung_sub = coord.lung_room_subentry
    lung_subentry_id = opt_str(lung_sub.subentry_id) if lung_sub is not None else None
    relevant_limit_ids = (
        frozenset(
            cleaned
            for item in data.result.limited_actuators
            if item.relevant and (cleaned := opt_str(item.actuator_id)) is not None
        )
        if data is not None
        else frozenset()
    )
    capacity_by_role: dict[str, ActuatorCapacityState] = (
        dict(data.result.capacity_states) if data is not None else {}
    )
    row_ctx = _OverviewRowContext(
        hass=hass,
        now_utc=now_utc,
        lang=resolved_lang,
        labels=card_labels,
        entity_reg=ctx.entity_reg,
        entry_id=entry.entry_id,
        lung_subentry_id=lung_subentry_id,
        entity_map=ctx.entity_map,
        relevant_limit_ids=relevant_limit_ids,
        capacity_by_role=capacity_by_role,
    )

    devices: list[ActuatorOverviewDevice] = []
    if clean_scope in ("all", "tent"):
        devices.extend(
            _build_tent_device_rows(
                row_ctx,
                coord=coord,
                tent_cmds=tent_cmds,
                operating_mode=operating_mode,
            )
        )

    lung_room_name = (
        (opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or opt_str(lung_sub.title))
        if lung_sub is not None
        else None
    )
    lung_room_status_eid = (
        opt_str(ctx.entity_id("lung_room_status", subentry_id=lung_subentry_id))
        if lung_subentry_id is not None
        else None
    )
    if clean_scope in ("all", "lung_room"):
        devices.extend(
            _build_room_device_rows(
                row_ctx,
                coord=coord,
                room_cmds=room_cmds,
                room_scope_label=lung_room_name or card_labels["scope_lung_room"],
                room_operating_mode=_resolve_room_operating_mode(data, operating_mode),
            )
        )

    # Deduplicate by stripped entity_id so dual-role bindings match read_models.collect_override_summary.
    excluded_count = len(
        {
            strip_actuator_role_prefix(d["actuator_id"].strip()).lower()
            for d in devices
            if d["excluded"]
        }
    )
    manual_hold_count = len(
        {
            strip_actuator_role_prefix(d["actuator_id"].strip()).lower()
            for d in devices
            if d["control_state"] == "manual_hold"
        }
    )
    plaus_faults = getattr(data, "sensor_plausibility_faults", ()) if data is not None else ()
    room_scope_label = lung_room_name or card_labels["scope_lung_room"]
    if clean_scope in ("all", "tent"):
        sensors = _build_tent_sensor_rows(
            hass,
            entry_data=entry.data,
            entry_options=entry.options,
            now_utc=now_utc,
            lang=resolved_lang,
            labels=card_labels,
            plausibility_faults=plaus_faults,
        )
    elif clean_scope == "lung_room" and lung_sub is not None:
        sensors = _build_lung_room_sensor_rows(
            hass,
            subentry_data=lung_sub.data,
            entry_options=entry.options,
            room_scope_label=room_scope_label,
            now_utc=now_utc,
            lang=resolved_lang,
            labels=card_labels,
            plausibility_faults=plaus_faults,
        )
    else:
        sensors = []

    nav = ctx.nav_paths()
    payload: ActuatorOverviewPayload = {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "language": resolved_lang,
        "operating_mode": operating_mode,
        "status_entity_id": opt_str(ctx.entity_id("status")),
        "lung_room_status_entity_id": lung_room_status_eid,
        "devices_path": nav.devices_path,
        "settings_path": nav.settings_path if is_admin is True else None,
        "field_guide_path": nav.field_guide_path,
        "excluded_count": excluded_count,
        "manual_hold_count": manual_hold_count,
        "server_now_utc": now_utc.isoformat(),
        "devices": devices,
    }
    if sensors:
        payload["sensors"] = sensors
    return payload
