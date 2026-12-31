"""Comprehensive unit tests for ``frontend/widgets/alerts.py``."""

from __future__ import annotations

import string
from types import SimpleNamespace
from typing import cast

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_DEVICE_BINDINGS,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    KrautControlCoordinator,
)
from custom_components.kraut_control.coordinator.read_models import (
    CarbonFilterWear,
    CuringBurpAlertJar,
    GrowboxAlertSnapshot,
    IrrigationLockoutAlert,
    IrrigationZoneAlertRef,
    MoldAssessment,
)
from custom_components.kraut_control.engine import ActuatorRole, PersistentCounters
from custom_components.kraut_control.frontend.schemas import OverviewAlertItem
from custom_components.kraut_control.frontend.widgets import alerts as alerts_mod
from custom_components.kraut_control.frontend.widgets.alerts import (
    _build_grouped_zone_alert,
    build_active_growbox_alerts,
    build_fire_shutdown_banner,
)
from custom_components.kraut_control.frontend.widgets.common import WidgetContext
from custom_components.kraut_control.i18n import available_locales, t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry

from ._helpers import assert_matches_typeddict

_ENTRY_ID = "entry_alerts_test"


def _extract_placeholders(template: str) -> set[str]:
    """Return all named replacement field names inside a ``str.format`` template."""
    return {
        field_name
        for _, field_name, _, _ in string.Formatter().parse(template)
        if field_name is not None
    }


def _make_coord_stub(
    *,
    with_akf: bool = True,
    stored_counters: PersistentCounters | None = None,
    include_stored_state: bool = True,
) -> KrautControlCoordinator:
    """Build a minimal coordinator stub compatible with ``evaluate_growbox_alerts``."""
    entry_data: dict[str, object] = {}
    if with_akf:
        entry_data[CONF_DEVICE_BINDINGS] = [
            {"role": ActuatorRole.EXHAUST_FAN.value, "control": "fan.exhaust"}
        ]
        entry_data[CONF_CARBON_FILTER_INSTALLED] = True
    attrs: dict[str, object] = {
        "entry": SimpleNamespace(entry_id=_ENTRY_ID, data=entry_data),
        "lung_room_subentry": None,
        "irrigation_zone_subentries": (),
        "curing_container_subentries": (),
    }
    if include_stored_state:
        attrs["stored_state"] = SimpleNamespace(
            counters=stored_counters if stored_counters is not None else PersistentCounters()
        )
    return cast(KrautControlCoordinator, SimpleNamespace(**attrs))


def _make_widget_ctx(
    *,
    language: str = "en",
    entities: dict[tuple[str, str | None], str] | None = None,
    coordinator: KrautControlCoordinator | None = None,
) -> WidgetContext:
    """Build a lightweight ``WidgetContext`` with explicit enabled entity-map bindings."""
    coord = coordinator if coordinator is not None else _make_coord_stub()
    entity_map = {
        entity_unique_id(_ENTRY_ID, key, subentry_id=subentry_id): eid
        for (key, subentry_id), eid in (entities or {}).items()
    }
    return WidgetContext(
        hass=cast(HomeAssistant, SimpleNamespace()),
        language=language,
        entry=cast(KrautControlConfigEntry, SimpleNamespace(entry_id=_ENTRY_ID)),
        coordinator=coord,
        growbox="Test Tent",
        loaded_entries=[],
        entity_reg=cast(er.EntityRegistry, SimpleNamespace()),
        entity_map=entity_map,
    )


def _patch_snapshot(
    monkeypatch: pytest.MonkeyPatch,
    snapshot: GrowboxAlertSnapshot,
) -> None:
    """Stub ``evaluate_growbox_alerts`` inside ``widgets.alerts`` to return ``snapshot``."""

    def _fake_evaluate(
        _coord: KrautControlCoordinator,
        _data: GrowboxCoordinatorData | None,
    ) -> GrowboxAlertSnapshot:
        return snapshot

    monkeypatch.setattr(alerts_mod, "evaluate_growbox_alerts", _fake_evaluate)


def _assert_all_match_schema(alerts: list[OverviewAlertItem], *, label: str) -> None:
    """Assert every emitted alert item satisfies the ``OverviewAlertItem`` TypedDict schema."""
    for idx, item in enumerate(alerts):
        assert_matches_typeddict(item, OverviewAlertItem, label=f"{label}[{idx}]")


# ---------------------------------------------------------------------------
# Module exports & locale catalog parity
# ---------------------------------------------------------------------------


