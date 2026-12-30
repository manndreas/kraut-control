"""Run lifecycle, phase-plan, filter maintenance, and export service handlers."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, cast

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType
from homeassistant.util.json import JsonObjectType, JsonValueType
from homeassistant.util.yaml import dump as yaml_dump

from ..auth import async_require_admin_if_user
from ..coercion import opt_str
from ..const import (
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_DRY_YIELD_GRAMS,
    CONF_EXPECTED_HARVEST_DAY,
    CONF_GENETICS_TYPE,
    CONF_HARVEST_READY_MARKED,
    CONF_HARVEST_SLOT_PREFERENCE,
    CONF_INITIAL_PHASE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PLANT_COUNT,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_RUN_TYPE,
    CONF_SAVE_EXPORT,
    CONF_SOURCE_MOTHER_ENTRY_ID,
    CONF_SOURCE_MOTHER_LABEL,
    CONF_SOURCE_MOTHER_RUN_ID,
    CONF_SUBSTRATE_NOTE,
    DEFAULT_PHASE_DAY,
    DOMAIN,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    EXPORT_FORMATS,
    HARVEST_SLOT_PREFERENCES,
    MAX_EXPECTED_HARVEST_DAY,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_LINEAGE_TEXT_LENGTH,
    MIN_EXPECTED_HARVEST_DAY,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
    STATISTICS_RESOLUTIONS,
)
from ..engine import PLAN_PHASES, GeneticsType, GrowthPhase, OperatingMode, RunType
from ..frontend import build_dashboard_config
from ..identifiers import entry_display_name
from ..runs.export import (
    RUN_SELECTION_LATEST,
    async_build_growbox_export,
    async_save_export_file,
    format_export_markdown,
)
from ..runs.export_schema import ExportPayload, ExportStatisticsResolution
from ..runs.lifecycle import UNSET, UnsetType
from .const import (
    ATTR_FORMAT,
    ATTR_INCLUDE_STATISTICS,
    ATTR_INCLUDE_TIMELAPSE,
    ATTR_KEEP_PHASE_PLAN,
    ATTR_LANGUAGE,
    ATTR_RESET_TO_DEFAULTS,
    ATTR_RUN_ID,
    ATTR_RUN_SELECTION,
    ATTR_SAVE_TO_FILE,
    ATTR_STATISTICS_RESOLUTION,
)
from .targeting import (
    _bounded_text,
    _resolve_target_coordinators,
    _strict_float,
    _strict_int,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator
    from ..persistence import RunMetadata

__all__ = [
    "EXPORT_DASHBOARD_SCHEMA",
    "EXPORT_RUN_DATA_SCHEMA",
    "FINISH_RUN_SCHEMA",
    "RESET_CARBON_FILTER_WEAR_SCHEMA",
    "RESET_SETUP_RECOMMENDATIONS_SCHEMA",
    "SET_PHASE_DAY_SCHEMA",
    "SET_PHASE_PLAN_SCHEMA",
    "START_NEW_RUN_SCHEMA",
    "UPDATE_RUN_METADATA_SCHEMA",
    "_handle_export_dashboard",
    "_handle_export_run_data",
    "_handle_finish_run",
    "_handle_reset_carbon_filter_wear",
    "_handle_reset_setup_recommendations",
    "_handle_set_phase_day",
    "_handle_set_phase_plan",
    "_handle_start_new_run",
    "_handle_update_run_metadata",
]

_MIN_PHASE_DAY: Final = 1
_MAX_PHASE_DAY: Final = 365
_MIN_START_PLANT_COUNT: Final = 1
_MIN_UPDATE_PLANT_COUNT: Final = 0
_MAX_PLANT_COUNT: Final = 500
_MIN_DRY_YIELD_GRAMS: Final = 0.0
_MAX_DRY_YIELD_GRAMS: Final = 10000.0
_MAX_RUN_TEXT_LENGTH: Final = 256
_MAX_SUBSTRATE_NOTE_LENGTH: Final = 512
_MAX_LANGUAGE_LENGTH: Final = 32
_RUN_TEXT_VALIDATOR: Final = _bounded_text(_MAX_RUN_TEXT_LENGTH)
_LINEAGE_TEXT_VALIDATOR: Final = _bounded_text(MAX_LINEAGE_TEXT_LENGTH)
_SUBSTRATE_NOTE_VALIDATOR: Final = _bounded_text(_MAX_SUBSTRATE_NOTE_LENGTH)
_RUN_NOTES_VALIDATOR: Final = _bounded_text(MAX_JOURNAL_BODY_LENGTH, allow_newlines=True)
_LANGUAGE_VALIDATOR: Final = _bounded_text(_MAX_LANGUAGE_LENGTH, strict_str=True)
_DEFAULT_DASHBOARD_FORMAT: Final = "yaml"
_DASHBOARD_FORMATS: Final[tuple[str, ...]] = ("yaml", "json")
_DASHBOARD_FORMAT_SET: Final[frozenset[str]] = frozenset(_DASHBOARD_FORMATS)
_GROWTH_PHASE_VALUES: Final[tuple[str, ...]] = tuple(phase.value for phase in GrowthPhase)
_GROWTH_PHASE_SET: Final[frozenset[str]] = frozenset(_GROWTH_PHASE_VALUES)
_FINISH_NEXT_PHASE_VALUES: Final[tuple[str, ...]] = (
    GrowthPhase.DRYING.value,
    GrowthPhase.CURING.value,
)
_FINISH_NEXT_PHASE_SET: Final[frozenset[str]] = frozenset(_FINISH_NEXT_PHASE_VALUES)
_GENETICS_TYPE_VALUES: Final[tuple[str, ...]] = tuple(genetics.value for genetics in GeneticsType)
_GENETICS_TYPE_SET: Final[frozenset[str]] = frozenset(_GENETICS_TYPE_VALUES)
_OPERATING_MODE_VALUES: Final[tuple[str, ...]] = tuple(mode.value for mode in OperatingMode)
_OPERATING_MODE_SET: Final[frozenset[str]] = frozenset(_OPERATING_MODE_VALUES)
_RUN_TYPE_VALUES: Final[tuple[str, ...]] = tuple(rt.value for rt in RunType)
_RUN_TYPE_SET: Final[frozenset[str]] = frozenset(_RUN_TYPE_VALUES)
_HARVEST_SLOT_PREFERENCE_SET: Final[frozenset[str]] = frozenset(HARVEST_SLOT_PREFERENCES)
_EXPORT_FORMAT_SET: Final[frozenset[str]] = frozenset(EXPORT_FORMATS)
_TARGET_SERVICE_KEYS: Final[frozenset[str]] = frozenset(
    str(key) for key in cv.TARGET_SERVICE_FIELDS
)
_PLAN_PHASE_KEYS: Final[frozenset[str]] = frozenset(phase.value for phase in PLAN_PHASES)
_SET_PHASE_PLAN_ALLOWED_KEYS: Final[frozenset[str]] = (
    _TARGET_SERVICE_KEYS | _PLAN_PHASE_KEYS | {ATTR_RESET_TO_DEFAULTS}
)


@dataclass(frozen=True, slots=True)
class _RunMetadataPatch:
    """Validated ``update_run_metadata`` patch distinguishing ``UNSET`` from explicit ``None``."""

    run_id: str | None
    run_name: str | None | UnsetType
    cultivar: str | None | UnsetType
    breeder: str | None | UnsetType
    genetics_type: str | UnsetType
    plant_count: int | None | UnsetType
    substrate_note: str | None | UnsetType
    dry_yield_grams: float | None | UnsetType
    expected_harvest_day: int | None | UnsetType
    harvest_slot_preference: str | UnsetType
    harvest_ready_marked: bool | UnsetType
    run_type: str | UnsetType
    source_mother_entry_id: str | None | UnsetType
    source_mother_run_id: str | None | UnsetType
    source_mother_label: str | None | UnsetType


@dataclass(frozen=True, slots=True)
class _ExportRunOptions:
    """Validated service options for ``kraut_control.export_run_data``."""

    run_selection: str
    export_format: str
    include_statistics: bool
    statistics_resolution: ExportStatisticsResolution
    include_timelapse: bool
    save_to_file: bool


def _strict_str(value: object) -> str:
    """Validate a plain string value, rejecting ``None``, booleans, numbers, and containers."""
    if not isinstance(value, str):
        raise vol.Invalid("Expected a string value")
    return value


def _bounded_int(value: object, *, minimum: int, maximum: int, field: str) -> int:
    """Validate an exact integer within ``[minimum, maximum]``."""
    parsed = _strict_int(value)
    if not minimum <= parsed <= maximum:
        raise vol.Invalid(f"{field} must be between {minimum} and {maximum}")
    return parsed


def _phase_day(value: object) -> int:
    """Validate a phase day or planned phase duration as an exact int in ``1..365``."""
    return _bounded_int(value, minimum=_MIN_PHASE_DAY, maximum=_MAX_PHASE_DAY, field=CONF_PHASE_DAY)


def _start_plant_count(value: object) -> int:
    """Validate ``plant_count`` for ``start_new_run`` as an exact int in ``1..500``."""
    return _bounded_int(
        value,
        minimum=_MIN_START_PLANT_COUNT,
        maximum=_MAX_PLANT_COUNT,
        field=CONF_PLANT_COUNT,
    )


def _update_plant_count(value: object) -> int:
    """Validate ``plant_count`` for ``update_run_metadata`` (``0`` clears via NumberSelector)."""
    return _bounded_int(
        value,
        minimum=_MIN_UPDATE_PLANT_COUNT,
        maximum=_MAX_PLANT_COUNT,
        field=CONF_PLANT_COUNT,
    )


def _dry_yield_grams(value: object) -> float:
    """Validate a finite dry yield in grams within ``0.0..10000.0``."""
    grams = _strict_float(value)
    if not _MIN_DRY_YIELD_GRAMS <= grams <= _MAX_DRY_YIELD_GRAMS:
        raise vol.Invalid(
            f"{CONF_DRY_YIELD_GRAMS} must be between "
            f"{_MIN_DRY_YIELD_GRAMS:g} and {_MAX_DRY_YIELD_GRAMS:g}"
        )
    return grams


def _expected_harvest_day(value: object) -> int:
    """Validate ``expected_harvest_day`` as ``0`` (clear) or ``MIN..MAX_EXPECTED_HARVEST_DAY``."""
    # Reject booleans before checking 0 because Python treats False == 0.
    day = _strict_int(value)
    if day == 0 or MIN_EXPECTED_HARVEST_DAY <= day <= MAX_EXPECTED_HARVEST_DAY:
        return day
    raise vol.Invalid(
        f"{CONF_EXPECTED_HARVEST_DAY} must be 0 or between "
        f"{MIN_EXPECTED_HARVEST_DAY} and {MAX_EXPECTED_HARVEST_DAY}"
    )


def _choice(value: object, *, allowed: frozenset[str], field: str) -> str:
    """Validate that ``value`` is a string belonging to ``allowed``."""
    if not isinstance(value, str) or value not in allowed:
        raise vol.Invalid(f"Invalid value for {field}")
    return str(value)


def _parse_growth_phase(value: object) -> GrowthPhase:
    """Validate and parse any ``GrowthPhase`` value."""
    return GrowthPhase(_choice(value, allowed=_GROWTH_PHASE_SET, field=CONF_INITIAL_PHASE))


def _parse_finish_next_phase(value: object) -> GrowthPhase:
    """Validate and parse a post-harvest ``GrowthPhase`` (``drying`` or ``curing``)."""
    return GrowthPhase(_choice(value, allowed=_FINISH_NEXT_PHASE_SET, field=CONF_NEXT_PHASE))


def _parse_operating_mode(value: object) -> OperatingMode:
    """Validate and parse an ``OperatingMode`` value."""
    return OperatingMode(_choice(value, allowed=_OPERATING_MODE_SET, field=CONF_OPERATING_MODE))


def _parse_genetics_type(value: object) -> str:
    """Validate a ``GeneticsType`` string value."""
    return _choice(value, allowed=_GENETICS_TYPE_SET, field=CONF_GENETICS_TYPE)


def _parse_run_type(value: object) -> str:
    """Validate a ``RunType`` string value."""
    return _choice(value, allowed=_RUN_TYPE_SET, field=CONF_RUN_TYPE)


def _parse_harvest_slot_preference(value: object) -> str:
    """Validate a harvest slot preference string value."""
    return _choice(value, allowed=_HARVEST_SLOT_PREFERENCE_SET, field=CONF_HARVEST_SLOT_PREFERENCE)


def _parse_dashboard_format(value: object) -> str:
    """Validate a dashboard export format (``yaml`` or ``json``)."""
    return _choice(value, allowed=_DASHBOARD_FORMAT_SET, field=ATTR_FORMAT)


def _parse_export_format(value: object) -> str:
    """Validate a run export format (``json`` or ``markdown``)."""
    return _choice(value, allowed=_EXPORT_FORMAT_SET, field=ATTR_FORMAT)


def _parse_statistics_resolution(value: object) -> ExportStatisticsResolution:
    """Validate a statistics resolution string (``day`` or ``hour``)."""
    if isinstance(value, str):
        if value == STATISTICS_RESOLUTION_DAY:
            return STATISTICS_RESOLUTION_DAY
        if value == STATISTICS_RESOLUTION_HOUR:
            return STATISTICS_RESOLUTION_HOUR
    raise vol.Invalid(f"Invalid value for {ATTR_STATISTICS_RESOLUTION}")


def _parse_run_selection(value: object) -> str:
    """Validate ``run_selection`` as a bounded clean string, normalizing blank to ``latest``."""
    cleaned = _bounded_text(_MAX_RUN_TEXT_LENGTH, strict_str=True)(value).strip()
    return cleaned or RUN_SELECTION_LATEST


def _opt_validated[T](
    data: Mapping[str, object],
    key: str,
    validator: Callable[[object], T],
) -> T | None:
    """Validate optional field ``key`` when present and non-null, else return ``None``."""
    raw = data.get(key)
    return None if raw is None else validator(raw)


def _parse_with_default[T](
    data: Mapping[str, object],
    key: str,
    validator: Callable[[object], T],
    *,
    default: T,
) -> T:
    """Validate field ``key`` when present and non-null, else return ``default``."""
    raw = data.get(key)
    return default if raw is None else validator(raw)


def _parse_bool(data: Mapping[str, object], key: str, *, default: bool) -> bool:
    """Return a ``cv.boolean``-coerced flag value, or ``default`` when omitted/``None``."""
    return _parse_with_default(data, key, cv.boolean, default=default)


def _opt_stripped_str(data: Mapping[str, object], key: str) -> str | None:
    """Return a stripped non-empty bounded string for ``key`` when non-null, else ``None``."""
    raw = _opt_validated(data, key, _RUN_TEXT_VALIDATOR)
    if raw is None:
        return None
    return raw.strip() or None


def _unset_or_validated[T](
    data: Mapping[str, object],
    key: str,
    validator: Callable[[object], T],
) -> T | UnsetType:
    """Return ``UNSET`` when ``key`` is omitted, else validate non-null patch values."""
    if key not in data:
        return UNSET
    return validator(data[key])


def _unset_or_nullable[T](
    data: Mapping[str, object],
    key: str,
    validator: Callable[[object], T],
) -> T | None | UnsetType:
    """Distinguish omitted keys (``UNSET``) from explicit ``None`` clears and validated values."""
    if key not in data:
        return UNSET
    raw = data[key]
    return None if raw is None else validator(raw)


def _parse_metadata_patch(data: Mapping[str, object]) -> _RunMetadataPatch:
    """Validate all fields of an ``update_run_metadata`` call before touching coordinators."""
    return _RunMetadataPatch(
        run_id=_opt_stripped_str(data, ATTR_RUN_ID),
        run_name=_unset_or_nullable(data, CONF_RUN_NAME, _RUN_TEXT_VALIDATOR),
        cultivar=_unset_or_nullable(data, CONF_CULTIVAR, _RUN_TEXT_VALIDATOR),
        breeder=_unset_or_nullable(data, CONF_BREEDER, _RUN_TEXT_VALIDATOR),
        genetics_type=_unset_or_validated(data, CONF_GENETICS_TYPE, _parse_genetics_type),
        plant_count=_unset_or_nullable(data, CONF_PLANT_COUNT, _update_plant_count),
        substrate_note=_unset_or_nullable(data, CONF_SUBSTRATE_NOTE, _SUBSTRATE_NOTE_VALIDATOR),
        dry_yield_grams=_unset_or_nullable(data, CONF_DRY_YIELD_GRAMS, _dry_yield_grams),
        expected_harvest_day=_unset_or_nullable(
            data, CONF_EXPECTED_HARVEST_DAY, _expected_harvest_day
        ),
        harvest_slot_preference=_unset_or_validated(
            data, CONF_HARVEST_SLOT_PREFERENCE, _parse_harvest_slot_preference
        ),
        harvest_ready_marked=_unset_or_validated(data, CONF_HARVEST_READY_MARKED, cv.boolean),
        run_type=_unset_or_validated(data, CONF_RUN_TYPE, _parse_run_type),
        source_mother_entry_id=_unset_or_nullable(
            data, CONF_SOURCE_MOTHER_ENTRY_ID, _LINEAGE_TEXT_VALIDATOR
        ),
        source_mother_run_id=_unset_or_nullable(
            data, CONF_SOURCE_MOTHER_RUN_ID, _LINEAGE_TEXT_VALIDATOR
        ),
        source_mother_label=_unset_or_nullable(
            data, CONF_SOURCE_MOTHER_LABEL, _LINEAGE_TEXT_VALIDATOR
        ),
    )


def _parse_export_run_options(data: Mapping[str, object]) -> _ExportRunOptions:
    """Validate all fields of an ``export_run_data`` call before building exports."""
    return _ExportRunOptions(
        run_selection=_parse_with_default(
            data,
            ATTR_RUN_SELECTION,
            _parse_run_selection,
            default=RUN_SELECTION_LATEST,
        ),
        export_format=_parse_with_default(
            data,
            ATTR_FORMAT,
            _parse_export_format,
            default=EXPORT_FORMAT_JSON,
        ),
        include_statistics=_parse_bool(data, ATTR_INCLUDE_STATISTICS, default=True),
        statistics_resolution=_parse_with_default(
            data,
            ATTR_STATISTICS_RESOLUTION,
            _parse_statistics_resolution,
            default=STATISTICS_RESOLUTION_DAY,
        ),
        include_timelapse=_parse_bool(data, ATTR_INCLUDE_TIMELAPSE, default=True),
        save_to_file=_parse_bool(data, ATTR_SAVE_TO_FILE, default=False),
    )


def _parse_phase_plan_days(data: Mapping[str, object]) -> dict[str, int]:
    """Validate ``set_phase_plan`` keys and coerce each supplied ``PLAN_PHASES`` day count."""
    unknown_keys = sorted(key for key in data if key not in _SET_PHASE_PLAN_ALLOWED_KEYS)
    if unknown_keys:
        raise vol.Invalid(f"Unsupported phase plan field(s): {', '.join(unknown_keys)}")
    return {
        phase.value: _phase_day(data[phase.value]) for phase in PLAN_PHASES if phase.value in data
    }


def _export_run_label(gb_payload: ExportPayload, run_selection: str) -> str:
    """Derive a concise export filename label for a single- or multi-run payload."""
    runs = gb_payload.get("runs") or []
    if len(runs) != 1:
        return run_selection
    run = runs[0]
    return (
        opt_str(run.get("display_name"))
        or opt_str(run.get("run_name"))
        or opt_str(run.get("run_id"))
        or run_selection
    )


def _serialize_updated_run_metadata(
    coord: KrautControlCoordinator,
    *,
    target_run_id: str,
    meta: RunMetadata,
    g_per_kwh: float | None,
) -> JsonObjectType:
    """Serialize one updated growbox run metadata record for service responses."""
    return {
        "growbox": entry_display_name(coord.entry),
        "run_id": target_run_id,
        "run_name": meta.run_name,
        "cultivar": meta.cultivar,
        "breeder": meta.breeder,
        "genetics_type": meta.genetics_type,
        "plant_count": meta.plant_count,
        "substrate_note": meta.substrate_note,
        "dry_yield_grams": meta.dry_yield_grams,
        "expected_harvest_day": meta.expected_harvest_day,
        "harvest_slot_preference": meta.harvest_slot_preference,
        "harvest_ready_marked": (
            coord.stored_state.harvest_ready_marked
            if target_run_id == coord.stored_state.current_run_id
            else False
        ),
        "run_type": meta.run_type,
        "source_mother_entry_id": meta.source_mother_entry_id,
        "source_mother_run_id": meta.source_mother_run_id,
        "source_mother_label": meta.source_mother_label,
        "yield_grams_per_kwh": g_per_kwh,
    }


async def _async_export_coordinator(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    options: _ExportRunOptions,
) -> tuple[ExportPayload, str | None]:
    """Build (and optionally persist) the run export payload for one growbox."""
    try:
        gb_payload = await async_build_growbox_export(
            hass,
            coord.entry,
            coord.stored_state,
            run_selection=options.run_selection,
            include_statistics=options.include_statistics,
            statistics_resolution=options.statistics_resolution,
            # Avoid generating timelapse GIFs on disk for inline-only service responses.
            include_timelapse=options.include_timelapse and options.save_to_file,
        )
    except KeyError as err:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="run_not_found",
            translation_placeholders={"run_id": options.run_selection},
        ) from err

    if not options.save_to_file:
        return gb_payload, None

    saved_path = await async_save_export_file(
        hass,
        growbox_name=entry_display_name(coord.entry),
        run_label=_export_run_label(gb_payload, options.run_selection),
        export_format=options.export_format,
        payload=gb_payload,
    )
    if options.include_timelapse:
        # Notify journal subscribers so cached active timelapse paths invalidate immediately.
        coord.async_notify_journal_updated()
    return gb_payload, saved_path


_START_NEW_RUN_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(CONF_RUN_TYPE, default=RunType.STANDARD.value): vol.In(list(_RUN_TYPE_VALUES)),
    vol.Optional(CONF_INITIAL_PHASE): vol.In(list(_GROWTH_PHASE_VALUES)),
    vol.Optional(CONF_RUN_NAME): _RUN_TEXT_VALIDATOR,
    vol.Optional(CONF_GENETICS_TYPE): vol.In(list(_GENETICS_TYPE_VALUES)),
    vol.Optional(CONF_CULTIVAR): _RUN_TEXT_VALIDATOR,
    vol.Optional(CONF_BREEDER): _RUN_TEXT_VALIDATOR,
    vol.Optional(CONF_PLANT_COUNT): _start_plant_count,
    vol.Optional(CONF_SUBSTRATE_NOTE): _SUBSTRATE_NOTE_VALIDATOR,
    vol.Optional(CONF_SOURCE_MOTHER_ENTRY_ID): _LINEAGE_TEXT_VALIDATOR,
    vol.Optional(CONF_SOURCE_MOTHER_RUN_ID): _LINEAGE_TEXT_VALIDATOR,
    vol.Optional(CONF_SOURCE_MOTHER_LABEL): _LINEAGE_TEXT_VALIDATOR,
    vol.Optional(CONF_PHASE_DAY, default=DEFAULT_PHASE_DAY): _phase_day,
    vol.Optional(CONF_OPERATING_MODE): vol.In(list(_OPERATING_MODE_VALUES)),
    vol.Optional(ATTR_KEEP_PHASE_PLAN, default=False): cv.boolean,
}
START_NEW_RUN_SCHEMA: Final = vol.Schema(_START_NEW_RUN_FIELDS)

_SET_PHASE_DAY_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(CONF_PHASE_DAY): _phase_day,
}
SET_PHASE_DAY_SCHEMA: Final = vol.Schema(_SET_PHASE_DAY_FIELDS)

_FINISH_RUN_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(CONF_NEXT_PHASE, default=GrowthPhase.DRYING.value): vol.In(
        list(_FINISH_NEXT_PHASE_VALUES)
    ),
    vol.Optional(CONF_DRY_YIELD_GRAMS): _dry_yield_grams,
    vol.Optional(CONF_RUN_NOTES): _RUN_NOTES_VALIDATOR,
    vol.Optional(CONF_SAVE_EXPORT): cv.boolean,
}
FINISH_RUN_SCHEMA: Final = vol.Schema(_FINISH_RUN_FIELDS)

_UPDATE_RUN_METADATA_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_RUN_ID): _RUN_TEXT_VALIDATOR,
    vol.Optional(CONF_RUN_NAME): vol.Any(None, _RUN_TEXT_VALIDATOR),
    vol.Optional(CONF_CULTIVAR): vol.Any(None, _RUN_TEXT_VALIDATOR),
    vol.Optional(CONF_BREEDER): vol.Any(None, _RUN_TEXT_VALIDATOR),
    vol.Optional(CONF_GENETICS_TYPE): vol.In(list(_GENETICS_TYPE_VALUES)),
    vol.Optional(CONF_PLANT_COUNT): vol.Any(None, _update_plant_count),
    vol.Optional(CONF_SUBSTRATE_NOTE): vol.Any(None, _SUBSTRATE_NOTE_VALIDATOR),
    vol.Optional(CONF_DRY_YIELD_GRAMS): vol.Any(None, _dry_yield_grams),
    vol.Optional(CONF_EXPECTED_HARVEST_DAY): vol.Any(None, _expected_harvest_day),
    vol.Optional(CONF_HARVEST_SLOT_PREFERENCE): vol.In(list(HARVEST_SLOT_PREFERENCES)),
    vol.Optional(CONF_HARVEST_READY_MARKED): cv.boolean,
    vol.Optional(CONF_RUN_TYPE): vol.In(list(_RUN_TYPE_VALUES)),
    vol.Optional(CONF_SOURCE_MOTHER_ENTRY_ID): vol.Any(None, _LINEAGE_TEXT_VALIDATOR),
    vol.Optional(CONF_SOURCE_MOTHER_RUN_ID): vol.Any(None, _LINEAGE_TEXT_VALIDATOR),
    vol.Optional(CONF_SOURCE_MOTHER_LABEL): vol.Any(None, _LINEAGE_TEXT_VALIDATOR),
}
UPDATE_RUN_METADATA_SCHEMA: Final = vol.Schema(_UPDATE_RUN_METADATA_FIELDS)

_EXPORT_DASHBOARD_FIELDS: Final[VolDictType] = {
    vol.Optional(ATTR_FORMAT, default=_DEFAULT_DASHBOARD_FORMAT): vol.In(list(_DASHBOARD_FORMATS)),
    vol.Optional(ATTR_LANGUAGE): _LANGUAGE_VALIDATOR,
}
EXPORT_DASHBOARD_SCHEMA: Final = vol.Schema(_EXPORT_DASHBOARD_FIELDS)

_EXPORT_RUN_DATA_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_RUN_SELECTION, default=RUN_SELECTION_LATEST): _parse_run_selection,
    vol.Optional(ATTR_FORMAT, default=EXPORT_FORMAT_JSON): vol.In(list(EXPORT_FORMATS)),
    vol.Optional(ATTR_INCLUDE_STATISTICS, default=True): cv.boolean,
    vol.Optional(ATTR_STATISTICS_RESOLUTION, default=STATISTICS_RESOLUTION_DAY): vol.In(
        list(STATISTICS_RESOLUTIONS)
    ),
    vol.Optional(ATTR_INCLUDE_TIMELAPSE, default=True): cv.boolean,
    vol.Optional(ATTR_SAVE_TO_FILE, default=False): cv.boolean,
}
EXPORT_RUN_DATA_SCHEMA: Final = vol.Schema(_EXPORT_RUN_DATA_FIELDS)

_RESET_CARBON_FILTER_WEAR_FIELDS: Final[VolDictType] = {**cv.TARGET_SERVICE_FIELDS}
RESET_CARBON_FILTER_WEAR_SCHEMA: Final = vol.Schema(_RESET_CARBON_FILTER_WEAR_FIELDS)

_RESET_SETUP_RECOMMENDATIONS_FIELDS: Final[VolDictType] = {**cv.TARGET_SERVICE_FIELDS}
RESET_SETUP_RECOMMENDATIONS_SCHEMA: Final = vol.Schema(_RESET_SETUP_RECOMMENDATIONS_FIELDS)

_SET_PHASE_PLAN_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    **{vol.Optional(phase.value): _phase_day for phase in PLAN_PHASES},
    vol.Optional(ATTR_RESET_TO_DEFAULTS, default=False): cv.boolean,
}
SET_PHASE_PLAN_SCHEMA: Final = vol.Schema(_SET_PHASE_PLAN_FIELDS)


async def _handle_start_new_run(hass: HomeAssistant, call: ServiceCall) -> None:
    """Archive any active run and start a fresh run on all targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    data = call.data
    run_type = _parse_with_default(
        data, CONF_RUN_TYPE, _parse_run_type, default=RunType.STANDARD.value
    )
    phase = _opt_validated(data, CONF_INITIAL_PHASE, _parse_growth_phase)
    op_mode = _opt_validated(data, CONF_OPERATING_MODE, _parse_operating_mode)
    run_name = _opt_validated(data, CONF_RUN_NAME, _RUN_TEXT_VALIDATOR)
    phase_day = _parse_with_default(data, CONF_PHASE_DAY, _phase_day, default=DEFAULT_PHASE_DAY)
    genetics_type = _opt_validated(data, CONF_GENETICS_TYPE, _parse_genetics_type)
    cultivar = _opt_validated(data, CONF_CULTIVAR, _RUN_TEXT_VALIDATOR)
    breeder = _opt_validated(data, CONF_BREEDER, _RUN_TEXT_VALIDATOR)
    plant_count = _opt_validated(data, CONF_PLANT_COUNT, _start_plant_count)
    substrate_note = _opt_validated(data, CONF_SUBSTRATE_NOTE, _SUBSTRATE_NOTE_VALIDATOR)
    source_mother_entry_id = _opt_validated(
        data, CONF_SOURCE_MOTHER_ENTRY_ID, _LINEAGE_TEXT_VALIDATOR
    )
    source_mother_run_id = _opt_validated(data, CONF_SOURCE_MOTHER_RUN_ID, _LINEAGE_TEXT_VALIDATOR)
    source_mother_label = _opt_validated(data, CONF_SOURCE_MOTHER_LABEL, _LINEAGE_TEXT_VALIDATOR)
    keep_phase_plan = _parse_bool(data, ATTR_KEEP_PHASE_PLAN, default=False)
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_start_new_run(
            initial_phase=phase,
            run_name=run_name,
            phase_day=phase_day,
            operating_mode=op_mode,
            genetics_type=genetics_type,
            cultivar=cultivar,
            breeder=breeder,
            plant_count=plant_count,
            substrate_note=substrate_note,
            keep_phase_plan=keep_phase_plan,
            run_type=run_type,
            source_mother_entry_id=source_mother_entry_id,
            source_mother_run_id=source_mother_run_id,
            source_mother_label=source_mother_label,
        )


