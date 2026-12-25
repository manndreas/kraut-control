"""Unit tests for actuator uniqueness validation in ``binding_uniqueness.py``."""

from __future__ import annotations

from types import MappingProxyType

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.binding_uniqueness import (
    ActuatorSlot,
    check_rebind_actuator_uniqueness,
    collect_entry_actuator_slots,
    lung_room_actuator_slots,
    tent_form_actuator_slots,
    validate_actuator_uniqueness,
)
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    CONF_ZONE_NAME,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)

from ._helpers import make_growbox_entry


def test_actuator_slot_normalizes_entity_id_and_section_mapping() -> None:
    """Direct ActuatorSlot instances fold entity IDs and map section fields to base."""
    existing = [ActuatorSlot(field_key=CONF_GROW_LIGHT, entity_id="  SWITCH.Shared_Plug  ")]
    assert existing[0].entity_id == "switch.shared_plug"

    candidates = [
        ActuatorSlot(field_key=CONF_EXHAUST_POWER_SWITCH, entity_id="switch.shared_plug"),
        ActuatorSlot(field_key=CONF_HUMIDIFIER, entity_id="SWITCH.SHARED_PLUG"),
    ]
    errors = validate_actuator_uniqueness(
        candidates,
        existing,
        section_fields=frozenset({CONF_EXHAUST_POWER_SWITCH}),
        error_code="custom_collision",
    )
    assert errors == {
        "base": "custom_collision",
        CONF_HUMIDIFIER: "custom_collision",
    }


def test_dual_use_climate_and_aux_slot_compatibility_rules() -> None:
    """Only climate.* dual-use pairs and matching-owner aux mirrors are compatible."""
    # Reversible tent split-AC (case-insensitive) is allowed; non-climate pair is rejected.
    assert (
        validate_actuator_uniqueness(
            [
                ActuatorSlot(
                    field_key=CONF_HEATER,
                    entity_id="CLIMATE.Tent_AC",
                    owner_control="climate.tent_ac",
                    slot_kind="tent_heater",
                ),
                ActuatorSlot(
                    field_key=CONF_COOLER,
                    entity_id="climate.tent_ac",
                    owner_control="climate.tent_ac",
                    slot_kind="tent_cooler",
                ),
            ]
        )
        == {}
    )
    assert validate_actuator_uniqueness(
        [
            ActuatorSlot(
                field_key=CONF_HEATER,
                entity_id="switch.tent_combo",
                owner_control="switch.tent_combo",
                slot_kind="tent_heater",
            ),
            ActuatorSlot(
                field_key=CONF_COOLER,
                entity_id="switch.tent_combo",
                owner_control="switch.tent_combo",
                slot_kind="tent_cooler",
            ),
        ]
    ) == {CONF_COOLER: "actuator_already_assigned"}

    # Lung-room split-AC climate+dehumidifier requires climate.* and the same room_scope.
    assert (
        validate_actuator_uniqueness(
            [
                ActuatorSlot(
                    field_key=CONF_ROOM_CLIMATE,
                    entity_id="climate.room_ac",
                    owner_control="lung_room:room_1",
                    slot_kind="room_climate",
                ),
                ActuatorSlot(
                    field_key=CONF_ROOM_DEHUMIDIFIER,
                    entity_id="climate.room_ac",
                    owner_control="lung_room:room_1",
                    slot_kind="room_dehumidifier",
                ),
            ]
        )
        == {}
    )
    assert validate_actuator_uniqueness(
        [
            ActuatorSlot(
                field_key=CONF_ROOM_CLIMATE,
                entity_id="switch.room_bad",
                owner_control="lung_room:room_1",
                slot_kind="room_climate",
            ),
            ActuatorSlot(
                field_key=CONF_ROOM_DEHUMIDIFIER,
                entity_id="switch.room_bad",
                owner_control="lung_room:room_1",
                slot_kind="room_dehumidifier",
            ),
        ]
    ) == {CONF_ROOM_DEHUMIDIFIER: "actuator_already_assigned"}
    assert validate_actuator_uniqueness(
        [
            ActuatorSlot(
                field_key=CONF_ROOM_CLIMATE,
                entity_id="climate.room_ac",
                owner_control="lung_room:room_1",
                slot_kind="room_climate",
            ),
            ActuatorSlot(
                field_key=CONF_ROOM_DEHUMIDIFIER,
                entity_id="climate.room_ac",
                owner_control="lung_room:room_2",
                slot_kind="room_dehumidifier",
            ),
        ]
    ) == {CONF_ROOM_DEHUMIDIFIER: "actuator_already_assigned"}

    # Tent heater vs lung-room climate on the same entity is rejected.
    assert validate_actuator_uniqueness(
        [
            ActuatorSlot(
                field_key=CONF_ROOM_CLIMATE,
                entity_id="climate.shared",
                owner_control="lung_room:room_1",
                slot_kind="room_climate",
            ),
        ],
        [
            ActuatorSlot(
                field_key=CONF_HEATER,
                entity_id="climate.shared",
                owner_control="climate.shared",
                slot_kind="tent_heater",
            ),
        ],
    ) == {CONF_ROOM_CLIMATE: "actuator_already_assigned"}

    # Aux slots require matching non-None owner_control and identical slot_kind.
    assert (
        validate_actuator_uniqueness(
            [
                ActuatorSlot(
                    field_key=CONF_BINDING_MODE_SELECT,
                    entity_id="select.led_mode",
                    owner_control="number.led",
                    slot_kind="mode_select",
                ),
            ],
            [
                ActuatorSlot(
                    field_key=CONF_GROW_LIGHT_MODE_SELECT,
                    entity_id="select.led_mode",
                    owner_control="number.led",
                    slot_kind="mode_select",
                ),
            ],
        )
        == {}
    )
    assert validate_actuator_uniqueness(
        [
            ActuatorSlot(
                field_key=CONF_BINDING_POWER_SWITCH,
                entity_id="switch.orphan",
                owner_control=None,
                slot_kind="power_switch",
            ),
        ],
        [
            ActuatorSlot(
                field_key=CONF_GROW_LIGHT_POWER_SWITCH,
                entity_id="switch.orphan",
                owner_control=None,
                slot_kind="power_switch",
            ),
        ],
    ) == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}
    assert validate_actuator_uniqueness(
        [
            ActuatorSlot(
                field_key=CONF_BINDING_POWER_SWITCH,
                entity_id="select.shared",
                owner_control="number.led",
                slot_kind="power_switch",
            ),
        ],
        [
            ActuatorSlot(
                field_key=CONF_GROW_LIGHT_MODE_SELECT,
                entity_id="select.shared",
                owner_control="number.led",
                slot_kind="mode_select",
            ),
        ],
    ) == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}


