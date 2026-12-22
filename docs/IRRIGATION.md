# Modular Irrigation & Substrate Crop Steering

Irrigation controls and sensors remain completely hidden unless you add one or
more **Irrigation Zone** subentries to a growbox (`1..N` zones per tent).

## Substrate Presets

| Preset | Veg VWC Band | Flower VWC Band | Pulse / Soak | Post-Lights-On Delay | Pre-Lights-Off Cutoff | `ΔVWC` Watchdog |
| --- | --- | --- | --- | --- | --- | --- |
| **Standard Soil / Peat Mix** | `38–62%` | `32–58%` | `20 s` / `5 min` | `30 min` | `120 min` | `>= 1.5%` within `3` pulses |
| **Living Soil / Organic Bed** | `48–60%` | `45–56%` | `15 s` / `8 min` | `30 min` | `150 min` | `>= 1.0%` within `3` pulses |
| **Coco / Rockwool** | `50–68%` | `35–62%` | `12 s` / `4 min` | `90 min` | `180 min` | `>= 2.0%` within `2` pulses |

- **Living Soil / Organic Bed** maintains a narrow moisture band so organic
  soil never turns hydrophobic and beneficial soil biology stays active.
- **Coco / Rockwool** enforces post-sunrise ramp delay and pre-sunset cutoff to
  steer root-zone dryback between vegetative and generative phases.
- **Per-Zone Custom VWC Band Overrides:** Inside each Irrigation Zone's
  optional **Custom VWC band** section, you can set both `custom_vwc_low_pct`
  and `custom_vwc_high_pct` (`5–95%`, at least `3%` spread) to override the
  substrate preset across both Veg and Flower — ideal for differently
  calibrated capacitive probes, fabric vs. plastic pots, or mixed pot sizes
  sharing one growbox. Leave both fields blank to follow the phase-aware
  substrate preset automatically. The Irrigation card labels overridden zones
  with **Custom `low–high%`** directly on the VWC gauge.

## Multi-Plant Topologies

One growbox supports `1..N` independent Irrigation Zone subentries, each with
its own state machine, daily runtime cap, and `ΔVWC` watchdog. To prevent two
zone controllers from fighting over the same relay, KrautControl enforces a
**duplicate-actuator guard** across all irrigation zones on all growboxes: each
zone must bind a dedicated pump or solenoid valve entity.

- **Option A — Individual mini-pumps per pot (recommended for 2–4 plants):**
  Place one small submersible or peristaltic pump per pot inside a shared
  reservoir, each wired to its own smart plug or relay channel (`switch.*`).
  Every zone runs fully independently with its own substrate preset or custom
  VWC band, and all zones can still reference the same shared
  `reservoir_empty_sensor` and read-only `ec_sensor` / `ph_sensor` /
  `water_temp_sensor`.
- **Option B — Shared gravity / pressurized manifold + per-pot solenoid
  valves:** Feed a manifold from a gravity tank or pressure-regulated supply
  and assign one `valve.*` or `switch.*` solenoid valve per Irrigation Zone
  subentry. Each plant keeps independent pulse timing, VWC bands, and flood
  lockouts.
- **Shared master pump + solenoid manifold (planned):** Coordinating a single
  upstream pump switched together with `N` downstream solenoid valves via a
  sequential zone queue is tracked separately as `#5` Stage 3 and is not yet
  supported — do not assign the same pump switch to multiple zones.

## Operating Modes, Defaults & Phase Guards

1. **Schedule / Interval Mode (no soil probe required):**
   Waters every `interval_hours` (default `24 h`, range `1–168 h`) for
   `pulse_seconds` (default `20 s`, range `1–600 s`), strictly guarded by the
   daytime crop-steering window so plants are never watered in the dark.
2. **Soil-Moisture Autopilot (*Pulse & Soak*):**
   Waits until substrate moisture drops to the phase's lower dryback target,
   then applies short pulses separated by soak pauses until the upper target VWC
   is reached — preventing channeling and runoff overflow.

Default safety caps per zone are `max_pulse_watchdog_seconds: 60 s` (`5–900 s`)
and `daily_max_seconds: 180 s` (`5–3600 s`), both configurable per subentry.

- **Post-harvest lockout:** Automatic watering is paused (`standby`) during
  **Drying (`60/60`)** and **Curing**.
- **Advisor & Standby modes:** Automatic schedules and *Pulse & Soak* cycles do
  not start watering in **Advisor** or **Standby** modes (only immediate
  shutoffs for any KrautControl-started pulse interrupted by a mode switch and
  safety lockouts are dispatched). **Advisor** mode is strictly read-only and
  also refuses manual **Water now** pulses, whereas **Standby** still allows
  explicit confirmation-guarded **Water now** pulses.
