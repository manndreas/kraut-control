"""Unit tests for shared entity base classes and DeviceInfo helpers in ``entity.py``."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import cast
from unittest.mock import AsyncMock

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.typing import UNDEFINED
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import entity as entity_mod
from custom_components.kraut_control.const import (
    CONF_MAX_ROOM_RH_PCT,
    DEFAULT_NAME,
    DOMAIN,
    OPT_INSPECTION_DIM_ENABLED,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.entity import (
    KrautControlEntity,
    KrautControlOptionEntity,
    always_supported,
    growbox_device_info,
    subentry_device_info,
)
from custom_components.kraut_control.switch import SWITCH_DESCRIPTIONS, KrautControlConfigSwitch


class _FakeCoordinator:
    """Minimal typed stand-in for ``KrautControlCoordinator`` used by entity base tests."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: MockConfigEntry,
        *,
        lung_room_subentry: ConfigSubentry | None = None,
        last_update_success: bool = True,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.lung_room_subentry = lung_room_subentry
        self.last_update_success = last_update_success
        self.async_update_option_value = AsyncMock()
        self.async_update_lung_room_setting = AsyncMock()


def _as_coordinator(fake: _FakeCoordinator) -> KrautControlCoordinator:
    """Cast the lightweight test double to ``KrautControlCoordinator`` for strict typing."""
    return cast(KrautControlCoordinator, fake)


def _make_subentry(
    *,
    subentry_id: str = "sub_lung_1",
    subentry_type: str = SUBENTRY_TYPE_LUNG_ROOM,
    title: str = "Grow Room",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Build a ``ConfigSubentry`` fixture with immutable mapping data."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data) if data is not None else {}),
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=f"{subentry_type}:{subentry_id}",
    )


def test_module_exports_sorted_all() -> None:
    """Expose only the public entity/device symbols in sorted ``__all__``."""
    expected = [
        "KrautControlEntity",
        "KrautControlOptionEntity",
        "always_supported",
        "growbox_device_info",
        "subentry_device_info",
    ]
    assert entity_mod.__all__ == expected
    assert entity_mod.__all__ == sorted(entity_mod.__all__)


