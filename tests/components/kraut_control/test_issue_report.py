"""Unit and integration tests for strictly redacted GitHub issue-report URL generation."""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, datetime, time, timedelta
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import pytest
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.const import __version__ as HA_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from custom_components.kraut_control import issue_report
from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_PPFD_SENSOR,
    CONF_RECIPE_NAME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LungRoomArbitrationResult,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import (
    LimitedActuatorSummary,
    SafetyEvent,
)
from custom_components.kraut_control.frontend.const import WS_TYPE_ISSUE_REPORT
from custom_components.kraut_control.frontend.ws_api import register_ws_commands
from custom_components.kraut_control.issue_report import (
    _DEFAULT_ISSUE_NEW_URL,
    MAX_ISSUE_URL_LENGTH,
    _GrowboxSnapshot,
    _hard_trim_to_limit,
    _normalize_issue_new_url,
    anonymized_growbox_labels,
    async_cache_installation_type,
    async_ensure_installation_type_cached,
    build_issue_report_url,
    cached_issue_new_url,
    cached_manifest_metadata,
    cached_manifest_version,
    get_cached_installation_type,
)
from custom_components.kraut_control.models import KrautControlConfigEntry, KrautControlRuntimeData
from custom_components.kraut_control.persistence import RunMetadata, StoredGrowboxState

from ._helpers import FakeWsConnection, create_tent, make_growbox_entry


@pytest.fixture
def reset_manifest_cache() -> Iterator[None]:
    """Clear the manifest cache before a test and re-warm it during teardown."""
    cached_manifest_metadata.cache_clear()
    try:
        yield
    finally:
        cached_manifest_metadata.cache_clear()
        cached_manifest_metadata()


def _parse_issue_query(url: str) -> dict[str, str]:
    """Decode single-valued query parameters from a generated GitHub issue URL."""
    parsed = urlsplit(url)
    assert parsed.scheme == "https"
    assert parsed.netloc == "github.com"
    assert parsed.path.endswith("/issues/new")
    raw = parse_qs(parsed.query, keep_blank_values=True)
    return {key: values[0] for key, values in raw.items()}


def test_public_exports_and_manifest_metadata_cache(reset_manifest_cache: None) -> None:
    """Manifest metadata reads real version + normalized issue URL and fails closed on errors."""
    del reset_manifest_cache
    assert issue_report.__all__ == [
        "MAX_ISSUE_URL_LENGTH",
        "anonymized_growbox_labels",
        "async_cache_installation_type",
        "async_ensure_installation_type_cached",
        "build_issue_report_url",
        "cached_issue_new_url",
        "cached_manifest_metadata",
        "cached_manifest_version",
        "get_cached_installation_type",
    ]

    version = cached_manifest_version()
    issue_url = cached_issue_new_url()
    assert version != "unknown"
    assert issue_url == _DEFAULT_ISSUE_NEW_URL
    assert cached_manifest_metadata.cache_info().currsize == 1

    # Corrupt JSON / OSError / non-mapping fallback cleanly (patch module Path, not global Path).
    def _fake_path_factory(read_text_fn: Any) -> Any:
        fake_manifest = SimpleNamespace(read_text=read_text_fn)
        return lambda *_args, **_kwargs: SimpleNamespace(with_name=lambda _name: fake_manifest)

    cached_manifest_metadata.cache_clear()
    with patch.object(
        issue_report,
        "Path",
        _fake_path_factory(lambda **_kw: (_ for _ in ()).throw(OSError("disk error"))),
    ):
        assert cached_manifest_metadata() == ("unknown", _DEFAULT_ISSUE_NEW_URL)

    cached_manifest_metadata.cache_clear()
    with patch.object(issue_report, "Path", _fake_path_factory(lambda **_kw: "{bad json")):
        assert cached_manifest_metadata() == ("unknown", _DEFAULT_ISSUE_NEW_URL)

    cached_manifest_metadata.cache_clear()
    with patch.object(
        issue_report,
        "Path",
        _fake_path_factory(lambda **_kw: json.dumps(["not", "a", "dict"])),
    ):
        assert cached_manifest_metadata() == ("unknown", _DEFAULT_ISSUE_NEW_URL)

    cached_manifest_metadata.cache_clear()
    with patch.object(
        issue_report,
        "Path",
        _fake_path_factory(
            lambda **_kw: json.dumps(
                {
                    "version": "2.3.4",
                    "issue_tracker": "https://github.com/custom-org/custom-repo/issues",
                }
            )
        ),
    ):
        assert cached_manifest_metadata() == (
            "2.3.4",
            "https://github.com/custom-org/custom-repo/issues/new",
        )


