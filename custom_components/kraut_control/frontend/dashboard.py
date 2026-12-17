"""Pure-Python Lovelace ``sections`` dashboard generator for KrautControl (ADR-6)."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify
from homeassistant.util.yaml import dump as yaml_dump

from ..ai_advisor import available_ai_sections
from ..const import (
    CAMERA_VIEW_AUTO,
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_NAME,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERA,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DASHBOARD_URL_PATH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_NAME,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_SHOW_FIELD_GUIDE,
    DOMAIN,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
)
from ..engine.models import ControllerStatus, GeneticsType, SubstrateType
from ..i18n import available_locales, format_band, normalize_language, t_section
from ..identifiers import config_entry_unique_id, entity_unique_id
from ..models import KrautControlConfigEntry
from ..setup_advisor import evaluate_setup_advisor, serialize_setup_advisor_reports
from .field_guide import (
    build_field_guide_card_config,
    build_field_guide_view,
    build_phase_tip_markdown,
    build_phase_tip_payload,
    cockpit_guide_heading,
    compute_tent_guide_deviations,
)


def _language_for_hass(hass: HomeAssistant) -> str:
    return normalize_language(getattr(hass.config, "language", "en"))


_VALID_GENETICS: Final[dict[str, GeneticsType]] = {g.value: g for g in GeneticsType}
_VALID_SUBSTRATES: Final[dict[str, SubstrateType]] = {s.value: s for s in SubstrateType}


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
            pulse_s = float(sub.data.get(CONF_PULSE_SECONDS, DEFAULT_PULSE_SECONDS))
            pulses.append((zone_name, sub_enum, pulse_s))
    return pulses


def _entry_curing_burps(entry: KrautControlConfigEntry) -> list[tuple[str, float]]:
    return [
        (
            str(sub.data.get(CONF_CONTAINER_NAME, sub.title)),
            float(sub.data.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT)),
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
        day_leaf_offset_c=float(
            entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C, DEFAULT_DAY_LEAF_TEMP_OFFSET_C)
        ),
        night_leaf_offset_c=float(
            entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C, DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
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
        live["leaf_offset_c"] = round(float(entry.options.get(offset_key, offset_default)), 1)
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


def _build_tent_guide_context(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> dict[str, Any]:
    """Build per-tent entity IDs and active effective targets for live Field Guide comparisons."""
    coord = entry.runtime_data.coordinator
    eff = _entry_effective_targets(entry)
    eid_map: dict[str, Any] = {}
    for slot, key in (
        ("status", "status"),
        ("temp", "canopy_temperature"),
        ("rh", "canopy_humidity"),
        ("vpd", "leaf_vpd"),
        ("dp_spread", "dew_point_spread"),
        ("condensation_risk", "condensation_risk"),
        ("dli", "daily_light_integral"),
        ("drying_eq", "drying_equilibrium_ready"),
    ):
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

    zones: list[dict[str, Any]] = []
    for irr_sub in coord.irrigation_zone_subentries:
        z_item: dict[str, Any] = {
            "name": str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)),
            "substrate": str(irr_sub.data.get(CONF_SUBSTRATE_TYPE, "")),
        }
        for slot, key in (
            ("vwc", "soil_moisture"),
            ("ec", "reservoir_ec"),
            ("ph", "reservoir_ph"),
            ("water_temp", "reservoir_water_temperature"),
        ):
            if (
                found := _lookup_entity_id(
                    entity_reg, entry.entry_id, key, subentry_id=irr_sub.subentry_id
                )
            ) is not None:
                z_item[slot] = found
        if any(k in z_item for k in ("vwc", "ec", "ph", "water_temp")):
            zones.append(z_item)
    if zones:
        eid_map["zones"] = zones

    jars: list[dict[str, Any]] = []
    for jar_sub in coord.curing_container_subentries:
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
                    "burp_threshold": float(
                        jar_sub.data.get(CONF_BURP_ALERT_RH_PCT, DEFAULT_CURING_JAR_BURP_RH_PCT)
                    ),
                }
            )
    if jars:
        eid_map["jars"] = jars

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

    ctx: dict[str, Any] = {
        "entry_id": entry.entry_id,
        "name": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "phase": coord.stored_state.active_phase.value,
        "genetics": _entry_genetics(entry).value,
        "substrates": [s.value for s in _entry_substrates(entry)],
        "day_leaf_offset_c": round(
            float(entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C, DEFAULT_DAY_LEAF_TEMP_OFFSET_C)),
            1,
        ),
        "night_leaf_offset_c": round(
            float(
                entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C, DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
            ),
            1,
        ),
        "is_lights_on": bool(coord.data.result.is_lights_on) if coord.data is not None else True,
        "targets": targets_dict,
        "entities": eid_map,
    }
    raw_ai = entry.options.get(CONF_AI_TASK_ENTITY)
    if isinstance(raw_ai, str) and raw_ai.strip():
        ctx["ai_task_entity"] = raw_ai.strip()
        ctx["ai_sections"] = available_ai_sections(entry)
    if (snap := _entry_live_telemetry(entry)) is not None:
        ctx["snapshot"] = snap
    return ctx


def status_tile_color(status: ControllerStatus | None) -> str:
    """Return a truthful Lovelace tile accent color for ``status``."""
    if status in (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        ControllerStatus.FAULT_EMPTY_TANK,
    ):
        return "red"
    if status is ControllerStatus.MANUAL_OVERRIDE:
        return "orange"
    if status in (
        ControllerStatus.OUT_OF_RANGE,
        ControllerStatus.PAUSED_MAINTENANCE,
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_WINDOW_OPEN,
        ControllerStatus.INSPECTION_LIGHT,
    ):
        return "amber"
    if status in (
        ControllerStatus.COOLING_PASSIVE,
        ControllerStatus.COOLING_ACTIVE,
        ControllerStatus.HEATING,
        ControllerStatus.HUMIDIFYING,
        ControllerStatus.DEHUMIDIFYING,
        ControllerStatus.PRE_DARK_PURGE,
    ):
        return "blue"
    if status is ControllerStatus.ADVISOR_OBSERVING:
        return "cyan"
    if status is ControllerStatus.STANDBY:
        return "grey"
    return "green"


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    return [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and getattr(entry, "runtime_data", None) is not None
    ]


def _resolve_entry(
    entries: list[KrautControlConfigEntry],
    growbox: str | None,
) -> KrautControlConfigEntry | None:
    """Resolve a growbox ConfigEntry by entry_id, case-insensitive name, or slug."""
    if not entries:
        return None
    if growbox is None or not growbox.strip():
        return entries[0]
    needle = growbox.strip()
    needle_lower = needle.lower()
    needle_slug = slugify(needle)
    for entry in entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        if entry.entry_id == needle or name.lower() == needle_lower or slugify(name) == needle_slug:
            return entry
    return None


def _build_shared_room_status_eids(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
) -> dict[str, list[str]]:
    shared_room_status_eids: dict[str, list[str]] = {}
    for entry in loaded_entries:
        if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is None:
            continue
        room_key = config_entry_unique_id(str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)))
        if (
            lr_eid := _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "lung_room_status",
                subentry_id=lung_sub.subentry_id,
            )
        ) is not None:
            shared_room_status_eids.setdefault(room_key, []).append(lr_eid)
    return shared_room_status_eids


def _subview_paths_for(view_path: str) -> tuple[str, str]:
    """Return the Journal and Devices subview URL paths for a growbox view path."""
    return (f"{view_path}-journal", f"{view_path}-devices")


def _paths_available(base: str, used_paths: set[str]) -> bool:
    journal_p, devices_p = _subview_paths_for(base)
    return base not in used_paths and journal_p not in used_paths and devices_p not in used_paths


def _build_entry_paths(
    loaded_entries: list[KrautControlConfigEntry],
    *,
    has_lung_rooms: bool,
    show_guide_tab: bool,
) -> dict[str, str]:
    used_paths: set[str] = set()
    if len(loaded_entries) >= 2:
        used_paths.add("overview")
    if has_lung_rooms:
        used_paths.add(LUNG_ROOMS_VIEW_PATH)
    if show_guide_tab:
        used_paths.add(FIELD_GUIDE_VIEW_PATH)

    entry_paths: dict[str, str] = {}
    for entry in loaded_entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        base_path = slugify(name) or entry.entry_id.lower()
        if _paths_available(base_path, used_paths):
            view_path = base_path
        else:
            suffix_candidate = f"{base_path}-{entry.entry_id[-6:].lower()}"
            view_path = (
                suffix_candidate
                if _paths_available(suffix_candidate, used_paths)
                else f"{base_path}-{entry.entry_id.lower()}"
            )
        journal_p, devices_p = _subview_paths_for(view_path)
        used_paths.update((view_path, journal_p, devices_p))
        entry_paths[entry.entry_id] = view_path
    return entry_paths


def _build_field_guide_kwargs(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    guide_entries: list[KrautControlConfigEntry],
    *,
    language: str,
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
            "name": str(e.data.get(CONF_NAME, e.title or DEFAULT_NAME)),
            "phase": e.runtime_data.coordinator.stored_state.active_phase.value,
            "substrates": [s.value for s in _entry_substrates(e)],
        }
        if devs:
            item["deviations"] = devs
        built_entries.append(item)
    active_entries: list[dict[str, Any]] | None = (
        built_entries if (len(guide_entries) >= 2 or any_deviations) else None
    )
    advisor_reports = [
        evaluate_setup_advisor(
            hass,
            e,
            unmet_demand=e.runtime_data.coordinator.stored_state.counters.unmet_demand,
            active_phase=e.runtime_data.coordinator.stored_state.active_phase,
            status_entity_id=_lookup_entity_id(entity_reg, e.entry_id, "status"),
        )
        for e in guide_entries
    ]
    tent_contexts = [_build_tent_guide_context(entity_reg, e) for e in guide_entries]
    return {
        "language": language,
        "active_phase": first_entry.runtime_data.coordinator.stored_state.active_phase,
        "active_substrate": first_subs[0] if first_subs else None,
        "active_genetics": _entry_genetics(first_entry),
        "autoflower_hours_on": float(
            first_entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON)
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


def build_dashboard_config(
    hass: HomeAssistant,
    *,
    language: str | None = None,
) -> dict[str, Any]:
    """Generate a complete Home Assistant ``sections`` Lovelace configuration.

    Produces:
    - A **Multi-Tent Overview** tab whenever ``>= 2`` growboxes are loaded.
    - One capability-tailored ``sections`` tab per loaded growbox using native
      Home Assistant cards (``heading`` with badges, interactive ``tile``s,
      conditional alert ``visibility``, ``gauge``, decoupled ``sensor``
      sparklines, live linked actuators, and optional ``picture-entity``).
    """
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    entity_reg = er.async_get(hass)
    loaded_entries = _loaded_entries(hass)

    if not loaded_entries:
        return {
            "title": "KrautControl",
            "views": [
                {
                    "type": "sections",
                    "title": "KrautControl",
                    "path": DASHBOARD_URL_PATH,
                    "max_columns": 2,
                    "sections": [
                        {
                            "type": "grid",
                            "cards": [
                                {
                                    "type": "markdown",
                                    "content": labels["empty_md"],
                                }
                            ],
                        }
                    ],
                }
            ],
        }

    has_lung_rooms = any(
        entry.runtime_data.coordinator.lung_room_subentry is not None for entry in loaded_entries
    )
    show_guide_tab = any(_show_field_guide_for_entry(entry) for entry in loaded_entries)
    entry_paths = _build_entry_paths(
        loaded_entries,
        has_lung_rooms=has_lung_rooms,
        show_guide_tab=show_guide_tab,
    )

    views: list[dict[str, Any]] = []
    with _scoped_entity_registry_cache():
        if len(loaded_entries) >= 2:
            views.append(
                _build_multi_tent_overview_view(
                    entity_reg,
                    loaded_entries,
                    entry_paths=entry_paths,
                    labels=labels,
                )
            )

        shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)

        for entry in loaded_entries:
            v_path = entry_paths[entry.entry_id]
            views.append(
                _build_growbox_view(
                    entity_reg,
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                )
            )
            views.append(
                _build_growbox_journal_subview(
                    entity_reg,
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                    shared_room_status_eids=shared_room_status_eids,
                )
            )
            views.append(
                _build_growbox_devices_subview(
                    entity_reg,
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                )
            )

        if has_lung_rooms:
            views.append(
                _build_lung_rooms_view(
                    entity_reg,
                    loaded_entries,
                    labels=labels,
                    language=resolved_lang,
                    shared_room_status_eids=shared_room_status_eids,
                )
            )

        if show_guide_tab:
            guide_entries = [e for e in loaded_entries if _show_field_guide_for_entry(e)]
            views.append(
                build_field_guide_view(
                    **_build_field_guide_kwargs(
                        hass,
                        entity_reg,
                        guide_entries,
                        language=resolved_lang,
                    )
                )
            )

    return {
        "title": "KrautControl",
        "views": views,
    }


def _fallback_grid_section(markdown: str) -> dict[str, Any]:
    return {
        "type": "grid",
        "cards": [
            {
                "type": "markdown",
                "content": markdown,
            }
        ],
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
) -> dict[str, Any]:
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
    eff_targets = coord.data.snapshot.targets if coord.data is not None else None
    payload = build_phase_tip_payload(
        coord.stored_state.active_phase,
        genetics=_entry_genetics(entry),
        substrates=_entry_substrates(entry),
        language=resolved_lang,
        effective_targets=eff_targets,
        custom_recipe_name=_entry_custom_recipe_name(entry),
        autoflower_hours_on=float(
            entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON)
        ),
        carbon_filter_installed=bool(
            entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        ),
        propagation_dome_used=bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False)),
        day_leaf_offset_c=float(
            entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C, DEFAULT_DAY_LEAF_TEMP_OFFSET_C)
        ),
        night_leaf_offset_c=float(
            entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C, DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C)
        ),
        irrigation_pulses=_entry_irrigation_pulses(entry),
        curing_burp_thresholds=_entry_curing_burps(entry),
    )
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "phase": coord.stored_state.active_phase.value,
        "phase_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase"),
        "status_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "status"),
        **payload,
    }


def build_view_config(
    hass: HomeAssistant,
    *,
    view: str = "growbox",
    growbox: str | None = None,
    language: str | None = None,
) -> dict[str, Any]:
    """Generate a single Lovelace ``sections`` view for ``ll-strategy-view-kraut-control``."""
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    view_key = view.strip().lower().replace("-", "_") if view else "growbox"
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    if view_key == "field_guide":
        if loaded_entries:
            ordered = list(loaded_entries)
            if growbox and (matched := _resolve_entry(ordered, growbox)) is not None:
                ordered.remove(matched)
                ordered.insert(0, matched)
            return build_field_guide_view(
                **_build_field_guide_kwargs(hass, entity_reg, ordered, language=resolved_lang)
            )
        return build_field_guide_view(language=resolved_lang)

    if not loaded_entries:
        return {
            "type": "sections",
            "title": "KrautControl",
            "path": DASHBOARD_URL_PATH,
            "max_columns": 2,
            "sections": [_fallback_grid_section(labels["empty_md"])],
        }

    has_lung_rooms = any(
        entry.runtime_data.coordinator.lung_room_subentry is not None for entry in loaded_entries
    )
    show_guide_tab = any(_show_field_guide_for_entry(entry) for entry in loaded_entries)
    entry_paths = _build_entry_paths(
        loaded_entries,
        has_lung_rooms=has_lung_rooms,
        show_guide_tab=show_guide_tab,
    )
    shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)

    if view_key == "overview":
        return _build_multi_tent_overview_view(
            entity_reg,
            loaded_entries,
            entry_paths=entry_paths,
            labels=labels,
        )

    if view_key == "lung_rooms":
        if not has_lung_rooms:
            return {
                "type": "sections",
                "title": labels["lung_rooms_tab"],
                "path": LUNG_ROOMS_VIEW_PATH,
                "max_columns": 2,
                "sections": [_fallback_grid_section(labels["strategy_no_lung_rooms"])],
            }
        return _build_lung_rooms_view(
            entity_reg,
            loaded_entries,
            labels=labels,
            language=resolved_lang,
            shared_room_status_eids=shared_room_status_eids,
        )

    if view_key in ("growbox", "journal", "devices"):
        entry = _resolve_entry(loaded_entries, growbox)
        if entry is None:
            return {
                "type": "sections",
                "title": "KrautControl",
                "path": DASHBOARD_URL_PATH,
                "max_columns": 2,
                "sections": [
                    _fallback_grid_section(
                        labels["strategy_growbox_not_found"].format(growbox=(growbox or "").strip())
                    )
                ],
            }
        v_path = entry_paths[entry.entry_id]
        if view_key == "journal":
            return _build_growbox_journal_subview(
                entity_reg,
                entry,
                view_path=v_path,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
            )
        if view_key == "devices":
            return _build_growbox_devices_subview(
                entity_reg,
                entry,
                view_path=v_path,
                labels=labels,
                language=resolved_lang,
            )
        return _build_growbox_view(
            entity_reg,
            entry,
            view_path=v_path,
            labels=labels,
            language=resolved_lang,
        )

    return {
        "type": "sections",
        "title": "KrautControl",
        "path": DASHBOARD_URL_PATH,
        "max_columns": 2,
        "sections": [_fallback_grid_section(labels["strategy_unknown_view"].format(view=view_key))],
    }


def build_section_config(
    hass: HomeAssistant,
    *,
    section: str = "cockpit",
    growbox: str | None = None,
    room: str | None = None,
    language: str | None = None,
) -> dict[str, Any]:
    """Generate a single Lovelace ``grid`` section for ``ll-strategy-section-kraut-control``."""
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    section_key = section.strip().lower().replace("-", "_") if section else "cockpit"
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    if section_key == "field_guide":
        return {
            "type": "grid",
            "column_span": 2,
            "cards": [
                build_field_guide_payload(
                    hass,
                    language=resolved_lang,
                    growbox=growbox,
                )
            ],
        }

    if not loaded_entries:
        return _fallback_grid_section(labels["empty_md"])

    shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)

    if section_key == "lung_room":
        lung_entries = [
            e for e in loaded_entries if e.runtime_data.coordinator.lung_room_subentry is not None
        ]
        if not lung_entries:
            return _fallback_grid_section(labels["strategy_no_lung_rooms"])
        target_entries = lung_entries
        if room and room.strip():
            room_needle = room.strip().lower()
            room_slug = slugify(room.strip())
            matched_room = [
                e
                for e in lung_entries
                if (lr := e.runtime_data.coordinator.lung_room_subentry) is not None
                and (
                    str(lr.data.get(CONF_ROOM_NAME, lr.title)).lower() == room_needle
                    or slugify(str(lr.data.get(CONF_ROOM_NAME, lr.title))) == room_slug
                )
            ]
            if not matched_room:
                return _fallback_grid_section(
                    labels["strategy_growbox_not_found"].format(growbox=room.strip())
                )
            target_entries = matched_room
        elif growbox and (gb_entry := _resolve_entry(lung_entries, growbox)) is not None:
            gb_room_key = gb_entry.runtime_data.coordinator.room_key
            target_entries = [
                e
                for e in lung_entries
                if gb_room_key is None or e.runtime_data.coordinator.room_key == gb_room_key
            ]
        else:
            first_room_key = lung_entries[0].runtime_data.coordinator.room_key
            target_entries = [
                e
                for e in lung_entries
                if first_room_key is None or e.runtime_data.coordinator.room_key == first_room_key
            ]
        with _scoped_entity_registry_cache():
            lung_view = _build_lung_rooms_view(
                entity_reg,
                target_entries,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
                include_activity=False,
                show_single_room_heading=True,
            )
        merged_cards: list[dict[str, Any]] = []
        for sec in lung_view["sections"]:
            merged_cards.extend(list(sec.get("cards") or ()))
        return {"type": "grid", "cards": merged_cards}

    entry = _resolve_entry(loaded_entries, growbox)
    if entry is None:
        return _fallback_grid_section(
            labels["strategy_growbox_not_found"].format(growbox=(growbox or "").strip())
        )

    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    built: dict[str, Any] | None
    if section_key == "cockpit":
        built = _build_cockpit_section(entity_reg, entry, name=name, labels=labels, show_name=True)
    elif section_key == "canopy":
        built = _build_canopy_physics_section(
            entity_reg, entry, labels=labels, language=resolved_lang
        )
    elif section_key == "lighting":
        built = _build_lighting_section(
            entity_reg, entry, name=name, labels=labels, language=resolved_lang
        )
    elif section_key == "light_cycle":
        built = _build_light_cycle_section(entry, name=name, labels=labels, language=resolved_lang)
    elif section_key == "airflow":
        built = _build_airflow_section(entity_reg, entry, labels=labels)
    elif section_key == "actuators":
        built = _build_actuators_section(entry, name=name, labels=labels, language=resolved_lang)
    elif section_key == "offsets":
        built = _build_fine_offsets_section(entity_reg, entry, labels=labels)
    elif section_key == "irrigation":
        built = _build_irrigation_section(entity_reg, entry, labels=labels)
    elif section_key == "drying_curing":
        built = _build_drying_and_curing_section(entity_reg, entry, labels=labels)
    elif section_key == "telemetry":
        built = _build_run_lifecycle_section(entity_reg, entry, name=name, labels=labels)
    elif section_key == "energy":
        built = _build_energy_section(entity_reg, entry, labels=labels)
    elif section_key == "journal":
        built = _build_journal_section(name=name, labels=labels, language=resolved_lang)
    elif section_key == "phase_tip":
        built = _build_field_guide_tip_section(entry, language=resolved_lang, force=True)
    elif section_key == "activity":
        built = _build_activity_log_section(
            entity_reg,
            entry,
            labels=labels,
            shared_room_status_eids=shared_room_status_eids,
        )
    else:
        return _fallback_grid_section(
            labels["strategy_unknown_section"].format(section=section_key)
        )

    if built is None:
        return _fallback_grid_section(
            labels["strategy_section_empty"].format(section=section_key, growbox=name)
        )
    return built


def export_dashboard_yaml(hass: HomeAssistant) -> str:
    """Serialize ``build_dashboard_config(hass)`` into clean user-editable YAML."""
    config = build_dashboard_config(hass)
    return yaml_dump(config)


_ENTITY_REG_CACHE: ContextVar[dict[tuple[int, str], dict[str, er.RegistryEntry]] | None] = (
    ContextVar("kraut_control_dashboard_er_cache", default=None)
)


@contextmanager
def _scoped_entity_registry_cache() -> Iterator[None]:
    token = _ENTITY_REG_CACHE.set({})
    try:
        yield
    finally:
        _ENTITY_REG_CACHE.reset(token)


def _lookup_entity_entry(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> er.RegistryEntry | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    cache = _ENTITY_REG_CACHE.get()
    if cache is not None:
        cache_key = (id(entity_reg), entry_id)
        by_uid = cache.get(cache_key)
        if by_uid is None:
            by_uid = {
                item.unique_id: item
                for item in er.async_entries_for_config_entry(entity_reg, entry_id)
                if item.disabled_by is None
            }
            cache[cache_key] = by_uid
        return by_uid.get(uid)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid and item.disabled_by is None:
            return item
    return None


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> str | None:
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    return item.entity_id if item is not None else None


def _short_entity_name(
    item: er.RegistryEntry,
    *,
    label_override: str | None = None,
) -> str | None:
    if isinstance(item.name, str) and item.name.strip():
        return item.name.strip()
    if label_override is not None:
        return label_override
    return (
        item.original_name.strip()
        if isinstance(item.original_name, str) and item.original_name.strip()
        else None
    )


_NUMERIC_INPUT_FEATURE: list[dict[str, Any]] = [{"type": "numeric-input", "style": "buttons"}]
_LOGBOOK_ROWS = 8


def _set_tile_columns(card: dict[str, Any], columns: int | str) -> None:
    """Assign explicit 12-column grid width while preserving existing ``rows``."""
    raw_opts = card.get("grid_options")
    rows = raw_opts.get("rows", "auto") if isinstance(raw_opts, dict) else "auto"
    card["grid_options"] = {"columns": columns, "rows": rows}


def _pack_tile_pair(cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep a semantic pair side-by-side (6+6), or full-width when only one side exists."""
    if len(cards) == 2:
        _set_tile_columns(cards[0], 6)
        _set_tile_columns(cards[1], 6)
    elif len(cards) == 1:
        _set_tile_columns(cards[0], "full")
    return cards


