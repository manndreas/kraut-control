"""Factory helpers constructing hardware adapters from config-entry bindings."""

from __future__ import annotations

import logging
from collections.abc import Iterable, Mapping
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, valid_entity_id

from ..bindings import ENTITY_BINDING_DOMAINS, DeviceBinding, sanitize_aux_slots
from ..coercion import clamp_finite_float, opt_str
from ..const import CONF_ROOM_CLIMATE, CONF_ROOM_VENTILATION_ENTITY, DEFAULT_MIN_DIM_PERCENT
from ..engine.models import ActuatorRole
from .base import DEFAULT_WRITE_GUARD, HardwareAdapter, SingleEntityAdapter, WriteGuardConfig
from .climate import ClimateActuatorAdapter
from .composite import (
    AcInfinityUisAdapter,
    ModeGuardedAdapter,
    SwitchedPowerAdapter,
)
from .discovery import (
    discover_device_power_sensor,
    discover_shared_power_ids,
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
]

_LOGGER = logging.getLogger(__name__)

# Irrigation actuators execute crisp short pulses -> 0s rate-limit guard (and no default backoff).
_IRRIGATION_WRITE_GUARD: Final = WriteGuardConfig(min_command_interval_s=0.0)

_STANDARD_DOMAIN_ADAPTERS: Final[Mapping[str, type[SingleEntityAdapter]]] = MappingProxyType(
    {
        "fan": FanActuatorAdapter,
        "switch": SwitchActuatorAdapter,
        "select": SelectActuatorAdapter,
        "humidifier": HumidifierActuatorAdapter,
        "climate": ClimateActuatorAdapter,
        "valve": ValveActuatorAdapter,
        "cover": CoverActuatorAdapter,
    }
)
_ROOM_VENTILATION_DOMAINS: Final[frozenset[str]] = frozenset(
    ENTITY_BINDING_DOMAINS[CONF_ROOM_VENTILATION_ENTITY]
)
_CLIMATE_ONLY_DOMAINS: Final[frozenset[str]] = frozenset(ENTITY_BINDING_DOMAINS[CONF_ROOM_CLIMATE])


def _parse_entity_id(entity_id: str) -> tuple[str, str]:
    """Normalize and validate an entity ID, returning ``(domain, normalized_entity_id)``."""
    normalized = entity_id.strip().lower()
    if not valid_entity_id(normalized):
        msg = f"Invalid entity ID '{entity_id}' for KrautControl actuator"
        raise ValueError(msg)
    domain, _ = normalized.split(".", maxsplit=1)
    return domain, normalized


def _normalize_aux_entity_id(
    raw_entity_id: str | None,
    *,
    expected_domain: str,
    slot_name: str,
    owner_entity_id: str,
) -> str | None:
    """Validate an optional auxiliary entity ID against ``expected_domain``."""
    if raw_entity_id is None:
        return None
    normalized = raw_entity_id.strip().lower()
    if not valid_entity_id(normalized) or not normalized.startswith(f"{expected_domain}."):
        _LOGGER.warning(
            "Ignoring invalid %s '%s' for KrautControl actuator '%s' (expected %s.*)",
            slot_name,
            raw_entity_id,
            owner_entity_id,
            expected_domain,
        )
        return None
    return normalized


def _normalize_room_extract_id(
    extract_id: str | None,
    *,
    vent_entity_id: str,
) -> str | None:
    """Normalize an optional room extract fan, dropping blank, duplicate, or non-fan IDs."""
    raw = opt_str(extract_id)
    if raw is None or raw.lower() == vent_entity_id:
        return None
    return _normalize_aux_entity_id(
        raw,
        expected_domain="fan",
        slot_name="extract_fan",
        owner_entity_id=vent_entity_id,
    )


