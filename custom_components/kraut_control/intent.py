"""Home Assistant Assist intent handlers for KrautControl."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any, Final

import probatio as vol
from homeassistant.auth.models import User
from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.components.homeassistant.const import DATA_EXPOSED_ENTITIES
from homeassistant.components.homeassistant.exposed_entities import async_should_expose
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import intent
from homeassistant.util import dt as dt_util

from .bindings import has_role_binding
from .coercion import days_since, ensure_utc, opt_str, strict_finite_float
from .const import DEFAULT_MAINTENANCE_PAUSE_MINUTES, DOMAIN
from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator
from .coordinator.read_models import evaluate_growbox_alerts, resolve_stability_summary
from .engine.models import ActuatorRole, OperatingMode
from .i18n import format_number, format_percent, normalize_language, t, t_or
from .identifiers import (
    custom_recipe_label,
    entity_unique_id,
    entry_display_name,
    growbox_device_identifier,
)
from .models import KrautControlRuntimeData
from .runs.metrics import FLOWER_PHASES, compute_run_summary_view

__all__ = [
    "INTENT_INSPECTION_LIGHT",
    "INTENT_MAINTENANCE_PAUSE",
    "INTENT_STATUS",
    "KrautControlInspectionLightIntent",
    "KrautControlMaintenancePauseIntent",
    "KrautControlStatusIntent",
    "async_setup_intents",
]

INTENT_STATUS: Final = "KrautControlStatus"
INTENT_MAINTENANCE_PAUSE: Final = "KrautControlMaintenancePause"
INTENT_INSPECTION_LIGHT: Final = "KrautControlInspectionLight"

_STATUS_METRICS: Final[tuple[str, ...]] = (
    "all",
    "climate",
    "vpd",
    "temperature",
    "humidity",
    "phase",
    "stability",
    "alerts",
)
_PAUSE_ACTIONS: Final[tuple[str, ...]] = ("start", "resume")


_CLIMATE_ENTITY_KEY: Final = "growbox_climate"
_STATUS_ENTITY_KEY: Final = "status"


def _normalize_name(raw: str) -> str:
    """Normalize a growbox name for case-insensitive, whitespace-tolerant matching."""
    return " ".join(raw.strip().casefold().split())


def _intent_language(intent_obj: intent.Intent) -> str:
    """Resolve the normalized KrautControl locale code for an Assist intent."""
    return normalize_language(intent_obj.language or intent_obj.hass.config.language)


def _slot_value(slots: intent._SlotsType, key: str) -> str | None:
    """Extract a non-empty string slot value from validated intent slots."""
    raw_slot = slots.get(key)
    if raw_slot is None:
        return None
    return opt_str(raw_slot.get("value"))


def _growbox_device(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
) -> dr.DeviceEntry | None:
    """Return the growbox device registry entry for ``entry``, if registered."""
    dev_reg = dr.async_get(hass)
    return dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(entry.entry_id),
        entry.entry_id,
    )


def _growbox_device_user_name(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
) -> str | None:
    """Return any custom ``name_by_user`` assigned to the growbox device in HA."""
    device = _growbox_device(hass, entry)
    if device is None:
        return None
    return opt_str(device.name_by_user)


def _growbox_spoken_name(hass: HomeAssistant, entry: ConfigEntry[Any]) -> str:
    """Return the preferred spoken growbox name (custom device name > entry display name)."""
    return _growbox_device_user_name(hass, entry) or entry_display_name(entry)


def _growbox_primary_names(hass: HomeAssistant, entry: ConfigEntry[Any]) -> set[str]:
    """Return normalized growbox display and device names for ``entry``."""
    names = {_normalize_name(entry_display_name(entry))}
    if (custom := _growbox_device_user_name(hass, entry)) is not None:
        names.add(_normalize_name(custom))
    return names


def _growbox_entity_names(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
) -> tuple[set[str], set[str]]:
    """Return ``(exact_names, substring_safe_names)`` from enabled entities of ``entry``."""
    entity_reg = er.async_get(hass)
    spoken = _growbox_spoken_name(hass, entry)
    exact_names: set[str] = set()
    substring_names: set[str] = set()
    status_uid = entity_unique_id(entry.entry_id, _STATUS_ENTITY_KEY)
    climate_uid = entity_unique_id(entry.entry_id, _CLIMATE_ENTITY_KEY)

    for reg_entry in er.async_entries_for_config_entry(entity_reg, entry.entry_id):
        if reg_entry.disabled_by is not None:
            continue
        is_primary_entity = reg_entry.unique_id in (status_uid, climate_uid)
        for label, allow_sub in (
            (opt_str(reg_entry.name), True),
            (opt_str(reg_entry.original_name), False),
        ):
            if label is None:
                continue
            norm_label = _normalize_name(label)
            exact_names.add(norm_label)
            composed = _normalize_name(f"{spoken} {label}")
            exact_names.add(composed)
            if allow_sub:
                substring_names.add(norm_label)
                substring_names.add(composed)
            elif is_primary_entity:
                substring_names.add(composed)
        state = hass.states.get(reg_entry.entity_id)
        if state is not None and (friendly := opt_str(state.attributes.get("friendly_name"))):
            norm_friendly = _normalize_name(friendly)
            exact_names.add(norm_friendly)
            if is_primary_entity or reg_entry.name is not None:
                substring_names.add(norm_friendly)
        for raw_alias in reg_entry.aliases:
            if (alias := opt_str(raw_alias)) is not None:
                norm_alias = _normalize_name(alias)
                exact_names.add(norm_alias)
                substring_names.add(norm_alias)
    return exact_names, substring_names


def _growbox_match_candidates(hass: HomeAssistant, entry: ConfigEntry[Any]) -> set[str]:
    """Return normalized matchable names for a growbox (device, display, and entity names/aliases)."""
    entity_exact, _ = _growbox_entity_names(hass, entry)
    return _growbox_primary_names(hass, entry) | entity_exact


def _live_coordinator(entry: ConfigEntry[Any]) -> KrautControlCoordinator | None:
    """Return the active coordinator for ``entry`` when loaded and not unloading."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime.coordinator


