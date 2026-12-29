"""Unit tests for the ephemeral in-memory AI photo MediaSource."""

from __future__ import annotations

import math
import secrets
from collections.abc import Callable
from datetime import timedelta
from typing import cast

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.media_player import BrowseError
from homeassistant.components.media_source import MediaSourceItem, Unresolvable
from homeassistant.core import CALLBACK_TYPE, HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.kraut_control import media_source as media_source_mod
from custom_components.kraut_control.advisors.ai import (
    AI_UPLOAD_MAX_BYTES,
    AI_UPLOAD_MAX_PER_USER,
    AI_UPLOAD_MAX_TOTAL_PHOTOS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
    AI_UPLOAD_TTL_SECONDS,
)
from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.media_source import (
    _MAX_TTL_SECONDS,
    _STORE_KEY,
    EphemeralAIPhoto,
    KrautControlMediaSource,
    _extract_upload_token,
    _photo_store,
    async_get_media_source,
    clear_ephemeral_ai_photos,
    delete_ephemeral_ai_photo,
    is_ephemeral_ai_photo_owned_by,
    purge_expired_ephemeral_photos,
    store_ephemeral_ai_photo,
    validate_image_magic_bytes,
)

JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01"
PNG_BYTES = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
WEBP_BYTES = b"RIFF\x24\x00\x00\x00WEBPVP8 "


def test_public_exports_and_photo_repr() -> None:
    """Public ``__all__`` is sorted, complete, and ``EphemeralAIPhoto`` omits raw bytes in repr."""
    assert media_source_mod.__all__ == sorted(media_source_mod.__all__)
    assert set(media_source_mod.__all__) == {
        "EphemeralAIPhoto",
        "KrautControlMediaSource",
        "async_get_media_source",
        "clear_ephemeral_ai_photos",
        "delete_ephemeral_ai_photo",
        "is_ephemeral_ai_photo_owned_by",
        "purge_expired_ephemeral_photos",
        "store_ephemeral_ai_photo",
        "validate_image_magic_bytes",
    }
    photo = EphemeralAIPhoto(
        data=b"\xff\xd8\xff" + b"SECRET_PIXEL_DATA" * 4,
        mime_type="image/jpeg",
        expires_at=123.0,
        owner_id="user_a",
    )
    rendered = repr(photo)
    assert "SECRET_PIXEL_DATA" not in rendered
    assert "image/jpeg" in rendered


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        (JPEG_BYTES, "image/jpeg"),
        (b"\xff\xd8\xff" + b"\x00" * 9, "image/jpeg"),
        (PNG_BYTES, "image/png"),
        (b"\x89PNG\r\n\x1a\n\x00\x00\x00\x00", "image/png"),
        (WEBP_BYTES, "image/webp"),
        (b"RIFF\x04\x00\x00\x00WEBP", "image/webp"),
        (b"", None),
        (b"\xff\xd8\xff" + b"\x00" * 8, None),
        (b"\x89PNG\r\n\x1a\n\x00\x00\x00", None),
        (b"RIFF\x04\x00\x00\x00WEB", None),
        (b"RIFF\x24\x00\x00\x00WAVEfmt ", None),
        (b"XXXX\x24\x00\x00\x00WEBPVP8 ", None),
        (b"GIF89a\x01\x00\x01\x00\x80\x00\x00", None),
        (b"<html>not an image</html>", None),
    ],
)
def test_validate_image_magic_bytes(payload: bytes, expected: str | None) -> None:
    """Magic-byte sniffing accepts JPEG/PNG/WebP headers >= 12 bytes and rejects everything else."""
    assert validate_image_magic_bytes(payload) == expected


