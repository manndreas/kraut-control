"""Generate compact, high-quality README and responsive debug screenshots via local HA + Playwright."""

from __future__ import annotations

import argparse
import asyncio
import fnmatch
import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from concurrent.futures import Future, ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime
from functools import partial
from pathlib import Path
from types import TracebackType
from typing import Final, Protocol, TextIO, cast

import aiohttp

from tools._screenshots import fixtures, imaging, seeding

REPO_ROOT: Final[Path] = Path(__file__).resolve().parent.parent
OUTPUT_DIR: Path = REPO_ROOT / "docs" / "images" / "screenshots"

WIDTH_WIDE: Final[int] = 1200
WIDTH_CARD: Final[int] = 560
WIDTH_DIALOG: Final[int] = 1000
MEASURE_HEIGHT: Final[int] = 3600
RESPONSIVE_MEASURE_HEIGHT: Final[int] = 3200
FIT_PAD_BOTTOM: Final[int] = 24
DEFAULT_WORKERS_PER_THEME: Final[int] = 3
MIN_WORKERS_PER_THEME: Final[int] = 1
MAX_WORKERS_PER_THEME: Final[int] = 6

_GROUP_TENTS_SHOTS: Final[tuple[str, ...]] = (
    "dashboard-overview",
    "dashboard-tent",
    "dashboard-camera",
    "dashboard-irrigation",
    "dashboard-drying",
)
_GROUP_SUBVIEWS_SHOTS: Final[tuple[str, ...]] = (
    "subview-journal",
    "subview-devices",
    "dashboard-lung-room",
    "dashboard-settings",
)
_GROUP_FIELD_GUIDE_SHOTS: Final[tuple[str, ...]] = (
    "field-guide-diagnostics",
    "field-guide-calculators",
    "field-guide-targets",
    "field-guide-handbook",
    "field-guide-setup",
    "field-guide-ai-check",
)
_GROUP_CONFIG_SHOTS: Final[tuple[str, ...]] = (
    "integration-overview",
    "setup-step1",
    "device-growbox",
    "device-irrigation-zone",
)

ALL_SHOT_NAMES: Final[tuple[str, ...]] = (
    *_GROUP_TENTS_SHOTS,
    *_GROUP_SUBVIEWS_SHOTS,
    *_GROUP_FIELD_GUIDE_SHOTS,
    *_GROUP_CONFIG_SHOTS,
)

# Canonical mock entities declared in tools/demo_config/configuration.yaml for the full demo.
_DEFAULT_MOCK_ENTITY_IDS: Final[tuple[str, ...]] = (
    "sensor.tent_1_temperature",
    "sensor.tent_1_humidity",
    "sensor.tent_1_lower_temperature",
    "sensor.tent_1_lower_humidity",
    "sensor.tent_1_co2",
    "light.grow_light",
    "fan.exhaust_fan",
    "switch.humidifier",
    "switch.dehumidifier",
    "switch.irrigation_pump",
    "sensor.tent_1_reservoir_ec",
    "sensor.tent_1_reservoir_ph",
    "sensor.tent_1_reservoir_water_temp",
    "sensor.jar_1_humidity",
    "sensor.jar_2_humidity",
    "sensor.lung_room_temperature",
    "binary_sensor.window",
    "fan.room_ventilation",
)

__all__ = (
    "ALL_SHOT_NAMES",
    "OUTPUT_DIR",
    "REPO_ROOT",
    "main",
)


type _PngSubmitter = Callable[[bytes, Path], None]
type _GroupTask = Callable[[_WorkerState], Awaitable[None]]


class _PlaywrightLocator(Protocol):
    """Minimal structural protocol matching Playwright's locator API (uses ``timeout`` kwargs)."""

    @property
    def first(self) -> _PlaywrightLocator: ...
    def or_(self, locator: _PlaywrightLocator) -> _PlaywrightLocator: ...
    async def count(self) -> int: ...
    async def is_visible(self, *, timeout: float | None = None) -> bool: ...  # noqa: ASYNC109
    async def click(self) -> None: ...
    async def wait_for(self, *, timeout: float | None = None) -> None: ...  # noqa: ASYNC109
    async def fill(self, value: str) -> None: ...
    async def select_option(self, value: str) -> object: ...
    async def evaluate(self, expression: str, arg: object = None) -> object: ...


class _PlaywrightClock(Protocol):
    """Minimal structural protocol for Playwright page clock controls."""

    async def set_fixed_time(self, time: datetime) -> None: ...


class _PlaywrightPage(Protocol):
    """Minimal structural protocol matching Playwright's page API."""

    @property
    def clock(self) -> _PlaywrightClock: ...
    async def close(self) -> None: ...
    async def set_viewport_size(self, viewport_size: dict[str, int]) -> None: ...
    async def goto(self, url: str, *, wait_until: str) -> object: ...
    async def evaluate(self, expression: str, arg: object = None) -> object: ...
    async def wait_for_function(
        self,
        expression: str,
        *,
        arg: object = None,
        timeout: float | None = None,  # noqa: ASYNC109
    ) -> object: ...
    async def wait_for_timeout(self, timeout_ms: float, /) -> None: ...
    async def screenshot(
        self, *, clip: dict[str, float] | None = None, animations: str | None = None
    ) -> bytes: ...
    def locator(self, selector: str) -> _PlaywrightLocator: ...
    def get_by_role(self, role: str, *, name: str) -> _PlaywrightLocator: ...
    def get_by_text(self, text: str) -> _PlaywrightLocator: ...


class _PlaywrightContext(Protocol):
    """Minimal structural protocol for a Playwright browser context."""

    async def add_init_script(self, script: str) -> None: ...
    async def new_page(self) -> _PlaywrightPage: ...
    async def close(self) -> None: ...


class _PlaywrightBrowser(Protocol):
    """Minimal structural protocol for a Playwright Chromium browser instance."""

    async def new_context(
        self,
        *,
        viewport: dict[str, int],
        device_scale_factor: int,
        color_scheme: str,
        reduced_motion: str,
        timezone_id: str,
        locale: str,
    ) -> _PlaywrightContext: ...
    async def close(self) -> None: ...


class _PlaywrightChromium(Protocol):
    """Minimal structural protocol for ``playwright.chromium``."""

    async def launch(self, *, headless: bool) -> _PlaywrightBrowser: ...


class _PlaywrightRuntime(Protocol):
    """Minimal structural protocol for the active async Playwright runtime."""

    @property
    def chromium(self) -> _PlaywrightChromium: ...


class _AsyncPlaywrightManager(Protocol):
    """Minimal structural protocol for ``async_playwright()`` context manager."""

    async def __aenter__(self) -> _PlaywrightRuntime: ...
    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> object: ...


type _AsyncPlaywrightFactory = Callable[[], _AsyncPlaywrightManager]


def _load_async_playwright() -> _AsyncPlaywrightFactory:
    """Import ``playwright.async_api.async_playwright`` lazily only when browser capture runs."""
    try:
        from playwright.async_api import async_playwright
    except ImportError as exc:
        raise RuntimeError(
            "Playwright is required for live screenshot capture. "
            "Install it in .venv-screenshots via: "
            ".venv-screenshots/bin/pip install playwright && "
            ".venv-screenshots/bin/playwright install chromium"
        ) from exc
    return cast(_AsyncPlaywrightFactory, async_playwright)


def _build_auth_init_script(
    tokens: seeding._TokenBundle, *, dark: bool = False, base_url: str | None = None
) -> str:
    """Build the Playwright init script that pre-populates HA auth and theme in localStorage."""
    normalized_url = seeding._validate_base_url(seeding.BASE_URL if base_url is None else base_url)
    client_id = f"{normalized_url}/"
    hass_tokens = json.dumps(
        {
            "hassUrl": normalized_url,
            "clientId": client_id,
            "expires": int(seeding.DEMO_FIXED_NOW_UTC.timestamp() * 1000) + 1800_000,
            "access_token": tokens["access_token"],
            "refresh_token": tokens["refresh_token"],
            "token_type": "Bearer",
        }
    )
    selected_theme = json.dumps({"dark": dark})
    return (
        f"\n"
        f"        localStorage.setItem('hassTokens', {json.dumps(hass_tokens)});\n"
        f"        localStorage.setItem('selectedTheme', {json.dumps(selected_theme)});\n"
        f"        localStorage.setItem('dockedSidebar', '\"always_hidden\"');\n"
        f"        "
    )


