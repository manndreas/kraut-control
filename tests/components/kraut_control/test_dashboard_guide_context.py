"""Unit tests for Field Guide context, telemetry, entity, and payload builders."""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util.yaml import dump as yaml_dump
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_NAME,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_INITIAL_PHASE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_PULSE_SECONDS,
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine.models import (
    ActionHintState,
    EffectivePhaseTargets,
    GrowthPhase,
    PersistentCounters,
    RangeBand,
    SubstrateType,
    UnmetDemandCounters,
    ZoneEnvironment,
    ZoneKind,
)
from custom_components.kraut_control.engine.profiles import resolve_effective_targets
from custom_components.kraut_control.frontend.dashboard.common import (
    _active_coordinator,
    _strict_bool,
)
from custom_components.kraut_control.frontend.dashboard.guide_context import (
    _build_field_guide_kwargs,
    _build_tent_guide_context,
    _build_tent_guide_targets,
    _collect_jar_guide_entities,
    _collect_tent_guide_entities,
    _collect_zone_guide_entities,
    _entry_curing_burps,
    _entry_custom_recipe_name,
    _entry_effective_targets,
    _entry_guide_deviations,
    _entry_irrigation_pulses,
    _entry_live_telemetry,
    _entry_substrates,
    _finite_band,
    _finite_float,
    _latest_ai_check_summary,
    _parse_substrate,
    _round_float,
    _show_field_guide_for_entry,
    _subentry_label,
    build_field_guide_payload,
)
from custom_components.kraut_control.frontend.field_guide import build_field_guide_card_config
from custom_components.kraut_control.frontend.schemas import (
    FieldGuideConfig,
    LastAiCheckInfo,
    TentContext,
    TentEntities,
    TentJarEntityRef,
    TentTargets,
    TentZoneEntityRef,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.persistence import AiJournalMetadata, RunJournalEntry

from ._helpers import assert_matches_typeddict, make_growbox_entry

_DEFAULT_RUNTIME_SENTINEL: object = object()


def _is_negative_zero(value: object) -> bool:
    """Return True only for IEEE-754 ``-0.0``."""
    return isinstance(value, float) and value == 0.0 and math.copysign(1.0, value) < 0.0


def _assert_no_negative_zero(value: object, *, path: str = "root") -> None:
    """Recursively assert that no nested float equals IEEE-754 ``-0.0``."""
    assert not _is_negative_zero(value), f"Found negative zero at {path}"
    if isinstance(value, Mapping):
        for k, v in value.items():
            _assert_no_negative_zero(v, path=f"{path}.{k}")
    elif isinstance(value, (list, tuple)):
        for idx, item in enumerate(value):
            _assert_no_negative_zero(item, path=f"{path}[{idx}]")


def _assert_strict_json_safe(payload: object) -> None:
    """Verify ``payload`` serializes with ``allow_nan=False`` and contains no ``-0.0``."""
    json.dumps(payload, allow_nan=False)
    _assert_no_negative_zero(payload)


def _make_subentry(
    subentry_type: str,
    *,
    subentry_id: str,
    title: str = "",
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Create a typed ``ConfigSubentry`` stub for guide context tests."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data or {})),
        subentry_type=subentry_type,
        title=title,
        unique_id=subentry_id or None,
        subentry_id=subentry_id,
    )


def _make_tick_data(
    *,
    growbox: ZoneEnvironment | None = None,
    lung_room: ZoneEnvironment | None = None,
    counters: PersistentCounters | None = None,
) -> SimpleNamespace:
    """Build a minimal coordinator ``data`` stub carrying snapshot zones and result counters."""
    gb = growbox or ZoneEnvironment(
        zone=ZoneKind.GROWBOX,
        temperature_c=None,
        relative_humidity_pct=None,
    )
    return SimpleNamespace(
        snapshot=SimpleNamespace(growbox=gb, lung_room=lung_room),
        result=SimpleNamespace(counters=counters or PersistentCounters()),
    )


def _make_runtime_data(
    *,
    is_unloading: bool = False,
    active_phase: GrowthPhase = GrowthPhase.EARLY_FLOWER,
    custom_recipe_subentry_id: str | None = None,
    custom_recipes: Mapping[str, ConfigSubentry] | None = None,
    irrigation_zones: tuple[ConfigSubentry, ...] = (),
    curing_containers: tuple[ConfigSubentry, ...] = (),
    lung_room_subentry: ConfigSubentry | None = None,
    data: object = None,
    stored_counters: PersistentCounters | None = None,
    journal: list[RunJournalEntry] | None = None,
    effective_targets: EffectivePhaseTargets | None = None,
    lights_on: object = True,
    camera_block_key: str | None = None,
    entry_ref: object = None,
) -> KrautControlRuntimeData:
    """Build ``KrautControlRuntimeData`` backed by a configurable coordinator stub."""
    targets = effective_targets or resolve_effective_targets(active_phase)
    stored_state = SimpleNamespace(
        active_phase=active_phase,
        custom_recipe_subentry_id=custom_recipe_subentry_id,
        counters=stored_counters or PersistentCounters(),
        current_run_journal=list(journal) if journal is not None else [],
        run_history=[],
    )
    coord = SimpleNamespace(
        entry=entry_ref,
        is_unloading=is_unloading,
        data=data,
        stored_state=stored_state,
        custom_recipe_subentries=dict(custom_recipes or {}),
        irrigation_zone_subentries=irrigation_zones,
        curing_container_subentries=curing_containers,
        lung_room_subentry=lung_room_subentry,
        adapters={},
        room_adapters={},
        room_key=None,
        build_effective_targets=lambda: targets,
        is_currently_lights_on=lambda: lights_on,
        camera_capture_block_key=lambda: camera_block_key,
    )
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, stored_state),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, coord),
    )


