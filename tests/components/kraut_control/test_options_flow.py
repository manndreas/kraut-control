"""Integration tests for OptionsFlow tuning, sensor placements, auxiliary sensors, and camera."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, patch

import probatio as vol
import pytest
from homeassistant import config_entries
from homeassistant.config_entries import ConfigEntry, ConfigFlowResult
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, section
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.bindings import get_role_binding
from custom_components.kraut_control.const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DOMAIN,
    EXPORT_FORMAT_MARKDOWN,
    SECTION_ADDITIONAL_CAMERAS,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.models import (
    ActuatorRole,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    SensorPlacement,
)
from custom_components.kraut_control.flows.options import KrautControlOptionsFlow
from custom_components.kraut_control.flows.options_schemas import (
    FORM_PRIMARY_CAMERA,
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_tuning_schema,
    build_sensor_placement_groups,
)
from custom_components.kraut_control.models import KrautControlRuntimeData
from custom_components.kraut_control.persistence import KrautControlStore
from custom_components.kraut_control.repairs import (
    CONF_REPLACEMENT_ENTITY,
    ISSUE_MISSING_ENTITY_PREFIX,
    RebindMissingEntityRepairFlow,
)

from ._helpers import create_growbox_entry, make_growbox_entry

_EXPECTED_MENU_OPTIONS = [
    "tuning",
    "sensor_placements",
    "auxiliary_sensors",
    "camera",
]


def _coordinator(entry: ConfigEntry[object]) -> KrautControlCoordinator:
    """Return the typed coordinator attached to a loaded growbox ConfigEntry."""
    runtime = entry.runtime_data
    assert isinstance(runtime, KrautControlRuntimeData)
    return runtime.coordinator


def _attach_options_flow(
    hass: HomeAssistant,
    entry: ConfigEntry[object],
) -> KrautControlOptionsFlow:
    """Attach a ``KrautControlOptionsFlow`` directly to ``hass`` and ``entry``."""
    flow = KrautControlOptionsFlow()
    flow.hass = hass
    flow.handler = entry.entry_id
    return flow


async def _open_options_step(
    hass: HomeAssistant,
    entry_id: str,
    step_id: str,
) -> ConfigFlowResult:
    """Open the OptionsFlow menu, verify its canonical items, and navigate to ``step_id``."""
    menu = await hass.config_entries.options.async_init(entry_id)
    assert menu.get("type") is FlowResultType.MENU
    assert menu.get("step_id") == "init"
    assert menu.get("menu_options") == _EXPECTED_MENU_OPTIONS

    form = await hass.config_entries.options.async_configure(
        str(menu["flow_id"]),
        {"next_step_id": step_id},
    )
    assert form.get("type") is FlowResultType.FORM
    assert form.get("step_id") == step_id
    assert not form.get("errors")
    return form


def _schema_fields(schema: vol.Schema | None) -> dict[str, tuple[vol.Marker, object]]:
    """Index a Probatio schema by string field key."""
    assert schema is not None
    return {str(marker.schema): (marker, val) for marker, val in schema.schema.items()}


def _section_schema(schema: vol.Schema | None, key: str) -> section:
    """Return the collapsible HA ``section`` object for ``key``."""
    _, validator = _schema_fields(schema)[key]
    assert isinstance(validator, section)
    return validator


def _marker_default(marker: vol.Marker) -> object:
    """Evaluate and return a required/optional marker's default value."""
    assert isinstance(marker, (vol.Required, vol.Optional))
    assert callable(marker.default)
    return marker.default()


def _suggested_value(marker: vol.Marker) -> object:
    """Return a marker's ``suggested_value`` when set, otherwise ``None``."""
    if isinstance(marker.description, dict):
        return marker.description.get("suggested_value")
    return None


