"""Validation and execution tests for the read-only AI Grow Check automation blueprint."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.automation.config import AUTOMATION_BLUEPRINT_SCHEMA
from homeassistant.components.blueprint.schemas import BLUEPRINT_SCHEMA
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import selector
from homeassistant.setup import async_setup_component
from homeassistant.util.yaml import load_yaml_dict
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.ai import AI_CAMERA_SCOPES, ALL_AI_SECTIONS
from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    DOMAIN,
    SERVICE_ANALYZE_GROWBOX,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.identifiers import growbox_device_identifier
from custom_components.kraut_control.services import ai as ai_service_mod

from ._helpers import make_growbox_entry

_BP_REL = "kraut_control/ai_grow_check.yaml"
_REPO_ROOT = Path(__file__).resolve().parents[3]
_BP_SOURCE = _REPO_ROOT / "blueprints" / "automation" / _BP_REL
_SERVICES_YAML = _REPO_ROOT / "custom_components" / "kraut_control" / "services.yaml"


@pytest.fixture(autouse=True)
def _step_ai_rate_limit_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    """Advance AI rate-limit monotonic clock between blueprint invocations."""
    tick = [100.0]

    def _fake_monotonic() -> float:
        tick[0] += 10.0
        return tick[0]

    monkeypatch.setattr(ai_service_mod, "_monotonic", _fake_monotonic)


def _install_ai_blueprint(config_dir: str) -> dict[str, Any]:
    """Load the repository AI Grow Check blueprint and copy it into the HA test config dir."""
    assert _BP_SOURCE.is_file()
    raw = load_yaml_dict(str(_BP_SOURCE))
    dest = Path(config_dir) / "blueprints" / "automation" / _BP_REL
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(_BP_SOURCE.read_text(encoding="utf-8"), encoding="utf-8")
    return raw


async def _setup_ai_tent(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str,
    initial_phase: str = "early_flower",
    options: dict[str, Any] | None = None,
    subentries_data: tuple[dict[str, Any], ...] = (),
) -> MockConfigEntry:
    """Create and load a growbox config entry with sensors, grow light, and camera."""
    hass.states.async_set("sensor.bp_ai_temp", "24.0")
    hass.states.async_set("sensor.bp_ai_rh", "52.0")
    hass.states.async_set("light.bp_ai_led", "on")
    hass.states.async_set("camera.bp_ai_cam", "idle")
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        name=name,
        temp_sensors=("sensor.bp_ai_temp",),
        humidity_sensors=("sensor.bp_ai_rh",),
        genetics_type="photoperiod",
        initial_phase=initial_phase,
        phase_day=18,
        grow_light="light.bp_ai_led",
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={
            CONF_AI_TASK_ENTITY: "ai_task.grow_local",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.bp_ai_cam", "label": "Canopy"}],
            **(options or {}),
        },
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_ai_blueprint_schema_and_service_contract_alignment(
    hass: HomeAssistant,
) -> None:
    """Validate blueprint against HA schemas and verify 1:1 alignment with services.yaml."""
    bp_raw = await hass.async_add_executor_job(load_yaml_dict, str(_BP_SOURCE))
    services_raw = await hass.async_add_executor_job(load_yaml_dict, str(_SERVICES_YAML))
    bp_text = await hass.async_add_executor_job(_BP_SOURCE.read_text, "utf-8")

    validated_bp = BLUEPRINT_SCHEMA(bp_raw)
    validated_auto = AUTOMATION_BLUEPRINT_SCHEMA(bp_raw)
    assert validated_bp["blueprint"]["domain"] == "automation"
    assert validated_auto["mode"] == "single"

    inputs = validated_bp["blueprint"]["input"]
    for spec in inputs.values():
        if spec and "selector" in spec:
            selector.validate_selector(spec["selector"])

    # Verify section and camera_scope selectors match both Python constants and services.yaml.
    svc_fields = services_raw[SERVICE_ANALYZE_GROWBOX]["fields"]
    bp_section_opts = [
        opt["value"] for opt in inputs["include_sections"]["selector"]["select"]["options"]
    ]
    assert bp_section_opts == list(ALL_AI_SECTIONS)
    assert bp_section_opts == svc_fields["include_sections"]["selector"]["select"]["options"]
    assert inputs["include_sections"]["default"] == list(ALL_AI_SECTIONS)

    bp_scope_opts = [
        opt["value"] for opt in inputs["camera_scope"]["selector"]["select"]["options"]
    ]
    assert bp_scope_opts == list(AI_CAMERA_SCOPES)
    assert bp_scope_opts == svc_fields["camera_scope"]["selector"]["select"]["options"]
    assert inputs["camera_scope"]["default"] == svc_fields["camera_scope"]["default"]

    # Read-only and dark-period safety guarantees: only analyze_growbox and notification actions.
    assert "action: kraut_control.analyze_growbox" in bp_text
    assert "allow_dark" not in bp_text
    assert "light.turn_on" not in bp_text
    assert "capture_snapshot" not in bp_text
    assert inputs["enable_scheduled_check"]["default"] is False


async def test_ai_blueprint_null_notify_and_single_string_section_opt_out(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify null notify_entities does not abort additional_actions and scalar sections stay scoped."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_ai_blueprint, hass.config.config_dir)

    await _setup_ai_tent(hass, entry_id="01KRAUTBPAITEST00000001", name="OptOut Tent")

    ai_calls: list[dict[str, Any]] = []
    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []
    custom_calls: list[dict[str, Any]] = []

    async def _fake_ai_generate(call: ServiceCall) -> ServiceResponse:
        ai_calls.append(dict(call.data))
        return {"data": "  VPD is right in band.  "}

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))

    async def _on_custom(call: ServiceCall) -> None:
        custom_calls.append(dict(call.data))

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _fake_ai_generate,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _on_notify)
    hass.services.async_register("test_sink", "record", _on_custom)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "AI Blueprint Null Notify And Scalar Section",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.optout_tent_controller_status",
                            "ai_task_entity": "   ",
                            "include_sections": "live_climate",
                            "camera_scope": " ALL ",
                            "enable_scheduled_check": None,
                            "custom_focus": "  Check VPD trend  ",
                            "create_persistent_notification": None,
                            "notify_entities": None,
                            "additional_actions": [
                                {
                                    "action": "test_sink.record",
                                    "data": {
                                        "title": "{{ ai_title }}",
                                        "report": "{{ ai_report }}",
                                        "scope": "{{ ai_response.camera_scope }}",
                                        "sections": "{{ ai_response.included_sections }}",
                                        "cam_skipped": "{{ ai_response.camera_skipped_reason }}",
                                    },
                                }
                            ],
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()

    # With enable_scheduled_check=None, scheduled condition gate blocks execution cleanly.
    await hass.services.async_call(
        "automation",
        "trigger",
        {
            "entity_id": "automation.ai_blueprint_null_notify_and_scalar_section",
            "skip_condition": False,
        },
        blocking=True,
    )
    await hass.async_block_till_done()
    assert ai_calls == []
    assert custom_calls == []

    # Manual trigger executes, respects scalar section opt-out, skips null notify, runs custom action.
    await hass.services.async_call(
        "automation",
        "trigger",
        {
            "entity_id": "automation.ai_blueprint_null_notify_and_scalar_section",
            "skip_condition": True,
        },
        blocking=True,
    )
    await hass.async_block_till_done()

    assert len(ai_calls) == 1
    assert ai_calls[0]["entity_id"] == "ai_task.grow_local"
    assert "attachments" not in ai_calls[0]
    assert "### Installed Hardware Capability Matrix" not in ai_calls[0]["instructions"]
    assert "<user_question>\nCheck VPD trend\n</user_question>" in ai_calls[0]["instructions"]
    assert persistent_calls == []
    assert notify_calls == []
    assert len(custom_calls) == 1
    assert custom_calls[0]["title"] == "KrautControl · OptOut Tent — AI Grow Check"
    assert custom_calls[0]["report"] == "VPD is right in band."
    assert custom_calls[0]["scope"] == "all"
    assert custom_calls[0]["sections"] == ["live_climate"]
    assert custom_calls[0]["cam_skipped"] == "disabled"


async def test_ai_blueprint_subentry_entity_resolves_parent_growbox_name_and_notification_id(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify selecting a subentry entity still titles and keys notifications by the parent growbox."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_ai_blueprint, hass.config.config_dir)

    hass.states.async_set("sensor.lr_temp", "21.0")
    hass.states.async_set("sensor.lr_rh", "48.0")
    entry = await _setup_ai_tent(
        hass,
        entry_id="01KRAUTBPAITEST00000002",
        name="Flower Tent",
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "unique_id": "bp_lung_room",
                "title": "Bedroom Lung Room",
                "data": {
                    CONF_ROOM_NAME: "Bedroom Lung Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.lr_temp"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                },
            },
        ),
    )

    dev_reg = dr.async_get(hass)
    parent_dev = dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(entry.entry_id),
        entry.entry_id,
    )
    assert parent_dev is not None

    persistent_calls: list[dict[str, Any]] = []

    async def _fake_ai_generate(_call: ServiceCall) -> ServiceResponse:
        return {"data": "Lung room exchange looks healthy."}

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _fake_ai_generate,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register("persistent_notification", "create", _on_persistent)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "AI Blueprint Subentry Entity",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.bedroom_lung_room_status",
                            "create_persistent_notification": True,
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()

    await hass.services.async_call(
        "automation",
        "trigger",
        {"entity_id": "automation.ai_blueprint_subentry_entity", "skip_condition": True},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert len(persistent_calls) == 1
    assert persistent_calls[0]["title"] == "KrautControl · Flower Tent — AI Grow Check"
    assert persistent_calls[0]["notification_id"] == f"kraut_control_ai_check_{parent_dev.id}"

    # User-customized parent device name takes precedence over the default entry display name.
    dev_reg.async_update_device(parent_dev.id, name_by_user="Main Bloom Box")
    await hass.services.async_call(
        "automation",
        "trigger",
        {"entity_id": "automation.ai_blueprint_subentry_entity", "skip_condition": True},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert len(persistent_calls) == 2
    assert persistent_calls[1]["title"] == "KrautControl · Main Bloom Box — AI Grow Check"
    assert persistent_calls[1]["notification_id"] == f"kraut_control_ai_check_{parent_dev.id}"


async def test_ai_blueprint_dark_period_guard_and_notify_fanout_resilience(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify dark-period camera protection, notify deduplication, and fan-out fault isolation."""
    await hass.config.async_set_time_zone("UTC")
    # 23:00 UTC in 12/12 early_flower (lights-on 06:00) is inside the protected dark period.
    freezer.move_to("2026-06-15T23:00:00+00:00")
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_ai_blueprint, hass.config.config_dir)

    await _setup_ai_tent(
        hass,
        entry_id="01KRAUTBPAITEST00000003",
        name="Night Tent",
        initial_phase="early_flower",
    )

    ai_calls: list[dict[str, Any]] = []
    light_on_calls: list[dict[str, Any]] = []
    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []
    custom_calls: list[dict[str, Any]] = []

    async def _fake_ai_generate(call: ServiceCall) -> ServiceResponse:
        ai_calls.append(dict(call.data))
        return {"data": "Dark-period climate telemetry looks stable."}

    async def _on_light_on(call: ServiceCall) -> None:
        light_on_calls.append(dict(call.data))

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _failing_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))
        raise HomeAssistantError("Upstream notify target offline")

    async def _on_custom(call: ServiceCall) -> None:
        custom_calls.append(dict(call.data))

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _fake_ai_generate,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register("light", "turn_on", _on_light_on)
    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _failing_notify)
    hass.services.async_register("test_sink", "record", _on_custom)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "AI Blueprint Dark Guard And Fanout",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.night_tent_controller_status",
                            "include_sections": ["live_climate", "camera", None, ""],
                            "enable_scheduled_check": True,
                            "create_persistent_notification": True,
                            "notify_entities": [
                                " notify.grow_phone ",
                                None,
                                "",
                                "notify.grow_phone",
                            ],
                            "additional_actions": [
                                {
                                    "action": "test_sink.record",
                                    "data": {
                                        "title": "{{ ai_title }}",
                                        "report": "{{ ai_report }}",
                                        "cam_attached": "{{ ai_response.camera_attached }}",
                                        "cam_reason": "{{ ai_response.camera_skipped_reason }}",
                                    },
                                }
                            ],
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()

    # With enable_scheduled_check=True, skip_condition=False permits execution cleanly.
    await hass.services.async_call(
        "automation",
        "trigger",
        {
            "entity_id": "automation.ai_blueprint_dark_guard_and_fanout",
            "skip_condition": False,
        },
        blocking=True,
    )
    await hass.async_block_till_done()

    assert light_on_calls == []
    assert len(ai_calls) == 1
    assert "attachments" not in ai_calls[0]
    assert len(persistent_calls) == 1
    assert persistent_calls[0]["message"] == "Dark-period climate telemetry looks stable."
    assert len(notify_calls) == 1
    assert notify_calls[0]["entity_id"] == ["notify.grow_phone"]
    # Fault in notify.send_message must not block additional_actions delivery.
    assert len(custom_calls) == 1
    assert custom_calls[0]["cam_attached"] is False
    assert custom_calls[0]["cam_reason"] == "dark_period_guard"
    assert custom_calls[0]["report"] == "Dark-period climate telemetry looks stable."


