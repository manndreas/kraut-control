"""Shared fixtures for KrautControl tests."""

from __future__ import annotations

import functools
import socket
import sys
import threading
from collections.abc import Callable
from pathlib import Path

import pytest

_SOCKETPAIR_LOCK = threading.Lock()
_LOOPBACK_PATCH_ATTR = "_kraut_loopback_socketpair"


def _wrap_loopback_socketpair[**P, R](
    real_socket: type[socket.socket],
    real_socketpair: Callable[P, R],
) -> Callable[P, R]:
    """Return a thread-safe wrapper that unmasks ``socket.socket`` for ``socketpair``."""

    @functools.wraps(real_socketpair)
    def _loopback_socketpair(*args: P.args, **kwargs: P.kwargs) -> R:
        with _SOCKETPAIR_LOCK:
            guarded_socket = socket.socket
            setattr(socket, "socket", real_socket)
            try:
                return real_socketpair(*args, **kwargs)
            finally:
                setattr(socket, "socket", guarded_socket)

    setattr(_loopback_socketpair, _LOOPBACK_PATCH_ATTR, True)
    return _loopback_socketpair


def _install_windows_loopback_socketpair(*, platform: str = sys.platform) -> None:
    """Wrap ``socket.socketpair`` on Windows so pytest-socket does not block asyncio setup.

    Windows emulates ``socket.socketpair()`` with loopback TCP sockets, which
    ``pytest-socket`` blocks once ``pytest_runtest_setup`` replaces ``socket.socket``.
    """
    if platform != "win32":
        return
    if getattr(socket.socketpair, _LOOPBACK_PATCH_ATTR, False):
        return
    setattr(
        socket,
        "socketpair",
        _wrap_loopback_socketpair(socket.socket, socket.socketpair),
    )


# Capture the real socket class before pytest_runtest_setup enables pytest-socket.
_install_windows_loopback_socketpair()


@pytest.fixture
def custom_integrations_enabled() -> bool:
    """Enable custom integrations whenever a test uses the ``hass`` fixture."""
    return True


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Isolate Home Assistant's config directory in ``tmp_path`` for tests using ``hass``."""
    config_dir = tmp_path / "ha_config"
    config_dir.mkdir(exist_ok=True)
    return str(config_dir)
