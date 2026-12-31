"""Unit tests for coordinator device fault aggregation and normalization."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone
from types import MappingProxyType

from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.coercion import safe_ensure_utc
from custom_components.kraut_control.const import (
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import faults as faults_mod
from custom_components.kraut_control.coordinator.faults import collect_device_fault_details
from custom_components.kraut_control.engine import (
    ControllerStatus,
    FusedChannelResult,
    PersistentCounters,
    PriorityTier,
    TickResult,
)
from custom_components.kraut_control.engine.models import SafetyEvent

from ._stubs import StubAdapter, make_subentry

_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


@dataclass(slots=True)
class _StubArbiter:
    unavailable: tuple[str, ...] = ()
    failed: tuple[str, ...] = ()
    mismatch: bool = False
    queried: bool = False

    def unavailable_room_entities(self, room_key: str | None) -> Sequence[str]:
        self.queried = True
        return self.unavailable

    def failed_room_entities(self, room_key: str | None) -> Sequence[str]:
        self.queried = True
        return self.failed

    def has_config_mismatch(self, room_key: str | None) -> bool:
        self.queried = True
        return self.mismatch


def _healthy_channel(*sensor_ids: str) -> FusedChannelResult:
    return FusedChannelResult(
        value=24.0,
        active_sensor_ids=sensor_ids,
        degraded=False,
    )


def _tick_result(
    *,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    safety_events: tuple[SafetyEvent, ...] = (),
) -> TickResult:
    return TickResult(
        status=status,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=_NOW + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )


def _set_state_with_age(
    hass: HomeAssistant,
    entity_id: str,
    value: str,
    *,
    now_utc: datetime,
    age_seconds: float,
) -> None:
    hass.states.async_set(entity_id, value)
    state = hass.states.get(entity_id)
    assert state is not None
    ts = now_utc - timedelta(seconds=age_seconds)
    state.last_reported = ts
    state.last_updated = ts


def _make_entry(
    *,
    data: dict[str, object] | None = None,
    options: dict[str, object] | None = None,
    subentries: Sequence[ConfigSubentry] = (),
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Fault Test Tent",
        data=data or {},
        options=options or {},
    )
    if subentries:
        entry.subentries = {sub.subentry_id: sub for sub in subentries}
    return entry


def test_public_exports_and_startup_grace_short_circuit(hass: HomeAssistant) -> None:
    """Startup grace suppresses all fault checks without querying the room arbiter."""
    assert faults_mod.__all__ == (
        "DeviceFaultDetail",
        "collect_device_fault_details",
    )
    assert isinstance(faults_mod._STALE_SUBENTRY_SENSOR_SPECS, MappingProxyType)

    entry = _make_entry(options={CONF_LEAK_SENSOR: "binary_sensor.missing_leak"})
    arbiter = _StubArbiter(
        unavailable=("switch.room_dehum",),
        failed=("switch.room_hum",),
        mismatch=True,
    )
    adapters = {
        "fan.exh": StubAdapter(
            watched_entity_ids=("fan.exh",),
            last_dispatch_failed=True,
            mode_conflict=True,
        )
    }
    reasons, entities, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=adapters,
        domain_arbiter=arbiter,
        room_key="cellar",
        lung_sub=make_subentry(
            subentry_id="lr1",
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            data={CONF_ROOM_TEMP_SENSORS: ["sensor.missing_rt"]},
            title="lr1",
        ),
        temp_res=FusedChannelResult(
            value=None, unavailable_sensor_ids=("sensor.t1",), degraded=True
        ),
        rh_res=FusedChannelResult(value=None, unavailable_sensor_ids=("sensor.h1",), degraded=True),
        result=_tick_result(status=ControllerStatus.FAULT_EMPTY_TANK),
        in_startup_grace=True,
        room_power_fault_entities=("switch.room_dehum",),
        now_utc=_NOW,
    )
    assert reasons == ()
    assert entities == ()
    assert arbiter.queried is False


def test_healthy_tick_and_none_now_utc_produce_no_faults(hass: HomeAssistant) -> None:
    """Healthy sensors, adapters, and rooms yield empty fault tuples (including now_utc=None)."""
    _set_state_with_age(hass, "sensor.t1", "24.0", now_utc=_NOW, age_seconds=10.0)
    _set_state_with_age(hass, "sensor.h1", "55.0", now_utc=_NOW, age_seconds=10.0)
    _set_state_with_age(hass, "sensor.rt1", "21.0", now_utc=_NOW, age_seconds=5000.0)
    _set_state_with_age(hass, "sensor.vwc1", "45.0", now_utc=_NOW, age_seconds=5000.0)
    hass.states.async_set("fan.exh", "on")

    lung_sub = make_subentry(
        subentry_id="lr1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        data={CONF_ROOM_TEMP_SENSORS: ["sensor.rt1"]},
        title="lr1",
    )
    irr_sub = make_subentry(
        subentry_id="z1",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        data={CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc1"},
        title="z1",
    )
    entry = _make_entry(
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
        subentries=(lung_sub, irr_sub),
    )

    reasons, entities, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={"fan.exh": StubAdapter(watched_entity_ids=("fan.exh",))},
        domain_arbiter=_StubArbiter(),
        room_key="cellar",
        lung_sub=lung_sub,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=None,
    )
    assert reasons == ()
    assert entities == ()


def test_entity_id_iterable_and_utc_normalization_guards() -> None:
    """Verify entity normalization, bare-str/corrupt-iterable guards, and UTC overflow handling."""
    assert faults_mod._normalize_entity_id(None) is None
    assert faults_mod._normalize_entity_id(42) is None
    assert faults_mod._normalize_entity_id("   ") is None
    assert faults_mod._normalize_entity_id("  Sensor.Temp_1  ") == "sensor.temp_1"
    assert faults_mod._normalize_entity_id("  cooler:Climate.Split  ") == "climate.split"

    # Bare string is normalized as a single entity ID rather than iterated char-by-char.
    assert faults_mod._canonical_entity_ids("  Sensor.Room_T  ") == ("sensor.room_t",)
    assert faults_mod._canonical_entity_ids("   ") == ()
    assert faults_mod._canonical_entity_ids(None) == ()
    assert faults_mod._canonical_entity_ids(123) == ()
    assert faults_mod._canonical_entity_ids(b"sensor.room_t") == ()
    assert faults_mod._canonical_entity_ids(bytearray(b"sensor.room_t")) == ()
    assert faults_mod._canonical_entity_ids({"sensor.room_t": 1}) == ()
    assert faults_mod._canonical_entity_ids(
        ["", "   ", None, 99, "  Sensor.A  ", "sensor.a", "heater:Climate.B", "climate.b"]
    ) == ("sensor.a", "climate.b")

    assert safe_ensure_utc(None) is None
    assert safe_ensure_utc(datetime(2026, 6, 15, 12, 0)) == _NOW
    plus_two = datetime(2026, 6, 15, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    assert safe_ensure_utc(plus_two) == _NOW
    overflow_dt = datetime.max.replace(tzinfo=timezone(timedelta(hours=-5)))
    assert safe_ensure_utc(overflow_dt) is None


def test_fused_channel_faults_degraded_stale_outliers_and_probe_spread(
    hass: HomeAssistant,
) -> None:
    """Fused channel faults deduplicate reasons/entities and preserve canonical ordering."""
    entry = _make_entry()
    arbiter = _StubArbiter()

    # 1) Degraded with no probe IDs (e.g. zero probes configured) emits only sensor_degraded.
    r_empty, e_empty, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=FusedChannelResult(value=None, degraded=True),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
    )
    assert r_empty == ("sensor_degraded",)
    assert e_empty == ()

    # 2) Blank-only IDs on a non-degraded channel emit nothing.
    r_blank, e_blank, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=FusedChannelResult(value=None, stale_sensor_ids=("   ",), degraded=False),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
    )
    assert r_blank == ()
    assert e_blank == ()

    # 3) Full mix: unavailable, stale, outlier, and probe spread across both channels.
    r_mix, e_mix, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=arbiter,
        room_key=None,
        lung_sub=None,
        temp_res=FusedChannelResult(
            value=25.0,
            active_sensor_ids=("  Sensor.T_A  ", "sensor.t_b"),
            unavailable_sensor_ids=("Sensor.T_Unavail", "sensor.t_unavail"),
            stale_sensor_ids=("sensor.t_stale",),
            rejected_outlier_ids=("sensor.t_out",),
            probe_spread_detected=True,
            degraded=True,
        ),
        rh_res=FusedChannelResult(
            value=55.0,
            active_sensor_ids=("sensor.h_a", "sensor.h_b"),
            rejected_outlier_ids=("sensor.h_out",),
            probe_spread_detected=True,
            degraded=False,
        ),
        result=_tick_result(),
        in_startup_grace=False,
    )
    assert r_mix == ("sensor_degraded", "sensor_stale", "sensor_probe_spread")
    assert e_mix == (
        "sensor.t_unavail",
        "sensor.t_stale",
        "sensor.t_out",
        "sensor.h_out",
        "sensor.t_a",
        "sensor.t_b",
        "sensor.h_a",
        "sensor.h_b",
    )


def test_adapter_faults_unavailable_failed_dispatch_and_mode_conflict(
    hass: HomeAssistant,
) -> None:
    """Adapters report unavailable entities, failed writes, and role-stripped mode conflicts."""
    hass.states.async_set("fan.ok", "on")
    hass.states.async_set("switch.unknown_pwr", STATE_UNKNOWN)
    hass.states.async_set("number.uis_speed", "5")
    hass.states.async_set("climate.dual_split", "cool")
    hass.states.async_set("fan.uis_ws", "on")

    adapters = {
        "fan.ok": StubAdapter(
            watched_entity_ids=("  Fan.OK  ", "switch.unknown_pwr", "fan.missing", "fan.missing"),
            last_dispatch_failed=True,
        ),
        "cooler:climate.empty_watched": StubAdapter(
            watched_entity_ids=(),
            last_dispatch_failed=True,
        ),
        "number.uis_speed": StubAdapter(
            watched_entity_ids=("number.uis_speed",),
            mode_entity_id="  Select.UIS_Mode  ",
            mode_conflict=True,
        ),
        "cooler:climate.dual_split": StubAdapter(
            watched_entity_ids=("climate.dual_split",),
            mode_entity_id=None,
            mode_conflict=True,
        ),
        "fan.uis_ws": StubAdapter(
            watched_entity_ids=("fan.uis_ws",),
            mode_entity_id="   ",
            mode_conflict=True,
        ),
        "   ": StubAdapter(
            watched_entity_ids=(),
            mode_entity_id=None,
            mode_conflict=True,
        ),
    }

    reasons, entities, _ = collect_device_fault_details(
        hass,
        entry=_make_entry(),
        adapters=adapters,
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
    )
    assert reasons == (
        "actuator_unavailable",
        "actuator_command_failed",
        "controller_mode_conflict",
    )
    assert entities == (
        "switch.unknown_pwr",
        "fan.missing",
        "fan.ok",
        "climate.empty_watched",
        "select.uis_mode",
        "climate.dual_split",
        "fan.uis_ws",
    )


def test_lung_room_sensor_guards_arbiter_and_room_power_faults(hass: HomeAssistant) -> None:
    """Lung-room sensor iteration guards corrupt shapes, normalizes IDs, and deduplicates faults."""
    _set_state_with_age(hass, "sensor.room_fresh", "21.0", now_utc=_NOW, age_seconds=60.0)
    _set_state_with_age(
        hass,
        "sensor.room_stale",
        "21.0",
        now_utc=_NOW,
        age_seconds=DEFAULT_SENSOR_STALENESS_SECONDS + 120.0,
    )
    hass.states.async_set("sensor.room_unavail", STATE_UNAVAILABLE)

    # 1) Bare string sensor value and corrupt non-list humidity value (dict/bytes/int/None).
    for corrupt_rh in (b"sensor.bad_bytes", bytearray(b"sensor.bad"), {"sensor.dict_key": 1}, 42):
        lung_bare = make_subentry(
            subentry_id="lr_bare",
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            data={
                CONF_ROOM_TEMP_SENSORS: "  Sensor.Room_Stale  ",
                CONF_ROOM_HUMIDITY_SENSORS: corrupt_rh,
            },
            title="lr_bare",
        )
        # Non-UTC timezone offset normalizes via ensure_utc so staleness compares accurately.
        now_cest = _NOW.astimezone(timezone(timedelta(hours=2)))
        reasons, entities, _ = collect_device_fault_details(
            hass,
            entry=_make_entry(subentries=(lung_bare,)),
            adapters={},
            domain_arbiter=_StubArbiter(),
            room_key="cellar",
            lung_sub=lung_bare,
            temp_res=_healthy_channel("sensor.t1"),
            rh_res=_healthy_channel("sensor.h1"),
            result=_tick_result(),
            in_startup_grace=False,
            now_utc=now_cest,
        )
        assert reasons == ("lung_room_sensor_stale",)
        assert entities == ("sensor.room_stale",)

    # 2) Duplicate sensors across temp/humidity lists, blanks, arbiter faults, and role-prefixed
    #    room power faults.
    lung_multi = make_subentry(
        subentry_id="lr_multi",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        data={
            CONF_ROOM_TEMP_SENSORS: [
                "",
                "   ",
                None,
                "  Sensor.Room_Fresh  ",
                "Sensor.Room_Unavail",
                "sensor.room_unavail",
            ],
            CONF_ROOM_HUMIDITY_SENSORS: [
                "sensor.room_unavail",
                "  Sensor.Room_Stale  ",
            ],
        },
        title="lr_multi",
    )
    arbiter = _StubArbiter(
        unavailable=("  Switch.Room_Hum  ", "", "switch.room_hum"),
        failed=("cooler:Climate.Room_AC", "   "),
        mismatch=True,
    )
    reasons, entities, _ = collect_device_fault_details(
        hass,
        entry=_make_entry(subentries=(lung_multi,)),
        adapters={},
        domain_arbiter=arbiter,
        room_key="cellar",
        lung_sub=lung_multi,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        room_power_fault_entities=(
            "   ",
            "cooler:Climate.Room_Power",
            "heater:climate.room_power",
        ),
        now_utc=datetime(2026, 6, 15, 12, 0),  # naive UTC timestamp
    )
    assert reasons == (
        "lung_room_sensor_unavailable",
        "lung_room_sensor_stale",
        "lung_room_actuator_unavailable",
        "actuator_command_failed",
        "lung_room_config_mismatch",
        "lung_room_actuator_no_power",
    )
    assert entities == (
        "sensor.room_unavail",
        "sensor.room_stale",
        "switch.room_hum",
        "climate.room_ac",
        "climate.room_power",
    )

    # 3) Blank-only room_power_fault_entities must not emit a spurious fault reason.
    r_blank_pf, e_blank_pf, _ = collect_device_fault_details(
        hass,
        entry=_make_entry(),
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        room_power_fault_entities=("", "   "),
        now_utc=_NOW,
    )
    assert r_blank_pf == ()
    assert e_blank_pf == ()


def test_referenced_sensors_dedup_monitor_only_and_auxiliary_isolation(
    hass: HomeAssistant,
) -> None:
    """Referenced control sensors sort deterministically while skipping classified/monitor/aux IDs."""
    hass.states.async_set("sensor.t1_ok", "24.0")
    hass.states.async_set("sensor.h1_ok", "55.0")
    hass.states.async_set("sensor.t_already", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.mon_probe", STATE_UNAVAILABLE)
    hass.states.async_set("binary_sensor.door_bad", STATE_UNAVAILABLE)
    hass.states.async_set("binary_sensor.leak_bad", STATE_UNAVAILABLE)
    hass.states.async_set("binary_sensor.win_bad", STATE_UNAVAILABLE)
    hass.states.async_set("weather.aux_home", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.aux_outdoor_rh", STATE_UNAVAILABLE)
    hass.states.async_set("camera.aux_cam", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.jar_unavail_rh", STATE_UNAVAILABLE)

    lung_sub = make_subentry(
        subentry_id="lr1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        data={
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt_bad"],
            CONF_WINDOW_SENSORS: ["  Binary_Sensor.Win_Bad  "],
        },
        title="lr1",
    )
    jar_sub = make_subentry(
        subentry_id="jar1",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        data={CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_unavail_rh"},
        title="jar1",
    )
    entry = _make_entry(
        data={
            CONF_TEMP_SENSORS: ["Sensor.T1_Ok", "Sensor.T_Already", "Sensor.Mon_Probe"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1_ok"],
        },
        options={
            CONF_LEAK_SENSOR: "Binary_Sensor.Leak_Bad",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door_bad",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.aux_home",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.aux_outdoor_rh",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.aux_cam"}],
        },
        subentries=(lung_sub, jar_sub),
    )

    reasons, entities, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key="cellar",
        lung_sub=lung_sub,
        temp_res=FusedChannelResult(
            value=24.0,
            active_sensor_ids=("sensor.t1_ok",),
            unavailable_sensor_ids=("sensor.t_already",),
            monitor_only_sensor_ids=("  Sensor.Mon_Probe  ",),
            degraded=True,
        ),
        rh_res=_healthy_channel("sensor.h1_ok"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert reasons == (
        "sensor_degraded",
        "lung_room_sensor_unavailable",
        "sensor_unavailable",
    )
    assert entities == (
        "sensor.t_already",
        "sensor.rt_bad",
        "binary_sensor.door_bad",
        "binary_sensor.leak_bad",
        "binary_sensor.win_bad",
    )


def test_optional_and_subentry_stale_sensor_faults(hass: HomeAssistant) -> None:
    """Frozen IR leaf, PPFD, CO2, VWC, EC, pH, water-temp, and curing probes surface sensor_stale."""
    mid_stale_age = DEFAULT_SENSOR_STALENESS_SECONDS + 300.0
    jar_stale_age = DEFAULT_CURING_SENSOR_STALENESS_SECONDS + 300.0

    # Set all optional + irrigation probes past 1h staleness, curing jars still within 2h window.
    for eid in (
        "sensor.ir_leaf",
        "sensor.ppfd",
        "sensor.co2",
        "sensor.z_a_vwc",
        "sensor.shared_ec",
        "sensor.z_b_ph",
        "sensor.z_b_wtemp",
        "sensor.mon_co2_ignored",
        "sensor.jar_shared_with_opt",
    ):
        _set_state_with_age(hass, eid, "20.0", now_utc=_NOW, age_seconds=mid_stale_age)
    _set_state_with_age(hass, "sensor.jar_rh", "62.0", now_utc=_NOW, age_seconds=mid_stale_age)
    _set_state_with_age(hass, "sensor.jar_temp", "19.0", now_utc=_NOW, age_seconds=mid_stale_age)
    _set_state_with_age(hass, "sensor.fresh_vwc", "48.0", now_utc=_NOW, age_seconds=30.0)
    hass.states.async_set("sensor.jar_offline", STATE_UNAVAILABLE)

    # Deliberately insert subentries in reverse ID order to verify deterministic subentry sorting.
    irr_b = make_subentry(
        subentry_id="z_b",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        data={
            CONF_SOIL_MOISTURE_SENSOR: "sensor.fresh_vwc",
            CONF_EC_SENSOR: "  Sensor.Shared_EC  ",
            CONF_PH_SENSOR: "sensor.z_b_ph",
            CONF_WATER_TEMP_SENSOR: "sensor.z_b_wtemp",
        },
        title="z_b",
    )
    irr_a = make_subentry(
        subentry_id="z_a",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        data={
            CONF_SOIL_MOISTURE_SENSOR: "sensor.z_a_vwc",
            CONF_EC_SENSOR: "sensor.shared_ec",
        },
        title="z_a",
    )
    jar_sub = make_subentry(
        subentry_id="jar_1",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        data={
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_temp",
        },
        title="jar_1",
    )
    jar_overlap = make_subentry(
        subentry_id="jar_2",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        data={
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_shared_with_opt",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_offline",
        },
        title="jar_2",
    )
    recipe_sub = make_subentry(
        subentry_id="rec_1", subentry_type=SUBENTRY_TYPE_PHASE_RECIPE, data={}, title="rec_1"
    )
    binding_sub = make_subentry(
        subentry_id="bind_1", subentry_type=SUBENTRY_TYPE_DEVICE_BINDING, data={}, title="bind_1"
    )

    entry = _make_entry(
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "  Sensor.IR_Leaf  ",
            CONF_PPFD_SENSOR: "sensor.ppfd",
            CONF_CO2_SENSOR: "sensor.co2",
        },
        subentries=(jar_overlap, irr_b, recipe_sub, binding_sub, jar_sub, irr_a),
    )

    # 1) At 65 min age: 1h control/reservoir probes flag sensor_stale; 2h curing jars stay clear.
    #    Also confirm an already-affected sensor (sensor.ppfd) is not duplicated.
    reasons_1h, entities_1h, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=FusedChannelResult(
            value=24.0,
            active_sensor_ids=("sensor.t1",),
            unavailable_sensor_ids=("sensor.ppfd",),
            monitor_only_sensor_ids=("sensor.co2",),
            degraded=True,
        ),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert reasons_1h == ("sensor_degraded", "sensor_stale")
    assert entities_1h == (
        "sensor.ppfd",
        "sensor.ir_leaf",
        "sensor.z_a_vwc",
        "sensor.shared_ec",
        "sensor.z_b_ph",
        "sensor.z_b_wtemp",
    )

    # 2) Same sensor configured in BOTH a curing jar (7200s) and an option/irrigation probe (3600s)
    #    keeps the stricter 3600s threshold regardless of which subentry is visited first.
    overlap_entry = _make_entry(
        options={CONF_CO2_SENSOR: "sensor.jar_shared_with_opt"},
        subentries=(
            make_subentry(
                subentry_id="0_jar_first",
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                data={CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_shared_with_opt"},
                title="0_jar_first",
            ),
            make_subentry(
                subentry_id="1_irr_second",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                data={CONF_EC_SENSOR: "sensor.jar_shared_with_opt"},
                title="1_irr_second",
            ),
        ),
    )
    r_strict, e_strict, _ = collect_device_fault_details(
        hass,
        entry=overlap_entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert r_strict == ("sensor_stale",)
    assert e_strict == ("sensor.jar_shared_with_opt",)

    # Also test stricter threshold updating an existing looser entry (jar visited before irr).
    jar_then_irr_entry = _make_entry(
        subentries=(
            make_subentry(
                subentry_id="a_jar",
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                data={CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_shared_with_opt"},
                title="a_jar",
            ),
            make_subentry(
                subentry_id="b_irr",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                data={CONF_EC_SENSOR: "sensor.jar_shared_with_opt"},
                title="b_irr",
            ),
        ),
    )
    r_tight, e_tight, _ = collect_device_fault_details(
        hass,
        entry=jar_then_irr_entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert r_tight == ("sensor_stale",)
    assert e_tight == ("sensor.jar_shared_with_opt",)

    # 3) Past 2h staleness: live curing jars also flag sensor_stale while unavailable jar stays out.
    _set_state_with_age(hass, "sensor.jar_rh", "62.0", now_utc=_NOW, age_seconds=jar_stale_age)
    _set_state_with_age(hass, "sensor.jar_temp", "19.0", now_utc=_NOW, age_seconds=jar_stale_age)
    r_2h, e_2h, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=_NOW,
    )
    assert r_2h == ("sensor_stale",)
    assert "sensor.jar_rh" in e_2h
    assert "sensor.jar_temp" in e_2h
    assert "sensor.jar_offline" not in e_2h

    # 4) Overflowing now_utc skips staleness safely instead of crashing.
    r_ovf, e_ovf, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=datetime.max.replace(tzinfo=timezone(timedelta(hours=-5))),
    )
    assert r_ovf == ()
    assert e_ovf == ()


def test_safety_event_faults_and_role_prefix_stripping(hass: HomeAssistant) -> None:
    """Safety events map to fault reasons and role-stripped entities without leaking non-faults."""
    hass.states.async_set("sensor.ppfd_opt", "500.0")
    entry_bound = _make_entry(
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "  Light.Main_LED  "},
            ],
        },
        options={CONF_PPFD_SENSOR: "  Sensor.PPFD_Opt  "},
    )
    entry_unbound = _make_entry()

    # 1) Status-only FAULT_EMPTY_TANK with no safety events still surfaces empty_tank.
    r_status, e_status, _ = collect_device_fault_details(
        hass,
        entry=entry_unbound,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(status=ControllerStatus.FAULT_EMPTY_TANK),
        in_startup_grace=False,
    )
    assert r_status == ("empty_tank",)
    assert e_status == ()

    # 2) Full suite of safety events including targeted, fallback, role-prefixed, and ignored codes.
    events = (
        SafetyEvent(
            code="water_leak_detected",
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            message_key="emergency_water_leak_lockout",
        ),
        SafetyEvent(
            code="grow_light_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="grow_light_zero_wattage_while_scheduled_on",
        ),
        SafetyEvent(
            code="grow_light_stuck_on",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="grow_light_drawing_power_during_dark_period",
        ),
        SafetyEvent(
            code="ppfd_sensor_occluded",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="ppfd_sensor_zero_or_occluded_while_lit",
        ),
        SafetyEvent(
            code="exhaust_fan_failure",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="exhaust_fan_zero_wattage_while_active",
            target_id="  exhaust_fan:Fan.Main_Exh  ",
        ),
        SafetyEvent(
            code="circulation_fan_failure",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="circulation_fan_zero_wattage_while_active",
            target_id="switch.circ_1",
        ),
        SafetyEvent(
            code="heater_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="heater_zero_wattage_while_active",
            target_id="heater:Climate.Dual_Split",
        ),
        SafetyEvent(
            code="cooler_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="cooler_zero_wattage_while_active",
            target_id="cooler:climate.dual_split",
        ),
        SafetyEvent(
            code="humidifier_tank_empty_or_idle",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="appliance_low_wattage_check_tank",
            target_id="humidifier:Switch.Hum_Plug",
        ),
        SafetyEvent(
            code="dehumidifier_tank_empty_or_idle",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="appliance_low_wattage_check_tank",
            target_id=None,
        ),
    )

    r_all, e_all, _ = collect_device_fault_details(
        hass,
        entry=entry_bound,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(safety_events=events),
        in_startup_grace=False,
    )
    assert r_all == (
        "empty_tank",
        "grow_light_no_power",
        "grow_light_stuck_on",
        "ppfd_sensor_occluded",
        "exhaust_fan_failure",
        "circulation_fan_failure",
        "heater_no_power",
        "cooler_no_power",
    )
    assert e_all == (
        "switch.hum_plug",
        "light.main_led",
        "sensor.ppfd_opt",
        "fan.main_exh",
        "switch.circ_1",
        "climate.dual_split",
    )

    # 3) Explicit target_id overrides entry fallback, and missing fallbacks omit empty entities.
    override_events = (
        SafetyEvent(
            code="grow_light_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="grow_light_zero_wattage_while_scheduled_on",
            target_id="grow_light:Light.Override",
        ),
        SafetyEvent(
            code="grow_light_stuck_on",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="grow_light_drawing_power_during_dark_period",
            target_id="   ",
        ),
        SafetyEvent(
            code="ppfd_sensor_occluded",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="ppfd_sensor_zero_or_occluded_while_lit",
            target_id=None,
        ),
        SafetyEvent(
            code="exhaust_fan_failure",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="exhaust_fan_zero_wattage_while_active",
            target_id="   ",
        ),
    )
    r_ovr, e_ovr, _ = collect_device_fault_details(
        hass,
        entry=entry_unbound,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(safety_events=override_events),
        in_startup_grace=False,
    )
    assert r_ovr == (
        "grow_light_no_power",
        "grow_light_stuck_on",
        "ppfd_sensor_occluded",
        "exhaust_fan_failure",
    )
    assert e_ovr == ("light.override",)


def test_lung_room_outliers_and_probe_spread_surface_in_device_faults(
    hass: HomeAssistant,
) -> None:
    """Lung-Room rejected outliers and multi-probe disagreements surface under device_fault."""
    _set_state_with_age(hass, "sensor.t1", "24.0", now_utc=_NOW, age_seconds=10.0)
    _set_state_with_age(hass, "sensor.h1", "55.0", now_utc=_NOW, age_seconds=10.0)
    _set_state_with_age(hass, "sensor.rt_oob", "125.0", now_utc=_NOW, age_seconds=10.0)
    _set_state_with_age(hass, "sensor.rh_a", "40.0", now_utc=_NOW, age_seconds=10.0)
    _set_state_with_age(hass, "sensor.rh_b", "62.0", now_utc=_NOW, age_seconds=10.0)

    lung_sub = make_subentry(
        subentry_id="lr_outliers",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        data={
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt_oob"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_a", "sensor.rh_b"],
        },
        title="lr_outliers",
    )
    entry = _make_entry(
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
        subentries=(lung_sub,),
    )

    lung_temp_res = FusedChannelResult(
        value=None,
        rejected_outlier_ids=("Sensor.RT_OOB",),
        degraded=True,
    )
    lung_rh_res = FusedChannelResult(
        value=51.0,
        active_sensor_ids=("sensor.rh_a", "sensor.rh_b"),
        probe_spread_detected=True,
        degraded=True,
    )

    reasons, entities, details = faults_mod.collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key="cellar",
        lung_sub=lung_sub,
        temp_res=_healthy_channel("sensor.t1"),
        rh_res=_healthy_channel("sensor.h1"),
        result=_tick_result(),
        in_startup_grace=False,
        now_utc=_NOW,
        lung_temp_res=lung_temp_res,
        lung_rh_res=lung_rh_res,
    )
    assert "lung_room_sensor_implausible" in reasons
    assert "sensor_probe_spread" in reasons
    assert "sensor.rt_oob" in entities
    assert "sensor.rh_a" in entities
    assert "sensor.rh_b" in entities
    by_reason = {d.reason: d.entity_ids for d in details}
    assert by_reason["lung_room_sensor_implausible"] == ("sensor.rt_oob",)
    assert by_reason["sensor_probe_spread"] == ("sensor.rh_a", "sensor.rh_b")
