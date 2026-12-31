"""Irrigation, curing, lifecycle, energy, journal, tip, and activity section builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.helpers import entity_registry as er

from ...bindings import collect_entry_power_sensors
from ...coercion import opt_str
from ...const import DEFAULT_NAME
from ...engine.models import GrowthPhase, RunType, normalize_run_type
from ...i18n import normalize_language
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ..field_guide import cockpit_guide_heading
from .common import (
    _active_coordinator,
    _full_width_custom_card,
    _grid_section,
    _heading_card,
    _is_enabled_in_registry,
    _pack_tile_pair,
    _resolve_field_guide_nav_path,
    _show_field_guide,
    _tile_if_present,
)

_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)
_ENERGY_TILE_PAIRS: Final[tuple[tuple[tuple[str, str], tuple[str, str]], ...]] = (
    (("run_energy", "tile_run_energy"), ("lifetime_energy", "tile_total_energy")),
    (
        ("run_electricity_cost", "tile_run_cost"),
        ("projected_run_electricity_cost", "tile_projected_cost"),
    ),
)


def _has_valid_subentries(subentries: Sequence[ConfigSubentry]) -> bool:
    """Return True when at least one subentry carries a non-empty identifier."""
    return any(opt_str(sub.subentry_id) is not None for sub in subentries)


def _build_irrigation_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    suppress_redundant_alerts: bool = False,
) -> dict[str, Any] | None:
    """Build Modular Irrigation Zones section when configured."""
    coord = _active_coordinator(entry)
    if coord is None or not _has_valid_subentries(coord.irrigation_zone_subentries):
        return None
    card = _full_width_custom_card(
        "custom:kraut-control-irrigation-card",
        growbox=opt_str(name) or entry_display_name(entry),
        language=language,
    )
    if suppress_redundant_alerts is True:
        card["suppress_redundant_alerts"] = True
    return _grid_section(
        [
            _heading_card(labels["irrigation"], "mdi:watering-can-outline"),
            card,
        ]
    )


def _build_drying_and_curing_section(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    journal_path: str | None = None,
    suppress_redundant_alerts: bool = False,
) -> dict[str, Any] | None:
    """Build Drying & Curing section when jars exist or phase is drying/curing."""
    coord = _active_coordinator(entry)
    if coord is None:
        return None
    if (
        not _has_valid_subentries(coord.curing_container_subentries)
        and coord.stored_state.active_phase not in _POST_HARVEST_PHASES
    ):
        return None
    curing_card = _full_width_custom_card(
        "custom:kraut-control-curing-card",
        growbox=opt_str(name) or entry_display_name(entry),
        language=language,
    )
    if suppress_redundant_alerts is True:
        curing_card["suppress_redundant_alerts"] = True
    if (clean_journal_path := opt_str(journal_path)) is not None:
        curing_card["journal_path"] = clean_journal_path
    return _grid_section(
        [
            _heading_card(labels["drying_curing"], "mdi:bottle-tonic-outline"),
            curing_card,
        ]
    )


def _build_run_lifecycle_section(
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any]:
    """Build consolidated Run, Energy & Maintenance section."""
    return _grid_section(
        [
            _heading_card(labels["run_lifecycle"], "mdi:chart-box-outline"),
            _full_width_custom_card(
                "custom:kraut-control-run-card",
                growbox=opt_str(name) or DEFAULT_NAME,
                language=language,
            ),
        ]
    )


def _build_energy_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
) -> dict[str, Any] | None:
    """Build dedicated Energy & Cost section with projected run cost."""
    if opt_str(entry.entry_id) is None:
        return None
    coord = _active_coordinator(entry)
    is_mother_run = (
        coord is not None
        and normalize_run_type(coord.stored_state.current_run_metadata.run_type) is RunType.MOTHER
    )
    energy_cards: list[dict[str, object]] = []
    for left, right in _ENERGY_TILE_PAIRS:
        right_label_key = (
            "tile_projected_cost_rolling_30d"
            if is_mother_run and right[0] == "projected_run_electricity_cost"
            else right[1]
        )
        pair = [
            *_tile_if_present(
                entity_reg,
                entry.entry_id,
                left[0],
                label_override=labels[left[1]],
            ),
            *_tile_if_present(
                entity_reg,
                entry.entry_id,
                right[0],
                label_override=labels[right_label_key],
            ),
        ]
        energy_cards.extend(_pack_tile_pair(pair))
    if not energy_cards:
        return None
    power_badges: list[dict[str, object]] = [
        {"type": "entity", "entity": eid}
        for eid in collect_entry_power_sensors(entry)
        if _is_enabled_in_registry(entity_reg, eid)
    ]
    heading = _heading_card(
        labels["energy"],
        "mdi:lightning-bolt-outline",
        badges=power_badges,
    )
    return _grid_section([heading, *energy_cards])


def _build_journal_section(
    *,
    name: str,
    labels: Mapping[str, str],
    language: str,
    column_span: int | None = None,
) -> dict[str, Any]:
    """Build Grow Journal & Photo Timeline section."""
    return _grid_section(
        [
            _heading_card(labels["journal"], "mdi:notebook-edit-outline"),
            _full_width_custom_card(
                "custom:kraut-control-journal-card",
                growbox=opt_str(name) or DEFAULT_NAME,
                language=language,
            ),
        ],
        column_span=column_span,
    )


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
    if force is not True and not _show_field_guide(entry):
        return None
    resolved_lang = normalize_language(language)
    guide_nav = opt_str(
        _resolve_field_guide_nav_path(
            show_guide_tab=show_guide_tab is True,
            standalone=standalone is True,
            sidebar_enabled=sidebar_enabled is True,
        )
    )
    tap_action: dict[str, object] | None = (
        {"action": "navigate", "navigation_path": guide_nav} if guide_nav is not None else None
    )
    heading = _heading_card(
        cockpit_guide_heading(resolved_lang),
        "mdi:book-open-page-variant-outline",
        tap_action=tap_action,
    )
    tip_card = _full_width_custom_card(
        "custom:kraut-control-phase-tip-card",
        growbox=entry_display_name(entry),
        language=resolved_lang,
    )
    if guide_nav is not None:
        tip_card["field_guide_path"] = guide_nav
    return _grid_section([heading, tip_card])


def _build_activity_section(
    *,
    labels: Mapping[str, str],
    language: str,
    scope: str = "growbox",
    growbox: str | None = None,
    room: str | None = None,
    include_linked_lung_room: bool | None = None,
    field_guide_path: str | None = None,
    column_span: int | None = None,
) -> dict[str, Any]:
    """Build unified Control Activity section backed by ``custom:kraut-control-activity-card``."""
    card: dict[str, object] = {
        "type": "custom:kraut-control-activity-card",
        "scope": scope,
        "default_range": "24h",
        "language": normalize_language(language),
        "show_header": False,
        "field_guide_path": opt_str(field_guide_path),
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if (clean_growbox := opt_str(growbox)) is not None:
        card["growbox"] = clean_growbox
    if (clean_room := opt_str(room)) is not None:
        card["room"] = clean_room
    if include_linked_lung_room is not None:
        card["include_linked_lung_room"] = include_linked_lung_room is True
    return _grid_section(
        [
            _heading_card(labels["activity"], "mdi:history"),
            card,
        ],
        column_span=column_span,
    )
