"""Generate KrautControl brand SVGs and PNGs from parametric vector source.

Writes editable SVG sources to ``docs/images/brand/``, Retina README/doc banners
to ``docs/images/logo-banner*.png``, and Home Assistant local brand icons to
``custom_components/kraut_control/brand/``.

Requires ``rsvg-convert`` (librsvg) on ``PATH`` and Pillow.

Font note:
    Banner wordmark and tagline bounding-box measurements rely on macOS
    ``Avenir Next`` font metrics. Running on non-macOS systems falls back to
    system sans-serif fonts, which may alter kerning and banner crop widths.

Usage:
    .venv/bin/python tools/generate_brand_assets.py
    .venv/bin/python tools/generate_brand_assets.py --scale 2  # 2x larger PNG export
"""

from __future__ import annotations

import argparse
import functools
import io
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
DOCS_IMAGES_DIR = REPO_ROOT / "docs" / "images"
BRAND_SVG_DIR = DOCS_IMAGES_DIR / "brand"
HA_BRAND_DIR = REPO_ROOT / "custom_components" / "kraut_control" / "brand"

# Rounded hexagonal shield silhouette & inner architectural frame (256x256 space).
HEX_SHIELD_PATH = (
    "M 128 8 "
    "C 134 8, 140 9.5, 145 12 "
    "L 225 45 "
    "C 233.5 48.5, 238.5 56, 238.5 65.5 "
    "L 238.5 126 "
    "C 238.5 181, 202 223, 138.5 247.5 "
    "C 131.5 250.2, 124.5 250.2, 117.5 247.5 "
    "C 54 223, 17.5 181, 17.5 126 "
    "L 17.5 65.5 "
    "C 17.5 56, 22.5 48.5, 31 45 "
    "L 111 12 "
    "C 116 9.5, 122 8, 128 8 Z"
)

HEX_INNER_PATH = (
    "M 128 17.5 "
    "C 133 17.5, 137.5 18.8, 142 20.8 "
    "L 216 51.2 "
    "C 223.5 54.2, 227.5 60.5, 227.5 68.5 "
    "L 227.5 125.5 "
    "C 227.5 175, 194.5 214, 136 237 "
    "C 131 239, 125 239, 120 237 "
    "C 61.5 214, 28.5 175, 28.5 125.5 "
    "L 28.5 68.5 "
    "C 28.5 60.5, 32.5 54.2, 40 51.2 "
    "L 114 20.8 "
    "C 118.5 18.8, 123 17.5, 128 17.5 Z"
)

# Organic asymmetric Y-branching seedling (Keimling) with continuous underside veins.
KEIMLING_PATH = (
    "M 127.8 209.0 "
    "C 124.3 209.0, 123.3 205.8, 123.0 200.0 "
    "C 122.7 196.2, 121.6 188.0, 117.2 175.0 "
    "C 111.0 158.0, 96.5 145.5, 76.5 134.5 "
    "C 94.5 148.5, 106.0 164.5, 111.8 181.2 "
    "C 78.5 179.8, 55.2 158.5, 51.6 122.5 "
    "C 51.0 114.8, 53.8 111.0, 61.5 111.2 "
    "C 99.0 112.2, 122.5 131.5, 127.4 163.5 "
    "C 133.0 134.5, 158.0 118.8, 194.0 118.3 "
    "C 201.2 118.2, 203.6 121.6, 203.0 129.2 "
    "C 199.0 163.2, 175.5 185.5, 143.2 187.8 "
    "C 148.5 170.5, 159.5 154.8, 177.0 141.5 "
    "C 157.0 152.5, 141.5 167.5, 136.2 183.5 "
    "C 133.5 192.0, 132.7 196.2, 132.5 200.0 "
    "C 132.2 205.8, 131.3 209.0, 127.8 209.0 Z"
)


@dataclass(frozen=True)
class ThemePalette:
    """Color tokens for Light or Dark banner rendering."""

    kraut: str
    control: str
    leaf_stops: tuple[str, str, str]
    tagline: str
    dot: str


LIGHT_PALETTE = ThemePalette(
    kraut="#1a2e20",
    control="#257a40",
    leaf_stops=("#1c7d3c", "#31ad58", "#58d47c"),
    tagline="#566e5e",
    dot="#257a40",
)