def _pack_variable_tiles(cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Pack a variable-length tile list so the trailing row always ends at column offset 0."""
    for card in cards:
        _set_tile_columns(card, 6)
    if len(cards) % 2 == 1:
        _set_tile_columns(cards[-1], "full")
    return cards


def _tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    features: list[dict[str, Any]] | None = None,
    visibility: list[dict[str, Any]] | None = None,
    state_content: list[str] | None = None,
    label_override: str | None = None,
    vertical: bool = False,
    tap_action: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    if item is None:
        return []
    card: dict[str, Any] = {"type": "tile", "entity": item.entity_id}
    if (short_name := _short_entity_name(item, label_override=label_override)) is not None:
        card["name"] = short_name
    if color is not None:
        card["color"] = color
    if vertical:
        card["vertical"] = True
    if state_content is not None:
        card["state_content"] = state_content
    if features is not None:
        card["features"] = features
    if columns is not None:
        card["grid_options"] = {"columns": columns, "rows": "auto"}
    if visibility is not None:
        card["visibility"] = visibility
    if tap_action is not None:
        card["tap_action"] = tap_action
    return [card]


def _button_tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    visibility: list[dict[str, Any]] | None = None,
    confirmation_text: str | None = None,
    label_override: str | None = None,
) -> list[dict[str, Any]]:
    """Build an action-ready ``button.*`` tile without ``Unknown`` / last-pressed clutter."""
    cards = _tile_if_present(
        entity_reg,
        entry_id,
        key,
        subentry_id=subentry_id,
        color=color,
        columns=columns,
        visibility=visibility,
        label_override=label_override,
    )
    if not cards:
        return []
    card = cards[0]
    press_action: dict[str, Any] = {
        "action": "perform-action",
        "perform_action": "button.press",
        "target": {"entity_id": card["entity"]},
    }
    if confirmation_text is not None:
        press_action["confirmation"] = {"text": confirmation_text}
    card["hide_state"] = True
    card["tap_action"] = dict(press_action)
    card["icon_tap_action"] = dict(press_action)
    return [card]


def _heading_badges(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    keys: tuple[str, ...],
    *,
    subentry_id: str | None = None,
) -> list[dict[str, Any]]:
    badges: list[dict[str, Any]] = []
    for key in keys:
        eid = _lookup_entity_id(entity_reg, entry_id, key, subentry_id=subentry_id)
        if eid is not None:
            badges.append({"type": "entity", "entity": eid})
    return badges


def _camera_entity_id(entry: KrautControlConfigEntry) -> str | None:
    raw = entry.options.get(CONF_TENT_CAMERA)
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _build_camera_card(
    entry: KrautControlConfigEntry,
    *,
    is_overview: bool,
) -> dict[str, Any] | None:
    """Build a native Home Assistant ``picture-entity`` camera card."""
    cam_id = _camera_entity_id(entry)
    if cam_id is None:
        return None
    cam_view = (
        CAMERA_VIEW_AUTO
        if is_overview
        else str(entry.options.get(CONF_CAMERA_VIEW, DEFAULT_CAMERA_VIEW))
    )
    return {
        "type": "picture-entity",
        "entity": cam_id,
        "camera_view": cam_view,
        "show_state": False,
        "show_name": False,
        "aspect_ratio": "16:9",
    }


def _build_status_tiles(
    entity_reg: er.EntityRegistry,
    entry_id: str,
) -> list[dict[str, Any]]:
    """Build the multi-line reactive controller status card (W-01)."""
    status_eid = _lookup_entity_id(entity_reg, entry_id, "status")
    if status_eid is None:
        return []
    card: dict[str, Any] = {
        "type": "custom:kraut-control-status-card",
        "entity": status_eid,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if (resume_eid := _lookup_entity_id(entity_reg, entry_id, "resume_autopilot")) is not None:
        card["resume_entity"] = resume_eid
    return [card]


def _build_tent_alert_tiles(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    include_irrigation: bool = False,
) -> list[dict[str, Any]]:
    """Build conditional P0/P1 safety & diagnostic alert tiles (0 px when healthy)."""
    alerts: list[dict[str, Any]] = []
    for key, color, st_content in (
        ("dark_period_light_leak", "red", None),
        ("device_fault", "red", ["state", "fault_summary"]),
        ("sensor_degraded", "orange", None),
        ("condensation_risk", "red", None),
    ):
        if (eid := _lookup_entity_id(entity_reg, entry.entry_id, key)) is not None:
            alerts.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    key,
                    color=color,
                    columns="full",
                    state_content=st_content,
                    visibility=[{"condition": "state", "entity": eid, "state": "on"}],
                )
            )
    if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is not None and (
        room_mold_eid := _lookup_entity_id(
            entity_reg,
            entry.entry_id,
            "lung_room_mold_risk",
            subentry_id=lung_sub.subentry_id,
        )
    ) is not None:
        alerts.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "lung_room_mold_risk",
                subentry_id=lung_sub.subentry_id,
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": room_mold_eid, "state": "on"}],
                tap_action={
                    "action": "navigate",
                    "navigation_path": LUNG_ROOMS_VIEW_PATH,
                },
            )
        )
    if include_irrigation:
        for irr_sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
            sid = irr_sub.subentry_id
            if (
                lock_eid := _lookup_entity_id(
                    entity_reg, entry.entry_id, "irrigation_lockout", subentry_id=sid
                )
            ) is not None:
                alerts.extend(
                    _tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "irrigation_lockout",
                        subentry_id=sid,
                        color="red",
                        columns="full",
                        visibility=[{"condition": "state", "entity": lock_eid, "state": "on"}],
                    )
                )
    return alerts


def _build_multi_tent_overview_view(
    entity_reg: er.EntityRegistry,
    entries: list[KrautControlConfigEntry],
    *,
    entry_paths: dict[str, str],
    labels: dict[str, str],
) -> dict[str, Any]:
    sections: list[dict[str, Any]] = []
    for entry in entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        heading_card: dict[str, Any] = {
            "type": "heading",
            "heading": name,
            "heading_style": "title",
            "icon": "mdi:greenhouse",
            "tap_action": {
                "action": "navigate",
                "navigation_path": entry_paths[entry.entry_id],
            },
        }
        badges = _heading_badges(
            entity_reg,
            entry.entry_id,
            ("leaf_vpd", "phase_day"),
        )
        if badges:
            heading_card["badges"] = badges

        cards: list[dict[str, Any]] = [heading_card]
        cards.extend(_build_status_tiles(entity_reg, entry.entry_id))
        cards.extend(_build_tent_alert_tiles(entity_reg, entry, include_irrigation=True))
        for key, label_key in (
            ("canopy_temperature", "tile_temp"),
            ("canopy_humidity", "tile_humidity"),
            ("leaf_vpd", None),
        ):
            cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    key,
                    columns=4,
                    vertical=True,
                    label_override=labels[label_key] if label_key is not None else None,
                )
            )
        cards.extend(
            _pack_tile_pair(
                [
                    *_tile_if_present(entity_reg, entry.entry_id, "operating_mode", color="teal"),
                    *_tile_if_present(entity_reg, entry.entry_id, "growth_phase", color="green"),
                ]
            )
        )
        if (cam_card := _build_camera_card(entry, is_overview=True)) is not None:
            cards.append(cam_card)
        sections.append({"type": "grid", "cards": cards})

    return {
        "type": "sections",
        "title": labels["all_growboxes"],
        "path": "overview",
        "icon": "mdi:sprout",
        "show_icon_and_title": True,
        "max_columns": 3,
        "sections": sections,
    }


def _external_entity_tile(
    entity_id: str,
    *,
    color: str | None = None,
    columns: int | str | None = None,
) -> dict[str, Any]:
    """Build a native tile for an external hardware/contact entity using HA's full friendly_name."""
    card: dict[str, Any] = {"type": "tile", "entity": entity_id}
    if color is not None:
        card["color"] = color
    if columns is not None:
        card["grid_options"] = {"columns": columns, "rows": "auto"}
    return card


def _build_lung_rooms_view(
    entity_reg: er.EntityRegistry,
    entries: list[KrautControlConfigEntry],
    *,
    labels: dict[str, str],
    language: str,
    shared_room_status_eids: dict[str, list[str]],
    include_activity: bool = True,
    show_single_room_heading: bool = False,
) -> dict[str, Any]:
    """Build a capability-gated, room-key-deduplicated Lung Room(s) dashboard tab."""
    groups: dict[str, list[tuple[KrautControlConfigEntry, Any]]] = {}
    for entry in entries:
        lung_sub = entry.runtime_data.coordinator.lung_room_subentry
        if lung_sub is None:
            continue
        room_key = config_entry_unique_id(str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)))
        groups.setdefault(room_key, []).append((entry, lung_sub))

    sections: list[dict[str, Any]] = []
    single_room_title: str | None = None
    multi_room = len(groups) > 1 or show_single_room_heading
    for room_key, members in groups.items():
        primary_entry, primary_sub = members[0]
        psid = primary_sub.subentry_id
        room_title = str(primary_sub.data.get(CONF_ROOM_NAME, primary_sub.title))
        single_room_title = room_title
        primary_tent_name = str(
            primary_entry.data.get(CONF_NAME, primary_entry.title or DEFAULT_NAME)
        )
        tent_names = ", ".join(
            str(e.data.get(CONF_NAME, e.title or DEFAULT_NAME)) for e, _ in members
        )

        # 1) Arbiter Status, Mold Alert, Participating Tents, Window Contacts & Activity
        status_heading: dict[str, Any] = {
            "type": "heading",
            "heading": room_title if multi_room else labels["lung_room_overview"],
            "heading_style": "title",
            "icon": "mdi:home-thermometer-outline",
        }

        status_cards: list[dict[str, Any]] = [status_heading]
        status_cards.extend(
            _tile_if_present(
                entity_reg,
                primary_entry.entry_id,
                "lung_room_status",
                subentry_id=psid,
                color="blue",
                columns="full",
            )
        )
        if (
            mold_eid := _lookup_entity_id(
                entity_reg, primary_entry.entry_id, "lung_room_mold_risk", subentry_id=psid
            )
        ) is not None:
            status_cards.extend(
                _tile_if_present(
                    entity_reg,
                    primary_entry.entry_id,
                    "lung_room_mold_risk",
                    subentry_id=psid,
                    color="red",
                    columns="full",
                    visibility=[{"condition": "state", "entity": mold_eid, "state": "on"}],
                )
            )
        status_cards.append(
            {
                "type": "markdown",
                "content": labels["lung_room_tents"].format(tents=tent_names),
            }
        )
        window_cards: list[dict[str, Any]] = []
        raw_windows = primary_sub.data.get(CONF_WINDOW_SENSORS)
        if isinstance(raw_windows, (list, tuple)):
            for win_eid in raw_windows:
                if isinstance(win_eid, str) and win_eid.strip():
                    window_cards.append(_external_entity_tile(win_eid.strip()))
        status_cards.extend(_pack_variable_tiles(window_cards))
        if include_activity and (room_logbook_eids := shared_room_status_eids.get(room_key)):
            status_cards.extend(
                [
                    {
                        "type": "heading",
                        "heading": labels["activity"],
                        "heading_style": "title",
                        "icon": "mdi:history",
                    },
                    {
                        "type": "logbook",
                        "entities": list(room_logbook_eids),
                        "hours_to_show": 24,
                        "grid_options": {"columns": "full", "rows": _LOGBOOK_ROWS},
                    },
                ]
            )
        sections.append({"type": "grid", "cards": status_cards})

        # 2) Room Climate Telemetry & 24 h History (no duplicate temp/RH tiles)
        climate_cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": labels["lung_room_climate"],
                "heading_style": "title",
                "icon": "mdi:thermometer-lines",
            }
        ]
        for spark_key, label_key in (
            ("lung_room_temperature", "tile_temp"),
            ("lung_room_humidity", "tile_humidity"),
        ):
            if (
                spark_item := _lookup_entity_entry(
                    entity_reg, primary_entry.entry_id, spark_key, subentry_id=psid
                )
            ) is not None:
                spark_card: dict[str, Any] = {
                    "type": "sensor",
                    "entity": spark_item.entity_id,
                    "graph": "line",
                    "hours_to_show": 24,
                    "detail": 2,
                    "grid_options": {"columns": 6, "rows": 2},
                }
                if (
                    short_name := _short_entity_name(spark_item, label_override=labels[label_key])
                ) is not None:
                    spark_card["name"] = short_name
                climate_cards.append(spark_card)
        diag_tiles: list[dict[str, Any]] = []
        for lkey, llabel in (
            ("lung_room_vpd", None),
            ("lung_room_dew_point", None),
            ("lung_room_absolute_humidity", "tile_abs_humidity"),
            ("lung_room_moisture_delta", "tile_moisture_delta"),
        ):
            diag_tiles.extend(
                _tile_if_present(
                    entity_reg,
                    primary_entry.entry_id,
                    lkey,
                    subentry_id=psid,
                    label_override=labels[llabel] if llabel is not None else None,
                )
            )
        climate_cards.extend(_pack_variable_tiles(diag_tiles))
        sections.append({"type": "grid", "cards": climate_cards})

        # 3) Regulated Room Devices (scope: lung_room) & Live CONFIG Tuning Controls
        hw_cards: list[dict[str, Any]] = []
        if primary_entry.runtime_data.coordinator.room_adapters:
            hw_cards.extend(
                [
                    {
                        "type": "heading",
                        "heading": labels["lung_room_devices"],
                        "heading_style": "title",
                        "icon": "mdi:devices",
                    },
                    {
                        "type": "custom:kraut-control-actuators-card",
                        "growbox": primary_tent_name,
                        "scope": "lung_room",
                        "language": language,
                        "show_header": False,
                        "grid_options": {"columns": "full", "rows": "auto"},
                    },
                ]
            )

        tuning_cards: list[dict[str, Any]] = []
        tuning_cards.extend(
            _tile_if_present(
                entity_reg,
                primary_entry.entry_id,
                "lung_room_max_rh",
                subentry_id=psid,
                columns="full",
                features=_NUMERIC_INPUT_FEATURE,
                label_override=labels["tile_mold_ceiling"],
            )
        )
        for pair_specs in (
            (
                ("lung_room_min_temp", "tile_min_temp"),
                ("lung_room_max_temp", "tile_max_temp"),
            ),
            (
                ("lung_room_min_ventilation", "tile_min_vent"),
                ("lung_room_max_ventilation", "tile_max_vent"),
            ),
        ):
            pair_cards: list[dict[str, Any]] = []
            for tune_key, tune_label in pair_specs:
                pair_cards.extend(
                    _tile_if_present(
                        entity_reg,
                        primary_entry.entry_id,
                        tune_key,
                        subentry_id=psid,
                        features=_NUMERIC_INPUT_FEATURE,
                        label_override=labels[tune_label],
                    )
                )
            tuning_cards.extend(_pack_tile_pair(pair_cards))
        quiet_pair: list[dict[str, Any]] = [
            *_tile_if_present(
                entity_reg,
                primary_entry.entry_id,
                "lung_room_quiet_hours_enabled",
                subentry_id=psid,
                color="indigo",
                label_override=labels["tile_quiet_hours"],
            ),
            *_tile_if_present(
                entity_reg,
                primary_entry.entry_id,
                "lung_room_quiet_max_ventilation",
                subentry_id=psid,
                features=_NUMERIC_INPUT_FEATURE,
                label_override=labels["tile_quiet_max_vent"],
            ),
        ]
        tuning_cards.extend(_pack_tile_pair(quiet_pair))
        if tuning_cards:
            hw_cards.append(
                {
                    "type": "heading",
                    "heading": labels["lung_room_tuning"],
                    "heading_style": "title",
                    "icon": "mdi:tune-vertical",
                }
            )
            hw_cards.extend(tuning_cards)
        if hw_cards:
            sections.append({"type": "grid", "cards": hw_cards})

    title = (
        single_room_title
        if len(groups) == 1 and single_room_title is not None
        else labels["lung_rooms_tab"]
    )
    return {
        "type": "sections",
        "title": title,
        "path": LUNG_ROOMS_VIEW_PATH,
        "icon": "mdi:home-thermometer-outline",
        "show_icon_and_title": True,
        "max_columns": 3,
        "sections": sections,
    }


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

    # Conditional alert timers (hidden during clean normal operation)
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
    labels: dict[str, str],
    language: str,
) -> dict[str, Any]:
    """Build Section 2: Canopy Physics, Target-Annotated Leaf VPD & 24 h Trend Graphs."""
    eff_targets = _entry_effective_targets(entry)
    canopy_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["canopy"],
        "heading_style": "title",
        "icon": "mdi:leaf-circle-outline",
    }
    # W-05: Context-sensitive leaf dew-point spread badge (ΔT), hidden when relaxed in veg/seedling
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

    for spark_key, label_key in (
        ("canopy_temperature", "tile_temp"),
        ("canopy_humidity", "tile_humidity"),
    ):
        if (s_item := _lookup_entity_entry(entity_reg, entry.entry_id, spark_key)) is not None:
            sensor_card: dict[str, Any] = {
                "type": "sensor",
                "entity": s_item.entity_id,
                "graph": "line",
                "hours_to_show": 24,
                "detail": 2,
                "grid_options": {"columns": 6, "rows": 2},
            }
            if (s_name := _short_entity_name(s_item, label_override=labels[label_key])) is not None:
                sensor_card["name"] = s_name
            canopy_cards.append(sensor_card)

    if vpd_item is not None and vpd_band is not None:
        vpd_sensor_card: dict[str, Any] = {
            "type": "sensor",
            "entity": vpd_item.entity_id,
            "graph": "line",
            "hours_to_show": 24,
            "detail": 2,
            "grid_options": {"columns": "full", "rows": 2},
        }
        if (vpd_name := _short_entity_name(vpd_item)) is not None:
            vpd_sensor_card["name"] = vpd_name
        canopy_cards.append(vpd_sensor_card)

    return {"type": "grid", "cards": canopy_cards}


