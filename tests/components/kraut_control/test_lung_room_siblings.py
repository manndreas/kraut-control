"""Unit tests for shared Lung-Room key normalization and sibling discovery."""

from __future__ import annotations

from collections.abc import Collection
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import lung_room_siblings
from custom_components.kraut_control.const import (
    CONF_ROOM_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.lung_room_siblings import (
    iter_lung_room_siblings,
    lung_room_key,
    normalize_lung_room_name,
)

from ._stubs import make_subentry


def test_module_exports() -> None:
    """Expose the public Lung-Room sibling helpers explicitly via ``__all__``."""
    assert set(lung_room_siblings.__all__) == {
        "iter_lung_room_siblings",
        "lung_room_key",
        "normalize_lung_room_name",
    }


@pytest.mark.parametrize(
    ("raw_name", "expected"),
    [
        ("Basement", "basement"),
        ("  Basement #1  ", "basement_1"),
        ("Keller (Süd)", "keller_sud"),
        ("🏠 Basement", "basement"),
        ("Unknown Room", "unknown_room"),
        ("x", "x"),
        ("_x", "x"),
        ("0", "0"),
        ("Кириллица", "kirillitsa"),
        ("Unknown", "unknown"),
        ("unknown", "unknown"),
        ("  UNKNOWN  ", "unknown"),
        ("Unknown!", "unknown"),
        ("(Unknown)", "unknown"),
        ("Ünknown", "unknown"),
        ("Unknöwn", "unknown"),
        ("_unknown_", "unknown"),
        ("🌿 Unknown 🌿", "unknown"),
    ],
)
def test_normalize_lung_room_name_valid_and_unknown_variants(
    raw_name: str,
    expected: str,
) -> None:
    """Normalize valid room names deterministically, including literal 'Unknown' variants."""
    normalized = normalize_lung_room_name(raw_name)
    assert normalized == expected
    assert normalize_lung_room_name(normalized) == expected


@pytest.mark.parametrize(
    "raw_name",
    [
        None,
        "",
        "   ",
        "\t\n",
        123,
        True,
        False,
        ["Basement"],
        {"name": "Basement"},
        "!!!",
        "???",
        "___",
        "---",
        "🌿🌿",
        "\u200b",
        "\ufeff",
        "&nbsp;",
        "&amp;",
    ],
)
def test_normalize_lung_room_name_fallback_only_inputs(raw_name: object) -> None:
    """Return ``None`` for blank, non-string, and emoji/punctuation-only names."""
    assert normalize_lung_room_name(raw_name) is None


def test_normalize_lung_room_name_handles_empty_slug_defensively(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Return ``None`` if ``slugify`` ever yields an empty string for a non-empty input."""
    monkeypatch.setattr(lung_room_siblings, "slugify", lambda _value: "")
    assert normalize_lung_room_name("Basement") is None


@pytest.mark.parametrize(
    ("subentry_id", "data", "title", "expected"),
    [
        ("sub_1", {CONF_ROOM_NAME: "  Basement #1  "}, "Old Title", "basement_1"),
        ("sub_2", {CONF_ROOM_NAME: ""}, "  Cellar  ", "cellar"),
        ("sub_3", {CONF_ROOM_NAME: "   "}, "Guest Room", "guest_room"),
        ("sub_4", {CONF_ROOM_NAME: None}, "Attic", "attic"),
        ("sub_5", {CONF_ROOM_NAME: 42}, "Utility Room", "utility_room"),
        ("sub_6", {CONF_ROOM_NAME: True}, "Storage", "storage"),
        ("sub_7", {}, "  Hallway  ", "hallway"),
        # Explicit emoji/punctuation CONF_ROOM_NAME must not collapse onto a generic title.
        ("sub_emoji", {CONF_ROOM_NAME: "🌿🌿"}, "Lung Room", "sub_emoji"),
        ("sub_punct", {CONF_ROOM_NAME: "!!!"}, "Basement", "sub_punct"),
        ("sub_title_emoji", {}, "🔥", "sub_title_emoji"),
        ("sub_blank_all", {CONF_ROOM_NAME: "   "}, "   ", "sub_blank_all"),
        ("sub_empty_all", {}, "", "sub_empty_all"),
        ("sub_unknown_1", {CONF_ROOM_NAME: "Unknown"}, "", "unknown"),
        ("sub_unknown_2", {CONF_ROOM_NAME: "Unknown!"}, "", "unknown"),
        ("sub_unknown_3", {CONF_ROOM_NAME: "Ünknown"}, "", "unknown"),
        ("sub_unknown_title", {}, "  (Unknown)  ", "unknown"),
    ],
)
def test_lung_room_key_precedence_and_fallbacks(
    subentry_id: str,
    data: dict[str, Any],
    title: str,
    expected: str,
) -> None:
    """Resolve room keys with CONF_ROOM_NAME > title > immutable subentry_id precedence."""
    subentry = make_subentry(
        subentry_id=subentry_id, data=data, title=title, subentry_type=SUBENTRY_TYPE_LUNG_ROOM
    )
    key = lung_room_key(subentry)
    assert key == expected
    # Repeated calls stay strictly deterministic.
    assert lung_room_key(subentry) == key


def test_lung_room_key_prevents_collisions_between_sentinel_and_unknown_rooms() -> None:
    """Keep emoji/punctuation rooms distinct from each other and from a literal 'Unknown' room."""
    unknown_a = make_subentry(
        subentry_id="sub_u1",
        data={CONF_ROOM_NAME: "Unknown"},
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    )
    unknown_b = make_subentry(
        subentry_id="sub_u2",
        data={CONF_ROOM_NAME: "Unknown!"},
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    )
    emoji_a = make_subentry(
        subentry_id="01KRAUTEMOJI000001",
        data={CONF_ROOM_NAME: "🌿"},
        title="Lung Room",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    )
    emoji_b = make_subentry(
        subentry_id="01KRAUTEMOJI000002",
        data={CONF_ROOM_NAME: "🔥"},
        title="Lung Room",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    )
    punct = make_subentry(
        subentry_id="01KRAUTPUNCT000003",
        data={CONF_ROOM_NAME: "!!!"},
        title="Lung Room",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    )

    assert lung_room_key(unknown_a) == lung_room_key(unknown_b) == "unknown"
    keys = {
        lung_room_key(unknown_a),
        lung_room_key(emoji_a),
        lung_room_key(emoji_b),
        lung_room_key(punct),
    }
    assert keys == {"unknown", "01KRAUTEMOJI000001", "01KRAUTEMOJI000002", "01KRAUTPUNCT000003"}


def test_iter_lung_room_siblings_filters_order_and_mutation_safety(hass: HomeAssistant) -> None:
    """Filter by entry, room_keys, state, and subentry type while keeping deterministic ID order."""
    # Register entries out of lexicographical order to assert deterministic sorting.
    entry_c = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_c",
        title="Tent C",
        data={},
        subentries_data=[
            {
                "subentry_id": "sub_z",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Unknown!",
                "unique_id": "lung_room:unknown",
                "data": {CONF_ROOM_NAME: "Unknown!"},
            },
            {
                "subentry_id": "sub_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "lung_room:emoji",
                "data": {CONF_ROOM_NAME: "🌿"},
            },
            {
                "subentry_id": "sub_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "irrigation_zone:zone_1",
                "data": {},
            },
            {
                "subentry_id": "sub_recipe",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Recipe",
                "unique_id": "phase_recipe:recipe",
                "data": {},
            },
            {
                "subentry_id": "sub_jar",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "curing_container:jar_1",
                "data": {},
            },
            {
                "subentry_id": "sub_bind",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Wiring",
                "unique_id": "device_binding:wiring",
                "data": {},
            },
        ],
    )
    entry_a = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_a",
        title="Tent A",
        data={},
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room:basement",
                "data": {CONF_ROOM_NAME: "  Basement #1  "},
            }
        ],
    )
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_b",
        title="Tent B",
        data={},
        subentries_data=[
            {
                "subentry_id": "01KRAUTEMOJI000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "🔥",
                "unique_id": "lung_room:fire",
                "data": {CONF_ROOM_NAME: "🔥"},
            }
        ],
    )
    entry_empty = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_d",
        title="Tent D",
        data={},
    )
    other_domain = MockConfigEntry(
        domain="other_domain",
        entry_id="entry_0",
        title="Foreign",
        data={},
        subentries_data=[
            {
                "subentry_id": "sub_foreign",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room:foreign",
                "data": {CONF_ROOM_NAME: "Basement #1"},
            }
        ],
    )

    for entry in (entry_c, entry_a, entry_b, entry_empty, other_domain):
        entry.add_to_hass(hass)

    entry_a.mock_state(hass, ConfigEntryState.LOADED)
    entry_b.mock_state(hass, ConfigEntryState.NOT_LOADED)
    entry_c.mock_state(hass, ConfigEntryState.SETUP_RETRY)

    # Without exclude_entry_id (or blank exclude_entry_id), all domain Lung-Room subentries yield
    # in deterministic (entry_id, subentry_id) order.
    expected_all = [
        ("entry_a", "sub_lr_a"),
        ("entry_b", "01KRAUTEMOJI000001"),
        ("entry_c", "sub_a"),
        ("entry_c", "sub_z"),
    ]
    for blank_exclude in (None, "", "   "):
        pairs = [
            (e.entry_id, s.subentry_id)
            for e, s in iter_lung_room_siblings(hass, exclude_entry_id=blank_exclude)
        ]
        assert pairs == expected_all

    # Exact and whitespace-padded exclude_entry_id both exclude matching entry; IDs remain case-sensitive.
    for target in ("entry_a", "  entry_a  "):
        pairs = [
            (e.entry_id, s.subentry_id)
            for e, s in iter_lung_room_siblings(hass, exclude_entry_id=target)
        ]
        assert pairs == [
            ("entry_b", "01KRAUTEMOJI000001"),
            ("entry_c", "sub_a"),
            ("entry_c", "sub_z"),
        ]
    assert [
        (e.entry_id, s.subentry_id)
        for e, s in iter_lung_room_siblings(hass, exclude_entry_id="ENTRY_A")
    ] == expected_all

    # room_keys matches normalized slugs and exact case-sensitive subentry_id fallbacks.
    assert [
        (e.entry_id, s.subentry_id)
        for e, s in iter_lung_room_siblings(
            hass,
            exclude_entry_id="entry_b",
            room_keys=["basement_1", "unknown"],
        )
    ] == [("entry_a", "sub_lr_a"), ("entry_c", "sub_z")]

    assert [
        (e.entry_id, s.subentry_id)
        for e, s in iter_lung_room_siblings(
            hass,
            room_keys={"01KRAUTEMOJI000001"},
        )
    ] == [("entry_b", "01KRAUTEMOJI000001")]

    # Fallback ULID keys are case-sensitive; lowercased ULID or unnormalized room names do not match.
    assert list(iter_lung_room_siblings(hass, room_keys={"01krautemoji000001"})) == []
    assert list(iter_lung_room_siblings(hass, room_keys={"Basement #1"})) == []

    # Caller mutating its room_keys list mid-iteration does not affect frozen filter snapshot.
    mutable_keys = ["basement_1", "unknown"]
    it = iter_lung_room_siblings(hass, room_keys=mutable_keys)
    first_entry, first_sub = next(it)
    assert (first_entry.entry_id, first_sub.subentry_id) == ("entry_a", "sub_lr_a")
    mutable_keys.clear()
    remaining = [(e.entry_id, s.subentry_id) for e, s in it]
    assert remaining == [("entry_c", "sub_z")]

    # allowed_states filters entries strictly by ConfigEntryState.
    assert [
        (e.entry_id, s.subentry_id)
        for e, s in iter_lung_room_siblings(
            hass,
            allowed_states={ConfigEntryState.LOADED},
        )
    ] == [("entry_a", "sub_lr_a")]

    assert [
        (e.entry_id, s.subentry_id)
        for e, s in iter_lung_room_siblings(
            hass,
            allowed_states=[ConfigEntryState.LOADED, ConfigEntryState.SETUP_RETRY],
        )
    ] == [("entry_a", "sub_lr_a"), ("entry_c", "sub_a"), ("entry_c", "sub_z")]

    # Updating a sibling subentry during iteration does not invalidate iteration.
    updated_ids: list[str] = []
    for sib_entry, sib_sub in iter_lung_room_siblings(hass, exclude_entry_id="entry_a"):
        updated_ids.append(sib_sub.subentry_id)
        hass.config_entries.async_update_subentry(
            sib_entry,
            sib_sub,
            data={**sib_sub.data, "updated": True},
        )
    assert updated_ids == ["01KRAUTEMOJI000001", "sub_a", "sub_z"]


def test_iter_lung_room_siblings_guards_bare_strings_and_empty_collections() -> None:
    """Reject bare strings/bytes eagerly and short-circuit empty filters without querying HA."""

    def _unexpected_async_entries(_domain: str) -> list[Any]:
        raise AssertionError("async_entries should not be called for invalid or empty filters")

    guard_hass: Any = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=_unexpected_async_entries)
    )

    for bare_value in ("basement", "", b"basement", bytearray(b"basement")):
        with pytest.raises(TypeError, match="room_keys"):
            iter_lung_room_siblings(guard_hass, exclude_entry_id="e1", room_keys=bare_value)  # type: ignore[arg-type]

    for bare_state in ("loaded", "", b"loaded", bytearray(b"loaded")):
        with pytest.raises(TypeError, match="allowed_states"):
            iter_lung_room_siblings(
                guard_hass,
                exclude_entry_id="e1",
                allowed_states=bare_state,  # type: ignore[arg-type]
            )

    with pytest.raises(TypeError):
        iter_lung_room_siblings(
            guard_hass,
            exclude_entry_id="e1",
            allowed_states=ConfigEntryState.LOADED,  # type: ignore[arg-type]
        )

    # Invalid filters still fail eagerly even when another filter is empty.
    with pytest.raises(TypeError, match="allowed_states"):
        iter_lung_room_siblings(
            guard_hass,
            exclude_entry_id="e1",
            room_keys=(),
            allowed_states="loaded",  # type: ignore[arg-type]
        )

    empty_collections: tuple[Collection[Any], ...] = ((), [], set(), frozenset())
    for empty in empty_collections:
        assert (
            list(iter_lung_room_siblings(guard_hass, exclude_entry_id="e1", room_keys=empty)) == []
        )
        assert (
            list(iter_lung_room_siblings(guard_hass, exclude_entry_id="e1", allowed_states=empty))
            == []
        )


def test_iter_lung_room_siblings_skips_missing_or_malformed_subentries() -> None:
    """Skip entries with missing/non-mapping subentries and non-ConfigSubentry values safely."""
    valid_sub = make_subentry(
        subentry_id="sub_ok", data={CONF_ROOM_NAME: "Cellar"}, subentry_type=SUBENTRY_TYPE_LUNG_ROOM
    )
    entry_missing_attr: Any = SimpleNamespace(entry_id="e1", state=ConfigEntryState.LOADED)
    entry_none_subs: Any = SimpleNamespace(
        entry_id="e2",
        state=ConfigEntryState.LOADED,
        subentries=None,
    )
    entry_list_subs: Any = SimpleNamespace(
        entry_id="e3",
        state=ConfigEntryState.LOADED,
        subentries=[valid_sub],
    )
    entry_mixed_subs: Any = SimpleNamespace(
        entry_id="e4",
        state=ConfigEntryState.LOADED,
        subentries={
            "bad_none": None,
            "bad_dict": {"subentry_type": SUBENTRY_TYPE_LUNG_ROOM},
            "ok": valid_sub,
        },
    )
    fake_hass: Any = SimpleNamespace(
        config_entries=SimpleNamespace(
            async_entries=lambda _domain: [
                entry_mixed_subs,
                entry_list_subs,
                entry_none_subs,
                entry_missing_attr,
            ]
        )
    )

    found = list(iter_lung_room_siblings(fake_hass, exclude_entry_id="other"))
    assert found == [(entry_mixed_subs, valid_sub)]
