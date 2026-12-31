"""Dedicated unit tests for ``frontend/widgets/status_telemetry.py``."""

from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock, patch

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State

from custom_components.kraut_control.advisors.capabilities import LiveGrowboxPower
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_POWER_SENSOR,
    CONF_ROOM_NAME,
    CONF_TENT_DOOR_SENSOR,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    ZoneEnvironment,
    ZoneKind,
)
from custom_components.kraut_control.engine.models import (
    LimitedActuatorSummary,
    PsychrometricMetrics,
    StabilityBreakdown,
)
from custom_components.kraut_control.frontend.schemas import (
    ActuatorOverviewDevice,
    StatusActuatorChip,
    StatusCarbonFilterAlert,
    StatusLungRoomContext,
    StatusTelemetryPayload,
)
from custom_components.kraut_control.frontend.widgets import status_telemetry as st
from custom_components.kraut_control.frontend.widgets.common import (
    WidgetContext,
    WidgetNavPaths,
)
from custom_components.kraut_control.frontend.widgets.common import (
    _round_finite_opt as _round_finite,
)

from ._helpers import assert_matches_typeddict
from ._stubs import make_subentry

_NOW_UTC = datetime(2026, 6, 15, 23, 30, tzinfo=UTC)


class _FakeStates:
    """Minimal in-memory HA state store for pure unit tests."""

    def __init__(self, initial: dict[str, State] | None = None) -> None:
        self._states: dict[str, State] = dict(initial or {})

    def set(
        self,
        entity_id: str,
        state: str,
        attributes: dict[str, object] | None = None,
        *,
        last_reported: datetime | None = None,
    ) -> State:
        ts = last_reported if last_reported is not None else _NOW_UTC
        obj = State(
            entity_id,
            state,
            attributes or {},
            last_changed=ts,
            last_updated=ts,
            last_reported=ts,
        )
        self._states[entity_id] = obj
        return obj

    def get(self, entity_id: str) -> State | None:
        return self._states.get(entity_id)


def _make_hass(states: _FakeStates | None = None) -> tuple[HomeAssistant, _FakeStates]:
    store = states if states is not None else _FakeStates()
    hass = cast(
        HomeAssistant,
        SimpleNamespace(
            states=store,
            config=SimpleNamespace(language="en"),
        ),
    )
    return hass, store


def _make_metrics(
    *,
    air_temp_c: float = 24.0,
    rh_pct: float = 55.0,
    absolute_humidity_g_m3: float = 12.0,
) -> PsychrometricMetrics:
    return PsychrometricMetrics(
        air_temp_c=air_temp_c,
        relative_humidity_pct=rh_pct,
        leaf_temp_c=air_temp_c - 1.5,
        saturation_vapor_pressure_air_kpa=2.98,
        actual_vapor_pressure_kpa=1.64,
        air_vpd_kpa=1.34,
        leaf_vpd_kpa=1.10,
        dew_point_c=14.4,
        air_dew_point_spread_c=9.6,
        leaf_dew_point_spread_c=8.1,
        absolute_humidity_g_m3=absolute_humidity_g_m3,
        condensation_risk=False,
    )


def _make_data(
    *,
    growbox: ZoneEnvironment | None = None,
    lung_room: ZoneEnvironment | None = None,
    growbox_metrics: PsychrometricMetrics | None = None,
    lung_room_metrics: PsychrometricMetrics | None = None,
    counters: PersistentCounters | None = None,
    stability_breakdown: StabilityBreakdown | None = None,
    commands: tuple[ActuatorCommand, ...] = (),
    planned_commands: tuple[ActuatorCommand, ...] = (),
    limited_actuators: tuple[LimitedActuatorSummary, ...] = (),
    capacity_states: tuple[tuple[str, str], ...] = (),
) -> SimpleNamespace:
    gb_env = growbox if growbox is not None else ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0)
    res_counters = (
        counters
        if counters is not None
        else PersistentCounters(
            stability_score_ema=91.4,
            run_stability_hours=10.0,
            run_stability_sum_hours=880.0,
        )
    )
    breakdown = (
        stability_breakdown
        if stability_breakdown is not None
        else StabilityBreakdown(
            instant_score=92.0,
            temp_penalty=0.0,
            vpd_penalty=0.0,
            mold_penalty=0.0,
            limiting_factor="optimal",
        )
    )
    snapshot = SimpleNamespace(
        growbox=gb_env,
        lung_room=lung_room,
        actuators=(),
        curing_containers=(),
    )
    result = SimpleNamespace(
        counters=res_counters,
        growbox_metrics=growbox_metrics,
        lung_room_metrics=lung_room_metrics,
        stability_breakdown=breakdown,
        commands=commands,
        planned_commands=planned_commands,
        limited_actuators=limited_actuators,
        capacity_states=capacity_states,
        safety_events=(),
        curing_burp_container_ids=(),
    )
    return SimpleNamespace(
        snapshot=snapshot,
        result=result,
        irrigation_zones={},
        room_arbitration=None,
        in_startup_grace=False,
        sensor_degraded=False,
        device_fault_reasons=(),
    )