async def test_options_flow_tuning_and_auxiliary_sensor_clearing(hass: HomeAssistant) -> None:
    """Verify OptionsFlow menu and setting/clearing optional tent sensors and camera."""
    entry = await create_growbox_entry(hass, "Options Tent")

    tuning_form = await _open_options_step(hass, entry.entry_id, "tuning")
    # Photoperiod tents intentionally hide autoflower_hours_on in the Tuning schema
    tuning_fields = _schema_fields(tuning_form.get("data_schema"))
    assert CONF_AUTOFLOWER_HOURS_ON not in tuning_fields

    tuning_done = await hass.config_entries.options.async_configure(
        str(tuning_form["flow_id"]),
        {
            CONF_FUSION_STRATEGY: "canopy_priority",
            CONF_PROPAGATION_DOME_USED: True,
            CONF_MANUAL_HOLD_MINUTES: 45,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.34,
            SECTION_QUIET_HOURS: {
                CONF_QUIET_HOURS_ENABLED: True,
                CONF_QUIET_HOURS_START: "22:30:00",
                CONF_QUIET_HOURS_END: "06:30:00",
                CONF_QUIET_MAX_FAN_PCT: 40.0,
            },
            SECTION_EXPERT_OFFSETS: {
                CONF_DAY_LEAF_TEMP_OFFSET_C: -1.8,
                CONF_NIGHT_LEAF_TEMP_OFFSET_C: -0.2,
                CONF_MIN_DIM_PERCENT: 12.0,
            },
        },
    )
    assert tuning_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_FUSION_STRATEGY] == "canopy_priority"
    assert entry.options[CONF_PROPAGATION_DOME_USED] is True
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 45
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.34)
    assert entry.options[CONF_QUIET_HOURS_ENABLED] is True
    assert entry.options[CONF_QUIET_HOURS_START] == "22:30:00"
    assert entry.options[CONF_QUIET_HOURS_END] == "06:30:00"
    assert entry.options[CONF_QUIET_MAX_FAN_PCT] == pytest.approx(40.0)
    assert entry.options[CONF_DAY_LEAF_TEMP_OFFSET_C] == pytest.approx(-1.8)
    assert entry.options[CONF_NIGHT_LEAF_TEMP_OFFSET_C] == pytest.approx(-0.2)
    assert entry.options[CONF_MIN_DIM_PERCENT] == pytest.approx(12.0)
    assert SECTION_QUIET_HOURS not in entry.options
    assert SECTION_EXPERT_OFFSETS not in entry.options
    assert SECTION_DASHBOARD_EXPORT not in entry.options

    # Dedicated camera step: native HA camera options stored canonically under CONF_TENT_CAMERAS
    cam_form = await _open_options_step(hass, entry.entry_id, "camera")
    cam_done = await hass.config_entries.options.async_configure(
        str(cam_form["flow_id"]),
        {
            FORM_PRIMARY_CAMERA: "camera.tent_cam",
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
        },
    )
    assert cam_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent_cam"}]
    assert FORM_PRIMARY_CAMERA not in entry.options
    assert entry.options[CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE

    # Auxiliary sensors: set then clear — camera options remain intact
    aux_form = await _open_options_step(hass, entry.entry_id, "auxiliary_sensors")
    aux_saved = await hass.config_entries.options.async_configure(
        str(aux_form["flow_id"]),
        {
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_leaf",
            CONF_LEAK_SENSOR: "binary_sensor.leak",
        },
    )
    assert aux_saved.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_IR_LEAF_TEMP_SENSOR] == "sensor.ir_leaf"
    assert entry.options[CONF_LEAK_SENSOR] == "binary_sensor.leak"
    assert entry.options[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent_cam"}]
    assert SECTION_POWER_AND_LUX not in entry.options

    aux_form2 = await _open_options_step(hass, entry.entry_id, "auxiliary_sensors")
    aux_cleared = await hass.config_entries.options.async_configure(str(aux_form2["flow_id"]), {})
    assert aux_cleared.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert CONF_IR_LEAF_TEMP_SENSOR not in entry.options
    assert CONF_LEAK_SENSOR not in entry.options
    assert entry.options[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent_cam"}]

    cam_form2 = await _open_options_step(hass, entry.entry_id, "camera")
    cam_cleared = await hass.config_entries.options.async_configure(str(cam_form2["flow_id"]), {})
    assert cam_cleared.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert CONF_TENT_CAMERAS not in entry.options
    assert FORM_PRIMARY_CAMERA not in entry.options


async def test_config_flow_advanced_light_and_exhaust_sections_flatten_to_bindings(
    hass: HomeAssistant,
) -> None:
    """Verify collapsed advanced light and exhaust sections flatten into canonical bindings."""
    init_adv = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert init_adv.get("type") is FlowResultType.FORM
    assert init_adv.get("step_id") == "user"
    assert not init_adv.get("errors")

    adv_s2 = await hass.config_entries.flow.async_configure(
        str(init_adv["flow_id"]),
        {
            CONF_NAME: "Advanced Exhaust Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value,
            CONF_INITIAL_PHASE: GrowthPhase.EARLY_VEG.value,
            CONF_PHASE_DAY: 1,
        },
    )
    assert adv_s2.get("type") is FlowResultType.FORM
    assert adv_s2.get("step_id") == "actuators"
    assert not adv_s2.get("errors")

    adv_s3 = await hass.config_entries.flow.async_configure(
        str(adv_s2["flow_id"]),
        {
            CONF_GROW_LIGHT: "number.led_dimmer",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "number.uis_speed",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            SECTION_ADVANCED_LIGHT: {
                CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_relay",
            },
            SECTION_ADVANCED_EXHAUST: {
                CONF_EXHAUST_MODE_SELECT: "select.uis_mode",
                CONF_EXHAUST_POWER_SENSOR: "sensor.uis_power",
            },
        },
    )
    assert adv_s3.get("type") is FlowResultType.FORM
    assert adv_s3.get("step_id") == "climate"
    assert not adv_s3.get("errors")

    adv_done = await hass.config_entries.flow.async_configure(
        str(adv_s3["flow_id"]),
        {CONF_OPERATING_MODE: OperatingMode.ADVISOR.value},
    )
    assert adv_done.get("type") is FlowResultType.CREATE_ENTRY
    adv_data = adv_done.get("data", {})
    assert SECTION_ADVANCED_LIGHT not in adv_data
    assert SECTION_ADVANCED_EXHAUST not in adv_data

    adv_light = get_role_binding(adv_data, ActuatorRole.GROW_LIGHT)
    adv_exh = get_role_binding(adv_data, ActuatorRole.EXHAUST_FAN)
    assert adv_light is not None
    assert adv_light.power_switch == "switch.led_relay"
    assert adv_exh is not None
    assert adv_exh.mode_select == "select.uis_mode"
    assert adv_exh.power_sensor == "sensor.uis_power"
    assert CONF_GROW_LIGHT_POWER_SWITCH not in adv_data
    assert CONF_EXHAUST_MODE_SELECT not in adv_data
    assert CONF_EXHAUST_POWER_SENSOR not in adv_data


async def test_options_flow_auto_export_options_and_run_lifecycle_helpers(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify OptionsFlow auto-export options and loaded coordinator run lifecycle actions."""
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    entry = await create_growbox_entry(hass, "Lifecycle Tent")
    await hass.async_block_till_done()

    tuning = await _open_options_step(hass, entry.entry_id, "tuning")
    tuning_done = await hass.config_entries.options.async_configure(
        str(tuning["flow_id"]),
        {
            SECTION_DASHBOARD_EXPORT: {
                CONF_AUTO_EXPORT_ON_FINISH: True,
                CONF_AUTO_EXPORT_FORMAT: EXPORT_FORMAT_MARKDOWN,
            },
        },
    )
    assert tuning_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_AUTO_EXPORT_ON_FINISH] is True
    assert entry.options[CONF_AUTO_EXPORT_FORMAT] == EXPORT_FORMAT_MARKDOWN
    assert SECTION_DASHBOARD_EXPORT not in entry.options

    coord = _coordinator(entry)
    await coord.async_finish_run(
        next_phase=GrowthPhase.DRYING,
        notes="Harvested at milky trichomes",
        dry_yield_grams=None,
        save_export=True,
    )
    assert coord.stored_state.active_phase.value == GrowthPhase.DRYING
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.notes == "Harvested at milky trichomes"
    assert coord.stored_state.last_run_summary.export_path is not None

    # Starting a new run from drying records drying_days on last_run_summary
    await coord.async_start_new_run(
        run_name="Amnesia Haze #2",
        genetics_type=None,
        initial_phase=GrowthPhase.EARLY_VEG,
        phase_day=4,
        operating_mode=OperatingMode.AUTOPILOT,
    )
    assert coord.stored_state.active_phase.value == GrowthPhase.EARLY_VEG
    assert coord.stored_state.current_run_metadata.run_name == "Amnesia Haze #2"
    assert coord.stored_state.run_counter == 2
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.drying_days == 1

    # Starting a new run from Advisor mode preserves Advisor mode
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    await coord.async_start_new_run(
        run_name=None,
        genetics_type=None,
        initial_phase=GrowthPhase.SEEDLING,
        phase_day=1,
        operating_mode=OperatingMode.ADVISOR,
    )
    assert coord.stored_state.operating_mode.value == OperatingMode.ADVISOR


async def test_unloaded_options_lifecycle_and_shared_lung_room_repair_sync(
    hass: HomeAssistant,
) -> None:
    """Verify run lifecycle preserves lifetime kWh and Repair flow syncs shared Lung Rooms."""
    tent_a = await create_growbox_entry(hass, "Lifecycle Tent A")
    tent_b = await create_growbox_entry(hass, "Lifecycle Tent B")

    lung_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lung_init.get("type") is FlowResultType.FORM
    lung_done = await hass.config_entries.subentries.async_configure(
        str(lung_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Shared Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t_old"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lung_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    share_init = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert share_init.get("type") is FlowResultType.FORM
    share_done = await hass.config_entries.subentries.async_configure(
        str(share_init["flow_id"]),
        {"shared_lung_room_source": f"{tent_a.entry_id}:{next(iter(tent_a.subentries))}"},
    )
    assert share_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Rebind missing sensor via Repair flow on A -> B's shared Lung Room subentry updates too
    hass.states.async_set("sensor.room_t_new", "21.5", {"unit_of_measurement": "°C"})
    flow = RebindMissingEntityRepairFlow(
        {"entry_id": tent_a.entry_id, "missing_entity_id": "sensor.room_t_old"}
    )
    flow.hass = hass
    flow.context = {"issue_id": f"{ISSUE_MISSING_ENTITY_PREFIX}{tent_a.entry_id}_sensor.room_t_old"}
    res = await flow.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.room_t_new"})
    assert res.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_b = next(iter(tent_b.subentries.values()))
    assert sub_b.data[CONF_ROOM_TEMP_SENSORS] == ["sensor.room_t_new"]

    coord_a = _coordinator(tent_a)
    st = coord_a.stored_state
    st.counters = st.counters.__class__(
        run_started_at=st.counters.run_started_at,
        phase_started_at=st.counters.phase_started_at,
        energy=EnergyCounters(
            energy_kwh_current_run=12.5,
            lifetime_energy_kwh=42.5,
        ),
        last_tick_utc=st.counters.last_tick_utc,
    )
    await coord_a.async_start_new_run(
        run_name=None,
        genetics_type=None,
        initial_phase=GrowthPhase.SEEDLING,
        phase_day=1,
        operating_mode=OperatingMode.AUTOPILOT,
    )
    reloaded = await KrautControlStore(hass, tent_a.entry_id).async_load()
    assert reloaded.counters.energy.lifetime_energy_kwh == pytest.approx(42.5)
    assert reloaded.counters.energy.energy_kwh_current_run == pytest.approx(0.0)
    assert reloaded.active_phase is GrowthPhase.SEEDLING
    assert reloaded.run_counter >= 2
    assert len(reloaded.run_history) >= 1


async def test_options_flow_advisor_finish_export_and_corrupt_defaults(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify finish-run export phase context and corrupt-option schema recovery."""
    hass.config.config_dir = str(tmp_path)
    entry = await create_growbox_entry(hass, "Unloaded Advisor Tent")
    coord = _coordinator(entry)
    await coord.async_select_phase_option(GrowthPhase.LATE_FLOWER.value)
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)

    # finish_run passes pre-finish active_phase to async_maybe_auto_export
    with patch(
        "custom_components.kraut_control.coordinator.run_actions.async_maybe_auto_export",
        new_callable=AsyncMock,
    ) as mock_export:
        await coord.async_finish_run(
            next_phase=GrowthPhase.DRYING,
            notes=None,
            dry_yield_grams=None,
            save_export=True,
        )
    assert mock_export.await_count == 1
    assert mock_export.await_args is not None
    assert mock_export.await_args.kwargs["advisor_phase_override"] is GrowthPhase.LATE_FLOWER

    # Option schemas recover clean catalog defaults from None / NaN / inf / invalid strings
    corrupt_opts: dict[str, object] = {
        CONF_DAY_LEAF_TEMP_OFFSET_C: None,
        CONF_NIGHT_LEAF_TEMP_OFFSET_C: "bad",
        CONF_MIN_DIM_PERCENT: float("nan"),
        CONF_MANUAL_HOLD_MINUTES: None,
        CONF_ELECTRICITY_PRICE_PER_KWH: "oops",
        CONF_AUTOFLOWER_HOURS_ON: None,
        CONF_QUIET_MAX_FAN_PCT: None,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS: None,
        CONF_LUX_TO_PPFD_FACTOR: None,
        CONF_NOMINAL_PPFD_UMOL: float("inf"),
        CONF_CAMERA_VIEW: "invalid_view",
        CONF_CAMERA_SNAPSHOTS_PER_DAY: None,
    }
    tuning_fields = _schema_fields(
        build_options_tuning_schema(corrupt_opts, genetics_type=GeneticsType.AUTOFLOWER.value)
    )
    assert (
        _marker_default(tuning_fields[CONF_AUTOFLOWER_HOURS_ON][0]) == DEFAULT_AUTOFLOWER_HOURS_ON
    )
    assert (
        _marker_default(tuning_fields[CONF_MANUAL_HOLD_MINUTES][0]) == DEFAULT_MANUAL_HOLD_MINUTES
    )
    assert _marker_default(tuning_fields[CONF_ELECTRICITY_PRICE_PER_KWH][0]) == pytest.approx(
        DEFAULT_ELECTRICITY_PRICE_PER_KWH
    )

    aux_schema = build_options_auxiliary_sensors_schema(corrupt_opts)
    aux_fields = _schema_fields(aux_schema)
    assert (
        _marker_default(aux_fields[CONF_TENT_DOOR_OPEN_DELAY_SECONDS][0])
        == DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS
    )
    power_sec = _section_schema(aux_schema, SECTION_POWER_AND_LUX)
    power_fields = _schema_fields(power_sec.schema)
    assert _suggested_value(power_fields[CONF_NOMINAL_PPFD_UMOL][0]) is None

    cam_fields = _schema_fields(build_options_camera_schema(corrupt_opts))
    assert _marker_default(cam_fields[CONF_CAMERA_VIEW][0]) == DEFAULT_CAMERA_VIEW
    assert _marker_default(cam_fields[CONF_CAMERA_SNAPSHOTS_PER_DAY][0]) == str(
        DEFAULT_CAMERA_SNAPSHOTS_PER_DAY
    )

    st = await KrautControlStore(hass, entry.entry_id).async_load()
    assert st.active_phase is GrowthPhase.DRYING


async def test_options_flow_multi_camera_save_reopen_dedupe_and_clear(
    hass: HomeAssistant,
) -> None:
    """Options -> Camera & Timelapse saves up to 4 labeled cameras canonically under tent_cameras."""
    hass.states.async_set("camera.tent_primary", "idle")
    hass.states.async_set("image.tent_canopy", "2026-01-01T12:00:00+00:00")
    hass.states.async_set("camera.tent_side", "idle")
    entry = await create_growbox_entry(hass, "Multi Cam Options Tent")

    # 1) Save primary + 2 extras (with one duplicate of primary that must be deduplicated).
    cam_form = await _open_options_step(hass, entry.entry_id, "camera")
    saved = await hass.config_entries.options.async_configure(
        str(cam_form["flow_id"]),
        {
            FORM_PRIMARY_CAMERA: "camera.tent_primary",
            CONF_TENT_CAMERA_LABEL: "Main View",
            SECTION_ADDITIONAL_CAMERAS: {
                CONF_EXTRA_CAMERA_2: "image.tent_canopy",
                CONF_EXTRA_CAMERA_2_LABEL: "Canopy Close",
                CONF_EXTRA_CAMERA_3: "camera.tent_primary",
                CONF_EXTRA_CAMERA_3_LABEL: "Ignored Dup",
            },
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "2",
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    assert saved.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert FORM_PRIMARY_CAMERA not in entry.options
    assert entry.options[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.tent_primary", "label": "Main View"},
        {"entity_id": "image.tent_canopy", "label": "Canopy Close"},
    ]
    assert entry.options[CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE
    assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 2
    assert type(entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY]) is int
    assert entry.options[CONF_CAMERA_TIMELAPSE_GIF] is True
    assert CONF_TENT_CAMERA_LABEL not in entry.options
    assert SECTION_ADDITIONAL_CAMERAS not in entry.options

    # 2) Re-opening the Camera options form populates primary + extras and expands extra section.
    cam_form2 = await _open_options_step(hass, entry.entry_id, "camera")
    cam_schema2 = cam_form2.get("data_schema")
    cam_fields2 = _schema_fields(cam_schema2)
    assert _suggested_value(cam_fields2[FORM_PRIMARY_CAMERA][0]) == "camera.tent_primary"
    assert _suggested_value(cam_fields2[CONF_TENT_CAMERA_LABEL][0]) == "Main View"
    extra_sec = _section_schema(cam_schema2, SECTION_ADDITIONAL_CAMERAS)
    assert extra_sec.options == {"collapsed": False}
    extra_fields = _schema_fields(extra_sec.schema)
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_2][0]) == "image.tent_canopy"
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_2_LABEL][0]) == "Canopy Close"

    # 3) Clearing all cameras while requesting snapshots/day triggers validation error,
    #    then clearing with 0/day removes tent_cameras cleanly.
    err_res = await hass.config_entries.options.async_configure(
        str(cam_form2["flow_id"]),
        {
            SECTION_ADDITIONAL_CAMERAS: {},
            CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "1",
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    assert err_res.get("type") is FlowResultType.FORM
    assert err_res.get("step_id") == "camera"
    assert err_res.get("errors") == {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"}

    cleared = await hass.config_entries.options.async_configure(
        str(err_res["flow_id"]),
        {
            SECTION_ADDITIONAL_CAMERAS: {},
            CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "0",
            CONF_CAMERA_TIMELAPSE_GIF: False,
        },
    )
    assert cleared.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert FORM_PRIMARY_CAMERA not in entry.options
    assert CONF_TENT_CAMERAS not in entry.options
    assert entry.options[CONF_CAMERA_VIEW] == CAMERA_VIEW_AUTO
    assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 0
    assert entry.options[CONF_CAMERA_TIMELAPSE_GIF] is False


async def test_options_flow_normalizes_scalar_types_and_catalog_lux_step(
    hass: HomeAssistant,
) -> None:
    """OptionsFlow stores canonical int/float types and uses catalog step for lux factor."""
    entry = await create_growbox_entry(hass, "Canonical Types Tent")

    # 1. Tuning step: NumberSelector yields floats; int-typed manual_hold_minutes must store as int
    tuning_form = await _open_options_step(hass, entry.entry_id, "tuning")
    tuning_done = await hass.config_entries.options.async_configure(
        str(tuning_form["flow_id"]),
        {
            CONF_FUSION_STRATEGY: "average",
            CONF_PROPAGATION_DOME_USED: False,
            CONF_MANUAL_HOLD_MINUTES: 45.0,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
            SECTION_QUIET_HOURS: {
                CONF_QUIET_HOURS_ENABLED: True,
                CONF_QUIET_HOURS_START: "21:30",
                CONF_QUIET_HOURS_END: "06:45",
                CONF_QUIET_MAX_FAN_PCT: 40.0,
            },
        },
    )
    assert tuning_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 45
    assert type(entry.options[CONF_MANUAL_HOLD_MINUTES]) is int
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.35)
    assert type(entry.options[CONF_ELECTRICITY_PRICE_PER_KWH]) is float
    assert entry.options[CONF_QUIET_HOURS_START] == "21:30:00"
    assert entry.options[CONF_QUIET_HOURS_END] == "06:45:00"

    # 2. Auxiliary schema uses catalog step 0.001 for lux_to_ppfd_factor (never step="any")
    aux_schema = build_options_auxiliary_sensors_schema(entry.options)
    power_sec = _section_schema(aux_schema, SECTION_POWER_AND_LUX)
    _, lux_sel = _schema_fields(power_sec.schema)[CONF_LUX_TO_PPFD_FACTOR]
    assert isinstance(lux_sel, selector.NumberSelector)
    assert lux_sel.config["step"] == pytest.approx(0.001)

    # 3. Auxiliary step normalizes tent_door_open_delay_seconds to int
    aux_form = await _open_options_step(hass, entry.entry_id, "auxiliary_sensors")
    aux_done = await hass.config_entries.options.async_configure(
        str(aux_form["flow_id"]),
        {
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 25.0,
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
            },
        },
    )
    assert aux_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 25
    assert type(entry.options[CONF_TENT_DOOR_OPEN_DELAY_SECONDS]) is int
    assert entry.options[CONF_LUX_TO_PPFD_FACTOR] == pytest.approx(0.0185)


async def test_options_flow_sensor_placements_grouping_save_and_prune(
    hass: HomeAssistant,
) -> None:
    """Options -> Sensor Placements groups probes by HA device, persists choices, and prunes."""
    probe_entry = MockConfigEntry(domain="esphome", title="Tent Probes")
    probe_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # Device A (user-named) hosts paired temp + RH; Devices B and D share the same name
    # -> disambiguated as " (2)" and " (3)".
    dev_a = dev_reg.async_get_or_create(
        config_entry_id=probe_entry.entry_id,
        identifiers={("esphome", "probe_a")},
        name="Raw Name A",
    )
    dev_reg.async_update_device(dev_a.id, name_by_user="Canopy Probe")
    dev_b = dev_reg.async_get_or_create(
        config_entry_id=probe_entry.entry_id,
        identifiers={("esphome", "probe_b")},
        name="Canopy Probe",
    )
    dev_d = dev_reg.async_get_or_create(
        config_entry_id=probe_entry.entry_id,
        identifiers={("esphome", "probe_d")},
        name="Canopy Probe",
    )
    dev_c = dev_reg.async_get_or_create(
        config_entry_id=probe_entry.entry_id,
        identifiers={("esphome", "probe_c")},
        name="   ",
    )

    ent_a_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "a_t", suggested_object_id="probe_a_temp", device_id=dev_a.id
    )
    ent_a_h = ent_reg.async_get_or_create(
        "sensor", "esphome", "a_h", suggested_object_id="probe_a_rh", device_id=dev_a.id
    )
    ent_b_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "b_t", suggested_object_id="probe_b_temp", device_id=dev_b.id
    )
    ent_d_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "d_t", suggested_object_id="probe_d_temp", device_id=dev_d.id
    )
    ent_c_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "c_t", suggested_object_id="probe_c_temp", device_id=dev_c.id
    )
    hass.states.async_set(ent_c_t.entity_id, "21.0", {"friendly_name": "Intake Probe"})
    hass.states.async_set("sensor.unpaired_rh", "52.0", {"friendly_name": "Unpaired RH"})

    entry = make_growbox_entry(
        name="Placement Tent",
        temp_sensors=(ent_a_t.entity_id, ent_b_t.entity_id, ent_d_t.entity_id, ent_c_t.entity_id),
        humidity_sensors=(ent_a_h.entity_id, "sensor.unpaired_rh"),
        options={CONF_SENSOR_PLACEMENTS: {"sensor.stale_removed": SensorPlacement.UPPER.value}},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    form = await _open_options_step(hass, entry.entry_id, "sensor_placements")
    fields = _schema_fields(form.get("data_schema"))
    assert list(fields) == [
        "Canopy Probe",
        "Canopy Probe (2)",
        "Canopy Probe (3)",
        "Intake Probe",
        "Unpaired RH",
    ]

    saved = await hass.config_entries.options.async_configure(
        str(form["flow_id"]),
        {
            "Canopy Probe": SensorPlacement.UPPER.value,
            "Canopy Probe (2)": SensorPlacement.LOWER.value,
            "Canopy Probe (3)": SensorPlacement.CANOPY.value,
            "Intake Probe": SensorPlacement.MONITOR_ONLY.value,
            "Unpaired RH": SensorPlacement.CONTROLLER_PROBE.value,
        },
    )
    assert saved.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_SENSOR_PLACEMENTS] == {
        ent_a_t.entity_id: SensorPlacement.UPPER.value,
        ent_a_h.entity_id: SensorPlacement.UPPER.value,
        ent_b_t.entity_id: SensorPlacement.LOWER.value,
        ent_d_t.entity_id: SensorPlacement.CANOPY.value,
        ent_c_t.entity_id: SensorPlacement.MONITOR_ONLY.value,
        "sensor.unpaired_rh": SensorPlacement.CONTROLLER_PROBE.value,
    }

    # Re-opening preserves explicit saved placements as form defaults.
    reopened = await _open_options_step(hass, entry.entry_id, "sensor_placements")
    reopened_fields = _schema_fields(reopened.get("data_schema"))
    assert _marker_default(reopened_fields["Canopy Probe"][0]) == SensorPlacement.UPPER.value
    assert _marker_default(reopened_fields["Canopy Probe (2)"][0]) == SensorPlacement.LOWER.value
    assert _marker_default(reopened_fields["Canopy Probe (3)"][0]) == SensorPlacement.CANOPY.value
    assert _marker_default(reopened_fields["Intake Probe"][0]) == SensorPlacement.MONITOR_ONLY.value
    assert (
        _marker_default(reopened_fields["Unpaired RH"][0]) == SensorPlacement.CONTROLLER_PROBE.value
    )

    # Direct step submit accepts SensorPlacement enum instances and falls back on omitted keys.
    direct_flow = _attach_options_flow(hass, entry)
    direct_res = await direct_flow.async_step_sensor_placements(
        {"Canopy Probe": SensorPlacement.CANOPY}
    )
    assert direct_res.get("type") is FlowResultType.CREATE_ENTRY
    direct_placements = direct_res.get("data", {})[CONF_SENSOR_PLACEMENTS]
    assert direct_placements[ent_a_t.entity_id] == SensorPlacement.CANOPY.value
    assert direct_placements[ent_b_t.entity_id] == SensorPlacement.LOWER.value

    # Empty sensor configuration prunes CONF_SENSOR_PLACEMENTS completely on submit.
    empty_entry = MockConfigEntry(
        domain=DOMAIN,
        title="Empty Sensors Tent",
        data={CONF_TEMP_SENSORS: [], CONF_HUMIDITY_SENSORS: []},
        options={CONF_SENSOR_PLACEMENTS: {"sensor.old": SensorPlacement.CANOPY.value}},
    )
    empty_entry.add_to_hass(hass)
    empty_flow = _attach_options_flow(hass, empty_entry)
    empty_res = await empty_flow.async_step_sensor_placements({})
    assert empty_res.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_SENSOR_PLACEMENTS not in empty_res.get("data", {})

    # Bare string, set, duplicate, and non-sequence sensor inputs normalize deterministically.
    assert build_sensor_placement_groups(hass, {CONF_TEMP_SENSORS: 123}, {}) == ()
    groups = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: " sensor.only_t ",
            CONF_HUMIDITY_SENSORS: {"sensor.rh_b", "sensor.rh_a", "SENSOR.ONLY_T"},
        },
        {},
    )
    assert [g.entity_ids for g in groups] == [
        ("sensor.only_t",),
        ("sensor.rh_a",),
        ("sensor.rh_b",),
    ]


