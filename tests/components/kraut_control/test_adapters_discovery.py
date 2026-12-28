"""Unit tests for Home Assistant entity-registry discovery and tent binding resolution."""

from __future__ import annotations

from types import MappingProxyType

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters.discovery import (
    discover_device_power_sensor,
    discover_shared_power_ids,
    discover_uis_mode_select,
    resolve_tent_bindings,
)
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SWITCH,
    CONF_DEVICE_BINDINGS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    DEFAULT_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import ActuatorRole


def _make_device(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    identifier: tuple[str, str],
    name: str,
) -> dr.DeviceEntry:
    dev_reg = dr.async_get(hass)
    return dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={identifier},
        name=name,
    )


async def test_discover_uis_mode_select_input_validation_and_registry_guards(
    hass: HomeAssistant,
) -> None:
    """Verify input validation, disabled/hidden handling, capabilities fallback, and port guards."""
    entry = MockConfigEntry(domain="ac_infinity", title="Discovery Fixture")
    entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    # Malformed, blank, non-number, unregistered, and device-less entities return None
    for bad_id in ("", "   ", "no_dot", "number.", ".no_domain", "fan.circ_1", "number.missing"):
        assert discover_uis_mode_select(hass, bad_id) is None

    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "orphan_speed",
        suggested_object_id="orphan_on_power",
    )
    assert discover_uis_mode_select(hass, "number.orphan_on_power") is None

    # Disabled sibling select is ignored; hidden sibling select is still discovered
    dev_vis = _make_device(hass, entry, ("ac_infinity", "vis_dev"), "Visibility Dev")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "vis_speed",
        suggested_object_id="vis_fan_on_power",
        device_id=dev_vis.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "vis_disabled_mode",
        suggested_object_id="vis_fan_disabled_mode",
        device_id=dev_vis.id,
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "vis_hidden_mode",
        suggested_object_id="vis_fan_mode",
        device_id=dev_vis.id,
        hidden_by=er.RegistryEntryHider.INTEGRATION,
    )
    hass.states.async_set(
        "select.vis_fan_mode",
        "On",
        {"options": ("Off", "On", "Auto", None, "  ", 42)},
    )
    # Case-insensitive and whitespace-padded lookup succeeds
    assert discover_uis_mode_select(hass, " NUMBER.VIS_FAN_ON_POWER ") == "select.vis_fan_mode"

    # Cold-boot capabilities fallback works even on non-ac_infinity platforms and blank live options
    dev_cap = _make_device(hass, entry, ("mqtt", "mqtt_uis"), "MQTT UIS Bridge")
    ent_reg.async_get_or_create(
        "number",
        "mqtt",
        "mqtt_spd",
        suggested_object_id="bridge_fan_speed",
        device_id=dev_cap.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "mqtt",
        "mqtt_mod",
        suggested_object_id="bridge_fan_mode",
        device_id=dev_cap.id,
        capabilities={"options": ["Off", "On", "Schedule"]},
    )
    ent_reg.async_get_or_create(
        "select",
        "mqtt",
        "mqtt_non_uis",
        suggested_object_id="bridge_fan_unit",
        device_id=dev_cap.id,
        capabilities={"options": ["On", "Off", "Manual"]},
    )
    # Malformed live options attribute falls back cleanly to persisted capabilities
    hass.states.async_set("select.bridge_fan_mode", "unknown", {"options": "not-a-list"})
    assert discover_uis_mode_select(hass, "number.bridge_fan_speed") == "select.bridge_fan_mode"

    # Non-ac_infinity select without live or persisted options is rejected
    dev_plain = _make_device(hass, entry, ("esphome", "esp_no_opts"), "ESP No Opts")
    ent_reg.async_get_or_create(
        "number",
        "esphome",
        "esp_spd",
        suggested_object_id="esp_fan_speed",
        device_id=dev_plain.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "esphome",
        "esp_mod",
        suggested_object_id="esp_fan_mode",
        device_id=dev_plain.id,
    )
    assert discover_uis_mode_select(hass, "number.esp_fan_speed") is None

    # Single-number fallback refuses cross-wiring when explicit port tokens conflict (e.g.
    # port 1 speed disabled and port 2 mode disabled on a multi-port hub)
    dev_xport = _make_device(hass, entry, ("ac_infinity", "xport_hub"), "Disabled Sibling Hub")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "xport_p2_spd",
        suggested_object_id="hub_port_2_on_power",
        device_id=dev_xport.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "xport_p1_mod",
        suggested_object_id="hub_port_1_active_mode",
        device_id=dev_xport.id,
    )
    assert discover_uis_mode_select(hass, "number.hub_port_2_on_power") is None


