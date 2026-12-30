"""Shared declarative specs and entity-matching helpers for triggers and conditions."""

from __future__ import annotations

from collections.abc import Mapping
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final

from homeassistant.components.binary_sensor.const import (
    DOMAIN as BINARY_SENSOR_DOMAIN,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.automation import DomainSpec

from .const import DOMAIN
from .identifiers import entity_unique_id

__all__ = (
    "ANY_BINARY_SENSOR_SPECS",
    "AUTOMATION_SPECS",
    "PROBLEM_DOMAIN_SPECS",
    "BinaryAutomationSpec",
    "filter_kraut_binary_entities",
)

# Match by exact KrautControl unique_id rather than device_class so alert sensors still match
# when a user customizes their device_class.
PROBLEM_DOMAIN_SPECS: Final[Mapping[str, DomainSpec]] = MappingProxyType(
    {BINARY_SENSOR_DOMAIN: DomainSpec()}
)

ANY_BINARY_SENSOR_SPECS: Final[Mapping[str, DomainSpec]] = MappingProxyType(
    {BINARY_SENSOR_DOMAIN: DomainSpec()}
)


def _is_valid_suffix(suffix: str) -> bool:
    """Return True when ``suffix`` is a non-blank ``_<entity_key>`` token without whitespace."""
    return suffix.startswith("_") and len(suffix) > 1 and not any(ch.isspace() for ch in suffix)


def _normalize_suffixes(unique_id_suffix: str | tuple[str, ...]) -> tuple[str, ...]:
    """Return a deduplicated tuple of valid ``_<entity_key>`` suffixes."""
    raw = (unique_id_suffix,) if isinstance(unique_id_suffix, str) else unique_id_suffix
    return tuple(dict.fromkeys(suffix for suffix in raw if _is_valid_suffix(suffix)))


def _non_blank(value: str | None) -> str | None:
    """Return ``value`` unchanged when non-blank, else ``None``."""
    return value if value is not None and value.strip() else None


def _matches_kraut_binary_entry(
    entry: er.RegistryEntry,
    entity_id: str,
    suffixes: tuple[str, ...],
) -> bool:
    """Return True when ``entry`` is an enabled KrautControl binary sensor matching ``suffixes``."""
    # Check canonical entity_id because EntityRegistry.async_get() also resolves registry UUIDs,
    # and skip disabled entities so automations do not evaluate user-disabled sensors.
    if (
        entry.entity_id != entity_id
        or entry.disabled_by is not None
        or entry.platform != DOMAIN
        or entry.domain != BINARY_SENSOR_DOMAIN
        or not entry.unique_id
    ):
        return False

    # Prefer exact identifiers.entity_unique_id equality when anchored to a config entry so a
    # sensor key ending with an existing suffix (e.g. ``extra_device_fault``) cannot collide.
    if (entry_id := _non_blank(entry.config_entry_id)) is not None:
        subentry_id = _non_blank(entry.config_subentry_id)
        return any(
            entry.unique_id == entity_unique_id(entry_id, suffix[1:], subentry_id=subentry_id)
            for suffix in suffixes
        )

    return any(
        entry.unique_id.endswith(suffix) and bool(entry.unique_id[: -len(suffix)].strip())
        for suffix in suffixes
    )


@dataclass(frozen=True, slots=True)
class BinaryAutomationSpec:
    """Single source of truth for a paired KrautControl trigger and condition."""

    key: str
    unique_id_suffix: str | tuple[str, ...]
    # Readiness indicators without device_class=PROBLEM match any binary_sensor.
    problem_only: bool = True

    def __post_init__(self) -> None:
        """Validate declarative key and unique_id suffix invariants."""
        if not self.key or any(ch.isspace() for ch in self.key):
            msg = f"key must be a non-empty string without whitespace, got {self.key!r}"
            raise ValueError(msg)
        raw_suffixes = (
            (self.unique_id_suffix,)
            if isinstance(self.unique_id_suffix, str)
            else self.unique_id_suffix
        )
        if not raw_suffixes:
            msg = "unique_id_suffix must contain at least one suffix"
            raise ValueError(msg)
        if any(not _is_valid_suffix(suffix) for suffix in raw_suffixes):
            msg = (
                "unique_id_suffix entries must start with '_' and contain a non-blank key "
                f"without whitespace, got {self.unique_id_suffix!r}"
            )
            raise ValueError(msg)
        if len(set(raw_suffixes)) != len(raw_suffixes):
            msg = f"unique_id_suffix must not contain duplicates, got {self.unique_id_suffix!r}"
            raise ValueError(msg)

    @property
    def domain_specs(self) -> Mapping[str, DomainSpec]:
        """Return HA ``DomainSpec`` filter for this binary sensor."""
        return PROBLEM_DOMAIN_SPECS if self.problem_only else ANY_BINARY_SENSOR_SPECS


AUTOMATION_SPECS: Final[tuple[BinaryAutomationSpec, ...]] = (
    BinaryAutomationSpec(
        key="condensation_risk",
        unique_id_suffix=("_condensation_risk", "_lung_room_mold_risk"),
    ),
    BinaryAutomationSpec(
        key="dark_period_light_leak",
        unique_id_suffix="_dark_period_light_leak",
    ),
    BinaryAutomationSpec(
        key="device_fault",
        unique_id_suffix="_device_fault",
    ),
    BinaryAutomationSpec(
        key="irrigation_lockout",
        unique_id_suffix="_irrigation_lockout",
    ),
    BinaryAutomationSpec(
        key="curing_burp_needed",
        unique_id_suffix="_curing_burp_needed",
    ),
    BinaryAutomationSpec(
        key="drying_equilibrium_ready",
        unique_id_suffix="_drying_equilibrium_ready",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="device_at_capacity",
        unique_id_suffix="_actuator_at_capacity",
    ),
    BinaryAutomationSpec(
        key="action_hint_active",
        unique_id_suffix="_action_hint_active",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="phase_plan_due",
        unique_id_suffix="_phase_plan_due",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="harvest_slot_open",
        unique_id_suffix="_harvest_slot_open",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="fire_shutdown",
        unique_id_suffix=("_fire_shutdown", "_lung_room_fire_shutdown"),
        problem_only=False,
    ),
)


def filter_kraut_binary_entities(
    hass: HomeAssistant,
    entity_ids: AbstractSet[str],
    *,
    unique_id_suffix: str | tuple[str, ...],
) -> set[str]:
    """Keep only KrautControl binary sensors matching ``unique_id_suffix``."""
    # Match immutable unique_ids (from identifiers.entity_unique_id) so user-renamed
    # entity_ids remain matched across both growbox and subentry devices.
    suffixes = _normalize_suffixes(unique_id_suffix)
    if not suffixes or not entity_ids:
        return set()
    registry = er.async_get(hass)
    return {
        entity_id
        for entity_id in entity_ids
        if (entry := registry.async_get(entity_id)) is not None
        and _matches_kraut_binary_entry(entry, entity_id, suffixes)
    }
