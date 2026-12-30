"""Live cockpit telemetry payload builder for ``kraut_control/status_telemetry``."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...advisors.capabilities import compute_live_growbox_power_watts
from ...bindings import get_role_control, has_role_binding
from ...coercion import opt_str, strict_finite_float
from ...const import (
    CONF_CO2_SENSOR,
    CONF_POWER_SENSOR,
    CONF_ROOM_NAME,
    CONF_TENT_DOOR_SENSOR,
)
from ...coordinator.formatting import format_advisor_recommendation
from ...coordinator.read_models import compute_carbon_filter_wear, resolve_stability_summary
from ...engine import (
    ActuatorCommand,
    ActuatorRole,
    ZoneKind,
    evaluate_ventilation_feasibility,
    is_time_in_window,
)
from ...entity_state import is_present_but_unavailable, live_state
from ...i18n import format_int, t_or, t_section
from ...identifiers import strip_actuator_role_prefix
from ...telemetry import read_binary, read_numeric
from ..schemas import (
    ActuatorCapacityState,
    RunLimitingFactor,
    StatusActuatorChip,
    StatusCarbonFilterAlert,
    StatusDevicesNavSummary,
    StatusLungRoomContext,
    StatusTelemetryPayload,
)
from .actuators import _collect_ranked_commands, _serialize_device_row
from .alerts import build_active_growbox_alerts, build_fire_shutdown_banner
from .common import VALID_LIMITING_FACTORS, WidgetContext, WidgetNavPaths, resolve_widget_context
from .nav import _collect_actuator_summary
from .overview import build_heat_wave_advisory_payload

if TYPE_CHECKING:
    from ...adapters import HardwareAdapter
    from ...engine import PersistentCounters

__all__ = ["build_status_telemetry_response"]

_CLIMATE_ACTUATOR_ROLE_ORDER: Final[Mapping[ActuatorRole, int]] = MappingProxyType(
    {
        ActuatorRole.EXHAUST_FAN: 0,
        ActuatorRole.CIRCULATION_FAN: 1,
        ActuatorRole.HUMIDIFIER: 2,
        ActuatorRole.DEHUMIDIFIER: 3,
        ActuatorRole.HEATER: 4,
        ActuatorRole.COOLER: 5,
    }
)

_HVAC_MODE_TO_ROLE: Final[Mapping[str, ActuatorRole]] = MappingProxyType(
    {
        "heat": ActuatorRole.HEATER,
        "cool": ActuatorRole.COOLER,
    }
)


def _round_finite(value: object, ndigits: int) -> float | None:
    """Round a finite number to ``ndigits`` decimals (no ``-0.0``), else ``None``."""
    parsed = strict_finite_float(value)
    return round(parsed, ndigits) + 0.0 if parsed is not None else None


def _round_non_negative_float(value: object, ndigits: int) -> float | None:
    """Round a finite non-negative number to ``ndigits`` decimals (no ``-0.0``), else ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None or parsed < 0.0:
        return None
    return round(parsed, ndigits) + 0.0


