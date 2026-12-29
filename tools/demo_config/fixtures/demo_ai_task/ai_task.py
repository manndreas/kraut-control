"""Offline mock AITaskEntity returning deterministic Markdown synced with Late Flower targets."""

from __future__ import annotations

from typing import Final, override

from homeassistant.components.ai_task import (
    AITaskEntity,
    AITaskEntityFeature,
    GenDataTask,
    GenDataTaskResult,
)
from homeassistant.components.conversation import AssistantContent, ChatLog
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

__all__ = (
    "PARALLEL_UPDATES",
    "DemoAdvisorAITaskEntity",
    "async_setup_entry",
)

PARALLEL_UPDATES: Final = 0

_DEFAULT_AGENT_ID: Final[str] = "ai_task.demo_advisor"

_DEMO_RESPONSE: Final[str] = """### Climate & Ripening Assessment

- **Canopy climate dialed in:** **22.6 °C** fused air (**23.4 °C** canopy / **21.8 °C** lower), **22.0 °C** leaf (IR), **47.0% RH**, and **1.35 kPa Leaf VPD** sit cleanly inside your Late Flower targets (**22–24 °C**, **42–48% RH** / **52% max**, **1.30–1.60 kPa VPD**).
- **Botrytis margin is wide:** Dew-point spread (**11.3 °C**) stays well above the **3.5 °C** Late Flower floor, vertical stratification (`ΔT 1.6 °C`) is well mixed, and **Grow Room** intake (**20.8 °C / 46.5% RH**) keeps passive exhaust drying effective.
- **Harvest window open (Flower Day 59):** Your latest trichome log (**80% cloudy / 15% amber**) and **Drying Tent 60/60** readiness (**19.2 °C / 59.5% RH**) point toward harvest within 3–4 days.

### Telemetry Snapshot

| Metric | Live | Late Flower Target | Status |
| --- | --- | --- | --- |
| Leaf VPD | **1.35 kPa** | 1.30–1.60 kPa | Optimal |
| Canopy Temp / RH | **22.6 °C / 47.0%** | 22–24 °C / 42–48% (max 52%) | Optimal |
| Canopy PPFD / CO₂ | **900 µmol/m²/s · 620 ppm** | 810–1042 µmol/m²/s | Optimal |
| Coco Drip VWC | **46.5%** | 35–62% | Optimal |

### Practical Next Checks

1. Keep **Pre-Dark Purge** enabled so night-time RH remains safely below **52%** during final ripening.
2. Recheck upper-bract trichomes in 48 hours to confirm your **Day 63** target harvest slot.
3. Burp **Jar #2 · Lower Buds** (**65.2% RH**) in **Drying Tent 60/60** before clearing space for the new harvest.
"""


class DemoAdvisorAITaskEntity(AITaskEntity):
    """Deterministic offline AI Task entity synced with the demo screenshot telemetry."""

    # Keep _attr_name without device_info so HA registers entity_id "ai_task.demo_advisor".
    _attr_name = "Demo Advisor"
    _attr_unique_id = "demo_ai_task_advisor"
    _attr_supported_features = (
        AITaskEntityFeature.GENERATE_DATA | AITaskEntityFeature.SUPPORT_ATTACHMENTS
    )

    @override
    async def _async_generate_data(
        self,
        task: GenDataTask,
        chat_log: ChatLog,
    ) -> GenDataTaskResult:
        """Return the deterministic Late Flower demo analysis."""
        # Fail closed on structured-output schemas instead of returning raw Markdown text.
        if task.structure is not None:
            raise HomeAssistantError("Demo Advisor does not support structured output tasks")
        # Record the assistant turn so HA's ChatLog traces and subscribers observe the reply.
        chat_log.async_add_assistant_content_without_tools(
            AssistantContent(
                agent_id=self.entity_id or _DEFAULT_AGENT_ID,
                content=_DEMO_RESPONSE,
            )
        )
        return GenDataTaskResult(
            conversation_id=chat_log.conversation_id,
            data=_DEMO_RESPONSE,
        )


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Register the offline Demo Advisor AI Task entity."""
    del hass, entry
    async_add_entities([DemoAdvisorAITaskEntity()])
