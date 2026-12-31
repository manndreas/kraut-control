"""Shared test helper utilities for KrautControl tests."""

from __future__ import annotations

import asyncio
import io
import json
import math
import re
import types
import typing
from collections.abc import Callable, Iterable, Mapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta
from types import SimpleNamespace
from typing import Any, Final, Literal, NotRequired, ReadOnly, Required, cast
from unittest.mock import AsyncMock, patch

from aiohttp import web
from homeassistant import config_entries
from homeassistant.components import websocket_api
from homeassistant.components.http import KEY_HASS
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_NAME, EVENT_CALL_SERVICE
from homeassistant.core import Event, HomeAssistant, ServiceCall, State, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry as er
from PIL import Image
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.bindings import (
    form_draft_to_stored_bindings,
    normalize_stored_device_bindings,
)
from custom_components.kraut_control.const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_POWER_AND_LUX,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.frontend.export_zip_view import KrautControlExportZipView
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.lung_room import _SharedRoomRuntime

_DEFAULT_TICK_NOW: Final = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _require_entity_sequence(name: str, value: Sequence[str]) -> list[str]:
    """Validate that a sensor/fan sequence argument is not an accidental bare string."""
    if isinstance(value, (str, bytes, bytearray)):
        msg = f"{name} must be a sequence of entity IDs, not {type(value).__name__}: {value!r}"
        raise TypeError(msg)
    return list(value)


def _build_entry_device_bindings(
    *,
    device_bindings: Sequence[Mapping[str, Any]] | None,
    single_fields: Mapping[str, str | None],
    circulation_fans: Sequence[str],
) -> list[dict[str, str]]:
    """Build canonical ``device_bindings`` for ``make_growbox_entry``."""
    circ_list = _require_entity_sequence("circulation_fans", circulation_fans)
    if device_bindings is not None:
        conflicting = [k for k, v in single_fields.items() if v is not None]
        if circ_list:
            conflicting.append(CONF_CIRCULATION_FANS)
        if conflicting:
            msg = (
                "Cannot combine explicit device_bindings with flat actuator kwargs: "
                f"{', '.join(conflicting)}"
            )
            raise ValueError(msg)
        return normalize_stored_device_bindings(list(device_bindings))
    draft: dict[str, Any] = {
        key: value for key, value in single_fields.items() if value is not None
    }
    if circ_list:
        draft[CONF_CIRCULATION_FANS] = circ_list
    return form_draft_to_stored_bindings(draft)


def make_growbox_entry(
    *,
    name: str = "Test Growbox",
    title: str | None = None,
    entry_id: str | None = None,
    unique_id: str | None = None,
    temp_sensors: Sequence[str] = ("sensor.t1",),
    humidity_sensors: Sequence[str] = ("sensor.h1",),
    genetics_type: str = "photoperiod",
    initial_phase: str = "early_veg",
    phase_day: int = 1,
    lights_on_time: str = "06:00:00",
    carbon_filter_installed: bool = True,
    operating_mode: str = "autopilot",
    grow_light: str | None = None,
    grow_light_mode_select: str | None = None,
    grow_light_power_switch: str | None = None,
    exhaust_fan: str | None = None,
    exhaust_mode_select: str | None = None,
    exhaust_power_switch: str | None = None,
    exhaust_power_sensor: str | None = None,
    circulation_fans: Sequence[str] = (),
    humidifier: str | None = None,
    dehumidifier: str | None = None,
    heater: str | None = None,
    cooler: str | None = None,
    device_bindings: Sequence[Mapping[str, Any]] | None = None,
    extra_data: Mapping[str, Any] | None = None,
    options: Mapping[str, Any] | None = None,
    subentries_data: Sequence[Mapping[str, Any]] | None = None,
    version: int = CONFIG_ENTRY_VERSION,
    minor_version: int = CONFIG_ENTRY_MINOR_VERSION,
) -> MockConfigEntry:
    """Build a canonical v1.1 ``MockConfigEntry`` with ``device_bindings``."""
    bindings = _build_entry_device_bindings(
        device_bindings=device_bindings,
        single_fields={
            CONF_GROW_LIGHT: grow_light,
            CONF_GROW_LIGHT_MODE_SELECT: grow_light_mode_select,
            CONF_GROW_LIGHT_POWER_SWITCH: grow_light_power_switch,
            CONF_EXHAUST_FAN: exhaust_fan,
            CONF_EXHAUST_MODE_SELECT: exhaust_mode_select,
            CONF_EXHAUST_POWER_SWITCH: exhaust_power_switch,
            CONF_EXHAUST_POWER_SENSOR: exhaust_power_sensor,
            CONF_HUMIDIFIER: humidifier,
            CONF_DEHUMIDIFIER: dehumidifier,
            CONF_HEATER: heater,
            CONF_COOLER: cooler,
        },
        circulation_fans=circulation_fans,
    )

    data: dict[str, Any] = {
        CONF_NAME: name,
        CONF_TEMP_SENSORS: _require_entity_sequence("temp_sensors", temp_sensors),
        CONF_HUMIDITY_SENSORS: _require_entity_sequence("humidity_sensors", humidity_sensors),
        CONF_GENETICS_TYPE: genetics_type,
        CONF_INITIAL_PHASE: initial_phase,
        CONF_PHASE_DAY: phase_day,
        CONF_LIGHTS_ON_TIME: lights_on_time,
        CONF_CARBON_FILTER_INSTALLED: carbon_filter_installed,
        CONF_OPERATING_MODE: operating_mode,
        CONF_DEVICE_BINDINGS: bindings,
    }
    if extra_data:
        data.update(extra_data)

    kwargs: dict[str, Any] = {
        "domain": DOMAIN,
        "version": version,
        "minor_version": minor_version,
        "title": title if title is not None else name,
        "data": data,
        "options": dict(options) if options is not None else {},
    }
    if entry_id is not None:
        kwargs["entry_id"] = entry_id
    if unique_id is not None:
        kwargs["unique_id"] = unique_id
    if subentries_data is not None:
        kwargs["subentries_data"] = subentries_data
    return MockConfigEntry(**kwargs)


