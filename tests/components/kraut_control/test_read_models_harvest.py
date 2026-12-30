"""Unit tests for coordinator harvest, phase-plan, drying, and curing read models."""

from __future__ import annotations

import math
from dataclasses import FrozenInstanceError, replace
from datetime import UTC, datetime, time, timedelta, timezone
from types import MappingProxyType, SimpleNamespace
from typing import cast
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_GENETICS_TYPE,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    KrautControlCoordinator,
    ResolvedPhotoperiod,
)
from custom_components.kraut_control.coordinator.read_models import (
    DryingEquilibriumDisplay,
    PhasePlanStatus,
    ReadModelCache,
    collect_curing_container_states,
    evaluate_coordinator_harvest_readiness,
    evaluate_phase_plan_status,
    is_harvest_slot_open_one_shot,
    resolve_drying_equilibrium_display,
)
from custom_components.kraut_control.coordinator.read_models import harvest as harvest_mod
from custom_components.kraut_control.engine import (
    ControllerConfig,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GeneticsType,
    GrowthPhase,
    LightsOnShiftState,
    PersistentCounters,
    ZoneEnvironment,
    ZoneKind,
    advance_lights_on_shift,
    compute_psychrometrics,
    evaluate_effective_photoperiod,
    evaluate_harvest_readiness,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.harvest import (
    DryingReadinessAssessment,
    HarvestReadinessEvaluation,
    HarvestSlotWindow,
    TrichomeTrend,
)
from custom_components.kraut_control.engine.models import PsychrometricMetrics
from custom_components.kraut_control.persistence import (
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
)


def _make_subentry(
    subentry_id: str,
    *,
    subentry_type: str = SUBENTRY_TYPE_CURING_CONTAINER,
    title: str = "Jar Title",
    data: dict[str, object] | None = None,
) -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(data or {}),
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=f"{subentry_type}:{subentry_id}",
    )


def _make_psychrometrics(temp_c: float = 19.0, rh_pct: float = 58.0) -> PsychrometricMetrics:
    return compute_psychrometrics(temp_c, rh_pct)


class _StubCoordinator:
    """Minimal coordinator double exposing the contract consumed by harvest read models."""

    def __init__(
        self,
        *,
        entry_data: dict[str, object] | None = None,
        stored_state: StoredGrowboxState | None = None,
        data: GrowboxCoordinatorData | None = None,
        cfg: ControllerConfig | None = None,
        targets: EffectivePhaseTargets | None = None,
        lung_room_subentry: ConfigSubentry | None = None,
        curing_container_subentries: tuple[ConfigSubentry, ...] = (),
        state_revision: int = 1,
    ) -> None:
        self.entry = SimpleNamespace(data=MappingProxyType(entry_data or {}))
        self.stored_state = stored_state or StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER)
        self.data = data
        self._cfg = cfg or ControllerConfig(lights_on_time=time(6, 0))
        self._targets = targets or resolve_effective_targets(
            self.stored_state.active_phase,
            genetics=GeneticsType.PHOTOPERIOD,
        )
        self.lung_room_subentry = lung_room_subentry
        self.curing_container_subentries = curing_container_subentries
        self.state_revision = state_revision
        self.read_model_cache = ReadModelCache()

    def build_controller_config(self) -> ControllerConfig:
        return self._cfg

    def build_effective_targets(self) -> EffectivePhaseTargets:
        return self._targets

    def resolve_effective_photoperiod(
        self,
        now_utc: datetime,
        local_dt: datetime,
        *,
        cfg: ControllerConfig | None = None,
        targets: EffectivePhaseTargets | None = None,
        counters: PersistentCounters | None = None,
    ) -> ResolvedPhotoperiod:
        resolved_cfg = cfg if cfg is not None else self._cfg
        resolved_targets = targets if targets is not None else self._targets
        resolved_counters = counters if counters is not None else self.stored_state.counters
        active_shift, completed_on = advance_lights_on_shift(
            resolved_counters.lights_on_shift,
            now_utc=now_utc,
            local_dt=local_dt,
            hours_on=resolved_targets.hours_on,
            lock_light_off=resolved_targets.lock_light_off,
            pre_dark_purge_minutes=resolved_cfg.pre_dark_purge_minutes,
        )
        tick_completed_on = (
            self.data.result.completed_lights_on_time
            if (self.data is not None and active_shift is None)
            else None
        )
        effective_completed = completed_on or tick_completed_on
        window, next_transition_utc, effective_on, effective_hours_on = (
            evaluate_effective_photoperiod(
                local_time=local_dt.time(),
                base_lights_on_time=effective_completed or resolved_cfg.lights_on_time,
                shift=active_shift,
                hours_on=resolved_targets.hours_on,
                lock_light_off=resolved_targets.lock_light_off,
                pre_dark_purge_minutes=resolved_cfg.pre_dark_purge_minutes,
                local_dt=local_dt,
                now_utc=now_utc,
            )
        )
        return ResolvedPhotoperiod(
            window=window,
            next_transition_utc=next_transition_utc,
            effective_lights_on_time=effective_on,
            effective_hours_on=effective_hours_on,
            active_shift=active_shift,
            completed_lights_on_time=effective_completed,
        )


def _as_coord(stub: _StubCoordinator) -> KrautControlCoordinator:
    return cast(KrautControlCoordinator, stub)


