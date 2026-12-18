"""Climate, lighting, airflow, actuator, and offset dashboard section builders."""

from __future__ import annotations

from typing import Any

from homeassistant.helpers import entity_registry as er

from ...const import CONF_GROW_LIGHT
from ...i18n import format_band
from ...models import KrautControlConfigEntry
from .common import (
    _NUMERIC_INPUT_FEATURE,
    _build_camera_card,
    _build_status_tiles,
    _build_tent_alert_tiles,
    _button_tile_if_present,
    _heading_badges,
    _lookup_entity_entry,
    _lookup_entity_id,
    _pack_tile_pair,
    _pack_variable_tiles,
    _short_entity_name,
    _tile_if_present,
)
from .guide_context import _entry_effective_targets


def _build_cockpit_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
    show_name: bool = False,
) -> dict[str, Any]:
    """Build Section 1: Mobile-first Cockpit (Alerts, Status, Mode/Phase, Tending, Camera)."""
    cockpit_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["cockpit"].format(name=name) if show_name else labels["cockpit_short"],
        "heading_style": "title",
        "icon": "mdi:sprout",
    }
    if day_badges := _heading_badges(entity_reg, entry.entry_id, ("phase_day",)):
        cockpit_heading["badges"] = day_badges

    control_cards: list[dict[str, Any]] = [cockpit_heading]
    control_cards.extend(_build_tent_alert_tiles(entity_reg, entry))
    control_cards.extend(_build_status_tiles(entity_reg, entry.entry_id))

    # Countdown timers are "unknown" when idle, so hide them during normal operation.
    if (
        maint_end_eid := _lookup_entity_id(entity_reg, entry.entry_id, "maintenance_pause_ends_at")
    ) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "maintenance_pause_ends_at",
                color="amber",
                columns="full",
                visibility=[
                    {
                        "condition": "state",
                        "entity": maint_end_eid,
                        "state_not": ["unknown", "unavailable"],
                    }
                ],
            )
        )
    if (
        hold_end_eid := _lookup_entity_id(entity_reg, entry.entry_id, "manual_hold_ends_at")
    ) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "manual_hold_ends_at",
                color="orange",
                columns="full",
                visibility=[
                    {
                        "condition": "state",
                        "entity": hold_end_eid,
                        "state_not": ["unknown", "unavailable"],
                    }
                ],
            )
        )
    control_cards.extend(
        _pack_tile_pair(
            [
                *_tile_if_present(entity_reg, entry.entry_id, "operating_mode", color="teal"),
                *_tile_if_present(entity_reg, entry.entry_id, "growth_phase", color="green"),
            ]
        )
    )
    control_cards.extend(
        _pack_tile_pair(
            [
                *_button_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "maintenance_pause",
                    color="amber",
                    label_override=labels["tile_pause"],
                ),
                *_button_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "inspection_light",
                    color="yellow",
                    label_override=labels["tile_inspect"],
                ),
            ]
        )
    )
    if (cam_card := _build_camera_card(entry, is_overview=False)) is not None:
        control_cards.append(cam_card)
    return {"type": "grid", "cards": control_cards}


