"""Unit and integration tests for interactive Home Assistant Repair flows."""

from __future__ import annotations

from types import MappingProxyType
from unittest.mock import AsyncMock, patch

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.repairs import ConfirmRepairFlow
from homeassistant.config_entries import ConfigEntryState, ConfigSubentryData
from homeassistant.const import CONF_NAME
from homeassistant.core import Event, HomeAssistant, ServiceCall, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound, ServiceValidationError
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import AcInfinityUisAdapter
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    EVENT_KRAUT_CONTROL_COMMAND,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
)
from custom_components.kraut_control.models import get_loaded_runtime_data
from custom_components.kraut_control.persistence import KrautControlStore
from custom_components.kraut_control.repairs import flows as flows_mod
from custom_components.kraut_control.repairs.flows import (
    AcInfinityConflictRepairFlow,
    IrrigationLockoutRepairFlow,
    RebindMissingEntityRepairFlow,
    async_create_fix_flow,
)
from custom_components.kraut_control.repairs.issues import (
    CONF_REMOVE_ENTITY,
    CONF_REPLACEMENT_ENTITY,
    ISSUE_EMPTY_TANK_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
)

from ._helpers import expire_startup_grace, make_growbox_entry
from ._stubs import make_subentry


def _schema_key_names(schema: object) -> set[str]:
    assert hasattr(schema, "schema")
    return {str(key.schema) for key in schema.schema}


async def test_public_exports_and_fix_flow_factory(hass: HomeAssistant) -> None:
    """Export surface stays sorted and async_create_fix_flow dispatches every issue prefix."""
    assert tuple(flows_mod.__all__) == tuple(sorted(flows_mod.__all__))
    assert set(flows_mod.__all__) == {
        "AcInfinityConflictRepairFlow",
        "FireShutdownRepairFlow",
        "IrrigationLockoutRepairFlow",
        "RebindMissingEntityRepairFlow",
        "async_create_fix_flow",
    }

    missing = await async_create_fix_flow(
        hass, f"{ISSUE_MISSING_ENTITY_PREFIX}e1_sensor.t1", {"entry_id": "e1"}
    )
    assert isinstance(missing, RebindMissingEntityRepairFlow)

    uis = await async_create_fix_flow(hass, f"{ISSUE_UIS_CONFLICT_PREFIX}e1_number.fan", None)
    assert isinstance(uis, AcInfinityConflictRepairFlow)

    lock = await async_create_fix_flow(hass, f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}e1_z1", None)
    assert isinstance(lock, IrrigationLockoutRepairFlow)

    for fallback_id in (f"{ISSUE_EMPTY_TANK_PREFIX}e1", "other_issue", ""):
        fallback = await async_create_fix_flow(hass, fallback_id, None)
        assert isinstance(fallback, ConfirmRepairFlow)


async def test_resolve_entry_and_loaded_runtime_guards(hass: HomeAssistant) -> None:
    """Entry resolution enforces domain scoping; runtime access requires LOADED & non-unloading."""
    hass.states.async_set("sensor.rt_t", "24.0")
    hass.states.async_set("sensor.rt_h", "55.0")

    other = MockConfigEntry(domain="esphome", entry_id="other_entry", title="ESP")
    other.add_to_hass(hass)

    entry = make_growbox_entry(
        entry_id="kc_loaded_guard",
        name="Guard Tent",
        temp_sensors=("sensor.rt_t",),
        humidity_sensors=("sensor.rt_h",),
        operating_mode="advisor",
    )
    entry.add_to_hass(hass)

    # _resolve_entry rejects blank, non-string, missing, and non-KrautControl entries.
    assert flows_mod._resolve_entry(hass, None) is None
    assert flows_mod._resolve_entry(hass, "   ") is None
    assert flows_mod._resolve_entry(hass, 42) is None
    assert flows_mod._resolve_entry(hass, "nonexistent") is None
    assert flows_mod._resolve_entry(hass, other.entry_id) is None
    resolved_entry = flows_mod._resolve_entry(hass, f"  {entry.entry_id}  ")
    assert resolved_entry == entry

    # Unloaded entry returns None even before setup.
    assert get_loaded_runtime_data(entry) is None

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    live_rt = get_loaded_runtime_data(entry)
    assert live_rt is entry.runtime_data

    # Unloading coordinator blocks runtime access.
    assert live_rt is not None
    live_rt.coordinator._unloading = True
    try:
        assert get_loaded_runtime_data(entry) is None
    finally:
        live_rt.coordinator._unloading = False

    # Non-KrautControlRuntimeData runtime_data returns None even when LOADED.
    with patch.object(entry, "runtime_data", None):
        assert get_loaded_runtime_data(entry) is None

    # Non-LOADED state with stale runtime_data still attached returns None.
    entry.mock_state(hass, ConfigEntryState.SETUP_RETRY)
    try:
        assert get_loaded_runtime_data(entry) is None
    finally:
        entry.mock_state(hass, ConfigEntryState.LOADED)