def _stub_tick_data(
    *,
    now_utc: datetime,
    counters: PersistentCounters,
    lung_room: ZoneEnvironment | None = None,
    lung_room_metrics: PsychrometricMetrics | None = None,
    completed_lights_on_time: time | None = None,
    curing_containers: tuple[CuringContainerSnapshot, ...] = (),
    curing_burp_container_ids: tuple[str, ...] = (),
) -> GrowboxCoordinatorData:
    return cast(
        GrowboxCoordinatorData,
        SimpleNamespace(
            snapshot=SimpleNamespace(
                now_utc=now_utc,
                lung_room=lung_room,
                curing_containers=curing_containers,
            ),
            result=SimpleNamespace(
                counters=counters,
                lung_room_metrics=lung_room_metrics,
                completed_lights_on_time=completed_lights_on_time,
                curing_burp_container_ids=curing_burp_container_ids,
            ),
        ),
    )


def test_public_exports_and_dataclass_immutability() -> None:
    """Verify explicit __all__ and frozen slotted read-model dataclasses."""
    assert set(harvest_mod.__all__) == {
        "DryingEquilibriumDisplay",
        "PhasePlanStatus",
        "collect_curing_container_states",
        "evaluate_coordinator_harvest_readiness",
        "evaluate_phase_plan_status",
        "has_custom_phase_plan",
        "is_harvest_slot_open_one_shot",
        "resolve_drying_equilibrium_display",
    }

    plan = PhasePlanStatus(
        due=False,
        phase_day=5,
        planned_days=14,
        overdue_days=0,
        phase_plan_days={"early_veg": 14},
    )
    assert not hasattr(plan, "__dict__")
    with pytest.raises(FrozenInstanceError):
        plan.due = True  # type: ignore[misc]

    eq = DryingEquilibriumDisplay(hours=12.0, target_hours=24.0, pct=50.0, ready=False)
    assert not hasattr(eq, "__dict__")
    with pytest.raises(FrozenInstanceError):
        eq.ready = True  # type: ignore[misc]


def test_resolve_drying_equilibrium_display_boundaries_sanitization_and_overflow() -> None:
    """Drying display clamps near-ready progress, sanitizes non-finite/bool/-0.0, and guards overflow."""
    mid = resolve_drying_equilibrium_display(raw_hours=12.04, reached=False)
    assert mid == DryingEquilibriumDisplay(hours=12.0, target_hours=24.0, pct=50.2, ready=False)

    # Near-ready values rounding up to 24.0 never show 24.0 / 100% until ready is True
    near_2396 = resolve_drying_equilibrium_display(raw_hours=23.96, reached=False)
    assert near_2396 == DryingEquilibriumDisplay(
        hours=23.9, target_hours=24.0, pct=99.8, ready=False
    )
    near_2399 = resolve_drying_equilibrium_display(raw_hours=23.99, reached=False)
    assert near_2399 == DryingEquilibriumDisplay(
        hours=23.9, target_hours=24.0, pct=99.9, ready=False
    )
    # Even raw_hours >= target stays clamped to 23.9 / 99.9% while reached=False
    held_back = resolve_drying_equilibrium_display(raw_hours=25.0, reached=False)
    assert held_back == DryingEquilibriumDisplay(
        hours=23.9, target_hours=24.0, pct=99.9, ready=False
    )

    # reached=None derives readiness from safe_hours >= target
    assert resolve_drying_equilibrium_display(raw_hours=23.96, reached=None).ready is False
    reached_auto = resolve_drying_equilibrium_display(raw_hours=24.0, reached=None)
    assert reached_auto == DryingEquilibriumDisplay(
        hours=24.0, target_hours=24.0, pct=100.0, ready=True
    )
    reached_over = resolve_drying_equilibrium_display(raw_hours=27.34, reached=True)
    assert reached_over == DryingEquilibriumDisplay(
        hours=27.3, target_hours=24.0, pct=100.0, ready=True
    )

    # Corrupt raw_hours (NaN, +-inf, bool, negative, -0.0) sanitize to +0.0 without false readiness
    for bad_hours in (
        math.nan,
        math.inf,
        -math.inf,
        -5.0,
        -0.0,
        cast(float, True),
        cast(float, False),
    ):
        res = resolve_drying_equilibrium_display(raw_hours=bad_hours, reached=None)
        assert res == DryingEquilibriumDisplay(hours=0.0, target_hours=24.0, pct=0.0, ready=False)
        assert math.copysign(1.0, res.hours) == 1.0
        assert math.copysign(1.0, res.pct) == 1.0

    # Custom target_hours: valid positive, tiny sub-0.1 target, and invalid fallback to 24.0
    custom = resolve_drying_equilibrium_display(raw_hours=6.0, reached=False, target_hours=12.0)
    assert custom == DryingEquilibriumDisplay(hours=6.0, target_hours=12.0, pct=50.0, ready=False)

    tiny_target = resolve_drying_equilibrium_display(
        raw_hours=0.06, reached=False, target_hours=0.05
    )
    assert tiny_target == DryingEquilibriumDisplay(
        hours=0.0, target_hours=0.05, pct=99.9, ready=False
    )
    assert math.copysign(1.0, tiny_target.hours) == 1.0

    for bad_target in (0.0, -0.0, -10.0, math.nan, math.inf, -math.inf, cast(float, True)):
        fallback = resolve_drying_equilibrium_display(
            raw_hours=12.0, reached=False, target_hours=bad_target
        )
        assert fallback.target_hours == float(DEFAULT_DRYING_EQUILIBRIUM_HOURS)
        assert fallback.pct == 50.0

    # Extreme finite values never overflow percentage math
    huge_unready = resolve_drying_equilibrium_display(raw_hours=1e308, reached=False)
    assert huge_unready == DryingEquilibriumDisplay(
        hours=23.9, target_hours=24.0, pct=99.9, ready=False
    )
    huge_ready = resolve_drying_equilibrium_display(raw_hours=1e308, reached=None)
    assert huge_ready.ready is True
    assert huge_ready.pct == 100.0
    assert math.isfinite(huge_ready.hours)


