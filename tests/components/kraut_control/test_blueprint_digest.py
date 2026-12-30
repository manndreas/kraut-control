"""Validation and execution tests for the Daily Grow Digest automation blueprint."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from unittest.mock import patch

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

from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DOMAIN,
    SERVICE_GET_DAILY_DIGEST,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.identifiers import growbox_device_identifier
from custom_components.kraut_control.runs.digest import (
    ALL_DIGEST_SECTIONS,
    DIGEST_SECTION_CLIMATE_STABILITY,
    DIGEST_SECTION_TODOS,
)

from ._helpers import make_growbox_entry

_BP_REL = "kraut_control/daily_grow_digest.yaml"
_REPO_ROOT = Path(__file__).resolve().parents[3]
_BP_SOURCE = _REPO_ROOT / "blueprints" / "automation" / _BP_REL
_SERVICES_YAML = _REPO_ROOT / "custom_components" / "kraut_control" / "services.yaml"


def _install_digest_blueprint(config_dir: str) -> dict[str, Any]:
    """Load the Daily Grow Digest blueprint and copy it into the HA test config dir."""
    assert _BP_SOURCE.is_file()
    raw = load_yaml_dict(str(_BP_SOURCE))
    dest = Path(config_dir) / "blueprints" / "automation" / _BP_REL
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(_BP_SOURCE.read_text(encoding="utf-8"), encoding="utf-8")
    return raw


async def _setup_digest_tent(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str,
    operating_mode: str = "autopilot",
    initial_phase: str = "early_veg",
    subentries_data: tuple[dict[str, Any], ...] = (),
) -> MockConfigEntry:
    """Create and load a growbox entry with climate sensors for blueprint runtime tests."""
    hass.states.async_set("sensor.bp_dig_temp", "24.2")
    hass.states.async_set("sensor.bp_dig_rh", "58.0")
    hass.states.async_set("light.bp_dig_led", "on")
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        name=name,
        temp_sensors=("sensor.bp_dig_temp",),
        humidity_sensors=("sensor.bp_dig_rh",),
        genetics_type="photoperiod",
        initial_phase=initial_phase,
        phase_day=1,
        grow_light="light.bp_dig_led",
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode=operating_mode,
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_digest_blueprint_schema_and_service_contract_alignment(
    hass: HomeAssistant,
) -> None:
    """Validate blueprint against HA schemas, selectors, services.yaml, and read-only rules."""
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

    svc_fields = services_raw[SERVICE_GET_DAILY_DIGEST]["fields"]
    bp_section_opts = [
        opt["value"] for opt in inputs["include_sections"]["selector"]["select"]["options"]
    ]
    assert bp_section_opts == list(ALL_DIGEST_SECTIONS)
    assert bp_section_opts == svc_fields["include_sections"]["selector"]["select"]["options"]
    assert inputs["include_sections"]["default"] == list(ALL_DIGEST_SECTIONS)

    bp_lang_opts = [opt["value"] for opt in inputs["language"]["selector"]["select"]["options"]]
    assert bp_lang_opts == ["", *svc_fields["language"]["selector"]["select"]["options"]]
    assert inputs["language"]["default"] == ""
    assert inputs["skip_when_standby"]["default"] is True
    assert inputs["only_if_attention_needed"]["default"] is False

    # Strictly read-only: only get_daily_digest and notification actions.
    assert "action: kraut_control.get_daily_digest" in bp_text
    assert "light.turn_on" not in bp_text
    assert "capture_snapshot" not in bp_text
    assert "start_new_run" not in bp_text
    assert "set_actuator_exclusion" not in bp_text


async def test_digest_blueprint_morning_delivery_weekday_gate_and_fault_isolation(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify weekday gating, localized morning delivery, notify deduplication, and fault isolation."""
    await hass.config.async_set_time_zone("UTC")
    # 2026-06-15 is a Monday.
    freezer.move_to("2026-06-15T09:00:00+00:00")
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_digest_blueprint, hass.config.config_dir)

    await _setup_digest_tent(hass, entry_id="01KRAUTBPDIGEST00000001", name="Morning Box")

    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []
    custom_calls: list[dict[str, Any]] = []

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _failing_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))
        raise HomeAssistantError("Mobile push offline")

    async def _on_custom(call: ServiceCall) -> None:
        custom_calls.append(dict(call.data))

    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _failing_notify)
    hass.services.async_register("test_sink", "record", _on_custom)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "Digest Weekday Blocked",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.morning_box_controller_status",
                            "weekdays": ["tue", "fri"],
                        },
                    },
                },
                {
                    "alias": "Digest Monday Delivery",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.morning_box_controller_status",
                            "weekdays": " MON ",
                            "include_sections": "climate_stability",
                            "language": "de",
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
                                        "title": "{{ digest_title }}",
                                        "message": "{{ digest_message }}",
                                        "sections": "{{ digest_data.included_sections }}",
                                    },
                                }
                            ],
                        },
                    },
                },
            ]
        },
    )
    await hass.async_block_till_done()

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        # Tuesday/Friday automation must skip on Monday when conditions are evaluated.
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.digest_weekday_blocked", "skip_condition": False},
            blocking=True,
        )
        await hass.async_block_till_done()
        assert persistent_calls == []
        assert custom_calls == []

        # Monday automation runs, respects scalar section + DE language, and isolates notify error.
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.digest_monday_delivery", "skip_condition": False},
            blocking=True,
        )
        await hass.async_block_till_done()

    assert len(persistent_calls) == 1
    assert "Täglicher Grow-Überblick" in persistent_calls[0]["title"]
    assert "24,2\u00a0°C" in persistent_calls[0]["message"]
    assert len(notify_calls) == 1
    assert notify_calls[0]["entity_id"] == ["notify.grow_phone"]
    assert len(custom_calls) == 1
    assert custom_calls[0]["sections"] == [DIGEST_SECTION_CLIMATE_STABILITY]