def test_camera_matching_binding_domains_and_allowed_domains_resolution() -> None:
    """Matching handles mixed-case/padded cameras, exact non-camera keys, and domain intersection."""
    # _camera_item_entity_id covers mapping items, bare camera strings, and invalid inputs.
    assert flows_mod._camera_item_entity_id({"entity_id": "  Camera.Front  "}) == "camera.front"
    assert flows_mod._camera_item_entity_id({"entity_id": "IMAGE.TOP"}) == "image.top"
    assert flows_mod._camera_item_entity_id({"entity_id": "legacy_non_eid"}) == "legacy_non_eid"
    assert flows_mod._camera_item_entity_id({"entity_id": "camera.tür"}) == "camera.tür"
    assert flows_mod._camera_item_entity_id({"entity_id": "   "}) is None
    assert flows_mod._camera_item_entity_id({"entity_id": 123}) is None
    assert flows_mod._camera_item_entity_id("  Camera.Bare  ") == "camera.bare"
    assert flows_mod._camera_item_entity_id("image.bare_2") == "image.bare_2"
    assert flows_mod._camera_item_entity_id("bad_item") is None
    assert flows_mod._camera_item_entity_id("sensor.not_cam") is None
    assert flows_mod._camera_item_entity_id("camera.bad id") is None
    assert flows_mod._camera_item_entity_id("camera.tür") is None
    assert flows_mod._camera_item_entity_id(99) is None

    # _matching_keys_in_mapping: blank target, mixed-case/padded cameras, exact non-camera case.
    mapping: dict[str, object] = {
        CONF_TENT_CAMERAS: (
            "bad_item",
            {"entity_id": "  Camera.Mixed  ", "label": "Front"},
            "  IMAGE.Bare  ",
        ),
        CONF_TEMP_SENSORS: ("  sensor.padded  ", "sensor.CaseSensitive"),
        CONF_IR_LEAF_TEMP_SENSOR: "  sensor.leaf  ",
        "numeric_flag": 5,
    }
    assert flows_mod._matching_keys_in_mapping(mapping, "   ") == []
    assert flows_mod._matching_keys_in_mapping(mapping, "camera.mixed") == [CONF_TENT_CAMERAS]
    assert flows_mod._matching_keys_in_mapping(mapping, "image.bare") == [CONF_TENT_CAMERAS]
    assert flows_mod._matching_keys_in_mapping(mapping, "camera.absent") == []
    assert flows_mod._matching_keys_in_mapping(mapping, "sensor.padded") == [CONF_TEMP_SENSORS]
    assert flows_mod._matching_keys_in_mapping(mapping, "sensor.leaf") == [CONF_IR_LEAF_TEMP_SENSOR]
    # Exact case is preserved for non-camera fields.
    assert flows_mod._matching_keys_in_mapping(mapping, "sensor.casesensitive") == []

    # _matching_binding_domains covers blank entity_id and every binding slot.
    bindings_data: dict[str, object] = {
        CONF_DEVICE_BINDINGS: (
            {
                "role": "exhaust_fan",
                "control": "fan.exh",
                "mode_select": "select.exh_mode",
                "power_switch": "switch.exh_plug",
                "power_sensor": "sensor.exh_w",
            },
        )
    }
    assert flows_mod._matching_binding_domains(bindings_data, " ") == []
    assert flows_mod._matching_binding_domains({}, "fan.exh") == []
    assert flows_mod._matching_binding_domains(bindings_data, "fan.exh") == [
        ("fan", "switch", "number", "select")
    ]
    assert flows_mod._matching_binding_domains(bindings_data, "select.exh_mode") == [("select",)]
    assert flows_mod._matching_binding_domains(bindings_data, "switch.exh_plug") == [("switch",)]
    assert flows_mod._matching_binding_domains(bindings_data, "sensor.exh_w") == [("sensor",)]

    # _resolve_allowed_domains: intersection, disjoint fallback, camera options, subentry lookup.
    sub_bind = make_subentry(
        subentry_id="sub_b",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        data={
            CONF_BINDING_CONTROL_ENTITY: "light.main",
            CONF_BINDING_MODE_SELECT: "select.led_mode",
        },
        title="Subentry",
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="dom_entry",
        data={
            CONF_TEMP_SENSORS: ["sensor.disjoint"],
            CONF_EXHAUST_POWER_SWITCH: "sensor.disjoint",
            CONF_HEATER: "climate.dual",
            CONF_COOLER: "climate.dual",
            "custom_unknown_key": "climate.dual",
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.main", "mode_select": "select.led_mode"}
            ],
        },
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "  Camera.Mixed  "}],
        },
    )
    entry.subentries = MappingProxyType({sub_bind.subentry_id: sub_bind})

    assert flows_mod._resolve_allowed_domains(entry, "climate.dual") == ["climate", "switch"]
    assert flows_mod._resolve_allowed_domains(entry, "light.main") == [
        "light",
        "switch",
        "number",
        "select",
    ]
    assert flows_mod._resolve_allowed_domains(entry, "camera.mixed") == ["camera", "image"]
    # Disjoint domain tuples (sensor vs switch) fall back to the missing entity's own domain.
    assert flows_mod._resolve_allowed_domains(entry, "sensor.disjoint") == ["sensor"]
    assert flows_mod._resolve_allowed_domains(entry, "Unknown.Unreferenced") == ["unknown"]


def test_can_unbind_entity_required_duplicate_subentry_and_sibling_checks(
    hass: HomeAssistant,
) -> None:
    """Unbind eligibility blocks sole/duplicate required sensors, actuators, and sibling deps."""
    lung_sub = make_subentry(
        subentry_id="lr_main",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        data={
            CONF_ROOM_NAME: "Shared Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt_shared", "sensor.rt_backup"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_sole", "sensor.rh_sole"],
            CONF_WINDOW_SENSORS: ["binary_sensor.win_opt"],
        },
        title="Shared Cellar",
    )
    irr_auto = make_subentry(
        subentry_id="iz_auto",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        data={
            CONF_IRRIGATION_ACTUATOR: "valve.z1",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_auto",
            CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.res_opt",
        },
        title="Subentry",
    )
    irr_sched = make_subentry(
        subentry_id="iz_sched",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        data={
            CONF_IRRIGATION_ACTUATOR: "valve.z2",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_sched",
        },
        title="Subentry",
    )
    jar_sub = make_subentry(
        subentry_id="jar_1",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        data={
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t_opt",
        },
        title="Subentry",
    )
    bind_sub = make_subentry(
        subentry_id="bind_1",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        data={
            CONF_BINDING_CONTROL_ENTITY: "fan.circ",
            CONF_BINDING_POWER_SWITCH: "switch.circ_plug",
        },
        title="Subentry",
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="unbind_main",
        data={
            CONF_TEMP_SENSORS: ["sensor.t_dup", "sensor.t_dup", "   "],
            CONF_HUMIDITY_SENSORS: "not_a_list",
        },
    )
    entry.subentries = MappingProxyType(
        {sub.subentry_id: sub for sub in (lung_sub, irr_auto, irr_sched, jar_sub, bind_sub)}
    )
    entry.add_to_hass(hass)

    sibling_blocking = MockConfigEntry(
        domain=DOMAIN,
        entry_id="unbind_sibling",
        data={CONF_TEMP_SENSORS: ["sensor.ts"], CONF_HUMIDITY_SENSORS: ["sensor.hs"]},
    )
    sib_sub = make_subentry(
        subentry_id="lr_sib",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        data={
            CONF_ROOM_NAME: "Shared Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt_shared"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_other", "sensor.rh_other2"],
        },
        title="Shared Cellar",
    )
    sibling_blocking.subentries = MappingProxyType({sib_sub.subentry_id: sib_sub})
    sibling_blocking.add_to_hass(hass)

    # Duplicate sole sensor or required subentry fields cannot be unbound.
    assert flows_mod._can_unbind_entity(entry, "sensor.t_dup", hass=hass) is False
    assert flows_mod._can_unbind_entity(entry, "sensor.rh_sole", hass=hass) is False
    assert flows_mod._can_unbind_entity(entry, "valve.z1", hass=hass) is False
    assert flows_mod._can_unbind_entity(entry, "sensor.vwc_auto", hass=hass) is False
    assert flows_mod._can_unbind_entity(entry, "sensor.jar_rh", hass=hass) is False

    # Sibling Lung-Room dependency blocks unbind when hass is supplied, allowed without hass.
    assert flows_mod._can_unbind_entity(entry, "sensor.rt_shared", hass=hass) is False
    assert flows_mod._can_unbind_entity(entry, "sensor.rt_shared", hass=None) is True

    # Optional sensors/actuators (including scheduled-mode VWC & non-sole room sensors) can unbind.
    assert flows_mod._can_unbind_entity(entry, "sensor.rt_backup", hass=hass) is True
    assert flows_mod._can_unbind_entity(entry, "binary_sensor.win_opt", hass=hass) is True
    assert flows_mod._can_unbind_entity(entry, "sensor.vwc_sched", hass=hass) is True
    assert flows_mod._can_unbind_entity(entry, "binary_sensor.res_opt", hass=hass) is True
    assert flows_mod._can_unbind_entity(entry, "sensor.jar_t_opt", hass=hass) is True
    assert flows_mod._can_unbind_entity(entry, "switch.circ_plug", hass=hass) is True