@pytest.mark.parametrize(
    ("identifier", "expected"),
    [
        (f"{AI_UPLOAD_MEDIA_SOURCE_PREFIX}AbCd_12-34", "AbCd_12-34"),
        (f"  {AI_UPLOAD_MEDIA_SOURCE_PREFIX.upper()}AbCd_12-34  ", "AbCd_12-34"),
        ("ai_upload/Tok_99-z", "Tok_99-z"),
        ("  AI_UPLOAD/Tok_99-z\n", "Tok_99-z"),
        (None, None),
        (12345, None),
        (b"ai_upload/tok", None),
        ("", None),
        ("   ", None),
        ("ai_upload/", None),
        ("ai_upload/   ", None),
        (AI_UPLOAD_MEDIA_SOURCE_PREFIX, None),
        ("media-source://other/ai_upload/tok", None),
        ("other_prefix/tok", None),
        ("ai_upload/sub/tok", None),
        ("ai_upload//tok", None),
        ("ai_upload/sub\\tok", None),
        ("ai_upload/tok?foo=1", None),
        ("ai_upload/tok#frag", None),
        ("ai_upload/tok\x00tail", None),
        ("ai_upload/tok\ntail", None),
        ("ai_upload/tok\rtail", None),
        ("ai_upload/tok\ttail", None),
        ("ai_upload/tok space", None),
        ("ai_upload/.", None),
        ("ai_upload/..", None),
        ("ai_upload/tok.jpg", None),
        ("MEDIA-SOURCE://\u212araut_control/ai_upload/tok", None),
        ("ai_upload/tok\u00e9", None),
    ],
)
def test_extract_upload_token(identifier: object, expected: str | None) -> None:
    """Token extraction handles case-insensitive prefixes and rejects unsafe identifiers."""
    assert _extract_upload_token(identifier) == expected


def test_extract_upload_token_mixed_case_prefix(monkeypatch: pytest.MonkeyPatch) -> None:
    """Prefix matching lowercases ``AI_UPLOAD_MEDIA_SOURCE_PREFIX`` before comparing."""
    monkeypatch.setattr(
        media_source_mod,
        "AI_UPLOAD_MEDIA_SOURCE_PREFIX",
        "Media-Source://Kraut_Control/AI_Upload/",
    )
    assert _extract_upload_token("media-source://kraut_control/ai_upload/CaseTok") == "CaseTok"


def test_store_validation_and_exact_size_boundary(hass: HomeAssistant) -> None:
    """Empty, oversized, and non-image payloads raise documented ValueError codes."""
    with pytest.raises(ValueError, match="photo_size_exceeded"):
        store_ephemeral_ai_photo(hass, b"")
    with pytest.raises(ValueError, match="photo_size_exceeded"):
        store_ephemeral_ai_photo(hass, b"\xff\xd8\xff" + b"\x00" * (AI_UPLOAD_MAX_BYTES - 2))
    with pytest.raises(ValueError, match="invalid_image_format"):
        store_ephemeral_ai_photo(hass, b"\xff\xd8\xffshort")
    with pytest.raises(ValueError, match="invalid_image_format"):
        store_ephemeral_ai_photo(hass, b"NOT_AN_IMAGE_123456")
    assert _STORE_KEY not in hass.data

    max_valid = b"\xff\xd8\xff" + b"\x00" * (AI_UPLOAD_MAX_BYTES - 3)
    media_id, mime = store_ephemeral_ai_photo(hass, max_valid, ttl_seconds=60.0)
    assert mime == "image/jpeg"
    assert delete_ephemeral_ai_photo(hass, media_id) is True
    assert _STORE_KEY not in hass.data


@pytest.mark.parametrize(
    "bad_ttl",
    [
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
        10**400,
    ],
)
def test_store_non_finite_or_bool_ttl_falls_back_to_default(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    bad_ttl: object,
) -> None:
    """Non-finite, bool, and overflowing-int TTL values fall back to ``AI_UPLOAD_TTL_SECONDS``."""
    scheduled_delays: list[float] = []

    def _fake_call_later(
        _hass: HomeAssistant,
        delay: float,
        _cb: Callable[[object], None],
    ) -> CALLBACK_TYPE:
        scheduled_delays.append(delay)
        return lambda: None

    monkeypatch.setattr(media_source_mod, "async_call_later", _fake_call_later)
    monkeypatch.setattr(media_source_mod, "_monotonic", lambda: 1000.0)

    media_id, mime = store_ephemeral_ai_photo(
        hass,
        PNG_BYTES,
        ttl_seconds=cast(float, bad_ttl),
    )
    assert mime == "image/png"
    assert scheduled_delays == [AI_UPLOAD_TTL_SECONDS]
    tok = _extract_upload_token(media_id)
    assert tok is not None
    photo = _photo_store(hass)[tok]
    assert math.isfinite(photo.expires_at)
    assert photo.expires_at == pytest.approx(1000.0 + AI_UPLOAD_TTL_SECONDS)
    clear_ephemeral_ai_photos(hass)


