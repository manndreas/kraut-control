"""Dedicated unit tests for growbox, energy, and subentry sensors in ``sensor.py``."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone
from enum import Enum
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorExtraStoredData,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME, MATCH_ALL
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import Entity
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import sensor as sensor_mod
from custom_components.kraut_control.bindings import form_draft_to_stored_bindings
from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
    ResolvedPhotoperiod,
)
from custom_components.kraut_control.coordinator.read_models import (
    ReadModelCache,
    RunEnergyProjection,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    PriorityTier,
    ProjectedRunCost,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    compute_psychrometrics,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    ClimateConflict,
    ClimateLoopState,
    LimitedActuatorSummary,
    RangeBand,
    SafetyEvent,
    StabilityBreakdown,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence import (
    LastRunSummary,
    RunMetadata,
    StoredGrowboxState,
)
from custom_components.kraut_control.sensor import (
    CURING_SENSOR_DESCRIPTIONS,
    GROWBOX_SENSOR_DESCRIPTIONS,
    IRRIGATION_SENSOR_DESCRIPTIONS,
    LUNG_ROOM_SENSOR_DESCRIPTIONS,
    PARALLEL_UPDATES,
    KrautControlLifetimeEnergySensor,
    KrautControlProjectedRunCostSensor,
    KrautControlRunCostSensor,
    KrautControlSensor,
    KrautControlSensorDescription,
    KrautControlSubentrySensor,
    KrautControlSubentrySensorDescription,
    async_setup_entry,
)

_BASE_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
_CET_PLUS_2 = timezone(timedelta(hours=2))


class _LegacyStrEnum(str, Enum):  # noqa: UP042
    """Legacy ``(str, Enum)`` subclass verifying ``str.__str__`` normalization."""

    OPTIMAL = "optimal"


class _FakeCoordinator:
    """Minimal typed stand-in for ``KrautControlCoordinator`` used by sensor unit tests."""

    def __init__(
        self,
        hass: HomeAssistant | None,
        entry: MockConfigEntry,
        *,
        data: GrowboxCoordinatorData | None = None,
        stored_state: StoredGrowboxState | None = None,
        last_update_success: bool = True,
        currently_lights_on: bool = True,
        scheduled_lights_on: bool = True,
        adapters: Mapping[str, object] | None = None,
        state_revision: int = 1,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.data = data
        self.stored_state = stored_state if stored_state is not None else StoredGrowboxState()
        self.last_update_success = last_update_success
        self._currently_lights_on = currently_lights_on
        self._scheduled_lights_on = scheduled_lights_on
        self.adapters = dict(adapters) if adapters is not None else {}
        self.read_model_cache = ReadModelCache()
        self.state_revision = state_revision

    @property
    def lung_room_subentry(self) -> ConfigSubentry | None:
        """Mirror ``KrautControlCoordinator.lung_room_subentry``."""
        for sub in self.entry.subentries.values():
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                return cast(ConfigSubentry, sub)
        return None

    @property
    def curing_container_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.curing_container_subentries``."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
        )

    @property
    def irrigation_zone_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.irrigation_zone_subentries``."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        )

    def async_add_listener(
        self,
        _update_callback: Callable[[], None],
        _context: object = None,
    ) -> Callable[[], None]:
        """Register a no-op listener matching ``DataUpdateCoordinator.async_add_listener``."""
        return lambda: None

    def is_currently_lights_on(self) -> bool:
        """Return configured photoperiod lights-on state."""
        return self._currently_lights_on

    def resolve_effective_photoperiod(
        self,
        now_utc: datetime | None = None,
        local_dt: datetime | None = None,
        *,
        cfg: ControllerConfig | None = None,
        targets: EffectivePhaseTargets | None = None,
        counters: PersistentCounters | None = None,
    ) -> ResolvedPhotoperiod:
        """Return deterministic photoperiod state for transition-attribute tests."""
        del now_utc, local_dt, cfg, targets, counters
        return ResolvedPhotoperiod(
            window=PhotoperiodWindow(
                is_lights_on=self._scheduled_lights_on,
                minutes_into_period=60.0,
                minutes_until_transition=120.0,
                in_pre_dark_purge=False,
            ),
            next_transition_utc=_BASE_NOW + timedelta(hours=2),
            effective_lights_on_time=time(6, 0),
            effective_hours_on=18.0,
            active_shift=None,
            completed_lights_on_time=None,
        )


def _as_coord(fake: _FakeCoordinator) -> KrautControlCoordinator:
    """Cast the lightweight test double to ``KrautControlCoordinator``."""
    return cast(KrautControlCoordinator, fake)


def _as_entry(entry: MockConfigEntry) -> KrautControlConfigEntry:
    """Cast ``MockConfigEntry`` to ``KrautControlConfigEntry``."""
    return cast(KrautControlConfigEntry, entry)


def _make_subentry(
    *,
    subentry_id: str,
    subentry_type: str,
    title: str,
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Create an immutable ``ConfigSubentry`` test fixture."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data) if data is not None else {}),
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=f"{subentry_type}:{subentry_id}",
    )


def _attach_subentry(entry: MockConfigEntry, sub: ConfigSubentry) -> None:
    """Attach a ``ConfigSubentry`` to a ``MockConfigEntry`` (replacing its immutable proxy)."""
    entry.subentries = MappingProxyType({**entry.subentries, sub.subentry_id: sub})


def _detach_subentry(entry: MockConfigEntry, subentry_id: str) -> None:
    """Remove a ``ConfigSubentry`` from a ``MockConfigEntry``."""
    entry.subentries = MappingProxyType(
        {sid: sub for sid, sub in entry.subentries.items() if sid != subentry_id}
    )


def _make_irrigation_runtime(
    zone_id: str = "irr_1",
    *,
    status: IrrigationZoneStatus = IrrigationZoneStatus.IDLE,
    daily_runtime_seconds: float = 36.0,
    soil_moisture_vwc_pct: float | None = 48.5,
    ec_ms_cm: float | None = 1.65,
    ph: float | None = 6.1,
    water_temp_c: float | None = 20.5,
) -> IrrigationZoneRuntime:
    """Build a typed ``IrrigationZoneRuntime`` fixture."""
    cfg = IrrigationZoneConfig(zone_id=zone_id, name="Bed 1", actuator_id="valve.bed_1")
    tel = IrrigationZoneTelemetry(
        soil_moisture_vwc_pct=soil_moisture_vwc_pct,
        ec_ms_cm=ec_ms_cm,
        ph=ph,
        water_temp_c=water_temp_c,
    )
    cmd = ActuatorCommand(
        actuator_id="valve.bed_1",
        role=ActuatorRole.IRRIGATION_VALVE,
        turn_on=False,
    )
    state = IrrigationZonePersistentState(daily_runtime_seconds=daily_runtime_seconds)
    res = IrrigationZoneResult(
        zone_id=zone_id,
        status=status,
        command=cmd,
        state=state,
        target_vwc_band=RangeBand(low=35.0, high=60.0),
    )
    return IrrigationZoneRuntime(config=cfg, telemetry=tel, result=res)


def _make_data(
    *,
    now_utc: datetime = _BASE_NOW,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    targets: EffectivePhaseTargets | None = None,
    growbox_temp: float | None = 24.5,
    growbox_rh: float | None = 55.0,
    growbox_co2: float | None = 820.0,
    lung_room: ZoneEnvironment | None = None,
    include_lung_room: bool = True,
    with_growbox_metrics: bool = True,
    with_lung_metrics: bool = True,
    maintenance_pause_until: datetime | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    curing_containers: tuple[CuringContainerSnapshot, ...] = (),
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
    room_arbitration: LungRoomArbitrationResult | None = None,
    counters: PersistentCounters | None = None,
    next_light_transition_utc: datetime | None = None,
    limited_actuators: tuple[LimitedActuatorSummary, ...] = (),
    climate_conflict: ClimateConflict | None = None,
    action_hints: tuple[ActionHint, ...] = (),
    safety_events: tuple[SafetyEvent, ...] = (),
    stability_breakdown: StabilityBreakdown | None = None,
    with_breakdown: bool = True,
    room_manual_holds: Mapping[str, datetime] | None = None,
    room_exclusions: Mapping[str, datetime | None] | None = None,
) -> GrowboxCoordinatorData:
    """Build a realistic ``GrowboxCoordinatorData`` fixture with concise overrides."""
    eff_targets = (
        targets if targets is not None else resolve_effective_targets(GrowthPhase.EARLY_VEG)
    )
    grow_env = ZoneEnvironment(
        zone=ZoneKind.GROWBOX,
        temperature_c=growbox_temp,
        relative_humidity_pct=growbox_rh,
        co2_ppm=growbox_co2,
    )
    resolved_lung = (
        lung_room
        if lung_room is not None
        else (
            ZoneEnvironment(
                zone=ZoneKind.LUNG_ROOM,
                temperature_c=20.0,
                relative_humidity_pct=45.0,
            )
            if include_lung_room
            else None
        )
    )
    resolved_counters = (
        counters
        if counters is not None
        else PersistentCounters(
            run_started_at=_BASE_NOW - timedelta(days=10),
            phase_started_at=_BASE_NOW - timedelta(days=4),
            accumulated_dli_mol_m2_d=24.5,
            carbon_filter_wear_hours=125.4,
            stability_score_ema=91.4,
            energy=EnergyCounters(
                energy_kwh_current_run=12.5,
                lifetime_energy_kwh=42.5,
                role_energy_kwh=(("grow_light", 10.0), ("exhaust_fan", 2.5)),
            ),
            climate_loop=ClimateLoopState(room_to_tent_gain=0.8126),
        )
    )
    grow_metrics = compute_psychrometrics(24.5, 55.0) if with_growbox_metrics else None
    lung_metrics = (
        compute_psychrometrics(20.0, 45.0)
        if (with_lung_metrics and resolved_lung is not None)
        else None
    )
    breakdown = (
        stability_breakdown
        if stability_breakdown is not None
        else (
            StabilityBreakdown(
                instant_score=92.0,
                temp_penalty=5.0,
                vpd_penalty=3.0,
                mold_penalty=0.0,
                limiting_factor="temperature",
            )
            if with_breakdown
            else None
        )
    )
    snapshot = TickSnapshot(
        now_utc=now_utc,
        local_time=time(12, 0),
        local_dt=now_utc,
        operating_mode=operating_mode,
        targets=eff_targets,
        growbox=grow_env,
        lung_room=resolved_lung,
        actuators=actuators,
        curing_containers=curing_containers,
        maintenance_pause_until=maintenance_pause_until,
        config=ControllerConfig(lights_on_time=time(6, 0), lung_room_max_rh_pct=62.0),
    )
    result = TickResult(
        status=status,
        reason_key="in_corridor",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=_BASE_NOW + timedelta(seconds=30),
        counters=resolved_counters,
        growbox_metrics=grow_metrics,
        lung_room_metrics=lung_metrics,
        is_lights_on=True,
        next_light_transition_utc=next_light_transition_utc,
        limited_actuators=limited_actuators,
        climate_conflict=climate_conflict,
        action_hints=action_hints,
        stability_breakdown=breakdown,
        capacity_states=(("exhaust_fan", "ok"),),
    )
    return GrowboxCoordinatorData(
        snapshot=snapshot,
        result=result,
        room_arbitration=room_arbitration,
        irrigation_zones=irrigation_zones if irrigation_zones is not None else {},
        sensor_degraded=False,
        in_startup_grace=False,
        room_manual_holds=room_manual_holds or {},
        room_exclusions=room_exclusions or {},
    )


def _growbox_desc(key: str) -> KrautControlSensorDescription:
    """Return a growbox or Lung-Room sensor description by key."""
    for desc in (*GROWBOX_SENSOR_DESCRIPTIONS, *LUNG_ROOM_SENSOR_DESCRIPTIONS):
        if desc.key == key:
            return desc
    raise AssertionError(f"Unknown growbox/lung sensor key: {key}")


def _curing_desc(key: str) -> KrautControlSubentrySensorDescription[CuringContainerSnapshot]:
    """Return a curing sensor description by key."""
    for desc in CURING_SENSOR_DESCRIPTIONS:
        if desc.key == key:
            return desc
    raise AssertionError(f"Unknown curing sensor key: {key}")


def _irrigation_desc(key: str) -> KrautControlSubentrySensorDescription[IrrigationZoneRuntime]:
    """Return an irrigation sensor description by key."""
    for desc in IRRIGATION_SENSOR_DESCRIPTIONS:
        if desc.key == key:
            return desc
    raise AssertionError(f"Unknown irrigation sensor key: {key}")


def test_exports_and_description_contracts(hass: HomeAssistant) -> None:
    """Verify public exports, description defaults, unrecorded attrs, and ENUM options."""
    assert sensor_mod.__all__ == [
        "CURING_SENSOR_DESCRIPTIONS",
        "GROWBOX_SENSOR_DESCRIPTIONS",
        "IRRIGATION_SENSOR_DESCRIPTIONS",
        "LUNG_ROOM_SENSOR_DESCRIPTIONS",
        "PARALLEL_UPDATES",
        "KrautControlLifetimeEnergySensor",
        "KrautControlProjectedRunCostSensor",
        "KrautControlRunCostSensor",
        "KrautControlSensor",
        "KrautControlSensorDescription",
        "KrautControlSubentrySensor",
        "KrautControlSubentrySensorDescription",
        "async_setup_entry",
    ]
    assert PARALLEL_UPDATES == 0
    for cls in (
        KrautControlSensor,
        KrautControlLifetimeEnergySensor,
        KrautControlRunCostSensor,
        KrautControlProjectedRunCostSensor,
        KrautControlSubentrySensor,
    ):
        assert MATCH_ALL in cls._unrecorded_attributes

    assert _growbox_desc("status").options == [s.value for s in ControllerStatus]
    assert _growbox_desc("lung_room_status").options == [s.value for s in LungRoomStatus]
    assert _irrigation_desc("irrigation_status").options == [s.value for s in IrrigationZoneStatus]
    assert _growbox_desc("run_energy").state_class is SensorStateClass.TOTAL
    assert _growbox_desc("daily_light_integral").state_class is SensorStateClass.TOTAL_INCREASING

    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_meta", title="Tent", data={})
    coord = _as_coord(_FakeCoordinator(hass, entry))
    default_desc = KrautControlSensorDescription(key="custom", value_fn=lambda _d: 1)
    assert default_desc.capability_fn(coord) is True

    default_sub_desc: KrautControlSubentrySensorDescription[object] = (
        KrautControlSubentrySensorDescription(key="custom_sub", value_fn=lambda _item: 1)
    )
    assert default_sub_desc.capability_fn({}) is True


def test_pure_coercion_and_validation_helpers(hass: HomeAssistant) -> None:
    """Verify finite, non-negative, integer, enum, UTC, language, and currency helpers."""
    assert sensor_mod._strict_bool(True, False) is True
    assert sensor_mod._strict_bool(False, True) is False
    assert sensor_mod._strict_bool("false", True) is True
    assert sensor_mod._strict_bool(None, False) is False

    assert sensor_mod._finite_float(-0.0) == 0.0
    assert str(sensor_mod._finite_float(-0.0)) == "0.0"
    assert sensor_mod._finite_float(float("nan")) is None
    assert sensor_mod._finite_float(float("inf")) is None
    assert sensor_mod._finite_float(True) is None
    assert sensor_mod._finite_float(10**400) is None

    assert sensor_mod._optional_non_negative_finite(-0.0) == 0.0
    assert sensor_mod._optional_non_negative_finite(-0.1) is None
    assert sensor_mod._optional_non_negative_finite(float("inf")) is None
    assert sensor_mod._non_negative_finite(-5.0, 2.5) == 2.5
    assert sensor_mod._non_negative_finite(3.5, 2.5) == 3.5

    assert sensor_mod._round_finite(-0.0001, 2) == 0.0
    assert str(sensor_mod._round_finite(-0.0001, 2)) == "0.0"
    assert sensor_mod._round_finite(float("inf"), 2) is None

    assert sensor_mod._positive_int(3) == 3
    assert sensor_mod._positive_int(0, default=1) == 1
    assert sensor_mod._positive_int(-4, default=1) == 1
    assert sensor_mod._positive_int(True, default=1) == 1
    assert sensor_mod._positive_int("3", default=1) == 1

    naive = datetime(2026, 6, 15, 12, 0)
    offset = datetime(2026, 6, 15, 14, 0, tzinfo=_CET_PLUS_2)
    assert sensor_mod._optional_utc(None) is None
    assert sensor_mod._optional_utc(naive) == _BASE_NOW
    assert sensor_mod._optional_utc(offset) == _BASE_NOW
    assert sensor_mod._optional_utc_iso(None) is None
    assert sensor_mod._optional_utc_iso(naive) == "2026-06-15T12:00:00+00:00"

    valid = frozenset({"optimal", "standby"})
    assert sensor_mod._valid_enum_value(ControllerStatus.OPTIMAL, valid) == "optimal"
    assert sensor_mod._valid_enum_value(_LegacyStrEnum.OPTIMAL, valid) == "optimal"
    assert sensor_mod._valid_enum_value("standby", valid) == "standby"
    assert sensor_mod._valid_enum_value("bogus", valid) is None
    assert sensor_mod._valid_enum_value(123, valid) is None
    assert sensor_mod._valid_enum_value(None, valid) is None

    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_lang", title="Tent", data={})
    assert sensor_mod._coordinator_language(_as_coord(_FakeCoordinator(None, entry))) == "en"
    hass.config.language = "  de_AT  "
    assert sensor_mod._coordinator_language(_as_coord(_FakeCoordinator(hass, entry))) == "de"
    hass.config.language = cast(Any, 42)
    assert sensor_mod._coordinator_language(_as_coord(_FakeCoordinator(hass, entry))) == "en"
    hass.config.language = "en"

    assert sensor_mod._entity_currency(None) is None
    hass.config.currency = "  CHF  "
    assert sensor_mod._entity_currency(hass) == "CHF"
    hass.config.currency = "   "
    assert sensor_mod._entity_currency(hass) is None
    hass.config.currency = "EUR"


def test_capability_gates_reject_blank_and_non_string_entity_ids(hass: HomeAssistant) -> None:
    """Verify opt_str entity-ID capability gates and strict boolean AKF gating."""
    co2_desc = _growbox_desc("canopy_co2")
    dli_desc = _growbox_desc("daily_light_integral")
    akf_desc = _growbox_desc("carbon_filter_wear_hours")
    nlt_desc = _growbox_desc("next_light_transition")
    light_bindings = form_draft_to_stored_bindings({CONF_GROW_LIGHT: "light.led"})
    exhaust_bindings = form_draft_to_stored_bindings({CONF_EXHAUST_FAN: "fan.exhaust"})

    for bad_eid in (None, "", "   ", 123, True, ["sensor.x"]):
        entry = MockConfigEntry(
            domain=DOMAIN,
            entry_id="e_bad",
            title="Tent",
            data={},
            options={CONF_CO2_SENSOR: bad_eid, CONF_PPFD_SENSOR: bad_eid},
        )
        coord = _as_coord(_FakeCoordinator(hass, entry))
        assert co2_desc.capability_fn(coord) is False
        assert dli_desc.capability_fn(coord) is False
        assert nlt_desc.capability_fn(coord) is False
        assert akf_desc.capability_fn(coord) is False

    # Valid padded CO2 and PPFD sensor entity IDs enable sensors cleanly.
    measured_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_meas",
        title="Tent",
        data={},
        options={
            CONF_CO2_SENSOR: "  sensor.tent_co2  ",
            CONF_PPFD_SENSOR: "  sensor.tent_ppfd  ",
        },
    )
    measured_coord = _as_coord(_FakeCoordinator(hass, measured_entry))
    assert co2_desc.capability_fn(measured_coord) is True
    assert dli_desc.capability_fn(measured_coord) is True
    assert sensor_mod._dli_extra_attributes(measured_coord) == {"source": "measured"}

    # Estimated DLI requires grow light + positive finite nominal PPFD.
    for bad_ppfd in (None, 0.0, -10.0, float("nan"), float("inf"), True, "850"):
        est_bad = MockConfigEntry(
            domain=DOMAIN,
            entry_id="e_est_bad",
            title="Tent",
            data={CONF_DEVICE_BINDINGS: light_bindings},
            options={CONF_PPFD_SENSOR: "   ", CONF_NOMINAL_PPFD_UMOL: bad_ppfd},
        )
        assert dli_desc.capability_fn(_as_coord(_FakeCoordinator(hass, est_bad))) is False

    est_ok = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_est_ok",
        title="Tent",
        data={CONF_DEVICE_BINDINGS: light_bindings},
        options={CONF_PPFD_SENSOR: "   ", CONF_NOMINAL_PPFD_UMOL: 850.0},
    )
    est_coord = _as_coord(_FakeCoordinator(hass, est_ok))
    assert nlt_desc.capability_fn(est_coord) is True
    assert dli_desc.capability_fn(est_coord) is True
    assert sensor_mod._dli_extra_attributes(est_coord) == {
        "source": "estimated",
        "nominal_ppfd_umol": 850.0,
    }

    # AKF gating matches coordinator.config strict boolean semantics.
    akf_default = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_akf_def",
        title="Tent",
        data={CONF_DEVICE_BINDINGS: exhaust_bindings, CONF_CARBON_FILTER_INSTALLED: None},
    )
    assert akf_desc.capability_fn(_as_coord(_FakeCoordinator(hass, akf_default))) is True
    akf_false = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_akf_off",
        title="Tent",
        data={CONF_DEVICE_BINDINGS: exhaust_bindings, CONF_CARBON_FILTER_INSTALLED: False},
    )
    assert akf_desc.capability_fn(_as_coord(_FakeCoordinator(hass, akf_false))) is False

    # Subentry entity-ID capability gates reject blank/non-string values.
    sub_gates = (
        (_curing_desc("curing_jar_temperature"), CONF_CONTAINER_TEMP_SENSOR),
        (_irrigation_desc("soil_moisture"), CONF_SOIL_MOISTURE_SENSOR),
        (_irrigation_desc("reservoir_ec"), CONF_EC_SENSOR),
        (_irrigation_desc("reservoir_ph"), CONF_PH_SENSOR),
        (_irrigation_desc("reservoir_water_temperature"), CONF_WATER_TEMP_SENSOR),
    )
    for desc, key in sub_gates:
        for bad_eid in (None, "", "   ", 42, True):
            assert desc.capability_fn({key: bad_eid}) is False
        assert desc.capability_fn({key: "  sensor.probe_ok  "}) is True


async def test_async_setup_entry_bare_and_full_configurations(hass: HomeAssistant) -> None:
    """Register only capability-matched growbox, energy, Lung-Room, curing, and irrigation entities."""
    # 1) Bare entry: no optional bindings, no power telemetry, no subentries.
    bare_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_bare",
        title="Bare Tent",
        data={CONF_NAME: "Bare Tent"},
    )
    bare_entry.add_to_hass(hass)
    bare_entry.runtime_data = SimpleNamespace(
        coordinator=_as_coord(_FakeCoordinator(hass, bare_entry, data=None))
    )
    bare_calls: list[tuple[list[Entity], str | None]] = []

    def _collect_bare(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        bare_calls.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, _as_entry(bare_entry), _collect_bare)
    assert len(bare_calls) == 1
    bare_entities, bare_sub_id = bare_calls[0]
    assert bare_sub_id is None
    bare_keys = [cast(KrautControlSensor, ent).entity_description.key for ent in bare_entities]
    assert "status" in bare_keys
    assert "canopy_co2" not in bare_keys
    assert "next_light_transition" not in bare_keys
    assert "daily_light_integral" not in bare_keys
    assert "carbon_filter_wear_hours" not in bare_keys
    assert "run_energy" not in bare_keys

    # 2) Full entry with power telemetry + Lung Room + Curing Jar + Irrigation Zone.
    full_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_full",
        title="Full Tent",
        data={
            CONF_NAME: "Full Tent",
            CONF_DEVICE_BINDINGS: form_draft_to_stored_bindings(
                {CONF_GROW_LIGHT: "light.led", CONF_EXHAUST_FAN: "fan.exhaust"}
            ),
            CONF_CARBON_FILTER_INSTALLED: True,
        },
        options={
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_PPFD_SENSOR: "sensor.ppfd",
            CONF_POWER_SENSOR: "sensor.power",
        },
    )
    lung_sub = _make_subentry(
        subentry_id="sub_lung",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Cellar",
    )
    jar_sub = _make_subentry(
        subentry_id="sub_jar",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar 1",
        data={CONF_CONTAINER_TEMP_SENSOR: "sensor.jar1_temp"},
    )
    irr_sub = _make_subentry(
        subentry_id="sub_irr",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Bed 1",
        data={
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc",
            CONF_EC_SENSOR: "sensor.ec",
            CONF_PH_SENSOR: "sensor.ph",
            CONF_WATER_TEMP_SENSOR: "sensor.wtemp",
        },
    )
    _attach_subentry(full_entry, lung_sub)
    _attach_subentry(full_entry, jar_sub)
    _attach_subentry(full_entry, irr_sub)
    full_entry.add_to_hass(hass)
    full_entry.runtime_data = SimpleNamespace(
        coordinator=_as_coord(_FakeCoordinator(hass, full_entry, data=_make_data()))
    )
    full_calls: list[tuple[list[Entity], str | None]] = []

    def _collect_full(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        full_calls.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, _as_entry(full_entry), _collect_full)
    assert len(full_calls) == 4

    tent_entities, tent_sub_id = full_calls[0]
    assert tent_sub_id is None
    assert len(tent_entities) == len(GROWBOX_SENSOR_DESCRIPTIONS) + 3
    assert any(isinstance(e, KrautControlLifetimeEnergySensor) for e in tent_entities)
    assert any(isinstance(e, KrautControlRunCostSensor) for e in tent_entities)
    assert any(isinstance(e, KrautControlProjectedRunCostSensor) for e in tent_entities)

    lung_entities, lung_sub_id = full_calls[1]
    assert lung_sub_id == "sub_lung"
    assert len(lung_entities) == len(LUNG_ROOM_SENSOR_DESCRIPTIONS)

    jar_entities, jar_sub_id = full_calls[2]
    assert jar_sub_id == "sub_jar"
    assert len(jar_entities) == len(CURING_SENSOR_DESCRIPTIONS)

    irr_entities, irr_sub_id = full_calls[3]
    assert irr_sub_id == "sub_irr"
    assert len(irr_entities) == len(IRRIGATION_SENSOR_DESCRIPTIONS)


def test_cold_boot_none_data_guards_across_all_sensor_classes(hass: HomeAssistant) -> None:
    """Every sensor property and helper must return None/empty safely when coordinator.data is None."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_cold", title="Cold Tent", data={})
    lung_sub = _make_subentry(
        subentry_id="sub_lung_cold",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
    )
    jar_sub = _make_subentry(
        subentry_id="sub_jar_cold",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar",
    )
    _attach_subentry(entry, lung_sub)
    _attach_subentry(entry, jar_sub)
    entry.add_to_hass(hass)
    coord = _as_coord(_FakeCoordinator(hass, entry, data=None))

    for desc in GROWBOX_SENSOR_DESCRIPTIONS:
        ent = KrautControlSensor(coord, desc)
        assert ent.native_value is None
        assert ent.last_reset is None
        attrs = ent.extra_state_attributes
        if desc.key in ("daily_light_integral", "run_day"):
            assert isinstance(attrs, dict)
        else:
            assert attrs is None

    for desc in LUNG_ROOM_SENSOR_DESCRIPTIONS:
        ent = KrautControlSensor(coord, desc, subentry=lung_sub)
        assert ent.native_value is None
        assert ent.extra_state_attributes is None

    assert sensor_mod._next_light_transition_attributes(coord) == {}
    assert sensor_mod._status_extra_attributes(coord) is None
    assert sensor_mod._lung_room_status_attributes(coord) is None

    life = KrautControlLifetimeEnergySensor(coord)
    assert life.native_value is None
    life._sync_accumulated_kwh()
    assert life.native_value is None

    cost = KrautControlRunCostSensor(coord)
    cost.hass = hass
    assert cost.native_value is None
    assert cost.last_reset is None
    assert cost.extra_state_attributes is None

    proj = KrautControlProjectedRunCostSensor(coord)
    proj.hass = hass
    assert proj.native_value is None
    assert proj.extra_state_attributes is None
    cold_proj = proj._compute_projection()
    assert cold_proj == RunEnergyProjection(
        projection=None,
        elapsed_hours=0.0,
        phase_day=1,
        assumed_remaining_days=0,
    )

    jar_ent = KrautControlSubentrySensor(
        coord,
        jar_sub,
        _curing_desc("curing_jar_humidity"),
        subentry_model="Curing Container Monitor",
        lookup_fn=sensor_mod._lookup_curing_container,
    )
    assert jar_ent.native_value is None


