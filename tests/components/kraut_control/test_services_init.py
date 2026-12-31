"""Unit tests for KrautControl domain service registration."""

from __future__ import annotations

import asyncio
import json
import typing
from dataclasses import FrozenInstanceError
from pathlib import Path
from typing import Final
from unittest.mock import patch

import probatio as vol
import pytest
from homeassistant.core import (
    Context,
    HassJobType,
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
    is_callback,
)
from homeassistant.exceptions import Unauthorized
from homeassistant.util.yaml import load_yaml_dict

from custom_components.kraut_control import const as component_const
from custom_components.kraut_control import services as services_pkg
from custom_components.kraut_control.const import (
    DOMAIN,
    SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_ANALYZE_GROWBOX,
    SERVICE_CAPTURE_SNAPSHOT,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_GET_DAILY_DIGEST,
    SERVICE_RESET_CARBON_FILTER_WEAR,
    SERVICE_RESET_SETUP_RECOMMENDATIONS,
    SERVICE_SET_ACTUATOR_EXCLUSION,
    SERVICE_SET_PHASE_DAY,
    SERVICE_SET_PHASE_PLAN,
    SERVICE_SHIFT_LIGHTS_ON_TIME,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
)
from custom_components.kraut_control.services import (
    _SERVICE_REGISTRATIONS,
    _ServiceRegistration,
    async_setup_services,
)
from custom_components.kraut_control.services.ai import (
    ANALYZE_GROWBOX_SCHEMA,
    _handle_analyze_growbox,
)
from custom_components.kraut_control.services.climate import (
    ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA,
    SET_ACTUATOR_EXCLUSION_SCHEMA,
    SHIFT_LIGHTS_ON_TIME_SCHEMA,
    _handle_acknowledge_fire_shutdown,
    _handle_set_actuator_exclusion,
    _handle_shift_lights_on_time,
)
from custom_components.kraut_control.services.digest import (
    GET_DAILY_DIGEST_SCHEMA,
    _handle_get_daily_digest,
)
from custom_components.kraut_control.services.journal import (
    ADD_JOURNAL_ENTRY_SCHEMA,
    DELETE_JOURNAL_ENTRY_SCHEMA,
    UPDATE_JOURNAL_ENTRY_SCHEMA,
    _handle_add_journal_entry,
    _handle_delete_journal_entry,
    _handle_update_journal_entry,
)
from custom_components.kraut_control.services.runs import (
    EXPORT_DASHBOARD_SCHEMA,
    EXPORT_RUN_DATA_SCHEMA,
    FINISH_RUN_SCHEMA,
    RESET_CARBON_FILTER_WEAR_SCHEMA,
    RESET_SETUP_RECOMMENDATIONS_SCHEMA,
    SET_PHASE_DAY_SCHEMA,
    SET_PHASE_PLAN_SCHEMA,
    START_NEW_RUN_SCHEMA,
    UPDATE_RUN_METADATA_SCHEMA,
    _handle_export_dashboard,
    _handle_export_run_data,
    _handle_finish_run,
    _handle_reset_carbon_filter_wear,
    _handle_reset_setup_recommendations,
    _handle_set_phase_day,
    _handle_set_phase_plan,
    _handle_start_new_run,
    _handle_update_run_metadata,
)
from custom_components.kraut_control.services.snapshots import (
    CAPTURE_SNAPSHOT_SCHEMA,
    _handle_capture_snapshot,
)

_COMPONENT_DIR: Final = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_SERVICES_YAML_PATH: Final = _COMPONENT_DIR / "services.yaml"
_STRINGS_JSON_PATH: Final = _COMPONENT_DIR / "strings.json"

