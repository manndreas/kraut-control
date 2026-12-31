"""Reusable lightweight test doubles, factories, and type-narrowing helpers."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, tzinfo
from types import MappingProxyType, SimpleNamespace
from typing import Any, Final, cast
from unittest.mock import AsyncMock

from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.coordinator.read_models import ReadModelCache
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    resolve_effective_targets,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlRuntimeData
from custom_components.kraut_control.persistence import RunJournalEntry, StoredGrowboxState


class _UnsetType:
    """Sentinel type distinguishing omitted optional arguments from explicit ``None``."""


_UNSET: Final = _UnsetType()


class NullOffsetTz(tzinfo):
    """Timezone stub returning ``None`` from ``utcoffset()`` (treated as naive by Python)."""

    def __init__(self, name: str | None = None) -> None:
        self._name = name

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        del dt
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        del dt
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        del dt
        return self._name


def is_positive_zero(value: float) -> bool:
    """Return True when ``value`` is ``+0.0`` and not IEEE-754 ``-0.0``."""
    return value == 0.0 and math.copysign(1.0, value) == 1.0


def as_coordinator(stub: object) -> KrautControlCoordinator:
    """Cast a lightweight coordinator test double to ``KrautControlCoordinator``."""
    return cast(KrautControlCoordinator, stub)


def make_subentry(
    *,
    subentry_id: str,
    subentry_type: str,
    title: str = "",
    data: Mapping[str, Any] | None = None,
    unique_id: str | None | _UnsetType = _UNSET,
) -> ConfigSubentry:
    """Build an immutable ``ConfigSubentry`` fixture."""
    resolved_unique_id = (
        (f"{subentry_type}:{subentry_id}" if subentry_id else None)
        if isinstance(unique_id, _UnsetType)
        else unique_id
    )
    return ConfigSubentry(
        data=MappingProxyType(dict(data) if data is not None else {}),
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=resolved_unique_id,
    )


def register_entity(
    entity_reg: er.EntityRegistry,
    *,
    entry: ConfigEntry[Any],
    domain: Platform | str,
    key: str,
    subentry_id: str | None = None,
    disabled_by: er.RegistryEntryDisabler | None = None,
    original_name: str | None = None,
    name: str | None = None,
) -> er.RegistryEntry:
    """Register one KrautControl entity in HA's ``EntityRegistry``."""
    reg_entry = entity_reg.async_get_or_create(
        str(domain),
        DOMAIN,
        entity_unique_id(entry.entry_id, key, subentry_id=subentry_id),
        config_entry=entry,
        disabled_by=disabled_by,
        original_name=original_name,
    )
    if name is not None:
        reg_entry = entity_reg.async_update_entity(reg_entry.entity_id, name=name)
    return reg_entry


def make_runtime_data(
    *,
    coordinator: object | None = None,
    store: object | None = None,
    state: object | None = None,
    startup_grace: object | None = None,
    override_tracker: object | None = None,
    adapters: Mapping[str, Any] | None = None,
    is_unloading: bool = False,
    data: object = None,
    lung_room_subentry: object = None,
    room_key: str | None = None,
    irrigation_zones: tuple[ConfigSubentry, ...] = (),
    curing_containers: tuple[ConfigSubentry, ...] = (),
    room_adapters: Mapping[str, Any] | None = None,
    custom_recipes: Mapping[str, ConfigSubentry] | None = None,
    active_phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    run_type: str = "standard",
    custom_recipe_subentry_id: str | None = None,
    stored_counters: PersistentCounters | None = None,
    journal: Sequence[RunJournalEntry] | None = None,
    effective_targets: object = None,
    lights_on: object = True,
    camera_block_key: str | None = None,
    entry_ref: object = None,
) -> KrautControlRuntimeData:
    """Build a ``KrautControlRuntimeData`` wrapping a real or lightweight coordinator stub."""
    if coordinator is not None:
        resolved_state = (
            state if state is not None else getattr(coordinator, "stored_state", SimpleNamespace())
        )
        resolved_coord: object = coordinator
    else:
        resolved_state = (
            state
            if state is not None
            else SimpleNamespace(
                operating_mode=operating_mode,
                active_phase=active_phase,
                custom_recipe_subentry_id=custom_recipe_subentry_id,
                counters=stored_counters if stored_counters is not None else PersistentCounters(),
                current_run_journal=list(journal) if journal is not None else [],
                run_history=[],
                current_run_metadata=SimpleNamespace(run_type=run_type),
            )
        )
        resolved_targets = (
            effective_targets
            if effective_targets is not None
            else resolve_effective_targets(active_phase)
        )
        resolved_coord = SimpleNamespace(
            entry=entry_ref,
            is_unloading=is_unloading,
            data=data,
            stored_state=resolved_state,
            lung_room_subentry=lung_room_subentry,
            room_key=room_key,
            irrigation_zone_subentries=irrigation_zones,
            curing_container_subentries=curing_containers,
            adapters=dict(adapters or {}),
            room_adapters=dict(room_adapters or {}),
            custom_recipe_subentries=dict(custom_recipes or {}),
            build_effective_targets=lambda: resolved_targets,
            is_currently_lights_on=lambda: lights_on,
            camera_capture_block_key=lambda: camera_block_key,
        )

    return KrautControlRuntimeData(
        store=cast(Any, store if store is not None else SimpleNamespace()),
        state=cast(Any, resolved_state),
        startup_grace=cast(Any, startup_grace if startup_grace is not None else SimpleNamespace()),
        override_tracker=cast(
            Any, override_tracker if override_tracker is not None else SimpleNamespace()
        ),
        adapters=dict(adapters or {}),
        coordinator=cast(Any, resolved_coord),
    )


