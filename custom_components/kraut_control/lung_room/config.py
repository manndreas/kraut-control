"""Lung-Room configuration normalization, domain allowlists, and climate capability probing."""

from __future__ import annotations

import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, valid_entity_id
from homeassistant.helpers import entity_registry as er

from ..bindings import ENTITY_BINDING_DOMAINS
from ..coercion import opt_float, opt_str, safe_bool, safe_enum, safe_float
from ..const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
)
from ..engine import (
    ActuatorRole,
    SharedLungRoomTargets,
    StandbyReleasePolicy,
    VentilationRecoveryType,
)
from ..entity_state import live_state

__all__ = [
    "parse_room_config_signature",
    "resolve_climate_capabilities",
    "resolve_targets_from_signature",
]

_LOGGER = logging.getLogger(__name__)

_ROOM_VENTILATION_DOMAINS: Final[frozenset[str]] = frozenset(
    ENTITY_BINDING_DOMAINS[CONF_ROOM_VENTILATION_ENTITY]
)
_ROOM_EXTRACT_DOMAINS: Final[frozenset[str]] = frozenset(
    ENTITY_BINDING_DOMAINS[CONF_ROOM_EXTRACT_FAN]
)
_ROOM_CLIMATE_DOMAINS: Final[frozenset[str]] = frozenset(ENTITY_BINDING_DOMAINS[CONF_ROOM_CLIMATE])
_ROOM_FIRE_DETECTOR_DOMAINS: Final[frozenset[str]] = frozenset(
    ENTITY_BINDING_DOMAINS[CONF_ROOM_FIRE_DETECTORS]
)
_SUPPORTED_ACTUATOR_DOMAINS: Final[frozenset[str]] = frozenset(
    (
        *ENTITY_BINDING_DOMAINS[CONF_BINDING_CONTROL_ENTITY],
        *ENTITY_BINDING_DOMAINS[CONF_SHADING_COVERS],
    )
)


@dataclass(frozen=True, slots=True)
class _RoomConfigSignature:
    """Normalized hardware & standby configuration for shared Lung-Room conflict checks."""

    ventilation_id: str | None
    extract_id: str | None
    dehumidifier_id: str | None
    humidifier_id: str | None
    room_climate_id: str | None
    shading_cover_ids: tuple[str, ...]
    fire_detector_ids: tuple[str, ...]
    odor_negative_pressure_enabled: bool
    odor_negative_pressure_offset_pct: float
    ventilation_recovery_type: VentilationRecoveryType
    ventilation_summer_bypass: bool
    standby_policy: StandbyReleasePolicy
    standby_preset: str
    standby_fan_pct: float | None


@dataclass(frozen=True, slots=True)
class _RoomHardwareEntities:
    """Validated room hardware entity IDs extracted from a Lung-Room subentry."""

    ventilation_id: str | None
    extract_id: str | None
    dehumidifier_id: str | None
    humidifier_id: str | None
    room_climate_id: str | None
    shading_cover_ids: tuple[str, ...]
    fire_detector_ids: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class _RoomBehaviorSettings:
    """Normalized odor, recovery, and standby behavior settings for a Lung Room."""

    odor_negative_pressure_enabled: bool
    odor_negative_pressure_offset_pct: float
    ventilation_recovery_type: VentilationRecoveryType
    ventilation_summer_bypass: bool
    standby_policy: StandbyReleasePolicy
    standby_preset: str
    standby_fan_pct: float | None


def _extract_hvac_modes(raw_modes: object) -> frozenset[str]:
    """Normalize a collection of ``hvac_modes`` entries to stripped lowercase strings."""
    if not isinstance(raw_modes, (list, tuple, set, frozenset)):
        return frozenset()
    return frozenset(
        norm for mode in raw_modes if mode is not None and (norm := str(mode).strip().lower())
    )


def _normalize_room_entity_id(
    raw: object,
    *,
    allowed_domains: frozenset[str],
    field_name: str,
    room_key: str,
) -> str | None:
    """Validate and lowercase an optional room hardware entity ID against ``allowed_domains``."""
    cleaned = opt_str(raw)
    if cleaned is None:
        return None
    normalized = cleaned.lower()
    if valid_entity_id(normalized):
        domain, _ = normalized.split(".", maxsplit=1)
        if domain in allowed_domains:
            return normalized
    _LOGGER.warning(
        "Ignoring invalid %s entity '%s' in lung room '%s' (expected %s)",
        field_name,
        cleaned,
        room_key,
        "/".join(sorted(allowed_domains)),
    )
    return None


def _normalize_extract_fan(
    raw: object,
    *,
    vent_id: str | None,
    room_key: str,
) -> str | None:
    """Validate optional extract fan entity ID, dropping orphan, duplicate, or non-fan IDs."""
    if vent_id is None:
        return None
    extract_id = _normalize_room_entity_id(
        raw,
        allowed_domains=_ROOM_EXTRACT_DOMAINS,
        field_name=CONF_ROOM_EXTRACT_FAN,
        room_key=room_key,
    )
    if extract_id is None or extract_id == vent_id:
        return None
    return extract_id