def _make_ctx(
    hass: HomeAssistant,
    *,
    language: str = "en",
    entry_id: str = "entry_1",
    growbox: str = "Unit Tent",
    entry_data: dict[str, object] | None = None,
    entry_options: dict[str, object] | None = None,
    coordinator_data: SimpleNamespace | None = None,
    stored_counters: PersistentCounters | None = None,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    adapters: dict[str, Any] | None = None,
    lung_sub: ConfigSubentry | None = None,
    controller_config: ControllerConfig | None = None,
    entity_lookup: dict[tuple[str, str | None], str | None] | None = None,
    nav_paths: WidgetNavPaths | None = None,
) -> tuple[WidgetContext, MagicMock]:
    cfg = controller_config if controller_config is not None else ControllerConfig()
    build_cfg_mock = MagicMock(return_value=cfg)
    stored_state = SimpleNamespace(
        operating_mode=operating_mode,
        counters=stored_counters if stored_counters is not None else PersistentCounters(),
    )
    entry = SimpleNamespace(
        entry_id=entry_id,
        title=growbox,
        data=dict(entry_data or {}),
        options=dict(entry_options or {}),
    )
    coord = SimpleNamespace(
        entry=entry,
        data=coordinator_data,
        stored_state=stored_state,
        adapters=dict(adapters or {}),
        lung_room_subentry=lung_sub,
        irrigation_zone_subentries=(),
        curing_container_subentries=(),
        build_controller_config=build_cfg_mock,
    )
    resolved_nav = (
        nav_paths
        if nav_paths is not None
        else WidgetNavPaths(
            sidebar_enabled=True,
            view_path="/kraut-control/unit_tent",
            journal_path="/kraut-control/unit_tent-journal",
            devices_path="/kraut-control/unit_tent-devices",
            field_guide_path="/kraut-control/field-guide",
            settings_path="/kraut-control/settings",
            lung_rooms_path="/kraut-control/lung-rooms" if lung_sub is not None else None,
        )
    )
    lookup = dict(entity_lookup or {})

    class _StubContext(WidgetContext):
        def entity_id(self, key: str, *, subentry_id: str | None = None) -> str | None:
            return lookup.get((key, subentry_id))

        def nav_paths(self) -> WidgetNavPaths:
            return resolved_nav

    ctx = _StubContext(
        hass=hass,
        language=language,
        entry=cast(Any, entry),
        coordinator=cast(Any, coord),
        growbox=growbox,
        loaded_entries=[],
        entity_reg=cast(Any, SimpleNamespace()),
        entity_map={},
    )
    return ctx, build_cfg_mock


def _make_adapter(actuator_id: str, role: ActuatorRole) -> Any:
    return SimpleNamespace(
        actuator_id=actuator_id,
        role=role,
        power_sensor_entity_id=None,
    )


def _make_device_row(
    *,
    actuator_id: str,
    entity_id: str | None,
    role: str,
    name: str,
    capacity_state: str = "ok",
    limit: dict[str, object] | None = None,
) -> ActuatorOverviewDevice:
    row: dict[str, object] = {
        "actuator_id": actuator_id,
        "role": role,
        "role_label": role.replace("_", " ").title(),
        "name": name,
        "icon": "mdi:fan",
        "actual_is_on": True,
        "actual_label": "45%",
        "control_state": "active",
        "is_unavailable": False,
        "capacity_state": capacity_state,
        "reason_label": "Target",
    }
    if entity_id is not None:
        row["entity_id"] = entity_id
    if limit is not None:
        row["limit"] = limit
    return cast(ActuatorOverviewDevice, row)


def test_module_exports_and_immutable_lookup_tables() -> None:
    """Public API exports and role/mode mappings stay explicit and immutable."""
    assert st.__all__ == ["build_status_telemetry_response"]
    assert isinstance(st._CLIMATE_ACTUATOR_ROLE_ORDER, MappingProxyType)
    assert isinstance(st._HVAC_MODE_TO_ROLE, MappingProxyType)
    assert st._HVAC_MODE_TO_ROLE["heat"] is ActuatorRole.HEATER
    assert st._HVAC_MODE_TO_ROLE["cool"] is ActuatorRole.COOLER


