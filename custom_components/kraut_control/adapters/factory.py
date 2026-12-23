"""Factory helpers constructing hardware adapters from config-entry bindings."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant

from ..bindings import DeviceBinding, sanitize_aux_slots
from ..const import DEFAULT_MIN_DIM_PERCENT
from ..engine.models import ActuatorRole
from .base import DEFAULT_WRITE_GUARD, HardwareAdapter, WriteGuardConfig
from .climate import ClimateActuatorAdapter
from .composite import (
    AcInfinityUisAdapter,
    ModeGuardedAdapter,
    SwitchedPowerAdapter,
)
from .discovery import (
    discover_device_power_sensor,
    discover_shared_power_ids,
    discover_uis_mode_select,
    resolve_tent_bindings,
)
from .entities import (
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

__all__ = [
    "build_adapter_from_binding",
    "build_room_adapters",
    "build_tent_adapters",
    "create_entity_adapter",
    "discover_device_power_sensor",
    "discover_uis_mode_select",
    "resolve_tent_bindings",
]


def create_entity_adapter(
    hass: HomeAssistant,
    *,
    entity_id: str,
    role: ActuatorRole,
    actuator_id: str | None = None,
    override_tracker: ManualOverrideTracker | None = None,
    power_sensor_entity_id: str | None = None,
    power_sensor_shared: bool = False,
    display_name: str | None = None,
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
        "display_name": display_name,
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


def build_adapter_from_binding(
    hass: HomeAssistant,
    binding: DeviceBinding,
    *,
    override_tracker: ManualOverrideTracker | None = None,
    write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
) -> HardwareAdapter:
    """Compose a ``HardwareAdapter`` from a declarative ``DeviceBinding``."""
    resolved_id = binding.actuator_id or binding.control
    mode_select, power_switch = sanitize_aux_slots(
        binding.control,
        mode_select=binding.mode_select,
        power_switch=binding.power_switch,
    )
    inner_tracker = None if power_switch is not None else override_tracker
    inner_power = None if power_switch is not None else binding.power_sensor
    inner_power_shared = False if power_switch is not None else binding.power_sensor_shared
    inner_name = None if power_switch is not None else binding.name
    dim_floor = binding.min_dim_percent if binding.role is ActuatorRole.GROW_LIGHT else 0.0

    if binding.control.startswith("number.") and mode_select is not None:
        control_adapter: HardwareAdapter = AcInfinityUisAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            speed_number_entity_id=binding.control,
            mode_select_entity_id=mode_select,
            override_tracker=inner_tracker,
            power_sensor_entity_id=inner_power,
            power_sensor_shared=inner_power_shared,
            display_name=inner_name,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )
    elif mode_select is not None:
        base_adapter = create_entity_adapter(
            hass,
            entity_id=binding.control,
            role=binding.role,
            actuator_id=resolved_id,
            override_tracker=None,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )
        control_adapter = ModeGuardedAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            control_adapter=base_adapter,
            mode_select_entity_id=mode_select,
            override_tracker=inner_tracker,
            power_sensor_entity_id=inner_power,
            power_sensor_shared=inner_power_shared,
            display_name=inner_name,
            write_guard=write_guard,
        )
    else:
        control_adapter = create_entity_adapter(
            hass,
            entity_id=binding.control,
            role=binding.role,
            actuator_id=resolved_id,
            override_tracker=inner_tracker,
            power_sensor_entity_id=inner_power,
            power_sensor_shared=inner_power_shared,
            display_name=inner_name,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )

    if power_switch is not None:
        return SwitchedPowerAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            power_switch_entity_id=power_switch,
            control_adapter=control_adapter,
            override_tracker=override_tracker,
            power_sensor_entity_id=binding.power_sensor,
            power_sensor_shared=binding.power_sensor_shared,
            display_name=binding.name,
            write_guard=write_guard,
        )
    return control_adapter


def build_tent_adapters(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    override_tracker: ManualOverrideTracker,
    subentries: Iterable[ConfigSubentry] = (),
) -> dict[str, HardwareAdapter]:
    """Build all configured primary tent adapters for a growbox ConfigEntry."""
    resolution = resolve_tent_bindings(
        hass,
        data=data,
        options=options,
        subentries=subentries,
    )
    # Irrigation actuators execute crisp short pulses -> 0s rate-limit guard
    pulse_guard = WriteGuardConfig(min_command_interval_s=0.0)
    adapters: dict[str, HardwareAdapter] = {}
    for binding in resolution.bindings:
        act_id = binding.actuator_id or binding.control
        guard = (
            pulse_guard if binding.role is ActuatorRole.IRRIGATION_VALVE else DEFAULT_WRITE_GUARD
        )
        adapters[act_id] = build_adapter_from_binding(
            hass,
            binding,
            override_tracker=override_tracker,
            write_guard=guard,
        )
    return adapters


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
    shared_room_powers = discover_shared_power_ids(room_power_map.items())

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

    shared_climate_dehum = clim_id is not None and dehum_id == clim_id
    # Register room_climate before room_dehumidifier so a split AC configured for both
    # thermal and dry modes keeps its heat/cool role + dual_mode AND sets supports_dry=True.
    for entity_id, role in (
        (clim_id, clim_role),
        (dehum_id, ActuatorRole.DEHUMIDIFIER),
        (hum_id, ActuatorRole.HUMIDIFIER),
    ):
        if entity_id is not None and entity_id not in adapters:
            act_power = room_power_map.get(entity_id)
            reused = existing_adapters.get(entity_id)
            act_power_shared = bool(act_power in shared_room_powers)
            is_room_climate = entity_id == clim_id
            expected_dual_mode = clim_dual_mode if is_room_climate else False
            expected_supports_dry = (
                shared_climate_dehum if is_room_climate else (role is ActuatorRole.DEHUMIDIFIER)
            )
            if (
                reused is not None
                and reused.role is role
                and reused.power_sensor_entity_id == act_power
                and reused.power_sensor_shared == act_power_shared
                and (
                    not isinstance(reused, ClimateActuatorAdapter)
                    or (
                        reused.is_dual_mode == expected_dual_mode
                        and reused.supports_dry == expected_supports_dry
                    )
                )
            ):
                room_tracker.register_actuator(
                    reused.actuator_id,
                    reused.watched_entity_ids,
                    convergence_check=reused.is_converged_with_last_command,
                )
                adapters[entity_id] = reused
            elif is_room_climate:
                adapters[entity_id] = ClimateActuatorAdapter(
                    hass,
                    actuator_id=entity_id,
                    role=role,
                    entity_id=entity_id,
                    dual_mode=clim_dual_mode,
                    supports_dry=shared_climate_dehum,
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
