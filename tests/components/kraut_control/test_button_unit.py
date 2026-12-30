"""Unit tests for KrautControl growbox and subentry action buttons in ``button.py``."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import cast
from unittest.mock import AsyncMock

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity import Entity
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import button as button_mod
from custom_components.kraut_control.button import (
    BUTTON_DESCRIPTIONS,
    IRRIGATION_BUTTON_DESCRIPTIONS,
    PARALLEL_UPDATES,
    KrautControlButton,
    KrautControlButtonDescription,
    KrautControlSubentryButton,
    KrautControlSubentryButtonDescription,
    async_setup_entry,
)
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.irrigation import (
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
)
from custom_components.kraut_control.engine.models import ActuatorRole
from custom_components.kraut_control.models import KrautControlConfigEntry


@dataclass(frozen=True, slots=True)
class _FakeZoneResult:
    """Minimal irrigation result double exposing ``state.locked_status``."""

    state: IrrigationZonePersistentState


@dataclass(frozen=True, slots=True)
class _FakeZoneRuntime:
    """Minimal ``IrrigationZoneRuntime`` double for lockout predicate tests."""

    result: _FakeZoneResult


@dataclass(slots=True)
class _FakeCoordinatorData:
    """Minimal ``GrowboxCoordinatorData`` double exposing ``irrigation_zones``."""

    irrigation_zones: dict[str, _FakeZoneRuntime]


@dataclass(frozen=True, slots=True)
class _FakeRuntimeData:
    """Minimal runtime_data wrapper supplying ``coordinator`` to ``async_setup_entry``."""

    coordinator: KrautControlCoordinator


class _FakeCoordinator:
    """Minimal typed stand-in for ``KrautControlCoordinator`` used by button unit tests."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: MockConfigEntry,
        *,
        last_update_success: bool = True,
        is_unloading: bool = False,
        data: _FakeCoordinatorData | None = None,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.last_update_success = last_update_success
        self.is_unloading = is_unloading
        self.data = data
        self.async_start_maintenance_pause = AsyncMock()
        self.async_resume_autopilot = AsyncMock()
        self.async_trigger_inspection_light = AsyncMock()
        self.async_water_zone_now = AsyncMock()
        self.async_clear_zone_lockout = AsyncMock()

    @property
    def irrigation_zone_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.irrigation_zone_subentries``."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        )


def _as_coordinator(fake: _FakeCoordinator) -> KrautControlCoordinator:
    """Cast the lightweight test double to ``KrautControlCoordinator`` for strict typing."""
    return cast(KrautControlCoordinator, fake)


def _as_config_entry(entry: MockConfigEntry) -> KrautControlConfigEntry:
    """Cast ``MockConfigEntry`` to ``KrautControlConfigEntry`` for strict typing."""
    return cast(KrautControlConfigEntry, entry)


def _make_subentry(
    *,
    subentry_id: str = "sub_irr_1",
    subentry_type: str = SUBENTRY_TYPE_IRRIGATION_ZONE,
    title: str = "Bed 1",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Build an immutable ``ConfigSubentry`` fixture."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data) if data is not None else {}),
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=f"{subentry_type}:{subentry_id}",
    )


def _attach_subentries(entry: MockConfigEntry, *subentries: ConfigSubentry) -> None:
    """Attach ``subentries`` directly onto ``entry.subentries`` keyed by ``subentry_id``."""
    entry.subentries = {sub.subentry_id: sub for sub in subentries}


def _zone_runtime(locked_status: IrrigationZoneStatus | None) -> _FakeZoneRuntime:
    """Build a zone runtime double with the specified latched ``locked_status``."""
    return _FakeZoneRuntime(
        result=_FakeZoneResult(state=IrrigationZonePersistentState(locked_status=locked_status))
    )


def _growbox_desc(key: str) -> KrautControlButtonDescription:
    """Return one growbox button description by key."""
    return next(desc for desc in BUTTON_DESCRIPTIONS if desc.key == key)


def _irrigation_desc(key: str) -> KrautControlSubentryButtonDescription:
    """Return one irrigation button description by key."""
    return next(desc for desc in IRRIGATION_BUTTON_DESCRIPTIONS if desc.key == key)


