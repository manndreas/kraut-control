"""Ephemeral in-memory MediaSource for user-uploaded AI Grow Check photos."""

from __future__ import annotations

import re
import secrets
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Final, override

from homeassistant.components.media_player import BrowseError
from homeassistant.components.media_source import (
    BrowseMediaSource,
    MediaImage,
    MediaSource,
    MediaSourceItem,
    PlayMedia,
    Unresolvable,
)
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later
from homeassistant.util.hass_dict import HassKey

from .advisors.ai import (
    AI_UPLOAD_MAX_BYTES,
    AI_UPLOAD_MAX_PER_USER,
    AI_UPLOAD_MAX_TOTAL_BYTES,
    AI_UPLOAD_MAX_TOTAL_PHOTOS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
    AI_UPLOAD_TTL_SECONDS,
)
from .coercion import is_finite_number, opt_str
from .const import DOMAIN

__all__ = [
    "EphemeralAIPhoto",
    "KrautControlMediaSource",
    "async_get_media_source",
    "clear_ephemeral_ai_photos",
    "delete_ephemeral_ai_photo",
    "is_ephemeral_ai_photo_owned_by",
    "purge_expired_ephemeral_photos",
    "store_ephemeral_ai_photo",
    "validate_image_magic_bytes",
]

_STORE_KEY: Final[HassKey[dict[str, EphemeralAIPhoto]]] = HassKey(f"{DOMAIN}_ephemeral_ai_photos")
_UPLOAD_PREFIX: Final = "ai_upload/"
_TOKEN_NUM_BYTES: Final = 24
_UPLOAD_TOKEN_RE: Final = re.compile(r"[A-Za-z0-9_-]+")
# Cap caller-supplied TTLs so ephemeral in-memory blobs never overflow timers or outlive a day.
_MAX_TTL_SECONDS: Final = 86_400.0
_MIN_IMAGE_HEADER_BYTES: Final = 12
_JPEG_MAGIC: Final = b"\xff\xd8\xff"
_PNG_MAGIC: Final = b"\x89PNG\r\n\x1a\n"
_RIFF_MAGIC: Final = b"RIFF"
_WEBP_MAGIC: Final = b"WEBP"
# Module-level clock hook so tests can control monotonic expiry without patching global time.
_monotonic: Callable[[], float] = time.monotonic


@dataclass(slots=True)
class EphemeralAIPhoto:
    """Single in-memory photo attachment awaiting ``ai_task.generate_data``."""

    data: bytes = field(repr=False)
    mime_type: str
    expires_at: float
    owner_id: str | None = None
    cancel_expiry: CALLBACK_TYPE | None = None


def validate_image_magic_bytes(data: bytes) -> str | None:
    """Return canonical image MIME type if ``data`` starts with valid JPEG/PNG/WebP bytes."""
    if len(data) < _MIN_IMAGE_HEADER_BYTES:
        return None
    if data.startswith(_JPEG_MAGIC):
        return "image/jpeg"
    if data.startswith(_PNG_MAGIC):
        return "image/png"
    if data.startswith(_RIFF_MAGIC) and data[8:12] == _WEBP_MAGIC:
        return "image/webp"
    return None


def _photo_store(hass: HomeAssistant) -> dict[str, EphemeralAIPhoto]:
    store: dict[str, EphemeralAIPhoto] | None = hass.data.get(_STORE_KEY)
    if store is None:
        store = {}
        hass.data[_STORE_KEY] = store
    return store


def _cancel_expiry(item: EphemeralAIPhoto) -> None:
    if item.cancel_expiry is not None:
        cancel = item.cancel_expiry
        item.cancel_expiry = None
        cancel()


def _pop_and_cancel(store: dict[str, EphemeralAIPhoto], token: str) -> EphemeralAIPhoto | None:
    item = store.pop(token, None)
    if item is not None:
        _cancel_expiry(item)
    return item