def _make_entry(
    hass: HomeAssistant,
    *,
    entry_id: str = "01GUIDECTX00000000001",
    name: str = "Guide Tent",
    state: ConfigEntryState = ConfigEntryState.LOADED,
    disabled_by: ConfigEntryDisabler | None = None,
    runtime_data: object = _DEFAULT_RUNTIME_SENTINEL,
    options: Mapping[str, object] | None = None,
    extra_data: Mapping[str, object] | None = None,
    carbon_filter_installed: bool = True,
    genetics_type: str = "photoperiod",
    initial_phase: str = "early_flower",
    add_to_hass: bool = True,
) -> KrautControlConfigEntry:
    """Create a synthetic growbox entry with controlled state and runtime data."""
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"uid_{entry_id.strip() or 'blank'}",
        name=name,
        genetics_type=genetics_type,
        initial_phase=initial_phase,
        carbon_filter_installed=carbon_filter_installed,
        extra_data=extra_data,
        options=options,
    )
    if add_to_hass:
        entry.add_to_hass(hass)
        entry.mock_state(hass, state)
    else:
        object.__setattr__(entry, "state", state)
    object.__setattr__(entry, "disabled_by", disabled_by)
    if runtime_data is _DEFAULT_RUNTIME_SENTINEL:
        rt = _make_runtime_data(entry_ref=entry)
        entry.runtime_data = rt
    elif runtime_data is not None:
        entry.runtime_data = cast(Any, runtime_data)
        if isinstance(runtime_data, KrautControlRuntimeData):
            cast(Any, runtime_data.coordinator).entry = entry
    return cast(KrautControlConfigEntry, entry)


def _register_entity(
    entity_reg: er.EntityRegistry,
    *,
    entry: KrautControlConfigEntry,
    domain: str,
    key: str,
    subentry_id: str | None = None,
    disabled_by: er.RegistryEntryDisabler | None = None,
) -> er.RegistryEntry:
    """Register one KrautControl entity in HA's ``EntityRegistry``."""
    return entity_reg.async_get_or_create(
        domain,
        DOMAIN,
        entity_unique_id(entry.entry_id, key, subentry_id=subentry_id),
        config_entry=cast(MockConfigEntry, entry),
        disabled_by=disabled_by,
    )


# ---------------------------------------------------------------------------
# Active coordinator gate and primitive coercion helpers
# ---------------------------------------------------------------------------


def test_active_coordinator_and_primitive_coercion_helpers(hass: HomeAssistant) -> None:
    """Guard unloaded/disabled/unloading entries and normalize bools, floats, and labels."""
    not_loaded = _make_entry(hass, entry_id="01GC_NOTLOADED001", state=ConfigEntryState.NOT_LOADED)
    disabled = _make_entry(
        hass,
        entry_id="01GC_DISABLED0002",
        disabled_by=ConfigEntryDisabler.USER,
    )
    no_runtime = _make_entry(hass, entry_id="01GC_NORUNTIME003", runtime_data=None)
    foreign_rt = _make_entry(
        hass,
        entry_id="01GC_FOREIGNRT004",
        runtime_data=SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False)),
    )
    unloading = _make_entry(
        hass,
        entry_id="01GC_UNLOADING005",
        runtime_data=_make_runtime_data(is_unloading=True),
    )
    active = _make_entry(hass, entry_id="01GC_ACTIVE000006")

    for inactive in (not_loaded, disabled, no_runtime, foreign_rt, unloading):
        assert _active_coordinator(inactive) is None
    assert _active_coordinator(active) is active.runtime_data.coordinator

    assert _strict_bool(True, False) is True
    assert _strict_bool(False, True) is False
    assert _strict_bool("false", True) is True
    assert _strict_bool(0, True) is True
    assert _strict_bool(None, False) is False

    assert not _is_negative_zero(_finite_float("-0.0", 5.0))
    assert _finite_float("-0.0", 5.0) == 0.0
    assert _finite_float(float("nan"), 12.5) == 12.5
    assert _finite_float(True, 12.5) == 12.5
    assert not _is_negative_zero(_round_float(-0.04, 1))
    assert _round_float(-0.04, 1) == 0.0

    assert _parse_substrate(SubstrateType.COCO_ROCKWOOL) is SubstrateType.COCO_ROCKWOOL
    assert _parse_substrate("  LIVING_SOIL  ") is SubstrateType.LIVING_SOIL
    assert _parse_substrate("unknown") is None
    assert _parse_substrate("   ") is None
    assert _parse_substrate(123) is None

    sub_data = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="z1",
        title="Fallback Title",
        data={CONF_ZONE_NAME: "  Primary Bed  "},
    )
    sub_none = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="z2",
        title="  Title Label  ",
        data={CONF_ZONE_NAME: None},
    )
    sub_blank = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="z3",
        title="   ",
        data={CONF_ZONE_NAME: "   "},
    )
    assert _subentry_label(sub_data, CONF_ZONE_NAME, fallback_id="z1") == "Primary Bed"
    assert _subentry_label(sub_none, CONF_ZONE_NAME, fallback_id="z2") == "Title Label"
    assert _subentry_label(sub_blank, CONF_ZONE_NAME, fallback_id="z3") == "z3"


# ---------------------------------------------------------------------------
# Entry-level option, substrate, recipe, pulse, and burp readers
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw_option", "expected"),
    [
        (True, True),
        (False, False),
        (None, True),
        ("false", True),
        (0, True),
        ("", True),
    ],
)
def test_show_field_guide_for_entry_uses_strict_bool(
    hass: HomeAssistant,
    raw_option: object,
    expected: bool,
) -> None:
    """Strict bool check treats non-bool values as DEFAULT_SHOW_FIELD_GUIDE (True)."""
    entry = _make_entry(
        hass,
        entry_id=f"01GC_SFG_{type(raw_option).__name__}_{raw_option}",
        options={CONF_SHOW_FIELD_GUIDE: raw_option},
    )
    assert _show_field_guide_for_entry(entry) is expected


