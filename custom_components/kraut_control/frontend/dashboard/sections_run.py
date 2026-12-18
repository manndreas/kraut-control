"""Irrigation, curing, lifecycle, energy, journal, tip, and activity section builders."""

from __future__ import annotations

from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.helpers import entity_registry as er

from ...const import (
    CONF_POWER_SENSOR,
    CONF_ROOM_NAME,
    DEFAULT_NAME,
    DOMAIN,
    FIELD_GUIDE_VIEW_PATH,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
)
from ...identifiers import config_entry_unique_id
from ...models import KrautControlConfigEntry
from ..field_guide import cockpit_guide_heading
from .common import (
    _LOGBOOK_ROWS,
    _lookup_entity_id,
    _pack_tile_pair,
    _tile_if_present,
)
from .guide_context import _show_field_guide_for_entry


def _build_irrigation_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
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
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build Drying & Curing Containers section when jars exist or phase is drying/curing."""
    coord = entry.runtime_data.coordinator
    jars = coord.curing_container_subentries
    if not jars and coord.stored_state.active_phase.value not in ("drying", "curing"):
        return None
    cure_cards: list[dict[str, Any]] = [
        {
            "type": "heading",
            "heading": labels["drying_curing"],
            "heading_style": "title",
            "icon": "mdi:bottle-tonic-outline",
        },
        *_tile_if_present(
            entity_reg,
            entry.entry_id,
            "drying_equilibrium_ready",
            color="green",
            columns="full",
        ),
    ]
    for jar_sub in jars:
        jsid = jar_sub.subentry_id
        if len(jars) > 1:
            cure_cards.append(
                {
                    "type": "heading",
                    "heading": jar_sub.title,
                    "heading_style": "subtitle",
                }
            )
        cure_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "curing_jar_humidity",
                subentry_id=jsid,
                columns="full",
            )
        )
        if (
            burp_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "curing_burp_needed", subentry_id=jsid
            )
        ) is not None:
            cure_cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "curing_burp_needed",
                    subentry_id=jsid,
                    color="amber",
                    columns="full",
                    visibility=[{"condition": "state", "entity": burp_eid, "state": "on"}],
                )
            )
    return {"type": "grid", "cards": cure_cards}


def _build_run_lifecycle_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build Run Progress & Confirmation-Protected Lifecycle section."""
    lifecycle_cards: list[dict[str, Any]] = []
    lifecycle_cards.extend(
        _pack_tile_pair(
            [
                *_tile_if_present(entity_reg, entry.entry_id, "phase_day"),
                *_tile_if_present(entity_reg, entry.entry_id, "run_day"),
            ]
        )
    )
    lifecycle_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "stability_score",
            columns="full",
            label_override=labels["tile_stability"],
        )
    )
    if (phase_eid := _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase")) is not None:
        # Mutually exclusive finish actions keep at most one finish button beside Start New (6+6).
        lifecycle_cards.extend(
            [
                {
                    "type": "button",
                    "name": labels["btn_finish_drying"],
                    "icon": "mdi:flag-checkered",
                    "icon_height": "24px",
                    "show_state": False,
                    "grid_options": {"columns": 6, "rows": "auto"},
                    "visibility": [
                        {
                            "condition": "state",
                            "entity": phase_eid,
                            "state_not": ["drying", "curing"],
                        }
                    ],
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": f"{DOMAIN}.{SERVICE_FINISH_RUN}",
                        "target": {"entity_id": phase_eid},
                        "data": {"next_phase": "drying"},
                        "confirmation": {"text": labels["confirm_finish_drying"].format(name=name)},
                    },
                },
                {
                    "type": "button",
                    "name": labels["btn_finish_curing"],
                    "icon": "mdi:bottle-tonic-outline",
                    "icon_height": "24px",
                    "show_state": False,
                    "grid_options": {"columns": 6, "rows": "auto"},
                    "visibility": [
                        {
                            "condition": "state",
                            "entity": phase_eid,
                            "state": "drying",
                        }
                    ],
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": f"{DOMAIN}.{SERVICE_FINISH_RUN}",
                        "target": {"entity_id": phase_eid},
                        "data": {"next_phase": "curing"},
                        "confirmation": {"text": labels["confirm_finish_curing"].format(name=name)},
                    },
                },
                {
                    "type": "button",
                    "name": labels["btn_start_new"],
                    "icon": "mdi:sprout-outline",
                    "icon_height": "24px",
                    "show_state": False,
                    "grid_options": {"columns": 6, "rows": "auto"},
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": f"{DOMAIN}.{SERVICE_START_NEW_RUN}",
                        "target": {"entity_id": phase_eid},
                        "data": {"initial_phase": "seedling"},
                        "confirmation": {"text": labels["confirm_start_new"].format(name=name)},
                    },
                },
            ]
        )
    if not lifecycle_cards:
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["run_lifecycle"],
                "heading_style": "title",
                "icon": "mdi:chart-box-outline",
            },
            *lifecycle_cards,
        ],
    }


def _build_energy_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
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
    raw_power = entry.options.get(CONF_POWER_SENSOR)
    if isinstance(raw_power, str) and raw_power.strip():
        heading["badges"] = [{"type": "entity", "entity": raw_power.strip()}]
    return {
        "type": "grid",
        "cards": [heading, *energy_cards],
    }


def _build_journal_section(
    *,
    name: str,
    labels: dict[str, str],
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
) -> dict[str, Any] | None:
    """Build contextual live Field Guide Phase Tip section when enabled or requested."""
    if not force and not _show_field_guide_for_entry(entry):
        return None
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": cockpit_guide_heading(language),
                "heading_style": "title",
                "icon": "mdi:book-open-page-variant-outline",
                "tap_action": {
                    "action": "navigate",
                    "navigation_path": FIELD_GUIDE_VIEW_PATH,
                },
            },
            {
                "type": "custom:kraut-control-phase-tip-card",
                "growbox": name,
                "language": language,
                "show_header": False,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ],
    }


def _build_activity_log_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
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
