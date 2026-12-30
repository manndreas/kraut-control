"""Hardware capability inventory builder for the Setup Advisor."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from types import MappingProxyType
from typing import Any, Final

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant

from ...adapters import discover_device_power_sensor, resolve_tent_bindings
from ...bindings import TentBindingsResolution, get_role_binding, get_role_control
from ...cameras import resolve_configured_cameras
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_EC_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_CARBON_FILTER_INSTALLED,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from ...engine.models import ActuatorRole, GrowthPhase
from ...entity_state import is_present_but_unavailable
from ..capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
    has_configured_power_sensors,
    resolve_entity_modes,
)
from ..capabilities import inspect_entity_control_tier as _entity_control_tier
from .models import (
    IMPORTANCE_CORE,
    IMPORTANCE_HIGH,
    IMPORTANCE_NOT_NEEDED,
    IMPORTANCE_OPTIONAL,
    IMPORTANCE_ORDER,
    IMPORTANCE_SITUATIONAL,
    CapabilityItem,
    DetailSpec,
)

__all__ = [
    "build_capability_matrix",
    "subentries_of",
]

_TIER_RANK: Final[Mapping[str, int]] = MappingProxyType(
    {
        TIER_NONE: 0,
        TIER_PASSIVE: 1,
        TIER_ON_OFF: 2,
        TIER_STEPPED: 3,
        TIER_VARIABLE: 4,
    }
)

_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    (GrowthPhase.DRYING, GrowthPhase.CURING)
)
_POST_HARVEST_UNNEEDED_SUBSYSTEMS: Final[frozenset[str]] = frozenset(("light", "irrigation"))
_BASE_SUBSYSTEM_IMPORTANCE: Final[Mapping[str, str]] = MappingProxyType(
    {
        "light": IMPORTANCE_CORE,
        "exhaust": IMPORTANCE_CORE,
        "circulation": IMPORTANCE_CORE,
        "safety_sensors": IMPORTANCE_CORE,
        "lung_room": IMPORTANCE_HIGH,
        "dehumidification": IMPORTANCE_HIGH,
        "humidification": IMPORTANCE_SITUATIONAL,
        "heating": IMPORTANCE_SITUATIONAL,
        "cooling": IMPORTANCE_SITUATIONAL,
        "irrigation": IMPORTANCE_OPTIONAL,
    }
)

_SAFETY_SENSOR_SPECS: Final[tuple[tuple[str, str], ...]] = (
    (CONF_FIRE_DETECTORS, "fire_p0"),
    (CONF_LEAK_SENSOR, "leak_p0"),
    (CONF_TENT_DOOR_SENSOR, "door_guard"),
    (CONF_IR_LEAF_TEMP_SENSOR, "ir_leaf"),
)


def _has_configured_entity_value(raw: object) -> bool:
    """Return True when ``raw`` is a non-blank entity string or list containing one."""
    if isinstance(raw, str):
        return _opt_str(raw) is not None
    if isinstance(raw, (list, tuple)):
        return any(_opt_str(item) is not None for item in raw)
    return False


def _best_tier(tiers: Iterable[str]) -> str:
    best = max(tiers, key=lambda tier: _TIER_RANK.get(tier, -1), default=TIER_NONE)
    return best if best in _TIER_RANK else TIER_NONE


def subentries_of(entry: ConfigEntry[Any], sub_type: str) -> list[ConfigSubentry]:
    """Return subentries of ``entry`` matching ``sub_type``."""
    return [sub for sub in entry.subentries.values() if sub.subentry_type == sub_type]


def _has_shading_covers(lung_sub: ConfigSubentry | None) -> bool:
    """Return True when ``lung_sub`` configures at least one non-blank shading cover."""
    if lung_sub is None:
        return False
    raw_shades = lung_sub.data.get(CONF_SHADING_COVERS)
    # Reject bare strings so malformed scalar config never iterates characters.
    return isinstance(raw_shades, (list, tuple)) and any(
        _opt_str(cover) is not None for cover in raw_shades
    )


def _room_climate_entity(lung_sub: ConfigSubentry | None) -> str | None:
    """Return a normalized ``climate.*`` room entity, matching lung-room runtime gating."""
    if lung_sub is None:
        return None
    clim_id = _opt_str(lung_sub.data.get(CONF_ROOM_CLIMATE))
    # Match lung_room.py: ignore non-climate entities that lack hvac_modes.
    if clim_id is None or not clim_id.lower().startswith("climate."):
        return None
    return clim_id.lower()


def _climate_supports_mode(hass: HomeAssistant, entity_id: str | None, mode: str) -> bool:
    """Return True if ``climate.*`` entity supports ``mode`` (cold-boot-safe via registry)."""
    eid = _opt_str(entity_id)
    if eid is None:
        return False
    modes = resolve_entity_modes(hass, eid.lower(), "hvac_modes")
    if modes is None:
        return True
    target = mode.strip().lower()
    return target in modes or "heat_cool" in modes


def _location_details(tent_eid: str | None, room_eid: str | None) -> tuple[DetailSpec, ...]:
    if tent_eid and room_eid:
        return (DetailSpec("location_both"),)
    if room_eid:
        return (DetailSpec("location_room"),)
    if tent_eid:
        return (DetailSpec("location_tent"),)
    return ()


def _resolve_subsystem_importance(
    subsystem: str,
    *,
    active_phase: GrowthPhase | None,
) -> str:
    """Return phase-aware importance tier for ``subsystem``."""
    if active_phase in _POST_HARVEST_PHASES and subsystem in _POST_HARVEST_UNNEEDED_SUBSYSTEMS:
        return IMPORTANCE_NOT_NEEDED
    return _BASE_SUBSYSTEM_IMPORTANCE.get(subsystem, IMPORTANCE_OPTIONAL)


def _resolve_role_slots(
    data: Mapping[str, object],
    resolution: TentBindingsResolution,
    role: ActuatorRole,
) -> tuple[str | None, str | None, str | None]:
    """Return ``(control, mode_select, power_switch)`` preferring resolved over stored binding."""
    resolved = next((b for b in resolution.bindings if b.role is role), None)
    stored = get_role_binding(data, role)
    control = (
        resolved.control
        if resolved is not None
        else (stored.control if stored is not None else None)
    )
    mode_select = (resolved.mode_select if resolved is not None else None) or (
        stored.mode_select if stored is not None else None
    )
    power_switch = (resolved.power_switch if resolved is not None else None) or (
        stored.power_switch if stored is not None else None
    )
    return control, mode_select, power_switch


def _build_light_subsystem(
    hass: HomeAssistant,
    data: Mapping[str, object],
    opts: Mapping[str, object],
    resolution: TentBindingsResolution,
) -> tuple[str, tuple[DetailSpec, ...], str | None, str | None]:
    light_eid, light_mode_select, light_power_switch = _resolve_role_slots(
        data, resolution, ActuatorRole.GROW_LIGHT
    )
    tier = _entity_control_tier(hass, light_eid)
    details: list[DetailSpec] = []
    if light_power_switch:
        details.append(DetailSpec("zero_watt_relay"))
    if _opt_str(opts.get(CONF_PPFD_SENSOR)):
        details.append(DetailSpec("ppfd_sensor"))
    if light_mode_select is not None:
        details.append(DetailSpec("controller_guard"))
    return tier, tuple(details), light_eid, light_power_switch


def _build_exhaust_subsystem(
    hass: HomeAssistant,
    data: Mapping[str, object],
    resolution: TentBindingsResolution,
) -> tuple[str, tuple[DetailSpec, ...], str | None, str | None]:
    exh_eid, exh_mode_select, exh_power_switch = _resolve_role_slots(
        data, resolution, ActuatorRole.EXHAUST_FAN
    )
    tier = _entity_control_tier(hass, exh_eid)
    details: list[DetailSpec] = []
    raw_carbon = data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    carbon_installed = (
        raw_carbon if isinstance(raw_carbon, bool) else DEFAULT_CARBON_FILTER_INSTALLED
    )
    if exh_eid and carbon_installed:
        details.append(DetailSpec("akf_cap"))
    if exh_mode_select is not None:
        details.append(DetailSpec("controller_guard"))
    if exh_power_switch is not None:
        details.append(DetailSpec("zero_watt_relay"))
    return tier, tuple(details), exh_eid, exh_power_switch


def _build_circulation_subsystem(
    hass: HomeAssistant,
    resolution: TentBindingsResolution,
) -> tuple[str, tuple[DetailSpec, ...], list[str]]:
    # Count resolved physical devices, not raw grouped sub-entities.
    circ_bindings = [b for b in resolution.bindings if b.role is ActuatorRole.CIRCULATION_FAN]
    circ_eids = [b.control for b in circ_bindings]
    tier = _best_tier(_entity_control_tier(hass, eid) for eid in circ_eids)
    details: list[DetailSpec] = []
    if circ_bindings:
        if len(circ_bindings) == 1:
            details.append(DetailSpec("fans_count_one"))
        else:
            details.append(DetailSpec("fans_count", params=(("count", len(circ_bindings)),)))
        if any(b.mode_select is not None for b in circ_bindings):
            details.append(DetailSpec("controller_guard"))
        if any(b.power_switch is not None for b in circ_bindings):
            details.append(DetailSpec("zero_watt_relay"))
    return tier, tuple(details), circ_eids


def _build_cooling_capability(
    hass: HomeAssistant,
    *,
    tent_cool: str | None,
    room_clim_cool: str | None,
    has_shades: bool,
) -> tuple[str, tuple[DetailSpec, ...]]:
    cool_tier = _best_tier(
        (
            _entity_control_tier(hass, tent_cool),
            _entity_control_tier(hass, room_clim_cool),
            TIER_ON_OFF if has_shades else TIER_NONE,
        )
    )
    cool_details: list[DetailSpec] = []
    if tent_cool:
        cool_details.append(DetailSpec("tent_ac"))
    if room_clim_cool:
        cool_details.append(DetailSpec("room_ac"))
    if has_shades:
        cool_details.append(DetailSpec("shading_covers"))
    return cool_tier, tuple(cool_details)


def _build_irrigation_capability(
    irr_subs: Sequence[ConfigSubentry],
) -> tuple[str, tuple[DetailSpec, ...]]:
    if not irr_subs:
        return TIER_NONE, ()
    has_vwc = any(
        (_opt_str(s.data.get(CONF_IRRIGATION_MODE)) or "").lower()
        == IRRIGATION_MODE_MOISTURE_AUTOPILOT
        for s in irr_subs
    )
    has_ec_ph = any(
        _opt_str(s.data.get(CONF_EC_SENSOR)) or _opt_str(s.data.get(CONF_PH_SENSOR))
        for s in irr_subs
    )
    irr_tier = TIER_VARIABLE if has_vwc else TIER_ON_OFF
    is_single = len(irr_subs) == 1
    if has_ec_ph:
        summary_key = "irrigation_summary_ec_ph_one" if is_single else "irrigation_summary_ec_ph"
    else:
        summary_key = "irrigation_summary_one" if is_single else "irrigation_summary"
    irr_details = (
        DetailSpec(
            summary_key,
            params=() if is_single else (("count", len(irr_subs)),),
            nested_keys=(
                ("mode", "irrigation_mode_vwc" if has_vwc else "irrigation_mode_schedule"),
            ),
        ),
    )
    return irr_tier, irr_details


def _build_lung_room_capability(
    hass: HomeAssistant,
    lung_sub: ConfigSubentry | None,
    *,
    room_dehum: str | None,
    room_hum: str | None,
    room_clim: str | None,
    has_shades: bool,
) -> tuple[str, tuple[DetailSpec, ...]]:
    if lung_sub is None:
        return TIER_NONE, ()
    vent_eid = _opt_str(lung_sub.data.get(CONF_ROOM_VENTILATION_ENTITY))
    extract_eid = _opt_str(lung_sub.data.get(CONF_ROOM_EXTRACT_FAN))
    # Any linked lung room provides passive sensors (delta-AH checks) as a T1 floor.
    lr_tier = _best_tier(
        (
            TIER_PASSIVE,
            _entity_control_tier(hass, vent_eid),
            _entity_control_tier(hass, extract_eid),
            _entity_control_tier(hass, room_dehum),
            _entity_control_tier(hass, room_hum),
            _entity_control_tier(hass, room_clim),
            TIER_ON_OFF if has_shades else TIER_NONE,
        )
    )
    lr_details = (DetailSpec("kwl_linked" if (vent_eid or extract_eid) else "room_sensors_gm3"),)
    return lr_tier, lr_details


def _outdoor_detail_spec(opts: Mapping[str, object]) -> DetailSpec | None:
    outdoor_eid = _opt_str(opts.get(CONF_OUTDOOR_WEATHER_ENTITY))
    outdoor_hum_eid = _opt_str(opts.get(CONF_OUTDOOR_HUMIDITY_SENSOR))
    if outdoor_eid is not None:
        if outdoor_eid.lower().startswith("sensor.") and outdoor_hum_eid is None:
            return DetailSpec("outdoor_single_sensor")
        return DetailSpec("outdoor")
    if outdoor_hum_eid is not None:
        return DetailSpec("outdoor_single_sensor")
    return None


def _camera_detail_spec(hass: HomeAssistant, opts: Mapping[str, object]) -> DetailSpec | None:
    cameras = resolve_configured_cameras(opts)
    if not cameras:
        return None
    unavail_count = sum(1 for cam in cameras if is_present_but_unavailable(hass, cam.entity_id))
    if len(cameras) == 1:
        return DetailSpec("camera_unavailable" if unavail_count else "camera")
    if unavail_count > 0:
        return DetailSpec(
            "cameras_count_unavailable",
            params=(("count", len(cameras)), ("unavailable", unavail_count)),
        )
    return DetailSpec("cameras_count", params=(("count", len(cameras)),))


def _build_safety_sensor_details(
    hass: HomeAssistant,
    data: Mapping[str, object],
    opts: Mapping[str, object],
    *,
    tent_power_candidates: Sequence[str],
    lung_sub: ConfigSubentry | None = None,
    irr_subs: Sequence[ConfigSubentry] = (),
    binding_subs: Sequence[ConfigSubentry] = (),
    has_binding_power_sensor: bool = False,
) -> tuple[DetailSpec, ...]:
    sec_details: list[DetailSpec] = []
    seen_keys: set[str] = set()
    for opt_key, spec_key in _SAFETY_SENSOR_SPECS:
        has_tent_val = _has_configured_entity_value(opts.get(opt_key))
        has_room_fire = (
            opt_key == CONF_FIRE_DETECTORS
            and lung_sub is not None
            and _has_configured_entity_value(lung_sub.data.get(CONF_ROOM_FIRE_DETECTORS))
        )
        if (has_tent_val or has_room_fire) and spec_key not in seen_keys:
            seen_keys.add(spec_key)
            sec_details.append(DetailSpec(spec_key))
    if (
        has_binding_power_sensor
        or has_configured_power_sensors(data, opts, irr_subs, binding_subs)
        or any(discover_device_power_sensor(hass, eid) is not None for eid in tent_power_candidates)
    ):
        sec_details.append(DetailSpec("power_kwh"))
    if _opt_str(opts.get(CONF_CO2_SENSOR)):
        sec_details.append(DetailSpec("co2"))
    if (outdoor_spec := _outdoor_detail_spec(opts)) is not None:
        sec_details.append(outdoor_spec)
    if (camera_spec := _camera_detail_spec(hass, opts)) is not None:
        sec_details.append(camera_spec)
    return tuple(sec_details) if sec_details else (DetailSpec("default_canopy"),)


def build_capability_matrix(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    active_phase: GrowthPhase | None = None,
    binding_resolution: TentBindingsResolution | None = None,
) -> tuple[CapabilityItem, ...]:
    """Derive a deterministic, importance-sorted 10-subsystem hardware inventory."""
    data = entry.data
    opts = entry.options
    lung_subs = subentries_of(entry, SUBENTRY_TYPE_LUNG_ROOM)
    lung_sub = lung_subs[0] if lung_subs else None
    irr_subs = subentries_of(entry, SUBENTRY_TYPE_IRRIGATION_ZONE)
    binding_subs = subentries_of(entry, SUBENTRY_TYPE_DEVICE_BINDING)
    resolution = (
        binding_resolution
        if binding_resolution is not None
        else resolve_tent_bindings(
            hass,
            data=data,
            options=opts,
            subentries=entry.subentries.values(),
        )
    )

    light_tier, light_details, light_eid, light_power_switch = _build_light_subsystem(
        hass, data, opts, resolution
    )
    exh_tier, exh_details, exh_eid, exh_power_switch = _build_exhaust_subsystem(
        hass, data, resolution
    )
    circ_tier, circ_details, circ_eids = _build_circulation_subsystem(hass, resolution)

    tent_dehum = get_role_control(data, ActuatorRole.DEHUMIDIFIER)
    room_dehum = _opt_str(lung_sub.data.get(CONF_ROOM_DEHUMIDIFIER)) if lung_sub else None
    dehum_tier = _best_tier(
        (_entity_control_tier(hass, tent_dehum), _entity_control_tier(hass, room_dehum))
    )

    tent_hum = get_role_control(data, ActuatorRole.HUMIDIFIER)
    room_hum = _opt_str(lung_sub.data.get(CONF_ROOM_HUMIDIFIER)) if lung_sub else None
    hum_tier = _best_tier(
        (_entity_control_tier(hass, tent_hum), _entity_control_tier(hass, room_hum))
    )

    has_shades = _has_shading_covers(lung_sub)
    tent_cool = get_role_control(data, ActuatorRole.COOLER)
    room_clim = _room_climate_entity(lung_sub)
    room_clim_cool = room_clim if _climate_supports_mode(hass, room_clim, "cool") else None
    room_clim_heat = room_clim if _climate_supports_mode(hass, room_clim, "heat") else None
    cool_tier, cool_details = _build_cooling_capability(
        hass,
        tent_cool=tent_cool,
        room_clim_cool=room_clim_cool,
        has_shades=has_shades,
    )

    tent_heat = get_role_control(data, ActuatorRole.HEATER)
    heat_tier = _best_tier(
        (_entity_control_tier(hass, tent_heat), _entity_control_tier(hass, room_clim_heat))
    )

    irr_tier, irr_details = _build_irrigation_capability(irr_subs)
    lr_tier, lr_details = _build_lung_room_capability(
        hass,
        lung_sub,
        room_dehum=room_dehum,
        room_hum=room_hum,
        room_clim=room_clim,
        has_shades=has_shades,
    )

    irr_actuators = [
        act_id
        for sub in irr_subs
        if (act_id := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None
    ]
    tent_power_candidates = tuple(
        dict.fromkeys(
            eid
            for eid in (
                light_eid,
                light_power_switch,
                exh_eid,
                exh_power_switch,
                *circ_eids,
                *(b.power_switch for b in resolution.bindings if b.power_switch is not None),
                tent_hum,
                tent_dehum,
                tent_heat,
                tent_cool,
                *irr_actuators,
            )
            if eid is not None
        )
    )
    sec_details = _build_safety_sensor_details(
        hass,
        data,
        opts,
        tent_power_candidates=tent_power_candidates,
        lung_sub=lung_sub,
        irr_subs=irr_subs,
        binding_subs=binding_subs,
        has_binding_power_sensor=any(b.power_sensor is not None for b in resolution.bindings),
    )

    raw_specs: tuple[tuple[str, str, tuple[DetailSpec, ...]], ...] = (
        ("light", light_tier, light_details),
        ("exhaust", exh_tier, exh_details),
        ("circulation", circ_tier, circ_details),
        ("safety_sensors", TIER_PASSIVE, sec_details),
        ("lung_room", lr_tier, lr_details),
        ("dehumidification", dehum_tier, _location_details(tent_dehum, room_dehum)),
        ("humidification", hum_tier, _location_details(tent_hum, room_hum)),
        ("heating", heat_tier, _location_details(tent_heat, room_clim_heat)),
        ("cooling", cool_tier, cool_details),
        ("irrigation", irr_tier, irr_details),
    )
    raw_items = (
        CapabilityItem(
            key,
            tier,
            details,
            importance=_resolve_subsystem_importance(key, active_phase=active_phase),
        )
        for key, tier, details in raw_specs
    )
    return tuple(sorted(raw_items, key=lambda item: IMPORTANCE_ORDER.get(item.importance, 99)))
