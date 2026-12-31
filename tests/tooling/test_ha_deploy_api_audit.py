"""Comprehensive audit tests for tools._ha_deploy.ha_api."""

from __future__ import annotations

import http.client
import io
import json
import ssl
import urllib.error
import urllib.request
import urllib.response
from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType
from unittest.mock import MagicMock, patch

import pytest

from tools._ha_deploy import ha_api, models


class _RecordingResponse:
    """Bounded HTTP response test double tracking close state and requested read size."""

    def __init__(self, status: int, body: str | bytes) -> None:
        self.status = status
        self._body = body.encode("utf-8") if isinstance(body, str) else body
        self.closed = False
        self.read_sizes: list[int] = []

    def read(self, size: int = -1) -> bytes:
        self.read_sizes.append(size)
        if size < 0:
            return self._body
        return self._body[:size]

    def __enter__(self) -> _RecordingResponse:
        return self

    def __exit__(self, *args: object) -> None:
        self.closed = True


class _UnclosableStream(io.BytesIO):
    """Stream double whose first close() raises OSError to verify cleanup error suppression."""

    def close(self) -> None:
        super().close()
        raise OSError("close failed")


def _make_http_error(
    url: str,
    code: int,
    reason: str,
    body: bytes = b"",
) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url,
        code,
        reason,
        http.client.HTTPMessage(),
        io.BytesIO(body),
    )


def _make_client(
    *,
    origin: str = "https://ha.local:8123",
    token: str = "tok_secret_value_999",
    verify_tls: bool = True,
    ca_bundle: str | None = None,
) -> tuple[ha_api.HaApiClient, MagicMock]:
    cfg = models.HaApiConfig(
        origin=origin,
        token=token,
        verify_tls=verify_tls,
        ca_bundle=ca_bundle,
    )
    client = ha_api.HaApiClient(cfg)
    mock_opener = MagicMock(spec=urllib.request.OpenerDirector)
    client._opener = mock_opener
    return client, mock_opener


class TestTlsAndOpenerSecurity:
    """TLS context initialization and urllib opener protocol isolation."""

    def test_default_tls_context_enforces_tls_1_2_and_verification(self) -> None:
        captured: list[tuple[str | None, ssl.SSLContext]] = []
        real_create = ssl.create_default_context

        def _capture(*, cafile: str | None = None) -> ssl.SSLContext:
            ctx = real_create(cafile=cafile)
            captured.append((cafile, ctx))
            return ctx

        with patch("tools._ha_deploy.ha_api.ssl.create_default_context", side_effect=_capture):
            ha_api.HaApiClient(
                models.HaApiConfig(origin="https://ha.local:8123", token="tok_valid")
            )

        assert len(captured) == 1
        cafile, ctx = captured[0]
        assert cafile is None
        assert ctx.minimum_version == ssl.TLSVersion.TLSv1_2
        assert ctx.verify_mode == ssl.CERT_REQUIRED
        assert ctx.check_hostname is True

    def test_verify_tls_false_ignores_unused_ca_bundle_and_keeps_tls_1_2(self) -> None:
        captured: list[tuple[str | None, ssl.SSLContext]] = []
        real_create = ssl.create_default_context

        def _capture(*, cafile: str | None = None) -> ssl.SSLContext:
            ctx = real_create(cafile=cafile)
            captured.append((cafile, ctx))
            return ctx

        with patch("tools._ha_deploy.ha_api.ssl.create_default_context", side_effect=_capture):
            ha_api.HaApiClient(
                models.HaApiConfig(
                    origin="https://ha.local:8123",
                    token="tok_valid",
                    verify_tls=False,
                    ca_bundle="/nonexistent/unused-ca.pem",
                )
            )

        assert len(captured) == 1
        cafile, ctx = captured[0]
        assert cafile is None
        assert ctx.minimum_version == ssl.TLSVersion.TLSv1_2
        assert ctx.check_hostname is False
        assert ctx.verify_mode == ssl.CERT_NONE

    def test_invalid_ca_bundle_and_system_tls_failure_raise_config_error(
        self, tmp_path: Path
    ) -> None:
        missing_ca = tmp_path / "missing-ca.pem"
        with pytest.raises(models.DeployConfigError, match="CA bundle"):
            ha_api.HaApiClient(
                models.HaApiConfig(
                    origin="https://ha.local:8123",
                    token="tok_valid",
                    verify_tls=True,
                    ca_bundle=str(missing_ca),
                )
            )

        corrupt_ca = tmp_path / "corrupt-ca.pem"
        corrupt_ca.write_text("not a pem certificate", encoding="utf-8")
        with pytest.raises(models.DeployConfigError, match="CA bundle"):
            ha_api.HaApiClient(
                models.HaApiConfig(
                    origin="https://ha.local:8123",
                    token="tok_valid",
                    verify_tls=True,
                    ca_bundle=str(corrupt_ca),
                )
            )

        with (
            patch(
                "tools._ha_deploy.ha_api.ssl.create_default_context",
                side_effect=ssl.SSLError("system store unreadable"),
            ),
            pytest.raises(
                models.DeployConfigError,
                match=r"Failed to initialize TLS context:.*system store unreadable",
            ),
        ):
            ha_api.HaApiClient(
                models.HaApiConfig(origin="https://ha.local:8123", token="tok_valid")
            )

    def test_opener_blocks_non_http_schemes_and_exports_public_symbols(self) -> None:
        opener = ha_api._build_ha_opener(ssl.create_default_context())
        handler_names = {type(h).__name__ for h in getattr(opener, "handlers", ())}
        assert "FileHandler" not in handler_names
        assert "FTPHandler" not in handler_names
        assert "NoRedirectHandler" in handler_names

        for blocked_url in ("file:///etc/passwd", "ftp://example.invalid/file"):
            with pytest.raises(urllib.error.URLError, match="unknown url type"):
                opener.open(urllib.request.Request(blocked_url), timeout=1.0)

        assert set(ha_api.__all__) == {
            "HaApiClient",
            "NoRedirectHandler",
            "filter_domain_log_lines",
            "wait_for_ha_restart",
        }