def test_store_huge_finite_ttl_is_clamped(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Huge finite TTLs are capped to ``_MAX_TTL_SECONDS`` to prevent timer overflow."""
    scheduled_delays: list[float] = []

    def _fake_call_later(
        _hass: HomeAssistant,
        delay: float,
        _cb: Callable[[object], None],
    ) -> CALLBACK_TYPE:
        scheduled_delays.append(delay)
        return lambda: None

    monkeypatch.setattr(media_source_mod, "async_call_later", _fake_call_later)
    monkeypatch.setattr(media_source_mod, "_monotonic", lambda: 500.0)

    media_id, _ = store_ephemeral_ai_photo(hass, WEBP_BYTES, ttl_seconds=1e308)
    assert scheduled_delays == [_MAX_TTL_SECONDS]
    tok = _extract_upload_token(media_id)
    assert tok is not None
    assert _photo_store(hass)[tok].expires_at == pytest.approx(500.0 + _MAX_TTL_SECONDS)
    clear_ephemeral_ai_photos(hass)


@pytest.mark.parametrize("expired_ttl", [0, 0.0, -0.5, -100.0])
def test_store_non_positive_ttl_skips_eviction_storage_and_timer(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    expired_ttl: float,
) -> None:
    """Already-expired uploads (``ttl_seconds <= 0``) never evict live entries or schedule timers."""
    # On an empty store, storing with ttl <= 0 does not even allocate _STORE_KEY.
    timer_calls = 0

    def _counting_call_later(
        _hass: HomeAssistant,
        _delay: float,
        _cb: Callable[[object], None],
    ) -> CALLBACK_TYPE:
        nonlocal timer_calls
        timer_calls += 1
        return lambda: None

    monkeypatch.setattr(media_source_mod, "async_call_later", _counting_call_later)
    empty_id, mime = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=expired_ttl)
    assert mime == "image/jpeg"
    assert empty_id.startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX)
    assert _STORE_KEY not in hass.data
    assert timer_calls == 0

    # Fill user quota completely, then store with ttl <= 0: all live photos remain intact.
    live_ids = [
        store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0, owner_id="alice")[0]
        for _ in range(AI_UPLOAD_MAX_PER_USER)
    ]
    before_timers = timer_calls
    expired_id, _ = store_ephemeral_ai_photo(
        hass,
        PNG_BYTES,
        ttl_seconds=expired_ttl,
        owner_id="alice",
    )
    assert timer_calls == before_timers
    assert len(_photo_store(hass)) == AI_UPLOAD_MAX_PER_USER
    for live_id in live_ids:
        tok = _extract_upload_token(live_id)
        assert tok is not None and tok in _photo_store(hass)
    assert delete_ephemeral_ai_photo(hass, expired_id) is False
    clear_ephemeral_ai_photos(hass)


def test_store_owner_normalization_and_token_collision_retry(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Whitespace owner IDs normalize to unbound ``None``; token collisions retry safely."""
    blank_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0, owner_id="   ")
    empty_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0, owner_id="")
    padded_id, _ = store_ephemeral_ai_photo(hass, PNG_BYTES, ttl_seconds=60.0, owner_id="  alice  ")

    blank_tok = _extract_upload_token(blank_id)
    empty_tok = _extract_upload_token(empty_id)
    padded_tok = _extract_upload_token(padded_id)
    assert blank_tok is not None and empty_tok is not None and padded_tok is not None

    store = _photo_store(hass)
    assert store[blank_tok].owner_id is None
    assert store[empty_tok].owner_id is None
    assert store[padded_tok].owner_id == "alice"

    # Force a token collision with an existing entry and verify retry preserves the original.
    tokens = iter([padded_tok, "fresh_unique_token_123"])
    monkeypatch.setattr(secrets, "token_urlsafe", lambda _n: next(tokens))
    new_id, _ = store_ephemeral_ai_photo(hass, WEBP_BYTES, ttl_seconds=60.0, owner_id="bob")
    assert _extract_upload_token(new_id) == "fresh_unique_token_123"
    assert store[padded_tok].owner_id == "alice"
    assert store[padded_tok].data == PNG_BYTES
    assert store["fresh_unique_token_123"].owner_id == "bob"
    clear_ephemeral_ai_photos(hass)


