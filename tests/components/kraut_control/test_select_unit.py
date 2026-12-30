"""Dedicated unit tests for KrautControl select entities in ``select.py``."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from enum import Enum
from types import SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock

import pytest
from homeassistant.components.select import DOMAIN as SELECT_DOMAIN
from homeassistant.components.select import SelectEntity
from homeassistant.const import CONF_NAME, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity import Entity
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import select as select_mod
from custom_components.kraut_control.advisors.capabilities import has_dimmable_grow_light
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    CONF_PPFD_SENSOR,
    DOMAIN,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_TARGET_MODE,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine import (
    ActuatorRole,
    GrowthPhase,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.select import (
    PARALLEL_UPDATES,
    SELECT_DESCRIPTIONS,
    KrautControlConfigSelect,
    KrautControlGrowthPhaseSelect,
    KrautControlOperatingModeSelect,
    KrautControlSelectDescription,
    async_setup_entry,
)


class _LegacyStrEnum(str, Enum):  # noqa: UP042
    """Legacy ``(str, Enum)`` subclass whose ``str()`` differs from its underlying value."""

    MANUAL = "manual"
    EARLY_FLOWER = "early_flower"
    TEMP_RH = "temp_rh"
    PHASE_PRESET = "phase_preset"


class _SpoofedStringObject:
    """Non-string object attempting to spoof a valid option via ``__str__`` and ``__eq__``."""

    __hash__ = None  # type: ignore[assignment]

    def __init__(self, text: str) -> None:
        self._text = text

    def __str__(self) -> str:
        return self._text

    def __eq__(self, other: object) -> bool:
        return other == self._text


class _BrokenStrObject:
    """Non-string object whose ``__str__`` raises if accidentally coerced."""

    def __str__(self) -> str:
        msg = "__str__ must not be called for non-string stored values"
        raise AssertionError(msg)


class _FakeCoordinator:
    """Minimal typed stand-in for ``KrautControlCoordinator`` used by select entity tests."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: MockConfigEntry,
        *,
        display_name: str = "Test Tent",
        stored_state: StoredGrowboxState | None = None,
        custom_recipes: tuple[str, ...] = (),
        last_update_success: bool = True,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.lung_room_subentry = None
        self.last_update_success = last_update_success
        self.stored_state = stored_state or StoredGrowboxState()
        self._display_name = display_name
        self.custom_recipes: set[str] = set(custom_recipes)
        self.async_set_operating_mode = AsyncMock()
        self.async_select_phase_option = AsyncMock()
        self.async_update_option_value = AsyncMock()

    def growbox_display_name(self) -> str:
        """Return configured growbox display name."""
        return self._display_name

    def available_phase_options(self) -> list[str]:
        """Return built-in phases followed by sorted custom recipe tokens."""
        built_in = [phase.value for phase in GrowthPhase]
        custom = [f"recipe:{recipe_id}" for recipe_id in sorted(self.custom_recipes)]
        return [*built_in, *custom]

    def active_phase_option(self) -> str:
        """Return active custom recipe token when present, else active built-in phase."""
        recipe_id = self.stored_state.custom_recipe_subentry_id
        if recipe_id is not None and recipe_id in self.custom_recipes:
            return f"recipe:{recipe_id}"
        return self.stored_state.active_phase.value


def _as_coordinator(fake: _FakeCoordinator) -> KrautControlCoordinator:
    """Cast the lightweight test double to ``KrautControlCoordinator`` for strict typing."""
    return cast(KrautControlCoordinator, fake)


def _make_entry(
    *,
    entry_id: str = "entry_select_1",
    name: str = "Test Tent",
    grow_light: str | None = "light.tent_led",
    options: Mapping[str, object] | None = None,
) -> MockConfigEntry:
    """Create a ``MockConfigEntry`` with optional grow-light binding and options."""
    data: dict[str, object] = {CONF_NAME: name}
    if grow_light is not None:
        data[CONF_DEVICE_BINDINGS] = [
            {"role": ActuatorRole.GROW_LIGHT.value, "control": grow_light}
        ]
    return MockConfigEntry(
        domain=DOMAIN,
        entry_id=entry_id,
        title=name,
        data=data,
        options=dict(options) if options is not None else {},
    )


