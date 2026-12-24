# Setup and Configuration Guide

**KrautControl** (`kraut_control`) works with any sensor and actuator entities
already available in Home Assistant — Zigbee/Thread climate sensors, BLE
hygrometers, ESPHome/Shelly relays and `0–10 V` dimmers, AC Infinity UIS ports,
Meltem room ventilation, smart plugs with power monitoring, and irrigation
solenoid valves.

## Prerequisites

- **Home Assistant `2026.12.3` or newer**
- At least one **temperature** sensor (`sensor.*` with `device_class:
  temperature`) and one **relative humidity** sensor (`sensor.*` with
  `device_class: humidity`) inside your growbox or drying tent.
- All actuators (lights, fans, humidifiers, dehumidifiers, heaters, ACs,
  valves) are **optional** — you can start with monitoring or `Advisor` mode and
  add hardware later.

> **New to Home Assistant?** Add your physical devices (for example a Zigbee,
> Thread, ESPHome, or BLE temperature/humidity sensor and any smart plugs) to
> Home Assistant first so they show up under **Settings → Devices & services**.
> If a temperature or humidity sensor does not appear in KrautControl's setup
> dropdown, check under **Developer Tools → States** that it has
> `device_class: temperature` or `device_class: humidity` set.

## Installation

### Via Home Assistant Marketplace (Recommended)

1. Open **Settings → Marketplace** in Home Assistant.
2. Select **Add from link**, enter
   `https://github.com/manndreas/kraut-control`, and connect GitHub when
   prompted for the custom repository.
3. Install **KrautControl**, then **restart Home Assistant**.

### Manual Installation

1. Copy `custom_components/kraut_control/` into `<config>/custom_components/kraut_control/`.
2. Restart Home Assistant.

---

## Quick 60-Second Setup (3 Steps)

Go to **Settings → Devices & services → Add integration → KrautControl**.

### Step 1 — Tent & Genetics Basics

| Field | Description |
| --- | --- |
| **Growbox name** | Display name for this tent, cabinet, or drying space (e.g. `Flower Tent`). |
| **Tent temperature sensor(s)** | Select one probe, or multiple probes (canopy + upper/lower zones) for automatic sensor fusion. Without explicit assignments under **Configure → Sensor Placement**, the first probe defaults to **Canopy** (`3×` weight under Canopy priority) and additional probes default to **Lower**. |
| **Tent humidity sensor(s)** | Select one or more relative humidity sensors inside the tent. Assign physical device roles anytime under **Configure → Sensor Placement**; otherwise the first probe defaults to **Canopy** and additional probes default to **Lower**. |
| **Plant genetics** | **Photoperiod** (`12/12` flowering + dark-period light-leak guard) or **Autoflower** (retains veg light schedule across flowering phases). |
| **Current growth phase** | Initial lifecycle profile (*Seedling* through *Drying* & *Curing*). |
| **Current day in phase** | Defaults to `1`. Increase this when onboarding a tent that is already mid-grow (e.g. Flower Day `21`). |

### Step 2 — Core Tent Actuators & Photoperiod Anchor

All hardware fields are optional:

- **Grow light or dimmer:** `light.*`, `switch.*`, `number.*` (`0–10 V` / PWM),
  or stepped `select.*` dimmers (automatically detects standard `off`/`0%`/
  `inactive` options and ascending numeric/percentage levels, and refuses to
  guess an unrecognized off option on grow lights to prevent flowering dark-
  period light leaks). If your `0–10 V` / PWM driver draws standby power or
  glows faintly at `0 V`, expand **Advanced: Grow-light controller mode & power
  switch** to pair an upstream smart plug (`switch.*`) for clean `0 W`
  dark-period cutoffs or an external controller mode select. See
  [Hardware Recipes](./HARDWARE_RECIPES.md).