DARK_PALETTE = ThemePalette(
    kraut="#e8f2eb",
    control="#5ac46b",
    leaf_stops=("#25994b", "#43c76b", "#72e695"),
    tagline="#8ba695",
    dot="#5ac46b",
)


def render_svg_to_image(
    svg: str,
    width: int | None = None,
    height: int | None = None,
) -> Image.Image:
    """Rasterize an SVG string to an RGBA Pillow image via ``rsvg-convert``."""
    cmd = ["rsvg-convert", "-f", "png"]
    if width is not None:
        cmd.extend(["-w", str(width)])
    if height is not None:
        cmd.extend(["-h", str(height)])
    proc = subprocess.run(cmd, input=svg.encode("utf-8"), capture_output=True, check=True)
    return Image.open(io.BytesIO(proc.stdout)).convert("RGBA")


@functools.lru_cache(maxsize=256)
def measure_text_bbox(
    text: str,
    family: str,
    weight: str,
    size: float,
    letter_spacing: float = 0.0,
) -> tuple[int, int, int, int]:
    """Measure exact rendered pixel bounding box of a text span at anchor (80, 300)."""
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="2800" height="440" '
        'viewBox="0 0 2800 440">'
        f'<text x="80" y="300" font-family="{family}" font-weight="{weight}" '
        f'font-size="{size}" letter-spacing="{letter_spacing}" fill="#000000">{text}</text>'
        "</svg>"
    )
    bbox = render_svg_to_image(svg).getbbox()
    if bbox is None:
        msg = f"Empty glyph bounding box for {text!r}"
        raise RuntimeError(msg)
    return bbox


def measure_markup_bbox(
    inner_svg: str,
    width: int = 2400,
    height: int = 320,
) -> tuple[int, int, int, int]:
    """Measure exact rendered pixel bounding box of arbitrary SVG markup."""
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}">{inner_svg}</svg>'
    )
    bbox = render_svg_to_image(svg).getbbox()
    if bbox is None:
        msg = "Empty SVG markup bounding box"
        raise RuntimeError(msg)
    return bbox


def build_shield_inner(prefix: str = "kc") -> str:
    """Build the V4 Dark-Slate Shield with U3-D Organic-Tech Taproot (256x256 space).

    Interior is scaled to 0.87x and optically centered (y=133) so the broad upper
    Keimling leaves and lower curved PCB taproot have balanced margin inside the frame.
    """
    white = "#f0faf3"
    emerald = "#66e38c"
    dark_bg = "#0f2417"

    return f"""  <defs>
    <linearGradient id="{prefix}-sbg" x1="20%" y1="0%" x2="80%" y2="100%">
      <stop offset="0%" stop-color="#1b3d27"/>
      <stop offset="55%" stop-color="#122b1b"/>
      <stop offset="100%" stop-color="#0b1c11"/>
    </linearGradient>
    <linearGradient id="{prefix}-leaf" x1="15%" y1="100%" x2="85%" y2="0%">
      <stop offset="0%" stop-color="#25994b"/>
      <stop offset="52%" stop-color="#43c76b"/>
      <stop offset="100%" stop-color="#72e695"/>
    </linearGradient>
    <linearGradient id="{prefix}-srim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#5ee084"/>
      <stop offset="100%" stop-color="#28944c"/>
    </linearGradient>
  </defs>
  <g transform="translate(128, 128) scale(0.95) translate(-128, -128)">
    <path d="{HEX_SHIELD_PATH}" fill="url(#{prefix}-sbg)" stroke="url(#{prefix}-srim)" stroke-width="3.8" stroke-linejoin="round"/>
    <path d="{HEX_INNER_PATH}" fill="none" stroke="#5ee084" stroke-opacity="0.16" stroke-width="1.6"/>
    <g transform="translate(128, 133) scale(0.87) translate(-128, -134)">
      <g transform="translate(128, 93) scale(1.07) translate(-128, -148)">
        <path d="{KEIMLING_PATH}" fill="url(#{prefix}-leaf)"/>
      </g>
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 128.0 166.0 C 128.0 183.0, 114.0 189.0, 102.0 197.5" stroke="{white}" stroke-width="6.4"/>
        <path d="M 128.0 166.0 C 128.0 183.0, 142.0 189.0, 154.0 197.5" stroke="{white}" stroke-width="6.4"/>
        <line x1="128.0" y1="166.0" x2="128.0" y2="212.0" stroke="{white}" stroke-width="6.4"/>
        <circle cx="96.5" cy="201.5" r="6.8" fill="{dark_bg}" stroke="{white}" stroke-width="5.0"/>
        <circle cx="159.5" cy="201.5" r="6.8" fill="{dark_bg}" stroke="{white}" stroke-width="5.0"/>
        <circle cx="128.0" cy="218.5" r="7.4" fill="{dark_bg}" stroke="{emerald}" stroke-width="5.4"/>
      </g>
    </g>
  </g>"""


