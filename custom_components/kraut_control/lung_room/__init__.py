"""Domain-level Lung-Room arbitration package across ``1..N`` KrautControl growboxes."""

from __future__ import annotations

from .config import (
    _climate_adapter_role as _climate_adapter_role,
)
from .config import (
    _extract_hvac_modes as _extract_hvac_modes,
)
from .config import (
    resolve_climate_capabilities as resolve_climate_capabilities,
)
from .coordinator import (
    LungRoomDomainCoordinator as LungRoomDomainCoordinator,
)
from .state import (
    _SharedRoomRuntime as _SharedRoomRuntime,
)
from .state import (
    merge_fire_shutdown_latches as merge_fire_shutdown_latches,
)

__all__ = [
    "LungRoomDomainCoordinator",
    "merge_fire_shutdown_latches",
    "resolve_climate_capabilities",
]