def test_form_and_lung_room_slot_extraction_dedup_and_key_filtering() -> None:
    """Slot extractors deduplicate list entities, skip blanks, and honor key filters."""
    draft: dict[str, object] = {
        CONF_GROW_LIGHT: "  Number.LED  ",
        CONF_GROW_LIGHT_MODE_SELECT: "Select.LED_Mode",
        CONF_EXHAUST_POWER_SWITCH: "switch.exh_orphan_plug",
        CONF_HEATER: "climate.tent_ac",
        CONF_COOLER: "climate.tent_ac",
        CONF_CIRCULATION_FANS: ["fan.c1", "FAN.C1", "  ", None, 42, "fan.c2"],
    }
    all_slots = tent_form_actuator_slots(draft)
    assert [(s.field_key, s.entity_id, s.owner_control, s.slot_kind) for s in all_slots] == [
        (CONF_GROW_LIGHT, "number.led", "number.led", "control"),
        (CONF_GROW_LIGHT_MODE_SELECT, "select.led_mode", "number.led", "mode_select"),
        (CONF_EXHAUST_POWER_SWITCH, "switch.exh_orphan_plug", None, "power_switch"),
        (CONF_HEATER, "climate.tent_ac", "climate.tent_ac", "tent_heater"),
        (CONF_COOLER, "climate.tent_ac", "climate.tent_ac", "tent_cooler"),
        (CONF_CIRCULATION_FANS, "fan.c1", "fan.c1", "control"),
        (CONF_CIRCULATION_FANS, "fan.c2", "fan.c2", "control"),
    ]

    # Filtering to an aux key still resolves owner_control from draft and omits circulation_fans.
    mode_only = tent_form_actuator_slots(draft, keys={CONF_GROW_LIGHT_MODE_SELECT})
    assert mode_only == [
        ActuatorSlot(
            field_key=CONF_GROW_LIGHT_MODE_SELECT,
            entity_id="select.led_mode",
            owner_control="number.led",
            slot_kind="mode_select",
        )
    ]

    # Non-list circulation_fans and shading_covers are ignored gracefully.
    assert tent_form_actuator_slots({CONF_CIRCULATION_FANS: "fan.not_a_list"}) == []
    assert lung_room_actuator_slots({CONF_SHADING_COVERS: "cover.not_a_list"}) == []

    lr_slots = lung_room_actuator_slots(
        {
            CONF_ROOM_CLIMATE: "Climate.LR_AC",
            CONF_ROOM_DEHUMIDIFIER: "climate.lr_ac",
            CONF_SHADING_COVERS: ("cover.west", "COVER.WEST", "", None, "cover.east"),
        },
        room_scope="lung_room:sub_lr",
    )
    assert [(s.field_key, s.entity_id, s.owner_control, s.slot_kind) for s in lr_slots] == [
        (CONF_ROOM_DEHUMIDIFIER, "climate.lr_ac", "lung_room:sub_lr", "room_dehumidifier"),
        (CONF_ROOM_CLIMATE, "climate.lr_ac", "lung_room:sub_lr", "room_climate"),
        (CONF_SHADING_COVERS, "cover.west", "lung_room:sub_lr", "control"),
        (CONF_SHADING_COVERS, "cover.east", "lung_room:sub_lr", "control"),
    ]