def test_module_exports_and_locale_alert_keys() -> None:
    """Public ``__all__`` and all EN/DE alert locale keys and placeholders stay in sync."""
    assert alerts_mod.__all__ == [
        "build_active_growbox_alerts",
        "build_fire_shutdown_banner",
        "format_carbon_filter_alert_detail",
    ]
    assert alerts_mod.build_active_growbox_alerts is build_active_growbox_alerts
    assert alerts_mod.build_fire_shutdown_banner is build_fire_shutdown_banner

    required_status_keys = (
        "alert_fire_shutdown",
        "alert_dark_period_light_leak",
        "alert_device_fault",
        "alert_condensation_risk",
        "alert_lung_room_mold_risk",
        "alert_irrigation_lockout",
        "alert_leak_sensor_unavailable",
        "alert_reservoir_nutrient_drift",
        "alert_sensor_degraded",
        "alert_curing_burp_needed",
        "alert_carbon_filter_replace",
    )
    expected_overview_placeholders: dict[str, set[str]] = {
        "alert_curing_burp_plural": {"count"},
        "alert_detail_curing_burp": {"rh", "threshold"},
        "alert_detail_leak_sensor_unavailable": set(),
        "alert_detail_reservoir_nutrient_drift": set(),
        "alert_detail_carbon_filter_replace": {"used", "max", "pct"},
    }

    for locale in available_locales():
        status = t_section(locale, "status_card")
        for key in required_status_keys:
            assert isinstance(status[key], str) and status[key].strip()

        overview = t_section(locale, "backend_widgets.overview")
        for key, placeholders in expected_overview_placeholders.items():
            assert _extract_placeholders(overview[key]) == placeholders

        light_cycle = t_section(locale, "light_cycle")
        assert isinstance(light_cycle["alert_light_leak"], str)
        assert light_cycle["alert_light_leak"].strip()


# ---------------------------------------------------------------------------
# Cold-boot behavior (coordinator.data is None)
# ---------------------------------------------------------------------------


def test_cold_boot_data_none_returns_empty_or_persisted_carbon_filter_alert() -> None:
    """Cold-boot (``data=None``) returns ``[]`` unless persisted AKF wear triggers replacement."""
    clean_ctx = _make_widget_ctx(
        coordinator=_make_coord_stub(stored_counters=PersistentCounters(carbon_filter_wear_hours=0))
    )
    assert (
        build_active_growbox_alerts(
            clean_ctx,
            data=None,
            tent_nav_path="/kraut-control/tent",
            devices_path="/kraut-control/tent-devices",
            journal_path="/kraut-control/tent-journal",
            lung_room_path="/kraut-control/lung-rooms",
        )
        == []
    )

    no_state_ctx = _make_widget_ctx(coordinator=_make_coord_stub(include_stored_state=False))
    assert (
        build_active_growbox_alerts(
            no_state_ctx,
            data=None,
            tent_nav_path=None,
            devices_path=None,
            journal_path=None,
            lung_room_path=None,
        )
        == []
    )

    warn_ctx = _make_widget_ctx(
        language="en",
        entities={("carbon_filter_wear_hours", None): "sensor.tent_akf_wear"},
        coordinator=_make_coord_stub(
            stored_counters=PersistentCounters(carbon_filter_wear_hours=7700.0)
        ),
    )
    warn_alerts = build_active_growbox_alerts(
        warn_ctx,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path="/kraut-control/tent-devices",
        journal_path="  /kraut-control/tent-journal  ",
        lung_room_path="/kraut-control/lung-rooms",
    )
    _assert_all_match_schema(warn_alerts, label="cold_boot_akf_warn")
    assert len(warn_alerts) == 1
    assert warn_alerts[0]["kind"] == "carbon_filter_replace"
    assert warn_alerts[0]["severity"] == "warning"
    assert warn_alerts[0]["entity_id"] == "sensor.tent_akf_wear"
    assert warn_alerts[0]["navigation_path"] == "/kraut-control/tent-journal"
    assert warn_alerts[0]["detail"] == "7,700 / 8,000 h (96%)"

    overdue_ctx = _make_widget_ctx(
        language="de",
        coordinator=_make_coord_stub(
            stored_counters=PersistentCounters(carbon_filter_wear_hours=8400.0)
        ),
    )
    overdue_alerts = build_active_growbox_alerts(
        overdue_ctx,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path="   ",
        lung_room_path=None,
    )
    _assert_all_match_schema(overdue_alerts, label="cold_boot_akf_overdue")
    assert len(overdue_alerts) == 1
    assert overdue_alerts[0]["severity"] == "error"
    assert overdue_alerts[0]["entity_id"] is None
    assert "navigation_path" not in overdue_alerts[0]
    assert overdue_alerts[0]["detail"] == "8.400 / 8.000\u00a0Std. (105\u00a0%)"


# ---------------------------------------------------------------------------
# Flowering dark-period light-leak alert
# ---------------------------------------------------------------------------


