"""Shared helpers, validators, calibration sync, and base flow for ConfigSubentryFlows."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Mapping, Sequence
from typing import Any

import probatio as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigSubentry,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import selector

from ...calibration import collect_calibratable_sensor_ids, prune_sensor_calibrations
from ...coercion import opt_float, opt_str
from ...coordinator.config import update_entry_in_place
from ...identifiers import config_entry_unique_id
from ...models import get_loaded_runtime_data
from ...settings_catalog import SettingValidationError, normalize_time_str
from ..selectors import finish_reconfigure

__all__ = [
    "EntryRef",
    "FlowData",
    "FlowMapping",
    "SingleStepSubentryFlow",
    "clamped_int",
    "has_any_entity",
    "has_duplicate_subentry_name",
    "has_entity_list",
    "is_present",
    "live_coordinator",
    "next_default_subentry_name",
    "normalize_time_value",
    "prune_entry_calibrations_in_place",
    "req_entity",
    "select_default",
    "subentry_unique_id",
    "text_default",
    "text_field",
]

type FlowMapping = Mapping[str, object]
type FlowData = dict[str, object]
type EntryRef = ConfigEntry[Any]


def text_default(raw: object, fallback: str) -> str:
    """Return trimmed non-empty text or ``fallback`` when unset or invalid."""
    return cleaned if (cleaned := opt_str(raw)) is not None else fallback


def select_default(raw: object, options: Sequence[str], fallback: str) -> str:
    """Return trimmed ``raw`` when it matches ``options``, else ``fallback``."""
    cleaned = opt_str(raw)
    return cleaned if cleaned is not None and cleaned in options else fallback


def clamped_int(
    raw: object,
    default: int,
    *,
    min_value: int,
    max_value: int,
) -> int:
    """Parse finite numeric ``raw`` to an ``int`` clamped to ``[min_value, max_value]``."""
    parsed = opt_float(raw)
    if parsed is None:
        return default
    return int(round(min(max(parsed, float(min_value)), float(max_value))))


def normalize_time_value(raw: object, fallback: str) -> str:
    """Return normalized ``HH:MM:SS`` time string or normalized ``fallback``."""
    try:
        return normalize_time_str(raw)
    except SettingValidationError:
        return normalize_time_str(fallback)


def is_present(raw: object) -> bool:
    """Return True when ``raw`` is neither ``None`` nor a blank string."""
    if raw is None:
        return False
    return not (isinstance(raw, str) and not raw.strip())


def has_entity_list(raw: object) -> bool:
    """Return True when ``raw`` contains at least one non-empty entity ID string."""
    if isinstance(raw, str):
        return opt_str(raw) is not None
    if not isinstance(raw, (list, tuple, set, frozenset)):
        return False
    return any(opt_str(item) is not None for item in raw)


def has_any_entity(
    defaults: FlowMapping,
    *,
    single_keys: tuple[str, ...] = (),
    list_keys: tuple[str, ...] = (),
) -> bool:
    """Return True when any configured single- or multi-entity selector is non-empty."""
    return any(opt_str(defaults.get(key)) is not None for key in single_keys) or any(
        has_entity_list(defaults.get(key)) for key in list_keys
    )


def text_field(
    key: str,
    raw: object,
    fallback: str,
) -> tuple[vol.Required, selector.TextSelector]:
    """Build a required text field with a sanitized string default."""
    return vol.Required(key, default=text_default(raw, fallback)), selector.TextSelector()


def req_entity(
    key: str,
    defaults: FlowMapping,
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[vol.Required, selector.EntitySelector]:
    """Build a required single-entity selector, omitting unset or blank defaults."""
    current = opt_str(defaults.get(key))
    # Omit default when unset; HA rejects None/empty defaults on EntitySelector.
    marker = vol.Required(key, default=current) if current is not None else vol.Required(key)
    cfg: selector.EntitySelectorConfig = {"domain": domain}
    if device_class is not None:
        cfg["device_class"] = device_class
    return marker, selector.EntitySelector(cfg)


def subentry_unique_id(subentry_type: str, name: str) -> str:
    """Return a type-scoped unique_id preventing collisions across different subentry types."""
    return f"{subentry_type}:{config_entry_unique_id(name)}"


def has_duplicate_subentry_name(
    entry: EntryRef,
    subentry_type: str,
    name: str,
    *,
    exclude_subentry_id: str | None = None,
) -> bool:
    """Return True if another subentry on ``entry`` already claims the same unique_id."""
    typed_uid = subentry_unique_id(subentry_type, name)
    for sub in entry.subentries.values():
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        if sub.unique_id == typed_uid:
            return True
    return False


def next_default_subentry_name(
    entry: EntryRef,
    subentry_type: str,
    prefix: str,
) -> str:
    """Suggest the first unused numbered name such as ``Zone 1``, ``Zone 2``, ..."""
    idx = 1
    while has_duplicate_subentry_name(entry, subentry_type, f"{prefix} {idx}"):
        idx += 1
    return f"{prefix} {idx}"


def live_coordinator(entry: EntryRef) -> Any | None:
    """Return active non-unloading coordinator for ``entry`` when loaded, else ``None``."""
    runtime = get_loaded_runtime_data(entry)
    return runtime.coordinator if runtime is not None else None


def prune_entry_calibrations_in_place(
    hass: HomeAssistant,
    entry: EntryRef,
    *,
    subentry_overrides: Mapping[str, FlowMapping] | None = None,
) -> None:
    """Prune orphaned ``CONF_SENSOR_CALIBRATIONS`` on ``entry`` without triggering extra reloads."""
    overrides = subentry_overrides or {}
    active_ids = collect_calibratable_sensor_ids(
        entry.data,
        entry.options,
        (
            (sub.subentry_type, overrides.get(sub.subentry_id, sub.data))
            for sub in entry.subentries.values()
        ),
    )
    pruned_opts = prune_sensor_calibrations(entry.options, active_ids)
    if pruned_opts is not None:
        update_entry_in_place(
            hass,
            entry,
            options=pruned_opts,
            coordinator=live_coordinator(entry),
        )


class SingleStepSubentryFlow(ConfigSubentryFlow, ABC):
    """Shared ``user`` / ``reconfigure`` scaffold for single-step ConfigSubentryFlows."""

    subentry_type: str
    name_key: str
    default_name_prefix: str | None = None
    strip_empty_values: bool = True
    check_unique_name: bool = True

    def _pre_step_abort(self, entry: EntryRef, subentry: ConfigSubentry | None) -> str | None:
        del entry, subentry
        return None

    def _merge_input(
        self,
        existing: FlowMapping,
        user_input: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> FlowData:
        del existing, entry, subentry
        return dict(user_input)

    @abstractmethod
    def _validate_with_context(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]: ...

    @abstractmethod
    def _build_schema(
        self,
        defaults: FlowMapping,
        *,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
    ) -> vol.Schema: ...

    def _finalize_submission(self, flat_input: FlowMapping) -> tuple[str, FlowData, str]:
        name = opt_str(flat_input.get(self.name_key)) or ""
        cleaned: FlowData = (
            {k: v for k, v in flat_input.items() if is_present(v)}
            if self.strip_empty_values
            else dict(flat_input)
        )
        cleaned[self.name_key] = name
        return name, cleaned, subentry_unique_id(self.subentry_type, name)

    def _validate_submission(
        self,
        entry: EntryRef,
        flat_input: FlowMapping,
        *,
        exclude_subentry_id: str | None,
    ) -> dict[str, str]:
        errors = self._validate_with_context(
            entry, flat_input, exclude_subentry_id=exclude_subentry_id
        )
        if not errors and self.check_unique_name:
            name = opt_str(flat_input.get(self.name_key)) or ""
            if has_duplicate_subentry_name(
                entry,
                self.subentry_type,
                name,
                exclude_subentry_id=exclude_subentry_id,
            ):
                errors[self.name_key] = "name_already_exists"
        return errors

    def _resolve_form_defaults(
        self,
        entry: EntryRef,
        subentry: ConfigSubentry | None,
        flat_input: FlowMapping | None,
    ) -> FlowMapping:
        if flat_input is not None:
            return flat_input
        if subentry is not None:
            return subentry.data
        if self.default_name_prefix is not None:
            return {
                self.name_key: next_default_subentry_name(
                    entry, self.subentry_type, self.default_name_prefix
                )
            }
        return {}

    def _before_commit(
        self,
        entry: EntryRef,
        cleaned: FlowData,
        *,
        subentry: ConfigSubentry | None,
    ) -> None:
        """Optional hook invoked after validation and before creating or updating the subentry."""
        del entry, cleaned, subentry

    async def _async_handle_step(
        self,
        *,
        step_id: str,
        user_input: FlowMapping | None,
        subentry: ConfigSubentry | None,
    ) -> SubentryFlowResult:
        entry = self._get_entry()
        if (abort_reason := self._pre_step_abort(entry, subentry)) is not None:
            return self.async_abort(reason=abort_reason)

        flat_input: FlowData | None = None
        errors: dict[str, str] = {}
        if user_input is not None:
            existing: FlowMapping = subentry.data if subentry is not None else {}
            flat_input = self._merge_input(existing, user_input, entry=entry, subentry=subentry)
            exclude_id = subentry.subentry_id if subentry is not None else None
            errors = self._validate_submission(entry, flat_input, exclude_subentry_id=exclude_id)
            if not errors:
                title, cleaned, uid = self._finalize_submission(flat_input)
                self._before_commit(entry, cleaned, subentry=subentry)
                if subentry is not None:
                    return finish_reconfigure(
                        self,
                        entry,
                        subentry,
                        title=title,
                        data=cleaned,
                        unique_id=uid,
                    )
                return self.async_create_entry(title=title, data=cleaned, unique_id=uid)

        defaults = self._resolve_form_defaults(entry, subentry, flat_input)
        return self.async_show_form(
            step_id=step_id,
            data_schema=self._build_schema(defaults, entry=entry, subentry=subentry),
            errors=errors,
        )

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> SubentryFlowResult:
        """Create a new subentry."""
        return await self._async_handle_step(step_id="user", user_input=user_input, subentry=None)

    async def async_step_reconfigure(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> SubentryFlowResult:
        """Edit an existing subentry."""
        return await self._async_handle_step(
            step_id="reconfigure",
            user_input=user_input,
            subentry=self._get_reconfigure_subentry(),
        )
