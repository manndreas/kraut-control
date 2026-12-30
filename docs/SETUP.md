# Setup and Configuration Guide

**KrautControl** (`kraut_control`) works with any sensor and actuator entities
already available in Home Assistant — Zigbee/Thread/Matter climate sensors, BLE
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

> [!NOTE]
> **New to Home Assistant?** Add your physical devices (for example a Zigbee,
> Thread, Matter, ESPHome, or BLE temperature/humidity sensor and any smart
> plugs) to Home Assistant first so they appear under **Settings → Devices &
> services**. If a temperature or humidity sensor does not appear in
> KrautControl's setup dropdown, verify under **Developer Tools → States** that
> it exposes `device_class: temperature` or `device_class: humidity`.

## Installation

### Via Home Assistant Marketplace (Recommended)

1. Open **Settings → Marketplace** in Home Assistant.
2. Select **Add from link**, enter
   `https://github.com/manndreas/kraut-control`, and connect GitHub when
   prompted for the custom repository.
3. Install **KrautControl**, then **restart Home Assistant**.

### Manual Installation

1. Copy `custom_components/kraut_control/` into
   `<config>/custom_components/kraut_control/`.
2. Restart Home Assistant.

---

## Quick 60-Second Setup (3 Steps)

Go to **Settings → Devices & services → Add integration → KrautControl**.

