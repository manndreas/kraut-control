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
  Assistant `heading`, `tile`, `gauge` (with phase-calibrated Leaf-VPD color
  segments), and 24-hour `history-graph` cards. Unconfigured capabilities (such
  as Lung Room, Irrigation, or Curing Jars) are omitted automatically.

## Option A — Live Auto-Updating Strategy Dashboard

1. In Home Assistant, go to **Settings → Dashboards → Resources** (enable
   *Advanced Mode* in your user profile if **Resources** is hidden) and add:
   - **URL:** `/kraut_control_static/kraut-control-strategy.js`
   - **Resource type:** *JavaScript Module*
2. Create a new dashboard in **Settings → Dashboards → Add Dashboard**, open its
   **Raw configuration editor** (three-dots menu), and paste:

```yaml
strategy:
  type: custom:kraut-control
  title: KrautControl
```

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
