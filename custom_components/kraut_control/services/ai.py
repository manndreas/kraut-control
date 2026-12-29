"""Read-only AI Grow Check service handler (``kraut_control.analyze_growbox``)."""

from __future__ import annotations

import logging
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import partial
from typing import Final, TypedDict

import probatio as vol
from homeassistant.core import Context, HomeAssistant, ServiceCall, ServiceResponse, valid_entity_id
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey
from homeassistant.util.json import JsonObjectType, JsonValueType

from ..advisors.ai import (
    AI_CAMERA_MAX_TOTAL_BYTES,
    AI_CAMERA_SCOPE_ALL,
    AI_CAMERA_SCOPE_PRIMARY,
    AI_CAMERA_SCOPES,
    AI_FOCUS_MAX_LENGTH,
    AI_SECTION_CAMERA,
    AI_SECTION_ENERGY,
    AI_SECTION_IRRIGATION,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_STATISTICS,
    AI_UPLOAD_MAX_PHOTOS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
    ALL_AI_SECTIONS,
    AiHistoryTurn,
    available_ai_sections,
    build_ai_grow_check_instructions,
    build_live_context_markdown,
    is_ai_max_tokens_error,
    resolve_selected_ai_sections,
    sanitize_prompt_block,
    validate_and_normalize_ai_history,
)
from ..cameras import ConfiguredCamera, camera_display_label, resolve_configured_cameras
from ..coercion import opt_str
from ..const import (
    AI_CONVERSATION_MAX_TURNS,
    AI_FROZEN_CONTEXT_MAX_CHARS,
    AI_MIN_REQUEST_INTERVAL_SECONDS,
    CONF_AI_TASK_ENTITY,
    DOMAIN,
    MAX_JOURNAL_BODY_LENGTH,
)
from ..coordinator import KrautControlCoordinator
from ..i18n import normalize_language, t
from ..identifiers import entry_display_name
from ..media_source import (
    delete_ephemeral_ai_photo,
    is_ephemeral_ai_photo_owned_by,
    store_ephemeral_ai_photo,
)
from ..runs.export import (
    RUN_SELECTION_CURRENT,
    async_build_growbox_export,
    build_ai_export_view,
    format_export_markdown,
)
from ..runs.snapshots import async_fetch_camera_bytes, encode_snapshot_jpeg
from .const import (
    ATTR_ATTACHMENTS,
    ATTR_CAMERA_SCOPE,
    ATTR_FOCUS,
    ATTR_FROZEN_CONTEXT,
    ATTR_HISTORY,
    ATTR_INCLUDE_SECTIONS,
    ATTR_REFRESH_CONTEXT,
)
from .targeting import _bounded_text, _resolve_target_coordinators

__all__ = [
    "ANALYZE_GROWBOX_SCHEMA",
    "_handle_analyze_growbox",
]

_LOGGER: Final = logging.getLogger(__name__)

_DEFAULT_ATTACHMENT_MIME_TYPE: Final = "image/jpeg"
_LIVE_CAMERA_MEDIA_SOURCE_PREFIXES: Final[tuple[str, ...]] = (
    "media-source://camera/",
    "media-source://image/",
)

_AI_CAMERA_MAX_WIDTH: Final = 1024
_AI_CAMERA_JPEG_QUALITY: Final = 78
_AI_CAMERA_COMPACT_MAX_WIDTH: Final = 640
_AI_CAMERA_COMPACT_JPEG_QUALITY: Final = 65


class _RateLimitSlot(TypedDict):
    """Per-entry concurrency and cooldown tracking state."""

    in_flight: bool
    last_started: float | None


@dataclass(frozen=True, slots=True)
class _PreparedAnalyzeRequest:
    """Validated request inputs shared across all targeted growboxes."""

    override_ai: object
    focus: str
    camera_scope: str
    include_sections: list[str] | None
    history: list[AiHistoryTurn]
    frozen_context: str
    turn_number: int
    resolved_lang: str
    user_attachments: list[dict[str, str]]


