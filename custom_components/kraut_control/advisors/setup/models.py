"""Data models, constants, and localization serializers for the Setup Advisor."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final, cast

from ...const import SETUP_ADVISOR_WARMUP_HOURS
from ...i18n import format_number, normalize_language, t
from ...runs.export_schema import (
    ExportGrowthPhase,
    ExportRecommendationPriority,
    ExportSetupAdvisor,
    ExportSetupAdvisorStatus,
    ExportSetupCapability,
    ExportSetupImportance,
    ExportSetupRecommendation,
    ExportSetupStage,
    ExportSetupTier,
    ExportSetupTierCode,
)
from ..capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
)

TIER_CODES: Final[dict[str, str]] = {
    TIER_NONE: "T0",
    TIER_PASSIVE: "T1",
    TIER_ON_OFF: "T2",
    TIER_STEPPED: "T3",
    TIER_VARIABLE: "T4",
}

IMPORTANCE_CORE: Final = "core"
IMPORTANCE_HIGH: Final = "high"
IMPORTANCE_SITUATIONAL: Final = "situational"
IMPORTANCE_OPTIONAL: Final = "optional"
IMPORTANCE_NOT_NEEDED: Final = "not_needed"

IMPORTANCE_ORDER: Final[dict[str, int]] = {
    IMPORTANCE_CORE: 0,
    IMPORTANCE_HIGH: 1,
    IMPORTANCE_SITUATIONAL: 2,
    IMPORTANCE_OPTIONAL: 3,
    IMPORTANCE_NOT_NEEDED: 4,
}

STAGE_MONITORING: Final = "monitoring"
STAGE_STARTER: Final = "starter"
STAGE_PRECISION: Final = "precision"
STAGE_FULL: Final = "full"

ADVISOR_STATUS_NONE: Final = ""
ADVISOR_STATUS_NOT_NEEDED: Final = "not_needed"
ADVISOR_STATUS_ROOM_OK: Final = "room_ok"
ADVISOR_STATUS_BOTTLENECK: Final = "bottleneck"


@dataclass(frozen=True, slots=True)
class DetailSpec:
    """Language-neutral capability detail fragment resolved via ``i18n.t``."""

    key: str
    params: tuple[tuple[str, Any], ...] = ()
    nested_keys: tuple[tuple[str, str], ...] = ()

    def render(self, lang: str) -> str:
        """Render this detail fragment in ``lang``."""
        kwargs = dict(self.params)
        for param_name, nested_key in self.nested_keys:
            kwargs[param_name] = t(lang, f"advisor.details.{nested_key}")
        return t(lang, f"advisor.details.{self.key}", **kwargs)


@dataclass(frozen=True, slots=True)
class CapabilityItem:
    """One subsystem row in a growbox's hardware capability inventory."""

    key: str
    tier: str
    details: tuple[DetailSpec, ...] = ()
    importance: str = IMPORTANCE_CORE
    advisor_status: str = ADVISOR_STATUS_NONE
    recommendation_code: str | None = None

    @property
    def tier_code(self) -> str:
        """Return compact control tier badge code (``T0``–``T4``)."""
        return TIER_CODES.get(self.tier, "T0")

    def format_detail(self, *, lang: str = "en") -> str:
        """Render localized comma-separated capability details."""
        return ", ".join(part.render(lang) for part in self.details)

    def to_dict(self, *, lang: str = "en") -> ExportSetupCapability:
        """Serialize capability item for JSON exports or frontend display."""
        norm = normalize_language(lang)
        payload: ExportSetupCapability = {
            "subsystem": self.key,
            "label": t(norm, f"advisor.subsystems.{self.key}"),
            "tier": cast(ExportSetupTier, self.tier),
            "tier_code": cast(ExportSetupTierCode, self.tier_code),
            "tier_label": t(norm, f"advisor.tiers.{self.tier}"),
            "importance": cast(ExportSetupImportance, self.importance),
            "importance_label": t(norm, f"advisor.importance.{self.importance}"),
            "advisor_status": cast(ExportSetupAdvisorStatus, self.advisor_status),
            "advisor_status_label": (
                t(norm, f"advisor.row_status.{self.advisor_status}") if self.advisor_status else ""
            ),
            "detail": self.format_detail(lang=norm),
        }
        if self.recommendation_code:
            payload["recommendation_code"] = self.recommendation_code
        return payload


