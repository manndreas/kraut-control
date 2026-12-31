"""Contract, entity-ID, and telemetry tests for ``tools/demo_config/fixtures/demo_ai_task/ai_task.py``."""

from __future__ import annotations

import importlib.util
import logging
import re
import sys
import types
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Final

import probatio as vol
import pytest
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.chat_session import async_get_chat_session
from homeassistant.helpers.entity_component import EntityComponent
from homeassistant.util.yaml import parse_yaml
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.coercion import days_since
from custom_components.kraut_control.const import (
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    DRYING_READY_RH_MAX_PCT,
    DRYING_READY_RH_MIN_PCT,
    DRYING_READY_TEMP_MAX_C,
    DRYING_READY_TEMP_MIN_C,
    LATE_FLOWER_MIN_DEW_POINT_SPREAD_C,
)
from custom_components.kraut_control.engine.fusion import (
    FusionConfig,
    ZoneFusionInputs,
    fuse_zone_environment,
    is_zone_stratified,
)
from custom_components.kraut_control.engine.models import (
    FusionStrategy,
    GrowthPhase,
    SensorPlacement,
    SensorSample,
    SubstrateType,
    ZoneKind,
)
from custom_components.kraut_control.engine.profiles import (
    get_substrate_profile,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.psychrometrics import (
    compute_psychrometrics,
    evaluate_ventilation_feasibility,
)
from tests._paths import TOOLS_DIR
from tools._screenshots import seeding as ss_seeding

_LOGGER: Final = logging.getLogger(__name__)
_DEMO_AI_TASK_PATH: Final[Path] = (
    TOOLS_DIR / "demo_config" / "fixtures" / "demo_ai_task" / "ai_task.py"
)
_DEMO_CONFIG_YAML_PATH: Final[Path] = TOOLS_DIR / "demo_config" / "configuration.yaml"
_FIXTURE_MODULE_NAME: Final[str] = "_kraut_demo_ai_task_fixture_ai_task"

# Optional Home Assistant conversation integration packages are installed on-demand at runtime
# and absent from the core dev venv; stub only when missing so real HA ai_task/chat_log load.
_OPTIONAL_CONVERSATION_PACKAGES: Final[tuple[str, ...]] = (
    "hassil",
    "hassil.expression",
    "hassil.intents",
    "hassil.models",
    "hassil.parse_expression",
    "hassil.parser",
    "hassil.recognize",
    "hassil.string_matcher",
    "hassil.util",
    "gazetteer_matcher",
    "home_assistant_intents",
)

# Prevent regressions against the KrautControl terminology invariant (no botanical genus word).
_FORBIDDEN_GENUS_RE: Final[re.Pattern[str]] = re.compile(
    r"\b" + "cann" + "abis" + r"\b",
    re.IGNORECASE,
)


class _AutoStubMeta(type):
    """Return nested dummy types for class attributes accessed during conversation import."""

    def __getattr__(cls, name: str) -> object:
        return cls


def _make_optional_pkg_stub(name: str) -> types.ModuleType:
    """Create a minimal package stub satisfying import-time attribute lookups."""
    mod = types.ModuleType(name)
    mod.__path__ = []

    def _module_getattr(attr: str) -> type:
        return _AutoStubMeta(attr, (), {})

    setattr(mod, "__getattr__", _module_getattr)
    return mod


@dataclass(frozen=True, slots=True)
class _LoadedDemoAITaskEnv:
    """Loaded fixture module alongside the real HA 2026.12 ``ai_task`` and ``conversation`` modules."""

    fixture_module: Any
    ai_task: Any
    conversation: Any
    chat_log_module: Any


def _is_ha_ai_task_module(name: str) -> bool:
    """Return True for HA ``ai_task`` and ``conversation`` packages or submodules."""
    return name in (
        "homeassistant.components.ai_task",
        "homeassistant.components.conversation",
    ) or name.startswith(
        (
            "homeassistant.components.ai_task.",
            "homeassistant.components.conversation.",
        )
    )


def _has_real_package(root_pkg: str) -> bool:
    """Return True when ``root_pkg`` is genuinely installed (ignoring synthetic ``__spec__=None`` stubs)."""
    existing = sys.modules.get(root_pkg)
    if existing is not None:
        return getattr(existing, "__spec__", None) is not None
    return importlib.util.find_spec(root_pkg) is not None


@pytest.fixture
def demo_ai_task_env() -> Iterator[_LoadedDemoAITaskEnv]:
    """Load ``demo_ai_task/ai_task.py`` against real HA ``ai_task`` and restore ``sys.modules``."""
    installed_stubs: list[str] = []
    preexisting_ha_modules = {name for name in sys.modules if _is_ha_ai_task_module(name)}

    for pkg_name in _OPTIONAL_CONVERSATION_PACKAGES:
        root_pkg = pkg_name.partition(".")[0]
        if pkg_name not in sys.modules and not _has_real_package(root_pkg):
            sys.modules[pkg_name] = _make_optional_pkg_stub(pkg_name)
            installed_stubs.append(pkg_name)

    try:
        import homeassistant.components.ai_task as ai_task_mod
        import homeassistant.components.conversation as conversation_mod
        import homeassistant.components.conversation.chat_log as chat_log_mod

        spec = importlib.util.spec_from_file_location(_FIXTURE_MODULE_NAME, _DEMO_AI_TASK_PATH)
        assert spec is not None and spec.loader is not None
        fixture_mod = importlib.util.module_from_spec(spec)
        sys.modules[_FIXTURE_MODULE_NAME] = fixture_mod
        # Avoid writing __pycache__ inside tools/demo_config/fixtures/ so
        # capture_screenshots.py never copies .pyc files verbatim.
        prev_dont_write_bytecode = sys.dont_write_bytecode
        sys.dont_write_bytecode = True
        try:
            spec.loader.exec_module(fixture_mod)
        finally:
            sys.dont_write_bytecode = prev_dont_write_bytecode

        yield _LoadedDemoAITaskEnv(
            fixture_module=fixture_mod,
            ai_task=ai_task_mod,
            conversation=conversation_mod,
            chat_log_module=chat_log_mod,
        )
    finally:
        sys.modules.pop(_FIXTURE_MODULE_NAME, None)
        if installed_stubs:
            for name in list(sys.modules):
                if _is_ha_ai_task_module(name) and name not in preexisting_ha_modules:
                    sys.modules.pop(name, None)
            for pkg_name in installed_stubs:
                sys.modules.pop(pkg_name, None)


def _load_demo_input_number_initials() -> dict[str, float]:
    """Parse initial numeric values of all ``input_number`` helpers in demo ``configuration.yaml``."""
    # automations.yaml is generated dynamically at runtime by capture_screenshots._prepare_demo_dir.
    filtered_yaml = "\n".join(
        line
        for line in _DEMO_CONFIG_YAML_PATH.read_text(encoding="utf-8").splitlines()
        if "!include " not in line
    )
    raw = parse_yaml(filtered_yaml)
    assert isinstance(raw, Mapping)
    input_numbers = raw.get("input_number")
    assert isinstance(input_numbers, Mapping)
    initials: dict[str, float] = {}
    for key, cfg in input_numbers.items():
        assert isinstance(key, str) and isinstance(cfg, Mapping)
        initial = cfg.get("initial")
        assert isinstance(initial, int | float) and not isinstance(initial, bool)
        initials[key] = float(initial)
    return initials


def test_module_exports_and_entity_metadata(demo_ai_task_env: _LoadedDemoAITaskEnv) -> None:
    """Fixture module declares sorted exports, ``PARALLEL_UPDATES = 0``, and expected attributes."""
    mod = demo_ai_task_env.fixture_module
    ai_task = demo_ai_task_env.ai_task

    assert mod.__all__ == (
        "PARALLEL_UPDATES",
        "DemoAdvisorAITaskEntity",
        "async_setup_entry",
    )
    assert mod.PARALLEL_UPDATES == 0

    entity = mod.DemoAdvisorAITaskEntity()
    assert isinstance(entity, ai_task.AITaskEntity)
    assert entity._attr_name == "Demo Advisor"
    assert entity._attr_unique_id == "demo_ai_task_advisor"
    assert entity.should_poll is False
    assert entity.supported_features == (
        ai_task.AITaskEntityFeature.GENERATE_DATA | ai_task.AITaskEntityFeature.SUPPORT_ATTACHMENTS
    )
    assert ai_task.AITaskEntityFeature.GENERATE_IMAGE not in entity.supported_features
    assert ai_task.AITaskEntityFeature.EVALUATE not in entity.supported_features


async def test_setup_entry_registers_exact_demo_advisor_entity_id_and_generate_data_contract(
    hass: HomeAssistant,
    demo_ai_task_env: _LoadedDemoAITaskEnv,
    tmp_path: Path,
) -> None:
    """Platform setup registers ``ai_task.demo_advisor`` and satisfies HA's ``ChatLog`` contract."""
    mod = demo_ai_task_env.fixture_module
    ai_task = demo_ai_task_env.ai_task
    conversation = demo_ai_task_env.conversation
    chat_log_mod = demo_ai_task_env.chat_log_module

    entry = MockConfigEntry(domain="demo_ai_task", title="Demo Advisor", data={})
    entry.add_to_hass(hass)

    component = EntityComponent[Any](_LOGGER, ai_task.DOMAIN, hass)
    hass.data[ai_task.const.DATA_COMPONENT] = component
    hass.data[ai_task.const.DATA_PREFERENCES] = ai_task.AITaskPreferences(hass)
    platform = component._async_init_entity_platform(entry.entry_id, "demo_ai_task", mod)

    assert await platform.async_setup_entry(entry)
    await hass.async_block_till_done()

    entity_reg = er.async_get(hass)
    reg_entry = entity_reg.async_get("ai_task.demo_advisor")
    assert reg_entry is not None
    assert reg_entry.unique_id == "demo_ai_task_advisor"

    entity = component.get_entity("ai_task.demo_advisor")
    assert isinstance(entity, mod.DemoAdvisorAITaskEntity)
    assert entity.entity_id == "ai_task.demo_advisor"
    assert entity.state is None

    chat_events: list[tuple[str, Any, dict[str, Any]]] = []
    unsub = chat_log_mod.async_subscribe_chat_logs(
        hass,
        lambda conv_id, event_type, data: chat_events.append((conv_id, event_type, data)),
    )
    try:
        dummy_img = tmp_path / "canopy.jpg"
        dummy_img.write_bytes(b"\xff\xd8\xff\xd9")
        attachment = conversation.Attachment(
            media_content_id="media-source://camera/camera.hops_tent",
            mime_type="image/jpeg",
            path=dummy_img,
        )
        task = ai_task.GenDataTask(
            name="KrautControl AI Grow Check — Flower Tent 1",
            instructions="Analyze live Late Flower climate.",
            attachments=[attachment],
        )

        call_context = Context()
        with async_get_chat_session(hass, context=call_context) as session:
            result = await entity.internal_async_generate_data(session, task, call_context)

        assert isinstance(result, ai_task.GenDataTaskResult)
        assert result.conversation_id == session.conversation_id
        assert result.data == mod._DEMO_RESPONSE
        assert result.as_dict() == {
            "conversation_id": session.conversation_id,
            "data": mod._DEMO_RESPONSE,
        }

        # AITaskEntity records UTC ISO activity timestamp on state upon execution.
        assert entity.state is not None
        assert datetime.fromisoformat(entity.state).tzinfo is not None

        # Verify AssistantContent was recorded to ChatLog and broadcast to subscribers.
        assistant_events = [
            data["content"]
            for conv_id, event_type, data in chat_events
            if conv_id == session.conversation_id
            and event_type is conversation.const.ChatLogEventType.CONTENT_ADDED
            and data.get("content", {}).get("role") == "assistant"
        ]
        assert len(assistant_events) == 1
        assert assistant_events[0]["agent_id"] == "ai_task.demo_advisor"
        assert assistant_events[0]["content"] == mod._DEMO_RESPONSE

        # Also exercise HA's top-level ai_task.async_generate_data dispatcher end to end.
        dispatched = await ai_task.async_generate_data(
            hass,
            task_name="KrautControl AI Grow Check — Flower Tent 1",
            entity_id="ai_task.demo_advisor",
            instructions="Confirm Late Flower climate.",
            context=call_context,
        )
        assert isinstance(dispatched, ai_task.GenDataTaskResult)
        assert dispatched.data == mod._DEMO_RESPONSE
    finally:
        unsub()


async def test_generate_data_rejects_structured_tasks_and_handles_unregistered_agent_id(
    hass: HomeAssistant,
    demo_ai_task_env: _LoadedDemoAITaskEnv,
) -> None:
    """Structured output tasks fail closed without appending assistant content; standalone calls set fallback agent_id."""
    mod = demo_ai_task_env.fixture_module
    ai_task = demo_ai_task_env.ai_task
    conversation = demo_ai_task_env.conversation

    entity = mod.DemoAdvisorAITaskEntity()
    assert entity.entity_id is None

    # 1) Standalone call before registration falls back cleanly to "ai_task.demo_advisor".
    standalone_log = conversation.ChatLog(hass, "conv-standalone")
    result = await entity._async_generate_data(
        ai_task.GenDataTask(name="Standalone check", instructions="Status?"),
        standalone_log,
    )
    assert result.conversation_id == "conv-standalone"
    assert result.data == mod._DEMO_RESPONSE
    assert isinstance(standalone_log.content[-1], conversation.AssistantContent)
    assert standalone_log.content[-1].agent_id == "ai_task.demo_advisor"
    assert standalone_log.content[-1].content == mod._DEMO_RESPONSE

    # 2) Structured schema requests raise HomeAssistantError without mutating chat_log.
    structured_log = conversation.ChatLog(hass, "conv-structured")
    initial_len = len(structured_log.content)
    structured_task = ai_task.GenDataTask(
        name="Structured check",
        instructions="Return JSON.",
        structure=vol.Schema({vol.Required("ok"): bool}),
    )
    with pytest.raises(HomeAssistantError, match="structured output"):
        await entity._async_generate_data(structured_task, structured_log)
    assert len(structured_log.content) == initial_len


def test_demo_response_telemetry_and_psychrometrics_match_engine_and_demo_config(
    demo_ai_task_env: _LoadedDemoAITaskEnv,
) -> None:
    """Every numeric value in ``_DEMO_RESPONSE`` matches demo YAML, screenshot seeding, and engine math."""
    response: str = demo_ai_task_env.fixture_module._DEMO_RESPONSE
    initials = _load_demo_input_number_initials()

    # 1) Flower Tent 1 sensor fusion + psychrometrics
    canopy_temp = initials["tent_1_temp_sim"]
    lower_temp = initials["tent_1_lower_temp_sim"]
    canopy_rh = initials["tent_1_rh_sim"]
    lower_rh = initials["tent_1_lower_rh_sim"]
    leaf_ir_temp = initials["tent_1_leaf_temp_sim"]
    ppfd = initials["tent_1_ppfd_sim"]
    co2 = initials["tent_1_co2_sim"]

    env, _, _ = fuse_zone_environment(
        ZoneFusionInputs(
            zone=ZoneKind.GROWBOX,
            temperature_samples=(
                SensorSample(
                    "sensor.tent_1_temperature", canopy_temp, SensorPlacement.CANOPY, True
                ),
                SensorSample(
                    "sensor.tent_1_lower_temperature", lower_temp, SensorPlacement.LOWER, True
                ),
            ),
            humidity_samples=(
                SensorSample("sensor.tent_1_humidity", canopy_rh, SensorPlacement.CANOPY, True),
                SensorSample("sensor.tent_1_lower_humidity", lower_rh, SensorPlacement.LOWER, True),
            ),
            is_lights_on=True,
            ir_leaf_samples=(
                SensorSample(
                    "sensor.tent_1_leaf_temperature", leaf_ir_temp, SensorPlacement.CANOPY, True
                ),
            ),
            co2_ppm=co2,
            ppfd_umol=ppfd,
        ),
        config=FusionConfig(strategy=FusionStrategy.AVERAGE),
    )
    assert env.temperature_c is not None
    assert env.relative_humidity_pct is not None
    assert env.leaf_temperature_c is not None
    assert env.stratification_temp_delta_c is not None

    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER, carbon_filter_installed=True)
    assert targets.target_leaf_vpd_kpa is not None
    assert targets.target_ppfd_umol is not None

    metrics = compute_psychrometrics(
        env.temperature_c,
        env.relative_humidity_pct,
        leaf_temp_c=env.leaf_temperature_c,
        min_dew_point_spread_c=targets.min_dew_point_spread_c,
    )

    assert f"**{env.temperature_c:.1f} °C** fused air" in response
    assert f"**{canopy_temp:.1f} °C** canopy / **{lower_temp:.1f} °C** lower" in response
    assert f"**{env.leaf_temperature_c:.1f} °C** leaf (IR)" in response
    assert f"**{env.relative_humidity_pct:.1f}% RH**" in response
    assert f"**{metrics.leaf_vpd_kpa:.2f} kPa Leaf VPD**" in response
    assert f"| Leaf VPD | **{metrics.leaf_vpd_kpa:.2f} kPa** |" in response
    assert (
        f"| Canopy Temp / RH | **{env.temperature_c:.1f} °C / {env.relative_humidity_pct:.1f}%** |"
        in response
    )
    assert not metrics.condensation_risk
    assert f"Dew-point spread (**{metrics.leaf_dew_point_spread_c:.1f} °C**)" in response
    assert f"**{LATE_FLOWER_MIN_DEW_POINT_SPREAD_C:.1f} °C** Late Flower floor" in response
    assert not is_zone_stratified(env)
    assert abs(env.stratification_temp_delta_c) < DEFAULT_STRATIFICATION_TEMP_DELTA_C
    assert f"`ΔT {env.stratification_temp_delta_c:.1f} °C`" in response

    # 2) Late Flower targets (temperature, RH, hard max, VPD, PPFD)
    assert f"{targets.day_temp_c.low:.0f}–{targets.day_temp_c.high:.0f} °C" in response
    assert f"{targets.target_rh_pct.low:.0f}–{targets.target_rh_pct.high:.0f}% RH" in response
    assert f"**{targets.effective_max_rh_pct:.0f}% max**" in response
    assert (
        f"{targets.target_leaf_vpd_kpa.low:.2f}–{targets.target_leaf_vpd_kpa.high:.2f} kPa"
        in response
    )
    assert f"**{ppfd:.0f} µmol/m²/s · {co2:.0f} ppm**" in response
    assert (
        f"{targets.target_ppfd_umol.low:.0f}–{targets.target_ppfd_umol.high:.0f} µmol/m²/s"
        in response
    )

    # 3) Coupled Grow Room intake & passive exhaust drying feasibility
    lr_temp = initials["lung_room_temp_sim"]
    lr_rh = initials["lung_room_rh_sim"]
    feas = evaluate_ventilation_feasibility(
        source_zone=ZoneKind.LUNG_ROOM,
        source_temp_c=lr_temp,
        source_rh_pct=lr_rh,
        target_zone=ZoneKind.GROWBOX,
        target_temp_c=env.temperature_c,
        target_rh_pct=env.relative_humidity_pct,
    )
    assert feas.can_dehumidify_target is True
    assert feas.can_cool_target is True
    assert f"**Grow Room** intake (**{lr_temp:.1f} °C / {lr_rh:.1f}% RH**)" in response

    # 4) Harvest schedule, trichome check, Drying Tent 60/60 readiness, Coco VWC, Jar #2 RH
    _, _, flower_started, _, _ = ss_seeding._build_tent_1_phase_schedule(
        ss_seeding.DEMO_FIXED_NOW_UTC
    )
    flower_day = days_since(flower_started, ss_seeding.DEMO_FIXED_NOW_UTC)
    assert f"Flower Day {flower_day}" in response

    latest_trichome = next(
        spec
        for spec in reversed(ss_seeding._SEEDED_JOURNAL_SPECS)
        if spec.trichome_cloudy_pct is not None and spec.trichome_amber_pct is not None
    )
    assert (
        f"**{latest_trichome.trichome_cloudy_pct}% cloudy / "
        f"{latest_trichome.trichome_amber_pct}% amber**"
    ) in response
    assert "**Day 63**" in response

    dry_temp = initials["tent_2_temp_sim"]
    dry_rh = initials["tent_2_rh_sim"]
    assert DRYING_READY_TEMP_MIN_C <= dry_temp <= DRYING_READY_TEMP_MAX_C
    assert DRYING_READY_RH_MIN_PCT <= dry_rh <= DRYING_READY_RH_MAX_PCT
    assert f"**Drying Tent 60/60** readiness (**{dry_temp:.1f} °C / {dry_rh:.1f}% RH**)" in response

    coco = get_substrate_profile(SubstrateType.COCO_ROCKWOOL)
    # Capture flow bumps tent_1_soil_vwc_sim mid-pulse from 41.5% to 46.5% before screenshots.
    assert initials["tent_1_soil_vwc_sim"] == 41.5
    assert (
        f"| Coco Drip VWC | **46.5%** | "
        f"{coco.flower_vwc_pct.low:.0f}–{coco.flower_vwc_pct.high:.0f}% | Optimal |"
    ) in response

    jar_2_rh = initials["jar_2_rh_sim"]
    assert jar_2_rh >= DEFAULT_CURING_JAR_BURP_RH_PCT
    assert f"**Jar #2 · Lower Buds** (**{jar_2_rh:.1f}% RH**)" in response

    # 5) Terminology invariant: never use the botanical genus name in user-facing copy.
    assert not _FORBIDDEN_GENUS_RE.search(response)
