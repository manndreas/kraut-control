"""Unit tests for ``custom_components.kraut_control.coordinator.config``."""

from __future__ import annotations

import asyncio
import math
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_ROOM_NAME,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CIRCULATION_BREEZE_VARIATION,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
    OPT_AUTO_TENDING_ENABLED,
    OPT_CIRCULATION_BREEZE_VARIATION,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_INSPECTION_DIM_ENABLED,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_MODE,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_SUNRISE_RAMP_MINUTES,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import config as cfg_mod
from custom_components.kraut_control.coordinator.config import (
    async_update_lung_room_setting,
    build_controller_config,
    build_effective_targets,
    compute_clamped_lung_room_update,
    compute_clamped_option_update,
    parse_time_value,
    profile_from_recipe_subentry,
    sanitize_duration_minutes,
    update_entry_in_place,
    update_subentry_in_place,
)
from custom_components.kraut_control.engine import (
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
    RangeBand,
    VentilationRecoveryType,
    get_phase_profile,
)
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.settings_catalog import TUNING_BOUNDS

from ._helpers import make_growbox_entry


class _StubCoordinator:
    """Minimal reload-suppressible coordinator double for entry mutation tests."""

    def __init__(self, *, with_bump: bool = True) -> None:
        self.tokens = 0
        self.revisions = 0
        if with_bump:
            self.bump_state_revision: Any = self._bump
        else:
            self.bump_state_revision = None

    def _bump(self) -> None:
        self.revisions += 1

    def suppress_next_reload(self) -> None:
        self.tokens += 1

    def consume_reload_suppression(self) -> bool:
        if self.tokens > 0:
            self.tokens -= 1
            return True
        return False


def _make_recipe(data: dict[str, object], *, subentry_id: str = "rec_1") -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(data),
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_PHASE_RECIPE,
        title="Custom Recipe",
        unique_id=f"recipe_{subentry_id}",
    )


def _make_lung_sub(data: dict[str, object], *, subentry_id: str = "lung_1") -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(data),
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Lung Room",
        unique_id=f"lung_{subentry_id}",
    )


def test_module_exports_and_immutable_lookup_tables() -> None:
    """Public API is listed in __all__ and internal lookup tables are read-only proxies."""
    expected = {
        "async_update_lung_room_setting",
        "build_controller_config",
        "build_effective_targets",
        "compute_clamped_lung_room_update",
        "compute_clamped_option_update",
        "parse_time_value",
        "profile_from_recipe_subentry",
        "sanitize_duration_minutes",
        "update_entry_in_place",
        "update_subentry_in_place",
    }
    assert set(cfg_mod.__all__) == expected
    for name in expected:
        assert hasattr(cfg_mod, name)

    assert isinstance(cfg_mod._OPTION_PAIR_SPECS, MappingProxyType)
    assert isinstance(cfg_mod._LUNG_ROOM_PAIR_SPECS, MappingProxyType)
    assert isinstance(cfg_mod._EMPTY_MAPPING, MappingProxyType)
    with pytest.raises(TypeError):
        cast(dict[str, object], cfg_mod._OPTION_PAIR_SPECS)["x"] = object()
    with pytest.raises(TypeError):
        cast(dict[str, object], cfg_mod._LUNG_ROOM_PAIR_SPECS)["x"] = object()


async def test_update_entry_in_place_suppression_aliasing_and_error_rollback(
    hass: HomeAssistant,
) -> None:
    """In-place entry mutations isolate dicts, guard state, and roll back on no-op or unwind."""
    entry = make_growbox_entry(name="Config Entry Box", genetics_type="photoperiod")
    entry.add_to_hass(hass)

    # 1) Neither data nor options provided short-circuits without touching HA or coordinator.
    coord = _StubCoordinator()
    with patch.object(hass.config_entries, "async_update_entry") as update_mock:
        assert update_entry_in_place(hass, entry, coordinator=coord) is False
        update_mock.assert_not_called()
    assert coord.tokens == 0
    assert coord.revisions == 0

    # 2) coordinator=None mutates directly and isolates caller's mutable dict.
    mutable_opts: dict[str, object] = {OPT_MAX_EXHAUST_PCT: 80.0}
    assert update_entry_in_place(hass, entry, options=mutable_opts, coordinator=None) is True
    mutable_opts[OPT_MAX_EXHAUST_PCT] = 10.0
    assert entry.options[OPT_MAX_EXHAUST_PCT] == 80.0
    assert (
        update_entry_in_place(hass, entry, options=dict(entry.options), coordinator=None) is False
    )

    # 3) Non-LOADED entry with listeners does NOT arm suppression, yet bumps revision on change.
    entry.add_update_listener(MagicMock())
    assert entry.state is not ConfigEntryState.LOADED
    assert (
        update_entry_in_place(
            hass,
            entry,
            data={**entry.data, CONF_GENETICS_TYPE: "autoflower"},
            coordinator=coord,
        )
        is True
    )
    assert coord.tokens == 0
    assert coord.revisions == 1

    # No-op and exception while unarmed do not touch tokens or bump revision.
    assert update_entry_in_place(hass, entry, data=dict(entry.data), coordinator=coord) is False
    assert coord.tokens == 0
    assert coord.revisions == 1

    with (
        patch.object(hass.config_entries, "async_update_entry", side_effect=RuntimeError("boom")),
        pytest.raises(RuntimeError, match="boom"),
    ):
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, OPT_MAX_EXHAUST_PCT: 70.0},
            coordinator=coord,
        )
    assert coord.tokens == 0
    assert coord.revisions == 1

    # 4) LOADED entry WITHOUT listeners does not arm suppression.
    no_listener_entry = make_growbox_entry(name="No Listener Box")
    no_listener_entry.add_to_hass(hass)
    no_listener_entry.mock_state(hass, ConfigEntryState.LOADED)
    assert (
        update_entry_in_place(
            hass,
            no_listener_entry,
            options={OPT_MAX_EXHAUST_PCT: 65.0},
            coordinator=coord,
        )
        is True
    )
    assert coord.tokens == 0
    assert coord.revisions == 2

    # 5) LOADED entry WITH listeners arms on mutation and rolls back on no-op, Exception, and CancelledError.
    entry.mock_state(hass, ConfigEntryState.LOADED)
    assert (
        update_entry_in_place(hass, entry, options=dict(entry.options), coordinator=coord) is False
    )
    assert coord.tokens == 0
    assert coord.revisions == 2

    with (
        patch.object(hass.config_entries, "async_update_entry", side_effect=RuntimeError("fail")),
        pytest.raises(RuntimeError, match="fail"),
    ):
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, OPT_MAX_EXHAUST_PCT: 60.0},
            coordinator=coord,
        )
    assert coord.tokens == 0

    with (
        patch.object(hass.config_entries, "async_update_entry", side_effect=asyncio.CancelledError),
        pytest.raises(asyncio.CancelledError),
    ):
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, OPT_MAX_EXHAUST_PCT: 55.0},
            coordinator=coord,
        )
    assert coord.tokens == 0

    # Real change arms suppression token and bumps revision; coordinator without bump still succeeds.
    assert (
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, OPT_MAX_EXHAUST_PCT: 55.0},
            coordinator=coord,
        )
        is True
    )
    assert coord.tokens == 1
    assert coord.revisions == 3

    no_bump_coord = _StubCoordinator(with_bump=False)
    assert (
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, OPT_MAX_EXHAUST_PCT: 50.0},
            coordinator=no_bump_coord,
        )
        is True
    )
    assert no_bump_coord.tokens == 1
    assert no_bump_coord.revisions == 0