def _description_by_key(key: str) -> KrautControlSelectDescription:
    """Return the catalog select description matching ``key``."""
    return next(desc for desc in SELECT_DESCRIPTIONS if desc.key == key)


def test_module_exports_constants_and_catalog_descriptions(hass: HomeAssistant) -> None:
    """Verify public exports, catalog metadata, and direct ``has_dimmable_grow_light`` identity."""
    assert select_mod.__all__ == [
        "PARALLEL_UPDATES",
        "SELECT_DESCRIPTIONS",
        "KrautControlConfigSelect",
        "KrautControlGrowthPhaseSelect",
        "KrautControlOperatingModeSelect",
        "KrautControlSelectDescription",
        "async_setup_entry",
    ]
    assert PARALLEL_UPDATES == 0
    assert [desc.key for desc in SELECT_DESCRIPTIONS] == [
        "manual_target_mode",
        "light_intensity_mode",
    ]

    manual_desc = _description_by_key("manual_target_mode")
    assert manual_desc.translation_key == "manual_target_mode"
    assert manual_desc.option_key == OPT_MANUAL_TARGET_MODE
    assert manual_desc.default_value == ManualTargetMode.TEMP_VPD.value
    assert manual_desc.options == [mode.value for mode in ManualTargetMode]
    assert manual_desc.entity_category is EntityCategory.CONFIG
    assert manual_desc.error_translation_key == "invalid_manual_target_mode"
    assert manual_desc.options_fn is None
    assert manual_desc.capability_fn is not has_dimmable_grow_light

    light_desc = _description_by_key("light_intensity_mode")
    assert light_desc.translation_key == "light_intensity_mode"
    assert light_desc.option_key == OPT_LIGHT_INTENSITY_MODE
    assert light_desc.default_value == LightIntensityMode.MANUAL_PERCENT.value
    assert light_desc.options == [mode.value for mode in LightIntensityMode]
    assert light_desc.entity_category is EntityCategory.CONFIG
    assert light_desc.error_translation_key == "invalid_light_intensity_mode"
    assert light_desc.options_fn is not None
    # entity_cleanup.py inspects capability_fn by object identity to prune non-dimmable entities.
    assert light_desc.capability_fn is has_dimmable_grow_light

    coord = _as_coordinator(_FakeCoordinator(hass, _make_entry(grow_light=None)))
    assert manual_desc.capability_fn(coord) is True
    default_desc = KrautControlSelectDescription(
        key="custom_select",
        option_key="custom_option",
        default_value="a",
        error_translation_key="invalid_manual_target_mode",
    )
    assert default_desc.capability_fn(coord) is True


async def test_async_setup_entry_gates_light_intensity_mode_by_dimmability(
    hass: HomeAssistant,
) -> None:
    """Create light_intensity_mode only when the grow light is dimmable or cold-boot unknown."""
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("light.onoff_led", "on", {"supported_color_modes": ["onoff"]})

    async def _collect(entry: MockConfigEntry) -> list[SelectEntity]:
        fake = _FakeCoordinator(hass, entry)
        entry.runtime_data = SimpleNamespace(coordinator=_as_coordinator(fake))
        added: list[Entity] = []

        def _add_entities(
            new_entities: Iterable[Entity],
            update_before_add: bool = False,
            *,
            config_subentry_id: str | None = None,
        ) -> None:
            del update_before_add, config_subentry_id
            added.extend(new_entities)

        await async_setup_entry(
            hass,
            cast(KrautControlConfigEntry, entry),
            _add_entities,
        )
        return [entity for entity in added if isinstance(entity, SelectEntity)]

    dimmable_entities = await _collect(_make_entry(entry_id="e_dim", grow_light="light.dim_led"))
    assert [entity.unique_id for entity in dimmable_entities] == [
        "e_dim_operating_mode",
        "e_dim_growth_phase",
        "e_dim_manual_target_mode",
        "e_dim_light_intensity_mode",
    ]
    assert [entity.translation_key for entity in dimmable_entities] == [
        "operating_mode",
        "growth_phase",
        "manual_target_mode",
        "light_intensity_mode",
    ]
    assert all(entity.has_entity_name is True for entity in dimmable_entities)
    assert [entity.entity_category for entity in dimmable_entities] == [
        None,
        None,
        EntityCategory.CONFIG,
        EntityCategory.CONFIG,
    ]

    # Cold-boot light with no live state and no registry metadata is treated as potentially dimmable.
    cold_boot_entities = await _collect(_make_entry(entry_id="e_boot", grow_light="light.offline"))
    assert [entity.unique_id for entity in cold_boot_entities] == [
        "e_boot_operating_mode",
        "e_boot_growth_phase",
        "e_boot_manual_target_mode",
        "e_boot_light_intensity_mode",
    ]

    for entry_id, light_id in (
        ("e_onoff", "light.onoff_led"),
        ("e_switch", "switch.grow_plug"),
        ("e_none", None),
    ):
        non_dimmable_entities = await _collect(_make_entry(entry_id=entry_id, grow_light=light_id))
        assert [entity.unique_id for entity in non_dimmable_entities] == [
            f"{entry_id}_operating_mode",
            f"{entry_id}_growth_phase",
            f"{entry_id}_manual_target_mode",
        ]