> [!IMPORTANT]
> **Electrical & dark-period safety:** Run growbox equipment on an
> **RCD/GFCI-protected circuit**, keep total continuous load conservatively
> below **`~80%`** of the circuit and smart-plug rating, never daisy-chain power
> strips, and place power strips and LED drivers outside the tent (or above any
> water line with downward **drip loops**). Use **local** relays (Zigbee,
> Thread/Matter, ESPHome, Shelly) rather than cloud-only plugs for pumps and
> heaters. Before flowering photoperiod kraut (`12/12`), verify tent
> **light-tightness** and disable or tape over glowing device status LEDs and
> **camera IR night-vision LEDs** (`850 nm` near-infrared still activates
> phytochrome). See [Chapter 00 — Planning & Setup
> Basics](./guide/en/00-planning-and-setup-basics.md#safety--responsibility).

### Step 1 — Tent & Genetics Basics

| Field | Description |
| --- | --- |
| **Growbox name** | Display name for this tent, cabinet, or drying space (e.g. `Flower Tent`). |
| **Tent temperature sensor(s)** | Select one probe, or multiple probes (canopy + lower/upper zones) for automatic sensor fusion. Without explicit assignments under **Configure → Sensor placement**, the **first** probe defaults to **Canopy** (used first for `P1`/`P0` thermal protection and given `3×` weight when **Canopy priority** fusion is selected) and additional probes default to **Lower**. Mount your primary probe at canopy height, shaded from direct LED radiation and out of humidifier mist plumes. |
| **Tent humidity sensor(s)** | Select one or more relative humidity sensors inside the tent. Ordering applies independently of temperature: without explicit assignments under **Configure → Sensor placement**, the first probe defaults to **Canopy** and additional probes default to **Lower**. |
| **Plant genetics** | **Photoperiod (`12/12` flowering)** (adds the dark-period light-leak guard during flowering) or **Autoflower (constant veg photoperiod)** (keeps your vegetative light hours across flowering phases). |
| **Current growth phase** | Initial lifecycle profile (*Propagation / cloning* and *Seedling / clone* through *Drying (60/60)* and *Curing / Standby*; defaults to *Early veg*). |
| **Current day in phase** | Defaults to `1` (`1–365`). Increase this when onboarding a tent that is already mid-grow (for example Flower Day `21`). |

### Step 2 — Core Tent Actuators & Photoperiod Anchor

All hardware fields are optional; KrautControl's duplicate-actuator guard
prevents assigning the same actuator entity to conflicting roles:

- **Grow light or dimmer:** `light.*`, `switch.*`, `number.*` (`0–10 V` / PWM),
  or stepped `select.*` dimmers (automatically detects standard `off`/`0%`/
  `inactive` options and ascending numeric/percentage levels, and refuses to
  guess an unrecognized off option so lights are never left unintentionally
  energized during dark periods). If your `0–10 V` / PWM driver draws standby
  power or glows faintly at `0 V`, expand **Advanced: Grow-light controller mode
  & power switch** to pair an **Upstream grow-light power switch** (`switch.*`)
  for clean `0 W` dark-period cutoffs or an external **Controller mode select**
  (`select.*`). See [Hardware Recipes](./HARDWARE_RECIPES.md).
- **Daily lights-on time:** Wall-clock start of the plant day (default
  `06:00`). Always confirm this when onboarding a live flowering tent so
  KrautControl never switches lights on during an active dark period. Editing it
  directly in **Reconfigure** applies immediately — for mid-run schedule changes
  during flowering, use gradual daily shifts in **Settings → Light &
  photoperiod** or `kraut_control.shift_lights_on_time` instead.
- **Exhaust fan or speed entity:** `fan.*`, `switch.*`, `select.*`, or
  continuous `number.*` speed entities. External **Controller mode select**,
  **Upstream exhaust power switch**, and **Exhaust power sensor** fields sit
  inside the collapsible **Advanced: Exhaust controller mode, power switch &
  wattage** section so simple setups stay uncluttered. If the exhaust fan and
  grow light share the same tent-wide power sensor, KrautControl automatically
  deduplicates run energy (`kWh`) and suppresses single-appliance wattage fault
  alarms on that shared strip.
- **Activated carbon filter installed:** Enabled by default; caps tent humidity
  at **`68% RH`** (primarily affecting *Propagation / cloning*, *Seedling /
  clone*, and *Manual* mode) because water vapor above `~60–65% RH` competes
  with odor compounds in activated carbon micropores and degrades adsorption.
  If you cover cuttings or seedlings with a dome, enable **Propagation dome
  used for seedlings/clones** in Options to relax both the *Propagation /
  cloning* and *Seedling* caps safely.
- **Canopy circulation fan(s):** One or more clip/canopy `fan.*`, `switch.*`,
  `number.*`, or `select.*` entities.

### Step 3 — Climate Helpers & Initial Operating Mode

- Optionally link a **Tent humidifier** (`humidifier.*`, `switch.*`, `fan.*`),
  **Tent dehumidifier** (`humidifier.*`, `switch.*`, `fan.*`, `climate.*`),
  **Tent heater / heat mat** (`climate.*`, `switch.*`), or **Tent cooler / AC**
  (`climate.*`, `switch.*`, `fan.*`) — a single dual-mode `climate.*` heat pump
  or split AC may be assigned to both **Tent heater / heat mat** and **Tent
  cooler / AC**.
- Choose the **Operating mode**:
  - **Autopilot (phase automation):** Immediately regulates connected hardware
    from active phase targets.
  - **Manual (custom targets):** Regulates your own live Temperature, Leaf VPD,
    and/or Relative Humidity targets while keeping photoperiods, irrigation,
    and `P0`–`P1` safety guards active.
  - **Advisor (shadow mode — observe only):** Computes VPD, DLI, and control
    curves and displays recommendations without driving devices (only `P0`
    emergency cutoffs — smoke/heat emergency fire shutdown, water-leak
    lockouts, and `≥ 43 °C` thermal shutoffs — remain armed, never turning
    devices on). Ideal for verifying behavior for 24 hours or mid-grow before
    handing over live control.
  - **Standby (monitoring only):** Passive monitoring and alerts only (releases
    actuators; `P0` smoke/heat emergency fire shutdown, `P0` leak valve
    lockout, and manual bounded **Inspection light** remain available).

### First 3 Steps After Setup

1. **Open the `KrautControl` sidebar dashboard:** Verify that canopy
   temperature, humidity, Leaf VPD, and your active phase look right.
2. **Skim the built-in Field Guide:** Check the live **Field Guide · Phase tip**
   card in your tent's **Run & journal** subview (`<tent>-journal`, including
   when to advance to the next phase) or open the **Field Guide** tab for
   Chapter `00` and live calculators.
3. **Add extras only when you need them:** Lung Room, Irrigation zones, Custom
   phase recipes, Curing containers, and Device wiring are all optional — let
   the basics run smoothly for a couple of days first.

---

## Multi-Tent Setups & Modular Subentries

Every physical growbox is an independent `ConfigEntry` — select **Add entry** on
the KrautControl integration page (or **Settings → Devices & services → Add
integration → KrautControl**) to add `2..N` tents (propagation, mother, veg,
flower, drying).

Under each growbox entry, you can attach optional modular building blocks at any
time:

