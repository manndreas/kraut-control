"""Comprehensive security and reliability tests for tools._ha_deploy.sources."""

from __future__ import annotations

import hashlib
import http.client
import io
import json
import ssl
import stat
import subprocess
import tarfile
import urllib.error
import urllib.request
import zipfile
from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType
from unittest.mock import MagicMock, patch

import pytest

from tools._ha_deploy import _utils, models, sources

_ISOLATED_ENV_VARS = ("GITHUB_TOKEN", "GH_TOKEN")


@pytest.fixture(autouse=True)
def _clear_github_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep host GitHub tokens out of offline unit tests."""
    for key in _ISOLATED_ENV_VARS:
        monkeypatch.delenv(key, raising=False)


def _make_spec(
    repo_root: Path,
    *,
    blueprints_relpath: str | None = "blueprints/automation/kraut_control",
    bundle_check_cmd: tuple[str, ...] = ("node", "frontend/build.mjs", "--check"),
    frontend_build_cmd: tuple[str, ...] = ("node", "frontend/build.mjs"),
) -> models.DeploySpec:
    return models.DeploySpec(
        domain="kraut_control",
        display_name="KrautControl",
        github_repo="manndreas/kraut-control",
        release_asset_prefix="kraut-control",
        source_relpath="custom_components/kraut_control",
        blueprints_relpath=blueprints_relpath,
        bundle_check_cmd=bundle_check_cmd,
        frontend_build_cmd=frontend_build_cmd,
        repo_root=repo_root,
    )


def _make_integration_tree(
    root: Path,
    *,
    domain: str = "kraut_control",
    version: str = "0.14.0",
) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    manifest = {"domain": domain, "name": "KrautControl", "version": version}
    (root / "manifest.json").write_text(json.dumps(manifest) + "\n", encoding="utf-8")
    (root / "__init__.py").write_text(f'VERSION = "{version}"\n', encoding="utf-8")
    return root


def _make_blueprints_tree(root: Path, *, version: str = "0.14.0") -> Path:
    bp_dir = root / "blueprints" / "automation" / "kraut_control"
    bp_dir.mkdir(parents=True, exist_ok=True)
    (bp_dir / "safety.yaml").write_text(
        f"blueprint:\n  name: Safety {version}\n",
        encoding="utf-8",
    )
    return bp_dir


def _build_release_zip_bytes(
    *,
    version: str = "0.14.0",
    domain: str = "kraut_control",
    prefix: str = "",
    include_blueprints: bool = False,
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        base = f"{prefix}custom_components/{domain}"
        zf.writestr(
            f"{base}/manifest.json",
            json.dumps({"domain": domain, "name": "KrautControl", "version": version}) + "\n",
        )
        zf.writestr(f"{base}/__init__.py", f'VERSION = "{version}"\n')
        if include_blueprints:
            zf.writestr(
                f"{prefix}blueprints/automation/{domain}/safety.yaml",
                f"blueprint:\n  name: Safety {version}\n",
            )
    return buf.getvalue()


def _build_tar_gz_backup(
    dest: Path, *, version: str = "0.14.0", domain: str = "kraut_control"
) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    manifest_bytes = (
        json.dumps({"domain": domain, "name": "KrautControl", "version": version}) + "\n"
    ).encode("utf-8")
    init_bytes = f'VERSION = "{version}"\n'.encode()
    with tarfile.open(dest, "w:gz") as tar:
        m_info = tarfile.TarInfo("manifest.json")
        m_info.size = len(manifest_bytes)
        tar.addfile(m_info, io.BytesIO(manifest_bytes))
        i_info = tarfile.TarInfo("__init__.py")
        i_info.size = len(init_bytes)
        tar.addfile(i_info, io.BytesIO(init_bytes))
    return dest


class _StreamingResponse:
    """Buffered streaming HTTP response double tracking chunk sizes and close state."""

    def __init__(
        self,
        body: bytes,
        *,
        headers: http.client.HTTPMessage | Mapping[str, str] | None = None,
    ) -> None:
        self._stream = io.BytesIO(body)
        if headers is not None:
            self.headers: http.client.HTTPMessage | Mapping[str, str] = headers
        self.read_sizes: list[int] = []
        self.closed = False

    def read(self, size: int = -1) -> bytes:
        self.read_sizes.append(size)
        return self._stream.read(size)

    def __enter__(self) -> _StreamingResponse:
        return self

    def __exit__(self, *args: object) -> None:
        self.closed = True


class _TrackingCloseStream(io.BytesIO):
    """Stream double recording close() calls and optionally raising OSError."""

    def __init__(self, initial_bytes: bytes = b"", *, fail_close: bool = False) -> None:
        super().__init__(initial_bytes)
        self.close_called = False
        self._fail_close = fail_close

    def close(self) -> None:
        self.close_called = True
        super().close()
        if self._fail_close:
            self._fail_close = False
            raise OSError("socket close failed")


def _make_http_error(
    url: str,
    code: int,
    reason: str,
    *,
    fail_close: bool = False,
) -> tuple[urllib.error.HTTPError, _TrackingCloseStream]:
    stream = _TrackingCloseStream(b"error body", fail_close=fail_close)
    err = urllib.error.HTTPError(url, code, reason, http.client.HTTPMessage(), stream)
    return err, stream


class TestModuleExportsAndSanitizers:
    """Public API surface, dataclass invariants, and string/limit sanitizers."""

    def test_module_all_and_release_asset_slots(self) -> None:
        assert set(sources.__all__) == {
            "SafeGitHubRedirectHandler",
            "prepare_git_release_payload",
            "prepare_github_release_payload",
            "prepare_local_payload",
            "prepare_rollback_payload",
            "resolve_latest_stable_git_tag",
        }
        for name in sources.__all__:
            assert hasattr(sources, name)

        asset = sources._ReleaseAsset(
            url="https://github.com/owner/repo/releases/download/v1.0.0/a.zip",
            expected_size=128,
            expected_sha256="a" * 64,
        )
        assert hasattr(asset, "__slots__")
        with pytest.raises(AttributeError):
            setattr(asset, "url", "https://example.invalid")

    def test_sanitizers_redaction_and_limit_validators(self) -> None:
        raw_vt = (
            "\x1b]0;evil-title\x07\x1bPdcs-payload\x1b\\\x1b_apc-payload\x1b\\"
            "line1\x1b[31m\x00\n\tline2\x1b7"
        )
        assert _utils.strip_terminal_escapes(raw_vt) == "line1\n\tline2"
        assert _utils.sanitize_error_text(f"  {raw_vt}  ") == "line1 line2"
        assert (
            sources._redact_token("Bearer secret_tok failed", "secret_tok") == "Bearer *** failed"
        )
        assert sources._redact_token("plain message", None) == "plain message"
        assert sources._redact_token("plain message", "") == "plain message"

        assert _utils.format_byte_limit(2 * 1024 * 1024) == "2 MiB"
        assert _utils.format_byte_limit(512) == "512 bytes"

        assert _utils.validate_positive_timeout(10, name="timeout") == 10.0
        for bad_timeout in (True, False, 0, -1.5, float("nan"), float("inf")):
            with pytest.raises(models.DeployConfigError, match="finite positive"):
                _utils.validate_positive_timeout(bad_timeout, name="timeout")

        assert sources._validate_positive_int(64, name="max_bytes") == 64
        for bad_int in (True, False, 0, -10):
            with pytest.raises(models.DeployConfigError, match="positive integer"):
                sources._validate_positive_int(bad_int, name="max_bytes")

    def test_sources_strip_osc_dcs_apc_escapes_in_urls_and_subprocess_errors(
        self, tmp_path: Path
    ) -> None:
        # OSC/DCS/APC payloads in redirect URLs and bundle-check stderr are stripped completely.
        url_with_osc = (
            "\x1b]8;;https://evil.invalid\x07\x1bPdcs\x1b\\\x1b_apc\x1b\\"
            "https://evil.invalid/path?tok=1"
        )
        assert sources._sanitize_url_for_error(url_with_osc) == "https://evil.invalid/path"

        spec = _make_spec(tmp_path)
        noisy_stderr = (
            "\x1b]0;spoof-title\x07\x1bPdcs-data\x1b\\\x1b_apc-data\x1b\\"
            "bundle mismatch\n\x1b[31mdetails\x1b[0m"
        )
        fake_proc = subprocess.CompletedProcess(
            args=list(spec.bundle_check_cmd),
            returncode=1,
            stdout="",
            stderr=noisy_stderr,
        )
        with (
            patch("tools._ha_deploy.sources.subprocess.run", return_value=fake_proc),
            pytest.raises(models.DeployConfigError) as exc_info,
        ):
            sources._run_bundle_check(spec, tmp_path)
        msg = str(exc_info.value)
        assert "bundle mismatch\ndetails" in msg
        assert "spoof-title" not in msg
        assert "dcs-data" not in msg
        assert "apc-data" not in msg
        assert "\x1b" not in msg

    def test_sanitize_url_for_error_strips_credentials_queries_and_escapes(self) -> None:
        assert (
            sources._sanitize_url_for_error(
                "https://user:pw@evil.invalid:8443/steal/tok123?sig=secret#frag",
                redact_values=("tok123", ""),
            )
            == "https://evil.invalid:8443/steal/***"
        )
        assert (
            sources._sanitize_url_for_error("http://[fe80::1]:8080/path?x=1")
            == "http://[fe80::1]:8080/path"
        )
        assert sources._sanitize_url_for_error("http://[fe80::1]/path") == "http://[fe80::1]/path"
        assert (
            sources._sanitize_url_for_error("https://evil.invalid:99999/badport")
            == "https://evil.invalid/badport"
        )
        assert sources._sanitize_url_for_error("file:///etc/passwd") == "file:///etc/passwd"
        assert sources._sanitize_url_for_error("http://[::bad") == "<malformed-url>"
        assert sources._sanitize_url_for_error("\x1b[31m") == "<invalid-url>"


class TestGitHubUrlAndRedirectSecurity:
    """Trusted GitHub URL allowlist, TLSv1.2 opener, and SafeGitHubRedirectHandler."""

    @pytest.mark.parametrize(
        "url",
        [
            "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/kraut-control-v0.14.0.zip",
            "https://api.github.com/repos/manndreas/kraut-control/zipball/v0.14.0",
            "https://codeload.github.com/manndreas/kraut-control/legacy.zip/v0.14.0",
            "https://github.com:443/manndreas/kraut-control",
            "https://objects.githubusercontent.com/github-production-release-asset/123",
            "https://release-assets.githubusercontent.com/a/b.zip",
            "https://sub.objects.githubusercontent.com/file.zip",
        ],
    )
    def test_trusted_github_urls_are_accepted(self, url: str) -> None:
        assert sources._is_trusted_github_url(url) is True

    @pytest.mark.parametrize(
        "url",
        [
            "",
            " https://github.com/a",
            "https://github.com/a\r\nX-Injected: 1",
            "https://github.com/a\x1b[31m",
            "http://github.com/a",
            "ftp://github.com/a",
            "file:///etc/passwd",
            "https://user:pass@github.com/a",
            "https://@github.com/a",
            "https://evil.invalid\\@github.com/a",
            "https://github.com\\evil/a",
            "https://github.com:/a",
            "https://github.com:8443/a",
            "https://github.com:99999/a",
            "https://[bad-ipv6/a",
            "https://evil-github.com/a",
            "https://githubusercontent.com/a",
            "https://notgithubusercontent.com/a",
            "https://.githubusercontent.com/a",
            "https://a..githubusercontent.com/a",
            "https://-bad.githubusercontent.com/a",
            f"https://{'a' * 64}.githubusercontent.com/a",
            f"https://{('a' * 50 + '.') * 5}githubusercontent.com/a",
        ],
    )
    def test_untrusted_or_malformed_github_urls_are_rejected(self, url: str) -> None:
        assert sources._is_trusted_github_url(url) is False

    def test_github_opener_enforces_tls_1_2_and_blocks_non_https_handlers(self) -> None:
        captured: list[ssl.SSLContext] = []
        real_create = ssl.create_default_context

        def _capture() -> ssl.SSLContext:
            ctx = real_create()
            captured.append(ctx)
            return ctx

        with patch("tools._ha_deploy.sources.ssl.create_default_context", side_effect=_capture):
            opener = sources._build_github_opener()

        assert len(captured) == 1
        assert captured[0].minimum_version == ssl.TLSVersion.TLSv1_2
        assert captured[0].verify_mode == ssl.CERT_REQUIRED
        assert captured[0].check_hostname is True

        handler_names = {type(handler).__name__ for handler in getattr(opener, "handlers", ())}
        assert "HTTPSHandler" in handler_names
        assert "SafeGitHubRedirectHandler" in handler_names
        assert "HTTPHandler" not in handler_names
        assert "FileHandler" not in handler_names
        assert "FTPHandler" not in handler_names
        assert "DataHandler" not in handler_names

    def test_redirect_handler_closes_socket_redacts_token_and_strips_sensitive_headers(
        self,
    ) -> None:
        handler = sources.SafeGitHubRedirectHandler()
        api_req = urllib.request.Request(
            "https://api.github.com/repos/manndreas/kraut-control/zipball/v0.14.0",
            headers={
                "Authorization": "Bearer ghp_secret_999",
                "Proxy-Authorization": "Basic c2VjcmV0",
                "Cookie": "session=abc",
                "User-Agent": "kraut-control-deploy-ha",
            },
        )

        # Blocked non-HTTPS redirect closes fp, redacts token, and strips query/credentials/ANSI.
        blocked_fp = _TrackingCloseStream(b"redirect body")
        with pytest.raises(models.DeployRuntimeError) as exc_info:
            handler.redirect_request(
                api_req,
                blocked_fp,
                302,
                "Found",
                {"Location": "http://evil.invalid"},
                "http://user:pw@evil.invalid/ghp_secret_999\x1b[31m?token=leak#frag",
            )
        assert blocked_fp.close_called is True
        err_text = str(exc_info.value)
        assert "untrusted or non-HTTPS" in err_text
        assert "ghp_secret_999" not in err_text
        assert "user:pw" not in err_text
        assert "token=leak" not in err_text
        assert "\x1b" not in err_text
        assert "***" in err_text

        # Close failure on blocked redirect is suppressed cleanly.
        unclosable_fp = _TrackingCloseStream(b"", fail_close=True)
        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            handler.redirect_request(
                api_req,
                unclosable_fp,
                302,
                "Found",
                http.client.HTTPMessage(),
                "https://evil.invalid/steal",
            )
        assert unclosable_fp.close_called is True

        # Malformed IPv6 Location target closes fp and raises DeployRuntimeError instead of ValueError.
        malformed_fp = _TrackingCloseStream()
        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            handler.redirect_request(
                api_req,
                malformed_fp,
                302,
                "Found",
                {},
                "http://[::bad",
            )
        assert malformed_fp.close_called is True

        # Raw control characters in Location are rejected even though urljoin strips CR/LF.
        crlf_fp = _TrackingCloseStream()
        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            handler.redirect_request(
                api_req,
                crlf_fp,
                302,
                "Found",
                {},
                "\r\nhttps://codeload.github.com/manndreas/kraut-control/legacy.zip/v0.14.0",
            )
        assert crlf_fp.close_called is True

        # Cross-origin redirect to trusted CDN strips Authorization, Proxy-Authorization, and Cookie.
        msg_headers = http.client.HTTPMessage()
        msg_headers["Location"] = "https://objects.githubusercontent.com/asset.zip"
        live_fp = _TrackingCloseStream()
        redirected = handler.redirect_request(
            api_req,
            live_fp,
            302,
            "Found",
            msg_headers,
            "https://objects.githubusercontent.com/asset.zip",
        )
        assert redirected is not None
        assert not redirected.has_header("Authorization")
        assert not redirected.has_header("Proxy-Authorization")
        assert not redirected.has_header("Cookie")
        assert redirected.get_header("User-agent") == "kraut-control-deploy-ha"

        # Non-api.github.com origin redirecting to api.github.com also strips Authorization.
        gh_req = urllib.request.Request(
            "https://github.com/manndreas/kraut-control/releases/latest",
            headers={"Authorization": "Bearer ghp_secret_999"},
        )
        cross_in = handler.redirect_request(
            gh_req,
            None,
            302,
            "Found",
            MappingProxyType({"X-Test": "1"}),
            "https://api.github.com/repos/manndreas/kraut-control/releases/latest",
        )
        assert cross_in is not None
        assert not cross_in.has_header("Authorization")

        # HTTP origin redirecting to https://api.github.com strips Authorization too.
        http_origin_req = urllib.request.Request(
            "http://api.github.com/repos/manndreas/kraut-control/releases/latest",
            headers={"Authorization": "Bearer ghp_secret_999"},
        )
        upgraded = handler.redirect_request(
            http_origin_req,
            None,
            301,
            "Moved Permanently",
            {},
            "https://api.github.com/repos/manndreas/kraut-control/releases/latest",
        )
        assert upgraded is not None
        assert not upgraded.has_header("Authorization")

        # Same-origin https://api.github.com relative redirect preserves Authorization.
        same_origin = handler.redirect_request(
            api_req,
            None,
            302,
            "Found",
            {},
            "/repos/manndreas/kraut-control/releases/42",
        )
        assert same_origin is not None
        assert (
            same_origin.full_url
            == "https://api.github.com/repos/manndreas/kraut-control/releases/42"
        )
        assert same_origin.get_header("Authorization") == "Bearer ghp_secret_999"

        # Returning None from superclass propagates None cleanly.
        with patch.object(
            urllib.request.HTTPRedirectHandler, "redirect_request", return_value=None
        ):
            assert (
                handler.redirect_request(
                    api_req,
                    None,
                    302,
                    "Found",
                    {},
                    "https://codeload.github.com/manndreas/kraut-control/legacy.zip/v0.14.0",
                )
                is None
            )

        # Request without Authorization header still blocks untrusted redirects cleanly.
        anon_req = urllib.request.Request("https://github.com/manndreas/kraut-control")
        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            handler.redirect_request(anon_req, None, 302, "Found", {}, "https://evil.invalid/x")

    def test_redirect_handler_http_error_302_and_unredirected_hdrs_stripping(self) -> None:
        handler = sources.SafeGitHubRedirectHandler()
        parent = MagicMock()
        parent.open.return_value = _StreamingResponse(b"ok")
        handler.add_parent(parent)

        api_req = urllib.request.Request(
            "https://api.github.com/repos/manndreas/kraut-control/zipball/v0.14.0",
            headers={"Authorization": "Bearer ghp_e2e_secret"},
        )
        setattr(api_req, "timeout", 30.0)
        ok_headers = http.client.HTTPMessage()
        ok_headers["Location"] = (
            "https://codeload.github.com/manndreas/kraut-control/legacy.zip/v0.14.0"
        )
        ok_fp = _TrackingCloseStream(b"redirecting")
        handler.http_error_302(api_req, ok_fp, 302, "Found", ok_headers)
        assert ok_fp.close_called is True
        forwarded_req = parent.open.call_args.args[0]
        assert isinstance(forwarded_req, urllib.request.Request)
        assert not forwarded_req.has_header("Authorization")

        bad_headers = http.client.HTTPMessage()
        bad_headers["Location"] = "https://evil.invalid/steal"
        bad_fp = _TrackingCloseStream(b"redirecting")
        with pytest.raises(models.DeployRuntimeError, match="untrusted or non-HTTPS"):
            handler.http_error_302(api_req, bad_fp, 302, "Found", bad_headers)
        assert bad_fp.close_called is True

        # Also verify sensitive entries in unredirected_hdrs are stripped off-origin.
        stub_redirected = urllib.request.Request(
            "https://objects.githubusercontent.com/asset.zip",
            headers={"User-Agent": "kraut-control-deploy-ha"},
        )
        stub_redirected.unredirected_hdrs["authorization"] = "Bearer ghp_e2e_secret"
        with patch.object(
            urllib.request.HTTPRedirectHandler, "redirect_request", return_value=stub_redirected
        ):
            cleaned = handler.redirect_request(
                api_req,
                None,
                302,
                "Found",
                {},
                "https://objects.githubusercontent.com/asset.zip",
            )
        assert cleaned is not None
        assert "authorization" not in cleaned.unredirected_hdrs
        assert not cleaned.has_header("Authorization")


class TestGitHubHttpAndMetadata:
    """GitHub token validation, chunked streaming caps, and metadata fetching."""

    def test_resolve_github_token_precedence_and_validation(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        assert sources._resolve_github_token({}) is None
        assert sources._resolve_github_token(
            {"GITHUB_TOKEN": "   ", "GH_TOKEN": "ghp_fallback"}
        ) == ("ghp_fallback")
        assert sources._resolve_github_token(
            {"GITHUB_TOKEN": "ghp_primary", "GH_TOKEN": "other"}
        ) == ("ghp_primary")

        monkeypatch.setenv("GH_TOKEN", "ghp_from_env")
        assert sources._resolve_github_token(None) == "ghp_from_env"

        with pytest.raises(models.DeployConfigError, match="control characters") as exc_ctrl:
            sources._resolve_github_token({"GITHUB_TOKEN": "ghp_leak\r\nX-Evil: 1"})
        assert "ghp_leak" not in str(exc_ctrl.value)

        with pytest.raises(models.DeployConfigError, match="whitespace or non-ASCII") as exc_ws:
            sources._resolve_github_token({"GH_TOKEN": "ghp_bad token"})
        assert "ghp_bad" not in str(exc_ws.value)

        spec = _make_spec(tmp_path)
        anon_headers = sources._github_headers(spec, {})
        assert "Authorization" not in anon_headers
        assert anon_headers["Accept"] == "application/vnd.github+json"

        auth_headers = sources._github_headers(spec, {"GITHUB_TOKEN": "ghp_ok"})
        assert auth_headers["Authorization"] == "Bearer ghp_ok"

    def test_chunked_http_streaming_and_content_length_guards(self) -> None:
        req = urllib.request.Request("https://api.github.com/repos/manndreas/kraut-control")

        # Custom opener enforces max_bytes.
        assert (
            sources._read_bounded_http_response(
                req, 5.0, opener=lambda _r, _t: b"1234", max_bytes=4
            )
            == b"1234"
        )
        with pytest.raises(models.DeployRuntimeError, match="4 bytes"):
            sources._read_bounded_http_response(
                req, 5.0, opener=lambda _r, _t: b"12345", max_bytes=4
            )

        # Multi-chunk download (> 65_536 bytes) streams in <= 65_536-byte chunks.
        body = b"A" * 150_000
        resp_multi = _StreamingResponse(body)
        mock_opener = MagicMock()
        mock_opener.open.return_value = resp_multi
        with patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener):
            result = sources._read_bounded_http_response(req, 5.0, max_bytes=200_000)
        assert result == body
        assert resp_multi.closed is True
        assert resp_multi.read_sizes == [65_536, 65_536, 65_536]

        # Exact multiple of chunk size terminates on trailing EOF read.
        exact_chunk = b"B" * (65_536 * 2)
        resp_exact = _StreamingResponse(exact_chunk)
        mock_opener.open.return_value = resp_exact
        with patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener):
            assert sources._read_bounded_http_response(req, 5.0, max_bytes=200_000) == exact_chunk
        assert resp_exact.read_sizes == [65_536, 65_536, 65_536]

        # Empty response terminates on first read.
        resp_empty = _StreamingResponse(b"")
        mock_opener.open.return_value = resp_empty
        with patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener):
            assert sources._read_bounded_http_response(req, 5.0, max_bytes=100) == b""

        # Hard cumulative cap aborts mid-stream without reading the remaining body.
        resp_overflow = _StreamingResponse(b"C" * 300_000)
        mock_opener.open.return_value = resp_overflow
        with (
            patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener),
            pytest.raises(models.DeployRuntimeError, match="exceeds maximum allowed size"),
        ):
            sources._read_bounded_http_response(req, 5.0, max_bytes=100_000)
        assert resp_overflow.read_sizes == [65_536, 34_465]

        # Oversized Content-Length header fails before reading any bytes (HTTPMessage & Mapping).
        cl_msg = http.client.HTTPMessage()
        cl_msg["Content-Length"] = "1000"
        resp_cl_msg = _StreamingResponse(b"x" * 1000, headers=cl_msg)
        mock_opener.open.return_value = resp_cl_msg
        with (
            patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener),
            pytest.raises(models.DeployRuntimeError, match="500 bytes"),
        ):
            sources._read_bounded_http_response(req, 5.0, max_bytes=500)
        assert resp_cl_msg.read_sizes == []

        resp_cl_map = _StreamingResponse(b"x" * 1000, headers={"Content-Length": "1000"})
        mock_opener.open.return_value = resp_cl_map
        with (
            patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener),
            pytest.raises(models.DeployRuntimeError, match="500 bytes"),
        ):
            sources._read_bounded_http_response(req, 5.0, max_bytes=500)
        assert resp_cl_map.read_sizes == []

        # Non-ASCII / malformed / spoofed small Content-Length still enforces streaming cap.
        for headers in (
            {"Content-Length": "²"},
            {"Content-Length": "not-a-number"},
            {"Other": "value"},
            {"Content-Length": "10"},
        ):
            resp_spoofed = _StreamingResponse(b"D" * 100, headers=headers)
            mock_opener.open.return_value = resp_spoofed
            with (
                patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener),
                pytest.raises(models.DeployRuntimeError, match="50 bytes"),
            ):
                sources._read_bounded_http_response(req, 5.0, max_bytes=50)

        # Valid small Content-Length allows reading normally.
        resp_ok_cl = _StreamingResponse(b"hello", headers={"Content-Length": "5"})
        mock_opener.open.return_value = resp_ok_cl
        with patch("tools._ha_deploy.sources._build_github_opener", return_value=mock_opener):
            assert sources._read_bounded_http_response(req, 5.0, max_bytes=50) == b"hello"

    def test_fetch_github_release_metadata_closes_http_errors_and_redacts_secrets(
        self, tmp_path: Path
    ) -> None:
        spec = _make_spec(tmp_path)
        env = {"GITHUB_TOKEN": "ghp_meta_secret"}

        err_404, stream_404 = _make_http_error(
            "https://api.github.com/repos/manndreas/kraut-control/releases/tags/v9.9.9",
            404,
            "Not Found",
            fail_close=True,
        )
        with pytest.raises(models.DeployRuntimeError, match="was not found"):
            sources._fetch_github_release_metadata(
                spec,
                "v9.9.9",
                env_values=env,
                opener=lambda _r, _t: (_ for _ in ()).throw(err_404),
            )
        assert stream_404.close_called is True

        err_500, stream_500 = _make_http_error(
            "https://api.github.com/repos/manndreas/kraut-control/releases/latest",
            500,
            "Internal Server Error",
        )
        with pytest.raises(models.DeployRuntimeError, match="HTTP 500"):
            sources._fetch_github_release_metadata(
                spec,
                "latest",
                env_values=env,
                opener=lambda _r, _t: (_ for _ in ()).throw(err_500),
            )
        assert stream_500.close_called is True

        # Network errors redact token and strip ANSI escapes.
        with pytest.raises(models.DeployRuntimeError) as exc_net:
            sources._fetch_github_release_metadata(
                spec,
                "latest",
                env_values=env,
                opener=lambda _r, _t: (_ for _ in ()).throw(
                    urllib.error.URLError("proxy failed ghp_meta_secret\x1b[31m")
                ),
            )
        assert "ghp_meta_secret" not in str(exc_net.value)
        assert "\x1b" not in str(exc_net.value)
        assert "***" in str(exc_net.value)

        # Empty exception message falls back to exception class name.
        with pytest.raises(models.DeployRuntimeError, match="TimeoutError"):
            sources._fetch_github_release_metadata(
                spec,
                "latest",
                env_values=env,
                opener=lambda _r, _t: (_ for _ in ()).throw(TimeoutError()),
            )

        # Invalid UTF-8 and non-string tag_name payloads are rejected cleanly.
        with pytest.raises(models.DeployRuntimeError, match="invalid JSON"):
            sources._fetch_github_release_metadata(
                spec,
                "latest",
                env_values=env,
                opener=lambda _r, _t: b"\xff\xfe",
            )
        with pytest.raises(models.DeployRuntimeError, match="Unexpected response payload"):
            sources._fetch_github_release_metadata(
                spec,
                "latest",
                env_values=env,
                opener=lambda _r, _t: json.dumps({"tag_name": 123}).encode("utf-8"),
            )


class TestReleaseTagAndAssetSelection:
    """Release tag validation and strict size/SHA-256 checks in _select_release_asset."""

    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("latest", "latest"),
            (" LATEST ", "latest"),
            ("0.14.0", "v0.14.0"),
            (" v0.14.0 ", "v0.14.0"),
            ("v0.15.0-rc.1", "v0.15.0-rc.1"),
            ("v0.15.0.alpha-2", "v0.15.0.alpha-2"),
        ],
    )
    def test_normalize_release_tag_accepts_valid_tags(self, raw: str, expected: str) -> None:
        assert sources._normalize_release_tag(raw) == expected

    @pytest.mark.parametrize(
        "bad_tag",
        [
            "",
            "v0.14.0\n",
            "\x1b[31mv0.14.0",
            "latest\r\n",
            "v٠.١٤.٠",
            "v0.14.0-..",
            "v0.14.0-foo..bar",
            "v0.14.0-rc.",
            "v0.14.0-.rc",
            "v0.14.0..1",
            "V0.14.0",
            f"v0.14.0-{'a' * 130}",
        ],
    )
    def test_normalize_release_tag_rejects_malformed_and_hostile_tags(self, bad_tag: str) -> None:
        with pytest.raises(models.DeployConfigError, match="Invalid release version") as exc_info:
            sources._normalize_release_tag(bad_tag)
        assert "\x1b" not in str(exc_info.value)

    def test_validate_github_tag_name_sanitizes_invalid_tags(self) -> None:
        assert sources._validate_github_tag_name("v0.14.0", "latest") == "v0.14.0"
        assert sources._validate_github_tag_name("0.14.0", "v0.14.0") == "v0.14.0"

        with pytest.raises(models.DeployRuntimeError, match="missing a valid 'tag_name'"):
            sources._validate_github_tag_name(None, "latest")
        with pytest.raises(models.DeployRuntimeError, match="invalid tag_name") as exc_info:
            sources._validate_github_tag_name("\x1b[31mbad-tag", "latest")
        assert "\x1b" not in str(exc_info.value)

    @pytest.mark.parametrize(
        "bad_size",
        [True, False, 0, -1, "1024", 12.5, models.MAX_ARCHIVE_BYTES + 1],
    )
    def test_select_release_asset_rejects_bool_and_invalid_sizes(
        self, tmp_path: Path, bad_size: object
    ) -> None:
        spec = _make_spec(tmp_path)
        release: dict[str, object] = {
            "tag_name": "v0.14.0",
            "assets": [
                {
                    "name": "kraut-control-v0.14.0.zip",
                    "browser_download_url": (
                        "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/"
                        "kraut-control-v0.14.0.zip"
                    ),
                    "size": bad_size,
                }
            ],
        }
        with pytest.raises(models.DeployRuntimeError):
            sources._select_release_asset(spec, release, "v0.14.0")

    @pytest.mark.parametrize(
        "bad_digest",
        [
            "sha256:",
            "sha256:   ",
            "SHA256:",
            "sha256:abcdef",
            f"sha256:{'a' * 63}",
            f"sha256:{'a' * 65}",
            f"sha256:{'g' * 64}",
            12345,
            True,
        ],
    )
    def test_select_release_asset_rejects_empty_and_malformed_sha256_digests(
        self, tmp_path: Path, bad_digest: object
    ) -> None:
        spec = _make_spec(tmp_path)
        release: dict[str, object] = {
            "tag_name": "v0.14.0",
            "assets": [
                {
                    "name": "kraut-control-v0.14.0.zip",
                    "browser_download_url": (
                        "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/"
                        "kraut-control-v0.14.0.zip"
                    ),
                    "digest": bad_digest,
                }
            ],
        }
        with pytest.raises(models.DeployRuntimeError, match="digest"):
            sources._select_release_asset(spec, release, "v0.14.0")

    def test_select_release_asset_accepts_valid_sha256_blank_and_other_algorithms(
        self, tmp_path: Path
    ) -> None:
        spec = _make_spec(tmp_path)
        url = (
            "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/"
            "kraut-control-v0.14.0.zip"
        )
        upper_sha = "ABCDEF0123456789" * 4

        selected = sources._select_release_asset(
            spec,
            {
                "assets": [
                    {
                        "name": "kraut-control-v0.14.0.zip",
                        "browser_download_url": url,
                        "size": 1024,
                        "digest": f"SHA256: {upper_sha} ",
                    }
                ]
            },
            "v0.14.0",
        )
        assert selected == sources._ReleaseAsset(
            url=url, expected_size=1024, expected_sha256=upper_sha.lower()
        )

        # Empty/blank or non-SHA256 digest algorithm leaves expected_sha256 as None.
        for digest_val in (None, "", "   ", "sha512:deadbeef"):
            other = sources._select_release_asset(
                spec,
                {
                    "assets": [
                        {
                            "name": "kraut-control-v0.14.0.zip",
                            "browser_download_url": url,
                            "digest": digest_val,
                        }
                    ]
                },
                "v0.14.0",
            )
            assert other.expected_sha256 is None

        # Untrusted zipball URL is rejected when assets do not match.
        with pytest.raises(models.DeployRuntimeError, match="trusted HTTPS ZIP"):
            sources._select_release_asset(
                spec,
                {"assets": [], "zipball_url": "http://api.github.com/repos/x/y/zipball/v0.14.0"},
                "v0.14.0",
            )


class TestGitHubReleasePayloadAndCaching:
    """Atomic 0600 caching, symlink defenses, and download error handling."""

    def test_github_release_writes_atomic_0600_cache_and_cleans_staging(
        self, tmp_path: Path
    ) -> None:
        zip_bytes = _build_release_zip_bytes(version="0.14.0", include_blueprints=True)
        zip_sha = hashlib.sha256(zip_bytes).hexdigest()
        spec = _make_spec(tmp_path / "repo")
        cache_dir = tmp_path / "cache"
        temp_dir = tmp_path / "stage"
        temp_dir.mkdir()

        def _opener(req: urllib.request.Request, _timeout: float) -> bytes:
            if req.full_url.endswith("/releases/tags/v0.14.0"):
                return json.dumps(
                    {
                        "tag_name": "v0.14.0",
                        "assets": [
                            {
                                "name": "kraut-control-v0.14.0.zip",
                                "size": len(zip_bytes),
                                "digest": f"sha256:{zip_sha}",
                                "browser_download_url": (
                                    "https://github.com/manndreas/kraut-control/releases/download/"
                                    "v0.14.0/kraut-control-v0.14.0.zip"
                                ),
                            }
                        ],
                    }
                ).encode("utf-8")
            assert "Authorization" not in req.headers
            return zip_bytes

        payload = sources.prepare_github_release_payload(
            spec,
            "v0.14.0",
            temp_dir,
            cache_dir=cache_dir,
            env_values={"GITHUB_TOKEN": "ghp_dl_token"},
            opener=_opener,
            include_blueprints=True,
        )
        assert payload.version == "0.14.0"
        cached_zip = cache_dir / "kraut-control-v0.14.0.zip"
        assert cached_zip.is_file()
        assert stat.S_IMODE(cached_zip.stat().st_mode) == 0o600
        assert not (temp_dir / "download-v0.14.0.zip").exists()
        assert not list(cache_dir.glob("*.part"))

    def test_github_release_symlink_escape_and_download_error_guards(self, tmp_path: Path) -> None:
        zip_bytes = _build_release_zip_bytes(version="0.14.0")
        spec = _make_spec(tmp_path / "repo")
        meta_json = json.dumps(
            {
                "tag_name": "v0.14.0",
                "assets": [
                    {
                        "name": "kraut-control-v0.14.0.zip",
                        "browser_download_url": (
                            "https://github.com/manndreas/kraut-control/releases/download/"
                            "v0.14.0/kraut-control-v0.14.0.zip"
                        ),
                    }
                ],
            }
        ).encode("utf-8")

        def _meta_only(req: urllib.request.Request, _timeout: float) -> bytes:
            if "/releases/tags/" in req.full_url:
                return meta_json
            return zip_bytes

        # Symlink cache directory is refused before writing.
        real_cache = tmp_path / "real_cache"
        real_cache.mkdir()
        sym_cache = tmp_path / "sym_cache"
        sym_cache.symlink_to(real_cache)
        with pytest.raises(models.DeployRuntimeError, match="Refusing symlink cache directory"):
            sources.prepare_github_release_payload(
                spec, "v0.14.0", tmp_path / "stage1", cache_dir=sym_cache, opener=_meta_only
            )

        # Symlink cached archive inside cache_dir is refused.
        other_zip = tmp_path / "other.zip"
        other_zip.write_bytes(zip_bytes)
        (real_cache / "kraut-control-v0.14.0.zip").symlink_to(other_zip)
        with pytest.raises(models.DeployRuntimeError, match="Refusing symlink path in cache"):
            sources.prepare_github_release_payload(
                spec, "v0.14.0", tmp_path / "stage2", cache_dir=real_cache, opener=_meta_only
            )

        # Direct _try_cached_release rejects symlink cached_zip instead of silently unlinking it.
        with pytest.raises(models.DeployRuntimeError, match="Refusing symlink cached archive"):
            sources._try_cached_release(
                spec,
                real_cache / "kraut-control-v0.14.0.zip",
                tmp_path / "stage_direct",
                sources._ReleaseAsset(
                    url="https://github.com/x", expected_size=None, expected_sha256=None
                ),
                "v0.14.0",
            )

        # Direct _extract_and_verify_release_zip rejects symlink extract_dir.
        real_extract = tmp_path / "real_ext"
        real_extract.mkdir()
        sym_extract = tmp_path / "sym_ext"
        sym_extract.symlink_to(real_extract)
        with pytest.raises(
            models.DeployRuntimeError, match="Refusing symlink extraction directory"
        ):
            sources._extract_and_verify_release_zip(spec, other_zip, sym_extract, "v0.14.0")

        # Symlink staging directory is refused by _resolve_staging_path.
        with pytest.raises(models.DeployRuntimeError, match="Refusing symlink staging directory"):
            sources._resolve_staging_path(sym_extract, "release-v0.14.0", label="staging directory")

        # Containment escape guard in _resolve_staging_path.
        with (
            patch.object(Path, "is_relative_to", return_value=False),
            pytest.raises(models.DeployRuntimeError, match="Resolved path escapes"),
        ):
            sources._resolve_staging_path(
                real_extract, "release-v0.14.0", label="staging directory"
            )

        # _read_regular_file_bounded rejects non-regular paths (directories).
        with pytest.raises(models.DeployRuntimeError, match="non-regular archive path"):
            sources._read_regular_file_bounded(real_extract, max_bytes=1024)

        # HTTP error during archive download closes socket and raises clean message.
        dl_http_err, dl_stream = _make_http_error(
            "https://github.com/manndreas/kraut-control/releases/download/v0.14.0/kraut-control-v0.14.0.zip",
            502,
            "Bad Gateway",
            fail_close=True,
        )

        def _http_err_on_dl(req: urllib.request.Request, _timeout: float) -> bytes:
            if "/releases/tags/" in req.full_url:
                return meta_json
            raise dl_http_err

        with pytest.raises(models.DeployRuntimeError, match="HTTP 502"):
            sources.prepare_github_release_payload(
                spec,
                "v0.14.0",
                tmp_path / "stage_http",
                cache_dir=tmp_path / "cache_http",
                opener=_http_err_on_dl,
            )
        assert dl_stream.close_called is True

        # Network error during archive download redacts token and strips ANSI escapes.
        def _net_err_on_dl(req: urllib.request.Request, _timeout: float) -> bytes:
            if "/releases/tags/" in req.full_url:
                return meta_json
            raise urllib.error.URLError("token ghp_dl_leak\x1b[31m reset")

        with pytest.raises(models.DeployRuntimeError) as exc_dl:
            sources.prepare_github_release_payload(
                spec,
                "v0.14.0",
                tmp_path / "stage_net",
                cache_dir=tmp_path / "cache_net",
                env_values={"GITHUB_TOKEN": "ghp_dl_leak"},
                opener=_net_err_on_dl,
            )
        assert "ghp_dl_leak" not in str(exc_dl.value)
        assert "\x1b" not in str(exc_dl.value)
        assert "***" in str(exc_dl.value)

        # Empty exception text on archive download falls back to exception class name.
        def _empty_err_on_dl(req: urllib.request.Request, _timeout: float) -> bytes:
            if "/releases/tags/" in req.full_url:
                return meta_json
            raise TimeoutError()

        with pytest.raises(models.DeployRuntimeError, match="TimeoutError"):
            sources.prepare_github_release_payload(
                spec,
                "v0.14.0",
                tmp_path / "stage_empty",
                cache_dir=tmp_path / "cache_empty",
                opener=_empty_err_on_dl,
            )


class TestLocateExtractedRoot:
    """Extraction root discovery and symlink rejection."""

    def test_locate_extracted_root_layouts_and_symlink_rejections(self, tmp_path: Path) -> None:
        # Single wrapper directory with no manifest fails cleanly.
        empty_wrap = tmp_path / "empty_wrap"
        (empty_wrap / "repo-sha").mkdir(parents=True)
        with pytest.raises(models.DeployRuntimeError, match="does not contain"):
            sources._locate_extracted_root(empty_wrap, "kraut_control")

        # Multiple top-level directories are not treated as a zipball wrapper.
        multi_wrap = tmp_path / "multi_wrap"
        _make_integration_tree(multi_wrap / "dir_a")
        (multi_wrap / "dir_b").mkdir()
        with pytest.raises(models.DeployRuntimeError, match="does not contain"):
            sources._locate_extracted_root(multi_wrap, "kraut_control")

        # Symlinked manifest or symlinked wrapper directory is ignored and rejected.
        outside = _make_integration_tree(tmp_path / "outside")
        sym_root = tmp_path / "sym_root"
        sym_root.mkdir()
        (sym_root / "custom_components").symlink_to(outside)
        with pytest.raises(models.DeployRuntimeError, match="does not contain"):
            sources._locate_extracted_root(sym_root, "kraut_control")

        sym_wrapper = tmp_path / "sym_wrapper"
        sym_wrapper.mkdir()
        (sym_wrapper / "wrapper").symlink_to(outside)
        with pytest.raises(models.DeployRuntimeError, match="does not contain"):
            sources._locate_extracted_root(sym_wrapper, "kraut_control")


class TestGitReleasePayload:
    """Local Git tag resolution and git-archive release extraction."""

    def test_git_helpers_timeouts_oserrors_sanitization_and_unicode_tags(
        self, tmp_path: Path
    ) -> None:
        # Symlink and missing repo_root are rejected.
        real_repo = tmp_path / "real_repo"
        real_repo.mkdir()
        sym_repo = tmp_path / "sym_repo"
        sym_repo.symlink_to(real_repo)

        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            sources.resolve_latest_stable_git_tag(sym_repo)
        with pytest.raises(models.DeployConfigError, match="does not exist"):
            sources.resolve_latest_stable_git_tag(tmp_path / "missing_repo")

        # _git_capture handles TimeoutExpired and OSError.
        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=subprocess.TimeoutExpired(["git"], 60),
            ),
            pytest.raises(models.DeployRuntimeError, match="timed out"),
        ):
            sources.resolve_latest_stable_git_tag(real_repo)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=OSError("exec\x1b[31m denied"),
            ),
            pytest.raises(models.DeployRuntimeError, match="Failed to execute git") as exc_os,
        ):
            sources.resolve_latest_stable_git_tag(real_repo)
        assert "\x1b" not in str(exc_os.value)

        # Unicode digits are ignored when selecting latest stable tag.
        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            return_value=subprocess.CompletedProcess(["git"], 0, "v٩.٩.٩\nv0.14.0\nv0.9.5\n", ""),
        ):
            assert sources.resolve_latest_stable_git_tag(real_repo) == "v0.14.0"

        # Empty stderr on git tag failure uses clean fallback message.
        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["git"], 1, "", "  \x1b[31m  "),
            ),
            pytest.raises(models.DeployRuntimeError, match="Failed to list Git tags"),
        ):
            sources.resolve_latest_stable_git_tag(real_repo)

    def test_prepare_git_release_payload_limits_cleanup_and_errors(self, tmp_path: Path) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        spec = _make_spec(repo, blueprints_relpath=None)

        tar_buf = io.BytesIO()
        with tarfile.open(fileobj=tar_buf, mode="w") as tar:
            for item in sorted((repo / "custom_components").rglob("*")):
                if item.is_file():
                    tar.add(item, arcname=item.relative_to(repo).as_posix())
        tar_bytes = tar_buf.getvalue()

        # Pre-existing extract_dir is cleaned before extraction; blueprints_relpath=None skips blueprints.
        stage_dir = tmp_path / "stage"
        stale = stage_dir / "git-v0.14.0" / "stale.txt"
        stale.parent.mkdir(parents=True)
        stale.write_text("old", encoding="utf-8")

        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess(["git"], 0, "deadbeef\n", ""),
                subprocess.CompletedProcess(["git"], 0, tar_bytes, b""),
            ],
        ):
            payload = sources.prepare_git_release_payload(
                spec,
                "v0.14.0",
                stage_dir,
                include_blueprints=True,
            )
        assert payload.version == "0.14.0"
        assert not stale.exists()

        # TimeoutExpired and OSError during git archive.
        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=[
                    subprocess.CompletedProcess(["git"], 0, "deadbeef\n", ""),
                    subprocess.TimeoutExpired(["git"], 60),
                ],
            ),
            pytest.raises(models.DeployRuntimeError, match="git archive timed out"),
        ):
            sources.prepare_git_release_payload(spec, "v0.14.0", tmp_path / "s_to")

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=[
                    subprocess.CompletedProcess(["git"], 0, "deadbeef\n", ""),
                    OSError("spawn failed"),
                ],
            ),
            pytest.raises(models.DeployRuntimeError, match="Failed to execute git archive"),
        ):
            sources.prepare_git_release_payload(spec, "v0.14.0", tmp_path / "s_os")

        # Oversized git archive output is rejected before tar extraction.
        with (
            patch("tools._ha_deploy.sources.MAX_ARCHIVE_BYTES", len(tar_bytes) - 1),
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=[
                    subprocess.CompletedProcess(["git"], 0, "deadbeef\n", ""),
                    subprocess.CompletedProcess(["git"], 0, tar_bytes, b""),
                ],
            ),
            pytest.raises(models.DeployRuntimeError, match="exceeds maximum allowed size"),
        ):
            sources.prepare_git_release_payload(spec, "v0.14.0", tmp_path / "s_big")


class TestRollbackPayload:
    """Rollback archive validation, symlink rejection, and clean re-extraction."""

    def test_prepare_rollback_payload_validation_and_clean_reextract(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        spec = _make_spec(tmp_path)
        backup = _build_tar_gz_backup(tmp_path / "backup.tar.gz", version="0.14.0")

        # Control characters in raw path.
        with pytest.raises(models.DeployConfigError, match="Invalid rollback backup path"):
            sources.prepare_rollback_payload(spec, Path("bad\x1b[31m.tar.gz"), tmp_path / "s1")

        # RuntimeError from Path.expanduser().
        with (
            patch.object(Path, "expanduser", side_effect=RuntimeError("no home")),
            pytest.raises(models.DeployConfigError, match="Could not expand"),
        ):
            sources.prepare_rollback_payload(spec, Path("~/backup.tar.gz"), tmp_path / "s2")

        # Control characters introduced by HOME expansion.
        monkeypatch.setenv("HOME", "/tmp/evil\nhome")
        with pytest.raises(models.DeployConfigError, match="Invalid rollback backup path"):
            sources.prepare_rollback_payload(spec, Path("~/backup.tar.gz"), tmp_path / "s3")
        monkeypatch.setenv("HOME", str(tmp_path))

        # Symlink archive is rejected.
        sym_backup = tmp_path / "sym_backup.tar.gz"
        sym_backup.symlink_to(backup)
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            sources.prepare_rollback_payload(spec, sym_backup, tmp_path / "s4")

        # Oversized backup archive is rejected before tar extraction.
        with (
            patch("tools._ha_deploy.sources.MAX_ARCHIVE_BYTES", backup.stat().st_size - 1),
            pytest.raises(models.DeployConfigError, match="exceeds maximum allowed size"),
        ):
            sources.prepare_rollback_payload(spec, backup, tmp_path / "s5")

        # Pre-existing rollback extraction dir is wiped cleanly before re-extracting.
        stage = tmp_path / "s_ok"
        stale = stage / "rollback" / "stale.py"
        stale.parent.mkdir(parents=True)
        stale.write_text("# stale\n", encoding="utf-8")
        payload = sources.prepare_rollback_payload(spec, backup, stage)
        assert payload.version == "0.14.0"
        assert payload.source_kind == "rollback"
        assert not stale.exists()


class TestLocalAndVerifiedPayload:
    """Local working tree symlink/traversal guards, build/check errors, and manifest validation."""

    def test_local_payload_blocks_intermediate_symlinks_and_path_escapes(
        self, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside"
        _make_integration_tree(outside / "kraut_control", version="0.14.0")
        _make_blueprints_tree(outside, version="0.14.0")

        # Intermediate custom_components symlink escapes repo root.
        repo_sym_cc = tmp_path / "repo_sym_cc"
        repo_sym_cc.mkdir()
        (repo_sym_cc / "custom_components").symlink_to(outside)
        spec_cc = _make_spec(repo_sym_cc, bundle_check_cmd=())
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            sources.prepare_local_payload(spec_cc, skip_build_check=True)

        # Intermediate blueprints/automation symlink escapes repo root.
        repo_sym_bp = tmp_path / "repo_sym_bp"
        _make_integration_tree(repo_sym_bp / "custom_components" / "kraut_control")
        (repo_sym_bp / "blueprints").mkdir()
        (repo_sym_bp / "blueprints" / "automation").symlink_to(
            outside / "blueprints" / "automation"
        )
        spec_bp = _make_spec(repo_sym_bp, bundle_check_cmd=())
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            sources.prepare_local_payload(spec_bp, skip_build_check=True, include_blueprints=True)

        # Direct _resolve_contained_subdir guards: symlink base_dir and path traversal escape.
        sym_base = tmp_path / "sym_base"
        sym_base.symlink_to(outside)
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            sources._resolve_contained_subdir(sym_base, "kraut_control", label="source directory")
        with pytest.raises(models.DeployConfigError, match="escapes base directory"):
            sources._resolve_contained_subdir(outside, "../escape", label="source directory")

    def test_local_payload_build_check_timeouts_oserrors_and_git_labels(
        self, tmp_path: Path
    ) -> None:
        repo = tmp_path / "repo"
        _make_integration_tree(repo / "custom_components" / "kraut_control", version="0.14.0")
        spec = _make_spec(repo)

        # Build timeout and OSError.
        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=subprocess.TimeoutExpired(["node"], 300),
            ),
            pytest.raises(models.DeployRuntimeError, match="Frontend build command timed out"),
        ):
            sources.prepare_local_payload(spec, run_build=True)

        with (
            patch("tools._ha_deploy.sources.subprocess.run", side_effect=OSError("EACCES")),
            pytest.raises(
                models.DeployRuntimeError, match="Frontend build command failed to start"
            ),
        ):
            sources.prepare_local_payload(spec, run_build=True)

        # Bundle check timeout, OSError, non-zero with ANSI escapes in stdout, and success.
        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                side_effect=subprocess.TimeoutExpired(["node"], 120),
            ),
            pytest.raises(models.DeployRuntimeError, match="Frontend bundle check timed out"),
        ):
            sources.prepare_local_payload(spec)

        with (
            patch("tools._ha_deploy.sources.subprocess.run", side_effect=OSError("EACCES")),
            pytest.raises(models.DeployConfigError, match="Frontend bundle check failed to start"),
        ):
            sources.prepare_local_payload(spec)

        with (
            patch(
                "tools._ha_deploy.sources.subprocess.run",
                return_value=subprocess.CompletedProcess(["node"], 1, "\x1b[31mstale out", ""),
            ),
            pytest.raises(models.DeployConfigError, match="out of date") as exc_chk,
        ):
            sources.prepare_local_payload(spec)
        assert "\x1b" not in str(exc_chk.value)
        assert "stale out" in str(exc_chk.value)

        # Clean bundle check + clean git repo label.
        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess(["node"], 0, "", ""),
                subprocess.CompletedProcess(["git"], 0, "main\n", ""),
                subprocess.CompletedProcess(["git"], 0, "1234567\n", ""),
                subprocess.CompletedProcess(["git"], 0, "", ""),
            ],
        ):
            clean = sources.prepare_local_payload(spec)
        assert clean.source_label == "Local (main @ 1234567)"

        # _describe_local_git_source fallbacks: non-zero rev-parse, blank output, status error.
        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess(["git"], 128, "", "not a git repo"),
                subprocess.CompletedProcess(["git"], 128, "", ""),
                subprocess.CompletedProcess(["git"], 128, "", ""),
            ],
        ):
            assert sources._describe_local_git_source(repo) == "Local working tree"

        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess(["git"], 0, "\x1b[31m\n", ""),
                subprocess.CompletedProcess(["git"], 0, "abc1234\n", ""),
                subprocess.CompletedProcess(["git"], 0, "", ""),
            ],
        ):
            assert sources._describe_local_git_source(repo) == "Local working tree"

        with patch(
            "tools._ha_deploy.sources.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess(["git"], 0, "main\n", ""),
                subprocess.CompletedProcess(["git"], 0, "abc1234\n", ""),
                subprocess.CompletedProcess(["git"], 1, " M ignored\n", "status failed"),
            ],
        ):
            assert sources._describe_local_git_source(repo) == "Local (main @ abc1234)"

    def test_build_verified_payload_manifest_type_guards_and_symlink_checks(
        self, tmp_path: Path
    ) -> None:
        spec = _make_spec(tmp_path)
        valid_dir = _make_integration_tree(tmp_path / "valid", version="0.14.0")

        # Symlink integration_dir is refused immediately.
        sym_dir = tmp_path / "sym_integ"
        sym_dir.symlink_to(valid_dir)
        with pytest.raises(models.DeployConfigError, match="Symbolic link not allowed"):
            sources._build_verified_payload(
                spec, sym_dir, source_kind="local", source_label="Local"
            )

        # Non-string domain (None, int) is rejected cleanly without stringifying None as "None".
        for bad_domain in (None, 123, True, ["kraut_control"]):
            bad_dom_dir = _make_integration_tree(tmp_path / f"dom_{type(bad_domain).__name__}")
            (bad_dom_dir / "manifest.json").write_text(
                json.dumps({"domain": bad_domain, "version": "0.14.0"}), encoding="utf-8"
            )
            with pytest.raises(models.DeployConfigError, match="Manifest domain mismatch"):
                sources._build_verified_payload(
                    spec, bad_dom_dir, source_kind="local", source_label="Local"
                )

        # Non-string version (None -> must NOT become "None"!, int, bool, list) is rejected.
        for bad_version in (None, 1.4, True, ["0.14.0"], "   "):
            bad_ver_dir = _make_integration_tree(tmp_path / f"ver_{type(bad_version).__name__}")
            (bad_ver_dir / "manifest.json").write_text(
                json.dumps({"domain": "kraut_control", "version": bad_version}), encoding="utf-8"
            )
            with pytest.raises(models.DeployConfigError, match="missing a 'version'"):
                sources._build_verified_payload(
                    spec, bad_ver_dir, source_kind="local", source_label="Local"
                )

        # Control characters in version string are rejected.
        ctrl_ver_dir = _make_integration_tree(tmp_path / "ver_ctrl")
        (ctrl_ver_dir / "manifest.json").write_text(
            json.dumps({"domain": "kraut_control", "version": "0.14.0\x1b[31m"}), encoding="utf-8"
        )
        with pytest.raises(models.DeployConfigError, match="control characters"):
            sources._build_verified_payload(
                spec, ctrl_ver_dir, source_kind="local", source_label="Local"
            )

        # TOCTOU guard: manifest.json missing from hashed file map raises DeployConfigError.
        with (
            patch(
                "tools._ha_deploy.sources.collect_directory_hashes",
                return_value={"__init__.py": "abc"},
            ),
            pytest.raises(
                models.DeployConfigError, match="Deploy payload is missing manifest.json"
            ),
        ):
            sources._build_verified_payload(
                spec, valid_dir, source_kind="local", source_label="Local"
            )

        # blueprints_root passed with spec.blueprints_relpath=None succeeds with empty blueprints.
        no_bp_spec = _make_spec(tmp_path, blueprints_relpath=None)
        payload = sources._build_verified_payload(
            no_bp_spec,
            valid_dir,
            source_kind="local",
            source_label="Local",
            blueprints_root=tmp_path,
        )
        assert payload.blueprints_dir is None
        assert payload.blueprint_files == {}