async def _inject_auth(
    context: _PlaywrightContext,
    tokens: seeding._TokenBundle,
    *,
    dark: bool = False,
    base_url: str | None = None,
) -> None:
    await context.add_init_script(_build_auth_init_script(tokens, dark=dark, base_url=base_url))


async def _dismiss_http_confirm_if_present(page: _PlaywrightPage) -> None:
    confirm_btn = page.get_by_role("button", name="Confirm")
    try:
        if await confirm_btn.count() > 0 and await confirm_btn.first.is_visible():
            await confirm_btn.first.click()
            await page.wait_for_timeout(150)
    except Exception:  # noqa: BLE001  # Playwright locator/timeout errors inherit from Exception.
        pass


_SHADOW_DOM_FIND_FIRST_JS: Final[str] = """
    function findFirst(root, tags) {
        const queue = [root];
        while (queue.length) {
            const node = queue.shift();
            if (!node) continue;
            if (node.nodeType === 1) {
                const tag = node.tagName.toLowerCase();
                if (tags.includes(tag)) {
                    const r = node.getBoundingClientRect();
                    if (r.width > 0 && r.height > 0) return node;
                }
                if (node.shadowRoot) queue.push(node.shadowRoot);
            }
            const children = node.children || [];
            for (const child of children) queue.push(child);
        }
        return null;
    }
"""

_VIEW_READY_JS: Final[str] = (
    "({ scopeTags, requiredTags, requiredText, waitForImages }) => {\n"
    + _SHADOW_DOM_FIND_FIRST_JS
    + """
    const scope = findFirst(document, scopeTags);
    if (!scope) return false;

    const foundRequired = new Set();
    let textMatched = !requiredText;
    let busy = false;
    const busyTags = new Set(['ha-circular-progress', 'ha-spinner', 'mwc-circular-progress']);
    const skelClasses = ['kc-skeleton', 'kc-skel-box', 'fg-skeleton', 'sh-skel-rows', 'cc-plot-skeleton'];

    function walk(node) {
        if (!node || busy) return;
        if (node.nodeType === 1) {
            const style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return;
            const tag = node.tagName.toLowerCase();
            const r = node.getBoundingClientRect();
            const visible = r.width > 0 && r.height > 0;

            if (visible && requiredTags.includes(tag)) {
                if (tag.startsWith('kraut-control-') && tag.endsWith('-card')) {
                    const impl = node.querySelector(`${tag}-impl`);
                    if (node.shadowRoot || (impl && impl.shadowRoot)) {
                        foundRequired.add(tag);
                    } else {
                        busy = true;
                        return;
                    }
                } else {
                    foundRequired.add(tag);
                }
            }

            if (visible && tag.startsWith('kraut-control-') && tag.endsWith('-card')) {
                const impl = node.querySelector(`${tag}-impl`);
                if (!node.shadowRoot && !(impl && impl.shadowRoot)) {
                    busy = true;
                    return;
                }
            }

            if (visible && node.getAttribute('aria-busy') === 'true') {
                busy = true;
                return;
            }
            if (visible && busyTags.has(tag)) {
                busy = true;
                return;
            }
            if (visible && skelClasses.some((cls) => node.classList.contains(cls))) {
                busy = true;
                return;
            }
            if (waitForImages && visible && tag === 'img') {
                if (!node.complete || node.naturalWidth === 0) {
                    busy = true;
                    return;
                }
            }
            if (waitForImages && visible && node.hasAttribute('data-media-path')) {
                const inObserverWindow = r.bottom >= -200 && r.top <= window.innerHeight + 200;
                if (inObserverWindow) {
                    const failed =
                        node.getAttribute('data-media-failed') === 'true'
                        || Boolean(
                            node.querySelector(
                                '[data-media-failed="true"], ha-icon[icon="mdi:image-broken-variant"]'
                            )
                        );
                    const img = tag === 'img' ? node : node.querySelector('img');
                    if (!failed && (!img || !img.complete || img.naturalWidth === 0)) {
                        busy = true;
                        return;
                    }
                }
            }
            if (
                waitForImages
                && visible
                && node.classList.contains('cam-thumb-placeholder')
                && node.getAttribute('data-media-failed') !== 'true'
            ) {
                busy = true;
                return;
            }
            if (!textMatched && requiredText && node.textContent && node.textContent.includes(requiredText)) {
                textMatched = true;
            }
            if (node.shadowRoot) walk(node.shadowRoot);
        }
        const children = node.children || [];
        for (const child of children) walk(child);
    }

    walk(scope);
    if (busy || !textMatched) return false;
    return requiredTags.every((t) => foundRequired.has(t));
}"""
)