def _sorted_active_entries(hass: HomeAssistant) -> list[ConfigEntry[Any]]:
    """Return all non-disabled KrautControl config entries ordered deterministically by name."""
    entries = [
        entry for entry in hass.config_entries.async_entries(DOMAIN) if entry.disabled_by is None
    ]
    entries.sort(
        key=lambda entry: (_normalize_name(_growbox_spoken_name(hass, entry)), entry.entry_id)
    )
    return entries


def _lookup_enabled_entity_id(
    hass: HomeAssistant,
    entry_id: str,
    *,
    domain: str,
    key: str,
) -> str | None:
    """Look up an enabled KrautControl entity ID by domain and key in the entity registry."""
    entity_reg = er.async_get(hass)
    eid = entity_reg.async_get_entity_id(domain, DOMAIN, entity_unique_id(entry_id, key))
    if eid is None:
        return None
    reg_entry = entity_reg.async_get(eid)
    return eid if (reg_entry is not None and reg_entry.disabled_by is None) else None


def _resolve_backing_entity_id(
    hass: HomeAssistant,
    entry_id: str,
    *,
    domain: str,
    key: str,
) -> str | None:
    """Resolve the backing entity for RBAC/exposure checks, falling back to growbox climate."""
    return _lookup_enabled_entity_id(
        hass, entry_id, domain=domain, key=key
    ) or _lookup_enabled_entity_id(hass, entry_id, domain="climate", key=_CLIMATE_ENTITY_KEY)


def _is_entry_exposed_to_assistant(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    assistant: str,
    domain: str,
    key: str,
) -> bool:
    """Return True when the growbox's backing entity (or climate entity) is exposed to ``assistant``."""
    if DATA_EXPOSED_ENTITIES not in hass.data:
        return True
    candidate_eids = [
        eid
        for eid in (
            _lookup_enabled_entity_id(hass, entry.entry_id, domain=domain, key=key),
            _lookup_enabled_entity_id(
                hass, entry.entry_id, domain="climate", key=_CLIMATE_ENTITY_KEY
            ),
        )
        if eid is not None
    ]
    return not candidate_eids or any(
        async_should_expose(hass, assistant, eid) for eid in candidate_eids
    )


async def _async_resolve_intent_user(
    hass: HomeAssistant,
    intent_obj: intent.Intent,
) -> tuple[User | None, bool]:
    """Resolve the authenticated HA user for ``intent_obj``; return ``(user, allowed)``."""
    user_id = opt_str(getattr(intent_obj.context, "user_id", None))
    if user_id is None:
        return None, True
    user = await hass.auth.async_get_user(user_id)
    if user is None:
        return None, False
    return user, True


