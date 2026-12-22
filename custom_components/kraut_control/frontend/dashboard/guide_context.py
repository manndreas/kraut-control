"""Live Field Guide context, phase-tip, and per-tent deviation builders."""

from __future__ import annotations

from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...advisors.ai import available_ai_sections
from ...advisors.setup import evaluate_setup_advisor, serialize_setup_advisor_reports
from ...cameras import resolve_configured_cameras
from ...coercion import safe_float
from ...const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_GENETICS_TYPE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_SHOW_FIELD_GUIDE,
    JOURNAL_CATEGORY_AI_CHECK,
)
from ...engine.models import GeneticsType, SubstrateType
from ...i18n import available_locales, normalize_language, t_section
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ..field_guide import (
    build_field_guide_card_config,
    build_phase_tip_payload,
    cockpit_guide_heading,
    compute_tent_guide_deviations,
)
from ..schemas import PhaseTipPayload
from .common import (
    _build_entry_paths,
    _language_for_hass,
    _loaded_entries,
    _lookup_entity_id,
    _resolve_dashboard_nav_path,
    _resolve_entry,
    _scoped_entity_registry_cache,
    _subview_paths_for,
)

_VALID_GENETICS: Final[dict[str, GeneticsType]] = {g.value: g for g in GeneticsType}
_VALID_SUBSTRATES: Final[dict[str, SubstrateType]] = {s.value: s for s in SubstrateType}

# Slot names are an implicit contract with the frontend field-guide card JS.
_TENT_GUIDE_ENTITY_SLOTS: Final[tuple[tuple[str, str], ...]] = (
    ("status", "status"),
    ("phase", "growth_phase"),
    ("temp", "canopy_temperature"),
    ("rh", "canopy_humidity"),
    ("vpd", "leaf_vpd"),
    ("dp_spread", "dew_point_spread"),
    ("condensation_risk", "condensation_risk"),
    ("dli", "daily_light_integral"),
    ("drying_eq", "drying_equilibrium_ready"),
)

_ZONE_GUIDE_ENTITY_SLOTS: Final[tuple[tuple[str, str], ...]] = (
    ("vwc", "soil_moisture"),
    ("ec", "reservoir_ec"),
    ("ph", "reservoir_ph"),
    ("water_temp", "reservoir_water_temperature"),
)


def _entry_genetics(entry: KrautControlConfigEntry) -> GeneticsType:
    raw = entry.data.get(CONF_GENETICS_TYPE)
    if isinstance(raw, str):
        return _VALID_GENETICS.get(raw, GeneticsType.PHOTOPERIOD)
    return GeneticsType.PHOTOPERIOD


def _entry_substrates(entry: KrautControlConfigEntry) -> list[SubstrateType]:
    substrates: list[SubstrateType] = []
    for irr_sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
        raw = irr_sub.data.get(CONF_SUBSTRATE_TYPE)
        if isinstance(raw, str) and (sub := _VALID_SUBSTRATES.get(raw)) is not None:
            substrates.append(sub)
    return substrates


def _show_field_guide_for_entry(entry: KrautControlConfigEntry) -> bool:
    return bool(entry.options.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE))


def _entry_custom_recipe_name(entry: KrautControlConfigEntry) -> str | None:
    coord = entry.runtime_data.coordinator
    recipe_id = coord.stored_state.custom_recipe_subentry_id
    if recipe_id is not None and (sub := coord.custom_recipe_subentries.get(recipe_id)):
        return str(sub.data.get(CONF_RECIPE_NAME, sub.title))
    return None


def _entry_irrigation_pulses(
    entry: KrautControlConfigEntry,
) -> list[tuple[str, SubstrateType, float]]:
    pulses: list[tuple[str, SubstrateType, float]] = []
    for sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
        raw_sub = sub.data.get(CONF_SUBSTRATE_TYPE)
        if isinstance(raw_sub, str) and (sub_enum := _VALID_SUBSTRATES.get(raw_sub)) is not None:
            zone_name = str(sub.data.get(CONF_ZONE_NAME, sub.title))
            pulse_s = safe_float(sub.data.get(CONF_PULSE_SECONDS), float(DEFAULT_PULSE_SECONDS))
            pulses.append((zone_name, sub_enum, pulse_s))
    return pulses


def _entry_curing_burps(entry: KrautControlConfigEntry) -> list[tuple[str, float]]:
    return [
        (
            str(sub.data.get(CONF_CONTAINER_NAME, sub.title)),
            safe_float(sub.data.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT),
        )
        for sub in entry.runtime_data.coordinator.curing_container_subentries
    ]


def _entry_effective_targets(entry: KrautControlConfigEntry) -> Any:
    return entry.runtime_data.coordinator.effective_targets()