def test_evaluate_phase_plan_status_live_cold_start_genetics_and_plan_guards() -> None:
    """Phase-plan status handles live ticks, cold start, genetics fallbacks, TZ, and invalid plans."""
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)

    # 1) Live tick: exactly on last planned day (day 14 of 14) is not due yet
    counters_on_day = PersistentCounters(phase_started_at=now - timedelta(days=13))
    coord = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: "autoflower"},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.EARLY_VEG,
            # Whitespace-only metadata must fall back to entry.data ("autoflower")
            current_run_metadata=RunMetadata(genetics_type="   "),
            current_run_phase_plan={"early_veg": 14},
        ),
        data=_stub_tick_data(now_utc=now, counters=counters_on_day),
    )
    on_day = evaluate_phase_plan_status(_as_coord(coord))
    assert on_day.due is False
    assert on_day.phase_day == 14
    assert on_day.planned_days == 14
    assert on_day.overdue_days == 0
    # Autoflower default for late_veg is 7 days (photoperiod is 10)
    assert on_day.phase_plan_days["late_veg"] == 7

    # 2) Overdue with naive now_utc and non-UTC offset phase_started_at
    offset_start = datetime(2026, 6, 3, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    naive_now = datetime(2026, 6, 20, 12, 0)
    coord.data = _stub_tick_data(
        now_utc=naive_now,
        counters=PersistentCounters(phase_started_at=offset_start),
    )
    overdue = evaluate_phase_plan_status(_as_coord(coord))
    assert overdue.due is True
    assert overdue.phase_day == 18
    assert overdue.planned_days == 14
    assert overdue.overdue_days == 4

    # 3) Non-plan phase (CURING) is never due and reports planned_days=None
    coord.stored_state.active_phase = GrowthPhase.CURING
    curing_plan = evaluate_phase_plan_status(_as_coord(coord))
    assert curing_plan.due is False
    assert curing_plan.planned_days is None
    assert curing_plan.overdue_days == 0
    assert "early_veg" in curing_plan.phase_plan_days

    # 4) Cold start (coord.data is None) falls back to stored_state counters + dt_util.utcnow()
    cold_now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    cold_coord = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: "photoperiod"},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.LATE_VEG,
            counters=PersistentCounters(phase_started_at=cold_now - timedelta(days=12)),
            current_run_metadata=RunMetadata(
                genetics_type=cast(str, GeneticsType.AUTOFLOWER),
            ),
            current_run_phase_plan=cast(dict[str, int], "not-a-mapping"),
        ),
        data=None,
    )
    with patch(
        "custom_components.kraut_control.coordinator.read_models.harvest.dt_util.utcnow",
        return_value=cold_now,
    ):
        cold_status = evaluate_phase_plan_status(_as_coord(cold_coord))
    assert cold_status.phase_day == 13
    assert cold_status.planned_days == 7
    # Unconfirmed / invalid default plan mutes due warning while keeping planned_days intact.
    assert cold_status.due is False
    assert cold_status.overdue_days == 0

    # 5) Backward clock skew and missing phase_started_at clamp safely to day 1
    cold_coord.stored_state.counters = PersistentCounters(
        phase_started_at=cold_now + timedelta(days=3)
    )
    cold_coord.stored_state.current_run_phase_plan = cast(
        dict[str, int],
        MappingProxyType({"late_veg": cast(int, True), "early_veg": 10**400}),
    )
    with patch(
        "custom_components.kraut_control.coordinator.read_models.harvest.dt_util.utcnow",
        return_value=cold_now,
    ):
        skewed = evaluate_phase_plan_status(_as_coord(cold_coord))
    assert skewed.phase_day == 1
    assert skewed.due is False
    assert skewed.overdue_days == 0
    assert skewed.phase_plan_days["late_veg"] == 7