_EXPECTED_REGISTRATIONS: Final[tuple[_ServiceRegistration, ...]] = (
    _ServiceRegistration(
        service=SERVICE_START_NEW_RUN,
        handler=_handle_start_new_run,
        schema=START_NEW_RUN_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_SET_PHASE_DAY,
        handler=_handle_set_phase_day,
        schema=SET_PHASE_DAY_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_FINISH_RUN,
        handler=_handle_finish_run,
        schema=FINISH_RUN_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_UPDATE_RUN_METADATA,
        handler=_handle_update_run_metadata,
        schema=UPDATE_RUN_METADATA_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_EXPORT_DASHBOARD_CONFIG,
        handler=_handle_export_dashboard,
        schema=EXPORT_DASHBOARD_SCHEMA,
        supports_response=SupportsResponse.ONLY,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_EXPORT_RUN_DATA,
        handler=_handle_export_run_data,
        schema=EXPORT_RUN_DATA_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    ),
    _ServiceRegistration(
        service=SERVICE_CAPTURE_SNAPSHOT,
        handler=_handle_capture_snapshot,
        schema=CAPTURE_SNAPSHOT_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_ANALYZE_GROWBOX,
        handler=_handle_analyze_growbox,
        schema=ANALYZE_GROWBOX_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    ),
    _ServiceRegistration(
        service=SERVICE_SET_ACTUATOR_EXCLUSION,
        handler=_handle_set_actuator_exclusion,
        schema=SET_ACTUATOR_EXCLUSION_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_ADD_JOURNAL_ENTRY,
        handler=_handle_add_journal_entry,
        schema=ADD_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_UPDATE_JOURNAL_ENTRY,
        handler=_handle_update_journal_entry,
        schema=UPDATE_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_DELETE_JOURNAL_ENTRY,
        handler=_handle_delete_journal_entry,
        schema=DELETE_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_RESET_CARBON_FILTER_WEAR,
        handler=_handle_reset_carbon_filter_wear,
        schema=RESET_CARBON_FILTER_WEAR_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_RESET_SETUP_RECOMMENDATIONS,
        handler=_handle_reset_setup_recommendations,
        schema=RESET_SETUP_RECOMMENDATIONS_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_SHIFT_LIGHTS_ON_TIME,
        handler=_handle_shift_lights_on_time,
        schema=SHIFT_LIGHTS_ON_TIME_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_SET_PHASE_PLAN,
        handler=_handle_set_phase_plan,
        schema=SET_PHASE_PLAN_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
        handler=_handle_acknowledge_fire_shutdown,
        schema=ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_GET_DAILY_DIGEST,
        handler=_handle_get_daily_digest,
        schema=GET_DAILY_DIGEST_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    ),
)


def _load_strings_services() -> dict[str, dict[str, object]]:
    """Return the ``services`` mapping parsed from ``strings.json``."""
    raw = json.loads(_STRINGS_JSON_PATH.read_text(encoding="utf-8"))
    assert isinstance(raw, dict)
    services_map = raw.get("services")
    assert isinstance(services_map, dict)
    return services_map


def test_public_exports_and_frozen_registration_specs() -> None:
    """Verify public exports, callback decoration, immutability, and zero duplicates."""
    assert services_pkg.__all__ == ["async_setup_services"]
    assert is_callback(async_setup_services)
    assert len(_SERVICE_REGISTRATIONS) == 18
    assert _SERVICE_REGISTRATIONS == _EXPECTED_REGISTRATIONS

    service_names = [reg.service for reg in _SERVICE_REGISTRATIONS]
    handlers = [reg.handler for reg in _SERVICE_REGISTRATIONS]
    assert len(service_names) == len(set(service_names))
    assert len(handlers) == len(set(handlers))

    first = _SERVICE_REGISTRATIONS[0]
    with pytest.raises(FrozenInstanceError):
        setattr(first, "service", "mutated")


def test_registration_table_matches_const_services_yaml_strings_and_response_modes() -> None:
    """Cross-check all 15 registrations against const.py, services.yaml, and strings.json."""
    registered_names = {reg.service for reg in _SERVICE_REGISTRATIONS}
    const_service_names = {
        value
        for name, value in vars(component_const).items()
        if name.startswith("SERVICE_") and isinstance(value, str)
    }
    yaml_services = load_yaml_dict(str(_SERVICES_YAML_PATH))
    strings_services = _load_strings_services()

    assert registered_names == const_service_names
    assert registered_names == set(yaml_services)
    assert registered_names == set(strings_services)

    for registration in _SERVICE_REGISTRATIONS:
        string_meta = strings_services[registration.service]
        name = string_meta.get("name")
        description = string_meta.get("description")
        assert isinstance(name, str) and name.strip()
        assert isinstance(description, str) and description.strip()

        return_hint = typing.get_type_hints(registration.handler).get("return")
        if registration.supports_response is SupportsResponse.NONE:
            assert return_hint is type(None), (
                f"{registration.service} declares SupportsResponse.NONE "
                f"but handler returns {return_hint!r}"
            )
        else:
            assert return_hint == ServiceResponse, (
                f"{registration.service} declares {registration.supports_response} "
                f"but handler returns {return_hint!r}"
            )


