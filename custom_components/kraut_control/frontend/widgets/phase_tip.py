"""Phase-tip widget payload builder for ``kraut_control/phase_tip``."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...coercion import safe_float
from ...const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PROPAGATION_DOME_USED,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
)
from ...i18n import normalize_language, t_section
from ...identifiers import entry_display_name
from ..dashboard.guide_context import (
    _entry_curing_burps,
    _entry_custom_recipe_name,
    _entry_genetics,
    _entry_irrigation_pulses,
    _entry_substrates,
)
from ..field_guide import build_phase_tip_payload, cockpit_guide_heading
from ..schemas import PhaseTipPayload
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)


def build_phase_tip_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> PhaseTipPayload:
    """Build structured + Markdown live phase tip response for ``kraut_control/phase_tip``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)

    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "heading": cockpit_guide_heading(resolved_lang),
            "empty_message": _not_found_empty_message(growbox, labels),
        }

    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    coord = entry.runtime_data.coordinator
    eff_targets = coord.effective_targets()
    payload = build_phase_tip_payload(
        coord.stored_state.active_phase,
        genetics=_entry_genetics(entry),
        substrates=_entry_substrates(entry),
        language=resolved_lang,
        effective_targets=eff_targets,
        custom_recipe_name=_entry_custom_recipe_name(entry),
        autoflower_hours_on=safe_float(
            entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        carbon_filter_installed=bool(
            entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        ),
        propagation_dome_used=bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False)),
        day_leaf_offset_c=safe_float(
            entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        ),
        night_leaf_offset_c=safe_float(
            entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        ),
        irrigation_pulses=_entry_irrigation_pulses(entry),
        curing_burp_thresholds=_entry_curing_burps(entry),
    )
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": entry_display_name(entry),
        "phase": coord.stored_state.active_phase.value,
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "language": payload["language"],
        "heading": payload["heading"],
        "phase_title": payload["phase_title"],
        "custom_recipe_name": payload["custom_recipe_name"],
        "targets_label": payload["targets_label"],
        "targets": payload["targets"],
        "deviates_label": payload["deviates_label"],
        "rec_short": payload["rec_short"],
        "deviations": payload["deviations"],
        "tips": payload["tips"],
        "substrate_tips": payload["substrate_tips"],
        "chapter_label": payload["chapter_label"],
        "chapter_url": payload["chapter_url"],
        "field_guide_path": payload["field_guide_path"],
        "markdown": payload["markdown"],
    }
