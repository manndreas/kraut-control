"""Unit tests for ``tools/sync_translations.py`` codegen, parity, and file safety."""

from __future__ import annotations

import json
import os
import runpy
import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

import pytest

from tools import sync_translations as st


def _minimal_locale_catalog(
    *,
    section_overrides: dict[str, dict[str, object]] | None = None,
) -> dict[str, object]:
    """Return a minimal valid ``locale/*.json`` object covering every card section."""
    catalog: dict[str, object] = {
        section: {"title": f"{section} label", "count": "Items: {n}"}
        for section, *_ in st.CARD_I18N_SECTIONS
    }
    if section_overrides:
        catalog.update(section_overrides)
    return catalog


def _minimal_field_guide_catalog() -> dict[str, object]:
    """Return a minimal valid ``locale/field_guide/*.json`` object."""
    return {
        "ui": {
            "title": "Field Guide",
            "items": ["One", "Two"],
            "tabs": {"overview": "Overview", "setup-tab": "Setup"},
        }
    }


def _setup_workspace(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    *,
    strings_obj: dict[str, object] | None = None,
    write_en_translation: bool = True,
    write_card_i18n: bool = False,
) -> dict[str, Path]:
    """Create an isolated translation/locale/output workspace and point module globals at it."""
    comp_dir = tmp_path / "custom_components" / "kraut_control"
    trans_dir = comp_dir / "translations"
    locale_dir = comp_dir / "locale"
    fg_dir = locale_dir / "field_guide"
    out_dir = tmp_path / "frontend" / "src" / "generated" / "i18n"

    trans_dir.mkdir(parents=True)
    fg_dir.mkdir(parents=True)

    strings_path = comp_dir / "strings.json"
    en_trans_path = trans_dir / "en.json"
    de_trans_path = trans_dir / "de.json"

    strings_payload = strings_obj if strings_obj is not None else {"title": "KrautControl"}
    strings_text = json.dumps(strings_payload, ensure_ascii=False, indent=2) + "\n"
    strings_path.write_bytes(strings_text.encode("utf-8"))
    if write_en_translation:
        en_trans_path.write_bytes(strings_text.encode("utf-8"))
    de_trans_path.write_bytes(strings_text.encode("utf-8"))

    en_locale_text = json.dumps(_minimal_locale_catalog(), ensure_ascii=False, indent=2) + "\n"
    (locale_dir / "en.json").write_bytes(en_locale_text.encode("utf-8"))
    (locale_dir / "de.json").write_bytes(en_locale_text.encode("utf-8"))

    fg_text = json.dumps(_minimal_field_guide_catalog(), ensure_ascii=False, indent=2) + "\n"
    (fg_dir / "en.json").write_bytes(fg_text.encode("utf-8"))
    (fg_dir / "de.json").write_bytes(fg_text.encode("utf-8"))

    monkeypatch.setattr(st, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(st, "COMPONENT_DIR", comp_dir)
    monkeypatch.setattr(st, "STRINGS_PATH", strings_path)
    monkeypatch.setattr(st, "EN_TRANSLATION_PATH", en_trans_path)
    monkeypatch.setattr(st, "TRANSLATIONS_DIR", trans_dir)
    monkeypatch.setattr(st, "LOCALE_DIR", locale_dir)
    monkeypatch.setattr(st, "FIELD_GUIDE_LOCALE_DIR", fg_dir)
    monkeypatch.setattr(st, "CARD_I18N_OUTPUT_DIR", out_dir)

    if write_card_i18n:
        st.sync_card_i18n(check_only=False)

    return {
        "strings": strings_path,
        "en_trans": en_trans_path,
        "de_trans": de_trans_path,
        "trans_dir": trans_dir,
        "locale_dir": locale_dir,
        "fg_dir": fg_dir,
        "out_dir": out_dir,
    }


def test_strict_json_loading_rejects_duplicate_keys_malformed_constants_bom_and_crlf(
    tmp_path: Path,
) -> None:
    """Strict JSON loader catches duplicate keys, syntax errors, NaN/Inf, BOM, CRLF, and roots."""
    base = tmp_path / "base.json"
    base.write_bytes(b'{"a": "ok"}\n')

    dup_root = tmp_path / "dup_root.json"
    dup_root.write_bytes(b'{"a": "one", "a": "two"}\n')

    dup_nested = tmp_path / "dup_nested.json"
    dup_nested.write_bytes(b'{"a": {"k": "1", "k": "2"}}\n')

    malformed = tmp_path / "malformed.json"
    malformed.write_bytes(b'{"a": }\n')

    nan_const = tmp_path / "nan_const.json"
    nan_const.write_bytes(b'{"a": NaN}\n')

    inf_const = tmp_path / "inf_const.json"
    inf_const.write_bytes(b'{"a": Infinity}\n')

    bom_file = tmp_path / "bom.json"
    bom_file.write_bytes(b'\xef\xbb\xbf{"a": "ok"}\n')

    crlf_file = tmp_path / "crlf.json"
    crlf_file.write_bytes(b'{"a": "ok"}\r\n')

    cr_file = tmp_path / "cr.json"
    cr_file.write_bytes(b'{"a": "ok"}\r')

    non_obj = tmp_path / "non_obj.json"
    non_obj.write_bytes(b'["not", "an", "object"]\n')

    bad_utf8 = tmp_path / "bad_utf8.json"
    bad_utf8.write_bytes(b"\xff\xfe\x80\x81")

    missing = tmp_path / "missing.json"

    symlink_target = tmp_path / "real.json"
    symlink_target.write_bytes(b'{"a": "ok"}\n')
    symlink_file = tmp_path / "linked.json"
    symlink_file.symlink_to(symlink_target)

    dir_as_file = tmp_path / "dir.json"
    dir_as_file.mkdir()

    # Failing base file returns a single structured error immediately.
    base_errors = st.validate_json_tree_parity(malformed, [base])
    assert len(base_errors) == 1
    assert "malformed JSON at line 1" in base_errors[0]

    target_errors = st.validate_json_tree_parity(
        base,
        [
            base,
            dup_root,
            dup_nested,
            malformed,
            nan_const,
            inf_const,
            bom_file,
            crlf_file,
            cr_file,
            non_obj,
            bad_utf8,
            missing,
            symlink_file,
            dir_as_file,
        ],
    )
    assert any("dup_root.json: duplicate JSON key 'a'" in err for err in target_errors)
    assert any("dup_nested.json: duplicate JSON key 'k'" in err for err in target_errors)
    assert any("malformed.json: malformed JSON at line 1" in err for err in target_errors)
    assert any("nan_const.json: non-standard JSON constant 'NaN'" in err for err in target_errors)
    assert any(
        "inf_const.json: non-standard JSON constant 'Infinity'" in err for err in target_errors
    )
    assert any("bom.json: contains UTF-8 BOM" in err for err in target_errors)
    assert any("crlf.json: contains CR/CRLF line endings" in err for err in target_errors)
    assert any("cr.json: contains CR/CRLF line endings" in err for err in target_errors)
    assert any("non_obj.json: root must be a JSON object" in err for err in target_errors)
    assert any("bad_utf8.json: failed to read UTF-8 text" in err for err in target_errors)
    assert any("missing.json: cannot read file" in err for err in target_errors)
    assert any("linked.json: is a symlink; expected a regular file" in err for err in target_errors)
    assert any("dir.json: is not a regular file" in err for err in target_errors)


def test_tree_parity_catches_structural_ambiguity_empty_dicts_types_and_placeholders(
    tmp_path: Path,
) -> None:
    """Tree parity detects dotted-key collisions, empty-dict drops, bool/int, and double braces."""
    base = tmp_path / "en.json"
    base.write_bytes(
        json.dumps(
            {
                "a.b": "literal dotted key",
                "empty_section": {},
                "nested": {"keep": "ok", "drop_me": "missing"},
                "dict_vs_str": {"child": "value"},
                "str_vs_int": "text",
                "list_vs_str": ["one"],
                "bool_vs_int": True,
                "same_scalars": {"flag": False, "num": 42, "none": None},
                "escaped_literal": "Literal {{name}} and real {{{real}}} and {tag!s}",
                "list_items": [
                    {"item_key": "Count {n:.1f}", "extra_base": "x"},
                    ["inner {a}", 1],
                ],
                "len_list": ["a", "b"],
            }
        ).encode("utf-8")
    )

    target_good = tmp_path / "good.json"
    target_good.write_bytes(
        json.dumps(
            {
                "a.b": "punkt-schluessel",
                "empty_section": {},
                "nested": {"keep": "gut", "drop_me": "da"},
                "dict_vs_str": {"child": "wert"},
                "str_vs_int": "text-de",
                "list_vs_str": ["eins"],
                "bool_vs_int": False,
                "same_scalars": {"flag": True, "num": 99, "none": None},
                "escaped_literal": "Echt {{{real}}} und {{anderes}} ({tag!s})",
                "list_items": [
                    {"item_key": "Anzahl {n:.1f}", "extra_base": "y"},
                    ["innen {a}", 2],
                ],
                "len_list": ["x", "y"],
            }
        ).encode("utf-8")
    )
    assert st.validate_json_tree_parity(base, [target_good]) == []

    target_bad = tmp_path / "bad.json"
    target_bad.write_bytes(
        json.dumps(
            {
                "a": {"b": "nested instead of dotted"},
                "nested": {"keep": "ok", "unexpected": "extra"},
                "dict_vs_str": "not-a-dict",
                "str_vs_int": 123,
                "list_vs_str": "not-a-list",
                "bool_vs_int": 1,
                "same_scalars": {"flag": False, "num": 42, "none": None},
                "escaped_literal": "Unescaped {name} and {real}",
                "list_items": [
                    {"item_key": "Anzahl {n}", "unexpected_item": "z"},
                    ["innen {unclosed", "wrong-type"],
                ],
                "len_list": ["only-one"],
            }
        ).encode("utf-8")
    )

    errors = st.validate_json_tree_parity(base, [target_bad])
    assert any("missing 3 keys (first: a.b)" in err for err in errors)
    assert any("extra 2 keys (first: a)" in err for err in errors)
    assert any("[dict_vs_str]: type mismatch expected=dict got=str" in err for err in errors)
    assert any("[str_vs_int]: type mismatch expected=str got=int" in err for err in errors)
    assert any("[list_vs_str]: type mismatch expected=list got=str" in err for err in errors)
    assert any("[bool_vs_int]: type mismatch expected=bool got=int" in err for err in errors)
    assert any(
        "[escaped_literal]: placeholder mismatch expected={'real': 1, 'tag!s': 1} "
        "got={'name': 1, 'real': 1}" in err
        for err in errors
    )
    assert any("missing 1 keys (first: list_items[0].extra_base)" in err for err in errors)
    assert any("extra 1 keys (first: list_items[0].unexpected_item)" in err for err in errors)
    assert any("[list_items[0].item_key]: placeholder mismatch" in err for err in errors)
    assert any("[list_items[1][0]]: invalid placeholder syntax" in err for err in errors)
    assert any("[list_items[1][1]]: type mismatch expected=int got=str" in err for err in errors)
    assert any("[len_list]: list length mismatch expected=2 got=1" in err for err in errors)

    # Base file invalid placeholder syntax is also reported even when target matches verbatim.
    bad_base = tmp_path / "bad_base.json"
    bad_base.write_bytes(json.dumps({"broken": ["{unclosed"]}).encode("utf-8"))
    bad_base_target = tmp_path / "bad_base_target.json"
    bad_base_target.write_bytes(json.dumps({"broken": ["{ok}"]}).encode("utf-8"))
    bad_base_errors = st.validate_json_tree_parity(bad_base, [bad_base_target])
    assert any(
        "bad_base.json [broken[0]]: invalid placeholder syntax" in err for err in bad_base_errors
    )


def test_validate_hassfest_strings_covers_lists_scalars_keys_and_load_errors(
    tmp_path: Path,
) -> None:
    """Hassfest validator checks nested lists, rejects invalid keys, empty/non-str, and bad placeholders."""
    valid_file = tmp_path / "valid.json"
    valid_file.write_bytes(
        json.dumps(
            {
                "a": "Single char key with {ok} and '{{escaped}}'",
                "group-1": {
                    "items": ["Plain item", {"sub_key": "Value {x:.1f}"}],
                },
            }
        ).encode("utf-8")
    )
    assert st.validate_hassfest_strings([valid_file]) == []

    bad_file = tmp_path / "bad.json"
    bad_file.write_bytes(
        json.dumps(
            {
                "BadRoot": "ok",
                "empty_val": "   ",
                "non_str_int": 3,
                "bad_ph": "Broken {unclosed",
                "nested": {
                    "_leading": "Value '{mode}'",
                    "trailing-": ['List item "{item}"', {"InvalidNested": "ok"}],
                },
            }
        ).encode("utf-8")
    )
    non_obj_file = tmp_path / "array.json"
    non_obj_file.write_bytes(b"[\"'{x}'\"]\n")

    errors = st.validate_hassfest_strings([bad_file, non_obj_file])
    assert any("[BadRoot]: invalid Hassfest translation key 'BadRoot'" in err for err in errors)
    assert any("[empty_val]: translation value must not be empty" in err for err in errors)
    assert any(
        "[non_str_int]: translation value must be a string, got int" in err for err in errors
    )
    assert any("[bad_ph]: invalid placeholder syntax" in err for err in errors)
    assert any(
        "[nested._leading]: invalid Hassfest translation key '_leading'" in err for err in errors
    )
    assert any(
        "[nested._leading]: quoted placeholder forbidden by Hassfest" in err for err in errors
    )
    assert any(
        "[nested.trailing-]: invalid Hassfest translation key 'trailing-'" in err for err in errors
    )
    assert any(
        "[nested.trailing-[0]]: quoted placeholder forbidden by Hassfest" in err for err in errors
    )
    assert any(
        "[nested.trailing-[1].InvalidNested]: invalid Hassfest translation key" in err
        for err in errors
    )
    assert any("array.json: root must be a JSON object" in err for err in errors)


def test_validate_terminology_checks_text_and_handles_unreadable_files(tmp_path: Path) -> None:
    """Terminology validator scans regular UTF-8 text files and reports I/O/encoding errors."""
    ok_file = tmp_path / "ok.yaml"
    ok_file.write_bytes(b"note: Scannable kraut guide (Ca\xe2\x80\xa6is)\n")

    bad_file = tmp_path / "bad.json"
    forbidden = "ca" + "nna" + "bi" + "s"
    bad_file.write_bytes(json.dumps({"note": f"Mentions {forbidden}"}).encode("utf-8"))

    missing_file = tmp_path / "missing.json"
    corrupt_file = tmp_path / "corrupt.json"
    corrupt_file.write_bytes(b"\xff\xfe")

    errors = st.validate_terminology([ok_file, bad_file, missing_file, corrupt_file])
    assert len(errors) == 3
    assert any("bad.json: disallowed terminology detected" in err for err in errors)
    assert any("missing.json: cannot read file" in err for err in errors)
    assert any("corrupt.json: failed to read UTF-8 text" in err for err in errors)


def test_sync_english_translation_handles_drift_crlf_bom_corrupt_and_symlinks(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """English sync enforces byte-for-byte UTF-8 LF parity, atomic writes, and symlink safety."""
    paths = _setup_workspace(tmp_path, monkeypatch, write_en_translation=False)
    strings_path = paths["strings"]
    en_trans = paths["en_trans"]
    expected_bytes = strings_path.read_bytes()

    # Missing en.json fails check without creating file; write mode creates it atomically.
    assert st.sync_english_translation(check_only=True) is False
    assert not en_trans.exists()
    assert st.sync_english_translation(check_only=False) is False
    assert en_trans.read_bytes() == expected_bytes
    assert list(en_trans.parent.glob("*.tmp")) == []
    assert st.sync_english_translation(check_only=True) is True

    # CRLF drift, UTF-8 BOM drift, and corrupt UTF-8 all fail --check and are repaired on write.
    for drifted_bytes in (
        expected_bytes.replace(b"\n", b"\r\n"),
        b"\xef\xbb\xbf" + expected_bytes,
        b"\xff\xfe\x80\x81",
    ):
        en_trans.write_bytes(drifted_bytes)
        assert st.sync_english_translation(check_only=True) is False
        assert en_trans.read_bytes() == drifted_bytes
        assert st.sync_english_translation(check_only=False) is False
        assert en_trans.read_bytes() == expected_bytes

    # Symlink (valid and dangling) and directory targets are rejected in both modes.
    real_target = tmp_path / "outside.json"
    real_target.write_bytes(expected_bytes)
    en_trans.unlink()
    en_trans.symlink_to(real_target)
    with pytest.raises(OSError, match="is a symlink"):
        st.sync_english_translation(check_only=True)
    with pytest.raises(OSError, match="is a symlink"):
        st.sync_english_translation(check_only=False)
    assert en_trans.is_symlink()
    assert real_target.read_bytes() == expected_bytes

    en_trans.unlink()
    dangling_target = tmp_path / "nonexistent.json"
    en_trans.symlink_to(dangling_target)
    with pytest.raises(OSError, match="is a symlink"):
        st.sync_english_translation(check_only=False)
    assert not dangling_target.exists()

    en_trans.unlink()
    en_trans.mkdir()
    with pytest.raises(OSError, match="is not a regular file"):
        st.sync_english_translation(check_only=True)
    en_trans.rmdir()

    # Non-ENOENT lstat error (file as parent dir) and open PermissionError raise OSError.
    blocker = tmp_path / "blocker_file"
    blocker.write_bytes(b"not a dir\n")
    monkeypatch.setattr(st, "EN_TRANSLATION_PATH", blocker / "en.json")
    with pytest.raises(OSError, match="cannot inspect file"):
        st.sync_english_translation(check_only=True)

    monkeypatch.setattr(st, "EN_TRANSLATION_PATH", en_trans)
    en_trans.write_bytes(expected_bytes)
    real_open = Path.open

    def fail_target_open(
        self: Path,
        mode: str = "r",
        buffering: int = -1,
        encoding: str | None = None,
        errors: str | None = None,
        newline: str | None = None,
    ) -> object:
        if self == en_trans:
            raise PermissionError("denied")
        return real_open(self, mode, buffering, encoding, errors, newline)

    monkeypatch.setattr(Path, "open", fail_target_open)
    with pytest.raises(OSError, match="failed to read file"):
        st.sync_english_translation(check_only=True)
    monkeypatch.setattr(Path, "open", real_open)

    # Invalid source strings.json (BOM, CRLF, duplicate key) fails without modifying en.json.
    for bad_source, match in (
        (b'\xef\xbb\xbf{"title": "BOM"}\n', "contains UTF-8 BOM"),
        (b'{"title": "CRLF"}\r\n', "contains CR/CRLF line endings"),
        (b'{"title": "a", "title": "b"}\n', "duplicate JSON key 'title'"),
    ):
        strings_path.write_bytes(bad_source)
        with pytest.raises(ValueError, match=match):
            st.sync_english_translation(check_only=False)
        assert en_trans.read_bytes() == expected_bytes


def test_atomic_write_cleans_up_temp_files_on_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Atomic writes clean up staged temp files on replace/encode errors and handle temp failure."""
    paths = _setup_workspace(tmp_path, monkeypatch, write_en_translation=True)
    en_trans = paths["en_trans"]
    original_bytes = b'{"title": "Old"}\n'
    en_trans.write_bytes(original_bytes)

    def fail_replace(src: object, dst: object) -> None:
        raise OSError("simulated rename failure")

    monkeypatch.setattr(os, "replace", fail_replace)
    with pytest.raises(OSError, match="simulated rename failure"):
        st.sync_english_translation(check_only=False)
    assert en_trans.read_bytes() == original_bytes
    assert list(en_trans.parent.glob("*.tmp")) == []

    # Non-OSError mid-write (lone surrogate) removes temp file and propagates UnicodeEncodeError.
    with pytest.raises(UnicodeEncodeError):
        st._write_text_atomically(en_trans, "\ud800")
    assert en_trans.read_bytes() == original_bytes
    assert list(en_trans.parent.glob("*.tmp")) == []

    # Tempfile creation failure (mkstemp) propagates cleanly.
    def fail_mkstemp(*args: object, **kwargs: object) -> object:
        raise PermissionError("read-only dir")

    monkeypatch.setattr(tempfile, "mkstemp", fail_mkstemp)
    with pytest.raises(PermissionError, match="read-only dir"):
        st.sync_english_translation(check_only=False)
    assert en_trans.read_bytes() == original_bytes


def test_generate_card_i18n_deterministic_order_escaping_and_safety_guards(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """TS codegen enforces deterministic locale/key ordering, U+2028/U+2029 escaping, and guards."""
    paths = _setup_workspace(tmp_path, monkeypatch)
    locale_dir = paths["locale_dir"]
    fg_dir = paths["fg_dir"]

    # Add a third locale with uppercase filename and shuffled + extra + missing keys + U+2028/U+2029.
    en_cat = _minimal_locale_catalog(
        section_overrides={"nav_card": {"first": "Line\u2028Sep", "second": "Para\u2029Sep"}}
    )
    de_cat = _minimal_locale_catalog(
        section_overrides={
            "nav_card": {
                "zeta_extra": "Zeta",
                "second": "Absatz",
                "alpha_extra": "Alpha",
                "first": "Zeile",
            }
        }
    )
    fr_cat = _minimal_locale_catalog(section_overrides={"nav_card": {"first": "Ligne"}})

    (locale_dir / "en.json").write_bytes((json.dumps(en_cat) + "\n").encode("utf-8"))
    (locale_dir / "de.json").write_bytes((json.dumps(de_cat) + "\n").encode("utf-8"))
    (locale_dir / "FR.json").write_bytes((json.dumps(fr_cat) + "\n").encode("utf-8"))

    generated = st.generate_card_i18n_files()
    assert 'SUPPORTED_CARD_LOCALES = ["en", "de", "fr"] as const;' in generated["locales.ts"]

    nav_ts = generated["nav_card.ts"]
    assert "\\u2028" in nav_ts and "\u2028" not in nav_ts
    assert "\\u2029" in nav_ts and "\u2029" not in nav_ts
    # DE keys follow EN order ("first", "second") followed by sorted extras ("alpha_extra", "zeta_extra").
    de_block = nav_ts.split('"de": {', 1)[1].split("}", 1)[0]
    assert (
        de_block.index('"first"')
        < de_block.index('"second"')
        < de_block.index('"alpha_extra"')
        < de_block.index('"zeta_extra"')
    )
    # FR omits "second" cleanly when absent.
    fr_block = nav_ts.split('"fr": {', 1)[1].split("}", 1)[0]
    assert '"first"' in fr_block and '"second"' not in fr_block

    # Non-identifier property keys in Field Guide UI are quoted while valid identifiers stay bare.
    fg_ts = generated["field_guide_types.ts"]
    assert "  title: string;" in fg_ts
    assert "  items: string[];" in fg_ts
    assert "    overview: string;" in fg_ts
    assert '    "setup-tab": string;' in fg_ts

    # Empty Field Guide ui object renders a valid empty interface.
    (fg_dir / "en.json").write_bytes(b'{"ui": {}}\n')
    assert (
        "export interface FieldGuideUiStrings {\n}\n"
        in st.generate_card_i18n_files()["field_guide_types.ts"]
    )

    # Invalid Field Guide ui structures are rejected.
    for bad_fg, match in (
        ({"ui": "not-a-dict"}, "must contain a 'ui' object"),
        ({"ui": {"items": [1, 2]}}, "unsupported type list"),
        ({"ui": {"nested": {"bad": 1}}}, "unsupported type dict"),
        ({"ui": {"scalar": 42}}, "unsupported type int"),
        ({"ui": {"__proto__": "evil"}}, "forbidden JavaScript prototype key '__proto__'"),
        (
            {"ui": {"tabs": {"constructor": "evil"}}},
            "forbidden JavaScript prototype key 'constructor'",
        ),
    ):
        (fg_dir / "en.json").write_bytes((json.dumps(bad_fg) + "\n").encode("utf-8"))
        with pytest.raises(ValueError, match=match):
            st.generate_card_i18n_files()

    # Restore valid Field Guide catalog and test card section validation errors.
    (fg_dir / "en.json").write_bytes(
        (json.dumps(_minimal_field_guide_catalog()) + "\n").encode("utf-8")
    )
    (locale_dir / "FR.json").unlink()

    for bad_section, match in (
        ("not-a-dict", "must be a flat string map"),
        ({"title": 123}, "must be a flat string map"),
        ({"prototype": "evil"}, "forbidden JavaScript prototype key 'prototype'"),
    ):
        bad_cat = _minimal_locale_catalog()
        bad_cat["nav_card"] = bad_section
        (locale_dir / "de.json").write_bytes((json.dumps(bad_cat) + "\n").encode("utf-8"))
        with pytest.raises(ValueError, match=match):
            st.generate_card_i18n_files()


def test_generate_card_i18n_rejects_invalid_duplicate_and_missing_locale_files(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Locale loader rejects invalid codes, case collisions, and missing ``en.json``."""
    paths = _setup_workspace(tmp_path, monkeypatch)
    locale_dir = paths["locale_dir"]

    # Invalid locale code filename.
    bad_name = locale_dir / "123_bad.json"
    bad_name.write_bytes(b"{}\n")
    with pytest.raises(ValueError, match="invalid locale code '123_bad'"):
        st.generate_card_i18n_files()
    bad_name.unlink()

    # Simulated case collision (works identically on case-insensitive APFS and case-sensitive ext4).
    real_glob = Path.glob

    def duplicate_glob(self: Path, pattern: str) -> Iterator[Path]:
        if self == locale_dir and pattern == "*.json":
            return iter([locale_dir / "DE.json", locale_dir / "de.json", locale_dir / "en.json"])
        return real_glob(self, pattern)

    monkeypatch.setattr(Path, "glob", duplicate_glob)
    with pytest.raises(ValueError, match="duplicate locale code 'de'"):
        st.generate_card_i18n_files()
    monkeypatch.setattr(Path, "glob", real_glob)

    # Missing locale/en.json.
    (locale_dir / "en.json").unlink()
    with pytest.raises(ValueError, match="locale/en.json is required"):
        st.generate_card_i18n_files()


def test_sync_card_i18n_handles_absent_dir_stale_files_crlf_and_non_regular_entries(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Card i18n sync rejects symlinks/subdirs, handles missing dir, and repairs drift atomically."""
    paths = _setup_workspace(tmp_path, monkeypatch, write_card_i18n=False)
    out_dir = paths["out_dir"]

    # Absent output dir: check_only returns False without creating dir; write populates all files.
    assert st.sync_card_i18n(check_only=True) is False
    assert not out_dir.exists()
    assert st.sync_card_i18n(check_only=False) is False
    assert out_dir.is_dir()
    assert st.sync_card_i18n(check_only=True) is True

    # Stale regular file is detected on check and unlinked on write.
    stale = out_dir / "obsolete_card.ts"
    stale.write_bytes(b"// stale\n")
    assert st.sync_card_i18n(check_only=True) is False
    assert stale.exists()
    assert st.sync_card_i18n(check_only=False) is False
    assert not stale.exists()
    assert st.sync_card_i18n(check_only=True) is True

    # CRLF drift on one generated file fails --check and is repaired atomically.
    locales_file = out_dir / "locales.ts"
    original = locales_file.read_bytes()
    locales_file.write_bytes(original.replace(b"\n", b"\r\n"))
    assert st.sync_card_i18n(check_only=True) is False
    assert st.sync_card_i18n(check_only=False) is False
    assert locales_file.read_bytes() == original
    assert st.sync_card_i18n(check_only=True) is True

    # Stray subdirectory inside output dir raises OSError BEFORE unlinking stale files.
    stale.write_bytes(b"// keep on error\n")
    sub = out_dir / "nested_dir"
    sub.mkdir()
    with pytest.raises(OSError, match="is not a regular file"):
        st.sync_card_i18n(check_only=False)
    assert stale.exists()
    sub.rmdir()

    # Dangling symlink inside output dir raises OSError BEFORE unlinking stale files.
    dangling = out_dir / "dangling.ts"
    dangling.symlink_to(tmp_path / "missing_target.ts")
    with pytest.raises(OSError, match="is a symlink"):
        st.sync_card_i18n(check_only=False)
    assert stale.exists()
    dangling.unlink()
    stale.unlink()

    # OSError during entry.lstat() inside output dir raises clean OSError.
    real_lstat = Path.lstat

    def fail_entry_lstat(self: Path) -> os.stat_result:
        if self == locales_file:
            raise PermissionError("stat denied")
        return real_lstat(self)

    monkeypatch.setattr(Path, "lstat", fail_entry_lstat)
    with pytest.raises(OSError, match="cannot inspect file"):
        st.sync_card_i18n(check_only=True)
    monkeypatch.setattr(Path, "lstat", real_lstat)

    # Output dir itself being a symlink, regular file, or blocked parent raises OSError.
    symlink_out = tmp_path / "linked_out"
    symlink_out.symlink_to(out_dir)
    monkeypatch.setattr(st, "CARD_I18N_OUTPUT_DIR", symlink_out)
    with pytest.raises(OSError, match="is a symlink; expected a directory"):
        st.sync_card_i18n(check_only=True)

    file_out = tmp_path / "file_out"
    file_out.write_bytes(b"not a directory\n")
    monkeypatch.setattr(st, "CARD_I18N_OUTPUT_DIR", file_out)
    with pytest.raises(OSError, match="is not a directory"):
        st.sync_card_i18n(check_only=True)

    monkeypatch.setattr(st, "CARD_I18N_OUTPUT_DIR", file_out / "child")
    with pytest.raises(OSError, match="cannot inspect output directory"):
        st.sync_card_i18n(check_only=True)


@pytest.mark.parametrize("bad_argv", [["--unknown"], ["--ch"], ["extra_positional"]])
def test_cli_rejects_unknown_abbreviated_or_positional_args(
    bad_argv: list[str],
    capsys: pytest.CaptureFixture[str],
) -> None:
    """CLI parser rejects unknown, abbreviated, and positional arguments with exit code 2."""
    with pytest.raises(SystemExit) as exc_info:
        st.main(bad_argv)
    assert exc_info.value.code == 2
    assert capsys.readouterr().err


def test_cli_help_and_repo_check_and_main_module_entrypoint(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """CLI ``--help``, ``--check``, tuple argv, ``argv=None``, and ``__main__`` succeed."""
    with pytest.raises(SystemExit) as help_exc:
        st.main(["--help"])
    assert help_exc.value.code == 0
    assert "--check" in capsys.readouterr().out

    # Real repository check with tuple Sequence[str] argv.
    assert st.main(("--check",)) == 0
    assert "i18n sync & parity check OK" in capsys.readouterr().out

    # argv=None reads sys.argv[1:].
    script_path = Path(st.__file__).resolve()
    monkeypatch.setattr(sys, "argv", [str(script_path), "--check"])
    assert st.main(None) == 0
    assert "i18n sync & parity check OK" in capsys.readouterr().out

    # In-process __main__ execution covers sys.path bootstrap and the module entrypoint guard.
    repo_root_str = str(st.REPO_ROOT)
    monkeypatch.setattr(sys, "path", [entry for entry in sys.path if entry != repo_root_str])
    with pytest.raises(SystemExit) as main_exc:
        runpy.run_path(str(script_path), run_name="__main__")
    assert main_exc.value.code == 0
    assert repo_root_str in sys.path
    assert "i18n sync & parity check OK" in capsys.readouterr().out


def test_main_write_mode_and_error_reporting_paths(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``main()`` syncs cleanly in write mode and catches sync/parity/locale errors cleanly."""
    paths = _setup_workspace(
        tmp_path,
        monkeypatch,
        write_en_translation=False,
        write_card_i18n=False,
    )

    # --check reports both out-of-sync artifacts and locale mismatch without writing files.
    assert st.main(["--check"]) == 1
    err = capsys.readouterr().err
    assert "translations/en.json is out of sync" in err
    assert "frontend/src/generated/i18n/ is out of sync" in err
    assert "Locale code mismatch across translations/" in err
    assert not paths["en_trans"].exists()
    assert not paths["out_dir"].exists()

    # Write mode generates both artifacts and passes all parity/Hassfest/terminology checks.
    assert st.main([]) == 0
    assert "i18n sync & parity check OK" in capsys.readouterr().out
    assert paths["en_trans"].is_file()
    assert (paths["out_dir"] / "locales.ts").is_file()

    # Subsequent --check succeeds with exit code 0.
    assert st.main(["--check"]) == 0
    assert "i18n sync & parity check OK" in capsys.readouterr().out

    # Sync exceptions (e.g. corrupt strings.json and broken locale/en.json) are caught cleanly.
    paths["strings"].write_bytes(b'{"a": "1", "a": "2"}\n')
    (paths["locale_dir"] / "en.json").write_bytes(b'{"broken": }\n')
    assert st.main(["--check"]) == 1
    err = capsys.readouterr().err
    assert "duplicate JSON key 'a'" in err
    assert "malformed JSON at line 1" in err
