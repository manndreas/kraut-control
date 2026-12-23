"""Ephemeral in-memory MediaSource for user-uploaded AI Grow Check photos."""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass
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
from .const import DOMAIN

_STORE_KEY: HassKey[dict[str, EphemeralAIPhoto]] = HassKey(f"{DOMAIN}_ephemeral_ai_photos")
_UPLOAD_PREFIX: Final = "ai_upload/"


@dataclass(slots=True)
class EphemeralAIPhoto:
    """Single in-memory photo attachment awaiting ``ai_task.generate_data``."""

    data: bytes
    mime_type: str
    expires_at: float
    owner_id: str | None = None
    cancel_expiry: CALLBACK_TYPE | None = None


def validate_image_magic_bytes(data: bytes) -> str | None:
    """Return canonical image MIME type if ``data`` starts with valid JPEG/PNG/WebP bytes."""
    if len(data) < 12:
        return None
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _photo_store(hass: HomeAssistant) -> dict[str, EphemeralAIPhoto]:
    store: dict[str, EphemeralAIPhoto] | None = hass.data.get(_STORE_KEY)
    if store is None:
        store = {}
        hass.data[_STORE_KEY] = store
    return store


def _pop_and_cancel(store: dict[str, EphemeralAIPhoto], token: str) -> EphemeralAIPhoto | None:
    item = store.pop(token, None)
    if item is not None and item.cancel_expiry is not None:
        item.cancel_expiry()
        item.cancel_expiry = None
    return item


def purge_expired_ephemeral_photos(hass: HomeAssistant, *, now: float | None = None) -> int:
    """Remove expired ephemeral AI photo uploads from memory and return purged count."""
    store = _photo_store(hass)
    ts = time.monotonic() if now is None else now
    expired = [tok for tok, item in store.items() if item.expires_at <= ts]
    for tok in expired:
        _pop_and_cancel(store, tok)
    return len(expired)


def clear_ephemeral_ai_photos(hass: HomeAssistant) -> int:
    """Cancel all expiry timers and clear every ephemeral AI photo from memory."""
    store = _photo_store(hass)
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

    purge_expired_ephemeral_photos(hass)
    store = _photo_store(hass)

    # Enforce per-user quota (evict oldest entry for the same user first)
    if owner_id is not None:
        user_tokens = [tok for tok, item in store.items() if item.owner_id == owner_id]
        while len(user_tokens) >= AI_UPLOAD_MAX_PER_USER:
            oldest_user_tok = user_tokens.pop(0)
            _pop_and_cancel(store, oldest_user_tok)

    # Enforce global entry-count and RAM caps (oldest-first FIFO via dict insertion order)
    total_bytes = sum(len(item.data) for item in store.values())
    while store and (
        len(store) >= AI_UPLOAD_MAX_TOTAL_PHOTOS
        or total_bytes + len(data) > AI_UPLOAD_MAX_TOTAL_BYTES
    ):
        oldest_tok = next(iter(store))
        removed = _pop_and_cancel(store, oldest_tok)
        if removed is not None:
            total_bytes -= len(removed.data)

    token = secrets.token_urlsafe(24)

    @callback
    def _on_expire(_now: object) -> None:
        item = store.pop(token, None)
        if item is not None:
            item.cancel_expiry = None

    cancel_cb = async_call_later(hass, ttl_seconds, _on_expire) if ttl_seconds > 0 else None
    store[token] = EphemeralAIPhoto(
        data=data,
        mime_type=mime_type,
        expires_at=time.monotonic() + ttl_seconds,
        owner_id=owner_id,
        cancel_expiry=cancel_cb,
    )
    return (f"{AI_UPLOAD_MEDIA_SOURCE_PREFIX}{token}", mime_type)


def _extract_upload_token(identifier: str) -> str | None:
    # Accept full media-source:// URIs (case-insensitive scheme/prefix) and relative identifiers.
    raw = identifier.strip()
    lowered = raw.lower()
    if lowered.startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX):
        raw = raw[len(AI_UPLOAD_MEDIA_SOURCE_PREFIX) :]
    elif lowered.startswith(_UPLOAD_PREFIX):
        raw = raw[len(_UPLOAD_PREFIX) :]
    else:
        return None
    return raw if raw and "/" not in raw else None


def is_ephemeral_ai_photo_owned_by(
    hass: HomeAssistant,
    media_content_id: str,
    user_id: str | None,
) -> bool:
    """Return True if the ephemeral upload belongs to ``user_id`` (or is unbound)."""
    token = _extract_upload_token(media_content_id)
    if token is None:
        return True
    photo = _photo_store(hass).get(token)
    if photo is None or photo.owner_id is None:
        return True
    return user_id is not None and photo.owner_id == user_id


def delete_ephemeral_ai_photo(hass: HomeAssistant, media_content_id: str) -> bool:
    """Immediately delete an ephemeral AI photo by ``media_content_id`` or identifier."""
    token = _extract_upload_token(media_content_id)
    if token is None:
        return False
    return _pop_and_cancel(_photo_store(hass), token) is not None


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
        purge_expired_ephemeral_photos(self.hass)
        token = _extract_upload_token(item.identifier)
        if token is None:
            return None
        photo = _photo_store(self.hass).get(token)
        if photo is None:
            return None
        return MediaImage(content=photo.data, mime_type=photo.mime_type)

    @override
    async def async_resolve_media(self, item: MediaSourceItem) -> PlayMedia:
        """Reject direct playback URLs — ephemeral AI photos are image-only attachments."""
        raise Unresolvable(
            f"KrautControl ephemeral attachment '{item.identifier}' is not directly playable"
        )

    @override
    async def async_browse_media(self, item: MediaSourceItem) -> BrowseMediaSource:
        """Reject public media browsing — ephemeral uploads are private per-request tokens."""
        raise BrowseError("KrautControl ephemeral AI uploads are not browsable")