@pytest.mark.parametrize(
    ("raw", "ndigits", "expected"),
    [
        (None, 1, None),
        (True, 1, None),
        (False, 1, None),
        ("23.4", 1, None),
        (float("nan"), 1, None),
        (float("inf"), 1, None),
        (float("-inf"), 1, None),
        (10**400, 1, None),
        (-0.0, 1, 0.0),
        (-0.04, 1, 0.0),
        (-12.34, 1, -12.3),
        (24.56, 1, 24.6),
    ],
)
def test_round_finite_handles_invalid_negative_zero_and_overflow(
    raw: object,
    ndigits: int,
    expected: float | None,
) -> None:
    """``_round_finite`` rejects non-finite/bool/overflow values and normalizes ``-0.0``."""
    result = _round_finite(raw, ndigits)
    assert result == expected
    if result == 0.0:
        assert math.copysign(1.0, result) == 1.0


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, None),
        (True, None),
        (False, None),
        ("340", None),
        (float("nan"), None),
        (float("inf"), None),
        (float("-inf"), None),
        (10**400, None),
        (-0.001, None),
        (-42.0, None),
        (-0.0, 0.0),
        (0, 0.0),
        (0.0, 0.0),
        (341.7, 342.0),
    ],
)
def test_round_non_negative_float_rejects_negatives_and_normalizes_zero(
    raw: object,
    expected: float | None,
) -> None:
    """``_round_non_negative_float`` rejects negatives/non-finite/overflow and normalizes ``-0.0``."""
    result = st._round_non_negative_float(raw, 0)
    assert result == expected
    if result is not None:
        assert type(result) is float
        if result == 0.0:
            assert math.copysign(1.0, result) == 1.0


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, None),
        (True, None),
        (False, None),
        ("680", None),
        (float("nan"), None),
        (float("inf"), None),
        (float("-inf"), None),
        (10**400, None),
        (-0.001, None),
        (-50.0, None),
        (-0.0, 0),
        (0.0, 0),
        (680.4, 680),
        (680.6, 681),
    ],
)
def test_round_non_negative_int_rejects_negatives_non_finite_and_overflow(
    raw: object,
    expected: int | None,
) -> None:
    """``_round_non_negative_int`` rejects invalid/negative inputs before ``round()``."""
    result = st._round_non_negative_int(raw)
    assert result == expected
    if result is not None:
        assert type(result) is int