async def _wait_for_paint(page: _PlaywrightPage) -> None:
    await page.evaluate(
        "() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )


async def _wait_for_view_ready(
    page: _PlaywrightPage,
    *,
    scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
    required_tags: tuple[str, ...] = (),
    required_text: str | None = None,
    wait_for_images: bool = True,
    timeout_ms: int = 20000,
) -> None:
    """Wait deterministically until shadow-DOM cards, images, charts, and fonts finish rendering."""
    await page.wait_for_function(
        _VIEW_READY_JS,
        arg={
            "scopeTags": list(scope_tags),
            "requiredTags": list(required_tags),
            "requiredText": required_text,
            "waitForImages": wait_for_images,
        },
        timeout=timeout_ms,
    )
    await page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
    await _wait_for_paint(page)


_MEASURE_CONTENT_BOTTOM_JS: Final[str] = (
    "({ scopeTags, leafSelectors }) => {\n"
    "    const vw = window.innerWidth;\n"
    "    const vh = window.innerHeight;\n"
    + _SHADOW_DOM_FIND_FIRST_JS
    + """
    const scope = findFirst(document, scopeTags) || document.body;
    let maxBottom = 0;

    function walk(node) {
        if (!node) return;
        if (node.nodeType === 1) {
            const style = window.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return;
            const tag = node.tagName.toLowerCase();
            const matchesLeaf = leafSelectors.some((sel) => {
                if (sel.startsWith('.')) return node.classList.contains(sel.slice(1));
                return tag === sel;
            });
            if (matchesLeaf) {
                const r = node.getBoundingClientRect();
                // Ignore empty elements or full-viewport backdrop wrappers.
                if (
                    r.width > 20 &&
                    r.height > 12 &&
                    r.bottom > 0 &&
                    r.right > 0 &&
                    r.left < vw &&
                    !(r.top <= 4 && r.height >= vh - 8)
                ) {
                    if (r.bottom > maxBottom) maxBottom = r.bottom;
                }
            }
            if (node.shadowRoot) walk(node.shadowRoot);
        }
        const children = node.children || [];
        for (const child of children) walk(child);
    }

    walk(scope);
    if (maxBottom <= 0) {
        const r = scope.getBoundingClientRect();
        maxBottom = r.bottom;
    }
    return maxBottom;
}"""
)


async def _measure_content_bottom(
    page: _PlaywrightPage,
    *,
    scope_tags: tuple[str, ...],
    leaf_selectors: tuple[str, ...],
) -> float:
    """Measure the exact rendered bottom pixel across open Shadow DOM roots inside ``scope_tags``."""
    raw = await page.evaluate(
        _MEASURE_CONTENT_BOTTOM_JS,
        {"scopeTags": list(scope_tags), "leafSelectors": list(leaf_selectors)},
    )
    measured = seeding._optional_finite_float(raw)
    if measured is None:
        raise RuntimeError(f"Non-finite content bottom measurement: {raw!r}")
    return measured


async def _wait_for_stable_bottom(
    page: _PlaywrightPage,
    *,
    scope_tags: tuple[str, ...],
    leaf_selectors: tuple[str, ...],
    interval_ms: int = 80,
    max_checks: int = 8,
) -> float:
    """Poll content bottom until two consecutive measurements agree within 2 px."""
    prev = await _measure_content_bottom(page, scope_tags=scope_tags, leaf_selectors=leaf_selectors)
    for _ in range(max_checks):
        await page.wait_for_timeout(interval_ms)
        cur = await _measure_content_bottom(
            page, scope_tags=scope_tags, leaf_selectors=leaf_selectors
        )
        if abs(cur - prev) <= 2.0 and cur > 0:
            return cur
        prev = cur
    return prev


@dataclass(slots=True)
class _WorkerState:
    """Tracks SPA initialization and current viewport on one reusable Playwright page."""

    page: _PlaywrightPage
    mode: str
    selected: set[str]
    submit_png: _PngSubmitter
    out_dir: Path | None = None
    base_url: str = field(default_factory=lambda: seeding.BASE_URL)
    initialized: bool = False
    viewport_width: int = WIDTH_WIDE
    viewport_height: int = MEASURE_HEIGHT

    def __post_init__(self) -> None:
        self.base_url = seeding._validate_base_url(self.base_url)

    def _effective_out_dir(self) -> Path:
        return OUTPUT_DIR if self.out_dir is None else self.out_dir

    def wants(self, shot_name: str) -> bool:
        return shot_name in self.selected

    async def ensure_viewport(self, width: int, height: int) -> None:
        if self.viewport_width != width or self.viewport_height != height:
            await self.page.set_viewport_size({"width": width, "height": height})
            self.viewport_width = width
            self.viewport_height = height
            await _wait_for_paint(self.page)

    async def navigate(
        self,
        path: str,
        *,
        width: int = WIDTH_WIDE,
        height: int = MEASURE_HEIGHT,
        scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
        required_tags: tuple[str, ...] = (),
        required_text: str | None = None,
        wait_for_images: bool = True,
    ) -> None:
        """Navigate via HA's client-side SPA router after the first cold load."""
        safe_path = seeding._validate_api_path(path)
        await self.ensure_viewport(width, height)
        was_initialized = self.initialized
        if not was_initialized:
            await self.page.goto(f"{self.base_url}{safe_path}", wait_until="domcontentloaded")
            self.initialized = True
        else:
            await self.page.evaluate(
                """(targetPath) => {
                    window.history.pushState(null, "", targetPath);
                    window.dispatchEvent(
                        new CustomEvent("location-changed", { detail: { replace: false } })
                    );
                }""",
                safe_path,
            )
            try:
                await self.page.wait_for_function(
                    "(p) => window.location.pathname === p",
                    arg=safe_path,
                    timeout=3000,
                )
            except Exception:  # noqa: BLE001  # Playwright timeout/error inherits from Exception.
                await self.page.goto(f"{self.base_url}{safe_path}", wait_until="domcontentloaded")

        try:
            await _wait_for_view_ready(
                self.page,
                scope_tags=scope_tags,
                required_tags=required_tags,
                required_text=required_text,
                wait_for_images=wait_for_images,
                timeout_ms=12000 if was_initialized else 20000,
            )
        except Exception:  # noqa: BLE001  # Playwright timeout/error inherits from Exception.
            # Fallback to a full navigation if HA's SPA router skipped re-mounting a view.
            await self.page.goto(f"{self.base_url}{safe_path}", wait_until="domcontentloaded")
            await _wait_for_view_ready(
                self.page,
                scope_tags=scope_tags,
                required_tags=required_tags,
                required_text=required_text,
                wait_for_images=wait_for_images,
                timeout_ms=20000,
            )
        await _dismiss_http_confirm_if_present(self.page)

    async def capture_fitted(
        self,
        shot_name: str,
        *,
        width: int = WIDTH_WIDE,
        scope_tags: tuple[str, ...] = ("hui-sections-view", "hui-view"),
        leaf_selectors: tuple[str, ...] = ("ha-card", "hui-card", "hui-grid-section"),
        pad_bottom: int = FIT_PAD_BOTTOM,
        min_height: int = 440,
        max_height: int = MEASURE_HEIGHT,
        target_path: Path | None = None,
    ) -> None:
        """Measure true content height and capture via single-pass clip without double reflow."""
        await self.ensure_viewport(width, max_height)
        bottom = await _wait_for_stable_bottom(
            self.page, scope_tags=scope_tags, leaf_selectors=leaf_selectors
        )
        target_h = imaging._compute_fitted_height(
            bottom,
            pad_bottom=pad_bottom,
            min_height=min_height,
            max_height=max_height,
        )
        output_path = (
            target_path
            if target_path is not None
            else self._effective_out_dir() / f"{shot_name}-{self.mode}.webp"
        )
        png_bytes = await self.page.screenshot(
            clip={"x": 0.0, "y": 0.0, "width": float(width), "height": float(target_h)},
            animations="disabled",
        )
        self.submit_png(png_bytes, output_path)

    async def capture_card_crop(
        self,
        card_selector: str,
        shot_name: str,
        *,
        width: int = WIDTH_CARD,
        include_section: bool = True,
        include_preceding_heading: bool = False,
        pad: int = 8,
    ) -> None:
        """Capture a single card, card+heading pair, or grid section cleanly across Shadow DOM."""
        await self.ensure_viewport(width, MEASURE_HEIGHT)
        card = self.page.locator(card_selector).first
        await card.wait_for(timeout=20000)
        await _wait_for_paint(self.page)
        await self.page.wait_for_timeout(120)
        raw_box = await card.evaluate(
            """(el, opts) => {
                function findAncestorAcrossShadow(node, tagName) {
                    let cur = node;
                    while (cur) {
                        if (cur.nodeType === 1 && cur.tagName.toLowerCase() === tagName) return cur;
                        if (cur.parentElement) {
                            cur = cur.parentElement;
                        } else {
                            const root = cur.getRootNode && cur.getRootNode();
                            cur = root && root.host ? root.host : null;
                        }
                    }
                    return null;
                }
                if (opts.includePrecedingHeading) {
                    const huiCard = findAncestorAcrossShadow(el, 'hui-card') || el;
                    const rCard = huiCard.getBoundingClientRect();
                    const prev = huiCard.previousElementSibling;
                    const rPrev = prev ? prev.getBoundingClientRect() : rCard;
                    const top = Math.min(rPrev.y, rCard.y);
                    const bottom = Math.max(rPrev.bottom, rCard.bottom);
                    return { x: rCard.x, y: top, width: rCard.width, height: bottom - top };
                }
                const target = opts.includeSection
                    ? (findAncestorAcrossShadow(el, 'hui-grid-section') || el)
                    : el;
                const r = target.getBoundingClientRect();
                return { x: r.x, y: r.y, width: r.width, height: r.height };
            }""",
            {
                "includeSection": include_section,
                "includePrecedingHeading": include_preceding_heading,
            },
        )
        box = seeding._parse_bounding_box(raw_box, context=f"card crop {shot_name}")
        clip = imaging._compute_card_clip(
            box,
            width=width,
            max_height=MEASURE_HEIGHT,
            pad=pad,
            shot_name=shot_name,
        )
        output_path = self._effective_out_dir() / f"{shot_name}-{self.mode}.webp"
        png_bytes = await self.page.screenshot(clip=clip, animations="disabled")
        self.submit_png(png_bytes, output_path)

    async def capture_dialog_crop(self, shot_name: str, *, width: int = WIDTH_DIALOG) -> None:
        """Crop tightly and symmetrically around an active Home Assistant dialog."""
        dialog_vh = 1400
        await self.ensure_viewport(width, dialog_vh)
        await _wait_for_paint(self.page)
        await self.page.wait_for_timeout(120)
        raw_box = await self.page.evaluate(
            """() => {
                const targets = ['ha-dialog', 'ha-adaptive-dialog', 'wa-dialog'];
                const queue = [document];
                let best = null;
                while (queue.length) {
                    const node = queue.shift();
                    if (!node) continue;
                    if (node.nodeType === 1) {
                        const tag = node.tagName.toLowerCase();
                        if (
                            targets.includes(tag) ||
                            node.classList.contains('mdc-dialog__surface') ||
                            node.classList.contains('dialog')
                        ) {
                            const r = node.getBoundingClientRect();
                            if (r.width >= 320 && r.height >= 260 && r.width < window.innerWidth - 20) {
                                if (!best || (r.width * r.height < best.width * best.height)) {
                                    best = { x: r.x, y: r.y, width: r.width, height: r.height };
                                }
                            }
                        }
                        if (node.shadowRoot) queue.push(node.shadowRoot);
                    }
                    const children = node.children || [];
                    for (const child of children) queue.push(child);
                }
                return best;
            }"""
        )
        output_path = self._effective_out_dir() / f"{shot_name}-{self.mode}.webp"
        if raw_box is None:
            await self.ensure_viewport(width, 760)
            png_bytes = await self.page.screenshot(animations="disabled")
            self.submit_png(png_bytes, output_path)
            return

        box = seeding._parse_bounding_box(raw_box, context=f"dialog crop {shot_name}")
        clip = imaging._compute_dialog_clip(box, width=width, dialog_vh=dialog_vh)
        if clip is None:
            await self.ensure_viewport(width, 760)
            png_bytes = await self.page.screenshot(animations="disabled")
            self.submit_png(png_bytes, output_path)
            return

        png_bytes = await self.page.screenshot(clip=clip, animations="disabled")
        self.submit_png(png_bytes, output_path)


async def _capture_group_tents(
    worker: _WorkerState,
    *,
    preset: fixtures.FixturePreset | None = None,
) -> None:
    """Capture Overview, primary tent (+ optional camera/irrigation crops), and secondary tent."""
    active_preset = preset if preset is not None else fixtures.get_fixture_preset("default")
    primary = active_preset.primary_growbox

    if worker.wants("dashboard-overview") and active_preset.has_multi_tent:
        await worker.navigate(
            "/kraut-control/overview",
            required_tags=("kraut-control-overview-card",),
            wait_for_images=active_preset.has_camera,
        )
        await worker.capture_fitted("dashboard-overview")

    wants_tent = worker.wants("dashboard-tent")
    wants_cam = worker.wants("dashboard-camera") and primary.uses_camera
    wants_irr = worker.wants("dashboard-irrigation") and primary.has_irrigation
    if wants_tent or wants_cam or wants_irr:
        tent_tags: list[str] = []
        if primary.uses_camera:
            tent_tags.append("kraut-control-camera-card")
        if primary.has_irrigation:
            tent_tags.append("kraut-control-irrigation-card")
        if not tent_tags:
            tent_tags.append("kraut-control-status-card")
        await worker.navigate(
            f"/kraut-control/{primary.view_slug}",
            required_tags=tuple(tent_tags),
            wait_for_images=primary.uses_camera,
        )
        if wants_tent:
            await worker.capture_fitted("dashboard-tent")
        if wants_cam:
            await worker.capture_card_crop(
                "kraut-control-camera-card",
                "dashboard-camera",
                include_section=False,
                include_preceding_heading=True,
            )
        if wants_irr:
            await worker.capture_card_crop(
                "kraut-control-irrigation-card",
                "dashboard-irrigation",
                include_section=False,
                include_preceding_heading=True,
            )

    secondary = active_preset.secondary_growbox
    if worker.wants("dashboard-drying") and secondary is not None:
        sec_tags = (
            ("kraut-control-curing-card",)
            if secondary.has_curing
            else ("kraut-control-status-card",)
        )
        await worker.navigate(
            f"/kraut-control/{secondary.view_slug}",
            required_tags=sec_tags,
            wait_for_images=secondary.uses_camera,
        )
        await worker.capture_fitted("dashboard-drying")


async def _capture_group_subviews(
    worker: _WorkerState,
    *,
    entry1_id: str,
    preset: fixtures.FixturePreset | None = None,
) -> None:
    """Capture Journal, Regulated Devices, Lung Room, and Admin Settings Hub."""
    active_preset = preset if preset is not None else fixtures.get_fixture_preset("default")
    primary = active_preset.primary_growbox

    if worker.wants("subview-journal"):
        await worker.navigate(
            f"/kraut-control/{primary.view_slug}-journal",
            required_tags=("kraut-control-journal-card", "kraut-control-run-card"),
            wait_for_images=primary.uses_camera,
        )
        show_all_btn = worker.page.locator('[data-show-all="true"]').first
        if await show_all_btn.count() > 0:
            await show_all_btn.click()
            await _wait_for_view_ready(
                worker.page,
                required_tags=("kraut-control-journal-card", "kraut-control-run-card"),
                wait_for_images=primary.uses_camera,
            )
        await worker.capture_fitted("subview-journal")

    if worker.wants("subview-devices"):
        await worker.navigate(
            f"/kraut-control/{primary.view_slug}-devices",
            required_tags=("kraut-control-actuators-card",),
        )
        await worker.capture_fitted("subview-devices")

    if worker.wants("dashboard-lung-room") and active_preset.has_lung_room:
        await worker.navigate(
            "/kraut-control/lung-rooms",
            required_tags=(
                "kraut-control-status-card",
                "kraut-control-actuators-card",
                "kraut-control-climate-chart-card",
            ),
        )
        await worker.capture_fitted("dashboard-lung-room")

    if worker.wants("dashboard-settings"):
        await worker.navigate(
            "/kraut-control/settings",
            required_tags=("kraut-control-settings-card",),
        )
        scope_sel = worker.page.locator("[data-scope-select]").first
        if await scope_sel.count() > 0:
            await scope_sel.select_option(entry1_id)
            await _wait_for_paint(worker.page)
        climate_tab = worker.page.locator('[data-nav-tab="group:climate_vpd"]').first
        if await climate_tab.count() > 0:
            await climate_tab.click()
            await _wait_for_view_ready(
                worker.page,
                scope_tags=("kraut-control-settings-card",),
            )
        await worker.capture_fitted(
            "dashboard-settings",
            scope_tags=("kraut-control-settings-card",),
            leaf_selectors=(
                "ha-card",
                ".sh-rail",
                ".sh-detail",
                ".sh-group",
                ".sh-inactive-block",
                ".sh-hardware-block",
                ".sh-unconfigured",
            ),
        )


@dataclass(slots=True)
class _AiCheckGate:
    """Serialize AI Grow Check calls across parallel themes honoring backend 2s cooldown."""

    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    last_started: float | None = None
    min_interval_s: float = 2.2

    async def acquire_slot(self) -> None:
        if self.last_started is not None:
            wait_s = self.min_interval_s - (time.monotonic() - self.last_started)
            if wait_s > 0.0:
                await asyncio.sleep(wait_s)
        self.last_started = time.monotonic()


async def _capture_ai_check_tab(worker: _WorkerState, ai_gate: _AiCheckGate) -> None:
    await worker.page.locator("#tab-ai_check").first.click()
    await worker.page.locator(".ai-workspace").first.wait_for(timeout=15000)
    await worker.page.locator('[data-ai-chip="climate"]').first.click()
    # Backend enforces single-flight + 2.0s cooldown per growbox (AI_MIN_REQUEST_INTERVAL_SECONDS).
    async with ai_gate.lock:
        await ai_gate.acquire_slot()
        await worker.page.locator("#btn-run-ai").first.click()
        await worker.page.locator(".ai-result-box .ai-md").first.wait_for(timeout=15000)
    await _wait_for_view_ready(
        worker.page,
        scope_tags=("kraut-control-field-guide-card",),
    )
    await worker.capture_fitted(
        "field-guide-ai-check",
        scope_tags=("kraut-control-field-guide-card",),
        leaf_selectors=("ha-card", ".fg-footer", ".fg-support"),
    )


async def _capture_group_field_guide(
    worker: _WorkerState,
    *,
    ai_gate: _AiCheckGate,
    preset: fixtures.FixturePreset | None = None,
) -> None:
    """Capture all selected Interactive Field Guide tabs + AI Grow Check on one page."""
    active_preset = preset if preset is not None else fixtures.get_fixture_preset("default")
    tabs: tuple[tuple[str, str], ...] = (
        ("tab-diagnostics", "field-guide-diagnostics"),
        ("tab-calculators", "field-guide-calculators"),
        ("tab-targets", "field-guide-targets"),
        ("tab-chapters", "field-guide-handbook"),
        ("tab-setup", "field-guide-setup"),
    )
    wants_ai = worker.wants("field-guide-ai-check") and active_preset.has_ai_task
    if not wants_ai and not any(worker.wants(name) for _, name in tabs):
        return

    await worker.navigate(
        "/kraut-control/field-guide",
        required_tags=("kraut-control-field-guide-card",),
    )
    await worker.page.locator("#tab-diagnostics").first.wait_for(timeout=20000)

    # Stagger Light (AI first) vs Dark (AI last) so the backend 2s cooldown overlaps
    # naturally with the 5 other Field Guide tabs instead of adding idle wait time.
    if wants_ai and worker.mode == "light":
        await _capture_ai_check_tab(worker, ai_gate)

    for tab_id, shot_name in tabs:
        if not worker.wants(shot_name):
            continue
        await worker.page.locator(f"#{tab_id}").first.click()
        await _wait_for_view_ready(
            worker.page,
            scope_tags=("kraut-control-field-guide-card",),
        )
        await worker.capture_fitted(
            shot_name,
            scope_tags=("kraut-control-field-guide-card",),
            leaf_selectors=("ha-card", ".fg-footer", ".fg-support"),
        )

    if wants_ai and worker.mode != "light":
        await _capture_ai_check_tab(worker, ai_gate)


async def _capture_group_config(
    worker: _WorkerState,
    *,
    device_map: dict[str, str],
    preset: fixtures.FixturePreset | None = None,
) -> None:
    """Capture Device pages, Integration Overview, and Setup Step 1 dialog without double load."""
    active_preset = preset if preset is not None else fixtures.get_fixture_preset("default")
    primary_name = active_preset.primary_growbox.name
    for dev_name, shot_name, max_h in (
        (primary_name, "device-growbox", MEASURE_HEIGHT),
        ("Coco Drip Zone", "device-irrigation-zone", 1800),
    ):
        if not worker.wants(shot_name):
            continue
        dev_id = device_map.get(dev_name)
        if not dev_id:
            continue
        await worker.navigate(
            f"/config/devices/device/{dev_id}",
            scope_tags=("ha-config-device-page",),
            required_text=dev_name,
        )
        await worker.capture_fitted(
            shot_name,
            scope_tags=("ha-config-device-page",),
            leaf_selectors=("ha-card", "ha-device-entities-card"),
            max_height=max_h,
        )

    wants_overview = worker.wants("integration-overview")
    wants_setup = worker.wants("setup-step1")
    if not (wants_overview or wants_setup):
        return

    await worker.navigate(
        "/config/integrations/integration/kraut_control",
        scope_tags=("ha-config-integration-page",),
        required_text="Add Lung Room",
    )
    if wants_overview:
        await worker.capture_fitted(
            "integration-overview",
            scope_tags=("ha-config-integration-page",),
            leaf_selectors=("ha-card", "ha-expansion-panel", "ha-config-entry-row"),
        )

    if wants_setup:
        await worker.ensure_viewport(WIDTH_DIALOG, 1400)
        add_btn = (
            worker.page.get_by_role("button", name="Add service")
            .or_(worker.page.get_by_role("button", name="Add device"))
            .or_(worker.page.get_by_role("button", name="Add entry"))
            .or_(worker.page.get_by_role("button", name="Add hub"))
        )
        await add_btn.first.click()
        await worker.page.get_by_text("Tent temperature sensor").first.wait_for(timeout=15000)
        name_input = worker.page.locator('input[name="name"]').first
        try:
            if await name_input.is_visible(timeout=2000):
                await name_input.fill("Flower Tent 2")
                await _wait_for_paint(worker.page)
        except Exception:  # noqa: BLE001  # Playwright timeout/error inherits from Exception.
            pass
        await worker.capture_dialog_crop("setup-step1")


async def _capture_responsive_views(
    worker: _WorkerState,
    *,
    preset: fixtures.FixturePreset,
    responsive_dir: Path,
    entry1_id: str,
    breakpoints: tuple[tuple[str, int], ...],
    views: tuple[fixtures.ResponsiveViewSpec, ...],
) -> list[imaging.OverflowCheckResult]:
    """Capture responsive views across ``breakpoints`` and probe horizontal overflow."""
    await asyncio.to_thread(responsive_dir.mkdir, parents=True, exist_ok=True)

    results: list[imaging.OverflowCheckResult] = []
    total_cards = 0
    overflow_count = 0

    for bp_label, width in breakpoints:
        for view in views:
            await worker.navigate(
                view.rel_url,
                width=width,
                height=RESPONSIVE_MEASURE_HEIGHT,
                scope_tags=view.scope_tags,
                required_tags=view.required_tags,
                wait_for_images=view.wait_for_images,
            )
            if view.slug == "settings":
                scope_sel = worker.page.locator("[data-scope-select]").first
                if await scope_sel.count() > 0:
                    await scope_sel.select_option(entry1_id)
                    await _wait_for_paint(worker.page)

            raw_overflow = await worker.page.evaluate(
                imaging._OVERFLOW_CHECK_JS, list(fixtures.KRAUT_CONTROL_CARD_TAGS)
            )
            label = f"{bp_label}/{view.slug} ({worker.mode}, fixture={preset.name})"
            report = imaging.evaluate_overflow_report(raw_overflow, label=label)
            results.append(report)
            total_cards += report.checked_cards
            if report.checked_cards == 0:
                print(
                    f"WARNING: responsive overflow check found 0 KrautControl cards on {label}",
                    file=sys.stderr,
                )
            if report.has_overflow:
                overflow_count += len(report.offenders)
                print(
                    f"WARNING: horizontal overflow on {label}: {list(report.offenders)}",
                    file=sys.stderr,
                )

            leaf_selectors: tuple[str, ...] = (
                (
                    "ha-card",
                    ".sh-rail",
                    ".sh-detail",
                    ".sh-group",
                    ".sh-inactive-block",
                    ".sh-hardware-block",
                    ".sh-unconfigured",
                )
                if view.slug == "settings"
                else ("ha-card", "hui-card", "hui-grid-section", ".fg-footer", ".fg-support")
            )
            await worker.capture_fitted(
                f"{bp_label}-{view.slug}",
                width=width,
                scope_tags=view.scope_tags,
                leaf_selectors=leaf_selectors,
                min_height=640,
                max_height=RESPONSIVE_MEASURE_HEIGHT,
                target_path=responsive_dir / f"{bp_label}-{view.slug}-{worker.mode}.webp",
            )

    print(
        f"Responsive overflow audit ({worker.mode}, fixture={preset.name}): "
        f"checked {total_cards} KrautControl card(s) across {len(results)} view(s), "
        f"{overflow_count} overflow(s)"
    )
    return results


async def _create_theme_context(
    browser: _PlaywrightBrowser,
    tokens: seeding._TokenBundle,
    *,
    dark: bool,
    base_url: str | None = None,
) -> _PlaywrightContext:
    ctx = await browser.new_context(
        viewport={"width": WIDTH_WIDE, "height": MEASURE_HEIGHT},
        device_scale_factor=1,
        color_scheme="dark" if dark else "light",
        reduced_motion="reduce",
        timezone_id=seeding.DEMO_TIMEZONE,
        locale="en-US",
    )
    try:
        await _inject_auth(ctx, tokens, dark=dark, base_url=base_url)
    except BaseException:
        await ctx.close()
        raise
    return ctx


def _select_group_tasks(
    selected: set[str],
    *,
    entry1_id: str,
    device_map: dict[str, str],
    ai_gate: _AiCheckGate,
    preset: fixtures.FixturePreset | None = None,
) -> list[_GroupTask]:
    """Build capture group coroutines only for groups that contain at least one selected shot."""
    tasks: list[_GroupTask] = []
    if not selected.isdisjoint(_GROUP_TENTS_SHOTS):
        tasks.append(partial(_capture_group_tents, preset=preset))
    if not selected.isdisjoint(_GROUP_SUBVIEWS_SHOTS):
        tasks.append(partial(_capture_group_subviews, entry1_id=entry1_id, preset=preset))
    if not selected.isdisjoint(_GROUP_FIELD_GUIDE_SHOTS):
        tasks.append(partial(_capture_group_field_guide, ai_gate=ai_gate, preset=preset))
    if not selected.isdisjoint(_GROUP_CONFIG_SHOTS):
        tasks.append(partial(_capture_group_config, device_map=device_map, preset=preset))
    return tasks


async def _capture_theme_parallel(
    context: _PlaywrightContext,
    *,
    mode: str,
    entry1_id: str,
    device_map: dict[str, str],
    selected: set[str],
    workers_per_theme: int,
    submit_png: _PngSubmitter,
    ai_gate: _AiCheckGate,
    out_dir: Path | None = None,
    preset: fixtures.FixturePreset | None = None,
    responsive_dir: Path | None = None,
    breakpoints: tuple[tuple[str, int], ...] | None = None,
    responsive_views: tuple[fixtures.ResponsiveViewSpec, ...] | None = None,
    base_url: str | None = None,
) -> list[imaging.OverflowCheckResult]:
    """Run selected desktop view groups and optional responsive sweep for one theme."""
    effective_base_url = seeding.BASE_URL if base_url is None else base_url
    group_tasks = (
        _select_group_tasks(
            selected,
            entry1_id=entry1_id,
            device_map=device_map,
            ai_gate=ai_gate,
            preset=preset,
        )
        if out_dir is not None or responsive_dir is None
        else []
    )
    overflow_results: list[imaging.OverflowCheckResult] = []

    if group_tasks:
        queue: asyncio.Queue[_GroupTask] = asyncio.Queue()
        for task_fn in group_tasks:
            queue.put_nowait(task_fn)

        async def _run_worker() -> None:
            page = await context.new_page()
            try:
                # Pin Date.now() / new Date() in Chromium without freezing timers or WS heartbeats.
                await page.clock.set_fixed_time(seeding.DEMO_FIXED_NOW)
                worker = _WorkerState(
                    page=page,
                    mode=mode,
                    selected=selected,
                    submit_png=submit_png,
                    out_dir=out_dir,
                    base_url=effective_base_url,
                )
                while True:
                    try:
                        task_fn = queue.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                    await task_fn(worker)
            finally:
                await page.close()

        num_pages = max(1, min(workers_per_theme, len(group_tasks)))
        await asyncio.gather(*(_run_worker() for _ in range(num_pages)))

    if responsive_dir is not None:
        active_preset = preset if preset is not None else fixtures.get_fixture_preset("default")
        active_breakpoints = (
            breakpoints if breakpoints is not None else fixtures.RESPONSIVE_BREAKPOINTS
        )
        active_views = (
            responsive_views
            if responsive_views is not None
            else fixtures.responsive_views_for_preset(active_preset)
        )
        page = await context.new_page()
        try:
            await page.clock.set_fixed_time(seeding.DEMO_FIXED_NOW)
            worker = _WorkerState(
                page=page,
                mode=mode,
                selected=set(),
                submit_png=submit_png,
                out_dir=out_dir,
                base_url=effective_base_url,
            )
            overflow_results = await _capture_responsive_views(
                worker,
                preset=active_preset,
                responsive_dir=responsive_dir,
                entry1_id=entry1_id,
                breakpoints=active_breakpoints,
                views=active_views,
            )
        finally:
            await page.close()

    return overflow_results


async def _capture_all_async(
    contexts: Mapping[str, _PlaywrightContext],
    *,
    entry1_id: str,
    device_map: dict[str, str],
    selected: set[str],
    workers_per_theme: int,
    image_executor: ProcessPoolExecutor,
    out_dir: Path | None = None,
    preset: fixtures.FixturePreset | None = None,
    responsive_dir: Path | None = None,
    breakpoints: tuple[tuple[str, int], ...] | None = None,
    responsive_views: tuple[fixtures.ResponsiveViewSpec, ...] | None = None,
    fail_on_overflow: bool = False,
    base_url: str | None = None,
) -> tuple[float, float]:
    """Capture selected themes in parallel while pipelining lossless WebP encoding."""
    effective_out_dir = OUTPUT_DIR if (out_dir is None and responsive_dir is None) else out_dir
    if effective_out_dir is not None:
        await asyncio.to_thread(effective_out_dir.mkdir, parents=True, exist_ok=True)
        await asyncio.to_thread(imaging._ensure_existing_directory, effective_out_dir)
    if responsive_dir is not None:
        await asyncio.to_thread(responsive_dir.mkdir, parents=True, exist_ok=True)
        await asyncio.to_thread(imaging._ensure_existing_directory, responsive_dir)

    futures: list[Future[imaging._EncodeResult]] = []

    def _submit(png_bytes: bytes, path: Path) -> None:
        futures.append(
            image_executor.submit(imaging._encode_webp_and_audit_worker, png_bytes, str(path))
        )

    t_cap_start = time.monotonic()
    theme_names = ", ".join(contexts.keys())
    print(
        f"Capturing {len(selected)} desktop view(s)"
        f"{' + responsive matrix' if responsive_dir is not None else ''} "
        f"in {theme_names} mode ({workers_per_theme} worker page(s)/theme)..."
    )
    ai_gate = _AiCheckGate()
    try:
        per_theme_overflows = await asyncio.gather(
            *(
                _capture_theme_parallel(
                    ctx,
                    mode=mode,
                    entry1_id=entry1_id,
                    device_map=device_map,
                    selected=selected,
                    workers_per_theme=workers_per_theme,
                    submit_png=_submit,
                    ai_gate=ai_gate,
                    out_dir=effective_out_dir,
                    preset=preset,
                    responsive_dir=responsive_dir,
                    breakpoints=breakpoints,
                    responsive_views=responsive_views,
                    base_url=base_url,
                )
                for mode, ctx in contexts.items()
            )
        )
        capture_elapsed = time.monotonic() - t_cap_start

        t_opt_wait = time.monotonic()
        results = [await asyncio.to_thread(fut.result) for fut in futures]
        opt_wait_elapsed = time.monotonic() - t_opt_wait
    except BaseException:
        for fut in futures:
            fut.cancel()
        raise
    imaging._report_optimization_and_audit(results)

    if fail_on_overflow:
        offending = [
            f"{item.label}: {', '.join(item.offenders)}"
            for theme_list in per_theme_overflows
            for item in theme_list
            if item.has_overflow
        ]
        if offending:
            raise RuntimeError(
                f"Responsive horizontal overflow detected in {len(offending)} view(s): "
                + "; ".join(offending)
            )
    return capture_elapsed, opt_wait_elapsed


async def _close_browser_resources(
    browser: _PlaywrightBrowser | None,
    contexts: Mapping[str, _PlaywrightContext],
    *,
    suppress_errors: bool = False,
) -> None:
    """Close every created Playwright context and browser without leaving Chromium orphaned."""
    first_error: Exception | None = None
    for ctx in contexts.values():
        try:
            await ctx.close()
        except Exception as exc:  # noqa: BLE001  # Playwright close errors inherit from Exception.
            if first_error is None:
                first_error = exc
    if browser is not None:
        try:
            await browser.close()
        except Exception as exc:  # noqa: BLE001  # Playwright close errors inherit from Exception.
            if first_error is None:
                first_error = exc
    if first_error is not None and not suppress_errors:
        raise first_error


async def _run_full_demo_setup(
    client: seeding._DemoClient,
    *,
    demo_dir: Path | None,
) -> tuple[str, float]:
    """Run the canonical Flower Tent 1 + camera + AI setup and start the bounded pulse."""
    print("Waiting for mock entities...")
    await seeding._wait_for_entities(client, list(_DEFAULT_MOCK_ENTITY_IDS))
    print("Creating demo hops camera & offline AI advisor...")
    camera_entity_id, _ = await asyncio.gather(
        seeding._create_demo_camera(client)
        if demo_dir is None
        else seeding._create_demo_camera(client, demo_dir=demo_dir),
        seeding._create_demo_ai_task(client),
    )
    print("Configuring Flower Tent 1 & seeding 95-day (Flower Day 59) run history...")
    entry1_id: str = await seeding._create_tent_1_entry(client, camera_entity_id=camera_entity_id)
    await seeding._wait_for_populated_states(
        client,
        [
            "sensor.flower_tent_1_leaf_vpd",
            "sensor.coco_drip_zone_irrigation_status",
        ],
    )
    if demo_dir is None:
        await seeding._seed_multi_phase_run_history(client, entry1_id, camera_entity_id)
    else:
        await seeding._seed_multi_phase_run_history(
            client, entry1_id, camera_entity_id, demo_dir=demo_dir
        )
    await seeding._wait_for_populated_states(
        client,
        [
            "sensor.flower_tent_1_leaf_vpd",
            "sensor.coco_drip_zone_irrigation_status",
        ],
    )
    await seeding._run_tending_buttons(client)

    # Start the real 12s bounded irrigation pulse early and overlap remaining setup + browser launch.
    await client.http_json(
        "POST",
        "/api/services/button/press",
        {"entity_id": "button.coco_drip_zone_water_now_bounded_pulse"},
    )
    return entry1_id, time.monotonic()


async def _run_demo_session(
    *,
    selected: set[str],
    themes: tuple[tuple[str, bool], ...],
    workers_per_theme: int,
    t_total_start: float,
    check_process: Callable[[], int | None] | None = None,
    demo_dir: Path | None = None,
    preset: fixtures.FixturePreset | None = None,
    out_dir: Path | None = None,
    responsive_dir: Path | None = None,
    breakpoints: tuple[tuple[str, int], ...] | None = None,
    responsive_views: tuple[fixtures.ResponsiveViewSpec, ...] | None = None,
    fail_on_overflow: bool = False,
    base_url: str | None = None,
) -> None:
    active_preset = preset if preset is not None else fixtures.get_fixture_preset("default")
    effective_base_url = seeding.BASE_URL if base_url is None else base_url

    timeout = aiohttp.ClientTimeout(total=30)
    connector = aiohttp.TCPConnector(limit=16)
    async with aiohttp.ClientSession(timeout=timeout, connector=connector) as session:
        client = seeding._DemoClient(session=session, base_url=effective_base_url)
        try:
            print(f"Starting local Home Assistant demo instance (fixture={active_preset.name})...")
            await seeding._wait_for_ha(client, timeout_s=90.0, check_process=check_process)
            t_ha_ready = time.monotonic()

            print("Completing onboarding...")
            tokens = await seeding._complete_onboarding(client)

            entry1_id: str
            pulse_started: float | None = None
            if active_preset.seed_full_demo_history:
                entry1_id, pulse_started = await _run_full_demo_setup(client, demo_dir=demo_dir)
            else:
                print(f"Waiting for mock entities for fixture {active_preset.name!r}...")
                await seeding._wait_for_entities(client, list(active_preset.required_mock_entities))

            pw_factory = _load_async_playwright()
            async with pw_factory() as pw:
                with imaging._create_image_executor() as image_executor:
                    browser: _PlaywrightBrowser | None = None
                    contexts: dict[str, _PlaywrightContext] = {}

                    async def _launch_browser_and_contexts() -> None:
                        nonlocal browser
                        browser = await pw.chromium.launch(headless=True)
                        for mode, dark in themes:
                            contexts[mode] = await _create_theme_context(
                                browser, tokens, dark=dark, base_url=client.base_url
                            )

                    succeeded = False
                    try:
                        if active_preset.seed_full_demo_history:
                            assert pulse_started is not None
                            overlapped_coro = (
                                seeding._run_overlapped_demo_setup(client)
                                if demo_dir is None
                                else seeding._run_overlapped_demo_setup(client, demo_dir=demo_dir)
                            )
                            _, device_map, _ = await asyncio.gather(
                                seeding._run_bounded_irrigation_pulse(client, pulse_started),
                                overlapped_coro,
                                _launch_browser_and_contexts(),
                            )
                            await seeding._wait_for_populated_states(
                                client,
                                [
                                    "sensor.flower_tent_1_leaf_vpd",
                                    "sensor.drying_tent_60_60_canopy_temperature",
                                    "sensor.drying_tent_60_60_leaf_vpd",
                                ],
                            )
                        else:
                            (entry1_id, device_map), _ = await asyncio.gather(
                                seeding._seed_fixture_entries(
                                    client, active_preset, demo_dir=demo_dir
                                ),
                                _launch_browser_and_contexts(),
                            )

                        if demo_dir is None and active_preset.name == "default":
                            await seeding._wait_for_recorder_ready()
                            print("Seeding 24h Recorder history for sparkline graphs...")
                            await asyncio.to_thread(seeding._seed_recorder_history)
                        else:
                            await seeding._wait_for_recorder_ready(
                                demo_dir=demo_dir, preset=active_preset
                            )
                            print("Seeding 24h Recorder history for sparkline graphs...")
                            await asyncio.to_thread(
                                seeding._seed_recorder_history, demo_dir, preset=active_preset
                            )
                        t_seed_done = time.monotonic()

                        capture_s, opt_wait_s = await _capture_all_async(
                            contexts,
                            entry1_id=entry1_id,
                            device_map=device_map,
                            selected=selected,
                            workers_per_theme=workers_per_theme,
                            image_executor=image_executor,
                            out_dir=out_dir,
                            preset=active_preset,
                            responsive_dir=responsive_dir,
                            breakpoints=breakpoints,
                            responsive_views=responsive_views,
                            fail_on_overflow=fail_on_overflow,
                            base_url=client.base_url,
                        )
                        succeeded = True
                    finally:
                        await _close_browser_resources(
                            browser, contexts, suppress_errors=not succeeded
                        )

            total_s = time.monotonic() - t_total_start
            print(
                f"Timings: HA boot {t_ha_ready - t_total_start:.1f}s | "
                f"seeding {t_seed_done - t_ha_ready:.1f}s | "
                f"capture {capture_s:.1f}s | "
                f"WebP wait {opt_wait_s:.1f}s | "
                f"total {total_s:.1f}s"
            )
            saved_targets = [
                str(p)
                for p in (
                    out_dir if (out_dir is not None or responsive_dir is None) else None,
                    responsive_dir,
                )
                if p is not None
            ]
            target_label = ", ".join(saved_targets) if saved_targets else str(OUTPUT_DIR)
            print(f"Done! Screenshots saved to {target_label}")
        finally:
            await client.close()


class _FixtureSelectAction(argparse.Action):
    """Allow either ``--fixture`` or ``--fixtures`` with last-flag-wins CLI precedence."""

    def __call__(
        self,
        parser: argparse.ArgumentParser,
        namespace: argparse.Namespace,
        values: object,
        option_string: str | None = None,
    ) -> None:
        raw_val = str(values)
        if option_string == "--fixture":
            setattr(namespace, "fixture", raw_val)
            setattr(namespace, "fixtures", None)
            setattr(namespace, "fixture_selection", [raw_val])
        else:
            setattr(namespace, "fixtures", raw_val)
            setattr(namespace, "fixture_selection", [raw_val])


class _CliArgs(argparse.Namespace):
    """Typed CLI namespace for :func:`_parse_args`."""

    optimize_only: bool = False
    workers: int = DEFAULT_WORKERS_PER_THEME
    theme: str = "both"
    only: list[str]
    fixture: str = "default"
    fixtures: str | None = None
    fixture_selection: list[str]
    out_dir: Path | None = None
    responsive_dir: Path | None = None
    breakpoints: str | None = None
    views: list[str]
    responsive_only: bool = False
    fail_on_overflow: bool = False
    run_demo_hass: list[str] | None = None

    def __init__(self) -> None:
        super().__init__()
        self.only = []
        self.views = []
        self.fixture_selection = ["default"]


def _build_arg_parser() -> argparse.ArgumentParser:
    """Build a strict CLI argument parser with prefix abbreviation disabled."""
    fixture_names = fixtures.FIXTURE_PRESET_NAMES
    bp_matrix = fixtures.RESPONSIVE_BREAKPOINTS
    view_slugs = fixtures.RESPONSIVE_VIEW_SLUGS

    parser = argparse.ArgumentParser(
        description=(
            "Generate deterministic KrautControl README and responsive debug screenshots "
            "via local HA + Playwright."
        ),
        allow_abbrev=False,
    )
    parser.add_argument(
        "--fixture",
        action=_FixtureSelectAction,
        default="default",
        help=(
            f"Single equipment-level fixture preset (default: default; "
            f"valid: {', '.join(fixture_names)})."
        ),
    )
    parser.add_argument(
        "--fixtures",
        action=_FixtureSelectAction,
        default=None,
        help=(
            "Comma-separated list of fixture presets for debug sweeps "
            f"(e.g. minimal,basic,degraded,full; valid: {', '.join(fixture_names)})."
        ),
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=None,
        help="Optional desktop output directory (defaults to docs/images/screenshots for default).",
    )
    parser.add_argument(
        "--responsive-dir",
        type=Path,
        default=None,
        help=(
            "Optional output directory for responsive mobile/tablet/desktop screenshots "
            "(never inside docs/images/screenshots/)."
        ),
    )
    parser.add_argument(
        "--breakpoints",
        type=str,
        default=None,
        help=(
            "Comma-separated responsive breakpoint labels or pixel widths "
            f"(valid: {', '.join(label for label, _ in bp_matrix)})."
        ),
    )
    parser.add_argument(
        "--views",
        action="append",
        default=[],
        help=(
            "Restrict responsive capture to matching view slugs (repeatable or comma-separated; "
            f"valid: {', '.join(view_slugs)})."
        ),
    )
    parser.add_argument(
        "--responsive-only",
        action="store_true",
        help="Skip desktop README screenshots and only capture into --responsive-dir.",
    )
    parser.add_argument(
        "--fail-on-overflow",
        action="store_true",
        help="Exit non-zero if responsive overflow checks detect horizontal card/page overflow.",
    )
    parser.add_argument(
        "--optimize-only",
        action="store_true",
        help="Losslessly re-optimize existing light/dark WebPs and run framing audit without HA.",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=DEFAULT_WORKERS_PER_THEME,
        help=f"Parallel Playwright worker pages per theme (default: {DEFAULT_WORKERS_PER_THEME}).",
    )
    parser.add_argument(
        "--theme",
        choices=("both", "light", "dark"),
        default="both",
        help="Theme(s) to capture (default: both).",
    )
    parser.add_argument(
        "--only",
        action="append",
        default=[],
        help=(
            "Restrict desktop capture to matching screenshot base names (glob or substring, "
            "repeatable or comma-separated, e.g. --only dashboard-tent --only 'field-guide-*')."
        ),
    )
    parser.add_argument(
        "--run-demo-hass",
        nargs=2,
        metavar=("CONFIG_DIR", "ISO_TIMESTAMP"),
        help=argparse.SUPPRESS,
    )
    return parser


def _parse_args(argv: Sequence[str] | None = None) -> _CliArgs:
    parser = _build_arg_parser()
    return parser.parse_args(argv, namespace=_CliArgs())


def _clamp_workers(raw_workers: int) -> int:
    """Clamp requested parallel Playwright pages per theme to ``[1, 6]``."""
    return max(MIN_WORKERS_PER_THEME, min(MAX_WORKERS_PER_THEME, int(raw_workers)))


def _resolve_themes(theme: str) -> tuple[tuple[str, bool], ...]:
    """Map CLI ``--theme`` selection to ordered ``(mode, dark)`` pairs."""
    if theme == "both":
        return (("light", False), ("dark", True))
    if theme in {"light", "dark"}:
        return ((theme, theme == "dark"),)
    raise ValueError(f"Unsupported theme: {theme!r}")


def _resolve_selected_shots(only_filters: Sequence[str]) -> set[str]:
    if not only_filters:
        return set(ALL_SHOT_NAMES)
    patterns = [part.strip() for raw in only_filters for part in raw.split(",") if part.strip()]
    if not patterns:
        return set(ALL_SHOT_NAMES)
    matched = {
        name
        for name in ALL_SHOT_NAMES
        if any(fnmatch.fnmatch(name, pat) or pat in name for pat in patterns)
    }
    if not matched:
        raise ValueError(
            f"--only patterns {patterns!r} matched no screenshots. "
            f"Valid names: {', '.join(ALL_SHOT_NAMES)}"
        )
    return matched


def _resolve_cli_run_plan(
    args: _CliArgs,
) -> tuple[
    tuple[fixtures.FixturePreset, ...],
    Path | None,
    Path | None,
    set[str],
    tuple[tuple[str, int], ...],
    dict[str, tuple[fixtures.ResponsiveViewSpec, ...]],
]:
    """Validate CLI flag combinations, fixture presets, output paths, and responsive views."""
    presets = fixtures.resolve_fixture_presets(args.fixture_selection)
    fixture_names = tuple(preset.name for preset in presets)
    out_dir, responsive_dir = imaging._validate_output_paths(
        fixtures=fixture_names,
        out_dir_arg=args.out_dir,
        responsive_dir_arg=args.responsive_dir,
        responsive_only=args.responsive_only,
        protected_dir=OUTPUT_DIR,
    )
    if args.breakpoints is not None and responsive_dir is None:
        raise ValueError("--breakpoints requires --responsive-dir <dir>")
    if args.views and responsive_dir is None:
        raise ValueError("--views requires --responsive-dir <dir>")
    if args.fail_on_overflow and responsive_dir is None:
        raise ValueError("--fail-on-overflow requires --responsive-dir <dir>")
    if args.responsive_only and args.only:
        raise ValueError("--responsive-only cannot be combined with --only")

    breakpoints = fixtures.resolve_breakpoints(args.breakpoints)
    selected = set() if args.responsive_only else _resolve_selected_shots(args.only)
    views_by_preset: dict[str, tuple[fixtures.ResponsiveViewSpec, ...]] = {}
    if responsive_dir is not None:
        for preset in presets:
            views_by_preset[preset.name] = fixtures.resolve_responsive_views(preset, args.views)
    return presets, out_dir, responsive_dir, selected, breakpoints, views_by_preset


def _run_single_fixture_process(
    *,
    preset: fixtures.FixturePreset,
    selected: set[str],
    themes: tuple[tuple[str, bool], ...],
    workers_per_theme: int,
    out_dir: Path | None,
    responsive_dir: Path | None,
    breakpoints: tuple[tuple[str, int], ...],
    responsive_views: tuple[fixtures.ResponsiveViewSpec, ...] | None,
    fail_on_overflow: bool,
) -> None:
    """Boot an isolated temp-staged HA instance for ``preset`` and execute the capture session."""
    ha_port = seeding.find_available_port("127.0.0.1", seeding.HA_PORT)
    if ha_port != seeding.HA_PORT:
        print(
            f"Port {seeding.HA_PORT} is already in use; "
            f"using port {ha_port} for demo Home Assistant."
        )
    base_url = f"http://127.0.0.1:{ha_port}"
    t_total_start = time.monotonic()
    with tempfile.TemporaryDirectory(prefix=f"kraut-demo-{preset.name}-") as tmp_dir_str:
        demo_dir = Path(tmp_dir_str)
        seeding._prepare_demo_dir(demo_dir, ha_port=ha_port)
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        env["TZ"] = seeding.DEMO_TIMEZONE

        # Stream HA output to a private log file rather than a PIPE so startup never deadlocks.
        log_path = demo_dir / "capture-hass.log"
        log_fh: TextIO | None = None
        proc: subprocess.Popen[str] | None = None
        try:
            log_fh = seeding._open_log_file_safely(log_path)
            proc = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "tools.capture_screenshots",
                    "--run-demo-hass",
                    str(demo_dir),
                    seeding.DEMO_FIXED_NOW.isoformat(),
                ],
                cwd=str(REPO_ROOT),
                stdout=log_fh,
                stderr=subprocess.STDOUT,
                text=True,
                close_fds=True,
                env=env,
            )
            asyncio.run(
                _run_demo_session(
                    selected=selected,
                    themes=themes,
                    workers_per_theme=workers_per_theme,
                    t_total_start=t_total_start,
                    check_process=proc.poll,
                    demo_dir=demo_dir,
                    preset=preset,
                    out_dir=out_dir,
                    responsive_dir=responsive_dir,
                    breakpoints=breakpoints,
                    responsive_views=responsive_views,
                    fail_on_overflow=fail_on_overflow,
                    base_url=base_url,
                )
            )
        except BaseException:
            if log_fh is not None:
                log_fh.flush()
            tail = seeding._read_log_tail(log_path, max_lines=50)
            if tail:
                print("--- Last 50 lines of capture-hass.log ---", file=sys.stderr)
                print("\n".join(tail), file=sys.stderr)
            raise
        finally:
            try:
                if proc is not None:
                    seeding._terminate_process(proc)
            finally:
                if log_fh is not None:
                    log_fh.close()


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for generating or re-optimizing KrautControl screenshots."""
    args = _parse_args(argv)
    if args.run_demo_hass is not None:
        return seeding._run_demo_hass(args.run_demo_hass[0], args.run_demo_hass[1])

    try:
        presets, out_dir, responsive_dir, selected, breakpoints, views_by_preset = (
            _resolve_cli_run_plan(args)
        )
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    if args.optimize_only:
        t0 = time.monotonic()
        if out_dir is not None:
            imaging._optimize_screenshots(out_dir)
        if responsive_dir is not None and responsive_dir != out_dir:
            imaging._optimize_screenshots(responsive_dir)
        print(f"Optimize-only finished in {time.monotonic() - t0:.2f}s")
        return 0

    themes = _resolve_themes(args.theme)
    workers_per_theme = _clamp_workers(args.workers)
    multi_fixture = len(presets) > 1

    for preset in presets:
        fixture_out_dir = (
            (out_dir / preset.name if multi_fixture else out_dir) if out_dir is not None else None
        )
        fixture_resp_dir = (
            (responsive_dir / preset.name if multi_fixture else responsive_dir)
            if responsive_dir is not None
            else None
        )
        _run_single_fixture_process(
            preset=preset,
            selected=selected,
            themes=themes,
            workers_per_theme=workers_per_theme,
            out_dir=fixture_out_dir,
            responsive_dir=fixture_resp_dir,
            breakpoints=breakpoints,
            responsive_views=views_by_preset.get(preset.name),
            fail_on_overflow=args.fail_on_overflow,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