class TestRedirectBlocking:
    """Ensure authenticated requests never follow redirects or leak tokens or sockets."""

    @pytest.mark.parametrize(
        ("code", "header_block"),
        [
            (301, "Location: https://evil.invalid/steal?token=tok_secret\r\n"),
            (302, "Location: https://ha.local:8123/api/other\r\n"),
            (303, "Location: file:///etc/passwd\r\n"),
            (307, ""),
            (308, "Location: /api/v2/\r\n"),
        ],
    )
    def test_opener_blocks_every_30x_redirect_and_closes_response_stream(
        self, code: int, header_block: str
    ) -> None:
        opener = ha_api._build_ha_opener(ssl.create_default_context())
        req = urllib.request.Request(
            "https://ha.local:8123/api/",
            headers={"Authorization": "Bearer tok_secret"},
        )
        headers = http.client.parse_headers(io.BytesIO(f"{header_block}\r\n".encode("ascii")))
        raw_fp = io.BytesIO(b"redirect payload")
        resp = urllib.response.addinfourl(raw_fp, headers, req.full_url, code)

        with pytest.raises(models.DeployRuntimeError) as exc_info:
            opener.error("http", req, resp, code, "Redirect", headers)

        assert f"unexpected redirect ({code})" in str(exc_info.value)
        assert "evil.invalid" not in str(exc_info.value)
        assert "file://" not in str(exc_info.value)
        assert "tok_secret" not in str(exc_info.value)
        assert raw_fp.closed is True

    def test_no_redirect_handler_handles_none_and_close_oserror(self) -> None:
        handler = ha_api.NoRedirectHandler()
        req = urllib.request.Request("https://ha.local:8123/api/")

        with pytest.raises(models.DeployRuntimeError, match="unexpected redirect \\(302\\)"):
            handler.redirect_request(req, None, 302, "Found", {}, "https://evil.invalid/")

        unclosable = _UnclosableStream(b"body")
        with pytest.raises(models.DeployRuntimeError, match="unexpected redirect \\(307\\)"):
            handler.redirect_request(req, unclosable, 307, "Temp", {}, "https://evil.invalid/")


