"""Home Assistant Repairs platform facade for KrautControl."""

from __future__ import annotations

from .flows import (
    AcInfinityConflictRepairFlow,
    IrrigationLockoutRepairFlow,
    RebindMissingEntityRepairFlow,
    _can_unbind_entity,
    _resolve_allowed_domains,
    _resolve_select_on_option,
    async_create_fix_flow,
)
from .issues import (
    CONF_REMOVE_ENTITY,
    CONF_REPLACEMENT_ENTITY,
    ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
    ISSUE_EMPTY_TANK_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
    delete_entry_repair_issues,
    sync_coordinator_repairs,
)

__all__ = [
    "CONF_REMOVE_ENTITY",
    "CONF_REPLACEMENT_ENTITY",
    "ISSUE_ACTUATOR_POWER_FAULT_PREFIX",
    "ISSUE_EMPTY_TANK_PREFIX",
    "ISSUE_IRRIGATION_LOCKOUT_PREFIX",
    "ISSUE_MISSING_ENTITY_PREFIX",
    "ISSUE_UIS_CONFLICT_PREFIX",
    "AcInfinityConflictRepairFlow",
    "IrrigationLockoutRepairFlow",
    "RebindMissingEntityRepairFlow",
    "_can_unbind_entity",
    "_resolve_allowed_domains",
    "_resolve_select_on_option",
    "async_create_fix_flow",
    "delete_entry_repair_issues",
    "sync_coordinator_repairs",
]