def test_light_leak_alert_lamp_on_door_open_and_entity_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Light-leak alert respects lamp-on detail/fallback and never sets ``navigation_path``."""
    lamp_snap = GrowboxAlertSnapshot(light_leak_codes=frozenset({"flowering_dark_period_light_on"}))
    _patch_snapshot(monkeypatch, lamp_snap)

    # Enabled binary sensor takes precedence over light_entity_id.
    ctx_sensor = _make_widget_ctx(
        entities={("dark_period_light_leak", None): "  binary_sensor.tent_leak  "}
    )
    res_sensor = build_active_growbox_alerts(
        ctx_sensor,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path="/kraut-control/devices",
        journal_path="/kraut-control/journal",
        lung_room_path="/kraut-control/lung-rooms",
        light_entity_id="light.grow_led",
    )
    _assert_all_match_schema(res_sensor, label="light_leak_sensor")
    assert len(res_sensor) == 1
    assert res_sensor[0]["kind"] == "dark_period_light_leak"
    assert res_sensor[0]["severity"] == "error"
    assert res_sensor[0]["entity_id"] == "binary_sensor.tent_leak"
    assert "navigation_path" not in res_sensor[0]
    assert res_sensor[0]["detail"]

    # Missing binary sensor falls back to stripped light_entity_id when lamp is ON.
    ctx_no_sensor = _make_widget_ctx()
    res_fallback = build_active_growbox_alerts(
        ctx_no_sensor,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
        light_entity_id="  light.grow_led  ",
    )
    assert res_fallback[0]["entity_id"] == "light.grow_led"

    # Blank light_entity_id normalizes to None.
    res_blank = build_active_growbox_alerts(
        ctx_no_sensor,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
        light_entity_id="   ",
    )
    assert res_blank[0]["entity_id"] is None

    # Non-lamp light-leak event (e.g., door open in dark) omits lamp detail and lamp fallback.
    door_snap = GrowboxAlertSnapshot(
        light_leak_codes=frozenset({"flowering_dark_period_door_open"})
    )
    _patch_snapshot(monkeypatch, door_snap)
    res_door = build_active_growbox_alerts(
        ctx_no_sensor,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
        light_entity_id="light.grow_led",
    )
    _assert_all_match_schema(res_door, label="light_leak_door")
    assert res_door[0]["detail"] == ""
    assert res_door[0]["entity_id"] is None
    assert "navigation_path" not in res_door[0]


# ---------------------------------------------------------------------------
# Device fault alert
# ---------------------------------------------------------------------------


def test_device_fault_alert_translates_deduplicates_and_strips_reasons(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Device fault reasons are trimmed, translated, and deduplicated in order."""
    snap = GrowboxAlertSnapshot(
        device_fault_reasons=(
            "  fan_no_power  ",
            "fan_no_power",
            "",
            "   ",
            "custom_hw_fault",
            " custom_hw_fault ",
        )
    )
    _patch_snapshot(monkeypatch, snap)
    ctx = _make_widget_ctx(
        language="de-AT",
        entities={("device_fault", None): "binary_sensor.tent_fault"},
    )
    res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path=" /kraut-control/tent-devices ",
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res, label="device_fault_de")
    assert len(res) == 1
    assert res[0]["kind"] == "device_fault"
    assert res[0]["severity"] == "error"
    assert res[0]["entity_id"] == "binary_sensor.tent_fault"
    assert res[0]["navigation_path"] == "/kraut-control/tent-devices"
    parts = [part.strip() for part in res[0]["detail"].split(",")]
    assert len(parts) == 2
    assert parts[1] == "custom_hw_fault"

    # All-blank reason entries fail-safe: alert still emits with empty detail.
    _patch_snapshot(monkeypatch, GrowboxAlertSnapshot(device_fault_reasons=("", "   ")))
    res_blank = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path="   ",
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res_blank, label="device_fault_blank")
    assert len(res_blank) == 1
    assert res_blank[0]["detail"] == ""
    assert "navigation_path" not in res_blank[0]


# ---------------------------------------------------------------------------
# Tent and Lung-Room mold alerts
# ---------------------------------------------------------------------------


