"""Pure-Python Lovelace ``sections`` dashboard generator for KrautControl (ADR-6)."""

from __future__ import annotations

from typing import Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify
from homeassistant.util.yaml import dump as yaml_dump

from ..const import (
    CAMERA_CARD_WEBRTC,
    CAMERA_VIEW_AUTO,
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_CARD_TYPE,
    CONF_CAMERA_STREAM_URL,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_GENETICS_TYPE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERA,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DASHBOARD_URL_PATH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_CARD_TYPE,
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
from ..engine.models import ControllerStatus, GeneticsType, OperatingMode, SubstrateType
from ..engine.profiles import resolve_effective_targets
from ..i18n import normalize_language, t_section
from ..identifiers import config_entry_unique_id, entity_unique_id
from ..models import KrautControlConfigEntry, KrautControlRuntimeData
from ..setup_advisor import evaluate_setup_advisor, format_setup_advisor_markdown
from .field_guide import (
    build_field_guide_view,
    build_phase_tip_markdown,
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
    coord = entry.runtime_data.coordinator
    if coord.data is not None:
        return coord.data.snapshot.targets
    return resolve_effective_targets(
        coord.stored_state.active_phase,
        genetics=_entry_genetics(entry),
        autoflower_hours_on=float(
            entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON)
        ),
        carbon_filter_installed=bool(
            entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
        ),
        propagation_dome_used=bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False)),
    )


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
    if (snap := _entry_live_telemetry(entry)) is not None:
        ctx["snapshot"] = snap
    return ctx


def status_tile_color(status: ControllerStatus | None) -> str:
    """Return a truthful Lovelace tile accent color for ``status``."""
    if status in (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
    ):
        return "red"
    if status in (ControllerStatus.FAULT_EMPTY_TANK, ControllerStatus.MANUAL_OVERRIDE):
        return "orange"
    if status in (
        ControllerStatus.PAUSED_MAINTENANCE,
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_WINDOW_OPEN,
        ControllerStatus.INSPECTION_LIGHT,
    ):
        return "amber"
    if status is ControllerStatus.ADVISOR_OBSERVING:
        return "cyan"
    if status is ControllerStatus.STANDBY:
        return "grey"
    return "green"


def build_dashboard_config(hass: HomeAssistant) -> dict[str, Any]:
    """Generate a complete Home Assistant ``sections`` Lovelace configuration.

    Produces:
    - A **Multi-Tent Overview** tab whenever ``>= 2`` growboxes are loaded.
    - One capability-tailored ``sections`` tab per loaded growbox using native
      Home Assistant cards (``heading`` with badges, interactive ``tile``s with
      inline dropdowns/sliders, conditional alert ``visibility``, ``gauge``,
      decoupled ``sensor`` sparklines, ``thermostat``, and optional ``picture-entity``).
    """
    language = _language_for_hass(hass)
    labels: dict[str, str] = t_section(language, "dashboard")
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
        entry_paths[entry.entry_id] = view_path

    views: list[dict[str, Any]] = []
    if len(loaded_entries) >= 2:
        views.append(
            _build_multi_tent_overview_view(
                entity_reg,
                loaded_entries,
                entry_paths=entry_paths,
                labels=labels,
            )
        )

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

    for entry in loaded_entries:
        views.append(
            _build_growbox_view(
                entity_reg,
                entry,
                view_path=entry_paths[entry.entry_id],
                labels=labels,
                language=language,
                shared_room_status_eids=shared_room_status_eids,
            )
        )

    if has_lung_rooms:
        views.append(
            _build_lung_rooms_view(
                entity_reg,
                loaded_entries,
                labels=labels,
                shared_room_status_eids=shared_room_status_eids,
            )
        )

    if show_guide_tab:
        guide_entries = [e for e in loaded_entries if _show_field_guide_for_entry(e)]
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
            )
            for e in guide_entries
        ]
        tent_contexts = [_build_tent_guide_context(entity_reg, e) for e in guide_entries]
        views.append(
            build_field_guide_view(
                language=language,
                active_phase=first_entry.runtime_data.coordinator.stored_state.active_phase,
                active_substrate=first_subs[0] if first_subs else None,
                active_genetics=_entry_genetics(first_entry),
                autoflower_hours_on=float(
                    first_entry.options.get(CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON)
                ),
                carbon_filter_installed=bool(
                    first_entry.data.get(
                        CONF_CARBON_FILTER_INSTALLED,
                        DEFAULT_CARBON_FILTER_INSTALLED,
                    )
                ),
                propagation_dome_used=bool(
                    first_entry.options.get(CONF_PROPAGATION_DOME_USED, False)
                ),
                active_entries=active_entries,
                live_telemetry=_entry_live_telemetry(first_entry),
                tent_contexts=tent_contexts,
                setup_advisor_markdown=format_setup_advisor_markdown(
                    advisor_reports,
                    language=language,
                ),
            )
        )

    return {
        "title": "KrautControl",
        "views": views,
    }