def test_collect_curing_container_states_tick_fallback_and_sanitization(
    hass: HomeAssistant,
) -> None:
    """Curing state collection sanitizes tick & fallback telemetry, names, RH thresholds, and TZ."""
    now_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)

    # Empty curing container configuration returns []
    empty_coord = _StubCoordinator(curing_container_subentries=())
    assert collect_curing_container_states(hass, _as_coord(empty_coord), None, now_utc) == []

    sub_tick_ok = _make_subentry(
        "jar_ok",
        title="Title OK",
        data={CONF_CONTAINER_NAME: "Jar OK", CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_ok_rh"},
    )
    sub_tick_corrupt = _make_subentry(
        "jar_corrupt",
        title="Fallback Title",
        data={CONF_CONTAINER_NAME: "   "},
    )
    sub_id_fallback = _make_subentry(
        "jar_id_only",
        title="   ",
        data={
            CONF_CONTAINER_NAME: "",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_live_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_live_temp",
            CONF_BURP_ALERT_RH_PCT: 63.0,
        },
    )
    sub_live_bad = _make_subentry(
        "jar_live_bad",
        title="Live Bad",
        data={CONF_CONTAINER_NAME: "Live Bad"},
    )

    hass.states.async_set("sensor.jar_live_rh", "64.5")
    hass.states.async_set("sensor.jar_live_temp", "19.5", {"unit_of_measurement": "°C"})

    tick_data = _stub_tick_data(
        now_utc=now_utc,
        counters=PersistentCounters(),
        curing_containers=(
            CuringContainerSnapshot(
                container_id="jar_ok",
                name="Jar OK",
                humidity_pct=63.96,
                temperature_c=-0.0,
                burp_alert_rh_pct=64.0,
                dry_alert_rh_pct=55.0,
            ),
            CuringContainerSnapshot(
                container_id="jar_corrupt",
                name="   ",
                humidity_pct=math.inf,
                temperature_c=cast(float, True),
                burp_alert_rh_pct=math.nan,
                dry_alert_rh_pct=150.0,
            ),
        ),
        # jar_corrupt listed in burp_ids must NOT report burp_needed after invalid RH sanitizes to None
        curing_burp_container_ids=("jar_corrupt",),
    )

    coord = _StubCoordinator(
        curing_container_subentries=(sub_tick_ok, sub_tick_corrupt, sub_id_fallback),
        data=tick_data,
    )
    # Naive now_utc normalizes cleanly to UTC for the missing subentry fallback read
    rows = collect_curing_container_states(
        hass,
        _as_coord(coord),
        tick_data,
        datetime(2026, 6, 15, 10, 0),
    )
    assert len(rows) == 3

    # Row 0: tick snapshot preserved, -0.0 temp normalized to +0.0, canonical burp_ids honored
    r0_sub, r0_snap, r0_burp = rows[0]
    assert r0_sub is sub_tick_ok
    assert r0_snap.humidity_pct == 63.96
    assert r0_snap.temperature_c == 0.0
    assert r0_snap.temperature_c is not None and math.copysign(1.0, r0_snap.temperature_c) == 1.0
    assert r0_burp is False

    # Row 1: corrupt RH/temp/thresholds sanitized, blank name falls back to sub.title, burp=False
    _, r1_snap, r1_burp = rows[1]
    assert r1_snap.name == "Fallback Title"
    assert r1_snap.humidity_pct is None
    assert r1_snap.temperature_c is None
    assert r1_snap.burp_alert_rh_pct == float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    assert r1_snap.dry_alert_rh_pct == float(DEFAULT_CURING_JAR_MIN_RH_PCT)
    assert r1_burp is False

    # Row 2: newly added jar missing from tick snapshot reads live HA state & falls back to subentry_id
    _, r2_snap, r2_burp = rows[2]
    assert r2_snap.name == "jar_id_only"
    assert r2_snap.humidity_pct == 64.5
    assert r2_snap.temperature_c == 19.5
    assert r2_snap.burp_alert_rh_pct == 63.0
    assert r2_burp is True

    # Cold start (data=None) with corrupt fallback telemetry from read_curing_containers
    cold_coord = _StubCoordinator(curing_container_subentries=(sub_live_bad,))
    corrupt_live = CuringContainerSnapshot(
        container_id="jar_live_bad",
        name="Live Bad",
        humidity_pct=65.0,
        temperature_c=999.0,
        burp_alert_rh_pct=cast(float, False),
        dry_alert_rh_pct=-5.0,
    )
    with patch.object(
        harvest_mod,
        "read_curing_containers",
        return_value=(corrupt_live,),
    ) as spy_read:
        offset_now = datetime(2026, 6, 15, 12, 0, tzinfo=timezone(timedelta(hours=2)))
        cold_rows = collect_curing_container_states(
            hass,
            _as_coord(cold_coord),
            None,
            offset_now,
        )
    # read_curing_containers received UTC-normalized timestamp
    assert spy_read.call_args.kwargs["now_utc"] == now_utc
    _, live_snap, live_burp = cold_rows[0]
    assert live_snap.humidity_pct == 65.0
    assert live_snap.temperature_c is None
    # Corrupt False threshold fell back to default 64.0 -> 65.0 >= 64.0 triggers burp
    assert live_snap.burp_alert_rh_pct == float(DEFAULT_CURING_JAR_BURP_RH_PCT)
    assert live_snap.dry_alert_rh_pct == float(DEFAULT_CURING_JAR_MIN_RH_PCT)
    assert live_burp is True

    # Out-of-range humidity in fallback snapshot does not trigger a false burp alert
    oob_live = replace(corrupt_live, humidity_pct=0.0)
    with patch.object(harvest_mod, "read_curing_containers", return_value=(oob_live,)):
        oob_rows = collect_curing_container_states(hass, _as_coord(cold_coord), None, now_utc)
    assert oob_rows[0][1].humidity_pct is None
    assert oob_rows[0][2] is False


def test_evaluate_coordinator_harvest_readiness_lung_room_precedence_and_sanitization() -> None:
    """Explicit lung_env never bleeds stale tick lung_metrics; corrupt fields sanitize cleanly."""
    now = datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    run_start = now - timedelta(days=80)
    flower_start = now - timedelta(days=59)
    lung_sub = _make_subentry("lr_1", subentry_type=SUBENTRY_TYPE_LUNG_ROOM, title="Lung")

    stale_metrics = _make_psychrometrics(temp_c=19.0, rh_pct=58.0)
    counters = PersistentCounters(run_started_at=run_start, phase_started_at=flower_start)
    coord = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: "autoflower"},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.LATE_FLOWER,
            counters=counters,
            flower_started_at=flower_start,
            completed_flower_days=cast(int, True),
            harvest_ready_marked=True,
            current_run_metadata=RunMetadata(
                genetics_type="   ",
                expected_harvest_day=10**400,
                harvest_slot_preference="  END_OF_DARK_PERIOD ",
            ),
            current_run_journal=[
                # Plain note (no trichomes)
                RunJournalEntry(
                    entry_id="j_note",
                    timestamp_utc=now - timedelta(days=2),
                    run_day=78,
                    phase="late_flower",
                    phase_day=10,
                    content="Plain note",
                ),
                # Corrupt trichome entries (bool, negative, wrong sum, NaN) must be ignored
                RunJournalEntry(
                    entry_id="j_bool",
                    timestamp_utc=now - timedelta(days=1),
                    run_day=79,
                    phase="late_flower",
                    phase_day=11,
                    trichome_reading=TrichomeReading(
                        clear_pct=cast(int, True), cloudy_pct=99, amber_pct=0
                    ),
                ),
                RunJournalEntry(
                    entry_id="j_sum",
                    timestamp_utc=now - timedelta(days=1),
                    run_day=79,
                    phase="late_flower",
                    phase_day=11,
                    trichome_reading=TrichomeReading(clear_pct=20, cloudy_pct=70, amber_pct=20),
                ),
                RunJournalEntry(
                    entry_id="j_neg",
                    timestamp_utc=now - timedelta(days=1),
                    run_day=79,
                    phase="late_flower",
                    phase_day=11,
                    trichome_reading=TrichomeReading(clear_pct=-10, cloudy_pct=60, amber_pct=50),
                ),
                RunJournalEntry(
                    entry_id="j_nan",
                    timestamp_utc=now - timedelta(days=1),
                    run_day=79,
                    phase="late_flower",
                    phase_day=11,
                    trichome_reading=TrichomeReading(
                        clear_pct=cast(int, math.nan), cloudy_pct=50, amber_pct=50
                    ),
                ),
                # Valid trichome entry with invalid run_day (bool True -> clamps to 1)
                RunJournalEntry(
                    entry_id="j_valid",
                    timestamp_utc=now - timedelta(hours=4),
                    run_day=cast(int, True),
                    phase="late_flower",
                    phase_day=12,
                    trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
                ),
            ],
        ),
        data=_stub_tick_data(
            now_utc=now,
            counters=counters,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=58.0
            ),
            lung_room_metrics=stale_metrics,
        ),
        lung_room_subentry=lung_sub,
    )

    # 1) Passing live lung_env with RH=None (sensor went offline mid-tick) and lung_metrics=None
    #    MUST NOT fall back to previous tick's stale lung_room_metrics!
    live_temp_only = ZoneEnvironment(
        ZoneKind.LUNG_ROOM, temperature_c=19.2, relative_humidity_pct=None
    )
    ev_env = evaluate_coordinator_harvest_readiness(
        _as_coord(coord),
        now_utc=now,
        local_dt=now,
        lung_env=live_temp_only,
        lung_metrics=None,
    )
    assert ev_env.drying_readiness.status == "unavailable"
    assert ev_env.drying_readiness.temp_c == 19.2
    assert ev_env.drying_readiness.rh_pct is None
    # Blank genetics_type fell back to autoflower ("total_day"); overflowing expected_harvest_day -> None
    assert ev_env.reference_basis == "total_day"
    assert ev_env.expected_harvest_day is None
    # Only the single valid trichome reading survived, with bool run_day sanitized to 1
    assert ev_env.trichome_trend.sample_count == 1
    assert ev_env.trichome_trend.latest_run_day == 1
    assert ev_env.trichome_trend.stage == "peak_window"

    # 2) Explicit lung_metrics takes precedence over both lung_env and coord.data
    ev_metrics = evaluate_coordinator_harvest_readiness(
        _as_coord(coord),
        now_utc=now,
        local_dt=now,
        lung_env=live_temp_only,
        lung_metrics=_make_psychrometrics(temp_c=24.0, rh_pct=55.0),
    )
    assert ev_metrics.drying_readiness.status == "warm"
    assert ev_metrics.drying_readiness.temp_c == 24.0
    assert ev_metrics.drying_readiness.rh_pct == 55.0

    # 3) Omitting lung_metrics/lung_env falls back through data.result.lung_room_metrics -> data.snapshot.lung_room -> None
    ev_from_data_metrics = evaluate_coordinator_harvest_readiness(
        _as_coord(coord), now_utc=now, local_dt=now
    )
    assert ev_from_data_metrics.drying_readiness.status == "ready"

    coord.data = _stub_tick_data(
        now_utc=now,
        counters=counters,
        lung_room=ZoneEnvironment(
            ZoneKind.LUNG_ROOM, temperature_c=14.0, relative_humidity_pct=56.0
        ),
        lung_room_metrics=None,
    )
    ev_from_data_env = evaluate_coordinator_harvest_readiness(
        _as_coord(coord), now_utc=now, local_dt=now
    )
    assert ev_from_data_env.drying_readiness.status == "cold"

    coord.data = _stub_tick_data(
        now_utc=now, counters=counters, lung_room=None, lung_room_metrics=None
    )
    ev_from_data_none = evaluate_coordinator_harvest_readiness(
        _as_coord(coord), now_utc=now, local_dt=now
    )
    assert ev_from_data_none.drying_readiness.status == "unavailable"

    coord.data = None
    ev_cold_none = evaluate_coordinator_harvest_readiness(
        _as_coord(coord), now_utc=now, local_dt=now
    )
    assert ev_cold_none.drying_readiness.status == "unavailable"

    # 4) Bool room temperature/RH and bool/NaN hours_on never produce bogus readings or open slots
    bad_env = ZoneEnvironment(
        ZoneKind.LUNG_ROOM,
        temperature_c=cast(float, True),
        relative_humidity_pct=math.nan,
    )
    bad_targets = replace(coord._targets, hours_on=cast(float, True))
    ev_bad = evaluate_coordinator_harvest_readiness(
        _as_coord(coord),
        now_utc=now,
        local_dt=now,
        targets=bad_targets,
        lung_env=bad_env,
    )
    assert ev_bad.drying_readiness.status == "unavailable"
    assert ev_bad.drying_readiness.temp_c is None
    assert ev_bad.drying_readiness.rh_pct is None
    assert ev_bad.slot_window.is_available is False