def test_module_exports_and_description_metadata(hass: HomeAssistant) -> None:
    """Expose RUF022-sorted public symbols and preserve stable button keys and categories."""
    expected_exports = [
        "BUTTON_DESCRIPTIONS",
        "IRRIGATION_BUTTON_DESCRIPTIONS",
        "PARALLEL_UPDATES",
        "KrautControlButton",
        "KrautControlButtonDescription",
        "KrautControlSubentryButton",
        "KrautControlSubentryButtonDescription",
        "async_setup_entry",
    ]
    assert button_mod.__all__ == expected_exports
    assert PARALLEL_UPDATES == 0

    assert [d.key for d in BUTTON_DESCRIPTIONS] == [
        "maintenance_pause",
        "resume_autopilot",
        "inspection_light",
        "acknowledge_fire_shutdown",
    ]
    for desc in BUTTON_DESCRIPTIONS:
        assert desc.translation_key == desc.key
        expected_cat = EntityCategory.CONFIG if desc.key == "acknowledge_fire_shutdown" else None
        assert desc.entity_category is expected_cat

    assert [d.key for d in IRRIGATION_BUTTON_DESCRIPTIONS] == [
        "water_now",
        "reset_irrigation_lockout",
    ]
    water_now = _irrigation_desc("water_now")
    assert water_now.translation_key == "water_now"
    assert water_now.entity_category is None
    assert water_now.subentry_model == "Modular Irrigation Zone"
    assert water_now.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    assert water_now.available_fn is None

    reset_lockout = _irrigation_desc("reset_irrigation_lockout")
    assert reset_lockout.translation_key == "reset_irrigation_lockout"
    assert reset_lockout.entity_category is EntityCategory.CONFIG
    assert reset_lockout.subentry_model == "Modular Irrigation Zone"
    assert reset_lockout.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    assert reset_lockout.available_fn is not None

    empty_entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_meta", data={})
    coord = _as_coordinator(_FakeCoordinator(hass, empty_entry))
    assert _growbox_desc("maintenance_pause").capability_fn(coord) is True
    assert _growbox_desc("resume_autopilot").capability_fn(coord) is True


def test_inspection_light_capability_gating_for_grow_light_bindings(hass: HomeAssistant) -> None:
    """Gate ``inspection_light`` strictly on canonical grow-light role bindings."""
    inspection_desc = _growbox_desc("inspection_light")

    empty_entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_empty", data={})
    assert (
        inspection_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, empty_entry))) is False
    )

    exhaust_only_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_exhaust_only",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": ActuatorRole.EXHAUST_FAN.value, "control": "fan.exhaust"}
            ]
        },
    )
    assert (
        inspection_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, exhaust_only_entry)))
        is False
    )

    grow_light_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_grow_light",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": ActuatorRole.GROW_LIGHT.value, "control": "light.bar_led"}
            ]
        },
    )
    assert (
        inspection_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, grow_light_entry)))
        is True
    )