def _user_can_access_entry(
    hass: HomeAssistant,
    user: User | None,
    entry: ConfigEntry[Any],
    *,
    domain: str,
    key: str,
    policy: str,
) -> bool:
    """Check ``user.permissions.check_entity`` against ``entry``'s backing entity when present."""
    if user is None:
        return True
    entity_id = _resolve_backing_entity_id(hass, entry.entry_id, domain=domain, key=key)
    if entity_id is None:
        return True
    return bool(user.permissions.check_entity(entity_id, policy))


def _format_entry_name_list(hass: HomeAssistant, entries: Sequence[ConfigEntry[Any]]) -> str:
    """Format a comma-separated list of growbox spoken names."""
    return ", ".join(_growbox_spoken_name(hass, entry) for entry in entries)


def _match_named_entries(
    hass: HomeAssistant,
    entries: Sequence[ConfigEntry[Any]],
    raw_name: str,
    *,
    lang: str,
) -> tuple[list[ConfigEntry[Any]], str | None]:
    """Match configured growboxes by exact device/entity name first, then unambiguous substring."""
    query = _normalize_name(raw_name)
    primary_map = {entry.entry_id: _growbox_primary_names(hass, entry) for entry in entries}
    entity_map = {entry.entry_id: _growbox_entity_names(hass, entry) for entry in entries}

    tiers = (
        [entry for entry in entries if query in primary_map[entry.entry_id]],
        [entry for entry in entries if query in entity_map[entry.entry_id][0]],
        [
            entry
            for entry in entries
            if any(query in candidate for candidate in primary_map[entry.entry_id])
        ],
        [
            entry
            for entry in entries
            if any(query in candidate for candidate in entity_map[entry.entry_id][1])
        ],
    )
    for matched in tiers:
        if len(matched) == 1:
            return matched, None
        if len(matched) > 1:
            return [], t(
                lang,
                "assist.ambiguous_growbox",
                name=raw_name.strip(),
                options=_format_entry_name_list(hass, matched),
            )

    return [], t(
        lang,
        "assist.growbox_not_found",
        name=raw_name.strip(),
        options=_format_entry_name_list(hass, entries),
    )


def _resolve_target_entries(
    hass: HomeAssistant,
    raw_name: str | None,
    *,
    lang: str,
    allow_multiple_when_unnamed: bool,
    assistant: str | None,
    domain: str,
    key: str,
) -> tuple[list[ConfigEntry[Any]], str | None]:
    """Resolve target growbox config entries respecting assistant exposure and disambiguation."""
    entries = _sorted_active_entries(hass)
    if (clean_assistant := opt_str(assistant)) is not None:
        entries = [
            entry
            for entry in entries
            if _is_entry_exposed_to_assistant(
                hass,
                entry,
                assistant=clean_assistant,
                domain=domain,
                key=key,
            )
        ]
    if not entries:
        return [], t(lang, "assist.no_growbox_loaded")
    if raw_name is not None:
        return _match_named_entries(hass, entries, raw_name, lang=lang)
    if len(entries) == 1 or allow_multiple_when_unnamed:
        return entries, None
    return [], t(
        lang,
        "assist.specify_growbox",
        options=_format_entry_name_list(hass, entries),
    )


def _phase_display_label(coord: KrautControlCoordinator, lang: str) -> str:
    """Return the localized active phase or custom recipe label for ``coord``."""
    recipe_id = coord.stored_state.custom_recipe_subentry_id
    if recipe_id is not None and (recipe_sub := coord.custom_recipe_subentries.get(recipe_id)):
        return custom_recipe_label(recipe_sub)
    phase_key = coord.stored_state.active_phase.value
    return t_or(lang, f"phases.{phase_key}", phase_key)


def _climate_readings(
    data: GrowboxCoordinatorData | None,
) -> tuple[float | None, float | None, float | None]:
    """Return ``(temp_c, rh_pct, leaf_vpd_kpa)`` from coordinator data when finite."""
    if data is None:
        return None, None, None
    temp_c = strict_finite_float(data.snapshot.growbox.temperature_c)
    rh_pct = strict_finite_float(data.snapshot.growbox.relative_humidity_pct)
    metrics = data.result.growbox_metrics
    vpd_kpa = strict_finite_float(metrics.leaf_vpd_kpa) if metrics is not None else None
    return temp_c, rh_pct, vpd_kpa