def test_mold_alerts_growbox_lung_room_and_blank_subentry_guard(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Mold alerts format RH/dew-point details and require a non-blank lung subentry ID."""
    tent_mold = MoldAssessment(
        rh_pct=62.5,
        max_rh_pct=55.0,
        condensation_risk=True,
        dew_point_spread_c=1.2,
        min_dew_point_spread_c=2.5,
    )
    room_mold = MoldAssessment(
        rh_pct=69.0,
        max_rh_pct=62.0,
        condensation_risk=False,
        dew_point_spread_c=5.0,
        min_dew_point_spread_c=2.5,
    )
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            growbox_mold=tent_mold,
            lung_room_mold=room_mold,
            lung_room_subentry_id="  lung_1  ",
        ),
    )
    ctx = _make_widget_ctx(
        entities={
            ("condensation_risk", None): "binary_sensor.tent_mold",
            ("lung_room_mold_risk", "lung_1"): "binary_sensor.room_mold",
        }
    )
    res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path="/kraut-control/lung-rooms",
    )
    _assert_all_match_schema(res, label="mold_both")
    assert [a["kind"] for a in res] == ["condensation_risk", "lung_room_mold_risk"]
    assert res[0]["entity_id"] == "binary_sensor.tent_mold"
    assert "navigation_path" not in res[0]
    assert "62.5% RH > max 55%" in res[0]["detail"]
    assert "Dew-point spread 1.2 °C < 2.5 °C" in res[0]["detail"]
    assert res[1]["entity_id"] == "binary_sensor.room_mold"
    assert res[1]["navigation_path"] == "/kraut-control/lung-rooms"
    assert res[1]["detail"] == "69.0% RH > max 62%"

    # Non-finite mold numbers degrade safely without raising, and blank lung subentry skips room.
    nan_mold = MoldAssessment(
        rh_pct=float("nan"),
        max_rh_pct=float("inf"),
        condensation_risk=True,
        dew_point_spread_c=float("nan"),
        min_dew_point_spread_c=float("-inf"),
    )
    for bad_lung_sid in (None, "", "   "):
        _patch_snapshot(
            monkeypatch,
            GrowboxAlertSnapshot(
                growbox_mold=nan_mold,
                lung_room_mold=room_mold,
                lung_room_subentry_id=bad_lung_sid,
            ),
        )
        res_bad = build_active_growbox_alerts(
            ctx,
            data=None,
            tent_nav_path=None,
            devices_path=None,
            journal_path=None,
            lung_room_path="/kraut-control/lung-rooms",
        )
        _assert_all_match_schema(res_bad, label="mold_nan_and_blank_lung_sid")
        assert [a["kind"] for a in res_bad] == ["condensation_risk"]
        assert res_bad[0]["detail"] == ""


# ---------------------------------------------------------------------------
# Irrigation lockouts & grouped zone warnings
# ---------------------------------------------------------------------------


def test_irrigation_lockouts_dedup_blank_fields_and_nav_paths(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Lockouts deduplicate by normalized subentry ID and sanitize blank labels/keys."""
    snap = GrowboxAlertSnapshot(
        irrigation_lockouts=(
            IrrigationLockoutAlert("z1", "  Coco Drip  ", " locked_leak "),
            IrrigationLockoutAlert(" z1 ", "Duplicate Zone", "locked_daily_cap"),
            IrrigationLockoutAlert("z2", "   ", "   "),
            IrrigationLockoutAlert("   ", "Manual Bed", "custom_lockout"),
        )
    )
    _patch_snapshot(monkeypatch, snap)
    ctx = _make_widget_ctx(
        entities={
            ("irrigation_lockout", "z1"): "binary_sensor.z1_lock",
            ("irrigation_lockout", "z2"): "binary_sensor.z2_lock",
        }
    )
    res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res, label="irrigation_lockouts")
    assert len(res) == 3

    assert res[0]["title"] == "Irrigation safety lockout · Coco Drip"
    assert res[0]["detail"]
    assert res[0]["entity_id"] == "binary_sensor.z1_lock"
    assert res[0]["navigation_path"] == "/kraut-control/tent"

    assert res[1]["title"] == "Irrigation safety lockout"
    assert res[1]["detail"] == ""
    assert res[1]["entity_id"] == "binary_sensor.z2_lock"

    assert res[2]["title"] == "Irrigation safety lockout · Manual Bed"
    assert res[2]["detail"] == "custom_lockout"
    assert res[2]["entity_id"] is None


def test_grouped_zone_alerts_single_multi_dedup_blank_names_and_entity_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Grouped zone warnings deduplicate zones/names and resolve the first enabled entity."""
    ctx = _make_widget_ctx(
        entities={
            ("irrigation_status", "z2"): "sensor.z2_status",
            ("reservoir_nutrient_drift", "z1"): "binary_sensor.z1_drift",
        }
    )

    # Duplicate refs for the same zone collapse into single-zone format; blank name omits suffix.
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            leak_sensor_unavailable_zones=(
                IrrigationZoneAlertRef("z1", "   "),
                IrrigationZoneAlertRef(" z1 ", "Ignored Dup"),
            ),
            reservoir_drift_zones=(IrrigationZoneAlertRef("z1", "  Drip A  "),),
        ),
    )
    single_res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(single_res, label="grouped_single")
    assert len(single_res) == 2
    assert single_res[0]["kind"] == "leak_sensor_unavailable"
    assert single_res[0]["title"] == "Leak sensor offline"
    assert single_res[0]["entity_id"] is None
    assert "navigation_path" not in single_res[0]
    assert single_res[1]["kind"] == "reservoir_nutrient_drift"
    assert single_res[1]["title"] == "Reservoir EC/pH/temp drift · Drip A"
    assert single_res[1]["entity_id"] == "binary_sensor.z1_drift"

    # Multi-zone: skips disabled z1 & blank sid to pick z2's entity; deduplicates repeated names.
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            leak_sensor_unavailable_zones=(
                IrrigationZoneAlertRef("   ", "  Bed A  "),
                IrrigationZoneAlertRef("z1", "Bed A"),
                IrrigationZoneAlertRef("z2", "  Bed B  "),
            ),
            reservoir_drift_zones=(
                IrrigationZoneAlertRef("z_missing_1", "   "),
                IrrigationZoneAlertRef("z_missing_2", ""),
            ),
        ),
    )
    multi_res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(multi_res, label="grouped_multi")
    assert len(multi_res) == 2
    assert multi_res[0]["title"] == "Leak sensor offline"
    assert multi_res[0]["detail"].startswith("Bed A, Bed B · ")
    assert multi_res[0]["entity_id"] == "sensor.z2_status"
    assert multi_res[0]["navigation_path"] == "/kraut-control/tent"

    # All-blank multi-zone names emit base detail alone without leading separator.
    assert multi_res[1]["title"] == "Reservoir EC/pH/temp drift"
    assert not multi_res[1]["detail"].startswith("·")
    assert multi_res[1]["entity_id"] is None

    # Direct helper check: empty base_detail omits trailing separator cleanly.
    direct = _build_grouped_zone_alert(
        ctx,
        kind="leak_sensor_unavailable",
        entity_key="irrigation_status",
        base_title="Leak sensor offline",
        base_detail="   ",
        zones=(
            IrrigationZoneAlertRef("z1", "Bed 1"),
            IrrigationZoneAlertRef("z2", "Bed 2"),
        ),
        navigation_path=None,
    )
    assert direct is not None
    assert direct["detail"] == "Bed 1, Bed 2"
    assert_matches_typeddict(direct, OverviewAlertItem, label="grouped_empty_detail")


# ---------------------------------------------------------------------------
# Sensor degraded alert
# ---------------------------------------------------------------------------


def test_sensor_degraded_alert_with_and_without_devices_path(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Sensor-degraded warning routes to ``devices_path`` when available and omits it otherwise."""
    _patch_snapshot(monkeypatch, GrowboxAlertSnapshot(sensor_degraded=True))
    ctx = _make_widget_ctx(entities={("sensor_degraded", None): "binary_sensor.tent_degraded"})

    with_path = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path="/kraut-control/tent-devices",
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(with_path, label="sensor_degraded_with_path")
    assert with_path == [
        {
            "kind": "sensor_degraded",
            "severity": "warning",
            "title": "Sensor fusion degraded",
            "detail": "",
            "entity_id": "binary_sensor.tent_degraded",
            "navigation_path": "/kraut-control/tent-devices",
        }
    ]

    without_path = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(without_path, label="sensor_degraded_without_path")
    assert "navigation_path" not in without_path[0]


