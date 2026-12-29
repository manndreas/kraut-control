"""Dedicated unit tests for ``custom_components.kraut_control.climate``."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock

import pytest
from homeassistant.components.climate import (
    ClimateEntityFeature,
    ClimateServiceArgument,
    HVACAction,
    HVACMode,
)
from homeassistant.const import ATTR_TEMPERATURE, CONF_NAME, UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import climate as climate_mod
from custom_components.kraut_control.climate import (
    PARALLEL_UPDATES,
    KrautControlClimateEntity,
    async_setup_entry,
)
from custom_components.kraut_control.const import (
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_NIGHT_TEMP_OFFSET_C,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    KrautControlCoordinator,
    ResolvedPhotoperiod,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GrowthPhase,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    PriorityTier,
    RangeBand,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.cycle_guards import REASON_MIN_OFF_CYCLE_GUARD
from custom_components.kraut_control.entity import growbox_device_info
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.settings_catalog import TUNING_BOUNDS

_NOW_UTC = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
_DEFAULT_DAY_TEMP = RangeBand(24.0, 26.0)
_DEFAULT_NIGHT_TEMP = RangeBand(20.0, 22.0)


def _make_targets(
    *,
    day_temp: RangeBand = _DEFAULT_DAY_TEMP,
    night_temp: RangeBand = _DEFAULT_NIGHT_TEMP,
    control_temperature: bool = True,
    is_manual_targets: bool = False,
    manual_target_mode: ManualTargetMode | None = None,
) -> EffectivePhaseTargets:
    base = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    return replace(
        base,
        day_temp_c=day_temp,
        night_temp_c=night_temp,
        control_temperature=control_temperature,
        is_manual_targets=is_manual_targets,
        manual_target_mode=manual_target_mode,
    )


def _make_command(
    role: ActuatorRole,
    *,
    turn_on: bool = True,
    reason_key: str = "active",
    actuator_id: str | None = None,
) -> ActuatorCommand:
    return ActuatorCommand(
        actuator_id=actuator_id or f"switch.{role.value}",
        role=role,
        turn_on=turn_on,
        level_pct=100.0 if turn_on else 0.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key=reason_key,
    )


def _make_coordinator_data(
    *,
    status: ControllerStatus = ControllerStatus.OPTIMAL,
    temperature_c: object = 24.5,
    relative_humidity_pct: object = 55.0,
    targets: EffectivePhaseTargets | None = None,
    commands: tuple[ActuatorCommand, ...] = (),
    result_is_lights_on: bool = True,
) -> GrowboxCoordinatorData:
    resolved_targets = targets if targets is not None else _make_targets()
    growbox_env = ZoneEnvironment(
        zone=ZoneKind.GROWBOX,
        temperature_c=cast(float | None, temperature_c),
        relative_humidity_pct=cast(float | None, relative_humidity_pct),
    )
    snapshot = TickSnapshot(
        now_utc=_NOW_UTC,
        local_time=time(12, 0),
        local_dt=_NOW_UTC,
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolved_targets,
        config=ControllerConfig(),
        growbox=growbox_env,
        actuators=(),
        counters=PersistentCounters(),
    )
    result = TickResult(
        status=status,
        reason_key=status.value,
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=commands,
        safety_events=(),
        next_wakeup_utc=_NOW_UTC,
        counters=PersistentCounters(),
        is_lights_on=result_is_lights_on,
    )
    return GrowboxCoordinatorData(
        snapshot=snapshot,
        result=result,
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
    )


class _FakeClimateCoordinator:
    """Typed stand-in for ``KrautControlCoordinator`` exercising ``climate.py`` in isolation."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: MockConfigEntry,
        *,
        operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
        data: GrowboxCoordinatorData | None = None,
        scheduled_is_day: bool = True,
        fallback_targets: EffectivePhaseTargets | None = None,
        display_name: str = "Unit Tent",
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.data = data
        self.last_update_success = True
        self.stored_state = SimpleNamespace(operating_mode=operating_mode)
        self.scheduled_is_day = scheduled_is_day
        self._fallback_targets = fallback_targets or _make_targets()
        self._display_name = display_name
        self.photoperiod_calls: list[dict[str, object]] = []
        self.effective_targets_calls = 0
        self.async_set_operating_mode = AsyncMock(side_effect=self._apply_operating_mode)
        self.async_update_option_value = AsyncMock()

    async def _apply_operating_mode(self, mode: OperatingMode) -> None:
        self.stored_state.operating_mode = mode

    def growbox_display_name(self) -> str:
        return self._display_name

    def effective_targets(self) -> EffectivePhaseTargets:
        self.effective_targets_calls += 1
        if self.data is not None:
            return self.data.snapshot.targets
        return self._fallback_targets

    def resolve_effective_photoperiod(
        self,
        now_utc: datetime | None = None,
        local_dt: datetime | None = None,
        *,
        cfg: ControllerConfig | None = None,
        targets: EffectivePhaseTargets | None = None,
        counters: PersistentCounters | None = None,
        fresh_config: bool = False,
    ) -> ResolvedPhotoperiod:
        self.photoperiod_calls.append(
            {
                "now_utc": now_utc,
                "local_dt": local_dt,
                "cfg": cfg,
                "targets": targets,
                "counters": counters,
                "fresh_config": fresh_config,
            }
        )
        return ResolvedPhotoperiod(
            window=PhotoperiodWindow(
                is_lights_on=self.scheduled_is_day,
                minutes_into_period=120.0,
                minutes_until_transition=600.0,
                in_pre_dark_purge=False,
            ),
            next_transition_utc=None,
            effective_lights_on_time=time(6, 0),
            effective_hours_on=18.0,
            active_shift=None,
            completed_lights_on_time=None,
        )


