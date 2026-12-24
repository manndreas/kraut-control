"""Cross-platform orphan cleanup for capability-gated KrautControl entities."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from .advisors.capabilities import (
    grow_light_dimmable_status,
    has_configured_power_telemetry,
    has_dimmable_grow_light,
)
from .bindings import get_role_control
from .const import (
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DOMAIN,
)
from .coordinator import KrautControlCoordinator
from .engine.models import ActuatorRole
from .identifiers import entity_unique_id
from .models import KrautControlConfigEntry


def _remove_registered_entity(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    domain_name: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> int:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    ent_id = ent_reg.async_get_entity_id(domain_name, DOMAIN, uid)
    if ent_id is not None:
        ent_reg.async_remove(ent_id)
        return 1
    return 0


def _remove_unsupported_descriptions(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    coordinator: KrautControlCoordinator,
    groups: tuple[tuple[str, Iterable[Any]], ...],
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


def _cleanup_subentry_orphans(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    coordinator: KrautControlCoordinator,
) -> int:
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
                ("number", LUNG_ROOM_NUMBER_DESCRIPTIONS),
                ("switch", LUNG_ROOM_SWITCH_DESCRIPTIONS),
            ),
            subentry_id=lung_sub.subentry_id,
        )

    subentry_sensor_groups: tuple[tuple[Iterable[Any], Iterable[Any]], ...] = (
        (coordinator.irrigation_zone_subentries, IRRIGATION_SENSOR_DESCRIPTIONS),
        (coordinator.curing_container_subentries, CURING_SENSOR_DESCRIPTIONS),
    )
    for subentries, descriptions in subentry_sensor_groups:
        for sub in subentries:
            for desc in descriptions:
                if not desc.capability_fn(sub.data):
                    removed += _remove_registered_entity(
                        ent_reg,
                        entry_id,
                        "sensor",
                        desc.key,
                        subentry_id=sub.subentry_id,
                    )

    for irr_sub in coordinator.irrigation_zone_subentries:
        if not any(
            irr_sub.data.get(k) for k in (CONF_EC_SENSOR, CONF_PH_SENSOR, CONF_WATER_TEMP_SENSOR)
        ):
            removed += _remove_registered_entity(
                ent_reg,
                entry_id,
                "binary_sensor",
                "reservoir_nutrient_drift",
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
    platform_groups: tuple[tuple[str, Iterable[Any]], ...] = (
        ("select", SELECT_DESCRIPTIONS),
        ("number", NUMBER_DESCRIPTIONS),
        ("switch", SWITCH_DESCRIPTIONS),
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
    cannot drift from entity creation. Only entities created by dedicated classes (not
    descriptions) are listed explicitly below.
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
            ("sensor", GROWBOX_SENSOR_DESCRIPTIONS),
            ("binary_sensor", GROWBOX_BINARY_SENSOR_DESCRIPTIONS),
            ("select", SELECT_DESCRIPTIONS),
            ("switch", SWITCH_DESCRIPTIONS),
            ("number", NUMBER_DESCRIPTIONS),
            ("button", BUTTON_DESCRIPTIONS),
        ),
    )

    # Entities created by dedicated classes (no description) and their gates.
    class_gated: tuple[tuple[bool, tuple[tuple[str, str], ...]], ...] = (
        (
            has_configured_power_telemetry(coordinator),
            (
                ("sensor", "lifetime_energy"),
                ("sensor", "run_electricity_cost"),
                ("sensor", "projected_run_electricity_cost"),
            ),
        ),
    )
    for is_supported, specs in class_gated:
        if not is_supported:
            for domain_name, key in specs:
                removed += _remove_registered_entity(ent_reg, eid, domain_name, key)

    return removed + _cleanup_subentry_orphans(ent_reg, eid, coordinator)