_AI_RATE_LIMIT_KEY: Final[HassKey[dict[str, _RateLimitSlot]]] = HassKey(f"{DOMAIN}_ai_rate_limit")
_MAX_AI_FOCUS_INPUT_CHARS: Final = 4096
_MAX_AI_MEDIA_ID_LENGTH: Final = 512
_MAX_AI_MIME_TYPE_LENGTH: Final = 128
_AI_FOCUS_VALIDATOR: Final = _bounded_text(_MAX_AI_FOCUS_INPUT_CHARS, allow_newlines=True)
_AI_FROZEN_CONTEXT_VALIDATOR: Final = _bounded_text(
    AI_FROZEN_CONTEXT_MAX_CHARS * 2, allow_newlines=True
)
_AI_HISTORY_CONTENT_VALIDATOR: Final = _bounded_text(MAX_JOURNAL_BODY_LENGTH, allow_newlines=True)
_AI_MEDIA_ID_VALIDATOR: Final = _bounded_text(_MAX_AI_MEDIA_ID_LENGTH)
_AI_MIME_TYPE_VALIDATOR: Final = _bounded_text(_MAX_AI_MIME_TYPE_LENGTH)

_AI_ATTACHMENT_SCHEMA: Final = vol.Schema(
    {
        vol.Required("media_content_id"): _AI_MEDIA_ID_VALIDATOR,
        vol.Optional(
            "media_content_type", default=_DEFAULT_ATTACHMENT_MIME_TYPE
        ): _AI_MIME_TYPE_VALIDATOR,
    },
    extra=vol.ALLOW_EXTRA,
)

_AI_HISTORY_ITEM_SCHEMA: Final = vol.Schema(
    {
        vol.Required("role"): vol.In(["user", "assistant"]),
        vol.Required("content"): _AI_HISTORY_CONTENT_VALIDATOR,
    },
    extra=vol.ALLOW_EXTRA,
)


def _optional_ai_task_entity(value: object) -> str | None:
    """Treat blank/None blueprint values as unset; validate non-empty values as ``ai_task.*``."""
    if value is None:
        return None
    if isinstance(value, str) and not value.strip():
        return None
    return str(cv.entity_domain("ai_task")(value))


_ANALYZE_GROWBOX_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(CONF_AI_TASK_ENTITY): _optional_ai_task_entity,
    vol.Optional(ATTR_FOCUS): _AI_FOCUS_VALIDATOR,
    vol.Optional(ATTR_CAMERA_SCOPE, default=AI_CAMERA_SCOPE_PRIMARY): vol.In(
        list(AI_CAMERA_SCOPES)
    ),
    vol.Optional(ATTR_INCLUDE_SECTIONS): vol.All(
        cv.ensure_list,
        [vol.In(list(ALL_AI_SECTIONS))],
    ),
    vol.Optional(ATTR_ATTACHMENTS): vol.All(
        cv.ensure_list,
        vol.Length(max=AI_UPLOAD_MAX_PHOTOS),
        [_AI_ATTACHMENT_SCHEMA],
    ),
    vol.Optional(ATTR_HISTORY): vol.All(
        cv.ensure_list,
        [_AI_HISTORY_ITEM_SCHEMA],
    ),
    vol.Optional(ATTR_FROZEN_CONTEXT): _AI_FROZEN_CONTEXT_VALIDATOR,
    vol.Optional(ATTR_REFRESH_CONTEXT, default=False): cv.boolean,
}
ANALYZE_GROWBOX_SCHEMA: Final = vol.Schema(_ANALYZE_GROWBOX_FIELDS)


def _monotonic() -> float:
    return time.monotonic()


def _ai_rate_limit_table(hass: HomeAssistant) -> dict[str, _RateLimitSlot]:
    table: dict[str, _RateLimitSlot] | None = hass.data.get(_AI_RATE_LIMIT_KEY)
    if table is None:
        table = {}
        hass.data[_AI_RATE_LIMIT_KEY] = table
    return table