@dataclass
class StubJournalCoordinator:
    """Minimal coordinator double exposing ``stored_state`` and journal notifications."""

    stored_state: StoredGrowboxState
    is_unloading: bool = False
    notified_count: int = 0

    def async_notify_journal_updated(self) -> None:
        """Increment the notification counter when journal state changes."""
        self.notified_count += 1


class FakeEntityCoordinator:
    """Reusable typed stand-in for ``KrautControlCoordinator`` in entity unit tests."""

    def __init__(
        self,
        hass: HomeAssistant | None,
        entry: MockConfigEntry,
        *,
        data: Any = None,
        stored_state: StoredGrowboxState | None = None,
        last_update_success: bool = True,
        is_unloading: bool = False,
        adapters: Mapping[str, Any] | None = None,
        state_revision: int = 1,
        lung_room_subentry: ConfigSubentry | None | _UnsetType = _UNSET,
        irrigation_zone_subentries: tuple[ConfigSubentry, ...] | _UnsetType = _UNSET,
        curing_container_subentries: tuple[ConfigSubentry, ...] | _UnsetType = _UNSET,
        device_binding_subentries: tuple[ConfigSubentry, ...] | _UnsetType = _UNSET,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.data = data
        self.stored_state = stored_state if stored_state is not None else StoredGrowboxState()
        self.last_update_success = last_update_success
        self.is_unloading = is_unloading
        self.adapters: dict[str, Any] = dict(adapters) if adapters is not None else {}
        self.read_model_cache = ReadModelCache()
        self.state_revision = state_revision
        self._lung_room_override = lung_room_subentry
        self._irrigation_override = irrigation_zone_subentries
        self._curing_override = curing_container_subentries
        self._binding_override = device_binding_subentries
        self.async_update_option_value = AsyncMock()
        self.async_update_lung_room_setting = AsyncMock()

    @property
    def lung_room_subentry(self) -> ConfigSubentry | None:
        """Mirror ``KrautControlCoordinator.lung_room_subentry`` (with optional override)."""
        if not isinstance(self._lung_room_override, _UnsetType):
            return self._lung_room_override
        for sub in self.entry.subentries.values():
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                return cast(ConfigSubentry, sub)
        return None

    @lung_room_subentry.setter
    def lung_room_subentry(self, value: ConfigSubentry | None) -> None:
        self._lung_room_override = value

    @property
    def curing_container_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.curing_container_subentries``."""
        if not isinstance(self._curing_override, _UnsetType):
            return self._curing_override
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
        )

    @curing_container_subentries.setter
    def curing_container_subentries(self, value: tuple[ConfigSubentry, ...]) -> None:
        self._curing_override = value

    @property
    def irrigation_zone_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.irrigation_zone_subentries``."""
        if not isinstance(self._irrigation_override, _UnsetType):
            return self._irrigation_override
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        )

    @irrigation_zone_subentries.setter
    def irrigation_zone_subentries(self, value: tuple[ConfigSubentry, ...]) -> None:
        self._irrigation_override = value

    @property
    def device_binding_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.device_binding_subentries``."""
        if not isinstance(self._binding_override, _UnsetType):
            return self._binding_override
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING
        )

    @device_binding_subentries.setter
    def device_binding_subentries(self, value: tuple[ConfigSubentry, ...]) -> None:
        self._binding_override = value

    def async_add_listener(
        self,
        _update_callback: Callable[[], None],
        _context: object = None,
    ) -> Callable[[], None]:
        """Register a no-op listener matching ``DataUpdateCoordinator.async_add_listener``."""
        return lambda: None


class StubAdapter:
    """Configurable hardware adapter stand-in for deterministic unit tests."""

    def __init__(
        self,
        *,
        actuator_id: str = "fan.stub",
        role: ActuatorRole = ActuatorRole.EXHAUST_FAN,
        watched_entity_ids: tuple[Any, ...] = (),
        snapshot: ActuatorStateSnapshot | None = None,
        capability: str = "variable",
        mode_entity_id: str | None = None,
        mode_conflict: bool = False,
        last_dispatch_failed: bool = False,
        converged: bool = True,
        display_name: str | None = None,
        power_sensor_entity_id: str | None = None,
    ) -> None:
        self.actuator_id = actuator_id
        self.role = role
        self.watched_entity_ids = watched_entity_ids
        self._snapshot = snapshot or ActuatorStateSnapshot(
            actuator_id=actuator_id,
            role=role,
            is_on=False,
            level_pct=0.0,
        )
        self._capability = capability
        self.mode_entity_id = mode_entity_id
        self.mode_conflict = mode_conflict
        self.last_dispatch_failed = last_dispatch_failed
        self._converged = converged
        self.display_name = display_name
        self.power_sensor_entity_id = power_sensor_entity_id

    def read_snapshot(self, *, now_utc: datetime) -> ActuatorStateSnapshot:
        """Return preconfigured snapshot after verifying UTC-aware clock input."""
        assert now_utc.tzinfo is UTC
        return self._snapshot

    def has_controller_mode_conflict(self) -> bool:
        """Return configured mode-conflict state."""
        return self.mode_conflict

    def ui_capability_kind(self) -> str:
        """Return configured UI capability kind."""
        return self._capability

    def is_converged_with(self, cmd: ActuatorCommand) -> bool:
        """Return configured convergence result."""
        del cmd
        return self._converged
