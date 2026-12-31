# Modular Irrigation & Substrate Crop Steering

Irrigation controls and sensors remain completely hidden unless you add one or
more **Irrigation Zone** subentries to a growbox (`1..N` zones per tent).

For substrate selection, pot sizing, watering technique, and nutrient/pH/EC
fundamentals, see the Field Guide chapters
[05 — Substrates & Root Zone](./guide/en/05-substrates-and-root-zone.md) and
[06 — Nutrients, pH & EC](./guide/en/06-nutrients-ph-and-ec.md).

## Substrate Presets

| Preset | Veg VWC Band | Flower VWC Band | Pulse* / Soak | Post-Lights-On Delay | Pre-Lights-Off Cutoff | `ΔVWC` Watchdog |
| --- | --- | --- | --- | --- | --- | --- |
| **Standard Soil / Peat Mix** | `38–62%` | `32–58%` | `20 s` / `5 min` | `30 min` | `120 min` | `≥ 1.5%` within `3` pulses |
| **Living Soil / Organic Bed** | `48–60%` | `45–56%` | `15 s` / `8 min` | `30 min` | `150 min` | `≥ 1.0%` within `3` pulses |
| **Coco / Rockwool** | `50–68%` | `35–62%` | `12 s` / `4 min` | `90 min` | `180 min` | `≥ 2.0%` within `2` pulses |

*\*The preset pulse durations (`20 s` / `15 s` / `12 s`) are horticultural
reference targets (surfaced as Field Guide hints); each zone's actual shot
duration is configured via `pulse_seconds` (default `20 s`, range `1–600 s`),
while VWC bands (Veg band for **Propagation / Cloning** through **Late Veg**;
Flower band for **Stretch**, **Early Flower**, and **Late Flower**), soak
pauses, daytime crop-steering windows, and `ΔVWC` watchdog thresholds are
enforced directly by the selected substrate preset.*

- **Root oxygenation & Pulse & Soak physics:** Because oxygen diffuses roughly
  `10,000×` slower through water than through air (Drew, 1997; Marschner, 2012),
  applying short pulses separated by soak pauses preserves `15–30%` air-filled
  porosity (Raviv et al., 2019), lets moisture wick evenly across the root ball,
  and prevents channeling or hypoxia.
- **Living Soil / Organic Bed:** Maintains a narrow moisture band so organic
  peat never turns hydrophobic and beneficial soil biology stays active (water
  without runoff).
- **Coco / Rockwool:** Enforces a `90 min` post-sunrise ramp delay and `180 min`
  pre-sunset cutoff to steer overnight root-zone dryback and curb nocturnal RH
  spikes. Because raw coconut coir carries high cation-exchange capacity
  (`~32–95 cmol(+)/kg`) loaded with native `K⁺` and `Na⁺` that strips `Ca²⁺` and
  `Mg²⁺` from feed solution (Abad et al., 2002), always use pre-washed,
  Ca/Mg-buffered coco.
- **Evidence-based dryback steering:** Controlled late-flower drought stress
  (down to `−1.5 MPa` leaf water potential in week `7`) increased major
  active-compound concentrations (`+12–13%`) without yield loss in one controlled
  trial (Caplan et al., 2019), whereas newer indoor trials show that **moderate,
  repeatable drybacks** save water while preserving flower and active-compound
  yields — while severe drought down to visible wilting impairs photosynthesis
  and delivers no agronomic gain (Massuela et al., 2026). Aim for moderate
  drybacks rather than wilting stress.
- **Probe calibration, EC drift & Per-Zone Custom VWC Band Overrides:** Budget
  low-frequency capacitive soil probes often report relative `%` rather than
  calibrated `VWC (%)` and overestimate moisture as substrate EC climbs
  (Thompson et al., 2007). Actual drained field capacity also varies sharply by
  medium and container (`75–85%` in rockwool vs. `50–60%` in airy `70/30`
  Coco/Perlite fabric pots). Measure your probe `30 min` after a full saturation
  soak and — if the preset upper bound sits above your medium's real field
  capacity — set both `custom_vwc_low_pct` and `custom_vwc_high_pct` (`5–95%`,
  at least `3%` spread) inside the zone's **Custom VWC band (optional)** section
  so pulses do not drain out the bottom and trip the `ΔVWC` watchdog. When set,
  the custom corridor overrides the substrate preset across both Veg and Flower;
  leave both fields blank to follow the phase-aware substrate preset
  automatically. Overridden zones display **Custom `low–high%`** directly on the
  Irrigation card gauge.
  *(In substrateless DWC/RDWC water culture, skip pulse valves and use
  KrautControl's read-only reservoir EC, pH, and water-temperature monitoring
  instead.)*