def _acquire_ai_request_slot(hass: HomeAssistant, entry_id: str, gb_name: str) -> None:
    """Enforce 1 in-flight AI request per growbox and minimum cooldown interval."""
    table = _ai_rate_limit_table(hass)
    slot = table.setdefault(entry_id, {"in_flight": False, "last_started": None})
    if slot["in_flight"]:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_request_in_progress",
            translation_placeholders={"growbox": gb_name},
        )
    now_mono = _monotonic()
    last_started = slot["last_started"]
    if last_started is not None and (now_mono - last_started) < AI_MIN_REQUEST_INTERVAL_SECONDS:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_rate_limited",
            translation_placeholders={"growbox": gb_name},
        )
    slot["in_flight"] = True
    slot["last_started"] = now_mono


def _release_ai_request_slot(hass: HomeAssistant, entry_id: str) -> None:
    table = hass.data.get(_AI_RATE_LIMIT_KEY)
    if table is not None and (slot := table.get(entry_id)) is not None:
        slot["in_flight"] = False


def _parse_bool(data: Mapping[str, object], key: str, *, default: bool) -> bool:
    """Return a ``cv.boolean``-coerced flag value, or ``default`` when omitted/``None``."""
    raw = data.get(key)
    if raw is None:
        return default
    return cv.boolean(raw)


def _normalize_focus_input(raw_focus: object) -> str:
    """Collapse whitespace before slicing so leading spaces/newlines never eat the focus budget."""
    if not isinstance(raw_focus, str):
        return ""
    return " ".join(raw_focus.split())[:AI_FOCUS_MAX_LENGTH].strip()


def _normalize_frozen_context(raw_frozen_ctx: object, *, refresh_context: bool) -> str:
    """Sanitize and bound optional frozen telemetry context unless refresh is requested."""
    if refresh_context or not isinstance(raw_frozen_ctx, str):
        return ""
    stripped = raw_frozen_ctx.strip()
    if not stripped:
        return ""
    # Bound length inside sanitize_prompt_block so truncation cannot expose an unclosed tag.
    return sanitize_prompt_block(
        stripped,
        max_length=AI_FROZEN_CONTEXT_MAX_CHARS,
    ).strip()


def _parse_camera_scope(raw_scope: object) -> str:
    """Validate optional ``camera_scope``, defaulting to primary when omitted or ``None``."""
    if raw_scope is None:
        return AI_CAMERA_SCOPE_PRIMARY
    cleaned = opt_str(raw_scope)
    if cleaned is not None and cleaned in AI_CAMERA_SCOPES:
        return cleaned
    raise vol.Invalid(f"Invalid camera_scope: {raw_scope!r}")


def _parse_include_sections(raw_sections: object) -> list[str] | None:
    """Validate optional ``include_sections`` as a list of canonical AI section keys."""
    if raw_sections is None:
        return None
    if isinstance(raw_sections, str):
        items: Sequence[object] = (raw_sections,)
    elif isinstance(raw_sections, Sequence) and not isinstance(
        raw_sections, (bytes, bytearray, memoryview)
    ):
        items = raw_sections
    else:
        raise vol.Invalid("include_sections must be a list of valid AI sections")
    sections: list[str] = []
    for item in items:
        if not isinstance(item, str) or item not in ALL_AI_SECTIONS:
            raise vol.Invalid(f"Invalid AI section: {item!r}")
        sections.append(item)
    return sections


def _is_ephemeral_upload_uri(media_content_id: str) -> bool:
    """Return True when ``media_content_id`` targets an ephemeral KrautControl AI upload."""
    return media_content_id.lower().startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX.lower())


def _is_live_camera_media_source(media_content_id: str) -> bool:
    """Return True when ``media_content_id`` targets a live HA camera or image media source."""
    return media_content_id.strip().lower().startswith(_LIVE_CAMERA_MEDIA_SOURCE_PREFIXES)


def _iter_attachment_mappings(raw_attachments: object) -> list[Mapping[str, object]]:
    """Extract mapping entries from an optional attachment list or single mapping."""
    if isinstance(raw_attachments, Mapping):
        return [raw_attachments]
    if isinstance(raw_attachments, Sequence) and not isinstance(
        raw_attachments, (str, bytes, bytearray, memoryview)
    ):
        return [item for item in raw_attachments if isinstance(item, Mapping)]
    return []