async def test_operating_mode_select_reads_writes_and_validates(hass: HomeAssistant) -> None:
    """Verify operating-mode options, state tracking, enum handling, and validation errors."""
    state = StoredGrowboxState(operating_mode=OperatingMode.AUTOPILOT)
    fake = _FakeCoordinator(hass, _make_entry(), display_name="Alpha Tent", stored_state=state)
    entity = KrautControlOperatingModeSelect(_as_coordinator(fake))

    assert entity.unique_id == "entry_select_1_operating_mode"
    assert entity.translation_key == "operating_mode"
    assert entity.has_entity_name is True
    assert entity.entity_category is None
    assert entity.options == ["autopilot", "manual", "advisor", "standby"]
    assert entity.available is True

    for mode in OperatingMode:
        state.operating_mode = mode
        assert entity.current_option == mode.value

    fake.last_update_success = False
    assert entity.available is False

    await entity.async_select_option("manual")
    fake.async_set_operating_mode.assert_awaited_once_with(OperatingMode.MANUAL)
    fake.async_set_operating_mode.reset_mock()

    await entity.async_select_option(OperatingMode.ADVISOR)
    fake.async_set_operating_mode.assert_awaited_once_with(OperatingMode.ADVISOR)
    fake.async_set_operating_mode.reset_mock()

    # Legacy (str, Enum) subclasses resolve via str.__str__ to their raw string value.
    await entity.async_select_option(_LegacyStrEnum.MANUAL)
    fake.async_set_operating_mode.assert_awaited_once_with(OperatingMode.MANUAL)
    fake.async_set_operating_mode.reset_mock()

    invalid_inputs: tuple[object, ...] = (
        "bogus_mode",
        "AUTOPILOT",
        " manual ",
        "",
        None,
        42,
        ["autopilot"],
        _SpoofedStringObject("autopilot"),
    )
    for bad_option in invalid_inputs:
        with pytest.raises(ServiceValidationError) as err_info:
            await entity.async_select_option(cast(str, bad_option))
        assert err_info.value.translation_domain == DOMAIN
        assert err_info.value.translation_key == "invalid_operating_mode"
        assert err_info.value.translation_placeholders == {
            "growbox": "Alpha Tent",
            "option": str(bad_option),
        }
    fake.async_set_operating_mode.assert_not_awaited()


