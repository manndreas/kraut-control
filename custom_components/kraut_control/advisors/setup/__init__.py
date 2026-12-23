"""Deterministic setup capability inventory and data-driven hardware upgrade advisor."""

from __future__ import annotations

from .matrix import build_capability_matrix
from .models import (
    ADVISOR_STATUS_BOTTLENECK,
    ADVISOR_STATUS_NONE,
    ADVISOR_STATUS_NOT_NEEDED,
    ADVISOR_STATUS_ROOM_OK,
    IMPORTANCE_CORE,
    IMPORTANCE_HIGH,
    IMPORTANCE_NOT_NEEDED,
    IMPORTANCE_OPTIONAL,
    IMPORTANCE_SITUATIONAL,
    STAGE_FULL,
    STAGE_MONITORING,
    STAGE_PRECISION,
    STAGE_STARTER,
    TIER_CODES,
    CapabilityItem,
    DetailSpec,
    HardwareRecommendation,
    SetupAdvisorReport,
    serialize_setup_advisor_reports,
)
from .recommendations import evaluate_setup_advisor

__all__ = [
    "ADVISOR_STATUS_BOTTLENECK",
    "ADVISOR_STATUS_NONE",
    "ADVISOR_STATUS_NOT_NEEDED",
    "ADVISOR_STATUS_ROOM_OK",
    "IMPORTANCE_CORE",
    "IMPORTANCE_HIGH",
    "IMPORTANCE_NOT_NEEDED",
    "IMPORTANCE_OPTIONAL",
    "IMPORTANCE_SITUATIONAL",
    "STAGE_FULL",
    "STAGE_MONITORING",
    "STAGE_PRECISION",
    "STAGE_STARTER",
    "TIER_CODES",
    "CapabilityItem",
    "DetailSpec",
    "HardwareRecommendation",
    "SetupAdvisorReport",
    "build_capability_matrix",
    "evaluate_setup_advisor",
    "serialize_setup_advisor_reports",
]