def test_sensor_degraded_alert_detail_includes_plausibility_and_fault_reasons(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Sensor-degraded alert detail surfaces affected sensor names and localized reasons."""
    from typing import Any

    from custom_components.kraut_control.coordinator.read_models import DeviceFaultAlertItem
    from custom_components.kraut_control.engine.models import SensorPlausibilityFault, ZoneKind

    # 1) Plausibility fault from coordinator data (EN & DE) + non-overlapping stale sensor item.
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            sensor_degraded=True,
            device_fault_items=(
                DeviceFaultAlertItem(
                    entity_id="sensor.tent_rh_2",
                    name="Tent RH 2",
                    reasons=("sensor_saturated_rh",),
                ),
                DeviceFaultAlertItem(
                    entity_id="sensor.tent_temp_2",
                    name="Tent Temp 2",
                    reasons=("sensor_stale",),
                ),
                DeviceFaultAlertItem(
                    entity_id="fan.tent_exhaust",
                    name="Exhaust",
                    reasons=("actuator_unavailable",),
                ),
            ),
        ),
    )
    fake_data = SimpleNamespace(
        sensor_plausibility_faults=(
            SensorPlausibilityFault(
                sensor_id=" ",
                metric="rh",
                kind="saturated_rh",
                zone=ZoneKind.GROWBOX,
            ),
            SensorPlausibilityFault(
                sensor_id="sensor.tent_rh_2",
                metric="rh",
                kind="saturated_rh",
                zone=ZoneKind.GROWBOX,
                raw_value=100.0,
            ),
            SensorPlausibilityFault(
                sensor_id="sensor.tent_rh_2",
                metric="rh",
                kind="saturated_rh",
                zone=ZoneKind.GROWBOX,
                raw_value=100.0,
            ),
        )
    )
    hass_stub = SimpleNamespace(
        states=SimpleNamespace(
            get=lambda eid: (
                SimpleNamespace(attributes={"friendly_name": "Tent RH 2"})
                if eid == "sensor.tent_rh_2"
                else None
            )
        )
    )
    ctx_en = _make_widget_ctx(
        language="en",
        entities={("sensor_degraded", None): "binary_sensor.tent_degraded"},
    )
    ctx_en = WidgetContext(
        hass=cast(Any, hass_stub),
        language="en",
        entry=ctx_en.entry,
        coordinator=ctx_en.coordinator,
        growbox=ctx_en.growbox,
        loaded_entries=ctx_en.loaded_entries,
        entity_reg=ctx_en.entity_reg,
        entity_map=ctx_en.entity_map,
    )
    res_en = build_active_growbox_alerts(
        ctx_en,
        data=cast(Any, fake_data),
        tent_nav_path=None,
        devices_path="/kraut-control/tent-devices",
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res_en, label="sensor_degraded_detail_en")
    assert len(res_en) == 1
    assert "Tent RH 2" in res_en[0]["detail"]
    assert "saturated" in res_en[0]["detail"].lower()
    assert "Tent Temp 2" in res_en[0]["detail"]
    assert "stale" in res_en[0]["detail"].lower()

    ctx_de = WidgetContext(
        hass=cast(Any, hass_stub),
        language="de",
        entry=ctx_en.entry,
        coordinator=ctx_en.coordinator,
        growbox=ctx_en.growbox,
        loaded_entries=ctx_en.loaded_entries,
        entity_reg=ctx_en.entity_reg,
        entity_map=ctx_en.entity_map,
    )
    res_de = build_active_growbox_alerts(
        ctx_de,
        data=cast(Any, fake_data),
        tent_nav_path=None,
        devices_path="/kraut-control/tent-devices",
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res_de, label="sensor_degraded_detail_de")
    assert "Tent RH 2" in res_de[0]["detail"]
    assert "gesättigt" in res_de[0]["detail"]
    assert "Tent Temp 2" in res_de[0]["detail"]


# ---------------------------------------------------------------------------
# Curing burp alerts (single-jar, multi-jar, non-finite/negative/overflow)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_rh",
    [
        None,
        float("nan"),
        float("inf"),
        float("-inf"),
        -0.1,
        -15.0,
        cast(float, True),
        cast(float, False),
        cast(float, 10**400),
        cast(float, -(10**400)),
    ],
)
def test_curing_burp_single_jar_rejects_invalid_rh_without_crashing(
    monkeypatch: pytest.MonkeyPatch,
    bad_rh: float | None,
) -> None:
    """Invalid, negative, bool, or overflow curing RH omits detail cleanly while still alerting."""
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            curing_burp_jars=(CuringBurpAlertJar("j1", "Jar Alpha", bad_rh, 64.0),)
        ),
    )
    ctx = _make_widget_ctx(entities={("curing_burp_needed", "j1"): "binary_sensor.jar1_burp"})
    res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res, label="burp_bad_rh")
    assert len(res) == 1
    assert res[0]["title"] == "Burp needed · Jar Alpha"
    assert res[0]["detail"] == ""
    assert res[0]["entity_id"] == "binary_sensor.jar1_burp"


@pytest.mark.parametrize(
    "bad_threshold",
    [
        float("nan"),
        float("inf"),
        float("-inf"),
        -5.0,
        cast(float, True),
        cast(float, False),
        cast(float, 10**400),
        cast(float, -(10**400)),
    ],
)
def test_curing_burp_single_jar_invalid_threshold_falls_back_to_rh_percent(
    monkeypatch: pytest.MonkeyPatch,
    bad_threshold: float,
) -> None:
    """Valid RH with corrupt threshold degrades cleanly to the localized RH percentage."""
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            curing_burp_jars=(CuringBurpAlertJar("j1", "Jar Alpha", 66.5, bad_threshold),)
        ),
    )
    ctx_en = _make_widget_ctx(language="en")
    res_en = build_active_growbox_alerts(
        ctx_en,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res_en, label="burp_bad_threshold_en")
    assert res_en[0]["detail"] == "66.5%"

    ctx_de = _make_widget_ctx(language="de")
    res_de = build_active_growbox_alerts(
        ctx_de,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    assert res_de[0]["detail"] == "66,5\u00a0%"


def test_curing_burp_single_and_multi_jar_formatting_dedup_and_entity_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Curing burp handles -0.0, duplicate jars, mixed missing fields, and entity fallback."""
    # Single jar with -0.0 normalization, blank name, and duplicate subentry collapsed to 1 jar.
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            curing_burp_jars=(
                CuringBurpAlertJar("j1", "   ", -0.0, -0.0),
                CuringBurpAlertJar(" j1 ", "Dup Jar", 70.0, 64.0),
            )
        ),
    )
    ctx_single = _make_widget_ctx(language="en")
    res_single = build_active_growbox_alerts(
        ctx_single,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res_single, label="burp_single_neg_zero")
    assert res_single[0]["title"] == "Burp needed"
    assert res_single[0]["detail"] == "0.0% RH ≥ 0%"

    # Multi-jar: name+RH, RH-only, name-only (NaN/negative/overflow), and empty/None skipped;
    # first enabled entity across jars wins (j1 disabled, j2 enabled).
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            curing_burp_jars=(
                CuringBurpAlertJar("j1", "  Jar 1  ", 66.2, 64.0),
                CuringBurpAlertJar("j2", "   ", 65.4, 64.0),
                CuringBurpAlertJar("j3", "Jar 3", float("nan"), 64.0),
                CuringBurpAlertJar("j4", "Jar 4", -3.0, 64.0),
                CuringBurpAlertJar("j5", "   ", cast(float, 10**400), 64.0),
            )
        ),
    )
    ctx_multi = _make_widget_ctx(
        language="de",
        entities={("curing_burp_needed", "j2"): "binary_sensor.jar2_burp"},
    )
    res_multi = build_active_growbox_alerts(
        ctx_multi,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
    )
    _assert_all_match_schema(res_multi, label="burp_multi_de")
    assert len(res_multi) == 1
    assert res_multi[0]["title"] == "Lüften nötig · 5 Gläser"
    assert res_multi[0]["detail"] == "Jar 1 (66,2\u00a0%) · 65,4\u00a0% · Jar 3 · Jar 4"
    assert res_multi[0]["entity_id"] == "binary_sensor.jar2_burp"
    assert res_multi[0]["navigation_path"] == "/kraut-control/tent"


