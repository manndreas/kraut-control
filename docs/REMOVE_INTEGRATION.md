# Removing KrautControl

KrautControl follows Home Assistant's standard removal lifecycle: removing a
growbox entry automatically deletes its persisted runtime storage
(`<config>/.storage/kraut_control.<entry_id>`), clears its Repair issues,
releases shared Lung-Room claims, and removes the built-in **KrautControl**
sidebar dashboard once no active growbox entries remain.

## Remove a Single Module (Subentry)

To remove only an optional **Lung Room**, **Irrigation zone**, **Custom phase
recipe**, **Curing container**, or cross-device **Device wiring**
(`device_binding`) subentry while keeping the growbox running:

1. Go to **Settings → Devices & services → KrautControl**.
2. Expand the growbox entry to view its attached subentries.
3. Open the three-dots menu next to the module you want to remove and select
   **Delete**.

Home Assistant reloads the growbox and cleans up each module type without
affecting other modules or growboxes:

- **Lung Room, Irrigation zone, and Curing container:** Removes the module's
  child device and entities from the registry. For a shared **Lung Room**, only
  this growbox's subentry and arbitration claim are removed; sibling growboxes
  sharing that room keep running unaffected, while removing the last growbox in
  a room applies its configured standby release policy (if any) and stops the
  room tracker. For an **Irrigation zone**, pending pulse timers are cancelled
  without toggling the valve or pump — verify that no watering pulse is left
  running.
- **Custom phase recipe:** Removes the custom recipe option from the growbox's
  **Growth phase** selector (no extra device or entities exist; if that recipe
  was active, the growbox falls back cleanly to its underlying base phase).
- **Device wiring (`device_binding`):** Unlinks the cross-device helper entities
  (`mode_select`, `power_switch`, `power_sensor`) and optional custom display
  name (`binding_name`) without affecting the physical actuator (no child device
  or subentry entities are created; if the last configured power sensor was
  removed, orphaned growbox energy/cost entities are pruned automatically on
  reload).

## Remove a Growbox Config Entry

Remove all KrautControl growbox entries **before** uninstalling the integration
files so Home Assistant can run KrautControl's cleanup hook:

1. Go to **Settings → Devices & services → KrautControl**.
2. Open the three-dots menu next to the growbox entry and select **Delete**.
3. Confirm removal.

Home Assistant unloads all KrautControl platforms for the growbox, cancels
pending timers, background tasks, and listeners, releases any shared Lung-Room
arbitration claims (applying the room's standby release policy once its last
growbox is removed), deletes entry-scoped Repair issues, removes its entities
and devices (including subentry child devices) from the registry, and deletes
its persisted runtime storage file
(`<config>/.storage/kraut_control.<entry_id>`). Once the last active growbox is
removed, KrautControl also removes the built-in **KrautControl** sidebar
dashboard (leaving any user-defined dashboard at `/kraut-control` untouched) and
clears any temporary in-memory AI Grow Check photo uploads.

Your physical sensors, lights, fans, valves, and smart plugs remain untouched in
Home Assistant and keep their current states — verify any running lights,
heaters, pumps, or valves if you are not handing them over to another
controller.

## Uninstall the Integration Files

### Via Home Assistant Marketplace

1. Open **Settings → Marketplace** and select **KrautControl**.
2. Open the three-dots menu and select **Remove**.
3. Restart Home Assistant.

### Manual Uninstall

1. Delete the `<config>/custom_components/kraut_control/` directory.
2. Restart Home Assistant.

Restarting Home Assistant clears KrautControl's in-memory frontend bundle
registration, HTTP endpoints, and WebSocket commands. If you deleted the
integration files *before* removing the growbox entries, remove any leftover
`<config>/.storage/kraut_control.<entry_id>` files manually after deleting the
config entries and stopping Home Assistant.

## Optional Manual Cleanup

The following user-owned files, automations, dashboards, and history data are
**intentionally preserved** when you remove the integration and can be deleted
manually if you no longer need them:

- **Exported grow reports, camera snapshots, uploaded journal photos, and
  timelapse GIFs:** Stored exclusively under `<config>/kraut_control_exports/`
  (reports at the root, media and timelapses under `snapshots/`, and temporary
  ZIP staging files under `.tmp/`; nothing is written under `<config>/www/`).
  Delete `<config>/kraut_control_exports/` if you no longer want your archived
  exports or photos. To archive or prune photos while keeping KrautControl
  installed, see
  [Backup, Restore & Storage Management](./DIAGNOSTICS.md#backup-restore--storage-management).
- **Imported Blueprints & Automations:** Delete any imported KrautControl
  blueprints (`critical_safety_alerts.yaml`, `daily_grow_digest.yaml`,
  `ai_grow_check.yaml`) under
  **Settings → Automations & scenes → Blueprints** (on disk, My Home Assistant
  imports live under `<config>/blueprints/automation/manndreas/` and manual
  copies under `<config>/blueprints/automation/kraut_control/`), and delete or
  update any automations that reference KrautControl entities, `kraut_control.*`
  triggers, conditions, or actions, or `kraut_control_activity` /
  `kraut_control_command` events.
- **Custom Lovelace dashboards & manual resources:** If you placed any
  `custom:kraut-control-*` cards, `custom:kraut-control` dashboard/view/section
  strategies, or exported YAML dashboard configs on your own dashboards outside
  the built-in sidebar panel, remove them so Home Assistant does not display
  missing custom-element or entity errors. If you manually added
  `/kraut_control_static/kraut-control-strategy.js` under **Settings →
  Dashboards → Resources** or YAML `lovelace.resources` (normally unnecessary
  because KrautControl registers its frontend bundle automatically in memory),
  remove that resource entry as well.
- **Recorder history & Long-Term Statistics:** Home Assistant retains historical
  states, events, and Long-Term Statistics for removed entities according to
  your Recorder retention policy. To remove orphaned statistics immediately,
  clear them under **Developer Tools → Statistics**.
