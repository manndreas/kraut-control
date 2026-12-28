"""Conversation history validation, prompt-injection sanitization, and AI constants."""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from enum import Enum
from typing import Final, Literal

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
AI_PROMPT_LABEL_MAX_LENGTH: Final = 200
AI_CAMERA_SCOPE_PRIMARY: Final = "primary"
AI_CAMERA_SCOPE_ALL: Final = "all"
AI_CAMERA_SCOPES: Final[tuple[str, ...]] = (
    AI_CAMERA_SCOPE_PRIMARY,
    AI_CAMERA_SCOPE_ALL,
)
# Cap combined multi-camera JPEG payload size sent to Vision LLMs.
AI_CAMERA_MAX_TOTAL_BYTES: Final = 1_500_000

type AiHistoryRole = Literal["user", "assistant"]
AI_HISTORY_ROLES: Final[frozenset[str]] = frozenset({"user", "assistant"})

# Normalize CRLF, CR, NEL, and Unicode line/paragraph separators before sanitization.
_LINE_BREAK_RE: Final = re.compile(r"\r\n|\r|\u0085|\u2028|\u2029")

# Strip C0/C1 controls (keeping \t and \n), zero-width/bidi format controls, interlinear
# annotations, and Unicode Tag characters (U+E0000-U+E007F) that can split tags or smuggle text.
_INVISIBLE_CONTROL_RE: Final = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f"
    r"\u00ad\u034f\u061c\u180e"
    r"\u200b-\u200f\u202a-\u202e\u2060-\u206f"
    r"\ufeff\ufff9-\ufffb\U000e0000-\U000e007f]"
)

# Keep in sync with XML wrapper tags emitted for untrusted user/model text (injection guard).
# Possessive quantifiers guarantee O(n) matching; optional tail also neutralizes unclosed tags.
_PROMPT_WRAPPER_TAG_RE: Final = re.compile(
    r"[<\uff1c\ufe64]\s*+(?:/\s*+)?"
    r"(?:user_question|journal_notes|previous_answer|conversation_history|frozen_context)\b"
    r"(?:[^<>\uff1c\uff1e\ufe64\ufe65]*+[>\uff1e\ufe65])?",
    re.IGNORECASE,
)
_ANGLE_BRACKET_MAP: Final = str.maketrans(
    {"<": "[", "\uff1c": "[", "\ufe64": "[", ">": "]", "\uff1e": "]", "\ufe65": "]"}
)

# Neutralize Markdown tilde fences and leading ATX heading/blockquote prefixes in inline labels.
_TILDE_FENCE_RE: Final = re.compile(r"~{3,}")
_LEADING_MD_PREFIX_RE: Final = re.compile(r"^(?:(?:#++(?=\s|$)|>)\s*+)++")