# ---------------------------------------------------------------------------
# Carbon filter replace alert (warning/error & invalid numerics)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("wear_hours", "max_hours", "wear_pct"),
    [
        (float("nan"), 8000.0, 97.0),
        (float("inf"), 8000.0, 97.0),
        (-10.0, 8000.0, 97.0),
        (cast(float, True), 8000.0, 97.0),
        (cast(float, 10**400), 8000.0, 97.0),
        (7800.0, 0.0, 97.5),
        (7800.0, -8000.0, 97.5),
        (7800.0, float("nan"), 97.5),
        (7800.0, cast(float, 10**400), 97.5),
        (7800.0, 8000.0, float("nan")),
        (7800.0, 8000.0, float("inf")),
        (7800.0, 8000.0, -5.0),
        (7800.0, 8000.0, cast(float, True)),
        (7800.0, 8000.0, cast(float, 10**400)),
    ],
)
def test_carbon_filter_alert_ignores_non_finite_negative_zero_and_overflow_values(
    monkeypatch: pytest.MonkeyPatch,
    wear_hours: float,
    max_hours: float,
    wear_pct: float,
) -> None:
    """Corrupt AKF wear numerics keep the alert fail-safe with empty detail and zero crashes."""
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            carbon_filter_replace=CarbonFilterWear(
                wear_hours=wear_hours,
                max_hours=max_hours,
                wear_pct=wear_pct,
                status="replace",
            )
        ),
    )
    ctx = _make_widget_ctx(entities={("carbon_filter_wear_hours", None): "sensor.akf_wear"})
    res = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path="/kraut-control/tent-journal",
        lung_room_path=None,
    )
    _assert_all_match_schema(res, label="akf_corrupt")
    assert len(res) == 1
    assert res[0]["kind"] == "carbon_filter_replace"
    assert res[0]["severity"] == "warning"
    assert res[0]["detail"] == ""
    assert res[0]["entity_id"] == "sensor.akf_wear"
    assert res[0]["navigation_path"] == "/kraut-control/tent-journal"