def _parse_user_attachments(
    hass: HomeAssistant,
    raw_attachments: object,
    *,
    caller_user_id: str | None,
) -> tuple[list[dict[str, str]], list[str]]:
    """Normalize caller attachments, enforcing per-user ephemeral upload isolation."""
    attachments: list[dict[str, str]] = []
    ephemeral_ids: list[str] = []
    for item in _iter_attachment_mappings(raw_attachments):
        media_id = opt_str(item.get("media_content_id"))
        if media_id is None:
            continue
        is_upload = _is_ephemeral_upload_uri(media_id)
        # Interactive user calls carry context.user_id and stay isolated to their own
        # (or unbound) uploads; trusted backend automation calls have user_id=None.
        if (
            is_upload
            and caller_user_id is not None
            and not is_ephemeral_ai_photo_owned_by(hass, media_id, caller_user_id)
        ):
            continue
        if is_upload:
            ephemeral_ids.append(media_id)
        if len(attachments) < AI_UPLOAD_MAX_PHOTOS:
            mime_type = opt_str(item.get("media_content_type")) or _DEFAULT_ATTACHMENT_MIME_TYPE
            attachments.append(
                {
                    "media_content_id": media_id,
                    "media_content_type": mime_type,
                }
            )
    return attachments, ephemeral_ids


def _resolve_ai_task_entity(
    coord: KrautControlCoordinator,
    *,
    override_ai: object,
    gb_name: str,
) -> str:
    """Resolve and validate the ``ai_task.*`` entity for one growbox."""
    if override_ai is not None and not isinstance(override_ai, str):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_ai_task_entity",
            translation_placeholders={"ai_entity": str(override_ai)},
        )
    ai_entity = opt_str(override_ai) or opt_str(coord.entry.options.get(CONF_AI_TASK_ENTITY))
    if ai_entity is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="no_ai_task_configured",
            translation_placeholders={"growbox": gb_name},
        )
    normalized = ai_entity.lower()
    if (
        not ai_entity.isascii()
        or not normalized.startswith("ai_task.")
        or not valid_entity_id(normalized)
    ):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_ai_task_entity",
            translation_placeholders={"ai_entity": ai_entity},
        )
    return normalized


async def _async_build_ai_statistics_markdown(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    selected: Sequence[str],
) -> str:
    if AI_SECTION_STATISTICS not in selected:
        return ""
    gb_payload = await async_build_growbox_export(
        hass,
        coord.entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=True,
        include_timelapse=False,
        include_setup_advisor=False,
        include_journal_and_media=False,
    )
    # Allowlist view keeps section opt-outs airtight: hardware, journal, snapshots, notes,
    # energy, lung room, and irrigation are only sent when explicitly enabled via their sections.
    ai_view = build_ai_export_view(
        gb_payload,
        include_energy=AI_SECTION_ENERGY in selected,
        include_lung_room=AI_SECTION_LUNG_ROOM in selected,
        include_irrigation=AI_SECTION_IRRIGATION in selected,
    )
    return sanitize_prompt_block(format_export_markdown([ai_view]))


async def _async_encode_within_budget(
    hass: HomeAssistant,
    raw_bytes: bytes,
    *,
    remaining_bytes: int,
) -> bytes | None:
    """Encode ``raw_bytes`` to JPEG under ``remaining_bytes``, retrying compactly once."""
    if remaining_bytes <= 0:
        return None
    jpeg = await hass.async_add_executor_job(
        partial(
            encode_snapshot_jpeg,
            raw_bytes,
            max_width=_AI_CAMERA_MAX_WIDTH,
            quality=_AI_CAMERA_JPEG_QUALITY,
        )
    )
    if len(jpeg) <= remaining_bytes:
        return jpeg
    compact = await hass.async_add_executor_job(
        partial(
            encode_snapshot_jpeg,
            raw_bytes,
            max_width=_AI_CAMERA_COMPACT_MAX_WIDTH,
            quality=_AI_CAMERA_COMPACT_JPEG_QUALITY,
        )
    )
    return compact if len(compact) <= remaining_bytes else None