def export_dashboard_yaml(hass: HomeAssistant) -> str:
    """Serialize ``build_dashboard_config(hass)`` into clean user-editable YAML."""
    config = build_dashboard_config(hass)
    return yaml_dump(config)


def _lookup_entity_entry(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> er.RegistryEntry | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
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


def _short_entity_name(item: er.RegistryEntry) -> str | None:
    name = item.name or item.original_name
    return name.strip() if isinstance(name, str) and name.strip() else None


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
) -> list[dict[str, Any]]:
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    if item is None:
        return []
    card: dict[str, Any] = {"type": "tile", "entity": item.entity_id}
    if (short_name := _short_entity_name(item)) is not None:
        card["name"] = short_name
    if color is not None:
        card["color"] = color
    if state_content is not None:
        card["state_content"] = state_content
    if features is not None:
        card["features"] = features
    if columns is not None:
        card["grid_options"] = {"columns": columns, "rows": "auto"}
    if visibility is not None:
        card["visibility"] = visibility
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
    """Build either a native ``picture-entity`` or ``custom:webrtc-camera`` card."""
    cam_id = _camera_entity_id(entry)
    card_type = str(entry.options.get(CONF_CAMERA_CARD_TYPE, DEFAULT_CAMERA_CARD_TYPE))
    raw_stream = entry.options.get(CONF_CAMERA_STREAM_URL)
    stream_url = raw_stream.strip() if isinstance(raw_stream, str) and raw_stream.strip() else None

    if card_type == CAMERA_CARD_WEBRTC:
        if stream_url is not None:
            return {"type": "custom:webrtc-camera", "url": stream_url}
        if cam_id is not None:
            return {"type": "custom:webrtc-camera", "entity": cam_id}
        return None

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


def _entry_status_color_and_content(
    entry: KrautControlConfigEntry,
) -> tuple[str, list[str] | None]:
    runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
    coord = runtime_data.coordinator if runtime_data is not None else None
    cur_status = (
        coord.data.result.status if (coord is not None and coord.data is not None) else None
    )
    is_advisor = coord is not None and coord.stored_state.operating_mode is OperatingMode.ADVISOR
    return (
        status_tile_color(cur_status),
        ["state", "advisor_recommendation"] if is_advisor else None,
    )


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
        st_color, st_content = _entry_status_color_and_content(entry)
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
        if (cam_card := _build_camera_card(entry, is_overview=True)) is not None:
            cards.append(cam_card)
        cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "status",
                color=st_color,
                columns="full",
                state_content=st_content,
            )
        )
        cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "operating_mode",
                features=[{"type": "select-options"}],
                columns="full",
            )
        )
        cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "growth_phase",
                features=[{"type": "select-options"}],
                columns="full",
            )
        )
        for key in ("canopy_temperature", "canopy_humidity", "leaf_vpd"):
            cards.extend(_tile_if_present(entity_reg, entry.entry_id, key))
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
    entity_reg: er.EntityRegistry,
    entity_id: str,
    *,
    color: str | None = None,
) -> dict[str, Any]:
    card: dict[str, Any] = {"type": "tile", "entity": entity_id}
    if (reg_entry := entity_reg.async_get(entity_id)) is not None and (
        short_name := _short_entity_name(reg_entry)
    ) is not None:
        card["name"] = short_name
    if color is not None:
        card["color"] = color
    return card