class TestUrlAndRequestValidation:
    """Validate URL joining, path escaping, HTTP methods, timeouts, and JSON bodies."""

    @pytest.mark.parametrize(
        ("path", "expected_url"),
        [
            ("/", "https://ha.local:8123/"),
            ("/api/", "https://ha.local:8123/api/"),
            ("/api/config", "https://ha.local:8123/api/config"),
            (
                "/api/states/sensor.living room",
                "https://ha.local:8123/api/states/sensor.living%20room",
            ),
            (
                "/api/states/%2e%2e",
                "https://ha.local:8123/api/states/%252e%252e",
            ),
        ],
    )
    def test_build_api_url_preserves_origin_and_escapes_segments(
        self, path: str, expected_url: str
    ) -> None:
        assert ha_api._build_api_url("https://ha.local:8123", path) == expected_url

    @pytest.mark.parametrize(
        "bad_path",
        [
            "",
            "api/config",
            "@evil.invalid/api/",
            ".evil.invalid/api/",
            "//evil.invalid/api/",
            "/api//config",
            "/api/../secret",
            "/api/./config",
            "/api\\config",
            "/api/config?token=leak",
            "/api/config#frag",
            "/api/\r\nX-Injected: 1",
            "/api/\x00config",
        ],
    )
    def test_build_api_url_rejects_host_override_traversal_and_injection(
        self, bad_path: str
    ) -> None:
        with pytest.raises(models.DeployConfigError, match="Invalid Home Assistant API path"):
            ha_api._build_api_url("https://ha.local:8123", bad_path)

    @pytest.mark.parametrize("bad_method", ["", "get", "GET /", "POST\r\n", "G3T"])
    def test_request_rejects_invalid_http_method(self, bad_method: str) -> None:
        client, _opener = _make_client()
        with pytest.raises(models.DeployConfigError, match="Invalid HTTP method"):
            client._request(bad_method, "/api/")

    @pytest.mark.parametrize(
        "bad_timeout",
        [0.0, -0.1, -10.0, float("nan"), float("inf"), float("-inf"), True, False],
    )
    def test_request_rejects_invalid_timeout(self, bad_timeout: float) -> None:
        client, _opener = _make_client()
        with pytest.raises(models.DeployConfigError, match="finite positive number"):
            client._request("GET", "/api/", timeout=bad_timeout)

    def test_request_accepts_immutable_mapping_and_rejects_invalid_json_bodies(self) -> None:
        client, opener = _make_client(token="secret_tok_json")
        captured_reqs: list[urllib.request.Request] = []

        def _fake_open(req: urllib.request.Request, timeout: float) -> _RecordingResponse:
            assert timeout == 5.0
            captured_reqs.append(req)
            return _RecordingResponse(200, '{"ok": true}')

        opener.open.side_effect = _fake_open
        immutable_body: Mapping[str, object] = MappingProxyType({"mode": "strict"})
        status, body = client._request("POST", "/api/config", body=immutable_body, timeout=5.0)
        assert status == 200
        assert body == '{"ok": true}'
        assert captured_reqs[0].headers["Content-type"] == "application/json"
        assert captured_reqs[0].data == b'{"mode": "strict"}'

        with pytest.raises(models.DeployConfigError, match="not valid JSON"):
            client._request("POST", "/api/config", body={"bad": float("nan")})

        class _LeakyObject:
            def __repr__(self) -> str:
                return "secret_tok_json"

        with pytest.raises(models.DeployConfigError) as exc_info:
            client._request("POST", "/api/config", body={"bad": _LeakyObject()})
        assert "secret_tok_json" not in str(exc_info.value)