def test_store_eviction_per_user_global_count_and_total_bytes(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Eviction cancels timers and honors expired purge, per-user, global count, and RAM caps."""
    cancelled: list[int] = []
    next_timer_id = 0

    def _fake_call_later(
        _hass: HomeAssistant,
        _delay: float,
        _cb: Callable[[object], None],
    ) -> CALLBACK_TYPE:
        nonlocal next_timer_id
        timer_id = next_timer_id
        next_timer_id += 1

        def _cancel() -> None:
            cancelled.append(timer_id)

        return _cancel

    monkeypatch.setattr(media_source_mod, "async_call_later", _fake_call_later)

    # 1) Per-user quota evicts oldest entry for same user (matching stripped owner_id) only.
    other_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0, owner_id="bob")
    alice_ids = [
        store_ephemeral_ai_photo(
            hass,
            JPEG_BYTES,
            ttl_seconds=60.0,
            owner_id=" alice " if idx % 2 else "alice",
        )[0]
        for idx in range(AI_UPLOAD_MAX_PER_USER + 2)
    ]
    store = _photo_store(hass)
    assert _extract_upload_token(other_id) in store
    assert _extract_upload_token(alice_ids[0]) not in store
    assert _extract_upload_token(alice_ids[1]) not in store
    assert len(store) == AI_UPLOAD_MAX_PER_USER + 1
    assert cancelled == [1, 2]

    # 2) Global entry-count cap evicts oldest across users (including unbound photos).
    for idx in range(AI_UPLOAD_MAX_TOTAL_PHOTOS + 3):
        store_ephemeral_ai_photo(
            hass,
            JPEG_BYTES,
            ttl_seconds=60.0,
            owner_id=None if idx % 2 == 0 else f"u_{idx}",
        )
    assert len(_photo_store(hass)) == AI_UPLOAD_MAX_TOTAL_PHOTOS
    assert _extract_upload_token(other_id) not in _photo_store(hass)

    # 3) Global RAM byte cap evicts multiple oldest photos until incoming fits.
    clear_ephemeral_ai_photos(hass)
    cancelled.clear()
    monkeypatch.setattr(media_source_mod, "AI_UPLOAD_MAX_TOTAL_BYTES", 100)
    payload_40 = b"\xff\xd8\xff\xe0" + b"\x00" * 36
    payload_70 = b"\xff\xd8\xff\xe0" + b"\x00" * 66
    id1, _ = store_ephemeral_ai_photo(hass, payload_40, ttl_seconds=60.0, owner_id="u1")
    id2, _ = store_ephemeral_ai_photo(hass, payload_40, ttl_seconds=60.0, owner_id="u2")
    id3, _ = store_ephemeral_ai_photo(hass, payload_70, ttl_seconds=60.0, owner_id="u3")
    store = _photo_store(hass)
    assert _extract_upload_token(id1) not in store
    assert _extract_upload_token(id2) not in store
    assert _extract_upload_token(id3) in store
    assert len(cancelled) == 2

    # 4) Expired entries are purged before eviction so live entries are spared.
    clear_ephemeral_ai_photos(hass)
    monkeypatch.setattr(media_source_mod, "AI_UPLOAD_MAX_TOTAL_BYTES", 1000)
    now_ref = [100.0]
    monkeypatch.setattr(media_source_mod, "_monotonic", lambda: now_ref[0])
    expired_first, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=1.0, owner_id="u1")
    live_ids = [
        store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0, owner_id="u1")[0]
        for _ in range(AI_UPLOAD_MAX_PER_USER - 1)
    ]
    now_ref[0] = 105.0
    newest, _ = store_ephemeral_ai_photo(hass, PNG_BYTES, ttl_seconds=60.0, owner_id="u1")
    store = _photo_store(hass)
    assert _extract_upload_token(expired_first) not in store
    for live_id in live_ids:
        assert _extract_upload_token(live_id) in store
    assert _extract_upload_token(newest) in store
    clear_ephemeral_ai_photos(hass)


async def test_timer_expiry_cleanup_and_identity_guard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Expiry callbacks prune empty stores and never delete a replaced entry."""
    # Part 1: Real HA timer removes last photo and cleans _STORE_KEY; keeps store if others remain.
    freezer.move_to("2026-06-15T12:00:00+00:00")
    short_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=10.0)
    long_id, _ = store_ephemeral_ai_photo(hass, PNG_BYTES, ttl_seconds=30.0)
    short_tok = _extract_upload_token(short_id)
    long_tok = _extract_upload_token(long_id)
    assert short_tok is not None and long_tok is not None

    freezer.tick(timedelta(seconds=12))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()
    assert short_tok not in _photo_store(hass)
    assert long_tok in _photo_store(hass)

    freezer.tick(timedelta(seconds=25))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()
    assert _STORE_KEY not in hass.data

    # Part 2: Stale callback fired after token replacement or store clear is a safe no-op.
    captured_cbs: list[Callable[[object], None]] = []

    def _capture_call_later(
        _hass: HomeAssistant,
        _delay: float,
        cb: Callable[[object], None],
    ) -> CALLBACK_TYPE:
        captured_cbs.append(cb)
        return lambda: None

    monkeypatch.setattr(media_source_mod, "async_call_later", _capture_call_later)
    first_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0)
    first_tok = _extract_upload_token(first_id)
    assert first_tok is not None
    stale_cb = captured_cbs[-1]

    # Replace entry at the same token with a newer EphemeralAIPhoto.
    replacement = EphemeralAIPhoto(data=PNG_BYTES, mime_type="image/png", expires_at=9e9)
    _photo_store(hass)[first_tok] = replacement
    stale_cb(object())
    assert _photo_store(hass).get(first_tok) is replacement

    # Clear entire store, then fire stale callback when _STORE_KEY is absent.
    clear_ephemeral_ai_photos(hass)
    assert _STORE_KEY not in hass.data
    stale_cb(object())
    assert _STORE_KEY not in hass.data