def register_recording_services(
    hass: HomeAssistant,
    domains_and_services: Mapping[str, Sequence[str]],
) -> list[ServiceCall]:
    """Register recording stub services for the given domains and return captured calls."""
    calls: list[ServiceCall] = []

    async def _handler(call: ServiceCall) -> None:
        calls.append(call)

    for domain, services in domains_and_services.items():
        for srv in services:
            hass.services.async_register(domain, srv, _handler)
    return calls


def full_actuators(now: datetime) -> tuple[ActuatorStateSnapshot, ...]:
    """Return a full set of nominal tent actuator snapshots for engine tests."""
    changed = now - timedelta(minutes=10)
    return (
        ActuatorStateSnapshot(
            "light.led", ActuatorRole.GROW_LIGHT, True, 100.0, 280.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=changed
        ),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0, last_changed_at=changed
        ),
    )


async def create_tent(
    hass: HomeAssistant,
    name: str,
    *,
    with_uis: bool = False,
) -> ConfigEntry[Any]:
    """Create a fully configured growbox config entry via the real config + options flows."""
    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set("sensor.power_w", "250.0")
    hass.states.async_set("humidifier.hum", "off")
    if with_uis:
        hass.states.async_set("number.uis_speed", "4", {"min": 0, "max": 10})
        hass.states.async_set("select.uis_mode", "VPD")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert s1.get("type") == FlowResultType.FORM, s1
    fid = str(s1.get("flow_id"))
    s2 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 14,
        },
    )
    assert s2.get("type") == FlowResultType.FORM and not s2.get("errors"), s2
    act_input: dict[str, Any] = {
        CONF_GROW_LIGHT: "light.led",
        CONF_LIGHTS_ON_TIME: "06:00:00",
        CONF_CARBON_FILTER_INSTALLED: True,
        CONF_CIRCULATION_FANS: [],
    }
    if with_uis:
        act_input[CONF_EXHAUST_FAN] = "number.uis_speed"
        act_input[SECTION_ADVANCED_EXHAUST] = {CONF_EXHAUST_MODE_SELECT: "select.uis_mode"}
    s3 = await hass.config_entries.flow.async_configure(fid, act_input)
    assert s3.get("type") == FlowResultType.FORM and not s3.get("errors"), s3

    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HUMIDIFIER: "humidifier.hum",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    assert done.get("type") == FlowResultType.CREATE_ENTRY, done
    entry = done.get("result")
    assert entry is not None

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    assert opt_menu.get("type") == FlowResultType.MENU, opt_menu
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu.get("flow_id")),
        {"next_step_id": "auxiliary_sensors"},
    )
    assert opt_aux.get("type") == FlowResultType.FORM, opt_aux
    opt_done = await hass.config_entries.options.async_configure(
        str(opt_aux.get("flow_id")),
        {
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.secret_home",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.power_w",
            },
        },
    )
    assert opt_done.get("type") == FlowResultType.CREATE_ENTRY, opt_done
    await hass.async_block_till_done()
    return entry


