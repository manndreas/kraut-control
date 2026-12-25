"""Climate, lighting, airflow, actuator, and offset dashboard section builders."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.helpers import entity_registry as er

from ...bindings import has_role_binding
from ...const import CONF_BASE_PHASE, CONF_HUMIDITY_SENSORS, CONF_TEMP_SENSORS
from ...engine.models import ActuatorRole, ManualTargetMode, OperatingMode
from ...models import KrautControlConfigEntry
from .common import (
    _NUMERIC_INPUT_FEATURE,
    _build_camera_card,
    _build_status_tiles,
    _button_tile_if_present,
    _guarded_more_info_action,
    _heading_badges,
    _lookup_entity_entry,
    _lookup_entity_id,
    _pack_tile_pair,
    _pack_variable_tiles,
    _set_tile_columns,
    _tile_if_present,
)
from .guide_context import _entry_effective_targets


def _manual_axis_visibility(
    op_mode_eid: str,
    target_mode_eid: str | None,
    allowed_modes: tuple[ManualTargetMode, ...],
) -> list[dict[str, Any]]:
    """Build Lovelace visibility conditions for one manual target axis tile."""
    conds: list[dict[str, Any]] = [
        {"condition": "state", "entity": op_mode_eid, "state": OperatingMode.MANUAL.value}
    ]
    if target_mode_eid is not None:
        conds.append(
            {
                "condition": "or",
                "conditions": [
                    {"condition": "state", "entity": target_mode_eid, "state": mode.value}
                    for mode in allowed_modes
                ],
            }
        )
    return conds


def _build_manual_target_tiles(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    columns_mode: int | str = "full",
    columns_value: int | str = 6,
    include_night_drop: bool = False,
) -> list[dict[str, Any]]:
    """Build conditional manual-target tiles visible only while ``operating_mode == manual``."""
    op_mode_eid = _lookup_entity_id(entity_reg, entry.entry_id, "operating_mode")
    if op_mode_eid is None:
        return []
    target_mode_eid = _lookup_entity_id(entity_reg, entry.entry_id, "manual_target_mode")
    manual_vis = [
        {"condition": "state", "entity": op_mode_eid, "state": OperatingMode.MANUAL.value}
    ]
    temp_modes = (
        ManualTargetMode.TEMP_VPD,
        ManualTargetMode.TEMP_RH,
        ManualTargetMode.TEMP_ONLY,
    )
    vpd_modes = (ManualTargetMode.TEMP_VPD, ManualTargetMode.VPD_ONLY)
    rh_modes = (ManualTargetMode.TEMP_RH, ManualTargetMode.RH_ONLY)

    tiles: list[dict[str, Any]] = []
    tiles.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "manual_target_mode",
            color="deep-orange",
            columns=columns_mode,
            visibility=manual_vis,
        )
    )
    tiles.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "manual_target_temp",
            color="amber",
            columns=columns_value,
            features=_NUMERIC_INPUT_FEATURE,
            visibility=_manual_axis_visibility(op_mode_eid, target_mode_eid, temp_modes),
        )
    )
    tiles.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "manual_target_vpd",
            color="cyan",
            columns=columns_value,
            features=_NUMERIC_INPUT_FEATURE,
            visibility=_manual_axis_visibility(op_mode_eid, target_mode_eid, vpd_modes),
        )
    )
    tiles.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "manual_target_rh",
            color="blue",
            columns=columns_value,
            features=_NUMERIC_INPUT_FEATURE,
            visibility=_manual_axis_visibility(op_mode_eid, target_mode_eid, rh_modes),
        )
    )
    if include_night_drop:
        tiles.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "manual_night_temp_drop",
                color="indigo",
                columns=columns_value,
                features=_NUMERIC_INPUT_FEATURE,
                visibility=_manual_axis_visibility(op_mode_eid, target_mode_eid, temp_modes),
            )
        )
    return tiles


def _build_cockpit_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str = "en",
    show_name: bool = False,
    nav_card: dict[str, Any] | None = None,
    journal_path: str | None = None,
    devices_path: str | None = None,
    lung_room_path: str | None = None,
    field_guide_path: str | None = None,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    include_camera: bool = True,
    include_run_summary: bool = False,
) -> dict[str, Any]:
    """Build Section 1: Mobile-first Cockpit (Alerts, Status, Mode/Phase, Tending, Nav, Run)."""
    cockpit_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["cockpit"].format(name=name) if show_name else labels["cockpit_short"],
        "heading_style": "title",
        "icon": "mdi:sprout",
    }
    if day_badges := _heading_badges(
        entity_reg,
        entry.entry_id,
        ("phase_day",),
        names={"phase_day": labels["badge_day"]},
    ):
        cockpit_heading["badges"] = day_badges

    control_cards: list[dict[str, Any]] = [cockpit_heading]
    control_cards.extend(
        _build_status_tiles(
            entity_reg,
            entry,
            language=language,
            standalone=standalone,
            sidebar_enabled=sidebar_enabled,
            journal_path=journal_path,
            devices_path=devices_path,
            lung_room_path=lung_room_path,
            field_guide_path=field_guide_path,
            show_telemetry=True,
        )
    )
    mode_confirm = labels["confirm_change_operating_mode"].format(name=name)
    phase_confirm = labels["confirm_change_growth_phase"].format(name=name)
    control_cards.extend(
        _pack_tile_pair(
            [
                *_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "operating_mode",
                    color="teal",
                    tap_action=_guarded_more_info_action(mode_confirm),
                    icon_tap_action=_guarded_more_info_action(mode_confirm),
                ),
                *_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "growth_phase",
                    color="green",
                    tap_action=_guarded_more_info_action(phase_confirm),
                    icon_tap_action=_guarded_more_info_action(phase_confirm),
                ),
            ]
        )
    )
    control_cards.extend(_build_manual_target_tiles(entity_reg, entry))
    tending_tiles: list[dict[str, Any]] = []
    coord = entry.runtime_data.coordinator
    if coord.adapters or coord.room_adapters:
        tending_tiles.extend(
            _button_tile_if_present(
                entity_reg,
                entry.entry_id,
                "maintenance_pause",
                color="amber",
                label_override=labels["tile_pause"],
            )
        )
    tending_tiles.extend(
        _button_tile_if_present(
            entity_reg,
            entry.entry_id,
            "inspection_light",
            color="amber",
            label_override=labels["tile_inspect"],
        )
    )
    control_cards.extend(_pack_tile_pair(tending_tiles))
    if nav_card is not None:
        control_cards.append(nav_card)
    if include_run_summary:
        run_heading: dict[str, Any] = {
            "type": "heading",
            "heading": labels["run_cockpit"],
            "heading_style": "title",
            "icon": "mdi:chart-box-outline",
        }
        if journal_path is not None:
            run_heading["tap_action"] = {
                "action": "navigate",
                "navigation_path": journal_path,
            }
        run_card: dict[str, Any] = {
            "type": "custom:kraut-control-run-card",
            "growbox": name,
            "language": language,
            "show_header": False,
            "compact": True,
            "grid_options": {"columns": "full", "rows": "auto"},
        }
        if journal_path is not None:
            run_card["navigation_path"] = journal_path
        control_cards.extend([run_heading, run_card])
    if (
        include_camera
        and (
            cam_card := _build_camera_card(
                entry,
                name=name,
                language=language,
                journal_path=journal_path,
            )
        )
        is not None
    ):
        control_cards.append(cam_card)
    return {"type": "grid", "cards": control_cards}


def _build_camera_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    journal_path: str | None = None,
) -> dict[str, Any] | None:
    """Build Tent Camera section with HA heading card and compact card chrome."""
    if (
        cam_card := _build_camera_card(
            entry,
            name=name,
            language=language,
            journal_path=journal_path,
            show_header=False,
        )
    ) is None:
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["camera"],
                "heading_style": "title",
                "icon": "mdi:camera-outline",
            },
            cam_card,
        ],
    }


def _build_canopy_physics_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build Section 2: Canopy Physics, Target-Annotated Leaf VPD & Climate History Chart."""
    has_chart_sensor = any(
        _lookup_entity_entry(entity_reg, entry.entry_id, key) is not None
        for key in ("leaf_vpd", "canopy_temperature", "canopy_humidity")
    )
    if not has_chart_sensor:
        return None
    eff_targets = _entry_effective_targets(entry)
    canopy_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["canopy"],
        "heading_style": "title",
        "icon": "mdi:leaf-circle-outline",
    }
    # Show leaf dew-point spread (ΔT) in mold-risk phases (incl. custom recipes) or within 1.0 °C.
    if (
        dp_spread_eid := _lookup_entity_id(entity_reg, entry.entry_id, "dew_point_spread")
    ) is not None:
        warn_threshold = round(eff_targets.min_dew_point_spread_c + 1.0, 1)
        dp_conditions: list[dict[str, Any]] = [
            {
                "condition": "numeric_state",
                "entity": dp_spread_eid,
                "below": warn_threshold,
            }
        ]
        if (phase_eid := _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase")) is not None:
            risk_phases = ("stretch", "early_flower", "late_flower", "drying")
            for risk_phase in risk_phases:
                dp_conditions.append(
                    {"condition": "state", "entity": phase_eid, "state": risk_phase}
                )
            for sub_id, sub in entry.runtime_data.coordinator.custom_recipe_subentries.items():
                if str(sub.data.get(CONF_BASE_PHASE, "")).strip() in risk_phases:
                    dp_conditions.append(
                        {"condition": "state", "entity": phase_eid, "state": f"recipe:{sub_id}"}
                    )
        canopy_heading["badges"] = [
            {
                "type": "entity",
                "entity": dp_spread_eid,
                "name": labels["badge_dew_spread"],
                "state_content": ["name", "state"],
                "visibility": [{"condition": "or", "conditions": dp_conditions}],
            }
        ]
    canopy_cards: list[dict[str, Any]] = [
        canopy_heading,
        {
            "type": "custom:kraut-control-climate-chart-card",
            "growbox": name,
            "language": language,
            "show_header": False,
            "suppress_mold_alert_banner": True,
            "grid_options": {"columns": "full", "rows": "auto"},
        },
    ]

    return {"type": "grid", "cards": canopy_cards}


def _build_lighting_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build capability-gated Lighting section (24h cycle bar & DLI; config lives in Settings)."""
    light_cards: list[dict[str, Any]] = []
    if has_role_binding(entry.data, ActuatorRole.GROW_LIGHT):
        light_cards.append(
            {
                "type": "custom:kraut-control-light-cycle-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "suppress_redundant_alerts": True,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
        )
    dli_badges = _heading_badges(
        entity_reg,
        entry.entry_id,
        ("daily_light_integral",),
        names={"daily_light_integral": labels["badge_dli"]},
    )
    if not light_cards:
        # On lightless tents with a PPFD/Lux probe, surface DLI as a tile instead of an empty heading.
        light_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "daily_light_integral",
                color="amber",
                columns="full",
            )
        )
        dli_badges = []
    if not light_cards:
        return None
    light_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["lighting"],
        "heading_style": "title",
        "icon": "mdi:white-balance-sunny",
    }
    if dli_badges:
        light_heading["badges"] = dli_badges
    return {"type": "grid", "cards": [light_heading, *light_cards]}


def _build_light_cycle_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build a standalone 24-hour Light Cycle section for custom user dashboards."""
    if not has_role_binding(entry.data, ActuatorRole.GROW_LIGHT):
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["light_cycle"],
                "heading_style": "title",
                "icon": "mdi:sun-clock-outline",
            },
            {
                "type": "custom:kraut-control-light-cycle-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


def _has_tent_climate_sensors(entry: KrautControlConfigEntry) -> bool:
    for key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        raw = entry.data.get(key)
        if isinstance(raw, str) and raw.strip():
            return True
        if isinstance(raw, (list, tuple)) and any(isinstance(v, str) and v.strip() for v in raw):
            return True
    return False


def _build_actuators_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    scope: str | None = None,
    column_span: int | None = None,
    field_guide_path: str | None = None,
) -> dict[str, Any] | None:
    """Build Live Regulated Devices & Climate Sensors section when devices or probes exist."""
    coord = entry.runtime_data.coordinator
    # Keep tent-scoped Devices & Control populated on monitor-only tents via Climate Sensors.
    has_devices = (
        bool(coord.adapters) or _has_tent_climate_sensors(entry)
        if scope == "tent"
        else bool(coord.room_adapters)
        if scope == "lung_room"
        else bool(coord.adapters or coord.room_adapters or _has_tent_climate_sensors(entry))
    )
    if not has_devices:
        return None
    card: dict[str, Any] = {
        "type": "custom:kraut-control-actuators-card",
        "growbox": name,
        "language": language,
        "show_header": False,
        "field_guide_path": field_guide_path,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if scope is not None:
        card["scope"] = scope
    section: dict[str, Any] = {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["actuators"],
                "heading_style": "title",
                "icon": "mdi:devices",
            },
            card,
        ],
    }
    if column_span is not None:
        section["column_span"] = column_span
    return section