def build_icon_svg(size: int = 512) -> str:
    """Build standalone editable SVG for the KrautControl shield icon."""
    inner = build_shield_inner("kc-icon")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" '
        'viewBox="0 0 256 256" role="img" aria-label="KrautControl icon">\n'
        f"{inner}\n"
        "</svg>\n"
    )


def build_leaf_k(
    x: float,
    baseline_y: float,
    font_size: float,
    stem_fill: str,
    leaf_fill: str,
    mask_id: str,
) -> tuple[str, float]:
    """Build the custom Leaf-K whose leaf mirrors the Keimling leaf in the shield.

    Uses the same lush organic belly, gently rounded botanical tip, and sweeping
    underside-entry curved midrib vein as the Keimling leaves in the shield.
    """
    s = font_size / 100.0
    cap = 71.0 * s
    top_y = baseline_y - cap
    stem_w = 14.2 * s

    stem_path = f"M {x:.2f} {top_y:.2f} H {x + stem_w:.2f} V {baseline_y:.2f} H {x:.2f} Z"

    # Lush Keimling-twin botanical leaf with fuller convex arch & softly rounded tip.
    lx0 = x + stem_w + 1.8 * s
    ly0 = baseline_y - 32.5 * s
    tip_x = x + 63.0 * s
    tip_y = baseline_y - 74.0 * s
    leaf_path = (
        f"M {lx0:.2f} {ly0:.2f} "
        f"C {lx0 + 0.5 * s:.2f} {ly0 - 28.5 * s:.2f}, "
        f"{lx0 + 18.5 * s:.2f} {tip_y - 2.5 * s:.2f}, "
        f"{tip_x - 3.5 * s:.2f} {tip_y - 1.2 * s:.2f} "
        # Softly rounded organic tip (matching Keimling right leaf tip, never needle-spiky!)
        f"C {tip_x + 1.4 * s:.2f} {tip_y - 0.5 * s:.2f}, "
        f"{tip_x + 2.2 * s:.2f} {tip_y + 2.8 * s:.2f}, "
        f"{tip_x + 0.2 * s:.2f} {tip_y + 8.5 * s:.2f} "
        # Full organic lower belly sweeping back to base
        f"C {tip_x - 7.0 * s:.2f} {tip_y + 29.5 * s:.2f}, "
        f"{lx0 + 25.0 * s:.2f} {ly0 + 4.0 * s:.2f}, "
        f"{lx0:.2f} {ly0:.2f} Z"
    )

    # Centered botanical midrib vein following the true 50/50 optical spine of the K-leaf
    # (shifted up-left to match the fuller upper convex arch of the Keimling-twin silhouette).
    vx0 = lx0 + 4.4 * s
    vy0 = ly0 - 6.8 * s
    vx1 = tip_x - 13.8 * s
    vy1 = tip_y + 10.6 * s
    vein_path = (
        f"M {vx0:.2f} {vy0:.2f} "
        f"C {vx0 + 10.0 * s:.2f} {vy0 - 13.0 * s:.2f}, "
        f"{vx1 - 12.5 * s:.2f} {vy1 + 7.2 * s:.2f}, "
        f"{vx1:.2f} {vy1:.2f} "
        f"C {vx1 - 10.2 * s:.2f} {vy1 + 11.2 * s:.2f}, "
        f"{vx0 + 12.2 * s:.2f} {vy0 - 9.2 * s:.2f}, "
        f"{vx0 + 3.0 * s:.2f} {vy0 + 2.2 * s:.2f} "
        f"C {vx0 + 1.3 * s:.2f} {vy0 + 3.0 * s:.2f}, "
        f"{vx0 - 1.0 * s:.2f} {vy0 + 1.3 * s:.2f}, "
        f"{vx0:.2f} {vy0:.2f} Z"
    )

    leg_bot_x = x + 62.5 * s
    leg_w = stem_w * 1.12
    leg_path = (
        f"M {x + stem_w * 0.65:.2f} {baseline_y - 32.0 * s:.2f} "
        f"L {x + stem_w + 15.5 * s:.2f} {baseline_y - 36.0 * s:.2f} "
        f"L {leg_bot_x:.2f} {baseline_y:.2f} "
        f"L {leg_bot_x - leg_w * 1.12:.2f} {baseline_y:.2f} Z"
    )

    seam_w = 3.2 * s
    markup = f"""  <defs>
    <mask id="{mask_id}">
      <rect x="{x - 10:.1f}" y="{baseline_y - 100 * s:.1f}" width="{105 * s:.1f}" height="{120 * s:.1f}" fill="white"/>
      <path d="{vein_path}" fill="black"/>
    </mask>
    <mask id="{mask_id}-leg">
      <rect x="{x - 10:.1f}" y="{baseline_y - 100 * s:.1f}" width="{105 * s:.1f}" height="{120 * s:.1f}" fill="white"/>
      <path d="{leaf_path}" fill="black" stroke="black" stroke-width="{seam_w:.2f}" stroke-linejoin="round"/>
    </mask>
  </defs>
  <g>
    <path d="{stem_path}" fill="{stem_fill}"/>
    <path d="{leg_path}" fill="{stem_fill}" mask="url(#{mask_id}-leg)"/>
    <path d="{leaf_path}" fill="{leaf_fill}" mask="url(#{mask_id})"/>
  </g>"""
    return markup, 67.2 * s