def _build_lighting_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build capability-gated Lighting section (24h cycle bar, dimmable controls, DLI; W-60)."""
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
    """Build compact Autopilot Airflow tuning section cleanly grouped by function (W-04, W-60)."""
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
    """Build Fine Offsets section for the Devices & Control subview (W-60)."""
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


def _build_irrigation_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build Modular Irrigation Zones section when configured."""
    zones = entry.runtime_data.coordinator.irrigation_zone_subentries
    if not zones:
        return None
    irr_cards: list[dict[str, Any]] = [
        {
            "type": "heading",
            "heading": labels["irrigation"],
            "heading_style": "title",
            "icon": "mdi:watering-can-outline",
        }
    ]
    for irr_sub in zones:
        sid = irr_sub.subentry_id
        if len(zones) > 1:
            irr_cards.append(
                {
                    "type": "heading",
                    "heading": irr_sub.title,
                    "heading_style": "subtitle",
                }
            )
        zone_label = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title))
        irr_cards.extend(
            _pack_tile_pair(
                [
                    *_tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "irrigation_status",
                        subentry_id=sid,
                        color="blue",
                    ),
                    *_button_tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "water_now",
                        subentry_id=sid,
                        color="cyan",
                        confirmation_text=labels["confirm_water_now"].format(zone=zone_label),
                        label_override=labels["tile_water_now"],
                    ),
                ]
            )
        )
        if (
            lock_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "irrigation_lockout", subentry_id=sid
            )
        ) is not None:
            lock_vis = [{"condition": "state", "entity": lock_eid, "state": "on"}]
            irr_cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "irrigation_lockout",
                    subentry_id=sid,
                    color="red",
                    columns="full",
                    visibility=lock_vis,
                )
            )
            irr_cards.extend(
                _button_tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "reset_irrigation_lockout",
                    subentry_id=sid,
                    color="amber",
                    columns="full",
                    visibility=lock_vis,
                    confirmation_text=labels["confirm_reset_lockout"].format(zone=zone_label),
                )
            )
        if (
            drift_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "reservoir_nutrient_drift", subentry_id=sid
            )
        ) is not None:
            irr_cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "reservoir_nutrient_drift",
                    subentry_id=sid,
                    color="orange",
                    columns="full",
                    visibility=[{"condition": "state", "entity": drift_eid, "state": "on"}],
                )
            )
        irr_cards.extend(
            _pack_tile_pair(
                [
                    *_tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "soil_moisture",
                        subentry_id=sid,
                    ),
                    *_tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "irrigation_daily_runtime",
                        subentry_id=sid,
                        label_override=labels["tile_today_runtime"],
                    ),
                ]
            )
        )
        irr_cards.extend(
            _pack_tile_pair(
                [
                    *_tile_if_present(entity_reg, entry.entry_id, "reservoir_ec", subentry_id=sid),
                    *_tile_if_present(entity_reg, entry.entry_id, "reservoir_ph", subentry_id=sid),
                ]
            )
        )
        irr_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "reservoir_water_temperature",
                subentry_id=sid,
                columns="full",
                label_override=labels["tile_water_temp"],
            )
        )
    return {"type": "grid", "cards": irr_cards}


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
            _tile_if_present(entity_reg, entry.entry_id, "curing_jar_humidity", subentry_id=jsid)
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
    """Build Run Progress & Confirmation-Protected Lifecycle section (W-32, W-49)."""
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
    """Build dedicated Energy & Cost section with projected run cost (W-32, W-33)."""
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
    """Build contextual Field Guide Phase Tip card when enabled or explicitly requested."""
    if not force and not _show_field_guide_for_entry(entry):
        return None
    coord = entry.runtime_data.coordinator
    eff_targets = coord.data.snapshot.targets if coord.data is not None else None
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
                "type": "markdown",
                "content": build_phase_tip_markdown(
                    coord.stored_state.active_phase,
                    genetics=_entry_genetics(entry),
                    substrates=_entry_substrates(entry),
                    language=language,
                    effective_targets=eff_targets,
                    custom_recipe_name=_entry_custom_recipe_name(entry),
                    autoflower_hours_on=float(
                        entry.options.get(
                            CONF_AUTOFLOWER_HOURS_ON,
                            DEFAULT_AUTOFLOWER_HOURS_ON,
                        )
                    ),
                    carbon_filter_installed=bool(
                        entry.data.get(
                            CONF_CARBON_FILTER_INSTALLED,
                            DEFAULT_CARBON_FILTER_INSTALLED,
                        )
                    ),
                    propagation_dome_used=bool(
                        entry.options.get(CONF_PROPAGATION_DOME_USED, False)
                    ),
                    day_leaf_offset_c=float(
                        entry.options.get(
                            CONF_DAY_LEAF_TEMP_OFFSET_C,
                            DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
                        )
                    ),
                    night_leaf_offset_c=float(
                        entry.options.get(
                            CONF_NIGHT_LEAF_TEMP_OFFSET_C,
                            DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
                        )
                    ),
                    irrigation_pulses=_entry_irrigation_pulses(entry),
                    curing_burp_thresholds=_entry_curing_burps(entry),
                ),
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


