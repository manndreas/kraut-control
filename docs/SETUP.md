# Setup and Configuration Guide

**KrautControl** (`kraut_control`) works with any sensor and actuator entities
already available in Home Assistant — Zigbee/Thread climate sensors, BLE
hygrometers, ESPHome/Shelly relays and `0–10 V` dimmers, AC Infinity UIS ports,
Meltem room ventilation, smart plugs with power monitoring, and irrigation
solenoid valves.

## Prerequisites

- **Home Assistant `2026.11.0` or newer**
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
| **Tent temperature sensor(s)** | Select one probe, or multiple probes (canopy + lower zone) for automatic sensor fusion. |
| **Tent humidity sensor(s)** | Select one or more relative humidity sensors inside the tent. |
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
  glows faintly at `0 V`, expand **Advanced: Separate grow-light power switch**
  to pair an upstream smart plug (`switch.*`) for clean `0 W` dark-period
  cutoffs. See [Hardware Recipes](./HARDWARE_RECIPES.md).
- **Daily lights-on time:** Wall-clock start of the plant day. Always confirm
  this when onboarding a live flowering tent so KrautControl never switches
  lights on during an active dark period.
- **Exhaust fan:** `fan.*`, `switch.*`, `select.*`, or continuous `number.*`
  speed entities. External **Controller mode select** and **Exhaust power
  sensor** fields sit tucked inside the collapsible **Advanced exhaust
  monitoring & external controller** section so simple setups stay uncluttered
  (if the exhaust fan and grow light share the same tent-wide power sensor,
  KrautControl automatically deduplicates it so run energy is never
  double-counted).
- **Activated carbon filter (AKF) installed:** Enabled by default; caps
  seedling humidity at `68% RH` to prevent waterlogging activated carbon.
- **Canopy circulation fan(s):** One or more clip/canopy `fan.*`, `switch.*`,
  `number.*`, or `select.*` entities.

### Step 3 — Climate Helpers & Initial Operating Mode

- Optionally link a tent **humidifier**, **dehumidifier**, **heater / heat
  mat**, or **cooler / AC**.
- Choose the **Initial operating mode**:
  - **Autopilot (Active control):** Immediately regulates connected hardware.
  - **Advisor / Shadow Mode:** Computes VPD, DLI, and control curves and shows
    recommendations without switching any devices — ideal for verifying
    behavior mid-grow before handing over live control.
  - **Standby:** Passive monitoring and alerts only.

### First 3 Steps After Setup

1. **Open the `KrautControl` sidebar dashboard:** Verify that canopy
   temperature, humidity, Leaf VPD, and your active phase look right.
2. **Skim the built-in Field Guide:** Check the **Field Guide · Phase Tip**
   card in your tent cockpit (including when to switch to the next phase) or
   open the **Field Guide** tab for Chapter `00` and live calculators.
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
   Links room sensors, window/door contacts (with configurable open-delay
   debounce, default `30 s`), room ventilation (`fan.*`, `number.*`, or Meltem
   quick-mode `select.*`), optional secondary **room extract fan** (`fan.*` for
   dual-fan HRV units), room dehumidifier/humidifier, room AC/heating, window
   shading covers, a configurable **lung-room mold ceiling** (`45–75% RH`,
   default `62%`), and optional **room comfort temperature guardrails**
   (**Minimum room comfort temperature**, default `16.0 °C`; **Maximum room
   comfort temperature**, default `26.0 °C` — ideal for bedrooms where you want
   e.g. `20–22 °C` without KrautControl chilling or overheating the room), and
   configurable **KWL / room ventilation speed bounds** (**Minimum room
   ventilation speed**, default `0%`, hygienic floor kept even during
   humidification throttling; **Maximum room ventilation speed**, default `75%`,
   comfort/noise ceiling for `P3` boosts while `P1` mold alerts can override up
   to `100%`). When *Apply baseline ventilation state* is chosen for
   Standby, a context-aware follow-up step lets you pick either a real device
   preset or a `0–100%` standby fan speed.
   - **1-Click Room Sharing:** If another growbox already configured a Lung
     Room, KrautControl offers to share it in one click, arbitrates shared room
     hardware across all tents in that room, and automatically syncs sibling
     growboxes whenever the shared Lung Room is reconfigured.
