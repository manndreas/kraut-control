"""Unit tests for ``tools/generate_brand_assets.py`` SVG generation, rasterization, and safe I/O."""

from __future__ import annotations

import ast
import hashlib
import io
import os
import re
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import cast

import pytest
from PIL import Image

from tools import generate_brand_assets as brand_gen
from tools.generate_brand_assets import (
    BANNER_H,
    BANNER_W,
    BRAND_SVG_DIR,
    DARK_PALETTE,
    LIGHT_PALETTE,
    BannerPalette,
    BrandAssetError,
    GeneratedAsset,
    MiniGlyphKind,
    assert_zero_padding,
    build_all_assets,
    build_banner_svg,
    build_bento_tiles,
    build_grow_quad_inner,
    build_icon_svg,
    build_mini_quad_glyph,
    check_all,
    generate_all,
    main,
    render_svg_to_image,
    validate_svg,
)

_URL_REF_RE = re.compile(r"url\(#([^)]+)\)")


def _make_png_bytes(
    width: int,
    height: int,
    *,
    color: tuple[int, int, int, int] | tuple[int, int, int] = (15, 26, 20, 255),
    mode: str = "RGBA",
) -> bytes:
    """Create valid deterministic Pillow PNG bytes in memory."""
    with Image.new(mode, (width, height), color) as im:
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        return buf.getvalue()


def _install_fake_rsvg(
    monkeypatch: pytest.MonkeyPatch,
    *,
    calls: list[list[str]] | None = None,
) -> None:
    """Stub ``rsvg-convert`` offline so tests never shell out to external binaries."""
    monkeypatch.setattr(shutil, "which", lambda _name: "/fake/bin/rsvg-convert")

    def fake_run(
        cmd: list[str],
        *,
        input: bytes,
        capture_output: bool,
        timeout: float,
        check: bool,
    ) -> subprocess.CompletedProcess[bytes]:
        assert capture_output is True
        assert check is False
        assert timeout > 0
        if calls is not None:
            calls.append(list(cmd))

        width = int(cmd[cmd.index("-w") + 1]) if "-w" in cmd else 64
        height = int(cmd[cmd.index("-h") + 1]) if "-h" in cmd else 64
        digest = hashlib.sha256(input).digest()
        color = (digest[0], digest[1], digest[2], 255)
        return subprocess.CompletedProcess(
            cmd,
            returncode=0,
            stdout=_make_png_bytes(width, height, color=color),
            stderr=b"",
        )

    monkeypatch.setattr(subprocess, "run", fake_run)


