"""Home Assistant REST API client, log-record filtering, and Core restart polling."""

from __future__ import annotations

import contextlib
import http.client
import json
import math
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Mapping
from typing import IO, Final, NoReturn, override

from .models import (
    HA_API_LONG_TIMEOUT_SECONDS,
    HA_API_TIMEOUT_SECONDS,
    DeployConfigError,
    DeployRuntimeError,
    HaApiConfig,
    HaInstanceInfo,
)

__all__ = [
    "HaApiClient",
    "NoRedirectHandler",
    "filter_domain_log_lines",
    "wait_for_ha_restart",
]

_HA_LOG_HEADER_RE: Final[re.Pattern[str]] = re.compile(
    r"^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?\s+"
    r"(DEBUG|INFO|WARNING|ERROR|CRITICAL)\b"
)
_ANSI_ESCAPE_RE: Final[re.Pattern[str]] = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
_CONTROL_CHAR_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x1f\x7f-\x9f]+")
_NON_PRINTABLE_LOG_CHAR_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")
_AUTH_HEADER_RE: Final[re.Pattern[str]] = re.compile(
    r"(?i)\b((?:proxy-)?authorization\s*[:=]\s*(?:bearer|basic|token)\s+|bearer\s+)[^\s,;\"']+"
)
_HTTP_METHOD_RE: Final[re.Pattern[str]] = re.compile(r"\A[A-Z]+\Z")
_ERROR_LOG_UNAVAILABLE_STATUS_CODES: Final[frozenset[int]] = frozenset({404, 410})
_ERROR_LOG_LEVELS: Final[frozenset[str]] = frozenset({"WARNING", "ERROR", "CRITICAL"})
_MAX_HA_RESPONSE_BYTES: int = 10 * 1024 * 1024
_MAX_HA_ERROR_DETAIL_BYTES: Final[int] = 4_096
_MAX_HA_ERROR_SUMMARY_CHARS: Final[int] = 200
_SHUTDOWN_HTTP_STATUS_CODES: Final[frozenset[int]] = frozenset({502, 503, 504})
_SHUTDOWN_CAUSE_TYPES: Final[tuple[type[BaseException], ...]] = (
    http.client.RemoteDisconnected,
    http.client.IncompleteRead,
    http.client.BadStatusLine,
    ConnectionResetError,
    BrokenPipeError,
    ConnectionAbortedError,
    ssl.SSLEOFError,
)
_SHUTDOWN_ERROR_RE: Final[re.Pattern[str]] = re.compile(
    r"remote end closed|connection reset|forcibly closed|broken pipe"
    r"|\beof\b|incompleteread|badstatusline"
    r"|returned http (?:502|503|504)\b",
    re.IGNORECASE,
)


def _strip_terminal_escapes(text: str) -> str:
    """Remove ANSI CSI sequences and non-whitespace control chars (preserving newlines/tabs)."""
    return _NON_PRINTABLE_LOG_CHAR_RE.sub("", _ANSI_ESCAPE_RE.sub("", text))


def _sanitize_error_text(text: str) -> str:
    """Collapse control characters and ANSI escapes into a single-line safe summary."""
    return _CONTROL_CHAR_RE.sub(" ", _ANSI_ESCAPE_RE.sub("", text)).strip()


def _validate_positive_timeout(value: float, *, name: str) -> float:
    if isinstance(value, bool) or not math.isfinite(value) or value <= 0:
        raise DeployConfigError(f"{name} must be a finite positive number of seconds.")
    return float(value)


def _format_seconds(seconds: float) -> str:
    return f"{int(seconds)}s" if seconds.is_integer() else f"{seconds:g}s"


def _build_api_url(origin: str, path: str) -> str:
    """Join a validated HA origin with an API path, rejecting host override or traversal."""
    if (
        not path.startswith("/")
        or path.startswith("//")
        or "\\" in path
        or "?" in path
        or "#" in path
        or _CONTROL_CHAR_RE.search(path)
    ):
        raise DeployConfigError(f"Invalid Home Assistant API path: {path!r}")
    raw_segments = path[1:].split("/")
    escaped_segments: list[str] = []
    last_index = len(raw_segments) - 1
    for idx, segment in enumerate(raw_segments):
        if segment in {".", ".."} or (not segment and idx != last_index):
            raise DeployConfigError(f"Invalid Home Assistant API path: {path!r}")
        escaped_segments.append(urllib.parse.quote(segment, safe=""))
    return f"{origin}/{'/'.join(escaped_segments)}"


