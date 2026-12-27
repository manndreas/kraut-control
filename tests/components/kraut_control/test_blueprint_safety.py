"""Schema, P0 safety coverage, and runtime edge-case tests for critical_safety_alerts.yaml."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.automation.config import AUTOMATION_BLUEPRINT_SCHEMA
from homeassistant.components.binary_sensor import BinarySensorDeviceClass
from homeassistant.components.blueprint.schemas import BLUEPRINT_SCHEMA
from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.const import (
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
)
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from homeassistant.util.yaml import load_yaml_dict
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.kraut_control.const import (
    CONF_LEAK_SENSOR,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)
from custom_components.kraut_control.trigger import TRIGGERS
from tools.sync_translations import validate_terminology

from ._helpers import make_growbox_entry

_REPO_ROOT = Path(__file__).resolve().parents[3]
_BP_REL = "kraut_control/critical_safety_alerts.yaml"
_BP_PATH = _REPO_ROOT / "blueprints" / "automation" / _BP_REL
_TRIGGERS_YAML_PATH = _REPO_ROOT / "custom_components" / "kraut_control" / "triggers.yaml"


def _install_safety_blueprint(config_dir: str) -> dict[str, Any]:
    """Copy ``critical_safety_alerts.yaml`` into ``config_dir`` and return its raw YAML dict."""
    assert _BP_PATH.is_file()
    raw = load_yaml_dict(str(_BP_PATH))
    target = Path(config_dir) / "blueprints" / "automation" / _BP_REL
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(_BP_PATH.read_text(encoding="utf-8"), encoding="utf-8")
    return raw


def _register_alert_binary_sensor(
    hass: HomeAssistant,
    *,
    entry: MockConfigEntry,
    device_id: str,
    entity_key: str,
    suggested_object_id: str,
    problem: bool = True,
    subentry_id: str | None = None,
) -> str:
    """Create a KrautControl diagnostic binary sensor in registry and initialize it to ``off``."""
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get_or_create(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, entity_key, subentry_id=subentry_id),
        config_entry=entry,
        config_subentry_id=subentry_id,
        device_id=device_id,
        original_device_class=BinarySensorDeviceClass.PROBLEM if problem else None,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id=suggested_object_id,
    )
    attrs: dict[str, Any] = {"device_class": "problem"} if problem else {}
    hass.states.async_set(reg_entry.entity_id, STATE_OFF, attrs)
    return reg_entry.entity_id


def _template_warning_messages(caplog: pytest.LogCaptureFixture) -> list[str]:
    """Return any Home Assistant Jinja template warnings or errors logged during a test."""
    return [
        rec.getMessage()
        for rec in caplog.records
        if rec.levelno >= logging.WARNING
        and (
            rec.name.startswith("homeassistant.helpers.template")
            or "Template variable warning" in rec.getMessage()
            or "TypeError:" in rec.getMessage()
            or "Template rendered invalid entity IDs" in rec.getMessage()
        )
    ]


def test_critical_safety_blueprint_schema_metadata_and_trigger_parity() -> None:
    """Validate blueprint YAML against HA schemas, trigger definitions, and terminology rules."""
    raw = load_yaml_dict(str(_BP_PATH))
    validated_bp = BLUEPRINT_SCHEMA(raw)
    validated_auto = AUTOMATION_BLUEPRINT_SCHEMA(raw)

    meta = validated_bp["blueprint"]
    assert meta["domain"] == "automation"
    assert meta["source_url"].endswith(f"/blueprints/automation/{_BP_REL}")
    assert validated_auto["mode"] == "queued"
    assert validated_auto["max"] >= 25

    inputs = meta["input"]
    device_selector = inputs["monitored_devices"]["selector"]["device"]
    assert device_selector["multiple"] is True
    assert device_selector["filter"] == [{"integration": DOMAIN}]

    # Every optional input besides monitored_devices must supply a default for backwards compat.
    for input_key, spec in inputs.items():
        if input_key != "monitored_devices":
            assert "default" in spec, f"Optional input {input_key!r} is missing a default"

    triggers_yaml = load_yaml_dict(str(_TRIGGERS_YAML_PATH))
    raw_triggers = raw["triggers"]
    kc_triggers = {
        item["trigger"].removeprefix(f"{DOMAIN}.")
        for item in raw_triggers
        if str(item.get("trigger", "")).startswith(f"{DOMAIN}.")
    }
    assert kc_triggers == {
        "device_fault",
        "condensation_risk",
        "irrigation_lockout",
        "dark_period_light_leak",
        "action_hint_active",
    }
    assert kc_triggers <= set(TRIGGERS)
    assert kc_triggers <= set(triggers_yaml)

    event_triggers = [item for item in raw_triggers if item.get("trigger") == "event"]
    assert {item["id"] for item in event_triggers} == {
        "emergency_thermal_cutoff",
        "emergency_leak_lockout",
    }
    for item in event_triggers:
        assert item["event_type"] == EVENT_KRAUT_CONTROL_ACTIVITY
        assert item["event_data"]["kind"] == "safety"

    assert validate_terminology([_BP_PATH]) == []


async def test_blueprint_p0_emergency_thermal_and_floor_leak_multi_tent_isolation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify P0 thermal light cutoff and growbox floor leaks alert only for monitored devices."""
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    freezer.move_to(datetime(2026, 6, 15, 10, 0, tzinfo=dt_util.get_default_time_zone()))
    await hass.async_add_executor_job(_install_safety_blueprint, hass.config.config_dir)

    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []
    extra_calls: list[dict[str, Any]] = []

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))

    async def _on_extra(call: ServiceCall) -> None:
        extra_calls.append(dict(call.data))

    async def _noop(_call: ServiceCall) -> None:
        return None

    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _on_notify)
    hass.services.async_register("test", "record_p0", _on_extra)
    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    for prefix in ("a", "b"):
        hass.states.async_set(f"sensor.p0_{prefix}_t", "24.0")
        hass.states.async_set(f"sensor.p0_{prefix}_h", "55.0")
        hass.states.async_set(f"binary_sensor.p0_{prefix}_leak", STATE_OFF)
        hass.states.async_set(f"light.p0_{prefix}_led", STATE_ON)
        hass.states.async_set(
            f"fan.p0_{prefix}_exhaust",
            STATE_ON,
            {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
        )

    entry_a = make_growbox_entry(
        name="Tent Alpha",
        temp_sensors=("sensor.p0_a_t",),
        humidity_sensors=("sensor.p0_a_h",),
        grow_light="light.p0_a_led",
        lights_on_time="06:00:00",
        exhaust_fan="fan.p0_a_exhaust",
        operating_mode="autopilot",
        options={CONF_LEAK_SENSOR: "binary_sensor.p0_a_leak"},
    )
    entry_b = make_growbox_entry(
        name="Tent Beta",
        temp_sensors=("sensor.p0_b_t",),
        humidity_sensors=("sensor.p0_b_h",),
        grow_light="light.p0_b_led",
        lights_on_time="06:00:00",
        exhaust_fan="fan.p0_b_exhaust",
        operating_mode="autopilot",
        options={CONF_LEAK_SENSOR: "binary_sensor.p0_b_leak"},
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    dev_reg = dr.async_get(hass)
    dev_a = dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(entry_a.entry_id), entry_a.entry_id
    )
    assert dev_a is not None

    # Monitor only Tent Alpha (and add a second automation with P0 cutoffs disabled).
    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "id": "p0_monitored_alpha",
                    "alias": "P0 Monitored Alpha",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "monitored_devices": [dev_a.id],
                            "notify_entities": ["notify.grower_phone"],
                            "fault_for": "00:00:00",
                            "mold_for": "00:00:00",
                            "additional_actions": [
                                {
                                    "action": "test.record_p0",
                                    "data": {
                                        "kind": "{{ alert_kind }}",
                                        "device": "{{ device_name }}",
                                        "title": "{{ alert_title }}",
                                    },
                                }
                            ],
                        },
                    },
                },
                {
                    "id": "p0_disabled_alpha",
                    "alias": "P0 Disabled Alpha",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "monitored_devices": [dev_a.id],
                            "create_persistent_notification": False,
                            "include_emergency_cutoffs": False,
                            "fault_for": "00:00:00",
                            "mold_for": "00:00:00",
                            "additional_actions": [
                                {
                                    "action": "test.record_p0",
                                    "data": {"kind": "should_not_fire"},
                                }
                            ],
                        },
                    },
                },
            ]
        },
    )
    await hass.async_block_till_done()

    # Unmonitored Tent Beta P0 emergencies must never trigger Tent Alpha's automation.
    hass.states.async_set("sensor.p0_b_t", "44.0")
    hass.states.async_set("binary_sensor.p0_b_leak", STATE_ON)
    await entry_b.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()
    assert persistent_calls == []
    assert notify_calls == []
    assert extra_calls == []

    # Tent Alpha P0 critical thermal cutoff (>= 43 C) alerts immediately across all channels.
    hass.states.async_set("sensor.p0_a_t", "44.0")
    await entry_a.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()
    assert len(persistent_calls) == 1
    assert (
        persistent_calls[0]["title"] == "KrautControl · Tent Alpha: Emergency thermal light cutoff"
    )
    assert "over-temperature" in persistent_calls[0]["message"].lower()
    assert persistent_calls[0]["notification_id"] == (
        f"kraut_control_alert_emergency_thermal_cutoff_{dev_a.id}"
    )
    assert len(notify_calls) == 1
    assert notify_calls[0]["entity_id"] == ["notify.grower_phone"]
    assert extra_calls == [
        {
            "kind": "emergency_thermal_cutoff",
            "device": "Tent Alpha",
            "title": "KrautControl · Tent Alpha: Emergency thermal light cutoff",
        }
    ]

    # Tent Alpha P0 floor water leak (with no irrigation zone configured) alerts with its own ID.
    persistent_calls.clear()
    notify_calls.clear()
    extra_calls.clear()
    hass.states.async_set("binary_sensor.p0_a_leak", STATE_ON)
    await entry_a.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()
    assert len(persistent_calls) == 1
    assert persistent_calls[0]["title"] == "KrautControl · Tent Alpha: Emergency water-leak lockout"
    assert "water leak" in persistent_calls[0]["message"].lower()
    assert persistent_calls[0]["notification_id"] == (
        f"kraut_control_alert_emergency_leak_lockout_{dev_a.id}"
    )
    assert len(notify_calls) == 1
    assert extra_calls == [
        {
            "kind": "emergency_leak_lockout",
            "device": "Tent Alpha",
            "title": "KrautControl · Tent Alpha: Emergency water-leak lockout",
        }
    ]
    assert _template_warning_messages(caplog) == []