def test_evaluate_coordinator_harvest_readiness_cache_correctness_and_no_thrashing() -> None:
    """Cache hits on equivalent inputs/NaN/list-vs-tuple and invalidates on every real change."""
    now = datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    run_start = now - timedelta(days=75)
    flower_start = now - timedelta(days=56)
    counters = PersistentCounters(run_started_at=run_start, phase_started_at=flower_start)
    tri_entry = RunJournalEntry(
        entry_id="t1",
        timestamp_utc=now - timedelta(days=1),
        run_day=74,
        phase="late_flower",
        phase_day=10,
        trichome_reading=TrichomeReading(clear_pct=20, cloudy_pct=70, amber_pct=10),
    )
    coord = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: "photoperiod"},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.LATE_FLOWER,
            counters=counters,
            flower_started_at=flower_start,
            completed_flower_days=0,
            harvest_ready_marked=True,
            current_run_metadata=RunMetadata(
                genetics_type="photoperiod",
                expected_harvest_day=63,
                harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
            ),
            current_run_journal=[tri_entry],
        ),
        data=_stub_tick_data(now_utc=now, counters=counters),
    )

    with patch.object(
        harvest_mod,
        "evaluate_harvest_readiness",
        wraps=evaluate_harvest_readiness,
    ) as spy_eval:
        # 1) Cache hit across identical call, naive/offset equivalent now_utc, and list vs tuple journal
        ev1 = evaluate_coordinator_harvest_readiness(_as_coord(coord), now_utc=now, local_dt=now)
        ev2 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=datetime(2026, 6, 15, 6, 30, tzinfo=timezone(timedelta(hours=2))),
            local_dt=now,
        )
        coord.stored_state.current_run_journal = cast(list[RunJournalEntry], (tri_entry,))
        ev3 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=datetime(2026, 6, 15, 4, 30),
            local_dt=now,
        )
        assert ev1 is ev2 is ev3
        assert spy_eval.call_count == 1
        coord.stored_state.current_run_journal = [tri_entry]

        # 2) Same instant in a different timezone (UTC vs Europe/Berlin) MUST NOT collide
        berlin_dt = now.astimezone(ZoneInfo("Europe/Berlin"))
        ev_berlin = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=berlin_dt
        )
        assert ev_berlin is not ev1
        assert ev_berlin.slot_window.window_end_utc != ev1.slot_window.window_end_utc
        assert spy_eval.call_count == 2

        # 3) DST fall-back repeated hour (fold=0 vs fold=1) MUST NOT collide
        berlin = ZoneInfo("Europe/Berlin")
        fold0 = datetime(2026, 10, 25, 2, 15, fold=0, tzinfo=berlin)
        fold1 = datetime(2026, 10, 25, 2, 15, fold=1, tzinfo=berlin)
        cfg_fall = ControllerConfig(lights_on_time=time(3, 30))
        ev_f0 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=fold0.astimezone(UTC), local_dt=fold0, cfg=cfg_fall
        )
        ev_f1 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=fold1.astimezone(UTC), local_dt=fold1, cfg=cfg_fall
        )
        assert ev_f0.slot_window.is_open_now is False
        assert ev_f1.slot_window.is_open_now is True
        assert spy_eval.call_count == 4

        # Restore baseline
        base = evaluate_coordinator_harvest_readiness(_as_coord(coord), now_utc=now, local_dt=now)
        expected_calls = spy_eval.call_count

        # 4) Invalidation WITHOUT state_revision bump across phase, genetics, metadata,
        #    harvest_ready_marked, flower days, lung_room presence, journal, shift, and completed_on
        coord.stored_state.active_phase = GrowthPhase.DRYING
        ev_phase = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_phase.is_relevant is False
        assert ev_phase is not base
        coord.stored_state.active_phase = GrowthPhase.LATE_FLOWER

        coord.stored_state.current_run_metadata = replace(
            coord.stored_state.current_run_metadata, genetics_type="autoflower"
        )
        ev_gen = evaluate_coordinator_harvest_readiness(_as_coord(coord), now_utc=now, local_dt=now)
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_gen.reference_basis == "total_day"

        coord.stored_state.current_run_metadata = replace(
            coord.stored_state.current_run_metadata, expected_harvest_day=75
        )
        ev_exp = evaluate_coordinator_harvest_readiness(_as_coord(coord), now_utc=now, local_dt=now)
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_exp.expected_harvest_day == 75

        coord.stored_state.current_run_metadata = replace(
            coord.stored_state.current_run_metadata,
            harvest_slot_preference=HARVEST_SLOT_ANY_TIME,
        )
        ev_pref = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_pref.slot_window.is_available is False

        coord.stored_state.harvest_ready_marked = False
        ev_mark = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_mark.harvest_ready_marked is False

        # Toggling lung_room_subentry while room readings are (None, None) changes no_lung_room -> unavailable
        assert ev_mark.drying_readiness.status == "no_lung_room"
        coord.lung_room_subentry = _make_subentry(
            "lr_new", subentry_type=SUBENTRY_TYPE_LUNG_ROOM, title="Lung"
        )
        ev_lung = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_lung.drying_readiness.status == "unavailable"

        # Journal trichome mutation in place invalidates without revision bump
        coord.stored_state.current_run_journal.append(
            RunJournalEntry(
                entry_id="t2",
                timestamp_utc=now - timedelta(hours=1),
                run_day=75,
                phase="late_flower",
                phase_day=11,
                trichome_reading=TrichomeReading(clear_pct=5, cloudy_pct=75, amber_pct=20),
            )
        )
        ev_journal = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_journal.trichome_trend.sample_count == 2

        # Flower start date, completed_flower_days, tick_completed_on, and lock_light_off invalidate
        coord.stored_state.current_run_metadata = replace(
            coord.stored_state.current_run_metadata,
            genetics_type=None,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        )
        coord.entry = SimpleNamespace(data=MappingProxyType({CONF_GENETICS_TYPE: "photoperiod"}))
        ev_photo_entry = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_photo_entry.reference_basis == "flower_day"

        coord.entry = SimpleNamespace(data=MappingProxyType({CONF_GENETICS_TYPE: "autoflower"}))
        ev_auto_entry = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_auto_entry.reference_basis == "total_day"

        coord.entry = SimpleNamespace(data=MappingProxyType({CONF_GENETICS_TYPE: "photoperiod"}))
        coord.stored_state.completed_flower_days = 5
        ev_fd = evaluate_coordinator_harvest_readiness(_as_coord(coord), now_utc=now, local_dt=now)
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_fd.current_day == ev_photo_entry.current_day + 5

        coord.stored_state.flower_started_at = flower_start - timedelta(days=2)
        ev_fstart = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_fstart.current_day == ev_fd.current_day + 2

        coord.data = _stub_tick_data(
            now_utc=now,
            counters=counters,
            completed_lights_on_time=time(7, 30),
        )
        ev_comp_on = evaluate_coordinator_harvest_readiness(
            _as_coord(coord), now_utc=now, local_dt=now
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_comp_on.slot_window.window_end_utc == datetime(2026, 6, 15, 7, 30, tzinfo=UTC)

        ev_locked = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=now,
            local_dt=now,
            targets=replace(coord._targets, lock_light_off=True),
        )
        expected_calls += 1
        assert spy_eval.call_count == expected_calls
        assert ev_locked.slot_window.is_available is False

        # Active LightsOnShiftState token normalizes naive vs UTC next_step_at_utc cleanly
        shift_naive = LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 0),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            step_direction=1,
            next_step_at_utc=datetime(2026, 6, 15, 6, 0),
            total_steps=4,
            completed_steps=0,
        )
        shift_utc = replace(shift_naive, next_step_at_utc=datetime(2026, 6, 15, 6, 0, tzinfo=UTC))
        ev_sh1 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=now,
            local_dt=now,
            counters=replace(counters, lights_on_shift=shift_naive),
        )
        ev_sh2 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=now,
            local_dt=now,
            counters=replace(counters, lights_on_shift=shift_utc),
        )
        expected_calls += 1
        assert ev_sh1 is ev_sh2
        assert spy_eval.call_count == expected_calls

        # 5) Repeated fresh float("nan") values hit cache cleanly (no nan != nan thrashing)
        nan_cfg_1 = ControllerConfig(lights_on_time=time(6, 0), pre_dark_purge_minutes=float("nan"))
        nan_cfg_2 = ControllerConfig(lights_on_time=time(6, 0), pre_dark_purge_minutes=float("nan"))
        nan_targets_1 = replace(coord._targets, hours_on=float("nan"))
        nan_targets_2 = replace(coord._targets, hours_on=float("nan"))
        nan_env_1 = ZoneEnvironment(
            ZoneKind.LUNG_ROOM, temperature_c=float("nan"), relative_humidity_pct=float("nan")
        )
        nan_env_2 = ZoneEnvironment(
            ZoneKind.LUNG_ROOM, temperature_c=float("nan"), relative_humidity_pct=float("nan")
        )
        ev_nan1 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=now,
            local_dt=now,
            cfg=nan_cfg_1,
            targets=nan_targets_1,
            lung_env=nan_env_1,
        )
        ev_nan2 = evaluate_coordinator_harvest_readiness(
            _as_coord(coord),
            now_utc=now,
            local_dt=now,
            cfg=nan_cfg_2,
            targets=nan_targets_2,
            lung_env=nan_env_2,
        )
        expected_calls += 1
        assert ev_nan1 is ev_nan2
        assert spy_eval.call_count == expected_calls