def _setup_isolated_workspace(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> dict[str, Path]:
    """Redirect brand asset paths to ``tmp_path`` so repository files are never modified."""
    docs_images = tmp_path / "docs" / "images"
    brand_svg = docs_images / "brand"
    ha_brand = tmp_path / "custom_components" / "kraut_control" / "brand"

    monkeypatch.setattr(brand_gen, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(brand_gen, "DOCS_IMAGES_DIR", docs_images)
    monkeypatch.setattr(brand_gen, "BRAND_SVG_DIR", brand_svg)
    monkeypatch.setattr(brand_gen, "HA_BRAND_DIR", ha_brand)
    return {
        "root": tmp_path,
        "docs_images": docs_images,
        "brand_svg": brand_svg,
        "ha_brand": ha_brand,
    }


def _assert_well_formed_svg_with_valid_refs(svg_text: str) -> ET.Element:
    """Parse SVG XML and verify unique element IDs and resolved ``url(#id)`` references."""
    assert "\r" not in svg_text
    assert not svg_text.startswith("\ufeff")
    assert svg_text.endswith("\n")
    root = ET.fromstring(svg_text)
    assert root.tag == "{http://www.w3.org/2000/svg}svg"

    ids: list[str] = [elem.attrib["id"] for elem in root.iter() if "id" in elem.attrib]
    assert len(ids) == len(set(ids)), f"Duplicate SVG IDs found: {ids}"
    defined_ids = set(ids)

    referenced_ids = set(_URL_REF_RE.findall(svg_text))
    assert referenced_ids, "Expected at least one url(#...) gradient reference"
    assert referenced_ids <= defined_ids, (
        f"Dangling url(#...) references: {sorted(referenced_ids - defined_ids)}"
    )
    return root


def test_public_exports_and_zero_any_in_generator_source() -> None:
    """Generator exports its documented API, uses zero ``Any``, and avoids overly open modes."""
    for name in brand_gen.__all__:
        assert hasattr(brand_gen, name), f"Missing exported symbol: {name}"

    source = Path(brand_gen.__file__).read_text(encoding="utf-8")
    tree = ast.parse(source, filename=brand_gen.__file__)
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "typing":
            assert "Any" not in {alias.name for alias in node.names}
        if isinstance(node, ast.Name):
            assert node.id != "Any"
        if isinstance(node, ast.Constant) and isinstance(node.value, int):
            assert node.value != 511  # Disallow world-writable directory/file mode bits.


def test_generated_svgs_are_well_formed_deterministic_lf_and_match_committed_files() -> None:
    """SVG builders are deterministic, XML-valid, LF-only, and byte-identical to committed SVGs."""
    icon_first = build_icon_svg(512)
    icon_second = build_icon_svg()
    assert icon_first == icon_second
    icon_root = _assert_well_formed_svg_with_valid_refs(icon_first)
    assert icon_root.attrib["width"] == "512"
    assert icon_root.attrib["height"] == "512"
    assert icon_first.encode("utf-8") == (BRAND_SVG_DIR / "logo-icon.svg").read_bytes()

    for stem, is_dark in (("logo-banner", False), ("logo-banner-dark", True)):
        banner_first = build_banner_svg(dark=is_dark)
        banner_second = build_banner_svg(dark=is_dark)
        assert banner_first == banner_second
        banner_root = _assert_well_formed_svg_with_valid_refs(banner_first)
        assert banner_root.attrib["width"] == str(BANNER_W)
        assert banner_root.attrib["height"] == str(BANNER_H)
        assert banner_first.encode("utf-8") == (BRAND_SVG_DIR / f"{stem}.svg").read_bytes()


def test_banner_palette_validates_hex_colors_and_rejects_injection() -> None:
    """``BannerPalette`` allows valid 3/6/8-digit hex tokens and rejects malformed inputs."""
    custom = BannerPalette(
        ink="#FFF",
        accent="#16803C",
        subtitle="#4F6559CC",
        kicker="#abc",
        tile_bg="#F7FAF8",
        tile_border="#D5E2DB",
        tile_title="#132019",
        tile_unit="#647A6E",
        grid_line="#E1ECE6",
    )
    assert custom.ink == "#FFF"
    assert LIGHT_PALETTE != DARK_PALETTE

    for bad_color in ("", "red", "#12", "#12345", "#1234567", "#GGGGGG", '#000"/><script>'):
        with pytest.raises(ValueError, match="ink must be a valid hex color token"):
            BannerPalette(
                ink=bad_color,
                accent="#16803C",
                subtitle="#4F6559",
                kicker="#5B7366",
                tile_bg="#F7FAF8",
                tile_border="#D5E2DB",
                tile_title="#132019",
                tile_unit="#647A6E",
                grid_line="#E1ECE6",
            )


def test_svg_builders_validate_prefixes_dimensions_coordinates_and_glyph_kinds() -> None:
    """SVG helpers reject malformed prefixes, dimensions, non-finite coordinates, and bad kinds."""
    assert 'id="custom_1-bg"' in build_grow_quad_inner("custom_1")
    for bad_prefix in ("", "1bad", "bad prefix", 'kc"><svg>', "kc#1", "-lead"):
        with pytest.raises(ValueError, match="prefix must match"):
            build_grow_quad_inner(bad_prefix)
        with pytest.raises(ValueError, match="pid must match"):
            build_bento_tiles(bad_prefix, LIGHT_PALETTE)

    assert 'width="1" height="1"' in build_icon_svg(1)
    assert 'width="16384" height="16384"' in build_icon_svg(16384)
    for bad_size in (0, -16, 16385, True, False, cast(int, 12.5)):
        with pytest.raises(ValueError, match="size must be an integer between 1 and 16384"):
            build_icon_svg(bad_size)

    leaf_tl = build_mini_quad_glyph("leaf_tl", -0.0, -0.0)
    assert "-0.0" not in leaf_tl
    assert 'fill="#22C55E"' in leaf_tl
    assert 'fill="#F59E0B"' in build_mini_quad_glyph("sun", 14, 15)
    assert 'fill="#38BDF8"' in build_mini_quad_glyph("drop", 14, 15)
    assert 'fill="#34D399"' in build_mini_quad_glyph("leaf_br", 14, 15)

    for bad_coord in (float("nan"), float("inf"), float("-inf"), True, False, cast(float, "1")):
        with pytest.raises(ValueError, match="x must be a finite number"):
            build_mini_quad_glyph("sun", bad_coord, 10.0)
        with pytest.raises(ValueError, match="y must be a finite number"):
            build_mini_quad_glyph("sun", 10.0, bad_coord)

    with pytest.raises(ValueError, match="Unsupported mini glyph kind: 'unknown'"):
        build_mini_quad_glyph(cast(MiniGlyphKind, "unknown"), 0, 0)


def test_xml_escaping_and_tile_renderer_handle_special_characters() -> None:
    """XML helpers and Bento tile rendering escape special XML characters cleanly."""
    assert (
        brand_gen._escape_xml_attr("Avenir, 'Segoe UI' & \"Mono\" <1>")
        == "Avenir, 'Segoe UI' &amp; &quot;Mono&quot; &lt;1&gt;"
    )
    assert brand_gen._escape_xml_text("Temp & RH <60%>") == "Temp &amp; RH &lt;60%&gt;"

    tile = brand_gen._render_bento_tile(
        x=0,
        y=0,
        glyph="leaf_tl",
        title='Temp & RH <60%> "ok"',
        unit="kPa & %",
        palette=LIGHT_PALETTE,
        chart_lines=('<line x1="0" y1="0" x2="10" y2="10" stroke="#22C55E"/>',),
    )
    wrapped = f'<svg xmlns="http://www.w3.org/2000/svg">{tile}</svg>'
    parsed = ET.fromstring(wrapped)
    texts = [el.text for el in parsed.iter("{http://www.w3.org/2000/svg}text")]
    assert texts == ['Temp & RH <60%> "ok"', "kPa & %"]


def test_encode_utf8_lf_enforces_lf_only_line_endings() -> None:
    """UTF-8 LF encoder accepts pure LF text and rejects CR or CRLF sequences."""
    assert brand_gen._encode_utf8_lf("<svg/>\n", label="icon.svg") == b"<svg/>\n"
    for bad_text in ("<svg/>\r\n", "<svg/>\r"):
        with pytest.raises(BrandAssetError, match="icon.svg must use LF-only line endings"):
            brand_gen._encode_utf8_lf(bad_text, label="icon.svg")


def test_render_svg_to_image_succeeds_across_dimension_combinations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Rasterizer passes expected flags, converts RGB to RGBA, and validates returned size."""
    recorded: list[list[str]] = []
    monkeypatch.setattr(shutil, "which", lambda _name: "/opt/bin/rsvg-convert")

    def fake_run(
        cmd: list[str],
        *,
        input: bytes,
        capture_output: bool,
        timeout: float,
        check: bool,
    ) -> subprocess.CompletedProcess[bytes]:
        recorded.append(list(cmd))
        w = int(cmd[cmd.index("-w") + 1]) if "-w" in cmd else 40
        h = int(cmd[cmd.index("-h") + 1]) if "-h" in cmd else 20
        # Return RGB (not RGBA) to prove conversion to RGBA always occurs.
        return subprocess.CompletedProcess(
            cmd,
            returncode=0,
            stdout=_make_png_bytes(w, h, color=(10, 20, 30), mode="RGB"),
            stderr=b"",
        )

    monkeypatch.setattr(subprocess, "run", fake_run)
    svg = "<svg xmlns='http://www.w3.org/2000/svg'/>"

    with render_svg_to_image(svg, width=128, height=64) as im_both:
        assert im_both.mode == "RGBA"
        assert im_both.size == (128, 64)
    with render_svg_to_image(svg, width=96) as im_w:
        assert im_w.size == (96, 20)
    with render_svg_to_image(svg, height=48) as im_h:
        assert im_h.size == (40, 48)
    with render_svg_to_image(svg) as im_none:
        assert im_none.size == (40, 20)

    assert recorded == [
        ["/opt/bin/rsvg-convert", "-f", "png", "-w", "128", "-h", "64"],
        ["/opt/bin/rsvg-convert", "-f", "png", "-w", "96"],
        ["/opt/bin/rsvg-convert", "-f", "png", "-h", "48"],
        ["/opt/bin/rsvg-convert", "-f", "png"],
    ]


def test_render_svg_to_image_handles_validation_and_subprocess_or_decode_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Rasterizer raises actionable errors for bad input, missing tool, crashes, and corrupt PNG."""
    svg = "<svg xmlns='http://www.w3.org/2000/svg'/>"

    with pytest.raises(ValueError, match="svg input must not be empty"):
        render_svg_to_image("   \n\t  ")
    with pytest.raises(ValueError, match="width must be an integer between 1 and 16384"):
        render_svg_to_image(svg, width=0)
    with pytest.raises(ValueError, match="height must be an integer between 1 and 16384"):
        render_svg_to_image(svg, height=True)

    # Missing rsvg-convert on PATH.
    monkeypatch.setattr(shutil, "which", lambda _name: None)
    with pytest.raises(BrandAssetError, match="rsvg-convert.*not found on PATH"):
        render_svg_to_image(svg, width=16, height=16)

    monkeypatch.setattr(shutil, "which", lambda _name: "/fake/rsvg-convert")

    # Subprocess timeout.
    def raise_timeout(*_args: object, **_kwargs: object) -> object:
        raise subprocess.TimeoutExpired(cmd=["rsvg-convert"], timeout=30.0)

    monkeypatch.setattr(subprocess, "run", raise_timeout)
    with pytest.raises(BrandAssetError, match="timed out after 30s"):
        render_svg_to_image(svg, width=16, height=16)

    # OS execution failure.
    def raise_oserror(*_args: object, **_kwargs: object) -> object:
        raise PermissionError("not executable")

    monkeypatch.setattr(subprocess, "run", raise_oserror)
    with pytest.raises(BrandAssetError, match="Failed to execute rsvg-convert: not executable"):
        render_svg_to_image(svg, width=16, height=16)

    # Non-zero exit with stderr diagnostic.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            ["rsvg-convert"], returncode=1, stdout=b"", stderr=b"XML parse error\n"
        ),
    )
    with pytest.raises(BrandAssetError, match="exited with status 1: XML parse error"):
        render_svg_to_image(svg)

    # Non-zero exit with empty stderr.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            ["rsvg-convert"], returncode=2, stdout=b"", stderr=b"   "
        ),
    )
    with pytest.raises(BrandAssetError, match=r"^rsvg-convert exited with status 2$"):
        render_svg_to_image(svg)

    # Empty stdout on exit 0.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            ["rsvg-convert"], returncode=0, stdout=b"", stderr=b""
        ),
    )
    with pytest.raises(BrandAssetError, match="produced empty PNG output"):
        render_svg_to_image(svg)

    # Corrupt PNG bytes.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            ["rsvg-convert"], returncode=0, stdout=b"not-valid-png", stderr=b""
        ),
    )
    with pytest.raises(BrandAssetError, match="Failed to decode PNG from rsvg-convert"):
        render_svg_to_image(svg)

    # Decompression bomb raised by Pillow.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            ["rsvg-convert"], returncode=0, stdout=_make_png_bytes(8, 8), stderr=b""
        ),
    )

    def raise_bomb(*_args: object, **_kwargs: object) -> object:
        raise Image.DecompressionBombError("image exceeds pixel limit")

    monkeypatch.setattr(Image, "open", raise_bomb)
    with pytest.raises(BrandAssetError, match="Failed to decode PNG from rsvg-convert"):
        render_svg_to_image(svg)

    # Returned dimensions differ from requested size.
    monkeypatch.undo()
    monkeypatch.setattr(shutil, "which", lambda _name: "/fake/rsvg-convert")
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: subprocess.CompletedProcess(
            ["rsvg-convert"], returncode=0, stdout=_make_png_bytes(10, 12), stderr=b""
        ),
    )
    with pytest.raises(BrandAssetError, match="returned 10x12, expected 20x12"):
        render_svg_to_image(svg, width=20, height=12)