async def test_blueprint_optional_inputs_channel_isolation_and_manual_test_run(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify null/blank optional inputs, continue_on_error fan-out, and clean manual test runs."""
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.async_add_executor_job(_install_safety_blueprint, hass.config.config_dir)

    entry = MockConfigEntry(domain=DOMAIN, entry_id="edge_tent", title="Edge Tent")
    entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    tent_dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={growbox_device_identifier(entry.entry_id)},
        name="Edge Tent",
    )
    fault_eid = _register_alert_binary_sensor(
        hass,
        entry=entry,
        device_id=tent_dev.id,
        entity_key="device_fault",
        suggested_object_id="edge_tent_device_fault",
    )

    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []
    extra_calls: list[dict[str, Any]] = []
    fail_persistent = False
    fail_notify = False

    async def _on_persistent(call: ServiceCall) -> None:
        if fail_persistent:
            raise HomeAssistantError("sidebar unavailable")
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: ServiceCall) -> None:
        if fail_notify:
            raise HomeAssistantError("notify target offline")
        notify_calls.append(dict(call.data))

    async def _on_extra(call: ServiceCall) -> None:
        extra_calls.append(dict(call.data))

    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _on_notify)
    hass.services.async_register("test", "extra", _on_extra)

    def _extra_step(tag: str) -> list[dict[str, Any]]:
        return [{"action": "test.extra", "data": {"tag": tag, "kind": "{{ alert_kind }}"}}]

    automations = [
        (
            "null_notify",
            {
                "monitored_devices": [tent_dev.id],
                "notify_entities": None,
                "fault_for": "00:00:00",
                "mold_for": "00:00:00",
                "additional_actions": _extra_step("null_notify"),
            },
        ),
        (
            "blank_notify",
            {
                "monitored_devices": [tent_dev.id],
                "notify_entities": "   ",
                "fault_for": "00:00:00",
                "mold_for": "00:00:00",
                "additional_actions": _extra_step("blank_notify"),
            },
        ),
        (
            "mixed_blank_list_notify",
            {
                "monitored_devices": [tent_dev.id],
                "notify_entities": ["", "  ", None],
                "fault_for": "00:00:00",
                "mold_for": "00:00:00",
                "additional_actions": _extra_step("mixed_blank_list"),
            },
        ),
        (
            "scalar_notify_and_device",
            {
                "monitored_devices": tent_dev.id,
                "notify_entities": "notify.single_phone",
                "fault_for": "00:00:00",
                "mold_for": "00:00:00",
                "additional_actions": _extra_step("scalar"),
            },
        ),
        (
            "null_additional_actions",
            {
                "monitored_devices": [tent_dev.id],
                "additional_actions": None,
                "fault_for": "00:00:00",
                "mold_for": "00:00:00",
            },
        ),
        (
            "null_booleans",
            {
                "monitored_devices": [tent_dev.id],
                "create_persistent_notification": None,
                "include_device_fault": None,
                "fault_for": "00:00:00",
                "mold_for": "00:00:00",
                "additional_actions": _extra_step("should_not_run"),
            },
        ),
    ]

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "id": auto_id,
                    "alias": auto_id,
                    "use_blueprint": {"path": _BP_REL, "input": inp},
                }
                for auto_id, inp in automations
            ]
        },
    )
    await hass.async_block_till_done()

    # Fire device_fault with normal notify delivery: scalar notify normalizes to a single-item list.
    hass.states.async_set(
        fault_eid,
        STATE_ON,
        {
            "device_class": "problem",
            "fault_reasons": ["sensor_unavailable"],
            "fault_summary": "",
            "affected_entities": ["sensor.temp_1"],
        },
    )
    await hass.async_block_till_done()

    assert len(notify_calls) == 1
    assert notify_calls[0]["entity_id"] == ["notify.single_phone"]
    assert "Reasons: sensor_unavailable." in notify_calls[0]["message"]
    assert "Affected: sensor.temp_1." in notify_calls[0]["message"]
    assert {c["tag"] for c in extra_calls} == {
        "null_notify",
        "blank_notify",
        "mixed_blank_list",
        "scalar",
    }
    assert _template_warning_messages(caplog) == []

    # Channel isolation: failures in persistent_notification AND notify must not block additional_actions.
    hass.states.async_set(fault_eid, STATE_OFF, {"device_class": "problem"})
    await hass.async_block_till_done()
    persistent_calls.clear()
    notify_calls.clear()
    extra_calls.clear()
    fail_persistent = True
    fail_notify = True

    hass.states.async_set(
        fault_eid,
        STATE_ON,
        {
            "device_class": "problem",
            "fault_reasons": ["actuator_unavailable"],
            "fault_summary": "Actuator unavailable",
            "affected_entities": ["fan.exhaust"],
        },
    )
    await hass.async_block_till_done()
    assert persistent_calls == []
    assert notify_calls == []
    assert {c["tag"] for c in extra_calls} == {
        "null_notify",
        "blank_notify",
        "mixed_blank_list",
        "scalar",
    }

    # Manual trigger with skip_condition=False stays silent; skip_condition=True sends a clean test alert.
    fail_persistent = False
    fail_notify = False
    persistent_calls.clear()
    notify_calls.clear()
    extra_calls.clear()
    caplog.clear()

    await hass.services.async_call(
        "automation",
        "trigger",
        {"entity_id": "automation.scalar_notify_and_device", "skip_condition": False},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert persistent_calls == []
    assert notify_calls == []
    assert extra_calls == []

    await hass.services.async_call(
        "automation",
        "trigger",
        {"entity_id": "automation.scalar_notify_and_device", "skip_condition": True},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert len(persistent_calls) == 1
    assert persistent_calls[0]["title"] == "KrautControl · Growbox: Safety alert test"
    assert "Irrigation safety" not in persistent_calls[0]["title"]
    assert "Test notification" in persistent_calls[0]["message"]
    assert persistent_calls[0]["notification_id"] == "kraut_control_alert_manual_test_global"
    assert len(notify_calls) == 1
    assert extra_calls == [{"tag": "scalar", "kind": "manual_test"}]
    assert _template_warning_messages(caplog) == []


async def test_blueprint_concurrent_alerts_queued_attrs_for_delay_and_unavailable_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify queued fan-in, cleared-state attribute preservation, for: delays, and unavailable safety."""
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    await hass.async_add_executor_job(_install_safety_blueprint, hass.config.config_dir)

    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="queue_tent",
        title="Queue Tent",
        subentries_data=(
            ConfigSubentryData(
                data={},
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Zone One",
                unique_id="queue_zone_one",
            ),
        ),
    )
    entry.add_to_hass(hass)
    zone_sub_id = next(iter(entry.subentries))
    dev_reg = dr.async_get(hass)
    tent_dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={growbox_device_identifier(entry.entry_id)},
        name="Queue Tent",
    )
    zone_dev = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={subentry_device_identifier(entry.entry_id, zone_sub_id)},
        name="Zone One",
    )

    fault_eid = _register_alert_binary_sensor(
        hass,
        entry=entry,
        device_id=tent_dev.id,
        entity_key="device_fault",
        suggested_object_id="queue_tent_device_fault",
    )
    mold_eid = _register_alert_binary_sensor(
        hass,
        entry=entry,
        device_id=tent_dev.id,
        entity_key="condensation_risk",
        suggested_object_id="queue_tent_condensation_risk",
    )
    leak_eid = _register_alert_binary_sensor(
        hass,
        entry=entry,
        device_id=tent_dev.id,
        entity_key="dark_period_light_leak",
        suggested_object_id="queue_tent_dark_period_light_leak",
    )
    hint_eid = _register_alert_binary_sensor(
        hass,
        entry=entry,
        device_id=tent_dev.id,
        entity_key="action_hint_active",
        suggested_object_id="queue_tent_action_hint_active",
        problem=False,
    )
    irr_eid = _register_alert_binary_sensor(
        hass,
        entry=entry,
        device_id=zone_dev.id,
        entity_key="irrigation_lockout",
        suggested_object_id="zone_one_irrigation_lockout",
        subentry_id=zone_sub_id,
    )

    persistent_calls: list[dict[str, Any]] = []
    gate = asyncio.Event()
    gate.set()

    async def _on_persistent(call: ServiceCall) -> None:
        await gate.wait()
        persistent_calls.append(dict(call.data))

    hass.services.async_register("persistent_notification", "create", _on_persistent)

    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "id": "immediate_alerts",
                    "alias": "Immediate Alerts",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "monitored_devices": [tent_dev.id, zone_dev.id],
                            "fault_for": "00:00:00",
                            "mold_for": "00:00:00",
                            "include_action_hints": True,
                        },
                    },
                },
                {
                    "id": "delayed_fault",
                    "alias": "Delayed Fault",
                    "use_blueprint": {
                        "path": _BP_REL,
                        "input": {
                            "monitored_devices": [tent_dev.id],
                            "include_emergency_cutoffs": False,
                            "include_mold_risk": False,
                            "include_irrigation_lockout": False,
                            "include_light_leak": False,
                            "fault_for": {"hours": 0, "minutes": 2, "seconds": 0},
                        },
                    },
                },
            ]
        },
    )
    await hass.async_block_till_done()

    # 1) Hold queue on first alert while a second alert triggers and immediately clears to off.
    gate.clear()
    hass.states.async_set(mold_eid, STATE_ON, {"device_class": "problem", "detail": ""})
    await asyncio.sleep(0)
    hass.states.async_set(
        fault_eid,
        STATE_ON,
        {
            "device_class": "problem",
            "fault_reasons": ["empty_tank"],
            "fault_summary": "Humidifier tank empty",
            "affected_entities": ["humidifier.tent_hum"],
        },
    )
    hass.states.async_set(leak_eid, STATE_ON, {"device_class": "problem"})
    hass.states.async_set(irr_eid, STATE_ON, {"device_class": "problem"})
    await asyncio.sleep(0)
    # Clear device_fault before its queued run executes: trigger.to_state attributes must survive!
    hass.states.async_set(
        fault_eid,
        STATE_OFF,
        {
            "device_class": "problem",
            "fault_reasons": [],
            "fault_summary": "",
            "affected_entities": [],
        },
    )
    gate.set()
    await hass.async_block_till_done()

    by_id = {call["notification_id"]: call for call in persistent_calls}
    assert set(by_id) == {
        f"kraut_control_alert_mold_risk_{tent_dev.id}",
        f"kraut_control_alert_device_fault_{tent_dev.id}",
        f"kraut_control_alert_dark_period_light_leak_{tent_dev.id}",
        f"kraut_control_alert_irrigation_lockout_{zone_dev.id}",
    }
    assert (
        "High humidity or low dew-point spread detected on Queue Tent."
        in (by_id[f"kraut_control_alert_mold_risk_{tent_dev.id}"]["message"])
    )
    fault_msg = by_id[f"kraut_control_alert_device_fault_{tent_dev.id}"]["message"]
    assert "Reasons: Humidifier tank empty." in fault_msg
    assert "Affected: humidifier.tent_hum." in fault_msg
    assert "Zone One" in by_id[f"kraut_control_alert_irrigation_lockout_{zone_dev.id}"]["title"]

    # 2) unavailable -> on and unknown -> on must never fire spurious alerts.
    persistent_calls.clear()
    hass.states.async_set(fault_eid, STATE_UNAVAILABLE, {"device_class": "problem"})
    await hass.async_block_till_done()
    hass.states.async_set(fault_eid, STATE_ON, {"device_class": "problem"})
    await hass.async_block_till_done()
    hass.states.async_set(fault_eid, STATE_UNKNOWN, {"device_class": "problem"})
    await hass.async_block_till_done()
    hass.states.async_set(fault_eid, STATE_ON, {"device_class": "problem"})
    await hass.async_block_till_done()
    assert persistent_calls == []

    # 3) Sparse and malformed active_hints attributes render cleanly without template warnings.
    for hints_attr, expected_title_part, expected_msg_part in (
        ([{"title": "Open window"}], "Open window", "Open window"),
        (
            [{"title": "   ", "code": "raise_light", "detail": "   "}],
            "raise_light",
            "raise_light",
        ),
        (
            [{"title": "Refill tank"}, {"code": "check_filter", "detail": "Wear at 90%"}],
            "Refill tank (+1 more)",
            "- check_filter: Wear at 90%",
        ),
        ([], "Manual action hint", "Manual intervention suggested on Queue Tent."),
        ("not-a-list", "Manual action hint", "Manual intervention suggested on Queue Tent."),
    ):
        persistent_calls.clear()
        hass.states.async_set(hint_eid, STATE_OFF)
        await hass.async_block_till_done()
        hass.states.async_set(hint_eid, STATE_ON, {"active_hints": hints_attr})
        await hass.async_block_till_done()
        assert len(persistent_calls) == 1
        assert expected_title_part in persistent_calls[0]["title"]
        assert expected_msg_part in persistent_calls[0]["message"]

    # 4) fault_for confirmation delay filters transient glitches and fires with updated live attrs.
    await hass.services.async_call(
        "automation",
        "turn_off",
        {"entity_id": "automation.immediate_alerts"},
        blocking=True,
    )
    hass.states.async_set(fault_eid, STATE_OFF, {"device_class": "problem"})
    await hass.async_block_till_done()
    persistent_calls.clear()

    # Transient 60s glitch cancels the 2-minute confirmation timer.
    hass.states.async_set(
        fault_eid,
        STATE_ON,
        {
            "device_class": "problem",
            "fault_reasons": ["sensor_unavailable"],
            "fault_summary": "Transient sensor drop",
            "affected_entities": ["sensor.temp_1"],
        },
    )
    await hass.async_block_till_done()
    freezer.tick(timedelta(seconds=60))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    hass.states.async_set(fault_eid, STATE_OFF, {"device_class": "problem"})
    await hass.async_block_till_done()
    freezer.tick(timedelta(seconds=120))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert persistent_calls == []

    # Sustained 2-minute fault accumulates a second fault during the hold and fires with live attrs.
    hass.states.async_set(
        fault_eid,
        STATE_ON,
        {
            "device_class": "problem",
            "fault_reasons": ["sensor_unavailable"],
            "fault_summary": "Sensor unavailable",
            "affected_entities": ["sensor.temp_1"],
        },
    )
    await hass.async_block_till_done()
    freezer.tick(timedelta(seconds=60))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    hass.states.async_set(
        fault_eid,
        STATE_ON,
        {
            "device_class": "problem",
            "fault_reasons": ["sensor_unavailable", "actuator_unavailable"],
            "fault_summary": "Sensor unavailable, Actuator unavailable",
            "affected_entities": ["sensor.temp_1", "fan.exhaust"],
        },
    )
    await hass.async_block_till_done()
    assert persistent_calls == []

    freezer.tick(timedelta(seconds=65))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert len(persistent_calls) == 1
    assert "Sensor unavailable, Actuator unavailable" in persistent_calls[0]["message"]
    assert "fan.exhaust" in persistent_calls[0]["message"]
    assert _template_warning_messages(caplog) == []