def _build_growbox_view(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: dict[str, str],
    language: str,
) -> dict[str, Any]:
    """Build the clean 1-screen Growbox main tab with live subview jump tiles (W-51)."""
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    journal_path, devices_path = _subview_paths_for(view_path)

    # Column 3 combines Lighting + compact Airflow + reactive Subview Navigation
    # so standard growboxes fill 3 balanced desktop columns on a single screen.
    col3_cards: list[dict[str, Any]] = []
    if (
        lighting_sec := _build_lighting_section(
            entity_reg, entry, name=name, labels=labels, language=language
        )
    ) is not None:
        col3_cards.extend(lighting_sec["cards"])
    if (airflow_sec := _build_airflow_section(entity_reg, entry, labels=labels)) is not None:
        col3_cards.extend(airflow_sec["cards"])
    col3_cards.append(
        {
            "type": "custom:kraut-control-nav-card",
            "growbox": name,
            "language": language,
            "journal_path": journal_path,
            "devices_path": devices_path,
            "grid_options": {"columns": "full", "rows": "auto"},
        }
    )

    candidate_sections: list[dict[str, Any] | None] = [
        _build_cockpit_section(entity_reg, entry, name=name, labels=labels, show_name=False),
        _build_canopy_physics_section(entity_reg, entry, labels=labels, language=language),
        {"type": "grid", "cards": col3_cards},
        _build_irrigation_section(entity_reg, entry, labels=labels),
        _build_drying_and_curing_section(entity_reg, entry, labels=labels),
    ]
    return {
        "type": "sections",
        "title": name,
        "path": view_path,
        "icon": "mdi:greenhouse",
        "show_icon_and_title": True,
        "max_columns": 3,
        "sections": [sec for sec in candidate_sections if sec is not None],
    }