def test_growbox_device_info_metadata_and_name_fallbacks(hass: HomeAssistant) -> None:
    """Build stable parent DeviceInfo metadata and resolve CONF_NAME > title > DEFAULT_NAME."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_box_1",
        title="Title Ignored",
        data={CONF_NAME: "  Main Tent  "},
    )
    info = growbox_device_info(_as_coordinator(_FakeCoordinator(hass, entry)))
    assert info.identifiers == {(DOMAIN, "entry_box_1")}
    assert info.manufacturer == "KrautControl"
    assert info.model == "Physics-Aware Growbox Autopilot"
    assert info.name == "Main Tent"
    assert info.entry_type is DeviceEntryType.SERVICE
    assert info.via_device_id is UNDEFINED

    title_fallback_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_box_2",
        title="  Fallback Title  ",
        data={CONF_NAME: "   "},
    )
    assert (
        growbox_device_info(_as_coordinator(_FakeCoordinator(hass, title_fallback_entry))).name
        == "Fallback Title"
    )

    default_fallback_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_box_3",
        title="   ",
        data={},
    )
    assert (
        growbox_device_info(_as_coordinator(_FakeCoordinator(hass, default_fallback_entry))).name
        == DEFAULT_NAME
    )

    blank_id_entry = MockConfigEntry(domain=DOMAIN, entry_id="   ", title="Tent", data={})
    with pytest.raises(ValueError, match="entry_id"):
        growbox_device_info(_as_coordinator(_FakeCoordinator(hass, blank_id_entry)))


def test_subentry_device_info_eager_parent_registration_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Register parent eagerly when entry exists, sanitize blank labels, and guard missing entries."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_parent_1",
        title="Alpha Tent",
        data={CONF_NAME: "Alpha Tent"},
    )
    entry.add_to_hass(hass)
    coord = _as_coordinator(_FakeCoordinator(hass, entry))
    dev_reg = dr.async_get(hass)

    # Parent device does not exist before the first subentry DeviceInfo call.
    assert (
        dev_reg.async_get_device_by_identifier((DOMAIN, "entry_parent_1"), entry.entry_id) is None
    )

    sub = _make_subentry(subentry_id="sub_room_a", title="  Basement Room  ")
    info = subentry_device_info(coord, sub, model="  Coupled Lung Room  ")

    parent = dev_reg.async_get_device_by_identifier((DOMAIN, "entry_parent_1"), entry.entry_id)
    assert parent is not None
    assert parent.manufacturer == "KrautControl"
    assert parent.model == "Physics-Aware Growbox Autopilot"
    assert parent.name == "Alpha Tent"
    assert parent.entry_type is DeviceEntryType.SERVICE

    assert info.identifiers == {(DOMAIN, "entry_parent_1_sub_room_a")}
    assert info.via_device_id == parent.id
    assert info.manufacturer == "KrautControl"
    assert info.model == "Coupled Lung Room"
    assert info.name == "Basement Room"
    assert info.entry_type is DeviceEntryType.SERVICE

    # Repeated calls are idempotent and keep the exact same parent device ID.
    second = subentry_device_info(coord, sub, model="Coupled Lung Room")
    assert second.via_device_id == parent.id
    assert len(dr.async_entries_for_config_entry(dev_reg, entry.entry_id)) == 1

    # Blank subentry title falls back to the resolved model name.
    blank_title_sub = _make_subentry(subentry_id="sub_blank_title", title="   ")
    blank_title_info = subentry_device_info(coord, blank_title_sub, model="Modular Irrigation Zone")
    assert blank_title_info.model == "Modular Irrigation Zone"
    assert blank_title_info.name == "Modular Irrigation Zone"

    # Blank model falls back to the default module model (and feeds blank title fallback too).
    blank_both_sub = _make_subentry(subentry_id="sub_blank_both", title="")
    blank_both_info = subentry_device_info(coord, blank_both_sub, model="   ")
    assert blank_both_info.model == "KrautControl Module"
    assert blank_both_info.name == "KrautControl Module"


def test_subentry_device_info_unregistered_entry_and_invalid_ids_have_no_side_effects(
    hass: HomeAssistant,
) -> None:
    """Skip eager parent registration when entry is absent and validate IDs before touching dr."""
    dev_reg = dr.async_get(hass)

    unregistered = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_unregistered",
        title="Detached Tent",
        data={CONF_NAME: "Detached Tent"},
    )
    sub = _make_subentry(subentry_id="sub_detached", title="Detached Room")
    info = subentry_device_info(
        _as_coordinator(_FakeCoordinator(hass, unregistered)),
        sub,
        model="Coupled Lung Room",
    )
    assert info.identifiers == {(DOMAIN, "entry_unregistered_sub_detached")}
    assert info.name == "Detached Room"
    assert info.via_device_id is UNDEFINED
    assert "via_device_id" not in info.as_dict()
    assert (
        dev_reg.async_get_device_by_identifier(
            (DOMAIN, "entry_unregistered"), unregistered.entry_id
        )
        is None
    )

    # Registered entry with invalid subentry_id fails before mutating the device registry.
    registered = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_valid_parent",
        title="Valid Tent",
        data={CONF_NAME: "Valid Tent"},
    )
    registered.add_to_hass(hass)
    bad_sub = _make_subentry(subentry_id="   ", title="Broken")
    with pytest.raises(ValueError, match="subentry_id"):
        subentry_device_info(
            _as_coordinator(_FakeCoordinator(hass, registered)),
            bad_sub,
            model="Coupled Lung Room",
        )
    assert (
        dev_reg.async_get_device_by_identifier((DOMAIN, "entry_valid_parent"), registered.entry_id)
        is None
    )


def test_kraut_control_entity_growbox_and_subentry_bindings(hass: HomeAssistant) -> None:
    """Verify immutable unique_ids, has_entity_name, device_info, availability, and key checks."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_ent_1",
        title="Entity Tent",
        data={CONF_NAME: "Entity Tent"},
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)
    dev_reg = dr.async_get(hass)

    # Blank entity_key raises before subentry_device_info can create a parent device.
    irr_sub = _make_subentry(
        subentry_id="sub_zone_1",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Bed 1",
    )
    with pytest.raises(ValueError, match="entity_key"):
        KrautControlEntity(coord, "   ", subentry=irr_sub)
    assert dev_reg.async_get_device_by_identifier((DOMAIN, "entry_ent_1"), entry.entry_id) is None

    growbox_ent = KrautControlEntity(coord, "leaf_vpd")
    assert growbox_ent.has_entity_name is True
    assert growbox_ent.unique_id == "entry_ent_1_leaf_vpd"
    assert isinstance(growbox_ent.device_info, DeviceInfo)
    assert growbox_ent.device_info.identifiers == {(DOMAIN, "entry_ent_1")}
    assert growbox_ent.device_info.model == "Physics-Aware Growbox Autopilot"
    assert growbox_ent.available is True

    fake_coord.last_update_success = False
    assert growbox_ent.available is False
    fake_coord.last_update_success = True

    default_sub_ent = KrautControlEntity(coord, "zone_status", subentry=irr_sub)
    assert default_sub_ent.has_entity_name is True
    assert default_sub_ent.unique_id == "entry_ent_1_sub_zone_1_zone_status"
    assert isinstance(default_sub_ent.device_info, DeviceInfo)
    assert default_sub_ent.device_info.identifiers == {(DOMAIN, "entry_ent_1_sub_zone_1")}
    assert default_sub_ent.device_info.model == "KrautControl Module"
    assert default_sub_ent.device_info.name == "Bed 1"

    parent = dev_reg.async_get_device_by_identifier((DOMAIN, "entry_ent_1"), entry.entry_id)
    assert parent is not None
    assert default_sub_ent.device_info.via_device_id == parent.id

    typed_sub_ent = KrautControlEntity(
        coord,
        "soil_vwc",
        subentry=irr_sub,
        subentry_model="Modular Irrigation Zone",
    )
    assert isinstance(typed_sub_ent.device_info, DeviceInfo)
    assert typed_sub_ent.device_info.model == "Modular Irrigation Zone"