async def test_async_setup_entry_registers_growbox_and_multiple_irrigation_zone_buttons(
    hass: HomeAssistant,
) -> None:
    """Register capability-gated growbox buttons and subentry-linked irrigation zone buttons."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_setup_full",
        title="Full Tent",
        data={
            CONF_NAME: "Full Tent",
            CONF_DEVICE_BINDINGS: [
                {"role": ActuatorRole.GROW_LIGHT.value, "control": "light.tent_led"}
            ],
        },
    )
    zone_a = _make_subentry(subentry_id="sub_zone_a", title="Bed A")
    zone_b = _make_subentry(subentry_id="sub_zone_b", title="Bed B")
    lung_sub = _make_subentry(
        subentry_id="sub_lung_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Grow Room",
    )
    _attach_subentries(entry, zone_a, lung_sub, zone_b)
    entry.add_to_hass(hass)

    fake_coord = _FakeCoordinator(hass, entry)
    entry.runtime_data = _FakeRuntimeData(coordinator=_as_coordinator(fake_coord))

    recorded: list[tuple[list[Entity], str | None]] = []

    def _add_entities(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        recorded.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, _as_config_entry(entry), _add_entities)

    assert len(recorded) == 3

    growbox_entities, growbox_sub_id = recorded[0]
    assert growbox_sub_id is None
    assert [type(e) for e in growbox_entities] == [KrautControlButton] * 3
    assert [e.unique_id for e in growbox_entities] == [
        "entry_setup_full_maintenance_pause",
        "entry_setup_full_resume_autopilot",
        "entry_setup_full_inspection_light",
    ]
    for entity in growbox_entities:
        assert entity.has_entity_name is True
        assert isinstance(entity.device_info, DeviceInfo)
        assert entity.device_info.identifiers == {(DOMAIN, "entry_setup_full")}
        assert entity.device_info.model == "Physics-Aware Growbox Autopilot"
        assert entity.device_info.entry_type is DeviceEntryType.SERVICE

    dev_reg = dr.async_get(hass)
    parent = dev_reg.async_get_device_by_identifier((DOMAIN, "entry_setup_full"), entry.entry_id)
    assert parent is not None

    for call_idx, expected_sub in ((1, zone_a), (2, zone_b)):
        zone_entities, sub_id = recorded[call_idx]
        assert sub_id == expected_sub.subentry_id
        assert [type(e) for e in zone_entities] == [KrautControlSubentryButton] * 2
        assert [e.unique_id for e in zone_entities] == [
            f"entry_setup_full_{expected_sub.subentry_id}_water_now",
            f"entry_setup_full_{expected_sub.subentry_id}_reset_irrigation_lockout",
        ]
        for entity in zone_entities:
            assert entity.has_entity_name is True
            assert isinstance(entity.device_info, DeviceInfo)
            assert entity.device_info.identifiers == {
                (DOMAIN, f"entry_setup_full_{expected_sub.subentry_id}")
            }
            assert entity.device_info.model == "Modular Irrigation Zone"
            assert entity.device_info.name == expected_sub.title
            assert entity.device_info.via_device_id == parent.id


async def test_async_setup_entry_without_grow_light_or_irrigation_zones(
    hass: HomeAssistant,
) -> None:
    """Omit inspection_light without a grow light and skip subentry calls when no zones exist."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_setup_min",
        title="Dry Tent",
        data={CONF_NAME: "Dry Tent"},
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry)
    entry.runtime_data = _FakeRuntimeData(coordinator=_as_coordinator(fake_coord))

    recorded: list[tuple[list[Entity], str | None]] = []

    def _add_entities(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        recorded.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, _as_config_entry(entry), _add_entities)

    assert len(recorded) == 1
    entities, sub_id = recorded[0]
    assert sub_id is None
    assert [e.unique_id for e in entities] == [
        "entry_setup_min_maintenance_pause",
        "entry_setup_min_resume_autopilot",
    ]