def test_entry_substrates_recipes_pulses_and_burps_handle_inactive_and_malformed(
    hass: HomeAssistant,
) -> None:
    """Guard inactive entries, blank subentry IDs, None names, duplicates, and non-finite floats."""
    inactive = _make_entry(hass, entry_id="01GC_INACTIVE01", runtime_data=None)
    assert _entry_substrates(inactive) == []
    assert _entry_custom_recipe_name(inactive) is None
    assert _entry_irrigation_pulses(inactive) == []
    assert _entry_curing_burps(inactive) == []

    zones = (
        _make_subentry(
            SUBENTRY_TYPE_IRRIGATION_ZONE,
            subentry_id="   ",
            title="Blank ID",
            data={CONF_SUBSTRATE_TYPE: "coco_rockwool"},
        ),
        _make_subentry(
            SUBENTRY_TYPE_IRRIGATION_ZONE,
            subentry_id="z_unknown",
            title="Bad Sub",
            data={CONF_SUBSTRATE_TYPE: "hydro_invalid"},
        ),
        _make_subentry(
            SUBENTRY_TYPE_IRRIGATION_ZONE,
            subentry_id="z_coco_1",
            title="Title Zone 1",
            data={
                CONF_ZONE_NAME: None,
                CONF_SUBSTRATE_TYPE: "  COCO_ROCKWOOL  ",
                CONF_PULSE_SECONDS: float("nan"),
            },
        ),
        _make_subentry(
            SUBENTRY_TYPE_IRRIGATION_ZONE,
            subentry_id="z_coco_2",
            title="   ",
            data={
                CONF_ZONE_NAME: "   ",
                CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL,
                CONF_PULSE_SECONDS: "-0.0",
            },
        ),
        _make_subentry(
            SUBENTRY_TYPE_IRRIGATION_ZONE,
            subentry_id="z_living",
            title="Living",
            data={
                CONF_ZONE_NAME: "  Living Bed  ",
                CONF_SUBSTRATE_TYPE: "living_soil",
                CONF_PULSE_SECONDS: 28,
            },
        ),
    )
    jars = (
        _make_subentry(
            SUBENTRY_TYPE_CURING_CONTAINER,
            subentry_id="  ",
            title="Blank Jar",
            data={CONF_CONTAINER_NAME: "Ignored", CONF_BURP_ALERT_RH_PCT: 62.0},
        ),
        _make_subentry(
            SUBENTRY_TYPE_CURING_CONTAINER,
            subentry_id="jar_1",
            title="Jar Title",
            data={CONF_CONTAINER_NAME: None, CONF_BURP_ALERT_RH_PCT: float("inf")},
        ),
        _make_subentry(
            SUBENTRY_TYPE_CURING_CONTAINER,
            subentry_id="jar_2",
            title="   ",
            data={CONF_CONTAINER_NAME: "   ", CONF_BURP_ALERT_RH_PCT: "-0.0"},
        ),
    )
    recipe_ok = _make_subentry(
        SUBENTRY_TYPE_PHASE_RECIPE,
        subentry_id="rec_1",
        title="Fallback Recipe",
        data={CONF_RECIPE_NAME: "  Cool Bloom  "},
    )
    recipe_blank = _make_subentry(
        SUBENTRY_TYPE_PHASE_RECIPE,
        subentry_id="   ",
        title="   ",
        data={CONF_RECIPE_NAME: "   "},
    )

    entry = _make_entry(
        hass,
        entry_id="01GC_SUBS000001",
        runtime_data=_make_runtime_data(
            irrigation_zones=zones,
            curing_containers=jars,
            custom_recipe_subentry_id="  rec_1  ",
            custom_recipes={"rec_1": recipe_ok, "rec_blank": recipe_blank},
        ),
    )

    # Substrates are deduplicated in first-seen order.
    assert _entry_substrates(entry) == [SubstrateType.COCO_ROCKWOOL, SubstrateType.LIVING_SOIL]

    # Pulses never emit "None" or blank names and normalize NaN / -0.0.
    pulses = _entry_irrigation_pulses(entry)
    assert pulses == [
        ("Title Zone 1", SubstrateType.COCO_ROCKWOOL, float(DEFAULT_PULSE_SECONDS)),
        ("z_coco_2", SubstrateType.COCO_ROCKWOOL, 0.0),
        ("Living Bed", SubstrateType.LIVING_SOIL, 28.0),
    ]
    assert not _is_negative_zero(pulses[1][2])

    # Curing burps never emit "None" or blank names and normalize inf / -0.0.
    burps = _entry_curing_burps(entry)
    assert burps == [
        ("Jar Title", DEFAULT_CURING_JAR_BURP_RH_PCT),
        ("jar_2", 0.0),
    ]
    assert not _is_negative_zero(burps[1][1])

    # Custom recipe name handles trimmed valid ID, blank label, unknown ID, and None/blank ID.
    assert _entry_custom_recipe_name(entry) == "Cool Bloom"
    cast(Any, entry.runtime_data.coordinator.stored_state).custom_recipe_subentry_id = "rec_blank"
    assert _entry_custom_recipe_name(entry) is None
    cast(Any, entry.runtime_data.coordinator.stored_state).custom_recipe_subentry_id = "missing"
    assert _entry_custom_recipe_name(entry) is None
    cast(Any, entry.runtime_data.coordinator.stored_state).custom_recipe_subentry_id = "   "
    assert _entry_custom_recipe_name(entry) is None


# ---------------------------------------------------------------------------
# _entry_effective_targets & _entry_guide_deviations
# ---------------------------------------------------------------------------


def test_entry_effective_targets_and_deviations_fallback_and_strict_bools(
    hass: HomeAssistant,
) -> None:
    """Fallback safely on inactive entries and enforce strict booleans/floats in deviations."""
    unloaded_flower = _make_entry(
        hass,
        entry_id="01GC_EFF_UNL001",
        runtime_data=None,
        genetics_type="autoflower",
        extra_data={
            CONF_INITIAL_PHASE: "  LATE_FLOWER  ",
            CONF_CARBON_FILTER_INSTALLED: False,
        },
        options={
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            CONF_PROPAGATION_DOME_USED: True,
        },
    )
    eff_unloaded = _entry_effective_targets(unloaded_flower)
    assert eff_unloaded.phase is GrowthPhase.LATE_FLOWER
    assert eff_unloaded.hours_on == 20.0
    assert _entry_guide_deviations(unloaded_flower) == []

    # Non-string initial_phase and corrupt bool options fall back to safe defaults.
    unloaded_corrupt = _make_entry(
        hass,
        entry_id="01GC_EFF_CORR02",
        runtime_data=None,
        extra_data={
            CONF_INITIAL_PHASE: 999,
            CONF_CARBON_FILTER_INSTALLED: None,
        },
        options={
            CONF_AUTOFLOWER_HOURS_ON: float("nan"),
            CONF_PROPAGATION_DOME_USED: "true",
        },
    )
    eff_corrupt = _entry_effective_targets(unloaded_corrupt)
    assert eff_corrupt.phase is GrowthPhase.EARLY_VEG
    assert eff_corrupt.hours_on == 18.0

    # Active entry delegates to coordinator.build_effective_targets() and avoids false deviations
    # when stored bool/float options are corrupt.
    default_targets = resolve_effective_targets(GrowthPhase.SEEDLING, carbon_filter_installed=True)
    active_clean = _make_entry(
        hass,
        entry_id="01GC_DEV_CLEAN3",
        extra_data={CONF_CARBON_FILTER_INSTALLED: None},
        options={
            CONF_PROPAGATION_DOME_USED: "true",
            CONF_DAY_LEAF_TEMP_OFFSET_C: float("nan"),
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: True,
        },
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.SEEDLING,
            effective_targets=default_targets,
        ),
    )
    assert _entry_effective_targets(active_clean) is default_targets
    assert _entry_guide_deviations(active_clean) == []

    # Real option override surfaces expected deviation.
    active_override = _make_entry(
        hass,
        entry_id="01GC_DEV_OVER04",
        options={CONF_DAY_LEAF_TEMP_OFFSET_C: -2.5},
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_FLOWER,
            effective_targets=resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
        ),
    )
    devs = _entry_guide_deviations(active_override)
    assert [d["key"] for d in devs] == ["leaf_temp_offset"]