def _make_entity(
    hass: HomeAssistant,
    *,
    entry_id: str = "entry_climate_1",
    options: dict[str, object] | None = None,
    operating_mode: OperatingMode = OperatingMode.AUTOPILOT,
    data: GrowboxCoordinatorData | None = None,
    scheduled_is_day: bool = True,
    fallback_targets: EffectivePhaseTargets | None = None,
) -> tuple[KrautControlClimateEntity, _FakeClimateCoordinator, MockConfigEntry]:
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id=entry_id,
        title="Unit Tent",
        data={CONF_NAME: "Unit Tent"},
        options=dict(options) if options is not None else {},
    )
    fake = _FakeClimateCoordinator(
        hass,
        entry,
        operating_mode=operating_mode,
        data=data,
        scheduled_is_day=scheduled_is_day,
        fallback_targets=fallback_targets,
    )
    entity = KrautControlClimateEntity(cast(KrautControlCoordinator, fake))
    return entity, fake, entry


def test_module_exports_and_static_entity_metadata(hass: HomeAssistant) -> None:
    """Expose RUF022-sorted ``__all__`` and preserve snapshot-visible ClimateEntity capabilities."""
    assert climate_mod.__all__ == [
        "PARALLEL_UPDATES",
        "KrautControlClimateEntity",
        "async_setup_entry",
    ]
    assert PARALLEL_UPDATES == 0

    entity, fake, entry = _make_entity(hass, entry_id="01TESTCLIMATEENTRY000000")
    assert entity.unique_id == entity_unique_id(entry.entry_id, "growbox_climate")
    assert entity.translation_key == "growbox_climate"
    assert entity.has_entity_name is True
    assert entity.device_info == growbox_device_info(cast(KrautControlCoordinator, fake))
    assert entity.native_temperature_unit == UnitOfTemperature.CELSIUS
    assert entity.hvac_modes == [HVACMode.AUTO, HVACMode.OFF]
    assert entity.supported_features == (
        ClimateEntityFeature.TARGET_TEMPERATURE_RANGE
        | ClimateEntityFeature.TURN_ON
        | ClimateEntityFeature.TURN_OFF
    )
    assert int(entity.supported_features) == 386
    assert entity.min_temp == TUNING_BOUNDS[OPT_MANUAL_TARGET_TEMP_C].minimum == 12.0
    assert entity.max_temp == 35.0
    assert entity.target_temperature_step == 0.5