async def test_discover_uis_mode_select_stem_unique_id_and_port_matching(
    hass: HomeAssistant,
) -> None:
    """Verify exact-vs-prefix stems, unique_id stems, and EN/DE multi-port token matching."""
    entry = MockConfigEntry(domain="ac_infinity", title="Multi-Port Match")
    entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    # 1) Exact stem match beats loose "<prefix>_" sibling ("fan" vs "fan_2")
    dev_exact = _make_device(hass, entry, ("ac_infinity", "exact_vs_prefix"), "Exact vs Prefix")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "evp_1",
        suggested_object_id="tent_fan_speed",
        device_id=dev_exact.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "evp_2",
        suggested_object_id="tent_fan_2_speed",
        device_id=dev_exact.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "evp_m1",
        suggested_object_id="tent_fan_mode",
        device_id=dev_exact.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "evp_m2",
        suggested_object_id="tent_fan_2_mode",
        device_id=dev_exact.id,
    )
    assert discover_uis_mode_select(hass, "number.tent_fan_speed") == "select.tent_fan_mode"
    assert discover_uis_mode_select(hass, "number.tent_fan_2_speed") == "select.tent_fan_2_mode"

    # 2) Loose "<prefix>_" fallback matches unrecognized suffix, and rejects ambiguous twins
    dev_loose = _make_device(hass, entry, ("ac_infinity", "loose_prefix"), "Loose Prefix")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "lp_a",
        suggested_object_id="alpha_geschwindigkeit",
        device_id=dev_loose.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "lp_b",
        suggested_object_id="beta_stufe",
        device_id=dev_loose.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "lp_a_sel",
        suggested_object_id="alpha_custom_ctl",
        device_id=dev_loose.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "lp_b_sel1",
        suggested_object_id="beta_custom_1",
        device_id=dev_loose.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "lp_b_sel2",
        suggested_object_id="beta_custom_2",
        device_id=dev_loose.id,
    )
    for sel in ("select.alpha_custom_ctl", "select.beta_custom_1", "select.beta_custom_2"):
        hass.states.async_set(sel, "On", {"options": ["Off", "On", "VPD"]})
    assert discover_uis_mode_select(hass, "number.alpha_geschwindigkeit") == (
        "select.alpha_custom_ctl"
    )
    assert discover_uis_mode_select(hass, "number.beta_stufe") is None

    # 3) Ambiguous exact stem (2 exact matches) does not fall back to loose prefix
    dev_dup_exact = _make_device(hass, entry, ("ac_infinity", "dup_exact"), "Dup Exact")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "de_n1",
        suggested_object_id="twin_speed",
        device_id=dev_dup_exact.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "de_n2",
        suggested_object_id="other_speed",
        device_id=dev_dup_exact.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "de_m1",
        suggested_object_id="twin_mode",
        device_id=dev_dup_exact.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "de_m2",
        suggested_object_id="twin_modus",
        device_id=dev_dup_exact.id,
    )
    assert discover_uis_mode_select(hass, "number.twin_speed") is None

    # 4) Case-insensitive unique_id stem matching, empty/suffix-only unique_ids, and port tokens
    dev_uid_port = _make_device(hass, entry, ("ac_infinity", "uid_and_port"), "UID and Port")
    # Case-insensitive unique_id stem match
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "CTRL_A_ON_POWER_LEVEL",
        suggested_object_id="renamed_left",
        device_id=dev_uid_port.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "ctrl_a_active_mode",
        suggested_object_id="renamed_sel_left",
        device_id=dev_uid_port.id,
    )
    # Empty unique_id and object_id starting directly with "port_1" (leading dot boundary)
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "",
        suggested_object_id="port_1_dimmer",
        device_id=dev_uid_port.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "mac:port:01:sel",
        suggested_object_id="custom_sel_p1",
        device_id=dev_uid_port.id,
    )
    # Suffix-only unique_id ("_on_power_level") must not match another suffix-only unique_id
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "_on_power_level",
        suggested_object_id="transport_1_dimmer",
        device_id=dev_uid_port.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "_mode",
        suggested_object_id="port_1a_custom",
        device_id=dev_uid_port.id,
    )
    # Ambiguous multi-port token in one identifier ("port_1_to_port_2") returns None
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "hub_port_1_to_port_2",
        suggested_object_id="cross_port_num",
        device_id=dev_uid_port.id,
    )
    # German multi-channel token (anschluss_3 <-> kanal:03)
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "dev_anschluss_3_ctl",
        suggested_object_id="abluft_custom",
        device_id=dev_uid_port.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "dev:kanal:03:opt",
        suggested_object_id="sel_abluft_custom",
        device_id=dev_uid_port.id,
    )
    # Ambiguous port match (two candidates on port 4) returns None
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "dev_ausgang_4_num",
        suggested_object_id="four_num",
        device_id=dev_uid_port.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "dev_socket_4_a",
        suggested_object_id="four_sel_a",
        device_id=dev_uid_port.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "dev_steckdose_4_b",
        suggested_object_id="four_sel_b",
        device_id=dev_uid_port.id,
    )
    for sel in (
        "select.renamed_sel_left",
        "select.custom_sel_p1",
        "select.port_1a_custom",
        "select.sel_abluft_custom",
        "select.four_sel_a",
        "select.four_sel_b",
    ):
        hass.states.async_set(sel, "On", {"options": ["Off", "On", "Auto"]})

    assert discover_uis_mode_select(hass, "number.renamed_left") == "select.renamed_sel_left"
    assert discover_uis_mode_select(hass, "number.port_1_dimmer") == "select.custom_sel_p1"
    assert discover_uis_mode_select(hass, "number.transport_1_dimmer") is None
    assert discover_uis_mode_select(hass, "number.cross_port_num") is None
    assert discover_uis_mode_select(hass, "number.abluft_custom") == "select.sel_abluft_custom"
    assert discover_uis_mode_select(hass, "number.four_num") is None


