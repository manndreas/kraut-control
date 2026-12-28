"""Climate, lighting, airflow, actuator, and offset dashboard section builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.helpers import entity_registry as er

from ...bindings import has_role_binding
from ...coercion import is_finite_number, is_strict_int, opt_str
from ...const import CONF_BASE_PHASE, CONF_HUMIDITY_SENSORS, CONF_TEMP_SENSORS
from ...engine.models import ActuatorRole, GrowthPhase, ManualTargetMode, OperatingMode
from ...i18n import normalize_language
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from .common import (
    _NUMERIC_INPUT_FEATURE,
    _build_camera_card,
    _build_status_tiles,
    _button_tile_if_present,
    _clone_mapping,
    _guarded_more_info_action,
    _heading_badges,
    _lookup_entity_entry,
    _lookup_entity_id,
    _pack_tile_pair,
    _pack_variable_tiles,
    _set_tile_columns,
    _tile_if_present,
)

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

_MANUAL_TEMP_MODES: Final[tuple[ManualTargetMode, ...]] = (
    ManualTargetMode.TEMP_VPD,
    ManualTargetMode.TEMP_RH,
    ManualTargetMode.TEMP_ONLY,
)
_MANUAL_VPD_MODES: Final[tuple[ManualTargetMode, ...]] = (
    ManualTargetMode.TEMP_VPD,
    ManualTargetMode.VPD_ONLY,
)
_MANUAL_RH_MODES: Final[tuple[ManualTargetMode, ...]] = (
    ManualTargetMode.TEMP_RH,
    ManualTargetMode.RH_ONLY,
)
_MANUAL_AXIS_SPECS: Final[tuple[tuple[str, str, tuple[ManualTargetMode, ...], bool], ...]] = (
    ("manual_target_temp", "amber", _MANUAL_TEMP_MODES, False),
    ("manual_target_vpd", "cyan", _MANUAL_VPD_MODES, False),
    ("manual_target_rh", "blue", _MANUAL_RH_MODES, False),
    ("manual_night_temp_drop", "indigo", _MANUAL_TEMP_MODES, True),
)
_CANOPY_CHART_KEYS: Final[tuple[str, ...]] = (
    "leaf_vpd",
    "canopy_temperature",
    "canopy_humidity",
)
_MOLD_RISK_PHASES: Final[tuple[str, ...]] = (
    GrowthPhase.STRETCH.value,
    GrowthPhase.EARLY_FLOWER.value,
    GrowthPhase.LATE_FLOWER.value,
    GrowthPhase.DRYING.value,
)
_VALID_ACTUATOR_SCOPES: Final[frozenset[str]] = frozenset({"all", "tent", "lung_room"})
_EXHAUST_SPEED_SPECS: Final[tuple[tuple[str, str], ...]] = (
    ("min_exhaust_speed", "tile_min_exhaust"),
    ("max_exhaust_speed", "tile_max_exhaust"),
)
_CIRC_SPEED_SPECS: Final[tuple[tuple[str, str], ...]] = (
    ("min_circulation_speed", "tile_min_circ"),
    ("max_circulation_speed", "tile_max_circ"),
)
_FINE_OFFSET_KEYS: Final[tuple[str, ...]] = (
    "day_temp_offset",
    "night_temp_offset",
    "vpd_offset",
)
_TARGET_TEMP_FEATURE: Final[tuple[Mapping[str, str], ...]] = (
    MappingProxyType({"type": "target-temperature"}),
)


def _active_coordinator(entry: KrautControlConfigEntry) -> KrautControlCoordinator | None:
    """Return the active coordinator for ``entry``, or ``None`` if unloaded or unloading."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime_data: object = getattr(entry, "runtime_data", None)
    # HA leaves entry.state as LOADED during async_unload_entry teardown.
    if (
        not isinstance(runtime_data, KrautControlRuntimeData)
        or runtime_data.coordinator.is_unloading is True
    ):
        return None
    return runtime_data.coordinator


def _growbox_name(entry: KrautControlConfigEntry, name: str) -> str:
    """Return stripped ``name`` or fall back to the growbox entry's display name."""
    return opt_str(name) or entry_display_name(entry)


def _heading_card(
    heading: str,
    icon: str | None = None,
    *,
    heading_style: str = "title",
    tap_action: Mapping[str, object] | None = None,
    badges: Sequence[Mapping[str, object]] | None = None,
) -> dict[str, object]:
    """Build a fresh Lovelace heading card without shared nested dicts."""
    card: dict[str, object] = {
        "type": "heading",
        "heading": heading,
        "heading_style": heading_style,
    }
    if icon is not None:
        card["icon"] = icon
    if tap_action is not None:
        card["tap_action"] = _clone_mapping(tap_action)
    if badges:
        card["badges"] = [_clone_mapping(badge) for badge in badges]
    return card