async def test_async_setup_entry_registers_single_climate_entity(hass: HomeAssistant) -> None:
    """Register one ``KrautControlClimateEntity`` bound to ``entry.runtime_data.coordinator``."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_setup_climate",
        title="Setup Tent",
        data={CONF_NAME: "Setup Tent"},
    )
    fake = _FakeClimateCoordinator(hass, entry)
    entry.runtime_data = SimpleNamespace(coordinator=fake)

    added: list[object] = []

    def _add_entities(
        new_entities: Any,
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add, config_subentry_id
        added.extend(new_entities)

    await async_setup_entry(
        hass,
        cast(KrautControlConfigEntry, entry),
        _add_entities,
    )

    assert len(added) == 1
    assert isinstance(added[0], KrautControlClimateEntity)
    assert added[0].unique_id == entity_unique_id(entry.entry_id, "growbox_climate")


@pytest.mark.parametrize(
    ("operating_mode", "expected_hvac_mode", "expected_hvac_action"),
    [
        (OperatingMode.AUTOPILOT, HVACMode.AUTO, None),
        (OperatingMode.MANUAL, HVACMode.AUTO, None),
        (OperatingMode.STANDBY, HVACMode.OFF, HVACAction.OFF),
        (OperatingMode.ADVISOR, HVACMode.OFF, HVACAction.OFF),
    ],
)
def test_cold_boot_properties_handle_coordinator_data_none(
    hass: HomeAssistant,
    operating_mode: OperatingMode,
    expected_hvac_mode: HVACMode,
    expected_hvac_action: HVACAction | None,
) -> None:
    """Every property remains safe before the first coordinator tick completes."""
    entity, _fake, _entry = _make_entity(hass, operating_mode=operating_mode, data=None)
    assert entity.hvac_mode is expected_hvac_mode
    assert entity.hvac_action is expected_hvac_action
    assert entity.native_current_temperature is None
    assert entity.current_humidity is None
    assert entity.native_target_temperature_low is None
    assert entity.native_target_temperature_high is None


@pytest.mark.parametrize(
    ("raw_temp", "raw_rh", "expected_temp", "expected_rh"),
    [
        (24.5, 52.5, 24.5, 52.5),
        (24, 50, 24.0, 50.0),
        (-0.0, -0.0, 0.0, 0.0),
        (None, None, None, None),
        (float("nan"), float("nan"), None, None),
        (float("inf"), float("-inf"), None, None),
        (True, False, None, None),
        ("24.5", "55.0", None, None),
    ],
)
def test_telemetry_properties_sanitize_non_finite_and_bool_values(
    hass: HomeAssistant,
    raw_temp: object,
    raw_rh: object,
    expected_temp: float | None,
    expected_rh: float | None,
) -> None:
    """Non-finite, bool, and non-numeric telemetry values fail safely to ``None``."""
    data = _make_coordinator_data(temperature_c=raw_temp, relative_humidity_pct=raw_rh)
    entity, _fake, _entry = _make_entity(hass, data=data)

    temp = entity.native_current_temperature
    rh = entity.current_humidity
    assert temp == expected_temp
    assert rh == expected_rh
    if expected_temp == 0.0 and temp is not None:
        assert math.copysign(1.0, temp) == 1.0
    if expected_rh == 0.0 and rh is not None:
        assert math.copysign(1.0, rh) == 1.0


def test_target_temperature_bounds_follow_planned_photoperiod_and_axis_toggle(
    hass: HomeAssistant,
) -> None:
    """Expose day/night corridors via planned photoperiod and ``None`` when temp axis is off."""
    targets = _make_targets(day_temp=RangeBand(24.5, 25.5), night_temp=RangeBand(19.5, 20.5))

    day_entity, fake_day, _ = _make_entity(
        hass,
        data=_make_coordinator_data(targets=targets, result_is_lights_on=False),
        scheduled_is_day=True,
    )
    assert day_entity.native_target_temperature_low == 24.5
    assert day_entity.native_target_temperature_high == 25.5
    assert len(fake_day.photoperiod_calls) == 2

    night_entity, _, _ = _make_entity(
        hass,
        data=_make_coordinator_data(targets=targets, result_is_lights_on=True),
        scheduled_is_day=False,
    )
    assert night_entity.native_target_temperature_low == 19.5
    assert night_entity.native_target_temperature_high == 20.5

    disabled_targets = _make_targets(
        control_temperature=False,
        is_manual_targets=True,
        manual_target_mode=ManualTargetMode.VPD_ONLY,
    )
    disabled_entity, _, _ = _make_entity(
        hass,
        operating_mode=OperatingMode.MANUAL,
        data=_make_coordinator_data(targets=disabled_targets),
    )
    assert disabled_entity.native_target_temperature_low is None
    assert disabled_entity.native_target_temperature_high is None


@pytest.mark.parametrize(
    ("status", "expected_action"),
    [
        (ControllerStatus.STANDBY, HVACAction.OFF),
        (ControllerStatus.ADVISOR_OBSERVING, HVACAction.OFF),
        (ControllerStatus.EMERGENCY_LEAK_LOCKOUT, HVACAction.OFF),
        (ControllerStatus.COOLING_ACTIVE, HVACAction.COOLING),
        (ControllerStatus.COOLING_PASSIVE, HVACAction.COOLING),
        (ControllerStatus.EMERGENCY_THERMAL_CUTOFF, HVACAction.COOLING),
        (ControllerStatus.HEATING, HVACAction.HEATING),
        (ControllerStatus.DEHUMIDIFYING, HVACAction.DRYING),
        (ControllerStatus.PRE_DARK_PURGE, HVACAction.FAN),
        (ControllerStatus.OPTIMAL, HVACAction.IDLE),
        (ControllerStatus.OUT_OF_RANGE, HVACAction.IDLE),
        (ControllerStatus.HUMIDIFYING, HVACAction.IDLE),
        (ControllerStatus.PAUSED_DOOR_OPEN, HVACAction.IDLE),
        (ControllerStatus.PAUSED_WINDOW_OPEN, HVACAction.IDLE),
        (ControllerStatus.PAUSED_MAINTENANCE, HVACAction.IDLE),
        (ControllerStatus.MANUAL_OVERRIDE, HVACAction.IDLE),
        (ControllerStatus.FAULT_EMPTY_TANK, HVACAction.IDLE),
    ],
)
@pytest.mark.parametrize("operating_mode", [OperatingMode.AUTOPILOT, OperatingMode.MANUAL])
def test_hvac_action_maps_every_controller_status_in_active_modes(
    hass: HomeAssistant,
    operating_mode: OperatingMode,
    status: ControllerStatus,
    expected_action: HVACAction,
) -> None:
    """Every ``ControllerStatus`` maps deterministically in Autopilot and Manual modes."""
    entity, _, _ = _make_entity(
        hass,
        operating_mode=operating_mode,
        data=_make_coordinator_data(status=status),
    )
    assert entity.hvac_mode is HVACMode.AUTO
    assert entity.hvac_action is expected_action


@pytest.mark.parametrize("operating_mode", [OperatingMode.STANDBY, OperatingMode.ADVISOR])
@pytest.mark.parametrize(
    "status",
    [
        ControllerStatus.HEATING,
        ControllerStatus.COOLING_ACTIVE,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        ControllerStatus.INSPECTION_LIGHT,
    ],
)
def test_hvac_action_is_always_off_in_standby_and_advisor(
    hass: HomeAssistant,
    operating_mode: OperatingMode,
    status: ControllerStatus,
) -> None:
    """Non-active operating modes always expose ``HVACMode.OFF`` and ``HVACAction.OFF``."""
    entity, _, _ = _make_entity(
        hass,
        operating_mode=operating_mode,
        data=_make_coordinator_data(
            status=status,
            commands=(_make_command(ActuatorRole.HEATER, turn_on=True),),
        ),
    )
    assert entity.hvac_mode is HVACMode.OFF
    assert entity.hvac_action is HVACAction.OFF


@pytest.mark.parametrize(
    ("commands", "temp_c", "control_temp", "expected_action"),
    [
        (
            (_make_command(ActuatorRole.DEHUMIDIFIER, turn_on=True),),
            24.5,
            True,
            HVACAction.DRYING,
        ),
        (
            (
                _make_command(
                    ActuatorRole.DEHUMIDIFIER,
                    turn_on=False,
                    reason_key=REASON_MIN_OFF_CYCLE_GUARD,
                ),
            ),
            24.5,
            True,
            HVACAction.DRYING,
        ),
        (
            (_make_command(ActuatorRole.COOLER, turn_on=True),),
            24.5,
            True,
            HVACAction.COOLING,
        ),
        (
            (
                _make_command(
                    ActuatorRole.COOLER,
                    turn_on=False,
                    reason_key=REASON_MIN_OFF_CYCLE_GUARD,
                ),
            ),
            24.5,
            True,
            HVACAction.COOLING,
        ),
        (
            (_make_command(ActuatorRole.HEATER, turn_on=True),),
            24.5,
            True,
            HVACAction.HEATING,
        ),
        (
            (
                _make_command(
                    ActuatorRole.HEATER,
                    turn_on=False,
                    reason_key=REASON_MIN_OFF_CYCLE_GUARD,
                ),
            ),
            24.5,
            True,
            HVACAction.HEATING,
        ),
        # Priority order: DEHUMIDIFIER > COOLER > HEATER
        (
            (
                _make_command(ActuatorRole.HEATER, turn_on=True),
                _make_command(ActuatorRole.COOLER, turn_on=True),
                _make_command(ActuatorRole.DEHUMIDIFIER, turn_on=True),
            ),
            24.5,
            True,
            HVACAction.DRYING,
        ),
        (
            (
                _make_command(ActuatorRole.HEATER, turn_on=True),
                _make_command(ActuatorRole.COOLER, turn_on=True),
            ),
            24.5,
            True,
            HVACAction.COOLING,
        ),
        # Off appliances with idle reason do not trigger active actions
        (
            (_make_command(ActuatorRole.HEATER, turn_on=False, reason_key="idle"),),
            24.5,
            True,
            HVACAction.IDLE,
        ),
        # Exhaust-inferred actions during inspection light
        (
            (_make_command(ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="pre_dark_purge"),),
            24.5,
            True,
            HVACAction.FAN,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_heating"
                ),
            ),
            19.0,
            True,
            HVACAction.HEATING,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN,
                    turn_on=True,
                    reason_key="passive_exhaust_dehumidifying",
                ),
            ),
            24.5,
            True,
            HVACAction.DRYING,
        ),
        # Hot-intake drying balance must report DRYING rather than falsely reporting COOLING
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN,
                    turn_on=True,
                    reason_key="balanced_exhaust_drying_vs_heat",
                ),
            ),
            28.0,
            True,
            HVACAction.DRYING,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN,
                    turn_on=True,
                    reason_key="balanced_exhaust_drying_vs_cold",
                ),
            ),
            18.0,
            True,
            HVACAction.DRYING,
        ),
        (
            (_make_command(ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="mold_guard_purge"),),
            28.0,
            True,
            HVACAction.DRYING,
        ),
        # Passive exhaust cooling requires active temp band, finite temp > high, non-idle reason
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_cooling"
                ),
            ),
            27.5,
            True,
            HVACAction.COOLING,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_cooling"
                ),
            ),
            26.0,
            True,
            HVACAction.IDLE,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_cooling"
                ),
            ),
            27.5,
            False,
            HVACAction.IDLE,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_cooling"
                ),
            ),
            None,
            True,
            HVACAction.IDLE,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_cooling"
                ),
            ),
            float("inf"),
            True,
            HVACAction.IDLE,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="passive_exhaust_cooling"
                ),
            ),
            float("nan"),
            True,
            HVACAction.IDLE,
        ),
        (
            (_make_command(ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="odor_baseline"),),
            28.0,
            True,
            HVACAction.IDLE,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=True, reason_key="retain_heat_or_moisture"
                ),
            ),
            28.0,
            True,
            HVACAction.IDLE,
        ),
        (
            (
                _make_command(
                    ActuatorRole.EXHAUST_FAN, turn_on=False, reason_key="passive_exhaust_cooling"
                ),
            ),
            28.0,
            True,
            HVACAction.IDLE,
        ),
        ((), 28.0, True, HVACAction.IDLE),
    ],
)
def test_hvac_action_during_inspection_light(
    hass: HomeAssistant,
    commands: tuple[ActuatorCommand, ...],
    temp_c: object,
    control_temp: bool,
    expected_action: HVACAction,
) -> None:
    """Infer truthful HVAC demand during ``INSPECTION_LIGHT`` across appliances and exhaust."""
    targets = _make_targets(day_temp=RangeBand(24.0, 26.0), control_temperature=control_temp)
    entity, _, _ = _make_entity(
        hass,
        data=_make_coordinator_data(
            status=ControllerStatus.INSPECTION_LIGHT,
            temperature_c=temp_c,
            targets=targets,
            commands=commands,
        ),
        scheduled_is_day=True,
    )
    assert entity.hvac_action is expected_action


async def test_set_hvac_mode_turn_on_turn_off_and_validation(hass: HomeAssistant) -> None:
    """Validate enum/string HVAC modes, turn_on/turn_off, and reject unsupported modes."""
    entity, fake, _ = _make_entity(hass, data=_make_coordinator_data())

    await entity.async_set_hvac_mode(HVACMode.OFF)
    fake.async_set_operating_mode.assert_awaited_with(OperatingMode.STANDBY)

    await entity.async_set_hvac_mode(cast(HVACMode, "auto"))
    fake.async_set_operating_mode.assert_awaited_with(OperatingMode.AUTOPILOT)

    await entity.async_set_hvac_mode(cast(HVACMode, "off"))
    fake.async_set_operating_mode.assert_awaited_with(OperatingMode.STANDBY)

    await entity.async_turn_on()
    fake.async_set_operating_mode.assert_awaited_with(OperatingMode.AUTOPILOT)

    await entity.async_turn_off()
    fake.async_set_operating_mode.assert_awaited_with(OperatingMode.STANDBY)

    for invalid_mode in (HVACMode.HEAT, "cool", "", None, True, 123):
        with pytest.raises(ServiceValidationError) as exc_info:
            await entity.async_set_hvac_mode(cast(HVACMode, invalid_mode))
        assert exc_info.value.translation_domain == DOMAIN
        assert exc_info.value.translation_key == "invalid_hvac_mode"
        assert exc_info.value.translation_placeholders == {
            "growbox": "Unit Tent",
            "hvac_mode": str(invalid_mode),
        }


async def test_set_temperature_phase_offset_day_night_bounds_and_snapping(
    hass: HomeAssistant,
) -> None:
    """Map range, single-bound, and scalar temperature writes to clamped 0.5 °C offsets."""
    # Day band [25.0, 27.0] reflects base [24.0, 26.0] shifted by current +1.0 offset.
    targets = _make_targets(day_temp=RangeBand(25.0, 27.0), night_temp=RangeBand(19.0, 21.0))
    entity, fake, _ = _make_entity(
        hass,
        options={OPT_DAY_TEMP_OFFSET_C: 1.0, OPT_NIGHT_TEMP_OFFSET_C: -1.0},
        data=_make_coordinator_data(targets=targets),
        scheduled_is_day=True,
    )

    # Empty kwargs -> clean no-op
    await entity.async_set_temperature()
    fake.async_update_option_value.assert_not_awaited()

    # Dual bounds: low == high is valid and sets midpoint directly -> desired_mid 26.5 -> +1.5
    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 26.5,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 26.5,
        }
    )
    fake.async_update_option_value.assert_awaited_with(OPT_DAY_TEMP_OFFSET_C, 1.5)

    # Single lower bound shifts fixed-width corridor: low +0.5 -> desired_mid 26.5 -> +1.5
    await entity.async_set_temperature(**{ClimateServiceArgument.TARGET_TEMP_LOW: 25.5})
    fake.async_update_option_value.assert_awaited_with(OPT_DAY_TEMP_OFFSET_C, 1.5)

    # Single upper bound shifts fixed-width corridor: high -1.5 -> desired_mid 24.5 -> -0.5
    await entity.async_set_temperature(**{ClimateServiceArgument.TARGET_TEMP_HIGH: 25.5})
    fake.async_update_option_value.assert_awaited_with(OPT_DAY_TEMP_OFFSET_C, -0.5)

    # Scalar temperature with small negative delta snaps to +0.0 (never -0.0)
    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 24.9})
    assert fake.async_update_option_value.await_args is not None
    written_key, written_val = fake.async_update_option_value.await_args.args
    assert written_key == OPT_DAY_TEMP_OFFSET_C
    assert written_val == 0.0
    assert math.copysign(1.0, written_val) == 1.0

    # Night period writes OPT_NIGHT_TEMP_OFFSET_C and clamps to [-5.0, 5.0]
    fake.scheduled_is_day = False
    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 35.0,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 35.0,
        }
    )
    fake.async_update_option_value.assert_awaited_with(OPT_NIGHT_TEMP_OFFSET_C, 5.0)

    # Extreme finite inputs must not overflow midpoint average
    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 1e308,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 1e308,
        }
    )
    fake.async_update_option_value.assert_awaited_with(OPT_NIGHT_TEMP_OFFSET_C, 5.0)

    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: -1e308,
            ClimateServiceArgument.TARGET_TEMP_HIGH: -1e308,
        }
    )
    fake.async_update_option_value.assert_awaited_with(OPT_NIGHT_TEMP_OFFSET_C, -5.0)


async def test_set_temperature_clamps_corrupt_stored_phase_offset(hass: HomeAssistant) -> None:
    """Out-of-bounds stored phase offsets are clamped to ``TUNING_BOUNDS`` before recovering base."""
    # Engine clamped stored +20.0 to +5.0 -> band [29.0, 31.0] (base mid 25.0 + 5.0 = 30.0).
    targets = _make_targets(day_temp=RangeBand(29.0, 31.0))
    entity, fake, _ = _make_entity(
        hass,
        options={OPT_DAY_TEMP_OFFSET_C: 20.0},
        data=_make_coordinator_data(targets=targets),
        scheduled_is_day=True,
    )
    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 25.5})
    # Base mid is 30.0 - 5.0 = 25.0, so desired 25.5 yields +0.5 (not +5.0 from unclamped 20.0).
    fake.async_update_option_value.assert_awaited_with(OPT_DAY_TEMP_OFFSET_C, 0.5)


async def test_set_temperature_manual_mode_day_night_drop_and_disabled_axis(
    hass: HomeAssistant,
) -> None:
    """Write ``OPT_MANUAL_TARGET_TEMP_C`` with clamped night drop and block disabled temp axis."""
    manual_targets = _make_targets(
        day_temp=RangeBand(23.5, 24.5),
        night_temp=RangeBand(20.5, 21.5),
        control_temperature=True,
        is_manual_targets=True,
        manual_target_mode=ManualTargetMode.TEMP_VPD,
    )
    entity, fake, entry = _make_entity(
        hass,
        operating_mode=OperatingMode.MANUAL,
        options={OPT_MANUAL_NIGHT_TEMP_DROP_C: 3.0},
        data=_make_coordinator_data(targets=manual_targets),
        scheduled_is_day=True,
    )

    # Day period writes direct midpoint snapped to 0.5 °C and clamped to [12.0, 32.0]
    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 22.1,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 23.1,
        }
    )
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 22.5)

    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 5.0})
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 12.0)

    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 40.0})
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 32.0)

    # Night period adds night_drop back to daytime manual target
    fake.scheduled_is_day = False
    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 19.5,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 20.5,
        }
    )
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 23.0)

    # Corrupt out-of-range night_drop (> 8.0 or negative or non-finite) is clamped to [0.0, 8.0]
    entry.add_to_hass(hass)
    hass.config_entries.async_update_entry(entry, options={OPT_MANUAL_NIGHT_TEMP_DROP_C: 50.0})
    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 20.0})
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 28.0)

    hass.config_entries.async_update_entry(entry, options={OPT_MANUAL_NIGHT_TEMP_DROP_C: -4.0})
    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 20.0})
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 20.0)

    hass.config_entries.async_update_entry(
        entry, options={OPT_MANUAL_NIGHT_TEMP_DROP_C: float("nan")}
    )
    await entity.async_set_temperature(**{ATTR_TEMPERATURE: 20.0})
    fake.async_update_option_value.assert_awaited_with(OPT_MANUAL_TARGET_TEMP_C, 20.0)

    # Disabled temperature axis in Manual mode rejects temperature edits
    disabled_targets = replace(
        manual_targets,
        control_temperature=False,
        manual_target_mode=ManualTargetMode.VPD_ONLY,
    )
    fake.data = _make_coordinator_data(targets=disabled_targets)
    with pytest.raises(ServiceValidationError) as exc_info:
        await entity.async_set_temperature(
            **{
                ClimateServiceArgument.TARGET_TEMP_LOW: 21.5,
                ClimateServiceArgument.TARGET_TEMP_HIGH: 22.5,
            }
        )
    assert exc_info.value.translation_domain == DOMAIN
    assert exc_info.value.translation_key == "manual_temperature_control_disabled"
    assert exc_info.value.translation_placeholders == {"growbox": "Unit Tent"}


@pytest.mark.parametrize(
    "bad_kwargs",
    [
        {
            ClimateServiceArgument.TARGET_TEMP_LOW: 26.0,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 22.0,
        },
        {
            ClimateServiceArgument.TARGET_TEMP_LOW: float("nan"),
            ClimateServiceArgument.TARGET_TEMP_HIGH: 25.0,
        },
        {
            ClimateServiceArgument.TARGET_TEMP_LOW: 22.0,
            ClimateServiceArgument.TARGET_TEMP_HIGH: float("inf"),
        },
        {ClimateServiceArgument.TARGET_TEMP_LOW: float("-inf")},
        {ClimateServiceArgument.TARGET_TEMP_HIGH: True},
        {ATTR_TEMPERATURE: False},
        {ATTR_TEMPERATURE: None},
        {ATTR_TEMPERATURE: "24.0"},
        {ATTR_TEMPERATURE: 10**400},
    ],
)
async def test_set_temperature_rejects_inverted_and_non_finite_inputs(
    hass: HomeAssistant,
    bad_kwargs: dict[str, Any],
) -> None:
    """Inverted bounds, non-finite numbers, bools, and strings raise ``ServiceValidationError``."""
    entity, fake, _ = _make_entity(hass, data=_make_coordinator_data())
    with pytest.raises(ServiceValidationError) as exc_info:
        await entity.async_set_temperature(**bad_kwargs)
    assert exc_info.value.translation_domain == DOMAIN
    assert exc_info.value.translation_key == "invalid_temperature_range"
    assert exc_info.value.translation_placeholders == {"growbox": "Unit Tent"}
    fake.async_update_option_value.assert_not_awaited()


async def test_set_temperature_supports_cold_boot_when_coordinator_data_is_none(
    hass: HomeAssistant,
) -> None:
    """Fall back to ``effective_targets()`` and live photoperiod when called before first tick."""
    fallback = _make_targets(day_temp=RangeBand(24.0, 26.0), night_temp=RangeBand(20.0, 22.0))
    entity, fake, _ = _make_entity(
        hass,
        data=None,
        scheduled_is_day=True,
        fallback_targets=fallback,
    )

    # Empty kwargs does not even invoke fallback resolvers
    await entity.async_set_temperature()
    assert fake.effective_targets_calls == 0

    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 25.0,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 27.0,
        }
    )
    assert fake.effective_targets_calls == 1
    assert len(fake.photoperiod_calls) == 1
    assert fake.photoperiod_calls[0]["targets"] is fallback
    fake.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 1.0)


async def test_set_temperature_bundled_hvac_mode_handling(hass: HomeAssistant) -> None:
    """Honor optional ``hvac_mode`` in ``set_temperature`` atomically without leaving Manual."""
    # 1) Invalid bundled hvac_mode fails before mutating options
    entity, fake, _ = _make_entity(
        hass,
        operating_mode=OperatingMode.STANDBY,
        data=_make_coordinator_data(),
    )
    with pytest.raises(ServiceValidationError) as bad_mode:
        await entity.async_set_temperature(
            **{
                ClimateServiceArgument.TARGET_TEMP_LOW: 25.0,
                ClimateServiceArgument.TARGET_TEMP_HIGH: 27.0,
                ClimateServiceArgument.HVAC_MODE: HVACMode.HEAT,
            }
        )
    assert bad_mode.value.translation_key == "invalid_hvac_mode"
    fake.async_update_option_value.assert_not_awaited()
    fake.async_set_operating_mode.assert_not_awaited()

    # 2) Valid bundled hvac_mode with invalid temp range fails before switching mode
    with pytest.raises(ServiceValidationError) as bad_range:
        await entity.async_set_temperature(
            **{
                ClimateServiceArgument.TARGET_TEMP_LOW: 28.0,
                ClimateServiceArgument.TARGET_TEMP_HIGH: 22.0,
                ClimateServiceArgument.HVAC_MODE: HVACMode.AUTO,
            }
        )
    assert bad_range.value.translation_key == "invalid_temperature_range"
    fake.async_set_operating_mode.assert_not_awaited()

    # 3) Standby + hvac_mode=AUTO updates offset AND engages Autopilot
    await entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 25.0,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 27.0,
            ClimateServiceArgument.HVAC_MODE: HVACMode.AUTO,
        }
    )
    fake.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 1.0)
    fake.async_set_operating_mode.assert_awaited_once_with(OperatingMode.AUTOPILOT)

    # 4) Already in Autopilot + hvac_mode=AUTO skips redundant operating-mode write
    fake.async_update_option_value.reset_mock()
    fake.async_set_operating_mode.reset_mock()
    await entity.async_set_temperature(
        **{ATTR_TEMPERATURE: 25.5, ClimateServiceArgument.HVAC_MODE: HVACMode.AUTO}
    )
    fake.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 0.5)
    fake.async_set_operating_mode.assert_not_awaited()

    # 5) Autopilot + hvac_mode=OFF updates offset AND switches to Standby
    fake.async_update_option_value.reset_mock()
    await entity.async_set_temperature(
        **{ATTR_TEMPERATURE: 25.0, ClimateServiceArgument.HVAC_MODE: HVACMode.OFF}
    )
    fake.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 0.0)
    fake.async_set_operating_mode.assert_awaited_once_with(OperatingMode.STANDBY)

    # 6) Already in Standby + hvac_mode=OFF skips redundant operating-mode write
    fake.async_update_option_value.reset_mock()
    fake.async_set_operating_mode.reset_mock()
    await entity.async_set_temperature(
        **{ATTR_TEMPERATURE: 25.0, ClimateServiceArgument.HVAC_MODE: HVACMode.OFF}
    )
    fake.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 0.0)
    fake.async_set_operating_mode.assert_not_awaited()

    # 7) Explicit hvac_mode=None is treated as omitted
    fake.async_update_option_value.reset_mock()
    await entity.async_set_temperature(
        **{ATTR_TEMPERATURE: 26.0, ClimateServiceArgument.HVAC_MODE: None}
    )
    fake.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 1.0)
    fake.async_set_operating_mode.assert_not_awaited()

    # 8) Manual mode + hvac_mode=AUTO keeps Manual intact instead of forcing Autopilot
    manual_targets = _make_targets(
        day_temp=RangeBand(23.5, 24.5),
        control_temperature=True,
        is_manual_targets=True,
        manual_target_mode=ManualTargetMode.TEMP_VPD,
    )
    manual_entity, manual_fake, _ = _make_entity(
        hass,
        operating_mode=OperatingMode.MANUAL,
        data=_make_coordinator_data(targets=manual_targets),
    )
    await manual_entity.async_set_temperature(
        **{
            ClimateServiceArgument.TARGET_TEMP_LOW: 22.0,
            ClimateServiceArgument.TARGET_TEMP_HIGH: 23.0,
            ClimateServiceArgument.HVAC_MODE: HVACMode.AUTO,
        }
    )
    manual_fake.async_update_option_value.assert_awaited_once_with(OPT_MANUAL_TARGET_TEMP_C, 22.5)
    manual_fake.async_set_operating_mode.assert_not_awaited()

    # 9) Manual vpd_only + hvac_mode=OFF only (no temp args) cleanly switches to Standby
    vpd_only_targets = replace(
        manual_targets,
        control_temperature=False,
        manual_target_mode=ManualTargetMode.VPD_ONLY,
    )
    manual_fake.data = _make_coordinator_data(targets=vpd_only_targets)
    manual_fake.async_update_option_value.reset_mock()
    await manual_entity.async_set_temperature(**{ClimateServiceArgument.HVAC_MODE: HVACMode.OFF})
    manual_fake.async_update_option_value.assert_not_awaited()
    manual_fake.async_set_operating_mode.assert_awaited_once_with(OperatingMode.STANDBY)