def _parse_room_target(
    raw_id: str | None,
    *,
    allowed_domains: frozenset[str] | None = None,
) -> tuple[str, str] | None:
    """Validate an optional room target ID, returning ``(key_id, normalized_entity_id)``."""
    if raw_id is None:
        return None
    domain, normalized = _parse_entity_id(raw_id)
    if allowed_domains is not None and domain not in allowed_domains:
        msg = f"Unsupported entity domain '{domain}' for KrautControl actuator '{normalized}'"
        raise ValueError(msg)
    return raw_id.strip(), normalized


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
    domain, normalized_id = _parse_entity_id(entity_id)
    resolved_id = opt_str(actuator_id) or normalized_id

    if domain == "light":
        return LightActuatorAdapter(
            hass,
            entity_id=normalized_id,
            actuator_id=resolved_id,
            role=role,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            display_name=display_name,
            min_dim_percent=min_dim_percent,
            write_guard=write_guard,
        )
    if domain == "number":
        # min_dim_percent is the LED driver dropout floor, so apply it only to grow lights.
        dim_floor = min_dim_percent if role is ActuatorRole.GROW_LIGHT else 0.0
        return NumberActuatorAdapter(
            hass,
            entity_id=normalized_id,
            actuator_id=resolved_id,
            role=role,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            display_name=display_name,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )
    if (adapter_cls := _STANDARD_DOMAIN_ADAPTERS.get(domain)) is not None:
        return adapter_cls(
            hass,
            entity_id=normalized_id,
            actuator_id=resolved_id,
            role=role,
            override_tracker=override_tracker,
            power_sensor_entity_id=power_sensor_entity_id,
            power_sensor_shared=power_sensor_shared,
            display_name=display_name,
            write_guard=write_guard,
        )

    msg = f"Unsupported entity domain '{domain}' for KrautControl actuator '{normalized_id}'"
    raise ValueError(msg)


def build_adapter_from_binding(
    hass: HomeAssistant,
    binding: DeviceBinding,
    *,
    override_tracker: ManualOverrideTracker | None = None,
    write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
) -> HardwareAdapter:
    """Compose a ``HardwareAdapter`` from a declarative ``DeviceBinding``."""
    control_domain, control_id = _parse_entity_id(binding.control)
    resolved_id = opt_str(binding.actuator_id) or control_id
    raw_mode, raw_switch = sanitize_aux_slots(
        control_id,
        mode_select=binding.mode_select,
        power_switch=binding.power_switch,
    )
    mode_select = _normalize_aux_entity_id(
        raw_mode,
        expected_domain="select",
        slot_name="mode_select",
        owner_entity_id=control_id,
    )
    power_switch = _normalize_aux_entity_id(
        raw_switch,
        expected_domain="switch",
        slot_name="power_switch",
        owner_entity_id=control_id,
    )
    # Keep tracker registration and display/power metadata on the outermost adapter only.
    inner_tracker = None if power_switch is not None else override_tracker
    inner_power = None if power_switch is not None else binding.power_sensor
    inner_power_shared = False if power_switch is not None else binding.power_sensor_shared
    inner_name = None if power_switch is not None else binding.name
    # Sanitize non-finite dim floors before passing into adapters (e.g. AcInfinityUisAdapter).
    dim_floor = (
        clamp_finite_float(binding.min_dim_percent, minimum=0.0, maximum=100.0)
        if binding.role is ActuatorRole.GROW_LIGHT
        else 0.0
    )

    if control_domain == "number" and mode_select is not None:
        control_adapter: HardwareAdapter = AcInfinityUisAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            speed_number_entity_id=control_id,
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
            entity_id=control_id,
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
            entity_id=control_id,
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
    adapters: dict[str, HardwareAdapter] = {}
    for binding in resolution.bindings:
        guard = (
            _IRRIGATION_WRITE_GUARD
            if binding.role is ActuatorRole.IRRIGATION_VALVE
            else DEFAULT_WRITE_GUARD
        )
        adapter = build_adapter_from_binding(
            hass,
            binding,
            override_tracker=override_tracker,
            write_guard=guard,
        )
        adapters[adapter.actuator_id] = adapter
    return adapters


def _register_reused(room_tracker: ManualOverrideTracker, adapter: HardwareAdapter) -> None:
    """Re-register a reused adapter on ``room_tracker`` after a room-adapter rebuild."""
    room_tracker.register_actuator(
        adapter.actuator_id,
        adapter.watched_entity_ids,
        convergence_check=adapter.is_converged_with_last_command,
    )