class TestBoundedReadsAndErrorHandling:
    """Bounded response reading, HTTPError/network error sanitization, and token redaction."""

    def test_bounded_reads_truncate_or_reject_based_on_allow_truncate(self) -> None:
        client, opener = _make_client()

        # allow_truncate=True slices cleanly and handles split multi-byte UTF-8 without crashing.
        utf8_resp = _RecordingResponse(200, "é" * 10)
        opener.open.return_value = utf8_resp
        with patch("tools._ha_deploy.ha_api._MAX_HA_RESPONSE_BYTES", 5):
            status, text = client._request("GET", "/api/error_log", allow_truncate=True)
        assert status == 200
        assert utf8_resp.read_sizes == [6]
        assert utf8_resp.closed is True
        assert text == "éé\ufffd"

        # allow_truncate=False rejects oversized JSON responses and closes the response.
        oversized_json = _RecordingResponse(200, '{"message": "' + "a" * 50 + '"}')
        opener.open.return_value = oversized_json
        with (
            patch("tools._ha_deploy.ha_api._MAX_HA_RESPONSE_BYTES", 16),
            pytest.raises(models.DeployRuntimeError, match="exceeded maximum allowed size"),
        ):
            client.check_api_root()
        assert oversized_json.closed is True

    def test_safe_read_http_error_bounds_bytes_closes_stream_and_handles_failures(self) -> None:
        raw_fp = io.BytesIO(b"A" * (ha_api._MAX_HA_ERROR_DETAIL_BYTES + 200))
        err = urllib.error.HTTPError(
            "https://ha.local:8123/api/",
            500,
            "Server Error",
            http.client.HTTPMessage(),
            raw_fp,
        )
        detail = ha_api._safe_read_http_error(err)
        assert len(detail) == ha_api._MAX_HA_ERROR_DETAIL_BYTES
        assert raw_fp.closed is True

        # ValueError (e.g., reading an already-closed stream) degrades to empty string.
        closed_err = _make_http_error("https://ha.local:8123/api/", 500, "Err", b"ignored")
        closed_err.close()
        assert ha_api._safe_read_http_error(closed_err) == ""

        # OSError during close() is suppressed cleanly.
        unclosable_err = urllib.error.HTTPError(
            "https://ha.local:8123/api/",
            500,
            "Err",
            http.client.HTTPMessage(),
            _UnclosableStream(b"detail"),
        )
        assert ha_api._safe_read_http_error(unclosable_err) == "detail"

    def test_http_error_redacts_token_before_slicing_sanitizes_ansi_and_uses_reason_fallback(
        self,
    ) -> None:
        token = "tok_very_sensitive_bearer_123456"
        client, opener = _make_client(token=token)

        # Place token straddling the 200-char summary boundary plus ANSI escapes and newlines.
        body = (f"\x1b[31m{'x' * 190}\n{token}\r\ntail\x1b[0m").encode()
        opener.open.side_effect = _make_http_error(
            "https://ha.local:8123/api/", 401, "Unauthorized", body
        )
        with pytest.raises(models.DeployRuntimeError) as exc_info:
            client._request("GET", "/api/")
        msg = str(exc_info.value)
        assert token not in msg
        assert token[:12] not in msg
        assert "\x1b" not in msg
        assert "\n" not in msg
        assert "***" in msg

        # Empty body falls back to redacted err.reason.
        opener.open.side_effect = _make_http_error(
            "https://ha.local:8123/api/", 502, f"Bad Gateway ({token})", b""
        )
        with pytest.raises(models.DeployRuntimeError) as reason_exc:
            client._request("GET", "/api/")
        reason_msg = str(reason_exc.value)
        assert token not in reason_msg
        assert "HTTP 502: Bad Gateway (***)" in reason_msg

    def test_network_errors_redact_token_fallback_on_empty_message_and_scope_tls_hint(
        self,
    ) -> None:
        token = "tok_net_err_secret"
        https_client, https_opener = _make_client(origin="https://ha.local:8123", token=token)

        https_opener.open.side_effect = urllib.error.URLError(f"proxy rejected Bearer {token}\n")
        with pytest.raises(models.DeployRuntimeError) as exc_info:
            https_client._request("GET", "/api/")
        assert token not in str(exc_info.value)
        assert "Bearer ***" in str(exc_info.value)
        assert "HA_SCHEME=http" not in str(exc_info.value)

        # Empty TimeoutError message falls back to exception class name.
        https_opener.open.side_effect = TimeoutError()
        with pytest.raises(models.DeployRuntimeError, match="failed: TimeoutError$"):
            https_client._request("GET", "/api/")

        # Plain-HTTP hint triggers for lowercase "wrong version number" on https:// only.
        https_opener.open.side_effect = ssl.SSLError("tls wrong version number")
        with pytest.raises(models.DeployRuntimeError, match="HA_SCHEME=http"):
            https_client._request("GET", "/api/")

        http_client, http_opener = _make_client(origin="http://ha.local:8123", token=token)
        http_opener.open.side_effect = ssl.SSLError("WRONG_VERSION_NUMBER")
        with pytest.raises(models.DeployRuntimeError) as http_exc:
            http_client._request("GET", "/api/")
        assert "HA_SCHEME=http" not in str(http_exc.value)


