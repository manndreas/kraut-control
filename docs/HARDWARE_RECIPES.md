# Hardware Recipes & Tested Brand Setups

KrautControl is **100% brand-agnostic**: instead of maintaining fragile
vendor-specific cloud drivers, it maps standard Home Assistant entity domains
(`light`, `fan`, `switch`, `number`, `select`, `humidifier`, `climate`, `valve`,
`cover`) onto a unified `DeviceBinding` model with reusable multi-entity
composite adapters (`AcInfinityUisAdapter`, `ModeGuardedAdapter`,
`SwitchedPowerAdapter`, and `RoomVentilationAdapter`).

Use the recipes below to connect popular grow hardware cleanly.

## 1. Dimmable Grow LEDs (SANlight, MeanWell, Mars Hydro, Spider Farmer, Lumatek)

### Option A — Single Dimmable Entity (`0–10 V` / PWM / Native Integration)

- **Setup (Step 2):** Select the dimmer `light.*` or `number.*` (`0–10 V`
  Shelly Plus 0–10 V Dimmer, ESPHome DAC/PWM output, or Zigbee/Matter dimmer)
  as **Grow light or dimmer**.
- **Driver cutoff protection:** Under **Configure → Control, Quiet Hours,
  Expert Offsets & Dashboard**, set **Minimum LED dim percentage** (default
  `10%`) to match your driver's flicker/cutoff floor.

### Option B — Dimmer + Mains Relay / Smart Plug (`SwitchedPowerAdapter`)

Many MeanWell, SANlight, Mars Hydro, and Spider Farmer drivers draw standby
power or glow faintly when a `0–10 V` dimmer outputs `0 V`, risking light-leak
stress during flowering dark periods.

- **Setup (Step 2):**
  1. Select your dimmer (`light.*`, `number.*`, or stepped `select.*`) as
     **Grow light or dimmer**.
  2. Expand **Advanced: Grow-light controller mode & power switch** and select
     the upstream smart plug / relay (`switch.*`) — and, if applicable, an
     external controller mode `select.*`.
- **Behavior:** KrautControl energizes the smart plug *before* ramping the
  dimmer on, and cuts the smart plug completely to `0 W` during every dark
  period.
- **Bonus:** Link the smart plug's wattage sensor under **Configure → Auxiliary
  Sensors, Power Monitoring & AI Check → Power monitoring & Lux conversion →
  Grow-light / tent power sensor** (or via a **Device Wiring** subentry) to
  enable automatic lamp-failure, stuck-relay, and run-energy (`kWh`) tracking.

## 2. AC Infinity UIS Controllers (Controller 69 Pro / AI+)

- **Setup (Step 2):**
  1. Select the exhaust port's `0–10` level entity (`number.*_on_power_level`) as
     **Exhaust fan or speed entity** and any `1..N` Cloudray circulation fan
     `number.*_on_power_level` entities under **Canopy circulation fan(s)**.
  2. **Automatic UIS mode discovery & same-device auto-grouping:** KrautControl
     automatically discovers each port's sibling mode `select.*` entity (`On` /
     `Off` / `Auto` / `VPD` / `Cycle` / `Schedule`) on the same Home Assistant
     device — and even if you accidentally select both a fan's speed `number.*`
     and its mode `select.*` or same-device power `switch.*` under **Canopy
     circulation fan(s)**, KrautControl auto-groups them by port/stem into one
     physical actuator and suppresses duplicate standalone controls. Explicit
     overrides under **Advanced: Exhaust controller mode, power switch &
     wattage** or a **Device Wiring** subentry take priority when set.
- **Cross-device wiring (`Device Wiring` subentry):** If a fan, light, heater,
  cooler, humidifier, dehumidifier, or irrigation pump is plugged into a
  *separate* smart plug (`switch.*`) or third-party power meter (`sensor.*`),
  add a **Device Wiring** subentry under **Settings → Devices & services →
  KrautControl** to attach `mode_select`, `power_switch`, `power_sensor`, and an
  optional display name directly to that physical actuator without creating an
  extra Home Assistant device.
- **Conflict guard:** If any UIS port (exhaust or circulation) is running an
  autonomous `Auto` / `VPD` / `Cycle` / `Schedule` loop, KrautControl flags a
  mode conflict on that exact mode entity and provides a 1-click Repair wizard
  to switch the port cleanly to `On`.

## 3. EC Inline Exhaust Fans & Smart-Plug Power Protection

- **ESPHome / Shelly `0–10 V` or PWM:** Expose the fan as a `fan.*` (preferred,
  with `percentage`) or `number.*` (`0–100%` or `0–10 V`) and select it as
  **Exhaust fan** in Step 2.
- **On/Off AC fan on a smart plug:** Works via `switch.*`, though continuous EC
  speed modulation gives much smoother Leaf-VPD stability and lower noise.