def _normalize_room_entity_list(
    raw_entities: object,
    *,
    allowed_domains: frozenset[str],
    field_name: str,
    room_key: str,
) -> tuple[str, ...]:
    """Validate, lowercase, deduplicate, and sort configured room entity IDs."""
    # Reject bare str/bytes so a corrupt scalar value is never iterated character by character.
    if isinstance(raw_entities, (str, bytes, bytearray)) or not isinstance(raw_entities, Iterable):
        return ()
    valid: set[str] = set()
    for raw_item in raw_entities:
        entity_id = _normalize_room_entity_id(
            raw_item,
            allowed_domains=allowed_domains,
            field_name=field_name,
            room_key=room_key,
        )
        if entity_id is not None:
            valid.add(entity_id)
    return tuple(sorted(valid))


def _clamped_standby_fan_pct(raw: object) -> float | None:
    """Parse an optional standby baseline fan percentage clamped to ``[0.0, 100.0]``."""
    parsed = opt_float(raw)
    if parsed is None:
        return None
    return min(100.0, max(0.0, parsed)) + 0.0


def resolve_climate_capabilities(hass: HomeAssistant, entity_id: str) -> tuple[bool, bool]:
    """Return ``(supports_heat, supports_cool)`` for a ``climate.*`` entity (cold-boot-safe)."""
    clean_id = opt_str(entity_id)
    if clean_id is None:
        return True, True
    normalized_id = clean_id.lower()
    modes: frozenset[str] = frozenset()
    if (state := live_state(hass, normalized_id)) is not None:
        modes = _extract_hvac_modes(state.attributes.get("hvac_modes"))
    # Fall back to entity registry capabilities while the entity is unavailable on cold boot.
    if not modes:
        reg_entry = er.async_get(hass).async_get(normalized_id)
        if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
            modes = _extract_hvac_modes(reg_entry.capabilities.get("hvac_modes"))
    can_heat = "heat" in modes
    can_cool = "cool" in modes
    if can_heat or can_cool:
        return can_heat, can_cool
    # Default to dual-mode when modes are unknown or auto-only; refined once live state arrives.
    return True, True


def _climate_adapter_role(can_heat: bool, can_cool: bool) -> tuple[ActuatorRole, bool]:
    """Map ``(can_heat, can_cool)`` to ``(ActuatorRole, dual_mode)``."""
    if can_heat and not can_cool:
        return ActuatorRole.HEATER, False
    if can_cool and not can_heat:
        return ActuatorRole.COOLER, False
    return ActuatorRole.COOLER, True


def _parse_room_hardware_entities(
    data: Mapping[str, object],
    *,
    room_key: str,
) -> _RoomHardwareEntities:
    """Validate and normalize room actuator and fire-detector entity references."""
    vent_id = _normalize_room_entity_id(
        data.get(CONF_ROOM_VENTILATION_ENTITY),
        allowed_domains=_ROOM_VENTILATION_DOMAINS,
        field_name=CONF_ROOM_VENTILATION_ENTITY,
        room_key=room_key,
    )
    extract_id = _normalize_extract_fan(
        data.get(CONF_ROOM_EXTRACT_FAN),
        vent_id=vent_id,
        room_key=room_key,
    )
    dehum_id = _normalize_room_entity_id(
        data.get(CONF_ROOM_DEHUMIDIFIER),
        allowed_domains=_SUPPORTED_ACTUATOR_DOMAINS,
        field_name=CONF_ROOM_DEHUMIDIFIER,
        room_key=room_key,
    )
    hum_id = _normalize_room_entity_id(
        data.get(CONF_ROOM_HUMIDIFIER),
        allowed_domains=_SUPPORTED_ACTUATOR_DOMAINS,
        field_name=CONF_ROOM_HUMIDIFIER,
        room_key=room_key,
    )
    # Require climate.* entities; switches lack hvac_modes and risk firing on opposite demand.
    clim_id = _normalize_room_entity_id(
        data.get(CONF_ROOM_CLIMATE),
        allowed_domains=_ROOM_CLIMATE_DOMAINS,
        field_name=CONF_ROOM_CLIMATE,
        room_key=room_key,
    )
    covers = _normalize_room_entity_list(
        data.get(CONF_SHADING_COVERS),
        allowed_domains=_SUPPORTED_ACTUATOR_DOMAINS,
        field_name=CONF_SHADING_COVERS,
        room_key=room_key,
    )
    fire_detectors = _normalize_room_entity_list(
        data.get(CONF_ROOM_FIRE_DETECTORS),
        allowed_domains=_ROOM_FIRE_DETECTOR_DOMAINS,
        field_name=CONF_ROOM_FIRE_DETECTORS,
        room_key=room_key,
    )
    return _RoomHardwareEntities(
        ventilation_id=vent_id,
        extract_id=extract_id,
        dehumidifier_id=dehum_id,
        humidifier_id=hum_id,
        room_climate_id=clim_id,
        shading_cover_ids=covers,
        fire_detector_ids=fire_detectors,
    )