def _build_lung_rooms_view(
    entity_reg: er.EntityRegistry,
    entries: list[KrautControlConfigEntry],
    *,
    labels: dict[str, str],
    shared_room_status_eids: dict[str, list[str]],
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
    for room_key, members in groups.items():
        primary_entry, primary_sub = members[0]
        psid = primary_sub.subentry_id
        room_title = str(primary_sub.data.get(CONF_ROOM_NAME, primary_sub.title))
        single_room_title = room_title
        tent_names = ", ".join(
            str(e.data.get(CONF_NAME, e.title or DEFAULT_NAME)) for e, _ in members
        )

        # 1) Arbiter Status, Mold Alert, Participating Tents & Window Contacts
        status_heading: dict[str, Any] = {
            "type": "heading",
            "heading": labels["lung_room"].format(title=room_title),
            "heading_style": "title",
            "icon": "mdi:home-thermometer-outline",
        }
        if room_badges := _heading_badges(
            entity_reg,
            primary_entry.entry_id,
            ("lung_room_moisture_delta", "lung_room_absolute_humidity"),
            subentry_id=psid,
        ):
            status_heading["badges"] = room_badges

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
        raw_windows = primary_sub.data.get(CONF_WINDOW_SENSORS)
        if isinstance(raw_windows, (list, tuple)):
            for win_eid in raw_windows:
                if isinstance(win_eid, str) and win_eid.strip():
                    status_cards.append(_external_entity_tile(entity_reg, win_eid.strip()))
        sections.append({"type": "grid", "cards": status_cards})

        # 2) Room Climate Telemetry & 24 h History
        climate_cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": labels["lung_room_climate"],
                "heading_style": "title",
                "icon": "mdi:thermometer-lines",
            }
        ]
        for lkey in (
            "lung_room_temperature",
            "lung_room_humidity",
            "lung_room_vpd",
            "lung_room_dew_point",
            "lung_room_absolute_humidity",
            "lung_room_moisture_delta",
        ):
            climate_cards.extend(
                _tile_if_present(entity_reg, primary_entry.entry_id, lkey, subentry_id=psid)
            )
        for spark_key in ("lung_room_temperature", "lung_room_humidity"):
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
                if (short_name := _short_entity_name(spark_item)) is not None:
                    spark_card["name"] = short_name
                climate_cards.append(spark_card)
        sections.append({"type": "grid", "cards": climate_cards})

        # 3) Linked Room Hardware & Live CONFIG Tuning Controls
        hw_cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": labels["lung_room_actuators"],
                "heading_style": "title",
                "icon": "mdi:tune-vertical",
            }
        ]
        seen_hw: set[str] = set()
        for hw_key in (
            CONF_ROOM_VENTILATION_ENTITY,
            CONF_ROOM_EXTRACT_FAN,
            CONF_ROOM_DEHUMIDIFIER,
            CONF_ROOM_HUMIDIFIER,
            CONF_ROOM_CLIMATE,
        ):
            raw_eid = primary_sub.data.get(hw_key)
            if isinstance(raw_eid, str) and raw_eid.strip() and raw_eid.strip() not in seen_hw:
                seen_hw.add(raw_eid.strip())
                hw_cards.append(_external_entity_tile(entity_reg, raw_eid.strip()))
        raw_covers = primary_sub.data.get(CONF_SHADING_COVERS)
        if isinstance(raw_covers, (list, tuple)):
            for cov_eid in raw_covers:
                if isinstance(cov_eid, str) and cov_eid.strip() and cov_eid.strip() not in seen_hw:
                    seen_hw.add(cov_eid.strip())
                    hw_cards.append(_external_entity_tile(entity_reg, cov_eid.strip()))

        for tune_key in (
            "lung_room_max_rh",
            "lung_room_min_temp",
            "lung_room_max_temp",
            "lung_room_min_ventilation",
            "lung_room_max_ventilation",
        ):
            hw_cards.extend(
                _tile_if_present(
                    entity_reg,
                    primary_entry.entry_id,
                    tune_key,
                    subentry_id=psid,
                    columns=6,
                )
            )
        sections.append({"type": "grid", "cards": hw_cards})

        if room_logbook_eids := shared_room_status_eids.get(room_key):
            sections.append(
                {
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
                            "entities": list(room_logbook_eids),
                            "hours_to_show": 24,
                            "grid_options": {"columns": "full", "rows": "auto"},
                        },
                    ],
                }
            )

    title = (
        labels["lung_room"].format(title=single_room_title)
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
) -> dict[str, Any]:
    """Build Section 1: Cockpit, Active Alerts & Primary Mode/Tending Controls."""
    st_color, st_content = _entry_status_color_and_content(entry)
    cockpit_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["cockpit"].format(name=name),
        "heading_style": "title",
        "icon": "mdi:sprout",
    }
    if day_badges := _heading_badges(entity_reg, entry.entry_id, ("phase_day", "run_day")):
        cockpit_heading["badges"] = day_badges

    control_cards: list[dict[str, Any]] = [cockpit_heading]
    if (cam_card := _build_camera_card(entry, is_overview=False)) is not None:
        control_cards.append(cam_card)
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "status",
            color=st_color,
            columns="full",
            state_content=st_content,
        )
    )
    if (
        light_leak_eid := _lookup_entity_id(entity_reg, entry.entry_id, "dark_period_light_leak")
    ) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "dark_period_light_leak",
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": light_leak_eid, "state": "on"}],
            )
        )
    if (fault_eid := _lookup_entity_id(entity_reg, entry.entry_id, "device_fault")) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "device_fault",
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": fault_eid, "state": "on"}],
            )
        )

    # Conditional alert timers & Resume Autopilot (hidden during clean normal operation)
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

    status_eid = _lookup_entity_id(entity_reg, entry.entry_id, "status")
    resume_conditions: list[dict[str, Any]] = []
    if status_eid is not None:
        resume_conditions.extend(
            {"condition": "state", "entity": status_eid, "state": st}
            for st in (
                "paused_maintenance",
                "paused_door_open",
                "manual_override",
                "inspection_light",
            )
        )
    if hold_end_eid is not None:
        resume_conditions.append(
            {
                "condition": "state",
                "entity": hold_end_eid,
                "state_not": ["unknown", "unavailable"],
            }
        )
    resume_vis = (
        [{"condition": "or", "conditions": resume_conditions}] if resume_conditions else None
    )
    control_cards.extend(
        _button_tile_if_present(
            entity_reg,
            entry.entry_id,
            "resume_autopilot",
            color="amber",
            columns="full",
            visibility=resume_vis,
        )
    )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "operating_mode",
            color="teal",
            columns="full",
            features=[{"type": "select-options"}],
        )
    )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "growth_phase",
            color="green",
            columns="full",
            features=[{"type": "select-options"}],
        )
    )
    control_cards.extend(
        _button_tile_if_present(
            entity_reg,
            entry.entry_id,
            "maintenance_pause",
            color="amber",
            columns=6,
        )
    )
    control_cards.extend(
        _button_tile_if_present(
            entity_reg,
            entry.entry_id,
            "inspection_light",
            color="yellow",
            columns=6,
        )
    )
    return {"type": "grid", "cards": control_cards}