async def test_update_subentry_in_place_suppression_and_copy_isolation(
    hass: HomeAssistant,
) -> None:
    """Subentry updates isolate caller dicts, arm suppression on loaded entries, and roll back cleanly."""
    entry = make_growbox_entry(
        name="Subentry Box",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "sub_lr_1",
                "data": {CONF_ROOM_NAME: "Basement", CONF_MAX_ROOM_RH_PCT: 60.0},
            }
        ],
    )
    entry.add_to_hass(hass)
    entry.add_update_listener(MagicMock())
    entry.mock_state(hass, ConfigEntryState.LOADED)
    sub = next(iter(entry.subentries.values()))
    coord = _StubCoordinator()

    mutable_data: dict[str, object] = {**sub.data, CONF_MAX_ROOM_RH_PCT: 58.0}
    assert update_subentry_in_place(hass, entry, sub, data=mutable_data, coordinator=coord) is True
    mutable_data[CONF_MAX_ROOM_RH_PCT] = 99.0
    assert sub.data[CONF_MAX_ROOM_RH_PCT] == 58.0
    assert coord.tokens == 1
    assert coord.revisions == 1

    # No-op rolls back suppression token cleanly.
    assert (
        update_subentry_in_place(hass, entry, sub, data=dict(sub.data), coordinator=coord) is False
    )
    assert coord.tokens == 1
    assert coord.revisions == 1


@pytest.mark.parametrize(
    ("raw", "kwargs", "expected"),
    [
        (30, {}, 30.0),
        (0.0, {}, 1.0),
        (-15.0, {}, 1.0),
        (999_999.0, {}, 525_600.0),
        (float("nan"), {}, 1.0),
        (float("inf"), {}, 1.0),
        (float("-inf"), {}, 1.0),
        (True, {}, 1.0),
        (False, {}, 1.0),
        (None, {}, 1.0),
        ("30", {}, 1.0),
        (10**400, {}, 1.0),
        ([], {}, 1.0),
        (-0.0, {"minimum": 0.0}, 0.0),
        (15.0, {"minimum": 60.0, "maximum": 10.0}, 15.0),
        (5.0, {"minimum": 60.0, "maximum": 10.0}, 10.0),
        (80.0, {"minimum": 60.0, "maximum": 10.0}, 60.0),
        (5.0, {"minimum": float("nan"), "maximum": float("inf")}, 5.0),
        (-5.0, {"minimum": -10.0, "maximum": 10.0}, 0.0),
        (1e300, {"maximum": 1e300}, 1_000_000_000.0),
    ],
)
def test_sanitize_duration_minutes_edge_cases(
    raw: object,
    kwargs: dict[str, float],
    expected: float,
) -> None:
    """Duration sanitization clamps bounds, rejects non-finite/bool/overflow, and drops -0.0."""
    result = sanitize_duration_minutes(raw, **kwargs)
    assert result == expected
    assert math.isfinite(result)
    if result == 0.0:
        assert math.copysign(1.0, result) == 1.0
    # Must always be safe to add to a current UTC timestamp without OverflowError.
    anchor = datetime(2026, 7, 1, tzinfo=UTC)
    assert anchor + timedelta(minutes=result) >= anchor


@pytest.mark.parametrize(
    ("raw", "default_str", "expected"),
    [
        ("00:00", "06:00:00", time(0, 0)),
        ("06:30", "06:00:00", time(6, 30)),
        ("23:59:59", "06:00:00", time(23, 59, 59)),
        (" 08:45\t", "06:00:00", time(8, 45)),
        (time(5, 15, 20), "06:00:00", time(5, 15, 20)),
        (time(5, 30, tzinfo=UTC, fold=1), "06:00:00", time(5, 30)),
        # Malformed / non-ASCII / out-of-range inputs fall back to default_str.
        ("\u0660\u0666:\u0660\u0660", "22:15:00", time(22, 15)),
        ("\uff12\uff12:\uff10\uff10", "22:15:00", time(22, 15)),
        ("24:00", "22:15:00", time(22, 15)),
        ("25:00:00", "22:15:00", time(22, 15)),
        ("12:60", "22:15:00", time(22, 15)),
        ("12:00:60", "22:15:00", time(22, 15)),
        ("-1:00", "22:15:00", time(22, 15)),
        ("+06:00", "22:15:00", time(22, 15)),
        ("0_6:0_0", "22:15:00", time(22, 15)),
        ("06:00:00:01", "22:15:00", time(22, 15)),
        ("06:00:00.5", "22:15:00", time(22, 15)),
        ("06:00:00Z", "22:15:00", time(22, 15)),
        ("06:00\n", "22:15:00", time(22, 15)),
        ("\n06:00", "22:15:00", time(22, 15)),
        ("6:00", "22:15:00", time(22, 15)),
        ("06:5", "22:15:00", time(22, 15)),
        ("", "22:15:00", time(22, 15)),
        ("   ", "22:15:00", time(22, 15)),
        (None, "22:15:00", time(22, 15)),
        (True, "22:15:00", time(22, 15)),
        (123, "22:15:00", time(22, 15)),
        (datetime(2026, 7, 1, 9, 0, tzinfo=UTC), "22:15:00", time(22, 15)),
        # Invalid default_str falls back to 06:00:00.
        ("bad", "also-bad", time(6, 0)),
        ("bad", "\u0660\u0666:\u0660\u0660", time(6, 0)),
    ],
)
def test_parse_time_value_strict_validation(
    raw: object,
    default_str: str,
    expected: time,
) -> None:
    """Time parser accepts naive/aware time and strict ASCII HH:MM[:SS], rejecting malformed inputs."""
    parsed = parse_time_value(raw, default_str=default_str)
    assert parsed == expected
    assert parsed.tzinfo is None
    assert parsed.fold == 0