async def test_discover_device_power_sensor_device_class_units_and_multi_outlet(
    hass: HomeAssistant,
) -> None:
    """Verify power-sensor discovery across device_class, unit filters, fallbacks, and ports."""
    entry = MockConfigEntry(domain="shelly", title="Power Fixture")
    entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    # Invalid / unregistered / device-less entity IDs return None
    for bad_id in ("", "   ", "no_dot", "switch.", "switch.missing"):
        assert discover_device_power_sensor(hass, bad_id) is None
    ent_reg.async_get_or_create("switch", "shelly", "orphan_sw", suggested_object_id="orphan_plug")
    assert discover_device_power_sensor(hass, "switch.orphan_plug") is None

    # 1) Explicit POWER class wins over unit-only sibling; unsupported units and disabled ignored
    dev_plug = _make_device(hass, entry, ("shelly", "smart_plug"), "Smart Plug")
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "plug_sw",
        suggested_object_id="plug_main",
        device_id=dev_plug.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "plug_disabled_pw",
        suggested_object_id="plug_disabled_power",
        device_id=dev_plug.id,
        original_device_class=SensorDeviceClass.POWER,
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "plug_btu_pw",
        suggested_object_id="plug_btu_power",
        device_id=dev_plug.id,
        original_device_class=SensorDeviceClass.POWER,
        unit_of_measurement="BTU/h",
    )
    # User override of device_class from POWER to ENERGY excludes the sensor
    overridden = ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "plug_overridden",
        suggested_object_id="plug_overridden_energy",
        device_id=dev_plug.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    ent_reg.async_update_entity(overridden.entity_id, device_class=SensorDeviceClass.ENERGY)
    # Unclassified watt sensor should not cause ambiguity when an explicit POWER sensor exists
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "plug_diag_w",
        suggested_object_id="plug_overload_limit",
        device_id=dev_plug.id,
        unit_of_measurement="W",
    )
    # Hidden explicit POWER sensor with mixed-case state device_class + whitespace live unit
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "plug_real_pw",
        suggested_object_id="plug_actual_watt",
        device_id=dev_plug.id,
        unit_of_measurement="kW",
        hidden_by=er.RegistryEntryHider.USER,
    )
    hass.states.async_set(
        "sensor.plug_actual_watt",
        "0.12",
        {"device_class": "Power", "unit_of_measurement": "   "},
    )
    assert discover_device_power_sensor(hass, " SWITCH.PLUG_MAIN ") == "sensor.plug_actual_watt"
    # Self-exclusion: querying the power sensor itself does not return itself, falls back to diag
    assert (
        discover_device_power_sensor(hass, "sensor.plug_actual_watt")
        == "sensor.plug_overload_limit"
    )

    # 2) Unit-only fallback (device_class=None + W/mW/MW) and non-string state attributes
    dev_legacy = _make_device(hass, entry, ("tasmota", "legacy_plug"), "Legacy Plug")
    ent_reg.async_get_or_create(
        "switch",
        "tasmota",
        "leg_sw",
        suggested_object_id="legacy_relay",
        device_id=dev_legacy.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "tasmota",
        "leg_bad_attr",
        suggested_object_id="legacy_bad_sensor",
        device_id=dev_legacy.id,
    )
    hass.states.async_set(
        "sensor.legacy_bad_sensor",
        "5.0",
        {"device_class": 123, "unit_of_measurement": True},
    )
    ent_reg.async_get_or_create(
        "sensor",
        "tasmota",
        "leg_kwh",
        suggested_object_id="legacy_energy",
        device_id=dev_legacy.id,
        unit_of_measurement="kWh",
    )
    ent_reg.async_get_or_create(
        "sensor",
        "tasmota",
        "leg_mw",
        suggested_object_id="legacy_draw",
        device_id=dev_legacy.id,
    )
    hass.states.async_set("sensor.legacy_draw", "12500", {"unit_of_measurement": "mW"})
    assert discover_device_power_sensor(hass, "switch.legacy_relay") == "sensor.legacy_draw"

    # 3) Multi-outlet strip: exact stem beats "<prefix>_" and DE suffixes match cleanly
    dev_strip = _make_device(hass, entry, ("shelly", "de_strip"), "DE Strip")
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "ds_1",
        suggested_object_id="leiste_relais",
        device_id=dev_strip.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "ds_2",
        suggested_object_id="leiste_2_steckdose",
        device_id=dev_strip.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "ds_p1",
        suggested_object_id="leiste_aktuelle_leistung",
        device_id=dev_strip.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "ds_p2",
        suggested_object_id="leiste_2_leistungsaufnahme",
        device_id=dev_strip.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    assert (
        discover_device_power_sensor(hass, "switch.leiste_relais")
        == "sensor.leiste_aktuelle_leistung"
    )
    assert (
        discover_device_power_sensor(hass, "switch.leiste_2_steckdose")
        == "sensor.leiste_2_leistungsaufnahme"
    )

    # 4) Sole power sensor with conflicting port returns None, while unported total sensor matches
    dev_port_guard = _make_device(hass, entry, ("shelly", "port_guard"), "Port Guard Strip")
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "pg_sw2",
        suggested_object_id="strip_outlet_2",
        device_id=dev_port_guard.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "pg_pw1",
        suggested_object_id="strip_outlet_1_power",
        device_id=dev_port_guard.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    assert discover_device_power_sensor(hass, "switch.strip_outlet_2") is None

    dev_total = _make_device(hass, entry, ("shelly", "total_strip"), "Total Strip")
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "tot_sw1",
        suggested_object_id="total_port_1",
        device_id=dev_total.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "tot_pw",
        suggested_object_id="total_strip_power",
        device_id=dev_total.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    assert discover_device_power_sensor(hass, "switch.total_port_1") == "sensor.total_strip_power"

    # 5) Device with zero power sensors returns None
    dev_empty = _make_device(hass, entry, ("shelly", "no_power"), "No Power")
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "np_sw",
        suggested_object_id="plain_switch",
        device_id=dev_empty.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "np_temp",
        suggested_object_id="plain_temp",
        device_id=dev_empty.id,
        original_device_class=SensorDeviceClass.TEMPERATURE,
    )
    assert discover_device_power_sensor(hass, "switch.plain_switch") is None