# ---------------------------------------------------------------------------
# _entry_live_telemetry
# ---------------------------------------------------------------------------


def test_entry_live_telemetry_cold_boot_non_finite_neg_zero_and_offsets(
    hass: HomeAssistant,
) -> None:
    """Handle cold boot, NaN/inf/overflow, -0.0 normalization, day/night fallback, and lung room."""
    assert (
        _entry_live_telemetry(_make_entry(hass, entry_id="01GC_TEL_INACT1", runtime_data=None))
        is None
    )
    cold = _make_entry(
        hass,
        entry_id="01GC_TEL_COLD02",
        runtime_data=_make_runtime_data(data=None),
    )
    assert _entry_live_telemetry(cold) is None

    # Full valid telemetry with measured leaf temperature, positive PPFD, and lung room.
    full = _make_entry(
        hass,
        entry_id="01GC_TEL_FULL03",
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_FLOWER,
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=25.04,
                    relative_humidity_pct=52.6,
                    leaf_temperature_c=23.54,
                    ppfd_umol=720.4,
                ),
                lung_room=ZoneEnvironment(
                    zone=ZoneKind.LUNG_ROOM,
                    temperature_c=20.46,
                    relative_humidity_pct=46.4,
                ),
            ),
        ),
    )
    live_full = _entry_live_telemetry(full)
    assert live_full == {
        "air_temp_c": 25.0,
        "rh_pct": 53,
        "leaf_offset_c": -1.5,
        "ppfd": 720,
        "hours_on": 12.0,
        "room_temp_c": 20.5,
        "room_rh_pct": 46,
    }
    _assert_strict_json_safe(live_full)

    # Leaf delta rounding to -0.0 and lung-room temp rounding to -0.0 normalize to +0.0.
    neg_zero = _make_entry(
        hass,
        entry_id="01GC_TEL_NEGZ04",
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.DRYING,
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=-0.04,
                    relative_humidity_pct=60.0,
                    leaf_temperature_c=-0.07,
                    ppfd_umol=0.0,
                ),
                lung_room=ZoneEnvironment(
                    zone=ZoneKind.LUNG_ROOM,
                    temperature_c=-0.04,
                    relative_humidity_pct=None,
                ),
            ),
        ),
    )
    live_negz = _entry_live_telemetry(neg_zero)
    assert live_negz == {
        "air_temp_c": 0.0,
        "rh_pct": 60,
        "leaf_offset_c": 0.0,
        "room_temp_c": 0.0,
    }
    _assert_strict_json_safe(live_negz)

    # Non-finite values and overflowing leaf-air subtraction never crash and fall back cleanly.
    nan_targets = replace(
        resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
        hours_on=float("nan"),
    )
    corrupt_day = _make_entry(
        hass,
        entry_id="01GC_TEL_NAN005",
        options={CONF_DAY_LEAF_TEMP_OFFSET_C: -0.04},
        runtime_data=_make_runtime_data(
            effective_targets=nan_targets,
            lights_on=True,
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=-1e308,
                    relative_humidity_pct=float("inf"),
                    leaf_temperature_c=1e308,
                    ppfd_umol=float("inf"),
                ),
                lung_room=ZoneEnvironment(
                    zone=ZoneKind.LUNG_ROOM,
                    temperature_c=float("nan"),
                    relative_humidity_pct=float("-inf"),
                ),
            ),
        ),
    )
    live_corrupt_day = _entry_live_telemetry(corrupt_day)
    assert live_corrupt_day == {
        "air_temp_c": -1e308,
        "leaf_offset_c": 0.0,
    }
    _assert_strict_json_safe(live_corrupt_day)

    # Missing air temp + lights off (including non-bool truthy value) uses night leaf offset.
    night_only = _make_entry(
        hass,
        entry_id="01GC_TEL_NIGHT6",
        options={CONF_NIGHT_LEAF_TEMP_OFFSET_C: -0.5},
        runtime_data=_make_runtime_data(
            lights_on="yes",
            effective_targets=resolve_effective_targets(GrowthPhase.DRYING),
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=float("nan"),
                    relative_humidity_pct=None,
                    leaf_temperature_c=float("nan"),
                    ppfd_umol=-5.0,
                ),
                lung_room=None,
            ),
        ),
    )
    live_night = _entry_live_telemetry(night_only)
    assert live_night == {"leaf_offset_c": -0.5}
    _assert_strict_json_safe(live_night)


# ---------------------------------------------------------------------------
# Entity collectors (zones, jars, tent, external PPFD, lung room)
# ---------------------------------------------------------------------------


