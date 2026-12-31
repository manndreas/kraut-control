"""Tests for sensor plausibility guards beyond staleness across engine, coordinator, and widgets."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from unittest.mock import MagicMock

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.ai.context import _render_live_climate_section
from custom_components.kraut_control.const import (
    CONF_HUMIDITY_SENSORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_TEMP_SENSORS,
    DEFAULT_DOOR_JUMP_COOLDOWN_SECONDS,
    DEFAULT_FLATLINE_HOLD_SECONDS,
    DEFAULT_JUMP_MAX_WINDOW_SECONDS,
    DEFAULT_JUMP_REBASELINE_SECONDS,
    DEFAULT_MAX_RH_JUMP_PCT,
    DEFAULT_MAX_TEMP_JUMP_C,
    DEFAULT_SATURATED_RH_CLEAR_PCT,
    DEFAULT_SATURATED_RH_HOLD_SECONDS,
    DEFAULT_SATURATED_RH_MIN_EXHAUST_PCT,
    DEFAULT_SATURATED_RH_THRESHOLD_PCT,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    KrautControlCoordinator,
)
from custom_components.kraut_control.coordinator.faults import collect_device_fault_details
from custom_components.kraut_control.coordinator.read_models.alerts import (
    evaluate_growbox_alerts,
)
from custom_components.kraut_control.coordinator.tick import (
    _climate_activity_signals,
    read_tick_inputs,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    FusedChannelResult,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    PlausibilityConfig,
    PlausibilityInputs,
    PriorityTier,
    SensorPlacement,
    SensorPlausibilityFault,
    SensorPlausibilityState,
    SensorSample,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    collect_probe_disagreement_faults,
    evaluate_sensor_plausibility,
    evaluate_tick,
    fuse_sensor_samples,
    resolve_effective_targets,
)
from custom_components.kraut_control.frontend.widgets.actuators import _build_tent_sensor_rows
from custom_components.kraut_control.frontend.widgets.alerts import build_active_growbox_alerts
from custom_components.kraut_control.frontend.widgets.common import WidgetContext
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.telemetry import read_sensor_list

_T0 = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


@dataclass(slots=True)
class _StubAdapter:
    watched_entity_ids: tuple[str, ...] = ()
    last_dispatch_failed: bool = False
    mode_entity_id: str | None = None

    def has_controller_mode_conflict(self) -> bool:
        return False


@dataclass(slots=True)
class _StubArbiter:
    def unavailable_room_entities(self, room_key: str | None) -> Sequence[str]:
        return ()

    def failed_room_entities(self, room_key: str | None) -> Sequence[str]:
        return ()

    def has_config_mismatch(self, room_key: str | None) -> bool:
        return False


def _sample(
    sensor_id: str,
    value: float | None,
    *,
    raw_value: float | None = None,
    placement: SensorPlacement = SensorPlacement.CANOPY,
    is_available: bool = True,
    is_stale: bool = False,
    reported_at_utc: datetime | None = None,
) -> SensorSample:
    return SensorSample(
        sensor_id=sensor_id,
        value=value,
        placement=placement,
        is_available=is_available,
        is_stale=is_stale,
        raw_value=raw_value,
        reported_at_utc=reported_at_utc,
    )


def _make_tick_result() -> TickResult:
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="vpd_and_climate_in_target_band",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=(),
        next_wakeup_utc=_T0 + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )


def test_saturated_rh_hold_hysteresis_calibration_latch_and_clear() -> None:
    """Saturated RH triggers on raw >= 99% after 30 min drying, latches after pause, clears < 98%."""
    state = SensorPlausibilityState()

    # Calibration offset (-3%) shifts calibrated value to 97%, but raw is 100% -> must still catch.
    res1 = evaluate_sensor_plausibility(
        state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 97.0, raw_value=100.0),),
            now_utc=_T0,
            dehumidification_active=True,
        ),
    )
    assert not res1.faults
    assert not res1.all_control_rh_implausible

    # Jitter into hysteresis band [98%, 99%) preserves saturation timer without resetting.
    res2 = evaluate_sensor_plausibility(
        res1.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 95.5, raw_value=98.5),),
            now_utc=_T0 + timedelta(seconds=900),
            dehumidification_active=True,
        ),
    )
    assert not res2.faults
    assert res2.state.probes["rh:sensor.rh"].saturated_since_utc == _T0

    # Reaching full 30-minute hold inside hysteresis band triggers saturated_rh.
    res3 = evaluate_sensor_plausibility(
        res2.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 95.2, raw_value=98.2),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS),
            dehumidification_active=True,
        ),
    )
    assert len(res3.faults) == 1
    assert res3.faults[0].kind == "saturated_rh"
    assert res3.faults[0].raw_value == 98.2
    assert res3.implausible_rh_ids == ("sensor.rh",)
    assert res3.all_control_rh_implausible is True
    assert res3.humidity_samples[0].is_implausible is True
    assert res3.humidity_samples[0].plausibility_reason == "saturated_rh"

    # Once latched, pausing the dehumidifier (dehumidification_active=False) must NOT clear fault.
    res4 = evaluate_sensor_plausibility(
        res3.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 97.0, raw_value=100.0),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 60),
            dehumidification_active=False,
        ),
    )
    assert len(res4.faults) == 1
    assert res4.faults[0].kind == "saturated_rh"
    assert res4.all_control_rh_implausible is True

    # Dropping below 98.0% clear threshold clears the saturation latch cleanly.
    res5 = evaluate_sensor_plausibility(
        res4.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(
                _sample("sensor.rh", 94.0, raw_value=DEFAULT_SATURATED_RH_CLEAR_PCT - 0.1),
            ),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 120),
            dehumidification_active=False,
        ),
    )
    assert not res5.faults
    assert res5.all_control_rh_implausible is False
    assert res5.state.probes["rh:sensor.rh"].saturated_fault_active is False


def test_saturated_rh_threshold_trigger_and_non_drying_suppression() -> None:
    """Saturation never starts without active drying, and triggers directly at >= 99%."""
    state = SensorPlausibilityState()

    # Without active dehumidification, even 100% RH for 1 hour does not trigger saturated_rh.
    res1 = evaluate_sensor_plausibility(
        state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 100.0),),
            now_utc=_T0,
            dehumidification_active=False,
        ),
    )
    res2 = evaluate_sensor_plausibility(
        res1.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 100.0),),
            now_utc=_T0 + timedelta(seconds=3600),
            dehumidification_active=False,
        ),
    )
    assert not res2.faults
    assert res2.state.probes["rh:sensor.rh"].saturated_since_utc is None

    # First tick inside [98, 99) without prior saturation does not start timer.
    res_band = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 98.5),),
            now_utc=_T0,
            dehumidification_active=True,
        ),
    )
    assert res_band.state.probes["rh:sensor.rh"].saturated_since_utc is None

    # Direct >= 99% with drying starts timer and fires at >= 1800s.
    res_a = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", DEFAULT_SATURATED_RH_THRESHOLD_PCT),),
            now_utc=_T0,
            dehumidification_active=True,
        ),
    )
    res_b = evaluate_sensor_plausibility(
        res_a.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 99.5),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS),
            dehumidification_active=True,
        ),
    )
    assert len(res_b.faults) == 1
    assert res_b.faults[0].kind == "saturated_rh"


def test_saturated_rh_propagation_dome_suppression_scoped_to_growbox_seedling() -> None:
    """Propagation dome suppresses saturated_rh only in Growbox Seedling phase."""
    s1 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 99.5),),
            now_utc=_T0,
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.SEEDLING,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    s2 = evaluate_sensor_plausibility(
        s1.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 99.5),),
            now_utc=_T0 + timedelta(seconds=3600),
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.SEEDLING,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    assert not s2.faults

    # In Late Flower (or Lung Room), propagation_dome_used=True does NOT suppress saturated_rh.
    f1 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 99.5),),
            now_utc=_T0,
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.LATE_FLOWER,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    f2 = evaluate_sensor_plausibility(
        f1.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 99.5),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS),
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.LATE_FLOWER,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    assert [f.kind for f in f2.faults] == ["saturated_rh"]


def test_flatline_detection_activity_standby_light_flip_and_recovery() -> None:
    """Flatline triggers after 3h zero variance during active control or light flips, never standby."""
    # Standby mode: no flatline even after 4 hours of constant readings and actuator activity.
    st1 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0,
            operating_mode=OperatingMode.STANDBY,
            climate_activity_active=True,
        ),
    )
    st2 = evaluate_sensor_plausibility(
        st1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 600),
            operating_mode=OperatingMode.STANDBY,
            climate_activity_active=True,
        ),
    )
    assert not st2.faults

    # Active mode with NO climate activity and NO light transition: no flatline.
    idle1 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0,
            is_lights_on=True,
            climate_activity_active=False,
        ),
    )
    idle2 = evaluate_sensor_plausibility(
        idle1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 600),
            is_lights_on=True,
            climate_activity_active=False,
        ),
    )
    assert not idle2.faults

    # Light transition (True -> False) counts as climate activity and triggers flatline at 3h.
    flip = evaluate_sensor_plausibility(
        idle1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=3600),
            is_lights_on=False,
            climate_activity_active=False,
        ),
    )
    assert not flip.faults
    assert flip.state.probes["temp:sensor.t"].flatline_had_climate_activity is True

    fired = evaluate_sensor_plausibility(
        flip.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS),
            is_lights_on=False,
            climate_activity_active=False,
        ),
    )
    assert len(fired.faults) == 1
    assert fired.faults[0].kind == "flatline"
    assert fired.implausible_temp_ids == ("sensor.t",)
    assert fired.temperature_samples[0].plausibility_reason == "flatline"

    # Reading changing by > epsilon clears flatline immediately.
    recovered = evaluate_sensor_plausibility(
        fired.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.2),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 30),
            is_lights_on=False,
            climate_activity_active=True,
        ),
    )
    assert not recovered.faults
    assert recovered.implausible_temp_ids == ()


def test_saturated_rh_takes_precedence_over_flatline_on_stuck_100_pct() -> None:
    """A 100% stuck RH probe held > 3h emits saturated_rh rather than double-faulting flatline."""
    r1 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 100.0),),
            now_utc=_T0,
            dehumidification_active=True,
            climate_activity_active=True,
        ),
    )
    r2 = evaluate_sensor_plausibility(
        r1.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.rh", 100.0),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 60),
            dehumidification_active=True,
            climate_activity_active=True,
        ),
    )
    assert [f.kind for f in r2.faults] == ["saturated_rh"]


def test_implausible_jump_single_tick_absorption_tick2_confirm_dt_zero_and_recovery() -> None:
    """Single-tick spike is absorbed cleanly; Tick 2 confirms jump; dt=0 preserves state."""
    base = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 24.0),),
            humidity_samples=(_sample("sensor.rh", 50.0),),
            now_utc=_T0,
        ),
    )

    # Tick 1 spike (+7 °C > 5 °C, +30% > 25%): transient_spike=True, zero fault.
    t1 = _T0 + timedelta(seconds=30)
    spike1 = evaluate_sensor_plausibility(
        base.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 24.0 + DEFAULT_MAX_TEMP_JUMP_C + 2.0),),
            humidity_samples=(_sample("sensor.rh", 50.0 + DEFAULT_MAX_RH_JUMP_PCT + 5.0),),
            now_utc=t1,
        ),
    )
    assert not spike1.faults
    assert spike1.temperature_samples[0].transient_spike is True
    assert spike1.temperature_samples[0].is_implausible is False
    assert spike1.humidity_samples[0].transient_spike is True
    assert spike1.all_control_rh_implausible is False

    # Fusion on sole transient spike absorbs cleanly with value=None and degraded=False.
    fused_spike = fuse_sensor_samples(spike1.temperature_samples, min_valid=-40.0, max_valid=70.0)
    assert fused_spike.value is None
    assert fused_spike.degraded is False

    # Duplicate timestamp (dt == 0.0) on pending spike stays outside (0, jump_max_window] and
    # must NOT escalate Tick 1 -> Tick 2.
    dup_pending = evaluate_sensor_plausibility(
        spike1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 31.0),), humidity_samples=(), now_utc=t1
        ),
    )
    assert not dup_pending.faults
    assert dup_pending.temperature_samples[0].is_implausible is False

    # Recovering on Tick 2 leaves zero faults ever raised.
    recovered_glitch = evaluate_sensor_plausibility(
        spike1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 24.2),),
            humidity_samples=(_sample("sensor.rh", 51.0),),
            now_utc=_T0 + timedelta(seconds=60),
        ),
    )
    assert not recovered_glitch.faults
    assert recovered_glitch.state.probes["temp:sensor.t"].pending_jump_value is None

    # Persistent Tick 2 spike confirms implausible_jump with reference_value anchored at baseline.
    t2 = _T0 + timedelta(seconds=60)
    confirmed = evaluate_sensor_plausibility(
        spike1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 31.5),),
            humidity_samples=(_sample("sensor.rh", 82.0),),
            now_utc=t2,
        ),
    )
    assert len(confirmed.faults) == 2
    assert confirmed.faults[0].kind == "implausible_jump"
    assert confirmed.faults[0].reference_value == 24.0
    assert confirmed.faults[1].kind == "implausible_jump"
    assert confirmed.faults[1].reference_value == 50.0
    assert confirmed.all_control_rh_implausible is True

    # Duplicate timestamp (dt == 0.0) while jump_fault_active preserves active fault.
    dup_active = evaluate_sensor_plausibility(
        confirmed.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 31.5),), humidity_samples=(), now_utc=t2
        ),
    )
    assert len(dup_active.faults) == 1
    assert dup_active.faults[0].kind == "implausible_jump"

    # Gap longer than jump_max_window_seconds re-baselines cleanly.
    rebaselined = evaluate_sensor_plausibility(
        confirmed.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 31.5),),
            humidity_samples=(),
            now_utc=t2 + timedelta(seconds=DEFAULT_JUMP_MAX_WINDOW_SECONDS + 10),
        ),
    )
    assert not rebaselined.faults
    assert rebaselined.state.probes["temp:sensor.t"].last_raw_value == 31.5


def test_door_open_cooldown_calibration_change_clock_rollback_and_skips() -> None:
    """Door cooldown suppresses jumps; calibration changes, clock rollback, and monitor-only stay safe."""
    base = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(
                _sample("sensor.t", 25.0, raw_value=25.0),
                _sample("sensor.mon", 25.0, placement=SensorPlacement.MONITOR_ONLY),
                _sample("sensor.stale", None, is_available=False, is_stale=True),
                _sample("sensor.unavail", None, is_available=False),
                _sample("sensor.oob", 99.0, raw_value=99.0),
                _sample("sensor.nan", float("nan")),
            ),
            humidity_samples=(),
            now_utc=_T0,
        ),
    )
    assert set(base.state.probes) == {"temp:sensor.t"}

    # Changing calibration offset by +4 °C while raw_value stays 25.0 °C never triggers a jump.
    cal_change = evaluate_sensor_plausibility(
        base.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 29.0, raw_value=25.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=30),
        ),
    )
    assert not cal_change.faults

    # Door open suppresses sudden -7 °C drop cleanly.
    door_open_t = _T0 + timedelta(seconds=60)
    during_door = evaluate_sensor_plausibility(
        cal_change.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 18.0, raw_value=18.0),),
            humidity_samples=(),
            now_utc=door_open_t,
            contact_open=True,
        ),
    )
    assert not during_door.faults
    assert during_door.state.last_door_open_utc == door_open_t

    # Within 5-minute cooldown after door closes, jump back to 25 °C is still suppressed.
    in_cooldown = evaluate_sensor_plausibility(
        during_door.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.0, raw_value=25.0),),
            humidity_samples=(),
            now_utc=door_open_t + timedelta(seconds=DEFAULT_DOOR_JUMP_COOLDOWN_SECONDS),
            contact_open=False,
        ),
    )
    assert not in_cooldown.faults
    assert in_cooldown.state.last_door_open_utc == door_open_t

    # After cooldown expires, last_door_open_utc clears and jump detection resumes.
    after_cooldown = evaluate_sensor_plausibility(
        in_cooldown.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.0, raw_value=25.0),),
            humidity_samples=(),
            now_utc=door_open_t + timedelta(seconds=DEFAULT_DOOR_JUMP_COOLDOWN_SECONDS + 30),
            contact_open=False,
        ),
    )
    assert after_cooldown.state.last_door_open_utc is None

    # Backward clock step (NTP jump) re-baselines without error or false fault.
    rolled_back = evaluate_sensor_plausibility(
        after_cooldown.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 35.0, raw_value=35.0),),
            humidity_samples=(),
            now_utc=door_open_t,
        ),
    )
    assert not rolled_back.faults
    assert rolled_back.state.probes["temp:sensor.t"].last_raw_value == 35.0

    # Startup-grace jump suppression re-baselines without touching door cooldown timestamp.
    grace_jump = evaluate_sensor_plausibility(
        rolled_back.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0, raw_value=22.0),),
            humidity_samples=(),
            now_utc=door_open_t + timedelta(seconds=10),
            suppress_jumps=True,
        ),
    )
    assert not grace_jump.faults
    assert grace_jump.state.last_door_open_utc is None
    assert grace_jump.state.probes["temp:sensor.t"].last_raw_value == 22.0


def test_fusion_implausible_exclusion_multi_probe_fallback_and_disagreement() -> None:
    """Fusion excludes implausible probes, falls back to healthy siblings, and collects spread."""
    samples = (
        SensorSample(
            "sensor.rh1",
            100.0,
            is_implausible=True,
            plausibility_reason="saturated_rh",
        ),
        SensorSample("sensor.rh2", 52.0),
    )
    fused = fuse_sensor_samples(samples, min_valid=1.0, max_valid=100.0)
    assert fused.value == 52.0
    assert fused.active_sensor_ids == ("sensor.rh2",)
    assert fused.implausible_sensor_ids == ("sensor.rh1",)
    assert fused.implausible_reasons == (("sensor.rh1", "saturated_rh"),)
    assert fused.degraded is True

    # All probes implausible -> value=None, degraded=True.
    all_bad = fuse_sensor_samples(
        (SensorSample("sensor.rh1", 100.0, is_implausible=True, plausibility_reason=None),),
        min_valid=1.0,
        max_valid=100.0,
    )
    assert all_bad.value is None
    assert all_bad.degraded is True
    assert all_bad.implausible_reasons == (("sensor.rh1", "implausible"),)

    # Probe disagreement helper surfaces calibrated multi-probe spread cleanly.
    temp_spread = FusedChannelResult(
        value=25.0,
        active_sensor_ids=("sensor.t1", "sensor.t2"),
        probe_spread_detected=True,
        degraded=True,
    )
    rh_ok = FusedChannelResult(value=50.0, active_sensor_ids=("sensor.h1",), degraded=False)
    disagreements = collect_probe_disagreement_faults(temp_spread, rh_ok, zone=ZoneKind.LUNG_ROOM)
    assert len(disagreements) == 2
    assert all(
        f.kind == "probe_disagreement" and f.zone is ZoneKind.LUNG_ROOM for f in disagreements
    )


def test_engine_pauses_moisture_appliances_but_keeps_temp_and_p0_guards_active() -> None:
    """When RH is implausible, moisture appliances pause while temp control and P0 guards stay active."""
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    cfg = ControllerConfig(lights_on_time=time(6, 0), min_cycle_on_seconds=120.0)
    actuators = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 35.0),
        ActuatorStateSnapshot(
            "dehum.tent",
            ActuatorRole.DEHUMIDIFIER,
            True,
            last_changed_at=_T0 - timedelta(minutes=30),
        ),
        ActuatorStateSnapshot(
            "hum.tent",
            ActuatorRole.HUMIDIFIER,
            False,
            last_changed_at=_T0 - timedelta(minutes=30),
        ),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
        ActuatorStateSnapshot("valve.pot1", ActuatorRole.IRRIGATION_VALVE, True),
    )

    # 1) Warm tent (27.5 °C) + implausible RH (None): dehumidifier & humidifier pause at P2,
    #    exhaust still ramps up to cool!
    warm_snap = TickSnapshot(
        now_utc=_T0,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, temperature_c=27.5, relative_humidity_pct=None),
        lung_room=ZoneEnvironment(
            ZoneKind.LUNG_ROOM, temperature_c=20.0, relative_humidity_pct=48.0
        ),
        actuators=actuators,
        counters=PersistentCounters(
            climate_loop=ClimateLoopState(dehumidifier_latched=True, humidifier_latched=True)
        ),
        config=cfg,
    )
    warm_res = evaluate_tick(warm_snap, rh_sensor_implausible=True)
    by_id = {c.actuator_id: c for c in warm_res.commands}
    assert by_id["dehum.tent"].turn_on is False
    assert by_id["dehum.tent"].reason_key == "sensor_implausible_rh_paused"
    assert by_id["dehum.tent"].priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert by_id["hum.tent"].turn_on is False
    assert by_id["hum.tent"].reason_key == "sensor_implausible_rh_paused"
    assert warm_res.counters.climate_loop.dehumidifier_latched is False
    assert warm_res.counters.climate_loop.humidifier_latched is False
    assert by_id["fan.exhaust"].turn_on is True
    assert (by_id["fan.exhaust"].level_pct or 0.0) > 40.0
    assert any(
        ev.code == "sensor_implausible" and ev.message_key == "sensor_implausible_rh_paused"
        for ev in warm_res.safety_events
    )

    # 2) P0 thermal cutoff (>= 43 °C) + P0 water leak remain 100% active when RH is implausible!
    p0_snap = TickSnapshot(
        now_utc=_T0,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(
            ZoneKind.GROWBOX,
            temperature_c=44.0,
            relative_humidity_pct=None,
            thermal_temperature_c=44.0,
            leak_detected=True,
        ),
        actuators=actuators,
        config=cfg,
    )
    p0_res = evaluate_tick(p0_snap, rh_sensor_implausible=True)
    p0_by_id = {c.actuator_id: c for c in p0_res.commands}
    assert p0_res.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert p0_by_id["light.led"].turn_on is False
    assert p0_by_id["light.led"].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert p0_by_id["valve.pot1"].turn_on is False
    assert p0_by_id["dehum.tent"].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # 3) P1 high-temp override preserves P1 priority on dehumidifier OFF.
    p1_snap = TickSnapshot(
        now_utc=_T0,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(
            ZoneKind.GROWBOX,
            temperature_c=33.0,
            relative_humidity_pct=None,
            thermal_temperature_c=33.0,
        ),
        actuators=actuators,
        config=cfg,
    )
    p1_res = evaluate_tick(p1_snap, rh_sensor_implausible=True)
    p1_by_id = {c.actuator_id: c for c in p1_res.commands}
    assert p1_by_id["dehum.tent"].turn_on is False
    assert p1_by_id["dehum.tent"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 4) Standby mode does not emit sensor_implausible_rh_paused safety event.
    standby_snap = TickSnapshot(
        now_utc=_T0,
        local_time=time(12, 0),
        operating_mode=OperatingMode.STANDBY,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, temperature_c=23.0, relative_humidity_pct=None),
        actuators=actuators,
        config=cfg,
    )
    standby_res = evaluate_tick(standby_snap, rh_sensor_implausible=True)
    assert not any(ev.code == "sensor_implausible" for ev in standby_res.safety_events)


def test_faults_alerts_actuators_widget_and_ai_context_integration(hass: HomeAssistant) -> None:
    """Fault aggregation, UI alert banner, actuators sensor rows, and AI context surface faults."""
    hass.states.async_set("sensor.tent_t", "24.0", {"friendly_name": "Tent Temp"})
    hass.states.async_set("sensor.tent_rh", "100.0", {"friendly_name": "Tent Humidity"})
    hass.states.async_set("sensor.room_rh", "100.0", {"friendly_name": "Room Humidity"})

    lung_sub = ConfigSubentry(
        subentry_id="lung_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Basement",
        unique_id="basement",
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_TEMP_SENSORS: [],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_rh"],
            }
        ),
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Tent A",
        data={
            CONF_TEMP_SENSORS: ["sensor.tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_rh"],
        },
    )
    entry.subentries = {lung_sub.subentry_id: lung_sub}
    entry.add_to_hass(hass)

    temp_res = FusedChannelResult(value=24.0, active_sensor_ids=("sensor.tent_t",), degraded=False)
    rh_res = FusedChannelResult(
        value=None,
        implausible_sensor_ids=("sensor.tent_rh",),
        implausible_reasons=(("sensor.tent_rh", "saturated_rh"),),
        degraded=True,
    )
    lung_temp_res = FusedChannelResult(value=20.0, active_sensor_ids=(), degraded=False)
    lung_rh_res = FusedChannelResult(
        value=None,
        implausible_sensor_ids=("sensor.room_rh",),
        implausible_reasons=(("sensor.room_rh", "flatline"),),
        degraded=True,
    )
    reasons, entities, details = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key="room_1",
        lung_sub=lung_sub,
        temp_res=temp_res,
        rh_res=rh_res,
        result=_make_tick_result(),
        in_startup_grace=False,
        now_utc=_T0,
        lung_temp_res=lung_temp_res,
        lung_rh_res=lung_rh_res,
    )
    assert "sensor_degraded" in reasons
    assert "sensor_implausible" in reasons
    assert "sensor_saturated_rh" in reasons
    assert "lung_room_sensor_implausible" in reasons
    assert "sensor.tent_rh" in entities
    assert "sensor.room_rh" in entities

    plaus_faults = (
        SensorPlausibilityFault(
            sensor_id="   ",
            metric="rh",
            kind="flatline",
            zone=ZoneKind.GROWBOX,
            raw_value=None,
        ),
        SensorPlausibilityFault(
            sensor_id="sensor.tent_rh",
            metric="rh",
            kind="saturated_rh",
            zone=ZoneKind.GROWBOX,
            raw_value=100.0,
        ),
        SensorPlausibilityFault(
            sensor_id="sensor.tent_t",
            metric="temp",
            kind="probe_disagreement",
            zone=ZoneKind.GROWBOX,
            raw_value=None,
        ),
        SensorPlausibilityFault(
            sensor_id="sensor.room_rh",
            metric="rh",
            kind="flatline",
            zone=ZoneKind.LUNG_ROOM,
            raw_value=55.0,
        ),
    )

    # Alert read model & widget banner suppress generic sensor_degraded/sensor_implausible in favor
    # of specific localized sub-reasons.
    coord = MagicMock(spec=KrautControlCoordinator)
    coord.hass = hass
    coord.entry = entry
    coord.stored_state = StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER)
    coord.lung_room_subentry = lung_sub
    coord.irrigation_zone_subentries = ()
    coord.curing_container_subentries = ()
    coord.custom_recipe_subentries = {}

    snap = TickSnapshot(
        now_utc=_T0,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolve_effective_targets(GrowthPhase.LATE_FLOWER),
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, None),
    )
    coord_data = GrowboxCoordinatorData(
        snapshot=snap,
        result=_make_tick_result(),
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=True,
        in_startup_grace=False,
        device_fault_reasons=reasons,
        device_fault_entities=entities,
        device_fault_details=details,
        sensor_plausibility_faults=plaus_faults,
    )
    coord.data = coord_data

    alert_snap = evaluate_growbox_alerts(coord, coord_data)
    tent_item = next(i for i in alert_snap.device_fault_items if i.entity_id == "sensor.tent_rh")
    assert tent_item.reasons == ("sensor_saturated_rh",)
    room_item = next(i for i in alert_snap.device_fault_items if i.entity_id == "sensor.room_rh")
    assert room_item.reasons == ("lung_room_sensor_implausible",)

    for lang, expected_substr in (
        ("en", "RH sensor saturated"),
        ("de", "RH-Sensor gesättigt"),
    ):
        ctx = WidgetContext(
            hass=hass,
            language=lang,
            entry=entry,
            coordinator=coord,
            growbox="Tent A",
            loaded_entries=[],
            entity_reg=MagicMock(),
            entity_map={},
        )
        alerts = build_active_growbox_alerts(
            ctx,
            data=coord_data,
            tent_nav_path=None,
            devices_path="/kraut-control/devices",
            journal_path=None,
            lung_room_path=None,
        )
        fault_alert = next(a for a in alerts if a["kind"] == "device_fault")
        assert expected_substr in fault_alert["detail"]
        # Generic sensor_implausible is superseded on Tent Humidity (only Lung Room carries it).
        tent_part = fault_alert["detail"].split(" · ")[0]
        assert "sensor reading implausible" not in tent_part
        assert "Sensormesswert unplausibel" not in tent_part

    # Actuators sensor rows: healthy omits keys; faulted includes localized plausibility metadata.
    en_labels = t_section("en", "backend_widgets.actuators")
    healthy_rows = _build_tent_sensor_rows(
        hass,
        entry_data=entry.data,
        entry_options=entry.options,
        now_utc=_T0,
        lang="en",
        labels=en_labels,
    )
    assert all("is_implausible" not in row for row in healthy_rows)

    faulted_rows = _build_tent_sensor_rows(
        hass,
        entry_data=entry.data,
        entry_options=entry.options,
        now_utc=_T0,
        lang="de",
        labels=t_section("de", "backend_widgets.actuators"),
        plausibility_faults=plaus_faults,
    )
    row_by_id = {row["entity_id"]: row for row in faulted_rows}
    assert row_by_id["sensor.tent_t"]["is_implausible"] is True
    assert row_by_id["sensor.tent_t"]["plausibility_reason"] == "probe_disagreement"
    assert row_by_id["sensor.tent_rh"]["is_implausible"] is True
    assert row_by_id["sensor.tent_rh"]["plausibility_reason"] == "saturated_rh"
    assert "gesättigt" in (row_by_id["sensor.tent_rh"]["plausibility_reason_label"] or "")

    # Generic unknown implausible reason still attaches sensor_implausible without crashing.
    generic_rh = FusedChannelResult(
        value=None,
        implausible_sensor_ids=("sensor.tent_rh",),
        implausible_reasons=(("sensor.tent_rh", "unmapped_reason"), ("  ", "flatline")),
        degraded=True,
    )
    gen_reasons, gen_entities, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters={},
        domain_arbiter=_StubArbiter(),
        room_key=None,
        lung_sub=None,
        temp_res=temp_res,
        rh_res=generic_rh,
        result=_make_tick_result(),
        in_startup_grace=False,
        now_utc=_T0,
    )
    assert "sensor_implausible" in gen_reasons
    assert "sensor.tent_rh" in gen_entities

    # AI context includes plausibility line when faulted (both with raw_value and without),
    # and omits it completely when healthy.
    ai_lines = "\n".join(_render_live_climate_section(hass, coord))
    assert "Sensor plausibility alerts:" in ai_lines
    assert "Tent Humidity (rh: saturated_rh, raw 100.0%)" in ai_lines
    assert "Tent Temp (temp: probe_disagreement)" in ai_lines
    assert "Lung Room Room Humidity (rh: flatline, raw 55.0%)" in ai_lines

    coord.data = GrowboxCoordinatorData(
        snapshot=snap,
        result=_make_tick_result(),
        room_arbitration=None,
        irrigation_zones={},
        sensor_degraded=False,
        in_startup_grace=False,
        sensor_plausibility_faults=(),
    )
    healthy_ai_lines = "\n".join(_render_live_climate_section(hass, coord))
    assert "Sensor plausibility alerts:" not in healthy_ai_lines


def test_coordinator_climate_activity_signals_and_read_tick_inputs_plausibility(
    hass: HomeAssistant,
) -> None:
    """Coordinator tick pipeline updates plausibility state for Growbox and Lung Room."""
    # Verify _climate_activity_signals across actuator roles and exhaust speed threshold.
    assert _climate_activity_signals(
        (
            ActuatorStateSnapshot("light.off", ActuatorRole.GROW_LIGHT, False, 0.0),
            ActuatorStateSnapshot("light.dim0", ActuatorRole.GROW_LIGHT, True, 0.0),
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 50.0),
            ActuatorStateSnapshot("fan.ex", ActuatorRole.EXHAUST_FAN, True, 30.0),
        )
    ) == (False, False)
    assert _climate_activity_signals(
        (
            ActuatorStateSnapshot(
                "fan.ex",
                ActuatorRole.EXHAUST_FAN,
                True,
                DEFAULT_SATURATED_RH_MIN_EXHAUST_PCT,
            ),
        )
    ) == (True, True)
    assert _climate_activity_signals(
        (ActuatorStateSnapshot("heater.1", ActuatorRole.HEATER, True),)
    ) == (False, True)
    # Steady-state grow light ON does not count as climate forcing (photoperiod flips are tracked
    # separately via light_transition in evaluate_sensor_plausibility).
    assert _climate_activity_signals(
        (ActuatorStateSnapshot("light.1", ActuatorRole.GROW_LIGHT, True, 50.0),)
    ) == (False, False)
    assert _climate_activity_signals(
        (ActuatorStateSnapshot("dehum.1", ActuatorRole.DEHUMIDIFIER, True),)
    ) == (True, True)
    assert _climate_activity_signals(
        (ActuatorStateSnapshot("fan.room_vent", ActuatorRole.ROOM_VENTILATION, True, 55.0),),
        is_lung_room=True,
    ) == (True, True)

    # Exercise read_tick_inputs with a saturated Growbox RH sensor and saturated Lung Room RH sensor.
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "100.0")
    hass.states.async_set("sensor.rt1", "20.0")
    hass.states.async_set("sensor.rh1", "100.0")

    lung_sub = ConfigSubentry(
        subentry_id="lung_sub",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
        unique_id="room",
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt1"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh1"],
            }
        ),
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Tent",
        data={
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
    )
    entry.subentries = {lung_sub.subentry_id: lung_sub}
    entry.add_to_hass(hass)

    dehum_adapter = MagicMock()
    dehum_adapter.read_snapshot.return_value = ActuatorStateSnapshot(
        "dehum.tent", ActuatorRole.DEHUMIDIFIER, True
    )
    room_dehum_adapter = MagicMock()
    room_dehum_adapter.read_snapshot.return_value = ActuatorStateSnapshot(
        "dehum.room", ActuatorRole.DEHUMIDIFIER, True
    )

    coord = MagicMock(spec=KrautControlCoordinator)
    coord.hass = hass
    coord.entry = entry
    coord.stored_state = StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER)
    coord.adapters = {"dehum.tent": dehum_adapter}
    coord.room_adapters = {"dehum.room": room_dehum_adapter}
    coord.lung_room_subentry = lung_sub
    coord.curing_container_subentries = ()
    coord.is_unloading = False
    coord.plausibility_state = SensorPlausibilityState()
    coord.lung_plausibility_state = SensorPlausibilityState()
    coord.build_controller_config.return_value = ControllerConfig()
    coord.build_effective_targets.return_value = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    photo_win = MagicMock(is_lights_on=True, minutes_into_period=60.0)
    coord.resolve_effective_photoperiod.return_value = MagicMock(window=photo_win)

    inp1 = read_tick_inputs(coord, now_utc=_T0, local_dt=_T0)
    assert inp1.rh_sensor_implausible is False
    assert inp1.sensor_plausibility_faults == ()

    inp2 = read_tick_inputs(
        coord,
        now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS),
        local_dt=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS),
    )
    assert inp2.rh_sensor_implausible is True
    assert inp2.growbox_env.relative_humidity_pct is None
    assert inp2.rh_res.implausible_sensor_ids == ("sensor.h1",)
    assert inp2.lung_rh_res is not None
    assert inp2.lung_rh_res.implausible_sensor_ids == ("sensor.rh1",)
    assert len(inp2.sensor_plausibility_faults) == 2

    # While unloading, plausibility state is NOT mutated on coordinator.
    prev_state = coord.plausibility_state
    coord.is_unloading = True
    read_tick_inputs(
        coord,
        now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 30),
        local_dt=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 30),
    )
    assert coord.plausibility_state is prev_state


def test_jump_detector_uses_reported_at_utc_and_rebaselines_sustained_plateaus(
    hass: HomeAssistant,
) -> None:
    """Sparse Zigbee/BLE reports avoid false jumps and sustained shifts never lock probes out."""
    # 1) read_sensor_list populates reported_at_utc = max(last_reported, last_updated) in UTC.
    hass.states.async_set("sensor.zb_temp", "20.0")
    st = hass.states.get("sensor.zb_temp")
    assert st is not None
    st.last_updated = _T0 + timedelta(seconds=10)
    st.last_reported = _T0 + timedelta(seconds=25)
    samples = read_sensor_list(
        hass,
        ("sensor.zb_temp",),
        is_temperature=True,
        now_utc=_T0 + timedelta(seconds=30),
    )
    assert samples[0].reported_at_utc == _T0 + timedelta(seconds=25)

    # When last_updated is newer than last_reported (or last_reported is absent), max/fallback wins.
    st.last_updated = _T0 + timedelta(seconds=40)
    st.last_reported = _T0 + timedelta(seconds=20)
    samples_upd = read_sensor_list(
        hass,
        ("sensor.zb_temp",),
        is_temperature=True,
        now_utc=_T0 + timedelta(seconds=45),
    )
    assert samples_upd[0].reported_at_utc == _T0 + timedelta(seconds=40)

    from custom_components.kraut_control.telemetry import _state_reported_at_utc

    assert _state_reported_at_utc(None) is None
    st.last_reported = None  # type: ignore[assignment]
    assert _state_reported_at_utc(st) == _T0 + timedelta(seconds=40)

    # 2) Sparse Zigbee sensor polled every 30 s for 25 min with cached reported_at_utc, then
    #    reports a real +6.5 °C shift on a new transmission -> accepted cleanly with zero fault.
    state = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 20.0, reported_at_utc=_T0),),
            humidity_samples=(),
            now_utc=_T0,
        ),
    ).state
    for step in range(1, 50):
        poll_t = _T0 + timedelta(seconds=30 * step)
        res = evaluate_sensor_plausibility(
            state,
            PlausibilityInputs(
                temperature_samples=(_sample("sensor.zb", 20.0, reported_at_utc=_T0),),
                humidity_samples=(),
                now_utc=poll_t,
            ),
        )
        assert not res.faults
        state = res.state
    assert state.probes["temp:sensor.zb"].last_reported_utc == _T0

    report_25m = _T0 + timedelta(minutes=25)
    res_new = evaluate_sensor_plausibility(
        state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 26.5, reported_at_utc=report_25m),),
            humidity_samples=(),
            now_utc=report_25m,
        ),
    )
    assert not res_new.faults
    assert res_new.temperature_samples[0].is_implausible is False
    assert res_new.temperature_samples[0].transient_spike is False
    assert res_new.state.probes["temp:sensor.zb"].last_raw_value == 26.5
    assert res_new.state.probes["temp:sensor.zb"].last_reported_utc == report_25m

    # 3) Fast jump + cached HA poll does NOT escalate Tick 1 -> Tick 2 until a second report arrives.
    t_jump1 = report_25m + timedelta(seconds=30)
    spike = evaluate_sensor_plausibility(
        res_new.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 33.0, reported_at_utc=t_jump1),),
            humidity_samples=(),
            now_utc=t_jump1,
        ),
    )
    assert not spike.faults
    assert spike.temperature_samples[0].transient_spike is True

    cached_poll = evaluate_sensor_plausibility(
        spike.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 33.0, reported_at_utc=t_jump1),),
            humidity_samples=(),
            now_utc=t_jump1 + timedelta(seconds=30),
        ),
    )
    assert not cached_poll.faults
    assert cached_poll.temperature_samples[0].transient_spike is True
    assert cached_poll.temperature_samples[0].is_implausible is False

    # Second fresh report within jump window confirms Tick 2 jump fault.
    t_jump2 = t_jump1 + timedelta(seconds=60)
    confirmed = evaluate_sensor_plausibility(
        cached_poll.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 33.2, reported_at_utc=t_jump2),),
            humidity_samples=(),
            now_utc=t_jump2,
        ),
    )
    assert len(confirmed.faults) == 1
    assert confirmed.faults[0].kind == "implausible_jump"
    assert confirmed.state.probes["temp:sensor.zb"].pending_jump_utc == t_jump1

    # 4) Continuous 30 s polling at the new plateau (33.2 °C) never permanently locks out the probe:
    #    stays faulted before DEFAULT_JUMP_REBASELINE_SECONDS, then cleanly re-baselines at 300 s!
    st_hold = confirmed.state
    for elapsed_s in range(90, int(DEFAULT_JUMP_REBASELINE_SECONDS), 30):
        t_tick = t_jump1 + timedelta(seconds=elapsed_s)
        held = evaluate_sensor_plausibility(
            st_hold,
            PlausibilityInputs(
                temperature_samples=(_sample("sensor.zb", 33.3, reported_at_utc=t_tick),),
                humidity_samples=(),
                now_utc=t_tick,
            ),
        )
        assert len(held.faults) == 1
        assert held.faults[0].kind == "implausible_jump"
        assert held.state.probes["temp:sensor.zb"].pending_jump_utc == t_jump1
        st_hold = held.state

    t_rebaseline = t_jump1 + timedelta(seconds=DEFAULT_JUMP_REBASELINE_SECONDS)
    rebaselined = evaluate_sensor_plausibility(
        st_hold,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 33.3, reported_at_utc=t_rebaseline),),
            humidity_samples=(),
            now_utc=t_rebaseline,
        ),
    )
    assert not rebaselined.faults
    assert rebaselined.temperature_samples[0].is_implausible is False
    assert rebaselined.state.probes["temp:sensor.zb"].last_raw_value == 33.3
    assert rebaselined.state.probes["temp:sensor.zb"].jump_fault_active is False

    # 5) Erratic bouncing readings exceeding jump_limit reset the plateau anchor and stay faulted.
    t_b0 = t_rebaseline + timedelta(seconds=30)
    b1 = evaluate_sensor_plausibility(
        rebaselined.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 40.0, reported_at_utc=t_b0),),
            humidity_samples=(),
            now_utc=t_b0,
        ),
    )
    t_b1 = t_b0 + timedelta(seconds=30)
    b2 = evaluate_sensor_plausibility(
        b1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 48.0, reported_at_utc=t_b1),),
            humidity_samples=(),
            now_utc=t_b1,
        ),
    )
    assert len(b2.faults) == 1
    assert b2.state.probes["temp:sensor.zb"].pending_jump_utc == t_b1
    assert b2.state.probes["temp:sensor.zb"].pending_jump_value == 48.0

    # 6) Backward reported_at_utc re-baselines cleanly without raising a fault.
    backward = evaluate_sensor_plausibility(
        b2.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 25.0, reported_at_utc=t_b0),),
            humidity_samples=(),
            now_utc=t_b1 + timedelta(seconds=30),
        ),
    )
    assert not backward.faults
    assert backward.state.probes["temp:sensor.zb"].last_raw_value == 25.0

    # 7) Same-timestamp value jump without prior pending spike sits outside (0, window] and accepts.
    same_ts_jump = evaluate_sensor_plausibility(
        backward.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.zb", 32.0, reported_at_utc=t_b0),),
            humidity_samples=(),
            now_utc=t_b1 + timedelta(seconds=60),
        ),
    )
    assert not same_ts_jump.faults
    assert same_ts_jump.state.probes["temp:sensor.zb"].last_raw_value == 32.0


def test_flatline_suppressed_and_reset_in_standby_and_passive_curing_but_active_in_manual_curing() -> (
    None
):
    """Entering STANDBY or passive CURING resets sticky flatline activity; MANUAL CURING stays active."""
    # Latch flatline_had_climate_activity=True during active LATE_FLOWER.
    s0 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0,
            phase=GrowthPhase.LATE_FLOWER,
            operating_mode=OperatingMode.AUTOPILOT,
            climate_activity_active=True,
        ),
    )
    s1 = evaluate_sensor_plausibility(
        s0.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=60),
            phase=GrowthPhase.LATE_FLOWER,
            operating_mode=OperatingMode.AUTOPILOT,
            climate_activity_active=True,
        ),
    )
    assert s1.state.probes["temp:sensor.t"].flatline_had_climate_activity is True

    # Switching into STANDBY resets flatline_had_climate_activity=False and suppresses flatline.
    in_standby = evaluate_sensor_plausibility(
        s1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 300),
            phase=GrowthPhase.LATE_FLOWER,
            operating_mode=OperatingMode.STANDBY,
            climate_activity_active=True,
        ),
    )
    assert not in_standby.faults
    assert in_standby.state.probes["temp:sensor.t"].flatline_had_climate_activity is False

    # Switching into passive CURING (AUTOPILOT or ADVISOR) also resets sticky activity & suppresses.
    for passive_mode in (OperatingMode.AUTOPILOT, OperatingMode.ADVISOR):
        in_curing = evaluate_sensor_plausibility(
            s1.state,
            PlausibilityInputs(
                temperature_samples=(_sample("sensor.t", 22.0),),
                humidity_samples=(),
                now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 300),
                phase=GrowthPhase.CURING,
                operating_mode=passive_mode,
                climate_activity_active=True,
            ),
        )
        assert not in_curing.faults
        assert in_curing.state.probes["temp:sensor.t"].flatline_had_climate_activity is False

    # Explicit MANUAL mode in CURING runs active climate conditioning -> flatline still detects!
    manual_curing = evaluate_sensor_plausibility(
        s1.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 22.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 300),
            phase=GrowthPhase.CURING,
            operating_mode=OperatingMode.MANUAL,
            climate_activity_active=True,
        ),
    )
    assert [f.kind for f in manual_curing.faults] == ["flatline"]


def test_propagation_phase_exempts_saturated_rh_but_keeps_jump_and_flatline_guards() -> None:
    """Propagation exempts Growbox RH probes from saturated_rh only with a dome, not undomed or Lung Room."""
    # Domed propagation: high RH under the dome is physically expected (no saturated_rh fault).
    d0 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.0),),
            humidity_samples=(_sample("sensor.rh", 99.8),),
            now_utc=_T0,
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.PROPAGATION,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    d1 = evaluate_sensor_plausibility(
        d0.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.1),),
            humidity_samples=(_sample("sensor.rh", 99.9),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 60),
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.PROPAGATION,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    assert not d1.faults
    assert d1.all_control_rh_implausible is False

    # Undomed carbon-filter-capped clone tent: wet/saturated 99.6% RH probe IS caught.
    u0 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.0),),
            humidity_samples=(_sample("sensor.rh", 99.6),),
            now_utc=_T0,
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.PROPAGATION,
            propagation_dome_used=False,
            dehumidification_active=True,
        ),
    )
    u1 = evaluate_sensor_plausibility(
        u0.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.1),),
            humidity_samples=(_sample("sensor.rh", 99.6),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 60),
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.PROPAGATION,
            propagation_dome_used=False,
            dehumidification_active=True,
        ),
    )
    assert [f.kind for f in u1.faults] == ["saturated_rh"]
    assert u1.all_control_rh_implausible is True

    # Lung-Room probes are NOT exempt during Growbox propagation.
    lr0 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.lr_rh", 99.5),),
            now_utc=_T0,
            zone=ZoneKind.LUNG_ROOM,
            phase=GrowthPhase.PROPAGATION,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    lr1 = evaluate_sensor_plausibility(
        lr0.state,
        PlausibilityInputs(
            temperature_samples=(),
            humidity_samples=(_sample("sensor.lr_rh", 99.5),),
            now_utc=_T0 + timedelta(seconds=DEFAULT_SATURATED_RH_HOLD_SECONDS + 60),
            zone=ZoneKind.LUNG_ROOM,
            phase=GrowthPhase.PROPAGATION,
            propagation_dome_used=True,
            dehumidification_active=True,
        ),
    )
    assert [f.kind for f in lr1.faults] == ["saturated_rh"]

    # Flatline and implausible_jump remain fully active in PROPAGATION.
    f0 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.0),),
            humidity_samples=(),
            now_utc=_T0,
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.PROPAGATION,
            climate_activity_active=True,
        ),
    )
    f1 = evaluate_sensor_plausibility(
        f0.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 25.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=DEFAULT_FLATLINE_HOLD_SECONDS + 60),
            zone=ZoneKind.GROWBOX,
            phase=GrowthPhase.PROPAGATION,
            climate_activity_active=True,
        ),
    )
    assert [f.kind for f in f1.faults] == ["flatline"]


def test_plausibility_custom_config_thresholds_override_defaults() -> None:
    """Explicit ``PlausibilityConfig`` overrides default flatline and jump thresholds."""
    cfg = PlausibilityConfig(flatline_hold_seconds=120.0, max_temp_jump_c=2.0)
    r0 = evaluate_sensor_plausibility(
        SensorPlausibilityState(),
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 24.0),),
            humidity_samples=(),
            now_utc=_T0,
            climate_activity_active=True,
        ),
        config=cfg,
    )
    r1 = evaluate_sensor_plausibility(
        r0.state,
        PlausibilityInputs(
            temperature_samples=(_sample("sensor.t", 24.0),),
            humidity_samples=(),
            now_utc=_T0 + timedelta(seconds=120),
            climate_activity_active=True,
        ),
        config=cfg,
    )
    assert [f.kind for f in r1.faults] == ["flatline"]