# ---------------------------------------------------------------------------
# Deterministic ordering across all 10 alert kinds & Overview/Cockpit contracts
# ---------------------------------------------------------------------------


def test_deterministic_ordering_all_ten_alert_kinds_and_schema_contract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """All 10 alert kinds emit in deterministic priority/severity order and satisfy schema."""

    def _full_snapshot(akf_wear: CarbonFilterWear) -> GrowboxAlertSnapshot:
        return GrowboxAlertSnapshot(
            light_leak_codes=frozenset({"flowering_dark_period_light_on"}),
            device_fault_reasons=("actuator_unavailable",),
            growbox_mold=MoldAssessment(64.0, 55.0, True, 1.5, 2.5),
            lung_room_mold=MoldAssessment(68.0, 62.0, False, 4.0, 2.5),
            lung_room_subentry_id="lung_1",
            irrigation_lockouts=(IrrigationLockoutAlert("z1", "Zone A", "locked_leak"),),
            leak_sensor_unavailable_zones=(IrrigationZoneAlertRef("z2", "Zone B"),),
            reservoir_drift_zones=(IrrigationZoneAlertRef("z2", "Zone B"),),
            sensor_degraded=True,
            curing_burp_jars=(CuringBurpAlertJar("j1", "Jar 1", 66.0, 64.0),),
            carbon_filter_replace=akf_wear,
        )

    ctx = _make_widget_ctx(
        language="en",
        entities={
            ("dark_period_light_leak", None): "binary_sensor.leak",
            ("device_fault", None): "binary_sensor.fault",
            ("condensation_risk", None): "binary_sensor.mold",
            ("lung_room_mold_risk", "lung_1"): "binary_sensor.room_mold",
            ("irrigation_lockout", "z1"): "binary_sensor.z1_lock",
            ("irrigation_status", "z2"): "sensor.z2_status",
            ("reservoir_nutrient_drift", "z2"): "binary_sensor.z2_drift",
            ("sensor_degraded", None): "binary_sensor.degraded",
            ("curing_burp_needed", "j1"): "binary_sensor.j1_burp",
            ("carbon_filter_wear_hours", None): "sensor.akf_wear",
        },
    )

    # 1) Warning-level AKF (95–99%): 5 errors followed by 5 warnings in canonical order.
    _patch_snapshot(monkeypatch, _full_snapshot(CarbonFilterWear(7968.0, 8000.0, 99.6, "replace")))
    overview_alerts = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path="/kraut-control/tent",
        devices_path="/kraut-control/tent-devices",
        journal_path="/kraut-control/tent-journal",
        lung_room_path="/kraut-control/lung-rooms",
    )
    _assert_all_match_schema(overview_alerts, label="all_10_overview_warn_akf")
    assert [a["kind"] for a in overview_alerts] == [
        "dark_period_light_leak",
        "device_fault",
        "condensation_risk",
        "lung_room_mold_risk",
        "irrigation_lockout",
        "leak_sensor_unavailable",
        "reservoir_nutrient_drift",
        "sensor_degraded",
        "curing_burp_needed",
        "carbon_filter_replace",
    ]
    assert [a["severity"] for a in overview_alerts] == ["error"] * 5 + ["warning"] * 5
    by_kind = {a["kind"]: a for a in overview_alerts}
    assert "navigation_path" not in by_kind["dark_period_light_leak"]
    assert "navigation_path" not in by_kind["condensation_risk"]
    assert by_kind["device_fault"]["navigation_path"] == "/kraut-control/tent-devices"
    assert by_kind["sensor_degraded"]["navigation_path"] == "/kraut-control/tent-devices"
    assert by_kind["lung_room_mold_risk"]["navigation_path"] == "/kraut-control/lung-rooms"
    assert by_kind["carbon_filter_replace"]["navigation_path"] == "/kraut-control/tent-journal"
    for tent_local in (
        "irrigation_lockout",
        "leak_sensor_unavailable",
        "reservoir_nutrient_drift",
        "curing_burp_needed",
    ):
        assert by_kind[tent_local]["navigation_path"] == "/kraut-control/tent"

    # 2) Overdue AKF (>= 100%) promotes carbon_filter_replace ahead of warnings;
    #    Cockpit mode (tent_nav_path=None) omits navigation_path on local tent alerts.
    _patch_snapshot(monkeypatch, _full_snapshot(CarbonFilterWear(8160.0, 8000.0, 102.0, "replace")))
    cockpit_alerts = build_active_growbox_alerts(
        ctx,
        data=None,
        tent_nav_path=None,
        devices_path="/kraut-control/tent-devices",
        journal_path="/kraut-control/tent-journal",
        lung_room_path="/kraut-control/lung-rooms",
    )
    _assert_all_match_schema(cockpit_alerts, label="all_10_cockpit_err_akf")
    assert [a["kind"] for a in cockpit_alerts] == [
        "dark_period_light_leak",
        "device_fault",
        "condensation_risk",
        "lung_room_mold_risk",
        "irrigation_lockout",
        "carbon_filter_replace",
        "leak_sensor_unavailable",
        "reservoir_nutrient_drift",
        "sensor_degraded",
        "curing_burp_needed",
    ]
    assert [a["severity"] for a in cockpit_alerts] == ["error"] * 6 + ["warning"] * 4
    cockpit_by_kind = {a["kind"]: a for a in cockpit_alerts}
    for local_kind in (
        "dark_period_light_leak",
        "condensation_risk",
        "irrigation_lockout",
        "leak_sensor_unavailable",
        "reservoir_nutrient_drift",
        "curing_burp_needed",
    ):
        assert "navigation_path" not in cockpit_by_kind[local_kind]