def test_entity_collectors_filter_inactive_disabled_blank_and_normalize_labels(
    hass: HomeAssistant,
) -> None:
    """Collect enabled tent/lung/zone/jar entities, honor disabled PPFD, and prevent 'None' names."""
    entity_reg = er.async_get(hass)

    inactive = _make_entry(hass, entry_id="01GC_ENT_INACT1", runtime_data=None)
    assert _collect_zone_guide_entities(entity_reg, inactive) == []
    assert _collect_jar_guide_entities(entity_reg, inactive) == []
    assert _collect_tent_guide_entities(entity_reg, inactive) == {}

    zone_blank = _make_subentry(SUBENTRY_TYPE_IRRIGATION_ZONE, subentry_id="  ", title="Blank")
    zone_empty = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="z_empty",
        title="No Probes",
        data={CONF_ZONE_NAME: "No Probes", CONF_SUBSTRATE_TYPE: "living_soil"},
    )
    zone_full = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="z_full",
        title="Title Fallback",
        data={CONF_ZONE_NAME: None, CONF_SUBSTRATE_TYPE: " COCO_ROCKWOOL "},
    )
    zone_bad_sub = _make_subentry(
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="z_bad_sub",
        title="   ",
        data={CONF_ZONE_NAME: "   ", CONF_SUBSTRATE_TYPE: None},
    )
    jar_blank = _make_subentry(SUBENTRY_TYPE_CURING_CONTAINER, subentry_id=" ", title="Blank")
    jar_missing = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_missing",
        title="No Sensor",
    )
    jar_ok = _make_subentry(
        SUBENTRY_TYPE_CURING_CONTAINER,
        subentry_id="jar_ok",
        title="Jar Title",
        data={CONF_CONTAINER_NAME: None, CONF_BURP_ALERT_RH_PCT: "-0.0"},
    )
    lung_ok = _make_subentry(SUBENTRY_TYPE_LUNG_ROOM, subentry_id="lr_1", title="Room")
    lung_blank = _make_subentry(SUBENTRY_TYPE_LUNG_ROOM, subentry_id="   ", title="Blank Room")

    # External registered PPFD entities: one enabled, one user-disabled.
    enabled_ppfd = entity_reg.async_get_or_create(
        "sensor",
        "test_ppfd",
        "ppfd_enabled",
        suggested_object_id="tent_ppfd_enabled",
    )
    disabled_ppfd = entity_reg.async_get_or_create(
        "sensor",
        "test_ppfd",
        "ppfd_disabled",
        suggested_object_id="tent_ppfd_disabled",
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    entry = _make_entry(
        hass,
        entry_id="01GC_ENT_FULL02",
        options={CONF_PPFD_SENSOR: f"  {enabled_ppfd.entity_id.upper()}  "},
        runtime_data=_make_runtime_data(
            irrigation_zones=(zone_blank, zone_empty, zone_full, zone_bad_sub),
            curing_containers=(jar_blank, jar_missing, jar_ok),
            lung_room_subentry=lung_ok,
        ),
    )

    status_e = _register_entity(entity_reg, entry=entry, domain="sensor", key="status")
    temp_e = _register_entity(entity_reg, entry=entry, domain="sensor", key="canopy_temperature")
    _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="canopy_humidity",
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    room_t = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="lung_room_temperature",
        subentry_id="lr_1",
    )
    vwc_e = _register_entity(
        entity_reg, entry=entry, domain="sensor", key="soil_moisture", subentry_id="z_full"
    )
    ec_e = _register_entity(
        entity_reg, entry=entry, domain="sensor", key="reservoir_ec", subentry_id="z_full"
    )
    ph_e = _register_entity(
        entity_reg, entry=entry, domain="sensor", key="reservoir_ph", subentry_id="z_full"
    )
    wt_e = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="reservoir_water_temperature",
        subentry_id="z_full",
    )
    vwc_bad = _register_entity(
        entity_reg, entry=entry, domain="sensor", key="soil_moisture", subentry_id="z_bad_sub"
    )
    jar_rh = _register_entity(
        entity_reg,
        entry=entry,
        domain="sensor",
        key="curing_jar_humidity",
        subentry_id="jar_ok",
    )

    zones = _collect_zone_guide_entities(entity_reg, entry)
    assert zones == [
        {
            "name": "Title Fallback",
            "substrate": "coco_rockwool",
            "vwc": vwc_e.entity_id,
            "ec": ec_e.entity_id,
            "ph": ph_e.entity_id,
            "water_temp": wt_e.entity_id,
        },
        {
            "name": "z_bad_sub",
            "substrate": "",
            "vwc": vwc_bad.entity_id,
        },
    ]
    for z in zones:
        assert_matches_typeddict(z, TentZoneEntityRef, label="zone_ref")

    jars = _collect_jar_guide_entities(entity_reg, entry)
    assert jars == [
        {
            "name": "Jar Title",
            "rh": jar_rh.entity_id,
            "burp_threshold": 0.0,
        }
    ]
    assert not _is_negative_zero(jars[0]["burp_threshold"])
    assert_matches_typeddict(jars[0], TentJarEntityRef, label="jar_ref")

    entities = _collect_tent_guide_entities(entity_reg, entry)
    assert entities == {
        "status": status_e.entity_id,
        "temp": temp_e.entity_id,
        "ppfd": enabled_ppfd.entity_id,
        "room_temp": room_t.entity_id,
        "zones": zones,
        "jars": jars,
    }
    assert_matches_typeddict(entities, TentEntities, label="tent_entities")

    # Disabled external PPFD sensor is omitted; blank lung_room_subentry ID is ignored cleanly.
    entry_disabled_ppfd = _make_entry(
        hass,
        entry_id="01GC_ENT_DIS003",
        options={CONF_PPFD_SENSOR: disabled_ppfd.entity_id},
        runtime_data=_make_runtime_data(lung_room_subentry=lung_blank),
    )
    assert _collect_tent_guide_entities(entity_reg, entry_disabled_ppfd) == {}

    # Unregistered external PPFD sensor passes through trimmed; blank PPFD is omitted.
    entry_unreg_ppfd = _make_entry(
        hass,
        entry_id="01GC_ENT_UNREG4",
        options={CONF_PPFD_SENSOR: "  sensor.external_unregistered_ppfd  "},
        runtime_data=_make_runtime_data(lung_room_subentry=None),
    )
    assert _collect_tent_guide_entities(entity_reg, entry_unreg_ppfd) == {
        "ppfd": "sensor.external_unregistered_ppfd"
    }

    entry_blank_ppfd = _make_entry(
        hass,
        entry_id="01GC_ENT_BLNK05",
        options={CONF_PPFD_SENSOR: "   "},
    )
    assert _collect_tent_guide_entities(entity_reg, entry_blank_ppfd) == {}


# ---------------------------------------------------------------------------
# _finite_band & _build_tent_guide_targets
# ---------------------------------------------------------------------------


