"""Shared fixtures for KrautControl tests."""

from __future__ import annotations

import socket
import sys
from typing import Any

import pytest

# Capture the real socket class before pytest-socket patches it so Windows asyncio
# socketpair() loopback initialization is not blocked during test setup.
if sys.platform == "win32":
    _real_socket = socket.socket
    _real_socketpair = socket.socketpair

    def _loopback_socketpair(*args: Any, **kwargs: Any) -> tuple[socket.socket, socket.socket]:
        guarded_socket = socket.socket
        socket.socket = _real_socket
        try:
            return _real_socketpair(*args, **kwargs)
        finally:
            socket.socket = guarded_socket

    socket.socketpair = _loopback_socketpair


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: Any) -> None:
    """Enable custom integrations in all KrautControl tests."""
    del enable_custom_integrations
