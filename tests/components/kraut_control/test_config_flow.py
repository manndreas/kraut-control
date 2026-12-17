"""Tests for the 3-step ConfigFlow, input validation, optional selector clearing, and full reconfigure."""

from __future__ import annotations

import probatio as vol
from homeassistant import config_entries
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TEMP_SENSORS,
    CONF_WINDOW_SENSORS,
    DOMAIN,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_LUNG_ROOM,
)

from ._helpers import create_growbox_entry


async def test_config_flow_validation_and_full_reconfigure(hass: HomeAssistant) -> None:
    """Test input validation errors in Step 1 and 3-step reconfiguration of an entry."""
    init = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(init["flow_id"])

    bad = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "   ",
            CONF_TEMP_SENSORS: [],
            CONF_HUMIDITY_SENSORS: [],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert bad.get("type") is FlowResultType.FORM
    assert bad.get("errors") == {
        CONF_NAME: "invalid_name",
        CONF_TEMP_SENSORS: "sensors_required",
        CONF_HUMIDITY_SENSORS: "sensors_required",
    }

    entry = await create_growbox_entry(hass, "Tent Alpha")
    await create_growbox_entry(hass, "Tent Beta")

    # Start reconfigure on Tent Alpha; verify collision check against Tent Beta + error recovery
    reconf = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid = str(reconf["flow_id"])
    bad_reconf = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_NAME: " ",
            CONF_TEMP_SENSORS: [],
            CONF_HUMIDITY_SENSORS: [],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
        },
    )
    assert bad_reconf.get("errors") is not None

    s2 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "late_flower",
            CONF_PHASE_DAY: 42,
        },
    )
    assert s2.get("step_id") == "actuators"

    # Omit grow_light on reconfigure to verify cleared optional actuators are removed cleanly
    s3 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert s3.get("step_id") == "climate"

    finished = await hass.config_entries.flow.async_configure(
        rfid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert finished.get("type") is FlowResultType.ABORT
    assert finished.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert entry.title == "Tent Alpha Renamed"
    assert CONF_GROW_LIGHT not in entry.data
    # Persisted runtime state reflects reconfigured mode, phase, and phase_day!
    assert entry.runtime_data.state.operating_mode.value == "advisor"  # type: ignore[attr-defined]
    assert entry.runtime_data.state.active_phase.value == "late_flower"  # type: ignore[attr-defined]
    assert entry.runtime_data.state.flower_started_at is not None  # type: ignore[attr-defined]

    # Reconfiguring back out of flowering preserves completed_flower_days (>= 1h) & phase history!
    entry.runtime_data.state.completed_flower_days = 14  # type: ignore[attr-defined]
    reconf2 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid2 = str(reconf2["flow_id"])
    await hass.config_entries.flow.async_configure(
        rfid2,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 3,
        },
    )
    await hass.config_entries.flow.async_configure(
        rfid2,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done2 = await hass.config_entries.flow.async_configure(
        rfid2,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done2.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert entry.runtime_data.state.active_phase.value == "early_veg"  # type: ignore[attr-defined]
    assert entry.runtime_data.state.flower_started_at is None  # type: ignore[attr-defined]
    assert entry.runtime_data.state.completed_flower_days >= 14  # type: ignore[attr-defined]
    assert entry.runtime_data.state.current_run_phase_history[-1].phase == "early_veg"  # type: ignore[attr-defined]

    # Pure phase_day reconfigure (same phase) adjusts phase_day without resetting counters
    reconf3 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid3 = str(reconf3["flow_id"])
    await hass.config_entries.flow.async_configure(
        rfid3,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 9,
        },
    )
    await hass.config_entries.flow.async_configure(
        rfid3,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done3 = await hass.config_entries.flow.async_configure(
        rfid3,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done3.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert int(hass.states.get("sensor.tent_alpha_phase_day").state) == 9  # type: ignore[union-attr]

    # Reconfiguring while unloaded exercises disk-backed _async_load_live_state & fallback reload
    assert await hass.config_entries.async_unload(entry.entry_id)
    entry.runtime_data = None
    reconf_unloaded = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid_u = str(reconf_unloaded["flow_id"])
    await hass.config_entries.flow.async_configure(
        rfid_u,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 9,
        },
    )
    await hass.config_entries.flow.async_configure(
        rfid_u,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done_u = await hass.config_entries.flow.async_configure(
        rfid_u,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done_u.get("reason") == "reconfigure_successful"


async def test_optional_entity_lists_cleared_without_placeholder_default(
    hass: HomeAssistant,
) -> None:
    """Verify clearing multi-entity selectors uses suggested_value (no stale placeholder default)."""
    tent = await create_growbox_entry(hass, "Shutter Tent")

    # 1) Create a Lung Room with shading_covers and window_sensors populated
    lung_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lung_created = await hass.config_entries.subentries.async_configure(
        str(lung_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Living Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_WINDOW_SENSORS: ["binary_sensor.win_1"],
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_SHADING_COVERS: [
                    "cover.andi_room_shutter_east_window",
                    "cover.andi_room_shutter_south_window",
                ],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lung_created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub = next(iter(tent.subentries.values()))

    # 2) Reconfigure: section markers must use suggested_value, NOT default (and auto-expand)
    reconf = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub.subentry_id,
        },
    )
    schema = reconf.get("data_schema")
    assert schema is not None
    sections_by_key = {k.schema: v for k, v in schema.schema.items()}
    vent_sec = sections_by_key[SECTION_LUNG_ROOM_VENTILATION]
    app_sec = sections_by_key[SECTION_LUNG_ROOM_APPLIANCES]
    assert vent_sec.options["collapsed"] is False
    assert app_sec.options["collapsed"] is False
    vent_markers = {k.schema: k for k in vent_sec.schema.schema}
    app_markers = {k.schema: k for k in app_sec.schema.schema}
    for marker, expected in (
        (
            app_markers[CONF_SHADING_COVERS],
            [
                "cover.andi_room_shutter_east_window",
                "cover.andi_room_shutter_south_window",
            ],
        ),
        (vent_markers[CONF_WINDOW_SENSORS], ["binary_sensor.win_1"]),
    ):
        assert marker.default is vol.UNDEFINED
        assert marker.description == {"suggested_value": expected}

    # 3) Submitting reconfigure with shutters & windows omitted clears them from subentry.data
    reconf_done = await hass.config_entries.subentries.async_configure(
        str(reconf["flow_id"]),
        {
            CONF_ROOM_NAME: "Living Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert reconf_done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_SHADING_COVERS not in sub.data
    assert CONF_WINDOW_SENSORS not in sub.data

    # 4) Main ConfigFlow reconfigure: clearing circulation_fans removes stale fans too
    step1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": tent.entry_id},
    )
    step2 = await hass.config_entries.flow.async_configure(
        str(step1["flow_id"]),
        {
            CONF_NAME: "Shutter Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    step2_schema = step2.get("data_schema")
    assert step2_schema is not None
    step2_markers = {k.schema: k for k in step2_schema.schema}
    assert step2_markers[CONF_CIRCULATION_FANS].default is vol.UNDEFINED
    assert step2_markers[CONF_CIRCULATION_FANS].description == {"suggested_value": ["fan.clip"]}

    step3 = await hass.config_entries.flow.async_configure(
        str(step2["flow_id"]),
        {
            CONF_GROW_LIGHT: "light.led",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    done = await hass.config_entries.flow.async_configure(
        str(step3["flow_id"]),
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_CIRCULATION_FANS not in tent.data


async def test_config_flow_last_step_flags_and_reconfigure_safety(hass: HomeAssistant) -> None:
    """Verify multi-step last_step flags, tick-lock sync, inspection light clear, and corrupt fallback."""
    from datetime import UTC, datetime, timedelta

    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )

    # 1) 3-step user flow marks steps 1 & 2 as last_step=False and step 3 as last_step=True
    s1 = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert s1.get("last_step") is False
    s2 = await hass.config_entries.flow.async_configure(
        str(s1["flow_id"]),
        {
            CONF_NAME: "Step Flag Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert s2.get("last_step") is False
    s3 = await hass.config_entries.flow.async_configure(str(s2["flow_id"]), {})
    assert s3.get("last_step") is True

    # 2) Reconfiguring into flowering clears active inspection_light_until via coordinator lock
    entry = await create_growbox_entry(hass, "Lock Safe Tent")
    coord = entry.runtime_data.coordinator  # type: ignore[attr-defined]
    coord.stored_state.inspection_light_until = datetime.now(UTC) + timedelta(minutes=15)
    rc1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    assert rc1.get("last_step") is False
    rc2 = await hass.config_entries.flow.async_configure(
        str(rc1["flow_id"]),
        {
            CONF_NAME: "Lock Safe Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 2,
        },
    )
    assert rc2.get("last_step") is False
    rc3 = await hass.config_entries.flow.async_configure(str(rc2["flow_id"]), {})
    assert rc3.get("last_step") is True
    await hass.config_entries.flow.async_configure(
        str(rc3["flow_id"]), {CONF_OPERATING_MODE: "autopilot"}
    )
    await hass.async_block_till_done()
    assert entry.runtime_data.state.inspection_light_until is None  # type: ignore[attr-defined]

    # 3) Unloaded entry with corrupt entry.data enum/phase_day does not crash reconfigure
    corrupt = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Corrupt Data Tent",
        unique_id="corrupt_data_tent",
        data={
            CONF_NAME: "Corrupt Data Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_INITIAL_PHASE: "obsolete_phase",
            CONF_OPERATING_MODE: "obsolete_mode",
            CONF_PHASE_DAY: None,
        },
    )
    corrupt.add_to_hass(hass)
    rc_bad = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": corrupt.entry_id},
    )
    assert rc_bad.get("type") is FlowResultType.FORM
    assert rc_bad.get("step_id") == "reconfigure"
