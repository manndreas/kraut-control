"""Pure-Python Lovelace ``sections`` dashboard generator for KrautControl (ADR-6)."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify
from homeassistant.util.yaml import dump as yaml_dump

from ..const import DEFAULT_NAME, DOMAIN
from ..identifiers import entity_unique_id
from ..models import KrautControlConfigEntry, KrautControlRuntimeData


def build_dashboard_config(hass: HomeAssistant) -> dict[str, Any]:
    """Generate a complete Home Assistant ``sections`` Lovelace configuration.

    Produces:
    - A **Multi-Tent Overview** tab whenever ``>= 2`` growboxes are loaded.
    - One capability-tailored ``sections`` tab per loaded growbox using native
      Home Assistant cards (``heading``, ``tile``, ``gauge``, ``history-graph``).
    """
    entity_reg = er.async_get(hass)
    loaded_entries: list[KrautControlConfigEntry] = [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and getattr(entry, "runtime_data", None) is not None
    ]

    if not loaded_entries:
        return {
            "title": "KrautControl",
            "views": [
                {
                    "type": "sections",
                    "title": "KrautControl",
                    "path": "kraut-control",
                    "max_columns": 2,
                    "sections": [
                        {
                            "type": "grid",
                            "cards": [
                                {
                                    "type": "markdown",
                                    "content": "## KrautControl\nAdd a growbox in **Settings → Devices & services → KrautControl** to populate this dashboard automatically.",
                                }
                            ],
                        }
                    ],
                }
            ],
        }

    views: list[dict[str, Any]] = []
    used_paths: set[str] = set()
    if len(loaded_entries) >= 2:
        views.append(_build_multi_tent_overview_view(entity_reg, loaded_entries))
        used_paths.add("overview")

    for entry in loaded_entries:
        views.append(_build_growbox_view(entity_reg, entry, used_paths=used_paths))

    return {
        "title": "KrautControl",
        "views": views,
    }


def export_dashboard_yaml(hass: HomeAssistant) -> str:
    """Serialize ``build_dashboard_config(hass)`` into clean user-editable YAML."""
    config = build_dashboard_config(hass)
    return yaml_dump(config)


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> str | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid:
            return item.entity_id
    return None


def _tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> list[dict[str, Any]]:
    eid = _lookup_entity_id(entity_reg, entry_id, key, subentry_id=subentry_id)
    if eid is None:
        return []
    return [{"type": "tile", "entity": eid}]


def _build_multi_tent_overview_view(
    entity_reg: er.EntityRegistry,
    entries: list[KrautControlConfigEntry],
) -> dict[str, Any]:
    sections: list[dict[str, Any]] = []
    for entry in entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": name,
                "heading_style": "title",
            }
        ]
        for key in (
            "status",
            "leaf_vpd",
            "growth_phase",
            "operating_mode",
            "canopy_temperature",
            "canopy_humidity",
        ):
            cards.extend(_tile_if_present(entity_reg, entry.entry_id, key))
        sections.append({"type": "grid", "cards": cards})

    return {
        "type": "sections",
        "title": "All Growboxes",
        "path": "overview",
        "icon": "mdi:sprout",
        "max_columns": 3,
        "sections": sections,
    }


def _build_growbox_view(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    used_paths: set[str],
) -> dict[str, Any]:
    runtime_data: KrautControlRuntimeData = entry.runtime_data
    coord = runtime_data.coordinator
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    sections: list[dict[str, Any]] = []

    # Section 1: Autopilot & Primary Controls
    control_cards: list[dict[str, Any]] = [
        {"type": "heading", "heading": f"{name} · Autopilot", "heading_style": "title"}
    ]
    for key in (
        "status",
        "operating_mode",
        "growth_phase",
        "growbox_climate",
        "maintenance_pause",
        "resume_autopilot",
        "phase_day",
        "run_day",
    ):
        control_cards.extend(_tile_if_present(entity_reg, entry.entry_id, key))
    sections.append({"type": "grid", "cards": control_cards})

    # Section 2: Canopy Physics & Leaf VPD
    canopy_cards: list[dict[str, Any]] = [
        {"type": "heading", "heading": "Canopy & VPD", "heading_style": "title"}
    ]
    vpd_eid = _lookup_entity_id(entity_reg, entry.entry_id, "leaf_vpd")
    if vpd_eid is not None:
        vpd_band = (
            coord.data.snapshot.targets.target_leaf_vpd_kpa if coord.data is not None else None
        )
        low = vpd_band.low if vpd_band is not None else 0.6
        high = vpd_band.high if vpd_band is not None else 1.4
        low_seg = max(0.25, round(low, 2))
        high_seg = max(low_seg + 0.05, round(high, 2))
        gauge_max = max(2.2, round(high_seg + 0.4, 2))
        canopy_cards.append(
            {
                "type": "gauge",
                "entity": vpd_eid,
                "min": 0.2,
                "max": gauge_max,
                "needle": True,
                "segments": [
                    {"from": 0.2, "color": "#42a5f5"},
                    {"from": low_seg, "color": "#66bb6a"},
                    {"from": high_seg, "color": "#ffa726"},
                ],
            }
        )
    for key in (
        "canopy_temperature",
        "canopy_humidity",
        "dew_point",
        "stability_score",
        "condensation_risk",
    ):
        canopy_cards.extend(_tile_if_present(entity_reg, entry.entry_id, key))

    graph_entities = [
        eid
        for key in ("canopy_temperature", "canopy_humidity", "leaf_vpd")
        if (eid := _lookup_entity_id(entity_reg, entry.entry_id, key)) is not None
    ]
    if graph_entities:
        canopy_cards.append(
            {
                "type": "history-graph",
                "hours_to_show": 24,
                "entities": graph_entities,
            }
        )
    sections.append({"type": "grid", "cards": canopy_cards})

    # Section 3: Lighting, Airflow & Energy (only if any capability entity exists)
    hw_cards: list[dict[str, Any]] = []
    for key in (
        "daily_light_integral",
        "inspection_light",
        "min_exhaust_speed",
        "max_exhaust_speed",
        "quiet_hours_enabled",
        "run_energy",
        "run_electricity_cost",
    ):
        hw_cards.extend(_tile_if_present(entity_reg, entry.entry_id, key))
    if hw_cards:
        sections.append(
            {
                "type": "grid",
                "cards": [
                    {
                        "type": "heading",
                        "heading": "Light, Airflow & Energy",
                        "heading_style": "title",
                    },
                    *hw_cards,
                ],
            }
        )

    # Section 4: Lung Room (only if configured)
    if (lung_sub := coord.lung_room_subentry) is not None:
        lung_cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": f"Lung Room · {lung_sub.title}",
                "heading_style": "title",
            },
            *_tile_if_present(
                entity_reg,
                entry.entry_id,
                "lung_room_absolute_humidity",
                subentry_id=lung_sub.subentry_id,
            ),
        ]
        sections.append({"type": "grid", "cards": lung_cards})

    # Section 5: Modular Irrigation Zones (only if configured)
    if coord.irrigation_zone_subentries:
        irr_cards: list[dict[str, Any]] = [
            {"type": "heading", "heading": "Irrigation & Substrate", "heading_style": "title"}
        ]
        for irr_sub in coord.irrigation_zone_subentries:
            sid = irr_sub.subentry_id
            for key in (
                "irrigation_status",
                "soil_moisture",
                "water_now",
                "irrigation_daily_runtime",
                "reservoir_ec",
                "reservoir_ph",
                "reservoir_water_temperature",
                "irrigation_lockout",
                "reset_irrigation_lockout",
            ):
                irr_cards.extend(_tile_if_present(entity_reg, entry.entry_id, key, subentry_id=sid))
        sections.append({"type": "grid", "cards": irr_cards})

    # Section 6: Drying & Curing Containers (only if jars exist or phase is drying/curing)
    if coord.curing_container_subentries or coord.stored_state.active_phase.value in (
        "drying",
        "curing",
    ):
        cure_cards: list[dict[str, Any]] = [
            {"type": "heading", "heading": "Drying & Curing", "heading_style": "title"},
            *_tile_if_present(entity_reg, entry.entry_id, "drying_equilibrium_ready"),
        ]
        for jar_sub in coord.curing_container_subentries:
            jsid = jar_sub.subentry_id
            cure_cards.extend(
                _tile_if_present(
                    entity_reg, entry.entry_id, "curing_jar_humidity", subentry_id=jsid
                )
            )
            cure_cards.extend(
                _tile_if_present(entity_reg, entry.entry_id, "curing_burp_needed", subentry_id=jsid)
            )
        sections.append({"type": "grid", "cards": cure_cards})

    base_path = slugify(name) or entry.entry_id.lower()
    if base_path not in used_paths:
        view_path = base_path
    else:
        suffix_candidate = f"{base_path}-{entry.entry_id[-6:].lower()}"
        view_path = (
            suffix_candidate
            if suffix_candidate not in used_paths
            else f"{base_path}-{entry.entry_id.lower()}"
        )
    used_paths.add(view_path)

    return {
        "type": "sections",
        "title": name,
        "path": view_path,
        "icon": "mdi:greenhouse",
        "max_columns": 3,
        "sections": sections,
    }
