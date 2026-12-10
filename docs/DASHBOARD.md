# Built-In Multi-Tent Lovelace Dashboard

KrautControl includes a built-in Home Assistant `sections` dashboard strategy
(`custom:kraut-control`) requiring **zero** third-party HACS frontend cards.

## Architecture

All dashboard generation runs in Python via WebSocket
(`kraut_control/dashboard_config`), wrapped by a tiny static ES module served at
`/kraut_control_static/kraut-control-strategy.js`:

- **Multi-Tent Overview Tab:** Automatically appears as the first tab whenever
  `2` or more growboxes are configured, giving a side-by-side status, Leaf-VPD,
  phase, and canopy overview of your entire perpetual-harvest setup.
- **Per-Growbox Capability Tabs:** One tab per growbox using native Home
  Assistant `heading` (with inline badges), interactive `tile` (dropdowns and
  sliders), conditional alert `visibility`, `gauge` (with phase-calibrated
  Leaf-VPD color segments), decoupled 24-hour `sensor` line sparklines,
  `thermostat`, and optional `picture-entity` camera cards. Unconfigured
  capabilities (such as Lung Room, Irrigation, Camera, or Curing Jars) are
  omitted automatically.

## Zero-Setup Sidebar Dashboard (Default)

By default, KrautControl automatically registers a live **KrautControl**
(`mdi:sprout`) dashboard directly in your Home Assistant left sidebar as soon as
your first growbox is set up — no YAML copy-pasting required.

- Every time you add a growbox, Lung Room, irrigation zone, camera, or curing
  jar — or switch growth phases, operating modes, or VPD offsets — the
  dashboard updates itself automatically in open browser tabs (without dropping
  the sidebar panel during single-tent reloads).
- Section headings and run-lifecycle confirmation dialogs automatically adapt
  to your Home Assistant language (including English and German), status tiles
  reflect active emergency/override/standby colors truthfully, and **Advisor**
  mode displays live control recommendations directly on the status card.
- Active override/pause countdowns, **Resume autopilot**, **Flowering
  dark-period light leak**, **Device or sensor fault**, **Condensation risk**,
  **Irrigation lockout reset**, and **Curing burp** banners use native Lovelace
  conditional `visibility` so your screen stays clean during normal operation.
- The **Run Telemetry & Energy** section includes confirmation-protected
  **Finish run (Drying)**, **Finish drying (Curing)**, and **Start new run**
  buttons with phase-aware visibility so you can complete a harvest or start
  the next cycle directly from the dashboard without accidental resets.
- If you prefer to hide the automatic sidebar entry, toggle **Show KrautControl
  dashboard in Home Assistant sidebar** off under **Configure → Control, Leaf
  VPD & Quiet Hours** (with multiple growboxes, disable it on all growboxes to
  hide the shared sidebar entry).

## Option A — Custom Strategy Dashboard

KrautControl also registers `/kraut_control_static/kraut-control-strategy.js`
with the Home Assistant frontend at startup, so you can embed the live strategy
in any custom dashboard:

1. Create a new dashboard in **Settings → Dashboards → Add Dashboard**, open its
   **Raw configuration editor** (three-dots menu), and paste:

   ```yaml
   strategy:
     type: custom:kraut-control
     title: KrautControl
   ```

2. *(Fallback for custom YAML-mode Lovelace setups only)*: If your Home
   Assistant frontend manages Lovelace resources manually, add
   `/kraut_control_static/kraut-control-strategy.js` as a *JavaScript Module*
   under **Settings → Dashboards → Resources**.

Every time you add a growbox, irrigation zone, lung room, or curing jar, the
dashboard updates itself automatically.

## Option B — Export Editable YAML / JSON (Zero JS Resource Needed)

If you prefer a standard user-editable dashboard without registering a frontend
resource:

1. Open **Developer Tools → Actions**.
2. Select **KrautControl: Export Lovelace dashboard config**
   (`kraut_control.export_dashboard_config`).
3. Choose `format: yaml` and click **Perform action**.
4. Copy the returned `yaml` block into the **Raw configuration editor** of any
   Home Assistant dashboard and customize cards freely.