def test_assert_zero_padding_validates_rgba_mode_and_alpha_bounds() -> None:
    """Zero-padding guard requires RGBA mode and opaque pixels touching all four edges."""
    with Image.new("RGBA", (16, 16), (0, 255, 0, 255)) as full:
        assert_zero_padding(full, "full.png")

    with Image.new("RGB", (16, 16), (0, 255, 0)) as rgb:
        with pytest.raises(BrandAssetError, match="rgb.png must be RGBA, got 'RGB'"):
            assert_zero_padding(rgb, "rgb.png")

    with Image.new("RGBA", (16, 16), (255, 0, 0, 0)) as transparent_with_rgb:
        with pytest.raises(BrandAssetError, match="empty.png has unexpected transparent margin"):
            assert_zero_padding(transparent_with_rgb, "empty.png")

    with Image.new("RGBA", (16, 16), (0, 0, 0, 0)) as padded:
        padded.paste((255, 255, 255, 255), (1, 1, 15, 15))
        with pytest.raises(
            BrandAssetError,
            match=r"padded\.png has unexpected transparent margin: bbox=\(1, 1, 15, 15\)",
        ):
            assert_zero_padding(padded, "padded.png")


def test_generate_all_and_check_all_roundtrip_permissions_and_determinism(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Write and ``--check`` roundtrip produces deterministic, ``0o600``-mode assets cleanly."""
    ws = _setup_isolated_workspace(tmp_path, monkeypatch)
    _install_fake_rsvg(monkeypatch)
    monkeypatch.setattr(sys, "platform", "darwin")

    # Repeated in-memory builds are byte-for-byte identical.
    first_assets = build_all_assets(scale=1.0)
    second_assets = build_all_assets(scale=1.0)
    assert first_assets == second_assets
    assert len(first_assets) == 9
    assert all(isinstance(asset, GeneratedAsset) for asset in first_assets)

    # Tuple argv verifies Sequence[str] typing on main().
    assert main(()) == 0
    captured = capsys.readouterr()
    assert captured.err == ""
    assert "Wrote docs/images/brand/logo-icon.svg" in captured.out
    assert "Wrote custom_components/kraut_control/brand/icon.png (256x256, RGBA)" in captured.out
    assert "Wrote docs/images/logo-banner.png (2096x384, RGBA)" in captured.out
    assert "Wrote docs/images/logo-banner-dark.png (2096x384, RGBA)" in captured.out

    expected_paths = (
        ws["brand_svg"] / "logo-icon.svg",
        ws["brand_svg"] / "logo-banner.svg",
        ws["brand_svg"] / "logo-banner-dark.svg",
        ws["ha_brand"] / "icon.png",
        ws["ha_brand"] / "icon@2x.png",
        ws["ha_brand"] / "logo.png",
        ws["ha_brand"] / "logo@2x.png",
        ws["docs_images"] / "logo-banner.png",
        ws["docs_images"] / "logo-banner-dark.png",
    )
    for path in expected_paths:
        st = path.lstat()
        assert stat.S_ISREG(st.st_mode)
        assert stat.S_IMODE(st.st_mode) == 0o600
        assert list(path.parent.glob("*.tmp")) == []

    # Shared icon/logo rasters match byte-for-byte.
    assert (ws["ha_brand"] / "icon.png").read_bytes() == (ws["ha_brand"] / "logo.png").read_bytes()
    assert (ws["ha_brand"] / "icon@2x.png").read_bytes() == (
        ws["ha_brand"] / "logo@2x.png"
    ).read_bytes()

    # --check succeeds without modifying files.
    assert main(("--check",)) == 0
    assert "OK: all brand assets are in sync." in capsys.readouterr().out

    # --scale 2 produces 4K Retina banner dimensions and passes --check --scale 2.
    assert main(["--scale", "2"]) == 0
    with Image.open(ws["docs_images"] / "logo-banner.png") as scaled_banner:
        assert scaled_banner.size == (BANNER_W * 4, BANNER_H * 4)
    assert main(["--check", "--scale", "2"]) == 0


def test_non_macos_platform_emits_font_warning_to_stderr(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Non-macOS platforms warn on stderr about font metric fallbacks in write and check modes."""
    _setup_isolated_workspace(tmp_path, monkeypatch)
    _install_fake_rsvg(monkeypatch)
    monkeypatch.setattr(sys, "platform", "linux")

    generate_all()
    assert "WARNING: generate_brand_assets.py targets macOS" in capsys.readouterr().err

    assert check_all() == []
    assert "WARNING: generate_brand_assets.py targets macOS" in capsys.readouterr().err


def test_check_all_reports_missing_drift_crlf_bom_symlinks_dirs_and_read_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``--check`` detects missing files, byte/CRLF/BOM drift, symlinks, dirs, and read errors."""
    ws = _setup_isolated_workspace(tmp_path, monkeypatch)
    _install_fake_rsvg(monkeypatch)
    monkeypatch.setattr(sys, "platform", "darwin")

    # 1. All 9 files missing.
    assert main(["--check"]) == 1
    err = capsys.readouterr().err
    assert "docs/images/brand/logo-icon.svg is missing" in err
    assert "docs/images/logo-banner-dark.png is missing" in err

    # Populate valid workspace.
    assert main([]) == 0
    capsys.readouterr()

    # 2. CRLF drift in SVG + UTF-8 BOM drift in SVG + byte drift in PNG.
    icon_svg_path = ws["brand_svg"] / "logo-icon.svg"
    icon_svg_bytes = icon_svg_path.read_bytes()
    icon_svg_path.write_bytes(icon_svg_bytes.replace(b"\n", b"\r\n"))

    banner_svg_path = ws["brand_svg"] / "logo-banner.svg"
    banner_svg_path.write_bytes(b"\xef\xbb\xbf" + banner_svg_path.read_bytes())

    banner_png_path = ws["docs_images"] / "logo-banner.png"
    banner_png_path.write_bytes(b"stale-png")

    # 3. Valid symlink & dangling symlink & directory at target paths.
    real_target = tmp_path / "external_icon.png"
    real_target.write_bytes((ws["ha_brand"] / "icon.png").read_bytes())
    (ws["ha_brand"] / "icon.png").unlink()
    (ws["ha_brand"] / "icon.png").symlink_to(real_target)

    (ws["ha_brand"] / "logo.png").unlink()
    (ws["ha_brand"] / "logo.png").symlink_to(tmp_path / "dangling_target.png")

    (ws["ha_brand"] / "logo@2x.png").unlink()
    (ws["ha_brand"] / "logo@2x.png").mkdir()

    # 4. Symlinked parent directory (tested separately after verifying file-level checks).
    assert main(["--check"]) == 1
    err = capsys.readouterr().err
    assert "docs/images/brand/logo-icon.svg is out of sync" in err
    assert "docs/images/brand/logo-banner.svg is out of sync" in err
    assert "docs/images/logo-banner.png is out of sync" in err
    assert "custom_components/kraut_control/brand/icon.png is a symlink" in err
    assert "custom_components/kraut_control/brand/logo.png is a symlink" in err
    assert "custom_components/kraut_control/brand/logo@2x.png is not a regular file" in err

    # 5. Unreadable regular file triggers OSError handling in _check_asset.
    icon_svg_path.write_bytes(icon_svg_bytes)
    real_open = os.open

    def fail_open(path: os.PathLike[str] | str, flags: int, *args: int) -> int:
        if Path(path) == icon_svg_path:
            raise PermissionError("read blocked")
        return real_open(path, flags, *args)

    monkeypatch.setattr(os, "open", fail_open)
    errors = check_all()
    assert any("Failed to read docs/images/brand/logo-icon.svg: read blocked" in e for e in errors)


def test_generate_all_prevalidates_targets_and_refuses_symlinks_without_partial_writes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """An unsafe target on the final asset aborts before any directory or file is mutated."""
    ws = _setup_isolated_workspace(tmp_path, monkeypatch)
    _install_fake_rsvg(monkeypatch)
    monkeypatch.setattr(sys, "platform", "darwin")

    ws["docs_images"].mkdir(parents=True)
    outside = tmp_path / "protected.png"
    outside.write_bytes(b"original-secret")
    dark_banner_link = ws["docs_images"] / "logo-banner-dark.png"
    dark_banner_link.symlink_to(outside)

    assert main([]) == 1
    assert "docs/images/logo-banner-dark.png is a symlink" in capsys.readouterr().err
    assert dark_banner_link.is_symlink()
    assert outside.read_bytes() == b"original-secret"
    # Earlier target directories were never even created because pre-validation failed first.
    assert not ws["brand_svg"].exists()
    assert not ws["ha_brand"].exists()


def test_directory_chain_and_target_file_safety_checks(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Directory and file inspection reject symlinked dirs, file blockers, and lstat OSErrors."""
    repo = tmp_path / "repo"
    repo.mkdir()

    # 1. Symlinked directory segment inside repo_root.
    real_dir = tmp_path / "real_images"
    real_dir.mkdir()
    (repo / "docs").mkdir()
    (repo / "docs" / "images").symlink_to(real_dir)
    with pytest.raises(BrandAssetError, match="docs/images is a symlink; expected a directory"):
        brand_gen._check_directory_chain(repo / "docs" / "images" / "brand", repo_root=repo)

    # 2. Regular file where directory segment is expected.
    (repo / "docs" / "images").unlink()
    (repo / "docs" / "images").write_bytes(b"not a dir")
    with pytest.raises(BrandAssetError, match="docs/images is not a directory"):
        brand_gen._check_directory_chain(repo / "docs" / "images" / "brand", repo_root=repo)

    # 3. OSError (NotADirectoryError) when lstat inspects path beneath a regular file.
    blocker = tmp_path / "blocker"
    blocker.write_bytes(b"file")
    with pytest.raises(BrandAssetError, match="Cannot inspect directory"):
        brand_gen._check_directory_chain(blocker / "nested", repo_root=repo)
    with pytest.raises(BrandAssetError, match="Cannot inspect"):
        brand_gen._inspect_target_file(blocker / "out.png", repo_root=repo)

    # 4. directory == repo_root and external directory outside repo_root.
    brand_gen._check_directory_chain(repo, repo_root=repo)
    external = tmp_path / "external_out" / "asset.svg"
    assert brand_gen._display_path(external, repo) == external.as_posix()
    brand_gen._write_bytes_atomically(external, b"<svg/>\n", repo_root=repo)
    assert external.read_bytes() == b"<svg/>\n"
    assert stat.S_IMODE(external.lstat().st_mode) == 0o600

    # 5. Directory creation OSError is wrapped as BrandAssetError.
    def fail_mkdir(self: Path, *_args: object, **_kwargs: object) -> None:
        raise PermissionError("mkdir denied")

    monkeypatch.setattr(Path, "mkdir", fail_mkdir)
    with pytest.raises(BrandAssetError, match="Failed to create directory"):
        brand_gen._ensure_safe_directory(repo / "fresh_dir", repo_root=repo)


def test_atomic_write_cleans_temp_files_on_oserror_and_non_oserror(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Atomic writes clean up staged temp files on replace/chmod errors and wrap OSErrors."""
    target = tmp_path / "asset.png"
    target.write_bytes(b"original")

    # 1. os.replace fails after temp file creation -> temp file removed, original preserved.
    def fail_replace(_src: object, _dst: object) -> None:
        raise OSError("rename failed")

    monkeypatch.setattr(os, "replace", fail_replace)
    with pytest.raises(BrandAssetError, match="Failed to write asset.png: rename failed"):
        brand_gen._write_bytes_atomically(target, b"updated", repo_root=tmp_path)
    assert target.read_bytes() == b"original"
    assert list(tmp_path.glob("*.tmp")) == []

    # 2. Non-OSError mid-write -> temp file removed and original exception propagates.
    monkeypatch.undo()

    def fail_fsync(_fd: int) -> None:
        raise RuntimeError("unexpected interrupt")

    monkeypatch.setattr(os, "fsync", fail_fsync)
    with pytest.raises(RuntimeError, match="unexpected interrupt"):
        brand_gen._write_bytes_atomically(target, b"updated", repo_root=tmp_path)
    assert target.read_bytes() == b"original"
    assert list(tmp_path.glob("*.tmp")) == []

    # 3. mkstemp fails before temp file creation -> BrandAssetError cleanly raised.
    monkeypatch.undo()

    def fail_mkstemp(*_args: object, **_kwargs: object) -> object:
        raise PermissionError("read-only dir")

    monkeypatch.setattr(tempfile, "mkstemp", fail_mkstemp)
    with pytest.raises(BrandAssetError, match="Failed to write asset.png: read-only dir"):
        brand_gen._write_bytes_atomically(target, b"updated", repo_root=tmp_path)
    assert target.read_bytes() == b"original"


def test_svg_only_mode_skips_rsvg_and_font_warnings_and_validate_svg_guards(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``--svg-only`` writes and checks only the 3 SVG sources without ``rsvg-convert``."""
    ws = _setup_isolated_workspace(tmp_path, monkeypatch)
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setattr(
        shutil,
        "which",
        lambda _name: pytest.fail("rsvg-convert must not be invoked in --svg-only mode"),
    )

    svg_assets = build_all_assets(svg_only=True)
    assert len(svg_assets) == 3
    assert {asset.path.name for asset in svg_assets} == {
        "logo-icon.svg",
        "logo-banner.svg",
        "logo-banner-dark.svg",
    }

    assert main(["--svg-only"]) == 0
    captured = capsys.readouterr()
    assert captured.err == ""
    assert "Wrote docs/images/brand/logo-icon.svg" in captured.out
    assert not ws["ha_brand"].exists()
    assert not (ws["docs_images"] / "logo-banner.png").exists()

    assert main(["--check", "--svg-only"]) == 0
    check_cap = capsys.readouterr()
    assert check_cap.err == ""
    assert "OK: all SVG assets are in sync." in check_cap.out

    # Drift in one SVG fails --check --svg-only cleanly.
    (ws["brand_svg"] / "logo-icon.svg").write_bytes(b"<svg/>\n")
    assert main(["--check", "--svg-only"]) == 1
    assert "docs/images/brand/logo-icon.svg is out of sync" in capsys.readouterr().err

    # validate_svg rejects malformed XML, non-svg root, duplicate IDs, and dangling refs.
    with pytest.raises(BrandAssetError, match="not valid SVG XML"):
        validate_svg("<svg><unclosed></svg>", "broken.svg")
    with pytest.raises(BrandAssetError, match="unexpected root element"):
        validate_svg("<html/>", "wrong.svg")
    with pytest.raises(BrandAssetError, match="duplicate SVG id 'dup'"):
        validate_svg(
            '<svg xmlns="http://www.w3.org/2000/svg"><g id="dup"/><g id="dup"/></svg>',
            "dup.svg",
        )
    with pytest.raises(BrandAssetError, match="undefined SVG id\\(s\\): missing"):
        validate_svg(
            '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#missing)"/></svg>',
            "dangling.svg",
        )


@pytest.mark.parametrize(
    "bad_argv",
    [
        ["--sc", "2"],
        ["--ch"],
        ["--unknown"],
        ["positional"],
        ["--scale", "abc"],
        ["--scale", "0"],
        ["--scale", "-1"],
        ["--scale", "0.24"],
        ["--scale", "4.01"],
        ["--scale", "nan"],
        ["--scale", "inf"],
    ],
)
def test_cli_rejects_abbreviated_unknown_positional_and_invalid_scale_args(
    bad_argv: list[str],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """CLI exits with status 2 for invalid flags or out-of-range scales before rasterizing."""
    monkeypatch.setattr(
        shutil,
        "which",
        lambda _name: pytest.fail("rsvg-convert should not be invoked on invalid CLI args"),
    )
    with pytest.raises(SystemExit) as exc_info:
        main(bad_argv)
    assert exc_info.value.code == 2
    assert capsys.readouterr().err


@pytest.mark.parametrize(
    "bad_scale",
    [True, False, 0, -1.0, 0.24, 4.01, float("nan"), float("inf"), float("-inf"), cast(float, "1")],
)
def test_build_all_assets_rejects_invalid_python_scales(bad_scale: float) -> None:
    """Direct Python calls reject bool, non-finite, non-numeric, and out-of-range scales."""
    with pytest.raises(ValueError, match="scale must be a finite number between 0.25 and 4.0"):
        build_all_assets(scale=bad_scale)


def test_cli_help_sys_argv_default_and_script_entrypoint(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``--help``, ``argv=None``, and ``__main__`` script execution work cleanly offline."""
    ws = _setup_isolated_workspace(tmp_path, monkeypatch)
    _install_fake_rsvg(monkeypatch)
    monkeypatch.setattr(sys, "platform", "darwin")

    # --help exits 0 and documents both --scale and --check.
    with pytest.raises(SystemExit) as help_exc:
        main(["--help"])
    assert help_exc.value.code == 0
    help_out = capsys.readouterr().out
    assert "--scale" in help_out
    assert "--check" in help_out

    # Passing argv=None reads flags from sys.argv[1:].
    monkeypatch.setattr(sys, "argv", ["generate_brand_assets.py"])
    assert main(None) == 0
    assert (ws["brand_svg"] / "logo-icon.svg").is_file()

    # Running module as __main__ via runpy covers sys.path bootstrap cleanly without touching repo assets.
    repo_root_str = str(Path(brand_gen.__file__).resolve().parents[1])
    monkeypatch.setattr(sys, "path", [entry for entry in sys.path if entry != repo_root_str])
    monkeypatch.setattr(sys, "argv", ["generate_brand_assets.py", "--help"])
    with pytest.raises(SystemExit) as entry_exc:
        runpy.run_path(str(Path(brand_gen.__file__)), run_name="__main__")
    assert entry_exc.value.code == 0
    assert repo_root_str in sys.path


def test_main_handles_brand_asset_error_from_rasterizer(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """``main`` catches ``BrandAssetError`` from missing ``rsvg-convert`` and returns exit 1."""
    _setup_isolated_workspace(tmp_path, monkeypatch)
    monkeypatch.setattr(shutil, "which", lambda _name: None)
    monkeypatch.setattr(sys, "platform", "darwin")

    assert main(["--check"]) == 1
    assert "ERROR: Required tool 'rsvg-convert'" in capsys.readouterr().err