- **Daily lights-on time:** Wall-clock start of the plant day. Always confirm
  this when onboarding a live flowering tent so KrautControl never switches
  lights on during an active dark period.
- **Exhaust fan:** `fan.*`, `switch.*`, `select.*`, or continuous `number.*`
  speed entities. External **Controller mode select**, **Power switch**, and
  **Exhaust power sensor** fields sit tucked inside the collapsible **Advanced:
  Exhaust controller mode, power switch & wattage** section so simple setups
  stay uncluttered (if the exhaust fan and grow light share the same tent-wide
  power sensor, KrautControl automatically deduplicates it so run energy is
  never double-counted).
- **Activated carbon filter installed:** Enabled by default; caps
  seedling humidity at `68% RH` to prevent waterlogging activated carbon.
- **Canopy circulation fan(s):** One or more clip/canopy `fan.*`, `switch.*`,
  `number.*`, or `select.*` entities.

### Step 3 — Climate Helpers & Initial Operating Mode

- Optionally link a tent **humidifier**, **dehumidifier**, **heater / heat
  mat**, or **cooler / AC**.
- Choose the **Initial operating mode**:
  - **Autopilot (Active control):** Immediately regulates connected hardware from
    phase targets.
  - **Manual (Direct targets):** Regulates your own live Temperature, Leaf VPD,
    and/or Relative Humidity targets while keeping photoperiods, irrigation,
    and `P0`–`P1` safety guards active.
  - **Advisor / Shadow Mode:** Computes VPD, DLI, and control curves and shows
    recommendations without switching any devices — ideal for verifying
    behavior mid-grow before handing over live control.
  - **Standby:** Passive monitoring and alerts only.

### First 3 Steps After Setup

1. **Open the `KrautControl` sidebar dashboard:** Verify that canopy
   temperature, humidity, Leaf VPD, and your active phase look right.
2. **Skim the built-in Field Guide:** Check the live **Field Guide · Phase Tip**
   card in your tent's **Grow Journal** subview (including when to switch to the
   next phase) or open the **Field Guide** tab for Chapter `00` and live
   calculators.
3. **Add extras only when you need them:** Lung Room, Irrigation Zones, Custom
   Phase Recipes, and Curing Jars are all optional — let the basics run
   smoothly for a couple of days first.

---

## Multi-Tent Setups & Modular Subentries

Every physical growbox is an independent `ConfigEntry` — click **Add Growbox**
again on the KrautControl integration page to add `2..N` tents (propagation,
mother, veg, flower, drying).

Under each growbox entry, you can attach optional modular building blocks at any
time:

1. **Add Lung Room (`0..1` per growbox):**
   Starts with three core fields (room name, room temperature sensors, room
   humidity sensors) plus four collapsible sections:
   - **Room ventilation (HRV) & window contacts:** Room ventilation (`fan.*`,
     `number.*`, or Meltem quick-mode `select.*`), optional secondary **room
     extract fan** (`fan.*` for dual-fan HRV units), **heat/moisture recovery
     type** (`none` / `heat_recovery` HRV / `enthalpy` ERV) for accurate winter
     drying and summer-bypass physics, optional **odor negative pressure**
     (`+5–20%` extract surplus active only in Early Flower, Late Flower, and
     Drying — requires a separate extract fan; **never enable with open
     fireplaces or room-air-dependent combustion heaters**), and window/door
     contacts with configurable open-delay debounce (default `30 s`).
   - **Room climate appliances & shading:** Room dehumidifier, room humidifier,
     room AC/heating, and window shading covers.
   - **Comfort, mold & ventilation limits:** Configurable **lung-room mold
     ceiling** (`45–75% RH`, default `62%`), **room comfort temperature
     guardrails** (`16.0–26.0 °C` default — ideal for bedrooms where you want
     e.g. `20–22 °C`), **HRV / room ventilation speed bounds** (`0–75%` default
     for `P3` boosts while `P1` mold alerts can override up to `100%`), and
     Standby release policy (when *Apply baseline ventilation state* is chosen,
     a context-aware follow-up step lets you pick a real device preset or a
     `0–100%` standby fan speed).
   - **Lung-Room quiet hours:** Optional overnight schedule capping `P3` room
     ventilation, pausing noisy room appliances, and holding shading covers
     still while `P1` mold safety overrides.
   - **1-Click Room Sharing:** If another growbox already configured a Lung
     Room, KrautControl offers to share it in one click, arbitrates shared room
     hardware across all tents in that room, and automatically syncs sibling
     growboxes whenever the shared Lung Room is reconfigured.