def test_profile_from_recipe_subentry_clamping_ordering_and_fallbacks() -> None:
    """Recipe parsing orders inverted bands, clamps extreme/overflow inputs, and keeps phase invariants."""
    # 1) Valid explicit recipe with inverted bands gets reordered cleanly.
    inverted = _make_recipe(
        {
            CONF_BASE_PHASE: GrowthPhase.LATE_FLOWER.value,
            CONF_PHOTOPERIOD_HOURS_ON: 11.5,
            CONF_DAY_TEMP_LOW_C: 26.0,
            CONF_DAY_TEMP_HIGH_C: 22.0,
            CONF_NIGHT_TEMP_LOW_C: 21.0,
            CONF_NIGHT_TEMP_HIGH_C: 18.0,
            CONF_TARGET_RH_LOW_PCT: 55.0,
            CONF_TARGET_RH_HIGH_PCT: 48.0,
            CONF_TARGET_VPD_LOW_KPA: 1.6,
            CONF_TARGET_VPD_HIGH_KPA: 1.2,
            CONF_TARGET_LIGHT_INTENSITY_PCT: 85.0,
        }
    )
    prof = profile_from_recipe_subentry(inverted)
    assert prof.phase is GrowthPhase.LATE_FLOWER
    assert prof.photoperiod_hours_on == 11.5
    assert prof.day_temp_c == RangeBand(22.0, 26.0)
    assert prof.night_temp_c == RangeBand(18.0, 21.0)
    assert prof.target_rh_pct == RangeBand(48.0, 55.0)
    assert prof.hard_max_rh_pct == 59.0
    assert prof.target_leaf_vpd_kpa == RangeBand(1.2, 1.6)
    assert prof.default_light_intensity_pct == 85.0
    assert prof.dark_period_light_leak_guard is True

    # 2) Extreme / overflow / negative-zero values clamp into physical bounds with finite midpoints.
    extreme = _make_recipe(
        {
            CONF_BASE_PHASE: "unknown_phase",
            CONF_PHOTOPERIOD_HOURS_ON: -0.0,
            CONF_DAY_TEMP_LOW_C: -500.0,
            CONF_DAY_TEMP_HIGH_C: 1e308,
            CONF_NIGHT_TEMP_LOW_C: 1e308,
            CONF_NIGHT_TEMP_HIGH_C: 1e308,
            CONF_TARGET_RH_LOW_PCT: -20.0,
            CONF_TARGET_RH_HIGH_PCT: 150.0,
            CONF_TARGET_VPD_LOW_KPA: -5.0,
            CONF_TARGET_VPD_HIGH_KPA: 50.0,
            CONF_TARGET_LIGHT_INTENSITY_PCT: 250.0,
        }
    )
    prof_ext = profile_from_recipe_subentry(extreme)
    assert prof_ext.phase is GrowthPhase.EARLY_FLOWER
    assert prof_ext.photoperiod_hours_on == 0.0
    assert math.copysign(1.0, prof_ext.photoperiod_hours_on) == 1.0
    assert prof_ext.day_temp_c == RangeBand(MIN_VALID_TEMP_C, MAX_VALID_TEMP_C)
    assert prof_ext.night_temp_c == RangeBand(MAX_VALID_TEMP_C, MAX_VALID_TEMP_C)
    assert math.isfinite(prof_ext.night_temp_c.midpoint)
    assert prof_ext.target_rh_pct == RangeBand(MIN_VALID_RH_PCT, MAX_VALID_RH_PCT)
    assert prof_ext.hard_max_rh_pct == MAX_VALID_RH_PCT
    assert prof_ext.target_leaf_vpd_kpa == RangeBand(0.1, 3.0)
    assert prof_ext.default_light_intensity_pct == 100.0

    # 3) Seedling base with omitted VPD inherits Seedling's own VPD band (not flower VPD).
    seedling = _make_recipe({CONF_BASE_PHASE: GrowthPhase.SEEDLING.value})
    prof_seed = profile_from_recipe_subentry(seedling)
    assert (
        prof_seed.target_leaf_vpd_kpa == get_phase_profile(GrowthPhase.SEEDLING).target_leaf_vpd_kpa
    )

    # 4) Curing base (whose built-in VPD is None) falls back to explicit 1.0..1.4 kPa band and keeps lock_light_off.
    curing = _make_recipe({CONF_BASE_PHASE: GrowthPhase.CURING.value})
    prof_cure = profile_from_recipe_subentry(curing)
    assert prof_cure.target_leaf_vpd_kpa == RangeBand(1.0, 1.4)
    assert prof_cure.lock_light_off is True