def _format_climate_clauses(
    temp_c: float | None,
    rh_pct: float | None,
    vpd_kpa: float | None,
    *,
    lang: str,
) -> list[str]:
    """Build concise localized climate reading fragments for any available metrics."""
    parts: list[str] = []
    if temp_c is not None:
        parts.append(t(lang, "assist.reading_temp", temp=format_number(temp_c, lang, decimals=1)))
    if rh_pct is not None:
        parts.append(t(lang, "assist.reading_rh", rh=format_percent(rh_pct, lang, decimals=1)))
    if vpd_kpa is not None:
        parts.append(t(lang, "assist.reading_vpd", vpd=format_number(vpd_kpa, lang, decimals=2)))
    return parts


def _active_alert_labels(
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
    *,
    lang: str,
) -> list[str]:
    """Collect concise localized alert labels in safety-priority order."""
    alerts = evaluate_growbox_alerts(coord, data)
    labels: list[str] = []
    if alerts.fire_shutdown_active:
        labels.append(t(lang, "assist.alert_fire_shutdown"))
    if alerts.light_leak_codes:
        labels.append(t(lang, "assist.alert_light_leak"))
    if alerts.growbox_mold is not None or alerts.lung_room_mold is not None:
        labels.append(t(lang, "assist.alert_mold_risk"))
    if alerts.irrigation_lockouts:
        labels.append(t(lang, "assist.alert_irrigation_lockout"))
    if alerts.device_fault_reasons:
        labels.append(t(lang, "assist.alert_device_fault"))
    if alerts.curing_burp_jars:
        labels.append(t(lang, "assist.alert_curing_burp"))
    return labels


def _format_phase_speech(
    coord: KrautControlCoordinator,
    *,
    name: str,
    lang: str,
) -> str:
    """Format the spoken phase and day response for one growbox."""
    state = coord.stored_state
    phase_label = _phase_display_label(coord, lang)
    if state.operating_mode is OperatingMode.STANDBY:
        return t(lang, "assist.phase_standby", name=name, phase=phase_label)

    data = coord.data
    now = ensure_utc(data.snapshot.now_utc) if data is not None else dt_util.utcnow()
    counters = data.result.counters if data is not None else state.counters
    phase_day = days_since(counters.phase_started_at, now)
    run_summary = compute_run_summary_view(
        now=now,
        counters=counters,
        active_phase=state.active_phase,
        flower_started_at=state.flower_started_at,
        completed_flower_days=state.completed_flower_days,
    )
    if state.active_phase in FLOWER_PHASES and run_summary.flower_days > 0:
        return t(
            lang,
            "assist.phase_flowering",
            name=name,
            phase=phase_label,
            phase_day=phase_day,
            flower_day=run_summary.flower_days,
            run_day=run_summary.total_days,
        )
    return t(
        lang,
        "assist.phase_active",
        name=name,
        phase=phase_label,
        phase_day=phase_day,
        run_day=run_summary.total_days,
    )


def _format_stability_speech(
    coord: KrautControlCoordinator,
    *,
    name: str,
    lang: str,
) -> str:
    """Format the spoken climate stability response for one growbox."""
    data = coord.data
    counters = data.result.counters if data is not None else coord.stored_state.counters
    summary = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
    )
    if summary.current_pct is None:
        return t(lang, "assist.stability_unavailable", name=name)
    current = format_percent(summary.current_pct, lang, decimals=1)
    level = t(lang, f"assist.stability_level_{summary.level}")
    if summary.run_avg_pct is not None:
        return t(
            lang,
            "assist.stability_with_avg",
            name=name,
            current=current,
            level=level,
            avg=format_percent(summary.run_avg_pct, lang, decimals=1),
        )
    return t(lang, "assist.stability_current", name=name, current=current, level=level)


def _format_alerts_speech(
    coord: KrautControlCoordinator,
    *,
    name: str,
    lang: str,
) -> str:
    """Format the spoken active-alerts response for one growbox."""
    active = _active_alert_labels(coord, coord.data, lang=lang)
    if not active:
        return t(lang, "assist.alerts_none", name=name)
    return t(lang, "assist.alerts_active", name=name, alerts=", ".join(active))


