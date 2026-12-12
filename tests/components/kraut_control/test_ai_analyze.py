"""Tests for the opt-in read-only kraut_control.analyze_growbox service (#6)."""

from __future__ import annotations

from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    SERVICE_ANALYZE_GROWBOX,
)
from custom_components.kraut_control.frontend import build_dashboard_config


async def _setup_tent(
    hass: HomeAssistant,
    name: str,
    *,
    entry_id: str,
    options: dict[str, Any] | None = None,
) -> MockConfigEntry:
    hass.states.async_set("sensor.ai_t", "24.5")
    hass.states.async_set("sensor.ai_h", "52.0")
    hass.states.async_set("light.ai_led", "on")
    hass.states.async_set("camera.ai_cam", "idle")
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        title=name,
        data={
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.ai_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ai_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 14,
            CONF_GROW_LIGHT: "light.ai_led",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
        options=options or {},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_analyze_growbox_guards_lights_on_camera_and_capability_gating(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify read-only AI Grow Check service, dark-period camera guard, and UI capability gate."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    entry = await _setup_tent(hass, "AI Tent", entry_id="01KRAUTAITENT00000000001")

    # By default (no ai_task_entity configured), Field Guide card omits ai_task_entity completely!
    dash_default = build_dashboard_config(hass)
    card_default = dash_default["views"][-1]["sections"][0]["cards"][1]
    assert "ai_task_entity" not in card_default["tent_contexts"][0]

    # 1) Calling service without return_response=True is rejected (SupportsResponse.ONLY)
    from homeassistant.exceptions import HomeAssistantError

    with pytest.raises(HomeAssistantError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {ATTR_ENTITY_ID: "sensor.ai_tent_controller_status"},
            blocking=True,
            return_response=False,
        )

    # 2) Calling service when ai_task.generate_data is not registered raises ai_task_unavailable
    with pytest.raises(ServiceValidationError) as err_unavail:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {ATTR_ENTITY_ID: "sensor.ai_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert err_unavail.value.translation_key == "ai_task_unavailable"

    # Register fake ai_task.generate_data service capturing calls
    ai_calls: list[dict[str, Any]] = []

    async def _fake_ai_generate(call: ServiceCall) -> ServiceResponse:
        ai_calls.append(dict(call.data))
        return {"data": "- Climate & VPD look stable.\n- Verify runoff pH/EC manually."}

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _fake_ai_generate,
        supports_response=SupportsResponse.ONLY,
    )

    # 2) Missing ai_task_entity in options & call raises no_ai_task_configured
    with pytest.raises(ServiceValidationError) as err_no_ai:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {ATTR_ENTITY_ID: "sensor.ai_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert err_no_ai.value.translation_key == "no_ai_task_configured"

    # Configure ai_task_entity + tent_camera via OptionsFlow
    menu = await hass.config_entries.options.async_init(entry.entry_id)
    aux = await hass.config_entries.options.async_configure(
        str(menu["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(aux["flow_id"]),
        {CONF_AI_TASK_ENTITY: "ai_task.local_ollama"},
    )
    await hass.async_block_till_done()

    # Dashboard now exposes ai_task_entity & status entity strictly for this configured tent
    dash_ai = build_dashboard_config(hass)
    ctx_ai = dash_ai["views"][-1]["sections"][0]["cards"][1]["tent_contexts"][0]
    assert ctx_ai["ai_task_entity"] == "ai_task.local_ollama"
    assert ctx_ai["entities"]["status"] == "sensor.ai_tent_controller_status"

    # 3) Without camera -> telemetry-only analysis (camera_skipped_reason="no_camera")
    resp_no_cam = await hass.services.async_call(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        {
            ATTR_ENTITY_ID: "sensor.ai_tent_controller_status",
            "focus": "Check night humidity trends",
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp_no_cam, dict)
    assert resp_no_cam["camera_attached"] is False
    assert resp_no_cam["camera_skipped_reason"] == "no_camera"
    assert "Check night humidity trends" in ai_calls[-1]["instructions"]
    assert "attachments" not in ai_calls[-1]

    # Link camera via camera step
    menu_c = await hass.config_entries.options.async_init(entry.entry_id)
    cam_f = await hass.config_entries.options.async_configure(
        str(menu_c["flow_id"]),
        {"next_step_id": "camera"},
    )
    await hass.config_entries.options.async_configure(
        str(cam_f["flow_id"]),
        {CONF_TENT_CAMERA: "camera.ai_cam"},
    )
    await hass.async_block_till_done()

    # 4) Lights-on with camera -> attaches media-source://camera/camera.ai_cam
    resp_on = await hass.services.async_call(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        {
            ATTR_ENTITY_ID: "sensor.ai_tent_controller_status",
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp_on, dict)
    assert resp_on["camera_attached"] is True
    assert resp_on["camera_skipped_reason"] is None
    assert ai_calls[-1]["attachments"] == [
        {
            "media_content_id": "media-source://camera/camera.ai_cam",
            "media_content_type": "image/jpeg",
        }
    ]

    # 5) include_camera=False -> explicitly disabled
    resp_dis = await hass.services.async_call(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        {
            ATTR_ENTITY_ID: "sensor.ai_tent_controller_status",
            "include_camera": False,
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp_dis, dict)
    assert resp_dis["camera_attached"] is False
    assert resp_dis["camera_skipped_reason"] == "disabled"

    # 6) Flowering dark period -> strict dark_period_guard skips camera!
    freezer.move_to("2026-06-15T23:00:00+00:00")
    await entry.runtime_data.coordinator.async_refresh()
    resp_dark = await hass.services.async_call(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        {
            ATTR_ENTITY_ID: "sensor.ai_tent_controller_status",
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp_dark, dict)
    assert resp_dark["camera_attached"] is False
    assert resp_dark["camera_skipped_reason"] == "dark_period_guard"
    assert "attachments" not in ai_calls[-1]

    # 7) Multi-tent call with ai_task_entity override returns structured results list
    entry2 = await _setup_tent(hass, "AI Tent 2", entry_id="01KRAUTAITENT00000000002")
    resp_multi = await hass.services.async_call(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        {
            ATTR_ENTITY_ID: [
                "sensor.ai_tent_controller_status",
                "sensor.ai_tent_2_controller_status",
            ],
            "ai_task_entity": "ai_task.override_model",
            "include_camera": False,
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp_multi, dict)
    multi_results = resp_multi["results"]
    assert isinstance(multi_results, list)
    assert len(multi_results) == 2
    second = multi_results[1]
    assert isinstance(second, dict)
    assert second["ai_task_entity"] == "ai_task.override_model"
    assert entry2.entry_id == "01KRAUTAITENT00000000002"

    # 8) Live dark-period race guard (clock moved past lights-off WITHOUT refreshing cached tick!)
    #    plus German HA language instructs AI to respond in German!
    freezer.move_to("2026-06-15T12:00:00+00:00")
    await entry.runtime_data.coordinator.async_refresh()
    assert entry.runtime_data.coordinator.data.result.is_lights_on is True
    freezer.move_to("2026-06-15T18:00:05+00:00")  # 5s past 18:00 lights-off, tick NOT refreshed!
    hass.config.language = "de"
    resp_race = await hass.services.async_call(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        {
            ATTR_ENTITY_ID: "sensor.ai_tent_controller_status",
            "include_camera": True,
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(resp_race, dict)
    assert resp_race["camera_attached"] is False
    assert resp_race["camera_skipped_reason"] == "dark_period_guard"
    assert "Respond in German." in str(ai_calls[-1]["instructions"])
