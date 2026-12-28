"""Dedicated unit tests for capability-gated CONFIG switches in ``switch.py``."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import UTC, datetime, time
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock, MagicMock

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME, MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import Entity
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import switch as switch_mod
from custom_components.kraut_control.advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
)
from custom_components.kraut_control.bindings import form_draft_to_stored_bindings
from custom_components.kraut_control.const import (
    CONF_CIRCULATION_FANS,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_GROW_LIGHT,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TENT_DOOR_SENSOR,
    DOMAIN,
    OPT_INSPECTION_DIM_ENABLED,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.models import ControllerConfig
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.settings_catalog import get_setting_spec
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    PARALLEL_UPDATES,
    SWITCH_DESCRIPTIONS,
    KrautControlConfigSwitch,
    KrautControlSwitchDescription,
    async_setup_entry,
)


class _FakeCoordinator:
    """Minimal typed stand-in for ``KrautControlCoordinator`` used by switch unit tests."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: MockConfigEntry,
        *,
        lung_room_subentry: ConfigSubentry | None = None,
        data: Any = None,
        config: ControllerConfig | None = None,
        last_update_success: bool = True,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.lung_room_subentry = lung_room_subentry
        self.data = data
        self._config = config if config is not None else ControllerConfig()
        self.last_update_success = last_update_success
        self.build_controller_config = MagicMock(side_effect=lambda: self._config)
        self.async_update_option_value = AsyncMock()
        self.async_update_lung_room_setting = AsyncMock()


def _as_coordinator(fake: _FakeCoordinator) -> KrautControlCoordinator:
    """Cast the lightweight test double to ``KrautControlCoordinator`` for strict typing."""
    return cast(KrautControlCoordinator, fake)


def _make_lung_subentry(
    *,
    subentry_id: str = "sub_lung_1",
    title: str = "Grow Room",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Build a Lung-Room ``ConfigSubentry`` fixture with immutable mapping data."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data) if data is not None else {}),
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title=title,
        unique_id=f"{SUBENTRY_TYPE_LUNG_ROOM}:{subentry_id}",
    )


def _make_snapshot_data(
    *,
    config: ControllerConfig,
    local_time: time,
) -> SimpleNamespace:
    """Build minimal coordinator ``data`` carrying ``snapshot.config`` and ``local_time``."""
    return SimpleNamespace(snapshot=SimpleNamespace(config=config, local_time=local_time))


def _desc_by_key(key: str) -> KrautControlSwitchDescription:
    """Return a switch description by key from growbox or Lung-Room tables."""
    for desc in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS):
        if desc.key == key:
            return desc
    raise AssertionError(f"Unknown switch key: {key}")