async def test_option_entity_growbox_reads_writes_and_availability(hass: HomeAssistant) -> None:
    """Read entry.options with explicit-None fallback, preserve falsy values, and write updates."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_opt_1",
        title="Options Tent",
        data={CONF_NAME: "Options Tent"},
        options={
            "present_float": 0.0,
            "present_false": False,
            "present_empty_str": "",
            "explicit_none": None,
        },
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)

    # Falsy values (0.0, False, "") are returned verbatim instead of falling back to defaults.
    zero_ent = KrautControlOptionEntity(
        coord, "zero_key", option_key="present_float", default_value=25.0
    )
    false_ent = KrautControlOptionEntity(
        coord, "false_key", option_key="present_false", default_value=True
    )
    empty_ent = KrautControlOptionEntity(
        coord, "empty_key", option_key="present_empty_str", default_value="fallback"
    )
    assert zero_ent._read_raw_value() == 0.0
    assert false_ent._read_raw_value() is False
    assert empty_ent._read_raw_value() == ""

    # Both absent keys and explicit None values fall back to default_value.
    missing_ent = KrautControlOptionEntity(
        coord, "missing_key", option_key="absent_opt", default_value="temp_rh"
    )
    none_ent = KrautControlOptionEntity(
        coord, "none_key", option_key="explicit_none", default_value=True
    )
    assert missing_ent._read_raw_value() == "temp_rh"
    assert none_ent._read_raw_value() is True

    # Availability mirrors coordinator.last_update_success.
    assert missing_ent.available is True
    fake_coord.last_update_success = False
    assert missing_ent.available is False
    fake_coord.last_update_success = True
    assert missing_ent.available is True

    # Writes delegate to async_update_option_value for any option value type.
    await missing_ent._async_write_value("vpd")
    await zero_ent._async_write_value(42.5)
    await false_ent._async_write_value(True)
    assert fake_coord.async_update_option_value.await_args_list == [
        (("absent_opt", "vpd"), {}),
        (("present_float", 42.5), {}),
        (("present_false", True), {}),
    ]
    fake_coord.async_update_lung_room_setting.assert_not_awaited()


async def test_option_entity_lung_room_reads_writes_removal_and_replacement(
    hass: HomeAssistant,
) -> None:
    """Handle Lung-Room reads/writes, type validation, subentry removal, and ID replacement."""
    lung_sub = _make_subentry(
        subentry_id="sub_lung_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Basement",
        data={
            CONF_MAX_ROOM_RH_PCT: 58.0,
            "zero_setting": 0.0,
            "bool_false": False,
            "explicit_none": None,
        },
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_lr_1",
        title="LR Tent",
        data={CONF_NAME: "LR Tent"},
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry, lung_room_subentry=lung_sub)
    coord = _as_coordinator(fake_coord)

    rh_ent = KrautControlOptionEntity(
        coord,
        "lung_room_max_rh",
        option_key=CONF_MAX_ROOM_RH_PCT,
        default_value=62.0,
        subentry=lung_sub,
    )
    assert rh_ent.unique_id == "entry_lr_1_sub_lung_1_lung_room_max_rh"
    assert isinstance(rh_ent.device_info, DeviceInfo)
    assert rh_ent.device_info.model == "Coupled Lung Room"
    assert rh_ent.available is True
    assert rh_ent._read_raw_value() == 58.0

    # Falsy values are preserved; missing and explicit None fall back to default_value.
    zero_ent = KrautControlOptionEntity(
        coord, "lr_zero", option_key="zero_setting", default_value=15.0, subentry=lung_sub
    )
    false_ent = KrautControlOptionEntity(
        coord, "lr_false", option_key="bool_false", default_value=True, subentry=lung_sub
    )
    missing_ent = KrautControlOptionEntity(
        coord, "lr_missing", option_key="absent_lr", default_value=22.0, subentry=lung_sub
    )
    none_ent = KrautControlOptionEntity(
        coord, "lr_none", option_key="explicit_none", default_value=True, subentry=lung_sub
    )
    assert zero_ent._read_raw_value() == 0.0
    assert false_ent._read_raw_value() is False
    assert missing_ent._read_raw_value() == 22.0
    assert none_ent._read_raw_value() is True

    # Coordinator failure makes the Lung-Room option entity unavailable.
    fake_coord.last_update_success = False
    assert rh_ent.available is False
    fake_coord.last_update_success = True
    assert rh_ent.available is True

    # Numeric (float/int) and boolean writes delegate to async_update_lung_room_setting.
    await rh_ent._async_write_value(55.5)
    await rh_ent._async_write_value(60)
    await false_ent._async_write_value(True)
    assert fake_coord.async_update_lung_room_setting.await_args_list == [
        ((CONF_MAX_ROOM_RH_PCT, 55.5), {}),
        ((CONF_MAX_ROOM_RH_PCT, 60), {}),
        (("bool_false", True), {}),
    ]
    fake_coord.async_update_option_value.assert_not_awaited()

    # Non-numeric, non-boolean writes raise TypeError without touching coordinator.
    fake_coord.async_update_lung_room_setting.reset_mock()
    for bad_value in ("55.0", None, object()):
        with pytest.raises(TypeError, match="numeric or boolean"):
            await rh_ent._async_write_value(bad_value)
    fake_coord.async_update_lung_room_setting.assert_not_awaited()

    # Removing the Lung-Room subentry marks the entity unavailable, falls back to default,
    # and skips writes cleanly while still validating value types.
    fake_coord.lung_room_subentry = None
    assert rh_ent.available is False
    assert rh_ent._read_raw_value() == 62.0
    await rh_ent._async_write_value(59.0)
    fake_coord.async_update_lung_room_setting.assert_not_awaited()
    with pytest.raises(TypeError, match="numeric or boolean"):
        await rh_ent._async_write_value("invalid")

    # Replacing the Lung-Room subentry with a different subentry_id isolates the stale entity
    # so it neither reads nor overwrites the newly attached Lung Room.
    fake_coord.lung_room_subentry = _make_subentry(
        subentry_id="sub_lung_new",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="New Room",
        data={CONF_MAX_ROOM_RH_PCT: 45.0},
    )
    assert rh_ent.available is False
    assert rh_ent._read_raw_value() == 62.0
    await rh_ent._async_write_value(50.0)
    fake_coord.async_update_lung_room_setting.assert_not_awaited()


def test_option_entity_validation_guards_prevent_side_effects(hass: HomeAssistant) -> None:
    """Reject blank option keys and non-lung-room subentries before mutating the registry."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_guard_1",
        title="Guard Tent",
        data={CONF_NAME: "Guard Tent"},
    )
    entry.add_to_hass(hass)
    coord = _as_coordinator(_FakeCoordinator(hass, entry))
    dev_reg = dr.async_get(hass)

    lung_sub = _make_subentry(subentry_id="sub_guard_lr", subentry_type=SUBENTRY_TYPE_LUNG_ROOM)
    for bad_opt_key in ("", "   "):
        with pytest.raises(ValueError, match="option_key"):
            KrautControlOptionEntity(
                coord,
                "valid_key",
                option_key=bad_opt_key,
                default_value=1.0,
                subentry=lung_sub,
            )

    irr_sub = _make_subentry(
        subentry_id="sub_guard_irr",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Bed 1",
    )
    with pytest.raises(ValueError, match=SUBENTRY_TYPE_LUNG_ROOM):
        KrautControlOptionEntity(
            coord,
            "valid_key",
            option_key="some_opt",
            default_value=1.0,
            subentry=irr_sub,
        )

    assert dev_reg.async_get_device_by_identifier((DOMAIN, "entry_guard_1"), entry.entry_id) is None