# HA ai_task providers wrap SDK token-cap failures in generic HomeAssistantError messages
# or chained causes; exclude non-cap parameter/context/rate-limit errors to avoid bad guidance.
_MAX_TOKENS_REASON_VALUES: Final[frozenset[str]] = frozenset(
    {"length", "max_tokens", "max_output_tokens", "max_completion_tokens"}
)
_MAX_TOKENS_CODE_VALUES: Final[frozenset[str]] = frozenset(
    {"max_tokens", "max_output_tokens", "max_completion_tokens", "output_token_limit"}
)
_MAX_TOKENS_EXCEPTION_NAME_TOKENS: Final[tuple[str, ...]] = (
    "lengthfinishreason",
    "maxoutputtokens",
    "maxtokens",
    "outputtokenlimit",
)
_AI_MAX_TOKENS_TEXT_RE: Final = re.compile(
    r"(?:"
    r"\bmax(?:imum)?[\s_-]+(?:output|completion)[\s_-]+tokens?\b"
    r"|\bmax_tokens\b"
    r"|\boutput[\s_-]+token[\s_-]+limit\b"
    r"|\b(?:finish|stop|done)_reason[\"']?\s*+[:=]\s*+[\"']?(?:[a-z_]+\.)?(?:length|max_tokens)\b"
    r"|(?<!context\s)(?<!prompt\s)(?<!input\s)(?<!content-)(?<!request\s)"
    r"(?<!header\s)(?<!url\s)(?<!payload\s)(?<!body\s)(?<!message\s)\blength\s+limit\b"
    r")",
    re.IGNORECASE,
)
_AI_NON_CAP_ERROR_RE: Final = re.compile(
    r"\b(?:unsupported|unknown|unrecognized|invalid)\s+parameter\b"
    r"|\bnot\s+supported\s+(?:with|for|by)\s+this\s+model\b"
    r"|\binvalid\s+['\"]?max(?:_output|_completion)?_tokens\b"
    r"|\bmax(?:_output|_completion)?_tokens['\"]?\s+must\s+be\b"
    r"|\btokens\s+per\s+minute\b",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class AiHistoryTurn:
    """Single validated prior turn in a stateless AI Grow Check conversation."""

    role: AiHistoryRole
    content: str


def _neutralize_wrapper_tags(text: str) -> str:
    return _PROMPT_WRAPPER_TAG_RE.sub(
        lambda match: match.group(0).translate(_ANGLE_BRACKET_MAP),
        text,
    )


def _truncate_sanitized_block(cleaned: str, max_length: int) -> str:
    if max_length <= 0:
        return ""
    if len(cleaned) <= max_length:
        return cleaned
    # Re-neutralize after slicing so truncation cannot expose an unclosed wrapper tag.
    return _neutralize_wrapper_tags(cleaned[:max_length].rstrip())


def sanitize_prompt_block(text: object, *, max_length: int | None = None) -> str:
    """Neutralize prompt wrapper tags and control/bidi chars while preserving normal text."""
    if text is None:
        return ""
    raw = text if isinstance(text, str) else str(text)
    normalized = _INVISIBLE_CONTROL_RE.sub("", _LINE_BREAK_RE.sub("\n", raw))
    cleaned = _neutralize_wrapper_tags(normalized)
    if max_length is not None:
        return _truncate_sanitized_block(cleaned, max_length)
    return cleaned


def sanitize_prompt_label(
    value: object,
    *,
    max_length: int | None = AI_PROMPT_LABEL_MAX_LENGTH,
) -> str:
    """Normalize a user-defined label to a single backtick-free line safe for AI prompts."""
    if value is None:
        return ""
    raw = value if isinstance(value, str) else str(value)
    normalized = _INVISIBLE_CONTROL_RE.sub("", _LINE_BREAK_RE.sub(" ", raw))
    single_line = " ".join(normalized.split()).replace("`", "'")
    single_line = _TILDE_FENCE_RE.sub("~", single_line)
    cleaned = _LEADING_MD_PREFIX_RE.sub("", _neutralize_wrapper_tags(single_line))
    if max_length is not None:
        if max_length <= 0:
            return ""
        if len(cleaned) > max_length:
            # Re-apply guards after slicing so truncation cannot expose tags or heading prefixes.
            cleaned = _LEADING_MD_PREFIX_RE.sub(
                "",
                _neutralize_wrapper_tags(cleaned[:max_length].rstrip()),
            )
    return cleaned


def _invalid_history_error() -> ServiceValidationError:
    return ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="ai_invalid_history",
    )


def _history_limit_exceeded_error() -> ServiceValidationError:
    return ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="ai_history_limit_exceeded",
        translation_placeholders={"max_turns": str(AI_CONVERSATION_MAX_TURNS)},
    )


def _normalize_history_role(role_raw: object) -> AiHistoryRole:
    if not isinstance(role_raw, str):
        raise _invalid_history_error()
    normalized = role_raw.strip().lower()
    if normalized == "user":
        return "user"
    if normalized == "assistant":
        return "assistant"
    raise _invalid_history_error()


def validate_and_normalize_ai_history(raw_history: object) -> list[AiHistoryTurn]:
    """Validate optional stateless conversation history for ``analyze_growbox``."""
    if raw_history is None:
        return []
    if not isinstance(raw_history, Sequence) or isinstance(
        raw_history, (str, bytes, bytearray, memoryview)
    ):
        raise _invalid_history_error()
    max_messages = AI_CONVERSATION_MAX_TURNS * 2
    if len(raw_history) > max_messages:
        raise _history_limit_exceeded_error()

    turns: list[AiHistoryTurn] = []
    assistant_turns = 0
    total_chars = 0
    for item in raw_history:
        if not isinstance(item, Mapping):
            raise _invalid_history_error()
        role_norm = _normalize_history_role(item.get("role"))
        content_raw = item.get("content")
        if not isinstance(content_raw, str):
            raise _invalid_history_error()
        # Sanitize before stripping so invisible/control chars cannot mask whitespace-only turns.
        cleaned = sanitize_prompt_block(content_raw).strip()
        if not cleaned:
            continue
        cleaned = _truncate_sanitized_block(cleaned, AI_HISTORY_MAX_MESSAGE_CHARS)
        total_chars += len(cleaned)
        if total_chars > AI_HISTORY_MAX_TOTAL_CHARS:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_history_too_long",
            )
        if role_norm == "assistant":
            assistant_turns += 1
        turns.append(AiHistoryTurn(role=role_norm, content=cleaned))

    if assistant_turns >= AI_CONVERSATION_MAX_TURNS:
        raise _history_limit_exceeded_error()
    return turns