async def test_options_flow_autoflower_tuning_and_validation_errors(
    hass: HomeAssistant,
) -> None:
    """Autoflower tents expose autoflower_hours_on; invalid tuning values map errors cleanly."""
    entry = make_growbox_entry(
        name="Autoflower Options Tent",
        genetics_type=GeneticsType.AUTOFLOWER.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    tuning_form = await _open_options_step(hass, entry.entry_id, "tuning")
    assert CONF_AUTOFLOWER_HOURS_ON in _schema_fields(tuning_form.get("data_schema"))

    saved = await hass.config_entries.options.async_configure(
        str(tuning_form["flow_id"]),
        {CONF_AUTOFLOWER_HOURS_ON: 20.0},
    )
    assert saved.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_AUTOFLOWER_HOURS_ON] == pytest.approx(20.0)
    assert type(entry.options[CONF_AUTOFLOWER_HOURS_ON]) is float

    # Server-side validation maps top-level errors by key and section errors to "base".
    flow = _attach_options_flow(hass, entry)
    top_err = await flow.async_step_tuning({CONF_MANUAL_HOLD_MINUTES: 99_999})
    assert top_err.get("type") is FlowResultType.FORM
    assert top_err.get("step_id") == "tuning"
    assert CONF_MANUAL_HOLD_MINUTES in (top_err.get("errors") or {})

    sec_err = await flow.async_step_tuning(
        {SECTION_QUIET_HOURS: {CONF_QUIET_HOURS_START: "not-a-time"}}
    )
    assert sec_err.get("type") is FlowResultType.FORM
    assert sec_err.get("step_id") == "tuning"
    assert "base" in (sec_err.get("errors") or {})
    assert entry.options[CONF_AUTOFLOWER_HOURS_ON] == 20