def test_timestamp_sensors_normalize_naive_and_offset_datetimes(hass: HomeAssistant) -> None:
    """TIMESTAMP sensors and last_reset normalize naive/non-UTC datetimes without TypeError."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_ts", title="Tent", data={})
    entry.add_to_hass(hass)

    # 1) maintenance_pause_ends_at: naive future vs UTC now, expired, None, mixed offset.
    naive_future = datetime(2026, 6, 15, 12, 30)
    naive_past = datetime(2026, 6, 15, 11, 30)
    offset_future = datetime(2026, 6, 15, 15, 0, tzinfo=_CET_PLUS_2)
    maint_desc = _growbox_desc("maintenance_pause_ends_at")

    assert maint_desc.value_fn(_make_data(maintenance_pause_until=None)) is None
    assert maint_desc.value_fn(_make_data(maintenance_pause_until=naive_past)) is None
    res_naive = maint_desc.value_fn(_make_data(maintenance_pause_until=naive_future))
    assert isinstance(res_naive, datetime)
    assert res_naive == datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    assert res_naive.tzinfo is UTC
    res_offset = maint_desc.value_fn(_make_data(maintenance_pause_until=offset_future))
    assert isinstance(res_offset, datetime)
    assert res_offset == datetime(2026, 6, 15, 13, 0, tzinfo=UTC)
    assert res_offset.tzinfo is UTC

    # 2) manual_hold_ends_at: naive hold returns UTC-aware timestamp.
    hold_desc = _growbox_desc("manual_hold_ends_at")
    hold_data = _make_data(
        actuators=(
            ActuatorStateSnapshot(
                actuator_id="exhaust_fan:fan.exh",
                role=ActuatorRole.EXHAUST_FAN,
                is_on=True,
                manual_hold_until=naive_future,
            ),
        )
    )
    hold_val = hold_desc.value_fn(hold_data)
    assert isinstance(hold_val, datetime)
    assert hold_val == datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    assert hold_val.tzinfo is UTC

    # 3) next_light_transition and last_reset normalize naive datetimes to UTC.
    nlt_desc = _growbox_desc("next_light_transition")
    nlt_val = nlt_desc.value_fn(_make_data(next_light_transition_utc=naive_future))
    assert isinstance(nlt_val, datetime)
    assert nlt_val == datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    assert nlt_val.tzinfo is UTC

    naive_start = datetime(2026, 6, 1, 6, 0)
    run_energy_desc = _growbox_desc("run_energy")
    coord = _as_coord(
        _FakeCoordinator(
            hass,
            entry,
            data=_make_data(counters=PersistentCounters(run_started_at=naive_start)),
        )
    )
    run_energy_ent = KrautControlSensor(coord, run_energy_desc)
    assert run_energy_ent.last_reset == datetime(2026, 6, 1, 6, 0, tzinfo=UTC)
    assert run_energy_ent.last_reset.tzinfo is UTC

    # 4) Custom TIMESTAMP sensor returning naive datetime is normalized in native_value.
    custom_ts_desc = KrautControlSensorDescription(
        key="custom_ts",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=lambda _d: naive_future,
    )
    custom_ts_ent = KrautControlSensor(coord, custom_ts_desc)
    val = custom_ts_ent.native_value
    assert isinstance(val, datetime)
    assert val == datetime(2026, 6, 15, 12, 30, tzinfo=UTC)
    assert val.tzinfo is UTC


def test_next_light_transition_attributes_modes_and_shift(hass: HomeAssistant) -> None:
    """Cover continuous_dark, continuous_light, scheduled on/off, NaN hours, and shift attrs."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_nlt", title="Tent", data={})

    # Locked off / 0h / NaN -> continuous_dark.
    dark_targets = replace(resolve_effective_targets(GrowthPhase.DRYING), lock_light_off=True)
    dark_coord = _as_coord(_FakeCoordinator(hass, entry, data=_make_data(targets=dark_targets)))
    dark_attrs = sensor_mod._next_light_transition_attributes(dark_coord)
    assert dark_attrs["next_state"] == "continuous_dark"
    assert dark_attrs["lights_on_shift"] is None

    nan_targets = replace(
        resolve_effective_targets(GrowthPhase.EARLY_VEG),
        hours_on=float("nan"),
        hours_off=float("inf"),
    )
    nan_coord = _as_coord(_FakeCoordinator(hass, entry, data=_make_data(targets=nan_targets)))
    nan_attrs = sensor_mod._next_light_transition_attributes(nan_coord)
    assert nan_attrs["next_state"] == "continuous_dark"
    assert nan_attrs["hours_on"] is None
    assert nan_attrs["hours_off"] is None

    # 24h -> continuous_light.
    cont_targets = replace(
        resolve_effective_targets(GrowthPhase.EARLY_VEG), hours_on=24.0, hours_off=0.0
    )
    cont_coord = _as_coord(_FakeCoordinator(hass, entry, data=_make_data(targets=cont_targets)))
    assert sensor_mod._next_light_transition_attributes(cont_coord)["next_state"] == (
        "continuous_light"
    )

    # Scheduled lights ON -> next_state "off"; scheduled lights OFF -> next_state "on" + shift.
    shift_later = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 30),
        target_time=time(8, 0),
        max_minutes_per_day=30,
        step_direction=1,
        completed_steps=1,
        total_steps=4,
        next_step_at_utc=datetime(2026, 6, 16, 6, 0),
    )
    on_data = _make_data(counters=PersistentCounters(lights_on_shift=shift_later))
    on_coord = _as_coord(_FakeCoordinator(hass, entry, data=on_data, scheduled_lights_on=True))
    on_attrs = sensor_mod._next_light_transition_attributes(on_coord)
    assert on_attrs["next_state"] == "off"
    assert on_attrs["lights_on_shift"] == {
        "start_time": "06:00",
        "current_time": "06:30",
        "target_time": "08:00",
        "max_minutes_per_day": 30,
        "direction": "later",
        "completed_steps": 1,
        "total_steps": 4,
        "next_step_at_utc": "2026-06-16T06:00:00+00:00",
    }

    shift_earlier = LightsOnShiftState(
        start_time=time(8, 0),
        current_time=time(7, 30),
        target_time=time(6, 0),
        max_minutes_per_day=30,
        step_direction=-1,
        completed_steps=1,
        total_steps=4,
        next_step_at_utc=None,
    )
    off_data = _make_data(counters=PersistentCounters(lights_on_shift=shift_earlier))
    off_coord = _as_coord(_FakeCoordinator(hass, entry, data=off_data, scheduled_lights_on=False))
    off_attrs = sensor_mod._next_light_transition_attributes(off_coord)
    assert off_attrs["next_state"] == "on"
    shift_dict = cast(dict[str, object], off_attrs["lights_on_shift"])
    assert shift_dict["direction"] == "earlier"
    assert shift_dict["next_step_at_utc"] is None