async def test_async_setup_services_registers_all_services_with_metadata(
    hass: HomeAssistant,
) -> None:
    """Registering services populates schemas, SupportsResponse modes, and coroutine jobs."""
    async_setup_services(hass)

    registered = hass.services.async_services_for_domain(DOMAIN)
    assert set(registered) == {reg.service for reg in _SERVICE_REGISTRATIONS}

    for reg in _SERVICE_REGISTRATIONS:
        service = registered[reg.service]
        assert service.schema is reg.schema
        assert service.supports_response is reg.supports_response
        assert hass.services.supports_response(DOMAIN, reg.service) is reg.supports_response
        assert service.job.job_type is HassJobType.Coroutinefunction


async def test_async_setup_services_is_idempotent(hass: HomeAssistant) -> None:
    """Calling async_setup_services twice leaves existing registrations untouched."""
    async_setup_services(hass)
    before = dict(hass.services.async_services_for_domain(DOMAIN))

    with patch.object(
        services_pkg,
        "_register_service",
        wraps=services_pkg._register_service,
    ) as register_spy:
        async_setup_services(hass)

    assert register_spy.call_count == 0
    after = hass.services.async_services_for_domain(DOMAIN)
    assert set(after) == set(before)
    for name, original_service in before.items():
        assert after[name] is original_service
        assert after[name].job.target is original_service.job.target


async def test_async_setup_services_recovers_missing_services_when_first_exists(
    hass: HomeAssistant,
) -> None:
    """Removing non-sentinel services recovers only those missing on re-setup."""
    async_setup_services(hass)
    removed = (SERVICE_FINISH_RUN, SERVICE_SET_PHASE_PLAN)
    for name in removed:
        hass.services.async_remove(DOMAIN, name)

    assert hass.services.has_service(DOMAIN, SERVICE_START_NEW_RUN)
    for name in removed:
        assert not hass.services.has_service(DOMAIN, name)

    untouched_before = dict(hass.services.async_services_for_domain(DOMAIN))
    async_setup_services(hass)

    recovered = hass.services.async_services_for_domain(DOMAIN)
    assert set(recovered) == {reg.service for reg in _SERVICE_REGISTRATIONS}
    for name, existing_service in untouched_before.items():
        assert recovered[name] is existing_service

    reg_by_name = {reg.service: reg for reg in _SERVICE_REGISTRATIONS}
    for name in removed:
        assert recovered[name].schema is reg_by_name[name].schema
        assert recovered[name].supports_response is reg_by_name[name].supports_response


async def test_async_setup_services_recovers_from_sentinel_only_or_sentinel_removal(
    hass: HomeAssistant,
) -> None:
    """Pre-registering only start_new_run or removing only start_new_run recovers cleanly."""

    async def _sentinel_handler(call: ServiceCall) -> None:
        del call

    hass.services.async_register(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        _sentinel_handler,
        supports_response=SupportsResponse.NONE,
    )
    sentinel_service = hass.services.async_services_for_domain(DOMAIN)[SERVICE_START_NEW_RUN]

    async_setup_services(hass)
    registered = hass.services.async_services_for_domain(DOMAIN)
    assert set(registered) == {reg.service for reg in _SERVICE_REGISTRATIONS}
    assert registered[SERVICE_START_NEW_RUN] is sentinel_service

    # Removing the sentinel service restores only start_new_run without replacing siblings.
    siblings_before = {
        name: service for name, service in registered.items() if name != SERVICE_START_NEW_RUN
    }
    hass.services.async_remove(DOMAIN, SERVICE_START_NEW_RUN)
    async_setup_services(hass)

    restored = hass.services.async_services_for_domain(DOMAIN)
    assert restored[SERVICE_START_NEW_RUN] is not sentinel_service
    assert restored[SERVICE_START_NEW_RUN].schema is START_NEW_RUN_SCHEMA
    for name, existing_service in siblings_before.items():
        assert restored[name] is existing_service