def test_module_exports_and_description_contracts(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify public exports, catalog sync, capability-function identity, and catalog validation."""
    assert switch_mod.__all__ == (
        "LUNG_ROOM_SWITCH_DESCRIPTIONS",
        "PARALLEL_UPDATES",
        "SWITCH_DESCRIPTIONS",
        "KrautControlConfigSwitch",
        "KrautControlSwitchDescription",
        "async_setup_entry",
    )
    assert PARALLEL_UPDATES == 0
    assert KrautControlConfigSwitch._unrecorded_attributes == frozenset({MATCH_ALL})

    for desc in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS):
        spec = get_setting_spec(desc.key)
        assert desc.translation_key == desc.key
        assert desc.option_key == spec.option_key
        assert desc.default_value is spec.default
        assert desc.entity_category is EntityCategory.CONFIG

    # entity_cleanup checks identity against has_dimmable_grow_light directly.
    assert _desc_by_key("inspection_dim_enabled").capability_fn is has_dimmable_grow_light
    assert (
        _desc_by_key("circulation_breeze_variation").capability_fn is has_variable_circulation_fan
    )

    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_meta", title="Tent", data={})
    coord = _as_coordinator(_FakeCoordinator(hass, entry))
    default_desc = KrautControlSwitchDescription(
        key="custom_toggle",
        option_key="custom_toggle",
        default_value=False,
    )
    assert default_desc.capability_fn(coord) is True
    assert default_desc.extra_attrs_fn is None

    # Non-boolean catalog settings are rejected loudly instead of coerced via bool().
    with pytest.raises(TypeError, match="boolean setting"):
        switch_mod._catalog_switch("day_temp_offset")
    with pytest.raises(TypeError, match="boolean setting"):
        switch_mod._catalog_switch("manual_target_mode")

    corrupt_spec = SimpleNamespace(
        option_key="corrupt_flag",
        value_type="bool",
        default="false",
    )
    monkeypatch.setattr(switch_mod, "get_setting_spec", lambda _key: corrupt_spec)
    with pytest.raises(TypeError, match="boolean setting"):
        switch_mod._catalog_switch("corrupt_flag")


def test_growbox_switch_capability_gates(hass: HomeAssistant) -> None:
    """Gate growbox switches cleanly on bindings, fan/light capabilities, and non-blank sensors."""
    quiet_desc = _desc_by_key("quiet_hours_enabled")
    breeze_desc = _desc_by_key("circulation_breeze_variation")
    tending_desc = _desc_by_key("auto_tending_enabled")
    dim_desc = _desc_by_key("inspection_dim_enabled")

    # Empty entry: no fans, no door sensor, no grow light -> all growbox switches gated off.
    empty_entry = MockConfigEntry(domain=DOMAIN, entry_id="e_empty", title="Empty", data={})
    empty_coord = _as_coordinator(_FakeCoordinator(hass, empty_entry))
    assert quiet_desc.capability_fn(empty_coord) is False
    assert breeze_desc.capability_fn(empty_coord) is False
    assert tending_desc.capability_fn(empty_coord) is False
    assert dim_desc.capability_fn(empty_coord) is False

    # Exhaust fan only enables quiet_hours_enabled; circulation fan only does too.
    exh_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_exh",
        title="Exhaust",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings({CONF_EXHAUST_FAN: "fan.exhaust"})
        },
    )
    assert quiet_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, exh_entry))) is True

    hass.states.async_set("fan.circ_var", "on", {"supported_features": 1})
    circ_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_circ",
        title="Circ",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_CIRCULATION_FANS: ["fan.circ_var"]}
            )
        },
    )
    circ_coord = _as_coordinator(_FakeCoordinator(hass, circ_entry))
    assert quiet_desc.capability_fn(circ_coord) is True
    assert breeze_desc.capability_fn(circ_coord) is True

    # Binary switch circulation fan does not enable breeze variation.
    binary_circ_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_circ_bin",
        title="BinCirc",
        data={
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_CIRCULATION_FANS: ["switch.circ_relay"]}
            )
        },
    )
    assert (
        breeze_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, binary_circ_entry)))
        is False
    )

    # Door sensor gate rejects blank strings and non-strings; accepts valid or padded entity IDs.
    for invalid_door in (None, "", "   ", 123, True, ["binary_sensor.door"]):
        bad_door_entry = MockConfigEntry(
            domain=DOMAIN,
            entry_id="e_bad_door",
            title="Door",
            data={},
            options={CONF_TENT_DOOR_SENSOR: invalid_door},
        )
        assert (
            tending_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, bad_door_entry)))
            is False
        )

    good_door_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_good_door",
        title="Door",
        data={},
        options={CONF_TENT_DOOR_SENSOR: "  binary_sensor.tent_door  "},
    )
    assert (
        tending_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, good_door_entry))) is True
    )

    # Dimmable light enabled for brightness light or offline light; disabled for on/off light.
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("light.relay_led", "on", {"supported_color_modes": ["onoff"]})
    for light_id, expected in (
        ("light.dim_led", True),
        ("light.offline_led", True),
        ("light.relay_led", False),
        ("switch.grow_relay", False),
    ):
        light_entry = MockConfigEntry(
            domain=DOMAIN,
            entry_id="e_light",
            title="Light",
            data={CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings({CONF_GROW_LIGHT: light_id})},
        )
        assert (
            dim_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, light_entry))) is expected
        )


@pytest.mark.parametrize(
    ("lung_data", "expected"),
    [
        ({}, False),
        ({CONF_ROOM_VENTILATION_ENTITY: ""}, False),
        ({CONF_ROOM_VENTILATION_ENTITY: "   "}, False),
        ({CONF_ROOM_DEHUMIDIFIER: None}, False),
        ({CONF_ROOM_HUMIDIFIER: 42}, False),
        ({CONF_ROOM_CLIMATE: True}, False),
        ({CONF_SHADING_COVERS: []}, False),
        ({CONF_SHADING_COVERS: ["", "   ", None, 99]}, False),
        ({CONF_SHADING_COVERS: "cover.bare_string"}, False),
        ({CONF_SHADING_COVERS: b"cover.bytes"}, False),
        ({CONF_SHADING_COVERS: {"cover.dict_key": True}}, False),
        ({CONF_ROOM_VENTILATION_ENTITY: "fan.room_hrv"}, True),
        ({CONF_ROOM_VENTILATION_ENTITY: "  fan.room_hrv  "}, True),
        ({CONF_ROOM_DEHUMIDIFIER: "humidifier.room_dehum"}, True),
        ({CONF_ROOM_HUMIDIFIER: "humidifier.room_hum"}, True),
        ({CONF_ROOM_CLIMATE: "climate.room_ac"}, True),
        ({CONF_SHADING_COVERS: ["  ", None, "cover.west_blind"]}, True),
        ({CONF_SHADING_COVERS: ("cover.east_blind",)}, True),
        ({CONF_SHADING_COVERS: {"cover.north_blind"}}, True),
        ({CONF_SHADING_COVERS: frozenset({"cover.south_blind"})}, True),
    ],
)
def test_lung_room_switch_capability_gates(
    hass: HomeAssistant,
    lung_data: Mapping[str, object],
    expected: bool,
) -> None:
    """Gate Lung-Room quiet-hours switch on at least one valid controllable room actuator."""
    room_desc = _desc_by_key("lung_room_quiet_hours_enabled")
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_lr_cap", title="Tent", data={})

    # No Lung-Room subentry attached -> False.
    no_sub_coord = _as_coordinator(_FakeCoordinator(hass, entry, lung_room_subentry=None))
    assert room_desc.capability_fn(no_sub_coord) is False

    lung_sub = _make_lung_subentry(data=lung_data)
    coord = _as_coordinator(_FakeCoordinator(hass, entry, lung_room_subentry=lung_sub))
    assert room_desc.capability_fn(coord) is expected


async def test_async_setup_entry_growbox_and_lung_room(hass: HomeAssistant) -> None:
    """Register only supported growbox and Lung-Room switch entities with proper subentry IDs."""
    # 1) Minimal entry with no actuators and no Lung Room -> single call with empty list.
    bare_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_bare",
        title="Bare Tent",
        data={CONF_NAME: "Bare Tent"},
    )
    bare_entry.add_to_hass(hass)
    bare_entry.runtime_data = SimpleNamespace(
        coordinator=_as_coordinator(_FakeCoordinator(hass, bare_entry))
    )
    added_bare: list[tuple[list[Entity], str | None]] = []

    def _collect_bare(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        added_bare.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, cast(KrautControlConfigEntry, bare_entry), _collect_bare)
    assert added_bare == [([], None)]

    # 2) Fully capable growbox + Lung Room with actuator -> all 4 growbox + 1 Lung-Room switch.
    hass.states.async_set("fan.circ_setup", "on", {"supported_features": 1})
    hass.states.async_set("light.led_setup", "on", {"supported_color_modes": ["brightness"]})
    lung_sub = _make_lung_subentry(
        subentry_id="sub_lr_setup",
        title="Cellar",
        data={CONF_ROOM_VENTILATION_ENTITY: "fan.cellar_vent"},
    )
    full_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_full",
        title="Full Tent",
        data={
            CONF_NAME: "Full Tent",
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {
                    CONF_EXHAUST_FAN: "fan.exhaust_setup",
                    CONF_CIRCULATION_FANS: ["fan.circ_setup"],
                    CONF_GROW_LIGHT: "light.led_setup",
                }
            ),
        },
        options={CONF_TENT_DOOR_SENSOR: "binary_sensor.door_setup"},
    )
    full_entry.add_to_hass(hass)
    full_entry.runtime_data = SimpleNamespace(
        coordinator=_as_coordinator(_FakeCoordinator(hass, full_entry, lung_room_subentry=lung_sub))
    )
    added_full: list[tuple[list[KrautControlConfigSwitch], str | None]] = []

    def _collect_full(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        added_full.append(
            (cast(list[KrautControlConfigSwitch], list(new_entities)), config_subentry_id)
        )

    await async_setup_entry(hass, cast(KrautControlConfigEntry, full_entry), _collect_full)
    assert len(added_full) == 2

    growbox_entities, growbox_sub_id = added_full[0]
    assert growbox_sub_id is None
    assert [e.entity_description.key for e in growbox_entities] == [
        "quiet_hours_enabled",
        "circulation_breeze_variation",
        "auto_tending_enabled",
        "inspection_dim_enabled",
    ]
    assert [e.unique_id for e in growbox_entities] == [
        "entry_full_quiet_hours_enabled",
        "entry_full_circulation_breeze_variation",
        "entry_full_auto_tending_enabled",
        "entry_full_inspection_dim_enabled",
    ]
    assert all(e.has_entity_name is True for e in growbox_entities)

    lung_entities, lung_sub_id = added_full[1]
    assert lung_sub_id == "sub_lr_setup"
    assert [e.entity_description.key for e in lung_entities] == ["lung_room_quiet_hours_enabled"]
    assert lung_entities[0].unique_id == "entry_full_sub_lr_setup_lung_room_quiet_hours_enabled"
    assert lung_entities[0].has_entity_name is True

    # 3) Lung Room attached with zero actuators -> subentry callback receives empty list.
    passive_sub = _make_lung_subentry(subentry_id="sub_lr_passive", title="Passive Room", data={})
    passive_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_passive",
        title="Passive Tent",
        data={CONF_NAME: "Passive Tent"},
    )
    passive_entry.add_to_hass(hass)
    passive_entry.runtime_data = SimpleNamespace(
        coordinator=_as_coordinator(
            _FakeCoordinator(hass, passive_entry, lung_room_subentry=passive_sub)
        )
    )
    added_passive: list[tuple[list[Entity], str | None]] = []

    def _collect_passive(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        added_passive.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, cast(KrautControlConfigEntry, passive_entry), _collect_passive)
    assert added_passive == [([], None), ([], "sub_lr_passive")]


@pytest.mark.parametrize(
    ("raw_value", "expected_default_false", "expected_default_true"),
    [
        (True, True, True),
        (False, False, False),
        (None, False, True),
        ("false", False, True),
        ("true", False, True),
        ("0", False, True),
        ("1", False, True),
        ("", False, True),
        (0, False, True),
        (1, False, True),
        ([], False, True),
        (["yes"], False, True),
        ({}, False, True),
    ],
)
def test_is_on_strict_boolean_coercion(
    hass: HomeAssistant,
    raw_value: object,
    expected_default_false: bool,
    expected_default_true: bool,
) -> None:
    """Coerce stored values strictly as bool, falling back to default on any non-bool value."""
    lung_sub = _make_lung_subentry(data={CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: raw_value})
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_bool",
        title="Bool Tent",
        data={CONF_NAME: "Bool Tent"},
        options={
            CONF_QUIET_HOURS_ENABLED: raw_value,
            OPT_INSPECTION_DIM_ENABLED: raw_value,
        },
    )
    entry.add_to_hass(hass)
    coord = _as_coordinator(_FakeCoordinator(hass, entry, lung_room_subentry=lung_sub))

    quiet_sw = KrautControlConfigSwitch(coord, _desc_by_key("quiet_hours_enabled"))
    dim_sw = KrautControlConfigSwitch(coord, _desc_by_key("inspection_dim_enabled"))
    lung_sw = KrautControlConfigSwitch(
        coord,
        _desc_by_key("lung_room_quiet_hours_enabled"),
        subentry=lung_sub,
    )

    assert quiet_sw.is_on is expected_default_false
    assert dim_sw.is_on is expected_default_true
    assert lung_sw.is_on is expected_default_false


@pytest.mark.parametrize(
    ("enabled", "start", "end", "now_local", "expected_active"),
    [
        # Overnight wrap [22:00, 07:00)
        (True, time(22, 0), time(7, 0), time(21, 59, 59), False),
        (True, time(22, 0), time(7, 0), time(22, 0, 0), True),
        (True, time(22, 0), time(7, 0), time(0, 0, 0), True),
        (True, time(22, 0), time(7, 0), time(6, 59, 59), True),
        (True, time(22, 0), time(7, 0), time(7, 0, 0), False),
        (False, time(22, 0), time(7, 0), time(23, 30, 0), False),
        # Same-day window [13:00, 15:30)
        (True, time(13, 0), time(15, 30), time(12, 59, 59), False),
        (True, time(13, 0), time(15, 30), time(13, 0, 0), True),
        (True, time(13, 0), time(15, 30), time(15, 29, 59), True),
        (True, time(13, 0), time(15, 30), time(15, 30, 0), False),
        # Equal start == end denotes an always-active 24h window when enabled.
        (True, time(22, 0), time(22, 0), time(12, 0, 0), True),
        (False, time(22, 0), time(22, 0), time(12, 0, 0), False),
    ],
)
def test_quiet_hours_attributes_window_boundaries(
    hass: HomeAssistant,
    enabled: bool,
    start: time,
    end: time,
    now_local: time,
    expected_active: bool,
) -> None:
    """Verify quiet-hours attributes across overnight, same-day, 24h, and disabled windows."""
    cfg = ControllerConfig(quiet_hours_start=start, quiet_hours_end=end)
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_qh_bounds",
        title="QH Tent",
        data={CONF_NAME: "QH Tent"},
        options={CONF_QUIET_HOURS_ENABLED: enabled},
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(
        hass,
        entry,
        data=_make_snapshot_data(config=cfg, local_time=now_local),
        config=cfg,
    )
    sw = KrautControlConfigSwitch(_as_coordinator(fake_coord), _desc_by_key("quiet_hours_enabled"))

    attrs = sw.extra_state_attributes
    assert attrs == {
        "quiet_hours_start": start.strftime("%H:%M"),
        "quiet_hours_end": end.strftime("%H:%M"),
        "quiet_hours_active_now": expected_active,
    }
    # Reuses snapshot config/time without rebuilding ControllerConfig.
    fake_coord.build_controller_config.assert_not_called()


async def test_extra_state_attributes_non_quiet_fallback_timezone_and_stale_lung_room(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Cover non-quiet None attrs, UTC->local fallback, and stale Lung-Room isolation."""
    cfg = ControllerConfig(
        quiet_hours_start=time(22, 0),
        quiet_hours_end=time(7, 0),
        lung_room_quiet_hours_start=time(21, 30),
        lung_room_quiet_hours_end=time(6, 15),
    )
    lung_sub = _make_lung_subentry(
        subentry_id="sub_lr_attrs",
        data={CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True},
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_attrs",
        title="Attrs Tent",
        data={CONF_NAME: "Attrs Tent"},
        options={CONF_QUIET_HOURS_ENABLED: "false"},
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(
        hass,
        entry,
        lung_room_subentry=lung_sub,
        data=_make_snapshot_data(config=cfg, local_time=time(21, 45)),
        config=cfg,
    )
    coord = _as_coordinator(fake_coord)

    # Non-quiet switches expose no extra attributes.
    for key in ("circulation_breeze_variation", "auto_tending_enabled", "inspection_dim_enabled"):
        assert KrautControlConfigSwitch(coord, _desc_by_key(key)).extra_state_attributes is None

    # Corrupt string "false" on default=False tent switch keeps quiet_hours_active_now False.
    tent_sw = KrautControlConfigSwitch(coord, _desc_by_key("quiet_hours_enabled"))
    assert tent_sw.extra_state_attributes == {
        "quiet_hours_start": "22:00",
        "quiet_hours_end": "07:00",
        "quiet_hours_active_now": False,
    }

    # Lung-Room switch reads lung_room_quiet_hours_* bounds distinct from tent schedule.
    lung_sw = KrautControlConfigSwitch(
        coord,
        _desc_by_key("lung_room_quiet_hours_enabled"),
        subentry=lung_sub,
    )
    assert lung_sw.extra_state_attributes == {
        "quiet_hours_start": "21:30",
        "quiet_hours_end": "06:15",
        "quiet_hours_active_now": True,
    }
    fake_coord.build_controller_config.assert_not_called()

    # When coordinator.data is None, fall back to build_controller_config() + HA local time.
    # 20:30 UTC == 22:30 Europe/Berlin (CEST, UTC+2), inside [22:00, 07:00) even though
    # 20:30 UTC itself is outside.
    await hass.config.async_set_time_zone("Europe/Berlin")
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime(2026, 7, 15, 20, 30, tzinfo=UTC))

    entry_enabled = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_attrs_on",
        title="Attrs On",
        data={CONF_NAME: "Attrs On"},
        options={CONF_QUIET_HOURS_ENABLED: True},
    )
    entry_enabled.add_to_hass(hass)
    fallback_coord = _FakeCoordinator(hass, entry_enabled, data=None, config=cfg)
    fallback_sw = KrautControlConfigSwitch(
        _as_coordinator(fallback_coord),
        _desc_by_key("quiet_hours_enabled"),
    )
    assert fallback_sw.extra_state_attributes == {
        "quiet_hours_start": "22:00",
        "quiet_hours_end": "07:00",
        "quiet_hours_active_now": True,
    }
    fallback_coord.build_controller_config.assert_called_once()

    # Removing or replacing the Lung-Room subentry isolates the stale switch: attributes -> None.
    fake_coord.lung_room_subentry = None
    assert lung_sw.available is False
    assert lung_sw.is_on is False
    assert lung_sw.extra_state_attributes is None

    fake_coord.lung_room_subentry = _make_lung_subentry(
        subentry_id="sub_lr_replacement",
        data={CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True},
    )
    assert lung_sw.available is False
    assert lung_sw.is_on is False
    assert lung_sw.extra_state_attributes is None