async def test_growbox_button_press_availability_unloading_and_exceptions(
    hass: HomeAssistant,
) -> None:
    """Delegate presses, reflect unload/update state, skip presses on unload, and propagate errors."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_btn_1",
        title="Action Tent",
        data={
            CONF_NAME: "Action Tent",
            CONF_DEVICE_BINDINGS: [{"role": ActuatorRole.GROW_LIGHT.value, "control": "light.led"}],
        },
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)

    maint_btn = KrautControlButton(coord, _growbox_desc("maintenance_pause"))
    resume_btn = KrautControlButton(coord, _growbox_desc("resume_autopilot"))
    inspect_btn = KrautControlButton(coord, _growbox_desc("inspection_light"))

    assert maint_btn.available is True
    assert resume_btn.available is True
    assert inspect_btn.available is True

    await maint_btn.async_press()
    await resume_btn.async_press()
    await inspect_btn.async_press()
    fake_coord.async_start_maintenance_pause.assert_awaited_once_with()
    fake_coord.async_resume_autopilot.assert_awaited_once_with()
    fake_coord.async_trigger_inspection_light.assert_awaited_once_with()

    # Transient update failure marks buttons unavailable, while recovery presses still run.
    fake_coord.last_update_success = False
    assert resume_btn.available is False
    await resume_btn.async_press()
    assert fake_coord.async_resume_autopilot.await_count == 2
    fake_coord.last_update_success = True

    # Unloading marks buttons unavailable and prevents mutating coordinator state during teardown.
    fake_coord.is_unloading = True
    assert maint_btn.available is False
    assert resume_btn.available is False
    assert inspect_btn.available is False
    fake_coord.async_start_maintenance_pause.reset_mock()
    fake_coord.async_resume_autopilot.reset_mock()
    fake_coord.async_trigger_inspection_light.reset_mock()
    await maint_btn.async_press()
    await resume_btn.async_press()
    await inspect_btn.async_press()
    fake_coord.async_start_maintenance_pause.assert_not_awaited()
    fake_coord.async_resume_autopilot.assert_not_awaited()
    fake_coord.async_trigger_inspection_light.assert_not_awaited()
    fake_coord.is_unloading = False

    # Safety validation errors (e.g. dark-period guard) and unexpected failures propagate untouched.
    fake_coord.async_trigger_inspection_light.side_effect = ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="dark_period_inspection_blocked",
    )
    with pytest.raises(ServiceValidationError) as dark_err:
        await inspect_btn.async_press()
    assert dark_err.value.translation_key == "dark_period_inspection_blocked"

    fake_coord.async_start_maintenance_pause.side_effect = RuntimeError("storage write failed")
    with pytest.raises(RuntimeError, match="storage write failed"):
        await maint_btn.async_press()


async def test_irrigation_water_now_button_availability_press_detachment_and_errors(
    hass: HomeAssistant,
) -> None:
    """Guard water_now against unload, removed/retyped subentries, and propagate lockouts."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_water_1",
        title="Irr Tent",
        data={CONF_NAME: "Irr Tent"},
    )
    irr_sub = _make_subentry(subentry_id="sub_bed_1", title="Bed 1")
    _attach_subentries(entry, irr_sub)
    entry.add_to_hass(hass)

    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)
    water_btn = KrautControlSubentryButton(coord, _irrigation_desc("water_now"), irr_sub)

    assert water_btn.unique_id == "entry_water_1_sub_bed_1_water_now"
    assert water_btn.available is True

    await water_btn.async_press()
    fake_coord.async_water_zone_now.assert_awaited_once_with("sub_bed_1")

    # Failed coordinator refresh marks entity unavailable.
    fake_coord.last_update_success = False
    assert water_btn.available is False
    fake_coord.last_update_success = True
    assert water_btn.available is True

    # Unloading marks entity unavailable and suppresses presses cleanly.
    fake_coord.is_unloading = True
    assert water_btn.available is False
    fake_coord.async_water_zone_now.reset_mock()
    await water_btn.async_press()
    fake_coord.async_water_zone_now.assert_not_awaited()
    fake_coord.is_unloading = False

    # Removing the backing subentry marks the stale button unavailable and ignores presses.
    entry.subentries = {}
    assert water_btn.available is False
    await water_btn.async_press()
    fake_coord.async_water_zone_now.assert_not_awaited()

    # Reusing the same subentry_id with a different subentry_type keeps the button detached.
    entry.subentries = {
        "sub_bed_1": _make_subentry(
            subentry_id="sub_bed_1",
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Wrong Type",
        )
    }
    assert water_btn.available is False
    await water_btn.async_press()
    fake_coord.async_water_zone_now.assert_not_awaited()

    # Re-attaching the irrigation subentry restores availability and propagates safety errors.
    _attach_subentries(entry, irr_sub)
    assert water_btn.available is True
    fake_coord.async_water_zone_now.side_effect = ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="irrigation_zone_locked_blocked",
    )
    with pytest.raises(ServiceValidationError) as lock_err:
        await water_btn.async_press()
    assert lock_err.value.translation_key == "irrigation_zone_locked_blocked"


