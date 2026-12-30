"""Data models, constants, and localization serializers for the Setup Advisor."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, NotRequired, TypedDict

from ...coercion import is_strict_int, opt_str, strict_finite_float
from ...const import SETUP_ADVISOR_WARMUP_HOURS
from ...i18n import DEFAULT_LOCALE, format_number, normalize_language, t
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

__all__ = [
    "ADVISOR_STATUS_BOTTLENECK",
    "ADVISOR_STATUS_NONE",
    "ADVISOR_STATUS_NOT_NEEDED",
    "ADVISOR_STATUS_ROOM_OK",
    "IMPORTANCE_CORE",
    "IMPORTANCE_HIGH",
    "IMPORTANCE_NOT_NEEDED",
    "IMPORTANCE_OPTIONAL",
    "IMPORTANCE_ORDER",
    "IMPORTANCE_SITUATIONAL",
    "STAGE_FULL",
    "STAGE_MONITORING",
    "STAGE_PRECISION",
    "STAGE_STARTER",
    "TIER_CODES",
    "CapabilityItem",
    "DetailSpec",
    "HardwareRecommendation",
    "SerializedSetupAdvisorLocale",
    "SerializedSetupAdvisorReport",
    "SerializedSetupRecommendation",
    "SetupAdvisorReport",
    "serialize_setup_advisor_reports",
]

TIER_CODES: Final[Mapping[str, ExportSetupTierCode]] = MappingProxyType(
    {
        TIER_NONE: "T0",
        TIER_PASSIVE: "T1",
        TIER_ON_OFF: "T2",
        TIER_STEPPED: "T3",
        TIER_VARIABLE: "T4",
    }
)

IMPORTANCE_CORE: Final = "core"
IMPORTANCE_HIGH: Final = "high"
IMPORTANCE_SITUATIONAL: Final = "situational"
IMPORTANCE_OPTIONAL: Final = "optional"
IMPORTANCE_NOT_NEEDED: Final = "not_needed"

IMPORTANCE_ORDER: Final[Mapping[str, int]] = MappingProxyType(
    {
        IMPORTANCE_CORE: 0,
        IMPORTANCE_HIGH: 1,
        IMPORTANCE_SITUATIONAL: 2,
        IMPORTANCE_OPTIONAL: 3,
        IMPORTANCE_NOT_NEEDED: 4,
    }
)

STAGE_MONITORING: Final = "monitoring"
STAGE_STARTER: Final = "starter"
STAGE_PRECISION: Final = "precision"
STAGE_FULL: Final = "full"

ADVISOR_STATUS_NONE: Final = ""
ADVISOR_STATUS_NOT_NEEDED: Final = "not_needed"
ADVISOR_STATUS_ROOM_OK: Final = "room_ok"
ADVISOR_STATUS_BOTTLENECK: Final = "bottleneck"

_TIER_VALUES: Final[Mapping[str, ExportSetupTier]] = MappingProxyType(
    {
        TIER_NONE: TIER_NONE,
        TIER_PASSIVE: TIER_PASSIVE,
        TIER_ON_OFF: TIER_ON_OFF,
        TIER_STEPPED: TIER_STEPPED,
        TIER_VARIABLE: TIER_VARIABLE,
    }
)
_IMPORTANCE_VALUES: Final[Mapping[str, ExportSetupImportance]] = MappingProxyType(
    {
        IMPORTANCE_CORE: IMPORTANCE_CORE,
        IMPORTANCE_HIGH: IMPORTANCE_HIGH,
        IMPORTANCE_SITUATIONAL: IMPORTANCE_SITUATIONAL,
        IMPORTANCE_OPTIONAL: IMPORTANCE_OPTIONAL,
        IMPORTANCE_NOT_NEEDED: IMPORTANCE_NOT_NEEDED,
    }
)
_ADVISOR_STATUS_VALUES: Final[Mapping[str, ExportSetupAdvisorStatus]] = MappingProxyType(
    {
        ADVISOR_STATUS_NONE: ADVISOR_STATUS_NONE,
        ADVISOR_STATUS_NOT_NEEDED: ADVISOR_STATUS_NOT_NEEDED,
        ADVISOR_STATUS_ROOM_OK: ADVISOR_STATUS_ROOM_OK,
        ADVISOR_STATUS_BOTTLENECK: ADVISOR_STATUS_BOTTLENECK,
    }
)
_STAGE_VALUES: Final[Mapping[str, ExportSetupStage]] = MappingProxyType(
    {
        STAGE_MONITORING: STAGE_MONITORING,
        STAGE_STARTER: STAGE_STARTER,
        STAGE_PRECISION: STAGE_PRECISION,
        STAGE_FULL: STAGE_FULL,
    }
)
_PRIORITY_VALUES: Final[Mapping[str, ExportRecommendationPriority]] = MappingProxyType(
    {
        "P0": "P0",
        "P1": "P1",
        "P2": "P2",
        "P3": "P3",
        "P4": "P4",
    }
)
_GROWTH_PHASE_VALUES: Final[Mapping[str, ExportGrowthPhase]] = MappingProxyType(
    {
        "propagation": "propagation",
        "seedling": "seedling",
        "early_veg": "early_veg",
        "late_veg": "late_veg",
        "stretch": "stretch",
        "early_flower": "early_flower",
        "late_flower": "late_flower",
        "drying": "drying",
        "curing": "curing",
    }
)


class SerializedSetupRecommendation(TypedDict):
    """Localized hardware recommendation item for frontend Setup Advisor cards."""

    code: str
    priority: ExportRecommendationPriority
    title: str
    reason: str


class SerializedSetupAdvisorLocale(TypedDict):
    """Per-locale Setup Advisor strings embedded in frontend card configs."""

    setup_stage_label: str
    capabilities: list[ExportSetupCapability]
    recommendations: list[SerializedSetupRecommendation]


class SerializedSetupAdvisorReport(TypedDict):
    """Multi-locale Setup Advisor report serialized for Field Guide cards."""

    entry_id: str
    growbox: str
    setup_stage: ExportSetupStage
    observed_hours: float
    warmup_hours: float
    warmup_complete: bool
    i18n: dict[str, SerializedSetupAdvisorLocale]
    active_phase: NotRequired[ExportGrowthPhase]
    status_entity_id: NotRequired[str]


def _sanitize_nonneg_float(value: object, *, default: float = 0.0) -> float:
    """Return a finite non-negative float (excluding bools), normalizing ``-0.0``."""
    num = strict_finite_float(value)
    if num is None:
        return default
    return max(0.0, num) + 0.0


def _sanitize_optional_pct(value: object) -> float | None:
    """Return finite percentage clamped to ``[0.0, 100.0]`` rounded to 0.1, or ``None``."""
    num = strict_finite_float(value)
    if num is None:
        return None
    return round(min(100.0, max(0.0, num)), 1) + 0.0


def _sanitize_nonneg_int(value: object) -> int:
    """Return a non-negative integer (excluding bools), defaulting to ``0``."""
    return max(0, value) if is_strict_int(value) else 0


def _normalize_priority(raw: str) -> ExportRecommendationPriority:
    """Resolve ``raw`` to a schema-valid ``P0``–``P4`` priority, falling back to ``P3``."""
    return _PRIORITY_VALUES.get(raw.strip().upper(), "P3")


def _normalize_phase(raw: str | None) -> ExportGrowthPhase | None:
    """Resolve optional phase string to a schema-valid ``ExportGrowthPhase``."""
    if not raw:
        return None
    return _GROWTH_PHASE_VALUES.get(raw.strip().lower())


@dataclass(frozen=True, slots=True)
class DetailSpec:
    """Language-neutral capability detail fragment resolved via ``i18n.t``."""

    key: str
    params: tuple[tuple[str, object], ...] = ()
    nested_keys: tuple[tuple[str, str], ...] = ()

    def render(self, lang: str | None = "en") -> str:
        """Render this detail fragment in ``lang``."""
        norm = normalize_language(lang)
        kwargs: dict[str, object] = dict(self.params)
        for param_name, nested_key in self.nested_keys:
            kwargs[param_name] = t(norm, f"advisor.details.{nested_key}")
        return t(norm, f"advisor.details.{self.key}", **kwargs)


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
    def tier_code(self) -> ExportSetupTierCode:
        """Return compact control tier badge code (``T0``–``T4``)."""
        return TIER_CODES.get(self.tier, "T0")

    def format_detail(self, *, lang: str | None = "en") -> str:
        """Render localized comma-separated capability details."""
        norm = normalize_language(lang)
        return ", ".join(part.render(norm) for part in self.details)

    def to_dict(self, *, lang: str | None = "en") -> ExportSetupCapability:
        """Serialize capability item for JSON exports or frontend display."""
        norm = normalize_language(lang)
        tier = _TIER_VALUES.get(self.tier, TIER_NONE)
        importance = _IMPORTANCE_VALUES.get(self.importance, IMPORTANCE_OPTIONAL)
        advisor_status = _ADVISOR_STATUS_VALUES.get(self.advisor_status, ADVISOR_STATUS_NONE)
        payload: ExportSetupCapability = {
            "subsystem": self.key,
            "label": t(norm, f"advisor.subsystems.{self.key}"),
            "tier": tier,
            "tier_code": self.tier_code,
            "tier_label": t(norm, f"advisor.tiers.{tier}"),
            "importance": importance,
            "importance_label": t(norm, f"advisor.importance.{importance}"),
            "advisor_status": advisor_status,
            "advisor_status_label": (
                t(norm, f"advisor.row_status.{advisor_status}") if advisor_status else ""
            ),
            "detail": self.format_detail(lang=norm),
        }
        if (rec_code := opt_str(self.recommendation_code)) is not None:
            payload["recommendation_code"] = rec_code
        return payload


@dataclass(frozen=True, slots=True)
class HardwareRecommendation:
    """One brand-neutral, telemetry-backed hardware upgrade recommendation."""

    code: str
    priority: str
    observed_pct: float | None = None
    observed_hours: float | None = None
    event_count: int | None = None

    def title(self, *, lang: str | None = "en") -> str:
        """Return localized recommendation title."""
        return t(normalize_language(lang), f"advisor.recommendations.{self.code}.title")

    def reason(self, *, lang: str | None = "en") -> str:
        """Return localized recommendation rationale."""
        norm = normalize_language(lang)
        pct = _sanitize_optional_pct(self.observed_pct)
        observed = _sanitize_nonneg_float(self.observed_hours)
        count = _sanitize_nonneg_int(self.event_count)
        return t(
            norm,
            f"advisor.recommendations.{self.code}.reason",
            pct=format_number(pct if pct is not None else 0.0, norm, decimals=1),
            observed=format_number(observed, norm, decimals=0),
            count=count,
        )

    def to_dict(self, *, lang: str | None = "en") -> ExportSetupRecommendation:
        """Serialize recommendation for JSON exports."""
        norm = normalize_language(lang)
        payload: ExportSetupRecommendation = {
            "code": self.code,
            "priority": _normalize_priority(self.priority),
            "title": self.title(lang=norm),
            "reason": self.reason(lang=norm),
        }
        if (pct := _sanitize_optional_pct(self.observed_pct)) is not None:
            payload["observed_pct"] = pct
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

    def _sanitized_hours(self) -> tuple[float, float]:
        """Return sanitized ``(observed_hours, warmup_hours)``."""
        return (
            _sanitize_nonneg_float(self.observed_hours),
            _sanitize_nonneg_float(self.warmup_hours, default=SETUP_ADVISOR_WARMUP_HOURS),
        )

    @property
    def warmup_complete(self) -> bool:
        """Return True once enough tending-free runtime has accumulated for climate advice."""
        observed, warmup = self._sanitized_hours()
        return observed > 0.0 and observed >= warmup

    def to_dict(self, *, lang: str | None = "en") -> ExportSetupAdvisor:
        """Serialize full report for JSON grow-run exports."""
        norm = normalize_language(lang)
        stage = _STAGE_VALUES.get(self.setup_stage, STAGE_MONITORING)
        observed, warmup = self._sanitized_hours()
        payload: ExportSetupAdvisor = {
            "growbox": self.growbox_name,
            "setup_stage": stage,
            "setup_stage_label": t(norm, f"advisor.stages.{stage}"),
            "observed_hours": round(observed, 1) + 0.0,
            "warmup_hours": warmup,
            "warmup_complete": observed > 0.0 and observed >= warmup,
            "capabilities": [c.to_dict(lang=norm) for c in self.capabilities],
            "recommendations": [r.to_dict(lang=norm) for r in self.recommendations],
        }
        if (phase := _normalize_phase(self.active_phase)) is not None:
            payload["active_phase"] = phase
        return payload


def serialize_setup_advisor_reports(
    reports: Sequence[SetupAdvisorReport],
    *,
    locales: Sequence[str | None] = ("en", "de"),
) -> list[SerializedSetupAdvisorReport]:
    """Serialize setup advisor reports with per-locale strings for frontend cards."""
    raw_locales: Sequence[str | None] = (locales,) if isinstance(locales, str) else locales
    norm_locales = tuple(dict.fromkeys(normalize_language(loc) for loc in raw_locales)) or (
        DEFAULT_LOCALE,
    )
    serialized: list[SerializedSetupAdvisorReport] = []
    for rep in reports:
        stage = _STAGE_VALUES.get(rep.setup_stage, STAGE_MONITORING)
        observed, warmup = rep._sanitized_hours()
        entry_payload: SerializedSetupAdvisorReport = {
            "entry_id": rep.entry_id,
            "growbox": rep.growbox_name,
            "setup_stage": stage,
            "observed_hours": round(observed, 1) + 0.0,
            "warmup_hours": warmup,
            "warmup_complete": observed > 0.0 and observed >= warmup,
            "i18n": {
                loc: {
                    "setup_stage_label": t(loc, f"advisor.stages.{stage}"),
                    "capabilities": [cap.to_dict(lang=loc) for cap in rep.capabilities],
                    # Omit observed_pct to match SetupRecommendationItem in frontend/schemas/guide.py.
                    "recommendations": [
                        {
                            "code": rec.code,
                            "priority": _normalize_priority(rec.priority),
                            "title": rec.title(lang=loc),
                            "reason": rec.reason(lang=loc),
                        }
                        for rec in rep.recommendations
                    ],
                }
                for loc in norm_locales
            },
        }
        if (phase := _normalize_phase(rep.active_phase)) is not None:
            entry_payload["active_phase"] = phase
        if (status_eid := opt_str(rep.status_entity_id)) is not None:
            entry_payload["status_entity_id"] = status_eid
        serialized.append(entry_payload)
    return serialized