def _guard_user_camera_attachments(
    coord: KrautControlCoordinator,
    *,
    gb_name: str,
    is_lights_on: bool,
    block_key: str | None,
    user_attachments: Sequence[Mapping[str, str]],
) -> None:
    """Block caller-supplied camera/image media-source URIs during dark periods."""
    if is_lights_on or not any(
        _is_live_camera_media_source(att["media_content_id"]) for att in user_attachments
    ):
        return
    err_key = block_key or (
        "dark_period_flowering_snapshot_blocked"
        if coord.build_effective_targets().dark_period_light_leak_guard
        else "dark_period_snapshot_blocked"
    )
    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key=err_key,
        translation_placeholders={"growbox": gb_name},
    )


async def _async_capture_ephemeral_camera_frames(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    selected_cameras: Sequence[ConfiguredCamera],
    ephemeral_ids: list[str],
) -> tuple[list[dict[str, str]], list[str], bool]:
    """Fetch and downscale camera/image frames into bounded ephemeral JPEG attachments."""
    attachments: list[dict[str, str]] = []
    attached_labels: list[str] = []
    total_bytes = 0
    dark_blocked = False
    for cam in selected_cameras:
        remaining = AI_CAMERA_MAX_TOTAL_BYTES - total_bytes
        if remaining <= 0:
            break
        # Re-verify dark-period guard before each fetch in case camera 1 straddled sunset.
        if coord.camera_capture_block_key() is not None:
            dark_blocked = True
            break
        raw_bytes = await async_fetch_camera_bytes(hass, cam.entity_id)
        if not raw_bytes:
            continue
        try:
            jpeg_bytes = await _async_encode_within_budget(
                hass,
                raw_bytes,
                remaining_bytes=remaining,
            )
        except Exception as err:  # noqa: BLE001 - skip bad camera frame without aborting AI
            _LOGGER.debug("Skipping AI camera frame %s: %s", cam.entity_id, err)
            continue
        if jpeg_bytes is None:
            _LOGGER.debug(
                "Skipping AI camera frame %s: exceeds %d B multi-view budget",
                cam.entity_id,
                AI_CAMERA_MAX_TOTAL_BYTES,
            )
            continue
        media_id, mime_type = store_ephemeral_ai_photo(hass, jpeg_bytes)
        ephemeral_ids.append(media_id)
        total_bytes += len(jpeg_bytes)
        attachments.append(
            {
                "media_content_id": media_id,
                "media_content_type": mime_type,
            }
        )
        attached_labels.append(camera_display_label(hass, cam))
    return attachments, attached_labels, dark_blocked


async def _async_resolve_ai_attachments(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    gb_name: str,
    want_camera: bool,
    camera_scope: str,
    user_attachments: list[dict[str, str]],
    ephemeral_ids: list[str],
) -> tuple[list[dict[str, str]], bool, str | None, list[str]]:
    # Fail-closed dark-period camera guard: require BOTH live photoperiod clock and last tick
    # lights-on (plus non-standby/non-shutoff) so a dark transition never triggers camera IR.
    cameras = resolve_configured_cameras(coord.entry.options)
    block_key = coord.camera_capture_block_key()
    is_lights_on = block_key is None and bool(
        coord.data is not None and coord.data.result.is_lights_on
    )
    _guard_user_camera_attachments(
        coord,
        gb_name=gb_name,
        is_lights_on=is_lights_on,
        block_key=block_key,
        user_attachments=user_attachments,
    )

    attachments: list[dict[str, str]] = []
    attached_labels: list[str] = []
    camera_skipped_reason: str | None = None
    if not want_camera:
        camera_skipped_reason = "disabled"
    elif not cameras:
        camera_skipped_reason = "no_camera"
    elif not is_lights_on:
        camera_skipped_reason = "dark_period_guard"
    else:
        selected_cameras = cameras if camera_scope == AI_CAMERA_SCOPE_ALL else cameras[:1]
        if len(selected_cameras) == 1 and selected_cameras[0].entity_id.startswith("camera."):
            cam = selected_cameras[0]
            attachments.append(
                {
                    "media_content_id": f"media-source://camera/{cam.entity_id}",
                    "media_content_type": _DEFAULT_ATTACHMENT_MIME_TYPE,
                }
            )
            attached_labels.append(camera_display_label(hass, cam))
        else:
            # Multi-view (or image.* entities) fetch and downscale into ephemeral attachments
            # capped at AI_CAMERA_MAX_TOTAL_BYTES so vision prompts stay fast and bounded.
            (
                attachments,
                attached_labels,
                dark_blocked,
            ) = await _async_capture_ephemeral_camera_frames(
                hass,
                coord,
                selected_cameras=selected_cameras,
                ephemeral_ids=ephemeral_ids,
            )
            if not attached_labels:
                camera_skipped_reason = (
                    "dark_period_guard" if dark_blocked else "camera_unavailable"
                )

    camera_attached = bool(attached_labels)
    # User-uploaded photos are always independent of the tent camera dark-period guard.
    attachments.extend(user_attachments)
    return attachments, camera_attached, camera_skipped_reason, attached_labels