def _build_canopy_physics_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
) -> dict[str, Any]:
    """Build Section 2: Canopy Physics, Leaf VPD & Decoupled Trend Graphs."""
    coord = entry.runtime_data.coordinator
    canopy_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["canopy"],
        "heading_style": "title",
        "icon": "mdi:leaf-circle-outline",
    }
    if canopy_badges := _heading_badges(
        entity_reg, entry.entry_id, ("dew_point", "stability_score")
    ):
        canopy_heading["badges"] = canopy_badges
    canopy_cards: list[dict[str, Any]] = [canopy_heading]

    if (cond_eid := _lookup_entity_id(entity_reg, entry.entry_id, "condensation_risk")) is not None:
        canopy_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "condensation_risk",
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": cond_eid, "state": "on"}],
            )
        )

    vpd_item = _lookup_entity_entry(entity_reg, entry.entry_id, "leaf_vpd")
    if vpd_item is not None:
        vpd_band = (
            coord.data.snapshot.targets.target_leaf_vpd_kpa if coord.data is not None else None
        )
        low = vpd_band.low if vpd_band is not None else 0.6
        high = vpd_band.high if vpd_band is not None else 1.4
        low_seg = max(0.25, round(low, 2))
        high_seg = max(low_seg + 0.05, round(high, 2))
        gauge_max = max(2.2, round(high_seg + 0.4, 2))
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
            gauge_card["name"] = vpd_name
        canopy_cards.append(gauge_card)

    for spark_key in ("canopy_temperature", "canopy_humidity"):
        if (s_item := _lookup_entity_entry(entity_reg, entry.entry_id, spark_key)) is not None:
            sensor_card: dict[str, Any] = {
                "type": "sensor",
                "entity": s_item.entity_id,
                "graph": "line",
                "hours_to_show": 24,
                "detail": 2,
            }
            if (s_name := _short_entity_name(s_item)) is not None:
                sensor_card["name"] = s_name
            canopy_cards.append(sensor_card)

    if vpd_item is not None:
        vpd_sensor_card: dict[str, Any] = {
            "type": "sensor",
            "entity": vpd_item.entity_id,
            "graph": "line",
            "hours_to_show": 24,
            "detail": 2,
            "grid_options": {"columns": "full", "rows": "auto"},
        }
        if (vpd_name := _short_entity_name(vpd_item)) is not None:
            vpd_sensor_card["name"] = vpd_name
        canopy_cards.append(vpd_sensor_card)

    if (
        clim_item := _lookup_entity_entry(entity_reg, entry.entry_id, "growbox_climate")
    ) is not None:
        thermostat_card: dict[str, Any] = {
            "type": "thermostat",
            "entity": clim_item.entity_id,
            "features": [{"type": "climate-hvac-modes", "hvac_modes": ["auto", "off"]}],
        }
        if (clim_name := _short_entity_name(clim_item)) is not None:
            thermostat_card["name"] = clim_name
        canopy_cards.append(thermostat_card)
    return {"type": "grid", "cards": canopy_cards}


