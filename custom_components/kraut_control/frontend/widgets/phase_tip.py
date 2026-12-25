"""Phase-tip widget payload builder for ``kraut_control/phase_tip``."""

from __future__ import annotations

from typing import cast

from homeassistant.core import HomeAssistant

from ...coercion import safe_float
from ...const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_GENETICS_TYPE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PROPAGATION_DOME_USED,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
)
from ...coordinator.read_models import entry_genetics
from ..dashboard.common import _build_status_alert_configs
from ..dashboard.guide_context import (
    _entry_curing_burps,
    _entry_custom_recipe_name,
    _entry_irrigation_pulses,
    _entry_substrates,
)
from ..field_guide import build_phase_tip_payload, cockpit_guide_heading
from ..schemas import PhaseTipPayload, StatusAlertConfigPayload
from .common import resolve_widget_context


def build_phase_tip_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> PhaseTipPayload:
    """Build structured live phase tip response for ``kraut_control/phase_tip``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "heading": cockpit_guide_heading(resolved_lang),
            "empty_message": empty_msg,
        }

    entry = ctx.entry
    coord = ctx.coordinator
    eff_targets = coord.build_effective_targets()
    payload = build_phase_tip_payload(
        coord.stored_state.active_phase,
        genetics=entry_genetics(entry.data.get(CONF_GENETICS_TYPE)),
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
    nav = ctx.nav_paths()
    status_alerts = cast(
        list[StatusAlertConfigPayload],
        _build_status_alert_configs(
            ctx.entity_reg,
            entry,
            standalone=True,
            sidebar_enabled=nav.sidebar_enabled,
            journal_path=nav.journal_path,
            devices_path=nav.devices_path,
        ),
    )
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "phase": coord.stored_state.active_phase.value,
        "phase_entity_id": ctx.entity_id("growth_phase"),
        "status_entity_id": ctx.entity_id("status"),
        "resume_entity_id": ctx.entity_id("resume_autopilot"),
        "maintenance_pause_ends_entity_id": ctx.entity_id("maintenance_pause_ends_at"),
        "manual_hold_ends_entity_id": ctx.entity_id("manual_hold_ends_at"),
        "status_alerts": status_alerts,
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
        "field_guide_path": nav.field_guide_path,
    }