class TestApiEndpoints:
    """Endpoint payload validation, restart shutdown classification, and log redaction."""

    def test_check_api_root_accepts_running_and_rejects_invalid_payloads(self) -> None:
        client, opener = _make_client()
        opener.open.return_value = _RecordingResponse(200, json.dumps({"message": "API running."}))
        assert client.check_api_root() == "API running."

        opener.open.return_value = _RecordingResponse(200, "{not-json")
        with pytest.raises(models.DeployRuntimeError, match="non-JSON response"):
            client.check_api_root()

        opener.open.return_value = _RecordingResponse(200, "[]")
        with pytest.raises(models.DeployRuntimeError, match="non-object payload"):
            client.check_api_root()

        for payload in ({}, {"message": None}, {"message": 123}, {"message": "Starting"}):
            opener.open.return_value = _RecordingResponse(200, json.dumps(payload))
            with pytest.raises(models.DeployRuntimeError, match="unexpected payload"):
                client.check_api_root()

    def test_get_instance_info_handles_nulls_custom_timeout_and_rejects_corrupt_metadata(
        self,
    ) -> None:
        token = "tok_meta_secret"
        client, opener = _make_client(token=token)
        seen_timeouts: list[float] = []

        def _capture_timeout(req: urllib.request.Request, timeout: float) -> _RecordingResponse:
            del req
            seen_timeouts.append(timeout)
            return _RecordingResponse(
                200,
                json.dumps(
                    {
                        "version": None,
                        "location_name": None,
                        "state": None,
                        "components": None,
                    }
                ),
            )

        opener.open.side_effect = _capture_timeout
        info = client.get_instance_info(timeout=7.5)
        assert seen_timeouts == [7.5]
        assert info == models.HaInstanceInfo(
            version="", location_name="", state="", components=frozenset()
        )

        opener.open.side_effect = None
        invalid_payloads: list[tuple[dict[str, object], str]] = [
            ({"version": 123, "components": []}, "non-string 'version'"),
            ({"components": "kraut_control"}, "non-list 'components'"),
            ({"components": ["kraut_control", 42]}, "non-string entry in 'components'"),
            ({"version": "2026.12.3\x1b[31m", "components": []}, "invalid instance metadata"),
            (
                {"version": "2026.12.3", "components": [f"bad\n{token}"]},
                "invalid instance metadata",
            ),
        ]
        for payload, match in invalid_payloads:
            opener.open.return_value = _RecordingResponse(200, json.dumps(payload))
            with pytest.raises(models.DeployRuntimeError, match=match) as exc_info:
                client.get_instance_info()
            assert token not in str(exc_info.value)

    def test_check_config_handles_empty_errors_redacts_token_and_strips_ansi(self) -> None:
        token = "tok_cfg_secret"
        client, opener = _make_client(token=token)

        opener.open.return_value = _RecordingResponse(
            200, json.dumps({"result": " VALID ", "errors": ""})
        )
        assert client.check_config() == (True, None)

        opener.open.return_value = _RecordingResponse(
            200,
            json.dumps(
                {
                    "result": "invalid",
                    "errors": f"\x1b[31mLine 1 {token}\x1b[0m\n\tLine 2",
                }
            ),
        )
        valid, errors = client.check_config()
        assert valid is False
        assert errors == "Line 1 ***\n\tLine 2"

        opener.open.return_value = _RecordingResponse(
            200, json.dumps({"result": 123, "errors": ["err1", token]})
        )
        valid_non_str, list_errors = client.check_config()
        assert valid_non_str is False
        assert list_errors is not None
        assert token not in list_errors
        assert "***" in list_errors

    def test_trigger_restart_returns_false_on_clean_http_200(self) -> None:
        client, opener = _make_client()
        opener.open.return_value = _RecordingResponse(200, "[]")
        assert client.trigger_restart() is False

    @pytest.mark.parametrize("status_code", [502, 503, 504])
    def test_trigger_restart_treats_gateway_50x_and_typed_disconnects_as_shutdown(
        self, status_code: int
    ) -> None:
        client, opener = _make_client()
        opener.open.side_effect = _make_http_error(
            "https://ha.local:8123/api/services/homeassistant/restart",
            status_code,
            "Gateway Error",
        )
        assert client.trigger_restart() is True

    @pytest.mark.parametrize(
        "exc",
        [
            http.client.RemoteDisconnected("closed"),
            http.client.IncompleteRead(b""),
            http.client.BadStatusLine(""),
            ConnectionResetError(54, "reset"),
            BrokenPipeError(32, "pipe"),
            ConnectionAbortedError(53, "aborted"),
            ssl.SSLEOFError("eof"),
            urllib.error.URLError(ConnectionResetError(54, "reset")),
            urllib.error.URLError(ssl.SSLEOFError("eof")),
            urllib.error.URLError("EOF occurred in violation of protocol"),
        ],
    )
    def test_trigger_restart_detects_disconnect_causes_and_markers(self, exc: Exception) -> None:
        client, opener = _make_client()
        opener.open.side_effect = exc
        assert client.trigger_restart() is True

    def test_trigger_restart_does_not_misclassify_http_errors_geofence_or_redirects(self) -> None:
        client, opener = _make_client()

        # HTTP 500/401 mentioning "geofence" or "eof" MUST raise (never falsely return True).
        for code, body in (
            (500, b"Error inside geofence zone config"),
            (400, b"Unexpected EOF in YAML template"),
            (401, b"connection reset header rejected"),
        ):
            opener.open.side_effect = _make_http_error(
                "https://ha.local:8123/api/services/homeassistant/restart",
                code,
                "Error",
                body,
            )
            with pytest.raises(models.DeployRuntimeError, match=f"HTTP {code}"):
                client.trigger_restart()

        # Unrelated network errors and redirects MUST raise.
        for err in (
            urllib.error.URLError("geofence.local lookup failed"),
            ConnectionRefusedError("refused"),
            TimeoutError("timed out"),
            models.DeployRuntimeError(
                "Home Assistant API returned unexpected redirect (302); refusing to forward token."
            ),
        ):
            opener.open.side_effect = err
            with pytest.raises(models.DeployRuntimeError):
                client.trigger_restart()

        # Synthetic DeployRuntimeError without __cause__ still supports HTTP 503 fallback matching.
        with patch.object(
            client,
            "_request",
            side_effect=models.DeployRuntimeError("... returned HTTP 503: Service Unavailable"),
        ):
            assert client.trigger_restart() is True

    def test_get_domain_error_lines_redacts_token_and_handles_404_410_and_500(self) -> None:
        token = "tok_log_leak_abc123"
        client, opener = _make_client(token=token)
        assert repr(client) == "HaApiClient(origin='https://ha.local:8123')"
        assert token not in repr(client)

        opener.open.return_value = _RecordingResponse(
            200,
            f"2026-12-24 23:00:03 WARNING [custom_components.kraut_control] "
            f"Auth failed for {token} Authorization: Bearer other_secret\n",
        )
        lines = client.get_domain_error_lines("kraut_control")
        assert lines == [
            "2026-12-24 23:00:03 WARNING [custom_components.kraut_control] "
            "Auth failed for *** Authorization: Bearer ***"
        ]

        # HTTP 404 and 410 signal /api/error_log is unavailable (returns None for ha core logs fallback).
        for status_code in (404, 410):
            opener.open.side_effect = _make_http_error(
                "https://ha.local:8123/api/error_log", status_code, "Gone"
            )
            assert client.get_domain_error_lines("kraut_control") is None

        # Non-404/410 HTTP errors (e.g. 500) still raise DeployRuntimeError.
        opener.open.side_effect = _make_http_error(
            "https://ha.local:8123/api/error_log", 500, "Internal Server Error"
        )
        with pytest.raises(models.DeployRuntimeError, match="HTTP 500"):
            client.get_domain_error_lines("kraut_control")


