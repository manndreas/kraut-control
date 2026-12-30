"""Live Field Guide context, phase-tip, and per-tent deviation builders."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final, Literal, NotRequired, Required, TypedDict

from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...advisors.ai import available_ai_sections
from ...advisors.setup import evaluate_setup_advisor, serialize_setup_advisor_reports
from ...cameras import resolve_configured_cameras
from ...coercion import (
    ensure_utc,
    is_strict_int,
    opt_str,
    safe_enum,
    safe_float,
    strict_finite_float,
)
from ...const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_GENETICS_TYPE,
    CONF_INITIAL_PHASE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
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
)
from ...coordinator.read_models import entry_genetics
from ...engine.models import (
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    RangeBand,
    SubstrateType,
    ZoneEnvironment,
)
from ...engine.profiles import resolve_effective_targets
from ...i18n import available_locales, normalize_language
from ...identifiers import custom_recipe_label, entry_display_name
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ..calibration_sensors import build_calibration_sensor_infos
from ..const import SETTINGS_VIEW_PATH
from ..field_guide import (
    build_field_guide_card_config,
    compute_tent_guide_deviations,
)
from ..schemas import (
    LastAiCheckInfo,
    TentEntities,
    TentJarEntityRef,
    TentZoneEntityRef,
)
from .common import (
    _has_sidebar_dashboard,
    _language_for_hass,
    _loaded_entries,
    _lookup_entity_id,
    _lookup_registry_entry,
    _option_bool,
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_entry_in_list,
    _scoped_entity_registry_cache,
    _subview_paths_for,
)

if TYPE_CHECKING:
    from ...advisors.setup.models import SetupAdvisorReport
    from ...coordinator import KrautControlCoordinator
    from ...persistence import RunJournalEntry

type _TentEntitySlot = Literal[
    "status",
    "phase",
    "temp",
    "rh",
    "vpd",
    "dp_spread",
    "condensation_risk",
    "dli",
    "drying_eq",
]
type _LungEntitySlot = Literal["room_temp", "room_rh"]
type _ZoneEntitySlot = Literal["vwc", "ec", "ph", "water_temp"]

_VALID_SUBSTRATES: Final[Mapping[str, SubstrateType]] = MappingProxyType(
    {s.value: s for s in SubstrateType}
)

# Slot names are an implicit contract with the frontend field-guide card JS.
_TENT_GUIDE_ENTITY_SLOTS: Final[tuple[tuple[_TentEntitySlot, str], ...]] = (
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

_LUNG_GUIDE_ENTITY_SLOTS: Final[tuple[tuple[_LungEntitySlot, str], ...]] = (
    ("room_temp", "lung_room_temperature"),
    ("room_rh", "lung_room_humidity"),
)

_ZONE_GUIDE_ENTITY_SLOTS: Final[tuple[tuple[_ZoneEntitySlot, str], ...]] = (
    ("vwc", "soil_moisture"),
    ("ec", "reservoir_ec"),
    ("ph", "reservoir_ph"),
    ("water_temp", "reservoir_water_temperature"),
)


class _FieldGuideKwargs(TypedDict, total=False):
    """Keyword arguments unpacked into ``build_field_guide_card_config`` / ``_view``."""

    language: Required[str]
    active_phase: NotRequired[GrowthPhase | None]
    active_substrate: NotRequired[SubstrateType | None]
    active_genetics: NotRequired[GeneticsType | None]
    autoflower_hours_on: NotRequired[float]
    carbon_filter_installed: NotRequired[bool]
    propagation_dome_used: NotRequired[bool]
    active_entries: NotRequired[list[dict[str, object]] | None]
    live_telemetry: NotRequired[dict[str, float] | None]
    tent_contexts: NotRequired[list[dict[str, object]] | None]
    setup_advisor: NotRequired[list[dict[str, object]] | None]
    settings_view_path: NotRequired[str | None]


def _active_coordinator(entry: KrautControlConfigEntry) -> KrautControlCoordinator | None:
    """Return the active coordinator for ``entry``, or ``None`` if unloaded/disabled/unloading."""
    if entry.state is not ConfigEntryState.LOADED or entry.disabled_by is not None:
        return None
    runtime_data: object = getattr(entry, "runtime_data", None)
    # HA leaves entry.state as LOADED during async_unload_entry teardown.
    if (
        not isinstance(runtime_data, KrautControlRuntimeData)
        or runtime_data.coordinator.is_unloading is True
    ):
        return None
    return runtime_data.coordinator


def _strict_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` only when it is a strict ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _finite_float(raw: object, default: float) -> float:
    """Coerce ``raw`` to a finite float with IEEE-754 ``-0.0`` normalized to ``0.0``."""
    return safe_float(raw, default) + 0.0


def _round_float(value: float, ndigits: int) -> float:
    """Round a finite float and normalize IEEE-754 ``-0.0`` to ``0.0``."""
    return round(value, ndigits) + 0.0


def _parse_substrate(raw: object) -> SubstrateType | None:
    """Parse a stored substrate value into :class:`SubstrateType`, else ``None``."""
    if isinstance(raw, SubstrateType):
        return raw
    if (clean := opt_str(raw)) is not None:
        return _VALID_SUBSTRATES.get(clean.lower())
    return None


def _subentry_label(sub: ConfigSubentry, key: str, *, fallback_id: str) -> str:
    """Return a non-blank display label for ``sub`` (data key > title > subentry ID)."""
    return opt_str(sub.data.get(key)) or opt_str(sub.title) or fallback_id


def _carbon_filter_installed(entry: KrautControlConfigEntry) -> bool:
    """Return strict boolean carbon-filter setting for ``entry``."""
    return _strict_bool(
        entry.data.get(CONF_CARBON_FILTER_INSTALLED),
        DEFAULT_CARBON_FILTER_INSTALLED,
    )


def _propagation_dome_used(entry: KrautControlConfigEntry) -> bool:
    """Return strict boolean propagation-dome setting for ``entry``."""
    return _strict_bool(entry.options.get(CONF_PROPAGATION_DOME_USED), False)


def _autoflower_hours_on(entry: KrautControlConfigEntry) -> float:
    """Return rounded finite autoflower photoperiod hours for ``entry``."""
    return _round_float(
        _finite_float(entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON),
        1,
    )


def _entry_substrates(entry: KrautControlConfigEntry) -> list[SubstrateType]:
    """Return deduplicated valid irrigation substrates configured for ``entry``."""
    coord = _active_coordinator(entry)
    if coord is None:
        return []
    substrates: list[SubstrateType] = []
    for irr_sub in coord.irrigation_zone_subentries:
        if opt_str(irr_sub.subentry_id) is None:
            continue
        sub = _parse_substrate(irr_sub.data.get(CONF_SUBSTRATE_TYPE))
        if sub is not None and sub not in substrates:
            substrates.append(sub)
    return substrates


def _show_field_guide_for_entry(entry: KrautControlConfigEntry) -> bool:
    """Return True when the Field Guide option is enabled for ``entry``."""
    return _option_bool(entry, CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE)


def _entry_custom_recipe_name(entry: KrautControlConfigEntry) -> str | None:
    """Return the active custom phase recipe label for ``entry``, or ``None``."""
    coord = _active_coordinator(entry)
    if coord is None:
        return None
    recipe_id = opt_str(coord.stored_state.custom_recipe_subentry_id)
    if recipe_id is not None and (sub := coord.custom_recipe_subentries.get(recipe_id)):
        return opt_str(custom_recipe_label(sub))
    return None


def _entry_irrigation_pulses(
    entry: KrautControlConfigEntry,
) -> list[tuple[str, SubstrateType, float]]:
    """Return ``(zone_label, substrate, pulse_seconds)`` tuples for configured zones."""
    coord = _active_coordinator(entry)
    if coord is None:
        return []
    pulses: list[tuple[str, SubstrateType, float]] = []
    for sub in coord.irrigation_zone_subentries:
        if (sid := opt_str(sub.subentry_id)) is None:
            continue
        if (sub_enum := _parse_substrate(sub.data.get(CONF_SUBSTRATE_TYPE))) is None:
            continue
        zone_name = _subentry_label(sub, CONF_ZONE_NAME, fallback_id=sid)
        pulse_s = _finite_float(sub.data.get(CONF_PULSE_SECONDS), float(DEFAULT_PULSE_SECONDS))
        pulses.append((zone_name, sub_enum, pulse_s))
    return pulses


def _entry_curing_burps(entry: KrautControlConfigEntry) -> list[tuple[str, float]]:
    """Return ``(container_label, burp_rh_pct)`` tuples for configured curing jars."""
    coord = _active_coordinator(entry)
    if coord is None:
        return []
    burps: list[tuple[str, float]] = []
    for sub in coord.curing_container_subentries:
        if (sid := opt_str(sub.subentry_id)) is None:
            continue
        burps.append(
            (
                _subentry_label(sub, CONF_CONTAINER_NAME, fallback_id=sid),
                _finite_float(
                    sub.data.get(CONF_BURP_ALERT_RH_PCT),
                    DEFAULT_CURING_JAR_BURP_RH_PCT,
                ),
            )
        )
    return burps


def _entry_effective_targets(entry: KrautControlConfigEntry) -> EffectivePhaseTargets:
    """Return live effective targets for ``entry``, falling back to config defaults if inactive."""
    if (coord := _active_coordinator(entry)) is not None:
        return coord.build_effective_targets()
    raw_phase = entry.data.get(CONF_INITIAL_PHASE)
    norm_phase: object = raw_phase.strip().lower() if isinstance(raw_phase, str) else raw_phase
    phase = safe_enum(GrowthPhase, norm_phase, GrowthPhase.EARLY_VEG)
    return resolve_effective_targets(
        phase,
        genetics=entry_genetics(entry.data.get(CONF_GENETICS_TYPE)),
        autoflower_hours_on=_autoflower_hours_on(entry),
        carbon_filter_installed=_carbon_filter_installed(entry),
        propagation_dome_used=_propagation_dome_used(entry),
    )


def _entry_guide_deviations(entry: KrautControlConfigEntry) -> list[dict[str, object]]:
    """Compute localized Field Guide target and option deviations for an active growbox."""
    coord = _active_coordinator(entry)
    if coord is None:
        return []
    return compute_tent_guide_deviations(
        coord.stored_state.active_phase,
        genetics=entry_genetics(entry.data.get(CONF_GENETICS_TYPE)),
        effective_targets=coord.build_effective_targets(),
        custom_recipe_name=_entry_custom_recipe_name(entry),
        carbon_filter_installed=_carbon_filter_installed(entry),
        propagation_dome_used=_propagation_dome_used(entry),
        day_leaf_offset_c=_finite_float(
            entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C),
            DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
        ),
        night_leaf_offset_c=_finite_float(
            entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C),
            DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
        ),
        irrigation_pulses=_entry_irrigation_pulses(entry),
        curing_burp_thresholds=_entry_curing_burps(entry),
    )


def _resolve_live_leaf_offset_c(
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
    air_temp_c: float | None,
    raw_leaf_temp_c: object,
) -> float:
    """Return measured leaf-to-air offset when finite, else configured day/night offset."""
    leaf_temp_c = strict_finite_float(raw_leaf_temp_c)
    if (
        air_temp_c is not None
        and leaf_temp_c is not None
        and math.isfinite(delta := leaf_temp_c - air_temp_c)
    ):
        return _round_float(delta, 1)
    # Without live leaf temp, mirror the controller's configured day/night offset.
    is_lights_on = coord.is_currently_lights_on() is True
    offset_key = CONF_DAY_LEAF_TEMP_OFFSET_C if is_lights_on else CONF_NIGHT_LEAF_TEMP_OFFSET_C
    offset_default = (
        DEFAULT_DAY_LEAF_TEMP_OFFSET_C if is_lights_on else DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
    )
    return _round_float(_finite_float(entry.options.get(offset_key), offset_default), 1)


def _append_lung_room_telemetry(
    live: dict[str, float],
    lung_room: ZoneEnvironment | None,
) -> None:
    """Append finite lung-room temperature and RH to ``live`` when present."""
    if lung_room is None:
        return
    if (room_temp := strict_finite_float(lung_room.temperature_c)) is not None:
        live["room_temp_c"] = _round_float(room_temp, 1)
    if (room_rh := strict_finite_float(lung_room.relative_humidity_pct)) is not None:
        live["room_rh_pct"] = round(room_rh)


def _entry_live_telemetry(entry: KrautControlConfigEntry) -> dict[str, float] | None:
    """Return finite rounded live telemetry for Field Guide calculators, or ``None``."""
    coord = _active_coordinator(entry)
    if coord is None or coord.data is None:
        return None
    snap = coord.data.snapshot
    gb = snap.growbox
    live: dict[str, float] = {}
    air_temp_c = strict_finite_float(gb.temperature_c)
    if air_temp_c is not None:
        live["air_temp_c"] = _round_float(air_temp_c, 1)
    if (rh_pct := strict_finite_float(gb.relative_humidity_pct)) is not None:
        live["rh_pct"] = round(rh_pct)
    live["leaf_offset_c"] = _resolve_live_leaf_offset_c(
        entry, coord, air_temp_c, gb.leaf_temperature_c
    )
    # Omit dark-period 0 PPFD so the guide's DLI/PPFD calculator isn't seeded with zero.
    if (ppfd := strict_finite_float(gb.ppfd_umol)) is not None and ppfd > 0.0:
        live["ppfd"] = round(ppfd)
    eff_hours_on = strict_finite_float(coord.build_effective_targets().hours_on)
    if eff_hours_on is not None and eff_hours_on > 0.0:
        live["hours_on"] = _round_float(eff_hours_on, 1)
    _append_lung_room_telemetry(live, snap.lung_room)
    return live


def _resolve_enabled_external_entity_id(
    entity_reg: er.EntityRegistry,
    raw_entity_id: object,
) -> str | None:
    """Return normalized entity ID when non-blank and not disabled in ``entity_reg``."""
    eid = opt_str(raw_entity_id)
    if eid is None:
        return None
    reg_entry = _lookup_registry_entry(entity_reg, eid)
    if reg_entry is None:
        return eid
    return reg_entry.entity_id if reg_entry.disabled_by is None else None


def _collect_zone_guide_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> list[TentZoneEntityRef]:
    """Collect enabled irrigation-zone entity references for ``entry``."""
    coord = _active_coordinator(entry)
    if coord is None:
        return []
    zones: list[TentZoneEntityRef] = []
    for irr_sub in coord.irrigation_zone_subentries:
        if (sid := opt_str(irr_sub.subentry_id)) is None:
            continue
        sub_enum = _parse_substrate(irr_sub.data.get(CONF_SUBSTRATE_TYPE))
        z_item: TentZoneEntityRef = {
            "name": _subentry_label(irr_sub, CONF_ZONE_NAME, fallback_id=sid),
            "substrate": sub_enum.value if sub_enum is not None else "",
        }
        has_entity = False
        for slot, key in _ZONE_GUIDE_ENTITY_SLOTS:
            if (
                found := _lookup_entity_id(entity_reg, entry.entry_id, key, subentry_id=sid)
            ) is not None:
                z_item[slot] = found
                has_entity = True
        if has_entity:
            zones.append(z_item)
    return zones


def _collect_jar_guide_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> list[TentJarEntityRef]:
    """Collect enabled curing-container entity references for ``entry``."""
    coord = _active_coordinator(entry)
    if coord is None:
        return []
    jars: list[TentJarEntityRef] = []
    for jar_sub in coord.curing_container_subentries:
        if (sid := opt_str(jar_sub.subentry_id)) is None:
            continue
        if (
            jar_rh := _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "curing_jar_humidity",
                subentry_id=sid,
            )
        ) is not None:
            jars.append(
                {
                    "name": _subentry_label(jar_sub, CONF_CONTAINER_NAME, fallback_id=sid),
                    "rh": jar_rh,
                    "burp_threshold": _finite_float(
                        jar_sub.data.get(CONF_BURP_ALERT_RH_PCT),
                        DEFAULT_CURING_JAR_BURP_RH_PCT,
                    ),
                }
            )
    return jars


def _collect_tent_guide_entities(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> TentEntities:
    """Collect enabled Home Assistant entity IDs associated with ``entry``."""
    coord = _active_coordinator(entry)
    if coord is None:
        return {}
    eid_map: TentEntities = {}
    for slot, key in _TENT_GUIDE_ENTITY_SLOTS:
        if (found := _lookup_entity_id(entity_reg, entry.entry_id, key)) is not None:
            eid_map[slot] = found

    if (
        ppfd_eid := _resolve_enabled_external_entity_id(
            entity_reg, entry.options.get(CONF_PPFD_SENSOR)
        )
    ) is not None:
        eid_map["ppfd"] = ppfd_eid

    if (lung_sub := coord.lung_room_subentry) is not None and (
        lung_sid := opt_str(lung_sub.subentry_id)
    ) is not None:
        for lung_slot, key in _LUNG_GUIDE_ENTITY_SLOTS:
            if (
                found := _lookup_entity_id(entity_reg, entry.entry_id, key, subentry_id=lung_sid)
            ) is not None:
                eid_map[lung_slot] = found

    if zones := _collect_zone_guide_entities(entity_reg, entry):
        eid_map["zones"] = zones
    if jars := _collect_jar_guide_entities(entity_reg, entry):
        eid_map["jars"] = jars
    return eid_map


def _finite_band(
    band: RangeBand | None,
    *,
    round_int: bool = False,
) -> list[float] | None:
    """Serialize a finite ``[low, high]`` range band with ``-0.0`` normalized, else ``None``."""
    if band is None:
        return None
    low = strict_finite_float(band.low)
    high = strict_finite_float(band.high)
    if low is None or high is None:
        return None
    if round_int:
        return [round(low), round(high)]
    return [low + 0.0, high + 0.0]


def _build_tent_guide_targets(eff: EffectivePhaseTargets) -> dict[str, object]:
    """Serialize active ``EffectivePhaseTargets`` into JSON-safe Field Guide target ranges."""
    control_temp = eff.control_temperature is True
    targets_dict: dict[str, object] = {
        "day_temp_c": _finite_band(eff.day_temp_c) if control_temp else None,
        "night_temp_c": _finite_band(eff.night_temp_c) if control_temp else None,
        "rh_pct": _finite_band(eff.target_rh_pct) if eff.control_rh is True else None,
        "vpd_kpa": _finite_band(eff.target_leaf_vpd_kpa),
    }
    if (max_rh := strict_finite_float(eff.effective_max_rh_pct)) is not None:
        targets_dict["max_rh_pct"] = max_rh + 0.0
    if (dp_spread := strict_finite_float(eff.min_dew_point_spread_c)) is not None:
        targets_dict["dp_spread_c"] = dp_spread + 0.0
    if (hours_on := strict_finite_float(eff.hours_on)) is not None:
        targets_dict["hours_on"] = _round_float(hours_on, 1)
    if (dli := _finite_band(eff.target_dli_mol_m2_d)) is not None:
        targets_dict["dli"] = dli
    if (ppfd := _finite_band(eff.target_ppfd_umol, round_int=True)) is not None:
        targets_dict["ppfd"] = ppfd
    return targets_dict


def _latest_ai_check_summary(entry: KrautControlConfigEntry) -> LastAiCheckInfo | None:
    """Return compact summary of the latest saved AI-generated journal entry in the active run."""
    coord = _active_coordinator(entry)
    if coord is None:
        return None
    best: tuple[datetime, str, RunJournalEntry] | None = None
    for item in coord.stored_state.current_run_journal:
        if item.ai_metadata is None or (clean_id := opt_str(item.entry_id)) is None:
            continue
        ts = ensure_utc(item.timestamp_utc)
        if best is None or ts >= best[0]:
            best = (ts, clean_id, item)
    if best is None:
        return None
    best_ts, best_id, latest = best
    run_day = max(1, latest.run_day) if is_strict_int(latest.run_day) else 1
    content = latest.content if isinstance(latest.content, str) else ""
    info: LastAiCheckInfo = {
        "entry_id": best_id,
        "timestamp_utc": best_ts.isoformat(),
        "run_day": run_day,
        "content": content,
    }
    if (title := opt_str(latest.title)) is not None:
        info["title"] = title
    return info


def _build_tent_context_from_coord(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
    *,
    journal_view_path: str | None = None,
) -> dict[str, object]:
    """Build per-tent entity IDs and active effective targets for a verified active coordinator."""
    eff = coord.build_effective_targets()
    ctx: dict[str, object] = {
        "name": entry_display_name(entry),
        "phase": coord.stored_state.active_phase.value,
        "genetics": entry_genetics(entry.data.get(CONF_GENETICS_TYPE)).value,
        "autoflower_hours_on": _autoflower_hours_on(entry),
        "carbon_filter_installed": _carbon_filter_installed(entry),
        "propagation_dome_used": _propagation_dome_used(entry),
        "substrates": [s.value for s in _entry_substrates(entry)],
        "day_leaf_offset_c": _round_float(
            _finite_float(
                entry.options.get(CONF_DAY_LEAF_TEMP_OFFSET_C),
                DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
            ),
            1,
        ),
        "night_leaf_offset_c": _round_float(
            _finite_float(
                entry.options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C),
                DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
            ),
            1,
        ),
        "is_lights_on": coord.is_currently_lights_on() is True,
        "targets": _build_tent_guide_targets(eff),
        "entities": _collect_tent_guide_entities(entity_reg, entry),
    }
    if (clean_eid := opt_str(entry.entry_id)) is not None:
        ctx["entry_id"] = clean_eid
    if (clean_journal_path := opt_str(journal_view_path)) is not None:
        ctx["journal_view_path"] = clean_journal_path
    if (ai_task_eid := opt_str(entry.options.get(CONF_AI_TASK_ENTITY))) is not None:
        ctx["ai_task_entity"] = ai_task_eid
        ctx["ai_sections"] = available_ai_sections(entry)
        cam_count = len(resolve_configured_cameras(entry.options))
        if cam_count > 0:
            ctx["camera_count"] = cam_count
        ctx["can_capture_snapshot_now"] = cam_count > 0 and coord.camera_capture_block_key() is None
        ctx["dark_period_light_leak_guard"] = eff.dark_period_light_leak_guard is True
        ctx["last_ai_check"] = _latest_ai_check_summary(entry)
    if (snap := _entry_live_telemetry(entry)) is not None:
        ctx["snapshot"] = snap
    return ctx


def _build_tent_guide_context(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    journal_view_path: str | None = None,
) -> dict[str, object] | None:
    """Build per-tent entity IDs and active effective targets for live Field Guide comparisons."""
    coord = _active_coordinator(entry)
    if coord is None:
        return None
    return _build_tent_context_from_coord(
        entity_reg,
        entry,
        coord,
        journal_view_path=journal_view_path,
    )


def _build_active_entry_summary(
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
) -> tuple[dict[str, object], bool]:
    """Build one ``ActiveEntrySummary`` dict and report whether any deviations exist."""
    devs = _entry_guide_deviations(entry)
    item: dict[str, object] = {
        "name": entry_display_name(entry),
        "phase": coord.stored_state.active_phase.value,
        "substrates": [s.value for s in _entry_substrates(entry)],
    }
    if (clean_eid := opt_str(entry.entry_id)) is not None:
        item["entry_id"] = clean_eid
    if devs:
        item["deviations"] = devs
    return item, bool(devs)


def _evaluate_entry_advisor(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    coord: KrautControlCoordinator,
) -> SetupAdvisorReport:
    """Evaluate Setup Advisor for one active growbox using latest tick or stored counters."""
    counters = coord.data.result.counters if coord.data is not None else coord.stored_state.counters
    return evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=counters.unmet_demand,
        role_load=counters.role_load,
        action_hint_counts=counters.action_hints.counts,
        active_phase=coord.stored_state.active_phase,
        status_entity_id=_lookup_entity_id(entity_reg, entry.entry_id, "status"),
    )


def _build_field_guide_kwargs(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    guide_entries: Sequence[KrautControlConfigEntry],
    *,
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    include_settings: bool = False,
) -> _FieldGuideKwargs:
    """Build keyword arguments for ``build_field_guide_card_config`` and ``_view``."""
    resolved_lang = normalize_language(language)
    is_standalone = standalone is True
    is_sidebar_enabled = sidebar_enabled is True
    settings_view_path = (
        _resolve_dashboard_nav_path(
            SETTINGS_VIEW_PATH,
            standalone=is_standalone,
            sidebar_enabled=is_sidebar_enabled,
        )
        if include_settings is True
        else None
    )
    active_pairs = [
        (entry, coord)
        for entry in guide_entries
        if (coord := _active_coordinator(entry)) is not None
    ]
    if not active_pairs:
        return {
            "language": resolved_lang,
            "settings_view_path": settings_view_path,
        }

    first_entry, first_coord = active_pairs[0]
    first_subs = _entry_substrates(first_entry)
    built_entries: list[dict[str, object]] = []
    any_deviations = False
    for entry, coord in active_pairs:
        summary, has_devs = _build_active_entry_summary(entry, coord)
        if has_devs:
            any_deviations = True
        built_entries.append(summary)
    # Omit the summary banner for a single growbox with no deviations to avoid redundant clutter.
    active_entries: list[dict[str, object]] | None = (
        built_entries if (len(active_pairs) >= 2 or any_deviations) else None
    )
    advisor_reports = [
        _evaluate_entry_advisor(hass, entity_reg, entry, coord) for entry, coord in active_pairs
    ]
    all_loaded = _loaded_entries(hass)
    active_entries_only = [entry for entry, _ in active_pairs]
    _, _, entry_paths = _resolve_entry_dashboard_paths(all_loaded or active_entries_only)
    tent_contexts = [
        _build_tent_context_from_coord(
            entity_reg,
            entry,
            coord,
            journal_view_path=(
                _resolve_dashboard_nav_path(
                    _subview_paths_for(entry_paths[entry.entry_id])[0],
                    standalone=is_standalone,
                    sidebar_enabled=is_sidebar_enabled,
                )
                if entry.entry_id in entry_paths
                else None
            ),
        )
        for entry, coord in active_pairs
    ]
    return {
        "language": resolved_lang,
        "active_phase": first_coord.stored_state.active_phase,
        "active_substrate": first_subs[0] if first_subs else None,
        "active_genetics": entry_genetics(first_entry.data.get(CONF_GENETICS_TYPE)),
        "autoflower_hours_on": _autoflower_hours_on(first_entry),
        "carbon_filter_installed": _carbon_filter_installed(first_entry),
        "propagation_dome_used": _propagation_dome_used(first_entry),
        "active_entries": active_entries,
        "live_telemetry": _entry_live_telemetry(first_entry),
        "tent_contexts": tent_contexts,
        "setup_advisor": [
            dict(report)
            for report in serialize_setup_advisor_reports(
                advisor_reports,
                locales=available_locales(),
            )
        ],
        "settings_view_path": settings_view_path,
    }


def build_field_guide_payload(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    is_admin: bool = False,
) -> dict[str, Any]:
    """Build live hydration config for standalone ``custom:kraut-control-field-guide-card``."""
    clean_lang = opt_str(language)
    resolved_lang = (
        normalize_language(clean_lang) if clean_lang is not None else _language_for_hass(hass)
    )
    is_admin_flag = is_admin is True
    loaded_entries = _loaded_entries(hass)
    if not loaded_entries:
        return build_field_guide_card_config(language=resolved_lang, is_admin=is_admin_flag)
    # Promote the requested growbox to index 0 (default focus) while keeping other tents switchable.
    ordered = list(loaded_entries)
    if (clean_growbox := opt_str(growbox)) is not None and (
        matched := _resolve_entry_in_list(ordered, growbox=clean_growbox)
    ) is not None:
        ordered.remove(matched)
        ordered.insert(0, matched)
    entity_reg = er.async_get(hass)
    with _scoped_entity_registry_cache():
        kwargs = _build_field_guide_kwargs(
            hass,
            entity_reg,
            ordered,
            language=resolved_lang,
            standalone=True,
            sidebar_enabled=_has_sidebar_dashboard(loaded_entries),
            include_settings=is_admin_flag,
        )
        now_utc = ensure_utc(dt_util.utcnow())
        for entry_obj, ctx in zip(ordered, kwargs.get("tent_contexts") or (), strict=False):
            ctx["calibration_sensors"] = build_calibration_sensor_infos(
                hass,
                entry_obj,
                now_utc=now_utc,
                lang=resolved_lang,
            )
        return build_field_guide_card_config(**kwargs, is_admin=is_admin_flag)