def _round_non_negative_int(value: object) -> int | None:
    """Round a finite non-negative number to ``int``, else ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None or parsed < 0.0:
        return None
    return round(parsed)


def _select_dual_role_adapter(
    hass: HomeAssistant,
    phys_eid: str,
    group: Sequence[tuple[int, str, HardwareAdapter]],
    tent_cmds: Mapping[str, ActuatorCommand],
) -> tuple[int, str, HardwareAdapter, bool]:
    """Resolve one representative adapter for a dual-role physical ``climate.*`` entity."""
    active_item = next(
        (item for item in group if (cmd := tent_cmds.get(item[1])) is not None and cmd.turn_on),
        None,
    )
    if active_item is not None:
        return (*active_item, False)

    live_st = live_state(hass, phys_eid)
    live_role = _HVAC_MODE_TO_ROLE.get(live_st.state) if live_st is not None else None
    if live_role is not None:
        live_item = next((item for item in group if item[2].role is live_role), None)
        if live_item is not None:
            return (*live_item, False)

    return (*group[0], True)


def _build_climate_actuator_chips(
    ctx: WidgetContext,
    *,
    now_utc: datetime,
) -> list[StatusActuatorChip]:
    """Serialize configured tent climate/airflow actuators in deterministic display order."""
    coord = ctx.coordinator
    data = coord.data
    card_labels = t_section(ctx.language, "backend_widgets.actuators")
    operating_mode = coord.stored_state.operating_mode.value

    tent_cmds: dict[str, ActuatorCommand] = {}
    if data is not None:
        _collect_ranked_commands(data.result.planned_commands or data.result.commands, tent_cmds)

    lung_sub = coord.lung_room_subentry
    lung_subentry_id = lung_sub.subentry_id if lung_sub is not None else None
    relevant_limit_ids = (
        frozenset(item.actuator_id for item in data.result.limited_actuators if item.relevant)
        if data is not None
        else frozenset()
    )
    capacity_by_role: dict[str, ActuatorCapacityState] = (
        dict(data.result.capacity_states) if data is not None else {}
    )

    candidates_by_phys: dict[str, list[tuple[int, str, HardwareAdapter]]] = {}
    for act_id, adapter in coord.adapters.items():
        role_rank = _CLIMATE_ACTUATOR_ROLE_ORDER.get(adapter.role)
        if role_rank is None:
            continue
        # Match exclusions/faults by grouping physical entities case-insensitively.
        phys_eid = strip_actuator_role_prefix(act_id.strip()).lower()
        candidates_by_phys.setdefault(phys_eid, []).append((role_rank, act_id, adapter))

    ranked_chips: list[tuple[int, str, str, StatusActuatorChip]] = []
    for phys_eid, group in candidates_by_phys.items():
        group.sort(key=lambda item: (item[0], item[1]))
        if len(group) > 1:
            role_rank, act_id, adapter, neutral_climate = _select_dual_role_adapter(
                ctx.hass, phys_eid, group, tent_cmds
            )
        else:
            role_rank, act_id, adapter = group[0]
            neutral_climate = False

        row = _serialize_device_row(
            ctx.hass,
            adapter,
            scope="tent",
            scope_label=card_labels["scope_tent"],
            cmd=tent_cmds.get(act_id),
            operating_mode=operating_mode,
            now_utc=now_utc,
            lang=ctx.language,
            labels=card_labels,
            entity_reg=ctx.entity_reg,
            entry_id=ctx.entry.entry_id,
            lung_subentry_id=lung_subentry_id,
            entity_map=ctx.entity_map,
            relevant_limit_ids=relevant_limit_ids,
            capacity_by_role=capacity_by_role,
        )
        cap_state = row.get("capacity_state", "ok")
        limit_info = row.get("limit")
        role_val = "room_climate" if neutral_climate else row["role"]
        role_label = (
            t_or(ctx.language, "logbook.roles.room_climate", "Room climate")
            if neutral_climate
            else row["role_label"]
        )
        icon = "mdi:thermostat" if neutral_climate else row["icon"]
        chip_entity_id = opt_str(row.get("entity_id")) or strip_actuator_role_prefix(
            row["actuator_id"].strip()
        )
        chip: StatusActuatorChip = {
            "actuator_id": row["actuator_id"],
            "entity_id": chip_entity_id,
            "role": role_val,
            "role_label": role_label,
            "name": row["name"],
            "icon": icon,
            "actual_is_on": row["actual_is_on"],
            "actual_label": row["actual_label"],
            "control_state": row["control_state"],
            "is_unavailable": row["is_unavailable"],
            "is_limited": cap_state == "user_limited",
            "safety_purge_capped": bool(
                limit_info is not None and limit_info.get("safety_purge_capped")
            ),
            "at_capacity": cap_state == "at_capacity",
            "reason_label": row["reason_label"],
        }
        ranked_chips.append((role_rank, row["name"].lower(), row["actuator_id"].lower(), chip))

    ranked_chips.sort(key=lambda item: (item[0], item[1], item[2]))
    return [item[3] for item in ranked_chips]


def _build_lung_room_context(
    ctx: WidgetContext,
    *,
    nav: WidgetNavPaths,
) -> StatusLungRoomContext | None:
    """Serialize compact linked Lung-Room climate and intake feasibility context."""
    coord = ctx.coordinator
    lung_sub = coord.lung_room_subentry
    if lung_sub is None:
        return None

    data = coord.data
    lung_env = data.snapshot.lung_room if data is not None else None
    grow_env = data.snapshot.growbox if data is not None else None
    lung_temp = strict_finite_float(lung_env.temperature_c) if lung_env is not None else None
    lung_rh = strict_finite_float(lung_env.relative_humidity_pct) if lung_env is not None else None
    grow_temp = strict_finite_float(grow_env.temperature_c) if grow_env is not None else None
    grow_rh = strict_finite_float(grow_env.relative_humidity_pct) if grow_env is not None else None

    grow_m = data.result.growbox_metrics if data is not None else None
    lung_m = data.result.lung_room_metrics if data is not None else None
    grow_ah = strict_finite_float(grow_m.absolute_humidity_g_m3) if grow_m is not None else None
    lung_ah = strict_finite_float(lung_m.absolute_humidity_g_m3) if lung_m is not None else None
    moisture_delta = (
        _round_finite(grow_ah - lung_ah, 1)
        if (grow_ah is not None and lung_ah is not None)
        else None
    )

    feas = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=lung_temp,
            source_rh_pct=lung_rh,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=grow_temp,
            target_rh_pct=grow_rh,
        )
        if grow_temp is not None and lung_temp is not None
        else None
    )
    room_name = opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or opt_str(lung_sub.title) or ""
    return {
        "room_name": room_name,
        "temp_c": _round_finite(lung_temp, 1),
        "rh_pct": _round_finite(lung_rh, 1),
        "moisture_delta_g_m3": moisture_delta,
        "cooling_feasible": (
            feas.can_cool_target if (feas is not None and feas.temp_axis_known) else None
        ),
        "drying_feasible": (
            feas.can_dehumidify_target if (feas is not None and feas.humidity_axis_known) else None
        ),
        "status_entity_id": opt_str(
            ctx.entity_id("lung_room_status", subentry_id=lung_sub.subentry_id)
        ),
        "navigation_path": nav.lung_rooms_path,
    }


def _build_carbon_filter_alert(
    ctx: WidgetContext,
    *,
    counters: PersistentCounters,
    journal_path: str | None,
) -> StatusCarbonFilterAlert | None:
    """Build active carbon-filter replacement alert when wear reaches ``replace``."""
    wear = compute_carbon_filter_wear(ctx.entry, counters)
    if wear is None or wear.status != "replace":
        return None
    overview_labels = t_section(ctx.language, "backend_widgets.overview")
    return {
        "wear_hours": wear.wear_hours,
        "max_hours": wear.max_hours,
        "wear_pct": wear.wear_pct,
        "status": wear.status,
        "severity": wear.alert_severity,
        "detail": overview_labels["alert_detail_carbon_filter_replace"].format(
            used=format_int(wear.wear_hours, ctx.language),
            max=format_int(wear.max_hours, ctx.language),
            pct=wear.display_pct,
        ),
        "entity_id": opt_str(ctx.entity_id("carbon_filter_wear_hours")),
        "navigation_path": journal_path,
    }


def build_status_telemetry_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    is_admin: bool = True,
) -> StatusTelemetryPayload:
    """Build live cockpit stability, environment, and climate-actuator telemetry."""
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
    data = coord.data
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    counters = data.result.counters if data is not None else coord.stored_state.counters
    nav = ctx.nav_paths()

    temp_unavail = is_present_but_unavailable(hass, ctx.entity_id("canopy_temperature"))
    rh_unavail = is_present_but_unavailable(hass, ctx.entity_id("canopy_humidity"))
    stability = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
        climate_sensors_unavailable=temp_unavail and rh_unavail,
    )
    raw_limiting = stability.limiting_factor or "optimal"
    limiting_factor: RunLimitingFactor = VALID_LIMITING_FACTORS.get(raw_limiting, "optimal")

    has_fan = has_role_binding(entry.data, ActuatorRole.EXHAUST_FAN) or has_role_binding(
        entry.data, ActuatorRole.CIRCULATION_FAN
    )
    quiet_hours_active = False
    if has_fan:
        cfg = coord.build_controller_config()
        quiet_hours_active = bool(
            cfg.quiet_hours_enabled
            and is_time_in_window(local_dt.time(), cfg.quiet_hours_start, cfg.quiet_hours_end)
        )

    actuators_summary = _collect_actuator_summary(hass, coord.adapters.values(), now_utc=now_utc)
    devices_nav: StatusDevicesNavSummary = {
        "path": nav.devices_path,
        "active_count": actuators_summary.active,
        "paused_count": actuators_summary.paused,
        "total_count": actuators_summary.total,
        "fault_count": actuators_summary.fault,
    }
    advisor_rec = (
        format_advisor_recommendation(
            getattr(data.result, "advisor_recommendation", None), lang=resolved_lang
        )
        if data is not None
        else None
    )
    if data is not None:
        startup_grace_active = bool(getattr(data, "in_startup_grace", False))
    else:
        grace_tracker = getattr(coord, "startup_grace", None)
        startup_grace_active = (
            bool(grace_tracker.in_grace_period()) if grace_tracker is not None else False
        )

    payload: StatusTelemetryPayload = {
        "found": True,
        "language": resolved_lang,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "devices_path": nav.devices_path,
        "journal_path": nav.journal_path,
        "settings_path": nav.settings_path if is_admin is True else None,
        "stability_current_pct": stability.current_pct,
        "stability_run_avg_pct": stability.run_avg_pct,
        "stability_level": stability.level,
        "limiting_factor": limiting_factor,
        "stability_entity_id": opt_str(ctx.entity_id("stability_score")),
        "quiet_hours_active": quiet_hours_active,
        "quiet_hours_entity_id": opt_str(ctx.entity_id("quiet_hours_enabled")) if has_fan else None,
        "advisor_recommendation": advisor_rec,
        "startup_grace_active": startup_grace_active,
        "devices_nav": devices_nav,
        "alerts": build_active_growbox_alerts(
            ctx,
            data=data,
            tent_nav_path=None,
            devices_path=nav.devices_path,
            journal_path=nav.journal_path,
            lung_room_path=nav.lung_rooms_path,
            light_entity_id=get_role_control(entry.data, ActuatorRole.GROW_LIGHT),
        ),
        "actuators": _build_climate_actuator_chips(ctx, now_utc=now_utc),
    }

    if (fire_banner := build_fire_shutdown_banner(ctx, is_admin=is_admin)) is not None:
        payload["fire_shutdown"] = fire_banner

    if (
        akf_alert := _build_carbon_filter_alert(
            ctx, counters=counters, journal_path=nav.journal_path
        )
    ) is not None:
        payload["carbon_filter_replace"] = akf_alert

    if (
        data is not None
        and (advisory := getattr(data.result, "heat_wave_advisory", None)) is not None
    ):
        payload["heat_wave_advisory"] = build_heat_wave_advisory_payload(
            advisory, lang=resolved_lang
        )

    if (co2_sensor_eid := opt_str(entry.options.get(CONF_CO2_SENSOR))) is not None:
        raw_co2 = (
            data.snapshot.growbox.co2_ppm
            if data is not None
            else read_numeric(hass, co2_sensor_eid, now_utc=now_utc)
        )
        # Reject negative/non-finite readings (including cold-boot read_numeric) to match engine/fusion.py.
        co2_ppm = _round_non_negative_int(raw_co2)
        payload["co2_ppm"] = co2_ppm
        payload["co2_unavailable"] = co2_ppm is None
        payload["co2_entity_id"] = opt_str(ctx.entity_id("canopy_co2")) or co2_sensor_eid

    live_power = compute_live_growbox_power_watts(
        hass,
        coord=coord,
        power_sensor_eid=opt_str(entry.options.get(CONF_POWER_SENSOR)),
        data=data,
    )
    if live_power.configured_sensor_ids:
        live_power_w = (
            None if live_power.is_unavailable else _round_non_negative_float(live_power.total_w, 0)
        )
        payload["live_power_w"] = live_power_w
        payload["live_power_unavailable"] = live_power_w is None
        payload["live_power_entity_id"] = opt_str(live_power.clickable_entity_id)

    if (door_eid := opt_str(entry.options.get(CONF_TENT_DOOR_SENSOR))) is not None:
        payload["door_open"] = (
            bool(data.snapshot.growbox.contact_open)
            if data is not None
            else read_binary(hass, door_eid)
        )
        payload["door_entity_id"] = door_eid

    if (lung_room := _build_lung_room_context(ctx, nav=nav)) is not None:
        payload["lung_room"] = lung_room

    return payload