def test_build_controller_config_defaults_full_values_and_malformed_sanitization() -> None:
    """ControllerConfig assembly handles defaults, populated lung room, inverted bounds, and strict types."""
    # 1) Minimal entry with no lung room uses canonical defaults.
    empty_entry = make_growbox_entry(name="Defaults Box")
    cfg_default = build_controller_config(empty_entry, None, room_has_heater=False)
    assert cfg_default.lights_on_time == time(6, 0)
    assert cfg_default.sunrise_ramp_minutes == DEFAULT_SUNRISE_RAMP_MINUTES
    assert cfg_default.sunset_ramp_minutes == DEFAULT_SUNRISE_RAMP_MINUTES
    assert cfg_default.min_dim_percent == DEFAULT_MIN_DIM_PERCENT
    assert cfg_default.heat_limited_light_max_cut_pct == DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT
    assert cfg_default.max_light_intensity_pct == DEFAULT_MAX_LIGHT_INTENSITY_PCT
    assert cfg_default.light_intensity_mode is LightIntensityMode.MANUAL_PERCENT
    assert cfg_default.nominal_ppfd_umol is None
    assert cfg_default.min_exhaust_pct == DEFAULT_MIN_ODOR_EXHAUST_PCT
    assert cfg_default.max_exhaust_pct == DEFAULT_MAX_EXHAUST_PCT
    assert cfg_default.carbon_filter_installed is DEFAULT_CARBON_FILTER_INSTALLED
    assert cfg_default.min_circulation_pct == DEFAULT_MIN_CIRCULATION_PCT
    assert cfg_default.max_circulation_pct == DEFAULT_MAX_CIRCULATION_PCT
    assert cfg_default.circulation_breeze_variation is DEFAULT_CIRCULATION_BREEZE_VARIATION
    assert cfg_default.quiet_hours_enabled is False
    assert cfg_default.quiet_hours_start == time(22, 0)
    assert cfg_default.quiet_hours_end == time(7, 0)
    assert cfg_default.quiet_max_fan_pct == DEFAULT_QUIET_MAX_FAN_PCT
    assert cfg_default.quiet_max_circulation_pct == DEFAULT_QUIET_MAX_CIRCULATION_PCT
    assert cfg_default.lung_room_max_rh_pct == DEFAULT_LUNG_ROOM_MAX_RH_PCT
    assert cfg_default.lung_room_min_temp_c == DEFAULT_LUNG_ROOM_MIN_TEMP_C
    assert cfg_default.lung_room_max_temp_c == DEFAULT_LUNG_ROOM_MAX_TEMP_C
    assert cfg_default.min_room_ventilation_pct == DEFAULT_MIN_ROOM_VENTILATION_PCT
    assert cfg_default.max_room_ventilation_pct == DEFAULT_MAX_ROOM_VENTILATION_PCT
    assert cfg_default.lung_room_ventilation_recovery_type is VentilationRecoveryType.NONE
    assert cfg_default.lung_room_ventilation_summer_bypass is DEFAULT_VENTILATION_SUMMER_BYPASS
    assert cfg_default.lung_room_has_heater is False
    assert cfg_default.lung_room_quiet_hours_enabled is False
    assert cfg_default.lung_room_quiet_hours_start == time(22, 0)
    assert cfg_default.lung_room_quiet_hours_end == time(7, 0)
    assert (
        cfg_default.lung_room_quiet_max_ventilation_pct
        == DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT
    )
    assert cfg_default.lung_room_quiet_pause_appliances is False
    assert cfg_default.window_open_delay_seconds == DEFAULT_WINDOW_OPEN_DELAY_SECONDS
    assert cfg_default.auto_tending_enabled is False
    assert cfg_default.tent_door_open_delay_seconds == DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS
    assert cfg_default.inspection_dim_enabled is True

    # 2) Fully populated options + lung room subentry.
    full_entry = make_growbox_entry(
        name="Full Box",
        lights_on_time="07:30:15",
        carbon_filter_installed=False,
        options={
            CONF_NOMINAL_PPFD_UMOL: 850.0,
            OPT_SUNRISE_RAMP_MINUTES: 30.0,
            CONF_MIN_DIM_PERCENT: 15.0,
            CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: 12.0,
            OPT_MAX_LIGHT_INTENSITY_PCT: 90.0,
            OPT_LIGHT_INTENSITY_MODE: LightIntensityMode.PPFD_TARGET.value,
            OPT_MIN_EXHAUST_PCT: 20.0,
            OPT_MAX_EXHAUST_PCT: 85.0,
            OPT_MIN_CIRCULATION_PCT: 25.0,
            OPT_MAX_CIRCULATION_PCT: 70.0,
            OPT_CIRCULATION_BREEZE_VARIATION: True,
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "23:15",
            CONF_QUIET_HOURS_END: "06:45",
            CONF_QUIET_MAX_FAN_PCT: 35.0,
            CONF_QUIET_MAX_CIRCULATION_PCT: 30.0,
            OPT_AUTO_TENDING_ENABLED: True,
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 20,
            OPT_INSPECTION_DIM_ENABLED: False,
        },
    )
    lung_sub = _make_lung_sub(
        {
            CONF_MAX_ROOM_RH_PCT: 58.0,
            CONF_MIN_ROOM_TEMP_C: 17.5,
            CONF_MAX_ROOM_TEMP_C: 24.5,
            CONF_MIN_ROOM_VENTILATION_PCT: 15.0,
            CONF_MAX_ROOM_VENTILATION_PCT: 80.0,
            CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.ENTHALPY.value,
            CONF_VENTILATION_SUMMER_BYPASS: True,
            CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
            CONF_LUNG_ROOM_QUIET_HOURS_START: "22:30:00",
            CONF_LUNG_ROOM_QUIET_HOURS_END: "07:15:00",
            CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 20.0,
            CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: True,
            CONF_WINDOW_OPEN_DELAY_SECONDS: 45.0,
        }
    )
    cfg_full = build_controller_config(full_entry, lung_sub, room_has_heater=True)
    assert cfg_full.lights_on_time == time(7, 30, 15)
    assert cfg_full.sunrise_ramp_minutes == 30.0
    assert cfg_full.sunset_ramp_minutes == 30.0
    assert cfg_full.min_dim_percent == 15.0
    assert cfg_full.heat_limited_light_max_cut_pct == 12.0
    assert cfg_full.max_light_intensity_pct == 90.0
    assert cfg_full.light_intensity_mode is LightIntensityMode.PPFD_TARGET
    assert cfg_full.nominal_ppfd_umol == 850.0
    assert cfg_full.min_exhaust_pct == 20.0
    assert cfg_full.max_exhaust_pct == 85.0
    assert cfg_full.carbon_filter_installed is False
    assert cfg_full.min_circulation_pct == 25.0
    assert cfg_full.max_circulation_pct == 70.0
    assert cfg_full.circulation_breeze_variation is True
    assert cfg_full.quiet_hours_enabled is True
    assert cfg_full.quiet_hours_start == time(23, 15)
    assert cfg_full.quiet_hours_end == time(6, 45)
    assert cfg_full.quiet_max_fan_pct == 35.0
    assert cfg_full.quiet_max_circulation_pct == 30.0
    assert cfg_full.lung_room_max_rh_pct == 58.0
    assert cfg_full.lung_room_min_temp_c == 17.5
    assert cfg_full.lung_room_max_temp_c == 24.5
    assert cfg_full.min_room_ventilation_pct == 15.0
    assert cfg_full.max_room_ventilation_pct == 80.0
    assert cfg_full.lung_room_ventilation_recovery_type is VentilationRecoveryType.ENTHALPY
    assert cfg_full.lung_room_ventilation_summer_bypass is True
    assert cfg_full.lung_room_has_heater is True
    assert cfg_full.lung_room_quiet_hours_enabled is True
    assert cfg_full.lung_room_quiet_hours_start == time(22, 30)
    assert cfg_full.lung_room_quiet_hours_end == time(7, 15)
    assert cfg_full.lung_room_quiet_max_ventilation_pct == 20.0
    assert cfg_full.lung_room_quiet_pause_appliances is True
    assert cfg_full.window_open_delay_seconds == 45.0
    assert cfg_full.auto_tending_enabled is True
    assert cfg_full.tent_door_open_delay_seconds == 20.0
    assert cfg_full.inspection_dim_enabled is False

    # 3) Malformed, non-bool, out-of-range, -0.0, and inverted pairs are sanitized safely.
    bad_entry = make_growbox_entry(
        name="Corrupted Box",
        extra_data={
            CONF_LIGHTS_ON_TIME: "\u0660\u0668:\u0660\u0660",
            CONF_CARBON_FILTER_INSTALLED: None,
        },
        options={
            CONF_NOMINAL_PPFD_UMOL: -0.0,
            OPT_SUNRISE_RAMP_MINUTES: -0.0,
            CONF_MIN_DIM_PERCENT: 150.0,
            CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: 99.0,
            OPT_MAX_LIGHT_INTENSITY_PCT: -10.0,
            OPT_LIGHT_INTENSITY_MODE: "bogus_mode",
            OPT_MIN_EXHAUST_PCT: 80.0,
            OPT_MAX_EXHAUST_PCT: 40.0,
            OPT_MIN_CIRCULATION_PCT: 90.0,
            OPT_MAX_CIRCULATION_PCT: 30.0,
            OPT_CIRCULATION_BREEZE_VARIATION: "true",
            CONF_QUIET_HOURS_ENABLED: "false",
            CONF_QUIET_HOURS_START: "25:00",
            CONF_QUIET_HOURS_END: "12:60",
            CONF_QUIET_MAX_FAN_PCT: 150.0,
            CONF_QUIET_MAX_CIRCULATION_PCT: -20.0,
            OPT_AUTO_TENDING_ENABLED: "1",
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS: -15.0,
            OPT_INSPECTION_DIM_ENABLED: "false",
        },
    )
    bad_lung = _make_lung_sub(
        {
            CONF_MAX_ROOM_RH_PCT: 200.0,
            CONF_MIN_ROOM_TEMP_C: 28.0,
            CONF_MAX_ROOM_TEMP_C: 18.0,
            CONF_MIN_ROOM_VENTILATION_PCT: 85.0,
            CONF_MAX_ROOM_VENTILATION_PCT: 25.0,
            CONF_VENTILATION_RECOVERY_TYPE: "bogus_recovery",
            CONF_VENTILATION_SUMMER_BYPASS: "yes",
            CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: "false",
            CONF_LUNG_ROOM_QUIET_HOURS_START: "06:00\n",
            CONF_LUNG_ROOM_QUIET_HOURS_END: 123,
            CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: float("nan"),
            CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: 1,
            CONF_WINDOW_OPEN_DELAY_SECONDS: 999_999.0,
        }
    )
    cfg_bad = build_controller_config(bad_entry, bad_lung, room_has_heater=False)
    assert cfg_bad.lights_on_time == time(6, 0)
    assert cfg_bad.carbon_filter_installed is True
    assert cfg_bad.nominal_ppfd_umol is None
    assert cfg_bad.sunrise_ramp_minutes == 0.0
    assert math.copysign(1.0, cfg_bad.sunrise_ramp_minutes) == 1.0
    assert cfg_bad.min_dim_percent == 100.0
    assert cfg_bad.heat_limited_light_max_cut_pct == MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT
    assert cfg_bad.max_light_intensity_pct == 0.0
    assert cfg_bad.light_intensity_mode is LightIntensityMode.MANUAL_PERCENT
    assert (cfg_bad.min_exhaust_pct, cfg_bad.max_exhaust_pct) == (40.0, 80.0)
    assert (cfg_bad.min_circulation_pct, cfg_bad.max_circulation_pct) == (30.0, 90.0)
    assert cfg_bad.circulation_breeze_variation is False
    assert cfg_bad.quiet_hours_enabled is False
    assert cfg_bad.quiet_hours_start == time(22, 0)
    assert cfg_bad.quiet_hours_end == time(7, 0)
    assert cfg_bad.quiet_max_fan_pct == 100.0
    assert cfg_bad.quiet_max_circulation_pct == 0.0
    assert cfg_bad.lung_room_max_rh_pct == MAX_VALID_RH_PCT
    assert (cfg_bad.lung_room_min_temp_c, cfg_bad.lung_room_max_temp_c) == (18.0, 28.0)
    assert (cfg_bad.min_room_ventilation_pct, cfg_bad.max_room_ventilation_pct) == (25.0, 85.0)
    assert cfg_bad.lung_room_ventilation_recovery_type is VentilationRecoveryType.NONE
    assert cfg_bad.lung_room_ventilation_summer_bypass is False
    assert cfg_bad.lung_room_quiet_hours_enabled is False
    assert cfg_bad.lung_room_quiet_hours_start == time(22, 0)
    assert cfg_bad.lung_room_quiet_hours_end == time(7, 0)
    assert (
        cfg_bad.lung_room_quiet_max_ventilation_pct == DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT
    )
    assert cfg_bad.lung_room_quiet_pause_appliances is False
    assert cfg_bad.window_open_delay_seconds == 86_400.0
    assert cfg_bad.auto_tending_enabled is False
    assert cfg_bad.tent_door_open_delay_seconds == 0.0
    assert cfg_bad.inspection_dim_enabled is True