def test_collect_entry_actuator_slots_filters_and_sparse_subentries() -> None:
    """collect_entry_actuator_slots respects include/exclude flags and sparse subentries."""
    entry = make_growbox_entry(
        name="Filter Tent",
        grow_light="number.led",
        grow_light_mode_select="select.led_mode",
        grow_light_power_switch="switch.led_plug",
        heater="climate.split",
        cooler="climate.split",
        subentries_data=[
            {
                "subentry_id": "sub_irr_ok",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "irrigation_zone:zone_1",
                "data": MappingProxyType(
                    {CONF_ZONE_NAME: "Zone 1", CONF_IRRIGATION_ACTUATOR: "switch.pump_1"}
                ),
            },
            {
                "subentry_id": "sub_irr_blank",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone Blank",
                "unique_id": "irrigation_zone:zone_blank",
                "data": MappingProxyType({CONF_ZONE_NAME: "Zone Blank"}),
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
                        CONF_SHADING_COVERS: ["cover.shade_1"],
                    }
                ),
            },
            {
                "subentry_id": "sub_bind_sw_only",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Switch Only",
                "unique_id": "device_binding:fan_exh",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "fan.exh",
                        CONF_BINDING_POWER_SWITCH: "switch.exh_plug",
                    }
                ),
            },
            {
                "subentry_id": "sub_bind_mode_only",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Mode Only",
                "unique_id": "device_binding:number_led",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "number.led",
                        CONF_BINDING_MODE_SELECT: "select.led_mode",
                    }
                ),
            },
        ],
    )

    all_eids = {s.entity_id for s in collect_entry_actuator_slots(entry)}
    assert all_eids == {
        "number.led",
        "select.led_mode",
        "switch.led_plug",
        "climate.split",
        "switch.pump_1",
        "cover.shade_1",
        "switch.exh_plug",
    }

    assert {
        s.entity_id
        for s in collect_entry_actuator_slots(
            entry,
            include_tent=False,
            include_lung_room=False,
            include_device_bindings=False,
        )
    } == {"switch.pump_1"}

    assert {
        s.entity_id
        for s in collect_entry_actuator_slots(
            entry,
            include_tent=False,
            include_irrigation=False,
            include_lung_room=False,
            exclude_subentry_id="sub_bind_sw_only",
        )
    } == {"select.led_mode"}