async def test_registered_handlers_bind_hass_and_support_general_awaitables(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Bound handlers forward (hass, call) and propagate responses across all modes."""
    recorded: list[tuple[HomeAssistant, str, dict[str, object]]] = []

    async def _none_handler(bound_hass: HomeAssistant, call: ServiceCall) -> None:
        recorded.append((bound_hass, call.service, dict(call.data)))

    async def _optional_handler(bound_hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
        recorded.append((bound_hass, call.service, dict(call.data)))
        return {"echo": str(call.data["label"])}

    def _future_only_handler(
        bound_hass: HomeAssistant,
        call: ServiceCall,
    ) -> asyncio.Future[ServiceResponse]:
        recorded.append((bound_hass, call.service, dict(call.data)))
        future: asyncio.Future[ServiceResponse] = asyncio.get_running_loop().create_future()
        future.set_result({"future_value": int(call.data["count"])})
        return future

    synthetic = (
        _ServiceRegistration(
            service="synthetic_none",
            handler=_none_handler,
            schema=vol.Schema({vol.Required("flag"): bool}),
            supports_response=SupportsResponse.NONE,
        ),
        _ServiceRegistration(
            service="synthetic_optional",
            handler=_optional_handler,
            schema=vol.Schema({vol.Required("label"): str}),
            supports_response=SupportsResponse.OPTIONAL,
        ),
        _ServiceRegistration(
            service="synthetic_only",
            handler=_future_only_handler,
            schema=vol.Schema({vol.Required("count"): int}),
            supports_response=SupportsResponse.ONLY,
        ),
    )
    monkeypatch.setattr(services_pkg, "_SERVICE_REGISTRATIONS", synthetic)

    async_setup_services(hass)
    registered = hass.services.async_services_for_domain(DOMAIN)
    assert registered["synthetic_only"].job.job_type is HassJobType.Coroutinefunction

    none_result = await hass.services.async_call(
        DOMAIN,
        "synthetic_none",
        {"flag": True},
        blocking=True,
    )
    assert none_result is None

    opt_without_resp = await hass.services.async_call(
        DOMAIN,
        "synthetic_optional",
        {"label": "quiet"},
        blocking=True,
        return_response=False,
    )
    assert opt_without_resp is None

    opt_with_resp = await hass.services.async_call(
        DOMAIN,
        "synthetic_optional",
        {"label": "loud"},
        blocking=True,
        return_response=True,
    )
    assert opt_with_resp == {"echo": "loud"}

    only_resp = await hass.services.async_call(
        DOMAIN,
        "synthetic_only",
        {"count": 7},
        blocking=True,
        return_response=True,
    )
    assert only_resp == {"future_value": 7}

    assert recorded == [
        (hass, "synthetic_none", {"flag": True}),
        (hass, "synthetic_optional", {"label": "quiet"}),
        (hass, "synthetic_optional", {"label": "loud"}),
        (hass, "synthetic_only", {"count": 7}),
    ]


async def test_registered_service_enforces_require_admin_centrally(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``_register_service`` enforces ``require_admin`` before invoking the handler."""
    called_with: list[str | None] = []

    async def _bare_admin_handler(_hass: HomeAssistant, call: ServiceCall) -> None:
        called_with.append(call.context.user_id)

    synthetic = (
        _ServiceRegistration(
            service="synthetic_admin_only",
            handler=_bare_admin_handler,
            schema=vol.Schema({}),
            supports_response=SupportsResponse.NONE,
            require_admin=True,
        ),
    )
    monkeypatch.setattr(services_pkg, "_SERVICE_REGISTRATIONS", synthetic)
    async_setup_services(hass)

    admin_user = await hass.auth.async_create_user("Admin User", group_ids=["system-admin"])
    regular_user = await hass.auth.async_create_user("Regular User", group_ids=["system-users"])
    assert admin_user.is_admin is True
    assert regular_user.is_admin is False

    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            DOMAIN,
            "synthetic_admin_only",
            {},
            blocking=True,
            context=Context(user_id=regular_user.id),
        )
    assert called_with == []

    await hass.services.async_call(
        DOMAIN,
        "synthetic_admin_only",
        {},
        blocking=True,
        context=Context(user_id=admin_user.id),
    )
    await hass.services.async_call(
        DOMAIN,
        "synthetic_admin_only",
        {},
        blocking=True,
        context=Context(),
    )
    assert called_with == [admin_user.id, None]


async def test_real_service_end_to_end_invocation(hass: HomeAssistant) -> None:
    """Calling a registered production service dispatches through its bound handler."""
    async_setup_services(hass)

    response = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        {"format": "json"},
        blocking=True,
        return_response=True,
    )
    assert isinstance(response, dict)
    assert response["format"] == "json"
    assert isinstance(response["dashboard"], dict)