def _iter_exception_chain(err: BaseException) -> Iterator[BaseException]:
    """Yield ``err`` and all chained causes, contexts, and group members without cycling."""
    stack: list[BaseException] = [err]
    seen: set[int] = set()
    while stack:
        current = stack.pop()
        obj_id = id(current)
        if obj_id in seen:
            continue
        seen.add(obj_id)
        yield current
        if isinstance(current, BaseExceptionGroup):
            stack.extend(reversed(current.exceptions))
        if current.__context__ is not None:
            stack.append(current.__context__)
        if current.__cause__ is not None:
            stack.append(current.__cause__)


def _normalize_reason_token(value: object) -> str | None:
    if isinstance(value, Enum):
        if isinstance(value.value, str):
            return value.value.strip().lower()
        return value.name.strip().lower()
    if isinstance(value, str):
        return value.strip().lower()
    return None


def _matches_reason_set(value: object, allowed: frozenset[str]) -> bool:
    token = _normalize_reason_token(value)
    return token is not None and token in allowed


def _incomplete_details_is_max_tokens(details: object) -> bool:
    if isinstance(details, Mapping):
        return _matches_reason_set(details.get("reason"), _MAX_TOKENS_REASON_VALUES)
    return _matches_reason_set(getattr(details, "reason", None), _MAX_TOKENS_REASON_VALUES)


def _mapping_has_max_tokens_signal(payload: Mapping[str, object]) -> bool:
    if any(
        _matches_reason_set(payload.get(key), _MAX_TOKENS_REASON_VALUES)
        for key in ("finish_reason", "stop_reason", "done_reason")
    ):
        return True
    if any(
        _matches_reason_set(payload.get(key), _MAX_TOKENS_CODE_VALUES) for key in ("code", "reason")
    ):
        return True
    return _incomplete_details_is_max_tokens(payload.get("incomplete_details"))


def _single_exception_is_max_tokens(exc: BaseException) -> bool:
    cls_name = type(exc).__name__.lower()
    if any(token in cls_name for token in _MAX_TOKENS_EXCEPTION_NAME_TOKENS):
        return True
    if any(
        _matches_reason_set(getattr(exc, attr, None), _MAX_TOKENS_REASON_VALUES)
        for attr in ("finish_reason", "stop_reason", "done_reason")
    ):
        return True
    if _matches_reason_set(getattr(exc, "code", None), _MAX_TOKENS_CODE_VALUES):
        return True
    if _incomplete_details_is_max_tokens(getattr(exc, "incomplete_details", None)):
        return True
    body = getattr(exc, "body", None)
    if isinstance(body, Mapping):
        if _mapping_has_max_tokens_signal(body):
            return True
        nested_error = body.get("error")
        if isinstance(nested_error, Mapping) and _mapping_has_max_tokens_signal(nested_error):
            return True
    msg = str(exc)
    return (
        bool(msg)
        and not _AI_NON_CAP_ERROR_RE.search(msg)
        and bool(_AI_MAX_TOKENS_TEXT_RE.search(msg))
    )


def is_ai_max_tokens_error(err: BaseException) -> bool:
    """Return True when an AI Task provider error indicates the output-token cap was hit."""
    return any(_single_exception_is_max_tokens(exc) for exc in _iter_exception_chain(err))


__all__ = [
    "AI_CAMERA_MAX_TOTAL_BYTES",
    "AI_CAMERA_SCOPES",
    "AI_CAMERA_SCOPE_ALL",
    "AI_CAMERA_SCOPE_PRIMARY",
    "AI_FOCUS_MAX_LENGTH",
    "AI_HISTORY_ROLES",
    "AI_PROMPT_LABEL_MAX_LENGTH",
    "AI_SECTION_CAMERA",
    "AI_SECTION_ENERGY",
    "AI_SECTION_HARDWARE",
    "AI_SECTION_IRRIGATION",
    "AI_SECTION_JOURNAL",
    "AI_SECTION_LIVE_CLIMATE",
    "AI_SECTION_LUNG_ROOM",
    "AI_SECTION_STATISTICS",
    "AI_UPLOAD_MAX_BYTES",
    "AI_UPLOAD_MAX_PER_USER",
    "AI_UPLOAD_MAX_PHOTOS",
    "AI_UPLOAD_MAX_TOTAL_BYTES",
    "AI_UPLOAD_MAX_TOTAL_PHOTOS",
    "AI_UPLOAD_MEDIA_SOURCE_PREFIX",
    "AI_UPLOAD_TTL_SECONDS",
    "ALL_AI_SECTIONS",
    "AiHistoryRole",
    "AiHistoryTurn",
    "is_ai_max_tokens_error",
    "sanitize_prompt_block",
    "sanitize_prompt_label",
    "validate_and_normalize_ai_history",
]