@dataclass(frozen=True, slots=True)
class HardwareRecommendation:
    """One brand-neutral, telemetry-backed hardware upgrade recommendation."""

    code: str
    priority: str
    observed_pct: float | None = None
    observed_hours: float | None = None
    event_count: int | None = None

    def title(self, *, lang: str = "en") -> str:
        """Return localized recommendation title."""
        return t(lang, f"advisor.recommendations.{self.code}.title")

    def reason(self, *, lang: str = "en") -> str:
        """Return localized recommendation rationale."""
        return t(
            lang,
            f"advisor.recommendations.{self.code}.reason",
            pct=format_number(
                self.observed_pct if self.observed_pct is not None else 0.0,
                lang,
                decimals=1,
            ),
            observed=format_number(
                self.observed_hours if self.observed_hours is not None else 0.0,
                lang,
                decimals=0,
            ),
            count=self.event_count if self.event_count is not None else 0,
        )

    def to_dict(self, *, lang: str = "en") -> ExportSetupRecommendation:
        """Serialize recommendation for JSON exports."""
        norm = normalize_language(lang)
        payload: ExportSetupRecommendation = {
            "code": self.code,
            "priority": cast(ExportRecommendationPriority, self.priority),
            "title": self.title(lang=norm),
            "reason": self.reason(lang=norm),
        }
        if self.observed_pct is not None:
            payload["observed_pct"] = self.observed_pct
        return payload


@dataclass(frozen=True, slots=True)
class SetupAdvisorReport:
    """Complete capability matrix plus warmup-gated hardware upgrade recommendations."""

    growbox_name: str
    capabilities: tuple[CapabilityItem, ...]
    recommendations: tuple[HardwareRecommendation, ...]
    observed_hours: float
    warmup_hours: float = SETUP_ADVISOR_WARMUP_HOURS
    setup_stage: str = STAGE_STARTER
    active_phase: str | None = None
    status_entity_id: str | None = None
    entry_id: str = ""

    @property
    def warmup_complete(self) -> bool:
        """Return True once enough tending-free runtime has accumulated for climate advice."""
        return self.observed_hours > 0.0 and self.observed_hours >= self.warmup_hours

    def to_dict(self, *, lang: str = "en") -> ExportSetupAdvisor:
        """Serialize full report for JSON grow-run exports."""
        norm = normalize_language(lang)
        payload: ExportSetupAdvisor = {
            "growbox": self.growbox_name,
            "setup_stage": cast(ExportSetupStage, self.setup_stage),
            "setup_stage_label": t(norm, f"advisor.stages.{self.setup_stage}"),
            "observed_hours": round(self.observed_hours, 1),
            "warmup_hours": self.warmup_hours,
            "warmup_complete": self.warmup_complete,
            "capabilities": [c.to_dict(lang=norm) for c in self.capabilities],
            "recommendations": [r.to_dict(lang=norm) for r in self.recommendations],
        }
        if self.active_phase:
            payload["active_phase"] = cast(ExportGrowthPhase, self.active_phase)
        return payload


def serialize_setup_advisor_reports(
    reports: Sequence[SetupAdvisorReport],
    *,
    locales: Sequence[str] = ("en", "de"),
) -> list[dict[str, Any]]:
    """Serialize setup advisor reports with per-locale strings for frontend cards."""
    norm_locales = tuple(dict.fromkeys(normalize_language(loc) for loc in locales)) or ("en",)
    serialized: list[dict[str, Any]] = []
    for rep in reports:
        entry_payload: dict[str, Any] = {
            "entry_id": rep.entry_id,
            "growbox": rep.growbox_name,
            "setup_stage": rep.setup_stage,
            "observed_hours": round(rep.observed_hours, 1),
            "warmup_hours": rep.warmup_hours,
            "warmup_complete": rep.warmup_complete,
            "i18n": {
                loc: {
                    "setup_stage_label": t(loc, f"advisor.stages.{rep.setup_stage}"),
                    "capabilities": [cap.to_dict(lang=loc) for cap in rep.capabilities],
                    "recommendations": [
                        {
                            "code": rec.code,
                            "priority": rec.priority,
                            "title": rec.title(lang=loc),
                            "reason": rec.reason(lang=loc),
                        }
                        for rec in rep.recommendations
                    ],
                }
                for loc in norm_locales
            },
        }
        if rep.active_phase:
            entry_payload["active_phase"] = rep.active_phase
        if rep.status_entity_id:
            entry_payload["status_entity_id"] = rep.status_entity_id
        serialized.append(entry_payload)
    return serialized