def test_discover_shared_power_ids_normalization_and_deduplication() -> None:
    """Verify case-insensitive shared-power detection and ignoring of blank/duplicate owners."""
    assert discover_shared_power_ids([]) == set()
    assert (
        discover_shared_power_ids(
            [
                ("switch.a", None),
                ("switch.b", ""),
                ("switch.c", "   "),
                ("", "sensor.p"),
                ("   ", "sensor.p"),
                ("climate.ac", "sensor.ac_w"),
                ("CLIMATE.AC", "sensor.ac_w"),
                ("switch.solo", "sensor.solo_w"),
            ]
        )
        == set()
    )
    shared = discover_shared_power_ids(
        [
            ("switch.out_1", "sensor.strip_w"),
            ("switch.out_2", " SENSOR.STRIP_W "),
        ]
    )
    assert "sensor.strip_w" in shared
    assert "SENSOR.STRIP_W" in shared


async def test_resolve_tent_bindings_same_device_grouping_and_subentries(
    hass: HomeAssistant,
) -> None:
    """Verify multi-port fan grouping, mixed controls, port-conflict guard, and subentry hygiene."""
    entry = MockConfigEntry(domain="ac_infinity", title="Grouping Fixture")
    entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    # 1) Multi-port fan.* and number.* devices + port-matched UIS mode selects group cleanly
    dev_fans = _make_device(hass, entry, ("ac_infinity", "dual_fan_uis"), "Dual Fan UIS")
    for port in (1, 2):
        ent_reg.async_get_or_create(
            "fan",
            "ac_infinity",
            f"df_p{port}_fan",
            suggested_object_id=f"clip_port_{port}_speed",
            device_id=dev_fans.id,
        )
        ent_reg.async_get_or_create(
            "select",
            "ac_infinity",
            f"df_p{port}_mode",
            suggested_object_id=f"clip_port_{port}_mode",
            device_id=dev_fans.id,
        )
        hass.states.async_set(
            f"select.clip_port_{port}_mode",
            "On",
            {"options": ["Off", "On", "Auto"]},
        )

    dev_uis_num = _make_device(hass, entry, ("ac_infinity", "uis_num_hub"), "UIS Number Hub")
    for port in (1, 2):
        ent_reg.async_get_or_create(
            "number",
            "ac_infinity",
            f"un_p{port}_spd",
            suggested_object_id=f"uis_port_{port}_on_power",
            device_id=dev_uis_num.id,
        )
        ent_reg.async_get_or_create(
            "select",
            "ac_infinity",
            f"un_p{port}_mode",
            suggested_object_id=f"uis_port_{port}_active_mode",
            device_id=dev_uis_num.id,
        )
        hass.states.async_set(
            f"select.uis_port_{port}_active_mode",
            "On",
            {"options": ["Off", "On", "VPD"]},
        )

    # Single control + single unrelated non-conflicting switch auto-pairs via single-slot fallback
    dev_solo_sw = _make_device(hass, entry, ("tuya", "solo_fan_sw"), "Solo Fan Switch")
    ent_reg.async_get_or_create(
        "fan",
        "tuya",
        "sf_fan",
        suggested_object_id="solo_clip",
        device_id=dev_solo_sw.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "tuya",
        "sf_sw",
        suggested_object_id="unrelated_mains_relay",
        device_id=dev_solo_sw.id,
    )

    # 2) Mixed device (1 number + 1 fan + 1 non-stem-matching UIS mode select):
    # number discovery matches the sole number control cleanly
    dev_mixed = _make_device(hass, entry, ("ac_infinity", "mixed_dev"), "Mixed Dev")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "mx_num",
        suggested_object_id="mx_bar_dimmer",
        device_id=dev_mixed.id,
    )
    ent_reg.async_get_or_create(
        "fan",
        "ac_infinity",
        "mx_fan",
        suggested_object_id="mx_aux_blower",
        device_id=dev_mixed.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "mx_sel",
        suggested_object_id="mx_controller_mode",
        device_id=dev_mixed.id,
    )
    hass.states.async_set("select.mx_controller_mode", "On", {"options": ["Off", "On", "VPD"]})

    # 3) Mixed-case entity IDs on same device group without KeyError
    dev_case = _make_device(hass, entry, ("esphome", "case_dev"), "Case Dev")
    ent_reg.async_get_or_create(
        "fan",
        "esphome",
        "cs_fan",
        suggested_object_id="case_clip",
        device_id=dev_case.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "esphome",
        "cs_sw",
        suggested_object_id="case_clip_power",
        device_id=dev_case.id,
    )

    # 4) Two primary controls without aux stay independent; pure switches stay independent
    dev_indep = _make_device(hass, entry, ("esphome", "indep_fans"), "Indep Fans")
    ent_reg.async_get_or_create(
        "fan",
        "esphome",
        "if_1",
        suggested_object_id="indep_a",
        device_id=dev_indep.id,
    )
    ent_reg.async_get_or_create(
        "fan",
        "esphome",
        "if_2",
        suggested_object_id="indep_b",
        device_id=dev_indep.id,
    )

    # 5) Subentries: orphaned, self-referencing, switch-on-switch, lung_room, and valve subentry
    orphan_sub = ConfigSubentry(
        subentry_id="01KRAUTORPHAN00000000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Orphan",
        unique_id="device_binding:fan_deleted",
        data=MappingProxyType(
            {
                CONF_BINDING_CONTROL_ENTITY: "fan.deleted_fan",
                CONF_BINDING_POWER_SWITCH: "switch.still_active_circ",
            }
        ),
    )
    self_ref_sub = ConfigSubentry(
        subentry_id="01KRAUTSELFREF0000000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Self Ref",
        unique_id="device_binding:fan_indep_a",
        data=MappingProxyType(
            {
                CONF_BINDING_CONTROL_ENTITY: "FAN.INDEP_A",
                CONF_BINDING_NAME: "Custom Indep A",
                CONF_BINDING_MODE_SELECT: "fan.indep_a",
            }
        ),
    )
    sw_on_sw_sub = ConfigSubentry(
        subentry_id="01KRAUTSWONSW00000000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Switch On Switch",
        unique_id="device_binding:switch_still_active",
        data=MappingProxyType(
            {
                CONF_BINDING_CONTROL_ENTITY: "switch.still_active_circ",
                CONF_BINDING_POWER_SWITCH: "switch.other_circ",
            }
        ),
    )
    valve_wiring_sub = ConfigSubentry(
        subentry_id="01KRAUTVALVEWIRING000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Valve Wiring",
        unique_id="device_binding:valve_z1",
        data=MappingProxyType(
            {
                CONF_BINDING_CONTROL_ENTITY: "valve.zone_1",
                CONF_BINDING_POWER_SWITCH: "switch.valve_relay",
            }
        ),
    )
    irr_sub = ConfigSubentry(
        subentry_id="01KRAUTIRRZ1000000000001",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1",
        unique_id="irrigation_zone:z1",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "valve.zone_1"}),
    )
    lung_sub = ConfigSubentry(
        subentry_id="01KRAUTLUNG0000000000000",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
        unique_id="lung_room:main",
        data=MappingProxyType({}),
    )
    empty_binding_sub = ConfigSubentry(
        subentry_id="01KRAUTEMPTYBIND00000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Blank Binding",
        unique_id="device_binding:blank",
        data=MappingProxyType({CONF_BINDING_CONTROL_ENTITY: "   "}),
    )
    empty_irr_sub = ConfigSubentry(
        subentry_id="01KRAUTEMPTYIRR000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Blank Zone",
        unique_id="irrigation_zone:blank",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: ""}),
    )

    res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "fan.clip_port_1_speed"},
                {"role": "circulation_fan", "control": "select.clip_port_1_mode"},
                {"role": "circulation_fan", "control": "fan.clip_port_2_speed"},
                {"role": "circulation_fan", "control": "select.clip_port_2_mode"},
                {"role": "circulation_fan", "control": "number.uis_port_1_on_power"},
                {"role": "circulation_fan", "control": "select.uis_port_1_active_mode"},
                {"role": "circulation_fan", "control": "number.uis_port_2_on_power"},
                {"role": "circulation_fan", "control": "select.uis_port_2_active_mode"},
                {"role": "circulation_fan", "control": "fan.solo_clip"},
                {"role": "circulation_fan", "control": "switch.unrelated_mains_relay"},
                {"role": "circulation_fan", "control": "number.mx_bar_dimmer"},
                {"role": "circulation_fan", "control": "fan.mx_aux_blower"},
                {"role": "circulation_fan", "control": "select.mx_controller_mode"},
                {"role": "circulation_fan", "control": "FAN.CASE_CLIP"},
                {"role": "circulation_fan", "control": "SWITCH.CASE_CLIP_POWER"},
                {"role": "circulation_fan", "control": "fan.indep_a"},
                {"role": "circulation_fan", "control": "fan.indep_b"},
                {"role": "circulation_fan", "control": "switch.still_active_circ"},
                {"role": "circulation_fan", "control": "switch.other_circ"},
                {"role": "circulation_fan", "control": "switch.valve_relay"},
            ]
        },
        options={},
        subentries=(
            orphan_sub,
            self_ref_sub,
            sw_on_sw_sub,
            valve_wiring_sub,
            irr_sub,
            lung_sub,
            empty_binding_sub,
            empty_irr_sub,
        ),
    )
    assert res.ambiguous_groups == ()
    by_ctrl = {b.control: b for b in res.bindings}
    assert by_ctrl["fan.clip_port_1_speed"].mode_select == "select.clip_port_1_mode"
    assert by_ctrl["fan.clip_port_2_speed"].mode_select == "select.clip_port_2_mode"
    assert by_ctrl["number.uis_port_1_on_power"].mode_select == "select.uis_port_1_active_mode"
    assert by_ctrl["number.uis_port_2_on_power"].mode_select == "select.uis_port_2_active_mode"
    assert by_ctrl["fan.solo_clip"].power_switch == "switch.unrelated_mains_relay"
    assert by_ctrl["number.mx_bar_dimmer"].mode_select == "select.mx_controller_mode"
    assert by_ctrl["fan.mx_aux_blower"].mode_select is None
    assert by_ctrl["FAN.CASE_CLIP"].power_switch == "SWITCH.CASE_CLIP_POWER"
    assert by_ctrl["fan.indep_a"].name == "Custom Indep A"
    assert by_ctrl["fan.indep_a"].mode_select is None
    assert "switch.still_active_circ" in by_ctrl
    assert by_ctrl["switch.still_active_circ"].power_switch is None
    assert "switch.other_circ" in by_ctrl
    assert "switch.valve_relay" not in by_ctrl
    assert by_ctrl["valve.zone_1"].power_switch == "switch.valve_relay"

    # 6) Conflicting ports between single control + single aux refuses cross-wiring -> ambiguous
    dev_conflict = _make_device(hass, entry, ("ac_infinity", "port_conflict"), "Port Conflict")
    ent_reg.async_get_or_create(
        "fan",
        "ac_infinity",
        "pc_fan_p2",
        suggested_object_id="hub_port_2_fan",
        device_id=dev_conflict.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "ac_infinity",
        "pc_sw_p1",
        suggested_object_id="hub_port_1_relay",
        device_id=dev_conflict.id,
    )
    conflict_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "fan.hub_port_2_fan"},
                {"role": "circulation_fan", "control": "switch.hub_port_1_relay"},
            ]
        },
        options={},
    )
    assert len(conflict_res.ambiguous_groups) == 1
    assert conflict_res.ambiguous_groups[0].reason == "ambiguous_auxiliaries"
    assert len(conflict_res.bindings) == 2

    # 6b) Single control + two stem-matching switches collides in _pick_unique_slot -> ambiguous
    dev_collide = _make_device(hass, entry, ("tuya", "collide_sw"), "Collide Switches")
    ent_reg.async_get_or_create(
        "fan",
        "tuya",
        "cs_ctrl",
        suggested_object_id="collide_fan",
        device_id=dev_collide.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "tuya",
        "cs_sw1",
        suggested_object_id="collide_fan_power",
        device_id=dev_collide.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "tuya",
        "cs_sw2",
        suggested_object_id="collide_fan_relay",
        device_id=dev_collide.id,
    )
    collide_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "fan.collide_fan"},
                {"role": "circulation_fan", "control": "switch.collide_fan_power"},
                {"role": "circulation_fan", "control": "switch.collide_fan_relay"},
            ]
        },
        options={},
    )
    assert len(collide_res.ambiguous_groups) == 1
    assert collide_res.ambiguous_groups[0].reason == "ambiguous_auxiliaries"
    assert len(collide_res.bindings) == 3

    # 7) Two number controls + 1 uncorrelated mode select -> multiple_controls ambiguity,
    # and 1 number + 1 fan + extra hidden registry number preventing discovery -> ambiguity
    dev_two_num = _make_device(hass, entry, ("ac_infinity", "two_num_hub"), "Two Num Hub")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "tn_1",
        suggested_object_id="tn_first",
        device_id=dev_two_num.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "tn_2",
        suggested_object_id="tn_second",
        device_id=dev_two_num.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "tn_sel",
        suggested_object_id="tn_shared_mode",
        device_id=dev_two_num.id,
    )
    hass.states.async_set("select.tn_shared_mode", "On", {"options": ["Off", "On", "Auto"]})
    two_num_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "number.tn_first"},
                {"role": "circulation_fan", "control": "number.tn_second"},
                {"role": "circulation_fan", "control": "select.tn_shared_mode"},
            ]
        },
        options={},
    )
    assert len(two_num_res.ambiguous_groups) == 1
    assert two_num_res.ambiguous_groups[0].reason == "multiple_controls"

    # Device with 1 configured number, 1 configured fan, 1 extra unconfigured number in registry,
    # and 1 uncorrelated mode select -> discover_uis_mode_select returns None -> multiple_controls
    dev_extra_num = _make_device(hass, entry, ("ac_infinity", "extra_num_hub"), "Extra Num Hub")
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "en_1",
        suggested_object_id="en_alpha",
        device_id=dev_extra_num.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "en_2",
        suggested_object_id="en_unconfigured",
        device_id=dev_extra_num.id,
    )
    ent_reg.async_get_or_create(
        "fan",
        "ac_infinity",
        "en_fan",
        suggested_object_id="en_beta",
        device_id=dev_extra_num.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "en_sel",
        suggested_object_id="en_shared_mode",
        device_id=dev_extra_num.id,
    )
    hass.states.async_set("select.en_shared_mode", "On", {"options": ["Off", "On", "Auto"]})
    extra_num_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "number.en_alpha"},
                {"role": "circulation_fan", "control": "fan.en_beta"},
                {"role": "circulation_fan", "control": "select.en_shared_mode"},
            ]
        },
        options={},
    )
    assert len(extra_num_res.ambiguous_groups) == 1
    assert extra_num_res.ambiguous_groups[0].reason == "multiple_controls"