async def _async_build_growbox_context(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    selected: Sequence[str],
    frozen_context: str,
    is_followup: bool,
) -> tuple[str, str, str, bool]:
    """Build or reuse growbox context Markdown for one AI Grow Check turn."""
    if frozen_context and is_followup:
        return frozen_context, "", frozen_context, False
    live_context_md = build_live_context_markdown(
        hass,
        coord,
        selected_sections=selected,
    )
    statistics_md = await _async_build_ai_statistics_markdown(hass, coord, selected)
    combined_ctx = "\n\n".join(part for part in (live_context_md, statistics_md.strip()) if part)
    return (
        live_context_md,
        statistics_md,
        combined_ctx[:AI_FROZEN_CONTEXT_MAX_CHARS].rstrip(),
        True,
    )


async def _async_invoke_ai_task(
    hass: HomeAssistant,
    *,
    ai_entity: str,
    gb_name: str,
    instructions: str,
    attachments: list[dict[str, str]],
    resolved_lang: str,
    context: Context,
) -> str:
    """Call ``ai_task.generate_data`` and translate token-cap failures cleanly."""
    svc_data: dict[str, object] = {
        "entity_id": ai_entity,
        "task_name": f"KrautControl AI Grow Check — {gb_name}",
        "instructions": instructions,
    }
    if attachments:
        svc_data["attachments"] = attachments

    try:
        ai_resp = await hass.services.async_call(
            "ai_task",
            "generate_data",
            svc_data,
            blocking=True,
            return_response=True,
            context=context,
        )
    except HomeAssistantError as err:
        if is_ai_max_tokens_error(err):
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="ai_max_output_tokens_reached",
                translation_placeholders={"ai_entity": ai_entity},
            ) from err
        raise

    raw_data = ai_resp.get("data") if isinstance(ai_resp, Mapping) else None
    stripped_data = str(raw_data).strip() if raw_data is not None else ""
    return stripped_data or t(resolved_lang, "backend_widgets.ai_no_response")