## Multi-Plant Topologies

One growbox supports `1..N` independent Irrigation Zone subentries, each with
its own state machine, daily runtime cap, and `ΔVWC` watchdog. To prevent two
controllers from fighting over the same relay, KrautControl enforces a
**duplicate-actuator guard** across all actuator slots on all growboxes (tent,
Lung-Room, and other irrigation zones): each zone must bind a dedicated
`switch.*` or `valve.*` pump or solenoid valve entity.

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
  sequential zone queue is planned for a future release and is not yet
  supported — do not assign the same pump switch to multiple zones.

## Operating Modes, Defaults & Phase Guards

1. **Schedule / Interval Mode (`interval`, no soil probe required):**
   Waters every `interval_hours` (default `24 h`, range `1–168 h`) for
   `pulse_seconds` (default `20 s`, range `1–600 s`), strictly guarded by the
   daytime crop-steering window so plants are never watered in the dark.
2. **Soil-Moisture Autopilot (`moisture_autopilot`, *Pulse & Soak*, requires
   `soil_moisture_sensor`):**
   Waits until substrate moisture drops to or below the active lower dryback
   target (`vwc_band.low`), then applies short pulses separated by preset soak
   pauses inside the daytime crop-steering window until the upper target VWC
   (`vwc_band.high`) is reached — preventing channeling and runoff overflow.

Default safety caps per zone are `max_pulse_watchdog_seconds: 60 s` (`5–900 s`)
and `daily_max_seconds: 180 s` (`5–3600 s`), both configurable per subentry
(validated so `max_pulse_watchdog_seconds` and `daily_max_seconds` are never
smaller than `pulse_seconds`).

- **Daytime crop-steering window (`dark_window_blocked`):** Both `interval` and
  `moisture_autopilot` start automatic pulses only while lights are on and
  within `[post_lights_on_delay, lights_off − pre_lights_off_cutoff]` for the
  selected substrate preset (continuously open under `24/0` lighting). When a
  schedule or dryback trigger is due outside that window, the zone reports
  `dark_window_blocked` and waits for the next eligible daytime window (resolved
  DST-safely across clock changes and gradual lights-on shifts).
- **Post-harvest pause (`standby`):** Automatic watering is paused (`standby`)
  during **Drying (`60/60`)** and **Curing**; explicit confirmation-guarded
  **Water now** pulses remain available unless the growbox is in **Advisor**
  mode.
- **Growbox operating modes (`Autopilot`, `Manual`, `Advisor`, `Standby`):**
  Automatic schedules and *Pulse & Soak* cycles run in both **Autopilot** and
  **Manual** growbox operating modes (growbox **Manual** mode overrides climate
  targets while keeping active automation enabled). Neither **Advisor** nor
  **Standby** starts automatic watering (only immediate shutoffs for any
  KrautControl-started pulse interrupted by a mode switch and safety lockouts
  are dispatched). **Advisor** mode is strictly read-only — it never dispatches
  `turn_on` commands, refuses manual **Water now** pulses, and instead surfaces
  localized watering recommendations on the Irrigation card (plus a
  `water_manually` live action hint when a zone dries below `vwc_band.low`).
  **Standby** still allows explicit confirmation-guarded **Water now** pulses.
- **Fail-safe leak, float & soil-moisture sensor supervision:** If a floor
  `leak_sensor` is configured and currently `unavailable` or `unknown`,
  KrautControl blocks **both automatic and manual (`Water now`) watering** at
  `P1` (`leak_sensor_unavailable`) and aborts any active pulse until the sensor
  comes back online (without overwriting an already-latched
  `locked_empty_reservoir`). An `unavailable` or `unknown`
  `reservoir_empty_sensor` likewise fails closed by blocking manual **Water
  now** pulses and lockout resets. In **Soil-Moisture Autopilot (*Pulse &
  Soak*)** mode, if the linked VWC probe goes `unavailable`, `unknown`, stale
  (`> 60 min`), or out of `[0, 100]%` bounds, the zone switches to
  `sensor_unavailable` with a `P2` alert (`irrigation_vwc_sensor_unavailable`)
  rather than silently staying `idle`, preserving its soak timer and `ΔVWC`
  watchdog baseline while keeping manual **Water now** pulses available.