def test_select_dual_role_adapter_all_resolution_paths() -> None:
    """Cover active turn-on command, live HVAC state, mismatched group role, and unavailable/idle."""
    hass, states = _make_hass()
    heater = _make_adapter("climate.split", ActuatorRole.HEATER)
    cooler = _make_adapter("cooler:climate.split", ActuatorRole.COOLER)
    dehum = _make_adapter("dehum:climate.split", ActuatorRole.DEHUMIDIFIER)
    group = [(4, "climate.split", heater), (5, "cooler:climate.split", cooler)]

    # 1) Active turn_on command beats live HA state
    states.set("climate.split", "heat")
    cool_on = ActuatorCommand(
        actuator_id="cooler:climate.split",
        role=ActuatorRole.COOLER,
        turn_on=True,
        level_pct=100.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="temp_high",
    )
    assert st._select_dual_role_adapter(
        hass, "climate.split", group, {"cooler:climate.split": cool_on}
    ) == (5, "cooler:climate.split", cooler, False)

    # 2) turn_on=False command does not claim active ownership; live "heat" resolves heater
    cool_off = ActuatorCommand(
        actuator_id="cooler:climate.split",
        role=ActuatorRole.COOLER,
        turn_on=False,
        level_pct=0.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    assert st._select_dual_role_adapter(
        hass, "climate.split", group, {"cooler:climate.split": cool_off}
    ) == (4, "climate.split", heater, False)

    # 3) Live "cool" resolves cooler
    states.set("climate.split", "cool")
    assert st._select_dual_role_adapter(hass, "climate.split", group, {}) == (
        5,
        "cooler:climate.split",
        cooler,
        False,
    )

    # 4) Live "heat" when group lacks a HEATER adapter falls back to neutral group[0]
    states.set("climate.split", "heat")
    no_heater_group = [(3, "dehum:climate.split", dehum), (5, "cooler:climate.split", cooler)]
    assert st._select_dual_role_adapter(hass, "climate.split", no_heater_group, {}) == (
        3,
        "dehum:climate.split",
        dehum,
        True,
    )

    # 5) Unavailable, unknown, idle ("off"), or missing state all yield neutral group[0]
    for mode in (STATE_UNAVAILABLE, STATE_UNKNOWN, STATE_OFF, "heat_cool"):
        states.set("climate.split", mode)
        assert st._select_dual_role_adapter(hass, "climate.split", group, {}) == (
            4,
            "climate.split",
            heater,
            True,
        )

    assert st._select_dual_role_adapter(hass, "climate.missing", group, {}) == (
        4,
        "climate.split",
        heater,
        True,
    )


def test_build_climate_actuator_chips_grouping_sorting_and_fallbacks() -> None:
    """Climate chip builder groups case-insensitively, filters non-climate roles, and sorts stably."""
    hass, states = _make_hass()
    states.set("climate.split", STATE_OFF)

    # Deliberately mix case, insertion order, duplicate names, and non-climate roles.
    adapters = {
        "light.grow": _make_adapter("light.grow", ActuatorRole.GROW_LIGHT),
        "valve.drip": _make_adapter("valve.drip", ActuatorRole.IRRIGATION_VALVE),
        "cooler:climate.split": _make_adapter("cooler:climate.split", ActuatorRole.COOLER),
        "climate.Split": _make_adapter("climate.Split", ActuatorRole.HEATER),
        "fan.circ_b": _make_adapter("fan.circ_b", ActuatorRole.CIRCULATION_FAN),
        "fan.circ_a": _make_adapter("fan.circ_a", ActuatorRole.CIRCULATION_FAN),
        "fan.exhaust": _make_adapter("fan.exhaust", ActuatorRole.EXHAUST_FAN),
    }
    ex_cmd = ActuatorCommand(
        actuator_id="fan.exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=45.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="vpd_high",
    )
    data = _make_data(
        # Empty planned_commands verifies fallback to executed commands.
        planned_commands=(),
        commands=(ex_cmd,),
        limited_actuators=(
            LimitedActuatorSummary(
                actuator_id="fan.exhaust",
                role=ActuatorRole.EXHAUST_FAN,
                kind="user_max",
                unconstrained_pct=80.0,
                applied_pct=45.0,
                relevant=True,
            ),
            LimitedActuatorSummary(
                actuator_id="fan.circ_b",
                role=ActuatorRole.CIRCULATION_FAN,
                kind="user_max",
                unconstrained_pct=60.0,
                applied_pct=40.0,
                relevant=False,
            ),
        ),
        capacity_states=(("circulation_fan", "at_capacity"),),
    )
    lung_sub = make_subentry(
        subentry_id="lr_9", subentry_type=SUBENTRY_TYPE_LUNG_ROOM, title="Basement"
    )
    ctx, _ = _make_ctx(hass, coordinator_data=data, adapters=adapters, lung_sub=lung_sub)

    seen_calls: list[tuple[str, str | None, frozenset[str]]] = []

    def _fake_serialize(
        _hass: HomeAssistant,
        adapter: Any,
        **kwargs: Any,
    ) -> ActuatorOverviewDevice:
        seen_calls.append(
            (adapter.actuator_id, kwargs["lung_subentry_id"], kwargs["relevant_limit_ids"])
        )
        aid = str(adapter.actuator_id)
        if aid == "fan.exhaust":
            return _make_device_row(
                actuator_id=aid,
                entity_id="   ",  # Blank entity_id exercises strip_actuator_role_prefix fallback.
                role="exhaust_fan",
                name="Exhaust",
                capacity_state="user_limited",
                limit={"safety_purge_capped": True},
            )
        if aid in ("fan.circ_a", "fan.circ_b"):
            # Identical display names exercise actuator_id tie-breaking.
            return _make_device_row(
                actuator_id=aid,
                entity_id=aid,
                role="circulation_fan",
                name="Clip Fan",
                capacity_state="at_capacity" if aid == "fan.circ_a" else "ok",
            )
        return _make_device_row(
            actuator_id=aid,
            entity_id="climate.split",
            role="heater",
            name="Split HVAC",
        )

    with patch.object(st, "_serialize_device_row", side_effect=_fake_serialize):
        chips = st._build_climate_actuator_chips(ctx, now_utc=_NOW_UTC)

    # Non-climate roles excluded; climate.Split + cooler:climate.split merged into one neutral chip.
    assert [chip["actuator_id"] for chip in chips] == [
        "fan.exhaust",
        "fan.circ_a",
        "fan.circ_b",
        "climate.Split",
    ]
    assert chips[0]["entity_id"] == "fan.exhaust"
    assert chips[0]["is_limited"] is True
    assert chips[0]["safety_purge_capped"] is True
    assert chips[0]["at_capacity"] is False
    assert chips[1]["at_capacity"] is True
    assert chips[1]["safety_purge_capped"] is False
    assert chips[3]["role"] == "room_climate"
    assert chips[3]["icon"] == "mdi:thermostat"
    for _, lung_sid, rel_ids in seen_calls:
        assert lung_sid == "lr_9"
        assert rel_ids == frozenset({"fan.exhaust"})

    for idx, chip in enumerate(chips):
        assert_matches_typeddict(chip, StatusActuatorChip, label=f"chip[{idx}]")


def test_build_climate_actuator_chips_cold_boot_without_lung_room() -> None:
    """Cold boot (``data is None``) serializes single adapters with empty command/limit maps."""
    hass, _ = _make_hass()
    adapters = {"fan.ex": _make_adapter("fan.ex", ActuatorRole.EXHAUST_FAN)}
    ctx, _ = _make_ctx(hass, coordinator_data=None, adapters=adapters, lung_sub=None)

    captured: dict[str, Any] = {}

    def _fake_serialize(
        _hass: HomeAssistant, adapter: Any, **kwargs: Any
    ) -> ActuatorOverviewDevice:
        captured.update(kwargs)
        return _make_device_row(
            actuator_id=adapter.actuator_id,
            entity_id="fan.ex",
            role="exhaust_fan",
            name="Exhaust",
        )

    with patch.object(st, "_serialize_device_row", side_effect=_fake_serialize):
        chips = st._build_climate_actuator_chips(ctx, now_utc=_NOW_UTC)

    assert len(chips) == 1
    assert captured["cmd"] is None
    assert captured["lung_subentry_id"] is None
    assert captured["relevant_limit_ids"] == frozenset()
    assert captured["capacity_by_role"] == {}


def test_build_lung_room_context_edge_cases_and_room_name_fallbacks() -> None:
    """Lung-room context sanitizes non-finite/overflow/-0.0 values and never emits ``'None'``."""
    hass, _ = _make_hass()

    # 1) No lung room subentry -> None
    ctx_none, _ = _make_ctx(hass, lung_sub=None)
    assert st._build_lung_room_context(ctx_none, nav=ctx_none.nav_paths()) is None

    # 2) Cold boot (data is None) + CONF_ROOM_NAME=None -> falls back to trimmed subentry title
    lung_sub_none_name = make_subentry(
        subentry_id="lr_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="  Cellar  ",
        data={CONF_ROOM_NAME: None},
    )
    ctx_cold, _ = _make_ctx(
        hass,
        coordinator_data=None,
        lung_sub=lung_sub_none_name,
        entity_lookup={("lung_room_status", "lr_1"): "   "},
    )
    cold_lr = st._build_lung_room_context(ctx_cold, nav=ctx_cold.nav_paths())
    assert cold_lr is not None
    assert cold_lr["room_name"] == "Cellar"
    assert cold_lr["temp_c"] is None
    assert cold_lr["rh_pct"] is None
    assert cold_lr["moisture_delta_g_m3"] is None
    assert cold_lr["cooling_feasible"] is None
    assert cold_lr["drying_feasible"] is None
    assert cold_lr["status_entity_id"] is None
    assert_matches_typeddict(cold_lr, StatusLungRoomContext, label="lung_room_cold")

    # 3) Blank room name + blank title -> ""; non-finite & subtraction overflow fail closed
    lung_sub_blank = make_subentry(
        subentry_id="lr_2",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="   ",
        data={CONF_ROOM_NAME: "   "},
    )
    overflow_data = _make_data(
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 60.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, float("nan"), float("inf")),
        growbox_metrics=_make_metrics(absolute_humidity_g_m3=1e308),
        lung_room_metrics=_make_metrics(absolute_humidity_g_m3=-1e308),
    )
    ctx_overflow, _ = _make_ctx(
        hass,
        coordinator_data=overflow_data,
        lung_sub=lung_sub_blank,
        entity_lookup={("lung_room_status", "lr_2"): "sensor.lr_status"},
    )
    overflow_lr = st._build_lung_room_context(ctx_overflow, nav=ctx_overflow.nav_paths())
    assert overflow_lr is not None
    assert overflow_lr["room_name"] == ""
    assert overflow_lr["temp_c"] is None
    assert overflow_lr["rh_pct"] is None
    assert overflow_lr["moisture_delta_g_m3"] is None
    assert overflow_lr["cooling_feasible"] is None
    assert overflow_lr["drying_feasible"] is None
    assert overflow_lr["status_entity_id"] == "sensor.lr_status"
    assert_matches_typeddict(overflow_lr, StatusLungRoomContext, label="lung_room_overflow")

    # 4) Negative zero normalization (-0.04 -> +0.0) and below-Magnus-pole temp axis unknown
    pole_data = _make_data(
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, -250.0, -0.04),
        growbox_metrics=_make_metrics(absolute_humidity_g_m3=10.0),
        lung_room_metrics=_make_metrics(absolute_humidity_g_m3=10.04),
    )
    ctx_pole, _ = _make_ctx(
        hass,
        coordinator_data=pole_data,
        lung_sub=make_subentry(
            subentry_id="lr_3",
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="T",
            data={CONF_ROOM_NAME: "  Polar Room  "},
        ),
    )
    pole_lr = st._build_lung_room_context(ctx_pole, nav=ctx_pole.nav_paths())
    assert pole_lr is not None
    assert pole_lr["room_name"] == "Polar Room"
    assert pole_lr["temp_c"] == -250.0
    assert pole_lr["rh_pct"] == 0.0
    assert math.copysign(1.0, pole_lr["rh_pct"]) == 1.0
    assert pole_lr["moisture_delta_g_m3"] == 0.0
    assert math.copysign(1.0, pole_lr["moisture_delta_g_m3"]) == 1.0
    assert pole_lr["cooling_feasible"] is None
    assert pole_lr["drying_feasible"] is None
    assert_matches_typeddict(pole_lr, StatusLungRoomContext, label="lung_room_pole")

    # 5) Normal cool/dry room -> both axes known and feasible
    good_data = _make_data(
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 65.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 45.0),
        growbox_metrics=_make_metrics(absolute_humidity_g_m3=15.8),
        lung_room_metrics=_make_metrics(absolute_humidity_g_m3=7.6),
    )
    ctx_good, _ = _make_ctx(
        hass,
        coordinator_data=good_data,
        lung_sub=make_subentry(
            subentry_id="lr_4", subentry_type=SUBENTRY_TYPE_LUNG_ROOM, title="Room"
        ),
    )
    good_lr = st._build_lung_room_context(ctx_good, nav=ctx_good.nav_paths())
    assert good_lr is not None
    assert good_lr["temp_c"] == 19.5
    assert good_lr["rh_pct"] == 45.0
    assert good_lr["moisture_delta_g_m3"] == 8.2
    assert good_lr["cooling_feasible"] is True
    assert good_lr["drying_feasible"] is True
    assert_matches_typeddict(good_lr, StatusLungRoomContext, label="lung_room_good")