def test_status_extra_attributes_timers_conflicts_limits_and_dark_guard(
    hass: HomeAssistant,
) -> None:
    """Cover status attributes: naive timers, dark-period guard, conflicts, limits, headless hass."""
    hass.states.async_set("fan.exhaust", "on", {"friendly_name": "Tent Exhaust"})
    hass.states.async_set("humidifier.hum", "on", {"friendly_name": "Tent Humidifier"})
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_status", title="Tent", data={})

    # Naive future maintenance + inspection timers, conflict, limited actuator, hint, safety event.
    stored = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        maintenance_pause_until=datetime(2026, 6, 15, 12, 20),
        inspection_light_until=datetime(2026, 6, 15, 12, 10),
    )
    data = _make_data(
        actuators=(
            ActuatorStateSnapshot(
                actuator_id="exhaust_fan:fan.exhaust",
                role=ActuatorRole.EXHAUST_FAN,
                is_on=True,
                manual_hold_until=_BASE_NOW + timedelta(minutes=15),
            ),
            ActuatorStateSnapshot(
                actuator_id="humidifier:humidifier.hum",
                role=ActuatorRole.HUMIDIFIER,
                is_on=False,
                excluded=True,
            ),
        ),
        limited_actuators=(
            LimitedActuatorSummary(
                role=ActuatorRole.EXHAUST_FAN,
                actuator_id="exhaust_fan:fan.exhaust",
                kind="quiet_hours",
                unconstrained_pct=85.44,
                applied_pct=float("nan"),
                relevant=True,
            ),
        ),
        climate_conflict="cooling_vs_humidifying",
        action_hints=(ActionHint(code="check_filter", severity="warning"),),
        safety_events=(
            SafetyEvent(
                code="thermal_warning",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="thermal_warning",
            ),
        ),
    )
    coord = _as_coord(_FakeCoordinator(hass, entry, data=data, stored_state=stored))
    attrs = sensor_mod._status_extra_attributes(coord)
    assert attrs is not None
    assert attrs["maintenance_pause_active"] is True
    assert attrs["inspection_light_active"] is True
    assert attrs["inspection_light_ends_at"] == "2026-06-15T12:10:00+00:00"
    assert attrs["climate_conflict"] == "cooling_vs_humidifying"
    assert attrs["climate_conflict_label"] is not None
    assert attrs["climate_conflict_detail"] is not None
    assert attrs["manual_override_active"] is True
    assert attrs["manual_override_names"] == ["Tent Exhaust"]
    assert attrs["excluded_actuators_count"] == 1
    assert attrs["excluded_actuator_names"] == ["Tent Humidifier"]
    assert attrs["safety_events"] == ["thermal_warning"]
    assert len(cast(list[object], attrs["action_hints"])) == 1
    limited = cast(list[dict[str, object]], attrs["limited_actuators"])
    assert limited[0]["actuator_id"] == "fan.exhaust"
    assert limited[0]["unconstrained_pct"] == 85.4
    assert limited[0]["applied_pct"] is None

    # Dark-period light-leak guard blocks inspection light even with future timer; headless hass.
    flower_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    assert flower_targets.dark_period_light_leak_guard is True
    guarded_data = _make_data(
        targets=flower_targets,
        climate_conflict=cast(Any, "   "),
        actuators=data.snapshot.actuators,
    )
    headless_coord = _as_coord(
        _FakeCoordinator(
            None,
            entry,
            data=guarded_data,
            stored_state=stored,
            currently_lights_on=False,
        )
    )
    guarded_attrs = sensor_mod._status_extra_attributes(headless_coord)
    assert guarded_attrs is not None
    assert guarded_attrs["inspection_light_active"] is False
    assert guarded_attrs["inspection_light_ends_at"] is None
    assert guarded_attrs["climate_conflict"] is None
    assert guarded_attrs["climate_conflict_label"] is None
    assert guarded_attrs["climate_conflict_detail"] is None
    assert guarded_attrs["manual_override_names"] == ["fan.exhaust"]
    assert guarded_attrs["excluded_actuator_names"] == ["humidifier.hum"]


