"""Shared helpers for KrautControl Cockpit widget payload builders."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Final, Literal

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...const import (
    CONF_HUMIDITY_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
)
from ...engine import ActuatorRole, LimitInfo, SensorSample
from ...engine.models import LimitedActuatorSummary
from ...i18n import normalize_language, t_section
from ...identifiers import entity_unique_id, entry_display_name
from ...models import KrautControlConfigEntry
from ...persistence import RunJournalEntry
from ...telemetry import read_sensor_list
from ..const import LUNG_ROOMS_VIEW_PATH, SETTINGS_VIEW_PATH
from ..dashboard.common import (
    _loaded_entries as _loaded_entries,
)
from ..dashboard.common import (
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_field_guide_nav_path,
    _subview_paths_for,
)
from ..dashboard.common import (
    _resolve_entry_for_widget as _resolve_entry_for_widget,
)
from ..dashboard.common import (
    _resolve_entry_in_list as _resolve_entry_in_list,
)
from ..schemas import RunLimitingFactor

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

type BandStatus = Literal["unavailable", "low", "high", "ok"]

VALID_LIMITING_FACTORS: Final[dict[str, RunLimitingFactor]] = {
    "optimal": "optimal",
    "temperature": "temperature",
    "vpd": "vpd",
    "humidity": "humidity",
    "mold_risk": "mold_risk",
    "humidity_ceiling": "humidity_ceiling",
    "sensor_unavailable": "sensor_unavailable",
}


@dataclass(frozen=True, slots=True)
class WidgetNavPaths:
    """Resolved standalone Lovelace navigation paths for one growbox widget."""

    sidebar_enabled: bool
    view_path: str | None
    journal_path: str | None
    devices_path: str | None
    field_guide_path: str | None
    settings_path: str | None
    lung_rooms_path: str | None


@dataclass(slots=True)
class WidgetContext:
    """Resolved per-request growbox context shared by widget builders."""

    hass: HomeAssistant
    language: str
    entry: KrautControlConfigEntry
    coordinator: KrautControlCoordinator
    growbox: str
    loaded_entries: list[KrautControlConfigEntry]
    entity_reg: er.EntityRegistry
    entity_map: dict[str, str]

    def entity_id(self, key: str, *, subentry_id: str | None = None) -> str | None:
        """Look up an enabled entity ID belonging to this growbox entry."""
        uid = entity_unique_id(self.entry.entry_id, key, subentry_id=subentry_id)
        return self.entity_map.get(uid)

    def nav_paths(self) -> WidgetNavPaths:
        """Resolve standalone dashboard, journal, devices, settings, and guide paths."""
        sidebar_enabled, show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(
            self.loaded_entries
        )
        has_lung_rooms = any(
            item.runtime_data.coordinator.lung_room_subentry is not None
            for item in self.loaded_entries
        )
        raw_view = entry_paths[self.entry.entry_id]
        raw_journal, raw_devices = _subview_paths_for(raw_view)
        return WidgetNavPaths(
            sidebar_enabled=sidebar_enabled,
            view_path=_resolve_dashboard_nav_path(
                raw_view, standalone=True, sidebar_enabled=sidebar_enabled
            ),
            journal_path=_resolve_dashboard_nav_path(
                raw_journal, standalone=True, sidebar_enabled=sidebar_enabled
            ),
            devices_path=_resolve_dashboard_nav_path(
                raw_devices, standalone=True, sidebar_enabled=sidebar_enabled
            ),
            field_guide_path=_resolve_field_guide_nav_path(
                show_guide_tab=show_guide_tab,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
            ),
            settings_path=_resolve_dashboard_nav_path(
                SETTINGS_VIEW_PATH, standalone=True, sidebar_enabled=sidebar_enabled
            ),
            lung_rooms_path=(
                _resolve_dashboard_nav_path(
                    LUNG_ROOMS_VIEW_PATH, standalone=True, sidebar_enabled=sidebar_enabled
                )
                if has_lung_rooms
                else None
            ),
        )


def is_note_journal_entry(entry: RunJournalEntry) -> bool:
    """Return True for entries that count toward run/nav 'notes' summaries.

    Excludes bare captionless photo-only snapshots so automated camera frames are not
    double-counted as both photos and notes (matching ``timeline.ts`` ``noteCount``).
    """
    return bool(
        entry.text.strip()
        or (entry.body is not None and entry.body.strip())
        or entry.trichome_reading is not None
        or entry.ai_metadata is not None
        or entry.burped_container_ids
        or not entry.media
    )


def resolve_widget_language(hass: HomeAssistant, language: str | None) -> str:
    """Resolve a widget's active locale from an explicit override or HA's configured language."""
    return normalize_language(language or getattr(hass.config, "language", "en"))


def _build_entry_entity_map(
    entity_reg: er.EntityRegistry,
    entry_id: str,
) -> dict[str, str]:
    return {
        item.unique_id: item.entity_id
        for item in er.async_entries_for_config_entry(entity_reg, entry_id)
        if item.disabled_by is None
    }


def resolve_widget_context(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> tuple[WidgetContext | None, str, str]:
    """Resolve ``(ctx, resolved_lang, empty_message)`` for a growbox widget request."""
    resolved_lang = resolve_widget_language(hass, language)
    loaded = _loaded_entries(hass)
    entity_reg = er.async_get(hass)
    entry = _resolve_entry_in_list(
        loaded,
        growbox=growbox,
        entity_id=entity_id,
        entity_reg=entity_reg,
    )
    if entry is None:
        dash_labels = t_section(resolved_lang, "dashboard")
        return None, resolved_lang, _not_found_empty_message(growbox, dash_labels)
    ctx = WidgetContext(
        hass=hass,
        language=resolved_lang,
        entry=entry,
        coordinator=entry.runtime_data.coordinator,
        growbox=entry_display_name(entry),
        loaded_entries=loaded,
        entity_reg=entity_reg,
        entity_map=_build_entry_entity_map(entity_reg, entry.entry_id),
    )
    return ctx, resolved_lang, ""


def classify_band_value(
    value: float | None,
    *,
    low: float,
    high: float,
    decimals: int = 1,
) -> tuple[float | None, float, float, BandStatus]:
    """Round ``value`` and ``(low, high)`` and classify against the rounded target band."""
    low_r = round(low, decimals)
    high_r = round(high, decimals)
    if value is None:
        return None, low_r, high_r, "unavailable"
    rounded = round(value, decimals)
    if rounded < low_r:
        status: BandStatus = "low"
    elif rounded > high_r:
        status = "high"
    else:
        status = "ok"
    return rounded, low_r, high_r, status


def read_tent_climate_probes(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, Any],
    entry_options: Mapping[str, Any],
    now_utc: datetime,
) -> tuple[tuple[SensorSample, ...], tuple[SensorSample, ...]]:
    """Read configured tent temperature and humidity probe samples with resolved placements."""
    raw_placements = entry_options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, Any] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_placements=placements,
    )
    rh_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_placements=placements,
    )
    return temp_samples, rh_samples


def _format_hhmm(minutes_value: float) -> str:
    total = int(round(minutes_value)) % 1440
    return f"{total // 60:02d}:{total % 60:02d}"


_LIMIT_SETTING_KEYS: Mapping[tuple[ActuatorRole, str], str] = {
    (ActuatorRole.EXHAUST_FAN, "user_max"): "max_exhaust_speed",
    (ActuatorRole.EXHAUST_FAN, "user_min"): "min_exhaust_speed",
    (ActuatorRole.EXHAUST_FAN, "quiet_hours"): "quiet_max_fan_pct",
    (ActuatorRole.CIRCULATION_FAN, "user_max"): "max_circulation_speed",
    (ActuatorRole.CIRCULATION_FAN, "user_min"): "min_circulation_speed",
    (ActuatorRole.CIRCULATION_FAN, "quiet_hours"): "quiet_max_circulation_pct",
    (ActuatorRole.GROW_LIGHT, "light_max"): "max_light_intensity",
    (ActuatorRole.GROW_LIGHT, "light_min_dim"): "min_dim_percent",
    (ActuatorRole.ROOM_VENTILATION, "quiet_hours"): "lung_room_quiet_max_ventilation",
}

_LIMIT_ENTITY_KEY_FALLBACK: Mapping[str, str] = {
    # Tent quiet-hour caps have no standalone HA number entity; fall back to the schedule switch.
    "quiet_max_fan_pct": "quiet_hours_enabled",
    "quiet_max_circulation_pct": "quiet_hours_enabled",
}


def resolve_limit_setting_key(
    role: ActuatorRole,
    limit: LimitInfo | LimitedActuatorSummary,
    *,
    for_entity: bool = False,
) -> str | None:
    """Resolve the governing Settings Hub (or HA entity) key for an active ``LimitInfo``."""
    if role is ActuatorRole.ROOM_VENTILATION and limit.kind == "lung_room_cap":
        key: str | None = (
            "lung_room_min_ventilation"
            if limit.unconstrained_pct < limit.applied_pct
            else "lung_room_max_ventilation"
        )
    else:
        key = _LIMIT_SETTING_KEYS.get((role, limit.kind))
    if key is None:
        return None
    if for_entity:
        return _LIMIT_ENTITY_KEY_FALLBACK.get(key, key)
    return key


def _not_found_empty_message(
    growbox: str | None,
    dash_labels: Mapping[str, str],
) -> str:
    return (
        dash_labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
        if growbox and growbox.strip()
        else dash_labels["empty_plain"]
    )