def _parse_room_behavior_settings(
    data: Mapping[str, object],
    *,
    vent_id: str | None,
    extract_id: str | None,
) -> _RoomBehaviorSettings:
    """Parse odor-control, ventilation recovery, and standby release settings."""
    policy = safe_enum(
        StandbyReleasePolicy,
        data.get(CONF_STANDBY_RELEASE_POLICY),
        StandbyReleasePolicy.RELEASE_ONLY,
    )
    recovery_type = safe_enum(
        VentilationRecoveryType,
        data.get(CONF_VENTILATION_RECOVERY_TYPE, DEFAULT_VENTILATION_RECOVERY_TYPE),
        VentilationRecoveryType.NONE,
    )
    odor_neg_enabled = safe_bool(
        data.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED),
        DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    )
    odor_neg_active = odor_neg_enabled and extract_id is not None
    odor_offset_pct = (
        min(
            MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            max(
                0.0,
                safe_float(
                    data.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
                    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
                ),
            ),
        )
        + 0.0
        if odor_neg_active
        else DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )
    # Zero unused baseline fields so _RoomConfigSignature comparisons ignore stale values;
    # omit the default preset when an explicit fan % is set so it is not overridden.
    uses_baseline = policy is StandbyReleasePolicy.APPLY_BASELINE_PRESET and vent_id is not None
    standby_fan_pct = (
        _clamped_standby_fan_pct(data.get(CONF_STANDBY_BASELINE_FAN_PCT)) if uses_baseline else None
    )
    standby_preset = (
        (
            opt_str(data.get(CONF_STANDBY_BASELINE_PRESET))
            or ("" if standby_fan_pct is not None else DEFAULT_STANDBY_BASELINE_PRESET)
        )
        if uses_baseline
        else ""
    )
    return _RoomBehaviorSettings(
        odor_negative_pressure_enabled=odor_neg_active,
        odor_negative_pressure_offset_pct=odor_offset_pct,
        ventilation_recovery_type=recovery_type,
        ventilation_summer_bypass=safe_bool(
            data.get(CONF_VENTILATION_SUMMER_BYPASS),
            DEFAULT_VENTILATION_SUMMER_BYPASS,
        ),
        standby_policy=policy,
        standby_preset=standby_preset,
        standby_fan_pct=standby_fan_pct,
    )


def resolve_targets_from_signature(
    hass: HomeAssistant,
    sig: _RoomConfigSignature,
) -> tuple[SharedLungRoomTargets, ActuatorRole, bool]:
    """Derive engine ``SharedLungRoomTargets`` and climate adapter role from ``sig``."""
    clim_id = sig.room_climate_id
    clim_can_heat, clim_can_cool = (
        resolve_climate_capabilities(hass, clim_id) if clim_id is not None else (False, False)
    )
    clim_role, clim_dual_mode = _climate_adapter_role(clim_can_heat, clim_can_cool)
    targets = SharedLungRoomTargets(
        ventilation_id=sig.ventilation_id,
        dehumidifier_id=sig.dehumidifier_id,
        humidifier_id=sig.humidifier_id,
        cooler_id=clim_id if (clim_id is not None and clim_can_cool) else None,
        heater_id=clim_id if (clim_id is not None and clim_can_heat) else None,
        shading_cover_ids=sig.shading_cover_ids,
        has_separate_extract_fan=sig.extract_id is not None,
        odor_negative_pressure_enabled=(
            sig.odor_negative_pressure_enabled and sig.extract_id is not None
        ),
        odor_negative_pressure_offset_pct=sig.odor_negative_pressure_offset_pct,
    )
    return targets, clim_role, clim_dual_mode


def parse_room_config_signature(
    hass: HomeAssistant,
    room_key: str,
    subentry: ConfigSubentry,
) -> tuple[_RoomConfigSignature, SharedLungRoomTargets, ActuatorRole, bool]:
    """Parse ``subentry`` into a normalized signature, engine targets, and climate role."""
    entities = _parse_room_hardware_entities(subentry.data, room_key=room_key)
    behavior = _parse_room_behavior_settings(
        subentry.data,
        vent_id=entities.ventilation_id,
        extract_id=entities.extract_id,
    )
    sig = _RoomConfigSignature(
        ventilation_id=entities.ventilation_id,
        extract_id=entities.extract_id,
        dehumidifier_id=entities.dehumidifier_id,
        humidifier_id=entities.humidifier_id,
        room_climate_id=entities.room_climate_id,
        shading_cover_ids=entities.shading_cover_ids,
        fire_detector_ids=entities.fire_detector_ids,
        odor_negative_pressure_enabled=behavior.odor_negative_pressure_enabled,
        odor_negative_pressure_offset_pct=behavior.odor_negative_pressure_offset_pct,
        ventilation_recovery_type=behavior.ventilation_recovery_type,
        ventilation_summer_bypass=behavior.ventilation_summer_bypass,
        standby_policy=behavior.standby_policy,
        standby_preset=behavior.standby_preset,
        standby_fan_pct=behavior.standby_fan_pct,
    )
    targets, clim_role, clim_dual_mode = resolve_targets_from_signature(hass, sig)
    return sig, targets, clim_role, clim_dual_mode