async def test_growth_phase_select_supports_custom_recipes_and_validation(
    hass: HomeAssistant,
) -> None:
    """Verify growth-phase dynamic options, custom recipe selection, and validation errors."""
    state = StoredGrowboxState(active_phase=GrowthPhase.EARLY_VEG)
    fake = _FakeCoordinator(
        hass,
        _make_entry(),
        display_name="Beta Tent",
        stored_state=state,
        custom_recipes=("sub_b", "sub_a"),
    )
    entity = KrautControlGrowthPhaseSelect(_as_coordinator(fake))

    assert entity.unique_id == "entry_select_1_growth_phase"
    assert entity.translation_key == "growth_phase"
    assert entity.has_entity_name is True
    assert entity.entity_category is None
    assert entity.available is True
    assert entity.options == [
        *(phase.value for phase in GrowthPhase),
        "recipe:sub_a",
        "recipe:sub_b",
    ]
    assert entity.current_option == "early_veg"

    # Active custom recipe surfaces its token and falls back cleanly if removed.
    state.custom_recipe_subentry_id = "sub_a"
    assert entity.current_option == "recipe:sub_a"
    fake.custom_recipes.remove("sub_a")
    assert entity.options == [*(phase.value for phase in GrowthPhase), "recipe:sub_b"]
    assert entity.current_option == "early_veg"

    # Built-in string, StrEnum, legacy (str, Enum), and custom recipe tokens forward plain str.
    for chosen, expected in (
        ("late_flower", "late_flower"),
        (GrowthPhase.DRYING, "drying"),
        (_LegacyStrEnum.EARLY_FLOWER, "early_flower"),
        ("recipe:sub_b", "recipe:sub_b"),
    ):
        await entity.async_select_option(chosen)
        assert fake.async_select_phase_option.await_args is not None
        forwarded = fake.async_select_phase_option.await_args.args[0]
        assert forwarded == expected
        assert type(forwarded) is str
        fake.async_select_phase_option.reset_mock()

    # Without entity_id assigned yet, validation error falls back to growbox display name.
    for bad_option in (
        "unknown_phase",
        "recipe:sub_a",
        " late_veg ",
        None,
        7,
        _SpoofedStringObject("drying"),
    ):
        with pytest.raises(ServiceValidationError) as err_info:
            await entity.async_select_option(cast(str, bad_option))
        assert err_info.value.translation_domain == SELECT_DOMAIN
        assert err_info.value.translation_key == "not_valid_option"
        assert err_info.value.translation_placeholders == {
            "entity_id": "Beta Tent",
            "option": str(bad_option),
            "options": ", ".join(entity.options),
        }
    fake.async_select_phase_option.assert_not_awaited()

    # When entity_id is set, validation error uses entity_id; TOCTOU ValueError maps cleanly.
    entity.entity_id = "select.beta_tent_growth_phase"

    def _drop_recipe_and_fail(_option: str) -> None:
        fake.custom_recipes.discard("sub_b")
        msg = "Unknown custom phase recipe 'recipe:sub_b'"
        raise ValueError(msg)

    fake.async_select_phase_option.side_effect = _drop_recipe_and_fail
    with pytest.raises(ServiceValidationError) as race_err:
        await entity.async_select_option("recipe:sub_b")
    assert isinstance(race_err.value.__cause__, ValueError)
    assert race_err.value.translation_domain == SELECT_DOMAIN
    assert race_err.value.translation_key == "not_valid_option"
    assert race_err.value.translation_placeholders == {
        "entity_id": "select.beta_tent_growth_phase",
        "option": "recipe:sub_b",
        "options": ", ".join(phase.value for phase in GrowthPhase),
    }


