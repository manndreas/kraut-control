"""Irrigation, curing, lifecycle, energy, journal, tip, and activity section builders."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.helpers import entity_registry as er

from ...bindings import iter_stored_device_bindings
from ...coercion import opt_str
from ...const import (
    CONF_BINDING_POWER_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_ROOM_NAME,
)
from ...identifiers import config_entry_unique_id, entry_display_name
from ...models import KrautControlConfigEntry
from ..field_guide import cockpit_guide_heading
from .common import (
    _LOGBOOK_ROWS,
    _lookup_entity_id,
    _pack_tile_pair,
    _resolve_field_guide_nav_path,
    _tile_if_present,
)
from .guide_context import _show_field_guide_for_entry


def _build_irrigation_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build Modular Irrigation Zones section when configured."""
    zones = entry.runtime_data.coordinator.irrigation_zone_subentries
    if not zones:
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["irrigation"],
                "heading_style": "title",
                "icon": "mdi:watering-can-outline",
            },
            {
                "type": "custom:kraut-control-irrigation-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


def _build_drying_and_curing_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    journal_path: str | None = None,
) -> dict[str, Any] | None:
    """Build Drying & Curing section when jars exist or phase is drying/curing."""
    coord = entry.runtime_data.coordinator
    jars = coord.curing_container_subentries
    if not jars and coord.stored_state.active_phase.value not in ("drying", "curing"):
        return None
    curing_card: dict[str, Any] = {
        "type": "custom:kraut-control-curing-card",
        "growbox": name,
        "language": language,
        "show_header": False,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if journal_path is not None:
        curing_card["journal_path"] = journal_path
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["drying_curing"],
                "heading_style": "title",
                "icon": "mdi:bottle-tonic-outline",
            },
            curing_card,
        ],
    }


def _build_run_lifecycle_section(
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any]:
    """Build consolidated Run, Energy & Maintenance section."""
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["run_lifecycle"],
                "heading_style": "title",
                "icon": "mdi:chart-box-outline",
            },
            {
                "type": "custom:kraut-control-run-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


def _build_energy_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
) -> dict[str, Any] | None:
    """Build dedicated Energy & Cost section with projected run cost."""
    energy_cards: list[dict[str, Any]] = []
    energy_cards.extend(
        _pack_tile_pair(
            [
                *_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "run_energy",
                    label_override=labels["tile_run_energy"],
                ),
                *_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "lifetime_energy",
                    label_override=labels["tile_total_energy"],
                ),
            ]
        )
    )
    energy_cards.extend(
        _pack_tile_pair(
            [
                *_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "run_electricity_cost",
                    label_override=labels["tile_run_cost"],
                ),
                *_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "projected_run_electricity_cost",
                    label_override=labels["tile_projected_cost"],
                ),
            ]
        )
    )
    if not energy_cards:
        return None
    heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["energy"],
        "heading_style": "title",
        "icon": "mdi:lightning-bolt-outline",
    }
    power_sensors: list[str] = []

    def _add_power(raw_eid: Any) -> None:
        if (eid := opt_str(raw_eid)) is not None and eid not in power_sensors:
            power_sensors.append(eid)

    _add_power(entry.options.get(CONF_POWER_SENSOR))
    for binding in iter_stored_device_bindings(entry.data):
        _add_power(binding.power_sensor)
    coord = entry.runtime_data.coordinator
    for irr_sub in coord.irrigation_zone_subentries:
        _add_power(irr_sub.data.get(CONF_PUMP_POWER_SENSOR))
    for bind_sub in coord.device_binding_subentries:
        _add_power(bind_sub.data.get(CONF_BINDING_POWER_SENSOR))
    if power_sensors:
        heading["badges"] = [{"type": "entity", "entity": eid} for eid in power_sensors]
    return {
        "type": "grid",
        "cards": [heading, *energy_cards],
    }


def _build_journal_section(
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    column_span: int | None = None,
) -> dict[str, Any]:
    """Build Grow Journal & Photo Timeline section."""
    section: dict[str, Any] = {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["journal"],
                "heading_style": "title",
                "icon": "mdi:notebook-edit-outline",
            },
            {
                "type": "custom:kraut-control-journal-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }
    if column_span is not None:
        section["column_span"] = column_span
    return section


def _build_field_guide_tip_section(
    entry: KrautControlConfigEntry,
    *,
    language: str,
    force: bool = False,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    show_guide_tab: bool = True,
) -> dict[str, Any] | None:
    """Build contextual live Field Guide Phase Tip section when enabled or requested."""
    if not force and not _show_field_guide_for_entry(entry):
        return None
    name = entry_display_name(entry)
    heading: dict[str, Any] = {
        "type": "heading",
        "heading": cockpit_guide_heading(language),
        "heading_style": "title",
        "icon": "mdi:book-open-page-variant-outline",
    }
    guide_nav = _resolve_field_guide_nav_path(
        show_guide_tab=show_guide_tab,
        standalone=standalone,
        sidebar_enabled=sidebar_enabled,
    )
    if guide_nav is not None:
        heading["tap_action"] = {
            "action": "navigate",
            "navigation_path": guide_nav,
        }
    tip_card: dict[str, Any] = {
        "type": "custom:kraut-control-phase-tip-card",
        "growbox": name,
        "language": language,
        "show_header": False,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if guide_nav is not None:
        tip_card["field_guide_path"] = guide_nav
    return {
        "type": "grid",
        "cards": [
            heading,
            tip_card,
        ],
    }


def _build_activity_log_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
    shared_room_status_eids: dict[str, list[str]],
) -> dict[str, Any] | None:
    """Build native Home Assistant 24-hour Activity Log section."""
    coord = entry.runtime_data.coordinator
    logbook_entities: list[str] = []
    if (status_eid := _lookup_entity_id(entity_reg, entry.entry_id, "status")) is not None:
        logbook_entities.append(status_eid)
    if (lung_sub := coord.lung_room_subentry) is not None:
        room_key = config_entry_unique_id(str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)))
        logbook_entities.extend(shared_room_status_eids.get(room_key, ()))
    for irr_sub in coord.irrigation_zone_subentries:
        if (
            irr_status_eid := _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "irrigation_status",
                subentry_id=irr_sub.subentry_id,
            )
        ) is not None:
            logbook_entities.append(irr_status_eid)
    if not logbook_entities:
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["activity"],
                "heading_style": "title",
                "icon": "mdi:history",
            },
            {
                "type": "logbook",
                "entities": logbook_entities,
                "hours_to_show": 24,
                "grid_options": {"columns": "full", "rows": _LOGBOOK_ROWS},
            },
        ],
    }
