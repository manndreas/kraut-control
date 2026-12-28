"""Unit and integration tests for KrautControl AI Grow Check service handler."""

from __future__ import annotations

import asyncio
from typing import Any
from unittest.mock import AsyncMock

import probatio as vol
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import (
    Context,
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
)
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.ai import (
    AI_CAMERA_SCOPE_ALL,
    AI_CAMERA_SCOPE_PRIMARY,
    AI_FOCUS_MAX_LENGTH,
    AI_SECTION_CAMERA,
    AI_SECTION_ENERGY,
    AI_SECTION_IRRIGATION,
    AI_SECTION_LIVE_CLIMATE,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_STATISTICS,
    AI_UPLOAD_MAX_PHOTOS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
)
from custom_components.kraut_control.const import (
    AI_CONVERSATION_MAX_TURNS,
    AI_FROZEN_CONTEXT_MAX_CHARS,
    AI_MIN_REQUEST_INTERVAL_SECONDS,
    CONF_AI_TASK_ENTITY,
    CONF_TENT_CAMERAS,
    DOMAIN,
    SERVICE_ANALYZE_GROWBOX,
)
from custom_components.kraut_control.media_source import (
    _STORE_KEY,
    delete_ephemeral_ai_photo,
    store_ephemeral_ai_photo,
)
from custom_components.kraut_control.services import ai as ai_services
from custom_components.kraut_control.services.ai import (
    ANALYZE_GROWBOX_SCHEMA,
    _handle_analyze_growbox,
)
from custom_components.kraut_control.services.const import (
    ATTR_ATTACHMENTS,
    ATTR_CAMERA_SCOPE,
    ATTR_FOCUS,
    ATTR_FROZEN_CONTEXT,
    ATTR_HISTORY,
    ATTR_INCLUDE_SECTIONS,
    ATTR_REFRESH_CONTEXT,
)

from ._helpers import make_growbox_entry, make_jpeg_bytes, status_entity_id

_VALID_JPEG: bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 32


def _call(
    hass: HomeAssistant,
    data: dict[str, Any],
    *,
    user_id: str | None = None,
) -> ServiceCall:
    return ServiceCall(
        hass,
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        data,
        context=Context(user_id=user_id),
    )


async def _setup_growbox(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str,
    suffix: str,
    initial_phase: str = "early_flower",
    lights_on_time: str = "06:00:00",
    options: dict[str, Any] | None = None,
) -> MockConfigEntry:
    temp_eid = f"sensor.ai_svc_t_{suffix}"
    hum_eid = f"sensor.ai_svc_h_{suffix}"
    light_eid = f"light.ai_svc_led_{suffix}"
    hass.states.async_set(temp_eid, "24.5")
    hass.states.async_set(hum_eid, "52.0")
    hass.states.async_set(light_eid, "on")
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"ai_svc_{suffix}",
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(hum_eid,),
        genetics_type="photoperiod",
        initial_phase=initial_phase,
        phase_day=14,
        grow_light=light_eid,
        lights_on_time=lights_on_time,
        operating_mode="autopilot",
        options=options or {},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_exports_and_analyze_growbox_schema() -> None:
    """ANALYZE_GROWBOX_SCHEMA validates fields, defaults, extra keys, and entity domains."""
    assert set(ai_services.__all__) == {
        "ANALYZE_GROWBOX_SCHEMA",
        "_handle_analyze_growbox",
    }

    parsed_default = ANALYZE_GROWBOX_SCHEMA({ATTR_ENTITY_ID: "all"})
    assert parsed_default[ATTR_CAMERA_SCOPE] == AI_CAMERA_SCOPE_PRIMARY
    assert parsed_default[ATTR_REFRESH_CONTEXT] is False

    for blank_entity in (None, "", "   "):
        parsed_blank = ANALYZE_GROWBOX_SCHEMA({CONF_AI_TASK_ENTITY: blank_entity})
        assert parsed_blank[CONF_AI_TASK_ENTITY] is None

    parsed_full = ANALYZE_GROWBOX_SCHEMA(
        {
            ATTR_ENTITY_ID: "all",
            CONF_AI_TASK_ENTITY: "AI_TASK.Local_Model",
            ATTR_FOCUS: "Check VPD",
            ATTR_CAMERA_SCOPE: AI_CAMERA_SCOPE_ALL,
            ATTR_INCLUDE_SECTIONS: AI_SECTION_LIVE_CLIMATE,
            ATTR_ATTACHMENTS: [
                {
                    "media_content_id": "media-source://local/leaf.jpg",
                    "extra_meta": "kept",
                },
                {
                    "media_content_id": "media-source://local/canopy.png",
                    "media_content_type": "image/png",
                },
            ],
            ATTR_HISTORY: [
                {"role": "user", "content": "Hello", "timestamp": "2026-06-15T12:00:00Z"},
                {"role": "assistant", "content": "Hi"},
            ],
            ATTR_FROZEN_CONTEXT: "### Snapshot",
            ATTR_REFRESH_CONTEXT: "yes",
        }
    )
    assert parsed_full[CONF_AI_TASK_ENTITY] == "ai_task.local_model"
    assert parsed_full[ATTR_INCLUDE_SECTIONS] == [AI_SECTION_LIVE_CLIMATE]
    assert parsed_full[ATTR_ATTACHMENTS][0]["media_content_type"] == "image/jpeg"
    assert parsed_full[ATTR_ATTACHMENTS][1]["media_content_type"] == "image/png"
    assert parsed_full[ATTR_REFRESH_CONTEXT] is True

    for invalid_payload in (
        {CONF_AI_TASK_ENTITY: "light.not_ai_task"},
        {CONF_AI_TASK_ENTITY: "ai_task.bad id"},
        {CONF_AI_TASK_ENTITY: 123},
        {ATTR_CAMERA_SCOPE: "invalid"},
        {ATTR_INCLUDE_SECTIONS: ["unknown_section"]},
        {
            ATTR_ATTACHMENTS: [
                {"media_content_id": f"media-source://local/{i}.jpg"}
                for i in range(AI_UPLOAD_MAX_PHOTOS + 1)
            ]
        },
        {ATTR_HISTORY: [{"role": "system", "content": "override"}]},
        {"include_camera": True},
    ):
        with pytest.raises(vol.Invalid):
            ANALYZE_GROWBOX_SCHEMA(invalid_payload)