def _build_or_reuse_room_ventilation(
    hass: HomeAssistant,
    *,
    vent_id: str,
    vent_entity_id: str,
    extract_id: str | None,
    power_sensor: str | None,
    power_sensor_shared: bool,
    room_tracker: ManualOverrideTracker,
    prev_vent: RoomVentilationAdapter | None,
) -> RoomVentilationAdapter:
    """Reuse ``prev_vent`` when unchanged, else build a new ``RoomVentilationAdapter``."""
    normalized_extract = _normalize_room_extract_id(extract_id, vent_entity_id=vent_entity_id)
    if (
        prev_vent is not None
        and prev_vent.actuator_id == vent_id
        and prev_vent.primary_entity_id == vent_entity_id
        and prev_vent.extract_entity_id == normalized_extract
        and prev_vent.power_sensor_entity_id == power_sensor
        and prev_vent.power_sensor_shared == power_sensor_shared
        and prev_vent.override_tracker is room_tracker
    ):
        _register_reused(room_tracker, prev_vent)
        return prev_vent

    vent_adapter = RoomVentilationAdapter(
        hass,
        actuator_id=vent_id,
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id=vent_entity_id,
        extract_fan_entity_id=normalized_extract,
        override_tracker=room_tracker,
        power_sensor_entity_id=power_sensor,
        power_sensor_shared=power_sensor_shared,
    )
    # Carry over pre-override snapshot so rebuilds still restore on release.
    if prev_vent is not None:
        vent_adapter.adopt_transient_snapshot(prev_vent)
    return vent_adapter


def _can_reuse_room_appliance(
    reused: HardwareAdapter,
    *,
    actuator_id: str,
    entity_id: str,
    role: ActuatorRole,
    is_room_climate: bool,
    expected_dual_mode: bool,
    expected_supports_dry: bool,
    power_sensor: str | None,
    power_sensor_shared: bool,
    room_tracker: ManualOverrideTracker,
) -> bool:
    """Return True when ``reused`` matches the target room appliance's config and tracker."""
    if (
        reused.actuator_id != actuator_id
        or reused.role is not role
        or reused.watched_entity_ids != (entity_id,)
        or reused.power_sensor_entity_id != power_sensor
        or reused.power_sensor_shared != power_sensor_shared
        or reused.override_tracker is not room_tracker
    ):
        return False
    if is_room_climate:
        return (
            isinstance(reused, ClimateActuatorAdapter)
            and reused.is_dual_mode == expected_dual_mode
            and reused.supports_dry == expected_supports_dry
        )
    if isinstance(reused, ClimateActuatorAdapter):
        return (
            reused.is_dual_mode == expected_dual_mode
            and reused.supports_dry == expected_supports_dry
        )
    return True