async def test_turn_on_off_toggle_and_availability(hass: HomeAssistant) -> None:
    """Verify turn_on/turn_off/toggle persistence, extra kwargs tolerance, and availability."""
    lung_sub = _make_lung_subentry(
        subentry_id="sub_lr_ops",
        data={CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: False},
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_ops",
        title="Ops Tent",
        data={CONF_NAME: "Ops Tent"},
        options={
            CONF_QUIET_HOURS_ENABLED: "false",
            OPT_INSPECTION_DIM_ENABLED: True,
        },
    )
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry, lung_room_subentry=lung_sub)
    coord = _as_coordinator(fake_coord)

    quiet_sw = KrautControlConfigSwitch(coord, _desc_by_key("quiet_hours_enabled"))
    dim_sw = KrautControlConfigSwitch(coord, _desc_by_key("inspection_dim_enabled"))
    lung_sw = KrautControlConfigSwitch(
        coord,
        _desc_by_key("lung_room_quiet_hours_enabled"),
        subentry=lung_sub,
    )

    assert quiet_sw.available is True
    assert lung_sw.available is True
    fake_coord.last_update_success = False
    assert quiet_sw.available is False
    assert lung_sw.available is False
    fake_coord.last_update_success = True

    # Growbox turn_on / turn_off tolerate arbitrary ToggleEntity kwargs and persist booleans.
    await quiet_sw.async_turn_on(ignored_kwarg=1)
    await quiet_sw.async_turn_off(ignored_kwarg=2)
    assert fake_coord.async_update_option_value.await_args_list == [
        ((CONF_QUIET_HOURS_ENABLED, True), {}),
        ((CONF_QUIET_HOURS_ENABLED, False), {}),
    ]

    # async_toggle honors strict-bool is_on: corrupt "false" -> is_on=False -> writes True;
    # dim_sw is True -> writes False.
    fake_coord.async_update_option_value.reset_mock()
    await quiet_sw.async_toggle()
    await dim_sw.async_toggle()
    assert fake_coord.async_update_option_value.await_args_list == [
        ((CONF_QUIET_HOURS_ENABLED, True), {}),
        ((OPT_INSPECTION_DIM_ENABLED, False), {}),
    ]

    # Lung-Room switch delegates writes to async_update_lung_room_setting while subentry matches.
    await lung_sw.async_turn_on()
    await lung_sw.async_turn_off()
    assert fake_coord.async_update_lung_room_setting.await_args_list == [
        ((CONF_LUNG_ROOM_QUIET_HOURS_ENABLED, True), {}),
        ((CONF_LUNG_ROOM_QUIET_HOURS_ENABLED, False), {}),
    ]

    # Stale Lung-Room switch after removal skips writes cleanly without mutating coordinator.
    fake_coord.async_update_lung_room_setting.reset_mock()
    fake_coord.lung_room_subentry = None
    await lung_sw.async_turn_on()
    await lung_sw.async_turn_off()
    fake_coord.async_update_lung_room_setting.assert_not_awaited()
