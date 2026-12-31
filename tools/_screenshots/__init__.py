"""Modular helpers for deterministic KrautControl Home Assistant screenshot capture.

Submodules (``fixtures``, ``imaging``, ``seeding``) are imported directly by callers so
spawned ``ProcessPoolExecutor`` workers importing ``tools._screenshots.imaging`` never
eagerly load ``aiohttp``, ``sqlite3``, or fixture/seeding dependencies.
"""

from __future__ import annotations

__all__: tuple[str, ...] = ()