2. **Add Irrigation Zone (`0..N` per growbox):**
   Starts with five core fields (zone name, shared tent pump or per-pot
   solenoid valve `switch.*`/`valve.*`, substrate preset, watering mode, and
   optional soil moisture probe) plus collapsible sections for **Schedule &
   flood watchdogs** (interval, pulse duration, max-pulse watchdog, daily
   runtime cap) and **Reservoir, pump & nutrient sensors** (float sensor,
   **pump power sensor** for `< 3 W` dry-run lockout, and read-only
   EC/pH/water-temperature probes). See [Irrigation Guide](./IRRIGATION.md).
3. **Add Custom Phase Recipe (`0..N` per growbox):**
   Organizes custom phase profiles into core metadata (name, base phase,
   photoperiod, and nominal **target grow-light intensity (`%`)**) plus
   grouped **Temperatures (day & night)** and **Humidity & Leaf VPD** sections.
4. **Add Curing Jar / Bag (`0..N` per growbox):**
   Monitors wireless/BLE hygrometers (plus an optional jar temperature probe)
   inside curing jars or Grove Bags with a configurable burp threshold (default
   `64% RH`). See [Drying & Curing Guide](./DRYING_AND_CURING.md).
5. **Add Device Wiring (`0..N` per growbox, `device_binding`):**
   Entities on the same Home Assistant device (such as an AC Infinity speed
   port, mode select, and power switch) group automatically. Use **Device
   Wiring** only when a single physical actuator spans *different* Home
   Assistant devices (for example an ESPHome fan plugged into a separate smart
   plug or power meter). It is internal-only and creates no extra Home
   Assistant device or entities.

## Reconfiguring & Tuning Options

