"""Shared pure, clock-free hysteresis timer primitive and climate threshold constants."""

from __future__ import annotations

import math
from typing import Final

# Shared climate-error trigger thresholds for live action hints and capacity saturation.
CLIMATE_TEMP_ERR_TRIGGER_C: Final = 0.8
CLIMATE_RH_EXCESS_TRIGGER_PCT: Final = 4.0
CLIMATE_VPD_ERR_DRY_TRIGGER_KPA: Final = 0.15

# Shared stability penalty weights (also used as P3 trade-off urgency weights).
STABILITY_TEMP_PENALTY_PER_C: Final = 18.0
STABILITY_VPD_PENALTY_PER_KPA: Final = 120.0
STABILITY_MOLD_PENALTY_PER_RH: Final = 4.0


def advance_hysteresis_timer(
    prev_seconds: float,
    *,
    active: bool,
    dt_seconds: float,
    threshold_seconds: float,
    decay_rate: float = 2.0,
    cap_seconds: float | None = None,
) -> tuple[float, bool]:
    """Advance an asymmetric hysteresis timer with configurable decay and optional cap.

    Non-positive or non-finite ``dt_seconds`` holds the clamped previous value.
    """
    safe_prev = prev_seconds if (math.isfinite(prev_seconds) and prev_seconds > 0.0) else 0.0
    if not math.isfinite(dt_seconds) or dt_seconds <= 0.0:
        held = round(safe_prev, 2)
        return held, held >= threshold_seconds
    if active:
        next_s = safe_prev + dt_seconds
        if cap_seconds is not None and math.isfinite(cap_seconds):
            next_s = min(max(0.0, cap_seconds), next_s)
    else:
        safe_decay = decay_rate if (math.isfinite(decay_rate) and decay_rate >= 0.0) else 0.0
        next_s = max(0.0, safe_prev - safe_decay * dt_seconds)
    rounded = round(next_s, 2)
    return rounded, rounded >= threshold_seconds
