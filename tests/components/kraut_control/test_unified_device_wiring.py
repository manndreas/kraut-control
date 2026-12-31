"""End-to-end and unit tests for unified cross-device physical actuator wiring."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import cast

import pytest
from homeassistant import config_entries
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
)
from custom_components.kraut_control.adapters.discovery import (
    discover_uis_mode_select,
    resolve_tent_bindings,
)
from custom_components.kraut_control.binding_uniqueness import (
    absorbable_circulation_fan_controls,
)
from custom_components.kraut_control.bindings import iter_stored_device_bindings
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SWITCH,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_EXHAUST_FAN,
    CONF_GROW_LIGHT,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LIGHTS_ON_TIME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_ZONE_NAME,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.faults import collect_device_fault_details
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ControllerStatus,
    FusedChannelResult,
    PersistentCounters,
    PriorityTier,
    TickResult,
)
from custom_components.kraut_control.flows.helpers import build_step_actuators_schema
from custom_components.kraut_control.flows.subentry import DeviceBindingSubentryFlow
from custom_components.kraut_control.flows.subentry_schemas import build_device_binding_schema
from custom_components.kraut_control.frontend.schemas import (
    ActuatorOverviewPayload,
    SettingsCatalogPayload,
    SettingsHardwareWiringSummary,
)
from custom_components.kraut_control.frontend.widgets.actuators import (
    build_actuator_overview_response,
)
from custom_components.kraut_control.frontend.widgets.settings.hub import (
    build_settings_catalog_response,
)
from custom_components.kraut_control.models import KrautControlConfigEntry

from ._helpers import assert_matches_typeddict, make_growbox_entry, register_recording_services

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


@dataclass(slots=True)
class _NoopArbiter:
    def unavailable_room_entities(self, room_key: str | None) -> Sequence[str]:
        del room_key
        return ()

    def failed_room_entities(self, room_key: str | None) -> Sequence[str]:
        del room_key
        return ()

    def has_config_mismatch(self, room_key: str | None) -> bool:
        del room_key
        return False


def _healthy_channel(sensor_id: str) -> FusedChannelResult:
    return FusedChannelResult(value=24.0, active_sensor_ids=(sensor_id,), degraded=False)


def _ok_tick() -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=(),
        next_wakeup_utc=_NOW + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )


def _register_external_device(
    hass: HomeAssistant,
    ext_entry: MockConfigEntry,
    identifier: str,
    name: str,
) -> str:
    dev_reg = dr.async_get(hass)
    device = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("external_hw", identifier)},
        name=name,
    )
    return device.id


def _register_ac_infinity_and_plugs(
    hass: HomeAssistant,
) -> dict[str, str]:
    """Register HA Device A (AC Infinity UIS hub) + Devices B/C/D (3 separate smart plugs)."""
    ext_entry = MockConfigEntry(domain="external_hw", title="External Devices")
    ext_entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    dev_uis = _register_external_device(hass, ext_entry, "uis_controller_a", "AC Infinity UIS")
    dev_plug_oben = _register_external_device(hass, ext_entry, "plug_oben_b", "Plug Umluft oben")
    dev_plug_unten = _register_external_device(hass, ext_entry, "plug_unten_c", "Plug Umluft unten")
    dev_plug_abluft = _register_external_device(hass, ext_entry, "plug_abluft_d", "Plug Abluft")

    for stem, friendly in (
        ("umluft_oben", "Umluft oben"),
        ("umluft_unten", "Umluft unten"),
        ("abluft", "Abluft"),
    ):
        ent_reg.async_get_or_create(
            "number",
            "ac_infinity",
            f"uis_{stem}_stufe",
            suggested_object_id=f"{stem}_stufe",
            device_id=dev_uis,
            original_name=f"{friendly} Stufe",
        )
        ent_reg.async_get_or_create(
            "select",
            "ac_infinity",
            f"uis_{stem}_modus",
            suggested_object_id=f"{stem}_modus",
            device_id=dev_uis,
            original_name=f"{friendly} Modus",
        )
        hass.states.async_set(
            f"number.{stem}_stufe",
            "4",
            {"friendly_name": f"{friendly} Stufe", "min": 0, "max": 10},
        )
        hass.states.async_set(
            f"select.{stem}_modus",
            "On",
            {
                "friendly_name": f"{friendly} Modus",
                "options": ["Off", "On", "Auto", "VPD"],
            },
        )

    for stem, dev_id, watts in (
        ("umluft_oben", dev_plug_oben, "11.5"),
        ("umluft_unten", dev_plug_unten, "9.2"),
        ("abluft", dev_plug_abluft, "34.0"),
    ):
        ent_reg.async_get_or_create(
            "switch",
            "tasmota",
            f"plug_{stem}_sw",
            suggested_object_id=f"{stem}_plug",
            device_id=dev_id,
            original_name=f"{stem} Plug",
        )
        ent_reg.async_get_or_create(
            "sensor",
            "tasmota",
            f"plug_{stem}_w",
            suggested_object_id=f"{stem}_plug_power",
            device_id=dev_id,
            original_device_class=SensorDeviceClass.POWER,
            unit_of_measurement="W",
            original_name=f"{stem} Watt",
        )
        hass.states.async_set(
            f"switch.{stem}_plug",
            STATE_ON,
            {"friendly_name": f"{stem} Plug"},
        )
        hass.states.async_set(
            f"sensor.{stem}_plug_power",
            watts,
            {
                "friendly_name": f"{stem} Watt",
                "device_class": "power",
                "unit_of_measurement": "W",
            },
        )

    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    return {
        "uis": dev_uis,
        "plug_oben": dev_plug_oben,
        "plug_unten": dev_plug_unten,
        "plug_abluft": dev_plug_abluft,
    }


async def test_step_actuators_schema_places_advanced_exhaust_before_circulation() -> None:
    """Step 2 places Exhaust's advanced section right under Exhaust, before Circulation fans."""
    schema = build_step_actuators_schema({})
    keys = [getattr(marker, "schema", marker) for marker in schema.schema]
    assert keys == [
        CONF_GROW_LIGHT,
        SECTION_ADVANCED_LIGHT,
        CONF_LIGHTS_ON_TIME,
        CONF_EXHAUST_FAN,
        CONF_CARBON_FILTER_INSTALLED,
        SECTION_ADVANCED_EXHAUST,
        CONF_CIRCULATION_FANS,
    ]