## Five-Layer Flood & Hardware Safety Interlocks

Every automatic and manual watering action is protected by five independent
irrigation layers evaluated below `P0` emergency fire shutdown in strict
`P0 → P1 → P2` safety precedence (`locked_fire` → `locked_leak` →
`locked_pulse_watchdog` → `locked_daily_cap` → `locked_no_moisture_response` →
`leak_sensor_unavailable` → `locked_empty_reservoir`):

1. **`P0` Floor Leak-Sensor Cutoff (`locked_leak`):** Any linked floor
   `leak_sensor` (`binary_sensor.*`, e.g., a `moisture` leak probe) immediately
   closes all valves/pumps and latches a lockout (paired with the `P1`
   `leak_sensor_unavailable` fail-safe whenever a configured leak sensor goes
   offline).
2. **`P2` Empty-Reservoir & Dry-Run Lockout (`locked_empty_reservoir`):**
   Triggered by a reservoir float switch (`reservoir_empty_sensor`) *or*
   abnormally low wattage on an optionally linked or device-discovered **Pump
   power sensor** (`pump_power_sensor`: `< 3 W` after a `5 s` startup grace
   period).
3. **`P0` Max-Pulse Runtime Watchdog (`locked_pulse_watchdog`):** Hard per-pulse
   cutoff (with a `5 s` monotonic completion grace so normal tick jitter does
   not false-trip) protecting against stuck relays or missed state updates.
4. **`P1` Reboot-Persisted Daily Runtime Cap (`locked_daily_cap`):** Stored
   atomically on disk (`Store`) before command dispatch so Home Assistant
   restarts never lose active pulse timestamps or reset the daily water budget,
   and continues accumulating runtime even if an external or stuck relay leaves
   the valve open. The daily runtime counter resets monotonically at local
   midnight, while a latched `locked_daily_cap` (like all safety lockouts)
   intentionally remains active across midnight until explicitly cleared after
   inspection.
5. **`P1` Closed-Loop `ΔVWC` Response Watchdog (`locked_no_moisture_response`):**
   If `N` pulse-and-soak cycles (`2` for Coco/Rockwool, `3` for Standard and
   Living Soil) fail to raise soil moisture by at least `min_delta_vwc_pct`
   (`1.0–2.0%`), KrautControl locks out the zone *before* the daily cap can be
   pumped onto the floor — catching dislodged drippers, kinked lines, or probes
   that slipped out of the pot. Pending unresponsive-pulse counts and their
   baseline are preserved across brief sensor dropouts and overnight dark-window
   cutoffs (capping the carried baseline by current VWC on the next morning so
   normal overnight dryback cannot trigger a false fault after a repair).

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
  (showing whether a live leak, empty tank, or offline safety sensor is still
  actively blocking reset) and **offline / paused pump-valve** warnings, plus
  localized **Advisor** actions
- Focus-managed inline confirmation bars (`Escape` cancels) guarding **Water
  now** (showing budget- or watchdog-capped pulse durations and
  Standby/Drying/Curing cautions) and **Reset lockout**, plus a visual Lovelace
  Card Picker config form

<picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-irrigation-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-irrigation-light.webp"><img alt="KrautControl Irrigation and Root-Zone dashboard card" src="./images/screenshots/dashboard-irrigation-dark.webp" width="560"></picture>

## Irrigation Zone Entities