def test_build_tent_guide_targets_guards_disabled_axes_non_finite_and_neg_zero() -> None:
    """Validate finite bands, disabled axes, NaN/inf omission, -0.0 normalization, and schema."""
    assert _finite_band(None) is None
    assert _finite_band(cast(Any, SimpleNamespace(low=float("nan"), high=24.0))) is None
    assert _finite_band(cast(Any, SimpleNamespace(low=20.0, high=float("inf")))) is None
    assert _finite_band(RangeBand(-0.0, 24.0)) == [0.0, 24.0]
    assert not _is_negative_zero(_finite_band(RangeBand(-0.0, 24.0)))
    assert _finite_band(RangeBand(400.4, 650.6), round_int=True) == [400, 651]

    # Full lit flowering targets match TentTargets cleanly.
    lit = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    lit_targets = _build_tent_guide_targets(lit)
    assert_matches_typeddict(lit_targets, TentTargets, label="lit_targets")
    _assert_strict_json_safe(lit_targets)
    assert lit_targets["day_temp_c"] == [lit.day_temp_c.low, lit.day_temp_c.high]
    assert lit.target_dli_mol_m2_d is not None
    assert lit_targets["dli"] == [lit.target_dli_mol_m2_d.low, lit.target_dli_mol_m2_d.high]
    assert isinstance(lit_targets["ppfd"], list) and len(lit_targets["ppfd"]) == 2

    # Disabled temp/RH axes and missing VPD/DLI/PPFD plus non-finite scalars stay JSON-safe.
    degraded = replace(
        lit,
        control_temperature=False,
        control_rh=False,
        effective_max_rh_pct=float("nan"),
        target_leaf_vpd_kpa=None,
        min_dew_point_spread_c=float("inf"),
        hours_on=float("nan"),
        target_dli_mol_m2_d=None,
        target_ppfd_umol=None,
    )
    degraded_targets = _build_tent_guide_targets(degraded)
    assert degraded_targets == {
        "day_temp_c": None,
        "night_temp_c": None,
        "rh_pct": None,
        "vpd_kpa": None,
    }
    assert_matches_typeddict(degraded_targets, TentTargets, label="degraded_targets")
    _assert_strict_json_safe(degraded_targets)

    # Negative-zero scalars normalize to +0.0.
    neg_zero_eff = replace(
        lit,
        effective_max_rh_pct=-0.0,
        min_dew_point_spread_c=-0.0,
        hours_on=-0.04,
    )
    neg_zero_targets = _build_tent_guide_targets(neg_zero_eff)
    assert neg_zero_targets["max_rh_pct"] == 0.0
    assert neg_zero_targets["dp_spread_c"] == 0.0
    assert neg_zero_targets["hours_on"] == 0.0
    _assert_strict_json_safe(neg_zero_targets)


# ---------------------------------------------------------------------------
# _latest_ai_check_summary
# ---------------------------------------------------------------------------


def test_latest_ai_check_summary_orders_by_timestamp_and_sanitizes_fields(
    hass: HomeAssistant,
) -> None:
    """Pick chronologically latest valid AI entry, normalize UTC, clamp run_day, and guard text."""
    assert (
        _latest_ai_check_summary(_make_entry(hass, entry_id="01GC_AI_INACT1", runtime_data=None))
        is None
    )

    non_ai = RunJournalEntry(
        entry_id="note-1",
        timestamp_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
        run_day=5,
        phase="early_flower",
        phase_day=5,
        content="Manual note",
    )
    blank_ai = RunJournalEntry(
        entry_id="   ",
        timestamp_utc=datetime(2026, 6, 20, 12, 0, tzinfo=UTC),
        run_day=10,
        phase="early_flower",
        phase_day=10,
        content="Ignored blank ID",
        ai_metadata=AiJournalMetadata(),
    )
    no_ai_entry = _make_entry(
        hass,
        entry_id="01GC_AI_NONE02",
        runtime_data=_make_runtime_data(journal=[non_ai, blank_ai]),
    )
    assert _latest_ai_check_summary(no_ai_entry) is None

    # Out-of-order timestamps + tie at latest timestamp + naive timestamp + invalid run_day/content.
    newer_first = RunJournalEntry(
        entry_id="ai-tie-1",
        timestamp_utc=datetime(2026, 6, 18, 9, 30),  # naive -> UTC
        run_day=8,
        phase="early_flower",
        phase_day=8,
        content="First at 09:30",
        ai_metadata=AiJournalMetadata(),
    )
    older_second = RunJournalEntry(
        entry_id="ai-older",
        timestamp_utc=datetime(2026, 6, 16, 8, 0, tzinfo=UTC),
        run_day=6,
        phase="early_flower",
        phase_day=6,
        content="Older check",
        ai_metadata=AiJournalMetadata(),
    )
    tie_winner = RunJournalEntry(
        entry_id="  ai-tie-2  ",
        timestamp_utc=datetime(2026, 6, 18, 9, 30, tzinfo=UTC),
        run_day=cast(Any, True),  # bool must not pass as int
        phase="early_flower",
        phase_day=8,
        content=cast(Any, None),
        ai_metadata=AiJournalMetadata(),
    )
    # Bypass __post_init__ content handling to verify non-str content is guarded directly.
    object.__setattr__(tie_winner, "content", None)

    ai_entry = _make_entry(
        hass,
        entry_id="01GC_AI_ORDER3",
        runtime_data=_make_runtime_data(journal=[non_ai, newer_first, older_second, tie_winner]),
    )
    summary = _latest_ai_check_summary(ai_entry)
    assert summary == {
        "entry_id": "ai-tie-2",
        "timestamp_utc": "2026-06-18T09:30:00+00:00",
        "run_day": 1,
        "content": "",
    }
    assert_matches_typeddict(summary, LastAiCheckInfo, label="last_ai_check")

    # Negative run_day clamps to 1 while valid title and content are preserved.
    valid_ai = RunJournalEntry(
        entry_id="ai-valid",
        timestamp_utc=datetime(2026, 6, 19, 10, 0, tzinfo=UTC),
        run_day=-3,
        phase="early_flower",
        phase_day=9,
        title="AI Grow Check",
        content="Canopy balanced",
        ai_metadata=AiJournalMetadata(),
    )
    ai_entry2 = _make_entry(
        hass,
        entry_id="01GC_AI_CLAMP4",
        runtime_data=_make_runtime_data(journal=[valid_ai]),
    )
    summary2 = _latest_ai_check_summary(ai_entry2)
    assert summary2 is not None
    assert summary2["run_day"] == 1
    assert summary2["title"] == "AI Grow Check"
    assert summary2["content"] == "Canopy balanced"
    assert_matches_typeddict(summary2, LastAiCheckInfo, label="last_ai_check_clamped")


# ---------------------------------------------------------------------------
# _build_tent_guide_context
# ---------------------------------------------------------------------------