# ---------------------------------------------------------------------------
# Language normalization & custom/partial/malformed label overrides
# ---------------------------------------------------------------------------


def test_custom_partial_and_malformed_label_overrides_and_language_tags(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Partial/blank/broken caller label dicts and non-canonical locales degrade gracefully."""
    # Single jar + AKF with partial status/overview dicts and malformed format templates.
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            curing_burp_jars=(CuringBurpAlertJar("j1", "Jar 1", 66.0, 64.0),),
            carbon_filter_replace=CarbonFilterWear(7800.0, 8000.0, 97.5, "replace"),
        ),
    )
    ctx_de = _make_widget_ctx(language="DE_CH")
    res_broken_single = build_active_growbox_alerts(
        ctx_de,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
        status_labels={
            "alert_curing_burp_needed": "  Custom Burp  ",
            "alert_carbon_filter_replace": "   ",
        },
        overview_labels={
            "alert_detail_curing_burp": "{missing_key}",
            "alert_detail_carbon_filter_replace": "{unclosed",
        },
    )
    _assert_all_match_schema(res_broken_single, label="custom_broken_single")
    assert res_broken_single[0]["title"] == "Custom Burp · Jar 1"
    assert res_broken_single[0]["detail"] == ""
    assert res_broken_single[1]["title"] == "Aktivkohlefilter wechseln"
    assert res_broken_single[1]["detail"] == ""

    # Multi-jar with positional IndexError template falls back cleanly to bare base title.
    _patch_snapshot(
        monkeypatch,
        GrowboxAlertSnapshot(
            curing_burp_jars=(
                CuringBurpAlertJar("j1", "Jar 1", 66.0, 64.0),
                CuringBurpAlertJar("j2", "Jar 2", 65.5, 64.0),
            )
        ),
    )
    ctx_fallback = _make_widget_ctx(language="fr")
    res_broken_multi = build_active_growbox_alerts(
        ctx_fallback,
        data=None,
        tent_nav_path=None,
        devices_path=None,
        journal_path=None,
        lung_room_path=None,
        status_labels={},
        overview_labels={"alert_curing_burp_plural": "{0} jars"},
    )
    _assert_all_match_schema(res_broken_multi, label="custom_broken_multi")
    assert res_broken_multi[0]["title"] == "Burp needed"
    assert res_broken_multi[0]["detail"] == "Jar 1 (66.0%) · Jar 2 (65.5%)"