def _entry_guide_deviations(entry: KrautControlConfigEntry) -> list[dict[str, str]]:
    coord = entry.runtime_data.coordinator
    phase = coord.stored_state.active_phase
    genetics = _entry_genetics(entry)
    akf_installed = bool(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )
    dome_used = bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False))
    eff_targets = _entry_effective_targets(entry)
    return compute_tent_guide_deviations(
        phase,
        genetics=genetics,
        effective_targets=eff_targets,
        custom_recipe_name=_entry_custom_recipe_name(entry),
        carbon_filter_installed=akf_installed,
        propagation_dome_used=dome_used,
        day_leaf_offset_c=safe_float(
            entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        ),
        night_leaf_offset_c=safe_float(
            entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        ),
        irrigation_pulses=_entry_irrigation_pulses(entry),
        curing_burp_thresholds=_entry_curing_burps(entry),
    )


def _entry_live_telemetry(entry: KrautControlConfigEntry) -> dict[str, float] | None:
    coord = entry.runtime_data.coordinator
    if coord.data is None:
        return None
    snap = coord.data.snapshot
    gb = snap.growbox
    live: dict[str, float] = {}
    if gb.temperature_c is not None:
        live["air_temp_c"] = round(gb.temperature_c, 1)
    if gb.relative_humidity_pct is not None:
        live["rh_pct"] = round(gb.relative_humidity_pct)
    if gb.temperature_c is not None and gb.leaf_temperature_c is not None:
        live["leaf_offset_c"] = round(gb.leaf_temperature_c - gb.temperature_c, 1)
    else:
        # Without live leaf temp, mirror the controller's configured day/night offset.
        offset_key = (
            CONF_DAY_LEAF_TEMP_OFFSET_C
            if coord.data.result.is_lights_on
            else CONF_NIGHT_LEAF_TEMP_OFFSET_C
        )
        offset_default = (
            DEFAULT_DAY_LEAF_TEMP_OFFSET_C
            if coord.data.result.is_lights_on
            else DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        )
        live["leaf_offset_c"] = round(safe_float(entry.options.get(offset_key), offset_default), 1)
    # Omit dark-period 0 PPFD so the guide's DLI/PPFD calculator isn't seeded with zero.
    if gb.ppfd_umol is not None and gb.ppfd_umol > 0.0:
        live["ppfd"] = round(gb.ppfd_umol)
    if snap.targets.hours_on > 0.0:
        live["hours_on"] = round(snap.targets.hours_on, 1)
    if snap.lung_room is not None:
        if snap.lung_room.temperature_c is not None:
            live["room_temp_c"] = round(snap.lung_room.temperature_c, 1)
        if snap.lung_room.relative_humidity_pct is not None:
            live["room_rh_pct"] = round(snap.lung_room.relative_humidity_pct)
    return live or None


def _collect_zone_guide_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> list[dict[str, Any]]:
    zones: list[dict[str, Any]] = []
    for irr_sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
        z_item: dict[str, Any] = {
            "name": str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)),
            "substrate": str(irr_sub.data.get(CONF_SUBSTRATE_TYPE, "")),
        }
        for slot, key in _ZONE_GUIDE_ENTITY_SLOTS:
            if (
                found := _lookup_entity_id(
                    entity_reg, entry.entry_id, key, subentry_id=irr_sub.subentry_id
                )
            ) is not None:
                z_item[slot] = found
        if any(k in z_item for k in ("vwc", "ec", "ph", "water_temp")):
            zones.append(z_item)
    return zones


def _collect_jar_guide_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> list[dict[str, Any]]:
    jars: list[dict[str, Any]] = []
    for jar_sub in entry.runtime_data.coordinator.curing_container_subentries:
        if (
            jar_rh := _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "curing_jar_humidity",
                subentry_id=jar_sub.subentry_id,
            )
        ) is not None:
            jars.append(
                {
                    "name": str(jar_sub.data.get(CONF_CONTAINER_NAME, jar_sub.title)),
                    "rh": jar_rh,
                    "burp_threshold": safe_float(
                        jar_sub.data.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT
                    ),
                }
            )
    return jars


def _collect_tent_guide_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> dict[str, Any]:
    coord = entry.runtime_data.coordinator
    eid_map: dict[str, Any] = {}
    for slot, key in _TENT_GUIDE_ENTITY_SLOTS:
        if (found := _lookup_entity_id(entity_reg, entry.entry_id, key)) is not None:
            eid_map[slot] = found

    raw_ppfd = entry.options.get(CONF_PPFD_SENSOR)
    if isinstance(raw_ppfd, str) and raw_ppfd.strip():
        eid_map["ppfd"] = raw_ppfd.strip()

    if (lung_sub := coord.lung_room_subentry) is not None:
        for slot, key in (
            ("room_temp", "lung_room_temperature"),
            ("room_rh", "lung_room_humidity"),
        ):
            if (
                found := _lookup_entity_id(
                    entity_reg, entry.entry_id, key, subentry_id=lung_sub.subentry_id
                )
            ) is not None:
                eid_map[slot] = found

    if zones := _collect_zone_guide_entities(entity_reg, entry):
        eid_map["zones"] = zones
    if jars := _collect_jar_guide_entities(entity_reg, entry):
        eid_map["jars"] = jars
    return eid_map