@pytest.mark.parametrize(
    ("raw_url", "expected"),
    [
        (
            "https://github.com/acme/box/issues",
            "https://github.com/acme/box/issues/new",
        ),
        (
            "  https://github.com/acme/box/issues/new  ",
            "https://github.com/acme/box/issues/new",
        ),
        (None, _DEFAULT_ISSUE_NEW_URL),
        (123, _DEFAULT_ISSUE_NEW_URL),
        ("", _DEFAULT_ISSUE_NEW_URL),
        ("   ", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/box/issues\nfoo", _DEFAULT_ISSUE_NEW_URL),
        ("http://github.com/acme/box/issues", _DEFAULT_ISSUE_NEW_URL),
        ("https://evil.example/acme/box/issues", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/box/issues?x=1", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/box/issues#frag", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/../issues", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/./issues", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/box/pulls", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/box/issues/other", _DEFAULT_ISSUE_NEW_URL),
        ("https://github.com/acme/box", _DEFAULT_ISSUE_NEW_URL),
    ],
)
def test_normalize_issue_new_url_validation(raw_url: object, expected: str) -> None:
    """Issue tracker URL normalization permits only clean GitHub issue paths."""
    assert _normalize_issue_new_url(raw_url) == expected


async def test_installation_type_lazy_caching_and_error_handling(hass: HomeAssistant) -> None:
    """Lazy installation-type lookup caches once, scrubs control chars, and never raises."""
    assert get_cached_installation_type(hass) is None

    with patch(
        "custom_components.kraut_control.issue_report.system_info.async_get_system_info",
        new=AsyncMock(return_value={"installation_type": "Home Assistant\tOS\n"}),
    ) as mock_info:
        first = await async_ensure_installation_type_cached(hass)
        second = await async_ensure_installation_type_cached(hass)
        assert first == "Home Assistant OS"
        assert second == "Home Assistant OS"
        assert get_cached_installation_type(hass) == "Home Assistant OS"
        mock_info.assert_awaited_once_with(hass)

    # Unknown value stores an empty sentinel so repeated calls do not re-query.
    hass.data.pop(issue_report._INSTALLATION_TYPE_DATA_KEY, None)
    with patch(
        "custom_components.kraut_control.issue_report.system_info.async_get_system_info",
        new=AsyncMock(return_value={"installation_type": "Unknown"}),
    ) as mock_unknown:
        assert await async_ensure_installation_type_cached(hass) is None
        assert await async_ensure_installation_type_cached(hass) is None
        mock_unknown.assert_awaited_once()

    # Non-mapping return and exceptions fail softly without propagating.
    hass.data.pop(issue_report._INSTALLATION_TYPE_DATA_KEY, None)
    with patch(
        "custom_components.kraut_control.issue_report.system_info.async_get_system_info",
        new=AsyncMock(return_value="unexpected"),
    ):
        assert await async_cache_installation_type(hass) is None
        assert get_cached_installation_type(hass) is None

    hass.data.pop(issue_report._INSTALLATION_TYPE_DATA_KEY, None)
    with patch(
        "custom_components.kraut_control.issue_report.system_info.async_get_system_info",
        new=AsyncMock(side_effect=RuntimeError("system_info unavailable")),
    ):
        assert await async_cache_installation_type(hass) is None
        assert get_cached_installation_type(hass) is None


async def test_build_issue_report_empty_and_anonymized_ordering(hass: HomeAssistant) -> None:
    """Empty HA setups produce a compact report and label ordering is strictly by entry_id."""
    url = build_issue_report_url(hass)
    assert len(url) <= MAX_ISSUE_URL_LENGTH
    params = _parse_issue_query(url)
    assert params["template"] == "bug_report.yml"
    assert f"Home Assistant: {HA_VERSION}" in params["environment"]
    assert f"KrautControl: {cached_manifest_version()}" in params["environment"]
    assert "Configured growboxes: 0 (0 loaded)" in params["environment"]
    assert params["setup"] == "Configured growboxes: 0"
    assert "All configured growboxes report nominal status." in params["diagnostics"]

    e_b = cast(KrautControlConfigEntry, make_growbox_entry(entry_id="01_ENTRY_B", name="Zebra"))
    e_a = cast(KrautControlConfigEntry, make_growbox_entry(entry_id="01_ENTRY_A", name="Alpha"))
    assert anonymized_growbox_labels([e_b, e_a]) == {
        "01_ENTRY_A": "Growbox 1",
        "01_ENTRY_B": "Growbox 2",
    }


async def test_build_issue_report_multi_entry_redaction_repairs_and_flags(
    hass: HomeAssistant,
) -> None:
    """Multi-entry report summarizes capabilities/faults/repairs with zero sensitive data leakage."""
    hass.data[issue_report._INSTALLATION_TYPE_DATA_KEY] = "Home Assistant Container"

    # Entry 1: Rich loaded growbox sharing a Lung Room, with degraded tick/safety/lockout/limits.
    e1 = make_growbox_entry(
        entry_id="01_REPORT_A",
        name="Secret Attic Tent",
        temp_sensors=("sensor.attic_secret_temp",),
        humidity_sensors=("sensor.attic_secret_rh",),
        genetics_type=GeneticsType.AUTOFLOWER.value,
        grow_light="light.secret_led",
        exhaust_fan="fan.secret_exhaust",
        circulation_fans=("fan.secret_clip",),
        humidifier="humidifier.secret_hum",
        dehumidifier="humidifier.secret_dehum",
        heater="climate.secret_heater",
        cooler="climate.secret_cooler",
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.secret_ir_leaf",
            CONF_PPFD_SENSOR: "sensor.secret_ppfd",
            CONF_CO2_SENSOR: "sensor.secret_co2",
            CONF_AI_TASK_ENTITY: "ai_task.secret_openai_sk-1234567890abcdef1234",
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.secret_cam_1", "label": "My Secret Cam"},
            ],
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Secret Basement Room",
                "unique_id": "lung_room:shared_1",
                "data": {
                    CONF_ROOM_NAME: "Secret Basement Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.secret_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.secret_room_h"],
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Secret Raised Bed",
                "unique_id": "irr:bed1",
                "data": {
                    CONF_ZONE_NAME: "Secret Raised Bed",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.secret_vwc",
                    CONF_IRRIGATION_ACTUATOR: "valve.secret_pump",
                    CONF_IRRIGATION_MODE: "moisture_autopilot",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Secret Jar Alpha",
                "unique_id": "jar:1",
                "data": {
                    CONF_CONTAINER_NAME: "Secret Jar Alpha",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.secret_jar_rh",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Secret Custom Recipe",
                "unique_id": "recipe:1",
                "data": {CONF_RECIPE_NAME: "Secret Custom Recipe"},
            },
        ],
    )
    e1.add_to_hass(hass)
    e1.mock_state(hass, ConfigEntryState.LOADED)

    now_utc = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    locked_rt = IrrigationZoneRuntime(
        config=IrrigationZoneConfig(
            zone_id="z1",
            name="Secret Raised Bed",
            actuator_id="valve.secret_pump",
        ),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=42.0),
        result=IrrigationZoneResult(
            zone_id="z1",
            status=IrrigationZoneStatus.LOCKED_LEAK,
            command=ActuatorCommand(
                actuator_id="valve.secret_pump",
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                reason_key="leak_lockout",
            ),
            state=IrrigationZonePersistentState(locked_status=IrrigationZoneStatus.LOCKED_LEAK),
            target_vwc_band=RangeBand(low=35.0, high=62.0),
        ),
    )
    tick_res = TickResult(
        status=ControllerStatus.DEHUMIDIFYING,
        active_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="mold_risk_cutoff",
        commands=(),
        safety_events=(
            SafetyEvent(
                code="leak_detected",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="leak_detected",
            ),
        ),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(last_tick_utc=now_utc),
        limited_actuators=(
            LimitedActuatorSummary(
                role=ActuatorRole.EXHAUST_FAN,
                actuator_id="fan.secret_exhaust",
                kind="user_max",
                unconstrained_pct=90.0,
                applied_pct=60.0,
                relevant=True,
            ),
        ),
    )
    coord1_data = GrowboxCoordinatorData(
        snapshot=TickSnapshot(
            now_utc=now_utc,
            local_time=time(14, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(
                phase=GrowthPhase.EARLY_FLOWER,
                genetics=GeneticsType.AUTOFLOWER,
                carbon_filter_installed=True,
            ),
            growbox=ZoneEnvironment(
                zone=ZoneKind.GROWBOX,
                temperature_c=24.5,
                relative_humidity_pct=52.0,
            ),
        ),
        result=tick_res,
        sensor_degraded=True,
        in_startup_grace=True,
        irrigation_zones={"z1": locked_rt},
        room_arbitration=LungRoomArbitrationResult(
            all_standby=False,
            winning_growbox_id="01_REPORT_A",
            winning_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            effective_max_room_rh_pct=60.0,
            window_open_paused=False,
            transient_ventilation_throttled=False,
            commands=(),
            status=LungRoomStatus.COOLING,
        ),
    )
    stored1 = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.AUTOPILOT,
        current_run_metadata=RunMetadata(
            run_name="Secret Summer Run",
            cultivar="Secret Cultivar Name",
            breeder="Secret Breeder Co",
            substrate_note="Bearer secret_token_1234567890 /Users/andreas/private",
        ),
    )
    e1.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=stored1,
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(
            Any,
            SimpleNamespace(
                is_unloading=False,
                room_key="room_shared_1",
                stored_state=stored1,
                data=coord1_data,
                last_update_success=False,
            ),
        ),
    )

    # Entry 2: Loaded growbox with pending tick data sharing the same Lung Room.
    e2 = make_growbox_entry(
        entry_id="01_REPORT_B",
        name="Secret Veg Closet",
        genetics_type="invalid_genetics_fallback",
    )
    e2.add_to_hass(hass)
    e2.mock_state(hass, ConfigEntryState.LOADED)
    stored2 = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_VEG,
        operating_mode=OperatingMode.ADVISOR,
    )
    e2.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=stored2,
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(
            Any,
            SimpleNamespace(
                is_unloading=False,
                room_key="room_shared_1",
                stored_state=stored2,
                data=None,
                last_update_success=True,
            ),
        ),
    )

    # Entry 3: Unloaded entry with a lung-room subentry and a grow light (covers unloaded + caps).
    e3 = make_growbox_entry(
        entry_id="01_REPORT_C",
        name="Secret Unloaded Box",
        grow_light="light.secret_unloaded",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Secret Unloaded Room",
                "unique_id": "lung_room:unloaded",
                "data": {
                    CONF_ROOM_NAME: "Secret Unloaded Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.unloaded_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.unloaded_room_h"],
                },
            }
        ],
    )
    e3.add_to_hass(hass)
    e3.mock_state(hass, ConfigEntryState.NOT_LOADED)

    # Entry 3b: Loaded, nominal healthy growbox with minimal setup (no caps, no room, no faults).
    e_ok = make_growbox_entry(
        entry_id="01_REPORT_C2",
        name="Secret Healthy Tent",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Secret Ignored Recipe",
                "unique_id": "recipe:ok_only",
                "data": {CONF_RECIPE_NAME: "Secret Ignored Recipe"},
            }
        ],
    )
    e_ok.add_to_hass(hass)
    e_ok.mock_state(hass, ConfigEntryState.LOADED)
    stored_ok = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        operating_mode=OperatingMode.AUTOPILOT,
    )
    ok_data = GrowboxCoordinatorData(
        snapshot=TickSnapshot(
            now_utc=now_utc,
            local_time=time(14, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(
                phase=GrowthPhase.EARLY_VEG,
                genetics=GeneticsType.PHOTOPERIOD,
                carbon_filter_installed=True,
            ),
            growbox=ZoneEnvironment(
                zone=ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=55.0,
            ),
        ),
        result=TickResult(
            status=ControllerStatus.OPTIMAL,
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="",
            commands=(),
            safety_events=(),
            next_wakeup_utc=now_utc + timedelta(seconds=30),
            counters=PersistentCounters(last_tick_utc=now_utc),
        ),
        sensor_degraded=False,
        in_startup_grace=False,
        irrigation_zones={},
        room_arbitration=None,
    )
    e_ok.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=stored_ok,
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(
            Any,
            SimpleNamespace(
                is_unloading=False,
                room_key=None,
                stored_state=stored_ok,
                data=ok_data,
                last_update_success=True,
            ),
        ),
    )

    # Entry 3c: Loaded entry currently unloading (treated as non-live runtime).
    e_unloading = make_growbox_entry(
        entry_id="01_REPORT_C3",
        name="Secret Unloading Tent",
    )
    e_unloading.add_to_hass(hass)
    e_unloading.mock_state(hass, ConfigEntryState.LOADED)
    e_unloading.runtime_data = KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=stored_ok,
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(
            Any,
            SimpleNamespace(
                is_unloading=True,
                room_key=None,
                stored_state=stored_ok,
                data=None,
                last_update_success=True,
            ),
        ),
    )

    # Entry 4: Disabled entry must be ignored completely.
    e4 = make_growbox_entry(entry_id="01_REPORT_D", name="Disabled Secret Box")
    object.__setattr__(e4, "disabled_by", ConfigEntryDisabler.USER)
    e4.add_to_hass(hass)

    # Active, dismissed, and foreign repair issues.
    ir.async_create_issue(
        hass,
        DOMAIN,
        "issue_1",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="sensor_fusion_degraded",
    )
    ir.async_create_issue(
        hass,
        DOMAIN,
        "issue_2",
        is_fixable=False,
        severity=ir.IssueSeverity.ERROR,
        translation_key="sensor_fusion_degraded",
    )
    ir.async_create_issue(
        hass,
        DOMAIN,
        "issue_dismissed",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="dismissed_key",
    )
    ir.async_ignore_issue(hass, DOMAIN, "issue_dismissed", True)
    ir.async_create_issue(
        hass,
        "other_domain",
        "foreign_issue",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="foreign_key",
    )

    url = build_issue_report_url(hass)
    assert len(url) <= MAX_ISSUE_URL_LENGTH
    params = _parse_issue_query(url)

    assert f"Home Assistant: {HA_VERSION} (Home Assistant Container)" in params["environment"]
    assert "Configured growboxes: 5 (3 loaded)" in params["environment"]

    setup = params["setup"]
    assert "- Growbox 1: phase=early_flower, mode=autopilot, genetics=autoflower" in setup
    for cap in (
        "light",
        "exhaust",
        "circulation",
        "humidifier",
        "dehumidifier",
        "heater",
        "cooler",
        "leaf_temp",
        "ppfd",
        "co2",
        "cameras=1",
        "lung_room=room-1",
        "irrigation=1",
        "curing_jars=1",
        "recipes=1",
        "ai_task",
    ):
        assert cap in setup, f"Expected capability {cap!r} in setup:\n{setup}"
    assert "- Growbox 2: phase=late_veg, mode=advisor, genetics=photoperiod" in setup
    assert (
        "- Growbox 3: state=not_loaded, genetics=photoperiod, caps=[light, lung_room=room-2]"
        in setup
    )
    assert (
        "- Growbox 4: phase=early_veg, mode=autopilot, genetics=photoperiod, caps=[recipes=1]"
        in setup
    )
    assert "- Growbox 5: state=loaded, genetics=photoperiod" in setup
    assert "Shared Lung Rooms: Room 1 (Growbox 1, Growbox 2)" in setup

    diag = params["diagnostics"]
    assert "Active repairs: sensor_fusion_degraded (2)" in diag
    assert "dismissed_key" not in diag
    assert "foreign_key" not in diag
    assert "status=dehumidifying, priority=P0, reason=mold_risk_cutoff" in diag
    assert "lung_room=cooling" in diag
    for flag in (
        "sensor_degraded",
        "startup_grace",
        "safety=leak_detected",
        "locked_zones=1",
        "limited_actuators=1",
        "update_failed",
    ):
        assert flag in diag, f"Expected flag {flag!r} in diagnostics:\n{diag}"
    assert "- Growbox 2: tick=pending, flags=[no_tick_data]" in diag
    assert "- Growbox 3: entry_state=not_loaded" in diag

    # Strict redaction check across the entire generated URL + decoded query values.
    full_blob = f"{url}\n{params['environment']}\n{setup}\n{diag}"
    for secret in (
        "Secret",
        "Attic",
        "Basement",
        "Raised Bed",
        "Jar Alpha",
        "Custom Recipe",
        "Summer Run",
        "Cultivar",
        "Breeder",
        "sensor.",
        "light.",
        "fan.",
        "humidifier.",
        "climate.",
        "camera.",
        "valve.",
        "ai_task.",
        "sk-123456",
        "Bearer",
        "/config/",
        "/Users/",
        "Disabled",
    ):
        assert secret not in full_blob, f"Sensitive token {secret!r} leaked into issue report!"