def _safe_read_http_error(err: urllib.error.HTTPError) -> str:
    try:
        return err.read(_MAX_HA_ERROR_DETAIL_BYTES).decode("utf-8", errors="replace")
    except OSError, http.client.HTTPException, ValueError:
        return ""
    finally:
        with contextlib.suppress(OSError):
            err.close()


def _is_shutdown_disconnect(err: DeployRuntimeError) -> bool:
    """Return True when a restart API failure reflects HA or a proxy shutting down mid-response."""
    cause = err.__cause__
    if isinstance(cause, urllib.error.HTTPError):
        return cause.code in _SHUTDOWN_HTTP_STATUS_CODES
    if isinstance(cause, _SHUTDOWN_CAUSE_TYPES):
        return True
    if isinstance(cause, urllib.error.URLError) and isinstance(cause.reason, _SHUTDOWN_CAUSE_TYPES):
        return True
    return bool(_SHUTDOWN_ERROR_RE.search(str(err)))


def _extract_optional_str(payload: Mapping[str, object], key: str) -> str:
    value = payload.get(key)
    if value is None:
        return ""
    if not isinstance(value, str):
        raise DeployRuntimeError(f"Home Assistant /api/config returned non-string '{key}' field.")
    return value


def _parse_components(raw_components: object) -> frozenset[str]:
    if raw_components is None:
        return frozenset()
    if not isinstance(raw_components, list):
        raise DeployRuntimeError("Home Assistant /api/config returned non-list 'components' field.")
    items: list[str] = []
    for item in raw_components:
        if not isinstance(item, str):
            raise DeployRuntimeError(
                "Home Assistant /api/config returned non-string entry in 'components'."
            )
        items.append(item)
    return frozenset(items)


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Block all HTTP redirects on authenticated HA API calls to prevent token leakage."""

    @staticmethod
    def _close_fp(fp: IO[bytes] | None) -> None:
        if fp is not None:
            with contextlib.suppress(OSError):
                fp.close()

    @override
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: IO[bytes] | None,
        code: int,
        msg: str,
        headers: http.client.HTTPMessage | Mapping[str, str],
        newurl: str,
    ) -> NoReturn:
        del req, msg, headers, newurl
        self._close_fp(fp)
        raise DeployRuntimeError(
            f"Home Assistant API returned unexpected redirect ({code}); refusing to forward token."
        )

    @override
    def http_error_302(
        self,
        req: urllib.request.Request,
        fp: IO[bytes] | None,
        code: int,
        msg: str,
        headers: http.client.HTTPMessage | Mapping[str, str],
    ) -> NoReturn:
        # Intercept all 30x responses before stdlib parses Location or leaks the response socket.
        self.redirect_request(req, fp, code, msg, headers, "")

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def _build_ha_opener(context: ssl.SSLContext) -> urllib.request.OpenerDirector:
    """Build an HTTP/HTTPS-only opener (no file:// or ftp://) blocking all redirects."""
    opener = urllib.request.OpenerDirector()
    for handler in (
        urllib.request.ProxyHandler(),
        urllib.request.UnknownHandler(),
        urllib.request.HTTPHandler(),
        urllib.request.HTTPSHandler(context=context),
        urllib.request.HTTPDefaultErrorHandler(),
        NoRedirectHandler(),
        urllib.request.HTTPErrorProcessor(),
    ):
        opener.add_handler(handler)
    return opener


class HaApiClient:
    """Minimal Home Assistant REST API client built strictly on stdlib urllib."""

    def __init__(self, config: HaApiConfig) -> None:
        self._cfg = config
        cafile = config.ca_bundle if config.verify_tls else None
        try:
            context = ssl.create_default_context(cafile=cafile)
        except (OSError, ssl.SSLError) as err:
            target = f" CA bundle {config.ca_bundle!r}" if cafile else ""
            raise DeployConfigError(f"Failed to initialize TLS context{target}: {err}") from err
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        if not config.verify_tls:
            # check_hostname must be disabled before CERT_NONE on Python's SSLContext.
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
        self._opener = _build_ha_opener(context)

    def __repr__(self) -> str:
        return f"{type(self).__name__}(origin={self._cfg.origin!r})"

    def _redact(self, text: str) -> str:
        cleaned = text.replace(self._cfg.token, "***")
        return _AUTH_HEADER_RE.sub(r"\1***", cleaned)

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: Mapping[str, object] | None = None,
        timeout: float = HA_API_TIMEOUT_SECONDS,
        allow_truncate: bool = True,
    ) -> tuple[int, str]:
        if not _HTTP_METHOD_RE.fullmatch(method):
            raise DeployConfigError(f"Invalid HTTP method: {method!r}")
        validated_timeout = _validate_positive_timeout(timeout, name="timeout")
        url = _build_api_url(self._cfg.origin, path)
        headers = {"Authorization": f"Bearer {self._cfg.token}"}
        payload: bytes | None = None
        if body is not None:
            try:
                payload = json.dumps(dict(body), allow_nan=False).encode("utf-8")
            except (TypeError, ValueError) as err:
                safe_err = _sanitize_error_text(self._redact(str(err)))
                raise DeployConfigError(
                    f"Home Assistant API {method} {path} request body is not valid JSON: {safe_err}"
                ) from err
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=payload, headers=headers, method=method)
        max_bytes = _MAX_HA_RESPONSE_BYTES
        try:
            with self._opener.open(req, timeout=validated_timeout) as resp:
                raw = resp.read(max_bytes + 1)
                if len(raw) > max_bytes:
                    if not allow_truncate:
                        raise DeployRuntimeError(
                            f"Home Assistant {path} response exceeded maximum allowed size "
                            f"({max_bytes} bytes)."
                        )
                    raw = raw[:max_bytes]
                return int(resp.status), raw.decode("utf-8", errors="replace")
        except urllib.error.HTTPError as err:
            raw_detail = _safe_read_http_error(err)
            detail = _sanitize_error_text(self._redact(raw_detail))
            if not detail:
                detail = _sanitize_error_text(self._redact(str(err.reason)))
            raise DeployRuntimeError(
                f"Home Assistant API {method} {path} returned HTTP {err.code}: "
                f"{detail[:_MAX_HA_ERROR_SUMMARY_CHARS]}"
            ) from err
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError) as err:
            err_msg = _sanitize_error_text(self._redact(str(err))) or type(err).__name__
            hint = ""
            err_lower = err_msg.lower()
            if self._cfg.origin.startswith("https://") and (
                "wrong_version_number" in err_lower or "wrong version number" in err_lower
            ):
                hint = (
                    " (Hint: if your HA instance uses plain HTTP, "
                    "set HA_SCHEME=http or HA_URL=http://...)"
                )
            raise DeployRuntimeError(
                f"Home Assistant API request {method} {path} failed: {err_msg}{hint}"
            ) from err

    def _request_json_object(
        self,
        method: str,
        path: str,
        *,
        body: Mapping[str, object] | None = None,
        timeout: float = HA_API_TIMEOUT_SECONDS,
    ) -> dict[str, object]:
        _status, raw = self._request(method, path, body=body, timeout=timeout, allow_truncate=False)
        try:
            parsed: object = json.loads(raw)
        except json.JSONDecodeError as err:
            raise DeployRuntimeError(f"Home Assistant {path} returned non-JSON response.") from err
        if not isinstance(parsed, dict):
            raise DeployRuntimeError(
                f"Home Assistant {path} returned unexpected non-object payload."
            )
        return {str(key): value for key, value in parsed.items()}

    def check_api_root(self) -> str:
        """Verify authenticated connectivity against ``GET /api/``."""
        parsed = self._request_json_object("GET", "/api/")
        if parsed.get("message") != "API running.":
            raise DeployRuntimeError("Home Assistant /api/ returned unexpected payload.")
        return "API running."

    def get_instance_info(self, *, timeout: float = HA_API_TIMEOUT_SECONDS) -> HaInstanceInfo:
        """Fetch Home Assistant version, location name, state, and loaded components."""
        parsed = self._request_json_object("GET", "/api/config", timeout=timeout)
        components = _parse_components(parsed.get("components"))
        try:
            return HaInstanceInfo(
                version=_extract_optional_str(parsed, "version"),
                location_name=_extract_optional_str(parsed, "location_name"),
                state=_extract_optional_str(parsed, "state"),
                components=components,
            )
        except DeployConfigError as err:
            safe_err = _sanitize_error_text(self._redact(str(err)))
            raise DeployRuntimeError(
                f"Home Assistant /api/config returned invalid instance metadata: {safe_err}"
            ) from err

    def check_config(self) -> tuple[bool, str | None]:
        """Run ``POST /api/config/core/check_config`` before restarting."""
        parsed = self._request_json_object(
            "POST", "/api/config/core/check_config", body={}, timeout=HA_API_LONG_TIMEOUT_SECONDS
        )
        raw_result = parsed.get("result")
        result = raw_result.strip().lower() if isinstance(raw_result, str) else ""
        errors = parsed.get("errors")
        if errors is None or errors == "":
            return result == "valid", None
        return result == "valid", _strip_terminal_escapes(self._redact(str(errors)))

    def trigger_restart(self) -> bool:
        """Trigger ``POST /api/services/homeassistant/restart``; return True if shutdown dropped HTTP."""
        try:
            self._request(
                "POST",
                "/api/services/homeassistant/restart",
                body={},
                timeout=HA_API_LONG_TIMEOUT_SECONDS,
            )
            return False
        except DeployRuntimeError as err:
            # HA or reverse proxies often drop connections or return 502/503/504 mid-shutdown.
            if _is_shutdown_disconnect(err):
                return True
            raise

    def get_domain_error_lines(self, domain: str) -> list[str] | None:
        """Return WARNING/ERROR/CRITICAL records mentioning ``domain`` from ``/api/error_log``.

        Returns ``None`` when ``/api/error_log`` returns HTTP 404 or 410 (for example on
        Home Assistant OS / newer Core builds that log to the journal rather than a file).
        """
        try:
            _status, body = self._request("GET", "/api/error_log")
        except DeployRuntimeError as err:
            if (
                isinstance(err.__cause__, urllib.error.HTTPError)
                and err.__cause__.code in _ERROR_LOG_UNAVAILABLE_STATUS_CODES
            ):
                return None
            raise
        return filter_domain_log_lines(self._redact(body), domain)