def test_enum_telemetry_metrics_and_lung_room_sensors(hass: HomeAssistant) -> None:
    """Cover ENUM validation, psychrometric metrics, moisture delta, stability, and Lung Room attrs."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_enum", title="Tent", data={})
    data = _make_data()

    # Valid growbox values.
    assert _growbox_desc("status").value_fn(data) == "optimal"
    assert _growbox_desc("canopy_temperature").value_fn(data) == 24.5
    assert _growbox_desc("canopy_humidity").value_fn(data) == 55.0
    assert _growbox_desc("canopy_co2").value_fn(data) == 820.0
    assert _growbox_desc("phase_day").value_fn(data) == 5
    assert _growbox_desc("run_day").value_fn(data) == 11
    assert isinstance(_growbox_desc("leaf_vpd").value_fn(data), float)
    assert isinstance(_growbox_desc("dew_point").value_fn(data), float)
    assert isinstance(_growbox_desc("absolute_humidity").value_fn(data), float)
    assert isinstance(_growbox_desc("dew_point_spread").value_fn(data), float)
    assert _growbox_desc("stability_score").value_fn(data) == 91.4
    assert _growbox_desc("daily_light_integral").value_fn(data) == 24.5
    assert _growbox_desc("carbon_filter_wear_hours").value_fn(data) == 125.4
    assert _growbox_desc("run_energy").value_fn(data) == 12.5

    # Invalid ENUM statuses return None; Lung Room defaults to standby when arb is None.
    bad_status_data = replace(data, result=replace(data.result, status=cast(Any, "invalid_enum")))
    assert _growbox_desc("status").value_fn(bad_status_data) is None
    assert _growbox_desc("lung_room_status").value_fn(data) == "standby"

    bad_arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e_enum",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=cast(Any, "not_a_lung_status"),
    )
    assert (
        _growbox_desc("lung_room_status").value_fn(replace(data, room_arbitration=bad_arb)) is None
    )

    # Valid Lung-Room telemetry and metrics.
    assert _growbox_desc("lung_room_temperature").value_fn(data) == 20.0
    assert _growbox_desc("lung_room_humidity").value_fn(data) == 45.0
    assert isinstance(_growbox_desc("lung_room_vpd").value_fn(data), float)
    assert isinstance(_growbox_desc("lung_room_dew_point").value_fn(data), float)
    assert isinstance(_growbox_desc("lung_room_absolute_humidity").value_fn(data), float)
    assert isinstance(_growbox_desc("lung_room_moisture_delta").value_fn(data), float)

    # Missing metrics / lung_room / non-finite values return None safely.
    no_metrics = _make_data(
        include_lung_room=False,
        with_growbox_metrics=False,
        with_lung_metrics=False,
        with_breakdown=False,
        growbox_temp=float("nan"),
        growbox_rh=float("inf"),
        growbox_co2=-0.0,
        counters=PersistentCounters(
            accumulated_dli_mol_m2_d=-1.0,
            carbon_filter_wear_hours=float("nan"),
            energy=EnergyCounters(energy_kwh_current_run=float("inf")),
        ),
    )
    assert _growbox_desc("leaf_vpd").value_fn(no_metrics) is None
    assert _growbox_desc("canopy_temperature").value_fn(no_metrics) is None
    assert _growbox_desc("canopy_humidity").value_fn(no_metrics) is None
    assert _growbox_desc("canopy_co2").value_fn(no_metrics) == 0.0
    assert _growbox_desc("daily_light_integral").value_fn(no_metrics) is None
    assert _growbox_desc("carbon_filter_wear_hours").value_fn(no_metrics) is None
    assert _growbox_desc("run_energy").value_fn(no_metrics) is None
    assert _growbox_desc("lung_room_temperature").value_fn(no_metrics) is None
    assert _growbox_desc("lung_room_vpd").value_fn(no_metrics) is None
    assert _growbox_desc("lung_room_moisture_delta").value_fn(no_metrics) is None

    # Moisture delta rejects non-finite AH and subtraction overflow.
    assert data.result.growbox_metrics is not None
    assert data.result.lung_room_metrics is not None
    nan_delta_data = replace(
        data,
        result=replace(
            data.result,
            growbox_metrics=replace(
                data.result.growbox_metrics, absolute_humidity_g_m3=float("nan")
            ),
        ),
    )
    assert _growbox_desc("lung_room_moisture_delta").value_fn(nan_delta_data) is None
    overflow_delta_data = replace(
        data,
        result=replace(
            data.result,
            growbox_metrics=replace(data.result.growbox_metrics, absolute_humidity_g_m3=1e308),
            lung_room_metrics=replace(data.result.lung_room_metrics, absolute_humidity_g_m3=-1e308),
        ),
    )
    assert _growbox_desc("lung_room_moisture_delta").value_fn(overflow_delta_data) is None

    # Stability attributes guard missing breakdown and corrupt penalties.
    stab_none = sensor_mod._stability_score_attributes(no_metrics)
    assert stab_none["temp_penalty"] == 0.0
    assert stab_none["vpd_penalty"] == 0.0
    assert stab_none["mold_penalty"] == 0.0
    assert stab_none["limiting_factor"] == "optimal"

    bad_stab = _make_data(
        stability_breakdown=StabilityBreakdown(
            instant_score=80.0,
            temp_penalty=float("nan"),
            vpd_penalty=-3.0,
            mold_penalty=float("inf"),
            limiting_factor="",
        )
    )
    stab_clean = sensor_mod._stability_score_attributes(bad_stab)
    assert stab_clean["temp_penalty"] == 0.0
    assert stab_clean["vpd_penalty"] == 0.0
    assert stab_clean["mold_penalty"] == 0.0
    assert stab_clean["limiting_factor"] == "optimal"

    # Pre-cooling detail formatting: room_temp, base_temp, target-only, non-finite guards.
    assert (
        sensor_mod._format_pre_cooling_detail(
            lang="en", room_temp_c=23.0, base_temp_c=22.0, target_temp_c=20.0
        )
        is not None
    )
    assert (
        sensor_mod._format_pre_cooling_detail(
            lang="de", room_temp_c=20.0, base_temp_c=22.5, target_temp_c=20.0
        )
        is not None
    )
    assert (
        sensor_mod._format_pre_cooling_detail(
            lang="en", room_temp_c=19.5, base_temp_c=19.8, target_temp_c=20.0
        )
        is not None
    )
    assert (
        sensor_mod._format_pre_cooling_detail(
            lang="en", room_temp_c=float("inf"), base_temp_c=float("nan"), target_temp_c=20.0
        )
        is not None
    )
    assert (
        sensor_mod._format_pre_cooling_detail(
            lang="en", room_temp_c=23.0, base_temp_c=22.0, target_temp_c=float("nan")
        )
        is None
    )

    # Lung-Room status attributes: no arb, active pre-cooling, missing lung_env, non-finite offset.
    no_arb_coord = _as_coord(_FakeCoordinator(hass, entry, data=no_metrics))
    no_arb_attrs = sensor_mod._lung_room_status_attributes(no_arb_coord)
    assert no_arb_attrs is not None
    assert no_arb_attrs["winning_growbox_id"] is None
    assert no_arb_attrs["cooling_feasible"] is None
    assert no_arb_attrs["drying_feasible"] is None
    assert no_arb_attrs["pre_cooling_active"] is False
    assert "status_reason" not in no_arb_attrs

    precool_arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="e_enum",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=58.0,
        window_open_paused=False,
        transient_ventilation_throttled=True,
        commands=(),
        status=LungRoomStatus.COOLING,
        quiet_hours_active=True,
        pre_cooling_active=True,
        pre_cooling_offset_c=float("nan"),
        pre_cooling_target_temp_c=19.0,
        pre_cooling_base_temp_c=21.5,
    )
    precool_data = _make_data(room_arbitration=precool_arb)
    precool_attrs = sensor_mod._lung_room_status_attributes(
        _as_coord(_FakeCoordinator(hass, entry, data=precool_data))
    )
    assert precool_attrs is not None
    assert precool_attrs["pre_cooling_active"] is True
    assert precool_attrs["pre_cooling_offset_c"] == 0.0
    assert precool_attrs["pre_cooling_target_temp_c"] == 19.0
    assert precool_attrs["status_reason"] == precool_attrs["pre_cooling_detail"]
    assert precool_attrs["cooling_feasible"] is True
    assert precool_attrs["drying_feasible"] is True
    assert precool_attrs["room_to_tent_gain"] == 0.813

    # Active pre-cooling with missing target_temp omits status_reason; missing growbox temp -> no feas.
    no_target_arb = replace(precool_arb, pre_cooling_target_temp_c=None)
    no_temp_data = _make_data(
        growbox_temp=None,
        room_arbitration=no_target_arb,
    )
    no_temp_attrs = sensor_mod._lung_room_status_attributes(
        _as_coord(_FakeCoordinator(hass, entry, data=no_temp_data))
    )
    assert no_temp_attrs is not None
    assert no_temp_attrs["cooling_feasible"] is None
    assert "status_reason" not in no_temp_attrs


def test_run_day_attributes_and_archived_summary(hass: HomeAssistant) -> None:
    """Verify run_day attributes with and without archived runs, naive dates, and bad counters."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_run", title="Tent", data={})
    state = StoredGrowboxState(
        run_counter=cast(Any, False),
        counters=PersistentCounters(run_started_at=datetime(2026, 6, 1, 8, 0)),
        current_run_metadata=RunMetadata(run_name="Summer Grow"),
    )
    coord = _as_coord(_FakeCoordinator(hass, entry, stored_state=state))
    attrs = sensor_mod._run_day_extra_attributes(coord)
    assert attrs["run_number"] == 1
    assert attrs["run_name"] == "Summer Grow"
    assert attrs["run_started_at"] == "2026-06-01T08:00:00+00:00"
    assert attrs["archived_runs_count"] == 0
    assert "last_run_id" not in attrs

    archived = LastRunSummary(
        finished_at=datetime(2026, 5, 30, 10, 0),
        total_days=85,
        flower_days=56,
        total_energy_kwh=float("nan"),
        average_stability_score=float("inf"),
        run_id="run-001",
        metadata=RunMetadata(run_name="Spring Grow"),
        export_path="/tmp/export.json",
    )
    state.run_history.append(archived)
    attrs_arch = sensor_mod._run_day_extra_attributes(coord)
    assert attrs_arch["archived_runs_count"] == 1
    assert attrs_arch["last_run_id"] == "run-001"
    assert attrs_arch["last_run_finished_at"] == "2026-05-30T10:00:00+00:00"
    assert attrs_arch["last_run_energy_kwh"] is None
    assert attrs_arch["last_run_stability_score"] is None
    assert attrs_arch["last_run_export_path"] == "/tmp/export.json"