async def test_compaction_and_hard_trim_enforce_max_url_length(hass: HomeAssistant) -> None:
    """Progressive compaction and binary-search hard trim always cap URLs at 4096 chars."""
    # 1) Progressive compaction collapses healthy growboxes (singular & plural).
    singular_snapshots = [
        _GrowboxSnapshot(
            label="Growbox 1",
            loaded=True,
            healthy=True,
            phase="early_veg",
            mode="autopilot",
            setup_line="- Growbox 1: healthy",
            diag_line="- Growbox 1: status=optimal",
            room_key=None,
        ),
        _GrowboxSnapshot(
            label="Growbox 2",
            loaded=True,
            healthy=False,
            phase="early_flower",
            mode="autopilot",
            setup_line="- Growbox 2: faulted",
            diag_line="- Growbox 2: status=fault",
            room_key=None,
        ),
    ]
    collapsed_one = issue_report._render_setup_section(
        singular_snapshots, {}, collapse_healthy=True
    )
    assert "+ 1 healthy growbox omitted (modes: autopilot)" in collapsed_one

    plural_snapshots = [
        *singular_snapshots,
        _GrowboxSnapshot(
            label="Growbox 3",
            loaded=True,
            healthy=True,
            phase="late_veg",
            mode="autopilot",
            setup_line="- Growbox 3: healthy",
            diag_line="- Growbox 3: status=optimal",
            room_key=None,
        ),
    ]
    collapsed_two = issue_report._render_setup_section(plural_snapshots, {}, collapse_healthy=True)
    assert "+ 2 healthy growboxes omitted (modes: 2x autopilot)" in collapsed_two

    # 2) Compaction tier 2/3 activates automatically for many entries and caps diag entries.
    many_snapshots = [
        _GrowboxSnapshot(
            label=f"Growbox {idx}",
            loaded=True,
            healthy=idx % 2 == 0,
            phase="early_flower",
            mode="autopilot",
            setup_line=f"- Growbox {idx}: phase=early_flower, mode=autopilot, caps=[{'x' * 80}]",
            diag_line=f"- Growbox {idx}: status=safety_active, flags=[{'y' * 80}]",
            room_key=None,
        )
        for idx in range(1, 40)
    ]
    with patch.object(issue_report, "_collect_growbox_snapshots", return_value=many_snapshots):
        url_many = build_issue_report_url(hass)
        assert len(url_many) <= MAX_ISSUE_URL_LENGTH
        parsed_many = _parse_issue_query(url_many)
        assert (
            "healthy growboxes omitted" in parsed_many["setup"]
            or "truncated" in parsed_many["setup"]
        )

    # 3) _hard_trim_to_limit exercises all 4 fallback branches cleanly.
    # Branch A: diagnostics fits with prefix + truncated marker.
    url_diag_trim = _hard_trim_to_limit(
        _DEFAULT_ISSUE_NEW_URL,
        environment="Home Assistant: 2026.1.0",
        setup="Configured growboxes: 1",
        diagnostics_body="line " * 2000,
    )
    assert len(url_diag_trim) <= MAX_ISSUE_URL_LENGTH
    assert "... (truncated)" in _parse_issue_query(url_diag_trim)["diagnostics"]

    # Branch B: setup leaves just enough room for the diagnostics reminder alone (not marker).
    for pad in range(2800, 3900, 10):
        setup_str = "s" * pad
        base_rem = issue_report._encode_issue_url(
            _DEFAULT_ISSUE_NEW_URL,
            environment="env",
            setup=setup_str,
            diagnostics=issue_report._ATTACH_DIAGNOSTICS_REMINDER,
        )
        with_marker = issue_report._encode_issue_url(
            _DEFAULT_ISSUE_NEW_URL,
            environment="env",
            setup=setup_str,
            diagnostics=f"{issue_report._TRUNCATED_MARKER}\n{issue_report._ATTACH_DIAGNOSTICS_REMINDER}",
        )
        if len(base_rem) <= MAX_ISSUE_URL_LENGTH < len(with_marker):
            url_rem_only = _hard_trim_to_limit(
                _DEFAULT_ISSUE_NEW_URL,
                environment="env",
                setup=setup_str,
                diagnostics_body="overflow",
            )
            assert len(url_rem_only) <= MAX_ISSUE_URL_LENGTH
            assert (
                _parse_issue_query(url_rem_only)["diagnostics"]
                == issue_report._ATTACH_DIAGNOSTICS_REMINDER
            )
            break

    # Branch C: setup itself must be trimmed.
    url_setup_trim = _hard_trim_to_limit(
        _DEFAULT_ISSUE_NEW_URL,
        environment="Home Assistant: 2026.1.0",
        setup="box " * 2000,
        diagnostics_body="overflow",
    )
    assert len(url_setup_trim) <= MAX_ISSUE_URL_LENGTH
    assert "... (truncated)" in _parse_issue_query(url_setup_trim)["setup"]

    # Branch D: environment itself overflows so environment is trimmed.
    url_env_trim = _hard_trim_to_limit(
        _DEFAULT_ISSUE_NEW_URL,
        environment="E" * 5000,
        setup="S" * 5000,
        diagnostics_body="D" * 5000,
    )
    assert len(url_env_trim) <= MAX_ISSUE_URL_LENGTH
    assert _parse_issue_query(url_env_trim)["setup"] == "... (truncated)"