def _group_ha_log_records(error_log: str) -> list[tuple[str, list[str]]]:
    records: list[tuple[str, list[str]]] = []
    current_level: str | None = None
    current_lines: list[str] = []
    for raw_line in error_log.splitlines():
        cleaned = _strip_terminal_escapes(raw_line)
        match = _HA_LOG_HEADER_RE.match(cleaned)
        if match:
            if current_level is not None:
                records.append((current_level, current_lines))
            current_level = match.group(1).upper()
            current_lines = [cleaned.strip()]
        elif current_level is not None:
            current_lines.append(cleaned.rstrip())
    if current_level is not None:
        records.append((current_level, current_lines))
    return records


def filter_domain_log_lines(error_log: str, domain: str) -> list[str]:
    """Filter HA error_log WARNING/ERROR/CRITICAL records mentioning ``domain`` (incl. tracebacks)."""
    needle = domain.strip().lower()
    if not needle:
        return []
    untested_custom_notice = f"we found a custom integration {needle} which has not been tested"
    matches: list[str] = []
    for level, lines in _group_ha_log_records(error_log):
        if level not in _ERROR_LOG_LEVELS:
            continue
        header = lines[0]
        header_lower = header.lower()
        matching_frame: str | None = None
        if needle not in header_lower:
            matching_frame = next(
                (line.strip() for line in lines[1:] if needle in line.lower()),
                None,
            )
            if matching_frame is None:
                continue
        joined_lower = "\n".join(lines).lower()
        if "[homeassistant.loader]" in joined_lower and untested_custom_notice in joined_lower:
            continue
        matches.append(header if matching_frame is None else f"{header} | {matching_frame}")
    return matches


