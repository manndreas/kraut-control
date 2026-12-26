"""Phase-tip widget payload builder for ``kraut_control/phase_tip``."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant

from ...coercion import opt_float, opt_str, safe_float
from ...const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_GENETICS_TYPE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_PULSE_SECONDS,
    MAX_VALID_RH_PCT,
    MIN_VALID_RH_PCT,
)
from ...coordinator.read_models import entry_genetics
from ...engine.models import SubstrateType
from ...identifiers import custom_recipe_label
from ..dashboard.common import _build_status_alert_configs, _scoped_entity_registry_cache
from ..field_guide import build_phase_tip_payload, cockpit_guide_heading
from ..schemas import PhaseTipPayload
from .common import resolve_widget_context

__all__ = ["build_phase_tip_response"]

_MAX_IRRIGATION_SECONDS: Final = 86_400.0
_VALID_SUBSTRATES: Final[Mapping[str, SubstrateType]] = MappingProxyType(
    {substrate.value: substrate for substrate in SubstrateType}
)


def _safe_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    # Match coordinator/config.py so None or malformed values do not invert AKF/dome baselines.
    return raw if isinstance(raw, bool) else default


def _safe_option_float(raw: object, default: float) -> float:
    """Parse a finite numeric option, falling back to ``default`` and normalizing ``-0.0``."""
    return safe_float(raw, default) + 0.0


def _safe_pulse_seconds(raw: object) -> float:
    """Parse irrigation pulse duration in seconds, matching coordinator clamping."""
    parsed = opt_float(raw)
    if parsed is None:
        return float(DEFAULT_PULSE_SECONDS)
    return min(_MAX_IRRIGATION_SECONDS, max(0.0, parsed)) + 0.0


def _safe_burp_rh(raw: object) -> float:
    """Parse curing jar burp threshold in ``[1, 100] %RH``, matching telemetry validation."""
    parsed = opt_float(raw)
    if parsed is None or not (MIN_VALID_RH_PCT <= parsed <= MAX_VALID_RH_PCT):
        return float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    return parsed


def _parse_substrate(raw: object) -> SubstrateType | None:
    """Parse a configured irrigation substrate token, returning ``None`` when unset or unknown."""
    cleaned = opt_str(raw)
    return _VALID_SUBSTRATES.get(cleaned.lower()) if cleaned is not None else None


def _active_custom_recipe_name(
    recipe_id: str | None,
    custom_recipes: Mapping[str, ConfigSubentry],
) -> str | None:
    """Return the active custom phase recipe display label, or ``None`` if inactive."""
    if recipe_id is None:
        return None
    sub = custom_recipes.get(recipe_id)
    return custom_recipe_label(sub) if sub is not None else None


def _collect_irrigation_context(
    subentries: Sequence[ConfigSubentry],
) -> tuple[list[SubstrateType], list[tuple[str, SubstrateType, float]]]:
    """Extract configured substrates and clamped pulse durations for valid irrigation zones."""
    substrates: list[SubstrateType] = []
    pulses: list[tuple[str, SubstrateType, float]] = []
    for sub in subentries:
        substrate = _parse_substrate(sub.data.get(CONF_SUBSTRATE_TYPE))
        if substrate is None:
            continue
        substrates.append(substrate)
        zone_name = opt_str(sub.data.get(CONF_ZONE_NAME)) or opt_str(sub.title) or sub.subentry_id
        pulses.append((zone_name, substrate, _safe_pulse_seconds(sub.data.get(CONF_PULSE_SECONDS))))
    return substrates, pulses


def _collect_curing_burps(subentries: Sequence[ConfigSubentry]) -> list[tuple[str, float]]:
    """Extract curing container display names and validated burp RH thresholds."""
    return [
        (
            opt_str(sub.data.get(CONF_CONTAINER_NAME)) or opt_str(sub.title) or sub.subentry_id,
            _safe_burp_rh(sub.data.get(CONF_BURP_ALERT_RH_PCT)),
        )
        for sub in subentries
    ]


def build_phase_tip_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> PhaseTipPayload:
    """Build structured live phase tip response for ``kraut_control/phase_tip``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass,
        language=opt_str(language),
        growbox=opt_str(growbox),
        entity_id=opt_str(entity_id),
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
    # Resolve targets live so mid-tick edits and cold boot (coord.data is None) reflect immediately.
    eff_targets = coord.build_effective_targets()
    active_phase = eff_targets.phase
    substrates, irrigation_pulses = _collect_irrigation_context(coord.irrigation_zone_subentries)
    payload = build_phase_tip_payload(
        active_phase,
        genetics=entry_genetics(entry.data.get(CONF_GENETICS_TYPE)),
        substrates=substrates,
        language=resolved_lang,
        effective_targets=eff_targets,
        custom_recipe_name=_active_custom_recipe_name(
            coord.stored_state.custom_recipe_subentry_id,
            coord.custom_recipe_subentries,
        ),
        autoflower_hours_on=_safe_option_float(
            entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        carbon_filter_installed=_safe_bool(
            entry.data.get(CONF_CARBON_FILTER_INSTALLED), DEFAULT_CARBON_FILTER_INSTALLED
        ),
        propagation_dome_used=_safe_bool(entry.options.get(CONF_PROPAGATION_DOME_USED), False),
        day_leaf_offset_c=_safe_option_float(
            entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        ),
        night_leaf_offset_c=_safe_option_float(
            entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        ),
        irrigation_pulses=irrigation_pulses,
        curing_burp_thresholds=_collect_curing_burps(coord.curing_container_subentries),
    )
    nav = ctx.nav_paths()
    # Scope the entity-registry cache so alert lookups scan this entry's entities once, not per alert.
    with _scoped_entity_registry_cache():
        status_alerts = list(
            _build_status_alert_configs(
                ctx.entity_reg,
                entry,
                standalone=True,
                sidebar_enabled=nav.sidebar_enabled,
                journal_path=nav.journal_path,
                devices_path=nav.devices_path,
            )
        )
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "phase": active_phase.value,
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