def test_build_carbon_filter_alert_thresholds_and_entity_normalization() -> None:
    """AKF helper omits non-replace states and formats warning/error replacement payloads."""
    hass, _ = _make_hass()
    akf_data: dict[str, object] = {
        CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
        CONF_CARBON_FILTER_INSTALLED: True,
    }

    # No exhaust/AKF -> None
    ctx_no_akf, _ = _make_ctx(hass)
    assert (
        st._build_carbon_filter_alert(
            ctx_no_akf,
            counters=PersistentCounters(carbon_filter_wear_hours=8500.0),
            journal_path="/kraut-control/j",
        )
        is None
    )

    # Below replace threshold (85% -> "warning", not "replace") -> None
    ctx_warn_only, _ = _make_ctx(hass, entry_data=akf_data)
    assert (
        st._build_carbon_filter_alert(
            ctx_warn_only,
            counters=PersistentCounters(carbon_filter_wear_hours=6800.0),
            journal_path="/kraut-control/j",
        )
        is None
    )

    # 99.6% wear -> replace + warning + blank entity_id normalized to None
    ctx_replace, _ = _make_ctx(
        hass,
        language="en",
        entry_data=akf_data,
        entity_lookup={("carbon_filter_wear_hours", None): "  "},
    )
    warn_alert = st._build_carbon_filter_alert(
        ctx_replace,
        counters=PersistentCounters(carbon_filter_wear_hours=7968.0),
        journal_path="/kraut-control/j",
    )
    assert warn_alert is not None
    assert warn_alert["status"] == "replace"
    assert warn_alert["severity"] == "warning"
    assert warn_alert["entity_id"] is None
    assert "(99%)" in warn_alert["detail"]
    assert_matches_typeddict(warn_alert, StatusCarbonFilterAlert, label="akf_warn")

    # 102% overdue -> replace + error + enabled entity_id preserved
    ctx_overdue, _ = _make_ctx(
        hass,
        language="de",
        entry_data=akf_data,
        entity_lookup={("carbon_filter_wear_hours", None): "sensor.tent_akf_hours"},
    )
    err_alert = st._build_carbon_filter_alert(
        ctx_overdue,
        counters=PersistentCounters(carbon_filter_wear_hours=8160.0),
        journal_path="/kraut-control/j",
    )
    assert err_alert is not None
    assert err_alert["severity"] == "error"
    assert err_alert["entity_id"] == "sensor.tent_akf_hours"
    assert "(102\u00a0%)" in err_alert["detail"]
    assert_matches_typeddict(err_alert, StatusCarbonFilterAlert, label="akf_err")