def _full_width_custom_card(
    card_type: str,
    *,
    growbox: str,
    language: str,
) -> dict[str, object]:
    """Build a fresh full-width, headerless custom KrautControl Lovelace card config."""
    # Allocate a fresh grid_options dict per card so YAML export never emits anchors/aliases.
    return {
        "type": card_type,
        "growbox": growbox,
        "language": normalize_language(language),
        "show_header": False,
        "grid_options": {"columns": "full", "rows": "auto"},
    }


def _grid_section(
    cards: Sequence[Mapping[str, object]],
    *,
    column_span: int | None = None,
) -> dict[str, Any]:
    """Build a Lovelace ``grid`` section with optional positive integer ``column_span``."""
    section: dict[str, Any] = {
        "type": "grid",
        "cards": list(cards),
    }
    if is_strict_int(column_span) and column_span > 0:
        section["column_span"] = column_span
    return section


def _manual_axis_visibility(
    op_mode_eid: str,
    target_mode_eid: str | None,
    allowed_modes: tuple[ManualTargetMode, ...],
) -> list[dict[str, object]]:
    """Build Lovelace visibility conditions for one manual target axis tile."""
    clean_op_eid = opt_str(op_mode_eid)
    if clean_op_eid is None:
        return []
    conds: list[dict[str, object]] = [
        {"condition": "state", "entity": clean_op_eid, "state": OperatingMode.MANUAL.value}
    ]
    clean_target_eid = opt_str(target_mode_eid)
    if clean_target_eid is not None and allowed_modes:
        mode_values = dict.fromkeys(mode.value for mode in allowed_modes)
        conds.append(
            {
                "condition": "or",
                "conditions": [
                    {"condition": "state", "entity": clean_target_eid, "state": value}
                    for value in mode_values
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
) -> list[dict[str, object]]:
    """Build conditional manual-target tiles visible only while ``operating_mode == manual``."""
    op_mode_eid = _lookup_entity_id(entity_reg, entry.entry_id, "operating_mode")
    if op_mode_eid is None:
        return []
    target_mode_eid = _lookup_entity_id(entity_reg, entry.entry_id, "manual_target_mode")
    manual_vis: list[dict[str, object]] = [
        {"condition": "state", "entity": op_mode_eid, "state": OperatingMode.MANUAL.value}
    ]
    tiles: list[dict[str, object]] = list(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "manual_target_mode",
            color="deep-orange",
            columns=columns_mode,
            visibility=manual_vis,
        )
    )
    want_night_drop = include_night_drop is True
    for key, color, allowed_modes, night_only in _MANUAL_AXIS_SPECS:
        if night_only and not want_night_drop:
            continue
        tiles.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                key,
                color=color,
                columns=columns_value,
                features=_NUMERIC_INPUT_FEATURE,
                visibility=_manual_axis_visibility(op_mode_eid, target_mode_eid, allowed_modes),
            )
        )
    return tiles


def _build_cockpit_tending_tiles(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    coord: KrautControlCoordinator | None,
    labels: Mapping[str, str],
) -> list[dict[str, object]]:
    """Build maintenance-pause and inspection-light quick-action tending tiles."""
    tending_tiles: list[dict[str, object]] = []
    if coord is not None and (coord.adapters or coord.room_adapters):
        tending_tiles.extend(
            _button_tile_if_present(
                entity_reg,
                entry_id,
                "maintenance_pause",
                color="amber",
                label_override=labels["tile_pause"],
            )
        )
    tending_tiles.extend(
        _button_tile_if_present(
            entity_reg,
            entry_id,
            "inspection_light",
            color="amber",
            label_override=labels["tile_inspect"],
        )
    )
    return _pack_tile_pair(tending_tiles)


def _build_cockpit_run_summary_cards(
    growbox_name: str,
    labels: Mapping[str, str],
    language: str,
    journal_path: str | None,
) -> list[dict[str, object]]:
    """Build compact Run & Journal heading + card pair for the main Growbox cockpit."""
    tap_action: dict[str, object] | None = (
        {"action": "navigate", "navigation_path": journal_path}
        if journal_path is not None
        else None
    )
    run_heading = _heading_card(
        labels["run_cockpit"],
        "mdi:chart-box-outline",
        tap_action=tap_action,
    )
    run_card = _full_width_custom_card(
        "custom:kraut-control-run-card",
        growbox=growbox_name,
        language=language,
    )
    run_card["compact"] = True
    if journal_path is not None:
        run_card["navigation_path"] = journal_path
    return [run_heading, run_card]