def _normalize_ttl_seconds(ttl_seconds: float) -> float:
    """Normalize caller TTL to a finite bounded float (``<= 0`` means already expired)."""
    if not is_finite_number(ttl_seconds):
        return AI_UPLOAD_TTL_SECONDS
    return min(float(ttl_seconds), _MAX_TTL_SECONDS)


def _generate_unique_token(store: dict[str, EphemeralAIPhoto] | None) -> str:
    token = secrets.token_urlsafe(_TOKEN_NUM_BYTES)
    while store is not None and token in store:
        token = secrets.token_urlsafe(_TOKEN_NUM_BYTES)
    return token


def _evict_for_capacity(
    store: dict[str, EphemeralAIPhoto],
    *,
    owner_id: str | None,
    incoming_bytes: int,
) -> None:
    """Evict oldest entries to enforce per-user, global count, and total RAM caps."""
    if owner_id is not None:
        user_tokens = [tok for tok, item in store.items() if opt_str(item.owner_id) == owner_id]
        evict_count = max(0, len(user_tokens) - AI_UPLOAD_MAX_PER_USER + 1)
        for oldest_user_tok in user_tokens[:evict_count]:
            _cancel_expiry(store.pop(oldest_user_tok))

    total_bytes = sum(len(item.data) for item in store.values())
    while store and (
        len(store) >= AI_UPLOAD_MAX_TOTAL_PHOTOS
        or total_bytes + incoming_bytes > AI_UPLOAD_MAX_TOTAL_BYTES
    ):
        oldest_tok = next(iter(store))
        removed = store.pop(oldest_tok)
        _cancel_expiry(removed)
        total_bytes -= len(removed.data)


def purge_expired_ephemeral_photos(hass: HomeAssistant, *, now: float | None = None) -> int:
    """Remove expired ephemeral AI photo uploads from memory and return purged count."""
    store = hass.data.get(_STORE_KEY)
    if not store:
        return 0
    ts = float(now) if is_finite_number(now) else _monotonic()
    expired = [
        tok
        for tok, item in store.items()
        if not is_finite_number(item.expires_at) or item.expires_at <= ts
    ]
    for tok in expired:
        _pop_and_cancel(store, tok)
    if not store:
        hass.data.pop(_STORE_KEY, None)
    return len(expired)


def clear_ephemeral_ai_photos(hass: HomeAssistant) -> int:
    """Cancel all expiry timers and clear every ephemeral AI photo from memory."""
    store = hass.data.pop(_STORE_KEY, None)
    if not store:
        return 0
    count = len(store)
    for tok in list(store):
        _pop_and_cancel(store, tok)
    return count


def store_ephemeral_ai_photo(
    hass: HomeAssistant,
    data: bytes,
    *,
    ttl_seconds: float = AI_UPLOAD_TTL_SECONDS,
    owner_id: str | None = None,
) -> tuple[str, str]:
    """Validate and store ``data`` in memory, returning ``(media_content_id, mime_type)``."""
    if not data or len(data) > AI_UPLOAD_MAX_BYTES:
        raise ValueError("photo_size_exceeded")
    mime_type = validate_image_magic_bytes(data)
    if mime_type is None:
        raise ValueError("invalid_image_format")

    effective_ttl = _normalize_ttl_seconds(ttl_seconds)
    if effective_ttl <= 0.0:
        # Already expired on arrival: skip eviction, RAM storage, and timer scheduling.
        token = _generate_unique_token(hass.data.get(_STORE_KEY))
        return (f"{AI_UPLOAD_MEDIA_SOURCE_PREFIX}{token}", mime_type)

    now = _monotonic()
    purge_expired_ephemeral_photos(hass, now=now)
    store = _photo_store(hass)
    normalized_owner = opt_str(owner_id)
    _evict_for_capacity(store, owner_id=normalized_owner, incoming_bytes=len(data))

    token = _generate_unique_token(store)
    photo = EphemeralAIPhoto(
        data=data,
        mime_type=mime_type,
        expires_at=now + effective_ttl,
        owner_id=normalized_owner,
    )

    @callback
    def _on_expire(_now: object) -> None:
        current_store = hass.data.get(_STORE_KEY)
        # Identity check prevents a stale timer from deleting a newer replacement entry.
        if current_store is None or current_store.get(token) is not photo:
            return
        current_store.pop(token, None)
        photo.cancel_expiry = None
        if not current_store:
            hass.data.pop(_STORE_KEY, None)

    photo.cancel_expiry = async_call_later(hass, effective_ttl, _on_expire)
    store[token] = photo
    return (f"{AI_UPLOAD_MEDIA_SOURCE_PREFIX}{token}", mime_type)


