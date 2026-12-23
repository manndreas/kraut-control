"""Hardware capability inventory builder for the Setup Advisor."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant

from ...adapters import discover_device_power_sensor, resolve_tent_bindings
from ...bindings import TentBindingsResolution, get_role_binding, get_role_control
from ...cameras import resolve_configured_cameras
from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_EC_SENSOR,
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
from ..capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
    has_configured_power_sensors,
)
from ..capabilities import inspect_entity_control_tier as _entity_control_tier
from ..capabilities import registry_capability as _registry_capability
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


def _best_tier(tiers: list[str]) -> str:
    rank = {TIER_NONE: 0, TIER_PASSIVE: 1, TIER_ON_OFF: 2, TIER_STEPPED: 3, TIER_VARIABLE: 4}
    return max(tiers, key=lambda t: rank.get(t, 0), default=TIER_NONE)


def subentries_of(entry: ConfigEntry[Any], sub_type: str) -> list[ConfigSubentry]:
    """Return subentries of ``entry`` matching ``sub_type``."""
    return [sub for sub in entry.subentries.values() if sub.subentry_type == sub_type]


def _climate_supports_mode(hass: HomeAssistant, entity_id: str | None, mode: str) -> bool:
    """Return True if ``climate.*`` entity supports ``mode`` (cold-boot-safe via registry)."""
    if not entity_id:
        return False
    raw_modes: Any = None
    state = hass.states.get(entity_id)
    if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        raw_modes = state.attributes.get("hvac_modes")
    if not (isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes):
        raw_modes = _registry_capability(hass, entity_id, "hvac_modes")
    if not isinstance(raw_modes, (list, tuple, set, frozenset)) or not raw_modes:
        return True
    normalized = {str(m).strip().lower() for m in raw_modes}
    return mode in normalized or "heat_cool" in normalized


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
    is_post_harvest = active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)
    if is_post_harvest and subsystem in ("light", "irrigation"):
        return IMPORTANCE_NOT_NEEDED
    if subsystem in ("light", "exhaust", "circulation", "safety_sensors"):
        return IMPORTANCE_CORE
    if subsystem in ("lung_room", "dehumidification"):
        return IMPORTANCE_HIGH
    if subsystem in ("humidification", "heating", "cooling"):
        return IMPORTANCE_SITUATIONAL
    return IMPORTANCE_OPTIONAL


def _build_light_subsystem(
    hass: HomeAssistant,
    data: Mapping[str, Any],
    opts: Mapping[str, Any],
    resolution: TentBindingsResolution,
) -> tuple[str, tuple[DetailSpec, ...], str | None, str | None]:
    light_binding = next(
        (b for b in resolution.bindings if b.role is ActuatorRole.GROW_LIGHT),
        None,
    )
    stored_light = get_role_binding(data, ActuatorRole.GROW_LIGHT)
    light_eid = (
        light_binding.control
        if light_binding is not None
        else (stored_light.control if stored_light is not None else None)
    )
    light_power_switch = (
        light_binding.power_switch
        if light_binding is not None and light_binding.power_switch is not None
        else (stored_light.power_switch if stored_light is not None else None)
    )
    tier = _entity_control_tier(hass, light_eid)
    details: list[DetailSpec] = []
    if light_power_switch:
        details.append(DetailSpec("zero_watt_relay"))
    if _opt_str(opts.get(CONF_PPFD_SENSOR)):
        details.append(DetailSpec("ppfd_sensor"))
    if light_binding is not None and light_binding.mode_select is not None:
        details.append(DetailSpec("controller_guard"))
    return tier, tuple(details), light_eid, light_power_switch


def _build_exhaust_subsystem(
    hass: HomeAssistant,
    data: Mapping[str, Any],
    resolution: TentBindingsResolution,
) -> tuple[str, tuple[DetailSpec, ...], str | None]:
    exhaust_binding = next(
        (b for b in resolution.bindings if b.role is ActuatorRole.EXHAUST_FAN),
        None,
    )
    exh_eid = (
        exhaust_binding.control
        if exhaust_binding is not None
        else get_role_control(data, ActuatorRole.EXHAUST_FAN)
    )
    tier = _entity_control_tier(hass, exh_eid)
    details: list[DetailSpec] = []
    if exh_eid and bool(data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)):
        details.append(DetailSpec("akf_cap"))
    if exhaust_binding is not None and exhaust_binding.mode_select is not None:
        details.append(DetailSpec("controller_guard"))
    if exhaust_binding is not None and exhaust_binding.power_switch is not None:
        details.append(DetailSpec("zero_watt_relay"))
    return tier, tuple(details), exh_eid


def _build_circulation_subsystem(
    hass: HomeAssistant,
    resolution: TentBindingsResolution,
) -> tuple[str, tuple[DetailSpec, ...], list[str]]:
    # Count resolved physical devices, not raw grouped sub-entities.
    circ_bindings = [b for b in resolution.bindings if b.role is ActuatorRole.CIRCULATION_FAN]
    circ_eids = [b.control for b in circ_bindings]
    tier = _best_tier([_entity_control_tier(hass, e) for e in circ_eids])
    details: list[DetailSpec] = []
    if circ_bindings:
        details.append(DetailSpec("fans_count", params=(("count", len(circ_bindings)),)))
        if any(b.mode_select is not None for b in circ_bindings):
            details.append(DetailSpec("controller_guard"))
    return tier, tuple(details), circ_eids


def _build_cooling_capability(
    hass: HomeAssistant,
    *,
    tent_cool: str | None,
    room_clim_cool: str | None,
    lung_sub: ConfigSubentry | None,
) -> tuple[str, tuple[DetailSpec, ...]]:
    raw_shades = lung_sub.data.get(CONF_SHADING_COVERS) if lung_sub else None
    has_shades = isinstance(raw_shades, (list, tuple)) and any(
        isinstance(c, str) and c.strip() for c in raw_shades
    )
    cool_tier = _best_tier(
        [
            _entity_control_tier(hass, tent_cool),
            _entity_control_tier(hass, room_clim_cool),
            TIER_ON_OFF if has_shades else TIER_NONE,
        ]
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
    irr_subs: list[ConfigSubentry],
) -> tuple[str, tuple[DetailSpec, ...]]:
    if not irr_subs:
        return TIER_NONE, ()
    has_vwc = any(
        str(s.data.get(CONF_IRRIGATION_MODE, "")) == IRRIGATION_MODE_MOISTURE_AUTOPILOT
        for s in irr_subs
    )
    has_ec_ph = any(
        _opt_str(s.data.get(CONF_EC_SENSOR)) or _opt_str(s.data.get(CONF_PH_SENSOR))
        for s in irr_subs
    )
    irr_tier = TIER_VARIABLE if has_vwc else TIER_ON_OFF
    irr_details = (
        DetailSpec(
            "irrigation_summary_ec_ph" if has_ec_ph else "irrigation_summary",
            params=(("count", len(irr_subs)),),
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
) -> tuple[str, tuple[DetailSpec, ...]]:
    if lung_sub is None:
        return TIER_NONE, ()
    vent_eid = _opt_str(lung_sub.data.get(CONF_ROOM_VENTILATION_ENTITY))
    extract_eid = _opt_str(lung_sub.data.get(CONF_ROOM_EXTRACT_FAN))
    raw_shades = lung_sub.data.get(CONF_SHADING_COVERS)
    has_room_shades = isinstance(raw_shades, (list, tuple)) and any(
        isinstance(c, str) and c.strip() for c in raw_shades
    )
    # Any linked lung room provides passive sensors (delta-AH checks) as a T1 floor.
    lr_tier = _best_tier(
        [
            TIER_PASSIVE,
            _entity_control_tier(hass, vent_eid),
            _entity_control_tier(hass, extract_eid),
            _entity_control_tier(hass, room_dehum),
            _entity_control_tier(hass, room_hum),
            _entity_control_tier(hass, room_clim),
            TIER_ON_OFF if has_room_shades else TIER_NONE,
        ]
    )
    lr_details = (DetailSpec("kwl_linked" if (vent_eid or extract_eid) else "room_sensors_gm3"),)
    return lr_tier, lr_details


def _build_safety_sensor_details(
    hass: HomeAssistant,
    data: Mapping[str, Any],
    opts: Mapping[str, Any],
    *,
    tent_power_candidates: list[str],
    irr_subs: Sequence[ConfigSubentry] = (),
    binding_subs: Sequence[ConfigSubentry] = (),
    has_binding_power_sensor: bool = False,
) -> tuple[DetailSpec, ...]:
    sec_details: list[DetailSpec] = []
    for opt_key, spec_key in (
        (CONF_LEAK_SENSOR, "leak_p0"),
        (CONF_TENT_DOOR_SENSOR, "door_guard"),
        (CONF_IR_LEAF_TEMP_SENSOR, "ir_leaf"),
    ):
        if _opt_str(opts.get(opt_key)):
            sec_details.append(DetailSpec(spec_key))
    if (
        has_binding_power_sensor
        or has_configured_power_sensors(data, opts, irr_subs, binding_subs)
        or any(discover_device_power_sensor(hass, eid) is not None for eid in tent_power_candidates)
    ):
        sec_details.append(DetailSpec("power_kwh"))
    if _opt_str(opts.get(CONF_CO2_SENSOR)):
        sec_details.append(DetailSpec("co2"))
    outdoor_eid = _opt_str(opts.get(CONF_OUTDOOR_WEATHER_ENTITY))
    outdoor_hum_eid = _opt_str(opts.get(CONF_OUTDOOR_HUMIDITY_SENSOR))
    if outdoor_eid is not None:
        if outdoor_eid.startswith("sensor.") and outdoor_hum_eid is None:
            sec_details.append(DetailSpec("outdoor_single_sensor"))
        else:
            sec_details.append(DetailSpec("outdoor"))
    elif outdoor_hum_eid is not None:
        sec_details.append(DetailSpec("outdoor_single_sensor"))
    cameras = resolve_configured_cameras(opts)
    if cameras:
        unavail_count = sum(
            1
            for cam in cameras
            if (st := hass.states.get(cam.entity_id)) is not None
            and st.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)
        )
        if len(cameras) == 1:
            sec_details.append(DetailSpec("camera_unavailable" if unavail_count else "camera"))
        elif unavail_count > 0:
            sec_details.append(
                DetailSpec(
                    "cameras_count_unavailable",
                    params=(("count", len(cameras)), ("unavailable", unavail_count)),
                )
            )
        else:
            sec_details.append(DetailSpec("cameras_count", params=(("count", len(cameras)),)))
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
    exh_tier, exh_details, exh_eid = _build_exhaust_subsystem(hass, data, resolution)
    circ_tier, circ_details, circ_eids = _build_circulation_subsystem(hass, resolution)

    tent_dehum = get_role_control(data, ActuatorRole.DEHUMIDIFIER)
    room_dehum = _opt_str(lung_sub.data.get(CONF_ROOM_DEHUMIDIFIER)) if lung_sub else None
    dehum_tier = _best_tier(
        [_entity_control_tier(hass, tent_dehum), _entity_control_tier(hass, room_dehum)]
    )

    tent_hum = get_role_control(data, ActuatorRole.HUMIDIFIER)
    room_hum = _opt_str(lung_sub.data.get(CONF_ROOM_HUMIDIFIER)) if lung_sub else None
    hum_tier = _best_tier(
        [_entity_control_tier(hass, tent_hum), _entity_control_tier(hass, room_hum)]
    )

    tent_cool = get_role_control(data, ActuatorRole.COOLER)
    room_clim = _opt_str(lung_sub.data.get(CONF_ROOM_CLIMATE)) if lung_sub else None
    room_clim_cool = room_clim if _climate_supports_mode(hass, room_clim, "cool") else None
    room_clim_heat = room_clim if _climate_supports_mode(hass, room_clim, "heat") else None
    cool_tier, cool_details = _build_cooling_capability(
        hass,
        tent_cool=tent_cool,
        room_clim_cool=room_clim_cool,
        lung_sub=lung_sub,
    )

    tent_heat = get_role_control(data, ActuatorRole.HEATER)
    heat_tier = _best_tier(
        [_entity_control_tier(hass, tent_heat), _entity_control_tier(hass, room_clim_heat)]
    )

    irr_tier, irr_details = _build_irrigation_capability(irr_subs)
    lr_tier, lr_details = _build_lung_room_capability(
        hass,
        lung_sub,
        room_dehum=room_dehum,
        room_hum=room_hum,
        room_clim=room_clim,
    )

    irr_actuators = [
        act_id
        for sub in irr_subs
        if (act_id := _opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None
    ]
    tent_power_candidates = [
        eid
        for eid in (
            light_eid,
            light_power_switch,
            exh_eid,
            *circ_eids,
            tent_hum,
            tent_dehum,
            tent_heat,
            tent_cool,
            *irr_actuators,
        )
        if eid is not None
    ]
    sec_details = _build_safety_sensor_details(
        hass,
        data,
        opts,
        tent_power_candidates=tent_power_candidates,
        irr_subs=irr_subs,
        binding_subs=binding_subs,
        has_binding_power_sensor=any(b.power_sensor is not None for b in resolution.bindings),
    )

    raw_items = (
        CapabilityItem(
            "light",
            light_tier,
            light_details,
            importance=_resolve_subsystem_importance("light", active_phase=active_phase),
        ),
        CapabilityItem(
            "exhaust",
            exh_tier,
            exh_details,
            importance=_resolve_subsystem_importance("exhaust", active_phase=active_phase),
        ),
        CapabilityItem(
            "circulation",
            circ_tier,
            circ_details,
            importance=_resolve_subsystem_importance("circulation", active_phase=active_phase),
        ),
        CapabilityItem(
            "safety_sensors",
            TIER_PASSIVE,
            sec_details,
            importance=_resolve_subsystem_importance("safety_sensors", active_phase=active_phase),
        ),
        CapabilityItem(
            "lung_room",
            lr_tier,
            lr_details,
            importance=_resolve_subsystem_importance("lung_room", active_phase=active_phase),
        ),
        CapabilityItem(
            "dehumidification",
            dehum_tier,
            _location_details(tent_dehum, room_dehum),
            importance=_resolve_subsystem_importance("dehumidification", active_phase=active_phase),
        ),
        CapabilityItem(
            "humidification",
            hum_tier,
            _location_details(tent_hum, room_hum),
            importance=_resolve_subsystem_importance("humidification", active_phase=active_phase),
        ),
        CapabilityItem(
            "heating",
            heat_tier,
            _location_details(tent_heat, room_clim_heat),
            importance=_resolve_subsystem_importance("heating", active_phase=active_phase),
        ),
        CapabilityItem(
            "cooling",
            cool_tier,
            cool_details,
            importance=_resolve_subsystem_importance("cooling", active_phase=active_phase),
        ),
        CapabilityItem(
            "irrigation",
            irr_tier,
            irr_details,
            importance=_resolve_subsystem_importance("irrigation", active_phase=active_phase),
        ),
    )
    return tuple(sorted(raw_items, key=lambda item: IMPORTANCE_ORDER.get(item.importance, 99)))