> **Looking for a specific setting?** See the topic-grouped
> [Where is each setting?](./CONTROLS.md#where-is-each-setting) lookup table in
> [Controls & Entities](./CONTROLS.md) (also available as a searchable quick
> reference inside the Field Guide's **My Setup** tab).

- Use **Reconfigure** on a growbox (or on any subentry) to change bound hardware
  entities, `lights_on_time`, or core setup fields.
- Adjust day-to-day limits and offsets (**Minimum/Maximum exhaust & circulation
  speed**, **Canopy breeze variation**, **Day/Night temperature & Leaf VPD
  offsets**, **Maximum grow-light intensity**, **Quiet-hours schedule** switch)
  live in the **Settings** tab or on the Growbox device without reloading.
- Select **Configure** (gear icon) on a growbox for:
  - **Control, Quiet Hours, Expert Offsets & Dashboard:** Core tuning
    (multi-sensor fusion strategy, autoflower hours, propagation dome toggle,
    manual override hold minutes, electricity price per `kWh`) plus collapsible
    sections for **Bedroom quiet hours** (with separate exhaust and circulation
    caps), **Expert offsets** (day/night leaf temperature offsets, minimum LED
    dim percentage, opt-in P3 heat-limited light dimming cap), and **Dashboard,
    Field Guide & auto-export** (sidebar dashboard registration, contextual
    Field Guide tips, automatic grow-report export and format).
  - **Sensor Placement (Canopy / Upper / Lower / Monitor):** Dynamically groups configured
    tent temperature and humidity sensors by physical Home Assistant device so
    each probe can be assigned to **Canopy**, **Upper**, **Lower**,
    **Controller probe**, or **Monitor only** (UI/chart only, excluded from
    control, alerts, and safety). Safety channels stay conservative regardless
    of `P3` fusion strategy (`P1` mold/dew-point checks Canopy + Lower;
    `P1`/`P0` thermal protection checks Canopy first with deterministic
    fallback).
  - **Auxiliary Sensors, Power Monitoring & AI Check:** IR leaf temperature probe, tent door/zipper
    contact (and open debounce delay), floor water-leak sensor, canopy PPFD/Lux sensor, calibrated 100%
    canopy PPFD (`nominal_ppfd_umol`, for estimated DLI without a light probe),
    CO2 sensor, outdoor reference (`weather.*` or `sensor.*`) plus an optional
    dedicated **Outdoor humidity sensor** (combining with a temperature-only
    outdoor `sensor.*` for full `g/m³` room-ventilation checks), optional
    read-only **AI Task entity** (`ai_task.*`, unlocking the **AI Grow Check**
    tab and `kraut_control.analyze_growbox`), plus a collapsible **Power
    monitoring & Lux conversion** section for the grow-light / tent power
    sensor (`W`), **humidifier power sensor** (`W`), **dehumidifier power
    sensor** (`W`), and `lx -> PPFD` conversion factor. If a tent-wide power
    strip sensor is shared across multiple slots, KrautControl deduplicates
    `kWh` automatically and suppresses single-appliance wattage fault checks on
    that shared sensor.
  - **Camera & Timelapse:** Link a primary Home Assistant `camera.*` /
    `image.*` entity plus up to 3 labeled extra angles under **Additional
    cameras (up to 3 extra)** (up to `4` labeled cameras per growbox, rendered
    in the dedicated `custom:kraut-control-camera-card` with dark-period
    protection, multi-camera tabs, recent photo strip, 7-day compare, and
    timelapse playback), choose **Dashboard camera view mode** (`auto` periodic
    snapshots vs. `live` native HA WebRTC/`go2rtc`), schedule daily lights-on
    JPEG report snapshots (`0` / `1` / `2` / `4` per day across all configured
    cameras), and toggle automatic per-camera timelapse GIF generation for grow
    reports.

    > **Tip for RTSP / `go2rtc` setups:** To use low-latency live WebRTC
    > playback *and* daily KrautControl snapshots, timelapse GIFs, and AI Grow
    > Check together, link a native Home Assistant **Generic Camera** entity
    > (Still Image URL `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>`,
    > Stream Source URL `rtsp://<go2rtc-host>:8554/<stream_name>`) as **Tent
    > camera** and switch **Dashboard camera view mode** to `live`.
  - **Manage Grow Run (Finish / Start New):** Guided dialogs to finish the
    active run into Drying/Curing (with optional harvest notes, dry yield, and
    immediate report export) or start a new grow run with run/strain name,
    genetics (`Photoperiod` / `Autoflower`), starting phase, phase day, and
    operating mode.

## Screenshots

| Setup Wizard (Step 1) | Integration & Modular Subentries |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/setup-step1-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/setup-step1-light.webp"><img alt="KrautControl Setup Wizard Step 1" src="./images/screenshots/setup-step1-dark.webp"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/integration-overview-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/integration-overview-light.webp"><img alt="KrautControl integration overview and subentries" src="./images/screenshots/integration-overview-dark.webp"></picture> |

| Growbox Device Page | Irrigation Zone Device Page |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/device-growbox-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/device-growbox-light.webp"><img alt="KrautControl Growbox device page" src="./images/screenshots/device-growbox-dark.webp"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/device-irrigation-zone-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/device-irrigation-zone-light.webp"><img alt="KrautControl Irrigation Zone device page" src="./images/screenshots/device-irrigation-zone-dark.webp"></picture> |