def _format_all_status_speech(
    coord: KrautControlCoordinator,
    *,
    name: str,
    lang: str,
) -> str:
    """Format the combined spoken status summary for one growbox."""
    state = coord.stored_state
    data = coord.data
    phase_label = _phase_display_label(coord, lang)
    now = ensure_utc(data.snapshot.now_utc) if data is not None else dt_util.utcnow()
    counters = data.result.counters if data is not None else state.counters

    clauses: list[str] = []
    if state.operating_mode is OperatingMode.STANDBY:
        clauses.append(t(lang, "assist.summary_standby", phase=phase_label))
    else:
        phase_day = days_since(counters.phase_started_at, now)
        clauses.append(t(lang, "assist.summary_phase", phase=phase_label, day=phase_day))

    temp_c, rh_pct, vpd_kpa = _climate_readings(data)
    climate_parts = _format_climate_clauses(temp_c, rh_pct, vpd_kpa, lang=lang)
    if climate_parts:
        clauses.append(", ".join(climate_parts))
    else:
        clauses.append(t(lang, "assist.summary_climate_unavailable"))

    stability = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
    )
    if stability.current_pct is not None:
        clauses.append(
            t(
                lang,
                "assist.summary_stability",
                pct=format_percent(stability.current_pct, lang, decimals=1),
            )
        )

    active_alerts = _active_alert_labels(coord, data, lang=lang)
    if active_alerts:
        clauses.append(t(lang, "assist.summary_alerts", alerts=", ".join(active_alerts)))
    else:
        clauses.append(t(lang, "assist.summary_nominal"))

    return t(lang, "assist.summary_entry", name=name, details="; ".join(clauses))


def _format_growbox_metric(
    coord: KrautControlCoordinator,
    *,
    name: str,
    metric: str,
    lang: str,
) -> str:
    """Format a single growbox spoken response for ``metric``."""
    data = coord.data
    temp_c, rh_pct, vpd_kpa = _climate_readings(data)

    if metric == "temperature":
        if temp_c is None:
            return t(lang, "assist.metric_temperature_unavailable", name=name)
        return t(
            lang,
            "assist.metric_temperature",
            name=name,
            temp=format_number(temp_c, lang, decimals=1),
        )
    if metric == "humidity":
        if rh_pct is None:
            return t(lang, "assist.metric_humidity_unavailable", name=name)
        return t(
            lang,
            "assist.metric_humidity",
            name=name,
            rh=format_percent(rh_pct, lang, decimals=1),
        )
    if metric == "vpd":
        if vpd_kpa is None:
            return t(lang, "assist.metric_vpd_unavailable", name=name)
        return t(
            lang,
            "assist.metric_vpd",
            name=name,
            vpd=format_number(vpd_kpa, lang, decimals=2),
        )
    if metric == "climate":
        parts = _format_climate_clauses(temp_c, rh_pct, vpd_kpa, lang=lang)
        if not parts:
            return t(lang, "assist.metric_climate_unavailable", name=name)
        return t(lang, "assist.metric_climate", name=name, readings=", ".join(parts))
    if metric == "phase":
        return _format_phase_speech(coord, name=name, lang=lang)
    if metric == "stability":
        return _format_stability_speech(coord, name=name, lang=lang)
    if metric == "alerts":
        return _format_alerts_speech(coord, name=name, lang=lang)
    return _format_all_status_speech(coord, name=name, lang=lang)


def _error_speech_for_action(
    err: HomeAssistantError,
    *,
    name: str,
    lang: str,
) -> str:
    """Translate known coordinator validation errors into natural spoken Assist replies."""
    if isinstance(err, ServiceValidationError):
        key = err.translation_key
        if key == "dark_period_inspection_blocked":
            return t(lang, "assist.inspection_light_dark_period_blocked", name=name)
        if key == "advisor_mode_inspection_blocked":
            return t(lang, "assist.inspection_light_advisor_blocked", name=name)
        if key == "maintenance_pause_requires_autopilot":
            return t(lang, "assist.maintenance_pause_requires_autopilot", name=name)
        if key == "emergency_lockout_action_blocked":
            return t(lang, "assist.emergency_lockout_blocked", name=name)
    return t(lang, "assist.action_failed", name=name)


