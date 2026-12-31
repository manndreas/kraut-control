"""Unit tests for Home Assistant runtime data helpers in ``models.py``."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any, cast

from homeassistant.config_entries import ConfigEntryState
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.models import (
    KrautControlRuntimeData,
    get_loaded_runtime_data,
)


def _make_runtime(*, is_unloading: bool = False) -> KrautControlRuntimeData:
    """Build a lightweight KrautControlRuntimeData stand-in."""
    return KrautControlRuntimeData(
        store=cast(Any, SimpleNamespace()),
        state=cast(Any, SimpleNamespace()),
        startup_grace=cast(Any, SimpleNamespace()),
        override_tracker=cast(Any, SimpleNamespace()),
        adapters={},
        coordinator=cast(Any, SimpleNamespace(is_unloading=is_unloading)),
    )


def test_get_loaded_runtime_data_checks_state_type_and_unloading() -> None:
    """Return runtime data only for LOADED entries with a non-unloading coordinator."""
    entry_not_loaded = MockConfigEntry(domain=DOMAIN, entry_id="e_not_loaded", data={})
    entry_not_loaded.runtime_data = _make_runtime()
    assert get_loaded_runtime_data(entry_not_loaded) is None

    entry_wrong_type = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_wrong_type",
        data={},
        state=ConfigEntryState.LOADED,
    )
    entry_wrong_type.runtime_data = "not-runtime-data"
    assert get_loaded_runtime_data(entry_wrong_type) is None

    entry_missing = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_missing",
        data={},
        state=ConfigEntryState.LOADED,
    )
    assert get_loaded_runtime_data(entry_missing) is None

    entry_unloading = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_unloading",
        data={},
        state=ConfigEntryState.LOADED,
    )
    entry_unloading.runtime_data = _make_runtime(is_unloading=True)
    assert get_loaded_runtime_data(entry_unloading) is None

    runtime_ok = _make_runtime(is_unloading=False)
    entry_ok = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e_ok",
        data={},
        state=ConfigEntryState.LOADED,
    )
    entry_ok.runtime_data = runtime_ok
    assert get_loaded_runtime_data(entry_ok) is runtime_ok