def test_build_tent_guide_context_covers_inactive_ai_camera_dark_guard_and_schema(
    hass: HomeAssistant,
) -> None:
    """Verify TentContext schema parity across cold boot, blank IDs, AI, cameras, and dark guard."""
    entity_reg = er.async_get(hass)

    inactive = _make_entry(hass, entry_id="01GC_CTX_INACT1", runtime_data=None)
    assert _build_tent_guide_context(entity_reg, inactive) is None

    # Blank entry_id, blank journal_view_path, no AI task, cold boot (data=None).
    minimal_entry = _make_entry(
        hass,
        entry_id="   ",
        name="Minimal Tent",
        options={
            CONF_AI_TASK_ENTITY: "   ",
            CONF_DAY_LEAF_TEMP_OFFSET_C: -0.04,
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: "-0.0",
            CONF_PROPAGATION_DOME_USED: "true",
        },
        extra_data={CONF_CARBON_FILTER_INSTALLED: None},
        runtime_data=_make_runtime_data(data=None, lights_on=False),
    )
    minimal_ctx = _build_tent_guide_context(
        entity_reg,
        minimal_entry,
        journal_view_path="   ",
    )
    assert minimal_ctx is not None
    assert "entry_id" not in minimal_ctx
    assert "journal_view_path" not in minimal_ctx
    assert "ai_task_entity" not in minimal_ctx
    assert "snapshot" not in minimal_ctx
    assert minimal_ctx["carbon_filter_installed"] is True
    assert minimal_ctx["propagation_dome_used"] is False
    assert minimal_ctx["is_lights_on"] is False
    assert minimal_ctx["day_leaf_offset_c"] == 0.0
    assert minimal_ctx["night_leaf_offset_c"] == 0.0
    assert_matches_typeddict(minimal_ctx, TentContext, label="minimal_tent_ctx")
    _assert_strict_json_safe(minimal_ctx)

    # AI configured with NO cameras -> omits camera_count and can_capture_snapshot_now is False.
    ai_no_cam = _make_entry(
        hass,
        entry_id="01GC_CTX_AINOC2",
        options={CONF_AI_TASK_ENTITY: "  ai_task.ollama  ", CONF_TENT_CAMERAS: []},
        runtime_data=_make_runtime_data(camera_block_key=None),
    )
    ctx_no_cam = _build_tent_guide_context(
        entity_reg, ai_no_cam, journal_view_path="  box-journal "
    )
    assert ctx_no_cam is not None
    assert ctx_no_cam["entry_id"] == "01GC_CTX_AINOC2"
    assert ctx_no_cam["journal_view_path"] == "box-journal"
    assert ctx_no_cam["ai_task_entity"] == "ai_task.ollama"
    assert "camera_count" not in ctx_no_cam
    assert ctx_no_cam["can_capture_snapshot_now"] is False
    assert ctx_no_cam["last_ai_check"] is None
    assert_matches_typeddict(ctx_no_cam, TentContext, label="ai_no_cam_ctx")

    # AI + cameras during flowering dark-period guard -> blocked; unblocked when lights on.
    ai_blocked = _make_entry(
        hass,
        entry_id="01GC_CTX_AIDRK3",
        options={
            CONF_AI_TASK_ENTITY: "ai_task.local",
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.top_cam", "label": "Top"},
                {"entity_id": "camera.top_cam"},  # duplicate ignored
                {"entity_id": "sensor.not_a_camera"},  # invalid domain ignored
                {"entity_id": "image.side_cam"},
            ],
        },
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.LATE_FLOWER,
            effective_targets=resolve_effective_targets(GrowthPhase.LATE_FLOWER),
            lights_on=False,
            camera_block_key="dark_period_flowering_snapshot_blocked",
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=21.5,
                    relative_humidity_pct=47.0,
                )
            ),
        ),
    )
    ctx_blocked = _build_tent_guide_context(entity_reg, ai_blocked)
    assert ctx_blocked is not None
    assert ctx_blocked["camera_count"] == 2
    assert ctx_blocked["can_capture_snapshot_now"] is False
    assert ctx_blocked["dark_period_light_leak_guard"] is True
    assert "snapshot" in ctx_blocked
    assert_matches_typeddict(ctx_blocked, TentContext, label="ai_blocked_ctx")
    _assert_strict_json_safe(ctx_blocked)

    # When capture is allowed (lights on, block key None), can_capture_snapshot_now is True.
    cast(Any, ai_blocked.runtime_data.coordinator).camera_capture_block_key = lambda: None
    cast(Any, ai_blocked.runtime_data.coordinator).is_currently_lights_on = lambda: True
    ctx_allowed = _build_tent_guide_context(entity_reg, ai_blocked)
    assert ctx_allowed is not None
    assert ctx_allowed["can_capture_snapshot_now"] is True
    assert_matches_typeddict(ctx_allowed, TentContext, label="ai_allowed_ctx")


# ---------------------------------------------------------------------------
# _build_field_guide_kwargs & build_field_guide_payload
# ---------------------------------------------------------------------------


def test_build_field_guide_kwargs_handles_empty_inactive_cold_boot_and_nav_paths(
    hass: HomeAssistant,
) -> None:
    """Verify empty/inactive safety, active_entries gating, cold-boot counters, and fresh dicts."""
    entity_reg = er.async_get(hass)

    # Empty or all-inactive guide_entries never raises IndexError/AttributeError.
    unloading = _make_entry(
        hass,
        entry_id="01GC_KW_UNL0001",
        runtime_data=_make_runtime_data(is_unloading=True),
    )
    empty_kw = _build_field_guide_kwargs(
        hass,
        entity_reg,
        [unloading],
        language="de-AT",
        standalone=False,
        include_settings=True,
    )
    assert empty_kw == {"language": "de", "settings_view_path": "settings"}
    empty_card = build_field_guide_card_config(**empty_kw)
    assert_matches_typeddict(empty_card, FieldGuideConfig, label="empty_kwargs_card")

    no_settings_kw = _build_field_guide_kwargs(
        hass,
        entity_reg,
        [],
        language="en",
        include_settings=False,
    )
    assert no_settings_kw == {"language": "en", "settings_view_path": None}

    # Single active entry with no deviations omits active_entries; also test blank entry_id
    # + entry not in hass loaded_entries (all_loaded fallback vs missing entry_paths key).
    blank_id_dev = _make_entry(
        hass,
        entry_id="   ",
        name="Detached Tent",
        options={CONF_DAY_LEAF_TEMP_OFFSET_C: -3.0},
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_FLOWER,
            data=None,
            stored_counters=PersistentCounters(
                unmet_demand=UnmetDemandCounters(observed_hours=48.0),
                action_hints=ActionHintState(counts=(("open_window_cool", 2),)),
            ),
        ),
        add_to_hass=False,
    )
    kw_detached = _build_field_guide_kwargs(
        hass,
        entity_reg,
        [blank_id_dev],
        language="en",
        standalone=True,
        sidebar_enabled=True,
    )
    assert kw_detached["active_entries"] is not None
    assert len(kw_detached["active_entries"]) == 1
    assert "entry_id" not in kw_detached["active_entries"][0]
    assert "deviations" in kw_detached["active_entries"][0]
    assert kw_detached["live_telemetry"] is None
    card_detached = build_field_guide_card_config(**kw_detached)
    assert_matches_typeddict(card_detached, FieldGuideConfig, label="detached_card")
    _assert_strict_json_safe(card_detached)

    # Register one loaded tent in hass so all_loaded is non-empty, then pass a DIFFERENT
    # unregistered active entry so entry.entry_id is NOT in entry_paths -> journal_view_path None.
    loaded_in_hass = _make_entry(
        hass,
        entry_id="01GC_KW_HASS002",
        name="Registered Tent",
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_VEG,
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=25.0,
                    relative_humidity_pct=60.0,
                )
            ),
        ),
    )
    unlisted_active = _make_entry(
        hass,
        entry_id="01GC_KW_UNLIST3",
        name="Unlisted Tent",
        runtime_data=_make_runtime_data(active_phase=GrowthPhase.EARLY_VEG),
        add_to_hass=False,
    )
    kw_unlisted = _build_field_guide_kwargs(
        hass,
        entity_reg,
        [unlisted_active],
        language="en",
        standalone=False,
    )
    assert kw_unlisted["active_entries"] is None
    assert kw_unlisted["tent_contexts"] is not None
    assert "journal_view_path" not in kw_unlisted["tent_contexts"][0]

    # Single registered tent with live telemetry produces distinct dicts (no YAML anchors).
    kw_live = _build_field_guide_kwargs(
        hass,
        entity_reg,
        [loaded_in_hass, unloading],
        language="en",
        standalone=False,
    )
    assert kw_live["active_entries"] is None
    assert kw_live["live_telemetry"] is not None
    assert kw_live["tent_contexts"] is not None
    assert kw_live["live_telemetry"] is not kw_live["tent_contexts"][0]["snapshot"]
    card_live = build_field_guide_card_config(**kw_live)
    assert_matches_typeddict(card_live, FieldGuideConfig, label="single_live_card")
    _assert_strict_json_safe(card_live)
    dumped_yaml = yaml_dump(card_live)
    assert "&id" not in dumped_yaml
    assert "*id" not in dumped_yaml