def _build_tent_guide_targets(eff: Any) -> dict[str, Any]:
    targets_dict: dict[str, Any] = {
        "day_temp_c": [eff.day_temp_c.low, eff.day_temp_c.high],
        "night_temp_c": [eff.night_temp_c.low, eff.night_temp_c.high],
        "rh_pct": [eff.target_rh_pct.low, eff.target_rh_pct.high],
        "max_rh_pct": eff.effective_max_rh_pct,
        "dp_spread_c": eff.min_dew_point_spread_c,
        "hours_on": round(eff.hours_on, 1),
    }
    if eff.target_leaf_vpd_kpa is not None:
        targets_dict["vpd_kpa"] = [eff.target_leaf_vpd_kpa.low, eff.target_leaf_vpd_kpa.high]
    if eff.target_dli_mol_m2_d is not None:
        targets_dict["dli"] = [eff.target_dli_mol_m2_d.low, eff.target_dli_mol_m2_d.high]
    if eff.target_ppfd_umol is not None:
        targets_dict["ppfd"] = [round(eff.target_ppfd_umol.low), round(eff.target_ppfd_umol.high)]
    return targets_dict


def _latest_ai_check_summary(entry: KrautControlConfigEntry) -> dict[str, Any] | None:
    """Return compact summary of the latest saved ``ai_check`` journal entry in the active run."""
    journal = entry.runtime_data.coordinator.stored_state.current_run_journal
    for item in reversed(journal):
        if item.category == JOURNAL_CATEGORY_AI_CHECK:
            return {
                "entry_id": item.entry_id,
                "timestamp_utc": item.timestamp_utc.isoformat(),
                "run_day": item.run_day,
                "text": item.text,
            }
    return None


def _build_tent_guide_context(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    journal_view_path: str | None = None,
) -> dict[str, Any]:
    """Build per-tent entity IDs and active effective targets for live Field Guide comparisons."""
    coord = entry.runtime_data.coordinator
    eff = _entry_effective_targets(entry)
    ctx: dict[str, Any] = {
        "entry_id": entry.entry_id,
        "name": entry_display_name(entry),
        "phase": coord.stored_state.active_phase.value,
        "genetics": _entry_genetics(entry).value,
        "substrates": [s.value for s in _entry_substrates(entry)],
        "day_leaf_offset_c": round(
            safe_float(
                entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
            ),
            1,
        ),
        "night_leaf_offset_c": round(
            safe_float(
                entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
            ),
            1,
        ),
        "is_lights_on": bool(coord.data.result.is_lights_on) if coord.data is not None else True,
        "targets": _build_tent_guide_targets(eff),
        "entities": _collect_tent_guide_entities(entity_reg, entry),
    }
    if journal_view_path:
        ctx["journal_view_path"] = journal_view_path
    raw_ai = entry.options.get(CONF_AI_TASK_ENTITY)
    if isinstance(raw_ai, str) and raw_ai.strip():
        ctx["ai_task_entity"] = raw_ai.strip()
        ctx["ai_sections"] = available_ai_sections(entry)
        cam_count = len(resolve_configured_cameras(entry.options))
        if cam_count > 0:
            ctx["camera_count"] = cam_count
        ctx["can_capture_snapshot_now"] = bool(
            cam_count > 0 and coord.camera_capture_block_key() is None
        )
        ctx["dark_period_light_leak_guard"] = bool(eff.dark_period_light_leak_guard)
        ctx["last_ai_check"] = _latest_ai_check_summary(entry)
    if (snap := _entry_live_telemetry(entry)) is not None:
        ctx["snapshot"] = snap
    return ctx


