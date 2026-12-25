"""Tests for canopy circulation breeze variation, proportional stratification boost, and switch gating."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.adapters import (
    FanActuatorAdapter,
    SwitchActuatorAdapter,
)
from custom_components.kraut_control.const import (
    DOMAIN,
    OPT_CIRCULATION_BREEZE_VARIATION,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    GeneticsType,
    GrowthPhase,
    PriorityTier,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.frontend import build_dashboard_config
from custom_components.kraut_control.frontend.widgets.actuators import (
    build_actuator_overview_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import make_growbox_entry, make_tick


def _veg_snapshot(
    *,
    now: datetime,
    local_time: time = time(12, 0),
    phase: GrowthPhase = GrowthPhase.EARLY_VEG,
    temp_c: float = 25.0,
    rh_pct: float = 62.0,
    strat_temp_delta_c: float | None = None,
    strat_rh_delta_pct: float | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] = (
        ActuatorStateSnapshot("fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 30.0),
    ),
    config: ControllerConfig | None = None,
) -> TickSnapshot:
    targets = resolve_effective_targets(
        phase,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=True,
    )
    return make_tick(
        now,
        local_time=local_time,
        targets=targets,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX,
            temperature_c=temp_c,
            relative_humidity_pct=rh_pct,
            stratification_temp_delta_c=strat_temp_delta_c,
            stratification_rh_delta_pct=strat_rh_delta_pct,
        ),
        actuators=actuators,
        config=config or ControllerConfig(),
    )


def test_breeze_variation_deterministic_sinusoid_quantization_and_bounds() -> None:
    """Opt-in P3 breeze variation follows a deterministic 6-min 5%-step wave within bounds."""
    base_time = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)

    # Default OFF stays steady on baseline across the full cycle.
    off_levels = {
        next(
            c
            for c in evaluate_tick(
                _veg_snapshot(
                    now=base_time + timedelta(seconds=offset),
                    config=ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=75.0),
                )
            ).commands
            if c.role is ActuatorRole.CIRCULATION_FAN
        ).level_pct
        for offset in range(0, 360, 30)
    }
    assert off_levels == {30.0}

    # Opt-in ON modulates deterministically over the 360 s period in 5% increments.
    cfg_on = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        circulation_breeze_variation=True,
    )
    wave: list[float] = []
    reasons: set[str] = set()
    for offset in range(0, 360, 30):
        res = evaluate_tick(_veg_snapshot(now=base_time + timedelta(seconds=offset), config=cfg_on))
        cmd = next(c for c in res.commands if c.role is ActuatorRole.CIRCULATION_FAN)
        assert cmd.priority is PriorityTier.P3_AGRONOMIC_TARGET
        assert cmd.level_pct is not None
        assert 30.0 <= cmd.level_pct <= 45.0
        assert cmd.level_pct % 5.0 == pytest.approx(0.0)
        wave.append(cmd.level_pct)
        reasons.add(cmd.reason_key)

    assert reasons == {"canopy_breeze_variation"}
    assert min(wave) == pytest.approx(30.0)
    assert max(wave) == pytest.approx(45.0)
    # Both halves of the period modulate smoothly (second half is not flat-rectified at min_pct).
    first_half = wave[:6]
    second_half = wave[6:]
    assert len(set(first_half)) > 1
    assert len(set(second_half)) > 1
    assert max(second_half) > 30.0
    # Identical 360 s later (deterministic, zero randomness).
    res_next = evaluate_tick(_veg_snapshot(now=base_time + timedelta(seconds=450), config=cfg_on))
    res_peak = evaluate_tick(_veg_snapshot(now=base_time + timedelta(seconds=90), config=cfg_on))
    cmd_next = next(c for c in res_next.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    cmd_peak = next(c for c in res_peak.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_next.level_pct == pytest.approx(cmd_peak.level_pct)
    assert cmd_peak.level_pct == pytest.approx(45.0)

    # Zero headroom (min == max) or baseline 0% disables variation cleanly.
    res_flat = evaluate_tick(
        _veg_snapshot(
            now=base_time + timedelta(seconds=90),
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=30.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_flat = next(c for c in res_flat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_flat.reason_key == "canopy_baseline_breeze"
    assert cmd_flat.level_pct == pytest.approx(30.0)

    res_zero = evaluate_tick(
        _veg_snapshot(
            now=base_time + timedelta(seconds=90),
            config=ControllerConfig(
                min_circulation_pct=0.0,
                max_circulation_pct=75.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_zero = next(c for c in res_zero.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_zero.reason_key == "canopy_baseline_breeze"
    assert cmd_zero.turn_on is False
    assert cmd_zero.level_pct == pytest.approx(0.0)


def test_breeze_variation_protects_binary_fans_and_respects_all_safety_invariants() -> None:
    """Binary switch fans never duty-cycle; quiet hours, 20% flower floor, Drying & P1 win."""
    peak_time = datetime(2026, 6, 15, 12, 1, 30, tzinfo=UTC)  # sin = +1

    # 1) Mixed tent: variable fan modulates, binary switch fan stays steady on baseline.
    res_mixed = evaluate_tick(
        _veg_snapshot(
            now=peak_time,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.circ_ec", ActuatorRole.CIRCULATION_FAN, True, 30.0, is_binary=False
                ),
                ActuatorStateSnapshot(
                    "switch.circ_clip", ActuatorRole.CIRCULATION_FAN, True, 100.0, is_binary=True
                ),
            ),
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    by_id = {c.actuator_id: c for c in res_mixed.commands}
    assert by_id["fan.circ_ec"].reason_key == "canopy_breeze_variation"
    assert by_id["fan.circ_ec"].level_pct == pytest.approx(45.0)
    assert by_id["switch.circ_clip"].reason_key == "canopy_baseline_breeze"
    assert by_id["switch.circ_clip"].level_pct == pytest.approx(30.0)
    assert by_id["switch.circ_clip"].turn_on is True

    # 2) Quiet-hours cap strictly bounds breeze peak at quiet_max_circulation_pct.
    res_quiet = evaluate_tick(
        _veg_snapshot(
            now=peak_time,
            local_time=time(23, 0),
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=35.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_quiet = next(c for c in res_quiet.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_quiet.reason_key == "canopy_breeze_variation"
    assert cmd_quiet.level_pct == pytest.approx(35.0)

    # 3) Flowering humid 20% anti-stagnation floor never drops below 20% even in wave trough.
    trough_time = datetime(2026, 6, 15, 12, 4, 30, tzinfo=UTC)  # sin = -1
    res_flower = evaluate_tick(
        _veg_snapshot(
            now=trough_time,
            phase=GrowthPhase.LATE_FLOWER,
            temp_c=23.0,
            rh_pct=48.5,  # >= target_rh.high (48%), below +3% boost and below 52% mold
            config=ControllerConfig(
                min_circulation_pct=10.0,
                max_circulation_pct=75.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_flower = next(c for c in res_flower.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_flower.level_pct == pytest.approx(20.0)

    # 4) Drying anti-case-hardening lock suppresses breeze variation completely.
    res_dry = evaluate_tick(
        _veg_snapshot(
            now=peak_time,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=58.0,
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                drying_circulation_pct=25.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_dry = next(c for c in res_dry.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_dry.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_dry.level_pct == pytest.approx(25.0)

    # 5) P1 mold risk and P3 RH spike suppress breeze variation immediately.
    res_mold = evaluate_tick(
        _veg_snapshot(
            now=peak_time,
            phase=GrowthPhase.LATE_FLOWER,
            temp_c=22.0,
            rh_pct=60.0,  # > 52% hard max -> P1 mold
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_mold = next(c for c in res_mold.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_mold.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert cmd_mold.reason_key == "humidity_spike_canopy_boost"
    assert cmd_mold.level_pct == pytest.approx(75.0)

    res_rh_spike = evaluate_tick(
        _veg_snapshot(
            now=peak_time,
            phase=GrowthPhase.EARLY_VEG,
            temp_c=25.0,
            rh_pct=69.0,  # > target_rh.high (65%) + 3%
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                circulation_breeze_variation=True,
            ),
        )
    )
    cmd_rh = next(c for c in res_rh_spike.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_rh.reason_key == "humidity_spike_canopy_boost"
    assert cmd_rh.level_pct == pytest.approx(75.0)


def test_proportional_stratification_boost_scaling_and_limit_reporting() -> None:
    """Stratification boost scales +15..+30 pp in 5% steps and surfaces LimitInfo when capped."""
    now = datetime(2026, 6, 15, 12, 1, 30, tzinfo=UTC)
    cfg = ControllerConfig(
        min_circulation_pct=30.0,
        max_circulation_pct=75.0,
        circulation_breeze_variation=True,  # must yield to stratification boost
    )

    # Mild ΔT = 3.2 °C -> +15 pp (30 -> 45%)
    res_mild = evaluate_tick(_veg_snapshot(now=now, strat_temp_delta_c=3.2, config=cfg))
    cmd_mild = next(c for c in res_mild.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_mild.reason_key == "stratification_mixing_boost"
    assert cmd_mild.level_pct == pytest.approx(45.0)
    assert cmd_mild.limit is None

    # Moderate ΔT = 4.6 °C -> +25 pp (30 -> 55%)
    res_mod = evaluate_tick(_veg_snapshot(now=now, strat_temp_delta_c=4.6, config=cfg))
    cmd_mod = next(c for c in res_mod.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_mod.reason_key == "stratification_mixing_boost"
    assert cmd_mod.level_pct == pytest.approx(55.0)

    # Severe ΔRH = 22.0% -> +30 pp max step (30 -> 60%)
    res_sev = evaluate_tick(_veg_snapshot(now=now, strat_rh_delta_pct=22.0, config=cfg))
    cmd_sev = next(c for c in res_sev.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_sev.reason_key == "stratification_mixing_boost"
    assert cmd_sev.level_pct == pytest.approx(60.0)
    assert cmd_sev.limit is None

    # Quiet hours caps severe stratification (wants 60%, capped at 35% -> LimitInfo quiet_hours)
    res_q = evaluate_tick(
        _veg_snapshot(
            now=now,
            local_time=time(23, 0),
            strat_rh_delta_pct=22.0,
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=35.0,
            ),
        )
    )
    cmd_q = next(c for c in res_q.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_q.reason_key == "stratification_mixing_boost"
    assert cmd_q.level_pct == pytest.approx(35.0)
    assert cmd_q.limit is not None
    assert cmd_q.limit.kind == "quiet_hours"
    assert cmd_q.limit.unconstrained_pct == pytest.approx(60.0)
    assert cmd_q.limit.applied_pct == pytest.approx(35.0)

    # Drying lock supersedes stratification boost and reports drying_cap LimitInfo.
    res_dry_strat = evaluate_tick(
        _veg_snapshot(
            now=now,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=58.0,
            strat_temp_delta_c=4.0,
            config=ControllerConfig(
                min_circulation_pct=30.0,
                max_circulation_pct=75.0,
                drying_circulation_pct=25.0,
            ),
        )
    )
    cmd_ds = next(c for c in res_dry_strat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_ds.reason_key == "drying_gentle_anti_case_hardening"
    assert cmd_ds.level_pct == pytest.approx(25.0)
    assert cmd_ds.limit is not None
    assert cmd_ds.limit.kind == "drying_cap"


def test_autoflower_anti_stagnation_floor_and_non_finite_air_guards() -> None:
    """Autoflower flowering keeps 20% humid floor; non-finite/negative air bounds stay safe."""
    import math

    from custom_components.kraut_control.engine.exhaust_and_air import (
        _compute_breeze_variation_pct,
    )

    now = datetime(2026, 6, 15, 12, 1, 30, tzinfo=UTC)

    # 1) Autoflower in LATE_FLOWER (dark_period_light_leak_guard=False) still enforces 20%
    #    anti-stagnation floor when canopy RH reaches target_rh.high (48%).
    auto_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.AUTOFLOWER,
        carbon_filter_installed=True,
    )
    assert auto_flower.dark_period_light_leak_guard is False
    res_auto = evaluate_tick(
        make_tick(
            now,
            targets=auto_flower,
            temp_c=23.0,
            rh_pct=48.5,
            actuators=(
                ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 10.0),
            ),
            config=ControllerConfig(min_circulation_pct=10.0, max_circulation_pct=75.0),
        )
    )
    cmd_auto = next(c for c in res_auto.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_auto.level_pct == pytest.approx(20.0)

    # 2) Negative drying_circulation_pct and NaN circulation bounds clamp safely (>= 0, finite).
    res_neg_dry = evaluate_tick(
        _veg_snapshot(
            now=now,
            phase=GrowthPhase.DRYING,
            temp_c=19.0,
            rh_pct=58.0,
            config=ControllerConfig(drying_circulation_pct=-15.0),
        )
    )
    cmd_neg_dry = next(c for c in res_neg_dry.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_neg_dry.level_pct == pytest.approx(0.0)
    assert cmd_neg_dry.turn_on is False

    res_nan_cfg = evaluate_tick(
        _veg_snapshot(
            now=now,
            config=ControllerConfig(
                min_circulation_pct=math.nan,
                max_circulation_pct=math.nan,
                quiet_max_circulation_pct=math.nan,
            ),
        )
    )
    cmd_nan_cfg = next(c for c in res_nan_cfg.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert cmd_nan_cfg.level_pct == pytest.approx(30.0)

    # 3) Corrupt +inf on one stratification axis does not inflate a mild boost on the other axis.
    res_inf_strat = evaluate_tick(
        _veg_snapshot(
            now=now,
            strat_temp_delta_c=math.inf,
            strat_rh_delta_pct=11.0,
            config=ControllerConfig(min_circulation_pct=30.0, max_circulation_pct=75.0),
        )
    )
    cmd_inf_strat = next(
        c for c in res_inf_strat.commands if c.role is ActuatorRole.CIRCULATION_FAN
    )
    assert cmd_inf_strat.reason_key == "stratification_mixing_boost"
    assert cmd_inf_strat.level_pct == pytest.approx(45.0)

    # 4) Breeze helper handles naive datetime, pre-1970 wrap, inverted min>max, and NaN bounds.
    naive_peak = datetime(2026, 6, 15, 12, 1, 30)
    assert _compute_breeze_variation_pct(
        now_utc=naive_peak, base_pct=30.0, min_pct=30.0, max_pct=75.0
    ) == pytest.approx(45.0)
    pre_epoch = _compute_breeze_variation_pct(
        now_utc=datetime(1969, 12, 31, 23, 55, 30, tzinfo=UTC),
        base_pct=30.0,
        min_pct=30.0,
        max_pct=75.0,
    )
    assert 30.0 <= pre_epoch <= 45.0
    assert _compute_breeze_variation_pct(
        now_utc=now, base_pct=math.nan, min_pct=50.0, max_pct=30.0
    ) == pytest.approx(50.0)


async def test_breeze_variation_switch_gating_persistence_adapter_flag_and_dashboard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify switch capability gating, option persistence, adapter is_binary, dashboard & widgets."""
    # Freeze to daytime local time (US/Pacific 11:01:30) at sine wave peak (t % 360 == 90 s).
    freezer.move_to("2026-06-15T18:01:30+00:00")

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("switch", ("turn_on", "turn_off")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    hass.states.async_set("sensor.circ_t", "24.8")
    hass.states.async_set("sensor.circ_h", "60.0")
    hass.states.async_set(
        "fan.circ_var",
        STATE_ON,
        {"percentage": 30, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("switch.circ_bin", STATE_ON)

    # 1) Adapter read_snapshot sets is_binary honestly.
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    var_adapter = FanActuatorAdapter(
        hass,
        actuator_id="fan.circ_var",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="fan.circ_var",
    )
    bin_adapter = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.circ_bin",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="switch.circ_bin",
    )
    assert var_adapter.read_snapshot(now_utc=now).is_binary is False
    assert bin_adapter.read_snapshot(now_utc=now).is_binary is True

    # 2) Entry with variable circulation fan creates the switch, defaults OFF, persists ON,
    #    appears in Airflow dashboard section, and renders localized reason in Actuators payload.
    entry_var = make_growbox_entry(
        entry_id="01KRAUTCIRCVAR0000000000",
        name="Variable Circ Tent",
        temp_sensors=("sensor.circ_t",),
        humidity_sensors=("sensor.circ_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        carbon_filter_installed=False,
        circulation_fans=("fan.circ_var",),
        operating_mode="autopilot",
        options={},
    )
    entry_var.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_var.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    breeze_uid = entity_unique_id(entry_var.entry_id, "circulation_breeze_variation")
    breeze_eid = ent_reg.async_get_entity_id("switch", DOMAIN, breeze_uid)
    assert breeze_eid is not None
    state_off = hass.states.get(breeze_eid)
    assert state_off is not None
    assert state_off.state == STATE_OFF
    assert (
        entry_var.runtime_data.coordinator.build_controller_config().circulation_breeze_variation
        is False
    )

    # Turn switch ON -> persists in entry.options and feeds ControllerConfig.
    await hass.services.async_call("switch", "turn_on", {"entity_id": breeze_eid}, blocking=True)
    await hass.async_block_till_done()
    assert entry_var.options.get(OPT_CIRCULATION_BREEZE_VARIATION) is True
    assert (
        entry_var.runtime_data.coordinator.build_controller_config().circulation_breeze_variation
        is True
    )

    # Main dashboard stays uncluttered (breeze variation lives in Settings Hub & opt-in `section: airflow`).
    from custom_components.kraut_control.frontend import (
        build_section_config,
        build_settings_catalog_response,
    )

    dash = build_dashboard_config(hass, language="en")
    assert breeze_eid not in str(dash)
    airflow_sec = build_section_config(
        hass, section="airflow", growbox="Variable Circ Tent", language="en"
    )
    assert breeze_eid in str(airflow_sec)
    settings_hub = build_settings_catalog_response(
        hass, growbox="Variable Circ Tent", language="en"
    )
    assert breeze_eid in str(settings_hub)

    # Actuators overview surfaces localized breeze reason in EN and DE.
    payload_en = build_actuator_overview_response(hass, growbox="Variable Circ Tent", language="en")
    payload_de = build_actuator_overview_response(hass, growbox="Variable Circ Tent", language="de")
    dev_en = next(d for d in payload_en["devices"] if d["actuator_id"] == "fan.circ_var")
    dev_de = next(d for d in payload_de["devices"] if d["actuator_id"] == "fan.circ_var")
    assert dev_en["reason_key"] == "canopy_breeze_variation"
    assert dev_en["reason_label"] == "canopy wind-effect variation"
    assert dev_de["reason_label"] == "Umluft-Windvariation"

    assert await hass.config_entries.async_unload(entry_var.entry_id)

    # 3) Entry with ONLY a binary switch circulation fan does NOT create the breeze switch.
    entry_bin = make_growbox_entry(
        entry_id="01KRAUTCIRCBIN0000000000",
        name="Binary Circ Tent",
        temp_sensors=("sensor.circ_t",),
        humidity_sensors=("sensor.circ_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        carbon_filter_installed=False,
        circulation_fans=("switch.circ_bin",),
        operating_mode="autopilot",
        options={},
    )
    entry_bin.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_bin.entry_id)
    await hass.async_block_till_done()

    bin_uid = entity_unique_id(entry_bin.entry_id, "circulation_breeze_variation")
    assert ent_reg.async_get_entity_id("switch", DOMAIN, bin_uid) is None
    assert await hass.config_entries.async_unload(entry_bin.entry_id)
