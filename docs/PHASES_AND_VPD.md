# Growth Phases, Leaf VPD, and Coupled Physics

KrautControl regulates plant environment **100% locally and offline** using
deterministic **psychrometrics** and fixed safety priorities — with no cloud
service and no black-box AI in the control loop — rather than isolated
temperature and humidity rules that fight each other.

## Built-In Lifecycle Profiles

| Phase | Photoperiod (`Photoperiod` / `Autoflower`) | Day Temp | Night Temp | Target RH | Hard Max RH | Min Dew-Point Spread | Target Leaf VPD | Target DLI (`mol/m²/d`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `18/6` / `18–20h` | 24.0–25.0 °C | 21.5–22.5 °C | 65–68%* | 68%* | `2.5 °C` | `0.40–0.80 kPa` | `12–18` |
| **Early Vegetative** | `18/6` / `18–20h` | 24.5–25.5 °C | 21.0–22.0 °C | 60–65% | 68% | `2.5 °C` | `0.80–1.00 kPa` | `20–30` |
| **Late Vegetative** | `18/6` / `18–20h` | 24.5–25.5 °C | 20.5–21.5 °C | 55–60% | 65% | `2.5 °C` | `0.90–1.20 kPa` | `30–40` |
| **Stretch / Transition** | `12/12` / unchanged | 24.0–25.0 °C | 22.0–23.0 °C | 52–58% | 62% | `3.0 °C` | `1.00–1.30 kPa` | `35–45` |
| **Early / Mid Flower** | `12/12` / unchanged | 24.0–25.0 °C | 20.0–21.0 °C | 48–52% | 58% | `3.0 °C` | `1.20–1.40 kPa` | `40–50` |
| **Late Flower / Ripening** | `12/12` / unchanged | 22.0–24.0 °C | 18.0–20.0 °C | 42–48% | 52% | `3.5 °C` | `1.30–1.60 kPa` | `35–45` |
| **Drying (`60/60`)** | `0/24` (Hard Lock) | 18.0–20.0 °C | 18.0–20.0 °C | 55–60% | 62% | `3.0 °C` | `0.75–1.05 kPa`† | — |
| **Curing / Standby** | `0/24` (Off) | 17.0–21.0 °C | 17.0–21.0 °C | 58–62% | 64% | `3.0 °C` | — | — |

*\*Without a carbon filter or when **Propagation dome used** is enabled in
Options, Seedling RH targets `65–72%` (`75%` hard maximum). When **Activated
carbon filter installed** is enabled without a dome, Seedling RH is
automatically capped at `68%` so water vapor cannot saturate the carbon bed
prematurely.*

*†Target Leaf VPD bands apply to the active lights-on transpiration period; at
night stomata close, so dew-point spread and hard RH ceilings take priority.
During `60/60` **Drying**, `0.75–1.05 kPa` represents air/surface VPD.*

## Manual Target Mode (`operating_mode: manual`)

Alongside phase-driven **Autopilot**, **Manual (Targets)** lets you specify
direct climate targets live (without reloading or altering `phase_day`,
`flower_days`, photoperiod schedules, or irrigation profiles) while preserving
coupled Lung-Room psychrometrics, compressor cycle guards, and the full
`P0`–`P1` safety stack.

Because air temperature, relative humidity, and Leaf VPD share only **two
independent thermodynamic degrees of freedom**, **Manual target axes**
(`manual_target_mode`) selects one of five consistent combinations:

- **`temp_vpd` (Temperature + Leaf VPD):** Regulates temperature (`±0.5 °C`,
  plus optional `manual_night_temp_drop`) and 24/7 VPD (`±0.10 kPa`, smoothly
  converging to air VPD at night via the 15-minute stomatal ramp), deriving
  equivalent RH% analytically for smart humidifiers/dehumidifiers and coupled
  Lung-Room demand.
- **`temp_rh` (Temperature + RH):** Classic climate-chamber control (`±0.5 °C`
  and `±2% RH`) without VPD steering.
- **`vpd_only` (Leaf VPD only):** Floats with ambient temperature (only
  `P1 > 31 °C` / `P0 >= 43 °C` thermal protection engages cooling) while
  actively steering moisture to the target VPD.
- **`rh_only` (RH only):** Pure hygrostat control with coupled psychrometrics
  and ambient temperature floating within `P0`/`P1` thermal bounds.
- **`temp_only` (Temperature only):** Pure thermostat control with `P1`
  dew-point, active-phase Botrytis, and carbon-filter (`<= 68%` RH) mold
  protection always armed.

## Grow-Light Intensity Modes & Automatic Lux-to-PPFD Conversion

When a dimmable or stepped grow light (`light.*`, `number.*`, or `select.*`) is
configured, KrautControl exposes **Light intensity mode** and **Maximum
grow-light intensity** (`10–100%`) as `EntityCategory.CONFIG` controls:

- **`manual_percent` (Fixed maximum — default):** Drives lights to the
  configured **Maximum grow-light intensity** outside sunrise/sunset ramps and
  thermal dimming.
- **`phase_preset` (Phase-based presets):** Automatically scales fixture output
  to the active phase's horticultural preset (capped by **Maximum grow-light
  intensity**): *Seedling* `35%`, *Early Veg* `55%`, *Late Veg* `75%`,
  *Stretch* `85%`, *Early / Mid Flower* `100%`, *Late Flower* `95%`,
  *Drying / Curing* `0%` (or a custom phase recipe's `target_light_intensity_pct`).
- **`ppfd_target` (Opt-in sensor-guided PPFD control):** Unlocked when a
  canopy PPFD/Lux sensor is linked. Adjusts fixture output gradually (`<= 2%`
  per `30 s` tick) toward the active phase's target PPFD midpoint, strictly
  clamped to `[min_dim_percent, max_light_intensity]` and frozen during
  sunrise/sunset ramps, tending pauses, open-door periods, or sensor occlusion
  (`<= 10 µmol/m²/s` while lit, which also flags `ppfd_sensor_occluded` on
  `device_fault`) so shadows or covered probes never cause light bleaching.
- **Automatic `lx → PPFD` conversion:** If the linked light sensor reports in
  `lx` (`device_class: illuminance`), KrautControl automatically converts
  illuminance to `µmol/m²/s` using the configurable **Lux-to-PPFD conversion
  factor** (default `0.0185` for full-spectrum white LEDs) for both DLI
  integration and `ppfd_target` control.

## Photoperiod vs. Autoflower Decoupling

When **Genetics** is set to **Autoflower**:

- Switching phases to *Stretch*, *Early Flower*, or *Late Flower* applies the
  flowering VPD, temperature, airflow, mold-guard, and substrate dryback targets
  while keeping your configured vegetative light cycle (`18/6`, `20/4`, etc.).
- Target canopy PPFD is scaled automatically so daily **DLI** stays within the
  healthy corridor despite longer light hours.
- Dark-period door light-leak alarms are suppressed during flowering, and the
  **Inspection light (10 min)** button remains available during dark hours
  (unlike photoperiod flowering, where it is refused to protect the
  uninterrupted night).

## Dynamic Day/Night Stomatal Leaf VPD

Under LED fixtures, transpiring leaves cool roughly `1.5 °C` below ambient air
temperature during lights-on. Once lights turn off, plant **stomata close** and
leaf temperature converges toward ambient air (`~0.0 °C` offset).

- Without an IR sensor, KrautControl interpolates smoothly across a **15-minute
  stomatal transition ramp** between **Day leaf offset** (`−1.5 °C`) and **Night
  leaf offset** (`0.0 °C`), preventing false nighttime low-VPD alarms and
  unnecessary overnight dehumidifier runs.
- With a physical **IR leaf temperature sensor**, readings are clamped within
  `T_air ± 5.0 °C` so a misaligned sensor aimed at an LED heatsink or wet soil
  cannot corrupt VPD control.

## Multi-Probe Sensor Placement & Vertical Stratification

When multiple temperature or humidity probes are mounted inside a growbox, you
can assign each physical probe device under **Configure → Sensor Placement**
(`canopy`, `upper`, `lower`, `controller_probe`, `monitor_only`; existing
setups without explicit placements keep the default list-order rule where the
first probe is `canopy` and subsequent probes are `lower`):

- **Control channel (`P3`):** Applies the configured `fusion_strategy`
  (`average`, `canopy_priority` with `3.0 / 1.5 / 1.0` weights, or
  `worst_case`) across active control probes.
- **Mold & dew-point channel (`P1`):** Always evaluates worst-case (highest RH
  and lowest temperature) across active `canopy` + `lower` probes — never less
  conservative than the fused `P3` reading.
- **Thermal protection channel (`P1`/`P0`):** Evaluates `canopy` probes first
  so hot lamp-zone exhaust readings (`upper`) do not false-trip dimming, and
  falls back deterministically (`upper → controller_probe → lower`, never
  `monitor_only`) with `sensor_degraded` active if all canopy probes fail.
- **Monitor-only probes:** Strictly excluded from fusion, outlier rejection,
  safety guards, and unavailable-sensor fault spam; shown in charts and the
  *Devices & Control* sensor list only.
- **Vertical stratification (`ΔT > 3.0 °C` or `ΔRH > 10.0%`):** Triggers a
  proportional, bounded `P3` circulation mixing boost (`+15..+30 pp` in `5%`
  steps within quiet-hour and Drying caps) and a post-warmup Setup Advisor hint
  when persistent.

## 5-Tier Conflict Priority Stack & Anti-Windup

When environmental goals conflict (for example a warm, humid summer night where
a compressor dehumidifier adds sensible heat), KrautControl resolves trade-offs
deterministically:

1. **`P0` — Life, Property & Flood Safety:** Water-leak lockout, irrigation
   pulse watchdog, critical thermal light shutoff (`>= 43 °C`).
2. **`P1` — Crop-Loss & Mold Prevention:** Flowering dark-period guard,
   Lung-Room mold ceiling (`<= 62% RH`), Late-Flower & Drying *Botrytis*
   dew-point guard, linear thermal light dimming (`>= 31 °C`).
3. **`P2` — Equipment & Filter Protection:** Compressor min on/off cycle guards,
   irrigation `ΔVWC` & dry-run lockouts, actuator power-loss watchdogs (lights,
   exhaust/circulation fans, heaters, coolers, appliances, and Lung-Room
   hardware), odor negative-pressure floor, carbon-filter `68%` humidity cap,
   LED `min_dim_percent` dead-zone floor.
4. **`P3` — Agronomic Optimization:** Leaf VPD band → Day/Night temperature →
   DLI curve → substrate dryback.
5. **`P4` — Comfort & Energy Cascade:** Bedroom quiet hours (both tent fans and
   independent Lung-Room quiet hours capping HRV/ERV speed, optionally pausing
   noisy room appliances, and suppressing automated shading cover movement),
   Lung-Room comfort temperature guardrails (`min_room_temp_c` /
   `max_room_temp_c`), and passive air exchange before active appliances.

### Exhaust Authority, Dynamic PI Headroom & Anti-Windup

By comparing tent temperature and absolute humidity (`g/m³`) against the **Lung
Room**, KrautControl tracks a unified exhaust-authority signal across tent
appliances, Lung-Room assist, and unmet-demand counters:

- **Dynamic PI headroom:** The exhaust PI integral scales dynamically to the
  usable fan headroom (`effective_fan_cap - min_exhaust`) with
  conditional-integration anti-windup so sustained moderate errors smoothly
  climb all the way to the fan cap instead of stalling in a dead zone below
  appliance staging thresholds.
- **Asymptotic gradient floor:** When intake air is still physically cooler
  (`> 0.5 °C`) or drier (`> 0.5 g/m³`) than the tent but within the asymptotic
  floor (`<= 1.2 °C` or `<= 0.6 g/m³`), KrautControl freezes PI integral windup
  while keeping the proportional fan response active (preventing minimum-speed
  limit cycling) and immediately escalates to tent appliances and Lung-Room
  assist.
- **Sustained fan saturation & manual holds:** When exhaust remains pinned at
  `>= 95%` of its effective cap for `3 minutes` (`180 s`), during any `P0`/`P1`
  thermal or mold override, or while a user manual hold keeps exhaust below the
  requested speed, KrautControl marks exhaust authority as used up and
  escalates to tent coolers/dehumidifiers and Lung-Room assist.
- **Tent appliance midpoint hysteresis & latched Lung-Room assist:** Once a
  tent cooler, heater, dehumidifier, or humidifier turns on at the band edge,
  it stays latched on until crossing the target band midpoint (with immediate
  override by safety, conflict, or empty-tank guards) so compressors and relays
  do not chatter at band edges. Likewise, Lung-Room cooling and
  dehumidification assist stay latched until the tent returns in band or the
  room reaches its target, and shared Lung-Room appliances enforce the same
  `180 s` min-on/min-off cycle protection (`P0`/`P1` bypass) as tent
  appliances.
- **Dynamic Lung-Room pre-cooling:** While tent exhaust authority is used up
  and the tent remains `>= 0.3 °C` above target, the coupled Lung-Room cooling
  setpoint steps down smoothly (`0.5 °C / 10 min`, up to `−4.0 °C` below the
  `day_temp_low - 1.5 °C` base), hard-floored by both `lung_room_min_temp_c`
  and the room dew-point condensation margin (`dew_point + 2.5 °C`), then
  releases slowly once the tent returns in band.
- **Day/night transition feed-forward:** For split day/night schedules, the
  effective temperature band interpolates smoothly over `45 min` after
  lights-on and lights-off. After lights-on, tent and Lung-Room heating hold
  for `sunrise_ramp_minutes + 10 min` (plus a learned 30-minute lamp warming
  EMA `lamp_warmup_rise_c`) unless canopy temperature drops more than `3.0 °C`
  below the day floor or `1.0 °C` below the night floor. After lights-off,
  active tent and Lung-Room cooling hold for `30 min` (while passive exhaust
  stays active) unless canopy temperature exceeds the night ceiling by more
  than `2.5 °C` or a `P0`/`P1` thermal override fires.
- **Psychrometric pre-dark purge:** During the pre-dark window, KrautControl
  projects current air to `night_temp.midpoint` at constant absolute humidity;
  humidification pauses and dry-exhaust purging scales proportionally (up to
  `70%` at `>= 10%` predicted RH excess) only when predicted night RH exceeds
  `target_rh_pct.high` and the tent is not calling for heat.
- **Smart dehumidifier heat-trap guard & cooler-as-dehumidifier:** In-tent
  compressor dehumidification is allowed when heating is needed, when cool
  intake exhaust has `< 65%` spare headroom, or during the `30 min`
  post-lights-off cooldown. When truly heat-trapped, a configured tent cooler
  can assist dehumidification (`active_cooling_dehumidify`) while canopy
  temperature stays at least `0.5 °C` above the band floor.
- **Drying `60/60` effort check & curing over-dry alert:** Drying equilibrium
  tracks passive holding inside the aligned `55–62% RH` band with exhaust near
  baseline (soft-pausing brief moisture interventions up to `15 min` before
  resetting, while `> 64% RH` resets immediately). Curing jars emit a `P3`
  `curing_jar_too_dry` hint below `55% RH` alongside `P1` burp alerts.
- **Additional `P3` climate levers & multi-tent arbitration:**
  - *Heat-limited light dimming (opt-in):* Disabled by default
    (`heat_limited_light_max_cut_pct = 0%`). When enabled (`1–20%`), smoothly
    reduces LED intensity (`<= 2%/tick`, down to `min_dim_percent`) while
    cooling authority is exhausted and canopy temperature stays `>= 0.8 °C`
    above band, freezing the closed-loop PPFD controller while active and
    keeping `P1`/`P0` thermal protection unchanged.
  - *Circulation heat, stratification & breeze variation:* Canopy circulation
    ramps toward max speed on heat spikes when cooling authority is exhausted
    (`P3`, respecting quiet hours) or on `P1` thermal/mold overrides, scales
    proportionally (`+15..+30 pp` in `5%` steps) on vertical stratification
    (`ΔT > 3.0 °C` or `ΔRH > 10.0%`), and optionally applies a deterministic
    `P3` sinusoidal wind-effect wave (`±15%`, `6 min` period, `5%` steps,
    variable/stepped fans only — never duty-cycling binary switches) via
    **Canopy breeze variation** while preserving the `20%` flowering floor and
    Drying anti-case-hardening lock.
  - *Warm-intake passive heating:* When the Lung Room is warmer than a cold
    tent without worsening high RH, exhaust modulates proportionally to warm
    the tent (`passive_exhaust_heating`) and stages the tent heater behind it
    when room air can reach the target band.
  - *In-band VPD temperature headroom:* When temperature is inside the band and
    RH is acceptable, mild VPD deviations gently lean on the temperature band
    headroom (`vpd_thermal_headroom_heating` / `vpd_thermal_headroom_cooling`)
    before engaging humidifiers or dehumidifiers.
  - *Staged & AH-matched Lung-Room arbitration:* Room heating and
    humidification stage behind tent appliances, use error-driven heat
    setpoints and absolute-humidity-projected RH targets, leverage free outdoor
    heat/moisture via HRV/ERV, apply room-wide cold-outdoor guards and
    losing-side ventilation boost filtering across tents, pick `min`/`max`
    same-direction setpoints and same-tier thermal error magnitude
    (`>= 0.5 °C` difference) while preserving strict `P1` dominance, and
    optionally trigger a gentle `P3` fresh-air HRV/ERV boost
    (`arbiter_co2_fresh_air_boost`) on lights-on CO₂ depletion (`< 400 ppm`) or
    high CO₂ (`> 1200 ppm`).

### P3 Psychrometric Conflict Balancing & Nighttime Stomatal Control

Inside **`P3` (`Agronomic Optimization`)**, KrautControl resolves coupled
temperature-vs-humidity trade-offs automatically using live psychrometrics
while keeping **`P0` / `P1` safety tiers** (`>= 43 °C` shutoff, `> 31 °C`
thermal light dimming, and mold / dew-point ceilings) unconditional:

- **Warm & dry (`cooling_vs_humidifying`):** When a tent is warmer than its
  target band while Leaf VPD is too high (too dry), KrautControl checks whether
  mixing in Lung-Room intake air improves both temperature and Leaf VPD
  (e.g. cool, moist basement air → full passive cooling) or strips moisture
  (dry room air → balanced `P3` exhaust capped by the relative thermal vs. VPD
  urgency share with PI anti-windup). In-tent humidifiers stay active up to
  moderate exhaust (with a `5%` hysteresis band to leverage evaporative cooling)
  before pausing with an explicit `humidifier_suspended_for_exhaust` reason. In
  the Lung Room, closed-loop cooling (`room_climate` AC and `shading_covers`)
  is requested early while keeping room ventilation throttled; without room AC,
  HRV / ERV ventilation blends smoothly toward a balanced middle speed instead of
  jumping directly from minimum to `P1` maximum.
- **Cold & humid (`heating_vs_dehumidifying`):** When a cool tent needs heat
  and dehumidification below `P1` mold ceilings, exhaust avoids locking out
  warmer, drier Lung-Room air, freezes PI integral while retaining heat, and
  allows an in-tent compressor dehumidifier to run synergistically (drying and
  warming simultaneously). If RH is already at or below `target_rh_pct.high`,
  low VPD caused purely by cold air does not trigger unnecessary drying.
- **Warm & humid (`dehumidifying_heat_trap` / `drying_vs_hot_intake`):** When
  compressor waste heat would overheat the tent, the in-tent dehumidifier
  reports `dehumidifier_heat_trap_guard` explicitly and delegates drying to the
  Lung Room; when Lung-Room intake is drier yet hotter than the tent in `P3`,
  drying exhaust is balanced against heat gain until `P1` mold guard requires
  full purging.
- **Nighttime stomatal VPD decoupling:** During dark periods of vegetative and
  flowering phases (when plant stomata close), moisture control and stability
  scoring follow `target_rh_pct`, dew-point spread, and hard RH ceilings rather
  than chasing daytime transpiration VPD bands (`DRYING` retains `24/7` surface
  VPD).
- **Dashboard & Setup Advisor transparency:** Active conflicts surface as a
  discrete, Recorder-clean `climate_conflict` attribute and calm informational
  chip on `kraut-control-status-card` and `kraut-control-overview-card`, while
  Setup Advisor tracks saturated humidifier/cooler and conflict hours to detect
  capacity bottlenecks even when appliances are already installed.

### Lung-Room Heat/Enthalpy Recovery (HRV / ERV) & Odor Negative Pressure

For central room ventilation (such as Meltem M-WRG-II units), the Lung Room
subentry lets you select the heat-exchanger type (`ventilation_recovery_type`):

- **`none` (Direct exhaust / no heat recovery):** Full outdoor temperature and
  moisture exchange (`η_T = 0%`, `η_H = 0%`). Supports passive summer night
  cooling when outdoor air is cooler (including with a temperature-only outdoor
  `sensor.*` binding), and pauses winter boosts if outdoor air would chill the
  room below `min_room_temp_c`. Pair a temperature-only outdoor `sensor.*` with
  the optional **Outdoor humidity sensor** (or use a `weather.*` entity) to
  also unlock absolute-humidity (`g/m³`) outdoor dehumidification boosts.
- **`heat_recovery` (HRV):** Models post-exchanger supply air at
  `~88%` thermal recovery and `0%` moisture recovery
  ($T_{\text{eff}} = T_{\text{out}} + 0.88 \cdot (T_{\text{room}} - T_{\text{out}})$).
  Allows dry winter air to dehumidify the room safely without false cold-air
  lockouts (blocking only at deep frost `≤ −5 °C` or unheated chill), derives
  residual cooling when the effective post-exchanger drop reaches `>= 1.5 °C`,
  and supports an opt-in **Summer bypass** toggle
  (`ventilation_summer_bypass`) for units that bypass the core on cool nights
  (`>= 10 °C` outdoor) to deliver full passive cooling.
- **`enthalpy` (ERV):** Models `~82%` thermal recovery and `~58%` moisture
  recovery ($AH_{\text{eff}} = AH_{\text{out}} + 0.58 \cdot (AH_{\text{room}} - AH_{\text{out}})$),
  reflecting reduced outdoor drying capacity so an active room dehumidifier
  assists earlier when needed (also supports residual `>= 1.5 °C` cooling and
  the optional **Summer bypass** toggle).

When separate supply and extract fan entities are configured, you can optionally
enable **Odor negative pressure** (`+5%` to `+20%` extract surplus over supply,
default `+10%`). It activates automatically **only during Early Flower, Late
Flower, and Drying** (preserving balanced HRV efficiency in Seedling/Veg) and
never exceeds quiet-hours or max-speed ceilings.

> **Safety Warning:** Never enable negative-pressure imbalance in rooms with
> open fireplaces, wood stoves, or room-air-dependent gas heaters (risk of
> hazardous flue-gas backdraft).