def _build_airflow_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
) -> dict[str, Any] | None:
    """Build compact Autopilot Airflow tuning section cleanly grouped by function."""
    exhaust_pair: list[dict[str, Any]] = []
    for tune_key, tune_label in (
        ("min_exhaust_speed", "tile_min_exhaust"),
        ("max_exhaust_speed", "tile_max_exhaust"),
    ):
        exhaust_pair.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                tune_key,
                color="cyan",
                features=_NUMERIC_INPUT_FEATURE,
                label_override=labels[tune_label],
            )
        )
    circ_pair: list[dict[str, Any]] = []
    for tune_key, tune_label in (
        ("min_circulation_speed", "tile_min_circ"),
        ("max_circulation_speed", "tile_max_circ"),
    ):
        circ_pair.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                tune_key,
                color="teal",
                features=_NUMERIC_INPUT_FEATURE,
                label_override=labels[tune_label],
            )
        )
    breeze_tiles = _tile_if_present(
        entity_reg,
        entry.entry_id,
        "circulation_breeze_variation",
        color="teal",
        columns="full",
    )
    quiet_tiles = _tile_if_present(
        entity_reg,
        entry.entry_id,
        "quiet_hours_enabled",
        color="indigo",
        columns="full",
    )

    hw_cards: list[dict[str, Any]] = []
    has_circ = bool(circ_pair or breeze_tiles)
    both_groups = bool(exhaust_pair and has_circ)
    if exhaust_pair:
        if both_groups:
            hw_cards.append(
                {
                    "type": "heading",
                    "heading": labels["subgroup_exhaust"],
                    "heading_style": "subtitle",
                }
            )
        hw_cards.extend(_pack_tile_pair(exhaust_pair))
    if has_circ:
        if both_groups:
            hw_cards.append(
                {
                    "type": "heading",
                    "heading": labels["subgroup_circulation"],
                    "heading_style": "subtitle",
                }
            )
        hw_cards.extend(_pack_tile_pair(circ_pair))
        hw_cards.extend(breeze_tiles)
    hw_cards.extend(quiet_tiles)

    if not hw_cards:
        return None
    hw_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["airflow"],
        "heading_style": "title",
        "icon": "mdi:fan",
    }
    return {"type": "grid", "cards": [hw_heading, *hw_cards]}