- **Fail-safe leak & soil-moisture sensor supervision:** If a floor
  `leak_sensor` is configured and currently `unavailable` or `unknown`,
  automatic watering pauses safely (`leak_sensor_unavailable`) and aborts any
  active automatic pulse until the sensor comes back online. Likewise, in
  **Soil-Moisture Autopilot (*Pulse & Soak*)** mode, if the linked VWC probe
  goes `unavailable` or `unknown`, the zone switches to `sensor_unavailable`
  with a `P2` alert (`irrigation_vwc_sensor_unavailable`) rather than silently
  staying `idle`, preserving its `ΔVWC` watchdog baseline while keeping manual
  **Water now** pulses available.

## Five-Layer Flood & Hardware Safety Interlocks

Every automatic and manual watering action is protected by five independent
layers:

1. **`P0` Floor Leak-Sensor Cutoff (`locked_leak`):** Any linked `moisture` leak
   sensor immediately closes all valves/pumps and latches a lockout.
2. **Empty-Reservoir & Dry-Run Lockout (`locked_empty_reservoir`):** Triggered
   by a reservoir float switch (`reservoir_empty_sensor`) *or* abnormally low
   wattage on an optionally linked **Pump power sensor** (`pump_power_sensor`:
   `< 3 W` after `5 s` of pulsing).
3. **Max-Pulse Runtime Watchdog (`locked_pulse_watchdog`):** Hard per-pulse
   cutoff protecting against stuck relays or missed state updates.
4. **Reboot-Persisted Daily Runtime Cap (`locked_daily_cap`):** Stored atomically
   on disk (`Store`) so Home Assistant restarts never reset the daily water
   budget.
5. **Closed-Loop `ΔVWC` Response Watchdog (`locked_no_moisture_response`):** If
   `N` pulse-and-soak cycles fail to raise soil moisture by at least
   `min_delta_vwc_pct`, KrautControl locks out the zone *before* the daily cap
   can be pumped onto the floor — catching dislodged drippers, kinked lines, or
   probes that slipped out of the pot. Pending unresponsive-pulse counts and
   their baseline are preserved across both brief sensor dropouts and overnight
   dark-window cutoffs so a detached dripper cannot reset the watchdog nightly.

## Irrigation & Root-Zone Dashboard Card

As soon as one or more Irrigation Zones are configured on a growbox, the
built-in dashboard automatically renders the unified
**Irrigation & Root-Zone** card (`custom:kraut-control-irrigation-card`),
scaling cleanly across `1..N` zones with:

- Substrate-aware **VWC target-band gauges** showing live moisture, dryback
  status, mode-aware interactive tooltips, and phase-specific target corridors
- Clock-skew-safe live **pulse / soak countdowns**, daytime-window-aware
  **interval** forecasts, and daily runtime budget progress
- Clickable **Reservoir EC, pH, and water-temperature** chips with inline
  safe ranges when drifting
- Tier-1 **offline leak-sensor** and **Advisor** banners, per-zone **lockout**
  (showing whether a leak or empty tank is still actively blocking reset) and
  **offline / paused pump-valve** warnings, plus localized **Advisor** actions
- Focus-managed inline confirmation bars (`Escape` cancels) guarding **Water
  now** (showing budget- or watchdog-capped pulse durations and Standby/Drying
  cautions) and **Reset lockout**, plus a visual Lovelace Card Picker config form

<picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-irrigation-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-irrigation-light.png"><img alt="KrautControl Irrigation and Root-Zone dashboard card" src="./images/screenshots/dashboard-irrigation-dark.png" width="560"></picture>

## Irrigation Zone Entities

Each Irrigation Zone subentry creates a child device with capability-gated
entities (status, lockout, bounded pulse, reset, daily runtime, and optional
soil moisture / reservoir telemetry). For the full entity list, categories, and
conditions, see
[Controls & Entities → Irrigation Zone Entities](./CONTROLS.md#irrigation-zone-entities-irrigation_zone-subentry-device).

## Manual Watering, Reservoir Telemetry & Lockout Reset

- **Water now (bounded pulse):** Executes a single pulse bounded by both the
  pulse watchdog and remaining daily budget, closing automatically on the exact
  second.
- **Read-Only Reservoir Monitoring:** Optional EC (`mS/cm`), pH, and water
  temperature (`°C`) sensors expose live measurements plus a **Reservoir
  EC/pH/temp drift** binary alert (`0.4–3.2 mS/cm`, `pH 5.4–6.8`, `16–24 °C`).
- **Clearing a Lockout:** Inspect the tent, probes, and reservoir first, then
  press **Reset irrigation lockout** on the zone device or complete the
  interactive issue in **Settings → System → Repairs**.