async def test_options_flow_auxiliary_nominal_ppfd_and_validation_errors(
    hass: HomeAssistant,
) -> None:
    """Verify nominal PPFD set/reopen/zero-clear lifecycle and auxiliary validation errors."""
    entry = await create_growbox_entry(hass, "PPFD Options Tent")

    aux_form = await _open_options_step(hass, entry.entry_id, "auxiliary_sensors")
    saved = await hass.config_entries.options.async_configure(
        str(aux_form["flow_id"]),
        {SECTION_POWER_AND_LUX: {CONF_NOMINAL_PPFD_UMOL: 850.0}},
    )
    assert saved.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_NOMINAL_PPFD_UMOL] == pytest.approx(850.0)

    # Re-opening expands SECTION_POWER_AND_LUX and surfaces nominal_ppfd_umol as suggested_value.
    reopened = await _open_options_step(hass, entry.entry_id, "auxiliary_sensors")
    power_sec = _section_schema(reopened.get("data_schema"), SECTION_POWER_AND_LUX)
    assert power_sec.options == {"collapsed": False}
    power_fields = _schema_fields(power_sec.schema)
    assert _suggested_value(power_fields[CONF_NOMINAL_PPFD_UMOL][0]) == pytest.approx(850.0)

    # Omitting optional nominal_ppfd_umol clears it through the UI form.
    cleared = await hass.config_entries.options.async_configure(
        str(reopened["flow_id"]),
        {SECTION_POWER_AND_LUX: {}},
    )
    assert cleared.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options

    # Direct 0.0 sentinel also clears optional nominal_ppfd_umol cleanly.
    flow = _attach_options_flow(hass, entry)
    zero_res = await flow.async_step_auxiliary_sensors(
        {SECTION_POWER_AND_LUX: {CONF_NOMINAL_PPFD_UMOL: 0.0}}
    )
    assert zero_res.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_NOMINAL_PPFD_UMOL not in zero_res.get("data", {})

    # Server-side validation errors map top-level door delay by key and section scalars to "base".
    delay_err = await flow.async_step_auxiliary_sensors({CONF_TENT_DOOR_OPEN_DELAY_SECONDS: -10})
    assert delay_err.get("type") is FlowResultType.FORM
    assert delay_err.get("step_id") == "auxiliary_sensors"
    assert CONF_TENT_DOOR_OPEN_DELAY_SECONDS in (delay_err.get("errors") or {})

    lux_err = await flow.async_step_auxiliary_sensors(
        {SECTION_POWER_AND_LUX: {CONF_LUX_TO_PPFD_FACTOR: -1.0}}
    )
    assert lux_err.get("type") is FlowResultType.FORM
    assert lux_err.get("step_id") == "auxiliary_sensors"
    assert "base" in (lux_err.get("errors") or {})

    ppfd_err = await flow.async_step_auxiliary_sensors(
        {SECTION_POWER_AND_LUX: {CONF_NOMINAL_PPFD_UMOL: 999_999.0}}
    )
    assert ppfd_err.get("type") is FlowResultType.FORM
    assert ppfd_err.get("step_id") == "auxiliary_sensors"
    assert "base" in (ppfd_err.get("errors") or {})


