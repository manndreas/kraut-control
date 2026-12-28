# Removing KrautControl

KrautControl follows Home Assistant's standard removal lifecycle: removing a
growbox entry automatically deletes its persisted runtime storage
(`<config>/.storage/kraut_control.<entry_id>`), clears its Repair issues,
releases shared Lung-Room claims, and removes the built-in **KrautControl**
sidebar dashboard once no growbox entries remain.

## Remove a Single Module (Subentry)

To remove only an optional **Lung Room**, **Irrigation zone**, **Custom phase
recipe**, **Curing container**, or cross-device **Device wiring**
(`device_binding`) subentry while keeping the growbox running:

1. Go to **Settings → Devices & services → KrautControl**.
2. Expand the growbox entry to view its attached subentries.
3. Open the three-dots menu next to the module you want to remove and select
   **Delete**.

Home Assistant cleans up each module type without affecting other modules or
growboxes:

- **Lung Room, Irrigation zone, and Curing container:** Removes the module's
  child device and entities from the registry. For a shared **Lung Room**, only
  this growbox's subentry and arbitration claim are removed; sibling growboxes
  sharing that room keep running unaffected.
- **Custom phase recipe:** Removes the custom recipe option from the growbox's
  **Growth phase** selector (no extra device or entities exist; if that recipe
  was active, the growbox falls back cleanly to its underlying base phase).
- **Device wiring (`device_binding`):** Unlinks the cross-device helper entities
  (`mode_select`, `power_switch`, `power_sensor`, and custom display name)
  cleanly since no extra device or entities are created.

## Remove a Growbox Config Entry

Remove all KrautControl growbox entries before uninstalling the integration
files:

1. Go to **Settings → Devices & services → KrautControl**.
2. Open the three-dots menu next to the growbox entry and select **Delete**.
3. Confirm removal.

Home Assistant unloads the growbox, cancels pending timers and listeners,
releases any shared Lung-Room arbitration claims, deletes entry-scoped Repair
issues, removes its entities and devices from the registry, and deletes its
persisted runtime storage file (`<config>/.storage/kraut_control.<entry_id>`).
Once the last active growbox is removed, KrautControl also removes the built-in
**KrautControl** sidebar dashboard and clears any temporary in-memory AI Grow
Check photo uploads. Your physical sensors, lights, fans, valves, and smart
plugs remain untouched in Home Assistant.

## Uninstall the Integration Files

### Via Home Assistant Marketplace

1. Open **Settings → Marketplace** and select **KrautControl**.
2. Open the three-dots menu and select **Remove**.
3. Restart Home Assistant.

### Manual Uninstall

1. Delete the `<config>/custom_components/kraut_control/` directory.
2. If you manually added `/kraut_control_static/kraut-control-strategy.js` under
   **Settings → Dashboards → Resources** (normally unnecessary because
   KrautControl registers its frontend bundle automatically), remove that
   resource entry.
3. Restart Home Assistant.

## Optional Manual Cleanup

The following user-owned files, automations, and history data are **intentionally
preserved** when you remove the integration and can be deleted manually if you
no longer need them:

- **Exported grow reports, camera snapshots, uploaded journal photos, and
  timelapse GIFs:** Stored under `<config>/kraut_control_exports/` (including
  `snapshots/` and any temporary ZIP staging files). Delete that directory if
  you no longer want your archived exports or photos.
- **Imported Blueprints & Automations:** Remove
  `<config>/blueprints/automation/kraut_control/` (if you imported
  `critical_safety_alerts.yaml` or `ai_grow_check.yaml`) and delete or update
  any automations that reference `kraut_control.*` triggers, conditions, or
  actions.
- **Custom Lovelace dashboards:** If you manually exported or placed any
  `custom:kraut-control-*` cards or `custom:kraut-control` strategy views on
  your own dashboards outside the built-in sidebar panel, remove those cards or
  views so Home Assistant does not display missing custom-element errors.
- **Recorder history & Long-Term Statistics:** Home Assistant retains historical
  states and Long-Term Statistics for removed entities according to your
  Recorder retention policy. To remove orphaned statistics immediately, clear
  them under **Developer Tools → Statistics**.