async def test_lifetime_energy_sensor_restore_cold_boot_rollover_and_overflow(
    hass: HomeAssistant,
) -> None:
    """Verify monotonic lifetime energy across restarts, cold boots, rollovers, and corrupt inputs."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_life", title="Tent", data={})
    entry.add_to_hass(hass)

    # 1) Cold-boot restore -> first tick does not double-count current_run_kwh.
    cold_fake = _FakeCoordinator(hass, entry, data=None)
    cold_sensor = KrautControlLifetimeEnergySensor(_as_coord(cold_fake))
    cold_sensor.hass = hass
    with patch.object(
        cold_sensor,
        "async_get_last_sensor_data",
        AsyncMock(
            return_value=SensorExtraStoredData(native_value=50.0, native_unit_of_measurement="kWh")
        ),
    ):
        await cold_sensor.async_added_to_hass()
    assert cold_sensor.native_value is None

    # First tick arrives after cold boot: total stays 50.0 (not 55.0).
    cold_fake.data = _make_data(
        counters=PersistentCounters(
            energy=EnergyCounters(lifetime_energy_kwh=48.0, energy_kwh_current_run=5.0)
        )
    )
    with patch.object(cold_sensor, "async_write_ha_state", MagicMock()):
        cold_sensor._handle_coordinator_update()
    assert cold_sensor.native_value == 50.0

    # Second tick increments by +1.5.
    cold_fake.data = _make_data(
        counters=PersistentCounters(
            energy=EnergyCounters(lifetime_energy_kwh=49.5, energy_kwh_current_run=6.5)
        )
    )
    with patch.object(cold_sensor, "async_write_ha_state", MagicMock()):
        cold_sensor._handle_coordinator_update()
    assert cold_sensor.native_value == 51.5

    # Run archival reset rolls new run kWh (0.25) into monotonic total without dipping.
    cold_fake.data = _make_data(
        counters=PersistentCounters(
            energy=EnergyCounters(lifetime_energy_kwh=49.75, energy_kwh_current_run=0.25)
        )
    )
    with patch.object(cold_sensor, "async_write_ha_state", MagicMock()):
        cold_sensor._handle_coordinator_update()
    assert cold_sensor.native_value == 51.75

    # Corrupt NaN/negative tick values do not poison or clobber state.
    cold_fake.data = _make_data(
        counters=PersistentCounters(
            energy=EnergyCounters(lifetime_energy_kwh=float("nan"), energy_kwh_current_run=-2.0)
        )
    )
    with patch.object(cold_sensor, "async_write_ha_state", MagicMock()):
        cold_sensor._handle_coordinator_update()
    assert cold_sensor.native_value == 51.75

    # 2) Direct helper check for addition overflow protection.
    total, last_run = sensor_mod._advance_lifetime_kwh(
        1e308,
        0.0,
        lifetime_kwh=None,
        current_run_kwh=1e308,
    )
    assert total == 1e308
    assert last_run == 1e308

    # 3) Normal boot with populated data + None / valid restore in async_added_to_hass.
    warm_fake = _FakeCoordinator(
        hass,
        entry,
        data=_make_data(
            counters=PersistentCounters(
                energy=EnergyCounters(lifetime_energy_kwh=20.0, energy_kwh_current_run=4.0)
            )
        ),
    )
    warm_sensor = KrautControlLifetimeEnergySensor(_as_coord(warm_fake))
    warm_sensor.hass = hass
    assert warm_sensor.native_value == 20.0
    with patch.object(warm_sensor, "async_get_last_sensor_data", AsyncMock(return_value=None)):
        await warm_sensor.async_added_to_hass()
    assert warm_sensor.native_value == 20.0

    with patch.object(
        warm_sensor,
        "async_get_last_sensor_data",
        AsyncMock(
            return_value=SensorExtraStoredData(native_value=35.25, native_unit_of_measurement="kWh")
        ),
    ):
        await warm_sensor.async_added_to_hass()
    assert warm_sensor.native_value == 35.25


def test_run_cost_sensor_tariff_overflow_and_archived_summary(hass: HomeAssistant) -> None:
    """Verify run cost calculations, tariff guards, overflow safety, and archived cost fallback."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_cost",
        title="Tent",
        data={},
        options={CONF_ELECTRICITY_PRICE_PER_KWH: 0.40},
    )
    entry.add_to_hass(hass)
    hass.config.currency = "EUR"

    fake = _FakeCoordinator(hass, entry, data=_make_data())
    sensor = KrautControlRunCostSensor(_as_coord(fake))
    assert sensor.native_unit_of_measurement is None
    sensor.hass = hass
    assert sensor.native_unit_of_measurement == "EUR"
    assert sensor.native_value == 5.0
    assert sensor.last_reset == _BASE_NOW - timedelta(days=10)
    assert sensor.extra_state_attributes is None

    # Corrupt negative / NaN / overflow kWh returns None.
    fake.data = _make_data(
        counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=-1.0))
    )
    assert sensor.native_value is None

    entry_huge = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_cost_huge",
        title="Tent",
        data={},
        options={CONF_ELECTRICITY_PRICE_PER_KWH: 10.0},
    )
    huge_sensor = KrautControlRunCostSensor(
        _as_coord(
            _FakeCoordinator(
                hass,
                entry_huge,
                data=_make_data(
                    counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=1e308))
                ),
            )
        )
    )
    assert huge_sensor.native_value is None

    # Negative tariff clamps to 0.0; invalid tariff falls back to default.
    neg_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_neg_price",
        title="Tent",
        data={},
        options={CONF_ELECTRICITY_PRICE_PER_KWH: -0.5},
    )
    assert sensor_mod._electricity_price(_as_coord(_FakeCoordinator(hass, neg_entry))) == 0.0
    bad_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_bad_price",
        title="Tent",
        data={},
        options={CONF_ELECTRICITY_PRICE_PER_KWH: float("nan")},
    )
    assert (
        sensor_mod._electricity_price(_as_coord(_FakeCoordinator(hass, bad_entry)))
        == DEFAULT_ELECTRICITY_PRICE_PER_KWH
    )

    # Archived run cost: explicit estimated_cost > recomputed from total_energy_kwh > None if bad.
    fake.stored_state.run_history.append(
        LastRunSummary(
            finished_at=_BASE_NOW,
            total_days=70,
            flower_days=49,
            total_energy_kwh=100.0,
            estimated_cost=37.5,
        )
    )
    attrs_est = sensor.extra_state_attributes
    assert attrs_est is not None
    assert attrs_est["last_run_cost"] == 37.5
    assert attrs_est["archived_runs_count"] == 1

    fake.stored_state.run_history[-1] = LastRunSummary(
        finished_at=_BASE_NOW,
        total_days=70,
        flower_days=49,
        total_energy_kwh=100.0,
        estimated_cost=None,
    )
    attrs_recomp = sensor.extra_state_attributes
    assert attrs_recomp is not None
    assert attrs_recomp["last_run_cost"] == 40.0

    fake.stored_state.run_history[-1] = LastRunSummary(
        finished_at=_BASE_NOW,
        total_days=70,
        flower_days=49,
        total_energy_kwh=float("nan"),
        estimated_cost=float("inf"),
    )
    attrs_corrupt = sensor.extra_state_attributes
    assert attrs_corrupt is not None
    assert attrs_corrupt["last_run_cost"] is None


