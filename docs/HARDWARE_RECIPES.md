# Hardware Recipes & Tested Brand Setups

KrautControl is **100% brand-agnostic**: instead of maintaining fragile
vendor-specific cloud drivers, it maps standard Home Assistant entity domains
(`light`, `fan`, `switch`, `number`, `select`, `humidifier`, `climate`, `valve`,
`cover`) onto a unified `DeviceBinding` model with reusable multi-entity
composite adapters (`AcInfinityUisAdapter`, `ModeGuardedAdapter`,
`SwitchedPowerAdapter`, and `RoomVentilationAdapter`).

Use the recipes below to connect popular grow hardware cleanly.

> [!IMPORTANT]
> **Electrical & hardware safety:** Run growbox loads on an
> **RCD/GFCI-protected circuit**, keep total continuous draw conservatively
> below **`~80%`** of the circuit and smart-plug rating, use independently
> certified hardware (UL, ETL, GS, or TÜV), and keep power strips and LED
> drivers outside the tent or above any water line with downward **drip loops**.
> Prefer **local** relays (Zigbee, Thread/Matter, ESPHome, Shelly) over
> cloud-only plugs for pumps and heaters so local safety cutoffs keep working if
> internet access drops. See [Chapter 00 — Planning & Setup
> Basics](./guide/en/00-planning-and-setup-basics.md#safety--responsibility).

## 1. Dimmable Grow LEDs (SANlight, MeanWell, Mars Hydro, Spider Farmer, Lumatek)

### Option A — Single Dimmable Entity (`0–10 V` / PWM / Native Integration)

- **Setup (Step 2):** Select the dimmer `light.*`, `number.*` (`0–10 V` Shelly
  Plus 0–10 V Dimmer, ESPHome DAC/PWM output, or Zigbee/Matter dimmer), or
  stepped `select.*` as **Grow light or dimmer**.
- **Driver cutoff protection:** Under **Configure → Control, quiet hours, expert
  offsets & dashboard → Expert offsets** (or inline in the **Settings** tab),
  set **Minimum LED dim level** (`1–40%`, default `10%`) to match your driver's
  flicker/cutoff floor.

### Option B — Dimmer + Mains Relay / Smart Plug (`SwitchedPowerAdapter`)

Many MeanWell, SANlight, Mars Hydro, and Spider Farmer drivers draw standby
power or glow faintly when a `0–10 V` dimmer outputs `0 V`, risking light-leak
stress during flowering dark periods.

- **Setup (Step 2):**
  1. Select your dimmer (`light.*`, `number.*`, or stepped `select.*`) as
     **Grow light or dimmer**.
  2. Expand **Advanced: Grow-light controller mode & power switch** and select
     the **Upstream grow-light power switch** (`switch.*`) — and, if applicable,
     an external **Controller mode select** (`select.*`). *(An upstream power
     switch cannot be paired with a `switch.*` primary control entity.)*
- **Behavior:** KrautControl energizes the smart plug *before* ramping the
  dimmer on, and shuts the dimmer down before cutting the smart plug completely
  to `0 W` during every dark period.
- **Power & lamp-fault monitoring:** If the upstream smart plug exposes a unique
  `device_class: power` sensor on the same Home Assistant device, KrautControl
  auto-discovers it automatically; otherwise link a wattage sensor under
  **Configure → Auxiliary sensors, power monitoring & AI check → Power
  monitoring & Lux conversion → Grow light / tent power sensor** (or via a
  **Device wiring** subentry). This enables automatic lamp-failure (`< 8 W` at
  `100%`, scaled down to `1.5 W` when dimmed, after `90 s`), dark-period
  stuck-relay (`> 5 W` on unshared sensors), and run-energy (`kWh`) tracking.

## 2. AC Infinity UIS Controllers (Controller 69 Pro / AI+)

- **Setup (Step 2):**
  1. Select the exhaust port's `0–10` level entity (`number.*_on_power_level`)
     as **Exhaust fan or speed entity**, any `1..N` Cloudray circulation fan
     `number.*_on_power_level` entities under **Canopy circulation fan(s)**,
     and — if your LED runs on a UIS port — its `number.*_on_power_level`
     entity as **Grow light or dimmer**.
  2. **Automatic UIS mode discovery & same-device auto-grouping:** For any
     `number.*` speed or dimmer port, KrautControl automatically discovers its
     sibling mode `select.*` entity (`On` / `Off` / `Auto` / `VPD` / `Timer to
     On` / `Timer to Off` / `Cycle` / `Schedule`) on the same Home Assistant
     device — matching both English and German entity suffixes by stem or port
     number (`AcInfinityUisAdapter`). Even if you select both a fan's speed
     `number.*` and its mode `select.*` or same-device power `switch.*` under
     **Canopy circulation fan(s)**, KrautControl auto-groups them by port/stem
     into one physical actuator and suppresses duplicate standalone controls.
     Explicit overrides under **Advanced: Grow-light controller mode & power
     switch**, **Advanced: Exhaust controller mode, power switch & wattage**,
     or a **Device wiring** subentry (`ModeGuardedAdapter` for non-`number.*`
     entities) take priority when set.
- **Cross-device wiring (`Device wiring` subentry):** If a growbox fan, light,
  heater, cooler, humidifier, dehumidifier, or irrigation pump/valve is plugged
  into a *separate* smart plug (`switch.*`) or third-party power meter
  (`sensor.*`), add a **Device wiring** subentry under **Settings → Devices &
  services → KrautControl** to attach one or more helpers — `mode_select`,
  `power_switch` (not allowed on `switch.*` primary controls), or
  `power_sensor` — and/or save a standalone custom display name
  (`binding_name`) without helper entities directly on that physical actuator
  without creating an extra Home Assistant device. *(Lung-Room
  actuators use same-device power-sensor auto-discovery instead of **Device
  wiring** subentries.)*
- **Conflict guard:** If any UIS port (exhaust, circulation, or light) is
  running an autonomous `Auto` / `VPD` / `Timer` / `Cycle` / `Schedule` loop,
  KrautControl flags a mode conflict on that exact mode entity and provides a
  1-click Repair wizard to switch the port cleanly to `On` (or to `Off` for a
  grow light during a guarded flowering dark period so the dark cycle is never
  broken; `P0` emergency cutoffs always force shutdown).

## 3. EC Inline Exhaust Fans & Smart-Plug Power Protection

- **ESPHome / Shelly `0–10 V` or PWM:** Expose the fan as a `fan.*` (preferred,
  with `percentage`), continuous `number.*` (`0–100%` or `0–10 V`), or stepped
  `select.*` and select it as **Exhaust fan or speed entity** in Step 2.
- **On/Off AC fan on a smart plug:** Works via `switch.*`, though continuous EC
  speed modulation gives much smoother Leaf-VPD stability and lower noise.
- **Carbon-filter humidity protection:** Leave **Activated carbon filter
  installed** enabled in Step 2 to cap tent humidity at `68% RH` — above
  `~60–65% RH`, water vapor increasingly competes with odor compounds in
  activated carbon micropores and degrades adsorption (Rudisill et al., 1992;
  see [Chapter 00](./guide/en/00-planning-and-setup-basics.md#2-exhaust-fan--activated-carbon-filter)).
- **Automatic power-loss protection:** If an actuator is controlled by a smart
  plug that exposes a unique `device_class: power` sensor (or Watt-unit sensor)
  on the same Home Assistant device (or matches by stem/port on a multi-channel
  device), or if **Exhaust power sensor** is explicitly linked in Step 2 or a
  growbox actuator's power sensor is linked via a **Device wiring** subentry,
  KrautControl monitors commanded-on wattage with role-safe thresholds (`< 0.5
  W` after `60 s` for growbox exhaust/circulation and Lung-Room ventilation
  fans so low-speed `1–3 W` EC fans never false-alarm; `< 0.3 W` after `90 s`
  for thermostatic heaters/coolers and Lung-Room appliances) and raises
  `device_fault` plus an auto-clearing Repair notice on power loss (respecting
  `90 s` startup grace, manual holds, exclusions, and shared power strips).
- **Bedroom setups:** Enable **Bedroom quiet hours** under **Configure →
  Control, quiet hours, expert offsets & dashboard** (and toggle it live via
  **Quiet-hours schedule** in **Settings** or on the Growbox device) to cap
  exhaust (default `45%`) and circulation (default `35%`) noise overnight while
  preserving `P0`/`P1` thermal and mold overrides.

## 4. Humidifiers & Dehumidifiers (Trotec, Comfee, Midea, Meaco, Govee, Levoit, SwitchBot)

- **Native entities:** Select a `humidifier.*`, `switch.*`, or `fan.*` entity as
  **Tent humidifier**, or a `humidifier.*`, `switch.*`, `fan.*`, or `climate.*`
  (`dry` mode) entity as **Tent dehumidifier** in Step 3 (or in a **Lung Room**
  subentry, where a single split-AC `climate.*` entity can serve both **Room
  heater / AC** and **Room dehumidifier**).
- **Simple appliance on a smart plug (`switch.*`):** Choose a model with a
  mechanical dial or **auto-restart after power loss** (electronic soft-touch
  units that boot into Standby when power returns will not start via a smart
  plug). Set the appliance's physical dial to continuous (or a **low** humidity
  target on dehumidifiers / a **high** humidity target on humidifiers) —
  KrautControl handles hysteresis, compressor `180 s` min on/off cycle guards,
  mutual humidifier/dehumidifier exclusion, and dehumidifier heat-trap
  protection automatically.
- **Empty / full tank detection (tent appliances):**
  - If the humidifier or dehumidifier is controlled by a smart plug or native
    device that exposes a unique `device_class: power` sensor on the **same Home
    Assistant device**, KrautControl auto-discovers that wattage sensor
    automatically.
  - For **tent** appliances whose wattage sensor belongs to a **separate** Home
    Assistant device (for example a native `humidifier.*` plugged into a
    third-party smart plug or power meter), link it via a **Device wiring**
    subentry under **Settings → Devices & services → KrautControl** (**Dedicated
    power sensor**).
  - If an active tent humidifier or dehumidifier on a non-shared power sensor
    draws `< 2.5 W` after a `90 s` warm-up, KrautControl turns it off to prevent
    dry-running, sets controller status to *Check appliance water tank*, flags
    `device_fault`, and raises an auto-clearing Repair notice. *(Lung-Room
    humidifiers and dehumidifiers with a same-device power sensor use the
    `< 0.3 W` after `90 s` power-loss monitor from Section 3.)*

## 5. Room Ventilation / HRV (Meltem, Zehnder, Vallox, Brink)

- **Lung Room subentry:** Select your room ventilation `select.*` (e.g. Meltem
  quick-mode presets `inactive`/`low`/`medium`/`high`/`intensive`), `fan.*`, or
  `number.*` entity as **Room ventilation (fan, speed number, or preset
  select)**. For dual-fan units with an independent extract channel, also link
  **Secondary room extract fan** (`fan.*`). On Meltem `select.*` units,
  `inactive` returns control to Individual mode rather than `0 m³/h`, so
  humidification throttling automatically holds the lowest active preset
  (`low`) instead of switching to `inactive`.
- **Heat/moisture recovery & odor negative pressure:** Choose **Heat/moisture
  recovery type** (`none`, `heat_recovery` HRV `~88%` heat / `0%` moisture, or
  `enthalpy` ERV `~82%` heat / `~58%` moisture) and enable **HRV/ERV summer
  bypass available** if your unit automatically bypasses the heat exchanger on
  cool summer nights (`≥ 10 °C` outdoor). Dual-fan HRV setups can optionally
  enable **Odor negative pressure** (`+5–20%`, default `10%`, active only in
  *Early / mid flower*, *Late flower / ripening*, and *Drying (60/60)* — **never
  enable in rooms with open fireplaces, wood stoves, or room-air-dependent
  combustion/gas heaters**).
- **Bedroom comfort & quiet hours:** Set **Minimum room comfort temperature**
  (e.g. `20 °C`) and **Maximum room comfort temperature** (e.g. `22 °C`) in the
  Lung Room subentry so KrautControl never chills or overheats your bedroom
  during `P3` cooling, heating, or ventilation boosts. Expand **Lung Room quiet
  hours** to cap overnight HRV/ERV speed (default `25%`, mapping cleanly to
  `low` on 4-step Meltem units), optionally pause noisy room climate appliances,
  and keep shading covers stationary overnight — while `P1` room mold alerts
  still override up to `100%`.
- **Standby behavior:** Choose **Release control (house automation resumes)**
  (default — restores any active pre-override ventilation snapshot once when
  all sharing tents enter Standby and then stops sending commands) or **Apply
  baseline ventilation state** (opens a follow-up step to pick a real preset
  such as Meltem `low` for `select.*` / preset `fan.*`, or a `0–100%` standby
  speed for percentage `fan.*` / `number.*`). During active runs, short-term
  ventilation overrides also snapshot and restore prior state automatically once
  demand clears (unless you take manual control).

## 6. Native Home Assistant & `go2rtc` Tent Cameras

- **Up to 4 labeled cameras + WebRTC live view:** Select your **Primary tent
  camera or snapshot image** (`camera.*` or `image.*`) under **Configure →
  Camera & timelapse**, and optionally expand **Additional cameras (up to 3
  extra)** to add up to 3 labeled secondary angles (up to `4` cameras per
  growbox). Switch **Dashboard camera view mode** to **Live stream** (`live`) to
  use Home Assistant's built-in WebRTC/`go2rtc` streaming directly inside
  `custom:kraut-control-camera-card` for `camera.*` entities (`image.*` entities
  display snapshots only) — with multi-camera tabs, flowering dark-period
  protection, recent photo strip, 7-day compare, and timelapse playback, and no
  third-party Marketplace camera card required.
- **RTSP / `go2rtc` cameras (live view + daily snapshots + timelapse + AI Grow
  Check):** Add a Home Assistant **Generic Camera** integration entry with Still
  Image URL `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` (or
  your camera's snapshot JPEG endpoint) and Stream Source URL
  `rtsp://<go2rtc-host>:8554/<stream_name>` (or the camera's RTSP URL), then
  select that entity as **Primary tent camera or snapshot image** (or one of the
  additional cameras). Using native HA camera entities ensures live WebRTC
  playback, daily lights-on snapshots, per-camera timelapse GIFs, and AI Grow
  Check image capture all work seamlessly from one source.
- **Disable camera IR night-vision LEDs during photoperiod flowering:** Many
  security cameras emit `850 nm` near-infrared (NIR) light in night mode, which
  still activates plant phytochrome and can delay flowering or trigger
  hermaphroditism (Kusuma et al., 2021; see [Chapter 01 — Genetics &
  Botany](./guide/en/01-genetics-and-botany.md#stress--hermaphroditism-prevention)).
  Disable IR night vision in your camera settings (or physically cover the IR
  LEDs) inside photoperiod flowering tents.

## 7. Climate Sensors & Curing Container Hygrometers

- **Tent & Lung Room:** Any Zigbee, Thread, Matter, ESPHome, or BLE sensor with
  `device_class: temperature` or `device_class: humidity` (e.g. Aqara, Sonoff,
  SwitchBot, Govee, Ruuvi, SHT4x via ESPHome). Hang your primary probe at
  **canopy height**, shaded from direct LED radiation and away from intake vents
  or humidifier mist plumes. Link `2–3` sensors for automatic fusion and median
  outlier rejection (`≥ 3` co-located probes reject single-probe outliers
  automatically); for tent probes, `2` co-located probes flag wide disagreement
  via `sensor_degraded`, and assigning physical roles under **Configure → Sensor
  placement** enables vertical stratification detection.
- **Curing containers (jars / Grove Bags):** Compact BLE hygrometers (Govee
  H5074/H5075, Xiaomi LYWSD03MMC via BTHome, SwitchBot Meter) paired through a
  nearby Home Assistant Bluetooth adapter or ESPHome Bluetooth Proxy and
  attached as **Curing container** subentries.

## 8. Heaters, Coolers, Radiator TRVs, Shading Covers & Irrigation Valves

- **Tent heaters & coolers (Step 3):** Select a `climate.*` or `switch.*` entity
  as **Tent heater / heat mat**, and a `climate.*`, `switch.*`, or `fan.*`
  entity as **Tent cooler / AC**. A single dual-mode `climate.*` heat pump or
  split AC can be assigned to both **Tent heater / heat mat** and **Tent cooler
  / AC**; `180 s` min on/off cycle guards prevent rapid mode flipping.
- **Room heaters, split ACs & radiator TRVs (`ClimateActuatorAdapter`):** **Room
  heater / AC** in a **Lung Room** subentry requires a `climate.*` entity so
  KrautControl can read its `hvac_modes` (`heat` / `cool` / `dry` / `off`)
  automatically (a split AC with `dry` mode can also serve as **Room
  dehumidifier**). Radiator TRVs and thermostats that lack `HVACMode.OFF` are
  idled safely via automatic temperature setbacks (`15 °C` in `heat` mode,
  `30 °C` in `cool` mode — clamped to the entity's `min_temp`/`max_temp` and
  converted automatically on Fahrenheit installations).
- **Window shading covers (`CoverActuatorAdapter`):** Link `cover.*` shutters or
  blinds under **Lung Room → Room climate appliances & shading → Window shading
  cover(s)** together with an **Outdoor weather or reference sensor** (`≥ 24 °C`
  outdoor gate). During hot-day cooling demand, KrautControl lowers covers to
  `85%` shading (`15%` open position when `SET_POSITION` is supported, or
  `close_cover` on binary shutters), re-opens them once cooling ends, and keeps
  them stationary during **Lung Room quiet hours**.
- **Irrigation pumps & solenoid valves (`ValveActuatorAdapter` /
  `SwitchActuatorAdapter`):** In an **Irrigation zone** subentry, assign a
  dedicated `switch.*` pump or `valve.*` solenoid/motorized valve per zone (`0 s`
  write-rate-limit guard for crisp short pulses, supporting both binary
  open/close and proportional `SET_POSITION` valves). Link a **Pump power
  sensor** for `< 3 W` after `5 s` dry-run lockout and run-energy tracking. See
  [Irrigation Guide](./IRRIGATION.md).

## 9. Device-Level Fail-Safe Protection (When Home Assistant Is Offline)

KrautControl runs inside Home Assistant and can only evaluate sensors or send
shutoff commands while **both Home Assistant and your local device network**
(Zigbee, Thread/Matter, Wi-Fi/LAN) are online. During a Home Assistant restart,
OS update, host crash, or radio outage, smart plugs and relays normally **hold
their last physical state** — and after a mains power loss they boot into their
configured power-on recovery state.

Combine KrautControl's software guards (`P0`–`P4` safety stack, pulse
watchdogs, and restart catch-up) with simple **device-level fail-safes** so no
single actuator can cause flood, overheat, or crop damage while Home Assistant
is unavailable:

| Actuator Role | Power-On Recovery State | Recommended Hardware / Local Firmware Fail-Safe |
| --- | --- | --- |
| **Irrigation pump / solenoid valve** *(highest flood risk)* | **`OFF`** | Configure a **local auto-off countdown timer** directly on the smart plug or relay firmware (e.g. Shelly, ESPHome, Tasmota, or Zigbee plugs with onboard timers) set slightly above your longest watering pulse (`~1.5×–2×` pulse duration, or `5–10 s` above **Max pulse watchdog**). Use a **normally-closed (`NC`)** valve for gravity-fed lines and bind a local leak shutoff where supported. |
| **Heater & humidifier** | **`OFF`** | Use appliances with a **built-in overheat thermostat or humidistat ceiling** set slightly above tent targets (for example `+2–3 °C` above day target on heaters, or `+5–10% RH` above your phase ceiling on humidifiers) so the appliance halts locally if a relay stays energized. |
| **Grow light** *(flowering dark protection)* | **`OFF`** | Prefer a dark tent over interrupting a photoperiod flowering night or heating without exhaust after a power cut. For strict photoperiod flowering setups, consider a **local hardware schedule/timer backstop** (on-plug schedule or inline timer) aligned just outside KrautControl's lights-off window. |
| **Exhaust fan** | **`ON`** *(or safe fallback speed)* | Keep airflow moving if Home Assistant goes offline so heat, humidity, and odor cannot build up inside a sealed tent. On `0–10 V` / PWM / ESPHome controllers, configure a safe moderate default speed (`~30–50%`) when the control signal drops. |

- **Critical safety alerts & independent physical backup:** Import KrautControl's
  [Critical Safety Alerts blueprint](../blueprints/automation/kraut_control/critical_safety_alerts.yaml)
  (see [Automation Examples](./AUTOMATION_EXAMPLES.md)) for immediate
  notifications on emergency fire shutdowns, leaks, thermal shutoffs, flowering
  dark-period light leaks, and irrigation lockouts. Optionally couple
  Home Assistant smoke/heat detectors via `fire_detectors` (Options) or
  `room_fire_detectors` (Lung Room) as a supplementary HA-runtime `P0`
  all-loads-off layer — and always pair software guards with standalone physical
  safeguards: waterproof catch trays under pots and reservoirs, certified
  standalone EN 14604 / UL 217 smoke/heat alarms near the grow area, and local
  device-to-device leak cutoffs where your smart-plug hardware supports them.