def test_purge_and_clear_edge_cases(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Purge guards non-finite ``now``/``expires_at`` and both purge/clear prune empty stores."""
    assert purge_expired_ephemeral_photos(hass) == 0
    assert _STORE_KEY not in hass.data
    assert clear_ephemeral_ai_photos(hass) == 0
    assert _STORE_KEY not in hass.data

    # Empty pre-existing dict still returns 0 cleanly.
    _photo_store(hass)
    assert purge_expired_ephemeral_photos(hass) == 0
    assert clear_ephemeral_ai_photos(hass) == 0
    assert _STORE_KEY not in hass.data

    # Populate with active photo, expired photo, and corrupted non-finite expires_at entries.
    monkeypatch.setattr(media_source_mod, "_monotonic", lambda: 1000.0)
    active_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0)
    active_tok = _extract_upload_token(active_id)
    assert active_tok is not None

    cancel_hits = 0

    def _mark_cancelled() -> None:
        nonlocal cancel_hits
        cancel_hits += 1

    store = _photo_store(hass)
    store["nan_tok"] = EphemeralAIPhoto(
        data=PNG_BYTES,
        mime_type="image/png",
        expires_at=float("nan"),
        cancel_expiry=_mark_cancelled,
    )
    store["inf_tok"] = EphemeralAIPhoto(
        data=WEBP_BYTES,
        mime_type="image/webp",
        expires_at=float("inf"),
        cancel_expiry=None,
    )
    store["past_tok"] = EphemeralAIPhoto(
        data=JPEG_BYTES,
        mime_type="image/jpeg",
        expires_at=999.0,
        cancel_expiry=_mark_cancelled,
    )

    # Non-finite / bool `now` falls back to time.monotonic() (1000.0), keeping active_tok intact.
    purged = purge_expired_ephemeral_photos(hass, now=float("nan"))
    assert purged == 3
    assert cancel_hits == 2
    assert list(store) == [active_tok]

    for bad_now in (float("inf"), float("-inf"), True, False, 10**400):
        assert purge_expired_ephemeral_photos(hass, now=cast(float, bad_now)) == 0
    assert active_tok in _photo_store(hass)

    # Finite future `now` purges remaining entry and cleans _STORE_KEY.
    assert purge_expired_ephemeral_photos(hass, now=2000.0) == 1
    assert _STORE_KEY not in hass.data

    # Clear cancels timers, empties any caller-held store dict reference, and pops _STORE_KEY.
    store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0)
    held_store = _photo_store(hass)
    held_store["no_timer"] = EphemeralAIPhoto(
        data=PNG_BYTES,
        mime_type="image/png",
        expires_at=2000.0,
        cancel_expiry=None,
    )
    assert clear_ephemeral_ai_photos(hass) == 2
    assert held_store == {}
    assert _STORE_KEY not in hass.data


def test_ownership_and_delete_contracts(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Ownership purges expired items, normalizes IDs, and deletion cleans empty store safely."""
    # Non-upload or missing store never allocates _STORE_KEY.
    assert is_ephemeral_ai_photo_owned_by(hass, "media-source://camera/cam.tent", "bob") is True
    assert is_ephemeral_ai_photo_owned_by(hass, "ai_upload/missing", "bob") is True
    assert delete_ephemeral_ai_photo(hass, "media-source://camera/cam.tent") is False
    assert delete_ephemeral_ai_photo(hass, "ai_upload/missing") is False
    assert _STORE_KEY not in hass.data

    now_ref = [100.0]
    monkeypatch.setattr(media_source_mod, "_monotonic", lambda: now_ref[0])
    owned_id, _ = store_ephemeral_ai_photo(hass, JPEG_BYTES, ttl_seconds=60.0, owner_id="alice")
    unbound_id, _ = store_ephemeral_ai_photo(hass, PNG_BYTES, ttl_seconds=60.0, owner_id=None)
    expiring_id, _ = store_ephemeral_ai_photo(hass, WEBP_BYTES, ttl_seconds=5.0, owner_id="alice")
    # Manually insert whitespace-only owner_id to verify defensive normalization on read.
    _photo_store(hass)["ws_owner"] = EphemeralAIPhoto(
        data=JPEG_BYTES,
        mime_type="image/jpeg",
        expires_at=500.0,
        owner_id="   ",
    )

    owned_tok = _extract_upload_token(owned_id)
    assert owned_tok is not None
    upper_prefix_owned = f"{AI_UPLOAD_MEDIA_SOURCE_PREFIX.upper()}{owned_tok}"

    assert is_ephemeral_ai_photo_owned_by(hass, owned_id, "alice") is True
    assert is_ephemeral_ai_photo_owned_by(hass, owned_id, "  alice  ") is True
    assert is_ephemeral_ai_photo_owned_by(hass, upper_prefix_owned, "alice") is True
    assert is_ephemeral_ai_photo_owned_by(hass, upper_prefix_owned, "bob") is False
    assert is_ephemeral_ai_photo_owned_by(hass, owned_id, "bob") is False
    assert is_ephemeral_ai_photo_owned_by(hass, owned_id, None) is False
    assert is_ephemeral_ai_photo_owned_by(hass, owned_id, "") is False
    assert is_ephemeral_ai_photo_owned_by(hass, owned_id, "   ") is False

    assert is_ephemeral_ai_photo_owned_by(hass, unbound_id, "bob") is True
    assert is_ephemeral_ai_photo_owned_by(hass, unbound_id, None) is True
    assert is_ephemeral_ai_photo_owned_by(hass, "ai_upload/ws_owner", "bob") is True
    assert is_ephemeral_ai_photo_owned_by(hass, "ai_upload/unknown_tok", "bob") is True

    # Expired photo is purged on ownership check and treated as absent.
    now_ref[0] = 110.0
    assert is_ephemeral_ai_photo_owned_by(hass, expiring_id, "bob") is True
    assert _extract_upload_token(expiring_id) not in _photo_store(hass)

    # Deleting missing token on non-empty store returns False and preserves active entries.
    assert delete_ephemeral_ai_photo(hass, "ai_upload/not_here") is False
    assert delete_ephemeral_ai_photo(hass, upper_prefix_owned) is True
    assert delete_ephemeral_ai_photo(hass, owned_id) is False
    assert _STORE_KEY in hass.data

    assert delete_ephemeral_ai_photo(hass, "ai_upload/ws_owner") is True
    assert delete_ephemeral_ai_photo(hass, unbound_id) is True
    assert _STORE_KEY not in hass.data


async def test_media_source_get_image_resolve_and_browse(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """MediaSource serves active images, purges expired ones, and blocks play/browse without leaks."""
    source = await async_get_media_source(hass)
    assert isinstance(source, KrautControlMediaSource)
    assert source.domain == DOMAIN
    assert source.name == "KrautControl"

    # Invalid identifier and empty store do not allocate _STORE_KEY.
    assert await source.async_get_media_image(MediaSourceItem(hass, DOMAIN, "", None)) is None
    assert (
        await source.async_get_media_image(MediaSourceItem(hass, DOMAIN, "ai_upload/a?b=1", None))
        is None
    )
    assert (
        await source.async_get_media_image(MediaSourceItem(hass, DOMAIN, "ai_upload/missing", None))
        is None
    )
    assert _STORE_KEY not in hass.data

    now_ref = [200.0]
    monkeypatch.setattr(media_source_mod, "_monotonic", lambda: now_ref[0])
    media_id, _ = store_ephemeral_ai_photo(hass, PNG_BYTES, ttl_seconds=15.0)
    token = _extract_upload_token(media_id)
    assert token is not None

    # Lookup works via relative identifier, uppercase prefix, and full URI.
    for ident in (f"ai_upload/{token}", f"AI_UPLOAD/{token}", media_id):
        img = await source.async_get_media_image(MediaSourceItem(hass, DOMAIN, ident, None))
        assert img is not None
        assert img.content == PNG_BYTES
        assert img.mime_type == "image/png"

    # Unknown token against non-empty store returns None.
    assert (
        await source.async_get_media_image(MediaSourceItem(hass, DOMAIN, "ai_upload/other", None))
        is None
    )

    # Resolve rejects direct playback without echoing the opaque upload token.
    with pytest.raises(Unresolvable) as resolve_err:
        await source.async_resolve_media(MediaSourceItem(hass, DOMAIN, f"ai_upload/{token}", None))
    assert token not in str(resolve_err.value)

    # Browse rejects public directory listing.
    with pytest.raises(BrowseError):
        await source.async_browse_media(MediaSourceItem(hass, DOMAIN, "", None))

    # Once expired, async_get_media_image purges the entry, prunes _STORE_KEY, and returns None.
    now_ref[0] = 220.0
    assert (
        await source.async_get_media_image(
            MediaSourceItem(hass, DOMAIN, f"ai_upload/{token}", None)
        )
        is None
    )
    assert _STORE_KEY not in hass.data