1. **Add Lung Room (`0..1` per growbox):**
   Starts with core fields (**Room name**, **Room temperature sensor(s)**,
   **Room humidity sensor(s)**, and optional **Room smoke / heat detectors**,
   `room_fire_detectors`, for coupled `P0` emergency fire shutdown across
   sharing tents) plus four collapsible sections:
   - **Room ventilation (HRV) & window contacts:** Primary **Room ventilation**
     (`fan.*`, `number.*`, or preset `select.*` such as Meltem quick mode),
     optional **Secondary room extract fan** (`fan.*` for dual-fan HRV units),
     window/door contacts (`binary_sensor.*`) with configurable open-delay
     debounce (`0–300 s`, default `30 s`), **Heat/moisture recovery type**
     (`none` / `heat_recovery` HRV `~88%` heat, `0%` moisture / `enthalpy` ERV
     `~82%` heat, `~58%` moisture) for accurate winter drying and summer-bypass
     physics, optional **HRV/ERV summer bypass available** (`≥ 10 °C` cool-night
     passive cooling), and optional **Odor negative pressure** (`+5–20%`,
     default `10%` extract surplus active only in *Early / mid flower*, *Late
     flower / ripening*, and *Drying (60/60)* — requires both a primary
     ventilation entity and a separate secondary extract fan; **never enable in
     rooms with open fireplaces, wood stoves, or room-air-dependent
     combustion/gas heaters** due to flue-gas backdraft risk).
   - **Room climate appliances & shading:** **Room dehumidifier**
     (`humidifier.*`, `switch.*`, `fan.*`, `climate.*`), **Room humidifier**
     (`humidifier.*`, `switch.*`, `fan.*`), **Room heater / AC** (`climate.*` —
     a single split AC may be assigned to both **Room heater / AC** and **Room
     dehumidifier** for `dry` mode), and **Window shading cover(s)** (`cover.*`).
   - **Comfort, mold & ventilation limits:** Configurable **Lung Room mold
     ceiling** (`45–75% RH`, default `62%`), **Minimum / Maximum room comfort
     temperature** (`12.0–26.0 °C` / `16.0–32.0 °C`, default `16.0–26.0 °C` —
     ideal for bedrooms where you want e.g. `20–22 °C`), **Minimum / Maximum
     room ventilation speed** (`0–100%` / `10–100%`, default `0–75%` for `P3`
     boosts while `P1` mold alerts can override up to `100%`), and **Standby
     release behavior** (when *Apply baseline ventilation state* is chosen and a
     room ventilation entity is configured, a context-aware follow-up step lets
     you pick a real device preset or a `0–100%` standby fan speed).
   - **Lung Room quiet hours:** Optional overnight schedule (default
     `22:00–07:00`, `25%` max ventilation) capping `P3` room ventilation,
     optionally pausing noisy room climate appliances, and holding shading
     covers still while `P1` mold safety always overrides.
   - **1-Click Room Sharing:** If another growbox already has a Lung Room
     configured, KrautControl offers to share it in one click (separate Lung
     Rooms cannot reuse an existing room name or room actuators, and shared room
     actuators still cannot collide with a tent's own actuators or irrigation
     zones), arbitrates shared room hardware across all tents in that room, and
     automatically syncs sibling growboxes whenever the shared Lung Room is
     reconfigured or its live room limits change.
2. **Add irrigation zone (`0..N` per growbox):**
   Starts with five core fields (**Zone name**, dedicated **Pump switch or
   solenoid valve** `switch.*`/`valve.*` — globally unique across all growboxes
   for `P0` flood safety, **Substrate preset**, **Irrigation mode**, and
   optional **Soil moisture sensor (VWC %)** — required for *Soil-moisture
   Autopilot*) plus three collapsible sections:
   - **Schedule & flood watchdogs:** Schedule interval (default `24 h`), single
     pulse duration (default `20 s`), max-pulse runtime watchdog (default
     `60 s`), and reboot-persisted daily maximum runtime cap (default `180 s`).
   - **Custom VWC band (optional):** Override the substrate preset across both
     Veg and Flower by setting both lower and upper VWC bounds (`5–95%`,
     minimum `3%` spread), or leave both blank to follow the phase-aware preset.
   - **Reservoir, pump & nutrient sensors:** Float switch (**Reservoir empty
     float sensor**), **Pump power sensor** (`< 3 W` after `5 s` dry-run lockout
     and run-energy tracking), and read-only EC, pH, and water-temperature
     probes. See [Irrigation Guide](./IRRIGATION.md).