def wait_for_ha_restart(
    api: HaApiClient,
    *,
    timeout_seconds: float,
    poll_interval: float = 2.0,
    saw_down: bool = False,
    sleep_fn: Callable[[float], None] = time.sleep,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> HaInstanceInfo:
    """Wait for Home Assistant Core to actually restart and return to ``RUNNING`` state."""
    validated_timeout = _validate_positive_timeout(timeout_seconds, name="timeout_seconds")
    validated_poll = _validate_positive_timeout(poll_interval, name="poll_interval")
    deadline = monotonic_fn() + validated_timeout
    remaining = validated_timeout

    while remaining > 0:
        request_timeout = min(HA_API_TIMEOUT_SECONDS, remaining)
        try:
            info = api.get_instance_info(timeout=request_timeout)
        except DeployRuntimeError:
            saw_down = True
        else:
            if info.state != "RUNNING":
                saw_down = True
            elif saw_down:
                return info
        remaining = deadline - monotonic_fn()
        if remaining <= 0:
            break
        interval = min(0.5, validated_poll) if not saw_down else validated_poll
        sleep_fn(min(interval, remaining))
        remaining = deadline - monotonic_fn()

    formatted_timeout = _format_seconds(validated_timeout)
    if not saw_down:
        raise DeployRuntimeError(
            f"Timed out after {formatted_timeout}: Home Assistant never left RUNNING state."
        )
    raise DeployRuntimeError(
        f"Timed out after {formatted_timeout} waiting for Home Assistant to come back online."
    )