@pytest.mark.parametrize(
    ("speed_obj", "mode_obj"),
    [
        ("clip_on_level", "clip_controller_mode"),
        ("canopy_fan_speed", "canopy_fan_mode"),
        ("zelt_drehzahl", "zelt_at_type"),
    ],
)
def test_discovery_new_de_en_speed_and_mode_suffix_variants(
    hass: HomeAssistant,
    speed_obj: str,
    mode_obj: str,
) -> None:
    """Extended EN/DE speed and mode suffixes auto-pair on multi-port AC Infinity hubs."""
    ext_entry = MockConfigEntry(domain="ac_infinity", title="AC Infinity Hub")
    ext_entry.add_to_hass(hass)
    dev_id = _register_external_device(hass, ext_entry, f"hub_{speed_obj}", "AC Infinity Hub")
    ent_reg = er.async_get(hass)

    speed_reg = ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        f"uid_{speed_obj}",
        suggested_object_id=speed_obj,
        device_id=dev_id,
    )
    mode_reg = ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        f"uid_{mode_obj}",
        suggested_object_id=mode_obj,
        device_id=dev_id,
    )
    # Add a second unrelated port on the same hub so matching MUST rely on suffix stems.
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        f"uid_other_{speed_obj}",
        suggested_object_id="other_port_speed",
        device_id=dev_id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        f"uid_other_{mode_obj}",
        suggested_object_id="other_port_mode",
        device_id=dev_id,
    )
    hass.states.async_set(
        mode_reg.entity_id,
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    hass.states.async_set(
        "select.other_port_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )

    assert discover_uis_mode_select(hass, speed_reg.entity_id) == mode_reg.entity_id


async def test_real_world_three_fans_with_separate_smart_plugs_end_to_end(
    hass: HomeAssistant,
) -> None:
    """Full end-to-end flow: Umluft oben + Umluft unten + Abluft on UIS + 3 separate smart plugs."""
    register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "select": ("select_option",),
            "switch": ("turn_on", "turn_off"),
        },
    )
    _register_ac_infinity_and_plugs(hass)

    # User initially picked the smart plug AND mode select in circulation_fans alongside speed numbers!
    raw_entry = make_growbox_entry(
        name="Real Growbox",
        exhaust_fan="number.abluft_stufe",
        circulation_fans=(
            "number.umluft_oben_stufe",
            "switch.umluft_oben_plug",
            "select.umluft_oben_modus",
            "number.umluft_unten_stufe",
            "switch.umluft_unten_plug",
        ),
        operating_mode="advisor",
    )
    raw_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(raw_entry.entry_id)
    await hass.async_block_till_done()
    entry = cast(KrautControlConfigEntry, raw_entry)

    # Control dropdown includes localized role prefix in both EN and DE.
    hass.config.language = "en"
    en_schema = build_device_binding_schema(hass, entry, {})
    en_marker = next(
        m for m in en_schema.schema if getattr(m, "schema", m) == CONF_BINDING_CONTROL_ENTITY
    )
    en_sel = en_schema.schema[en_marker]
    assert isinstance(en_sel, selector.SelectSelector)
    en_labels = {
        opt["value"]: opt["label"] for opt in en_sel.config["options"] if isinstance(opt, dict)
    }
    assert en_labels["number.abluft_stufe"] == "Exhaust fan · Abluft Stufe (number.abluft_stufe)"
    assert (
        en_labels["number.umluft_oben_stufe"]
        == "Circulation fan · Umluft oben Stufe (number.umluft_oben_stufe)"
    )

    hass.config.language = "de"
    de_schema = build_device_binding_schema(hass, entry, {})
    de_marker = next(
        m for m in de_schema.schema if getattr(m, "schema", m) == CONF_BINDING_CONTROL_ENTITY
    )
    de_sel = de_schema.schema[de_marker]
    assert isinstance(de_sel, selector.SelectSelector)
    de_labels = {
        opt["value"]: opt["label"] for opt in de_sel.config["options"] if isinstance(opt, dict)
    }
    assert de_labels["number.abluft_stufe"] == "Abluft · Abluft Stufe (number.abluft_stufe)"
    assert (
        de_labels["number.umluft_oben_stufe"]
        == "Umluft · Umluft oben Stufe (number.umluft_oben_stufe)"
    )
    hass.config.language = "en"

    # 1) Add Device Binding for Umluft oben: auto-absorbs switch.umluft_oben_plug + select.umluft_oben_modus!
    init_oben = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    assert init_oben["type"] is FlowResultType.FORM
    res_oben = await hass.config_entries.subentries.async_configure(
        str(init_oben["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "number.umluft_oben_stufe",
            CONF_BINDING_NAME: "Umluft oben",
            CONF_BINDING_MODE_SELECT: "select.umluft_oben_modus",
            CONF_BINDING_POWER_SWITCH: "switch.umluft_oben_plug",
        },
    )
    assert res_oben["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Phantom duplicate plug and mode select are pruned from entry.data["device_bindings"]!
    stored_circ_after_oben = [
        b.control
        for b in iter_stored_device_bindings(entry.data)
        if b.role is ActuatorRole.CIRCULATION_FAN
    ]
    assert stored_circ_after_oben == [
        "number.umluft_oben_stufe",
        "number.umluft_unten_stufe",
        "switch.umluft_unten_plug",
    ]

    # 2) Add naming-only Device Binding for Umluft unten first, then reconfigure to fold in its plug!
    init_unten = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    res_unten_name_only = await hass.config_entries.subentries.async_configure(
        str(init_unten["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "number.umluft_unten_stufe",
            CONF_BINDING_NAME: "Umluft unten",
        },
    )
    assert res_unten_name_only["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    unten_sub = next(
        sub
        for sub in entry.subentries.values()
        if sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING
        and sub.data.get(CONF_BINDING_CONTROL_ENTITY) == "number.umluft_unten_stufe"
    )
    reconf_unten = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": unten_sub.subentry_id,
        },
    )
    res_unten_plug = await hass.config_entries.subentries.async_configure(
        str(reconf_unten["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "number.umluft_unten_stufe",
            CONF_BINDING_NAME: "Umluft unten",
            CONF_BINDING_POWER_SWITCH: "switch.umluft_unten_plug",
        },
    )
    assert res_unten_plug["type"] is FlowResultType.ABORT
    assert res_unten_plug["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()

    stored_circ_after_unten = [
        b.control
        for b in iter_stored_device_bindings(entry.data)
        if b.role is ActuatorRole.CIRCULATION_FAN
    ]
    assert stored_circ_after_unten == [
        "number.umluft_oben_stufe",
        "number.umluft_unten_stufe",
    ]

    # 3) Add Device Binding for Abluft with its separate smart plug (power_sensor left blank!).
    init_abluft = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    res_abluft = await hass.config_entries.subentries.async_configure(
        str(init_abluft["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "number.abluft_stufe",
            CONF_BINDING_NAME: "Abluft",
            CONF_BINDING_POWER_SWITCH: "switch.abluft_plug",
        },
    )
    assert res_abluft["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Verify adapter graph: exactly 3 unified SwitchedPowerAdapter(AcInfinityUisAdapter) instances!
    coord = entry.runtime_data.coordinator
    assert set(coord.adapters) == {
        "number.abluft_stufe",
        "number.umluft_oben_stufe",
        "number.umluft_unten_stufe",
    }
    for ctrl_id, expected_name, expected_mode, expected_sw, expected_pw in (
        (
            "number.umluft_oben_stufe",
            "Umluft oben",
            "select.umluft_oben_modus",
            "switch.umluft_oben_plug",
            "sensor.umluft_oben_plug_power",
        ),
        (
            "number.umluft_unten_stufe",
            "Umluft unten",
            "select.umluft_unten_modus",
            "switch.umluft_unten_plug",
            "sensor.umluft_unten_plug_power",
        ),
        (
            "number.abluft_stufe",
            "Abluft",
            "select.abluft_modus",
            "switch.abluft_plug",
            "sensor.abluft_plug_power",
        ),
    ):
        adapter = coord.adapters[ctrl_id]
        assert isinstance(adapter, SwitchedPowerAdapter)
        assert isinstance(adapter.control_adapter, AcInfinityUisAdapter)
        assert adapter.display_name == expected_name
        assert adapter.mode_entity_id == expected_mode
        assert adapter.power_switch_entity_id == expected_sw
        assert adapter.power_sensor_entity_id == expected_pw

    # 4) Verify Settings Hub groups & hardware_wiring summary!
    catalog = build_settings_catalog_response(hass, growbox="Real Growbox", language="en")
    assert_matches_typeddict(catalog, SettingsCatalogPayload, label="real_growbox_catalog")
    box = catalog["growboxes"][0]
    groups_by_key = {g["key"]: g for g in box["groups"]}

    # Exhaust group shows resolved cross-device binding + custom name + auto-discovered mode & power!
    exh_rows = {r["key"]: r for r in groups_by_key["exhaust"]["rows"]}
    assert exh_rows["exhaust_fan"]["label"] == "Abluft"
    assert "number.abluft_stufe" in exh_rows["exhaust_fan"]["keywords"]
    assert "select.abluft_modus" in exh_rows["exhaust_fan"]["keywords"]
    assert "switch.abluft_plug" in exh_rows["exhaust_fan"]["keywords"]
    assert "sensor.abluft_plug_power" in exh_rows["exhaust_fan"]["keywords"]

    # Circulation group renders ONE dedicated unified row per physical fan!
    circ_fan_rows = [
        r for r in groups_by_key["circulation"]["rows"] if r["key"] == "circulation_fans"
    ]
    assert [r["id"] for r in circ_fan_rows] == [
        f"{entry.entry_id}:circulation_fan:0",
        f"{entry.entry_id}:circulation_fan:1",
    ]
    assert [r["label"] for r in circ_fan_rows] == ["Umluft oben", "Umluft unten"]
    assert "switch.umluft_oben_plug" in circ_fan_rows[0]["keywords"]
    assert "select.umluft_oben_modus" in circ_fan_rows[0]["keywords"]
    assert "sensor.umluft_oben_plug_power" in circ_fan_rows[0]["keywords"]
    assert "switch.umluft_unten_plug" in circ_fan_rows[1]["keywords"]
    assert "select.umluft_unten_modus" in circ_fan_rows[1]["keywords"]
    assert "sensor.umluft_unten_plug_power" in circ_fan_rows[1]["keywords"]

    # Hardware wiring summary marks all 3 cross-device bindings with cross_device=True and zero ambiguities!
    wiring = box["hardware_wiring"]
    assert_matches_typeddict(wiring, SettingsHardwareWiringSummary, label="real_growbox_wiring")
    assert wiring["ambiguous_group_count"] == 0
    assert "ambiguous_groups" not in wiring
    by_ctrl = {b["control_entity_id"]: b for b in wiring["bindings"]}
    assert by_ctrl["number.umluft_oben_stufe"]["cross_device"] is True
    assert by_ctrl["number.umluft_unten_stufe"]["cross_device"] is True
    assert by_ctrl["number.abluft_stufe"]["cross_device"] is True

    # 5) Verify Regulated Devices payload surfaces mode_select, power_switch, power_switch_is_on, power_w!
    overview = build_actuator_overview_response(hass, growbox="Real Growbox", language="en")
    assert_matches_typeddict(overview, ActuatorOverviewPayload, label="real_growbox_overview")
    devs_by_id = {d["actuator_id"]: d for d in overview["devices"]}
    oben_row = devs_by_id["number.umluft_oben_stufe"]
    assert oben_row["name"] == "Umluft oben"
    assert oben_row["mode_select_entity_id"] == "select.umluft_oben_modus"
    assert oben_row["power_switch_entity_id"] == "switch.umluft_oben_plug"
    assert oben_row["power_switch_is_on"] is True
    assert oben_row["power_w"] == 11.5
    assert oben_row["power_sensor_entity_id"] == "sensor.umluft_oben_plug_power"
    assert oben_row["is_unavailable"] is False

    # 6) Unpowered smart-plug fault honesty: turning plug OFF while downstream AC Infinity goes unavailable
    # must NOT raise actuator_unavailable!
    hass.states.async_set("switch.umluft_oben_plug", STATE_OFF)
    hass.states.async_set("number.umluft_oben_stufe", STATE_UNAVAILABLE)
    hass.states.async_set("select.umluft_oben_modus", STATE_UNAVAILABLE)

    reasons_off, entities_off, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=coord.adapters,
        domain_arbiter=_NoopArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_ok_tick(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert "actuator_unavailable" not in reasons_off
    assert "number.umluft_oben_stufe" not in entities_off
    assert "select.umluft_oben_modus" not in entities_off

    overview_off = build_actuator_overview_response(hass, growbox="Real Growbox", language="en")
    oben_off = next(
        d for d in overview_off["devices"] if d["actuator_id"] == "number.umluft_oben_stufe"
    )
    assert oben_off["is_unavailable"] is False
    assert oben_off["actual_is_on"] is False
    assert oben_off["power_switch_is_on"] is False

    # When smart plug turns ON while downstream is STILL unavailable -> genuine fault IS raised!
    hass.states.async_set("switch.umluft_oben_plug", STATE_ON)
    reasons_on, entities_on, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=coord.adapters,
        domain_arbiter=_NoopArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_ok_tick(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert "actuator_unavailable" in reasons_on
    assert "number.umluft_oben_stufe" in entities_on
    assert "select.umluft_oben_modus" in entities_on

    overview_on_fault = build_actuator_overview_response(
        hass, growbox="Real Growbox", language="en"
    )
    oben_on_fault = next(
        d for d in overview_on_fault["devices"] if d["actuator_id"] == "number.umluft_oben_stufe"
    )
    assert oben_on_fault["is_unavailable"] is True
    assert oben_on_fault["power_switch_is_on"] is True

    # When the smart plug itself becomes unavailable -> genuine fault + power_switch_is_on=None!
    hass.states.async_set("switch.umluft_oben_plug", STATE_UNAVAILABLE)
    reasons_plug_down, entities_plug_down, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=coord.adapters,
        domain_arbiter=_NoopArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_ok_tick(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert "actuator_unavailable" in reasons_plug_down
    assert "switch.umluft_oben_plug" in entities_plug_down

    overview_plug_down = build_actuator_overview_response(
        hass, growbox="Real Growbox", language="en"
    )
    oben_plug_down = next(
        d for d in overview_plug_down["devices"] if d["actuator_id"] == "number.umluft_oben_stufe"
    )
    assert oben_plug_down["is_unavailable"] is True
    assert oben_plug_down["power_switch_is_on"] is None


async def test_device_binding_rejects_genuine_conflicts_and_non_absorbable_circ_fans(
    hass: HomeAssistant,
) -> None:
    """Genuine conflicts (light/exhaust/appliances/irrigation/lung room/claimed fan) are rejected."""
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")

    sibling_entry = make_growbox_entry(
        name="Other Tent",
        subentries_data=[
            {
                "subentry_id": "sub_other_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Other Pump",
                "unique_id": "irrigation_zone:other_pump",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Other Pump",
                        CONF_IRRIGATION_ACTUATOR: "switch.other_tent_pump",
                    }
                ),
            }
        ],
    )
    entry = make_growbox_entry(
        name="Conflict Tent",
        device_bindings=[
            {"role": "grow_light", "control": "switch.grow_light_sw"},
            {"role": "exhaust_fan", "control": "switch.exhaust_sw"},
            {"role": "humidifier", "control": "switch.humidifier_sw"},
            {"role": "circulation_fan", "control": "number.circ_main"},
            {"role": "circulation_fan", "control": "switch.circ_claimed"},
            {
                "role": "circulation_fan",
                "control": "switch.circ_with_sensor",
                "power_sensor": "sensor.circ_w",
            },
            {"role": "circulation_fan", "control": "switch.circ_plain"},
        ],
        subentries_data=[
            {
                "subentry_id": "sub_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "irrigation_zone:zone_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone 1",
                        CONF_IRRIGATION_ACTUATOR: "switch.irr_valve",
                    }
                ),
            },
            {
                "subentry_id": "sub_lr",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Room",
                "unique_id": "lung_room:room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                        CONF_ROOM_VENTILATION_ENTITY: "switch.lr_vent",
                    }
                ),
            },
            {
                "subentry_id": "sub_bind_claimed",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Claimed Fan",
                "unique_id": "device_binding:switch_circ_claimed",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "switch.circ_claimed",
                        CONF_BINDING_NAME: "Claimed Fan",
                    }
                ),
            },
            {
                "subentry_id": "sub_bind_other_aux",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Other Binding",
                "unique_id": "device_binding:number_other_fan",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "number.other_fan",
                        CONF_BINDING_POWER_SWITCH: "switch.other_binding_aux",
                    }
                ),
            },
            {
                "subentry_id": "sub_bind_blank_ctrl",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Blank Ctrl",
                "unique_id": "device_binding:blank",
                "data": MappingProxyType({CONF_BINDING_NAME: "Blank"}),
            },
        ],
    )
    sibling_entry.add_to_hass(hass)
    entry.add_to_hass(hass)

    # Only switch.circ_plain is eligible to be absorbed into number.circ_main!
    assert absorbable_circulation_fan_controls(
        entry, owner_control="number.circ_main"
    ) == frozenset({"switch.circ_plain"})
    # When excluding sub_bind_claimed (e.g. reconfiguring it), switch.circ_claimed is not self-owner.
    assert "switch.circ_claimed" in absorbable_circulation_fan_controls(
        entry,
        owner_control="number.circ_main",
        exclude_subentry_id="sub_bind_claimed",
    )

    init_res = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    flow_id = str(init_res["flow_id"])

    # Empty submission (all 4 optional fields blank) still rejected with wiring_slot_required.
    empty_res = await hass.config_entries.subentries.async_configure(
        flow_id,
        {CONF_BINDING_CONTROL_ENTITY: "number.circ_main"},
    )
    assert empty_res.get("errors") == {"base": "wiring_slot_required"}

    for conflicting_switch in (
        "switch.grow_light_sw",
        "switch.exhaust_sw",
        "switch.humidifier_sw",
        "switch.irr_valve",
        "switch.lr_vent",
        "switch.circ_claimed",
        "switch.circ_with_sensor",
        "switch.other_binding_aux",
        "switch.other_tent_pump",
    ):
        err_res = await hass.config_entries.subentries.async_configure(
            flow_id,
            {
                CONF_BINDING_CONTROL_ENTITY: "number.circ_main",
                CONF_BINDING_POWER_SWITCH: conflicting_switch,
            },
        )
        assert err_res.get("errors") == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}, (
            f"Expected conflict for {conflicting_switch}"
        )

    # Direct defensive check: _before_commit is a safe no-op when control is missing or not absorbable.
    flow = DeviceBindingSubentryFlow()
    flow.hass = hass
    flow._before_commit(entry, {}, subentry=None)
    flow._before_commit(
        entry,
        {
            CONF_BINDING_CONTROL_ENTITY: "number.circ_main",
            CONF_BINDING_POWER_SWITCH: "switch.unrelated_plug",
        },
        subentry=None,
    )


