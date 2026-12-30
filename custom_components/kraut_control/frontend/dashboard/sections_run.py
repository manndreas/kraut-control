"""Irrigation, curing, lifecycle, energy, journal, tip, and activity section builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any, Final

from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.helpers import entity_registry as er

from ...bindings import collect_entry_power_sensors
from ...coercion import is_strict_int, opt_str
from ...const import (
    CONF_SHOW_FIELD_GUIDE,
    DEFAULT_NAME,
    DEFAULT_SHOW_FIELD_GUIDE,
)
from ...engine.models import GrowthPhase, RunType, normalize_run_type
from ...i18n import normalize_language
from ...identifiers import entry_display_name
from ...lung_room_siblings import lung_room_key
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ..field_guide import cockpit_guide_heading
from .common import (
    _LOGBOOK_ROWS,
    _lookup_entity_id,
    _pack_tile_pair,
    _resolve_field_guide_nav_path,
    _tile_if_present,
)

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)
_LOGBOOK_HOURS_TO_SHOW: Final = 24
_ENERGY_TILE_PAIRS: Final[tuple[tuple[tuple[str, str], tuple[str, str]], ...]] = (
    (("run_energy", "tile_run_energy"), ("lifetime_energy", "tile_total_energy")),
    (
        ("run_electricity_cost", "tile_run_cost"),
        ("projected_run_electricity_cost", "tile_projected_cost"),
    ),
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


def _has_valid_subentries(subentries: Sequence[ConfigSubentry]) -> bool:
    """Return True when at least one subentry carries a non-empty identifier."""
    return any(opt_str(sub.subentry_id) is not None for sub in subentries)


def _show_field_guide(entry: KrautControlConfigEntry) -> bool:
    """Return True when the Field Guide option is enabled for ``entry``."""
    raw = entry.options.get(CONF_SHOW_FIELD_GUIDE)
    return raw if isinstance(raw, bool) else DEFAULT_SHOW_FIELD_GUIDE


def _is_enabled_in_registry(entity_reg: er.EntityRegistry, entity_id: str) -> bool:
    """Return False only when ``entity_id`` exists in ``entity_reg`` and is disabled."""
    reg_entry = entity_reg.async_get(entity_id)
    return reg_entry is None or reg_entry.disabled_by is None


def _heading_card(
    heading: str,
    icon: str,
    *,
    tap_action: dict[str, object] | None = None,
    badges: list[dict[str, object]] | None = None,
) -> dict[str, object]:
    """Build a fresh Lovelace title heading card without shared nested dicts."""
    card: dict[str, object] = {
        "type": "heading",
        "heading": heading,
        "heading_style": "title",
        "icon": icon,
    }
    if tap_action is not None:
        card["tap_action"] = tap_action
    if badges:
        card["badges"] = badges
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
    cards: Sequence[dict[str, object]],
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


def _append_logbook_entity(
    entities: list[str],
    seen: set[str],
    entity_reg: er.EntityRegistry,
    raw_entity_id: object,
) -> None:
    """Append a non-empty, enabled, case-insensitively deduplicated entity ID."""
    entity_id = opt_str(raw_entity_id)
    if entity_id is None:
        return
    key = entity_id.lower()
    if key in seen or not _is_enabled_in_registry(entity_reg, entity_id):
        return
    seen.add(key)
    entities.append(entity_id)


def _collect_logbook_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
    shared_room_status_eids: Mapping[str, Sequence[str]],
) -> list[str]:
    """Collect deduplicated, enabled logbook entity IDs for one growbox."""
    entities: list[str] = []
    seen: set[str] = set()
    _append_logbook_entity(
        entities,
        seen,
        entity_reg,
        _lookup_entity_id(entity_reg, entry.entry_id, "status"),
    )
    if (lung_sub := coord.lung_room_subentry) is not None and (
        room_key := opt_str(coord.room_key) or opt_str(lung_room_key(lung_sub))
    ) is not None:
        for room_eid in shared_room_status_eids.get(room_key, ()):
            _append_logbook_entity(entities, seen, entity_reg, room_eid)
    for irr_sub in coord.irrigation_zone_subentries:
        if opt_str(irr_sub.subentry_id) is None:
            continue
        _append_logbook_entity(
            entities,
            seen,
            entity_reg,
            _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "irrigation_status",
                subentry_id=irr_sub.subentry_id,
            ),
        )
    return entities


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


def _build_activity_log_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: Mapping[str, str],
    shared_room_status_eids: Mapping[str, Sequence[str]],
    column_span: int | None = None,
) -> dict[str, Any] | None:
    """Build native Home Assistant 24-hour Activity Log section."""
    if opt_str(entry.entry_id) is None or (coord := _active_coordinator(entry)) is None:
        return None
    logbook_entities = _collect_logbook_entities(
        entity_reg,
        entry,
        coord,
        shared_room_status_eids,
    )
    if not logbook_entities:
        return None
    return _grid_section(
        [
            _heading_card(labels["activity"], "mdi:history"),
            {
                "type": "logbook",
                "entities": logbook_entities,
                "hours_to_show": _LOGBOOK_HOURS_TO_SHOW,
                "grid_options": {"columns": "full", "rows": _LOGBOOK_ROWS},
            },
        ],
        column_span=column_span,
    )