def test_check_rebind_guards_dual_use_climate_and_shared_lung_room_siblings(
    hass: HomeAssistant,
) -> None:
    """Rebind enforces climate.* on dual-use pairs and checks shared Lung-Room siblings."""
    shared_room_data = MappingProxyType(
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
            CONF_ROOM_CLIMATE: "climate.lr_split",
            CONF_ROOM_DEHUMIDIFIER: "switch.lr_dehum_old",
        }
    )
    entry_a = make_growbox_entry(
        name="Tent Alpha",
        humidifier="switch.a_hum",
        heater="climate.a_split",
        cooler="climate.a_split",
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "lung_room:grow_room",
                "data": shared_room_data,
            },
            {
                "subentry_id": "sub_irr_a",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Alpha Pump",
                "unique_id": "irrigation_zone:alpha_pump",
                "data": MappingProxyType(
                    {CONF_ZONE_NAME: "Alpha Pump", CONF_IRRIGATION_ACTUATOR: "switch.a_pump"}
                ),
            },
        ],
    )
    entry_b = make_growbox_entry(
        name="Tent Beta",
        humidifier="switch.b_hum",
        subentries_data=[
            {
                "subentry_id": "sub_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "lung_room:grow_room",
                "data": shared_room_data,
            },
            {
                "subentry_id": "sub_bind_b",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Beta Aux",
                "unique_id": "device_binding:fan_b_exh",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "fan.b_exh",
                        CONF_BINDING_POWER_SWITCH: "switch.b_exh_plug",
                    }
                ),
            },
        ],
    )
    # Out-of-sync sibling sharing the same room key without referencing switch.lr_dehum_old.
    entry_c = make_growbox_entry(
        name="Tent Gamma",
        humidifier="switch.c_hum",
        subentries_data=[
            {
                "subentry_id": "sub_lr_c",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Grow Room",
                "unique_id": "lung_room:grow_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Grow Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
                        CONF_ROOM_CLIMATE: "climate.lr_split",
                    }
                ),
            },
        ],
    )
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)
    entry_c.add_to_hass(hass)

    # Blank old/new IDs or non-actuator entities pass without blocking.
    assert check_rebind_actuator_uniqueness(
        hass, entry_a, old_entity_id="switch.a_hum", new_entity_id="   "
    )
    assert check_rebind_actuator_uniqueness(
        hass, entry_a, old_entity_id="sensor.unknown", new_entity_id="sensor.replacement"
    )

    # Tent dual-use split-AC cannot be rebound onto a non-climate switch.
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="climate.a_split", new_entity_id="switch.not_climate"
        )
        is False
    )

    # Rebinding a shared Lung-Room actuator onto a sibling's tent actuator or aux plug is blocked.
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.lr_dehum_old", new_entity_id="switch.b_hum"
        )
        is False
    )
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.lr_dehum_old", new_entity_id="switch.b_exh_plug"
        )
        is False
    )

    # Consolidating shared room_dehumidifier onto the room's own climate.* split-AC is allowed.
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.lr_dehum_old", new_entity_id="climate.lr_split"
        )
        is True
    )

    # Rebinding shared room_dehumidifier onto a free switch succeeds across all siblings.
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.lr_dehum_old", new_entity_id="switch.lr_dehum_new"
        )
        is True
    )

    # Rebinding a tent actuator onto another tent's non-irrigation actuator stays allowed,
    # while rebinding an irrigation pump checks every slot on sibling growboxes.
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.a_hum", new_entity_id="switch.b_hum"
        )
        is True
    )
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.a_pump", new_entity_id="switch.b_hum"
        )
        is False
    )
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.a_pump", new_entity_id="switch.free_pump"
        )
        is True
    )

    # Dual-use Lung-Room climate + dehumidifier cannot be rebound onto a non-climate switch.
    dual_lr_entry = make_growbox_entry(
        name="Dual Room Tent",
        subentries_data=[
            {
                "subentry_id": "sub_lr_dual",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Dual Room",
                "unique_id": "lung_room:dual_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Dual Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.dt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.dh"],
                        CONF_ROOM_CLIMATE: "climate.dual_ac",
                        CONF_ROOM_DEHUMIDIFIER: "climate.dual_ac",
                    }
                ),
            }
        ],
    )
    dual_lr_entry.add_to_hass(hass)
    assert (
        check_rebind_actuator_uniqueness(
            hass, dual_lr_entry, old_entity_id="climate.dual_ac", new_entity_id="switch.bad_ac"
        )
        is False
    )
    assert (
        check_rebind_actuator_uniqueness(
            hass, dual_lr_entry, old_entity_id="climate.dual_ac", new_entity_id="climate.dual_new"
        )
        is True
    )
