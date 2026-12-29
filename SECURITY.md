# Security Policy

## Supported Versions

Security fixes are provided for the
**[latest release](https://github.com/manndreas/kraut-control/releases/latest)**
only, running on a Home Assistant version meeting [`hacs.json`](./hacs.json).
Please update to the newest version before reporting an issue.

## Reporting a Vulnerability

Please **do not** open a public issue for security problems. Instead, report
them privately via
[GitHub Security Advisories](https://github.com/manndreas/kraut-control/security/advisories/new).

Please include:

- A description of the vulnerability and its potential impact
- Steps to reproduce or a proof of concept
- Affected KrautControl and Home Assistant versions

Please omit live credentials (Home Assistant access tokens, SSH keys or
passwords, or camera RTSP URLs) from reports, and review any diagnostics or
export files before attaching them (diagnostics downloads automatically redact
location and personal fields — see
[Diagnostics & Troubleshooting](./docs/DIAGNOSTICS.md#downloading-redacted-diagnostics--system-health)).

You will receive an acknowledgement as soon as possible. Once a fix is
available, the advisory is published together with the release.

## Scope & Security Boundaries

KrautControl runs locally inside Home Assistant (`iot_class: calculated`, zero
third-party Python requirements, no cloud dependency in the control loop) and
coordinates physical devices. Reports affecting any of the following boundaries
are treated as security issues:

- **Physical safety interlocks (`P0`–`P4`):** Bypasses of leak cutoffs,
  irrigation pulse/daily/`ΔVWC` watchdogs, critical thermal light shutoff,
  mold ceilings, or the flowering dark-period light-leak guard (grow light,
  inspection light, and camera snapshots).
- **Authentication & administrator gating:** Bypasses of Home Assistant
  authentication or `@websocket_api.require_admin` enforcement on Settings Hub
  commands (`kraut_control/settings_catalog`,
  `kraut_control/subscribe_settings_catalog`, `kraut_control/update_setting`,
  `kraut_control/export_settings`, `kraut_control/import_settings`), or
  cross-user access to per-user ephemeral AI photo uploads
  (`kraut_control/ai_upload_photo`). Static files under
  `/kraut_control_static/` serve compiled UI bundles and Field Guide locales
  only, never user data.
- **Authenticated HTTP views & storage path containment:** Path traversal,
  symlink escape, zip-slip, or unauthorized cross-entry access on
  `/api/kraut_control/snapshots/<entry_id>/<file_path>` or
  `/api/kraut_control/export_zip/<entry_id>/<run_selection>` (both require Home
  Assistant authentication and per-entry allowlists), or any disk read/write
  escaping `<config>/kraut_control_exports/` (and
  `<config>/kraut_control_exports/snapshots/` for media).
- **Optional AI Grow Check (`kraut_control.analyze_growbox`) data boundary:**
  The opt-in AI check is strictly read-only via Home Assistant's
  `ai_task.generate_data` (never `conversation.process` or actuator control),
  projects export data through an explicit allowlist (`build_ai_export_view`),
  delimits and sanitizes untrusted prompt text, excludes saved `ai_check`
  entries from future prompts, enforces the dark-period guard on configured and
  caller-supplied camera/image URIs, and deletes ephemeral in-memory uploads
  immediately after each call. Configuring a cloud-backed `ai_task.*` entity
  sends selected context sections and attached photos to that provider; use a
  local provider (such as Ollama) to keep AI checks fully offline.
- **Developer deploy tooling (`tools/deploy_ha.py`):** The repository-only CLI
  (not packaged in releases) reads SSH and optional Home Assistant REST API
  credentials from a local gitignored `.env` file (see
  [`.env.example`](./.env.example); use `chmod 600 .env`, as symlinks and
  world-writable files are rejected), enforces SSH host-key verification
  (`yes` or `accept-new`), blocks HTTP redirects on authenticated API calls,
  enforces TLS `>= 1.2` with certificate verification by default, and redacts
  secrets from error output. Archive traversal, argument injection, or
  credential leakage in repository tooling is in scope.

## Out of Scope

- **Upstream components:** Vulnerabilities in Home Assistant Core, third-party
  integrations, device firmware, or external AI providers should be reported to
  their respective upstream projects.
- **Hardware electrical and flood protection:** Software interlocks do not
  replace RCD/GFCI-protected circuits or local hardware cutoffs for heaters and
  pumps (see [Safety and Scope](./README.md#safety-and-scope)).

## Automated Security Checks

Pull requests, pushes to `main`, and a weekly schedule run
[CodeQL](./.github/workflows/codeql.yml) (`security-extended`) across Python,
frontend TypeScript (`frontend/src/`), and GitHub Actions workflows, alongside
SHA-pinned workflow actions managed via
[Dependabot](./.github/dependabot.yml).