def test_build_effective_targets_recipes_offsets_booleans_and_manual_modes() -> None:
    """Target resolution applies recipes, clamps extreme offsets, enforces strict bools, and honors manual mode."""
    # 1) Autoflower with active custom recipe overriding photoperiod hours + extreme offsets clamped to TUNING_BOUNDS.
    entry = make_growbox_entry(
        name="Targets Box",
        genetics_type="autoflower",
        extra_data={CONF_CARBON_FILTER_INSTALLED: None},
        options={
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            CONF_PROPAGATION_DOME_USED: "true",  # non-bool ignored; AKF ceiling remains active
            OPT_DAY_TEMP_OFFSET_C: 50.0,  # clamped to +5.0
            OPT_NIGHT_TEMP_OFFSET_C: -50.0,  # clamped to -5.0
            OPT_VPD_OFFSET_KPA: 10.0,  # clamped to +0.5
        },
    )
    recipe = _make_recipe(
        {
            CONF_BASE_PHASE: GrowthPhase.SEEDLING.value,
            CONF_PHOTOPERIOD_HOURS_ON: 16.0,
            CONF_DAY_TEMP_LOW_C: 24.0,
            CONF_DAY_TEMP_HIGH_C: 25.0,
            CONF_NIGHT_TEMP_LOW_C: 21.0,
            CONF_NIGHT_TEMP_HIGH_C: 22.0,
            CONF_TARGET_RH_LOW_PCT: 65.0,
            CONF_TARGET_RH_HIGH_PCT: 72.0,
            CONF_TARGET_VPD_LOW_KPA: 0.6,
            CONF_TARGET_VPD_HIGH_KPA: 0.8,
        },
        subentry_id="rec_seed",
    )
    state_recipe = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        custom_recipe_subentry_id="rec_seed",
    )
    eff = build_effective_targets(entry, state_recipe, {"rec_seed": recipe})
    assert eff.genetics is GeneticsType.AUTOFLOWER
    assert eff.hours_on == 16.0
    assert eff.day_temp_c == RangeBand(29.0, 30.0)
    assert eff.night_temp_c == RangeBand(16.0, 17.0)
    assert eff.target_leaf_vpd_kpa == RangeBand(1.1, 1.3)
    # Carbon filter None -> True (fail-safe) and dome "true" -> False, so AKF 68% cap is active.
    assert eff.akf_rh_cap_active is True
    assert eff.effective_max_rh_pct == 68.0
    assert eff.is_manual_targets is False

    # 2) Missing/deleted recipe ID falls back to stored_state.active_phase cleanly.
    state_missing = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_FLOWER,
        custom_recipe_subentry_id="deleted_recipe",
    )
    eff_missing = build_effective_targets(entry, state_missing, {"rec_seed": recipe})
    assert eff_missing.phase is GrowthPhase.LATE_FLOWER
    assert eff_missing.hours_on == 20.0

    # 3) Recipe omitting CONF_PHOTOPERIOD_HOURS_ON falls back to autoflower_hours_on.
    recipe_no_hours = _make_recipe(
        {CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value},
        subentry_id="rec_no_h",
    )
    state_no_h = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        custom_recipe_subentry_id="rec_no_h",
    )
    eff_no_h = build_effective_targets(entry, state_no_h, {"rec_no_h": recipe_no_hours})
    assert eff_no_h.hours_on == 20.0

    # 4) Manual mode with ignore_manual=False vs ignore_manual=True.
    manual_entry = make_growbox_entry(
        name="Manual Box",
        options={
            OPT_MANUAL_TARGET_MODE: ManualTargetMode.TEMP_RH.value,
            OPT_MANUAL_TARGET_TEMP_C: 23.0,
            OPT_MANUAL_TARGET_RH_PCT: 52.0,
            OPT_MANUAL_TARGET_VPD_KPA: 1.2,
            OPT_MANUAL_NIGHT_TEMP_DROP_C: 2.0,
        },
    )
    manual_state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.MANUAL,
    )
    eff_manual = build_effective_targets(manual_entry, manual_state, {})
    assert eff_manual.is_manual_targets is True
    assert eff_manual.manual_target_mode is ManualTargetMode.TEMP_RH
    assert eff_manual.day_temp_c == RangeBand(22.5, 23.5)
    assert eff_manual.night_temp_c == RangeBand(20.5, 21.5)
    assert eff_manual.target_rh_pct == RangeBand(50.0, 54.0)
    assert eff_manual.target_leaf_vpd_kpa is None

    eff_ignored = build_effective_targets(manual_entry, manual_state, {}, ignore_manual=True)
    assert eff_ignored.is_manual_targets is False
    assert eff_ignored.manual_target_mode is None

    # 5) Manual mode with malformed enum and non-finite manual targets falls back safely.
    bad_manual_entry = make_growbox_entry(
        name="Bad Manual Box",
        options={
            OPT_MANUAL_TARGET_MODE: "invalid_mode",
            OPT_MANUAL_TARGET_TEMP_C: float("nan"),
            OPT_MANUAL_TARGET_RH_PCT: True,
            OPT_MANUAL_TARGET_VPD_KPA: float("inf"),
            OPT_MANUAL_NIGHT_TEMP_DROP_C: "bad",
        },
    )
    eff_bad_manual = build_effective_targets(bad_manual_entry, manual_state, {})
    assert eff_bad_manual.is_manual_targets is True
    assert eff_bad_manual.manual_target_mode is ManualTargetMode.TEMP_VPD
    assert eff_bad_manual.target_leaf_vpd_kpa is not None