async def _handle_set_phase_day(hass: HomeAssistant, call: ServiceCall) -> None:
    """Adjust the active phase day (1..365) on all targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    day = _phase_day(call.data.get(CONF_PHASE_DAY))
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_set_phase_day(day)


async def _handle_finish_run(hass: HomeAssistant, call: ServiceCall) -> None:
    """Archive the active run and enter Drying or Curing on all targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    data = call.data
    next_phase = _parse_with_default(
        data, CONF_NEXT_PHASE, _parse_finish_next_phase, default=GrowthPhase.DRYING
    )
    notes = _opt_validated(data, CONF_RUN_NOTES, _RUN_NOTES_VALIDATOR)
    dry_yield_grams = _opt_validated(data, CONF_DRY_YIELD_GRAMS, _dry_yield_grams)
    save_export = _opt_validated(data, CONF_SAVE_EXPORT, cv.boolean)
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_finish_run(
            next_phase=next_phase,
            notes=notes,
            save_export=save_export,
            dry_yield_grams=dry_yield_grams,
        )


async def _handle_update_run_metadata(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Patch run metadata on the active or specified archived run for targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    patch = _parse_metadata_patch(call.data)
    updated: list[JsonValueType] = []
    for coord in _resolve_target_coordinators(hass, call):
        target_run_id, meta, g_per_kwh = await coord.async_update_run_metadata(
            run_id=patch.run_id,
            run_name=patch.run_name,
            cultivar=patch.cultivar,
            breeder=patch.breeder,
            genetics_type=patch.genetics_type,
            plant_count=patch.plant_count,
            substrate_note=patch.substrate_note,
            dry_yield_grams=patch.dry_yield_grams,
            expected_harvest_day=patch.expected_harvest_day,
            harvest_slot_preference=patch.harvest_slot_preference,
            harvest_ready_marked=patch.harvest_ready_marked,
            run_type=patch.run_type,
            source_mother_entry_id=patch.source_mother_entry_id,
            source_mother_run_id=patch.source_mother_run_id,
            source_mother_label=patch.source_mother_label,
        )
        updated.append(
            _serialize_updated_run_metadata(
                coord,
                target_run_id=target_run_id,
                meta=meta,
                g_per_kwh=g_per_kwh,
            )
        )
    response: JsonObjectType = {"runs": updated}
    if len(updated) == 1:
        response["run"] = updated[0]
    return response


async def _handle_export_dashboard(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Return the generated KrautControl Lovelace dashboard config as YAML or JSON."""
    await async_require_admin_if_user(hass, call.context)
    fmt = _parse_with_default(
        call.data,
        ATTR_FORMAT,
        _parse_dashboard_format,
        default=_DEFAULT_DASHBOARD_FORMAT,
    )
    raw_language = _opt_validated(call.data, ATTR_LANGUAGE, _LANGUAGE_VALIDATOR)
    language = opt_str(raw_language)
    config: JsonObjectType = build_dashboard_config(
        hass,
        language=language,
        include_settings=True,
    )
    if fmt == "json":
        return {"format": "json", "dashboard": config}
    return {
        "format": "yaml",
        "yaml": yaml_dump(config),
        "dashboard": config,
    }


async def _handle_export_run_data(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Build JSON or Markdown grow run exports for all targeted growboxes."""
    options = _parse_export_run_options(call.data)
    coords = _resolve_target_coordinators(hass, call)
    growbox_exports: list[ExportPayload] = []
    saved_paths: list[JsonValueType] = []

    for coord in coords:
        gb_payload, saved_path = await _async_export_coordinator(hass, coord, options)
        growbox_exports.append(gb_payload)
        if saved_path is not None:
            saved_paths.append(saved_path)

    response: JsonObjectType = {
        "format": options.export_format,
        "run_selection": options.run_selection,
        "growboxes": cast(list[JsonValueType], growbox_exports),
    }
    if options.export_format == EXPORT_FORMAT_MARKDOWN:
        response["content"] = format_export_markdown(growbox_exports)
    if options.save_to_file:
        response["saved_paths"] = saved_paths
    return response


async def _handle_reset_carbon_filter_wear(hass: HomeAssistant, call: ServiceCall) -> None:
    """Reset carbon filter wear counters on all targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_reset_carbon_filter_wear()


async def _handle_reset_setup_recommendations(hass: HomeAssistant, call: ServiceCall) -> None:
    """Reset Setup Advisor observation counters on all targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_reset_setup_recommendations()


async def _handle_set_phase_plan(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Update or reset planned phase durations (days) on all targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    data = call.data
    reset_to_defaults = _parse_bool(data, ATTR_RESET_TO_DEFAULTS, default=False)
    phase_days = _parse_phase_plan_days(data)
    plans: list[JsonValueType] = []
    for coord in _resolve_target_coordinators(hass, call):
        resolved = await coord.async_set_phase_plan(
            phase_days=phase_days,
            reset_to_defaults=reset_to_defaults,
        )
        plans.append(
            {
                "growbox": entry_display_name(coord.entry),
                "phase_plan": cast(JsonObjectType, resolved),
            }
        )
    response: JsonObjectType = {"plans": plans}
    if len(plans) == 1:
        response["plan"] = plans[0]
    return response
