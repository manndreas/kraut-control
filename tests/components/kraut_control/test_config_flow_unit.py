"""Unit tests for ``KrautControlConfigFlow`` validation, uniqueness, and reconfigure sync."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant import config_entries
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import AbortFlow, FlowResultType
from homeassistant.exceptions import HomeAssistantError

from custom_components.kraut_control import config_flow as cf
from custom_components.kraut_control.binding_uniqueness import ActuatorSlot
from custom_components.kraut_control.coercion import safe_bool
from custom_components.kraut_control.config_flow import (
    KrautControlConfigFlow,
    _clamp_phase_day,
    _clean_entity_list,
    _normalize_lights_on_time,
    _preserved_aux_slots,
)
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONF_ZONE_NAME,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.models import (
    ActuatorRole,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.flows import (
    CuringContainerSubentryFlow,
    DeviceBindingSubentryFlow,
    IrrigationZoneSubentryFlow,
    KrautControlOptionsFlow,
    LungRoomSubentryFlow,
    PhaseRecipeSubentryFlow,
)
from custom_components.kraut_control.models import KrautControlRuntimeData, get_loaded_runtime_data
from custom_components.kraut_control.persistence import KrautControlStore, StoredGrowboxState

from ._helpers import make_growbox_entry


def _make_direct_flow(
    hass: HomeAssistant,
    *,
    source: str = config_entries.SOURCE_USER,
    entry_id: str | None = None,
) -> KrautControlConfigFlow:
    """Instantiate ``KrautControlConfigFlow`` directly for schema-bypass unit testing."""
    flow = KrautControlConfigFlow()
    flow.hass = hass
    flow.handler = DOMAIN
    flow.flow_id = "unit-flow"
    ctx: dict[str, Any] = {"source": source}
    if entry_id is not None:
        ctx["entry_id"] = entry_id
    flow.context = ctx  # type: ignore[assignment]
    return flow


def _make_runtime_data(
    hass: HomeAssistant,
    entry_id: str,
    *,
    is_unloading: bool = False,
) -> tuple[KrautControlRuntimeData, Any]:
    """Build a typed ``KrautControlRuntimeData`` with a stub coordinator."""
    coord = SimpleNamespace(
        is_unloading=is_unloading,
        async_refresh=AsyncMock(),
    )
    runtime = KrautControlRuntimeData(
        store=KrautControlStore(hass, entry_id),
        state=StoredGrowboxState(),
        startup_grace=SimpleNamespace(),  # type: ignore[arg-type]
        override_tracker=SimpleNamespace(),  # type: ignore[arg-type]
        adapters={},
        coordinator=coord,  # type: ignore[arg-type]
    )
    return runtime, coord


def _make_sibling_with_pump(
    hass: HomeAssistant,
    *,
    name: str = "Sibling Tent",
    pump_entity: str = "switch.sibling_pump",
    grow_light: str | None = "light.sibling_led",
) -> Any:
    """Register a sibling growbox entry owning an irrigation pump subentry."""
    sibling = make_growbox_entry(
        name=name,
        unique_id=name.lower().replace(" ", "_"),
        grow_light=grow_light,
        subentries_data=[
            {
                "subentry_id": "sub_sib_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Sibling Bed",
                "unique_id": "irrigation_zone:sibling_bed",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Sibling Bed",
                        CONF_IRRIGATION_ACTUATOR: pump_entity,
                    }
                ),
            }
        ],
    )
    sibling.add_to_hass(hass)
    return sibling


def test_exports_metadata_options_and_subentry_handlers() -> None:
    """Verify sorted ``__all__``, schema version constants, and flow handler factories."""
    assert cf.__all__ == sorted(cf.__all__)
    assert cf.__all__ == ["KrautControlConfigFlow"]
    assert KrautControlConfigFlow.VERSION == CONFIG_ENTRY_VERSION
    assert KrautControlConfigFlow.MINOR_VERSION == CONFIG_ENTRY_MINOR_VERSION

    entry = make_growbox_entry(name="Metadata Tent")
    assert isinstance(KrautControlConfigFlow.async_get_options_flow(entry), KrautControlOptionsFlow)
    assert KrautControlConfigFlow.async_get_supported_subentry_types(entry) == {
        SUBENTRY_TYPE_LUNG_ROOM: LungRoomSubentryFlow,
        SUBENTRY_TYPE_IRRIGATION_ZONE: IrrigationZoneSubentryFlow,
        SUBENTRY_TYPE_PHASE_RECIPE: PhaseRecipeSubentryFlow,
        SUBENTRY_TYPE_CURING_CONTAINER: CuringContainerSubentryFlow,
        SUBENTRY_TYPE_DEVICE_BINDING: DeviceBindingSubentryFlow,
    }


@pytest.mark.parametrize(
    ("raw_day", "expected"),
    [
        (None, 1),
        ("", 1),
        ("not-a-number", 1),
        (True, 1),
        (False, 1),
        (float("nan"), 1),
        (float("inf"), 1),
        (float("-inf"), 1),
        (0, 1),
        (-15, 1),
        (-(10**400), 1),
        (1, 1),
        (14.9, 14),
        ("42.0", 42),
        (365, 365),
        (366, 365),
        (10**400, 365),
    ],
)
def test_clamp_phase_day_bounds_and_types(raw_day: object, expected: int) -> None:
    """Coerce and clamp phase_day into ``1..365`` as a strict ``int``."""
    result = _clamp_phase_day(raw_day)
    assert result == expected
    assert type(result) is int


@pytest.mark.parametrize(
    ("raw_val", "default", "expected"),
    [
        (True, False, True),
        (False, True, False),
        (None, True, True),
        (None, False, False),
        (0, True, True),
        (1, False, False),
        ("false", True, True),
        ("true", False, False),
        ([], True, True),
    ],
)
def test_safe_bool_accepts_only_strict_booleans(
    raw_val: object,
    default: bool,
    expected: bool,
) -> None:
    """Reject truthy/falsy non-booleans in favor of ``default``."""
    assert safe_bool(raw_val, default) is expected


@pytest.mark.parametrize(
    ("raw_time", "expected"),
    [
        ("06:00", "06:00:00"),
        (" 20:30:15\t", "20:30:15"),
        ("00:00:00", "00:00:00"),
        (None, DEFAULT_LIGHTS_ON_TIME),
        ("", DEFAULT_LIGHTS_ON_TIME),
        ("   ", DEFAULT_LIGHTS_ON_TIME),
        ("6:00", DEFAULT_LIGHTS_ON_TIME),
        ("25:99", DEFAULT_LIGHTS_ON_TIME),
        ("06:00:00\n", DEFAULT_LIGHTS_ON_TIME),
        (123, DEFAULT_LIGHTS_ON_TIME),
        (True, DEFAULT_LIGHTS_ON_TIME),
    ],
)
def test_normalize_lights_on_time_canonical_and_fallback(raw_time: object, expected: str) -> None:
    """Normalize valid times to ``HH:MM:SS`` and fall back on invalid values."""
    assert _normalize_lights_on_time(raw_time) == expected


def test_clean_entity_list_filters_trims_and_deduplicates() -> None:
    """Preserve sensor priority order while trimming blanks and case-folding duplicates."""
    for non_seq in (None, "", "sensor.bare_string", 123, True, {"sensor.t1": 1}):
        assert _clean_entity_list(non_seq) == []
    assert _clean_entity_list([]) == []
    assert _clean_entity_list(["", "   ", None, 42, True]) == []
    assert _clean_entity_list(
        (" sensor.t1 ", "sensor.t2", "SENSOR.T1", "  ", None, "sensor.t3")
    ) == ["sensor.t1", "sensor.t2", "sensor.t3"]


def test_loaded_runtime_guards_state_type_and_unloading(hass: HomeAssistant) -> None:
    """Access ``entry.runtime_data`` only when entry is loaded, typed, and not unloading."""
    entry = make_growbox_entry(name="Runtime Guard Tent")
    entry.add_to_hass(hass)
    runtime, coord = _make_runtime_data(hass, entry.entry_id)

    # Unloaded entry with attached runtime_data must be ignored.
    entry.runtime_data = runtime
    assert get_loaded_runtime_data(entry) is None

    # Loaded entry with missing or untyped runtime_data must be ignored.
    entry.mock_state(hass, ConfigEntryState.LOADED)
    entry.runtime_data = None
    assert get_loaded_runtime_data(entry) is None
    entry.runtime_data = SimpleNamespace(coordinator=coord)
    assert get_loaded_runtime_data(entry) is None

    # Loaded entry while coordinator is unloading must be ignored.
    coord.is_unloading = True
    entry.runtime_data = runtime
    assert get_loaded_runtime_data(entry) is None

    # Loaded active entry returns its typed runtime data.
    coord.is_unloading = False
    assert get_loaded_runtime_data(entry) is runtime


def test_preserved_aux_slots_tracks_only_surviving_roles() -> None:
    """Collect stored non-form aux slots only when their parent binding remains active."""
    assert _preserved_aux_slots({}, None, frozenset({ActuatorRole.CIRCULATION_FAN})) == []
    assert _preserved_aux_slots({}, "corrupt", frozenset({ActuatorRole.CIRCULATION_FAN})) == []

    existing_bindings = [
        {
            "role": "grow_light",
            "control": "light.led",
            "power_switch": "switch.led_plug",
        },
        {
            "role": "circulation_fan",
            "control": "fan.clip_kept",
            "mode_select": "select.clip_mode",
            "power_switch": "switch.clip_plug",
        },
        {
            "role": "circulation_fan",
            "control": "fan.clip_plain",
        },
        {
            "role": "circulation_fan",
            "control": "fan.clip_removed",
            "power_switch": "switch.removed_plug",
        },
        {
            "role": "heater",
            "control": "climate.heat_kept",
            "mode_select": "select.heat_mode",
            "power_switch": "switch.heat_plug",
        },
        {
            "role": "cooler",
            "control": "climate.cool_removed",
            "power_switch": "switch.cool_plug",
        },
    ]
    draft: dict[str, object] = {
        CONF_CIRCULATION_FANS: ["fan.clip_kept", "fan.clip_plain"],
        CONF_HEATER: "climate.heat_kept",
    }

    step_act_slots = _preserved_aux_slots(
        draft, existing_bindings, frozenset({ActuatorRole.CIRCULATION_FAN})
    )
    assert step_act_slots == [
        ActuatorSlot(
            field_key=CONF_CIRCULATION_FANS,
            entity_id="select.clip_mode",
            owner_control="fan.clip_kept",
            slot_kind="mode_select",
        ),
        ActuatorSlot(
            field_key=CONF_CIRCULATION_FANS,
            entity_id="switch.clip_plug",
            owner_control="fan.clip_kept",
            slot_kind="power_switch",
        ),
    ]

    step_clim_slots = _preserved_aux_slots(
        draft,
        existing_bindings,
        frozenset({ActuatorRole.HEATER, ActuatorRole.COOLER}),
    )
    assert step_clim_slots == [
        ActuatorSlot(
            field_key=CONF_HEATER,
            entity_id="select.heat_mode",
            owner_control="climate.heat_kept",
            slot_kind="mode_select",
        ),
        ActuatorSlot(
            field_key=CONF_HEATER,
            entity_id="switch.heat_plug",
            owner_control="climate.heat_kept",
            slot_kind="power_switch",
        ),
    ]


@pytest.mark.parametrize("bad_name", [None, "", "   \t\n ", 123, True, ["Tent"]])
async def test_user_step_rejects_invalid_names_and_empty_sensors(
    hass: HomeAssistant,
    bad_name: object,
) -> None:
    """Guard None, blank, and non-string names plus whitespace-only sensor lists."""
    flow = _make_direct_flow(hass)
    initial = await flow.async_step_user(None)
    assert initial.get("type") is FlowResultType.FORM
    assert initial.get("step_id") == "user"
    assert initial.get("last_step") is False

    bad = await flow.async_step_user(
        {
            CONF_NAME: bad_name,
            CONF_TEMP_SENSORS: ["", "   ", None],
            CONF_HUMIDITY_SENSORS: "sensor.bare_string",
        }
    )
    assert bad.get("type") is FlowResultType.FORM
    assert bad.get("errors") == {
        CONF_NAME: "invalid_name",
        CONF_TEMP_SENSORS: "sensors_required",
        CONF_HUMIDITY_SENSORS: "sensors_required",
    }

    # Valid name with missing sensors still reports sensor errors cleanly.
    missing_sensors = await flow.async_step_user(
        {
            CONF_NAME: "Valid Tent",
            CONF_TEMP_SENSORS: [],
            CONF_HUMIDITY_SENSORS: ["  "],
        }
    )
    assert missing_sensors.get("errors") == {
        CONF_TEMP_SENSORS: "sensors_required",
        CONF_HUMIDITY_SENSORS: "sensors_required",
    }


async def test_user_flow_normalizes_all_fields_and_blocks_duplicate_unique_id(
    hass: HomeAssistant,
) -> None:
    """Normalize Step 1-3 fields into canonical entry.data and reject unique_id collisions."""
    flow = _make_direct_flow(hass)
    res_act = await flow.async_step_user(
        {
            CONF_NAME: "  Bloom Box  ",
            CONF_TEMP_SENSORS: [" sensor.t1 ", "SENSOR.T1", " ", "sensor.t2"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1", "sensor.h1"],
            CONF_GENETICS_TYPE: "invalid_genetics",
            CONF_INITIAL_PHASE: "invalid_phase",
            CONF_PHASE_DAY: 999.0,
        }
    )
    assert res_act.get("step_id") == "actuators"
    assert res_act.get("last_step") is False

    res_clim = await flow.async_step_actuators(
        {
            CONF_GROW_LIGHT: "  light.main  ",
            SECTION_ADVANCED_LIGHT: {
                CONF_GROW_LIGHT_MODE_SELECT: "  ",
                CONF_GROW_LIGHT_POWER_SWITCH: " switch.led_relay ",
            },
            CONF_LIGHTS_ON_TIME: "07:15",
            CONF_CARBON_FILTER_INSTALLED: "false",
            CONF_CIRCULATION_FANS: [" fan.c1 ", "FAN.C1", None],
            SECTION_ADVANCED_EXHAUST: {CONF_EXHAUST_POWER_SENSOR: "sensor.exh_w"},
        }
    )
    assert res_clim.get("step_id") == "climate"
    assert res_clim.get("last_step") is True

    created = await flow.async_step_climate(
        {
            CONF_HUMIDIFIER: " humidifier.tent ",
            CONF_DEHUMIDIFIER: "   ",
            CONF_OPERATING_MODE: "obsolete_mode",
        }
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    assert created.get("title") == "Bloom Box"
    data = created["data"]
    assert data[CONF_NAME] == "Bloom Box"
    assert data[CONF_TEMP_SENSORS] == ["sensor.t1", "sensor.t2"]
    assert data[CONF_HUMIDITY_SENSORS] == ["sensor.h1"]
    assert data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
    assert data[CONF_INITIAL_PHASE] == GrowthPhase.EARLY_VEG.value
    assert data[CONF_PHASE_DAY] == 365
    assert type(data[CONF_PHASE_DAY]) is int
    assert data[CONF_LIGHTS_ON_TIME] == "07:15:00"
    assert data[CONF_CARBON_FILTER_INSTALLED] is DEFAULT_CARBON_FILTER_INSTALLED
    assert data[CONF_OPERATING_MODE] == OperatingMode.AUTOPILOT.value
    assert CONF_GROW_LIGHT not in data
    assert CONF_CIRCULATION_FANS not in data
    assert CONF_HUMIDIFIER not in data
    assert data[CONF_DEVICE_BINDINGS] == [
        {
            "role": "grow_light",
            "control": "light.main",
            "power_switch": "switch.led_relay",
        },
        {"role": "circulation_fan", "control": "fan.c1"},
        {"role": "humidifier", "control": "humidifier.tent"},
    ]

    # Duplicate normalized unique_id aborts cleanly on Step 1.
    existing = make_growbox_entry(name="Bloom Box", unique_id="bloom_box")
    existing.add_to_hass(hass)
    dup_flow = _make_direct_flow(hass)
    with pytest.raises(AbortFlow) as exc:
        await dup_flow.async_step_user(
            {
                CONF_NAME: "  bloom-box  ",
                CONF_TEMP_SENSORS: ["sensor.t1"],
                CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            }
        )
    assert exc.value.reason == "already_configured"

    # TOCTOU race: sibling claims unique_id between Step 1 and Step 3 -> Step 3 aborts.
    race_flow = _make_direct_flow(hass)
    await race_flow.async_step_user(
        {
            CONF_NAME: "Race Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    await race_flow.async_step_actuators(
        {
            CONF_LIGHTS_ON_TIME: "invalid-time",
            CONF_CARBON_FILTER_INSTALLED: False,
        }
    )
    assert race_flow._draft[CONF_LIGHTS_ON_TIME] == DEFAULT_LIGHTS_ON_TIME
    assert race_flow._draft[CONF_CARBON_FILTER_INSTALLED] is False
    make_growbox_entry(name="Race Tent", unique_id="race_tent").add_to_hass(hass)
    with pytest.raises(AbortFlow) as race_exc:
        await race_flow.async_step_climate({CONF_OPERATING_MODE: "advisor"})
    assert race_exc.value.reason == "already_configured"


async def test_fresh_setup_rejects_sibling_irrigation_pump_in_actuators_and_climate(
    hass: HomeAssistant,
) -> None:
    """Prevent fresh growbox setup from claiming a sibling entry's irrigation pump."""
    _make_sibling_with_pump(hass, pump_entity="switch.sib_pump", grow_light="light.sib_led")

    flow = _make_direct_flow(hass)
    await flow.async_step_user(
        {
            CONF_NAME: "Second Tent",
            CONF_TEMP_SENSORS: ["sensor.t2"],
            CONF_HUMIDITY_SENSORS: ["sensor.h2"],
        }
    )

    # Step 2 rejects top-level, circulation-list, and collapsible-section pump collisions.
    err_light = await flow.async_step_actuators(
        {CONF_GROW_LIGHT: "SWITCH.SIB_PUMP", CONF_LIGHTS_ON_TIME: "06:00:00"}
    )
    assert err_light.get("errors") == {CONF_GROW_LIGHT: "actuator_already_assigned"}

    err_circ = await flow.async_step_actuators(
        {CONF_CIRCULATION_FANS: ["switch.sib_pump"], CONF_LIGHTS_ON_TIME: "06:00:00"}
    )
    assert err_circ.get("errors") == {CONF_CIRCULATION_FANS: "actuator_already_assigned"}

    err_section = await flow.async_step_actuators(
        {
            CONF_GROW_LIGHT: "number.t2_led",
            SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.sib_pump"},
            CONF_LIGHTS_ON_TIME: "06:00:00",
        }
    )
    assert err_section.get("errors") == {"base": "actuator_already_assigned"}

    # Non-irrigation sibling actuator (light.sib_led) remains permitted across tents.
    res_step3 = await flow.async_step_actuators(
        {
            CONF_GROW_LIGHT: "light.sib_led",
            CONF_EXHAUST_FAN: "fan.t2_exh",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        }
    )
    assert res_step3.get("step_id") == "climate"

    # Step 3 rejects sibling irrigation pump and intra-tent duplicates.
    err_clim_pump = await flow.async_step_climate(
        {CONF_HUMIDIFIER: "switch.sib_pump", CONF_OPERATING_MODE: "autopilot"}
    )
    assert err_clim_pump.get("errors") == {CONF_HUMIDIFIER: "actuator_already_assigned"}

    err_clim_step2 = await flow.async_step_climate(
        {CONF_DEHUMIDIFIER: "fan.t2_exh", CONF_OPERATING_MODE: "autopilot"}
    )
    assert err_clim_step2.get("errors") == {CONF_DEHUMIDIFIER: "actuator_already_assigned"}

    created = await flow.async_step_climate(
        {
            CONF_HEATER: "climate.t2_split",
            CONF_COOLER: "climate.t2_split",
            CONF_OPERATING_MODE: "advisor",
        }
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY


async def test_reconfigure_blocks_sibling_pump_and_preserved_aux_collisions(
    hass: HomeAssistant,
) -> None:
    """Reconfigure blocks sibling irrigation pumps and stored non-form aux collisions."""
    _make_sibling_with_pump(hass, name="Other Tent", pump_entity="switch.other_pump")

    entry = make_growbox_entry(
        name="Reconf Aux Tent",
        unique_id="reconf_aux_tent",
        device_bindings=[
            {"role": "grow_light", "control": "light.orig"},
            {
                "role": "circulation_fan",
                "control": "fan.clip_1",
                "mode_select": "select.clip_mode",
                "power_switch": "switch.clip_plug",
            },
            {
                "role": "heater",
                "control": "climate.heat_1",
                "power_switch": "switch.heat_plug",
            },
        ],
        # Legacy flat key must not leak into reconfigure draft when absent from device_bindings.
        extra_data={CONF_EXHAUST_FAN: "fan.stale_legacy"},
        subentries_data=[
            {
                "subentry_id": "sub_db_clip",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Clip Wiring",
                "unique_id": "device_binding:fan_clip_1",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "fan.clip_1",
                        CONF_BINDING_MODE_SELECT: "select.clip_mode",
                        CONF_BINDING_POWER_SWITCH: "switch.clip_plug",
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)

    flow = _make_direct_flow(
        hass,
        source=config_entries.SOURCE_RECONFIGURE,
        entry_id=entry.entry_id,
    )
    step1 = await flow.async_step_reconfigure(None)
    assert step1.get("step_id") == "reconfigure"
    assert CONF_EXHAUST_FAN not in flow._draft

    step2 = await flow.async_step_reconfigure(
        {
            CONF_NAME: "Reconf Aux Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        }
    )
    assert step2.get("step_id") == "actuators"

    # Step 2 rejects sibling irrigation pump and preserved circulation_fan aux switch.
    err_sib = await flow.async_step_actuators(
        {
            CONF_GROW_LIGHT: "switch.other_pump",
            CONF_CIRCULATION_FANS: ["fan.clip_1"],
        }
    )
    assert err_sib.get("errors") == {CONF_GROW_LIGHT: "actuator_already_assigned"}

    err_circ_aux = await flow.async_step_actuators(
        {
            CONF_GROW_LIGHT: "switch.clip_plug",
            CONF_CIRCULATION_FANS: ["fan.clip_1"],
        }
    )
    assert err_circ_aux.get("errors") == {CONF_GROW_LIGHT: "actuator_already_assigned"}

    # Keeping fan.clip_1 mirrors its own Device Wiring subentry cleanly and advances to Step 3.
    step3 = await flow.async_step_actuators(
        {
            CONF_GROW_LIGHT: "switch.heat_plug",
            CONF_CIRCULATION_FANS: ["fan.clip_1"],
        }
    )
    assert step3.get("step_id") == "climate"

    # Keeping climate.heat_1 preserves switch.heat_plug which collides with Step 2 grow_light.
    err_heat_aux = await flow.async_step_climate(
        {
            CONF_HEATER: "climate.heat_1",
            CONF_OPERATING_MODE: "autopilot",
        }
    )
    assert err_heat_aux.get("errors") == {CONF_HEATER: "actuator_already_assigned"}

    # Step 3 rejects sibling pump and Step 2 preserved circulation_fan aux switch.
    err_clim_sib = await flow.async_step_climate(
        {CONF_HUMIDIFIER: "switch.other_pump", CONF_OPERATING_MODE: "autopilot"}
    )
    assert err_clim_sib.get("errors") == {CONF_HUMIDIFIER: "actuator_already_assigned"}

    err_clim_clip_aux = await flow.async_step_climate(
        {CONF_HUMIDIFIER: "switch.clip_plug", CONF_OPERATING_MODE: "autopilot"}
    )
    assert err_clim_clip_aux.get("errors") == {CONF_HUMIDIFIER: "actuator_already_assigned"}

    # Clearing heater frees switch.heat_plug so grow_light can keep it without conflict.
    done = await flow.async_step_climate({CONF_OPERATING_MODE: "autopilot"})
    assert done.get("type") is FlowResultType.ABORT
    assert done.get("reason") == "reconfigure_successful"


async def test_reconfigure_unique_id_collisions_and_lights_on_normalization(
    hass: HomeAssistant,
) -> None:
    """Block rename collisions (Step 1 and Step 3 TOCTOU) and normalize lights_on_time diff."""
    entry_a = make_growbox_entry(
        name="Tent Alpha",
        unique_id="tent_alpha",
        lights_on_time="06:00",
    )
    entry_b = make_growbox_entry(name="Tent Beta", unique_id="tent_beta")
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)

    # 1) Step 1 rename onto Tent Beta aborts immediately.
    flow_dup = _make_direct_flow(
        hass, source=config_entries.SOURCE_RECONFIGURE, entry_id=entry_a.entry_id
    )
    await flow_dup.async_step_reconfigure(None)
    # Invalid submission preserves baseline before retry.
    bad = await flow_dup.async_step_reconfigure({CONF_NAME: None})
    assert bad.get("errors") is not None
    with pytest.raises(AbortFlow) as exc:
        await flow_dup.async_step_reconfigure(
            {
                CONF_NAME: "Tent Beta",
                CONF_TEMP_SENSORS: ["sensor.t1"],
                CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            }
        )
    assert exc.value.reason == "already_configured"

    # 2) Step 3 TOCTOU collision aborts BEFORE mutating persisted runtime state.
    flow_race = _make_direct_flow(
        hass, source=config_entries.SOURCE_RECONFIGURE, entry_id=entry_a.entry_id
    )
    await flow_race.async_step_reconfigure(
        {
            CONF_NAME: "Tent Gamma",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    await flow_race.async_step_actuators({CONF_LIGHTS_ON_TIME: "06:00:00"})
    make_growbox_entry(name="Tent Gamma", unique_id="tent_gamma").add_to_hass(hass)

    with patch(
        "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
        new=AsyncMock(),
    ) as sync_mock:
        aborted = await flow_race.async_step_climate({CONF_OPERATING_MODE: "autopilot"})
    assert aborted.get("type") is FlowResultType.ABORT
    assert aborted.get("reason") == "already_configured"
    sync_mock.assert_not_awaited()

    # 3) Legacy "06:00" vs normalized "06:00:00" does NOT cancel an active lights_on_shift.
    flow_same_time = _make_direct_flow(
        hass, source=config_entries.SOURCE_RECONFIGURE, entry_id=entry_a.entry_id
    )
    await flow_same_time.async_step_reconfigure(
        {
            CONF_NAME: "Tent Alpha",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    await flow_same_time.async_step_actuators({CONF_LIGHTS_ON_TIME: "06:00:00"})
    with patch(
        "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
        new=AsyncMock(return_value=False),
    ) as sync_same:
        done_same = await flow_same_time.async_step_climate({CONF_OPERATING_MODE: "autopilot"})
    assert done_same.get("reason") == "reconfigure_successful"
    assert sync_same.await_args is not None
    assert sync_same.await_args.kwargs["cancel_lights_on_shift"] is False

    # 4) Actual lights_on_time change ("06:00:00" -> "08:30") DOES cancel lights_on_shift.
    flow_new_time = _make_direct_flow(
        hass, source=config_entries.SOURCE_RECONFIGURE, entry_id=entry_a.entry_id
    )
    await flow_new_time.async_step_reconfigure(
        {
            CONF_NAME: "Tent Alpha",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    await flow_new_time.async_step_actuators({CONF_LIGHTS_ON_TIME: "08:30"})
    with patch(
        "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
        new=AsyncMock(return_value=True),
    ) as sync_changed:
        done_changed = await flow_new_time.async_step_climate({CONF_OPERATING_MODE: "autopilot"})
    assert done_changed.get("reason") == "reconfigure_successful"
    assert sync_changed.await_args is not None
    assert sync_changed.await_args.kwargs["cancel_lights_on_shift"] is True


async def test_reconfigure_refresh_guards_unloading_and_sync_errors(hass: HomeAssistant) -> None:
    """Refresh only loaded non-unloading coordinators on unchanged entries, and fail atomically."""
    entry = make_growbox_entry(
        name="Sync Tent",
        unique_id="sync_tent",
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        initial_phase="early_veg",
        phase_day=5,
    )
    entry.add_to_hass(hass)
    runtime, coord = _make_runtime_data(hass, entry.entry_id, is_unloading=False)
    runtime.state.counters = PersistentCounters(
        phase_started_at=datetime.now(UTC) - timedelta(days=2)
    )
    entry.runtime_data = runtime
    entry.mock_state(hass, ConfigEntryState.LOADED)

    async def _run_unchanged_reconfigure() -> Any:
        flow = _make_direct_flow(
            hass, source=config_entries.SOURCE_RECONFIGURE, entry_id=entry.entry_id
        )
        await flow.async_step_reconfigure(
            {
                CONF_NAME: "Sync Tent",
                CONF_TEMP_SENSORS: ["sensor.t1"],
                CONF_HUMIDITY_SENSORS: ["sensor.h1"],
                CONF_GENETICS_TYPE: "photoperiod",
                CONF_INITIAL_PHASE: "early_veg",
                CONF_PHASE_DAY: 5,
            }
        )
        await flow.async_step_actuators(
            {
                CONF_LIGHTS_ON_TIME: "06:00:00",
                CONF_CARBON_FILTER_INSTALLED: True,
            }
        )
        return await flow.async_step_climate({CONF_OPERATING_MODE: "autopilot"})

    # 1) Loaded + not unloading + store_changed + entry_unchanged -> refreshes coordinator.
    with patch(
        "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
        new=AsyncMock(return_value=True),
    ):
        res_ok = await _run_unchanged_reconfigure()
    assert res_ok.get("reason") == "reconfigure_successful"
    coord.async_refresh.assert_awaited_once()

    # 2) Loaded + is_unloading=True -> skips async_refresh safely.
    coord.async_refresh.reset_mock()
    coord.is_unloading = True
    with patch(
        "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
        new=AsyncMock(return_value=True),
    ):
        res_unloading = await _run_unchanged_reconfigure()
    assert res_unloading.get("reason") == "reconfigure_successful"
    coord.async_refresh.assert_not_awaited()

    # 3) Unloaded entry with stale runtime_data attached -> skips async_refresh safely.
    coord.is_unloading = False
    entry.mock_state(hass, ConfigEntryState.NOT_LOADED)
    with patch(
        "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
        new=AsyncMock(return_value=True),
    ):
        res_unloaded = await _run_unchanged_reconfigure()
    assert res_unloaded.get("reason") == "reconfigure_successful"
    coord.async_refresh.assert_not_awaited()

    # 4) Store sync error aborts before updating entry.data (no silent split-brain).
    entry.mock_state(hass, ConfigEntryState.LOADED)
    flow_err = _make_direct_flow(
        hass, source=config_entries.SOURCE_RECONFIGURE, entry_id=entry.entry_id
    )
    await flow_err.async_step_reconfigure(
        {
            CONF_NAME: "Renamed Before Fail",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
        }
    )
    await flow_err.async_step_actuators(
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        }
    )
    with (
        patch(
            "custom_components.kraut_control.config_flow.async_sync_reconfigured_state_for_entry",
            new=AsyncMock(side_effect=HomeAssistantError("disk full")),
        ),
        pytest.raises(HomeAssistantError, match="disk full"),
    ):
        await flow_err.async_step_climate({CONF_OPERATING_MODE: "autopilot"})
    assert entry.title == "Sync Tent"