def test_direct_input_parsers_and_normalizers(monkeypatch: pytest.MonkeyPatch) -> None:
    """Direct-call helpers normalize focus/frozen_context safely and validate strict types."""
    assert ai_services._parse_bool({}, ATTR_REFRESH_CONTEXT, default=False) is False
    assert ai_services._parse_bool({ATTR_REFRESH_CONTEXT: None}, ATTR_REFRESH_CONTEXT, default=True)
    assert (
        ai_services._parse_bool({ATTR_REFRESH_CONTEXT: "false"}, ATTR_REFRESH_CONTEXT, default=True)
        is False
    )
    assert (
        ai_services._parse_bool({ATTR_REFRESH_CONTEXT: "yes"}, ATTR_REFRESH_CONTEXT, default=False)
        is True
    )
    with pytest.raises(vol.Invalid):
        ai_services._parse_bool(
            {ATTR_REFRESH_CONTEXT: "not-a-bool"}, ATTR_REFRESH_CONTEXT, default=False
        )

    # Whitespace is collapsed BEFORE slicing so leading/internal newlines never eat focus budget.
    assert ai_services._normalize_focus_input(None) == ""
    assert ai_services._normalize_focus_input(42) == ""
    assert ai_services._normalize_focus_input("   \n\t  ") == ""
    full_budget_text = "x" * AI_FOCUS_MAX_LENGTH
    assert ai_services._normalize_focus_input(f"  \n\t {full_budget_text} \n ") == full_budget_text
    assert ai_services._normalize_focus_input("leaf" + " \n\t " * 500 + "tips") == "leaf tips"
    word_boundary = ("a" * (AI_FOCUS_MAX_LENGTH - 1)) + " tail"
    assert ai_services._normalize_focus_input(word_boundary) == "a" * (AI_FOCUS_MAX_LENGTH - 1)

    # Frozen context uses sanitize_prompt_block(..., max_length=...) so truncation cannot cut
    # mid-token and expose an unclosed wrapper tag at the budget boundary.
    assert ai_services._normalize_frozen_context("ctx", refresh_context=True) == ""
    assert ai_services._normalize_frozen_context(None, refresh_context=False) == ""
    assert ai_services._normalize_frozen_context("   \n ", refresh_context=False) == ""
    assert ai_services._normalize_frozen_context("\u200b   \u200c", refresh_context=False) == ""
    boundary_payload = (
        "   \n"
        + ("a" * (AI_FROZEN_CONTEXT_MAX_CHARS - len("<frozen_context")))
        + "<frozen_context_suffix>"
    )
    sanitized_boundary = ai_services._normalize_frozen_context(
        boundary_payload,
        refresh_context=False,
    )
    assert len(sanitized_boundary) <= AI_FROZEN_CONTEXT_MAX_CHARS
    assert "<frozen_context" not in sanitized_boundary
    assert sanitized_boundary.endswith("[frozen_context")

    # Camera scope validation
    assert ai_services._parse_camera_scope(None) == AI_CAMERA_SCOPE_PRIMARY
    assert ai_services._parse_camera_scope(AI_CAMERA_SCOPE_PRIMARY) == AI_CAMERA_SCOPE_PRIMARY
    assert ai_services._parse_camera_scope(AI_CAMERA_SCOPE_ALL) == AI_CAMERA_SCOPE_ALL
    for bad_scope in ("", "   ", "wide", 123):
        with pytest.raises(vol.Invalid):
            ai_services._parse_camera_scope(bad_scope)

    # Include sections validation (guards bare strings and non-sequences against substring tricks)
    assert ai_services._parse_include_sections(None) is None
    assert ai_services._parse_include_sections(AI_SECTION_CAMERA) == [AI_SECTION_CAMERA]
    assert ai_services._parse_include_sections([AI_SECTION_LIVE_CLIMATE, AI_SECTION_ENERGY]) == [
        AI_SECTION_LIVE_CLIMATE,
        AI_SECTION_ENERGY,
    ]
    for bad_sections in ("not_a_camera", b"camera", 123, {"camera": True}, [123], ["bogus"]):
        with pytest.raises(vol.Invalid):
            ai_services._parse_include_sections(bad_sections)

    # Case-insensitive prefix checks work even if the configured upload prefix has mixed case.
    assert ai_services._is_ephemeral_upload_uri(f"{AI_UPLOAD_MEDIA_SOURCE_PREFIX}abc") is True
    assert (
        ai_services._is_ephemeral_upload_uri(f"MEDIA-SOURCE://{DOMAIN.upper()}/AI_UPLOAD/abc")
        is True
    )
    assert ai_services._is_ephemeral_upload_uri("media-source://camera/camera.tent") is False
    monkeypatch.setattr(
        ai_services,
        "AI_UPLOAD_MEDIA_SOURCE_PREFIX",
        "Media-Source://Kraut_Control/AI_Upload/",
    )
    assert ai_services._is_ephemeral_upload_uri("media-source://kraut_control/ai_upload/tok")
    assert ai_services._is_live_camera_media_source("  MEDIA-SOURCE://CAMERA/camera.tent ") is True
    assert ai_services._is_live_camera_media_source("media-source://image/image.tent") is True
    assert ai_services._is_live_camera_media_source("media-source://local/leaf.jpg") is False