3. **Add custom phase recipe (`0..N` per growbox):**
   Organizes custom phase profiles into core metadata (**Recipe name**, **Base
   phase behavior**, **Photoperiod hours on** `0–24 h`, and **Target grow-light
   intensity** `0–100%` for *Phase auto-scaling*) plus **Temperatures (day &
   night)** and **Humidity & Leaf VPD** sections. Adds a selectable recipe to
   the growbox's **Growth phase** entity without creating an extra device.
4. **Add curing container (`0..N` per growbox):**
   Monitors wireless/BLE hygrometers (plus an optional container temperature
   probe) inside curing jars or Grove Bags with a configurable **Burp alert
   humidity threshold** (`55–75% RH`, default `64% RH`). See [Drying & Curing
   Guide](./DRYING_AND_CURING.md).
5. **Add device wiring (`0..N` per growbox, `device_binding`):**
   Entities on the same Home Assistant device (such as an AC Infinity speed
   port, mode select, and power switch, or a smart plug and its built-in power
   sensor) group automatically. Use **Device wiring** when a single physical
   actuator spans *different* Home Assistant devices (for example an ESPHome fan
   or native humidifier plugged into a separate smart plug or third-party power
   meter) to attach one or more helper entities (`mode_select`, `power_switch`
   — not permitted on `switch.*` primary controls — or `power_sensor`) and/or
   save a standalone custom display name (`binding_name`) without helper
   entities (at most one entry per configured tent or irrigation-zone
   actuator). It is internal-only and creates no extra Home Assistant device or
   entities.

## Reconfiguring & Tuning Options