def test_compute_clamped_option_update_pairs_bounds_and_sanitization() -> None:
    """Option clamping preserves non-paired types, rejects non-finite numbers, and keeps fan pairs ordered."""
    # Non-paired keys: bool, int, str preserved; -0.0 canonicalized to 0.0.
    assert (
        compute_clamped_option_update({}, OPT_AUTO_TENDING_ENABLED, False)[OPT_AUTO_TENDING_ENABLED]
        is False
    )
    int_res = compute_clamped_option_update({}, CONF_TENT_DOOR_OPEN_DELAY_SECONDS, 0)
    assert int_res[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 0
    assert type(int_res[CONF_TENT_DOOR_OPEN_DELAY_SECONDS]) is int

    zero_res = compute_clamped_option_update({}, OPT_DAY_TEMP_OFFSET_C, -0.0)
    assert zero_res[OPT_DAY_TEMP_OFFSET_C] == 0.0
    assert math.copysign(1.0, zero_res[OPT_DAY_TEMP_OFFSET_C]) == 1.0

    # Non-finite / overflow numbers are rejected without mutating stored options.
    base_opts: dict[str, object] = {OPT_MIN_EXHAUST_PCT: 25.0, OPT_MAX_EXHAUST_PCT: 80.0}
    for bad_num in (float("nan"), float("inf"), float("-inf"), 10**400):
        assert compute_clamped_option_update(base_opts, OPT_MIN_EXHAUST_PCT, bad_num) == base_opts
        assert compute_clamped_option_update(base_opts, OPT_DAY_TEMP_OFFSET_C, bad_num) == base_opts

    # Non-numeric string or bool for a paired key does not crash and preserves caller value.
    assert (
        compute_clamped_option_update({OPT_MAX_EXHAUST_PCT: ""}, OPT_MIN_EXHAUST_PCT, "bad")[
            OPT_MIN_EXHAUST_PCT
        ]
        == "bad"
    )
    assert (
        compute_clamped_option_update(base_opts, OPT_MIN_EXHAUST_PCT, True)[OPT_MIN_EXHAUST_PCT]
        is True
    )

    # Non-colliding and exact equality (min_gap == 0.0) leave partner untouched.
    no_hit = compute_clamped_option_update(
        {OPT_MIN_EXHAUST_PCT: 25.0, OPT_MAX_EXHAUST_PCT: 50.0},
        OPT_MIN_EXHAUST_PCT,
        50.0,
    )
    assert no_hit == {OPT_MIN_EXHAUST_PCT: 50.0, OPT_MAX_EXHAUST_PCT: 50.0}

    no_hit_max = compute_clamped_option_update(
        {OPT_MIN_CIRCULATION_PCT: 30.0, OPT_MAX_CIRCULATION_PCT: 75.0},
        OPT_MAX_CIRCULATION_PCT,
        30.0,
    )
    assert no_hit_max == {OPT_MIN_CIRCULATION_PCT: 30.0, OPT_MAX_CIRCULATION_PCT: 30.0}

    # Colliding min pushes max up; out-of-range min clamps self AND partner so min <= max.
    pushed_max = compute_clamped_option_update(
        {OPT_MIN_EXHAUST_PCT: 25.0, OPT_MAX_EXHAUST_PCT: 50.0},
        OPT_MIN_EXHAUST_PCT,
        120.0,
    )
    assert pushed_max == {OPT_MIN_EXHAUST_PCT: 100.0, OPT_MAX_EXHAUST_PCT: 100.0}

    # Colliding max pushes min down; out-of-range max clamps self to TUNING_BOUNDS min (20.0) and partner.
    pushed_min = compute_clamped_option_update(
        {OPT_MIN_EXHAUST_PCT: 50.0, OPT_MAX_EXHAUST_PCT: 80.0},
        OPT_MAX_EXHAUST_PCT,
        -10.0,
    )
    assert pushed_min == {
        OPT_MIN_EXHAUST_PCT: TUNING_BOUNDS[OPT_MAX_EXHAUST_PCT].minimum,
        OPT_MAX_EXHAUST_PCT: TUNING_BOUNDS[OPT_MAX_EXHAUST_PCT].minimum,
    }

    # -0.0 on paired key canonicalizes to positive 0.0.
    neg_zero = compute_clamped_option_update(base_opts, OPT_MIN_EXHAUST_PCT, -0.0)
    assert neg_zero[OPT_MIN_EXHAUST_PCT] == 0.0
    assert math.copysign(1.0, neg_zero[OPT_MIN_EXHAUST_PCT]) == 1.0


def test_compute_clamped_lung_room_update_gaps_bounds_and_non_paired_keys() -> None:
    """Lung-room clamping enforces min_gap=0.5 for temps, bounds non-paired keys, and rejects bad floats."""
    # 1) Boolean updates pass through cleanly.
    b_data, b_changed = compute_clamped_lung_room_update(
        {CONF_MAX_ROOM_RH_PCT: 60.0}, CONF_LUNG_ROOM_QUIET_HOURS_ENABLED, True
    )
    assert b_data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert b_changed == {CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True}

    # 2) Non-finite / overflow / non-numeric values return unchanged copy and empty changed_keys.
    base_lr: dict[str, object] = {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0}
    for bad in (float("nan"), float("inf"), float("-inf"), 10**400, cast(Any, "bad")):
        unchanged, changed = compute_clamped_lung_room_update(base_lr, CONF_MIN_ROOM_TEMP_C, bad)
        assert unchanged == base_lr
        assert unchanged is not base_lr
        assert changed == {}

    # 3) Non-paired bounded key clamps to TUNING_BOUNDS; non-paired unbounded key preserves float and drops -0.0.
    rh_hi, rh_hi_ch = compute_clamped_lung_room_update(base_lr, CONF_MAX_ROOM_RH_PCT, 95.0)
    assert rh_hi[CONF_MAX_ROOM_RH_PCT] == TUNING_BOUNDS[CONF_MAX_ROOM_RH_PCT].maximum == 75.0
    assert rh_hi_ch == {CONF_MAX_ROOM_RH_PCT: 75.0}

    rh_lo, rh_lo_ch = compute_clamped_lung_room_update(base_lr, CONF_MAX_ROOM_RH_PCT, 20.0)
    assert rh_lo[CONF_MAX_ROOM_RH_PCT] == TUNING_BOUNDS[CONF_MAX_ROOM_RH_PCT].minimum == 45.0
    assert rh_lo_ch == {CONF_MAX_ROOM_RH_PCT: 45.0}

    unbounded, unbounded_ch = compute_clamped_lung_room_update(
        base_lr, CONF_WINDOW_OPEN_DELAY_SECONDS, -0.0
    )
    assert unbounded[CONF_WINDOW_OPEN_DELAY_SECONDS] == 0.0
    assert math.copysign(1.0, unbounded[CONF_WINDOW_OPEN_DELAY_SECONDS]) == 1.0
    assert unbounded_ch == {CONF_WINDOW_OPEN_DELAY_SECONDS: 0.0}

    # 4) Room temp pair enforces 0.5 C minimum gap (including fractional intrusion and exact equality).
    exact_gap, exact_gap_ch = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0},
        CONF_MIN_ROOM_TEMP_C,
        23.5,
    )
    assert exact_gap == {CONF_MIN_ROOM_TEMP_C: 23.5, CONF_MAX_ROOM_TEMP_C: 24.0}
    assert exact_gap_ch == {CONF_MIN_ROOM_TEMP_C: 23.5}

    narrow_min, narrow_min_ch = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0},
        CONF_MIN_ROOM_TEMP_C,
        23.7,
    )
    assert narrow_min == {CONF_MIN_ROOM_TEMP_C: 23.7, CONF_MAX_ROOM_TEMP_C: 24.2}
    assert narrow_min_ch == {CONF_MIN_ROOM_TEMP_C: 23.7, CONF_MAX_ROOM_TEMP_C: 24.2}

    exact_gap_max, exact_gap_max_ch = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0},
        CONF_MAX_ROOM_TEMP_C,
        18.5,
    )
    assert exact_gap_max == {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 18.5}
    assert exact_gap_max_ch == {CONF_MAX_ROOM_TEMP_C: 18.5}

    narrow_max, narrow_max_ch = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0},
        CONF_MAX_ROOM_TEMP_C,
        18.3,
    )
    assert narrow_max == {CONF_MIN_ROOM_TEMP_C: 17.8, CONF_MAX_ROOM_TEMP_C: 18.3}
    assert narrow_max_ch == {CONF_MIN_ROOM_TEMP_C: 17.8, CONF_MAX_ROOM_TEMP_C: 18.3}

    # 5) Room ventilation pair allows min == max and pushes partner on cross-over.
    vent_eq, vent_eq_ch = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_VENTILATION_PCT: 20.0, CONF_MAX_ROOM_VENTILATION_PCT: 50.0},
        CONF_MIN_ROOM_VENTILATION_PCT,
        50.0,
    )
    assert vent_eq == {CONF_MIN_ROOM_VENTILATION_PCT: 50.0, CONF_MAX_ROOM_VENTILATION_PCT: 50.0}
    assert vent_eq_ch == {CONF_MIN_ROOM_VENTILATION_PCT: 50.0}

    vent_cross, vent_cross_ch = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_VENTILATION_PCT: 60.0, CONF_MAX_ROOM_VENTILATION_PCT: 80.0},
        CONF_MAX_ROOM_VENTILATION_PCT,
        30.0,
    )
    assert vent_cross == {CONF_MIN_ROOM_VENTILATION_PCT: 30.0, CONF_MAX_ROOM_VENTILATION_PCT: 30.0}
    assert vent_cross_ch == {
        CONF_MIN_ROOM_VENTILATION_PCT: 30.0,
        CONF_MAX_ROOM_VENTILATION_PCT: 30.0,
    }


