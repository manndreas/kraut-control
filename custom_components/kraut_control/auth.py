"""Shared administrator authorization helpers for KrautControl entities, services, and WS API."""

from __future__ import annotations

from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import Unauthorized

__all__ = [
    "async_require_admin_if_user",
    "connection_is_admin",
]


async def async_require_admin_if_user(
    hass: HomeAssistant | None,
    context: Context | None,
    *,
    entity_id: str | None = None,
    permission: str | None = None,
) -> None:
    """Require an admin user for interactive calls while allowing automations and system calls.

    Home Assistant automations, scripts without a user context, and internal callbacks invoke
    entities and services with ``context is None`` or ``context.user_id is None``. When an
    interactive user context is present, look up the live user record and fail closed unless
    ``user.is_admin is True``.
    """
    if context is None or context.user_id is None:
        return
    auth = getattr(hass, "auth", None) if hass is not None else None
    user = await auth.async_get_user(context.user_id) if auth is not None else None
    if user is None or getattr(user, "is_admin", False) is not True:
        raise Unauthorized(context=context, entity_id=entity_id, permission=permission)


def connection_is_admin(connection: object) -> bool:
    """Return True only when a WebSocket connection belongs to a live admin user."""
    return getattr(getattr(connection, "user", None), "is_admin", False) is True
