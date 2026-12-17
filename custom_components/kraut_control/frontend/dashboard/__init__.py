"""Pure-Python Lovelace ``sections`` dashboard generator for KrautControl (ADR-6)."""

from __future__ import annotations

from .common import status_tile_color
from .guide_context import build_field_guide_payload, build_phase_tip_response
from .views import (
    build_dashboard_config,
    build_section_config,
    build_view_config,
    export_dashboard_yaml,
)

__all__ = [
    "build_dashboard_config",
    "build_field_guide_payload",
    "build_phase_tip_response",
    "build_section_config",
    "build_view_config",
    "export_dashboard_yaml",
    "status_tile_color",
]