class TestLogRecordFiltering:
    """Comprehensive parsing and filtering of Home Assistant error_log records."""

    def test_filter_domain_log_lines_handles_blank_domain_ansi_iso_timestamps_and_loader_edges(
        self,
    ) -> None:
        sample_log = "\n".join(
            [
                "orphan line before any header",
                "2026-12-24 DEBUG [custom_components.kraut_control] debug noise",
                "2026-12-24T23:00:01.100Z INFO [custom_components.kraut_control] info noise",
                "2026-12-24T23:00:01,500+02:00 WARNING (SyncWorker_0) [homeassistant.loader] "
                "We found a custom integration kraut_control which has not been tested by Home Assistant.",
                "2026-12-24 23:00:02 WARNING (MainThread) [homeassistant.loader] "
                "Failed to load manifest for kraut_control",
                "\x1b[31m2026-12-24 23:00:03 CRITICAL [custom_components.kraut_control] "
                "Safety latch tripped\x1b[0m",
                "2026-12-24 23:00:04 ERROR [homeassistant.core] Unhandled task failure",
                "Traceback (most recent call last):",
                '  File "/config/custom_components/kraut_control/engine.py", line 10, in tick',
                "ValueError: bad state",
                "2026-12-24 23:00:05 ERROR [homeassistant.components.mqtt] Unrelated failure",
                "  some continuation line without our domain",
            ]
        )

        assert ha_api.filter_domain_log_lines("", "kraut_control") == []
        assert ha_api.filter_domain_log_lines(sample_log, "") == []
        assert ha_api.filter_domain_log_lines(sample_log, "   ") == []

        lines = ha_api.filter_domain_log_lines(sample_log, "KRAUT_CONTROL")
        assert len(lines) == 3
        assert "Failed to load manifest for kraut_control" in lines[0]
        assert lines[1] == (
            "2026-12-24 23:00:03 CRITICAL [custom_components.kraut_control] Safety latch tripped"
        )
        assert lines[2] == (
            "2026-12-24 23:00:04 ERROR [homeassistant.core] Unhandled task failure | "
            'File "/config/custom_components/kraut_control/engine.py", line 10, in tick'
        )


