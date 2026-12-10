"""Tests for immutable identifiers, versioned Store persistence, and schema migration."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_GENETICS_TYPE,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
)
from custom_components.kraut_control.engine.models import (
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.identifiers import (
    config_entry_unique_id,
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)
from custom_components.kraut_control.migration import async_migrate_entry
from custom_components.kraut_control.store import (
    KrautControlStore,
    LastRunSummary,
    StoredGrowboxState,
)


def test_immutable_identifiers_never_depend_on_mutable_names() -> None:
    """Verify unique_id normalization and entry/subentry-anchored entity IDs."""
    assert config_entry_unique_id("  Blütezelt #1  ") == "blutezelt_1"
    assert config_entry_unique_id("   ") == "growbox"
    assert config_entry_unique_id("!!!") == "growbox"

    assert growbox_device_identifier("entry_abc") == (DOMAIN, "entry_abc")
    assert subentry_device_identifier("entry_abc", "sub_xyz") == (DOMAIN, "entry_abc_sub_xyz")
    assert entity_unique_id("entry_abc", "leaf_vpd") == "entry_abc_leaf_vpd"
    assert (
        entity_unique_id("entry_abc", "soil_moisture", subentry_id="sub_xyz")
        == "entry_abc_sub_xyz_soil_moisture"
    )


async def test_store_roundtrip_and_corrupted_payload_resilience(hass: HomeAssistant) -> None:
    """Verify atomic Store save/load/remove and graceful fallback on malformed values."""
    store = KrautControlStore(hass, "entry_123")
    assert store.key == f"{DOMAIN}.entry_123"

    # Empty store initializes clean defaults
    initial = await store.async_load(
        default_phase=GrowthPhase.LATE_FLOWER,
        default_mode=OperatingMode.ADVISOR,
    )
    assert initial.active_phase is GrowthPhase.LATE_FLOWER
    assert initial.operating_mode is OperatingMode.ADVISOR

    t0 = datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    t_pause = datetime(2026, 12, 9, 22, 0, tzinfo=UTC)
    populated = StoredGrowboxState(
        active_phase=GrowthPhase.DRYING,
        operating_mode=OperatingMode.AUTOPILOT,
        counters=PersistentCounters(
            run_started_at=t0,
            phase_started_at=t0,
            accumulated_dli_mol_m2_d=41.25,
            daily_irrigation_seconds=(("zone_a", 45.5), ("zone_b", 20.0)),
            carbon_filter_wear_hours=312.75,
            energy_kwh_current_run=184.6,
        ),
        daily_budget_date="2026-12-09",
        maintenance_pause_until=t_pause,
        last_run_summary=LastRunSummary(
            finished_at=t0,
            total_days=88,
            flower_days=63,
            total_energy_kwh=210.4,
            average_stability_score=94.2,
        ),
    )
    await store.async_save(populated)

    reloaded = await store.async_load()
    assert reloaded.active_phase is GrowthPhase.DRYING
    assert reloaded.operating_mode is OperatingMode.AUTOPILOT
    assert reloaded.counters.accumulated_dli_mol_m2_d == pytest.approx(41.25)
    assert reloaded.counters.daily_irrigation_seconds == (("zone_a", 45.5), ("zone_b", 20.0))
    assert reloaded.counters.carbon_filter_wear_hours == pytest.approx(312.75)
    assert reloaded.daily_budget_date == "2026-12-09"
    assert reloaded.maintenance_pause_until == t_pause
    assert reloaded.last_run_summary is not None
    assert reloaded.last_run_summary.flower_days == 63
    assert reloaded.last_run_summary.average_stability_score == pytest.approx(94.2)

    # Malformed fields (including bools, NaN/Inf, strings, and naive datetimes) fall back safely
    corrupted = StoredGrowboxState.from_dict(
        {
            "active_phase": "bogus",
            "operating_mode": 999,
            "run_started_at": "2026-10-01T08:00:00",
            "phase_started_at": "not-a-timestamp",
            "accumulated_dli_mol_m2_d": True,
            "pi_integral_error": float("nan"),
            "stability_score_ema": False,
            "completed_flower_days": True,
            "daily_irrigation_seconds": {"ok": 12, "bad": "str", "flag": True, "inf": float("inf")},
            "daily_budget_date": "",
            "last_run_summary": {
                "finished_at": "2026-10-15T12:00:00",
                "total_days": "bad",
                "flower_days": True,
                "total_energy_kwh": float("nan"),
                "average_stability_score": True,
            },
            "irrigation_zones": {
                "z1": {
                    "pulse_target_seconds": 10.5,
                    "cycle_baseline_vwc_pct": True,
                    "pulses_in_current_cycle": "bad",
                }
            },
        }
    )
    assert corrupted.active_phase is GrowthPhase.EARLY_VEG
    assert corrupted.operating_mode is OperatingMode.AUTOPILOT
    assert corrupted.counters.run_started_at == datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    assert corrupted.counters.phase_started_at is None
    assert corrupted.counters.accumulated_dli_mol_m2_d == 0.0
    assert corrupted.counters.pi_integral_error == 0.0
    assert corrupted.counters.stability_score_ema == 100.0
    assert corrupted.completed_flower_days == 0
    assert corrupted.counters.daily_irrigation_seconds == (("ok", 12.0),)
    assert corrupted.last_run_summary is not None
    assert corrupted.last_run_summary.finished_at == datetime(2026, 10, 15, 12, 0, tzinfo=UTC)
    assert corrupted.last_run_summary.total_days == 0
    assert corrupted.last_run_summary.flower_days == 0
    assert corrupted.last_run_summary.average_stability_score is None
    assert corrupted.irrigation_zones["z1"].pulse_target_seconds == pytest.approx(10.5)
    assert corrupted.irrigation_zones["z1"].cycle_baseline_vwc_pct is None
    assert corrupted.irrigation_zones["z1"].pulses_in_current_cycle == 0

    # Sub-6W 5-decimal energy precision survives Store save/reload without truncation
    sub6w = StoredGrowboxState(
        counters=PersistentCounters(energy_kwh_current_run=0.00004),
    )
    await store.async_save(sub6w)
    reloaded_sub6w = await store.async_load()
    assert reloaded_sub6w.counters.energy_kwh_current_run == pytest.approx(0.00004)

    await store.async_remove()
    after_remove = await store.async_load()
    assert after_remove.counters.run_started_at is None


async def test_config_entry_migration_v1_1_to_v1_2_and_future_guard(
    hass: HomeAssistant,
) -> None:
    """Verify legacy 1.1 skeleton entries migrate cleanly to 1.2 while v2+ rejects downgrade."""
    legacy = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=1,
        title="Flower Tent",
        unique_id=None,
        data={CONF_NAME: "  "},
    )
    legacy.add_to_hass(hass)

    assert await async_migrate_entry(hass, legacy) is True
    assert legacy.version == CONFIG_ENTRY_VERSION
    assert legacy.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert legacy.unique_id == "flower_tent"
    assert legacy.data[CONF_NAME] == "Flower Tent"
    assert legacy.data[CONF_GENETICS_TYPE] == "photoperiod"
    assert legacy.data[CONF_INITIAL_PHASE] == "early_veg"
    assert legacy.data[CONF_LIGHTS_ON_TIME] == "06:00:00"
    assert legacy.data[CONF_OPERATING_MODE] == "autopilot"

    # Already-current entry is a no-op
    assert await async_migrate_entry(hass, legacy) is True

    future_entry = MockConfigEntry(domain=DOMAIN, version=99, minor_version=1, data={})
    future_entry.add_to_hass(hass)
    assert await async_migrate_entry(hass, future_entry) is False
