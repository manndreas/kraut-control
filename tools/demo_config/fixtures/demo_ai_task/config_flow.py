"""Single-click config flow for offline Demo AI Task."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult


class DemoAITaskConfigFlow(ConfigFlow, domain="demo_ai_task"):
    """Minimal config flow registering the deterministic offline Demo Advisor."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Create the Demo Advisor config entry immediately."""
        del user_input
        return self.async_create_entry(title="Demo Advisor", data={})
