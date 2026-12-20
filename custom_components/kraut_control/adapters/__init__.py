"""Hardware-agnostic entity and composite device adapters for KrautControl."""

from __future__ import annotations

from .base import AdapterWriteResult, HardwareAdapter, WriteGuardConfig
from .composite import (
    AcInfinityUisAdapter,
    RoomVentilationAdapter,
    RoomVentilationSnapshot,
    SwitchedDimmerAdapter,
)
from .entities import (
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    NumberActuatorAdapter,
    SelectActuatorAdapter,
    SwitchActuatorAdapter,
    ValveActuatorAdapter,
    apply_min_dim_floor,
)
from .factory import (
    build_room_adapters,
    build_tent_adapters,
    create_entity_adapter,
    discover_device_power_sensor,
    discover_uis_mode_select,
)
from .override import ManualOverrideTracker, StartupGraceTracker

__all__ = [
    "AcInfinityUisAdapter",
    "AdapterWriteResult",
    "ClimateActuatorAdapter",
    "CoverActuatorAdapter",
    "FanActuatorAdapter",
    "HardwareAdapter",
    "HumidifierActuatorAdapter",
    "LightActuatorAdapter",
    "ManualOverrideTracker",
    "NumberActuatorAdapter",
    "RoomVentilationAdapter",
    "RoomVentilationSnapshot",
    "SelectActuatorAdapter",
    "StartupGraceTracker",
    "SwitchActuatorAdapter",
    "SwitchedDimmerAdapter",
    "ValveActuatorAdapter",
    "WriteGuardConfig",
    "apply_min_dim_floor",
    "build_room_adapters",
    "build_tent_adapters",
    "create_entity_adapter",
    "discover_device_power_sensor",
    "discover_uis_mode_select",
]