def _extract_upload_token(identifier: object) -> str | None:
    """Extract and validate an ephemeral upload token from a full URI or relative identifier."""
    raw = opt_str(identifier)
    # Reject non-ASCII before lowercasing so Unicode lookalikes (e.g. Kelvin sign) cannot match.
    if raw is None or not raw.isascii():
        return None
    lowered = raw.lower()
    media_prefix = AI_UPLOAD_MEDIA_SOURCE_PREFIX.lower()
    upload_prefix = _UPLOAD_PREFIX.lower()
    if lowered.startswith(media_prefix):
        token = raw[len(media_prefix) :]
    elif lowered.startswith(upload_prefix):
        token = raw[len(upload_prefix) :]
    else:
        return None
    return token if _UPLOAD_TOKEN_RE.fullmatch(token) is not None else None


def is_ephemeral_ai_photo_owned_by(
    hass: HomeAssistant,
    media_content_id: str,
    user_id: str | None,
) -> bool:
    """Return True if the ephemeral upload belongs to ``user_id`` (or is unbound)."""
    token = _extract_upload_token(media_content_id)
    if token is None:
        return True
    purge_expired_ephemeral_photos(hass)
    store = hass.data.get(_STORE_KEY)
    photo = store.get(token) if store is not None else None
    if photo is None:
        return True
    photo_owner = opt_str(photo.owner_id)
    if photo_owner is None:
        return True
    return opt_str(user_id) == photo_owner


def delete_ephemeral_ai_photo(hass: HomeAssistant, media_content_id: str) -> bool:
    """Immediately delete an ephemeral AI photo by ``media_content_id`` or identifier."""
    token = _extract_upload_token(media_content_id)
    if token is None:
        return False
    store = hass.data.get(_STORE_KEY)
    if not store:
        return False
    removed = _pop_and_cancel(store, token) is not None
    if not store:
        hass.data.pop(_STORE_KEY, None)
    return removed


async def async_get_media_source(hass: HomeAssistant) -> KrautControlMediaSource:
    """Set up the KrautControl ephemeral media source."""
    return KrautControlMediaSource(hass)


class KrautControlMediaSource(MediaSource):
    """In-memory media source serving temporary AI Grow Check photo attachments."""

    name: str | None = "KrautControl"

    def __init__(self, hass: HomeAssistant) -> None:
        """Initialize the KrautControl media source."""
        super().__init__(DOMAIN)
        self.hass = hass

    @override
    async def async_get_media_image(self, item: MediaSourceItem) -> MediaImage | None:
        """Return raw bytes and MIME type for an active ephemeral AI photo token."""
        token = _extract_upload_token(item.identifier)
        if token is None:
            return None
        purge_expired_ephemeral_photos(self.hass)
        store = self.hass.data.get(_STORE_KEY)
        photo = store.get(token) if store is not None else None
        if photo is None:
            return None
        return MediaImage(content=photo.data, mime_type=photo.mime_type)

    @override
    async def async_resolve_media(self, item: MediaSourceItem) -> PlayMedia:
        """Reject direct playback URLs — ephemeral AI photos are image-only attachments."""
        raise Unresolvable("KrautControl ephemeral AI attachments are not directly playable")

    @override
    async def async_browse_media(self, item: MediaSourceItem) -> BrowseMediaSource:
        """Reject public media browsing — ephemeral uploads are private per-request tokens."""
        raise BrowseError("KrautControl ephemeral AI uploads are not browsable")