def test_build_status_telemetry_response_not_found() -> None:
    """Not-found returns minimal typed payload matching ``StatusTelemetryPayload``."""
    hass, _ = _make_hass()
    with patch.object(st, "resolve_widget_context", return_value=(None, "de", "Nicht gefunden")):
        payload = st.build_status_telemetry_response(hass, growbox="Ghost", language="de")

    assert payload == {"found": False, "language": "de", "empty_message": "Nicht gefunden"}
    assert_matches_typeddict(payload, StatusTelemetryPayload, label="not_found")


def test_build_status_telemetry_response_fanless_and_unknown_limiting_factor() -> None:
    """Fanless tent skips controller config build; unrecognized limiting factors clamp to optimal."""
    hass, _ = _make_hass()
    data = _make_data(
        growbox_metrics=_make_metrics(),
        stability_breakdown=StabilityBreakdown(
            instant_score=90.0,
            temp_penalty=0.0,
            vpd_penalty=0.0,
            mold_penalty=0.0,
            limiting_factor="unexpected_factor",
        ),
    )
    ctx, build_cfg_mock = _make_ctx(
        hass,
        coordinator_data=data,
        entry_options={
            # Blank/non-string optional entity IDs must be ignored cleanly via opt_str.
            CONF_CO2_SENSOR: "   ",
            CONF_POWER_SENSOR: 123,
            CONF_TENT_DOOR_SENSOR: "",
        },
        entity_lookup={("stability_score", None): "  sensor.tent_stability  "},
    )

    with (
        patch.object(st, "resolve_widget_context", return_value=(ctx, "en", "")),
        patch.object(st, "build_active_growbox_alerts", return_value=[]),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=_NOW_UTC,
        ),
    ):
        payload = st.build_status_telemetry_response(hass, growbox="Unit Tent", language="en")

    build_cfg_mock.assert_not_called()
    assert payload["found"] is True
    assert payload["limiting_factor"] == "optimal"
    assert payload["stability_entity_id"] == "sensor.tent_stability"
    assert payload["quiet_hours_active"] is False
    assert payload["quiet_hours_entity_id"] is None
    assert "co2_ppm" not in payload
    assert "live_power_w" not in payload
    assert "door_open" not in payload
    assert "lung_room" not in payload
    assert "carbon_filter_replace" not in payload
    assert_matches_typeddict(payload, StatusTelemetryPayload, label="fanless")


