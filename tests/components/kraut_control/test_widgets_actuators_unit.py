"""Dedicated unit tests for ``frontend/widgets/actuators.py``."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import patch

from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HardwareAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    ModeGuardedAdapter,
    NumberActuatorAdapter,
    RoomVentilationAdapter,
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
)
from custom_components.kraut_control.const import (
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_NAME,
    CONF_ZONE_NAME,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    LimitInfo,
    OperatingMode,
    PriorityTier,
    SensorPlacement,
    SensorSample,
)
from custom_components.kraut_control.engine.models import LimitedActuatorSummary
from custom_components.kraut_control.frontend.schemas import (
    ActuatorCapacityState,
    ActuatorOverviewPayload,
)
from custom_components.kraut_control.frontend.widgets import actuators as act
from custom_components.kraut_control.frontend.widgets import actuators_sensors as act_sensors
from custom_components.kraut_control.frontend.widgets.common import WidgetContext, WidgetNavPaths
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import assert_matches_typeddict

_NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


class _FakeStates:
    """Minimal in-memory HA state store for pure unit tests."""

    def __init__(self, initial: dict[str, State] | None = None) -> None:
        self._states: dict[str, State] = dict(initial or {})

    def set(
        self,
        entity_id: str,
        state: str,
        attributes: dict[str, object] | None = None,
    ) -> State:
        obj = State(
            entity_id,
            state,
            attributes or {},
            last_changed=_NOW_UTC,
            last_updated=_NOW_UTC,
            last_reported=_NOW_UTC,
        )
        self._states[obj.entity_id] = obj
        return obj

    def get(self, entity_id: str) -> State | None:
        return self._states.get(entity_id)


class _FakeHass:
    """Hashable minimal HA stub supporting ``states``, ``config``, and entity registry lookup."""

    def __init__(self, states: _FakeStates) -> None:
        self.states = states
        self.config = SimpleNamespace(
            language="en",
            units=SimpleNamespace(temperature_unit="°C"),
        )
        self.data: dict[object, object] = {
            er.DATA_REGISTRY: SimpleNamespace(async_get=lambda _eid: None),
        }


def _make_hass(states: _FakeStates | None = None) -> tuple[HomeAssistant, _FakeStates]:
    store = states if states is not None else _FakeStates()
    return cast(HomeAssistant, _FakeHass(store)), store


class _StubAdapter:
    """Configurable adapter stub for deterministic unit testing."""

    def __init__(
        self,
        *,
        actuator_id: str,
        role: ActuatorRole,
        watched_entity_ids: tuple[object, ...] = (),
        snapshot: ActuatorStateSnapshot | None = None,
        capability: str = "variable",
        mode_conflict: bool = False,
        converged: bool = True,
        display_name: str | None = None,
        power_sensor_entity_id: str | None = None,
    ) -> None:
        self.actuator_id = actuator_id
        self.role = role
        self.watched_entity_ids = watched_entity_ids
        self._snapshot = snapshot or ActuatorStateSnapshot(
            actuator_id=actuator_id,
            role=role,
            is_on=False,
            level_pct=0.0,
        )
        self._capability = capability
        self._mode_conflict = mode_conflict
        self._converged = converged
        self.display_name = display_name
        self.power_sensor_entity_id = power_sensor_entity_id

    def read_snapshot(self, *, now_utc: datetime) -> ActuatorStateSnapshot:
        assert now_utc.tzinfo is UTC
        return self._snapshot

    def has_controller_mode_conflict(self) -> bool:
        return self._mode_conflict

    def ui_capability_kind(self) -> str:
        return self._capability

    def is_converged_with(self, cmd: ActuatorCommand) -> bool:
        del cmd
        return self._converged


def _make_ctx(
    hass: HomeAssistant,
    *,
    language: str = "en",
    entry_id: str = "entry_1",
    growbox: str = "Unit Tent",
    entry_data: dict[str, object] | None = None,
    entry_options: dict[str, object] | None = None,
    coordinator_data: SimpleNamespace | None = None,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    adapters: dict[str, Any] | None = None,
    room_adapters: dict[str, Any] | None = None,
    irrigation_subentries: tuple[SimpleNamespace, ...] = (),
    lung_sub: SimpleNamespace | None = None,
    entity_map: dict[str, str] | None = None,
    entity_lookup: dict[tuple[str, str | None], str | None] | None = None,
) -> WidgetContext:
    entry = SimpleNamespace(
        entry_id=entry_id,
        title=growbox,
        data=dict(entry_data or {}),
        options=dict(entry_options or {}),
    )
    coord = SimpleNamespace(
        entry=entry,
        data=coordinator_data,
        stored_state=SimpleNamespace(operating_mode=operating_mode),
        adapters=dict(adapters or {}),
        room_adapters=dict(room_adapters or {}),
        irrigation_zone_subentries=irrigation_subentries,
        lung_room_subentry=lung_sub,
    )
    lookup = dict(entity_lookup or {})
    nav = WidgetNavPaths(
        sidebar_enabled=True,
        view_path="/kraut-control/unit_tent",
        journal_path="/kraut-control/unit_tent-journal",
        devices_path="/kraut-control/unit_tent-devices",
        field_guide_path="/kraut-control/field-guide",
        settings_path="/kraut-control/settings",
        lung_rooms_path="/kraut-control/lung-rooms" if lung_sub is not None else None,
    )

    class _StubContext(WidgetContext):
        def entity_id(self, key: str, *, subentry_id: str | None = None) -> str | None:
            return lookup.get((key, subentry_id))

        def nav_paths(self) -> WidgetNavPaths:
            return nav

    return _StubContext(
        hass=hass,
        language=language,
        entry=cast(Any, entry),
        coordinator=cast(Any, coord),
        growbox=growbox,
        loaded_entries=[],
        entity_reg=cast(Any, SimpleNamespace()),
        entity_map=dict(entity_map or {}),
    )


def _assert_json_safe_payload(payload: ActuatorOverviewPayload, *, label: str) -> None:
    assert_matches_typeddict(payload, ActuatorOverviewPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert "-0.0" not in encoded


def test_numeric_sanitizers_handle_non_finite_negative_zero_and_overflow() -> None:
    """Numeric helpers clamp bounds, normalize ``-0.0``, and reject non-finite or bool inputs."""
    neg_zero = act._clamp_pct(-0.0)
    assert neg_zero == 0.0 and math.copysign(1.0, neg_zero) > 0.0
    assert act._clamp_pct(-12.5) == 0.0
    assert act._clamp_pct(142.3) == 100.0
    assert act._clamp_pct(42.5) == 42.5
    for invalid in (None, True, False, "50", float("nan"), float("inf"), float("-inf"), 10**400):
        assert act._clamp_pct(invalid) is None

    nz_power = act._round_non_negative_float(-0.0, 1)
    assert nz_power == 0.0 and math.copysign(1.0, nz_power) > 0.0
    assert act._round_non_negative_float(123.45, 1) == 123.5
    assert act._round_non_negative_float(-0.1, 1) is None
    for invalid in (None, True, float("nan"), float("inf"), 10**400):
        assert act._round_non_negative_float(invalid, 1) is None


def test_read_vent_channel_pct_handles_number_and_fan_edge_cases() -> None:
    """Vent channel reader delegates to ``live_state`` and guards overflow, inverted bounds, and ``-0.0``."""
    hass, store = _make_hass()
    assert act._read_vent_channel_pct(hass, "   ") == (False, None)
    assert act._read_vent_channel_pct(hass, "fan.missing") == (False, None)

    store.set("fan.unavail", STATE_UNAVAILABLE)
    store.set("fan.unknown", STATE_UNKNOWN)
    assert act._read_vent_channel_pct(hass, "fan.unavail") == (False, None)
    assert act._read_vent_channel_pct(hass, "fan.unknown") == (False, None)

    # Number channel: valid, zero/-0.0, inverted bounds, equal bounds, overflow span & ratio, bad state.
    store.set("number.vent_ok", "5", {"min": 0, "max": 10})
    assert act._read_vent_channel_pct(hass, "  NUMBER.Vent_Ok  ") == (True, 50.0)

    store.set("number.vent_zero", "-0.0", {"min": 0, "max": 10})
    is_on, pct = act._read_vent_channel_pct(hass, "number.vent_zero")
    assert is_on is False and pct == 0.0 and math.copysign(1.0, pct) > 0.0

    store.set("number.vent_inverted", "25", {"min": 100, "max": 0})
    assert act._read_vent_channel_pct(hass, "number.vent_inverted") == (True, 25.0)

    store.set("number.vent_zero_span", "5", {"min": 10, "max": 10})
    assert act._read_vent_channel_pct(hass, "number.vent_zero_span") == (False, None)

    store.set("number.vent_inf_span", "0", {"min": -1e308, "max": 1e308})
    assert act._read_vent_channel_pct(hass, "number.vent_inf_span") == (False, None)

    store.set("number.vent_inf_ratio", "1e308", {"min": -1e308, "max": 0.0})
    assert act._read_vent_channel_pct(hass, "number.vent_inf_ratio") == (False, None)

    store.set("number.vent_bad", "nan", {"min": 0, "max": 10})
    assert act._read_vent_channel_pct(hass, "number.vent_bad") == (False, None)

    # Fan channel: off ignores stale cached percentage; on clamps percentage and normalizes -0.0.
    store.set("fan.off_cached", STATE_OFF, {"percentage": 45})
    assert act._read_vent_channel_pct(hass, "fan.off_cached") == (False, 0.0)

    store.set("fan.on_clamped", STATE_ON, {"percentage": 165.0})
    assert act._read_vent_channel_pct(hass, "fan.on_clamped") == (True, 100.0)

    store.set("fan.on_neg_zero", STATE_ON, {"percentage": -0.0})
    fan_on, fan_pct = act._read_vent_channel_pct(hass, "fan.on_neg_zero")
    assert fan_on is True and fan_pct == 0.0 and math.copysign(1.0, fan_pct) > 0.0

    store.set("fan.on_nan", STATE_ON, {"percentage": float("nan")})
    assert act._read_vent_channel_pct(hass, "fan.on_nan") == (True, None)


def test_uis_speed_entity_id_resolves_underlying_number_even_when_role_prefixed() -> None:
    """UIS speed lookup resolves underlying ``number.*`` ID for direct and switched role-prefixed adapters."""
    hass, store = _make_hass()
    labels_en = t_section("en", "backend_widgets.actuators")

    direct_uis = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_port_1",
        actuator_id="exhaust_fan:number.uis_port_1",
        mode_select_entity_id="select.uis_port_1_mode",
    )
    assert act._uis_speed_entity_id(direct_uis) == "number.uis_port_1"

    switched_uis = SwitchedPowerAdapter(
        hass,
        actuator_id="grow_light:number.uis_port_2",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.uis_relay",
        control_adapter=AcInfinityUisAdapter(
            hass,
            role=ActuatorRole.GROW_LIGHT,
            speed_number_entity_id="number.uis_port_2",
            actuator_id="grow_light:number.uis_port_2",
            mode_select_entity_id="select.uis_port_2_mode",
        ),
    )
    assert act._uis_speed_entity_id(switched_uis) == "number.uis_port_2"

    switched_light = SwitchedPowerAdapter(
        hass,
        actuator_id="light.bar",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.bar_relay",
        control_adapter=LightActuatorAdapter(
            hass, entity_id="light.bar", actuator_id="light.bar", role=ActuatorRole.GROW_LIGHT
        ),
    )
    assert act._uis_speed_entity_id(switched_light) is None

    mode_fan = ModeGuardedAdapter(
        hass,
        actuator_id="fan.exh",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=FanActuatorAdapter(
            hass, entity_id="fan.exh", actuator_id="fan.exh", role=ActuatorRole.EXHAUST_FAN
        ),
        mode_select_entity_id="select.exh_mode",
    )
    assert act._uis_speed_entity_id(mode_fan) is None

    # _first_watched_entity_id skips blank entries and returns None when none are usable.
    blank_stub = cast(
        HardwareAdapter,
        _StubAdapter(
            actuator_id="fan.blank",
            role=ActuatorRole.EXHAUST_FAN,
            watched_entity_ids=("  ", None, ""),
        ),
    )
    assert act._first_watched_entity_id(blank_stub) is None

    # Live UIS step formatting works on role-prefixed direct UIS, negative step clamps to 0,
    # non-finite step falls back to pct / 10, and unavailable UIS entity falls back to %.
    store.set("number.uis_port_1", "6", {"min": 0, "max": 10})
    assert (
        act._format_actual_state(
            hass,
            direct_uis,
            is_on=True,
            level_pct=60.0,
            is_unavailable=False,
            labels=labels_en,
            capability="variable",
        )
        == "Level 6 (60%)"
    )

    store.set("number.uis_port_1", "-3", {"min": 0, "max": 10})
    assert (
        act._format_uis_step_label(hass, direct_uis, clamped_pct=20.0, labels=labels_en)
        == "Level 0 (20%)"
    )

    store.set("number.uis_port_1", "nan", {"min": 0, "max": 10})
    assert (
        act._format_uis_step_label(hass, direct_uis, clamped_pct=70.0, labels=labels_en)
        == "Level 7 (70%)"
    )

    store.set("number.uis_port_1", STATE_UNAVAILABLE)
    assert (
        act._format_actual_state(
            hass,
            direct_uis,
            is_on=True,
            level_pct=70.0,
            is_unavailable=False,
            labels=labels_en,
            capability="variable",
        )
        == "70%"
    )


def test_is_adapter_unavailable_normalizes_watched_entity_ids() -> None:
    """Blank watched entries are ignored and padded/mixed-case IDs resolve via ``entity_state``."""
    hass, store = _make_hass()
    store.set("fan.exh", STATE_ON)
    store.set("select.exh_mode", "On")

    padded_ok = cast(
        HardwareAdapter,
        _StubAdapter(
            actuator_id="fan.exh",
            role=ActuatorRole.EXHAUST_FAN,
            watched_entity_ids=("", "   ", None, "  FAN.EXH  ", " select.exh_mode "),
        ),
    )
    assert act._is_adapter_unavailable(hass, padded_ok) is False

    empty_watched = cast(
        HardwareAdapter,
        _StubAdapter(
            actuator_id="fan.none",
            role=ActuatorRole.EXHAUST_FAN,
            watched_entity_ids=(),
        ),
    )
    assert act._is_adapter_unavailable(hass, empty_watched) is False

    store.set("select.exh_mode", STATE_UNAVAILABLE)
    assert act._is_adapter_unavailable(hass, padded_ok) is True


def test_dual_and_dry_climate_role_resolution_and_unit_formatting() -> None:
    """Shared dual+dry climate adapters prioritize active command roles and never format RH% as °C."""
    hass, store = _make_hass()
    labels_en = t_section("en", "backend_widgets.actuators")
    labels_de = t_section("de", "backend_widgets.actuators")

    dual_dry = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.room_ac",
        entity_id="climate.room_ac",
        role=ActuatorRole.COOLER,
        dual_mode=True,
        supports_dry=True,
    )
    cool_dry = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.cool_dry",
        entity_id="climate.cool_dry",
        role=ActuatorRole.COOLER,
        dual_mode=False,
        supports_dry=True,
    )
    plain_heater = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv",
        entity_id="climate.trv",
        role=ActuatorRole.HEATER,
        dual_mode=False,
        supports_dry=False,
    )

    # _live_hvac_mode edge cases: missing watched ID, missing/unavailable state, blank state.
    no_watch_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.no_watch",
        entity_id="",
        role=ActuatorRole.COOLER,
        dual_mode=True,
    )
    assert act._live_hvac_mode(hass, no_watch_clim) is None
    assert act._live_hvac_mode(hass, dual_dry) is None
    store.set("climate.room_ac", "   ")
    assert act._live_hvac_mode(hass, dual_dry) is None

    # Active COOLER beats live "heat" during heat -> cool transition.
    store.set("climate.room_ac", "heat", {"temperature": 23.0})
    cool_cmd = ActuatorCommand(
        "climate.room_ac",
        ActuatorRole.COOLER,
        turn_on=True,
        level_pct=19.5,
        preset_mode="cool",
        reason_key="arbiter_room_cool",
    )
    role_cool, _, icon_cool = act._resolve_display_role(hass, dual_dry, cmd=cool_cmd, lang="en")
    assert role_cool == "cooler"
    assert icon_cool == "mdi:snowflake"

    # Active HEATER beats live "cool" during cool -> heat transition.
    store.set("climate.room_ac", "cool", {"temperature": 19.5})
    heat_cmd = ActuatorCommand(
        "climate.room_ac",
        ActuatorRole.HEATER,
        turn_on=True,
        level_pct=22.0,
        preset_mode="heat",
        reason_key="arbiter_room_heat",
    )
    role_heat, _, icon_heat = act._resolve_display_role(hass, dual_dry, cmd=heat_cmd, lang="en")
    assert role_heat == "heater"
    assert icon_heat == "mdi:radiator"

    # Active DEHUMIDIFIER command on shared dual+dry climate adapter shows dehumidifier role,
    # formats target as "On" (NEVER "55 °C"!), and surfaces RH target as target_hint.
    store.set("climate.room_ac", "heat", {"temperature": 23.0})
    dehum_cmd = ActuatorCommand(
        "climate.room_ac",
        ActuatorRole.DEHUMIDIFIER,
        turn_on=True,
        level_pct=55.0,
        reason_key="arbiter_room_dehumidify",
    )
    row_dehum = act._serialize_device_row(
        hass,
        dual_dry,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=dehum_cmd,
        operating_mode="autopilot",
        now_utc=_NOW_UTC,
        lang="en",
        labels=labels_en,
    )
    assert row_dehum["role"] == "dehumidifier"
    assert row_dehum["actual_label"] == "23 °C"
    assert row_dehum["target_label"] == "On"
    assert row_dehum["target_hint"] == "(Target 55% RH)"

    # When physically running in dry mode (with stale cached temperature attr), actual is "On" not "22 °C".
    store.set("climate.room_ac", "dry", {"temperature": 22.0})
    row_live_dry = act._serialize_device_row(
        hass,
        dual_dry,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=dehum_cmd,
        operating_mode="autopilot",
        now_utc=_NOW_UTC,
        lang="de",
        labels=labels_de,
    )
    assert row_live_dry["role"] == "dehumidifier"
    assert row_live_dry["actual_label"] == "An"
    assert row_live_dry["target_label"] == "An"
    assert row_live_dry["target_hint"] == "(Ziel 55\u00a0% rF)"

    # Direct _format_actual_state without preset_mode also detects live dry mode on dry-capable adapter.
    assert (
        act._format_actual_state(
            hass,
            dual_dry,
            is_on=True,
            level_pct=22.0,
            is_unavailable=False,
            labels=labels_en,
        )
        == "On"
    )

    # Shared cool/heat commands with preset_mode="cool"/"heat" format numeric °C setpoints (not raw preset).
    row_cool_sp = act._serialize_device_row(
        hass,
        dual_dry,
        scope="lung_room",
        scope_label="Lung Room",
        cmd=cool_cmd,
        operating_mode="autopilot",
        now_utc=_NOW_UTC,
        lang="en",
        labels=labels_en,
    )
    assert row_cool_sp["role"] == "cooler"
    assert row_cool_sp["target_label"] == "19.5 °C"
    assert row_cool_sp["target_hint"] is None

    # Thermal command with explicit preset_mode="dry" displays dehumidifier and never formats as °C.
    dry_preset_cmd = ActuatorCommand(
        "climate.cool_dry",
        ActuatorRole.COOLER,
        turn_on=True,
        level_pct=55.0,
        preset_mode="dry",
    )
    store.set("climate.cool_dry", "cool", {"temperature": 21.0})
    role_dp, _, _ = act._resolve_display_role(hass, cool_dry, cmd=dry_preset_cmd, lang="en")
    assert role_dp == "dehumidifier"
    assert (
        act._format_target_state(
            dry_preset_cmd,
            role=ActuatorRole.COOLER,
            labels=labels_en,
            capability="temperature",
        )
        == "On"
    )

    # Single-thermal + dry adapter: active COOLER beats live "dry"; idle live "dry" -> dehumidifier;
    # idle live "off" -> base role "cooler".
    store.set("climate.cool_dry", "dry")
    assert act._resolve_display_role(hass, cool_dry, cmd=cool_cmd, lang="en")[0] == "cooler"
    assert act._resolve_display_role(hass, cool_dry, cmd=None, lang="en")[0] == "dehumidifier"
    store.set("climate.cool_dry", "off")
    assert act._resolve_display_role(hass, cool_dry, cmd=None, lang="en")[0] == "cooler"

    # Dual-mode idle states: live heat, live cool, live dry, live off; unexpected cmd role falls through.
    store.set("climate.room_ac", "heat")
    assert act._resolve_display_role(hass, dual_dry, cmd=None, lang="en")[0] == "heater"
    store.set("climate.room_ac", "cool")
    assert act._resolve_display_role(hass, dual_dry, cmd=None, lang="en")[0] == "cooler"
    store.set("climate.room_ac", "dry")
    assert act._resolve_display_role(hass, dual_dry, cmd=None, lang="en")[0] == "dehumidifier"
    store.set("climate.room_ac", "off")
    unexpected_cmd = ActuatorCommand("climate.room_ac", ActuatorRole.EXHAUST_FAN, turn_on=True)
    assert (
        act._resolve_display_role(hass, dual_dry, cmd=unexpected_cmd, lang="en")[0]
        == "room_climate"
    )

    # Plain single-mode climate heater uses standard role display without dynamic overrides.
    assert act._resolve_display_role(hass, plain_heater, cmd=None, lang="en")[0] == "heater"


def test_actual_target_and_hint_formatting_cover_all_capabilities_and_non_finite() -> None:
    """Actual, target, and hint formatters handle all capability kinds and non-finite levels."""
    hass, store = _make_hass()
    labels_en = t_section("en", "backend_widgets.actuators")

    cover_adapter = CoverActuatorAdapter(
        hass, actuator_id="cover.shade", entity_id="cover.shade", role=ActuatorRole.SHADING_COVER
    )
    hum_adapter = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.tent",
        entity_id="humidifier.tent",
        role=ActuatorRole.HUMIDIFIER,
    )
    clim_adapter = ClimateActuatorAdapter(
        hass, actuator_id="climate.heat", entity_id="climate.heat", role=ActuatorRole.HEATER
    )
    switch_adapter = SwitchActuatorAdapter(
        hass, actuator_id="switch.fan", entity_id="switch.fan", role=ActuatorRole.CIRCULATION_FAN
    )
    num_adapter = NumberActuatorAdapter(
        hass, actuator_id="number.exh", entity_id="number.exh", role=ActuatorRole.EXHAUST_FAN
    )

    # Unavailable short-circuit.
    assert (
        act._format_actual_state(
            hass, switch_adapter, is_on=True, level_pct=100.0, is_unavailable=True, labels=labels_en
        )
        == "Unavailable"
    )
    # Shading cover actual: open, closed binary, closed variable with finite & non-finite levels.
    assert (
        act._format_actual_state(
            hass,
            cover_adapter,
            is_on=False,
            level_pct=0.0,
            is_unavailable=False,
            labels=labels_en,
            capability="variable",
        )
        == "Open"
    )
    assert (
        act._format_actual_state(
            hass,
            cover_adapter,
            is_on=True,
            level_pct=120.0,
            is_unavailable=False,
            labels=labels_en,
            capability="variable",
        )
        == "Closed (100%)"
    )
    assert (
        act._format_actual_state(
            hass,
            cover_adapter,
            is_on=True,
            level_pct=float("nan"),
            is_unavailable=False,
            labels=labels_en,
            capability="variable",
        )
        == "Closed"
    )
    # Off, binary, humidity, negative/zero temp, variable non-finite.
    assert (
        act._format_actual_state(
            hass,
            num_adapter,
            is_on=False,
            level_pct=0.0,
            is_unavailable=False,
            labels=labels_en,
        )
        == "Off"
    )
    assert (
        act._format_actual_state(
            hass,
            switch_adapter,
            is_on=True,
            level_pct=100.0,
            is_unavailable=False,
            labels=labels_en,
        )
        == "On"
    )
    assert (
        act._format_actual_state(
            hass,
            hum_adapter,
            is_on=True,
            level_pct=58.4,
            is_unavailable=False,
            labels=labels_en,
        )
        == "58% RH"
    )
    assert (
        act._format_actual_state(
            hass,
            hum_adapter,
            is_on=True,
            level_pct=float("inf"),
            is_unavailable=False,
            labels=labels_en,
        )
        == "On"
    )
    assert (
        act._format_actual_state(
            hass,
            clim_adapter,
            is_on=True,
            level_pct=-2.5,
            is_unavailable=False,
            labels=labels_en,
        )
        == "−2.5 °C"
    )
    assert (
        act._format_actual_state(
            hass,
            clim_adapter,
            is_on=True,
            level_pct=-0.0,
            is_unavailable=False,
            labels=labels_en,
        )
        == "0 °C"
    )
    assert (
        act._format_actual_state(
            hass,
            num_adapter,
            is_on=True,
            level_pct=45.0,
            is_unavailable=False,
            labels=labels_en,
        )
        == "45%"
    )

    # _format_target_state across all capabilities, cover states, off-with-preset, and non-finite.
    assert act._format_target_state(None, role=ActuatorRole.HEATER, labels=labels_en) == "—"
    assert (
        act._format_target_state(
            ActuatorCommand("cover.shade", ActuatorRole.SHADING_COVER, False),
            role=ActuatorRole.SHADING_COVER,
            labels=labels_en,
            capability="variable",
        )
        == "Open"
    )
    assert (
        act._format_target_state(
            ActuatorCommand(
                "cover.shade", ActuatorRole.SHADING_COVER, True, level_pct=float("nan")
            ),
            role=ActuatorRole.SHADING_COVER,
            labels=labels_en,
            capability="variable",
        )
        == "Closed"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("cover.shade", ActuatorRole.SHADING_COVER, True, level_pct=75.0),
            role=ActuatorRole.SHADING_COVER,
            labels=labels_en,
            capability="variable",
        )
        == "Closed (75%)"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("climate.heat", ActuatorRole.HEATER, False, preset_mode="heat"),
            role=ActuatorRole.HEATER,
            labels=labels_en,
            capability="temperature",
        )
        == "Off"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("humidifier.tent", ActuatorRole.HUMIDIFIER, True, level_pct=62.0),
            role=ActuatorRole.HUMIDIFIER,
            labels=labels_en,
            capability="humidity",
        )
        == "62% RH"
    )
    assert (
        act._format_target_state(
            ActuatorCommand(
                "humidifier.tent", ActuatorRole.HUMIDIFIER, True, level_pct=float("nan")
            ),
            role=ActuatorRole.HUMIDIFIER,
            labels=labels_en,
            capability="humidity",
        )
        == "On"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("climate.heat", ActuatorRole.HEATER, True, level_pct=None),
            role=ActuatorRole.HEATER,
            labels=labels_en,
            capability="temperature",
        )
        == "On"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("climate.heat", ActuatorRole.HEATER, True, level_pct=21.5),
            role=ActuatorRole.HEATER,
            labels=labels_en,
            capability="temperature",
        )
        == "21.5 °C"
    )
    assert (
        act._format_target_state(
            ActuatorCommand(
                "select.kwl", ActuatorRole.ROOM_VENTILATION, True, preset_mode="  intensive  "
            ),
            role=ActuatorRole.ROOM_VENTILATION,
            labels=labels_en,
            capability="variable",
        )
        == "intensive"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=55.0),
            role=ActuatorRole.EXHAUST_FAN,
            labels=labels_en,
            capability="variable",
        )
        == "55%"
    )
    assert (
        act._format_target_state(
            ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=float("inf")),
            role=ActuatorRole.EXHAUST_FAN,
            labels=labels_en,
            capability="variable",
        )
        == "On"
    )
    # Direct _format_target_state safety guard when adapter role is DEHUMIDIFIER with "temperature".
    assert (
        act._format_target_state(
            ActuatorCommand("climate.dry", ActuatorRole.COOLER, True, level_pct=50.0),
            role=ActuatorRole.DEHUMIDIFIER,
            labels=labels_en,
            capability="temperature",
        )
        == "On"
    )

    # _format_target_hint branches: None, off, non-moisture, non-binary, non-finite, valid.
    assert (
        act._format_target_hint(
            None, adapter_role=ActuatorRole.HUMIDIFIER, base_capability="binary", labels=labels_en
        )
        is None
    )
    assert (
        act._format_target_hint(
            ActuatorCommand("switch.h", ActuatorRole.HUMIDIFIER, False, level_pct=55.0),
            adapter_role=ActuatorRole.HUMIDIFIER,
            base_capability="binary",
            labels=labels_en,
        )
        is None
    )
    assert (
        act._format_target_hint(
            ActuatorCommand("humidifier.h", ActuatorRole.HUMIDIFIER, True, level_pct=55.0),
            adapter_role=ActuatorRole.HUMIDIFIER,
            base_capability="humidity",
            labels=labels_en,
        )
        is None
    )
    assert (
        act._format_target_hint(
            ActuatorCommand("switch.h", ActuatorRole.HUMIDIFIER, True, level_pct=float("nan")),
            adapter_role=ActuatorRole.HUMIDIFIER,
            base_capability="binary",
            labels=labels_en,
        )
        is None
    )
    assert (
        act._format_target_hint(
            ActuatorCommand("switch.h", ActuatorRole.HUMIDIFIER, True, level_pct=55.0),
            adapter_role=ActuatorRole.HUMIDIFIER,
            base_capability="binary",
            labels=labels_en,
        )
        == "(Target 55% RH)"
    )
    store.set("climate.heat", "heat")  # keep fixture active


def test_control_state_reason_label_and_composite_ventilation() -> None:
    """Control-state precedence, reason-key fallback, and composite ventilation info work cleanly."""
    hass, store = _make_hass()
    labels_en = t_section("en", "backend_widgets.actuators")

    assert (
        act._resolve_control_state(
            excluded=True,
            hold_active=True,
            is_unavailable=True,
            mode_conflict=True,
            operating_mode="standby",
        )
        == "excluded"
    )
    assert (
        act._resolve_control_state(
            excluded=False,
            hold_active=True,
            is_unavailable=True,
            mode_conflict=True,
            operating_mode="standby",
        )
        == "manual_hold"
    )
    assert (
        act._resolve_control_state(
            excluded=False,
            hold_active=False,
            is_unavailable=True,
            mode_conflict=True,
            operating_mode="standby",
        )
        == "unavailable"
    )
    assert (
        act._resolve_control_state(
            excluded=False,
            hold_active=False,
            is_unavailable=False,
            mode_conflict=True,
            operating_mode="standby",
        )
        == "mode_conflict"
    )
    assert (
        act._resolve_control_state(
            excluded=False,
            hold_active=False,
            is_unavailable=False,
            mode_conflict=False,
            operating_mode="standby",
        )
        == "standby"
    )
    assert (
        act._resolve_control_state(
            excluded=False,
            hold_active=False,
            is_unavailable=False,
            mode_conflict=False,
            operating_mode="advisor",
        )
        == "advisor"
    )
    assert (
        act._resolve_control_state(
            excluded=False,
            hold_active=False,
            is_unavailable=False,
            mode_conflict=False,
            operating_mode="autopilot",
        )
        == "active"
    )

    assert (
        "conflict"
        in act._resolve_reason_label(
            lang="en",
            mode_conflict=True,
            is_unavailable=True,
            reason_key="idle",
            operating_mode="autopilot",
        ).lower()
    )
    assert (
        "unavailable"
        in act._resolve_reason_label(
            lang="en",
            mode_conflict=False,
            is_unavailable=True,
            reason_key="idle",
            operating_mode="autopilot",
        ).lower()
    )
    assert (
        act._resolve_reason_label(
            lang="en",
            mode_conflict=False,
            is_unavailable=False,
            reason_key="custom_reason_code:extra_detail",
            operating_mode="autopilot",
        )
        == "custom reason code"
    )
    assert act._resolve_reason_label(
        lang="en",
        mode_conflict=False,
        is_unavailable=False,
        reason_key=":only_detail",
        operating_mode="standby",
    ) == act._resolve_reason_label(
        lang="en",
        mode_conflict=False,
        is_unavailable=False,
        reason_key=None,
        operating_mode="standby",
    )
    assert act._resolve_reason_label(
        lang="en",
        mode_conflict=False,
        is_unavailable=False,
        reason_key="   ",
        operating_mode="autopilot",
    )

    # _format_composite_vent_target: non-finite, asymmetric, symmetric.
    assert act._format_composite_vent_target(float("nan"), 30.0, labels_en) == "—"
    assert act._format_composite_vent_target(20.0, float("inf"), labels_en) == "—"
    assert act._format_composite_vent_target(20.0, 35.0, labels_en) == "In 20% · Out 35%"
    assert act._format_composite_vent_target(40.0, 40.0, labels_en) == "40%"

    # _build_composite_ventilation_info: unavailable, off, binary on, asymmetric, non-finite target.
    kwl = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_in",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_in",
        extract_fan_entity_id="fan.kwl_out",
        display_name="Custom HRV",
    )
    store.set("fan.kwl_in", STATE_OFF)
    store.set("fan.kwl_out", STATE_ON, {"percentage": 30})
    info_neg = act._build_composite_ventilation_info(
        hass,
        kwl,
        extract_entity_id="fan.kwl_out",
        cmd=ActuatorCommand(
            "fan.kwl_in",
            ActuatorRole.ROOM_VENTILATION,
            turn_on=True,
            level_pct=20.0,
            secondary_level_pct=35.0,
        ),
        is_unavailable=False,
        actual_label="On",
        target_label="20%",
        lang="en",
        labels=labels_en,
    )
    assert info_neg.display_name == "Custom HRV"
    assert info_neg.actual_is_on is True
    assert info_neg.actual_label == "In 0% · Out 30%"
    assert info_neg.target_label == "In 20% · Out 35%"

    # Binary fan (no percentage) keeps incoming actual_label; non-finite level_pct keeps target_label.
    store.set("fan.kwl_in", STATE_ON, {})
    store.set("fan.kwl_out", STATE_ON, {})
    info_bin = act._build_composite_ventilation_info(
        hass,
        kwl,
        extract_entity_id="fan.kwl_out",
        cmd=ActuatorCommand(
            "fan.kwl_in",
            ActuatorRole.ROOM_VENTILATION,
            turn_on=True,
            level_pct=float("nan"),
        ),
        is_unavailable=False,
        actual_label="On",
        target_label="On",
        lang="en",
        labels=labels_en,
    )
    assert info_bin.actual_label == "On"
    assert info_bin.target_label == "On"

    # Non-finite secondary_level_pct falls back to symmetric supply level; unavailable skips actual override.
    info_unavail = act._build_composite_ventilation_info(
        hass,
        kwl,
        extract_entity_id="fan.kwl_out",
        cmd=ActuatorCommand(
            "fan.kwl_in",
            ActuatorRole.ROOM_VENTILATION,
            turn_on=True,
            level_pct=40.0,
            secondary_level_pct=float("inf"),
        ),
        is_unavailable=True,
        actual_label="Unavailable",
        target_label="40%",
        lang="en",
        labels=labels_en,
    )
    assert info_unavail.actual_label == "Unavailable"
    assert info_unavail.target_label == "40%"

    # Off channels and preset target.
    store.set("fan.kwl_in", STATE_OFF)
    store.set("fan.kwl_out", STATE_OFF)
    info_off = act._build_composite_ventilation_info(
        hass,
        kwl,
        extract_entity_id="fan.kwl_out",
        cmd=ActuatorCommand(
            "fan.kwl_in",
            ActuatorRole.ROOM_VENTILATION,
            turn_on=True,
            level_pct=40.0,
            preset_mode="intensive",
        ),
        is_unavailable=False,
        actual_label="On",
        target_label="intensive",
        lang="en",
        labels=labels_en,
    )
    assert info_off.actual_is_on is False
    assert info_off.actual_label == "Off"
    assert info_off.target_label == "intensive"


def test_limits_capacity_and_utc_override_sanitization() -> None:
    """Limits sanitize non-finite/overflow/`-0.0`; capacity validates Literals; overrides use UTC."""
    dummy_reg = cast(Any, SimpleNamespace())
    uid_exh = entity_unique_id("entry_1", "max_exhaust_speed")
    uid_room = entity_unique_id("entry_1", "lung_room_max_ventilation", subentry_id="lr_1")
    entity_map = {uid_exh: "  number.max_exh  ", uid_room: "number.lr_max_vent"}

    exh_limit = LimitInfo("user_max", 85.0, 55.0)
    room_limit = LimitInfo("lung_room_cap", 90.0, 60.0)

    # _resolve_limit_setting_entity_id edge cases.
    assert (
        act._resolve_limit_setting_entity_id(
            dummy_reg,
            "   ",
            role=ActuatorRole.EXHAUST_FAN,
            limit=exh_limit,
            lung_subentry_id=None,
            entity_map=entity_map,
        )
        is None
    )
    assert (
        act._resolve_limit_setting_entity_id(
            dummy_reg,
            "entry_1",
            role=ActuatorRole.HEATER,
            limit=exh_limit,
            lung_subentry_id=None,
            entity_map=entity_map,
        )
        is None
    )
    assert (
        act._resolve_limit_setting_entity_id(
            dummy_reg,
            "entry_1",
            role=ActuatorRole.ROOM_VENTILATION,
            limit=room_limit,
            lung_subentry_id="   ",
            entity_map=entity_map,
        )
        is None
    )
    assert (
        act._resolve_limit_setting_entity_id(
            dummy_reg,
            "entry_1",
            role=ActuatorRole.ROOM_VENTILATION,
            limit=room_limit,
            lung_subentry_id="lr_1",
            entity_map=entity_map,
        )
        == "number.lr_max_vent"
    )
    assert (
        act._resolve_limit_setting_entity_id(
            dummy_reg,
            "entry_1",
            role=ActuatorRole.EXHAUST_FAN,
            limit=exh_limit,
            lung_subentry_id=None,
            entity_map=entity_map,
        )
        == "number.max_exh"
    )

    # _build_limit_payload rejects blocked/non-finite/overflow and clamps/normalizes -0.0.
    stub_exh = cast(
        HardwareAdapter,
        _StubAdapter(actuator_id="fan.exh", role=ActuatorRole.EXHAUST_FAN),
    )
    for bad_limit in (
        LimitInfo("user_max", float("nan"), 50.0),
        LimitInfo("user_max", 80.0, float("inf")),
        LimitInfo("user_max", cast(float, 10**400), 50.0),
        LimitInfo("user_max", cast(float, True), 50.0),
    ):
        assert (
            act._build_limit_payload(
                adapter=stub_exh,
                clean_actuator_id="fan.exh",
                cmd=ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, limit=bad_limit),
                blocked=False,
                entity_reg=dummy_reg,
                entry_id="entry_1",
                lung_subentry_id=None,
                entity_map=entity_map,
                relevant_limit_ids=frozenset({"fan.exh"}),
            )
            is None
        )

    assert (
        act._build_limit_payload(
            adapter=stub_exh,
            clean_actuator_id="fan.exh",
            cmd=ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, limit=exh_limit),
            blocked=True,
            entity_reg=dummy_reg,
            entry_id="entry_1",
            lung_subentry_id=None,
            entity_map=entity_map,
            relevant_limit_ids=frozenset({"fan.exh"}),
        )
        is None
    )

    clamped_limit = LimitInfo("user_max", 150.0, -0.0, safety_purge_capped=True)
    lim_payload = act._build_limit_payload(
        adapter=stub_exh,
        clean_actuator_id="fan.exh",
        cmd=ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, limit=clamped_limit),
        blocked=False,
        entity_reg=None,
        entry_id=None,
        lung_subentry_id=None,
        entity_map=None,
        relevant_limit_ids=frozenset(),
    )
    assert lim_payload is not None
    assert lim_payload["unconstrained_pct"] == 100.0
    assert lim_payload["applied_pct"] == 0.0
    assert math.copysign(1.0, lim_payload["applied_pct"]) > 0.0
    assert lim_payload["relevant"] is True
    assert lim_payload["setting_entity_id"] is None

    # _resolve_capacity_state across all states, scopes, dual-mode active role, and corrupt values.
    on_cmd = ActuatorCommand("climate.ac", ActuatorRole.HEATER, turn_on=True)
    off_cmd = ActuatorCommand("climate.ac", ActuatorRole.HEATER, turn_on=False)
    exh_on_cmd = ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, turn_on=True)
    irrel_limit: dict[str, Any] = {
        "kind": "user_max",
        "unconstrained_pct": 80.0,
        "applied_pct": 60.0,
        "relevant": False,
    }
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.COOLER,
            scope="lung_room",
            cmd=on_cmd,
            blocked=True,
            limit_payload=lim_payload,
            capacity_by_role={"lung_room:heater": "at_capacity"},
        )
        == "ok"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.EXHAUST_FAN,
            scope="tent",
            cmd=on_cmd,
            blocked=False,
            limit_payload=lim_payload,
            capacity_by_role={},
        )
        == "user_limited"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.EXHAUST_FAN,
            scope="tent",
            cmd=on_cmd,
            blocked=False,
            limit_payload=None,
            capacity_by_role=None,
        )
        == "ok"
    )
    # Lung-room lookup uses active cmd.role ("lung_room:heater") and falls back to plain role key.
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.COOLER,
            scope="lung_room",
            cmd=on_cmd,
            blocked=False,
            limit_payload=None,
            capacity_by_role={"lung_room:heater": "at_capacity"},
        )
        == "at_capacity"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.COOLER,
            scope="lung_room",
            cmd=off_cmd,
            blocked=False,
            limit_payload=None,
            capacity_by_role={"cooler": "at_capacity"},
        )
        == "ok"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.EXHAUST_FAN,
            scope="tent",
            cmd=None,
            blocked=False,
            limit_payload=None,
            capacity_by_role={"exhaust_fan": "idle_overshoot"},
        )
        == "idle_overshoot"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.EXHAUST_FAN,
            scope="tent",
            cmd=exh_on_cmd,
            blocked=False,
            limit_payload=cast(Any, irrel_limit),
            capacity_by_role={"exhaust_fan": "user_limited"},
        )
        == "user_limited"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.EXHAUST_FAN,
            scope="tent",
            cmd=exh_on_cmd,
            blocked=False,
            limit_payload=None,
            capacity_by_role={"exhaust_fan": "user_limited"},
        )
        == "ok"
    )
    corrupt_caps = cast(
        dict[str, ActuatorCapacityState],
        {"exhaust_fan": "bogus_literal", "heater": 123},
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.EXHAUST_FAN,
            scope="tent",
            cmd=exh_on_cmd,
            blocked=False,
            limit_payload=None,
            capacity_by_role=corrupt_caps,
        )
        == "ok"
    )
    assert (
        act._resolve_capacity_state(
            role=ActuatorRole.HEATER,
            scope="tent",
            cmd=on_cmd,
            blocked=False,
            limit_payload=None,
            capacity_by_role=corrupt_caps,
        )
        == "ok"
    )

    # _resolve_override_state: naive, offset, expired, and indefinite timestamps.
    plus_two = timezone(timedelta(hours=2))
    snap_active = ActuatorStateSnapshot(
        actuator_id="switch.a",
        role=ActuatorRole.HEATER,
        is_on=False,
        excluded=True,
        excluded_until=datetime(2026, 6, 15, 13, 0),  # naive UTC -> active
        manual_hold_until=datetime(2026, 6, 15, 14, 30, tzinfo=plus_two),  # 12:30Z -> active
    )
    ex_act, ex_iso, h_act, h_iso = act._resolve_override_state(snap_active, _NOW_UTC)
    assert ex_act is True and ex_iso == "2026-06-15T13:00:00+00:00"
    assert h_act is True and h_iso == "2026-06-15T12:30:00+00:00"

    snap_expired = ActuatorStateSnapshot(
        actuator_id="switch.a",
        role=ActuatorRole.HEATER,
        is_on=False,
        excluded=True,
        excluded_until=datetime(2026, 6, 15, 11, 0),  # expired
        manual_hold_until=datetime(2026, 6, 15, 11, 30, tzinfo=UTC),  # expired
    )
    assert act._resolve_override_state(snap_expired, _NOW_UTC) == (False, None, False, None)

    snap_indef = ActuatorStateSnapshot(
        actuator_id="switch.a",
        role=ActuatorRole.HEATER,
        is_on=False,
        excluded=True,
        excluded_until=None,
    )
    assert act._resolve_override_state(snap_indef, _NOW_UTC) == (True, None, False, None)


def test_ranked_commands_and_tent_sensor_rows() -> None:
    """Command ranking supports target/new dicts; sensor rows handle stale, blank, and non-finite."""
    hass, store = _make_hass()
    labels_en = t_section("en", "backend_widgets.actuators")
    store.set("sensor.t1", "24.5", {"friendly_name": "Canopy Temp"})

    low_cmd = ActuatorCommand(
        "fan.exh", ActuatorRole.EXHAUST_FAN, False, priority=PriorityTier.P3_AGRONOMIC_TARGET
    )
    high_cmd = ActuatorCommand(
        "fan.exh", ActuatorRole.EXHAUST_FAN, True, priority=PriorityTier.P1_CROP_AND_MOLD_GUARD
    )
    fresh = act._collect_ranked_commands((low_cmd, high_cmd))
    assert fresh["fan.exh"] == high_cmd
    target: dict[str, ActuatorCommand] = {"fan.exh": low_cmd}
    assert act._collect_ranked_commands((high_cmd,), target) is target
    assert target["fan.exh"] == high_cmd

    fake_temp = (
        SensorSample("   ", 24.0, SensorPlacement.CANOPY),
        SensorSample("sensor.t1", -0.0, SensorPlacement.CANOPY),
        SensorSample(
            "sensor.t_stale", 24.0, SensorPlacement.LOWER, is_available=True, is_stale=True
        ),
        SensorSample("sensor.t_nan", float("nan"), SensorPlacement.MONITOR_ONLY, is_available=True),
    )
    fake_rh = (
        SensorSample("sensor.h1", 55.0, SensorPlacement.CANOPY),
        SensorSample("sensor.h_unavail", None, SensorPlacement.UPPER, is_available=False),
    )
    with patch.object(act_sensors, "read_tent_climate_probes", return_value=(fake_temp, fake_rh)):
        rows = act._build_tent_sensor_rows(
            hass,
            entry_data={},
            entry_options={},
            now_utc=datetime(2026, 6, 15, 12, 0),  # naive -> ensure_utc
            lang="en",
            labels=labels_en,
        )

    assert [r["entity_id"] for r in rows] == [
        "sensor.t1",
        "sensor.t_stale",
        "sensor.t_nan",
        "sensor.h1",
        "sensor.h_unavail",
    ]
    assert rows[0]["name"] == "Canopy Temp"
    assert rows[0]["value_label"] == "0.0 °C"
    assert rows[0]["is_control"] is True and rows[0]["is_unavailable"] is False
    assert rows[1]["value_label"] == "Stale" and rows[1]["is_stale"] is True
    assert rows[2]["value_label"] == "Unavailable" and rows[2]["is_unavailable"] is True
    assert rows[2]["is_control"] is False
    assert rows[3]["value_label"] == "55%"
    assert rows[4]["value_label"] == "Unavailable" and rows[4]["is_unavailable"] is True


def test_build_actuator_overview_not_found_cold_boot_and_live_contract() -> None:
    """Overview builder handles not-found, cold-boot, scopes, shared room mode, and strict schema."""
    hass, store = _make_hass()

    # 1) Not found payload.
    with patch.object(act, "resolve_widget_context", return_value=(None, "de", "Missing tent")):
        nf = act.build_actuator_overview_response(hass, growbox="Ghost", language="de")
    assert nf["found"] is False and nf["devices"] == []
    _assert_json_safe_payload(nf, label="unit_not_found")

    # 2) Cold boot (coordinator.data is None) with blank irrigation/room metadata and dual-role dedup.
    store.set("switch.pump_1", STATE_OFF)
    store.set("climate.dual", "heat", {"temperature": 22.0})
    store.set("fan.kwl_in", STATE_ON, {"percentage": 30})
    store.set("fan.kwl_out", STATE_ON, {"percentage": 40})

    pump_adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.pump_1",
        entity_id="switch.pump_1",
        role=ActuatorRole.IRRIGATION_VALVE,
    )
    dual_heat = _StubAdapter(
        actuator_id="  climate.dual  ",
        role=ActuatorRole.HEATER,
        watched_entity_ids=("climate.dual",),
        snapshot=ActuatorStateSnapshot(
            actuator_id="climate.dual",
            role=ActuatorRole.HEATER,
            is_on=True,
            level_pct=22.0,
            power_w=-0.0,
            excluded=True,
            excluded_until=None,
        ),
        capability="temperature",
        display_name="   ",
        power_sensor_entity_id="  sensor.dual_w  ",
    )
    dual_cool = _StubAdapter(
        actuator_id="cooler:Climate.Dual",
        role=ActuatorRole.COOLER,
        watched_entity_ids=("climate.dual",),
        snapshot=ActuatorStateSnapshot(
            actuator_id="cooler:Climate.Dual",
            role=ActuatorRole.COOLER,
            is_on=False,
            level_pct=0.0,
            power_w=float("nan"),
            excluded=True,
            excluded_until=None,
        ),
        capability="temperature",
    )
    held_fan = _StubAdapter(
        actuator_id="fan.held",
        role=ActuatorRole.CIRCULATION_FAN,
        watched_entity_ids=("fan.held",),
        snapshot=ActuatorStateSnapshot(
            actuator_id="fan.held",
            role=ActuatorRole.CIRCULATION_FAN,
            is_on=True,
            level_pct=50.0,
            manual_hold_until=_NOW_UTC + timedelta(minutes=15),
        ),
    )
    store.set("fan.held", STATE_ON, {"percentage": 50})

    kwl_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.kwl_in",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.kwl_in",
        extract_fan_entity_id="fan.kwl_out",
    )
    irr_subs = (
        SimpleNamespace(data={CONF_IRRIGATION_ACTUATOR: None, CONF_ZONE_NAME: "Ignored"}, title=""),
        SimpleNamespace(
            data={CONF_IRRIGATION_ACTUATOR: "Switch.Pump_1", CONF_ZONE_NAME: "   "},
            title="Zone Title",
        ),
    )
    lung_sub = SimpleNamespace(
        subentry_id="lr_1",
        title="   ",
        data={CONF_ROOM_NAME: None},
    )

    cold_ctx = _make_ctx(
        hass,
        coordinator_data=None,
        operating_mode=OperatingMode.ADVISOR,
        adapters={
            "switch.pump_1": pump_adapter,
            "climate.dual": dual_heat,
            "cooler:Climate.Dual": dual_cool,
            "fan.held": held_fan,
        },
        room_adapters={"fan.kwl_in": kwl_adapter},
        irrigation_subentries=irr_subs,
        lung_sub=lung_sub,
        entity_lookup={
            ("status", None): "sensor.unit_status",
            ("lung_room_status", "lr_1"): "sensor.lr_status",
        },
    )
    with (
        patch.object(act, "resolve_widget_context", return_value=(cold_ctx, "en", "")),
        patch(
            "custom_components.kraut_control.frontend.widgets.actuators.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch.object(act_sensors, "read_tent_climate_probes", return_value=((), ())),
    ):
        cold_payload = act.build_actuator_overview_response(hass, scope="invalid_scope")

    assert cold_payload["found"] is True
    assert cold_payload["excluded_count"] == 1  # climate.dual + cooler:Climate.Dual deduplicated
    assert cold_payload["manual_hold_count"] == 1
    assert "sensors" not in cold_payload
    by_id = {d["actuator_id"]: d for d in cold_payload["devices"]}
    assert by_id["switch.pump_1"]["scope"] == "irrigation"
    assert by_id["switch.pump_1"]["scope_label"] == "Zone Title"
    assert by_id["climate.dual"]["power_w"] == 0.0
    assert by_id["climate.dual"]["power_sensor_entity_id"] == "sensor.dual_w"
    assert by_id["cooler:Climate.Dual"]["power_w"] is None
    assert by_id["fan.kwl_in"]["scope_label"] == "Lung Room"
    assert by_id["fan.kwl_in"]["control_state"] == "advisor"
    _assert_json_safe_payload(cold_payload, label="unit_cold_boot")

    # 3) Live data with commands, irrigation, room arbitration (active + all_standby advisor/standby),
    # relevant limit, shared dual+dry AC, and tent sensors across scopes.
    store.set("climate.split", "heat", {"temperature": 23.0})
    split_ac = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split",
        entity_id="climate.split",
        role=ActuatorRole.COOLER,
        dual_mode=True,
        supports_dry=True,
    )
    exh_adapter = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.exh_uis",
        actuator_id="exhaust_fan:number.exh_uis",
        mode_select_entity_id="select.exh_mode",
    )
    store.set("number.exh_uis", "5", {"min": 0, "max": 10})
    store.set("select.exh_mode", "On")

    exh_cmd = ActuatorCommand(
        "exhaust_fan:number.exh_uis",
        ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=50.0,
        limit=LimitInfo("user_max", 80.0, 50.0),
        reason_key="passive_exhaust_cooling",
    )
    irr_cmd = ActuatorCommand(
        "switch.pump_1",
        ActuatorRole.IRRIGATION_VALVE,
        turn_on=True,
        reason_key="active_irrigation_pulse",
    )
    dehum_cmd = ActuatorCommand(
        "climate.split",
        ActuatorRole.DEHUMIDIFIER,
        turn_on=True,
        level_pct=52.0,
        reason_key="arbiter_room_dehumidify",
    )
    live_data = SimpleNamespace(
        result=SimpleNamespace(
            planned_commands=(),
            commands=(exh_cmd,),
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="exhaust_fan:number.exh_uis",
                    kind="user_max",
                    unconstrained_pct=80.0,
                    applied_pct=50.0,
                    relevant=True,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.GROW_LIGHT,
                    actuator_id="   ",
                    kind="light_max",
                    unconstrained_pct=100.0,
                    applied_pct=80.0,
                    relevant=True,
                ),
            ),
            capacity_states=(("lung_room:dehumidifier", "at_capacity"),),
        ),
        irrigation_zones={"z1": SimpleNamespace(result=SimpleNamespace(command=irr_cmd))},
        room_arbitration=SimpleNamespace(all_standby=False, commands=(dehum_cmd,)),
    )
    uid_exh_max = entity_unique_id("entry_1", "max_exhaust_speed")
    live_ctx = _make_ctx(
        hass,
        coordinator_data=live_data,
        operating_mode=OperatingMode.STANDBY,
        adapters={
            "exhaust_fan:number.exh_uis": exh_adapter,
            "switch.pump_1": pump_adapter,
        },
        room_adapters={"climate.split": split_ac},
        lung_sub=SimpleNamespace(
            subentry_id="lr_1", title="Cellar", data={CONF_ROOM_NAME: "Grow Room"}
        ),
        entity_map={uid_exh_max: "number.tent_max_exh"},
    )
    live_temp = (SensorSample("sensor.canopy_t", 24.3, SensorPlacement.CANOPY),)
    live_rh = (SensorSample("sensor.canopy_h", 54.0, SensorPlacement.CANOPY),)

    with (
        patch.object(act, "resolve_widget_context", return_value=(live_ctx, "en", "")),
        patch(
            "custom_components.kraut_control.frontend.widgets.actuators.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch.object(act_sensors, "read_tent_climate_probes", return_value=(live_temp, live_rh)),
    ):
        all_payload = act.build_actuator_overview_response(hass, scope="  ALL ")
        tent_payload = act.build_actuator_overview_response(hass, scope="tent")
        room_payload = act.build_actuator_overview_response(hass, scope="lung_room")

    _assert_json_safe_payload(all_payload, label="unit_live_all")
    _assert_json_safe_payload(tent_payload, label="unit_live_tent")
    _assert_json_safe_payload(room_payload, label="unit_live_room")

    all_by_id = {d["actuator_id"]: d for d in all_payload["devices"]}
    assert all_by_id["exhaust_fan:number.exh_uis"]["actual_label"] == "Level 5 (50%)"
    assert all_by_id["exhaust_fan:number.exh_uis"]["capacity_state"] == "user_limited"
    exh_limit_info = all_by_id["exhaust_fan:number.exh_uis"].get("limit")
    assert exh_limit_info is not None
    assert exh_limit_info["setting_entity_id"] == "number.tent_max_exh"
    assert all_by_id["climate.split"]["role"] == "dehumidifier"
    assert all_by_id["climate.split"]["target_label"] == "On"
    assert all_by_id["climate.split"]["target_hint"] == "(Target 52% RH)"
    assert all_by_id["climate.split"]["capacity_state"] == "at_capacity"
    assert all_by_id["climate.split"]["control_state"] == "active"
    assert "sensors" in all_payload and len(all_payload["sensors"]) == 2
    assert all(d["scope"] != "lung_room" for d in tent_payload["devices"])
    assert all(d["scope"] == "lung_room" for d in room_payload["devices"])
    assert "sensors" not in room_payload

    # _resolve_room_operating_mode: all_standby True with advisor vs standby, and missing arbitration.
    assert (
        act._resolve_room_operating_mode(
            cast(Any, SimpleNamespace(room_arbitration=None)),
            OperatingMode.ADVISOR.value,
        )
        == "advisor"
    )
    assert (
        act._resolve_room_operating_mode(
            cast(Any, SimpleNamespace(room_arbitration=SimpleNamespace(all_standby=True))),
            OperatingMode.ADVISOR.value,
        )
        == "advisor"
    )
    assert (
        act._resolve_room_operating_mode(
            cast(Any, SimpleNamespace(room_arbitration=SimpleNamespace(all_standby=True))),
            OperatingMode.AUTOPILOT.value,
        )
        == "standby"
    )
    # _collect_overview_commands when data.room_arbitration is None.
    t_cmds, r_cmds = act._collect_overview_commands(
        cast(
            Any,
            SimpleNamespace(
                result=SimpleNamespace(planned_commands=(exh_cmd,), commands=()),
                irrigation_zones={},
                room_arbitration=None,
            ),
        )
    )
    assert list(t_cmds) == ["exhaust_fan:number.exh_uis"]
    assert r_cmds == {}