def test_projected_run_cost_sensor_warmup_forecast_genetics_and_role_energy(
    hass: HomeAssistant,
) -> None:
    """Verify projected cost genetics fallback, warmup vs completed attrs, and role energy guard."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_proj",
        title="Tent",
        data={CONF_GENETICS_TYPE: "autoflower"},
        options={
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
        },
    )
    entry.add_to_hass(hass)
    hass.config.currency = "USD"

    # 1) Warmup incomplete (< 24h elapsed) + whitespace-only metadata genetics falls back to entry.
    warmup_state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        current_run_metadata=RunMetadata(genetics_type="   "),
    )
    warmup_data = _make_data(
        counters=PersistentCounters(
            run_started_at=_BASE_NOW - timedelta(hours=6),
            phase_started_at=_BASE_NOW - timedelta(hours=6),
            energy=EnergyCounters(
                energy_kwh_current_run=1.2,
                role_energy_kwh=(
                    ("grow_light", 1.12346),
                    ("exhaust_fan", 0.0),
                    ("heater", -0.0),
                    ("cooler", -2.5),
                    ("humidifier", float("nan")),
                    ("dehumidifier", float("inf")),
                    ("circulation_fan", cast(Any, True)),
                    ("bad_str", cast(Any, "4.0")),
                    ("bad_none", cast(Any, None)),
                    ("bad_huge", cast(Any, 10**400)),
                ),
            ),
        )
    )
    fake = _FakeCoordinator(hass, entry, data=warmup_data, stored_state=warmup_state)
    proj_sensor = KrautControlProjectedRunCostSensor(_as_coord(fake))
    assert proj_sensor.native_unit_of_measurement is None
    proj_sensor.hass = hass
    assert proj_sensor.native_unit_of_measurement == "USD"
    assert proj_sensor.native_value is None
    warmup_attrs = proj_sensor.extra_state_attributes
    assert warmup_attrs is not None
    assert warmup_attrs["warmup_complete"] is False
    assert warmup_attrs["elapsed_hours"] == 6.0
    assert warmup_attrs["genetics"] == "autoflower"
    assert warmup_attrs["role_energy_kwh"] == {"grow_light": 1.1235}

    # 2) Completed forecast (>= 24h elapsed with energy) + GeneticsType enum on metadata.
    fake.stored_state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        current_run_metadata=RunMetadata(genetics_type=cast(Any, GeneticsType.PHOTOPERIOD)),
    )
    fake.data = _make_data(
        counters=PersistentCounters(
            run_started_at=_BASE_NOW - timedelta(hours=72),
            phase_started_at=_BASE_NOW - timedelta(hours=72),
            energy=EnergyCounters(
                energy_kwh_current_run=18.0,
                phase_energy_kwh=18.0,
                phase_energy_hours=72.0,
                role_energy_kwh=(("grow_light", 15.0), ("exhaust_fan", 3.0)),
            ),
        )
    )
    val = proj_sensor.native_value
    assert val is not None and val > 0.0
    done_attrs = proj_sensor.extra_state_attributes
    assert done_attrs is not None
    assert done_attrs["warmup_complete"] is True
    assert done_attrs["genetics"] == "photoperiod"
    assert done_attrs["phase"] == "early_flower"
    assert isinstance(done_attrs["phase_breakdown"], list)
    assert done_attrs["role_energy_kwh"] == {"grow_light": 15.0, "exhaust_fan": 3.0}

    # 3) _compute_projection direct path with non-finite projected_total_cost returns None.
    bad_forecast = RunEnergyProjection(
        projection=ProjectedRunCost(
            projected_total_cost=float("nan"),
            projected_total_kwh=100.0,
            avg_daily_kwh=5.0,
            avg_daily_cost=1.5,
            assumed_remaining_days=10,
            elapsed_days=3,
        ),
        elapsed_hours=72.0,
        phase_day=3,
        assumed_remaining_days=10,
    )
    assert proj_sensor._compute_projection().projection is not None
    with patch.object(proj_sensor, "_compute_projection_for_data", return_value=bad_forecast):
        assert proj_sensor.native_value is None


def test_detached_subentry_safety_and_subentry_sensors(hass: HomeAssistant) -> None:
    """Verify availability, detached-subentry safety, type checks, and subentry sensor telemetry."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="e_sub", title="Tent", data={})
    lung_sub = _make_subentry(
        subentry_id="sub_lung_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
    )
    jar_sub = _make_subentry(
        subentry_id="sub_jar_1",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar 1",
    )
    irr_sub = _make_subentry(
        subentry_id="sub_irr_1",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Bed 1",
    )
    _attach_subentry(entry, lung_sub)
    _attach_subentry(entry, jar_sub)
    _attach_subentry(entry, irr_sub)
    entry.add_to_hass(hass)

    jar_snap = CuringContainerSnapshot(
        container_id="sub_jar_1",
        name="Jar 1",
        humidity_pct=61.2,
        temperature_c=19.8,
    )
    irr_rt = _make_irrigation_runtime("sub_irr_1")
    fake = _FakeCoordinator(
        hass,
        entry,
        data=_make_data(
            curing_containers=(jar_snap,),
            irrigation_zones={"sub_irr_1": irr_rt},
        ),
    )
    coord = _as_coord(fake)

    # Mismatched subentry_type is rejected loudly in KrautControlSubentrySensor.__init__.
    with pytest.raises(ValueError, match="requires a"):
        KrautControlSubentrySensor(
            coord,
            jar_sub,
            _irrigation_desc("irrigation_status"),
            subentry_model="Modular Irrigation Zone",
            lookup_fn=sensor_mod._lookup_irrigation_zone,
        )

    # Lung-Room KrautControlSensor: available when attached; unavailable & None when detached.
    lung_status = KrautControlSensor(coord, _growbox_desc("lung_room_status"), subentry=lung_sub)
    lung_energy_like = KrautControlSensor(coord, _growbox_desc("run_energy"), subentry=lung_sub)
    assert lung_status.available is True
    assert lung_status.native_value == "standby"
    assert lung_status.extra_state_attributes is not None
    assert lung_energy_like.last_reset is not None

    # Coordinator failure makes entity unavailable.
    fake.last_update_success = False
    assert lung_status.available is False
    fake.last_update_success = True

    # Detaching the Lung-Room subentry disables availability and clears values/attrs/last_reset.
    _detach_subentry(entry, "sub_lung_1")
    assert lung_status.available is False
    assert lung_status.native_value is None
    assert lung_status.extra_state_attributes is None
    assert lung_energy_like.last_reset is None

    # Replacing ID with a different subentry_type still counts as detached.
    _attach_subentry(
        entry,
        _make_subentry(
            subentry_id="sub_lung_1",
            subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
            title="Wrong Type",
        ),
    )
    assert lung_status.available is False

    # Curing sensors: humidity & temperature readings, missing runtime, and detachment.
    jar_hum = KrautControlSubentrySensor(
        coord,
        jar_sub,
        _curing_desc("curing_jar_humidity"),
        subentry_model="Curing Container Monitor",
        lookup_fn=sensor_mod._lookup_curing_container,
    )
    jar_temp = KrautControlSubentrySensor(
        coord,
        jar_sub,
        _curing_desc("curing_jar_temperature"),
        subentry_model="Curing Container Monitor",
        lookup_fn=sensor_mod._lookup_curing_container,
    )
    assert jar_hum.available is True
    assert jar_hum.native_value == 61.2
    assert jar_temp.native_value == 19.8

    # Missing jar in coordinator.data returns None while staying attached.
    fake.data = _make_data(curing_containers=(), irrigation_zones={})
    assert jar_hum.available is True
    assert jar_hum.native_value is None

    # Detaching jar makes it unavailable and returns None even when data still holds snapshot.
    fake.data = _make_data(curing_containers=(jar_snap,), irrigation_zones={"sub_irr_1": irr_rt})
    _detach_subentry(entry, "sub_jar_1")
    assert jar_hum.available is False
    assert jar_hum.native_value is None

    # Irrigation sensors: all 6 descriptions, invalid enum, negative runtime, non-finite telemetry.
    irr_entities = {
        desc.key: KrautControlSubentrySensor(
            coord,
            irr_sub,
            desc,
            subentry_model="Modular Irrigation Zone",
            lookup_fn=sensor_mod._lookup_irrigation_zone,
        )
        for desc in IRRIGATION_SENSOR_DESCRIPTIONS
    }
    assert irr_entities["irrigation_status"].available is True
    assert irr_entities["irrigation_status"].native_value == "idle"
    assert irr_entities["irrigation_daily_runtime"].native_value == 36.0
    assert irr_entities["soil_moisture"].native_value == 48.5
    assert irr_entities["reservoir_ec"].native_value == 1.65
    assert irr_entities["reservoir_ph"].native_value == 6.1
    assert irr_entities["reservoir_water_temperature"].native_value == 20.5

    corrupt_rt = _make_irrigation_runtime(
        "sub_irr_1",
        status=cast(Any, "not_a_zone_status"),
        daily_runtime_seconds=-5.0,
        soil_moisture_vwc_pct=float("nan"),
        ec_ms_cm=float("inf"),
        ph=-0.0,
        water_temp_c=float("-inf"),
    )
    fake.data = _make_data(irrigation_zones={"sub_irr_1": corrupt_rt})
    assert irr_entities["irrigation_status"].native_value is None
    assert irr_entities["irrigation_daily_runtime"].native_value is None
    assert irr_entities["soil_moisture"].native_value is None
    assert irr_entities["reservoir_ec"].native_value is None
    assert irr_entities["reservoir_ph"].native_value == 0.0
    assert irr_entities["reservoir_water_temperature"].native_value is None

    # Missing runtime returns None; coordinator failure / detachment turns available False.
    fake.data = _make_data(irrigation_zones={})
    assert irr_entities["irrigation_status"].native_value is None

    fake.last_update_success = False
    assert irr_entities["irrigation_status"].available is False
    fake.last_update_success = True
    _detach_subentry(entry, "sub_irr_1")
    assert irr_entities["irrigation_status"].available is False
    assert irr_entities["irrigation_status"].native_value is None

    # Growbox sensor with extra_attrs_fn (stability_score) and sensor without extra_attrs_fn.
    stab_ent = KrautControlSensor(coord, _growbox_desc("stability_score"))
    assert stab_ent.extra_state_attributes is not None
    temp_ent = KrautControlSensor(coord, _growbox_desc("canopy_temperature"))
    assert temp_ent.extra_state_attributes is None


