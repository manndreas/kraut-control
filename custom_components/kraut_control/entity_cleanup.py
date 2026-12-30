"""Cross-platform orphan cleanup for capability-gated KrautControl entities."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from typing import Final, Protocol

from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from .advisors.capabilities import (
    grow_light_dimmable_status,
    has_configured_power_telemetry,
    has_dimmable_grow_light,
)
from .bindings import get_role_control
from .coercion import opt_str
from .const import (
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DOMAIN,
)
from .coordinator import KrautControlCoordinator
from .coordinator.run_actions import collect_entry_scope_fire_detectors
from .engine.models import ActuatorRole
from .identifiers import entity_unique_id
from .models import KrautControlConfigEntry

__all__ = (
    "cleanup_orphaned_capability_entities",
    "cleanup_orphaned_dimmable_light_entities",
)

_RESERVOIR_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)

# Entities created by dedicated classes (no EntityDescription) gated on power telemetry.
_POWER_TELEMETRY_CLASS_ENTITIES: Final[tuple[tuple[Platform, str], ...]] = (
    (Platform.SENSOR, "lifetime_energy"),
    (Platform.SENSOR, "run_electricity_cost"),
    (Platform.SENSOR, "projected_run_electricity_cost"),
)


class _GrowboxCapabilityDesc(Protocol):
    """Protocol for entity descriptions gated by a coordinator capability predicate."""

    @property
    def key(self) -> str: ...

    @property
    def capability_fn(self) -> Callable[[KrautControlCoordinator], bool]: ...


class _SubentryCapabilityDesc(Protocol):
    """Protocol for subentry descriptions gated by subentry configuration data."""

    @property
    def key(self) -> str: ...

    @property
    def capability_fn(self) -> Callable[[Mapping[str, object]], bool]: ...


def _has_reservoir_sensor(subentry_data: Mapping[str, object]) -> bool:
    """Return True when an irrigation zone configures at least one non-blank reservoir sensor."""
    return any(opt_str(subentry_data.get(key)) is not None for key in _RESERVOIR_SENSOR_KEYS)


def _remove_registered_entity(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    domain_name: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> int:
    """Remove one registered entity by immutable unique_id, returning 1 if removed."""
    domain = opt_str(domain_name)
    if (
        domain is None
        or opt_str(entry_id) is None
        or opt_str(key) is None
        or (subentry_id is not None and opt_str(subentry_id) is None)
    ):
        return 0
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    ent_id = ent_reg.async_get_entity_id(domain, DOMAIN, uid)
    if ent_id is not None:
        ent_reg.async_remove(ent_id)
        return 1
    return 0


def _remove_unsupported_descriptions(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    coordinator: KrautControlCoordinator,
    groups: tuple[tuple[Platform, Iterable[_GrowboxCapabilityDesc]], ...],
    *,
    subentry_id: str | None = None,
) -> int:
    """Remove registered entities whose description ``capability_fn`` is currently False.

    Single source of truth: the same ``capability_fn`` that gates entity creation.
    """
    removed = 0
    for domain_name, descriptions in groups:
        for desc in descriptions:
            if desc.capability_fn(coordinator):
                continue
            removed += _remove_registered_entity(
                ent_reg, entry_id, domain_name, desc.key, subentry_id=subentry_id
            )
    return removed


def _remove_unsupported_subentry_descriptions(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    domain_name: Platform,
    subentries: Iterable[ConfigSubentry],
    descriptions: Iterable[_SubentryCapabilityDesc],
) -> int:
    """Remove registered subentry entities whose description ``capability_fn`` is False."""
    # Materialize once so single-pass iterables remain reusable across multiple subentries.
    desc_tuple = tuple(descriptions)
    removed = 0
    for sub in subentries:
        for desc in desc_tuple:
            if desc.capability_fn(sub.data):
                continue
            removed += _remove_registered_entity(
                ent_reg,
                entry_id,
                domain_name,
                desc.key,
                subentry_id=sub.subentry_id,
            )
    return removed


def _cleanup_subentry_orphans(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    coordinator: KrautControlCoordinator,
) -> int:
    """Remove stale capability-gated entities belonging to attached subentries."""
    from .binary_sensor import (
        IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
        LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
    )
    from .number import LUNG_ROOM_NUMBER_DESCRIPTIONS
    from .sensor import CURING_SENSOR_DESCRIPTIONS, IRRIGATION_SENSOR_DESCRIPTIONS
    from .switch import LUNG_ROOM_SWITCH_DESCRIPTIONS

    removed = 0
    if (lung_sub := coordinator.lung_room_subentry) is not None:
        removed += _remove_unsupported_descriptions(
            ent_reg,
            entry_id,
            coordinator,
            (
                (Platform.NUMBER, LUNG_ROOM_NUMBER_DESCRIPTIONS),
                (Platform.SWITCH, LUNG_ROOM_SWITCH_DESCRIPTIONS),
            ),
            subentry_id=lung_sub.subentry_id,
        )
        has_fire_detectors = bool(
            collect_entry_scope_fire_detectors(
                coordinator.hass,
                coordinator.entry,
                room_key=getattr(coordinator, "room_key", None),
            )
        )
        if not has_fire_detectors:
            removed += _remove_registered_entity(
                ent_reg,
                entry_id,
                Platform.BINARY_SENSOR,
                LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION.key,
                subentry_id=lung_sub.subentry_id,
            )

    irr_subentries = tuple(coordinator.irrigation_zone_subentries)
    removed += _remove_unsupported_subentry_descriptions(
        ent_reg,
        entry_id,
        Platform.SENSOR,
        irr_subentries,
        IRRIGATION_SENSOR_DESCRIPTIONS,
    )
    removed += _remove_unsupported_subentry_descriptions(
        ent_reg,
        entry_id,
        Platform.SENSOR,
        coordinator.curing_container_subentries,
        CURING_SENSOR_DESCRIPTIONS,
    )

    for irr_sub in irr_subentries:
        if not _has_reservoir_sensor(irr_sub.data):
            removed += _remove_registered_entity(
                ent_reg,
                entry_id,
                Platform.BINARY_SENSOR,
                IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.key,
                subentry_id=irr_sub.subentry_id,
            )
    return removed


def cleanup_orphaned_dimmable_light_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> int:
    """Remove dimmable-light entities when the configured light is demonstrably non-dimmable.

    Derived from the descriptions gated by ``has_dimmable_grow_light``. Unknown capability
    (``None``, cold boot) preserves entities.
    """
    from .number import NUMBER_DESCRIPTIONS
    from .select import SELECT_DESCRIPTIONS
    from .switch import SWITCH_DESCRIPTIONS

    if (
        grow_light_dimmable_status(hass, get_role_control(entry.data, ActuatorRole.GROW_LIGHT))
        is not False
    ):
        return 0
    ent_reg = er.async_get(hass)
    platform_groups: tuple[tuple[Platform, Iterable[_GrowboxCapabilityDesc]], ...] = (
        (Platform.SELECT, SELECT_DESCRIPTIONS),
        (Platform.NUMBER, NUMBER_DESCRIPTIONS),
        (Platform.SWITCH, SWITCH_DESCRIPTIONS),
    )
    return sum(
        _remove_registered_entity(ent_reg, entry.entry_id, domain_name, desc.key)
        for domain_name, descriptions in platform_groups
        for desc in descriptions
        if desc.capability_fn is has_dimmable_grow_light
    )


def cleanup_orphaned_capability_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    coordinator: KrautControlCoordinator,
) -> int:
    """Remove stale capability-gated entities whose backing hardware/option was removed.

    The gates are derived from each platform's ``*_DESCRIPTIONS`` ``capability_fn`` so they
    cannot drift from entity creation. Dedicated class-based entities are pruned alongside them.
    """
    from .binary_sensor import GROWBOX_BINARY_SENSOR_DESCRIPTIONS
    from .button import BUTTON_DESCRIPTIONS
    from .number import NUMBER_DESCRIPTIONS
    from .select import SELECT_DESCRIPTIONS
    from .sensor import GROWBOX_SENSOR_DESCRIPTIONS
    from .switch import SWITCH_DESCRIPTIONS

    ent_reg = er.async_get(hass)
    eid = entry.entry_id
    removed = cleanup_orphaned_dimmable_light_entities(hass, entry)
    removed += _remove_unsupported_descriptions(
        ent_reg,
        eid,
        coordinator,
        (
            (Platform.SENSOR, GROWBOX_SENSOR_DESCRIPTIONS),
            (Platform.BINARY_SENSOR, GROWBOX_BINARY_SENSOR_DESCRIPTIONS),
            (Platform.SELECT, SELECT_DESCRIPTIONS),
            (Platform.SWITCH, SWITCH_DESCRIPTIONS),
            (Platform.NUMBER, NUMBER_DESCRIPTIONS),
            (Platform.BUTTON, BUTTON_DESCRIPTIONS),
        ),
    )

    if not has_configured_power_telemetry(coordinator):
        removed += sum(
            _remove_registered_entity(ent_reg, eid, domain_name, key)
            for domain_name, key in _POWER_TELEMETRY_CLASS_ENTITIES
        )

    return removed + _cleanup_subentry_orphans(ent_reg, eid, coordinator)