def require_state(hass: HomeAssistant, entity_id: str) -> State:
    """Fetch an entity state and fail the test immediately if it is missing."""
    state = hass.states.get(entity_id)
    assert state is not None, f"Missing state for {entity_id}"
    return state


async def async_noop_service(_call: ServiceCall) -> None:
    """Async no-op HA service handler avoiding executor thread dispatch in tests."""
    return None


async def async_noop_listener(*_args: Any) -> None:
    """Async no-op config-entry update listener stub for flow/reconfigure tests."""
    return None


def track_service_calls(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Record every service call via EVENT_CALL_SERVICE without shadowing entity platforms."""
    recorded: list[dict[str, Any]] = []

    @callback
    def _on_call(event: Event[dict[str, Any]]) -> None:
        recorded.append(dict(event.data))

    hass.bus.async_listen(EVENT_CALL_SERVICE, _on_call)

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage", "set_preset_mode")),
        ("humidifier", ("turn_on", "turn_off", "set_humidity", "set_mode")),
        ("cover", ("open_cover", "close_cover", "set_cover_position")),
    ):
        for s in srvs:
            if not hass.services.has_service(dom, s):
                hass.services.async_register(dom, s, async_noop_service)
    return recorded


def make_tick(
    now_utc: datetime = _DEFAULT_TICK_NOW,
    *,
    local_time: time | None = None,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    targets: EffectivePhaseTargets | None = None,
    phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    growbox: ZoneEnvironment | None = None,
    temp_c: float | None = 24.5,
    rh_pct: float | None = 50.0,
    ppfd_umol: float | None = None,
    co2_ppm: float | None = None,
    contact_open: bool = False,
    leak_detected: bool = False,
    lung_room: ZoneEnvironment | None = None,
    lung_temp_c: float | None = None,
    lung_rh_pct: float | None = None,
    outdoor: ZoneEnvironment | None = None,
    outdoor_temp_c: float | None = None,
    outdoor_rh_pct: float | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    counters: PersistentCounters | None = None,
    config: ControllerConfig | None = None,
    curing_containers: tuple[CuringContainerSnapshot, ...] = (),
    maintenance_pause_until: datetime | None = None,
    inspection_light_until: datetime | None = None,
    local_dt: datetime | None = None,
) -> TickSnapshot:
    """Build a deterministic ``TickSnapshot`` with ergonomic defaults for engine tests."""
    resolved_growbox = (
        growbox
        if growbox is not None
        else ZoneEnvironment(
            ZoneKind.GROWBOX,
            temp_c,
            rh_pct,
            ppfd_umol=ppfd_umol,
            co2_ppm=co2_ppm,
            contact_open=contact_open,
            leak_detected=leak_detected,
        )
    )
    resolved_lung = (
        lung_room
        if lung_room is not None
        else (
            ZoneEnvironment(ZoneKind.LUNG_ROOM, lung_temp_c, lung_rh_pct)
            if (lung_temp_c is not None or lung_rh_pct is not None)
            else None
        )
    )
    resolved_outdoor = (
        outdoor
        if outdoor is not None
        else (
            ZoneEnvironment(ZoneKind.OUTDOOR, outdoor_temp_c, outdoor_rh_pct)
            if (outdoor_temp_c is not None or outdoor_rh_pct is not None)
            else None
        )
    )
    if local_time is not None:
        resolved_local_time = local_time
    elif local_dt is not None:
        resolved_local_time = local_dt.time().replace(tzinfo=None)
    else:
        resolved_local_time = now_utc.time().replace(tzinfo=None)

    return TickSnapshot(
        now_utc=now_utc,
        local_time=resolved_local_time,
        operating_mode=operating_mode,
        targets=targets if targets is not None else resolve_effective_targets(phase),
        growbox=resolved_growbox,
        lung_room=resolved_lung,
        outdoor=resolved_outdoor,
        actuators=actuators,
        counters=counters if counters is not None else PersistentCounters(),
        config=config if config is not None else ControllerConfig(),
        curing_containers=curing_containers,
        maintenance_pause_until=maintenance_pause_until,
        inspection_light_until=inspection_light_until,
        local_dt=local_dt,
    )


class FakeWsConnection:
    """In-memory stand-in for ``websocket_api.ActiveConnection`` (no TCP socket required)."""

    def __init__(self, *, is_admin: bool | None = True, user_id: str = "u1") -> None:
        self.user: SimpleNamespace | None = (
            None if is_admin is None else SimpleNamespace(id=user_id, is_admin=is_admin)
        )
        self.events: list[str] = []
        self.messages: list[dict[str, Any]] = []
        self.results: list[tuple[int, Any]] = []
        self.errors: list[tuple[int, str, str]] = []
        self.subscriptions: dict[int, Callable[[], None]] = {}
        self.message_event = asyncio.Event()
        self.last: dict[str, Any] = {}

    def send_message(self, msg: dict[str, Any]) -> None:
        self.events.append(f"message:{msg.get('id')}")
        self.messages.append(msg)
        self.message_event.set()

    def send_result(self, msg_id: int, result: Any = None) -> None:
        self.events.append(f"result:{msg_id}")
        self.results.append((msg_id, result))
        self.last = {"id": msg_id, "success": True, "result": result}

    def send_error(self, msg_id: int, code: str, message: str) -> None:
        self.events.append(f"error:{msg_id}:{code}")
        self.errors.append((msg_id, code, message))
        self.last = {
            "id": msg_id,
            "success": False,
            "error": {"code": code, "message": message},
        }

    async def wait_for_messages(self, count: int) -> None:
        """Await until at least ``count`` event messages have been delivered."""
        async with asyncio.timeout(2.0):
            while len(self.messages) < count:
                self.message_event.clear()
                await self.message_event.wait()


def as_ws_conn(conn: FakeWsConnection) -> websocket_api.ActiveConnection:
    """Cast a ``FakeWsConnection`` test double to ``ActiveConnection`` for strict typing."""
    return cast(websocket_api.ActiveConnection, conn)


def make_jpeg_bytes(
    *,
    size: tuple[int, int] = (64, 48),
    color: tuple[int, ...] | int = (40, 140, 60),
    quality: int = 85,
    mode: str = "RGB",
    fmt: str = "JPEG",
) -> bytes:
    """Encode a synthetic in-memory image (JPEG by default) for camera/journal tests."""
    buf = io.BytesIO()
    save_kwargs: dict[str, Any] = {"format": fmt}
    if fmt.upper() == "JPEG":
        save_kwargs["quality"] = quality
    Image.new(mode, size, color).save(buf, **save_kwargs)
    return buf.getvalue()


def status_entity_id(hass: HomeAssistant, entry_id: str) -> str:
    """Resolve the growbox controller-status sensor entity ID from the entity registry."""
    eid = er.async_get(hass).async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry_id, "status")
    )
    assert eid is not None, f"Missing status sensor for entry {entry_id}"
    return eid


async def setup_tent(
    hass: HomeAssistant,
    *,
    name: str = "Test Growbox",
    entry_id: str | None = None,
    unique_id: str | None = None,
    temp_sensor: str = "sensor.t1",
    humidity_sensor: str = "sensor.h1",
    temp_state: str = "24.0",
    humidity_state: str = "55.0",
    grow_light: str | None = None,
    grow_light_state: str = "on",
    grow_light_attrs: Mapping[str, Any] | None = None,
    exhaust_fan: str | None = None,
    exhaust_fan_state: str = "on",
    exhaust_fan_attrs: Mapping[str, Any] | None = None,
    heater: str | None = None,
    cooler: str | None = None,
    extra_states: Mapping[str, tuple[str, Mapping[str, Any] | None]] | None = None,
    genetics_type: str = "photoperiod",
    initial_phase: str = "early_veg",
    phase_day: int = 1,
    lights_on_time: str = "06:00:00",
    carbon_filter_installed: bool = True,
    operating_mode: str = "autopilot",
    options: Mapping[str, Any] | None = None,
    subentries_data: Sequence[Mapping[str, Any]] | None = None,
) -> MockConfigEntry:
    """Seed sensor/actuator states, add a growbox entry, and set it up cleanly."""
    hass.states.async_set(temp_sensor, temp_state)
    hass.states.async_set(humidity_sensor, humidity_state)
    if grow_light is not None:
        hass.states.async_set(grow_light, grow_light_state, grow_light_attrs)
    if exhaust_fan is not None:
        hass.states.async_set(exhaust_fan, exhaust_fan_state, exhaust_fan_attrs)
    if extra_states is not None:
        for eid, (state_val, attrs) in extra_states.items():
            hass.states.async_set(eid, state_val, attrs)
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=unique_id,
        name=name,
        temp_sensors=(temp_sensor,),
        humidity_sensors=(humidity_sensor,),
        genetics_type=genetics_type,
        initial_phase=initial_phase,
        phase_day=phase_day,
        grow_light=grow_light,
        lights_on_time=lights_on_time,
        exhaust_fan=exhaust_fan,
        heater=heater,
        cooler=cooler,
        carbon_filter_installed=carbon_filter_installed,
        operating_mode=operating_mode,
        options=options,
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def setup_journal_tent(
    hass: HomeAssistant,
    *,
    name: str = "Journal Tent",
    phase: str = GrowthPhase.EARLY_VEG.value,
    genetics: str = GeneticsType.PHOTOPERIOD.value,
    lights_on_time: str = "06:00:00",
    with_camera: bool = True,
    with_light: bool = False,
    snapshots_per_day: int | None = 4,
    rh_pct: str = "58.0",
) -> MockConfigEntry:
    """Set up a growbox entry configured for journal, snapshot, and export tests."""
    hass.states.async_set("sensor.journal_temp", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.journal_rh", rh_pct, {"unit_of_measurement": "%"})
    if with_light:
        hass.states.async_set("light.journal_lamp", "on", {"brightness": 200})
    if with_camera:
        hass.states.async_set("camera.journal_cam", "idle")
    opts: dict[str, Any] = {}
    if with_camera:
        opts[CONF_TENT_CAMERAS] = [{"entity_id": "camera.journal_cam"}]
        if snapshots_per_day is not None:
            opts[CONF_CAMERA_SNAPSHOTS_PER_DAY] = snapshots_per_day
    entry = make_growbox_entry(
        name=name,
        temp_sensors=("sensor.journal_temp",),
        humidity_sensors=("sensor.journal_rh",),
        genetics_type=genetics,
        initial_phase=phase,
        phase_day=1,
        grow_light="light.journal_lamp" if with_light else None,
        lights_on_time=lights_on_time,
        operating_mode=OperatingMode.AUTOPILOT.value,
        options=opts,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is config_entries.ConfigEntryState.LOADED
    return entry


class CaptureStreamRequest:
    """Minimal aiohttp-like Request stub capturing ``StreamResponse`` chunks."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        query: Mapping[str, str] | None = None,
    ) -> None:
        self.app: dict[Any, Any] = {KEY_HASS: hass}
        self.headers: dict[str, str] = {}
        self.query: dict[str, str] = dict(query) if query is not None else {}