async def test_options_flow_camera_unlabeled_extra_and_fallback_errors(
    hass: HomeAssistant,
) -> None:
    """Verify unlabeled extra cameras, omitted stored fallbacks, and invalid camera settings."""
    hass.states.async_set("camera.main_cam", "idle")
    hass.states.async_set("image.extra_cam", "2026-01-01T12:00:00+00:00")
    entry = await create_growbox_entry(hass, "Camera Fallback Tent")

    cam_form = await _open_options_step(hass, entry.entry_id, "camera")
    saved = await hass.config_entries.options.async_configure(
        str(cam_form["flow_id"]),
        {
            FORM_PRIMARY_CAMERA: "camera.main_cam",
            SECTION_ADDITIONAL_CAMERAS: {CONF_EXTRA_CAMERA_2: "image.extra_cam"},
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
        },
    )
    assert saved.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.main_cam"},
        {"entity_id": "image.extra_cam"},
    ]

    reopened = await _open_options_step(hass, entry.entry_id, "camera")
    extra_sec = _section_schema(reopened.get("data_schema"), SECTION_ADDITIONAL_CAMERAS)
    assert extra_sec.options == {"collapsed": False}
    extra_fields = _schema_fields(extra_sec.schema)
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_2][0]) == "image.extra_cam"
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_2_LABEL][0]) is None

    # Omitting camera_view preserves a valid stored value, while corrupt stored values fall back.
    flow = _attach_options_flow(hass, entry)
    kept = await flow.async_step_camera({FORM_PRIMARY_CAMERA: "camera.main_cam"})
    assert kept.get("type") is FlowResultType.CREATE_ENTRY
    assert kept.get("data", {})[CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE

    bad_submit = await flow.async_step_camera(
        {FORM_PRIMARY_CAMERA: "camera.main_cam", CONF_CAMERA_VIEW: "bogus_view"}
    )
    assert bad_submit.get("type") is FlowResultType.FORM
    assert bad_submit.get("step_id") == "camera"
    assert CONF_CAMERA_VIEW in (bad_submit.get("errors") or {})

    corrupt_entry = MockConfigEntry(
        domain=DOMAIN,
        title="Corrupt Camera Options Tent",
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
        options={CONF_CAMERA_VIEW: "corrupt_view"},
    )
    corrupt_entry.add_to_hass(hass)
    corrupt_flow = _attach_options_flow(hass, corrupt_entry)
    recovered = await corrupt_flow.async_step_camera({})
    assert recovered.get("type") is FlowResultType.CREATE_ENTRY
    assert recovered.get("data", {})[CONF_CAMERA_VIEW] == DEFAULT_CAMERA_VIEW