def test_mutate_entity_in_mapping_covers_bindings_cameras_placements_lists_and_scalars() -> None:
    """In-place mutation handles every field shape, mixed-case cameras, and no-op edge cases."""
    sample: dict[str, object] = {CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir"}
    assert flows_mod._mutate_entity_in_mapping(sample, "   ", "sensor.new") is False
    assert sample == {CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir"}

    # Scalar replace & remove (including whitespace-padded stored value).
    scalar_map: dict[str, object] = {
        CONF_IR_LEAF_TEMP_SENSOR: "  sensor.ir_old  ",
        "count": 3,
    }
    assert flows_mod._mutate_entity_in_mapping(scalar_map, "sensor.ir_old", "sensor.ir_new") is True
    assert scalar_map[CONF_IR_LEAF_TEMP_SENSOR] == "sensor.ir_new"
    assert flows_mod._mutate_entity_in_mapping(scalar_map, "sensor.ir_new", None) is True
    assert CONF_IR_LEAF_TEMP_SENSOR not in scalar_map
    assert scalar_map["count"] == 3

    # List/tuple replace (with deduplication), partial removal, last-element pop, and no-op.
    list_map: dict[str, object] = {
        CONF_TEMP_SENSORS: ("  sensor.t1  ", "sensor.t2"),
        CONF_WINDOW_SENSORS: ["binary_sensor.w1"],
    }
    assert flows_mod._mutate_entity_in_mapping(list_map, "sensor.absent", "sensor.x") is False
    assert flows_mod._mutate_entity_in_mapping(list_map, "sensor.t1", "sensor.t2") is True
    assert list_map[CONF_TEMP_SENSORS] == ["sensor.t2"]
    assert flows_mod._mutate_entity_in_mapping(list_map, "sensor.t2", None) is True
    assert CONF_TEMP_SENSORS not in list_map
    list_map[CONF_TEMP_SENSORS] = ["sensor.a", "sensor.b"]
    assert flows_mod._mutate_entity_in_mapping(list_map, "sensor.a", None) is True
    assert list_map[CONF_TEMP_SENSORS] == ["sensor.b"]

    # Canonical CONF_DEVICE_BINDINGS: non-mapping skipped, padded fields replaced/removed, no-op.
    bind_map: dict[str, object] = {
        CONF_DEVICE_BINDINGS: (
            "invalid_record",
            {
                "role": "grow_light",
                "control": "  light.old  ",
                "mode_select": "select.old_mode",
                "power_switch": "switch.old_plug",
                "power_sensor": "sensor.old_w",
            },
            {"role": "exhaust_fan", "control": "fan.keep"},
        )
    }
    assert flows_mod._mutate_entity_in_mapping(bind_map, "sensor.nope", "sensor.x") is False
    assert flows_mod._mutate_entity_in_mapping(bind_map, "light.old", "light.new") is True
    assert flows_mod._mutate_entity_in_mapping(bind_map, "switch.old_plug", None) is True
    assert flows_mod._mutate_entity_in_mapping(bind_map, "light.new", None) is True
    assert bind_map[CONF_DEVICE_BINDINGS] == [{"role": "exhaust_fan", "control": "fan.keep"}]

    # CONF_TENT_CAMERAS: mixed-case/padded dict & bare strings, case-insensitive dedup, cadence 0.
    cam_map: dict[str, object] = {
        CONF_TENT_CAMERAS: [
            "bad_item",
            {"entity_id": ""},
            {"entity_id": "  Camera.Prim  ", "label": "  Primary  "},
            {"entity_id": "image.sec"},
            "  Camera.Bare  ",
        ],
        CONF_CAMERA_SNAPSHOTS_PER_DAY: 4,
    }
    assert flows_mod._mutate_entity_in_mapping(cam_map, "camera.missing", "camera.x") is False
    # Replacing image.sec onto camera.prim deduplicates case-insensitively against Camera.Prim.
    assert flows_mod._mutate_entity_in_mapping(cam_map, "image.sec", "camera.prim") is True
    assert cam_map[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.prim", "label": "Primary"},
        {"entity_id": "camera.bare"},
    ]
    assert cam_map[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 4

    # Replace padded/mixed-case camera & remove remaining until last resets snapshot cadence.
    cam_map[CONF_TENT_CAMERAS] = [
        {"entity_id": "  CAMERA.PRIM  ", "label": "Main"},
        "  IMAGE.BARE  ",
    ]
    assert flows_mod._mutate_entity_in_mapping(cam_map, "camera.prim", "camera.new") is True
    assert cam_map[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.new", "label": "Main"},
        {"entity_id": "image.bare"},
    ]
    assert flows_mod._mutate_entity_in_mapping(cam_map, "camera.new", None) is True
    assert cam_map[CONF_TENT_CAMERAS] == [{"entity_id": "image.bare"}]
    assert cam_map[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 4
    assert flows_mod._mutate_entity_in_mapping(cam_map, "image.bare", None) is True
    assert CONF_TENT_CAMERAS not in cam_map
    assert cam_map.get(CONF_CAMERA_SNAPSHOTS_PER_DAY) == 0

    # CONF_SENSOR_PLACEMENTS: preserves existing target placement, migrates, prunes, drops empty.
    place_map: dict[str, object] = {
        CONF_SENSOR_PLACEMENTS: {
            "sensor.old_a": "upper",
            "sensor.old_b": "lower",
            "sensor.existing": "canopy",
        }
    }
    assert flows_mod._mutate_entity_in_mapping(place_map, "sensor.absent", "sensor.x") is False
    assert flows_mod._mutate_entity_in_mapping(place_map, "sensor.old_a", "sensor.existing") is True
    assert place_map[CONF_SENSOR_PLACEMENTS] == {
        "sensor.old_b": "lower",
        "sensor.existing": "canopy",
    }
    assert flows_mod._mutate_entity_in_mapping(place_map, "sensor.old_b", "sensor.new_b") is True
    assert place_map[CONF_SENSOR_PLACEMENTS] == {
        "sensor.existing": "canopy",
        "sensor.new_b": "lower",
    }
    assert flows_mod._mutate_entity_in_mapping(place_map, "sensor.new_b", None) is True
    assert place_map[CONF_SENSOR_PLACEMENTS] == {"sensor.existing": "canopy"}
    assert flows_mod._mutate_entity_in_mapping(place_map, "sensor.existing", None) is True
    assert CONF_SENSOR_PLACEMENTS not in place_map


async def test_rebind_missing_entity_flow_validation_unbind_cameras_and_siblings(
    hass: HomeAssistant,
) -> None:
    """Rebind flow aborts invalid refs, validates inputs, unbinds safely, and syncs siblings."""
    other_entry = MockConfigEntry(domain="esphome", entry_id="esp_entry", title="ESP")
    other_entry.add_to_hass(hass)

    # 1) Abort paths: None data, blank/missing/wrong-domain entry_id, blank/None missing_entity_id.
    for bad_data in (
        None,
        {"entry_id": None, "missing_entity_id": "sensor.t1"},
        {"entry_id": "missing_id", "missing_entity_id": "sensor.t1"},
        {"entry_id": other_entry.entry_id, "missing_entity_id": "sensor.t1"},
    ):
        flow_abort = RebindMissingEntityRepairFlow(bad_data)
        flow_abort.hass = hass
        res_abort = await flow_abort.async_step_init(None)
        assert res_abort.get("type") is FlowResultType.ABORT
        assert res_abort.get("reason") == "entry_not_found"

    entry = make_growbox_entry(
        entry_id="rebind_main",
        name="Rebind Main",
        temp_sensors=("sensor.t_req",),
        humidity_sensors=("sensor.h_req",),
        circulation_fans=("fan.circ_1", "fan.circ_2"),
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "  Camera.Mixed  ", "label": "Top"}],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 3,
            CONF_SENSOR_PLACEMENTS: {"sensor.t_req": "canopy"},
        },
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Common Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t1", "sensor.room_t2"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h1"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.room_win"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Common Room",
                unique_id="lung_room:common_room",
            ),
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "fan.circ_1",
                    CONF_BINDING_POWER_SWITCH: "switch.circ1_plug",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Circ 1 Wiring",
                unique_id="bind:circ1",
            ),
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "fan.circ_2",
                    CONF_BINDING_MODE_SELECT: "select.circ2_mode",
                    CONF_BINDING_POWER_SENSOR: "sensor.circ2_w",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Circ 2 Wiring",
                unique_id="bind:circ2",
            ),
            ConfigSubentryData(
                data={
                    CONF_ZONE_NAME: "Bed A",
                    CONF_IRRIGATION_ACTUATOR: "switch.pump_a",
                },
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Bed A",
                unique_id="irr:bed_a",
            ),
            ConfigSubentryData(
                data={
                    CONF_ZONE_NAME: "Bed B",
                    CONF_IRRIGATION_ACTUATOR: "switch.pump_b_gone",
                },
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Bed B",
                unique_id="irr:bed_b",
            ),
        ),
    )
    entry.add_to_hass(hass)

    # Blank / None missing_entity_id aborts cleanly.
    for bad_missing in (None, "   "):
        f_bad_eid = RebindMissingEntityRepairFlow(
            {"entry_id": entry.entry_id, "missing_entity_id": bad_missing}
        )
        f_bad_eid.hass = hass
        assert (await f_bad_eid.async_step_init(None)).get("reason") == "entry_not_found"

    # Siblings sharing "Common Room":
    # - sib_clear also has room_win only in Lung Room -> issue deleted after sync
    # - sib_keep also uses room_win in its own options -> issue preserved after sync
    # - sib_diverged does NOT have room_win in Lung Room -> untouched
    sib_clear = make_growbox_entry(
        entry_id="rebind_sib_clear",
        name="Sib Clear",
        temp_sensors=("sensor.sc_t",),
        humidity_sensors=("sensor.sc_h",),
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Common Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t1", "sensor.room_t2"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h1"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.room_win"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Common Room",
                unique_id="lung_room:common_room",
            ),
        ),
    )
    sib_keep = make_growbox_entry(
        entry_id="rebind_sib_keep",
        name="Sib Keep",
        temp_sensors=("sensor.sk_t",),
        humidity_sensors=("sensor.sk_h",),
        options={CONF_LEAK_SENSOR: "binary_sensor.room_win"},
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Common Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t1", "sensor.room_t2"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h1"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.room_win"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Common Room",
                unique_id="lung_room:common_room",
            ),
        ),
    )
    sib_diverged = make_growbox_entry(
        entry_id="rebind_sib_div",
        name="Sib Diverged",
        temp_sensors=("sensor.sd_t",),
        humidity_sensors=("sensor.sd_h",),
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Common Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t1", "sensor.room_t2"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h1"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Common Room",
                unique_id="lung_room:common_room",
            ),
        ),
    )
    for sib in (sib_clear, sib_keep, sib_diverged):
        sib.add_to_hass(hass)

    # 2) Required entity form omits remove_entity; non-bool & forced remove_entity are rejected.
    f_req = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.t_req"}
    )
    f_req.hass = hass
    req_form = await f_req.async_step_init(None)
    assert req_form.get("type") is FlowResultType.FORM
    assert CONF_REMOVE_ENTITY not in _schema_key_names(req_form.get("data_schema"))
    assert req_form.get("description_placeholders") == {"entity_id": "sensor.t_req"}

    # Forced remove_entity=True on required sensor does NOT remove it.
    res_force_rm = await f_req.async_step_init({CONF_REMOVE_ENTITY: True})
    assert res_force_rm.get("errors") == {CONF_REPLACEMENT_ENTITY: "replacement_or_remove_required"}
    assert entry.data[CONF_TEMP_SENSORS] == ["sensor.t_req"]

    # Blank, non-string, malformed, same-entity, and wrong-domain replacements are rejected.
    for bad_val, expected_err in (
        ("   ", "replacement_or_remove_required"),
        (123, "replacement_or_remove_required"),
        ("invalid_eid", "invalid_replacement_entity"),
        ("Sensor.Upper", "invalid_replacement_entity"),
        ("sensor.t_req", "invalid_replacement_entity"),
        ("light.wrong_domain", "invalid_replacement_entity"),
    ):
        err_res = await f_req.async_step_init({CONF_REPLACEMENT_ENTITY: bad_val})
        assert err_res.get("type") is FlowResultType.FORM
        assert err_res.get("errors") == {CONF_REPLACEMENT_ENTITY: expected_err}

    # Valid padded replacement updates entry.data and migrates CONF_SENSOR_PLACEMENTS.
    ok_t = await f_req.async_step_init({CONF_REPLACEMENT_ENTITY: "  sensor.t_new  "})
    assert ok_t.get("type") is FlowResultType.CREATE_ENTRY
    assert entry.data[CONF_TEMP_SENSORS] == ["sensor.t_new"]
    assert entry.options[CONF_SENSOR_PLACEMENTS] == {"sensor.t_new": "canopy"}

    # 3) Optional camera entity: multi-domain selector, string "false" does NOT unbind!
    f_cam = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "camera.mixed"}
    )
    f_cam.hass = hass
    cam_form = await f_cam.async_step_init(None)
    assert CONF_REMOVE_ENTITY in _schema_key_names(cam_form.get("data_schema"))

    # String "false" must NOT coerce to True and accidentally delete the camera!
    res_str_bool = await f_cam.async_step_init({CONF_REMOVE_ENTITY: "false"})
    assert res_str_bool.get("type") is FlowResultType.FORM
    assert res_str_bool.get("errors") == {CONF_REPLACEMENT_ENTITY: "replacement_or_remove_required"}
    assert CONF_TENT_CAMERAS in entry.options

    # Cross-domain camera replacement (mixed-case camera.mixed -> image.cam_new) preserves label.
    res_cam_rep = await f_cam.async_step_init({CONF_REPLACEMENT_ENTITY: "image.cam_new"})
    assert res_cam_rep.get("type") is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_TENT_CAMERAS] == [{"entity_id": "image.cam_new", "label": "Top"}]

    # Unbinding the last camera clears CONF_TENT_CAMERAS and resets snapshot cadence to 0.
    f_cam_rm = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "image.cam_new"}
    )
    f_cam_rm.hass = hass
    assert (await f_cam_rm.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY
    assert CONF_TENT_CAMERAS not in entry.options
    assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 0

    # 4) Actuator uniqueness rejection on colliding irrigation pump replacement.
    f_pump = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "switch.pump_b_gone"}
    )
    f_pump.hass = hass
    res_dup = await f_pump.async_step_init({CONF_REPLACEMENT_ENTITY: "switch.pump_a"})
    assert res_dup.get("errors") == {CONF_REPLACEMENT_ENTITY: "actuator_already_assigned"}
    res_pump_ok = await f_pump.async_step_init({CONF_REPLACEMENT_ENTITY: "valve.pump_b_new"})
    assert res_pump_ok.get("type") is FlowResultType.CREATE_ENTRY

    # 5) Device wiring cleanup: orphaned removal vs partial aux removal vs replacement.
    f_rm_ctrl = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "fan.circ_1"}
    )
    f_rm_ctrl.hass = hass
    assert (await f_rm_ctrl.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY
    assert not any(s.title == "Circ 1 Wiring" for s in entry.subentries.values())

    f_rm_aux = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.circ2_w"}
    )
    f_rm_aux.hass = hass
    assert (await f_rm_aux.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY
    circ2_sub = next(s for s in entry.subentries.values() if s.title == "Circ 2 Wiring")
    assert CONF_BINDING_POWER_SENSOR not in circ2_sub.data
    assert circ2_sub.data[CONF_BINDING_MODE_SELECT] == "select.circ2_mode"

    # 6) Shared Lung-Room sibling sync & selective sibling issue pruning.
    issue_reg = ir.async_get(hass)
    clear_issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{sib_clear.entry_id}_binary_sensor.room_win"
    keep_issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{sib_keep.entry_id}_binary_sensor.room_win"
    for iid in (clear_issue_id, keep_issue_id):
        ir.async_create_issue(
            hass,
            DOMAIN,
            iid,
            is_fixable=True,
            severity=ir.IssueSeverity.WARNING,
            translation_key="missing_source_entity",
            translation_placeholders={"growbox": "Sib", "entity_id": "binary_sensor.room_win"},
        )

    f_win = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "binary_sensor.room_win"}
    )
    f_win.hass = hass
    assert (await f_win.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY

    # sib_clear no longer references room_win -> issue pruned; sib_keep still references it -> kept.
    assert issue_reg.async_get_issue(DOMAIN, clear_issue_id) is None
    assert issue_reg.async_get_issue(DOMAIN, keep_issue_id) is not None
    assert CONF_WINDOW_SENSORS not in next(iter(sib_clear.subentries.values())).data
    assert CONF_WINDOW_SENSORS not in next(iter(sib_keep.subentries.values())).data
    assert CONF_WINDOW_SENSORS not in next(iter(sib_diverged.subentries.values())).data


def test_resolve_select_option_and_grow_light_subentry_detection(hass: HomeAssistant) -> None:
    """Select option lookup handles missing/non-list/mixed options; subentry light binding matches."""
    assert flows_mod._resolve_select_option(hass, "select.absent", "on", default="On") == "On"
    assert flows_mod._resolve_select_option(hass, "select.absent", "off") is None

    hass.states.async_set("select.bad_opts", "auto", {"options": "not_a_list"})
    assert flows_mod._resolve_select_option(hass, "select.bad_opts", "on", default="On") == "On"

    hass.states.async_set("select.mixed_opts", "auto", {"options": [None, 7, "  off  ", "On"]})
    assert flows_mod._resolve_select_option(hass, "select.mixed_opts", "OFF") == "  off  "
    assert flows_mod._resolve_select_option(hass, "select.mixed_opts", "missing") is None

    # _subentry_matches_grow_light_mode covers: no grow lights, non-binding subentries, missing
    # fields, mismatched control/mode, and exact/case-insensitive match.
    no_light = make_growbox_entry(entry_id="no_light", name="No Light")
    assert flows_mod._subentry_matches_grow_light_mode(no_light, "select.led_mode") is False

    with_light = make_growbox_entry(
        entry_id="sub_light",
        name="Sub Light",
        grow_light="number.led_dim",
        subentries_data=(
            ConfigSubentryData(
                data={CONF_ROOM_NAME: "Room"},
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Room",
                unique_id="lr:sub_light",
            ),
            ConfigSubentryData(
                data={CONF_BINDING_CONTROL_ENTITY: "number.led_dim"},
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="No Mode",
                unique_id="db:no_mode",
            ),
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "fan.other",
                    CONF_BINDING_MODE_SELECT: "select.led_mode",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Other Ctrl",
                unique_id="db:other_ctrl",
            ),
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "number.led_dim",
                    CONF_BINDING_MODE_SELECT: "Select.Led_Mode",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Led Wiring",
                unique_id="db:led_wiring",
            ),
        ),
    )
    assert flows_mod._subentry_matches_grow_light_mode(with_light, "select.other") is False
    assert flows_mod._subentry_matches_grow_light_mode(with_light, "select.led_mode") is True