async def _async_analyze_single_growbox(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    req: _PreparedAnalyzeRequest,
    context: Context,
) -> JsonObjectType:
    """Execute one read-only AI Grow Check turn for a single growbox coordinator."""
    gb_name = entry_display_name(coord.entry)
    ai_entity = _resolve_ai_task_entity(
        coord,
        override_ai=req.override_ai,
        gb_name=gb_name,
    )

    _acquire_ai_request_slot(hass, coord.entry.entry_id, gb_name)
    camera_ephemeral_ids: list[str] = []
    try:
        is_followup = bool(req.history)
        available = available_ai_sections(coord.entry)
        selected = resolve_selected_ai_sections(
            include_sections=req.include_sections,
            available=available,
            is_followup=is_followup,
        )
        (
            live_context_md,
            statistics_md,
            context_markdown,
            context_refreshed,
        ) = await _async_build_growbox_context(
            hass,
            coord,
            selected=selected,
            frozen_context=req.frozen_context,
            is_followup=is_followup,
        )

        # Turn 1 attaches camera by default when include_sections is omitted; follow-ups
        # omit camera unless explicitly requested in include_sections (dark guard still applies).
        want_camera = (
            AI_SECTION_CAMERA in req.include_sections
            if req.include_sections is not None
            else not is_followup
        )
        (
            attachments,
            camera_attached,
            camera_skipped_reason,
            attached_labels,
        ) = await _async_resolve_ai_attachments(
            hass,
            coord,
            gb_name=gb_name,
            want_camera=want_camera,
            camera_scope=req.camera_scope,
            user_attachments=req.user_attachments,
            ephemeral_ids=camera_ephemeral_ids,
        )

        instructions = build_ai_grow_check_instructions(
            language=hass.config.language,
            focus=req.focus,
            live_context_md=live_context_md,
            statistics_md=statistics_md,
            camera_attached=camera_attached,
            camera_labels=attached_labels,
            user_photo_count=len(req.user_attachments),
            history=req.history,
            context_is_frozen=not context_refreshed,
        )
        analysis_text = await _async_invoke_ai_task(
            hass,
            ai_entity=ai_entity,
            gb_name=gb_name,
            instructions=instructions,
            attachments=attachments,
            resolved_lang=req.resolved_lang,
            context=context,
        )
        # Drop camera from reported sections if dark-period guard or missing cam skipped it.
        effective_sections: list[JsonValueType] = [
            sec for sec in selected if sec != AI_SECTION_CAMERA or camera_attached
        ]
        return {
            "growbox": gb_name,
            "ai_task_entity": ai_entity,
            "language": req.resolved_lang,
            "focus": req.focus,
            "generated_at": dt_util.utcnow().isoformat(),
            "turn_number": req.turn_number,
            "max_turns": AI_CONVERSATION_MAX_TURNS,
            "context_refreshed": context_refreshed,
            "context_markdown": context_markdown,
            "camera_attached": camera_attached,
            "camera_count_attached": len(attached_labels),
            "camera_scope": req.camera_scope,
            "camera_skipped_reason": camera_skipped_reason,
            "user_photos_attached": len(req.user_attachments),
            "included_sections": effective_sections,
            "analysis": analysis_text,
        }
    finally:
        # Release slot and purge per-growbox camera JPEGs immediately so multi-growbox calls
        # never accumulate camera frames or evict user uploads from the bounded RAM store.
        _release_ai_request_slot(hass, coord.entry.entry_id)
        for media_id in camera_ephemeral_ids:
            delete_ephemeral_ai_photo(hass, media_id)


async def _handle_analyze_growbox(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Handle ``kraut_control.analyze_growbox`` across all targeted growboxes."""
    user_attachments, user_ephemeral_ids = _parse_user_attachments(
        hass,
        call.data.get(ATTR_ATTACHMENTS),
        caller_user_id=call.context.user_id,
    )

    # Wrap even early validation so ephemeral uploaded photos are always deleted on exit.
    try:
        if not hass.services.has_service("ai_task", "generate_data"):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_task_unavailable",
            )

        refresh_context = _parse_bool(call.data, ATTR_REFRESH_CONTEXT, default=False)
        camera_scope = _parse_camera_scope(call.data.get(ATTR_CAMERA_SCOPE))
        include_sections = _parse_include_sections(call.data.get(ATTR_INCLUDE_SECTIONS))
        history = validate_and_normalize_ai_history(call.data.get(ATTR_HISTORY))
        req = _PreparedAnalyzeRequest(
            override_ai=call.data.get(CONF_AI_TASK_ENTITY),
            focus=_normalize_focus_input(call.data.get(ATTR_FOCUS)),
            camera_scope=camera_scope,
            include_sections=include_sections,
            history=history,
            frozen_context=_normalize_frozen_context(
                call.data.get(ATTR_FROZEN_CONTEXT),
                refresh_context=refresh_context,
            ),
            turn_number=sum(1 for item in history if item.role == "assistant") + 1,
            resolved_lang=normalize_language(hass.config.language),
            user_attachments=user_attachments,
        )

        coords = _resolve_target_coordinators(hass, call)
        results: list[JsonObjectType] = [
            await _async_analyze_single_growbox(
                hass,
                coord,
                req=req,
                context=call.context,
            )
            for coord in coords
        ]
    finally:
        for media_id in dict.fromkeys(user_ephemeral_ids):
            delete_ephemeral_ai_photo(hass, media_id)

    if len(results) == 1:
        return results[0]
    multi_results: list[JsonValueType] = list(results)
    return {
        "results": multi_results,
        "analysis": results[0]["analysis"],
    }