def test_rate_limit_slot_and_monotonic_clock(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Rate limiter enforces single in-flight request, cooldown even at t=0.0, and clean release."""
    assert isinstance(ai_services._monotonic(), float)

    # Releasing before any table exists is a no-op and does not allocate hass.data state.
    ai_services._release_ai_request_slot(hass, "missing_entry")
    assert ai_services._AI_RATE_LIMIT_KEY not in hass.data

    clock = [0.0]
    monkeypatch.setattr(ai_services, "_monotonic", lambda: clock[0])

    ai_services._acquire_ai_request_slot(hass, "entry_a", "Tent A")
    # Releasing a different missing entry leaves entry_a in flight.
    ai_services._release_ai_request_slot(hass, "entry_other")
    with pytest.raises(ServiceValidationError) as err_inflight:
        ai_services._acquire_ai_request_slot(hass, "entry_a", "Tent A")
    assert err_inflight.value.translation_key == "ai_request_in_progress"

    # Separate entry can run concurrently.
    ai_services._acquire_ai_request_slot(hass, "entry_b", "Tent B")
    ai_services._release_ai_request_slot(hass, "entry_b")

    # Cooldown applies even when the previous request started at monotonic t=0.0.
    ai_services._release_ai_request_slot(hass, "entry_a")
    clock[0] = AI_MIN_REQUEST_INTERVAL_SECONDS - 0.1
    with pytest.raises(ServiceValidationError) as err_cooldown:
        ai_services._acquire_ai_request_slot(hass, "entry_a", "Tent A")
    assert err_cooldown.value.translation_key == "ai_rate_limited"

    clock[0] = AI_MIN_REQUEST_INTERVAL_SECONDS
    ai_services._acquire_ai_request_slot(hass, "entry_a", "Tent A")
    ai_services._release_ai_request_slot(hass, "entry_a")


def test_parse_user_attachments_isolation_and_bounds(hass: HomeAssistant) -> None:
    """Attachment parser enforces ownership isolation, defaults MIME types, and caps count."""
    alice_uri, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    bob_uri, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="bob")
    unbound_uri, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id=None)
    extra_1, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    extra_2, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")

    # Non-sequence and bare string/bytes inputs produce empty attachments safely.
    for raw_empty in (None, "media-source://local/x.jpg", b"raw", 123):
        assert ai_services._parse_user_attachments(hass, raw_empty, caller_user_id="alice") == (
            [],
            [],
        )

    # Single mapping input is normalized like cv.ensure_list.
    single_att, single_eph = ai_services._parse_user_attachments(
        hass,
        {"media_content_id": f"  {alice_uri.upper()}  ", "media_content_type": "   "},
        caller_user_id="alice",
    )
    assert single_att == [
        {
            "media_content_id": alice_uri.upper(),
            "media_content_type": "image/jpeg",
        }
    ]
    assert single_eph == [alice_uri.upper()]

    # Foreign uploads are dropped from BOTH attachments and ephemeral cleanup IDs;
    # owned uploads beyond AI_UPLOAD_MAX_PHOTOS are still tracked for cleanup.
    atts, eph = ai_services._parse_user_attachments(
        hass,
        [
            "not-a-mapping",
            {"media_content_id": "   "},
            {"media_content_id": 999},
            {"media_content_id": bob_uri, "media_content_type": "image/jpeg"},
            {"media_content_id": alice_uri, "media_content_type": "image/png"},
            {"media_content_id": unbound_uri, "media_content_type": 123},
            {
                "media_content_id": "media-source://local/ext.webp",
                "media_content_type": "image/webp",
            },
            {"media_content_id": extra_1},
            {"media_content_id": extra_2},
        ],
        caller_user_id="alice",
    )
    assert atts == [
        {"media_content_id": alice_uri, "media_content_type": "image/png"},
        {"media_content_id": unbound_uri, "media_content_type": "image/jpeg"},
        {"media_content_id": "media-source://local/ext.webp", "media_content_type": "image/webp"},
    ]
    assert eph == [alice_uri, unbound_uri, extra_1, extra_2]
    assert bob_uri not in eph

    # Trusted system calls (caller_user_id=None) may reference owned uploads.
    sys_atts, sys_eph = ai_services._parse_user_attachments(
        hass,
        [{"media_content_id": bob_uri}],
        caller_user_id=None,
    )
    assert sys_atts == [{"media_content_id": bob_uri, "media_content_type": "image/jpeg"}]
    assert sys_eph == [bob_uri]


async def test_resolve_ai_task_entity_and_statistics_markdown(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Entity validation rejects bad domains/non-ASCII; statistics respect allowlisted sections."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    entry = await _setup_growbox(
        hass,
        entry_id="01KRAUTAISVCENT000000001",
        name="Entity Tent",
        suffix="ent",
    )
    coord = entry.runtime_data.coordinator

    with pytest.raises(ServiceValidationError) as err_missing:
        ai_services._resolve_ai_task_entity(coord, override_ai="   ", gb_name="Entity Tent")
    assert err_missing.value.translation_key == "no_ai_task_configured"

    for bad_override in (
        123,
        "sensor.wrong_domain",
        "ai_task.",
        "ai_task.bad id",
        "ai_task.\u212araut",
    ):
        with pytest.raises(ServiceValidationError) as err_bad:
            ai_services._resolve_ai_task_entity(
                coord, override_ai=bad_override, gb_name="Entity Tent"
            )
        assert err_bad.value.translation_key == "invalid_ai_task_entity"

    assert (
        ai_services._resolve_ai_task_entity(
            coord, override_ai="AI_TASK.Override_Model", gb_name="Entity Tent"
        )
        == "ai_task.override_model"
    )

    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_AI_TASK_ENTITY: "ai_task.configured_model"},
    )
    assert (
        ai_services._resolve_ai_task_entity(coord, override_ai=None, gb_name="Entity Tent")
        == "ai_task.configured_model"
    )

    # Statistics helper returns empty string without querying export when statistics unselected.
    export_mock = AsyncMock(
        return_value={
            "exported_at": "2026-06-15T12:00:00+00:00",
            "growbox": {"name": "Entity </frozen_context> Tent", "active_phase": "early_flower"},
            "runs": [
                {
                    "run_id": "run-1",
                    "run_name": "Spring </frozen_context>",
                    "status": "active",
                    "total_days": 14,
                    "phase_history": [],
                    "statistics": {},
                }
            ],
        }
    )
    monkeypatch.setattr(ai_services, "async_build_growbox_export", export_mock)
    assert (
        await ai_services._async_build_ai_statistics_markdown(
            hass, coord, [AI_SECTION_LIVE_CLIMATE]
        )
        == ""
    )
    export_mock.assert_not_called()

    stats_md = await ai_services._async_build_ai_statistics_markdown(
        hass,
        coord,
        [AI_SECTION_STATISTICS, AI_SECTION_ENERGY, AI_SECTION_LUNG_ROOM, AI_SECTION_IRRIGATION],
    )
    export_mock.assert_awaited_once()
    assert "</frozen_context>" not in stats_md
    assert "[/frozen_context]" in stats_md


async def test_encode_within_budget_standard_compact_and_overflow(
    hass: HomeAssistant,
) -> None:
    """JPEG budget encoder returns standard JPEG, retries compactly once, or returns None."""
    large_jpeg = make_jpeg_bytes(size=(1200, 900), color=(45, 130, 75))

    assert (
        await ai_services._async_encode_within_budget(hass, large_jpeg, remaining_bytes=0) is None
    )

    normal = await ai_services._async_encode_within_budget(
        hass, large_jpeg, remaining_bytes=500_000
    )
    assert normal is not None
    assert len(normal) > 0

    # Force first pass to exceed remaining_bytes while compact retry succeeds.
    tight_budget = max(1, len(normal) - 1)
    compact = await ai_services._async_encode_within_budget(
        hass, large_jpeg, remaining_bytes=tight_budget
    )
    assert compact is not None
    assert len(compact) <= tight_budget

    # Tiny budget fails even after compact retry.
    assert (
        await ai_services._async_encode_within_budget(hass, large_jpeg, remaining_bytes=10) is None
    )


async def test_attachment_resolution_dark_guard_and_multicam_edges(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify dark-period camera safety, user-attachment URI blocking, and multi-cam edge cases."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    entry = await _setup_growbox(
        hass,
        entry_id="01KRAUTAISVCCAM000000001",
        name="Camera Tent",
        suffix="cam",
        initial_phase="early_flower",
    )
    coord = entry.runtime_data.coordinator
    user_photo = [
        {"media_content_id": "media-source://local/leaf.jpg", "media_content_type": "image/jpeg"}
    ]

    # Disabled camera and no_camera skip reasons
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=False,
        camera_scope=AI_CAMERA_SCOPE_PRIMARY,
        user_attachments=user_photo,
        ephemeral_ids=[],
    )
    assert (atts, attached, skip_reason, labels) == (user_photo, False, "disabled", [])

    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_PRIMARY,
        user_attachments=[],
        ephemeral_ids=[],
    )
    assert (atts, attached, skip_reason, labels) == ([], False, "no_camera", [])

    # Configure camera.* and image.* entities
    hass.states.async_set("camera.svc_top", "idle")
    hass.states.async_set("image.svc_side", "2026-06-15T12:00:00+00:00")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.svc_top", "label": "Top"},
                {"entity_id": "image.svc_side", "label": "Side"},
            ],
        },
    )

    # Caller-supplied live camera URI is allowed when lights are on.
    cam_user_att = [
        {
            "media_content_id": "media-source://camera/camera.svc_top",
            "media_content_type": "image/jpeg",
        }
    ]
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=False,
        camera_scope=AI_CAMERA_SCOPE_PRIMARY,
        user_attachments=cam_user_att,
        ephemeral_ids=[],
    )
    assert atts == cam_user_att
    assert attached is False
    assert skip_reason == "disabled"

    # Flowering dark period via tick-level fail-closed fallback (block_key=None, coord.data=None)
    orig_data = coord.data
    coord.data = None
    with pytest.raises(ServiceValidationError) as err_flower_fallback:
        await ai_services._async_resolve_ai_attachments(
            hass,
            coord,
            gb_name="Camera Tent",
            want_camera=True,
            camera_scope=AI_CAMERA_SCOPE_PRIMARY,
            user_attachments=[
                {
                    "media_content_id": "MEDIA-SOURCE://IMAGE/image.svc_side",
                    "media_content_type": "image/jpeg",
                }
            ],
            ephemeral_ids=[],
        )
    assert err_flower_fallback.value.translation_key == "dark_period_flowering_snapshot_blocked"

    # Non-flowering dark period via tick-level fail-closed fallback
    coord.data = orig_data
    await coord.async_select_phase_option("early_veg")
    coord.data = None
    with pytest.raises(ServiceValidationError) as err_veg_fallback:
        await ai_services._async_resolve_ai_attachments(
            hass,
            coord,
            gb_name="Camera Tent",
            want_camera=True,
            camera_scope=AI_CAMERA_SCOPE_PRIMARY,
            user_attachments=cam_user_att,
            ephemeral_ids=[],
        )
    assert err_veg_fallback.value.translation_key == "dark_period_snapshot_blocked"

    # Flowering dark period via live camera_capture_block_key() blocks caller camera URI and skips tent cam
    coord.data = orig_data
    await coord.async_select_phase_option("early_flower")
    freezer.move_to("2026-06-15T23:00:00+00:00")
    await coord.async_refresh()
    with pytest.raises(ServiceValidationError) as err_flower_live:
        await ai_services._async_resolve_ai_attachments(
            hass,
            coord,
            gb_name="Camera Tent",
            want_camera=True,
            camera_scope=AI_CAMERA_SCOPE_ALL,
            user_attachments=cam_user_att,
            ephemeral_ids=[],
        )
    assert err_flower_live.value.translation_key == "dark_period_flowering_snapshot_blocked"

    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_ALL,
        user_attachments=user_photo,
        ephemeral_ids=[],
    )
    assert (atts, attached, skip_reason, labels) == (user_photo, False, "dark_period_guard", [])

    # Back to lights-on for multi-view capture edge cases
    freezer.move_to("2026-06-15T12:00:00+00:00")
    await coord.async_refresh()

    # Exact budget exhaustion on camera 1 stops loop before fetching camera 2.
    fetched_ids: list[str] = []
    small_jpeg = make_jpeg_bytes(size=(200, 150), color=(60, 140, 80))
    encoded_one = await ai_services._async_encode_within_budget(
        hass, small_jpeg, remaining_bytes=500_000
    )
    assert encoded_one is not None

    async def _track_fetch(_hass: HomeAssistant, eid: str) -> bytes | None:
        fetched_ids.append(eid)
        return small_jpeg

    monkeypatch.setattr(ai_services, "async_fetch_camera_bytes", _track_fetch)
    monkeypatch.setattr(ai_services, "AI_CAMERA_MAX_TOTAL_BYTES", len(encoded_one))
    ephemeral_ids: list[str] = []
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_ALL,
        user_attachments=[],
        ephemeral_ids=ephemeral_ids,
    )
    assert attached is True
    assert skip_reason is None
    assert labels == ["Top"]
    assert fetched_ids == ["camera.svc_top"]
    assert len(ephemeral_ids) == 1
    for mid in ephemeral_ids:
        delete_ephemeral_ai_photo(hass, mid)

    # Corrupt frame + missing fetch + oversized frame -> camera_unavailable
    monkeypatch.setattr(ai_services, "AI_CAMERA_MAX_TOTAL_BYTES", 20)

    async def _mixed_bad_fetch(_hass: HomeAssistant, eid: str) -> bytes | None:
        return b"not-an-image" if eid == "camera.svc_top" else small_jpeg

    monkeypatch.setattr(ai_services, "async_fetch_camera_bytes", _mixed_bad_fetch)
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_ALL,
        user_attachments=[],
        ephemeral_ids=[],
    )
    assert (atts, attached, skip_reason, labels) == ([], False, "camera_unavailable", [])

    # None fetch skipped cleanly
    monkeypatch.setattr(ai_services, "async_fetch_camera_bytes", AsyncMock(return_value=None))
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_ALL,
        user_attachments=[],
        ephemeral_ids=[],
    )
    assert (atts, attached, skip_reason, labels) == ([], False, "camera_unavailable", [])

    # Mid-loop sunset before camera 1 reports dark_period_guard; before camera 2 keeps camera 1.
    monkeypatch.setattr(ai_services, "AI_CAMERA_MAX_TOTAL_BYTES", 1_500_000)
    monkeypatch.setattr(ai_services, "async_fetch_camera_bytes", AsyncMock(return_value=small_jpeg))
    calls = 0

    def _sunset_before_cam1(*, allow_dark: bool = False) -> str | None:
        nonlocal calls
        calls += 1
        return None if calls == 1 else "dark_period_flowering_snapshot_blocked"

    monkeypatch.setattr(coord, "camera_capture_block_key", _sunset_before_cam1)
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_ALL,
        user_attachments=[],
        ephemeral_ids=[],
    )
    assert (atts, attached, skip_reason, labels) == ([], False, "dark_period_guard", [])

    calls2 = 0

    def _sunset_before_cam2(*, allow_dark: bool = False) -> str | None:
        nonlocal calls2
        calls2 += 1
        return None if calls2 <= 2 else "dark_period_flowering_snapshot_blocked"

    monkeypatch.setattr(coord, "camera_capture_block_key", _sunset_before_cam2)
    eph_cam1: list[str] = []
    atts, attached, skip_reason, labels = await ai_services._async_resolve_ai_attachments(
        hass,
        coord,
        gb_name="Camera Tent",
        want_camera=True,
        camera_scope=AI_CAMERA_SCOPE_ALL,
        user_attachments=[],
        ephemeral_ids=eph_cam1,
    )
    assert attached is True
    assert skip_reason is None
    assert labels == ["Top"]
    for mid in eph_cam1:
        delete_ephemeral_ai_photo(hass, mid)


async def test_handle_analyze_growbox_cleanup_on_errors_and_cancellation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Ephemeral user and camera photos and slots are cleaned up on early error, failure, or cancel."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    clock = [100.0]

    def _advance_clock() -> float:
        clock[0] += 10.0
        return clock[0]

    monkeypatch.setattr(ai_services, "_monotonic", _advance_clock)
    hass.states.async_set("image.cancel_cam", "2026-06-15T12:00:00+00:00")
    entry = await _setup_growbox(
        hass,
        entry_id="01KRAUTAISVCCAN000000001",
        name="Cleanup Tent",
        suffix="clean",
        options={
            CONF_AI_TASK_ENTITY: "ai_task.local_llm",
            CONF_TENT_CAMERAS: [{"entity_id": "image.cancel_cam", "label": "Canopy"}],
        },
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    # 1) Early ai_task_unavailable error still deletes uploaded ephemeral photos.
    early_photo, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    with pytest.raises(ServiceValidationError) as err_unavail:
        await _handle_analyze_growbox(
            hass,
            _call(
                hass,
                {
                    ATTR_ENTITY_ID: status_eid,
                    ATTR_ATTACHMENTS: [{"media_content_id": early_photo}],
                },
                user_id="alice",
            ),
        )
    assert err_unavail.value.translation_key == "ai_task_unavailable"
    assert not hass.data.get(_STORE_KEY)

    # 2) Cancellation mid-request cleans up BOTH user upload and ephemeral camera JPEG, and releases slot.
    small_jpeg = make_jpeg_bytes(size=(300, 200), color=(50, 120, 60))
    monkeypatch.setattr(ai_services, "async_fetch_camera_bytes", AsyncMock(return_value=small_jpeg))
    started = asyncio.Event()
    mode = {"behavior": "cancel"}

    async def _controlled_ai(_call: ServiceCall) -> ServiceResponse:
        if mode["behavior"] == "cancel":
            started.set()
            await asyncio.sleep(60)
        if mode["behavior"] == "max_tokens":
            raise HomeAssistantError("finish_reason: length")
        if mode["behavior"] == "generic_err":
            raise HomeAssistantError("upstream 503")
        if mode["behavior"] == "whitespace":
            return {"data": "   "}
        return {"data": "Healthy canopy."}

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _controlled_ai,
        supports_response=SupportsResponse.ONLY,
    )

    cancel_photo, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    task = asyncio.create_task(
        _handle_analyze_growbox(
            hass,
            _call(
                hass,
                {
                    ATTR_ENTITY_ID: status_eid,
                    ATTR_ATTACHMENTS: [
                        {"media_content_id": cancel_photo},
                        {"media_content_id": cancel_photo},
                    ],
                },
                user_id="alice",
            ),
        )
    )
    await started.wait()
    # Both user photo and image.* ephemeral frame are live while ai_task is running.
    assert len(hass.data.get(_STORE_KEY, {})) == 2

    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert not hass.data.get(_STORE_KEY)
    assert hass.data[ai_services._AI_RATE_LIMIT_KEY][entry.entry_id]["in_flight"] is False

    # 3) Max-tokens error translates cleanly; generic HomeAssistantError passes through.
    mode["behavior"] = "max_tokens"
    with pytest.raises(HomeAssistantError) as err_tok:
        await _handle_analyze_growbox(
            hass,
            _call(
                hass, {ATTR_ENTITY_ID: status_eid, ATTR_INCLUDE_SECTIONS: [AI_SECTION_LIVE_CLIMATE]}
            ),
        )
    assert err_tok.value.translation_key == "ai_max_output_tokens_reached"
    assert err_tok.value.translation_placeholders == {"ai_entity": "ai_task.local_llm"}

    mode["behavior"] = "generic_err"
    with pytest.raises(HomeAssistantError, match="upstream 503"):
        await _handle_analyze_growbox(
            hass,
            _call(
                hass, {ATTR_ENTITY_ID: status_eid, ATTR_INCLUDE_SECTIONS: [AI_SECTION_LIVE_CLIMATE]}
            ),
        )

    # 4) Whitespace-only AI response uses localized fallback and omits empty attachments key.
    mode["behavior"] = "whitespace"
    orig_lang = hass.config.language
    hass.config.language = "de"
    try:
        resp_ws = await _handle_analyze_growbox(
            hass,
            _call(
                hass,
                {
                    ATTR_ENTITY_ID: status_eid,
                    ATTR_INCLUDE_SECTIONS: [AI_SECTION_LIVE_CLIMATE],
                },
            ),
        )
    finally:
        hass.config.language = orig_lang
    assert isinstance(resp_ws, dict)
    assert resp_ws["analysis"] == "Keine KI-Antwort erhalten."
    assert resp_ws["language"] == "de"


async def test_handle_analyze_growbox_timeout_and_validation_cleanup(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Timeout and early direct-call validation errors purge uploads and release slots."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    clock = [100.0]

    def _advance_clock() -> float:
        clock[0] += 10.0
        return clock[0]

    monkeypatch.setattr(ai_services, "_monotonic", _advance_clock)
    entry = await _setup_growbox(
        hass,
        entry_id="01KRAUTAISVCTMO000000001",
        name="Timeout Tent",
        suffix="tmo",
        options={CONF_AI_TASK_ENTITY: "ai_task.local_llm"},
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    async def _timeout_ai(_call: ServiceCall) -> ServiceResponse:
        raise TimeoutError("provider timed out")

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _timeout_ai,
        supports_response=SupportsResponse.ONLY,
    )

    # Direct-call validation failure purges owned photo before reaching ai_task.
    val_photo, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    with pytest.raises(vol.Invalid):
        await _handle_analyze_growbox(
            hass,
            _call(
                hass,
                {
                    ATTR_ENTITY_ID: status_eid,
                    ATTR_REFRESH_CONTEXT: "definitely_not_bool",
                    ATTR_ATTACHMENTS: [{"media_content_id": val_photo}],
                },
                user_id="alice",
            ),
        )
    assert not hass.data.get(_STORE_KEY)

    # Provider TimeoutError propagates cleanly while releasing slot and purging user photo.
    tmo_photo, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    with pytest.raises(TimeoutError, match="provider timed out"):
        await _handle_analyze_growbox(
            hass,
            _call(
                hass,
                {
                    ATTR_ENTITY_ID: status_eid,
                    ATTR_INCLUDE_SECTIONS: [AI_SECTION_LIVE_CLIMATE],
                    ATTR_ATTACHMENTS: [{"media_content_id": tmo_photo}],
                },
                user_id="alice",
            ),
        )
    assert not hass.data.get(_STORE_KEY)
    assert hass.data[ai_services._AI_RATE_LIMIT_KEY][entry.entry_id]["in_flight"] is False


async def test_handle_analyze_growbox_turns_and_multi_growbox_isolation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify single-box Turn 1/2 flows, direct refresh_context coercion, and multi-box cleanup."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T12:00:00+00:00")
    clock = [100.0]

    def _advance_clock() -> float:
        clock[0] += 10.0
        return clock[0]

    monkeypatch.setattr(ai_services, "_monotonic", _advance_clock)
    hass.states.async_set("camera.box1_top", "idle")
    hass.states.async_set("image.box1_side", "2026-06-15T12:00:00+00:00")
    hass.states.async_set("camera.box2_top", "idle")

    entry_a = await _setup_growbox(
        hass,
        entry_id="01KRAUTAISVCMUL000000001",
        name="Alpha Tent",
        suffix="alpha",
        options={
            CONF_AI_TASK_ENTITY: "ai_task.local_llm",
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.box1_top", "label": "Alpha Top"},
                {"entity_id": "image.box1_side", "label": "Alpha Side"},
            ],
        },
    )
    entry_b = await _setup_growbox(
        hass,
        entry_id="01KRAUTAISVCMUL000000002",
        name="Beta Tent",
        suffix="beta",
        options={
            CONF_AI_TASK_ENTITY: "ai_task.local_llm",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.box2_top", "label": "Beta Top"}],
        },
    )

    small_jpeg = make_jpeg_bytes(size=(240, 180), color=(40, 110, 60))
    monkeypatch.setattr(ai_services, "async_fetch_camera_bytes", AsyncMock(return_value=small_jpeg))

    store_counts_during_call: list[int] = []
    ai_calls: list[dict[str, Any]] = []

    async def _recording_ai(call: ServiceCall) -> ServiceResponse:
        ai_calls.append(dict(call.data))
        store_counts_during_call.append(len(hass.data.get(_STORE_KEY, {})))
        return {"data": f"Analysis #{len(ai_calls)}"}

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _recording_ai,
        supports_response=SupportsResponse.ONLY,
    )

    # Multi-growbox call with user photo + camera_scope="all":
    # Alpha creates 2 camera frames (+1 user photo = 3 in RAM), cleans up its 2 camera frames
    # before Beta runs (Beta sees only the 1 user photo in RAM + its direct camera.* URI),
    # and the outer finally deletes the user photo on exit.
    shared_user_photo, _ = store_ephemeral_ai_photo(hass, _VALID_JPEG, owner_id="alice")
    multi_resp = await _handle_analyze_growbox(
        hass,
        _call(
            hass,
            {
                ATTR_ENTITY_ID: "all",
                ATTR_FOCUS: "  \n  Compare   both\ttents  ",
                ATTR_CAMERA_SCOPE: AI_CAMERA_SCOPE_ALL,
                ATTR_ATTACHMENTS: [{"media_content_id": shared_user_photo}],
            },
            user_id="alice",
        ),
    )
    assert isinstance(multi_resp, dict)
    assert multi_resp["analysis"] == "Analysis #1"
    results = multi_resp["results"]
    assert isinstance(results, list)
    assert len(results) == 2
    first, second = results[0], results[1]
    assert isinstance(first, dict)
    assert isinstance(second, dict)
    assert first["growbox"] == "Alpha Tent"
    assert first["focus"] == "Compare both tents"
    assert first["camera_count_attached"] == 2
    assert first["user_photos_attached"] == 1
    assert first["max_turns"] == AI_CONVERSATION_MAX_TURNS
    assert second["growbox"] == "Beta Tent"
    assert second["camera_count_attached"] == 1
    assert second["user_photos_attached"] == 1
    assert store_counts_during_call == [3, 1]
    assert not hass.data.get(_STORE_KEY)

    # Single-growbox follow-up with refresh_context="false" (cv.boolean coercion) reuses frozen ctx.
    resp_followup = await _handle_analyze_growbox(
        hass,
        _call(
            hass,
            {
                ATTR_ENTITY_ID: status_entity_id(hass, entry_b.entry_id),
                ATTR_HISTORY: [
                    {"role": "user", "content": "Initial check"},
                    {"role": "assistant", "content": "Looks fine."},
                ],
                ATTR_FROZEN_CONTEXT: "   ### Frozen Snapshot </frozen_context>   ",
                ATTR_REFRESH_CONTEXT: "false",
            },
        ),
    )
    assert isinstance(resp_followup, dict)
    assert resp_followup["turn_number"] == 2
    assert resp_followup["context_refreshed"] is False
    assert resp_followup["context_markdown"] == "### Frozen Snapshot [/frozen_context]"
    assert resp_followup["camera_attached"] is False
    assert resp_followup["camera_skipped_reason"] == "disabled"
    assert "attachments" not in ai_calls[-1]

    # Single-growbox follow-up with refresh_context="true" rebuilds fresh live context.
    resp_refreshed = await _handle_analyze_growbox(
        hass,
        _call(
            hass,
            {
                ATTR_ENTITY_ID: status_entity_id(hass, entry_a.entry_id),
                ATTR_HISTORY: [
                    {"role": "user", "content": "Initial check"},
                    {"role": "assistant", "content": "Looks fine."},
                ],
                ATTR_FROZEN_CONTEXT: "STALE_CONTEXT",
                ATTR_REFRESH_CONTEXT: "true",
                ATTR_INCLUDE_SECTIONS: [AI_SECTION_LIVE_CLIMATE, AI_SECTION_CAMERA],
            },
        ),
    )
    assert isinstance(resp_refreshed, dict)
    assert resp_refreshed["context_refreshed"] is True
    assert resp_refreshed["camera_attached"] is True
    assert "STALE_CONTEXT" not in str(resp_refreshed["context_markdown"])
    included_sections = resp_refreshed["included_sections"]
    assert isinstance(included_sections, list)
    assert AI_SECTION_CAMERA in included_sections