def _build_canopy_physics_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
    language: str,
) -> dict[str, Any]:
    """Build Section 2: Canopy Physics, Target-Annotated Leaf VPD & Climate History Chart."""
    eff_targets = _entry_effective_targets(entry)
    canopy_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["canopy"],
        "heading_style": "title",
        "icon": "mdi:leaf-circle-outline",
    }
    # Show leaf dew-point spread (ΔT) in mold-risk phases or within 1.0 °C of the min threshold.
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
            for risk_phase in ("stretch", "early_flower", "late_flower", "drying"):
                dp_conditions.append(
                    {"condition": "state", "entity": phase_eid, "state": risk_phase}
                )
        canopy_heading["badges"] = [
            {
                "type": "entity",
                "entity": dp_spread_eid,
                "visibility": [{"condition": "or", "conditions": dp_conditions}],
            }
        ]
    canopy_cards: list[dict[str, Any]] = [canopy_heading]

    vpd_item = _lookup_entity_entry(entity_reg, entry.entry_id, "leaf_vpd")
    vpd_band = eff_targets.target_leaf_vpd_kpa
    if vpd_item is not None and vpd_band is not None:
        # Keep HA gauge segment boundaries strictly ascending with visible low/target/high arcs
        # even for tight or extreme custom recipe VPD bands (min=0.2 kPa).
        low_seg = max(0.25, round(vpd_band.low, 2))
        high_seg = max(low_seg + 0.05, round(vpd_band.high, 2))
        gauge_max = max(2.2, round(high_seg + 0.4, 2))
        band_text = format_band(vpd_band.low, vpd_band.high, language, decimals=2)
        gauge_card: dict[str, Any] = {
            "type": "gauge",
            "entity": vpd_item.entity_id,
            "min": 0.2,
            "max": gauge_max,
            "needle": True,
            "segments": [
                {"from": 0.2, "color": "#42a5f5"},
                {"from": low_seg, "color": "#66bb6a"},
                {"from": high_seg, "color": "#ffa726"},
            ],
        }
        if (vpd_name := _short_entity_name(vpd_item)) is not None:
            gauge_card["name"] = f"{vpd_name} ({band_text})"
        canopy_cards.append(gauge_card)

    has_chart_sensor = any(
        _lookup_entity_entry(entity_reg, entry.entry_id, key) is not None
        for key in ("leaf_vpd", "canopy_temperature", "canopy_humidity")
    )
    if has_chart_sensor:
        canopy_cards.append(
            {
                "type": "custom:kraut-control-climate-chart-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
        )

    return {"type": "grid", "cards": canopy_cards}


def _build_lighting_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build capability-gated Lighting section (24h cycle bar, dimmable controls, DLI)."""
    light_cards: list[dict[str, Any]] = []
    raw_light = entry.data.get(CONF_GROW_LIGHT)
    if isinstance(raw_light, str) and raw_light.strip():
        light_cards.append(
            {
                "type": "custom:kraut-control-light-cycle-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
        )
    light_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "light_intensity_mode",
            color="amber",
            columns="full",
        )
    )
    light_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "max_light_intensity",
            color="amber",
            columns="full",
            features=_NUMERIC_INPUT_FEATURE,
            label_override=labels["tile_max_light"],
        )
    )
    dli_badges = _heading_badges(entity_reg, entry.entry_id, ("daily_light_integral",))
    if not light_cards and not dli_badges:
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
    labels: dict[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build a standalone 24-hour Light Cycle section for custom user dashboards."""
    raw_light = entry.data.get(CONF_GROW_LIGHT)
    if not (isinstance(raw_light, str) and raw_light.strip()):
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


def _build_actuators_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
    language: str,
    scope: str | None = None,
    column_span: int | None = None,
) -> dict[str, Any] | None:
    """Build Live Regulated Devices & Exclusion section when matching actuators exist."""
    coord = entry.runtime_data.coordinator
    has_devices = (
        bool(coord.adapters) if scope == "tent" else bool(coord.adapters or coord.room_adapters)
    )
    if not has_devices:
        return None
    card: dict[str, Any] = {
        "type": "custom:kraut-control-actuators-card",
        "growbox": name,
        "language": language,
        "show_header": False,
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
    labels: dict[str, str],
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
    quiet_tiles = _tile_if_present(
        entity_reg,
        entry.entry_id,
        "quiet_hours_enabled",
        color="indigo",
        columns="full",
    )

    hw_cards: list[dict[str, Any]] = []
    both_groups = bool(exhaust_pair and circ_pair)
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
    if circ_pair:
        if both_groups:
            hw_cards.append(
                {
                    "type": "heading",
                    "heading": labels["subgroup_circulation"],
                    "heading_style": "subtitle",
                }
            )
        hw_cards.extend(_pack_tile_pair(circ_pair))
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
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build Fine Offsets section for the Devices & Control subview."""
    cards: list[dict[str, Any]] = []
    cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "growbox_climate",
            color="teal",
            columns="full",
            features=[{"type": "target-temperature"}],
            label_override=labels["tile_temp_offset_climate"],
        )
    )
    offset_tiles: list[dict[str, Any]] = []
    for off_key in ("day_temp_offset", "night_temp_offset", "vpd_offset"):
        offset_tiles.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                off_key,
                features=_NUMERIC_INPUT_FEATURE,
            )
        )
    cards.extend(_pack_variable_tiles(offset_tiles))
    if not cards:
        return None
    return {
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