async def test_config_select_manual_target_mode_fallbacks_and_writes(
    hass: HomeAssistant,
) -> None:
    """Verify static catalog select reading, invalid/non-string fallback, and strict writes."""
    desc = _description_by_key("manual_target_mode")
    entry = _make_entry(options={})
    entry.add_to_hass(hass)
    fake = _FakeCoordinator(hass, entry, display_name="Gamma Tent")
    entity = KrautControlConfigSelect(_as_coordinator(fake), desc)

    assert entity.unique_id == "entry_select_1_manual_target_mode"
    assert entity.translation_key == "manual_target_mode"
    assert entity.entity_category is EntityCategory.CONFIG
    assert entity.available is True

    # Returned options list is a defensive copy that never mutates the description.
    opts_copy = entity.options
    assert opts_copy == ["temp_vpd", "temp_rh", "vpd_only", "rh_only", "temp_only"]
    opts_copy.append("mutated")
    assert entity.options == ["temp_vpd", "temp_rh", "vpd_only", "rh_only", "temp_only"]

    # Missing, valid string, StrEnum, and legacy (str, Enum) stored values resolve to plain str.
    assert entity.current_option == "temp_vpd"
    for stored, expected in (
        ("vpd_only", "vpd_only"),
        (ManualTargetMode.RH_ONLY, "rh_only"),
        (_LegacyStrEnum.TEMP_RH, "temp_rh"),
    ):
        hass.config_entries.async_update_entry(entry, options={OPT_MANUAL_TARGET_MODE: stored})
        current = entity.current_option
        assert current == expected
        assert type(current) is str

    # Stale, padded, and non-string stored values fall back cleanly without coercing arbitrary objs.
    for bad_stored in (
        None,
        "bogus_axis",
        " temp_rh ",
        "",
        123,
        True,
        ["temp_rh"],
        {"mode": "temp_rh"},
        _SpoofedStringObject("temp_rh"),
        _BrokenStrObject(),
    ):
        hass.config_entries.async_update_entry(entry, options={OPT_MANUAL_TARGET_MODE: bad_stored})
        assert entity.current_option == "temp_vpd"
    # Restore JSON-serializable options so HA's config-entry storage finalizer shuts down cleanly.
    hass.config_entries.async_update_entry(entry, options={})

    # Valid writes persist plain str values (even when passed a StrEnum or legacy str Enum).
    for selected, expected in (
        ("temp_only", "temp_only"),
        (ManualTargetMode.TEMP_RH, "temp_rh"),
        (_LegacyStrEnum.TEMP_RH, "temp_rh"),
    ):
        await entity.async_select_option(selected)
        assert fake.async_update_option_value.await_args is not None
        opt_key, opt_val = fake.async_update_option_value.await_args.args
        assert opt_key == OPT_MANUAL_TARGET_MODE
        assert opt_val == expected
        assert type(opt_val) is str
        fake.async_update_option_value.reset_mock()

    # Invalid strings and spoofed/non-string inputs raise translated ServiceValidationError.
    for bad_option in ("bogus", " temp_rh ", None, 99, _SpoofedStringObject("temp_rh")):
        with pytest.raises(ServiceValidationError) as err_info:
            await entity.async_select_option(cast(str, bad_option))
        assert err_info.value.translation_domain == DOMAIN
        assert err_info.value.translation_key == "invalid_manual_target_mode"
        assert err_info.value.translation_placeholders == {
            "growbox": "Gamma Tent",
            "option": str(bad_option),
        }
    fake.async_update_option_value.assert_not_awaited()

    fake.last_update_success = False
    assert entity.available is False


async def test_config_select_light_intensity_mode_ppfd_gating(hass: HomeAssistant) -> None:
    """Unlock ppfd_target only when CONF_PPFD_SENSOR is a non-blank string and guard fallbacks."""
    desc = _description_by_key("light_intensity_mode")
    entry = _make_entry(options={})
    entry.add_to_hass(hass)
    fake = _FakeCoordinator(hass, entry, display_name="Delta Tent")
    entity = KrautControlConfigSelect(_as_coordinator(fake), desc)

    # Absent, blank, whitespace-only, or non-string PPFD sensor values never unlock ppfd_target.
    for missing_sensor in (None, "", "   ", False, True, 123, ["sensor.ppfd"]):
        hass.config_entries.async_update_entry(
            entry,
            options={
                CONF_PPFD_SENSOR: missing_sensor,
                OPT_LIGHT_INTENSITY_MODE: LightIntensityMode.PPFD_TARGET.value,
            },
        )
        assert entity.options == ["manual_percent", "phase_preset"]
        assert entity.current_option == "manual_percent"
        with pytest.raises(ServiceValidationError) as err_info:
            await entity.async_select_option("ppfd_target")
        assert err_info.value.translation_domain == DOMAIN
        assert err_info.value.translation_key == "invalid_light_intensity_mode"
        assert err_info.value.translation_placeholders == {
            "growbox": "Delta Tent",
            "option": "ppfd_target",
        }
    fake.async_update_option_value.assert_not_awaited()

    # Valid (including whitespace-trimmed) PPFD sensor unlocks ppfd_target and accepts writes.
    for sensor_id in ("sensor.canopy_ppfd", "  sensor.canopy_ppfd  "):
        hass.config_entries.async_update_entry(
            entry,
            options={
                CONF_PPFD_SENSOR: sensor_id,
                OPT_LIGHT_INTENSITY_MODE: LightIntensityMode.PPFD_TARGET.value,
            },
        )
        assert entity.options == ["manual_percent", "phase_preset", "ppfd_target"]
        assert entity.current_option == "ppfd_target"

    await entity.async_select_option("ppfd_target")
    fake.async_update_option_value.assert_awaited_once_with(
        OPT_LIGHT_INTENSITY_MODE,
        "ppfd_target",
    )
    fake.async_update_option_value.reset_mock()

    # Selecting phase_preset works regardless of PPFD sensor presence.
    hass.config_entries.async_update_entry(entry, options={})
    await entity.async_select_option(_LegacyStrEnum.PHASE_PRESET)
    fake.async_update_option_value.assert_awaited_once_with(
        OPT_LIGHT_INTENSITY_MODE,
        "phase_preset",
    )