class KrautControlStatusIntent(intent.IntentHandler):
    """Read-only Assist intent reporting growbox climate, phase, stability, or alerts."""

    intent_type = INTENT_STATUS
    description = (
        "Get a read-only status summary, climate readings (temperature, humidity, Leaf VPD), "
        "growth phase, climate stability score, or active alerts for one or all KrautControl "
        "growboxes."
    )

    @property
    def slot_schema(self) -> dict[object, object]:
        """Return optional growbox name and metric selector slots."""
        return {
            vol.Optional("name"): intent.non_empty_string,
            vol.Optional("metric"): vol.In(_STATUS_METRICS),
        }

    async def async_handle(self, intent_obj: intent.Intent) -> intent.IntentResponse:
        """Handle read-only KrautControl status queries."""
        lang = _intent_language(intent_obj)
        slots = self.async_validate_slots(intent_obj.slots)
        raw_name = _slot_value(slots, "name")
        metric = _slot_value(slots, "metric") or "all"

        response = intent_obj.create_response()
        user, user_allowed = await _async_resolve_intent_user(intent_obj.hass, intent_obj)
        if not user_allowed:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.unauthorized_read"),
            )
            return response

        entries, error_msg = _resolve_target_entries(
            intent_obj.hass,
            raw_name,
            lang=lang,
            allow_multiple_when_unnamed=True,
            assistant=intent_obj.assistant,
            domain="sensor",
            key=_STATUS_ENTITY_KEY,
        )
        if error_msg is not None:
            response.async_set_error(intent.IntentResponseErrorCode.NO_VALID_TARGETS, error_msg)
            return response

        permitted_entries = [
            entry
            for entry in entries
            if _user_can_access_entry(
                intent_obj.hass,
                user,
                entry,
                domain="sensor",
                key=_STATUS_ENTITY_KEY,
                policy=POLICY_READ,
            )
        ]
        if not permitted_entries:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.unauthorized_read"),
            )
            return response

        coords: list[KrautControlCoordinator] = []
        unavailable_entries: list[ConfigEntry[Any]] = []
        for entry in permitted_entries:
            if (coord := _live_coordinator(entry)) is not None:
                coords.append(coord)
            else:
                unavailable_entries.append(entry)

        if not coords:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(
                    lang,
                    "assist.growbox_unavailable",
                    name=_format_entry_name_list(intent_obj.hass, unavailable_entries),
                ),
            )
            return response

        parts = [
            _format_growbox_metric(
                coord,
                name=_growbox_spoken_name(intent_obj.hass, coord.entry),
                metric=metric,
                lang=lang,
            )
            for coord in coords
        ]
        response.response_type = intent.IntentResponseType.QUERY_ANSWER
        response.async_set_speech(" ".join(parts))
        return response


class KrautControlMaintenancePauseIntent(intent.IntentHandler):
    """Safe Assist intent to start a 30-minute maintenance pause or resume Autopilot."""

    intent_type = INTENT_MAINTENANCE_PAUSE
    description = (
        "Start a 30-minute maintenance tending pause or resume Autopilot for a KrautControl "
        "growbox. Refuses ambiguous multi-tent commands and P0 emergency lockouts."
    )

    @property
    def slot_schema(self) -> dict[object, object]:
        """Return optional growbox name and pause/resume action slots."""
        return {
            vol.Optional("name"): intent.non_empty_string,
            vol.Optional("action"): vol.In(_PAUSE_ACTIONS),
        }

    async def async_handle(self, intent_obj: intent.Intent) -> intent.IntentResponse:
        """Start maintenance pause or resume Autopilot for one unambiguous growbox."""
        lang = _intent_language(intent_obj)
        slots = self.async_validate_slots(intent_obj.slots)
        raw_name = _slot_value(slots, "name")
        action = _slot_value(slots, "action") or "start"
        backing_key = "resume_autopilot" if action == "resume" else "maintenance_pause"

        response = intent_obj.create_response()
        user, user_allowed = await _async_resolve_intent_user(intent_obj.hass, intent_obj)
        if not user_allowed:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.unauthorized"),
            )
            return response

        entries, error_msg = _resolve_target_entries(
            intent_obj.hass,
            raw_name,
            lang=lang,
            allow_multiple_when_unnamed=False,
            assistant=intent_obj.assistant,
            domain="button",
            key=backing_key,
        )
        if error_msg is not None:
            response.async_set_error(intent.IntentResponseErrorCode.NO_VALID_TARGETS, error_msg)
            return response

        entry = entries[0]
        if not _user_can_access_entry(
            intent_obj.hass,
            user,
            entry,
            domain="button",
            key=backing_key,
            policy=POLICY_CONTROL,
        ):
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.unauthorized"),
            )
            return response

        name = _growbox_spoken_name(intent_obj.hass, entry)
        coord = _live_coordinator(entry)
        if coord is None:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.growbox_unavailable", name=name),
            )
            return response

        if coord.is_fire_shutdown_active():
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.fire_shutdown_blocked", name=name),
            )
            return response

        if action == "resume":
            if coord.active_p0_emergency_reason() is not None:
                response.async_set_error(
                    intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                    t(lang, "assist.emergency_lockout_blocked", name=name),
                )
                return response
            if not coord.stored_state.operating_mode.is_active_control:
                response.async_set_error(
                    intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                    t(lang, "assist.resume_requires_active_control", name=name),
                )
                return response

        try:
            if action == "resume":
                await coord.async_resume_autopilot(clear_exclusions=(user is None or user.is_admin))
                speech = t(lang, "assist.autopilot_resumed", name=name)
            else:
                await coord.async_start_maintenance_pause()
                speech = t(
                    lang,
                    "assist.maintenance_pause_started",
                    name=name,
                    minutes=round(DEFAULT_MAINTENANCE_PAUSE_MINUTES),
                )
        except HomeAssistantError as err:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                _error_speech_for_action(err, name=name, lang=lang),
            )
            return response

        response.response_type = intent.IntentResponseType.ACTION_DONE
        response.async_set_speech(speech)
        return response


