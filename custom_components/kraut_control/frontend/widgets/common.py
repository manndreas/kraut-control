"""Shared helpers for KrautControl Cockpit widget payload builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Literal

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ...coercion import ensure_utc, is_finite_number, is_strict_int, opt_str
from ...const import (
    CONF_HUMIDITY_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    DOMAIN,
)
from ...engine import (
    ActuatorRole,
    LimitInfo,
    OperatingMode,
    RunType,
    SensorSample,
    normalize_run_type,
)
from ...engine.models import LimitedActuatorSummary
from ...i18n import normalize_language, t_section
from ...identifiers import entity_unique_id, entry_display_name
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ...persistence import RunJournalEntry
from ...runs.lifecycle import POST_HARVEST_PHASES
from ...runs.metrics import resolve_run_display_name
from ...runs.repository import runs_of
from ...telemetry import read_sensor_list
from ..const import LUNG_ROOMS_VIEW_PATH, SETTINGS_VIEW_PATH
from ..dashboard.common import (
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_field_guide_nav_path,
    _subview_paths_for,
)
from ..schemas import RunLimitingFactor, RunMotherOption

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

__all__ = [
    "VALID_LIMITING_FACTORS",
    "BandStatus",
    "WidgetContext",
    "WidgetNavPaths",
    "_build_entry_entity_map",
    "_format_hhmm",
    "_loaded_entries",
    "_not_found_empty_message",
    "_resolve_entry_for_widget",
    "_resolve_entry_in_list",
    "classify_band_value",
    "collect_available_mothers",
    "is_note_journal_entry",
    "read_tent_climate_probes",
    "resolve_limit_setting_key",
    "resolve_widget_context",
    "resolve_widget_language",
]

type BandStatus = Literal["unavailable", "low", "high", "ok"]

_MINUTES_PER_DAY: Final = 1440

VALID_LIMITING_FACTORS: Final[Mapping[str, RunLimitingFactor]] = MappingProxyType(
    {
        "optimal": "optimal",
        "temperature": "temperature",
        "vpd": "vpd",
        "humidity": "humidity",
        "mold_risk": "mold_risk",
        "humidity_ceiling": "humidity_ceiling",
        "sensor_unavailable": "sensor_unavailable",
    }
)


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


@dataclass(frozen=True, slots=True)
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
        clean_key = opt_str(key)
        if clean_key is None:
            return None
        clean_sub: str | None = None
        if subentry_id is not None:
            clean_sub = opt_str(subentry_id)
            if clean_sub is None:
                return None
        uid = entity_unique_id(self.entry.entry_id, clean_key, subentry_id=clean_sub)
        return self.entity_map.get(uid)

    def nav_paths(self) -> WidgetNavPaths:
        """Resolve standalone dashboard, journal, devices, settings, and guide paths."""
        nav_entries = (
            list(self.loaded_entries)
            if any(item.entry_id == self.entry.entry_id for item in self.loaded_entries)
            else [*self.loaded_entries, self.entry]
        )
        sidebar_enabled, show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(nav_entries)
        has_lung_rooms = any(
            item.runtime_data.coordinator.lung_room_subentry is not None for item in nav_entries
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


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    """Return active, non-disabled, non-unloading loaded KrautControl config entries."""
    loaded: list[KrautControlConfigEntry] = []
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED or entry.disabled_by is not None:
            continue
        # Exclude entries with missing/foreign runtime_data or teardown in progress.
        runtime: object = getattr(entry, "runtime_data", None)
        if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
            continue
        loaded.append(entry)
    return loaded


def _meaningful_slug(text: str) -> str | None:
    """Return HA ``slugify(text)`` or ``None`` when HA fell back to its ``"unknown"`` sentinel."""
    normalized = slugify(text)
    # HA slugify() returns "unknown" for punctuation/emoji-only text; probe with a suffix so a
    # real tent named "Unknown" matches while "!!!" never hijacks "Unknown" or "🌱".
    if not normalized or (normalized == "unknown" and slugify(f"{text}_x") == "x"):
        return None
    return normalized


def _lookup_registry_entry(
    entity_reg: er.EntityRegistry,
    entity_id: str,
) -> er.RegistryEntry | None:
    """Look up an entity registry entry, falling back to lowercase for HA entity IDs."""
    ent = entity_reg.async_get(entity_id)
    if ent is None and (lowered := entity_id.lower()) != entity_id:
        ent = entity_reg.async_get(lowered)
    return ent


def _resolve_entry_by_entity_id(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    entity_id: str | None,
    entity_reg: er.EntityRegistry | None,
) -> KrautControlConfigEntry | None:
    """Resolve a loaded growbox entry from an entity ID via the HA entity registry."""
    clean_eid = opt_str(entity_id)
    if clean_eid is None or entity_reg is None:
        return None
    ent_entry = _lookup_registry_entry(entity_reg, clean_eid)
    if ent_entry is None:
        return None
    return next(
        (item for item in loaded if item.entry_id == ent_entry.config_entry_id),
        None,
    )


def _match_entry_by_growbox(
    loaded: Sequence[KrautControlConfigEntry],
    needle: str,
) -> KrautControlConfigEntry | None:
    """Match a growbox entry by exact ``entry_id``, case-insensitive name, then slug."""
    # Strict precedence prevents similar names (e.g. "Tent-1" vs "Tent 1") from hijacking cards.
    for entry in loaded:
        if entry.entry_id == needle:
            return entry
    needle_fold = needle.casefold()
    for entry in loaded:
        if entry_display_name(entry).casefold() == needle_fold:
            return entry
    needle_slug = _meaningful_slug(needle)
    if needle_slug is not None:
        for entry in loaded:
            if _meaningful_slug(entry_display_name(entry)) == needle_slug:
                return entry
    return None


def _resolve_entry_in_list(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    entity_reg: er.EntityRegistry | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one growbox entry from a pre-fetched ``loaded`` sequence."""
    if not loaded:
        return None
    if (clean_entry_id := opt_str(entry_id)) is not None:
        return next((item for item in loaded if item.entry_id == clean_entry_id), None)
    if (
        matched := _resolve_entry_by_entity_id(
            loaded,
            entity_id=entity_id,
            entity_reg=entity_reg,
        )
    ) is not None:
        return matched
    if (needle := opt_str(growbox)) is None:
        return loaded[0]
    return _match_entry_by_growbox(loaded, needle)


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one loaded growbox entry by ``entry_id``, ``entity_id``, ``growbox``, or default."""
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    clean_entity_id = opt_str(entity_id)
    entity_reg = er.async_get(hass) if clean_entity_id is not None else None
    return _resolve_entry_in_list(
        loaded,
        entry_id=entry_id,
        growbox=growbox,
        entity_id=clean_entity_id,
        entity_reg=entity_reg,
    )


def is_note_journal_entry(entry: RunJournalEntry) -> bool:
    """Return True for entries that count toward run/nav 'notes' summaries.

    Excludes bare captionless photo-only snapshots so automated camera frames are not
    double-counted as both photos and notes (matching ``timeline.ts`` ``noteCount``).
    """
    return bool(
        opt_str(entry.title) is not None
        or opt_str(entry.content) is not None
        or entry.trichome_reading is not None
        or entry.cuttings_count is not None
        or entry.ai_metadata is not None
        or entry.burped_container_ids
        or not entry.media
    )


def resolve_widget_language(hass: HomeAssistant, language: str | None) -> str:
    """Resolve a widget's active locale from an explicit override or HA's configured language."""
    explicit = opt_str(language)
    if explicit is not None:
        return normalize_language(explicit)
    hass_lang = opt_str(getattr(getattr(hass, "config", None), "language", None))
    return normalize_language(hass_lang)


def _build_entry_entity_map(
    entity_reg: er.EntityRegistry,
    entry_id: str,
) -> dict[str, str]:
    """Map enabled entity ``unique_id`` values to ``entity_id``s for one config entry."""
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
    if not loaded:
        dash_labels = t_section(resolved_lang, "dashboard")
        return None, resolved_lang, _not_found_empty_message(growbox, dash_labels)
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


def _round_finite(value: int | float, decimals: int) -> float:
    """Round a finite number to ``decimals`` places and normalize ``-0.0`` to ``0.0``."""
    rounded = round(float(value), decimals)
    # Normalize IEEE-754 -0.0 so JSON payloads never emit negative zero.
    return 0.0 if rounded == 0.0 else rounded


def classify_band_value(
    value: float | None,
    *,
    low: float,
    high: float,
    decimals: int = 1,
) -> tuple[float | None, float, float, BandStatus]:
    """Round ``value`` and ``(low, high)`` and classify against the rounded target band."""
    if not is_finite_number(low) or not is_finite_number(high):
        return None, 0.0, 0.0, "unavailable"
    lo, hi = (low, high) if low <= high else (high, low)
    low_r = _round_finite(lo, decimals)
    high_r = _round_finite(hi, decimals)
    if not is_finite_number(value):
        return None, low_r, high_r, "unavailable"
    rounded = _round_finite(value, decimals)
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
    entry_data: Mapping[str, object],
    entry_options: Mapping[str, object],
    now_utc: datetime,
) -> tuple[tuple[SensorSample, ...], tuple[SensorSample, ...]]:
    """Read configured tent temperature and humidity probe samples with resolved placements."""
    utc_now = ensure_utc(now_utc)
    raw_placements = entry_options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, object] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    raw_calibrations = entry_options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = (
        raw_calibrations if isinstance(raw_calibrations, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=utc_now,
        sensor_placements=placements,
        sensor_calibrations=calibrations,
    )
    rh_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=utc_now,
        sensor_placements=placements,
        sensor_calibrations=calibrations,
    )
    return temp_samples, rh_samples


def _format_hhmm(minutes_value: float) -> str:
    """Format minutes since midnight as ``HH:MM``, falling back to ``00:00`` if non-finite."""
    if not is_finite_number(minutes_value):
        return "00:00"
    total = int(round(float(minutes_value))) % _MINUTES_PER_DAY
    return f"{total // 60:02d}:{total % 60:02d}"


_LIMIT_SETTING_KEYS: Final[Mapping[tuple[ActuatorRole, str], str]] = MappingProxyType(
    {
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
)

_LIMIT_ENTITY_KEY_FALLBACK: Final[Mapping[str, str]] = MappingProxyType(
    {
        # Tent quiet-hour caps have no standalone HA number entity; fall back to the schedule switch.
        "quiet_max_fan_pct": "quiet_hours_enabled",
        "quiet_max_circulation_pct": "quiet_hours_enabled",
    }
)


def resolve_limit_setting_key(
    role: ActuatorRole,
    limit: LimitInfo | LimitedActuatorSummary,
    *,
    for_entity: bool = False,
) -> str | None:
    """Resolve the governing Settings Hub (or HA entity) key for an active ``LimitInfo``."""
    if role is ActuatorRole.ROOM_VENTILATION and limit.kind == "lung_room_cap":
        if not (is_finite_number(limit.unconstrained_pct) and is_finite_number(limit.applied_pct)):
            return None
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


def collect_available_mothers(
    hass: HomeAssistant,
    *,
    exclude_entry_id: str,
    lang: str,
) -> list[RunMotherOption]:
    """Return active mother-plant growboxes from other loaded entries for lineage linking."""
    options: list[RunMotherOption] = []
    for other in _loaded_entries(hass):
        if other.entry_id == exclude_entry_id:
            continue
        other_state = other.runtime_data.coordinator.stored_state
        other_meta = other_state.current_run_metadata
        if (
            normalize_run_type(other_meta.run_type) is not RunType.MOTHER
            or other_state.active_phase in POST_HARVEST_PHASES
            or runs_of(other_state).current_already_archived
            or other_state.operating_mode is OperatingMode.STANDBY
        ):
            continue
        gb_name = entry_display_name(other)
        raw_counter = other_state.run_counter
        run_number = raw_counter if is_strict_int(raw_counter) and raw_counter >= 1 else 1
        other_run_id = opt_str(other_state.current_run_id) or f"run-{run_number:03d}"
        cultivar = opt_str(other_meta.cultivar)
        run_name = opt_str(other_meta.run_name)
        started_at = other_state.counters.run_started_at
        display_name = resolve_run_display_name(
            run_name=run_name,
            cultivar=cultivar,
            started_at=ensure_utc(started_at) if started_at is not None else None,
            run_number=run_number,
            run_id=other_run_id,
            lang=lang,
        )
        subject = cultivar or run_name
        label = f"{gb_name} · {subject}" if subject else gb_name
        option: RunMotherOption = {
            "entry_id": other.entry_id,
            "run_id": other_run_id,
            "growbox": gb_name,
            "display_name": display_name,
            "label": label,
        }
        if cultivar is not None:
            option["cultivar"] = cultivar
        options.append(option)
    options.sort(key=lambda item: (item["growbox"].casefold(), item["entry_id"]))
    return options


def _not_found_empty_message(
    growbox: str | None,
    dash_labels: Mapping[str, str],
) -> str:
    """Format the localized empty/not-found banner message for a widget request."""
    if (cleaned := opt_str(growbox)) is not None:
        return dash_labels["strategy_growbox_not_found"].format(growbox=cleaned)
    return dash_labels["empty_plain"]