def _build_lighting_and_airflow_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build Section 3: Lighting & Airflow Controls (with inline sliders & dropdowns)."""
    slider_feature = [{"type": "numeric-input", "style": "slider"}]
    hw_cards: list[dict[str, Any]] = []
    hw_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "light_intensity_mode",
            color="amber",
            columns="full",
            features=[{"type": "select-options"}],
        )
    )
    hw_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "max_light_intensity",
            color="amber",
            columns="full",
            features=slider_feature,
        )
    )
    for exh_key in ("min_exhaust_speed", "max_exhaust_speed"):
        hw_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                exh_key,
                color="cyan",
                columns="full",
                features=slider_feature,
            )
        )
    for circ_key in ("min_circulation_speed", "max_circulation_speed"):
        hw_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                circ_key,
                color="teal",
                columns="full",
                features=slider_feature,
            )
        )
    for sw_key in ("quiet_hours_enabled", "auto_tending_enabled", "inspection_dim_enabled"):
        hw_cards.extend(_tile_if_present(entity_reg, entry.entry_id, sw_key, color="indigo"))

    if not hw_cards:
        return None
    hw_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["light_airflow"],
        "heading_style": "title",
        "icon": "mdi:fan",
    }
    if dli_badges := _heading_badges(entity_reg, entry.entry_id, ("daily_light_integral",)):
        hw_heading["badges"] = dli_badges
    return {"type": "grid", "cards": [hw_heading, *hw_cards]}


def _build_lung_room_summary_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build compact Lung Room summary linking to the dedicated Lung Room(s) tab."""
    lung_sub = entry.runtime_data.coordinator.lung_room_subentry
    if lung_sub is None:
        return None
    lsid = lung_sub.subentry_id
    lung_cards: list[dict[str, Any]] = [
        {
            "type": "heading",
            "heading": labels["lung_room"].format(title=lung_sub.title),
            "heading_style": "title",
            "icon": "mdi:home-thermometer-outline",
            "tap_action": {
                "action": "navigate",
                "navigation_path": LUNG_ROOMS_VIEW_PATH,
            },
        },
        *_tile_if_present(
            entity_reg,
            entry.entry_id,
            "lung_room_status",
            subentry_id=lsid,
            color="blue",
            columns=6,
        ),
        *_tile_if_present(
            entity_reg,
            entry.entry_id,
            "lung_room_moisture_delta",
            subentry_id=lsid,
            columns=6,
        ),
    ]
    if (
        mold_eid := _lookup_entity_id(
            entity_reg, entry.entry_id, "lung_room_mold_risk", subentry_id=lsid
        )
    ) is not None:
        lung_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "lung_room_mold_risk",
                subentry_id=lsid,
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": mold_eid, "state": "on"}],
            )
        )
    return {"type": "grid", "cards": lung_cards}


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
        irr_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "irrigation_status",
                subentry_id=sid,
                color="blue",
            )
        )
        zone_label = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title))
        irr_cards.extend(
            _button_tile_if_present(
                entity_reg,
                entry.entry_id,
                "water_now",
                subentry_id=sid,
                color="cyan",
                confirmation_text=labels["confirm_water_now"].format(zone=zone_label),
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
        for key in (
            "soil_moisture",
            "irrigation_daily_runtime",
            "reservoir_ec",
            "reservoir_ph",
            "reservoir_water_temperature",
        ):
            irr_cards.extend(_tile_if_present(entity_reg, entry.entry_id, key, subentry_id=sid))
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


def _build_run_telemetry_section(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    name: str,
    labels: dict[str, str],
) -> dict[str, Any] | None:
    """Build Run Progress, DLI, Energy Telemetry & Confirmation-Protected Lifecycle buttons."""
    telemetry_cards: list[dict[str, Any]] = []
    for tkey in (
        "phase_day",
        "run_day",
        "daily_light_integral",
        "dew_point",
        "stability_score",
        "run_energy",
        "lifetime_energy",
        "run_electricity_cost",
    ):
        telemetry_cards.extend(_tile_if_present(entity_reg, entry.entry_id, tkey))
    if (phase_eid := _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase")) is not None:
        telemetry_cards.extend(
            [
                {
                    "type": "button",
                    "name": labels["btn_finish_drying"],
                    "icon": "mdi:flag-checkered",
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
    if not telemetry_cards:
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["telemetry"],
                "heading_style": "title",
                "icon": "mdi:chart-box-outline",
            },
            *telemetry_cards,
        ],
    }


def _build_field_guide_tip_section(
    entry: KrautControlConfigEntry,
    *,
    language: str,
) -> dict[str, Any] | None:
    """Build contextual Field Guide Phase Tip card when enabled."""
    if not _show_field_guide_for_entry(entry):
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
                "grid_options": {"columns": "full", "rows": "auto"},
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
    shared_room_status_eids: dict[str, list[str]],
) -> dict[str, Any]:
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    candidate_sections = (
        _build_cockpit_section(entity_reg, entry, name=name, labels=labels),
        _build_canopy_physics_section(entity_reg, entry, labels=labels),
        _build_lighting_and_airflow_section(entity_reg, entry, labels=labels),
        _build_lung_room_summary_section(entity_reg, entry, labels=labels),
        _build_irrigation_section(entity_reg, entry, labels=labels),
        _build_drying_and_curing_section(entity_reg, entry, labels=labels),
        _build_run_telemetry_section(entity_reg, entry, name=name, labels=labels),
        _build_field_guide_tip_section(entry, language=language),
        _build_activity_log_section(
            entity_reg,
            entry,
            labels=labels,
            shared_room_status_eids=shared_room_status_eids,
        ),
    )
    return {
        "type": "sections",
        "title": name,
        "path": view_path,
        "icon": "mdi:greenhouse",
        "show_icon_and_title": True,
        "max_columns": 3,
        "sections": [sec for sec in candidate_sections if sec is not None],
    }