@pytest.mark.parametrize(
    ("raw_state", "stale", "expected_ppm", "expected_unavail"),
    [
        ("-50", False, None, True),
        ("-0.1", False, None, True),
        ("-0.0", False, 0, False),
        ("0", False, 0, False),
        ("680.4", False, 680, False),
        ("680.6", False, 681, False),
        ("nan", False, None, True),
        ("inf", False, None, True),
        (STATE_UNAVAILABLE, False, None, True),
        ("750", True, None, True),
    ],
)
def test_cold_boot_co2_rejects_negative_non_finite_and_stale_readings(
    raw_state: str,
    stale: bool,
    expected_ppm: int | None,
    expected_unavail: bool,
) -> None:
    """Cold-boot CO2 readout enforces non-negative finite plausibility and staleness bounds."""
    hass, states = _make_hass()
    reported_at = _NOW_UTC - timedelta(hours=2) if stale else _NOW_UTC
    states.set("sensor.co2", raw_state, last_reported=reported_at)
    states.set("binary_sensor.door", STATE_ON)

    ctx, _ = _make_ctx(
        hass,
        coordinator_data=None,
        entry_options={
            CONF_CO2_SENSOR: "  sensor.co2  ",
            CONF_TENT_DOOR_SENSOR: "  binary_sensor.door  ",
        },
        entity_lookup={("canopy_co2", None): "   "},
    )

    with (
        patch.object(st, "resolve_widget_context", return_value=(ctx, "en", "")),
        patch.object(st, "build_active_growbox_alerts", return_value=[]),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=_NOW_UTC,
        ),
    ):
        payload = st.build_status_telemetry_response(hass, growbox="Unit Tent", language="en")

    assert payload["co2_ppm"] == expected_ppm
    assert payload["co2_unavailable"] is expected_unavail
    # Blank canopy_co2 registry lookup falls back cleanly to trimmed CONF_CO2_SENSOR.
    assert payload["co2_entity_id"] == "sensor.co2"
    assert payload["door_open"] is True
    assert payload["door_entity_id"] == "binary_sensor.door"
    assert_matches_typeddict(payload, StatusTelemetryPayload, label=f"cold_co2_{raw_state}")


@pytest.mark.parametrize(
    ("raw_co2", "expected_ppm", "expected_unavail"),
    [
        (-10.0, None, True),
        (float("nan"), None, True),
        (float("inf"), None, True),
        (float("-inf"), None, True),
        (cast(Any, 10**400), None, True),
        (cast(Any, True), None, True),
        (-0.0, 0, False),
        (812.6, 813, False),
    ],
)
def test_warm_tick_co2_sanitization_prevents_round_errors(
    raw_co2: float | None,
    expected_ppm: int | None,
    expected_unavail: bool,
) -> None:
    """Warm-tick CO2 path rejects negative/non-finite/overflow/bool snapshot values safely."""
    hass, _ = _make_hass()
    data = _make_data(
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, co2_ppm=raw_co2, contact_open=False),
        growbox_metrics=_make_metrics(),
    )
    ctx, _ = _make_ctx(
        hass,
        coordinator_data=data,
        entry_options={
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door",
        },
        entity_lookup={("canopy_co2", None): "sensor.tent_canopy_co2"},
    )

    with (
        patch.object(st, "resolve_widget_context", return_value=(ctx, "en", "")),
        patch.object(st, "build_active_growbox_alerts", return_value=[]),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=_NOW_UTC,
        ),
    ):
        payload = st.build_status_telemetry_response(hass, growbox="Unit Tent", language="en")

    assert payload["co2_ppm"] == expected_ppm
    assert payload["co2_unavailable"] is expected_unavail
    assert payload["co2_entity_id"] == "sensor.tent_canopy_co2"
    assert payload["door_open"] is False
    assert_matches_typeddict(payload, StatusTelemetryPayload, label="warm_co2")