async def test_build_field_guide_payload_empty_language_focus_and_contract_parity(
    hass: HomeAssistant,
) -> None:
    """Verify standalone payload hydration across empty state, language fallback, and tent focus."""
    hass.config.language = "de"

    # 0 loaded entries: blank/None language falls back to hass.config.language ("de").
    empty_default = build_field_guide_payload(hass)
    assert empty_default["language"] == "de"
    assert_matches_typeddict(empty_default, FieldGuideConfig, label="empty_default")
    _assert_strict_json_safe(empty_default)

    empty_blank_lang = build_field_guide_payload(hass, language="   ")
    assert empty_blank_lang["language"] == "de"

    empty_explicit_lang = build_field_guide_payload(hass, language="  en-US  ")
    assert empty_explicit_lang["language"] == "en"

    # Add two active entries and one unloading entry (must be ignored by _loaded_entries).
    hass.states.async_set("sensor.gc_t1", "24.5")
    hass.states.async_set("sensor.gc_h1", "55.0")
    entry_a = _make_entry(
        hass,
        entry_id="01GC_PAY_A00001",
        name="Alpha Tent",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_AUTOFLOWER_HOURS_ON: DEFAULT_AUTOFLOWER_HOURS_ON,
        },
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.EARLY_VEG,
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=24.5,
                    relative_humidity_pct=55.0,
                )
            ),
        ),
    )
    entry_b = _make_entry(
        hass,
        entry_id="01GC_PAY_B00002",
        name="Beta Tent",
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            OPT_DAY_TEMP_OFFSET_C: 1.0,
        },
        runtime_data=_make_runtime_data(
            active_phase=GrowthPhase.LATE_FLOWER,
            irrigation_zones=(
                _make_subentry(
                    SUBENTRY_TYPE_IRRIGATION_ZONE,
                    subentry_id="z_b1",
                    title="Zone B",
                    data={CONF_SUBSTRATE_TYPE: "coco_rockwool"},
                ),
            ),
            data=_make_tick_data(
                growbox=ZoneEnvironment(
                    zone=ZoneKind.GROWBOX,
                    temperature_c=22.4,
                    relative_humidity_pct=45.0,
                )
            ),
        ),
    )
    _make_entry(
        hass,
        entry_id="01GC_PAY_UNL003",
        name="Unloading Tent",
        runtime_data=_make_runtime_data(is_unloading=True),
    )

    # Blank growbox keeps default order (Alpha first); unloading tent excluded.
    payload_non_admin = build_field_guide_payload(hass, language="   ", growbox="   ")
    assert "settings_view_path" not in payload_non_admin
    payload_default = build_field_guide_payload(hass, language="   ", growbox="   ", is_admin=True)
    assert payload_default["language"] == "de"
    assert [c["entry_id"] for c in payload_default["tent_contexts"]] == [
        entry_a.entry_id,
        entry_b.entry_id,
    ]
    assert payload_default["settings_view_path"] == "/kraut-control/settings"
    assert len(payload_default["active_entries"]) == 2
    assert_matches_typeddict(payload_default, FieldGuideConfig, label="payload_default")
    _assert_strict_json_safe(payload_default)

    # Requesting Beta Tent promotes it to index 0 while keeping Alpha switchable.
    payload_beta = build_field_guide_payload(hass, language="en", growbox="beta-tent")
    assert [c["entry_id"] for c in payload_beta["tent_contexts"]] == [
        entry_b.entry_id,
        entry_a.entry_id,
    ]
    assert payload_beta["active_phase"] == "late_flower"
    assert payload_beta["active_substrate"] == "coco_rockwool"
    assert payload_beta["autoflower_hours_on"] == 20.0
    assert_matches_typeddict(payload_beta, FieldGuideConfig, label="payload_beta")
    _assert_strict_json_safe(payload_beta)

    # Unknown growbox leaves default order intact without crashing.
    payload_unknown = build_field_guide_payload(hass, growbox="Ghost Box")
    assert [c["entry_id"] for c in payload_unknown["tent_contexts"]] == [
        entry_a.entry_id,
        entry_b.entry_id,
    ]
    assert_matches_typeddict(payload_unknown, FieldGuideConfig, label="payload_unknown")

    # Disabling sidebar on all entries omits settings_view_path and journal_view_path.
    object.__setattr__(
        entry_a,
        "options",
        MappingProxyType({**entry_a.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False}),
    )
    payload_no_sidebar = build_field_guide_payload(hass, language="en")
    assert "settings_view_path" not in payload_no_sidebar
    assert all("journal_view_path" not in ctx for ctx in payload_no_sidebar["tent_contexts"])
    assert_matches_typeddict(payload_no_sidebar, FieldGuideConfig, label="payload_no_sidebar")
    _assert_strict_json_safe(payload_no_sidebar)