def test_write_signature_gating_on_stability_and_projected_cost(hass: HomeAssistant) -> None:
    """Verify change-gated state writes skip no-op unrecorded-attribute drift and write on changes."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_gate",
        title="Gate Tent",
        data={CONF_GENETICS_TYPE: "photoperiod"},
        options={CONF_ELECTRICITY_PRICE_PER_KWH: 0.35},
    )
    entry.add_to_hass(hass)
    hass.config.currency = "EUR"

    # 1) stability_score: cold boot (None data), unavailable, flat value + drifting run_avg, change.
    fake = _FakeCoordinator(hass, entry, data=None)
    coord = _as_coord(fake)
    stab = KrautControlSensor(coord, _growbox_desc("stability_score"))
    stab.hass = hass
    stab.entity_id = "sensor.gate_tent_stability_score"
    assert sensor_mod._stability_write_signature(coord, None) == (None, None)
    assert stab._write_signature() == (True, (None, None))
    fake.last_update_success = False
    assert stab._write_signature() == (False,)
    fake.last_update_success = True

    fake.data = _make_data(
        counters=PersistentCounters(
            stability_score_ema=91.4,
            run_stability_sum_hours=900.0,
            run_stability_hours=10.0,
        )
    )
    with patch.object(Entity, "_async_write_ha_state", MagicMock()) as base_write:
        stab._async_write_ha_state()
        assert base_write.call_count == 1
        # Only run_average_score drifts -> suppressed.
        fake.data = _make_data(
            counters=PersistentCounters(
                stability_score_ema=91.4,
                run_stability_sum_hours=902.5,
                run_stability_hours=10.1,
            )
        )
        stab._handle_coordinator_update()
        assert base_write.call_count == 1
        # EMA changes by 0.1 -> writes state.
        fake.data = _make_data(
            counters=PersistentCounters(
                stability_score_ema=91.3,
                run_stability_sum_hours=902.5,
                run_stability_hours=10.1,
            )
        )
        stab._handle_coordinator_update()
        assert base_write.call_count == 2

    # Un-gated sensor always writes on coordinator updates without tracking a signature.
    temp = KrautControlSensor(coord, _growbox_desc("canopy_temperature"))
    temp.hass = hass
    temp.entity_id = "sensor.gate_tent_canopy_temperature"
    assert temp._write_signature() is None
    with patch.object(Entity, "_async_write_ha_state", MagicMock()) as temp_write:
        temp._async_write_ha_state()
        temp._handle_coordinator_update()
        assert temp_write.call_count == 2

    # 2) KrautControlProjectedRunCostSensor: cold boot, unavailable, warmup drift, completed change.
    proj_fake = _FakeCoordinator(hass, entry, data=None)
    proj = KrautControlProjectedRunCostSensor(_as_coord(proj_fake))
    proj.hass = hass
    proj.entity_id = "sensor.gate_tent_projected_run_electricity_cost"
    assert proj._write_signature() == (True, "EUR", None)
    proj_fake.last_update_success = False
    assert proj._write_signature() == (False,)
    proj_fake.last_update_success = True

    proj_fake.data = _make_data(
        counters=PersistentCounters(
            run_started_at=_BASE_NOW - timedelta(hours=6),
            phase_started_at=_BASE_NOW - timedelta(hours=6),
            energy=EnergyCounters(
                energy_kwh_current_run=1.0,
                role_energy_kwh=(("grow_light", 1.0),),
            ),
        )
    )
    with patch.object(Entity, "_async_write_ha_state", MagicMock()) as proj_write:
        proj._async_write_ha_state()
        assert proj_write.call_count == 1
        # Tick elapsed_hours + role_energy_kwh during warmup -> suppressed.
        proj_fake.data = _make_data(
            now_utc=_BASE_NOW + timedelta(minutes=30),
            counters=PersistentCounters(
                run_started_at=_BASE_NOW - timedelta(hours=6),
                phase_started_at=_BASE_NOW - timedelta(hours=6),
                energy=EnergyCounters(
                    energy_kwh_current_run=1.05,
                    role_energy_kwh=(("grow_light", 1.05),),
                ),
            ),
        )
        proj._handle_coordinator_update()
        assert proj_write.call_count == 1
        # Warmup completes -> writes state immediately.
        proj_fake.data = _make_data(
            counters=PersistentCounters(
                run_started_at=_BASE_NOW - timedelta(hours=48),
                phase_started_at=_BASE_NOW - timedelta(hours=48),
                energy=EnergyCounters(
                    energy_kwh_current_run=12.0,
                    phase_energy_kwh=12.0,
                    phase_energy_hours=48.0,
                    role_energy_kwh=(("grow_light", 12.0),),
                ),
            )
        )
        proj._handle_coordinator_update()
        assert proj_write.call_count == 2


def test_projected_run_cost_sensor_mother_mode_rolling_30d_and_warmup_attrs(
    hass: HomeAssistant,
) -> None:
    """Mother-mode projected cost sensor uses rolling_30d and exposes run_type='mother' only in mother mode."""
    from custom_components.kraut_control.persistence import RunMetadata

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Mother Cost Tent",
        data={CONF_NAME: "Mother Cost Tent", CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        options={CONF_ELECTRICITY_PRICE_PER_KWH: 0.40},
    )
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        current_run_metadata=RunMetadata(run_type="mother"),
    )
    # 1) Warmup (< 24 h): native_value is None, assumed_remaining_days=30, run_type='mother'.
    fake_warmup = _FakeCoordinator(
        hass,
        entry,
        stored_state=state,
        data=_make_data(
            counters=PersistentCounters(
                run_started_at=_BASE_NOW - timedelta(hours=6),
                phase_started_at=_BASE_NOW - timedelta(hours=6),
                energy=EnergyCounters(energy_kwh_current_run=1.0),
            )
        ),
    )
    sensor_w = sensor_mod.KrautControlProjectedRunCostSensor(_as_coord(fake_warmup))
    assert sensor_w.native_value is None
    w_attrs = sensor_w.extra_state_attributes
    assert w_attrs is not None
    assert w_attrs["warmup_complete"] is False
    assert w_attrs["assumed_remaining_days"] == 30
    assert w_attrs["run_type"] == "mother"

    # 2) Post-warmup (>= 24 h): 5 days at 3 kWh/d -> 90 kWh * 0.40 = 36.0 EUR rolling 30d.
    fake_ready = _FakeCoordinator(
        hass,
        entry,
        stored_state=state,
        data=_make_data(
            counters=PersistentCounters(
                run_started_at=_BASE_NOW - timedelta(days=5),
                phase_started_at=_BASE_NOW - timedelta(days=5),
                energy=EnergyCounters(
                    energy_kwh_current_run=15.0,
                    phase_energy_kwh=15.0,
                    phase_energy_hours=120.0,
                ),
            )
        ),
    )
    sensor_r = sensor_mod.KrautControlProjectedRunCostSensor(_as_coord(fake_ready))
    assert sensor_r.native_value == pytest.approx(36.0, abs=0.05)
    r_attrs = sensor_r.extra_state_attributes
    assert r_attrs is not None
    assert r_attrs["warmup_complete"] is True
    assert r_attrs["forecast_method"] == "rolling_30d"
    assert r_attrs["assumed_remaining_days"] == 30
    assert r_attrs["run_type"] == "mother"

    # 3) Standard run omits 'run_type' from projected cost attributes.
    std_state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        current_run_metadata=RunMetadata(run_type="standard"),
    )
    fake_std = _FakeCoordinator(
        hass,
        entry,
        stored_state=std_state,
        data=fake_ready.data,
    )
    sensor_s = sensor_mod.KrautControlProjectedRunCostSensor(_as_coord(fake_std))
    s_attrs = sensor_s.extra_state_attributes
    assert s_attrs is not None
    assert "run_type" not in s_attrs