Each Irrigation Zone subentry creates a child device with capability-gated
entities (status, lockout, bounded pulse, reset, daily runtime, and optional
soil moisture / reservoir telemetry). For the full entity list, categories, and
conditions, see
[Controls & Entities → Irrigation Zone Entities](./CONTROLS.md#irrigation-zone-entities-irrigation_zone-subentry-device).

## Manual Watering, Reservoir Telemetry & Lockout Reset

- **Water now (bounded pulse):** Executes a single pulse bounded by
  `pulse_seconds`, `max_pulse_watchdog_seconds`, and remaining
  `daily_max_seconds`, closing automatically via a sub-tick wakeup scheduled for
  the exact pulse end (and clearing any active Manual Hold on the pump/valve
  once persisted). Refused in read-only **Advisor** mode, during any latched
  lockout or live floor leak, while `leak_sensor` or `reservoir_empty_sensor` is
  active or `unavailable`/`unknown`, once the daily budget is exhausted, or
  while the linked pump/valve (or any wired `power_switch`/`mode_select` helper
  entity) is `unavailable` or paused in **Devices & control**. Explicit
  confirmation-guarded pulses remain permitted during **Standby**, **Drying**,
  **Curing**, and outside the daytime steering window.
- **Read-Only Reservoir Monitoring:** Optional EC (`mS/cm`), pH, and water
  temperature (`°C`) sensors expose live measurements plus an advisory `P2`
  **Reservoir EC/pH/temp drift** binary alert (`0.4–3.2 mS/cm`, `pH 5.4–6.8`,
  `16–24 °C`, without locking out irrigation or performing active dosing). Keep
  nutrient reservoirs near `18–22 °C` (`18–20 °C` in DWC/RDWC): below `16 °C`,
  active phosphorus and magnesium uptake slow sharply (Marschner, 2012), while
  above `24 °C`, dissolved oxygen drops as root oxygen demand rises and
  *Pythium* zoospores proliferate rapidly (Sutton et al., 2006).
- **Clearing a Lockout:** Inspect the tent, probes, and reservoir first, then
  use **Reset lockout** on the Irrigation & Root-Zone card, press **Reset
  irrigation lockout** on the zone device (available only while locked), or
  complete the interactive issue in **Settings → System → Repairs** (which also
  works while the entry is unloaded). Resetting fails closed while a floor leak
  is active, while `leak_sensor` is offline for `locked_leak`, or while
  `reservoir_empty_sensor` is active or offline for `locked_empty_reservoir`.
  Clearing `locked_daily_cap` zeroes today's accumulated runtime so the cap does
  not immediately re-trip; clearing any other lockout preserves today's actual
  runtime spent so far.

## Scientific References

- Raviv, M., Lieth, J. H., & Bar-Tal, A. (Eds.). (2019). *Soilless Culture:
  Theory and Practice* (2nd ed.). Academic Press.
- Drew, M. C. (1997). *Oxygen Deficiency and Root Metabolism: Injury and
  Acclimation Under Hypoxia and Anoxia*. Annual Review of Plant Physiology and
  Plant Molecular Biology, 48, 223–250.
  DOI: [10.1146/annurev.arplant.48.1.223](https://doi.org/10.1146/annurev.arplant.48.1.223).
- Abad, M., Noguera, P., Puchades, R., Maquieira, Á., & Noguera, V. (2002).
  *Physico-chemical and chemical properties of some coconut coir dusts for use as
  a peat substitute for containerised ornamental plants*. Bioresource
  Technology, 82(3), 241–245.
  DOI: [10.1016/S0960-8524(01)00189-4](https://doi.org/10.1016/S0960-8524%2801%2900189-4).
- Caplan, D., Dixon, M., & Zheng, Y. (2019). *Increasing Inflorescence Dry
  Weight and Ca…oid Content in Medical Ca…is Using Controlled Drought
  Stress*. HortScience, 54(5), 964–969.
  DOI: [10.21273/hortsci13510-18](https://doi.org/10.21273/hortsci13510-18).
- Massuela, D. C., Munz, S., Hartung, J., Pieters, A., Asch, F., &
  Graeff-Hönninger, S. (2026). *Less water, same buds: moderate drought as a
  water-saving strategy for indoor Ca…is*. Frontiers in Plant Science, 17,
  1930650.
  DOI: [10.3389/fpls.2026.1930650](https://doi.org/10.3389/fpls.2026.1930650).
- Thompson, R. B., Gallardo, M., Fernández, M. D., Valdez, L. C., &
  Martínez-Gaitán, C. (2007). *Salinity Effects on Soil Moisture Measurement
  Made with a Capacitance Sensor*. Soil Science Society of America Journal,
  71(6), 1647–1657.
  DOI: [10.2136/sssaj2006.0309](https://doi.org/10.2136/sssaj2006.0309).
- Sutton, J. C., Sopher, C. R., Owen-Going, T. N., Liu, W., Grodzinski, B.,
  Hall, J. C., & Benchimol, R. L. (2006). *Etiology and epidemiology of Pythium
  root rot in hydroponic crops: current knowledge and perspectives*. Summa
  Phytopathologica, 32(4), 307–321.
  DOI: [10.1590/S0100-54052006000400001](https://doi.org/10.1590/S0100-54052006000400001).
- Marschner, P. (Ed.). (2012). *Marschner's Mineral Nutrition of Higher Plants*
  (3rd ed.). Academic Press.