async def test_settings_hub_simple_vs_ambiguous_and_cross_device_matrix(
    hass: HomeAssistant,
) -> None:
    """Simple fans stay compact; ambiguous groups surface inline warnings; cross_device is exact."""
    ext_entry = MockConfigEntry(domain="external_hw", title="HW")
    ext_entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    dev_same = _register_external_device(hass, ext_entry, "same_device_plug", "Same Device")
    dev_light = _register_external_device(hass, ext_entry, "light_device", "Light Device")
    dev_ambig = _register_external_device(hass, ext_entry, "ambig_hub", "Ambig Hub")

    # Same-device smart plug (control + power sensor on ONE HA device -> cross_device omitted!).
    ent_reg.async_get_or_create(
        "switch",
        "tasmota",
        "same_hum_sw",
        suggested_object_id="same_hum",
        device_id=dev_same,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "tasmota",
        "same_hum_w",
        suggested_object_id="same_hum_power",
        device_id=dev_same,
        original_device_class=SensorDeviceClass.POWER,
        unit_of_measurement="W",
    )
    # Mix of device-backed grow light + standalone (unregistered) power switch -> cross_device=True!
    ent_reg.async_get_or_create(
        "number",
        "external_hw",
        "led_dim_uid",
        suggested_object_id="led_dim",
        device_id=dev_light,
    )
    # Ambiguous circulation hub: 2 speed numbers + 1 mode select on same HA device.
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "amb_a",
        suggested_object_id="amb_a",
        device_id=dev_ambig,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "amb_b",
        suggested_object_id="amb_b",
        device_id=dev_ambig,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "amb_mode",
        suggested_object_id="amb_mode",
        device_id=dev_ambig,
    )

    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("switch.same_hum", STATE_ON)
    hass.states.async_set("sensor.same_hum_power", "22.0", {"unit_of_measurement": "W"})
    hass.states.async_set("number.led_dim", "5", {"min": 0, "max": 10})
    hass.states.async_set("switch.standalone_led_plug", STATE_ON)
    hass.states.async_set("switch.simple_circ", STATE_ON)
    hass.states.async_set("number.amb_a", "3", {"min": 0, "max": 10})
    hass.states.async_set("number.amb_b", "3", {"min": 0, "max": 10})
    hass.states.async_set("select.amb_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})

    # 1) Simple single-entity tent: compact circulation row, no optional keys on simple actuators!
    simple_entry = make_growbox_entry(
        name="Simple Tent",
        humidifier="switch.same_hum",
        circulation_fans=("switch.simple_circ",),
        operating_mode="advisor",
    )
    simple_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(simple_entry.entry_id)
    await hass.async_block_till_done()

    simple_cat = build_settings_catalog_response(hass, growbox="Simple Tent", language="en")
    simple_box = simple_cat["growboxes"][0]
    simple_groups = {g["key"]: g for g in simple_box["groups"]}
    simple_circ_rows = simple_groups["circulation"]["rows"]
    assert len(simple_circ_rows) == 1
    assert simple_circ_rows[0]["id"] == f"{simple_entry.entry_id}:circulation_fans"
    assert "effective_hint" not in simple_circ_rows[0]

    # Humidifier auto-discovered same-device power sensor appears in Appliances group, cross_device omitted!
    app_rows = {r["key"]: r for r in simple_groups["appliances"]["rows"]}
    assert "sensor.same_hum_power" in app_rows["humidifier"]["keywords"]
    simple_wiring = simple_box["hardware_wiring"]
    assert simple_wiring["ambiguous_group_count"] == 0
    assert "ambiguous_groups" not in simple_wiring
    by_ctrl = {b["control_entity_id"]: b for b in simple_wiring["bindings"]}
    assert "cross_device" not in by_ctrl["switch.same_hum"]
    assert "cross_device" not in by_ctrl["switch.simple_circ"]

    # Simple single-entity actuator omits optional unified-wiring fields on ActuatorOverviewDevice.
    simple_overview = build_actuator_overview_response(hass, growbox="Simple Tent", language="en")
    simple_dev = next(
        d for d in simple_overview["devices"] if d["actuator_id"] == "switch.simple_circ"
    )
    assert "mode_select_entity_id" not in simple_dev
    assert "power_switch_entity_id" not in simple_dev
    assert "power_switch_is_on" not in simple_dev

    # 2) Ambiguous circulation group + mixed device-backed/standalone grow light + named rich fan!
    ambig_entry = make_growbox_entry(
        name="Ambig Tent",
        grow_light="number.led_dim",
        grow_light_power_switch="switch.standalone_led_plug",
        circulation_fans=("number.amb_a", "number.amb_b", "select.amb_mode"),
        subentries_data=[
            {
                "subentry_id": "sub_light_name",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Main Quantum Board",
                "unique_id": "device_binding:number_led_dim",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "number.led_dim",
                        CONF_BINDING_NAME: "Main Quantum Board",
                    }
                ),
            }
        ],
        operating_mode="advisor",
    )
    ambig_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(ambig_entry.entry_id)
    await hass.async_block_till_done()

    ambig_cat = build_settings_catalog_response(hass, growbox="Ambig Tent", language="en")
    assert_matches_typeddict(ambig_cat, SettingsCatalogPayload, label="ambig_tent_catalog")
    ambig_box = ambig_cat["growboxes"][0]
    ambig_groups = {g["key"]: g for g in ambig_box["groups"]}

    # Light group shows custom binding name + cross-device standalone power switch!
    light_row = next(
        r for r in ambig_groups["light_photoperiod"]["rows"] if r["key"] == "grow_light"
    )
    assert light_row["label"] == "Main Quantum Board"
    assert "switch.standalone_led_plug" in light_row["keywords"]

    # Compact circulation row surfaces inline warn hint about ambiguous same-device entities!
    compact_circ_row = next(
        r for r in ambig_groups["circulation"]["rows"] if r["key"] == "circulation_fans"
    )
    assert compact_circ_row.get("effective_tone") == "warn"
    assert "3" in (compact_circ_row.get("effective_hint") or "")

    # Wiring summary reports cross_device=True on mixed device/standalone light + ambiguous_groups detail!
    ambig_wiring = ambig_box["hardware_wiring"]
    assert ambig_wiring["ambiguous_group_count"] == 1
    assert ambig_wiring["ambiguous_groups"] == [
        {
            "role": "circulation_fan",
            "role_label": "Circulation fan",
            "entity_ids": ["number.amb_a", "number.amb_b", "select.amb_mode"],
            "reason": "multiple_controls",
        }
    ]
    ambig_by_ctrl = {b["control_entity_id"]: b for b in ambig_wiring["bindings"]}
    assert ambig_by_ctrl["number.led_dim"]["cross_device"] is True

    # Adding a custom name on number.amb_a switches Circulation group to per-fan rows while keeping warn hint!
    hass.config_entries.async_add_subentry(
        ambig_entry,
        config_entries.ConfigSubentry(
            subentry_id="sub_amb_a_name",
            subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
            title="Hub Fan A",
            unique_id="device_binding:number_amb_a",
            data=MappingProxyType(
                {
                    CONF_BINDING_CONTROL_ENTITY: "number.amb_a",
                    CONF_BINDING_NAME: "Hub Fan A",
                }
            ),
        ),
    )
    rich_ambig_cat = build_settings_catalog_response(hass, growbox="Ambig Tent", language="en")
    rich_circ_rows = [
        r
        for r in {g["key"]: g for g in rich_ambig_cat["growboxes"][0]["groups"]}["circulation"][
            "rows"
        ]
        if r["key"] == "circulation_fans"
    ]
    assert rich_circ_rows[0]["label"] == "Hub Fan A"
    assert rich_circ_rows[0].get("effective_tone") == "warn"
    assert "3" in (rich_circ_rows[0].get("effective_hint") or "")
    assert "effective_hint" not in rich_circ_rows[1]