@pytest.mark.parametrize(
    ("live_power", "expected_w", "expected_unavail", "expected_eid"),
    [
        (
            LiveGrowboxPower(-0.0, "  sensor.pwr  ", False, ["sensor.pwr"]),
            0.0,
            False,
            "sensor.pwr",
        ),
        (
            LiveGrowboxPower(341.7, "sensor.pwr", False, ["sensor.pwr"]),
            342.0,
            False,
            "sensor.pwr",
        ),
        (
            LiveGrowboxPower(-15.0, "sensor.pwr", False, ["sensor.pwr"]),
            None,
            True,
            "sensor.pwr",
        ),
        (
            LiveGrowboxPower(float("nan"), "sensor.pwr", False, ["sensor.pwr"]),
            None,
            True,
            "sensor.pwr",
        ),
        (
            LiveGrowboxPower(float("inf"), "sensor.pwr", False, ["sensor.pwr"]),
            None,
            True,
            "sensor.pwr",
        ),
        (
            LiveGrowboxPower(cast(Any, 10**400), "sensor.pwr", False, ["sensor.pwr"]),
            None,
            True,
            "sensor.pwr",
        ),
        (
            LiveGrowboxPower(120.0, "   ", True, ["sensor.pwr"]),
            None,
            True,
            None,
        ),
    ],
)
def test_live_power_sanitization_and_unavailability_consistency(
    live_power: LiveGrowboxPower,
    expected_w: float | None,
    expected_unavail: bool,
    expected_eid: str | None,
) -> None:
    """Live power rejects negative/non-finite/overflow values, normalizes ``-0.0``, and keeps flags consistent."""
    hass, _ = _make_hass()
    ctx, _ = _make_ctx(hass, coordinator_data=None)

    with (
        patch.object(st, "resolve_widget_context", return_value=(ctx, "en", "")),
        patch.object(st, "build_active_growbox_alerts", return_value=[]),
        patch.object(st, "compute_live_growbox_power_watts", return_value=live_power),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=_NOW_UTC,
        ),
    ):
        payload = st.build_status_telemetry_response(hass, growbox="Unit Tent", language="en")

    assert payload["live_power_w"] == expected_w
    if expected_w == 0.0:
        assert payload["live_power_w"] is not None
        assert math.copysign(1.0, payload["live_power_w"]) == 1.0
    assert payload["live_power_unavailable"] is expected_unavail
    assert payload["live_power_entity_id"] == expected_eid
    assert_matches_typeddict(payload, StatusTelemetryPayload, label="live_power")


def test_full_payload_quiet_hours_akf_lung_room_and_canopy_sensor_loss() -> None:
    """Full response wires quiet hours, AKF replacement, lung room, and canopy-sensor unavailability."""
    hass, states = _make_hass()
    states.set("sensor.canopy_t", STATE_UNAVAILABLE)
    states.set("sensor.canopy_h", STATE_UNKNOWN)

    entry_data: dict[str, object] = {
        CONF_DEVICE_BINDINGS: [
            {"role": "exhaust_fan", "control": "fan.ex"},
            {"role": "grow_light", "control": "light.led"},
        ],
        CONF_CARBON_FILTER_INSTALLED: True,
    }
    data = _make_data(
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 60.0, co2_ppm=700.0, contact_open=True),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
        growbox_metrics=_make_metrics(air_temp_c=25.0, rh_pct=60.0, absolute_humidity_g_m3=13.8),
        lung_room_metrics=_make_metrics(air_temp_c=20.0, rh_pct=45.0, absolute_humidity_g_m3=7.8),
        counters=PersistentCounters(
            stability_score_ema=93.2,
            run_stability_hours=20.0,
            run_stability_sum_hours=1800.0,
            carbon_filter_wear_hours=8040.0,
        ),
    )
    cfg = ControllerConfig(
        quiet_hours_enabled=True,
        quiet_hours_start=time(22, 0),
        quiet_hours_end=time(7, 0),
    )
    lung_sub = make_subentry(
        subentry_id="lr_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Grow Room",
        data={CONF_ROOM_NAME: "Grow Room"},
    )
    ctx, build_cfg_mock = _make_ctx(
        hass,
        entry_data=entry_data,
        entry_options={
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door",
        },
        coordinator_data=data,
        lung_sub=lung_sub,
        controller_config=cfg,
        entity_lookup={
            ("canopy_temperature", None): "sensor.canopy_t",
            ("canopy_humidity", None): "sensor.canopy_h",
            ("stability_score", None): "sensor.stability",
            ("quiet_hours_enabled", None): "switch.quiet_hours",
            ("canopy_co2", None): "sensor.canopy_co2",
            ("carbon_filter_wear_hours", None): "sensor.akf_wear",
            ("lung_room_status", "lr_1"): "sensor.lr_status",
        },
    )

    with (
        patch.object(st, "resolve_widget_context", return_value=(ctx, "en", "")),
        patch.object(st, "build_active_growbox_alerts", return_value=[]),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.utcnow",
            return_value=_NOW_UTC,
        ),
        patch(
            "custom_components.kraut_control.frontend.widgets.status_telemetry.dt_util.as_local",
            return_value=_NOW_UTC,
        ),
    ):
        payload = st.build_status_telemetry_response(hass, growbox="Unit Tent", language="en")

    build_cfg_mock.assert_called_once()
    assert payload["found"] is True
    assert payload["stability_current_pct"] is None
    assert payload["stability_level"] == "poor"
    assert payload["limiting_factor"] == "sensor_unavailable"
    assert payload["quiet_hours_active"] is True
    assert payload["quiet_hours_entity_id"] == "switch.quiet_hours"
    assert payload["co2_ppm"] == 700
    assert payload["co2_unavailable"] is False
    assert payload["door_open"] is True
    assert payload["carbon_filter_replace"] is not None
    assert payload["carbon_filter_replace"]["severity"] == "error"
    assert payload["lung_room"] is not None
    assert payload["lung_room"]["room_name"] == "Grow Room"
    assert payload["lung_room"]["moisture_delta_g_m3"] == 6.0
    assert_matches_typeddict(payload, StatusTelemetryPayload, label="full_payload")