async def test_digest_blueprint_standby_and_attention_only_gates(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify skip_when_standby and only_if_attention_needed suppress or deliver accurately."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T09:00:00+00:00")
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_digest_blueprint, hass.config.config_dir)

    await _setup_digest_tent(
        hass,
        entry_id="01KRAUTBPDIGEST00000002",
        name="Standby Box",
        operating_mode="standby",
    )
    active_entry = await _setup_digest_tent(
        hass,
        entry_id="01KRAUTBPDIGEST00000003",
        name="Quiet Box",
        operating_mode="autopilot",
    )
    hass.states.async_set("sensor.bp_curing_jar_rh", "67.0")
    await _setup_digest_tent(
        hass,
        entry_id="01KRAUTBPDIGEST00000005",
        name="Curing Box",
        operating_mode="autopilot",
        initial_phase="curing",
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "unique_id": "bp_cur_jar",
                "title": "Jar One",
                "data": {
                    CONF_CONTAINER_NAME: "Jar One",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.bp_curing_jar_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
        ),
    )

    persistent_calls: list[dict[str, Any]] = []

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    hass.services.async_register("persistent_notification", "create", _on_persistent)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "Standby Skipped",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.standby_box_controller_status",
                            "skip_when_standby": True,
                        },
                    },
                },
                {
                    "alias": "Standby Allowed",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.standby_box_controller_status",
                            "skip_when_standby": False,
                        },
                    },
                },
                {
                    "alias": "Attention Only",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.quiet_box_controller_status",
                            "include_sections": [DIGEST_SECTION_TODOS],
                            "only_if_attention_needed": True,
                        },
                    },
                },
                {
                    "alias": "Curing With Standby Skip Enabled",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.curing_box_controller_status",
                            "skip_when_standby": True,
                        },
                    },
                },
            ]
        },
    )
    await hass.async_block_till_done()

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        # Standby skipped -> no notification.
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.standby_skipped", "skip_condition": True},
            blocking=True,
        )
        await hass.async_block_till_done()
        assert persistent_calls == []

        # Standby allowed -> notification delivered.
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.standby_allowed", "skip_condition": True},
            blocking=True,
        )
        await hass.async_block_till_done()
        assert len(persistent_calls) == 1
        assert "Standby" in persistent_calls[0]["message"]

        # Nominal active tent with only_if_attention_needed -> suppressed.
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.attention_only", "skip_condition": True},
            blocking=True,
        )
        await hass.async_block_till_done()
        assert len(persistent_calls) == 1

        # Marking harvest ready introduces an attention item -> delivered.
        active_entry.runtime_data.coordinator.stored_state.harvest_ready_marked = True
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.attention_only", "skip_condition": True},
            blocking=True,
        )
        await hass.async_block_till_done()
        assert len(persistent_calls) == 2
        assert "harvest-ready" in persistent_calls[1]["message"]

        # Active Curing delivers burp digest even when skip_when_standby=True.
        await hass.services.async_call(
            "automation",
            "trigger",
            {"entity_id": "automation.curing_with_standby_skip_enabled", "skip_condition": True},
            blocking=True,
        )
        await hass.async_block_till_done()
        assert len(persistent_calls) == 3
        assert "Jar One" in persistent_calls[2]["message"]


async def test_digest_blueprint_subentry_parent_device_and_null_and_blank_fallback(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify subentry parent device notification_id, null inputs, and blank response fallback."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T09:00:00+00:00")
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_digest_blueprint, hass.config.config_dir)

    hass.states.async_set("sensor.bp_lr_t", "21.0")
    hass.states.async_set("sensor.bp_lr_rh", "48.0")
    entry = await _setup_digest_tent(
        hass,
        entry_id="01KRAUTBPDIGEST00000004",
        name="Bloom Tent",
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "unique_id": "bp_dig_lr",
                "title": "Lung Room",
                "data": {
                    CONF_ROOM_NAME: "Lung Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.bp_lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.bp_lr_rh"],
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
    dev_reg.async_update_device(parent_dev.id, name_by_user="Main Bloom Box")

    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))

    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _on_notify)

    # Override service with a blank response to verify fallback title/message + parent device ID.
    async def _blank_digest(_call: ServiceCall) -> ServiceResponse:
        return {
            "growbox": "Bloom Tent",
            "title": "   ",
            "message": "\n\t  ",
            "is_standby": False,
            "has_attention_items": False,
        }

    hass.services.async_remove(DOMAIN, SERVICE_GET_DAILY_DIGEST)
    hass.services.async_register(
        DOMAIN,
        SERVICE_GET_DAILY_DIGEST,
        _blank_digest,
        supports_response=SupportsResponse.ONLY,
    )

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "Subentry And Blank Fallback",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "growbox_entity": "sensor.lung_room_status",
                            "weekdays": None,
                            "include_sections": None,
                            "language": None,
                            "skip_when_standby": None,
                            "only_if_attention_needed": None,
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
        {"entity_id": "automation.subentry_and_blank_fallback", "skip_condition": False},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert len(persistent_calls) == 1
    assert persistent_calls[0]["title"] == "KrautControl · Main Bloom Box — Daily Grow Digest"
    assert persistent_calls[0]["message"] == "No digest data returned."
    assert persistent_calls[0]["notification_id"] == f"kraut_control_daily_digest_{parent_dev.id}"
    assert len(notify_calls) == 1
    assert notify_calls[0]["entity_id"] == ["notify.single_target"]