def test_switch_explicit_none_option_preserves_true_default(hass: HomeAssistant) -> None:
    """Ensure a default=True CONFIG switch stays on when entry.options holds explicit None."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_sw_none",
        title="Switch Tent",
        data={CONF_NAME: "Switch Tent"},
        options={OPT_INSPECTION_DIM_ENABLED: None},
    )
    entry.add_to_hass(hass)
    coord = _as_coordinator(_FakeCoordinator(hass, entry))
    desc = next(d for d in SWITCH_DESCRIPTIONS if d.key == "inspection_dim_enabled")
    assert desc.default_value is True

    sw = KrautControlConfigSwitch(coord, desc)
    assert sw.is_on is True


def test_always_supported_and_entity_write_signature_gating(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify always_supported helper and optional write-signature gating on KrautControlEntity."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_sig_1",
        title="Sig Tent",
        data={CONF_NAME: "Sig Tent"},
    )
    entry.add_to_hass(hass)
    coord = _as_coordinator(_FakeCoordinator(hass, entry))
    assert always_supported(coord) is True

    writes: list[str] = []

    def _fake_write(self: KrautControlEntity) -> None:
        writes.append(self.unique_id or "")

    monkeypatch.setattr(
        "homeassistant.helpers.entity.Entity._async_write_ha_state",
        _fake_write,
    )

    # Default KrautControlEntity has _write_signature() -> None and writes on every update.
    plain = KrautControlEntity(coord, "plain_key")
    plain.hass = hass
    plain.entity_id = "sensor.plain_key"
    plain._no_platform_reported = True
    plain._handle_coordinator_update()
    plain._handle_coordinator_update()
    assert len(writes) == 2

    # Subclass overriding _write_signature skips redundant writes while signature is unchanged.
    class _GatedEntity(KrautControlEntity):
        sig: object = ("v1", 1)
        sig_calls: int = 0

        def _write_signature(self) -> object:
            self.sig_calls += 1
            return self.sig

    writes.clear()
    gated = _GatedEntity(coord, "gated_key")
    gated.hass = hass
    gated.entity_id = "sensor.gated_key"
    gated._no_platform_reported = True
    gated._handle_coordinator_update()
    assert len(writes) == 1
    # Changed coordinator update reuses the computed signature instead of evaluating it twice.
    assert gated.sig_calls == 1
    gated._handle_coordinator_update()
    assert len(writes) == 1

    # Changing signature triggers a write and updates the stored signature.
    gated.sig = ("v2", 2)
    gated._handle_coordinator_update()
    assert len(writes) == 2
    gated._handle_coordinator_update()
    assert len(writes) == 2

    # External _async_write_ha_state (e.g. initial add or calendar alarm) syncs the signature.
    gated.sig = ("v3", 3)
    gated._async_write_ha_state()
    assert len(writes) == 3
    gated._handle_coordinator_update()
    assert len(writes) == 3

    # Returning None dynamically disables gating and writes normally.
    gated.sig = None
    gated._handle_coordinator_update()
    gated._handle_coordinator_update()
    assert len(writes) == 5
