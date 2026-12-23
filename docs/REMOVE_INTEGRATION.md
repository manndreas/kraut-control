# Removing KrautControl

KrautControl uses Home Assistant's standard removal lifecycle and automatically
deletes its local runtime storage (`kraut_control.<entry_id>`) when a growbox
entry is removed.

## Remove a Single Module (Subentry)

To remove only an optional **Lung Room**, **Irrigation Zone**, **Custom Phase
Recipe**, **Curing Jar**, or cross-device **Device Wiring** (`device_binding`)
subentry while keeping the growbox running:

1. Go to **Settings → Devices & services → KrautControl**.
2. Expand the growbox entry to view its attached subentries.
3. Open the three-dots menu next to the module you want to remove and select
   **Delete**.

Home Assistant removes that module's child device and entities cleanly (or, for
an internal **Device Wiring** subentry, unlinks the cross-device helper
entities cleanly since no extra device or entities are created) without
affecting other modules or growboxes.

## Remove a Growbox Config Entry

Remove all KrautControl growbox entries before uninstalling the integration
files:

1. Go to **Settings → Devices & services → KrautControl**.
2. Open the three-dots menu next to the growbox entry and select **Delete**.
3. Confirm removal.

Home Assistant unloads the growbox, releases any shared Lung-Room arbitration
claims, removes its entities and devices from the registry, and deletes its
persisted runtime storage file. Your physical sensors, lights, fans, and plugs
remain untouched in Home Assistant.

## Uninstall the Integration Files

### Via Home Assistant Marketplace

1. Open **Settings → Marketplace** and select **KrautControl**.
2. Open the three-dots menu and select **Remove**.
3. Restart Home Assistant.

### Manual Uninstall

1. Delete the `<config>/custom_components/kraut_control/` directory.
2. If you manually added `/kraut_control_static/kraut-control-strategy.js` under
   **Settings → Dashboards → Resources**, remove that resource entry.
3. Restart Home Assistant.

## Optional Manual Cleanup

The following user-owned files and automations are **intentionally preserved**
when you remove the integration and can be deleted manually if you no longer
need them:

- **Exported grow reports, camera snapshots, and timelapse GIFs:** Stored under
  `<config>/kraut_control_exports/`.
- **Imported Blueprints & Automations:** Remove
  `<config>/blueprints/automation/kraut_control/` (if you imported the Critical
  Safety & Outage Alerts or optional AI Grow Check blueprints) and delete or
  update any automations that reference `kraut_control.*` triggers, conditions,
  or actions.