def solve_tagline_spacing(
    left_str: str,
    right_str: str,
    tag_size: float,
    dot_span: float,
    target_w: float,
) -> float:
    """Binary-search exact letter-spacing so subtitle aligns flush with the wordmark."""
    lo_ls, hi_ls = 0.0, 12.0
    for _ in range(18):
        mid_ls = (lo_ls + hi_ls) / 2.0
        bl = measure_text_bbox(left_str, "Avenir Next", "600", tag_size, mid_ls)
        br = measure_text_bbox(right_str, "Avenir Next", "600", tag_size, mid_ls)
        if (bl[2] - bl[0]) + dot_span + (br[2] - br[0]) < target_w:
            lo_ls = mid_ls
        else:
            hi_ls = mid_ls
    return (lo_ls + hi_ls) / 2.0


def build_banner_svg(
    dark: bool,
    flipped: bool,
    crop_box: tuple[int, int, int, int] | None = None,
) -> str:
    """Build editable SVG for a KrautControl banner (optionally cropped to tight viewBox)."""
    w_raw, h_raw = 1680, 280
    palette = DARK_PALETTE if dark else LIGHT_PALETTE
    pid = f"kc-{'d' if dark else 'l'}-{'f' if flipped else 'n'}"

    shield_size = 240.0
    shield_y = (h_raw - shield_size) / 2.0
    font_size = 180.0
    baseline_y = 183.0
    tagline_y = 231.0

    b_raut = measure_text_bbox("raut", "Avenir Next", "600", font_size, -1.4)
    b_ctrl = measure_text_bbox("Control", "Avenir Next", "400", font_size, -0.8)
    raut_w, raut_lb = b_raut[2] - b_raut[0], b_raut[0] - 80
    ctrl_w, ctrl_lb = b_ctrl[2] - b_ctrl[0], b_ctrl[0] - 80

    _, k_adv = build_leaf_k(0, baseline_y, font_size, palette.kraut, f"url(#{pid}-lg)", f"{pid}-km")
    gap_tc = font_size * 0.080
    wordmark_w = k_adv + raut_w + gap_tc + ctrl_w

    icon_gap = 43.0
    total_w = shield_size + icon_gap + wordmark_w
    start_x = (w_raw - total_w) / 2.0

    if not flipped:
        shield_x = start_x
        word_x = start_x + shield_size + icon_gap
    else:
        word_x = start_x
        shield_x = start_x + wordmark_w + icon_gap

    k_markup, _ = build_leaf_k(
        word_x,
        baseline_y,
        font_size,
        palette.kraut,
        f"url(#{pid}-lg)",
        f"{pid}-km",
    )
    raut_x = word_x + k_adv - raut_lb
    ctrl_x = word_x + k_adv + raut_w + gap_tc - ctrl_lb

    c0, c1, c2 = palette.leaf_stops
    wordmark_svg = f"""  <defs>
    <linearGradient id="{pid}-lg" x1="15%" y1="100%" x2="88%" y2="0%">
      <stop offset="0%" stop-color="{c0}"/>
      <stop offset="52%" stop-color="{c1}"/>
      <stop offset="100%" stop-color="{c2}"/>
    </linearGradient>
  </defs>
{k_markup}
  <text x="{raut_x:.2f}" y="{baseline_y:.2f}" font-family="Avenir Next, 'Segoe UI', system-ui, sans-serif" font-weight="600" font-size="{font_size:.1f}" letter-spacing="-1.4" fill="{palette.kraut}">raut</text>
  <text x="{ctrl_x:.2f}" y="{baseline_y:.2f}" font-family="Avenir Next, 'Segoe UI', system-ui, sans-serif" font-weight="400" font-size="{font_size:.1f}" letter-spacing="-0.8" fill="{palette.control}">Control</text>"""

    wm_bbox = measure_markup_bbox(wordmark_svg, width=w_raw, height=h_raw)
    wm_left, wm_right = wm_bbox[0], wm_bbox[2]

    tag_size = 25.0
    left_str = "PHYSICS-AWARE GROWBOX AUTOPILOT"
    right_str = "HOME ASSISTANT"
    dot_r = 3.4
    dot_pad = 22.0
    opt_ls = solve_tagline_spacing(
        left_str,
        right_str,
        tag_size,
        dot_pad * 2.0 + dot_r * 2.0,
        float(wm_right - wm_left),
    )
    bl = measure_text_bbox(left_str, "Avenir Next", "600", tag_size, opt_ls)
    br = measure_text_bbox(right_str, "Avenir Next", "600", tag_size, opt_ls)
    left_w, right_w = bl[2] - bl[0], br[2] - br[0]
    left_x = wm_left - (bl[0] - 80)
    right_start = wm_right - right_w
    right_x = right_start - (br[0] - 80)
    dot_cx = (wm_left + left_w + right_start) / 2.0
    dot_cy = tagline_y - ((300 - bl[1]) - (bl[3] - 300)) / 2.0

    scale = shield_size / 256.0
    shield_inner = build_shield_inner(f"{pid}-s")

    if crop_box is None:
        vx, vy, vw, vh = 0, 0, w_raw, h_raw
    else:
        vx, vy, x1, y1 = crop_box
        vw, vh = x1 - vx, y1 - vy

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{vw}" height="{vh}" '
        f'viewBox="{vx} {vy} {vw} {vh}" role="img" aria-label="KrautControl banner">\n'
        f'  <g transform="translate({shield_x:.2f}, {shield_y:.2f}) scale({scale:.6f})">\n'
        f"{shield_inner}\n"
        "  </g>\n"
        f"{wordmark_svg}\n"
        f'  <text x="{left_x:.2f}" y="{tagline_y:.1f}" font-family="Avenir Next, \'Segoe UI\', system-ui, sans-serif" font-weight="600" font-size="{tag_size:.1f}" letter-spacing="{opt_ls:.4f}" fill="{palette.tagline}">{left_str}</text>\n'
        f'  <circle cx="{dot_cx:.2f}" cy="{dot_cy:.2f}" r="{dot_r:.1f}" fill="{palette.dot}"/>\n'
        f'  <text x="{right_x:.2f}" y="{tagline_y:.1f}" font-family="Avenir Next, \'Segoe UI\', system-ui, sans-serif" font-weight="600" font-size="{tag_size:.1f}" letter-spacing="{opt_ls:.4f}" fill="{palette.tagline}">{right_str}</text>\n'
        "</svg>\n"
    )