def test_is_harvest_slot_open_one_shot_windows_boundaries_and_timezones() -> None:
    """One-shot harvest slot guard enforces window matching, boundaries, and TZ normalization."""
    slot_open_utc = datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    slot_end_utc = datetime(2026, 6, 15, 6, 0, tzinfo=UTC)
    run_start = slot_open_utc - timedelta(days=75)
    flower_start = slot_open_utc - timedelta(days=58)
    counters = PersistentCounters(run_started_at=run_start, phase_started_at=flower_start)

    coord = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: "photoperiod"},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.LATE_FLOWER,
            counters=counters,
            flower_started_at=flower_start,
            harvest_ready_marked=True,
            current_run_metadata=RunMetadata(
                harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
            ),
        ),
        data=_stub_tick_data(now_utc=slot_open_utc, counters=counters),
    )

    # 1) Eligible slot but not latched yet -> False
    is_open, ev = is_harvest_slot_open_one_shot(
        _as_coord(coord), now_utc=slot_open_utc, local_dt=slot_open_utc
    )
    assert ev.slot_trigger_eligible is True
    assert is_open is False

    # 2) Latched with naive active_window_end & naive/offset now_utc -> True (no TypeError)
    coord.stored_state.harvest_slot_fired_at = slot_open_utc
    coord.stored_state.harvest_slot_active_window_end = datetime(2026, 6, 15, 6, 0)
    is_open_naive, _ = is_harvest_slot_open_one_shot(
        _as_coord(coord),
        now_utc=datetime(2026, 6, 15, 4, 30),
        local_dt=slot_open_utc,
    )
    assert is_open_naive is True

    is_open_offset, _ = is_harvest_slot_open_one_shot(
        _as_coord(coord),
        now_utc=datetime(2026, 6, 15, 6, 30, tzinfo=timezone(timedelta(hours=2))),
        local_dt=slot_open_utc,
    )
    assert is_open_offset is True

    # 3) Exact 60.0s window match tolerance succeeds while 60.1s rejects
    coord.stored_state.harvest_slot_active_window_end = slot_end_utc - timedelta(seconds=60)
    assert (
        is_harvest_slot_open_one_shot(
            _as_coord(coord), now_utc=slot_open_utc, local_dt=slot_open_utc
        )[0]
        is True
    )
    coord.stored_state.harvest_slot_active_window_end = slot_end_utc - timedelta(seconds=60.1)
    assert (
        is_harvest_slot_open_one_shot(
            _as_coord(coord), now_utc=slot_open_utc, local_dt=slot_open_utc
        )[0]
        is False
    )

    # 4) Within 60s tolerance of window_end, once now_utc >= active_end -> False
    coord.stored_state.harvest_slot_active_window_end = slot_end_utc - timedelta(seconds=30)
    at_active_end = slot_end_utc - timedelta(seconds=30)
    assert (
        is_harvest_slot_open_one_shot(
            _as_coord(coord), now_utc=at_active_end, local_dt=at_active_end
        )[0]
        is False
    )

    # 5) Next morning's slot (24h later) does NOT re-open (one-shot latch)
    coord.stored_state.harvest_slot_active_window_end = slot_end_utc
    next_morning = slot_open_utc + timedelta(days=1)
    assert (
        is_harvest_slot_open_one_shot(
            _as_coord(coord), now_utc=next_morning, local_dt=next_morning
        )[0]
        is False
    )

    # 6) Daytime (not trigger eligible) and missing active_end both return False
    daytime = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    assert (
        is_harvest_slot_open_one_shot(_as_coord(coord), now_utc=daytime, local_dt=daytime)[0]
        is False
    )
    coord.stored_state.harvest_slot_active_window_end = None
    assert (
        is_harvest_slot_open_one_shot(
            _as_coord(coord), now_utc=slot_open_utc, local_dt=slot_open_utc
        )[0]
        is False
    )

    # 7) Defensive window_end_utc=None guard returns False even if eligible is forced True
    coord.stored_state.harvest_slot_active_window_end = slot_end_utc
    synthetic_ev = HarvestReadinessEvaluation(
        is_relevant=True,
        reference_basis="flower_day",
        current_day=60,
        window_start_day=56,
        window_end_day=70,
        expected_harvest_day=None,
        window_status="in_window",
        progress_pct=85.7,
        trichome_trend=TrichomeTrend(0, None, None, None, None, None, "none", None, None),
        slot_window=HarvestSlotWindow(
            preference=HARVEST_SLOT_END_OF_DARK,
            is_available=True,
            is_open_now=True,
            window_start_utc=None,
            window_end_utc=None,
            minutes_until_open=0.0,
            minutes_until_close=None,
        ),
        drying_readiness=DryingReadinessAssessment("no_lung_room", None, None),
        harvest_ready_marked=True,
        slot_trigger_eligible=True,
    )
    with patch.object(
        harvest_mod,
        "evaluate_coordinator_harvest_readiness",
        return_value=synthetic_ev,
    ):
        assert is_harvest_slot_open_one_shot(
            _as_coord(coord), now_utc=slot_open_utc, local_dt=slot_open_utc
        ) == (False, synthetic_ev)