> [!TIP]
> **Looking for a specific setting?** See the topic-grouped
> [Where is each setting?](./CONTROLS.md#where-is-each-setting) lookup table in
> [Controls & Entities](./CONTROLS.md), or search and edit settings directly
> inside the built-in **Settings** tab.

- Use **Reconfigure** on a growbox (or on any subentry) to change bound hardware
  entities, `lights_on_time`, or core setup fields (reloads the entry).
- Adjust day-to-day limits and offsets (**Minimum/Maximum exhaust & circulation
  speed**, **Canopy breeze variation**, **Day/Night temperature & Leaf VPD
  offsets**, **Maximum grow-light intensity**, **Quiet-hours schedule** switch,
  plus admin-editable scalar options) live in the **Settings** tab or on the
  Growbox / Lung Room device without reloading (only **Minimum LED dim level**
  and **Manual override hold duration** trigger a reload).
- Select **Configure** (gear icon) on a growbox for four focused menus
  (non-structural option edits apply live in place without reloading or
  dropping active manual holds and startup-grace windows; full entry reloads
  run only on structural changes such as `manual_hold_minutes`,
  `min_dim_percent`, or binding/unbinding capability-gating sensors):
  - **Control, quiet hours, expert offsets & dashboard:** Core tuning
    (**Multi-sensor fusion strategy** defaulting to *Average across sensors*,
    **Autoflower daily light hours** shown on Autoflower tents only,
    **Propagation dome used for seedlings/clones**, **Manual override hold
    duration** defaulting to `30 min` — `0` disables hold latching, and
    **Electricity price per kWh**) plus collapsible sections for **Bedroom quiet
    hours** (with separate exhaust default `45%` and circulation default `35%`
    caps), **Expert offsets** (day/night leaf temperature offsets defaulting to
    `−1.5 °C` / `0.0 °C`, **Minimum LED dim level** defaulting to `10%`, and
    opt-in `P3` **Heat-limited light dimming cap** `0–20%`, default `0%`), and
    **Dashboard, Field Guide & auto-export** (sidebar dashboard registration,
    Field Guide & contextual phase tips, automatic grow-report export on run
    finish and format).
  - **Sensor placement (canopy / upper / lower / monitor):** Dynamically groups
    configured tent temperature and humidity sensors by physical Home Assistant
    device so each probe can be assigned to **Canopy**, **Upper**, **Lower**,
    **Controller probe** (`1.5×` weight under Canopy priority), or **Monitor
    only** (charts and UI only, excluded from control, alerts, and safety).
    Safety channels stay conservative regardless of `P3` fusion strategy (`P1`
    mold/dew-point checks Canopy + Lower; `P1`/`P0` thermal protection checks
    Canopy first with deterministic fallback `Canopy → Upper → Controller probe
    → Lower`).
  - **Auxiliary sensors, power monitoring & AI check:** **IR leaf temperature
    sensor** (clamped within `±5 °C` of air temp), **Tent door / zipper contact
    sensor** (and **Tent door open debounce delay**, default `10 s`), **Floor
    water-leak sensor**, optional **Smoke / heat / fire detector(s)**
    (`fire_detectors`, `binary_sensor.*`, arming unconditional `P0` emergency
    fire shutdown as a supplementary HA-runtime layer), **Canopy PPFD / Lux
    light sensor**, **Tent CO₂
    sensor**, **Outdoor weather or reference sensor** (`weather.*` or
    `sensor.*`) plus an optional dedicated **Outdoor humidity sensor**
    (combining with a temperature-only outdoor `sensor.*` for full `g/m³`
    room-ventilation checks), and an optional strictly read-only **AI Task
    entity** (`ai_task.*`, unlocking the Field Guide's **AI Check** tab and
    `kraut_control.analyze_growbox` with zero AI in the control loop). Expand
    **Power monitoring & Lux conversion** for the **Grow light / tent power
    sensor** (`W`), **Lux-to-PPFD conversion factor** (default `0.0185`), and
    optional **Calibrated 100% canopy PPFD** (`nominal_ppfd_umol`, enabling
    estimated DLI without a light sensor). Per-appliance smart-plug power
    sensors (humidifier, dehumidifier, heater, cooler, fans) are auto-discovered
    on the same Home Assistant device or linked via a **Device wiring**
    subentry. If a tent-wide power-strip sensor is shared across multiple
    actuators, KrautControl deduplicates `kWh` automatically and suppresses
    single-appliance wattage fault checks (including dark-period ghost-light
    alarms) on that shared sensor.
  - **Camera & timelapse:** Link a **Primary tent camera or snapshot image**
    (`camera.*` / `image.*`, with optional label) plus up to 3 labeled extra
    angles under **Additional cameras (up to 3 extra)** (up to `4` labeled
    cameras per growbox, rendered in `custom:kraut-control-camera-card` with
    dark-period protection, multi-camera tabs, recent photo strip, 7-day
    compare, and timelapse playback), choose **Dashboard camera view mode**
    (`auto` periodic snapshots vs. `live` native HA WebRTC/`go2rtc`), schedule
    **Daily report snapshots (JPEG)** (`0` / `1` / `2` / `4` per day during
    lights-on only across all configured cameras — never during guarded
    flowering nights), and toggle automatic per-camera **Generate timelapse GIF
    for grow reports**. Disable or cover camera IR night-vision LEDs (`850 nm`)
    during photoperiod flowering so near-infrared light does not disrupt the
    dark period.

    > [!TIP]
    > **RTSP / `go2rtc` setups:** To combine low-latency live WebRTC playback
    > with daily KrautControl snapshots, timelapse GIFs, and AI Grow Check, add
    > a native Home Assistant **Generic Camera** entity (Still Image URL
    > `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>`, Stream
    > Source URL `rtsp://<go2rtc-host>:8554/<stream_name>`), select it as
    > **Primary tent camera or snapshot image**, and switch **Dashboard camera
    > view mode** to `live`.

## Screenshots

### Setup Wizard (Step 1)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/setup-step1-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/setup-step1-light.webp">
  <img alt="KrautControl Setup Wizard Step 1" src="./images/screenshots/setup-step1-dark.webp">
</picture>

### Integration & Modular Subentries

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/integration-overview-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/integration-overview-light.webp">
  <img alt="KrautControl integration overview and subentries" src="./images/screenshots/integration-overview-dark.webp">
</picture>

### Growbox Device Page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/device-growbox-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/device-growbox-light.webp">
  <img alt="KrautControl Growbox device page" src="./images/screenshots/device-growbox-dark.webp">
</picture>

### Irrigation Zone Device Page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/device-irrigation-zone-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/device-irrigation-zone-light.webp">
  <img alt="KrautControl Irrigation Zone device page" src="./images/screenshots/device-irrigation-zone-dark.webp">
</picture>