async def test_config_select_empty_and_custom_dynamic_options_edge_cases(
    hass: HomeAssistant,
) -> None:
    """Handle None static options, defensive dynamic copies, and defaults absent from options."""
    entry = _make_entry(options={"custom_opt": "stale"})
    entry.add_to_hass(hass)
    fake = _FakeCoordinator(hass, entry, display_name="Edge Tent")
    coord = _as_coordinator(fake)

    empty_desc = KrautControlSelectDescription(
        key="empty_select",
        option_key="custom_opt",
        default_value="missing_default",
        options=None,
        error_translation_key="invalid_manual_target_mode",
    )
    empty_entity = KrautControlConfigSelect(coord, empty_desc)
    assert empty_entity.options == []
    assert empty_entity.current_option is None
    with pytest.raises(ServiceValidationError) as empty_err:
        await empty_entity.async_select_option("missing_default")
    assert empty_err.value.translation_key == "invalid_manual_target_mode"

    backing_options = ["opt_a", "opt_b"]
    dynamic_desc = KrautControlSelectDescription(
        key="dynamic_select",
        option_key="custom_opt",
        default_value="unavailable_default",
        options_fn=lambda _c: backing_options,
        error_translation_key="invalid_manual_target_mode",
    )
    dynamic_entity = KrautControlConfigSelect(coord, dynamic_desc)

    # Returned options list does not expose the backing list for external mutation.
    returned = dynamic_entity.options
    returned.append("opt_c")
    assert backing_options == ["opt_a", "opt_b"]

    # Stored stale value with default excluded from options returns None cleanly.
    assert dynamic_entity.current_option is None
    hass.config_entries.async_update_entry(entry, options={"custom_opt": "opt_b"})
    assert dynamic_entity.current_option == "opt_b"


def test_growth_phase_select_filters_mother_options_and_keeps_current(
    hass: HomeAssistant,
) -> None:
    """Mother-mode growth phase select exposes only vegetative phases/recipes plus current state."""
    from types import SimpleNamespace

    from custom_components.kraut_control.const import CONF_BASE_PHASE
    from custom_components.kraut_control.engine import MOTHER_ALLOWED_PHASES, RunType
    from custom_components.kraut_control.persistence import RunMetadata

    entry = _make_entry(name="Mother Select Tent")
    entry.add_to_hass(hass)
    stored = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        current_run_metadata=RunMetadata(run_type=RunType.MOTHER.value),
    )
    fake = _FakeCoordinator(
        hass,
        entry,
        stored_state=stored,
        custom_recipes=("veg_rec", "flower_rec"),
    )
    fake.custom_recipe_subentries = {  # type: ignore[attr-defined]
        "veg_rec": SimpleNamespace(data={CONF_BASE_PHASE: GrowthPhase.LATE_VEG.value}),
        "flower_rec": SimpleNamespace(data={CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value}),
    }
    entity = KrautControlGrowthPhaseSelect(_as_coordinator(fake))

    opts = entity.options
    assert set(opts) == {p.value for p in MOTHER_ALLOWED_PHASES} | {"recipe:veg_rec"}
    assert GrowthPhase.EARLY_FLOWER.value not in opts
    assert "recipe:flower_rec" not in opts

    # If state somehow holds a non-vegetative current option, keep it in options so HA stays valid.
    stored.active_phase = GrowthPhase.EARLY_FLOWER
    assert GrowthPhase.EARLY_FLOWER.value in entity.options