async def test_ai_blueprint_whitespace_analysis_fallback_and_empty_sections(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify whitespace-only analysis falls back cleanly and explicit empty sections stay empty."""
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_ai_blueprint, hass.config.config_dir)

    analyze_calls: list[dict[str, Any]] = []
    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []

    async def _fake_analyze(call: ServiceCall) -> ServiceResponse:
        analyze_calls.append(dict(call.data))
        return {
            "growbox": "Fallback Tent",
            "analysis": "   \n\t  ",
        }

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))

    hass.services.async_register(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        _fake_analyze,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _on_notify)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "AI Blueprint Empty Sections And Blank Response",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.fallback_tent_controller_status",
                            "include_sections": [],
                            "create_persistent_notification": True,
                            "notify_entities": "  notify.single_target  ",
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()

    await hass.services.async_call(
        "automation",
        "trigger",
        {
            "entity_id": "automation.ai_blueprint_empty_sections_and_blank_response",
            "skip_condition": True,
        },
        blocking=True,
    )
    await hass.async_block_till_done()

    assert len(analyze_calls) == 1
    assert analyze_calls[0]["include_sections"] == []
    assert len(persistent_calls) == 1
    assert persistent_calls[0]["title"] == "KrautControl · Fallback Tent — AI Grow Check"
    assert persistent_calls[0]["message"] == "No AI response returned."
    assert (
        persistent_calls[0]["notification_id"]
        == "kraut_control_ai_check_sensor.fallback_tent_controller_status"
    )
    assert len(notify_calls) == 1
    assert notify_calls[0]["entity_id"] == ["notify.single_target"]
    assert notify_calls[0]["message"] == "No AI response returned."