def _build_growbox_journal_subview(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: dict[str, str],
    language: str,
    shared_room_status_eids: dict[str, list[str]],
) -> dict[str, Any]:
    """Build Subview 1: Journal & History (wide 2-col Journal + right sidebar, W-51)."""
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    journal_path, _ = _subview_paths_for(view_path)

    journal_sec = _build_journal_section(name=name, labels=labels, language=language, column_span=2)

    sidebar_cards: list[dict[str, Any]] = []
    for sub_sec in (
        _build_field_guide_tip_section(entry, language=language),
        _build_run_lifecycle_section(entity_reg, entry, name=name, labels=labels),
        _build_energy_section(entity_reg, entry, labels=labels),
        _build_activity_log_section(
            entity_reg,
            entry,
            labels=labels,
            shared_room_status_eids=shared_room_status_eids,
        ),
    ):
        if sub_sec is not None:
            sidebar_cards.extend(sub_sec["cards"])

    sections: list[dict[str, Any]] = [journal_sec]
    if sidebar_cards:
        sections.append({"type": "grid", "cards": sidebar_cards})

    return {
        "type": "sections",
        "subview": True,
        "back_path": view_path,
        "title": f"{name} · {labels['subview_journal']}",
        "path": journal_path,
        "icon": "mdi:notebook-edit-outline",
        "max_columns": 3,
        "sections": sections,
    }


def _build_growbox_devices_subview(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: dict[str, str],
    language: str,
) -> dict[str, Any]:
    """Build Subview 2: Devices & Control (wide tent-scoped actuators + fine offsets, W-51)."""
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    _, devices_path = _subview_paths_for(view_path)

    candidate_sections = (
        _build_actuators_section(
            entry,
            name=name,
            labels=labels,
            language=language,
            scope="tent",
            column_span=2,
        ),
        _build_fine_offsets_section(entity_reg, entry, labels=labels),
    )
    sections = [sec for sec in candidate_sections if sec is not None]
    return {
        "type": "sections",
        "subview": True,
        "back_path": view_path,
        "title": f"{name} · {labels['subview_devices']}",
        "path": devices_path,
        "icon": "mdi:devices",
        "max_columns": 2,
        "sections": sections,
    }