async def test_irrigation_lockout_reset_button_predicate_and_watchdog_protection(
    hass: HomeAssistant,
) -> None:
    """Allow lockout reset only when locked and attached, protecting active pulse/watchdog state."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_lock_1",
        title="Lockout Tent",
        data={CONF_NAME: "Lockout Tent"},
    )
    irr_sub = _make_subentry(subentry_id="sub_lock_zone", title="Main Bed")
    _attach_subentries(entry, irr_sub)
    entry.add_to_hass(hass)

    fake_coord = _FakeCoordinator(hass, entry, data=None)
    coord = _as_coordinator(fake_coord)
    reset_btn = KrautControlSubentryButton(
        coord,
        _irrigation_desc("reset_irrigation_lockout"),
        irr_sub,
    )

    assert reset_btn.unique_id == "entry_lock_1_sub_lock_zone_reset_irrigation_lockout"

    # Cold boot / missing coordinator data -> unavailable and press is ignored safely.
    assert reset_btn.available is False
    await reset_btn.async_press()
    fake_coord.async_clear_zone_lockout.assert_not_awaited()

    # Coordinator data present without this zone -> unavailable and press is ignored safely.
    fake_coord.data = _FakeCoordinatorData(irrigation_zones={})
    assert reset_btn.available is False
    await reset_btn.async_press()
    fake_coord.async_clear_zone_lockout.assert_not_awaited()

    # Zone running normally (locked_status is None) -> unavailable and press must NOT wipe
    # active pulse/soak/delta-VWC watchdog state via async_clear_zone_lockout.
    fake_coord.data = _FakeCoordinatorData(irrigation_zones={"sub_lock_zone": _zone_runtime(None)})
    assert reset_btn.available is False
    await reset_btn.async_press()
    fake_coord.async_clear_zone_lockout.assert_not_awaited()

    # Every latched safety lockout enables the reset button and delegates to coordinator.
    for lockout in (
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    ):
        fake_coord.async_clear_zone_lockout.reset_mock()
        fake_coord.data = _FakeCoordinatorData(
            irrigation_zones={"sub_lock_zone": _zone_runtime(lockout)}
        )
        assert reset_btn.available is True
        await reset_btn.async_press()
        fake_coord.async_clear_zone_lockout.assert_awaited_once_with("sub_lock_zone")

    # Even while locked, unloading or removing the subentry blocks both availability and presses.
    fake_coord.async_clear_zone_lockout.reset_mock()
    fake_coord.is_unloading = True
    assert reset_btn.available is False
    await reset_btn.async_press()
    fake_coord.async_clear_zone_lockout.assert_not_awaited()
    fake_coord.is_unloading = False

    entry.subentries = {}
    assert reset_btn.available is False
    await reset_btn.async_press()
    fake_coord.async_clear_zone_lockout.assert_not_awaited()

    # Re-attached while locked: coordinator fault refusal propagates unmodified.
    _attach_subentries(entry, irr_sub)
    assert reset_btn.available is True
    fake_coord.async_clear_zone_lockout.side_effect = ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="irrigation_lockout_condition_active",
    )
    with pytest.raises(ServiceValidationError) as active_err:
        await reset_btn.async_press()
    assert active_err.value.translation_key == "irrigation_lockout_condition_active"


async def test_subentry_button_validation_guards_and_untyped_custom_description(
    hass: HomeAssistant,
) -> None:
    """Reject wrong subentry types before device registry mutation; support untyped descriptions."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_guard_btn",
        title="Guard Tent",
        data={CONF_NAME: "Guard Tent"},
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)
    dev_reg = dr.async_get(hass)

    wrong_sub = _make_subentry(
        subentry_id="sub_jar_1",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Cure Jar 1",
    )
    with pytest.raises(ValueError, match=SUBENTRY_TYPE_IRRIGATION_ZONE):
        KrautControlSubentryButton(coord, _irrigation_desc("water_now"), wrong_sub)

    # Validation must fail before subentry_device_info registers a parent device.
    assert (
        dev_reg.async_get_device_by_identifier((DOMAIN, "entry_guard_btn"), entry.entry_id) is None
    )

    # Custom subentry descriptions without an explicit subentry_type still enforce attachment.
    custom_press = AsyncMock()
    custom_desc = KrautControlSubentryButtonDescription(
        key="burp_ack",
        translation_key="burp_ack",
        subentry_model="Curing Container Monitor",
        press_fn=custom_press,
    )
    _attach_subentries(entry, wrong_sub)
    custom_btn = KrautControlSubentryButton(coord, custom_desc, wrong_sub)
    assert custom_btn.available is True
    await custom_btn.async_press()
    custom_press.assert_awaited_once_with(coord, "sub_jar_1")

    entry.subentries = {}
    assert custom_btn.available is False
    custom_press.reset_mock()
    await custom_btn.async_press()
    custom_press.assert_not_awaited()