def test_evaluate_phase_plan_status_propagation_inclusion_parity() -> None:
    """Seed runs omit propagation from phase_plan_days; active/historical/planned runs include it."""
    from custom_components.kraut_control.persistence import PhaseRecord

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) Standard seed run in early_veg omits propagation (7 phases).
    seed_coord = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.EARLY_VEG,
            counters=PersistentCounters(phase_started_at=now - timedelta(days=3)),
        ),
    )
    seed_status = evaluate_phase_plan_status(_as_coord(seed_coord))
    assert "propagation" not in seed_status.phase_plan_days
    assert len(seed_status.phase_plan_days) == 7

    # 2) Active propagation includes propagation (8 phases).
    prop_active = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.PROPAGATION,
            counters=PersistentCounters(phase_started_at=now - timedelta(days=2)),
        ),
    )
    assert "propagation" in evaluate_phase_plan_status(_as_coord(prop_active)).phase_plan_days

    # 3) Recorded propagation in phase history or actual days includes propagation.
    prop_history = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.EARLY_VEG,
            current_run_phase_history=[
                PhaseRecord(
                    phase=GrowthPhase.PROPAGATION.value,
                    started_at=now - timedelta(days=12),
                    ended_at=now - timedelta(days=2),
                    duration_days=10,
                )
            ],
            counters=PersistentCounters(phase_started_at=now - timedelta(days=2)),
        ),
    )
    assert "propagation" in evaluate_phase_plan_status(_as_coord(prop_history)).phase_plan_days

    prop_actual = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.EARLY_VEG,
            current_run_phase_actual_days={GrowthPhase.PROPAGATION.value: 9},
            counters=PersistentCounters(phase_started_at=now - timedelta(days=2)),
        ),
    )
    assert "propagation" in evaluate_phase_plan_status(_as_coord(prop_actual)).phase_plan_days

    # 4) Explicit custom propagation plan includes propagation.
    prop_custom = _StubCoordinator(
        entry_data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        stored_state=StoredGrowboxState(
            active_phase=GrowthPhase.SEEDLING,
            current_run_phase_plan={GrowthPhase.PROPAGATION.value: 14},
            counters=PersistentCounters(phase_started_at=now - timedelta(days=2)),
        ),
    )
    custom_status = evaluate_phase_plan_status(_as_coord(prop_custom))
    assert custom_status.phase_plan_days["propagation"] == 14