async def test_async_update_lung_room_setting_guards_and_sibling_refresh(
    hass: HomeAssistant,
) -> None:
    """Lung-room setting writer guards entry state, missing subentry, non-finite values, and mid-await unloads."""
    lung_sub = _make_lung_sub({CONF_MAX_ROOM_RH_PCT: 60.0})

    def _make_coord(
        entry_id: str,
        *,
        state: ConfigEntryState = ConfigEntryState.LOADED,
        sub: ConfigSubentry | None = lung_sub,
        siblings: list[Any] | None = None,
    ) -> Any:
        arbiter = SimpleNamespace(
            write_shared_room_settings=MagicMock(return_value=list(siblings or ()))
        )
        return SimpleNamespace(
            hass=hass,
            entry=SimpleNamespace(entry_id=entry_id, state=state),
            lung_room_subentry=sub,
            domain_arbiter=arbiter,
            async_refresh=AsyncMock(),
        )

    with patch(
        "custom_components.kraut_control.coordinator.config.async_notify_frontend_update"
    ) as notify_mock:
        # 1) Unloaded entry is ignored completely.
        unloaded = _make_coord("entry_unloaded", state=ConfigEntryState.NOT_LOADED)
        await async_update_lung_room_setting(unloaded, CONF_MAX_ROOM_RH_PCT, 58.0)
        unloaded.domain_arbiter.write_shared_room_settings.assert_not_called()
        unloaded.async_refresh.assert_not_awaited()
        notify_mock.assert_not_called()

        # 2) Missing lung_room_subentry is ignored completely.
        no_sub = _make_coord("entry_no_sub", sub=None)
        await async_update_lung_room_setting(no_sub, CONF_MAX_ROOM_RH_PCT, 58.0)
        no_sub.domain_arbiter.write_shared_room_settings.assert_not_called()
        no_sub.async_refresh.assert_not_awaited()
        notify_mock.assert_not_called()

        # 3) Non-finite value yields empty changed_keys and skips write/refresh/notification.
        nan_coord = _make_coord("entry_nan")
        await async_update_lung_room_setting(nan_coord, CONF_MAX_ROOM_RH_PCT, float("nan"))
        nan_coord.domain_arbiter.write_shared_room_settings.assert_not_called()
        nan_coord.async_refresh.assert_not_awaited()
        notify_mock.assert_not_called()

        # 4) Valid write refreshes origin and loaded sibling, while skipping a sibling unloaded mid-await.
        sib_loaded = _make_coord("entry_sib_ok")
        sib_unloading = _make_coord("entry_sib_gone")
        origin = _make_coord("entry_origin", siblings=[sib_loaded, sib_unloading])

        async def _unload_sibling_during_origin_refresh() -> None:
            sib_unloading.entry.state = ConfigEntryState.NOT_LOADED

        origin.async_refresh = AsyncMock(side_effect=_unload_sibling_during_origin_refresh)

        await async_update_lung_room_setting(origin, CONF_MAX_ROOM_RH_PCT, 58.0)

        origin.domain_arbiter.write_shared_room_settings.assert_called_once_with(
            origin,
            lung_sub,
            {CONF_MAX_ROOM_RH_PCT: 58.0},
            {CONF_MAX_ROOM_RH_PCT: 58.0},
        )
        origin.async_refresh.assert_awaited_once()
        sib_loaded.async_refresh.assert_awaited_once()
        sib_unloading.async_refresh.assert_not_awaited()
        assert notify_mock.call_count == 2
        notified_ids = [call.kwargs["entry_id"] for call in notify_mock.call_args_list]
        assert notified_ids == ["entry_origin", "entry_sib_ok"]
