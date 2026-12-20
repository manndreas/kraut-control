"""Factory helpers constructing hardware adapters from config-entry bindings."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ..const import (
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    DEFAULT_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine.models import ActuatorRole
from .base import DEFAULT_WRITE_GUARD, HardwareAdapter, WriteGuardConfig
from .composite import UIS_CONFLICTING_MODES, AcInfinityUisAdapter, SwitchedDimmerAdapter
from .entities import (
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    NumberActuatorAdapter,
    SelectActuatorAdapter,
    SwitchActuatorAdapter,
    ValveActuatorAdapter,
)
from .override import ManualOverrideTracker
from .room_ventilation import RoomVentilationAdapter

if TYPE_CHECKING:
    from ..engine.arbiter import SharedLungRoomTargets


def create_entity_adapter(
    hass: HomeAssistant,
    *,
    entity_id: str,
    role: ActuatorRole,
    actuator_id: str | None = None,
    override_tracker: ManualOverrideTracker | None = None,
    power_sensor_entity_id: str | None = None,
    power_sensor_shared: bool = False,
    min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT,
    write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
) -> HardwareAdapter:
    """Instantiate the appropriate ``HardwareAdapter`` for an entity domain."""
    resolved_id = actuator_id or entity_id
    domain = entity_id.split(".", maxsplit=1)[0]
    common: dict[str, Any] = {
        "actuator_id": resolved_id,
        "role": role,
        "override_tracker": override_tracker,
        "power_sensor_entity_id": power_sensor_entity_id,
        "power_sensor_shared": power_sensor_shared,
        "write_guard": write_guard,
    }

    if domain == "light":
        return LightActuatorAdapter(
            hass,
            entity_id=entity_id,
            min_dim_percent=min_dim_percent,
            **common,
        )
    if domain == "fan":
        return FanActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "switch":
        return SwitchActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "number":
        # min_dim_percent is the LED driver dropout floor, so apply it only to grow lights.
        dim_floor = min_dim_percent if role is ActuatorRole.GROW_LIGHT else 0.0
        return NumberActuatorAdapter(
            hass,
            entity_id=entity_id,
            min_dim_percent=dim_floor,
            **common,
        )
    if domain == "select":
        return SelectActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "humidifier":
        return HumidifierActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "climate":
        return ClimateActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "valve":
        return ValveActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "cover":
        return CoverActuatorAdapter(hass, entity_id=entity_id, **common)

    msg = f"Unsupported entity domain '{domain}' for KrautControl actuator '{entity_id}'"
    raise ValueError(msg)


# AC Infinity entity IDs inherit the HA UI language at creation (EN/DE), so match both.
_SPEED_SUFFIXES = (
    "_on_power_level",
    "_on_power",
    "_power_level",
    "_einschaltstufe",
    "_leistungsstufe",
    "_stufe",
    "_speed",
    "_level",
)
_MODE_SUFFIXES = (
    "_active_mode",
    "_aktiver_modus",
    "_betriebsmodus",
    "_mode",
    "_modus",
)
_PORT_TOKEN_RE = re.compile(r"(?:^|[_\-\s])port[_\-\s]*(\d+)(?:$|[_\-\s])", re.IGNORECASE)


def _strip_suffix(text: str, suffixes: tuple[str, ...]) -> str:
    lower = text.lower()
    for suffix in suffixes:
        if lower.endswith(suffix):
            return text[: len(text) - len(suffix)]
    return text


def _extract_port_number(*values: str | None) -> str | None:
    for val in values:
        if not val:
            continue
        if (match := _PORT_TOKEN_RE.search(val)) is not None:
            return match.group(1)
    return None


def _collect_uis_mode_candidates(
    hass: HomeAssistant,
    ent_reg: er.EntityRegistry,
    device_id: str,
) -> tuple[list[er.RegistryEntry], int]:
    candidates: list[er.RegistryEntry] = []
    number_siblings = 0
    for sibling in er.async_entries_for_device(
        ent_reg,
        device_id,
        include_disabled_entities=False,
    ):
        if sibling.domain == "number":
            number_siblings += 1
            continue
        if sibling.domain != "select":
            continue
        state = hass.states.get(sibling.entity_id)
        raw_opts = state.attributes.get("options") if state is not None else None
        # Prefer live options inspection; fall back to platform/suffix heuristic during boot
        # before the select entity has published its options attribute.
        if isinstance(raw_opts, (list, tuple)) and raw_opts:
            norm_opts = {str(opt).strip().lower() for opt in raw_opts}
            if "on" in norm_opts and "off" in norm_opts and norm_opts & UIS_CONFLICTING_MODES:
                candidates.append(sibling)
        elif sibling.platform == "ac_infinity" and sibling.entity_id.lower().endswith(
            _MODE_SUFFIXES
        ):
            candidates.append(sibling)
    return candidates, number_siblings


def discover_uis_mode_select(hass: HomeAssistant, speed_entity_id: str) -> str | None:
    """Auto-discover a sibling UIS mode ``select.*`` entity on the same Home Assistant device."""
    if not speed_entity_id.startswith("number."):
        return None
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get(speed_entity_id)
    if reg_entry is None or reg_entry.device_id is None:
        return None

    candidates, number_siblings = _collect_uis_mode_candidates(hass, ent_reg, reg_entry.device_id)
    if not candidates:
        return None

    speed_obj = speed_entity_id.split(".", maxsplit=1)[1]
    prefix = _strip_suffix(speed_obj, _SPEED_SUFFIXES)
    matched = [
        cand.entity_id
        for cand in candidates
        if _strip_suffix(cand.entity_id.split(".", maxsplit=1)[1], _MODE_SUFFIXES) == prefix
        or cand.entity_id.split(".", maxsplit=1)[1].startswith(f"{prefix}_")
    ]
    if len(matched) == 1:
        return matched[0]

    # Multi-port fallback 1: match stripped unique_id stem (e.g. ctrl123_port2_*)
    speed_uid = reg_entry.unique_id or ""
    if speed_uid:
        uid_stem = _strip_suffix(speed_uid, _SPEED_SUFFIXES)
        if uid_stem != speed_uid:
            uid_matched = [
                cand.entity_id
                for cand in candidates
                if cand.unique_id and _strip_suffix(cand.unique_id, _MODE_SUFFIXES) == uid_stem
            ]
            if len(uid_matched) == 1:
                return uid_matched[0]

    # Multi-port fallback 2: match explicit port number token across unique_id / entity_id
    speed_port = _extract_port_number(reg_entry.unique_id, speed_entity_id)
    if speed_port is not None:
        port_matched = [
            cand.entity_id
            for cand in candidates
            if _extract_port_number(cand.unique_id, cand.entity_id) == speed_port
        ]
        if len(port_matched) == 1:
            return port_matched[0]

    # Only fall back to the sole candidate on single-port devices to avoid cross-wiring
    # ports on multi-port UIS controllers.
    if len(candidates) == 1 and number_siblings <= 1:
        return candidates[0].entity_id
    return None


def discover_device_power_sensor(hass: HomeAssistant, entity_id: str) -> str | None:
    """Auto-discover a unique enabled ``device_class=power`` sibling sensor on the same device."""
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get(entity_id)
    if reg_entry is None or reg_entry.device_id is None:
        return None

    candidates: list[str] = []
    for sibling in er.async_entries_for_device(
        ent_reg,
        reg_entry.device_id,
        include_disabled_entities=False,
    ):
        if sibling.domain != "sensor" or sibling.entity_id == entity_id:
            continue
        dev_cls = sibling.device_class or sibling.original_device_class
        if dev_cls is None:
            state = hass.states.get(sibling.entity_id)
            dev_cls = state.attributes.get("device_class") if state is not None else None
        if dev_cls == SensorDeviceClass.POWER:
            candidates.append(sibling.entity_id)

    return candidates[0] if len(candidates) == 1 else None


def _create_tent_actuator_adapter(
    hass: HomeAssistant,
    *,
    entity_id: str,
    role: ActuatorRole,
    actuator_id: str | None = None,
    override_tracker: ManualOverrideTracker | None = None,
    explicit_mode_select: str | None = None,
    power_sensor_entity_id: str | None = None,
    power_sensor_shared: bool = False,
    min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT,
) -> HardwareAdapter:
    """Create a UIS composite adapter when a sibling mode select exists, else a domain adapter."""
    resolved_id = actuator_id or entity_id
    mode_select = explicit_mode_select or discover_uis_mode_select(hass, entity_id)
    if entity_id.startswith("number.") and mode_select is not None:
        dim_floor = min_dim_percent if role is ActuatorRole.GROW_LIGHT else 0.0
        return AcInfinityUisAdapter(
            hass,
            actuator_id=resolved_id,
            role=role,
            speed_number_entity_id=entity_id,
            mode_select_entity_id=mode_select,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            min_dim_percent=dim_floor,
        )
    return create_entity_adapter(
        hass,
        entity_id=entity_id,
        role=role,
        actuator_id=resolved_id,
        override_tracker=override_tracker,
        power_sensor_entity_id=power_sensor_entity_id,
        power_sensor_shared=power_sensor_shared,
        min_dim_percent=min_dim_percent,
    )


def _discover_shared_power_ids(
    owner_power_pairs: Iterable[tuple[str, str | None]],
) -> set[str]:
    """Return power sensor entity IDs referenced by 2+ actuators (e.g. shared power strip)."""
    power_owners: dict[str, set[str]] = {}
    for owner_key, pid in owner_power_pairs:
        if pid is not None:
            power_owners.setdefault(pid, set()).add(owner_key)
    return {pid for pid, owners in power_owners.items() if len(owners) >= 2}


def _build_grow_light_adapter(
    hass: HomeAssistant,
    *,
    light_id: str,
    light_power_switch: str | None,
    light_power: str | None,
    shared_power_ids: set[str],
    override_tracker: ManualOverrideTracker,
    min_dim: float,
) -> HardwareAdapter:
    if (
        light_power_switch is not None
        and light_power_switch != light_id
        and not light_id.startswith("switch.")
    ):
        inner_dimmer = _create_tent_actuator_adapter(
            hass,
            entity_id=light_id,
            role=ActuatorRole.GROW_LIGHT,
            actuator_id=light_id,
            # Let SwitchedDimmerAdapter own override registration so convergence checks the relay.
            override_tracker=None,
            min_dim_percent=min_dim,
        )
        return SwitchedDimmerAdapter(
            hass,
            actuator_id=light_id,
            role=ActuatorRole.GROW_LIGHT,
            power_switch_entity_id=light_power_switch,
            dimmer_adapter=inner_dimmer,
            override_tracker=override_tracker,
            power_sensor_entity_id=light_power,
            power_sensor_shared=bool(light_power in shared_power_ids),
        )
    return _create_tent_actuator_adapter(
        hass,
        entity_id=light_id,
        role=ActuatorRole.GROW_LIGHT,
        override_tracker=override_tracker,
        power_sensor_entity_id=light_power,
        power_sensor_shared=bool(light_power in shared_power_ids),
        min_dim_percent=min_dim,
    )


def build_tent_adapters(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    override_tracker: ManualOverrideTracker,
    subentries: Iterable[ConfigSubentry] = (),
) -> dict[str, HardwareAdapter]:
    """Build all configured primary tent adapters for a growbox ConfigEntry."""
    adapters: dict[str, HardwareAdapter] = {}
    subentry_list = tuple(subentries)
    min_dim = float(options.get(CONF_MIN_DIM_PERCENT, DEFAULT_MIN_DIM_PERCENT))

    light_id = _optional_str(data.get(CONF_GROW_LIGHT))
    light_power_switch = _optional_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH))
    exhaust_id = _optional_str(data.get(CONF_EXHAUST_FAN))
    circ_ids = list(
        dict.fromkeys(
            fan_id.strip()
            for fan_id in data.get(CONF_CIRCULATION_FANS, ())
            if isinstance(fan_id, str) and fan_id.strip()
        )
    )
    hum_id = _optional_str(data.get(CONF_HUMIDIFIER))
    dehum_id = _optional_str(data.get(CONF_DEHUMIDIFIER))
    heater_id = _optional_str(data.get(CONF_HEATER))
    cooler_id = _optional_str(data.get(CONF_COOLER))

    # Prefer the mains relay's power sensor over the dimmer's when a power switch is paired.
    light_power = _optional_str(options.get(CONF_POWER_SENSOR)) or (
        (
            discover_device_power_sensor(hass, light_power_switch)
            if light_power_switch is not None
            else None
        )
        or (discover_device_power_sensor(hass, light_id) if light_id is not None else None)
    )
    raw_exhaust_power = _optional_str(data.get(CONF_EXHAUST_POWER_SENSOR)) or (
        discover_device_power_sensor(hass, exhaust_id) if exhaust_id is not None else None
    )
    circ_powers: dict[str, str | None] = {
        fid: discover_device_power_sensor(hass, fid) for fid in circ_ids
    }
    hum_power = _optional_str(options.get(CONF_HUMIDIFIER_POWER_SENSOR)) or (
        discover_device_power_sensor(hass, hum_id) if hum_id is not None else None
    )
    dehum_power = _optional_str(options.get(CONF_DEHUMIDIFIER_POWER_SENSOR)) or (
        discover_device_power_sensor(hass, dehum_id) if dehum_id is not None else None
    )
    heater_power = discover_device_power_sensor(hass, heater_id) if heater_id is not None else None
    cooler_power = discover_device_power_sensor(hass, cooler_id) if cooler_id is not None else None
    irr_entries: list[tuple[str, str | None]] = [
        (
            irr_act_id,
            _optional_str(sub.data.get(CONF_PUMP_POWER_SENSOR))
            or discover_device_power_sensor(hass, irr_act_id),
        )
        for sub in subentry_list
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        and (irr_act_id := _optional_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None
    ]

    shared_power_ids = _discover_shared_power_ids(
        [
            (light_id or "__light__", light_power),
            (exhaust_id or "__exhaust__", raw_exhaust_power),
            *circ_powers.items(),
            (hum_id or "__humidifier__", hum_power),
            (dehum_id or "__dehumidifier__", dehum_power),
            (heater_id or "__heater__", heater_power),
            (cooler_id or "__cooler__", cooler_power),
            *irr_entries,
        ]
    )

    if light_id is not None:
        adapters[light_id] = _build_grow_light_adapter(
            hass,
            light_id=light_id,
            light_power_switch=light_power_switch,
            light_power=light_power,
            shared_power_ids=shared_power_ids,
            override_tracker=override_tracker,
            min_dim=min_dim,
        )

    if exhaust_id is not None:
        exhaust_mode = _optional_str(data.get(CONF_EXHAUST_MODE_SELECT))
        # Drop exhaust power when it duplicates the light's sensor to avoid misattributing
        # lamp wattage to exhaust diagnostics.
        exhaust_power = (
            None
            if (light_id is not None and raw_exhaust_power == light_power)
            else raw_exhaust_power
        )
        adapters[exhaust_id] = _create_tent_actuator_adapter(
            hass,
            entity_id=exhaust_id,
            role=ActuatorRole.EXHAUST_FAN,
            override_tracker=override_tracker,
            explicit_mode_select=exhaust_mode,
            power_sensor_entity_id=exhaust_power,
            power_sensor_shared=bool(exhaust_power in shared_power_ids),
        )

    for fan_id in circ_ids:
        fan_power = circ_powers[fan_id]
        # Disambiguate with a role prefix when multiple roles bind the same HA entity.
        act_id = (
            fan_id if fan_id not in adapters else f"{ActuatorRole.CIRCULATION_FAN.value}:{fan_id}"
        )
        adapters[act_id] = _create_tent_actuator_adapter(
            hass,
            entity_id=fan_id,
            actuator_id=act_id,
            role=ActuatorRole.CIRCULATION_FAN,
            override_tracker=override_tracker,
            power_sensor_entity_id=fan_power,
            power_sensor_shared=bool(fan_power in shared_power_ids),
        )

    role_bindings: tuple[tuple[str | None, ActuatorRole, str | None], ...] = (
        (hum_id, ActuatorRole.HUMIDIFIER, hum_power),
        (dehum_id, ActuatorRole.DEHUMIDIFIER, dehum_power),
        (heater_id, ActuatorRole.HEATER, heater_power),
        (cooler_id, ActuatorRole.COOLER, cooler_power),
    )
    for entity_id, role, appliance_power in role_bindings:
        if entity_id is not None:
            act_id = entity_id if entity_id not in adapters else f"{role.value}:{entity_id}"
            adapters[act_id] = _create_tent_actuator_adapter(
                hass,
                entity_id=entity_id,
                actuator_id=act_id,
                role=role,
                override_tracker=override_tracker,
                power_sensor_entity_id=appliance_power,
                power_sensor_shared=bool(appliance_power in shared_power_ids),
            )

    # Irrigation actuators execute crisp short pulses -> 0s rate-limit guard
    pulse_guard = WriteGuardConfig(min_command_interval_s=0.0)
    for irr_act_id, pump_power in irr_entries:
        # Multiple zones can share one pump entity; keep an existing adapter unless a later
        # zone provides a power sensor.
        if irr_act_id in adapters and pump_power is None:
            continue
        adapters[irr_act_id] = create_entity_adapter(
            hass,
            entity_id=irr_act_id,
            role=ActuatorRole.IRRIGATION_VALVE,
            override_tracker=override_tracker,
            power_sensor_entity_id=pump_power,
            power_sensor_shared=bool(pump_power in shared_power_ids),
            write_guard=pulse_guard,
        )

    return adapters


def _optional_str(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def build_room_adapters(
    hass: HomeAssistant,
    *,
    targets: SharedLungRoomTargets,
    extract_id: str | None,
    clim_id: str | None,
    clim_role: ActuatorRole,
    clim_dual_mode: bool,
    room_tracker: ManualOverrideTracker,
    existing_adapters: Mapping[str, HardwareAdapter],
    prev_vent: RoomVentilationAdapter | None,
) -> tuple[dict[str, HardwareAdapter], RoomVentilationAdapter | None]:
    """Build (or reuse unchanged) adapters for a shared Lung-Room.

    Adapters from ``existing_adapters`` are reused when role, power sensor and mode are
    unchanged, so rebuilds keep command history and pre-override snapshots.
    """
    vent_id = targets.ventilation_id
    dehum_id = targets.dehumidifier_id
    hum_id = targets.humidifier_id
    adapters: dict[str, HardwareAdapter] = {}

    room_power_map: dict[str, str | None] = {
        eid: discover_device_power_sensor(hass, eid)
        for eid in (vent_id, dehum_id, hum_id, clim_id)
        if eid is not None
    }
    # Flag power sensors shared by 2+ actuators (e.g., multi-outlet strip) to suppress false
    # single-actuator power-fault attributions.
    shared_room_powers = _discover_shared_power_ids(room_power_map.items())

    vent_adapter: RoomVentilationAdapter | None = None
    if vent_id is not None:
        vent_power = room_power_map.get(vent_id)
        vent_power_shared = bool(vent_power in shared_room_powers)
        if (
            prev_vent is not None
            and prev_vent.primary_entity_id == vent_id
            and prev_vent.extract_entity_id == extract_id
            and prev_vent.power_sensor_entity_id == vent_power
            and prev_vent.power_sensor_shared == vent_power_shared
        ):
            vent_adapter = prev_vent
            room_tracker.register_actuator(
                vent_adapter.actuator_id,
                vent_adapter.watched_entity_ids,
                convergence_check=vent_adapter.is_converged_with_last_command,
            )
        else:
            vent_adapter = RoomVentilationAdapter(
                hass,
                actuator_id=vent_id,
                role=ActuatorRole.ROOM_VENTILATION,
                primary_entity_id=vent_id,
                extract_fan_entity_id=extract_id,
                override_tracker=room_tracker,
                power_sensor_entity_id=vent_power,
                power_sensor_shared=vent_power_shared,
            )
            # Carry over pre-override snapshot so rebuilds still restore on release.
            if prev_vent is not None:
                vent_adapter.adopt_transient_snapshot(prev_vent)
        adapters[vent_id] = vent_adapter

    for entity_id, role in (
        (dehum_id, ActuatorRole.DEHUMIDIFIER),
        (hum_id, ActuatorRole.HUMIDIFIER),
        (clim_id, clim_role),
    ):
        if entity_id is not None and entity_id not in adapters:
            act_power = room_power_map.get(entity_id)
            reused = existing_adapters.get(entity_id)
            act_power_shared = bool(act_power in shared_room_powers)
            if (
                reused is not None
                and reused.role is role
                and reused.power_sensor_entity_id == act_power
                and reused.power_sensor_shared == act_power_shared
                and (
                    not isinstance(reused, ClimateActuatorAdapter)
                    or reused.is_dual_mode == clim_dual_mode
                )
            ):
                room_tracker.register_actuator(
                    reused.actuator_id,
                    reused.watched_entity_ids,
                    convergence_check=reused.is_converged_with_last_command,
                )
                adapters[entity_id] = reused
            elif entity_id == clim_id:
                adapters[entity_id] = ClimateActuatorAdapter(
                    hass,
                    actuator_id=entity_id,
                    role=role,
                    entity_id=entity_id,
                    dual_mode=clim_dual_mode,
                    override_tracker=room_tracker,
                    power_sensor_entity_id=act_power,
                    power_sensor_shared=act_power_shared,
                )
            else:
                adapters[entity_id] = create_entity_adapter(
                    hass,
                    entity_id=entity_id,
                    role=role,
                    override_tracker=room_tracker,
                    power_sensor_entity_id=act_power,
                    power_sensor_shared=act_power_shared,
                )
    for cov_id in targets.shading_cover_ids:
        if cov_id not in adapters:
            reused_cov = existing_adapters.get(cov_id)
            if reused_cov is not None and reused_cov.role is ActuatorRole.SHADING_COVER:
                room_tracker.register_actuator(
                    reused_cov.actuator_id,
                    reused_cov.watched_entity_ids,
                    convergence_check=reused_cov.is_converged_with_last_command,
                )
                adapters[cov_id] = reused_cov
            else:
                adapters[cov_id] = create_entity_adapter(
                    hass,
                    entity_id=cov_id,
                    role=ActuatorRole.SHADING_COVER,
                    override_tracker=room_tracker,
                )
    return adapters, vent_adapter