class KrautControlInspectionLightIntent(intent.IntentHandler):
    """Safe Assist intent to trigger the temporary gentle inspection light."""

    intent_type = INTENT_INSPECTION_LIGHT
    description = (
        "Turn on the temporary gentle inspection light for a KrautControl growbox. "
        "Blocked during guarded flowering dark periods, P0 fire shutdowns, and when no grow "
        "light is configured."
    )

    @property
    def slot_schema(self) -> dict[object, object]:
        """Return optional growbox name slot."""
        return {
            vol.Optional("name"): intent.non_empty_string,
        }

    async def async_handle(self, intent_obj: intent.Intent) -> intent.IntentResponse:
        """Trigger inspection light for one unambiguous growbox when safe."""
        lang = _intent_language(intent_obj)
        slots = self.async_validate_slots(intent_obj.slots)
        raw_name = _slot_value(slots, "name")

        response = intent_obj.create_response()
        user, user_allowed = await _async_resolve_intent_user(intent_obj.hass, intent_obj)
        if not user_allowed:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.unauthorized"),
            )
            return response

        entries, error_msg = _resolve_target_entries(
            intent_obj.hass,
            raw_name,
            lang=lang,
            allow_multiple_when_unnamed=False,
            assistant=intent_obj.assistant,
            domain="button",
            key="inspection_light",
        )
        if error_msg is not None:
            response.async_set_error(intent.IntentResponseErrorCode.NO_VALID_TARGETS, error_msg)
            return response

        entry = entries[0]
        if not _user_can_access_entry(
            intent_obj.hass,
            user,
            entry,
            domain="button",
            key="inspection_light",
            policy=POLICY_CONTROL,
        ):
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.unauthorized"),
            )
            return response

        name = _growbox_spoken_name(intent_obj.hass, entry)
        coord = _live_coordinator(entry)
        if coord is None:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.growbox_unavailable", name=name),
            )
            return response

        if coord.is_fire_shutdown_active():
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.fire_shutdown_blocked", name=name),
            )
            return response

        if not has_role_binding(coord.entry.data, ActuatorRole.GROW_LIGHT):
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                t(lang, "assist.no_grow_light", name=name),
            )
            return response

        try:
            await coord.async_trigger_inspection_light()
        except HomeAssistantError as err:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                _error_speech_for_action(err, name=name, lang=lang),
            )
            return response

        response.response_type = intent.IntentResponseType.ACTION_DONE
        response.async_set_speech(t(lang, "assist.inspection_light_started", name=name))
        return response


async def async_setup_intents(hass: HomeAssistant) -> None:
    """Register KrautControl Assist intent handlers with Home Assistant."""
    intent.async_register(hass, KrautControlStatusIntent())
    intent.async_register(hass, KrautControlMaintenancePauseIntent())
    intent.async_register(hass, KrautControlInspectionLightIntent())