async def test_resolve_tent_bindings_power_dedup_irrigation_and_min_dim_clamping(
    hass: HomeAssistant,
) -> None:
    """Verify min_dim clamping, light/exhaust shared-power safety, and irrigation pump dedup."""
    entry = MockConfigEntry(domain="shelly", title="Finalization Fixture")
    entry.add_to_hass(hass)
    ent_reg = er.async_get(hass)

    # Control has its own power sensor, while upstream power_switch has none -> falls back to control
    dev_ctrl = _make_device(hass, entry, ("shelly", "ctrl_pw_dev"), "Ctrl Power Dev")
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "led_bar",
        suggested_object_id="led_bar",
        device_id=dev_ctrl.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "led_bar_pw",
        suggested_object_id="led_bar_power",
        device_id=dev_ctrl.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    res_fallback = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "light.led_bar",
                    "power_switch": "switch.unmetered_relay",
                }
            ]
        },
        options={CONF_MIN_DIM_PERCENT: -15.0},
    )
    assert len(res_fallback.bindings) == 1
    assert res_fallback.bindings[0].power_sensor == "sensor.led_bar_power"
    assert res_fallback.bindings[0].min_dim_percent == 0.0

    # Upstream power_switch's power sensor takes precedence over the control's own power sensor
    dev_relay = _make_device(hass, entry, ("shelly", "relay_pw_dev"), "Relay Power Dev")
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "metered_relay",
        suggested_object_id="metered_relay",
        device_id=dev_relay.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "metered_relay_pw",
        suggested_object_id="metered_relay_power",
        device_id=dev_relay.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    res_relay_pref = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "light.led_bar",
                    "power_switch": "switch.metered_relay",
                }
            ]
        },
        options={},
    )
    assert res_relay_pref.bindings[0].power_sensor == "sensor.metered_relay_power"

    # Clamp > 100% and fallback on bool / non-finite min_dim_percent
    light_data = {CONF_DEVICE_BINDINGS: [{"role": "grow_light", "control": "light.led_bar"}]}
    assert (
        resolve_tent_bindings(hass, data=light_data, options={CONF_MIN_DIM_PERCENT: 150.0})
        .bindings[0]
        .min_dim_percent
        == 100.0
    )
    for bad_dim in (True, "", "abc", float("nan"), float("inf")):
        assert (
            resolve_tent_bindings(hass, data=light_data, options={CONF_MIN_DIM_PERCENT: bad_dim})
            .bindings[0]
            .min_dim_percent
            == DEFAULT_MIN_DIM_PERCENT
        )

    # Exhaust sharing light's power sensor (case-insensitively): exhaust drops sensor, while light
    # stays power_sensor_shared=True so dark-period ghost-light checks do not false-alarm.
    shared_light_exh = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.tent_led"},
                {
                    "role": "exhaust_fan",
                    "control": "fan.tent_exh",
                    "power_sensor": "SENSOR.TENT_STRIP_W",
                },
                {"role": "heater", "control": "climate.tent_ac", "power_sensor": "sensor.ac_w"},
                {"role": "cooler", "control": "CLIMATE.TENT_AC", "power_sensor": "sensor.ac_w"},
            ]
        },
        options={CONF_POWER_SENSOR: "sensor.tent_strip_w"},
    )
    by_id = {b.actuator_id: b for b in shared_light_exh.bindings}
    assert by_id["light.tent_led"].power_sensor == "sensor.tent_strip_w"
    assert by_id["light.tent_led"].power_sensor_shared is True
    assert by_id["fan.tent_exh"].power_sensor is None
    assert by_id["fan.tent_exh"].power_sensor_shared is False
    # Case-insensitive dual-role heater/cooler disambiguates actuator_id without marking shared
    assert by_id["climate.tent_ac"].power_sensor_shared is False
    assert by_id["cooler:CLIMATE.TENT_AC"].power_sensor_shared is False

    # Irrigation pump deduplication:
    # - Non-irrigation binding on switch.dual_use is NOT clobbered by irrigation zones
    # - First irrigation zone keeps its power sensor when a later zone specifies another
    # - Explicit zone without power upgraded when a later zone adds power, preserving actuator_id
    irr_a1 = ConfigSubentry(
        subentry_id="01KRAUTIRRA1000000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Dual A1",
        unique_id="irrigation_zone:dual_a1",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "switch.dual_use"}),
    )
    irr_a2 = ConfigSubentry(
        subentry_id="01KRAUTIRRA2000000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Dual A2",
        unique_id="irrigation_zone:dual_a2",
        data=MappingProxyType(
            {
                CONF_IRRIGATION_ACTUATOR: "SWITCH.DUAL_USE",
                CONF_PUMP_POWER_SENSOR: "sensor.dual_pump_w",
            }
        ),
    )
    irr_a3 = ConfigSubentry(
        subentry_id="01KRAUTIRRA3000000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Dual A3",
        unique_id="irrigation_zone:dual_a3",
        data=MappingProxyType(
            {
                CONF_IRRIGATION_ACTUATOR: "switch.dual_use",
                CONF_PUMP_POWER_SENSOR: "sensor.ignored_second_w",
            }
        ),
    )
    irr_a4 = ConfigSubentry(
        subentry_id="01KRAUTIRRA4000000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Dual A4",
        unique_id="irrigation_zone:dual_a4",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "switch.dual_use"}),
    )
    irr_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "switch.dual_use"},
                {
                    "role": "circulation_fan",
                    "control": "fan.explicit_circ",
                    "power_switch": "switch.explicit_relay",
                    "name": "Explicit Clip",
                },
                {"role": "heater", "control": "SWITCH.EXPLICIT_RELAY"},
            ]
        },
        options={},
        subentries=(irr_a1, irr_a2, irr_a3, irr_a4),
    )
    irr_by_id = {b.actuator_id: b for b in irr_res.bindings}
    assert irr_by_id["switch.dual_use"].role is ActuatorRole.CIRCULATION_FAN
    assert irr_by_id["irrigation_valve:switch.dual_use"].role is ActuatorRole.IRRIGATION_VALVE
    assert irr_by_id["irrigation_valve:switch.dual_use"].power_sensor == "sensor.dual_pump_w"
    assert irr_by_id["fan.explicit_circ"].name == "Explicit Clip"
    assert irr_res.suppressed_duplicate_controls == ("SWITCH.EXPLICIT_RELAY",)