def test_hardware_adapter_unavailable_entity_ids_normalizes_and_dedupes(
    hass: HomeAssistant,
) -> None:
    """Base HardwareAdapter.unavailable_entity_ids ignores blanks, deduplicates, and checks state."""
    hass.states.async_set("switch.ok_plug", STATE_ON)
    hass.states.async_set("switch.down_plug", STATE_UNKNOWN)

    ok_adapter = SwitchActuatorAdapter(
        hass,
        entity_id="switch.ok_plug",
        actuator_id="switch.ok_plug",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert ok_adapter.unavailable_entity_ids() == ()

    down_adapter = SwitchActuatorAdapter(
        hass,
        entity_id="switch.down_plug",
        actuator_id="switch.down_plug",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert down_adapter.unavailable_entity_ids() == ("switch.down_plug",)

    # Exercise blank & duplicate watched_entity_ids handling in base implementation.
    class _PaddedSwitchAdapter(SwitchActuatorAdapter):
        @property
        def watched_entity_ids(self) -> tuple[str, ...]:
            return ("", "   ", "SWITCH.DOWN_PLUG", "switch.down_plug", "switch.ok_plug")

    padded = _PaddedSwitchAdapter(
        hass,
        entity_id="switch.down_plug",
        actuator_id="switch.down_plug",
        role=ActuatorRole.CIRCULATION_FAN,
    )
    assert padded.unavailable_entity_ids() == ("switch.down_plug",)

    # Sanity check: resolve_tent_bindings with empty bindings returns empty resolution cleanly.
    res = resolve_tent_bindings(hass, data={}, options={})
    assert res.bindings == ()
    assert res.ambiguous_groups == ()
