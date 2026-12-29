"""Single-click config flow for offline Demo AI Task."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Final, override

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from . import DOMAIN

__all__ = ("DemoAITaskConfigFlow",)

_ENTRY_TITLE: Final = "Demo Advisor"


class DemoAITaskConfigFlow(ConfigFlow, domain=DOMAIN):
    """Minimal single-instance config flow registering the deterministic offline Demo Advisor."""

    VERSION = 1

    @override
    async def async_step_user(
        self, user_input: Mapping[str, object] | None = None
    ) -> ConfigFlowResult:
        """Create the Demo Advisor config entry immediately if not already configured."""
        del user_input
        # Keep the flow single-instance so duplicate entries cannot collide on
        # DemoAdvisorAITaskEntity's fixed unique_id.
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title=_ENTRY_TITLE, data={})
