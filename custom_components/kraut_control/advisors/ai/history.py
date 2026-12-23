"""Conversation history validation, prompt-injection sanitization, and AI constants."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final, Literal

from homeassistant.exceptions import ServiceValidationError

from ...const import (
    AI_CONVERSATION_MAX_TURNS,
    AI_HISTORY_MAX_MESSAGE_CHARS,
    AI_HISTORY_MAX_TOTAL_CHARS,
    DOMAIN,
)

# AI Grow Check data-source sections & ephemeral photo upload bounds
AI_SECTION_LIVE_CLIMATE: Final = "live_climate"
AI_SECTION_STATISTICS: Final = "statistics"
AI_SECTION_HARDWARE: Final = "hardware"
AI_SECTION_LUNG_ROOM: Final = "lung_room"
AI_SECTION_IRRIGATION: Final = "irrigation"
AI_SECTION_ENERGY: Final = "energy"
AI_SECTION_CAMERA: Final = "camera"
AI_SECTION_JOURNAL: Final = "journal"
ALL_AI_SECTIONS: Final[tuple[str, ...]] = (
    AI_SECTION_LIVE_CLIMATE,
    AI_SECTION_STATISTICS,
    AI_SECTION_HARDWARE,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_IRRIGATION,
    AI_SECTION_ENERGY,
    AI_SECTION_CAMERA,
    AI_SECTION_JOURNAL,
)
AI_UPLOAD_MAX_BYTES: Final = 2 * 1024 * 1024
AI_UPLOAD_MAX_PHOTOS: Final = 3
AI_UPLOAD_MAX_TOTAL_PHOTOS: Final = 16
AI_UPLOAD_MAX_TOTAL_BYTES: Final = 32 * 1024 * 1024
AI_UPLOAD_MAX_PER_USER: Final = 6
AI_UPLOAD_TTL_SECONDS: Final = 300.0
AI_UPLOAD_MEDIA_SOURCE_PREFIX: Final = f"media-source://{DOMAIN}/ai_upload/"
AI_FOCUS_MAX_LENGTH: Final = 1000
AI_CAMERA_SCOPE_PRIMARY: Final = "primary"
AI_CAMERA_SCOPE_ALL: Final = "all"
AI_CAMERA_SCOPES: Final[tuple[str, ...]] = (
    AI_CAMERA_SCOPE_PRIMARY,
    AI_CAMERA_SCOPE_ALL,
)
# Cap combined multi-camera JPEG payload size sent to Vision LLMs.
AI_CAMERA_MAX_TOTAL_BYTES: Final = 1_500_000

# Keep in sync with XML wrapper tags emitted for untrusted user/model text (injection guard).
_PROMPT_WRAPPER_TAG_RE = re.compile(
    r"</?\s*(?:user_question|journal_notes|previous_answer|conversation_history|frozen_context)\b[^>]*>",
    re.IGNORECASE,
)

AI_HISTORY_ROLES: Final[frozenset[str]] = frozenset({"user", "assistant"})

# HA ai_task providers surface token-cap failures as generic HomeAssistantError messages.
_AI_MAX_TOKENS_MARKERS: tuple[str, ...] = (
    "max output tokens",
    "max_output_tokens",
    "max_completion_tokens",
    "max_tokens",
    "output token limit",
    "finish_reason: length",
    "length limit",
)


@dataclass(frozen=True, slots=True)
class AiHistoryTurn:
    """Single validated prior turn in a stateless AI Grow Check conversation."""

    role: Literal["user", "assistant"]
    content: str


def sanitize_prompt_block(text: str) -> str:
    """Neutralize prompt wrapper closing/opening tags while preserving normal `<` / `>` text."""
    return _PROMPT_WRAPPER_TAG_RE.sub(
        lambda match: match.group(0).replace("<", "[").replace(">", "]"),
        text,
    )


def sanitize_prompt_label(value: Any) -> str:
    """Normalize a user-defined label to a single backtick-free line safe for AI prompts."""
    single_line = " ".join(str(value).split()).replace("`", "'")
    return sanitize_prompt_block(single_line)


def validate_and_normalize_ai_history(raw_history: Any) -> list[AiHistoryTurn]:
    """Validate optional stateless conversation history for ``analyze_growbox``."""
    if raw_history is None:
        return []
    if not isinstance(raw_history, list):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_invalid_history",
        )
    max_messages = AI_CONVERSATION_MAX_TURNS * 2
    if len(raw_history) > max_messages:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_history_limit_exceeded",
            translation_placeholders={"max_turns": str(AI_CONVERSATION_MAX_TURNS)},
        )

    turns: list[AiHistoryTurn] = []
    assistant_turns = 0
    total_chars = 0
    for item in raw_history:
        if not isinstance(item, Mapping):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_invalid_history",
            )
        role_raw = item.get("role")
        content_raw = item.get("content")
        if not isinstance(role_raw, str) or role_raw.strip().lower() not in AI_HISTORY_ROLES:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_invalid_history",
            )
        if not isinstance(content_raw, str):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_invalid_history",
            )
        cleaned = sanitize_prompt_block(content_raw.strip())
        if not cleaned:
            continue
        if len(cleaned) > AI_HISTORY_MAX_MESSAGE_CHARS:
            cleaned = cleaned[:AI_HISTORY_MAX_MESSAGE_CHARS].rstrip()
        total_chars += len(cleaned)
        if total_chars > AI_HISTORY_MAX_TOTAL_CHARS:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_history_too_long",
            )
        role_norm: Literal["user", "assistant"] = (
            "user" if role_raw.strip().lower() == "user" else "assistant"
        )
        if role_norm == "assistant":
            assistant_turns += 1
        turns.append(AiHistoryTurn(role=role_norm, content=cleaned))

    if assistant_turns >= AI_CONVERSATION_MAX_TURNS:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="ai_history_limit_exceeded",
            translation_placeholders={"max_turns": str(AI_CONVERSATION_MAX_TURNS)},
        )
    return turns


def is_ai_max_tokens_error(err: BaseException) -> bool:
    """Return True when an AI Task provider error indicates the output-token cap was hit."""
    msg = str(err).lower()
    return any(marker in msg for marker in _AI_MAX_TOKENS_MARKERS)
