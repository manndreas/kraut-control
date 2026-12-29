"""Early pytest plugin providing minimal POSIX module shims on Windows."""

from __future__ import annotations

import sys
import types
from importlib.machinery import ModuleSpec
from typing import Final

__all__ = ["install_windows_posix_shims"]

_DEFAULT_NOFILE_LIMIT: Final[tuple[int, int]] = (8192, 8192)


class _PosixShimModule(types.ModuleType):
    """In-memory module shim with a valid ``__spec__`` for ``importlib.util.find_spec``."""

    def __init__(self, name: str) -> None:
        super().__init__(name)
        # importlib.util.find_spec() raises ValueError when a sys.modules entry has __spec__=None.
        self.__spec__ = ModuleSpec(name, loader=None)


class _FcntlModule(_PosixShimModule):
    LOCK_SH: Final[int] = 1
    LOCK_EX: Final[int] = 2
    LOCK_NB: Final[int] = 4
    LOCK_UN: Final[int] = 8

    @staticmethod
    def flock(_fd: object, _operation: int) -> None:
        return None


class _ResourceModule(_PosixShimModule):
    RLIMIT_NOFILE: Final[int] = 7

    @staticmethod
    def getrlimit(_resource: int) -> tuple[int, int]:
        return _DEFAULT_NOFILE_LIMIT

    @staticmethod
    def setrlimit(_resource: int, _limits: tuple[int, int]) -> None:
        return None


def install_windows_posix_shims(*, platform: str | None = None) -> None:
    """Register fallback ``fcntl`` and ``resource`` modules on Windows if absent."""
    active_platform = sys.platform if platform is None else platform
    if active_platform != "win32":
        return
    if "fcntl" not in sys.modules:
        sys.modules["fcntl"] = _FcntlModule("fcntl")
    if "resource" not in sys.modules:
        sys.modules["resource"] = _ResourceModule("resource")


# Loaded via pyproject.toml -p before Home Assistant imports POSIX-only fcntl/resource.
install_windows_posix_shims()