- **Automatic power-loss protection:** If an actuator is controlled by a smart
  plug that exposes a unique `device_class: power` sensor on the same Home
  Assistant device (or if **Exhaust power sensor** is explicitly linked in Step
  2), KrautControl automatically monitors commanded-on wattage with role-safe
  thresholds (`< 0.5 W` after `60 s` for EC exhaust/circulation/room fans so
  low-speed `1–3 W` fans never false-alarm; `< 0.3 W` after `90 s` for
  thermostatic heaters/coolers/room appliances) and raises `device_fault` plus
  an auto-clearing Repair notice on power loss (respecting startup grace, manual
  holds, and shared power strips).
- **Bedroom setups:** Enable **Quiet hours** under **Configure → Control, Quiet
  Hours, Expert Offsets & Dashboard** to cap exhaust and circulation noise
  overnight while preserving `P0`/`P1` thermal and mold overrides.

## 4. Humidifiers & Dehumidifiers (Trotec, Comfee, Midea, Meaco, Govee, Levoit, SwitchBot)

- **Native `humidifier.*` or `climate.*` entities:** Select directly in Step 3
  (**Tent humidifier** / **Tent dehumidifier**) or in a **Lung Room** subentry.
- **Simple appliance on a smart plug:** Set the appliance's physical dial to
  continuous/low target and plug it into a `switch.*` smart plug — KrautControl
  handles hysteresis, compressor `180 s` min on/off cycle guards, and
  dehumidifier heat-trap protection automatically.
- **Empty / full tank detection:** Link the smart plug's wattage sensor under
  **Configure → Auxiliary Sensors, Power Monitoring & AI Check → Power
  monitoring & Lux conversion** (**Humidifier power sensor** / **Dehumidifier
  power sensor**). If an active unit draws `< 2.5 W` after warm-up, KrautControl
  raises an auto-clearing **Empty appliance tank** notice.

## 5. Room Ventilation / HRV (Meltem, Zehnder, Vallox, Brink)

- **Lung Room subentry:** Select your room ventilation `select.*` (e.g. Meltem
  quick-mode presets), `fan.*`, or `number.*` entity as **Room ventilation**.
  For dual-fan units with an independent extract channel, also link **Secondary
  room extract fan**.
- **Bedroom comfort & quiet hours:** Set **Minimum room temperature** (e.g.
  `20 °C`) and **Maximum room temperature** (e.g. `22 °C`) in the Lung Room
  subentry so KrautControl never chills or overheats your bedroom during `P3`
  cooling, heating, or ventilation boosts. Expand **Lung-Room quiet hours** to
  cap overnight HRV/ERV speed (default `25%`, mapping to `low` on 4-step Meltem
  units), optionally pause noisy room dehumidifiers/ACs, and keep shading covers
  stationary overnight — while `P1` room mold alerts still override up to
  `100%`.
- **Standby behavior:** Choose **Release control** (default — stops sending
  commands when all tents enter Standby) or **Apply baseline ventilation
  state** (e.g. Meltem `low` or `25%`).

## 6. Native Home Assistant & `go2rtc` Tent Cameras

- **Up to 4 labeled cameras + WebRTC live view:** Select your primary Home
  Assistant `camera.*` or `image.*` entity under **Configure → Camera &
  Timelapse**, and optionally expand **Additional cameras (up to 3 extra)** to
  add up to 3 labeled secondary angles (up to 4 cameras per growbox). Switch
  **Dashboard camera view mode** to **Live stream** to use Home Assistant's
  built-in WebRTC/`go2rtc` streaming directly inside the dedicated
  `custom:kraut-control-camera-card` (with multi-camera tabs, flowering
  dark-period protection, recent photo strip, 7-day compare, and timelapse
  playback) — no third-party Marketplace camera card required.
- **RTSP / `go2rtc` cameras (live view + daily snapshots + timelapse + AI Grow
  Check):** Add a Home Assistant **Generic Camera** integration entry with Still
  Image URL `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` (or
  your camera's snapshot JPEG endpoint) and Stream Source URL
  `rtsp://<go2rtc-host>:8554/<stream_name>` (or the camera's RTSP URL), then
  select that entity as **Tent camera** (or one of the additional cameras).
  Using native HA camera entities ensures live WebRTC playback, daily lights-on
  snapshots, per-camera timelapse GIFs, and AI Grow Check image capture all
  work seamlessly from one source.

## 7. Climate Sensors & Curing Jar Hygrometers

- **Tent & Lung Room:** Any Zigbee, Thread, Matter, ESPHome, or BLE sensor with
  `device_class: temperature` / `humidity` (e.g. Aqara, Sonoff, SwitchBot,
  Govee, Ruuvi, SHT4x via ESPHome). Link 2–3 sensors for automatic fusion and
  median outlier rejection (`>= 3` probes).
- **Curing Jars / Grove Bags:** Compact BLE hygrometers (Govee H5074/H5075,
  Xiaomi LYWSD03MMC via BTHome, SwitchBot Meter) attached as **Curing Jar /
  Bag** subentries.