def _build_cockpit_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str = "en",
    show_name: bool = False,
    nav_card: Mapping[str, object] | None = None,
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
    growbox_name = _growbox_name(entry, name)
    resolved_lang = normalize_language(language)
    clean_journal_path = opt_str(journal_path)
    heading_text = (
        labels["cockpit"].format(name=growbox_name)
        if show_name is True
        else labels["cockpit_short"]
    )
    day_badges = _heading_badges(
        entity_reg,
        entry.entry_id,
        ("phase_day",),
        names={"phase_day": labels["badge_day"]},
    )
    control_cards: list[dict[str, object]] = [
        _heading_card(heading_text, "mdi:sprout", badges=day_badges or None)
    ]
    coord = _active_coordinator(entry)
    if coord is not None:
        control_cards.extend(
            _build_status_tiles(
                entity_reg,
                entry,
                language=resolved_lang,
                standalone=standalone is True,
                sidebar_enabled=sidebar_enabled is True,
                journal_path=clean_journal_path,
                devices_path=opt_str(devices_path),
                lung_room_path=opt_str(lung_room_path),
                field_guide_path=opt_str(field_guide_path),
                show_telemetry=True,
            )
        )
    mode_confirm = labels["confirm_change_operating_mode"].format(name=growbox_name)
    phase_confirm = labels["confirm_change_growth_phase"].format(name=growbox_name)
    mode_phase_tiles: list[dict[str, object]] = [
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
    control_cards.extend(_pack_tile_pair(mode_phase_tiles))
    control_cards.extend(_build_manual_target_tiles(entity_reg, entry))
    control_cards.extend(_build_cockpit_tending_tiles(entity_reg, entry.entry_id, coord, labels))
    if nav_card:
        control_cards.append(_clone_mapping(nav_card))
    if include_run_summary is True:
        control_cards.extend(
            _build_cockpit_run_summary_cards(
                growbox_name,
                labels,
                resolved_lang,
                clean_journal_path,
            )
        )
    if (
        include_camera is True
        and (
            cam_card := _build_camera_card(
                entry,
                name=growbox_name,
                language=resolved_lang,
                journal_path=clean_journal_path,
            )
        )
        is not None
    ):
        control_cards.append(cam_card)
    return _grid_section(control_cards)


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
    return _grid_section(
        [
            _heading_card(labels["camera"], "mdi:camera-outline"),
            cam_card,
        ]
    )


def _append_mold_risk_phase_conditions(
    dp_conditions: list[dict[str, object]],
    phase_eid: str,
    coord: KrautControlCoordinator,
) -> None:
    """Append built-in and custom-recipe mold-risk phase visibility conditions."""
    for risk_phase in _MOLD_RISK_PHASES:
        dp_conditions.append({"condition": "state", "entity": phase_eid, "state": risk_phase})
    seen_recipe_ids: set[str] = set()
    for sub_id, sub in coord.custom_recipe_subentries.items():
        clean_sub_id = opt_str(sub_id)
        base_phase = opt_str(sub.data.get(CONF_BASE_PHASE))
        if (
            clean_sub_id is None
            or base_phase is None
            or base_phase.lower() not in _MOLD_RISK_PHASES
            or clean_sub_id in seen_recipe_ids
        ):
            continue
        seen_recipe_ids.add(clean_sub_id)
        dp_conditions.append(
            {"condition": "state", "entity": phase_eid, "state": f"recipe:{clean_sub_id}"}
        )


def _build_dew_point_spread_badge(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    coord: KrautControlCoordinator,
    labels: Mapping[str, str],
) -> list[dict[str, object]]:
    """Build conditional leaf dew-point spread (ΔT) heading badge when enabled."""
    # Show leaf dew-point spread (ΔT) in mold-risk phases (incl. custom recipes) or within 1.0 °C.
    dp_spread_eid = _lookup_entity_id(entity_reg, entry_id, "dew_point_spread")
    if dp_spread_eid is None:
        return []
    eff_targets = coord.build_effective_targets()
    dp_conditions: list[dict[str, object]] = []
    if is_finite_number(eff_targets.min_dew_point_spread_c):
        warn_threshold = round(float(eff_targets.min_dew_point_spread_c) + 1.0, 1) + 0.0
        dp_conditions.append(
            {
                "condition": "numeric_state",
                "entity": dp_spread_eid,
                "below": warn_threshold,
            }
        )
    if (phase_eid := _lookup_entity_id(entity_reg, entry_id, "growth_phase")) is not None:
        _append_mold_risk_phase_conditions(dp_conditions, phase_eid, coord)
    badge: dict[str, object] = {
        "type": "entity",
        "entity": dp_spread_eid,
        "name": labels["badge_dew_spread"],
        "state_content": ["name", "state"],
    }
    if dp_conditions:
        badge["visibility"] = [{"condition": "or", "conditions": dp_conditions}]
    return [badge]


def _build_canopy_physics_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build Section 2: Canopy Physics, Target-Annotated Leaf VPD & Climate History Chart."""
    if opt_str(entry.entry_id) is None or (coord := _active_coordinator(entry)) is None:
        return None
    has_chart_sensor = any(
        _lookup_entity_entry(entity_reg, entry.entry_id, key) is not None
        for key in _CANOPY_CHART_KEYS
    )
    if not has_chart_sensor:
        return None
    dp_badges = _build_dew_point_spread_badge(entity_reg, entry.entry_id, coord, labels)
    canopy_heading = _heading_card(
        labels["canopy"],
        "mdi:leaf-circle-outline",
        badges=dp_badges or None,
    )
    chart_card = _full_width_custom_card(
        "custom:kraut-control-climate-chart-card",
        growbox=_growbox_name(entry, name),
        language=language,
    )
    chart_card["suppress_mold_alert_banner"] = True
    return _grid_section([canopy_heading, chart_card])


def _build_lighting_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build capability-gated Lighting section (24h cycle bar & DLI; config lives in Settings)."""
    light_cards: list[dict[str, object]] = []
    dli_badges: Sequence[Mapping[str, object]] = ()
    if has_role_binding(entry.data, ActuatorRole.GROW_LIGHT):
        light_card = _full_width_custom_card(
            "custom:kraut-control-light-cycle-card",
            growbox=_growbox_name(entry, name),
            language=language,
        )
        light_card["suppress_redundant_alerts"] = True
        light_cards.append(light_card)
        dli_badges = _heading_badges(
            entity_reg,
            entry.entry_id,
            ("daily_light_integral",),
            names={"daily_light_integral": labels["badge_dli"]},
        )
    else:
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
    if not light_cards:
        return None
    light_heading = _heading_card(
        labels["lighting"],
        "mdi:white-balance-sunny",
        badges=dli_badges or None,
    )
    return _grid_section([light_heading, *light_cards])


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
    return _grid_section(
        [
            _heading_card(labels["light_cycle"], "mdi:sun-clock-outline"),
            _full_width_custom_card(
                "custom:kraut-control-light-cycle-card",
                growbox=_growbox_name(entry, name),
                language=language,
            ),
        ]
    )


def _has_tent_climate_sensors(entry: KrautControlConfigEntry) -> bool:
    """Return True when the entry configures at least one tent temp or humidity sensor."""
    # Mirror telemetry.read_sensor_list: accept legacy single-string sensor IDs without iterating chars.
    for key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        raw = entry.data.get(key)
        if opt_str(raw) is not None:
            return True
        if isinstance(raw, (list, tuple)) and any(opt_str(v) is not None for v in raw):
            return True
    return False


def _normalize_actuator_scope(scope: str | None) -> str | None:
    """Normalize a requested actuators card scope to a valid literal or ``None``."""
    clean = opt_str(scope)
    if clean is None:
        return None
    lowered = clean.lower()
    return lowered if lowered in _VALID_ACTUATOR_SCOPES else None


def _has_scoped_actuator_content(
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
    scope: str | None,
) -> bool:
    """Return True when the requested actuator scope has regulated devices or climate probes."""
    # Keep tent-scoped Devices & Control populated on monitor-only tents via Climate Sensors.
    if scope == "tent":
        return bool(coord.adapters) or _has_tent_climate_sensors(entry)
    if scope == "lung_room":
        return bool(coord.room_adapters)
    return bool(coord.adapters or coord.room_adapters or _has_tent_climate_sensors(entry))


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
    coord = _active_coordinator(entry)
    if coord is None:
        return None
    resolved_scope = _normalize_actuator_scope(scope)
    if not _has_scoped_actuator_content(entry, coord, resolved_scope):
        return None
    card = _full_width_custom_card(
        "custom:kraut-control-actuators-card",
        growbox=_growbox_name(entry, name),
        language=language,
    )
    card["field_guide_path"] = opt_str(field_guide_path)
    if resolved_scope is not None:
        card["scope"] = resolved_scope
    return _grid_section(
        [
            _heading_card(labels["actuators"], "mdi:devices"),
            card,
        ],
        column_span=column_span,
    )


def _build_speed_pair_tiles(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    specs: Sequence[tuple[str, str]],
    *,
    color: str,
    labels: Mapping[str, str],
) -> list[dict[str, object]]:
    """Build a min/max fan speed tile pair for airflow tuning."""
    pair: list[dict[str, object]] = []
    for tune_key, tune_label in specs:
        pair.extend(
            _tile_if_present(
                entity_reg,
                entry_id,
                tune_key,
                color=color,
                features=_NUMERIC_INPUT_FEATURE,
                label_override=labels[tune_label],
            )
        )
    return pair


def _build_airflow_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
) -> dict[str, Any] | None:
    """Build compact Autopilot Airflow tuning section cleanly grouped by function."""
    if opt_str(entry.entry_id) is None:
        return None
    exhaust_pair = _build_speed_pair_tiles(
        entity_reg,
        entry.entry_id,
        _EXHAUST_SPEED_SPECS,
        color="cyan",
        labels=labels,
    )
    circ_pair = _build_speed_pair_tiles(
        entity_reg,
        entry.entry_id,
        _CIRC_SPEED_SPECS,
        color="teal",
        labels=labels,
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

    hw_cards: list[dict[str, object]] = []
    has_circ = bool(circ_pair or breeze_tiles)
    both_groups = bool(exhaust_pair and has_circ)
    if exhaust_pair:
        if both_groups:
            hw_cards.append(_heading_card(labels["subgroup_exhaust"], heading_style="subtitle"))
        hw_cards.extend(_pack_tile_pair(exhaust_pair))
    if has_circ:
        if both_groups:
            hw_cards.append(_heading_card(labels["subgroup_circulation"], heading_style="subtitle"))
        hw_cards.extend(_pack_tile_pair(circ_pair))
        hw_cards.extend(breeze_tiles)
    hw_cards.extend(quiet_tiles)

    if not hw_cards:
        return None
    return _grid_section([_heading_card(labels["airflow"], "mdi:fan"), *hw_cards])


def _pack_wide_offset_tiles(cards: Sequence[dict[str, object]]) -> None:
    """Distribute 1..4 non-manual offset tiles flush across a 24-unit (2-column-span) grid."""
    count = len(cards)
    if count == 0:
        return
    tile_cols: int | str = "full" if count == 1 else (8 if count == 3 else 12)
    for tile in cards:
        _set_tile_columns(tile, tile_cols)


def _build_fine_offsets_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
    column_span: int = 1,
) -> dict[str, Any] | None:
    """Build opt-in Fine Offsets section for custom dashboards."""
    if opt_str(entry.entry_id) is None:
        return None
    resolved_span = column_span if is_strict_int(column_span) and column_span > 1 else 1
    is_wide = resolved_span > 1
    cards: list[dict[str, object]] = list(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "growbox_climate",
            color="teal",
            columns=12 if is_wide else "full",
            features=_TARGET_TEMP_FEATURE,
            label_override=labels["tile_temp_offset_climate"],
        )
    )
    op_mode_eid = _lookup_entity_id(entity_reg, entry.entry_id, "operating_mode")
    non_manual_vis: list[dict[str, object]] | None = (
        [{"condition": "state", "entity": op_mode_eid, "state_not": OperatingMode.MANUAL.value}]
        if op_mode_eid is not None
        else None
    )
    offset_tiles: list[dict[str, object]] = []
    for off_key in _FINE_OFFSET_KEYS:
        offset_tiles.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                off_key,
                features=_NUMERIC_INPUT_FEATURE,
                visibility=non_manual_vis,
            )
        )
    if is_wide:
        # In a 2-column-span (24-unit) section, distribute non-manual tiles evenly with zero
        # half-empty trailing rows across every enabled/disabled subset (1..4 tiles).
        cards.extend(offset_tiles)
        _pack_wide_offset_tiles(cards)
    else:
        cards.extend(_pack_variable_tiles(offset_tiles))
    # Always append conditional manual target tiles so custom section-strategy dashboards switch
    # live between Autopilot and Manual via HA visibility without requiring a browser reload.
    cards.extend(
        _build_manual_target_tiles(
            entity_reg,
            entry,
            columns_mode=12 if is_wide else "full",
            columns_value=12 if is_wide else 6,
            include_night_drop=True,
        )
    )
    if not cards:
        return None
    return _grid_section(
        [_heading_card(labels["fine_offsets"], "mdi:tune-variant"), *cards],
        column_span=resolved_span if is_wide else None,
    )