def _build_fine_offsets_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
    column_span: int = 1,
) -> dict[str, Any] | None:
    """Build opt-in Fine Offsets section for custom dashboards."""
    cards: list[dict[str, Any]] = []
    cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "growbox_climate",
            color="teal",
            columns=12 if column_span > 1 else "full",
            features=[{"type": "target-temperature"}],
            label_override=labels["tile_temp_offset_climate"],
        )
    )
    op_mode_eid = _lookup_entity_id(entity_reg, entry.entry_id, "operating_mode")
    non_manual_vis = (
        [{"condition": "state", "entity": op_mode_eid, "state_not": OperatingMode.MANUAL.value}]
        if op_mode_eid is not None
        else None
    )
    offset_tiles: list[dict[str, Any]] = []
    for off_key in ("day_temp_offset", "night_temp_offset", "vpd_offset"):
        offset_tiles.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                off_key,
                features=_NUMERIC_INPUT_FEATURE,
                visibility=non_manual_vis,
            )
        )
    if column_span > 1:
        # In a 2-column-span (24-unit) section, distribute non-manual tiles evenly with zero
        # half-empty trailing rows across every enabled/disabled subset (1..4 tiles).
        cards.extend(offset_tiles)
        tile_cols: int | str = "full" if len(cards) == 1 else (8 if len(cards) == 3 else 12)
        for tile in cards:
            _set_tile_columns(tile, tile_cols)
    else:
        cards.extend(_pack_variable_tiles(offset_tiles))
    # Always append conditional manual target tiles so custom section-strategy dashboards switch
    # live between Autopilot and Manual via HA visibility without requiring a browser reload.
    cards.extend(
        _build_manual_target_tiles(
            entity_reg,
            entry,
            columns_mode=12 if column_span > 1 else "full",
            columns_value=12 if column_span > 1 else 6,
            include_night_drop=True,
        )
    )
    if not cards:
        return None
    section: dict[str, Any] = {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["fine_offsets"],
                "heading_style": "title",
                "icon": "mdi:tune-variant",
            },
            *cards,
        ],
    }
    if column_span > 1:
        section["column_span"] = column_span
    return section