async def test_ws_issue_report_admin_only_and_returns_redacted_url(hass: HomeAssistant) -> None:
    """``kraut_control/issue_report`` requires admin and returns a redacted URL."""
    await create_tent(hass, "Private Livingroom Tent")
    register_ws_commands(hass)
    handler, schema = hass.data["websocket_api"][WS_TYPE_ISSUE_REPORT]

    # Non-admin and missing user are rejected by @require_admin; spoofed truthy is_admin
    # is rejected fail-closed by connection_is_admin inside the handler.
    from homeassistant.exceptions import Unauthorized

    for conn in (FakeWsConnection(is_admin=False), FakeWsConnection(is_admin=None)):
        msg = schema({"id": 10, "type": WS_TYPE_ISSUE_REPORT, "language": "en"})
        with pytest.raises(Unauthorized):
            handler(hass, conn, msg)

    spoofed_conn = FakeWsConnection(is_admin=cast(Any, "yes"))
    handler(
        hass,
        spoofed_conn,
        schema({"id": 10, "type": WS_TYPE_ISSUE_REPORT, "language": "en"}),
    )
    await hass.async_block_till_done()
    assert spoofed_conn.last["success"] is False
    assert spoofed_conn.last["error"]["code"] == websocket_api.ERR_UNAUTHORIZED

    # Admin succeeds and returns a redacted GitHub bug-report URL.
    admin_conn = FakeWsConnection(is_admin=True)
    with patch(
        "custom_components.kraut_control.issue_report.system_info.async_get_system_info",
        new=AsyncMock(return_value={"installation_type": "Home Assistant OS"}),
    ):
        msg = schema({"id": 11, "type": WS_TYPE_ISSUE_REPORT, "language": "de"})
        handler(hass, admin_conn, msg)
        await hass.async_block_till_done()

    assert admin_conn.last["success"] is True
    url = admin_conn.last["result"]["url"]
    assert url.startswith("https://github.com/")
    assert len(url) <= MAX_ISSUE_URL_LENGTH
    assert "Private Livingroom Tent" not in url
    params = _parse_issue_query(url)
    assert "Home Assistant OS" in params["environment"]
    assert "Growbox 1" in params["setup"]
