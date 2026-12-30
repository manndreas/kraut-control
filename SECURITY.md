# Security Policy

## Supported Versions

Security fixes are provided for the
**[latest release](https://github.com/manndreas/kraut-control/releases/latest)**
only, running on a Home Assistant version meeting [`hacs.json`](./hacs.json)
(`Home Assistant >= 2026.12.3`). Please update to the newest version before
reporting an issue.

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
location, personal labels, and credential patterns — see
[Diagnostics & Troubleshooting](./docs/DIAGNOSTICS.md#downloading-redacted-diagnostics--system-health)).

You will receive an acknowledgement as soon as possible. Once a fix is
available, the advisory is published together with the release.

## Scope & Security Boundaries

KrautControl runs locally inside Home Assistant (`iot_class: calculated`, zero
third-party Python requirements, no cloud dependency in the control loop) and
coordinates physical devices. Reports affecting any of the following boundaries
are treated as security issues:

### Physical Safety Interlocks (`P0`–`P4`)

- Bypasses of `P0` smoke/heat emergency fire shutdown (restart-persisted
  all-load electrical and air-moving cutoff across growboxes and coupled Lung
  Rooms, and its administrator-only recovery/acknowledgement flow), water-leak
  cutoffs, irrigation pulse/daily/`ΔVWC` watchdogs, critical thermal light
  shutoff, mold ceilings, or the flowering dark-period light-leak guard (grow
  light, inspection light, and camera snapshots).

### Admin vs. Non-Admin Authorization Matrix

KrautControl registers its sidebar dashboard with `require_admin=False` so
authenticated non-admin household members can monitor tents and perform
day-to-day grow tending, while administrative configuration, safety lockout
overrides, and lifecycle mutations require Home Assistant administrator
privileges (`user.is_admin is True`).

- **Interactive users vs. automations (`Context.user_id` propagation):**
  Home Assistant automations, timers, and system callbacks execute with
  `context.user_id is None` and remain permitted across all entities and
  service actions. When an interactive user triggers a script or service call,
  Home Assistant propagates `Context.user_id` to downstream calls; KrautControl
  looks up the live user via `hass.auth.async_get_user(context.user_id)` and
  raises `Unauthorized` whenever `user is None` or `user.is_admin is not True`
  on admin-only actions.
- **Intentionally non-admin allowed (daily grow operation):**
  - `KrautControlClimateEntity.async_set_temperature()` (direct live climate
    setpoint adjustment during daily operation)
  - `KrautControlGrowthPhaseSelect` (`select.*_growth_phase`, switching active
    lifecycle phases or custom recipes during daily cultivation)
  - Primary operational controls: `KrautControlOperatingModeSelect`,
    `maintenance_pause`, `resume_autopilot`, `inspection_light` (enforcing the
    dark-period guard), and `water_now` (enforcing all `P0`–`P1` safety gates)
  - Seven daily-tending and read-only domain services (`services/__init__.py`):
    `kraut_control.add_journal_entry`, `kraut_control.update_journal_entry`,
    `kraut_control.delete_journal_entry`, `kraut_control.capture_snapshot`
    (enforcing the flowering dark-period guard),
    `kraut_control.analyze_growbox`, `kraut_control.export_run_data`, and
    `kraut_control.get_daily_digest`
- **Admin-only entities (`Unauthorized` for non-admin interactive users):**
  - All `EntityCategory.CONFIG` tuning entities inheriting from
    `KrautControlOptionEntity` (`number.py`, `select.py`, `switch.py` — both
    growbox and Lung-Room settings)
  - Both admin-gated safety-recovery buttons (`button.py`, inheriting from
    `_KrautAdminButtonBase`): `button.*_reset_irrigation_lockout` and
    `button.*_acknowledge_fire_shutdown`, which block both the lockout/latch
    clear and `ButtonEntity` press-timestamp mutation before admin verification
    succeeds
- **Admin-only domain services (`Unauthorized` for non-admin interactive users):**
  - Eleven administrative domain services centrally enforced in
    `_register_service` (`services/__init__.py`):
    `kraut_control.export_dashboard_config`, `kraut_control.start_new_run`,
    `kraut_control.finish_run`, `kraut_control.set_phase_day`,
    `kraut_control.set_phase_plan`, `kraut_control.update_run_metadata`,
    `kraut_control.reset_carbon_filter_wear`,
    `kraut_control.reset_setup_recommendations`,
    `kraut_control.shift_lights_on_time`,
    `kraut_control.set_actuator_exclusion`, and
    `kraut_control.acknowledge_fire_shutdown`
- **Admin-only WebSocket commands & live revocation:**
  - Nine admin-only WebSocket commands (`ws_api.py` / `ws_actions.py`) —
    `kraut_control/settings_catalog`,
    `kraut_control/subscribe_settings_catalog`, `kraut_control/update_setting`,
    `kraut_control/set_sensor_calibration`, `kraut_control/export_settings`,
    `kraut_control/import_settings`,
    `kraut_control/reset_setup_recommendations`,
    `kraut_control/acknowledge_fire_shutdown`, and `kraut_control/issue_report`
    — enforce `@websocket_api.require_admin` and fail-closed
    `connection.user.is_admin is True` checks.
  - Standalone `kraut_control/dashboard_config` requests for `view='settings'`
    or `section='settings'` require admin, and default dashboard/Field Guide
    builders fail closed (`include_settings=False`) so non-admin callers never
    receive Settings Hub views or paths.
  - Active push subscriptions are capped at `64` per WebSocket connection
    (`too_many_subscriptions`), validate bounded clean strings and explicit
    `view`/`section`/`scope` allowlists, and re-evaluate `is_admin` live on
    every push (immediately stripping admin paths/controls or tearing down
    admin-only streams if privileges are revoked mid-session).
  - Cross-user isolation is enforced on ephemeral in-memory AI photo uploads
    (`kraut_control/ai_upload_photo`). Static files under
    `/kraut_control_static/` serve compiled UI bundles and Field Guide locales
    only, never user data.

### Frontend DOM-Sink Sanitization Boundary

- Custom Lovelace cards and interactive charts (including Field Guide
  calculators and phase/VWC charts) render via Lit `html` and `svg` tagged
  templates with automatic escaping.
- Raw DOM sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`,
  `document.write`, `dangerouslySetInnerHTML`, `eval`, `new Function`) are
  forbidden across `frontend/src/`.
- A static allowlist test restricts `unsafeHTML` and `unsafeSVG` strictly to
  the 12 audited call sites in `ai_check.ts` (1), `render_items.ts` (1), and
  `diagnostics.ts` (6 sanitized Markdown + 4 static diagram SVG helpers), all
  passing through KrautControl's allowlisted Markdown sanitizer or static SVG
  catalog.

### Diagnostics & Redacted Issue Reporting

- Config-entry diagnostics downloads (`diagnostics.py`) redact location,
  cultivar/breeder/notes, journal text/media paths, user-chosen entry,
  subentry, room, zone, recipe, container, and camera labels, and apply
  value-level scrubbing for credentialed/RTSP URLs, Bearer/API tokens, JWTs,
  emails, and host filesystem paths.
- The admin-only **Report issue** action (`kraut_control/issue_report` /
  `issue_report.py`) builds a length-bounded (`<= 4096` chars) GitHub issue URL
  using anonymized `Growbox 1..N` / `Room 1..M` labels, enum states, counts,
  and repair translation keys only, never leaking titles, entity IDs, camera
  names, journal notes, or host paths.

### Authenticated HTTP Views & Storage Path Containment

- `/api/kraut_control/snapshots/<entry_id>/<file_path>` and
  `/api/kraut_control/export_zip/<entry_id>/<run_selection>` require Home
  Assistant authentication (`requires_auth = True`), enforce per-entry media
  allowlists, reject path traversal/symlinks (`O_NOFOLLOW`) and zip-slip, and
  confine all disk access strictly under `<config>/kraut_control_exports/` (and
  `<config>/kraut_control_exports/snapshots/` for media).

### Optional AI Grow Check (`kraut_control.analyze_growbox`) Data Boundary

- The opt-in AI check is strictly read-only via Home Assistant's
  `ai_task.generate_data` (never `conversation.process` or actuator control),
  projects export data through an explicit allowlist (`build_ai_export_view`),
  delimits and sanitizes untrusted prompt text, excludes saved `ai_check`
  entries from future prompts, enforces the dark-period guard on configured and
  caller-supplied camera/image URIs, and deletes ephemeral in-memory uploads
  immediately after each call. Configuring a cloud-backed `ai_task.*` entity
  sends selected context sections and attached photos to that provider; use a
  local provider (such as Ollama) to keep AI checks fully offline.

### Developer Deploy Tooling (`tools/deploy_ha.py`)

- The repository-only CLI (not packaged in releases) reads SSH and optional
  Home Assistant REST API credentials from a local gitignored `.env` file (see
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
- **Shared Home Assistant admin accounts:** Limiting actions between multiple
  Home Assistant administrators or preventing users with direct physical/local
  access to actuators or HA configuration files from bypassing automation.

## Automated Security Checks

Pull requests, pushes to `main`, and a weekly schedule run
[CodeQL](./.github/workflows/codeql.yml) (`security-extended`) across Python,
frontend TypeScript (`frontend/src/`), and GitHub Actions workflows, alongside
SHA-pinned workflow actions managed via
[Dependabot](./.github/dependabot.yml) and an automated security surface test
suite (`tests/components/kraut_control/test_security_surface.py`).