2. **Add Irrigation Zone (`0..N` per growbox):**
   Configures a shared tent pump or per-pot solenoid valves (`switch.*` /
   `valve.*`) with substrate presets, schedule/pulse/watchdog/daily-cap bounds,
   optional soil moisture probe, reservoir float sensor, **pump power sensor**
   (for `< 3 W` dry-run lockout), and read-only EC/pH/water-temperature probes.
   See [Irrigation Guide](./IRRIGATION.md).
3. **Add Custom Phase Recipe (`0..N` per growbox):**
   Adds custom temperature, RH, Leaf-VPD, photoperiod, and nominal
   **target grow-light intensity (`%`)** profiles to the growbox's phase
   selector.
4. **Add Curing Jar / Bag (`0..N` per growbox):**
   Monitors wireless/BLE hygrometers (plus an optional jar temperature probe)
   inside curing jars or Grove Bags with a configurable burp threshold (default
   `64% RH`). See [Drying & Curing Guide](./DRYING_AND_CURING.md).

## Reconfiguring & Tuning Options

- Use **Reconfigure** on a growbox (or on any subentry) to change bound hardware
  entities or core settings.
- Select **Configure** (gear icon) on a growbox for:
  - **Control, Leaf VPD & Quiet Hours:** Core tuning (multi-sensor fusion
    strategy, autoflower hours, propagation dome toggle, manual override hold
    minutes, electricity price per `kWh`) plus collapsible sections for
    **Bedroom quiet hours** (with separate exhaust and circulation caps),
    **Expert offsets & delays** (day/night leaf temperature offsets, minimum
    LED dim percentage, tent door debounce delay), and **Dashboard, Field Guide
    & auto-export** (sidebar dashboard registration, contextual Field Guide
    tips, automatic grow-report export and format).
  - **Optional Auxiliary Sensors:** IR leaf temperature probe, tent door/zipper
    contact, floor water-leak sensor, canopy PPFD/Lux sensor, CO2 sensor,
    outdoor reference (`weather.*` or `sensor.*`), plus a collapsible **Power
    monitoring & Lux conversion** section for the grow-light / tent power
    sensor (`W`), **humidifier power sensor** (`W`), **dehumidifier power
    sensor** (`W`), and `lx -> PPFD` conversion factor. If a tent-wide power
    strip sensor is shared across multiple slots, KrautControl deduplicates
    `kWh` automatically and suppresses single-appliance wattage fault checks on
    that shared sensor.
  - **Camera, WebRTC & Timelapse:** Optional tent `camera.*` / `image.*`
    entity, **Dashboard camera view mode** (`auto` snapshots vs. `live` native
    HA WebRTC/go2rtc), **Dashboard camera card type** (`picture-entity` or
    AlexxIT's `custom:webrtc-camera` with an optional **WebRTC stream URL /
    go2rtc stream name**), daily lights-on JPEG report snapshots (`0` / `1` /
    `2` per day), and automatic timelapse GIF generation for grow reports.

    > **Tip for `go2rtc` / WebRTC setups:** To use both low-latency WebRTC live
    > video *and* daily KrautControl report snapshots, either switch **Dashboard
    > camera view mode** to `live` (using Home Assistant Core's built-in WebRTC)
    > or choose **AlexxIT WebRTC card** (`custom:webrtc-camera`). If your camera
    > is only exposed via `go2rtc`, add a Home Assistant **Generic Camera**
    > entity with Still Image URL
    > `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` and Stream
    > Source URL `rtsp://<go2rtc-host>:8554/<stream_name>` and link it as **Tent
    > camera** so snapshots and timelapse GIFs work reliably.
  - **Manage Grow Run (Finish / Start New):** Guided dialogs to finish the
    active run into Drying/Curing (with optional harvest notes and immediate
    report export) or start a new grow run with an optional run/strain name,
    starting phase, phase day, and operating mode.