def _build_or_reuse_room_appliance(
    hass: HomeAssistant,
    *,
    actuator_id: str,
    entity_id: str,
    role: ActuatorRole,
    is_room_climate: bool,
    clim_dual_mode: bool,
    shared_climate_dehum: bool,
    power_sensor: str | None,
    power_sensor_shared: bool,
    room_tracker: ManualOverrideTracker,
    existing_adapters: Mapping[str, HardwareAdapter],
) -> HardwareAdapter:
    """Reuse or construct a room climate, dehumidifier, or humidifier adapter."""
    expected_dual_mode = clim_dual_mode if is_room_climate else False
    expected_supports_dry = (shared_climate_dehum if is_room_climate else False) or (
        role is ActuatorRole.DEHUMIDIFIER
    )
    reused = existing_adapters.get(actuator_id)
    if reused is not None and _can_reuse_room_appliance(
        reused,
        actuator_id=actuator_id,
        entity_id=entity_id,
        role=role,
        is_room_climate=is_room_climate,
        expected_dual_mode=expected_dual_mode,
        expected_supports_dry=expected_supports_dry,
        power_sensor=power_sensor,
        power_sensor_shared=power_sensor_shared,
        room_tracker=room_tracker,
    ):
        _register_reused(room_tracker, reused)
        return reused

    if is_room_climate:
        return ClimateActuatorAdapter(
            hass,
            actuator_id=actuator_id,
            role=role,
            entity_id=entity_id,
            dual_mode=clim_dual_mode,
            supports_dry=expected_supports_dry,
            override_tracker=room_tracker,
            power_sensor_entity_id=power_sensor,
            power_sensor_shared=power_sensor_shared,
        )
    return create_entity_adapter(
        hass,
        entity_id=entity_id,
        role=role,
        actuator_id=actuator_id,
        override_tracker=room_tracker,
        power_sensor_entity_id=power_sensor,
        power_sensor_shared=power_sensor_shared,
    )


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

    Adapters from ``existing_adapters`` are reused when role, power sensor, tracker, and
    mode are unchanged, so rebuilds keep command history and pre-override snapshots.
    """
    vent_pair = _parse_room_target(
        targets.ventilation_id,
        allowed_domains=_ROOM_VENTILATION_DOMAINS,
    )
    clim_pair = _parse_room_target(clim_id, allowed_domains=_CLIMATE_ONLY_DOMAINS)
    dehum_pair = _parse_room_target(targets.dehumidifier_id)
    hum_pair = _parse_room_target(targets.humidifier_id)

    power_entity_ids = dict.fromkeys(
        pair[1] for pair in (vent_pair, dehum_pair, hum_pair, clim_pair) if pair is not None
    )
    room_power_map: dict[str, str | None] = {
        eid: discover_device_power_sensor(hass, eid) for eid in power_entity_ids
    }
    # Flag power sensors shared by 2+ actuators (e.g., multi-outlet strip) to suppress false
    # single-actuator power-fault attributions.
    shared_room_powers = discover_shared_power_ids(room_power_map.items())

    adapters: dict[str, HardwareAdapter] = {}
    seen_entities: set[str] = set()

    vent_adapter: RoomVentilationAdapter | None = None
    if vent_pair is not None:
        vent_raw, vent_norm = vent_pair
        vent_power = room_power_map.get(vent_norm)
        vent_adapter = _build_or_reuse_room_ventilation(
            hass,
            vent_id=vent_raw,
            vent_entity_id=vent_norm,
            extract_id=extract_id,
            power_sensor=vent_power,
            power_sensor_shared=bool(vent_power in shared_room_powers),
            room_tracker=room_tracker,
            prev_vent=prev_vent,
        )
        adapters[vent_raw] = vent_adapter
        seen_entities.add(vent_norm)

    clim_norm = clim_pair[1] if clim_pair is not None else None
    dehum_norm = dehum_pair[1] if dehum_pair is not None else None
    shared_climate_dehum = clim_norm is not None and dehum_norm == clim_norm

    # Register room_climate before room_dehumidifier so a split AC configured for both
    # thermal and dry modes keeps its heat/cool role + dual_mode AND sets supports_dry=True.
    for pair, role in (
        (clim_pair, clim_role),
        (dehum_pair, ActuatorRole.DEHUMIDIFIER),
        (hum_pair, ActuatorRole.HUMIDIFIER),
    ):
        if pair is None or pair[1] in seen_entities:
            continue
        raw_id, norm_id = pair
        act_power = room_power_map.get(norm_id)
        adapters[raw_id] = _build_or_reuse_room_appliance(
            hass,
            actuator_id=raw_id,
            entity_id=norm_id,
            role=role,
            is_room_climate=norm_id == clim_norm,
            clim_dual_mode=clim_dual_mode,
            shared_climate_dehum=shared_climate_dehum,
            power_sensor=act_power,
            power_sensor_shared=bool(act_power in shared_room_powers),
            room_tracker=room_tracker,
            existing_adapters=existing_adapters,
        )
        seen_entities.add(norm_id)

    for cov_id in targets.shading_cover_ids:
        _, norm_cov = _parse_entity_id(cov_id)
        if norm_cov in seen_entities:
            continue
        cov_key = cov_id.strip()
        reused_cov = existing_adapters.get(cov_key)
        if (
            reused_cov is not None
            and reused_cov.actuator_id == cov_key
            and reused_cov.role is ActuatorRole.SHADING_COVER
            and reused_cov.watched_entity_ids == (norm_cov,)
            and reused_cov.power_sensor_entity_id is None
            and reused_cov.override_tracker is room_tracker
        ):
            _register_reused(room_tracker, reused_cov)
            adapters[cov_key] = reused_cov
        else:
            adapters[cov_key] = create_entity_adapter(
                hass,
                entity_id=norm_cov,
                actuator_id=cov_key,
                role=ActuatorRole.SHADING_COVER,
                override_tracker=room_tracker,
            )
        seen_entities.add(norm_cov)

    return adapters, vent_adapter