def compute_shared_crop(im_light: Image.Image, im_dark: Image.Image) -> tuple[int, int, int, int]:
    """Compute a tight, even-dimension crop box shared by Light and Dark variants."""
    bl, bd = im_light.getbbox(), im_dark.getbbox()
    if bl is None or bd is None:
        msg = "Rendered banner image is unexpectedly empty"
        raise RuntimeError(msg)
    x0 = max(0, min(bl[0], bd[0]) - 2)
    y0 = max(0, min(bl[1], bd[1]) - 6)
    x1 = min(im_light.width, max(bl[2], bd[2]) + 2)
    y1 = min(im_light.height, max(bl[3], bd[3]) + 6)
    if (x1 - x0) % 2:
        x1 = min(im_light.width, x1 + 1)
    if (y1 - y0) % 2:
        y1 = min(im_light.height, y1 + 1)
    return (x0, y0, x1, y1)


def generate_all(scale: float = 1.0) -> None:
    """Write all SVG source files and rasterize all brand/banner PNG assets."""
    if sys.platform != "darwin":
        print(
            "WARNING: generate_brand_assets.py measures 'Avenir Next' font metrics "
            "(standard on macOS); fallback fonts on this platform may shift banner spacing.",
            file=sys.stderr,
        )
    BRAND_SVG_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Standalone shield icon SVG + Home Assistant 256/512 PNGs
    icon_svg = build_icon_svg(512)
    icon_svg_path = BRAND_SVG_DIR / "logo-icon.svg"
    icon_svg_path.write_text(icon_svg, encoding="utf-8")
    print(f"Wrote {icon_svg_path.relative_to(REPO_ROOT)}")

    im_256 = render_svg_to_image(icon_svg, width=256, height=256)
    im_512 = render_svg_to_image(icon_svg, width=512, height=512)
    for name, im in [
        ("icon.png", im_256),
        ("icon@2x.png", im_512),
        ("logo.png", im_256),
        ("logo@2x.png", im_512),
    ]:
        out_path = HA_BRAND_DIR / name
        im.save(out_path, format="PNG", optimize=True)
        print(f"Wrote {out_path.relative_to(REPO_ROOT)} ({im.size[0]}x{im.size[1]}, RGBA)")

    # 2. Banners (normal & flipped, Light & Dark) — tight SVG viewBox + PNGs
    for flipped in (False, True):
        svg_l_raw = build_banner_svg(dark=False, flipped=flipped)
        svg_d_raw = build_banner_svg(dark=True, flipped=flipped)
        raw_l = render_svg_to_image(svg_l_raw)
        raw_d = render_svg_to_image(svg_d_raw)
        crop = compute_shared_crop(raw_l, raw_d)
        vx, vy, x1, y1 = crop
        vw, vh = x1 - vx, y1 - vy
        crop_w = int(round(vw * scale))
        crop_h = int(round(vh * scale))

        raw_header = '<svg xmlns="http://www.w3.org/2000/svg" width="1680" height="280" viewBox="0 0 1680 280"'
        crop_header = f'<svg xmlns="http://www.w3.org/2000/svg" width="{vw}" height="{vh}" viewBox="{vx} {vy} {vw} {vh}"'

        for dark, raw_svg in ((False, svg_l_raw), (True, svg_d_raw)):
            stem = "logo-banner"
            if flipped:
                stem += "-flipped"
            if dark:
                stem += "-dark"

            cropped_svg = raw_svg.replace(raw_header, crop_header, 1)
            svg_path = BRAND_SVG_DIR / f"{stem}.svg"
            svg_path.write_text(cropped_svg, encoding="utf-8")
            print(f"Wrote {svg_path.relative_to(REPO_ROOT)}")

            png_im = render_svg_to_image(cropped_svg, width=crop_w, height=crop_h)
            png_path = DOCS_IMAGES_DIR / f"{stem}.png"
            png_im.save(png_path, format="PNG", optimize=True)
            print(
                f"Wrote {png_path.relative_to(REPO_ROOT)} ({png_im.size[0]}x{png_im.size[1]}, RGBA)"
            )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate KrautControl brand SVGs and PNGs.")
    parser.add_argument(
        "--scale",
        type=float,
        default=1.0,
        help="Banner PNG export multiplier (default: 1.0 -> ~1300x232 Retina; e.g. 2.0 for 4K).",
    )
    args = parser.parse_args()
    generate_all(scale=args.scale)


if __name__ == "__main__":
    main()