async def invoke_zip_view(
    hass: HomeAssistant,
    entry_id: str,
    run_selection: str,
    *,
    query: Mapping[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    """Invoke ``KrautControlExportZipView`` in memory and return ``(status, headers, body)``."""
    view = KrautControlExportZipView()
    req = CaptureStreamRequest(hass, query=query)
    chunks: list[bytes] = []

    async def _fake_prepare(self: web.StreamResponse, request: Any) -> Any:
        del request
        return None

    async def _fake_write(self: web.StreamResponse, data: bytes | bytearray | memoryview) -> None:
        chunks.append(bytes(data))

    async def _fake_eof(self: web.StreamResponse) -> None:
        return None

    with (
        patch.object(web.StreamResponse, "prepare", _fake_prepare),
        patch.object(web.StreamResponse, "write", _fake_write),
        patch.object(web.StreamResponse, "write_eof", _fake_eof),
    ):
        resp = await view.get(req, entry_id, run_selection)  # type: ignore[arg-type]

    if isinstance(resp, web.Response):
        body = resp.body if isinstance(resp.body, (bytes, bytearray, memoryview)) else b""
        return resp.status, dict(resp.headers), bytes(body)
    return resp.status, dict(resp.headers), b"".join(chunks)


def patch_camera_fetch(
    data: bytes | None = None,
    *,
    side_effect: Any = None,
    new: Any = None,
) -> AbstractContextManager[Any]:
    """Patch ``runs.snapshots.async_fetch_camera_bytes`` with an ``AsyncMock`` or custom callable."""
    if new is not None and (data is not None or side_effect is not None):
        msg = "Cannot combine 'new' with 'data' or 'side_effect' in patch_camera_fetch"
        raise ValueError(msg)
    if data is not None and side_effect is not None:
        msg = "Cannot combine 'data' with 'side_effect' in patch_camera_fetch"
        raise ValueError(msg)
    target = "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes"
    if new is not None:
        return patch(target, new=new)
    if side_effect is not None:
        return patch(target, new=AsyncMock(side_effect=side_effect))
    return patch(target, new=AsyncMock(return_value=data))


def _expire_monotonic_window(obj: Any) -> None:
    """Backdate an object's ``_started_monotonic`` past its configured grace/settle window."""
    clock = getattr(obj, "_monotonic", None)
    if callable(clock):
        window = max(
            float(getattr(obj, "_grace_seconds", 0.0) or 0.0),
            float(getattr(obj, "_settle_seconds", 0.0) or 0.0),
            10_000.0,
        )
        obj._started_monotonic = float(clock()) - window - 1.0
    else:
        obj._started_monotonic = -10_000.0


def expire_startup_grace(
    *targets: Any,
    include_override_settle: bool = False,
    clear_pending_echoes: bool = False,
) -> None:
    """Expire startup grace (and optionally override-settle) windows for deterministic tests."""
    assert targets, "expire_startup_grace requires at least one target"
    for target in targets:
        matched = False
        grace = getattr(target, "startup_grace", None)
        if grace is not None and hasattr(grace, "_started_monotonic"):
            _expire_monotonic_window(grace)
            matched = True
        if include_override_settle:
            tracker = getattr(target, "override_tracker", None)
            if tracker is not None and hasattr(tracker, "_started_monotonic"):
                _expire_monotonic_window(tracker)
                if clear_pending_echoes:
                    tracker._pending_echo_by_entity.clear()
                matched = True
        if hasattr(target, "_started_monotonic"):
            _expire_monotonic_window(target)
            if clear_pending_echoes and hasattr(target, "_pending_echo_by_entity"):
                target._pending_echo_by_entity.clear()
            matched = True
        assert matched, (
            f"expire_startup_grace target {target!r} exposes no startup_grace, "
            "override_tracker, or _started_monotonic window"
        )


def get_shared_room(target: Any, room_key: str | None = None) -> _SharedRoomRuntime:
    """Return the active ``_SharedRoomRuntime`` for a coordinator or domain arbiter."""
    arbiter = getattr(target, "domain_arbiter", target)
    key = room_key if room_key is not None else getattr(target, "room_key", None)
    assert key is not None, "Expected a non-None room_key"
    return cast(_SharedRoomRuntime, arbiter._rooms[key])


def has_shared_room(target: Any, room_key: str) -> bool:
    """Return True if ``room_key`` is currently registered on the shared Lung-Room arbiter."""
    arbiter = getattr(target, "domain_arbiter", target)
    return room_key in arbiter._rooms


FORBIDDEN_SECRET_PATTERNS: Final[tuple[tuple[str, re.Pattern[str]], ...]] = (
    ("stream_url", re.compile(r"\b(?:rtsp|rtsps|rtmp|rtmps)://[^\s'\"<>]+", re.IGNORECASE)),
    (
        "embedded_url_credentials",
        re.compile(r"\b[a-z][a-z0-9+.-]*://[^\s/@'\"<>]+:[^\s@'\"<>]*@[^\s'\"<>]+", re.IGNORECASE),
    ),
    (
        "bearer_auth_token",
        re.compile(r"\bBearer[ \t]+[A-Za-z0-9._~+/=-]{16,}", re.IGNORECASE),
    ),
    (
        "basic_auth_token",
        # Require Base64 character mix (uppercase/digit/+/=) so prose like "Basic monitoring" passes.
        re.compile(
            r"\bBasic[ \t]+(?=[A-Za-z0-9+/=]{12,}\b)(?=.*[A-Z0-9+/=])[A-Za-z0-9+/]+={0,2}\b"
        ),
    ),
    ("api_key_prefix", re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b")),
    ("github_pat", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
    (
        "jwt_token",
        re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
    ),
)


@dataclass(slots=True)
class ContractCoverage:
    """Tracks validated TypedDicts, non-None fields, and matched Literal alias values."""

    typeddicts: set[type[Any]] = field(default_factory=set)
    non_none_fields: dict[type[Any], set[str]] = field(default_factory=dict)
    literal_values: dict[typing.TypeAliasType, set[object]] = field(default_factory=dict)

    def merge(self, other: ContractCoverage) -> None:
        """Merge another ``ContractCoverage`` snapshot into this accumulator."""
        self.typeddicts.update(other.typeddicts)
        for schema_cls, fields in other.non_none_fields.items():
            self.non_none_fields.setdefault(schema_cls, set()).update(fields)
        for alias, values in other.literal_values.items():
            self.literal_values.setdefault(alias, set()).update(values)


def assert_json_wire_safe(payload: object, *, label: str) -> str:
    """Verify ``payload`` serializes cleanly as strict RFC-8259 JSON without NaN/Infinity."""
    try:
        return json.dumps(payload, allow_nan=False)
    except (TypeError, ValueError) as err:
        raise AssertionError(f"{label}: payload is not strict JSON wire-safe: {err}") from err


def _inspect_annotation(
    annotation: Any,
) -> tuple[Any, tuple[typing.TypeAliasType, ...], Literal["required", "optional"] | None]:
    """Unwrap wrappers/aliases, returning ``(inner_type, aliases, required_override)``."""
    tp = annotation
    aliases: list[typing.TypeAliasType] = []
    override: Literal["required", "optional"] | None = None
    while True:
        if isinstance(tp, typing.TypeAliasType):
            aliases.append(tp)
            tp = tp.__value__
            continue
        origin = typing.get_origin(tp)
        if origin is NotRequired:
            override = "optional"
            tp = typing.get_args(tp)[0]
            continue
        if origin is Required:
            override = "required"
            tp = typing.get_args(tp)[0]
            continue
        if origin in (ReadOnly, typing.Annotated):
            tp = typing.get_args(tp)[0]
            continue
        return tp, tuple(aliases), override


def _validate_union(
    value: Any,
    args: tuple[Any, ...],
    tp: Any,
    *,
    label: str,
    coverage: ContractCoverage,
) -> None:
    """Validate ``value`` against any branch of a Union, merging coverage only on match."""
    errors: list[str] = []
    ordered = sorted(args, key=lambda a: (a is types.NoneType) if value is not None else False)
    for branch in ordered:
        branch_coverage = ContractCoverage()
        try:
            _validate_value(value, branch, label=label, coverage=branch_coverage)
        except AssertionError as err:
            errors.append(str(err))
        else:
            coverage.merge(branch_coverage)
            return
    raise AssertionError(f"{label}: value {value!r} matched no branch of {tp!r}: {errors}")


def _validate_tuple(
    value: Any,
    args: tuple[Any, ...],
    *,
    label: str,
    coverage: ContractCoverage,
) -> None:
    """Validate fixed-length or variadic tuple annotations (accepting JSON list serialization)."""
    assert isinstance(value, (tuple, list)), (
        f"{label}: expected tuple/list, got {type(value).__name__}"
    )
    if len(args) == 2 and args[1] is Ellipsis:
        for idx, item in enumerate(value):
            _validate_value(item, args[0], label=f"{label}[{idx}]", coverage=coverage)
        return
    assert len(value) == len(args), (
        f"{label}: expected tuple of length {len(args)}, got {len(value)}"
    )
    for idx, (item, item_tp) in enumerate(zip(value, args, strict=True)):
        _validate_value(item, item_tp, label=f"{label}[{idx}]", coverage=coverage)


def _validate_primitive(value: Any, tp: Any, *, label: str) -> None:
    """Validate scalar primitive types with strict bool vs int/float separation."""
    if tp is bool:
        assert isinstance(value, bool), (
            f"{label}: expected bool, got {value!r} ({type(value).__name__})"
        )
        return
    if tp is int:
        assert isinstance(value, int) and not isinstance(value, bool), (
            f"{label}: expected int (not bool), got {value!r} ({type(value).__name__})"
        )
        return
    if tp is float:
        assert (
            isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        ), f"{label}: expected float|int (finite, not bool), got {value!r} ({type(value).__name__})"
        return
    if tp is str:
        assert isinstance(value, str), (
            f"{label}: expected str, got {value!r} ({type(value).__name__})"
        )
        return
    assert isinstance(value, tp), (
        f"{label}: expected {tp!r}, got {value!r} ({type(value).__name__})"
    )


def _validate_value(
    value: Any,
    annotation: Any,
    *,
    label: str,
    coverage: ContractCoverage,
) -> None:
    """Recursively validate ``value`` against a runtime Python type annotation."""
    tp, aliases, _ = _inspect_annotation(annotation)

    if tp is Any or tp is object:
        return
    if tp is None or tp is types.NoneType:
        assert value is None, f"{label}: expected None, got {value!r} ({type(value).__name__})"
        return
    if typing.is_typeddict(tp):
        _validate_typeddict(value, tp, label=label, coverage=coverage)
        return

    origin = typing.get_origin(tp)
    args = typing.get_args(tp)

    if origin is Literal:
        assert any(type(value) is type(lit) and value == lit for lit in args), (
            f"{label}: value {value!r} not in Literal{args!r}"
        )
        for alias in aliases:
            coverage.literal_values.setdefault(alias, set()).add(value)
        return
    if origin in (typing.Union, types.UnionType):
        _validate_union(value, args, tp, label=label, coverage=coverage)
        return
    if origin is list:
        assert isinstance(value, list), f"{label}: expected list, got {type(value).__name__}"
        item_tp = args[0] if args else Any
        for idx, item in enumerate(value):
            _validate_value(item, item_tp, label=f"{label}[{idx}]", coverage=coverage)
        return
    if origin is Sequence:
        assert isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray)), (
            f"{label}: expected Sequence, got {type(value).__name__}"
        )
        item_tp = args[0] if args else Any
        for idx, item in enumerate(value):
            _validate_value(item, item_tp, label=f"{label}[{idx}]", coverage=coverage)
        return
    if origin is tuple:
        _validate_tuple(value, args, label=label, coverage=coverage)
        return
    if origin in (dict, Mapping):
        if origin is dict:
            assert isinstance(value, dict), f"{label}: expected dict, got {type(value).__name__}"
        else:
            assert isinstance(value, Mapping), (
                f"{label}: expected Mapping, got {type(value).__name__}"
            )
        key_tp = args[0] if len(args) >= 1 else Any
        val_tp = args[1] if len(args) >= 2 else Any
        for k, v in value.items():
            _validate_value(k, key_tp, label=f"{label}.key({k!r})", coverage=coverage)
            _validate_value(v, val_tp, label=f"{label}[{k!r}]", coverage=coverage)
        return
    _validate_primitive(value, tp, label=label)


def _validate_typeddict(
    payload: Mapping[str, Any],
    schema: type[Any],
    *,
    label: str,
    coverage: ContractCoverage,
) -> None:
    """Recursively validate ``payload`` against ``schema`` and update ``coverage``."""
    resolved_schema, _, _ = _inspect_annotation(schema)
    assert typing.is_typeddict(resolved_schema), (
        f"{label}: expected TypedDict schema, got {schema!r}"
    )
    assert isinstance(payload, dict), (
        f"{label}: expected dict for {resolved_schema.__name__}, got {type(payload).__name__}"
    )
    hints = typing.get_type_hints(resolved_schema, include_extras=True)
    base_optional = set(getattr(resolved_schema, "__optional_keys__", ()))
    required: set[str] = set()
    optional: set[str] = set()
    for key, hint in hints.items():
        _, _, override = _inspect_annotation(hint)
        if override == "optional":
            optional.add(key)
        elif override == "required":
            required.add(key)
        elif key in base_optional:
            optional.add(key)
        else:
            required.add(key)
    allowed = required | optional
    keys = set(payload.keys())
    missing = required - keys
    extra = keys - allowed
    assert not missing, f"{label}: missing required keys {sorted(missing)}"
    assert not extra, f"{label}: undeclared extra keys {sorted(extra)}"

    coverage.typeddicts.add(resolved_schema)
    non_none = coverage.non_none_fields.setdefault(resolved_schema, set())
    for key, val in payload.items():
        _validate_value(val, hints[key], label=f"{label}.{key}", coverage=coverage)
        if val is not None:
            non_none.add(key)


def assert_matches_typeddict(
    payload: Mapping[str, Any],
    schema: type[Any],
    *,
    label: str,
    visited: set[type[Any]] | None = None,
    coverage: ContractCoverage | None = None,
    forbid_secrets: Iterable[str] = (),
) -> str:
    """Assert ``payload`` conforms to ``schema``, strict JSON wire-safety, and secret redaction."""
    local_coverage = coverage if coverage is not None else ContractCoverage()
    _validate_typeddict(payload, schema, label=label, coverage=local_coverage)
    if visited is not None:
        visited.update(local_coverage.typeddicts)
    wire_json = assert_json_wire_safe(payload, label=label)
    for secret in forbid_secrets:
        assert secret not in wire_json, f"{label}: leaked secret {secret!r} in WS payload"
    for secret_kind, pattern in FORBIDDEN_SECRET_PATTERNS:
        match = pattern.search(wire_json)
        assert match is None, (
            f"{label}: leaked {secret_kind} secret pattern in WS payload: {match.group(0)!r}"
        )
    return wire_json


async def create_growbox_entry(
    hass: HomeAssistant,
    name: str = "Flower Tent",
) -> ConfigEntry[object]:
    """Create a minimal growbox config entry via the 3-step config flow."""
    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert s1.get("type") == FlowResultType.FORM, s1
    fid = str(s1.get("flow_id"))
    s2 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
        },
    )
    assert s2.get("type") == FlowResultType.FORM and not s2.get("errors"), s2
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.led",
            CONF_LIGHTS_ON_TIME: "20:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.clip"],
        },
    )
    assert s3.get("type") == FlowResultType.FORM and not s3.get("errors"), s3
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done.get("type") == FlowResultType.CREATE_ENTRY, done
    entry = done.get("result")
    assert entry is not None
    return entry