def _build_field_guide_kwargs(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    guide_entries: list[KrautControlConfigEntry],
    *,
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
) -> dict[str, Any]:
    first_entry = guide_entries[0]
    first_subs = _entry_substrates(first_entry)
    built_entries: list[dict[str, Any]] = []
    any_deviations = False
    for e in guide_entries:
        devs = _entry_guide_deviations(e)
        if devs:
            any_deviations = True
        item: dict[str, Any] = {
            "name": entry_display_name(e),
            "phase": e.runtime_data.coordinator.stored_state.active_phase.value,
            "substrates": [s.value for s in _entry_substrates(e)],
        }
        if devs:
            item["deviations"] = devs
        built_entries.append(item)
    # Omit the summary banner for a single growbox with no deviations to avoid redundant clutter.
    active_entries: list[dict[str, Any]] | None = (
        built_entries if (len(guide_entries) >= 2 or any_deviations) else None
    )
    advisor_reports = [
        evaluate_setup_advisor(
            hass,
            e,
            unmet_demand=(
                e.runtime_data.coordinator.data.result.counters.unmet_demand
                if e.runtime_data.coordinator.data is not None
                else e.runtime_data.coordinator.stored_state.counters.unmet_demand
            ),
            role_load=(
                e.runtime_data.coordinator.data.result.counters.role_load
                if e.runtime_data.coordinator.data is not None
                else e.runtime_data.coordinator.stored_state.counters.role_load
            ),
            action_hint_counts=(
                e.runtime_data.coordinator.data.result.counters.action_hints.counts
                if e.runtime_data.coordinator.data is not None
                else e.runtime_data.coordinator.stored_state.counters.action_hints.counts
            ),
            active_phase=e.runtime_data.coordinator.stored_state.active_phase,
            status_entity_id=_lookup_entity_id(entity_reg, e.entry_id, "status"),
        )
        for e in guide_entries
    ]
    all_loaded = _loaded_entries(hass)
    entry_paths = _build_entry_paths(
        all_loaded or guide_entries,
        has_lung_rooms=any(
            e.runtime_data.coordinator.lung_room_subentry is not None
            for e in (all_loaded or guide_entries)
        ),
        show_guide_tab=any(_show_field_guide_for_entry(e) for e in (all_loaded or guide_entries)),
    )
    tent_contexts = [
        _build_tent_guide_context(
            entity_reg,
            e,
            journal_view_path=(
                _resolve_dashboard_nav_path(
                    _subview_paths_for(entry_paths[e.entry_id])[0],
                    standalone=standalone,
                    sidebar_enabled=sidebar_enabled,
                )
                if e.entry_id in entry_paths
                else None
            ),
        )
        for e in guide_entries
    ]
    return {
        "language": language,
        "active_phase": first_entry.runtime_data.coordinator.stored_state.active_phase,
        "active_substrate": first_subs[0] if first_subs else None,
        "active_genetics": _entry_genetics(first_entry),
        "autoflower_hours_on": safe_float(
            first_entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        "carbon_filter_installed": bool(
            first_entry.data.get(
                CONF_CARBON_FILTER_INSTALLED,
                DEFAULT_CARBON_FILTER_INSTALLED,
            )
        ),
        "propagation_dome_used": bool(first_entry.options.get(CONF_PROPAGATION_DOME_USED, False)),
        "active_entries": active_entries,
        "live_telemetry": _entry_live_telemetry(first_entry),
        "tent_contexts": tent_contexts,
        "setup_advisor": serialize_setup_advisor_reports(
            advisor_reports,
            locales=available_locales(),
        ),
    }


def build_field_guide_payload(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
) -> dict[str, Any]:
    """Build live hydration config for standalone ``custom:kraut-control-field-guide-card``."""
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    loaded_entries = _loaded_entries(hass)
    if not loaded_entries:
        return build_field_guide_card_config(language=resolved_lang)
    # Promote the requested growbox to index 0 (default focus) while keeping other tents switchable.
    ordered = list(loaded_entries)
    if growbox and (matched := _resolve_entry(ordered, growbox)) is not None:
        ordered.remove(matched)
        ordered.insert(0, matched)
    entity_reg = er.async_get(hass)
    with _scoped_entity_registry_cache():
        return build_field_guide_card_config(
            **_build_field_guide_kwargs(
                hass,
                entity_reg,
                ordered,
                language=resolved_lang,
            )
        )


def build_phase_tip_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> PhaseTipPayload:
    """Build structured + Markdown live phase tip response for ``kraut_control/phase_tip``."""
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    entry: KrautControlConfigEntry | None = None
    if entity_id and (ent_entry := entity_reg.async_get(entity_id.strip())) is not None:
        entry = next(
            (item for item in loaded_entries if item.entry_id == ent_entry.config_entry_id),
            None,
        )
    if entry is None:
        entry = _resolve_entry(loaded_entries, growbox)

    if entry is None:
        empty_msg = (
            labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
            if growbox and growbox.strip()
            else labels["empty_md"]
        )
        return {
            "found": False,
            "language": resolved_lang,
            "heading": cockpit_guide_heading(resolved_lang),
            "empty_message": empty_msg,
        }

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
        "phase_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase"),
        "status_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "status"),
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