async def test_ac_infinity_conflict_flow_dark_guard_events_unloading_and_errors(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """UIS takeover enforces flowering dark guard, context attribution, unloading, and error paths."""
    await hass.config.async_set_time_zone("UTC")
    # 02:00 UTC is inside 12/12 flowering dark period (default lights_on=06:00).
    freezer.move_to("2026-06-15T02:00:00+00:00")

    hass.states.async_set("sensor.uis_t", "22.0")
    hass.states.async_set("sensor.uis_h", "52.0")
    hass.states.async_set("number.uis_led", "0", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set(
        "select.uis_led_mode", "Auto", {"options": ["Off", "On", "Auto", "Schedule"]}
    )
    hass.states.async_set("number.uis_fan", "3", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("select.uis_fan_mode", "VPD", {"options": ["Off", "On", "Auto", "VPD"]})

    other = MockConfigEntry(domain="esphome", entry_id="esp_uis", title="ESP")
    other.add_to_hass(hass)

    # 1) Abort paths for invalid/missing/wrong-domain entry_id.
    for bad_data in (
        None,
        {"entry_id": "   "},
        {"entry_id": "missing"},
        {"entry_id": other.entry_id},
    ):
        f_abort = AcInfinityConflictRepairFlow(bad_data)
        f_abort.hass = hass
        res_abort = await f_abort.async_step_init(None)
        assert res_abort.get("type") is FlowResultType.ABORT
        assert res_abort.get("reason") == "entry_not_found"

    entry = make_growbox_entry(
        entry_id="uis_tent",
        name="UIS Tent",
        temp_sensors=("sensor.uis_t",),
        humidity_sensors=("sensor.uis_h",),
        grow_light="number.uis_led",
        grow_light_mode_select="select.uis_led_mode",
        exhaust_fan="number.uis_fan",
        initial_phase="early_flower",
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    expire_startup_grace(entry.runtime_data)

    coord = entry.runtime_data.coordinator
    coord.adapters["number.uis_fan"] = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_fan",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_fan",
        mode_select_entity_id="select.uis_fan_mode",
    )

    cmd_events: list[Event[dict[str, object]]] = []

    @callback
    def _on_command(event: Event[dict[str, object]]) -> None:
        cmd_events.append(event)

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_COMMAND, _on_command)
    try:
        # 2) Initial form and pre-dispatch validation failures (no command event fired).
        f_none_mode = AcInfinityConflictRepairFlow(
            {"entry_id": entry.entry_id, "mode_entity_id": None}
        )
        f_none_mode.hass = hass
        init_form = await f_none_mode.async_step_init(None)
        assert init_form.get("type") is FlowResultType.FORM
        assert init_form.get("description_placeholders") == {"entity_id": ""}
        assert (await f_none_mode.async_step_init({})).get("errors") == {
            "base": "mode_switch_failed"
        }

        for bad_mode in ("not_an_entity", "switch.wrong_domain"):
            f_bad = AcInfinityConflictRepairFlow(
                {"entry_id": entry.entry_id, "mode_entity_id": bad_mode}
            )
            f_bad.hass = hass
            assert (await f_bad.async_step_init({})).get("errors") == {"base": "mode_switch_failed"}

        # Missing select.select_option service fails before emitting any command event.
        hass.services.async_remove("select", "select_option")
        f_no_srv = AcInfinityConflictRepairFlow(
            {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_fan_mode"}
        )
        f_no_srv.hass = hass
        assert (await f_no_srv.async_step_init({})).get("errors") == {"base": "mode_switch_failed"}
        await hass.async_block_till_done()
        assert cmd_events == []

        # 3) Register recording select.select_option service and exercise dark-period guards.
        service_calls: list[tuple[dict[str, object], str]] = []
        service_error: Exception | None = None
        unload_during_call = False

        async def _handle_select(call: ServiceCall) -> None:
            if service_error is not None:
                raise service_error
            service_calls.append((dict(call.data), call.context.id))
            if unload_during_call:
                coord._unloading = True
            eid = str(call.data["entity_id"])
            st = hass.states.get(eid)
            attrs = dict(st.attributes) if st is not None else {}
            hass.states.async_set(eid, str(call.data["option"]), attrs, context=call.context)

        hass.services.async_register("select", "select_option", _handle_select)
        hass.services.async_register("number", "set_value", AsyncMock())

        # Case A: GROW_LIGHT during flowering dark switches to "Off" (never "On"), matched via role.
        f_light_off = AcInfinityConflictRepairFlow(
            {
                "entry_id": entry.entry_id,
                "mode_entity_id": "  Select.UIS_Led_Mode  ",
                "role": "  GROW_LIGHT  ",
            }
        )
        f_light_off.hass = hass
        res_off = await f_light_off.async_step_init({})
        await hass.async_block_till_done()
        assert res_off.get("type") is FlowResultType.CREATE_ENTRY
        assert service_calls[-1][0] == {"entity_id": "select.uis_led_mode", "option": "Off"}
        assert cmd_events[-1].context.id == service_calls[-1][1]
        assert cmd_events[-1].data == {
            CONF_NAME: "UIS Tent",
            "reason_key": "ac_infinity_mode_takeover",
            "target_entity_id": "select.uis_led_mode",
            "manual": True,
        }

        # Case B: GROW_LIGHT without "Off" option refuses takeover during flowering dark
        # (also exercises live adapter lookup when "role" is absent from issue data).
        hass.states.async_set("select.uis_led_mode", "Auto", {"options": ["On", "Auto"]})
        calls_before = len(service_calls)
        events_before = len(cmd_events)
        f_block = AcInfinityConflictRepairFlow(
            {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_led_mode"}
        )
        f_block.hass = hass
        res_block = await f_block.async_step_init({})
        await hass.async_block_till_done()
        assert res_block.get("type") is FlowResultType.FORM
        assert res_block.get("errors") == {"base": "dark_period_light_blocked"}
        assert len(service_calls) == calls_before
        assert len(cmd_events) == events_before

        # Case C: Non-GROW_LIGHT UIS port switches to "On" during flowering dark & tracks context.
        f_fan = AcInfinityConflictRepairFlow(
            {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_fan_mode"}
        )
        f_fan.hass = hass
        res_fan = await f_fan.async_step_init({})
        await hass.async_block_till_done()
        assert res_fan.get("type") is FlowResultType.CREATE_ENTRY
        assert service_calls[-1][0] == {"entity_id": "select.uis_fan_mode", "option": "On"}
        assert entry.runtime_data.override_tracker.is_on_hold("number.uis_fan") is False

        # Case D: Loaded entry unloading fails closed for GROW_LIGHT (via stored binding lookup).
        coord._unloading = True
        try:
            f_unloading = AcInfinityConflictRepairFlow(
                {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_led_mode"}
            )
            f_unloading.hass = hass
            res_unloading = await f_unloading.async_step_init({})
            assert res_unloading.get("errors") == {"base": "dark_period_light_blocked"}
        finally:
            coord._unloading = False

        # Case E: Unloaded entry with GROW_LIGHT mode_select only on device_binding subentry
        # STILL fails closed!
        sub_light_entry = make_growbox_entry(
            entry_id="uis_sub_unloaded",
            name="Unloaded Sub Light",
            grow_light="number.sub_led",
            subentries_data=(
                ConfigSubentryData(
                    data={
                        CONF_BINDING_CONTROL_ENTITY: "number.sub_led",
                        CONF_BINDING_MODE_SELECT: "select.sub_led_mode",
                    },
                    subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                    title="Sub Led",
                    unique_id="db:sub_led",
                ),
            ),
        )
        sub_light_entry.add_to_hass(hass)
        hass.states.async_set("select.sub_led_mode", "Auto", {"options": ["On", "Auto"]})
        f_sub_unloaded = AcInfinityConflictRepairFlow(
            {"entry_id": sub_light_entry.entry_id, "mode_entity_id": "select.sub_led_mode"}
        )
        f_sub_unloaded.hass = hass
        assert (await f_sub_unloaded.async_step_init({})).get("errors") == {
            "base": "dark_period_light_blocked"
        }

        # Non-grow-light port on unloaded entry switches to "On" using a fresh Context().
        hass.states.async_set("select.unloaded_fan_mode", "Auto", {"options": ["off", "on"]})
        f_unloaded_fan = AcInfinityConflictRepairFlow(
            {"entry_id": sub_light_entry.entry_id, "mode_entity_id": "select.unloaded_fan_mode"}
        )
        f_unloaded_fan.hass = hass
        res_unloaded_fan = await f_unloaded_fan.async_step_init({})
        assert res_unloaded_fan.get("type") is FlowResultType.CREATE_ENTRY
        assert service_calls[-1][0] == {"entity_id": "select.unloaded_fan_mode", "option": "on"}

        # Case F: Flowering DAY (12:00 UTC) allows GROW_LIGHT takeover to "On".
        freezer.move_to("2026-06-15T12:00:00+00:00")
        f_day_light = AcInfinityConflictRepairFlow(
            {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_led_mode"}
        )
        f_day_light.hass = hass
        assert (await f_day_light.async_step_init({})).get("type") is FlowResultType.CREATE_ENTRY
        assert service_calls[-1][0] == {"entity_id": "select.uis_led_mode", "option": "On"}

        # Case G: Mid-call unloading skips post-call coordinator refresh cleanly.
        unload_during_call = True
        with patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_refresh:
            f_mid_unload = AcInfinityConflictRepairFlow(
                {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_fan_mode"}
            )
            f_mid_unload.hass = hass
            assert (await f_mid_unload.async_step_init({})).get(
                "type"
            ) is FlowResultType.CREATE_ENTRY
            mock_refresh.assert_not_awaited()
        unload_during_call = False
        coord._unloading = False

        # Case H: HomeAssistantError, ServiceValidationError, ServiceNotFound, and TimeoutError
        # all map to mode_switch_failed without refreshing coordinator.
        for exc in (
            HomeAssistantError("offline"),
            ServiceValidationError("bad option"),
            ServiceNotFound("select", "select_option"),
            TimeoutError("timed out"),
        ):
            service_error = exc
            with patch.object(coord, "async_refresh", new_callable=AsyncMock) as mock_refresh:
                f_err = AcInfinityConflictRepairFlow(
                    {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_fan_mode"}
                )
                f_err.hass = hass
                res_err = await f_err.async_step_init({})
                assert res_err.get("type") is FlowResultType.FORM
                assert res_err.get("errors") == {"base": "mode_switch_failed"}
                mock_refresh.assert_not_awaited()
        service_error = None
    finally:
        unsub()


async def test_irrigation_lockout_flow_aborts_placeholders_errors_and_clearing(
    hass: HomeAssistant,
) -> None:
    """Irrigation lockout repair validates entry/subentry, formats labels, and clears safely."""
    other = MockConfigEntry(domain="esphome", entry_id="esp_irr", title="ESP")
    other.add_to_hass(hass)

    entry = make_growbox_entry(
        entry_id="irr_repair_entry",
        name="Hydro Tent",
        options={CONF_LEAK_SENSOR: "binary_sensor.irr_leak"},
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ZONE_NAME: "Bed One",
                    CONF_IRRIGATION_ACTUATOR: "valve.bed1",
                },
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Bed One",
                unique_id="irr:bed_one",
            ),
            ConfigSubentryData(
                data={CONF_IRRIGATION_ACTUATOR: "valve.bed2"},
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="   ",
                unique_id="irr:bed_blank_title",
            ),
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Cellar",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Cellar",
                unique_id="lr:cellar",
            ),
        ),
    )
    entry.add_to_hass(hass)

    zone_subs = [
        s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    ]
    named_sub = next(s for s in zone_subs if s.title == "Bed One")
    blank_title_sub = next(s for s in zone_subs if s.title == "   ")
    lung_sub = next(
        s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
    )

    # 1) Abort paths: None data, invalid/missing/wrong-domain entry, missing/deleted/wrong-type sub.
    for bad_data in (
        None,
        {"entry_id": "missing", "zone_id": named_sub.subentry_id},
        {"entry_id": other.entry_id, "zone_id": named_sub.subentry_id},
        {"entry_id": entry.entry_id, "zone_id": None},
        {"entry_id": entry.entry_id, "zone_id": "   "},
        {"entry_id": entry.entry_id, "zone_id": "deleted_subentry"},
        {"entry_id": entry.entry_id, "zone_id": lung_sub.subentry_id},
    ):
        f_abort = IrrigationLockoutRepairFlow(bad_data)
        f_abort.hass = hass
        res_abort = await f_abort.async_step_init(None)
        assert res_abort.get("type") is FlowResultType.ABORT
        assert res_abort.get("reason") == "entry_not_found"

    # 2) Form placeholder fallbacks: explicit zone/reason > sub.title > zone_id.
    f_explicit = IrrigationLockoutRepairFlow(
        {
            "entry_id": entry.entry_id,
            "zone_id": named_sub.subentry_id,
            "zone": "  Custom Bed  ",
            "reason": "  Leak detected  ",
        }
    )
    f_explicit.hass = hass
    assert (await f_explicit.async_step_init(None)).get("description_placeholders") == {
        "zone": "Custom Bed",
        "reason": "Leak detected",
    }

    f_title_fallback = IrrigationLockoutRepairFlow(
        {
            "entry_id": entry.entry_id,
            "zone_id": named_sub.subentry_id,
            "zone": "   ",
            "reason": None,
        }
    )
    f_title_fallback.hass = hass
    assert (await f_title_fallback.async_step_init(None)).get("description_placeholders") == {
        "zone": "Bed One",
        "reason": "",
    }

    f_id_fallback = IrrigationLockoutRepairFlow(
        {"entry_id": entry.entry_id, "zone_id": blank_title_sub.subentry_id}
    )
    f_id_fallback.hass = hass
    assert (await f_id_fallback.async_step_init(None)).get("description_placeholders") == {
        "zone": blank_title_sub.subentry_id,
        "reason": "",
    }

    # 3) Unloaded lockout clear: blocked while leak active, ServiceValidationError caught, then ok.
    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load()
    state.irrigation_zones[named_sub.subentry_id] = IrrigationZonePersistentState(
        daily_runtime_seconds=45.0,
        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
    )
    await store.async_save(state)

    hass.states.async_set("binary_sensor.irr_leak", "on")
    res_active = await f_explicit.async_step_init({})
    assert res_active.get("type") is FlowResultType.FORM
    assert res_active.get("errors") == {"base": "lockout_condition_active"}

    # ServiceValidationError raised by clear helper maps cleanly to lockout_condition_active.
    with patch.object(
        flows_mod,
        "async_clear_irrigation_lockout",
        new_callable=AsyncMock,
        side_effect=ServiceValidationError("still locked"),
    ):
        res_sve = await f_explicit.async_step_init({})
        assert res_sve.get("type") is FlowResultType.FORM
        assert res_sve.get("errors") == {"base": "lockout_condition_active"}

    hass.states.async_set("binary_sensor.irr_leak", "off")
    res_cleared = await f_explicit.async_step_init({})
    assert res_cleared.get("type") is FlowResultType.CREATE_ENTRY
    reloaded = await store.async_load()
    assert reloaded.irrigation_zones[named_sub.subentry_id].locked_status is None
    assert reloaded.irrigation_zones[named_sub.subentry_id].daily_runtime_seconds == 45.0


async def test_unbind_missing_aux_preserves_named_device_binding_and_prunes_unnamed(
    hass: HomeAssistant,
) -> None:
    """Unbinding a missing aux entity preserves naming-only bindings and prunes unnamed ones."""
    entry = make_growbox_entry(
        entry_id="rebind_named_binding",
        name="Named Binding Tent",
        temp_sensors=("sensor.nb_t",),
        humidity_sensors=("sensor.nb_h",),
        grow_light="light.nb_led",
        circulation_fans=("fan.nb_c1", "fan.nb_c2"),
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "light.nb_led",
                    CONF_BINDING_NAME: "Main LED",
                    CONF_BINDING_POWER_SENSOR: "sensor.led_w_missing",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Main LED",
                unique_id="device_binding:light.nb_led",
            ),
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "fan.nb_c1",
                    CONF_BINDING_NAME: "   ",
                    CONF_BINDING_POWER_SENSOR: "sensor.c1_w_missing",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Blank Name Wiring",
                unique_id="device_binding:fan.nb_c1",
            ),
            ConfigSubentryData(
                data={
                    CONF_BINDING_CONTROL_ENTITY: "fan.nb_c2",
                    CONF_BINDING_NAME: "Clip Fan",
                },
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Clip Fan",
                unique_id="device_binding:fan.nb_c2",
            ),
        ),
    )
    entry.add_to_hass(hass)

    # 1) Unbinding the sole aux slot on a named binding keeps the subentry intact with its name.
    f_named = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.led_w_missing"}
    )
    f_named.hass = hass
    assert (await f_named.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY
    led_sub = next(
        s for s in entry.subentries.values() if s.unique_id == "device_binding:light.nb_led"
    )
    assert led_sub.data[CONF_BINDING_NAME] == "Main LED"
    assert CONF_BINDING_POWER_SENSOR not in led_sub.data

    # 2) Unbinding the sole aux slot on a binding without a non-empty name deletes the subentry.
    f_unnamed = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.c1_w_missing"}
    )
    f_unnamed.hass = hass
    assert (await f_unnamed.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY
    assert not any(s.unique_id == "device_binding:fan.nb_c1" for s in entry.subentries.values())

    # 3) Unbinding the control entity itself still removes even a named device_binding subentry.
    f_ctrl = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "fan.nb_c2"}
    )
    f_ctrl.hass = hass
    assert (await f_ctrl.async_step_init({CONF_REMOVE_ENTITY: True})).get(
        "type"
    ) is FlowResultType.CREATE_ENTRY
    assert not any(s.unique_id == "device_binding:fan.nb_c2" for s in entry.subentries.values())