class TestWaitForHaRestart:
    """Monotonic deadline math, timeout clamping, jitter resilience, and validation."""

    @pytest.mark.parametrize(
        ("timeout_seconds", "poll_interval"),
        [
            (0.0, 1.0),
            (-5.0, 1.0),
            (float("nan"), 1.0),
            (float("inf"), 1.0),
            (True, 1.0),
            (10.0, 0.0),
            (10.0, -1.0),
            (10.0, float("nan")),
            (10.0, float("inf")),
            (10.0, False),
        ],
    )
    def test_wait_for_ha_restart_validates_timing_parameters(
        self, timeout_seconds: float, poll_interval: float
    ) -> None:
        api = MagicMock(spec=ha_api.HaApiClient)
        with pytest.raises(models.DeployConfigError, match="finite positive number"):
            ha_api.wait_for_ha_restart(
                api,
                timeout_seconds=timeout_seconds,
                poll_interval=poll_interval,
            )

    def test_wait_for_ha_restart_clamps_request_and_sleep_timeouts_to_remaining_deadline(
        self,
    ) -> None:
        now = [100.0]
        observed_timeouts: list[float] = []
        observed_sleeps: list[float] = []
        running_info = models.HaInstanceInfo(
            version="2026.12.3",
            location_name="Home",
            state="RUNNING",
            components=frozenset({"kraut_control"}),
        )
        stopping_info = models.HaInstanceInfo(
            version="2026.12.3",
            location_name="Home",
            state="STOPPING",
            components=frozenset(),
        )
        responses: list[models.HaInstanceInfo | Exception] = [
            running_info,
            stopping_info,
            models.DeployRuntimeError("down"),
            running_info,
        ]

        api = MagicMock(spec=ha_api.HaApiClient)

        def _fake_info(*, timeout: float) -> models.HaInstanceInfo:
            observed_timeouts.append(timeout)
            nxt = responses.pop(0)
            if isinstance(nxt, Exception):
                raise nxt
            return nxt

        api.get_instance_info.side_effect = _fake_info

        def _fake_sleep(seconds: float) -> None:
            assert seconds > 0
            observed_sleeps.append(seconds)
            now[0] += seconds

        result = ha_api.wait_for_ha_restart(
            api,
            timeout_seconds=5.0,
            poll_interval=2.0,
            sleep_fn=_fake_sleep,
            monotonic_fn=lambda: now[0],
        )

        assert result == running_info
        assert observed_timeouts == [5.0, 4.5, 2.5, 0.5]
        assert observed_sleeps == [0.5, 2.0, 2.0]

        # When remaining time is shorter than poll_interval, sleep duration clamps to remaining.
        now[0] = 0.0
        clamped_timeouts: list[float] = []
        clamped_sleeps: list[float] = []

        def _always_offline(*, timeout: float) -> models.HaInstanceInfo:
            clamped_timeouts.append(timeout)
            raise models.DeployRuntimeError("offline")

        api.get_instance_info.side_effect = _always_offline

        def _record_sleep(seconds: float) -> None:
            clamped_sleeps.append(seconds)
            now[0] += seconds

        with pytest.raises(models.DeployRuntimeError, match="Timed out after 3s waiting"):
            ha_api.wait_for_ha_restart(
                api,
                timeout_seconds=3.0,
                poll_interval=2.0,
                saw_down=True,
                sleep_fn=_record_sleep,
                monotonic_fn=lambda: now[0],
            )
        assert clamped_timeouts == [3.0, 1.0]
        assert clamped_sleeps == [2.0, 1.0]

    def test_wait_for_ha_restart_exact_timeout_and_sleep_clamping_math(self) -> None:
        now = [50.0]
        observed_timeouts: list[float] = []
        observed_sleeps: list[float] = []
        running_info = models.HaInstanceInfo(
            version="2026.12.3",
            location_name="Home",
            state="RUNNING",
            components=frozenset({"kraut_control"}),
        )
        api = MagicMock(spec=ha_api.HaApiClient)
        attempts = [0]

        def _fake_info(*, timeout: float) -> models.HaInstanceInfo:
            observed_timeouts.append(timeout)
            attempts[0] += 1
            if attempts[0] == 1:
                now[0] += 1.0  # slow request consumes 1s of the 25s budget
                raise models.DeployRuntimeError("still starting")
            if attempts[0] == 2:
                now[0] += 19.0  # leaves 3.0s remaining (< HA_API_TIMEOUT_SECONDS=20s)
                raise models.DeployRuntimeError("still starting")
            return running_info

        api.get_instance_info.side_effect = _fake_info

        def _fake_sleep(seconds: float) -> None:
            observed_sleeps.append(seconds)
            now[0] += seconds

        result = ha_api.wait_for_ha_restart(
            api,
            timeout_seconds=25.0,
            poll_interval=2.0,
            saw_down=True,
            sleep_fn=_fake_sleep,
            monotonic_fn=lambda: now[0],
        )

        assert result == running_info
        # Attempt 1 capped at 20.0s (< 25s remaining), attempt 2 capped at 20.0s (22s remaining),
        # attempt 3 capped at 1.0s (only 1.0s remaining after 1+2+19+2 = 24s elapsed).
        assert observed_timeouts == [20.0, 20.0, 1.0]
        assert observed_sleeps == [2.0, 2.0]

    def test_wait_for_ha_restart_stops_immediately_when_slow_request_exceeds_deadline(
        self,
    ) -> None:
        now = [10.0]
        sleep_calls: list[float] = []
        api = MagicMock(spec=ha_api.HaApiClient)

        def _slow_fail(*, timeout: float) -> models.HaInstanceInfo:
            assert timeout == 0.5
            now[0] += 1.2  # overshoots the 0.5s deadline
            raise models.DeployRuntimeError("connection hung")

        api.get_instance_info.side_effect = _slow_fail

        with pytest.raises(models.DeployRuntimeError, match="Timed out after 0.5s waiting"):
            ha_api.wait_for_ha_restart(
                api,
                timeout_seconds=0.5,
                poll_interval=2.0,
                saw_down=True,
                sleep_fn=sleep_calls.append,
                monotonic_fn=lambda: now[0],
            )
        # Never calls sleep_fn with a negative duration after deadline elapsed.
        assert sleep_calls == []

    def test_wait_for_ha_restart_handles_os_sleep_jitter_overshoot_without_negative_timeout(
        self,
    ) -> None:
        now = [0.0]
        observed_timeouts: list[float] = []
        api = MagicMock(spec=ha_api.HaApiClient)

        def _always_running(*, timeout: float) -> models.HaInstanceInfo:
            observed_timeouts.append(timeout)
            return models.HaInstanceInfo(
                version="2026.12.3",
                location_name="Home",
                state="RUNNING",
                components=frozenset(),
            )

        api.get_instance_info.side_effect = _always_running

        def _jittery_sleep(seconds: float) -> None:
            assert seconds > 0
            # Simulate OS timer waking up 50ms late.
            now[0] += seconds + 0.05

        with pytest.raises(
            models.DeployRuntimeError, match="Timed out after 1s: Home Assistant never left RUNNING"
        ):
            ha_api.wait_for_ha_restart(
                api,
                timeout_seconds=1.0,
                poll_interval=0.5,
                saw_down=False,
                sleep_fn=_jittery_sleep,
                monotonic_fn=lambda: now[0],
            )
        assert all(t > 0 for t in observed_timeouts)
        assert len(observed_timeouts) == 2

    def test_ha_api_strips_osc_dcs_apc_escapes_across_errors_config_and_logs(self) -> None:
        client, mock_opener = _make_client()

        # 1) HTTP error body strips OSC/DCS/APC/ESC sequences cleanly.
        osc_dcs_apc = (
            "\x1b]0;evil-title\x07\x1bPdcs-secret\x1b\\\x1b_apc-secret\x1b\\"
            "bad\x1b[31m payload\x1b7"
        )
        mock_opener.open.side_effect = _make_http_error(
            "https://ha.local:8123/api/",
            500,
            "Internal Server Error",
            body=osc_dcs_apc.encode("utf-8"),
        )
        with pytest.raises(models.DeployRuntimeError) as exc_info:
            client.check_api_root()
        err_msg = str(exc_info.value)
        assert "bad payload" in err_msg
        assert "evil-title" not in err_msg
        assert "dcs-secret" not in err_msg
        assert "apc-secret" not in err_msg
        assert "\x1b" not in err_msg

        # 2) check_config strips OSC/DCS/APC sequences while preserving multiline layout.
        mock_opener.open.side_effect = None
        mock_opener.open.return_value = _RecordingResponse(
            200,
            json.dumps(
                {
                    "result": "invalid",
                    "errors": (
                        "\x1b]2;win-title\x07line1\n\x1bPdcs\x1b\\\x1b_apc\x1b\\line2\x1b[33m!"
                    ),
                }
            ),
        )
        valid, errors = client.check_config()
        assert valid is False
        assert errors == "line1\nline2!"

        # 3) filter_domain_log_lines strips OSC/DCS/APC sequences before header matching.
        raw_log = (
            "\x1b]0;title\x072026-12-31 10:00:00.000 ERROR (MainThread) "
            "[custom_components.kraut_control] \x1bPdcs\x1b\\\x1b_apc\x1b\\boom\n"
        )
        assert ha_api.filter_domain_log_lines(raw_log, "kraut_control") == [
            "2026-12-31 10:00:00.000 ERROR (MainThread) [custom_components.kraut_control] boom"
        ]
