# Growth Phases, Leaf VPD, and Coupled Physics

KrautControl regulates plant environment **100% locally and offline** using
deterministic **psychrometrics** and fixed safety priorities — with no cloud
service and no black-box AI in the control loop — rather than isolated
temperature and humidity rules that fight each other.

For deeper horticultural background and full worked equations, see the Field
Guide chapters
[03 — Light & Photosynthesis](./guide/en/03-light-and-photosynthesis.md),
[04 — Climate, VPD & Airflow](./guide/en/04-climate-vpd-and-airflow.md), and
[15 — Physics, Formulas & Control Theory](./guide/en/15-physics-formulas-and-control-theory.md),
as well as [Controls & Entities](./CONTROLS.md).

## Built-In Lifecycle Profiles

Growth phases are **never switched automatically**; advance phases manually when
plants are ready (optional per-run phase plans are strictly advisory).

| Phase | Photoperiod (`Photoperiod` / `Autoflower`) | Day Temp | Night Temp | Target RH | Hard Max RH | Min Dew-Point Spread | Target Leaf VPD | Target DLI (`mol/m²/d`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Propagation / Cloning** | `18/6` / `18–20h` | `24.5–26.0 °C` | `22.0–23.5 °C` | `63–66%`* | `68%`* | `0.5 °C` | `0.30–0.60 kPa` | `6–12` |
| **Seedling / Clone** | `18/6` / `18–20h` | `24.0–25.0 °C` | `21.5–22.5 °C` | `65–68%`* | `68%`* | `2.5 °C` | `0.40–0.80 kPa` | `12–18` |
| **Early Vegetative** | `18/6` / `18–20h` | `24.5–25.5 °C` | `21.0–22.0 °C` | `60–65%` | `68%` | `2.5 °C` | `0.80–1.00 kPa` | `20–30` |
| **Late Vegetative** | `18/6` / `18–20h` | `24.5–25.5 °C` | `20.5–21.5 °C` | `55–60%` | `65%` | `2.5 °C` | `0.90–1.20 kPa` | `30–40` |
| **Stretch / Transition** | `12/12` / unchanged | `24.0–25.0 °C` | `22.0–23.0 °C` | `52–58%` | `62%` | `3.0 °C` | `1.00–1.30 kPa` | `35–45` |
| **Early / Mid Flower** | `12/12` / unchanged | `24.0–25.0 °C` | `20.0–21.0 °C` | `48–52%` | `58%` | `3.0 °C` | `1.20–1.40 kPa` | `40–50` |
| **Late Flower / Ripening** | `12/12` / unchanged | `22.0–24.0 °C` | `18.0–20.0 °C` | `42–48%` | `52%` | `3.5 °C` | `1.30–1.60 kPa` | `35–45` |
| **Drying (`60/60`)** | `0/24` (Hard Lock) | `18.0–20.0 °C` | `18.0–20.0 °C` | `55–60%` | `62%` | `3.0 °C` | `0.75–1.05 kPa`† | — |
| **Curing / Standby** | `0/24` (Hard Lock)‡ | `17.0–21.0 °C` | `17.0–21.0 °C` | `58–62%` | `64%` | `3.0 °C` | — | — |

*\*Without an activated carbon filter or when **Propagation dome used** is
enabled in Options, **Propagation / Cloning** targets `75–85% RH` (`88%` hard
maximum, `0.5 °C` dew-point spread) and **Seedling / Clone** targets `65–72% RH`
(`75%` hard maximum). When **Activated carbon filter installed** is enabled
without a dome, **Propagation / Cloning** caps tent RH to `63–66%` (`68%` hard
maximum) and **Seedling / Clone** caps tent RH to `65–68%` (`68%` hard
maximum): above `~60% RH`, water vapor competes with organic odor molecules for
carbon micropores, and odor-adsorption capacity drops sharply above `68–70% RH`
(Rudisill et al., 1992). KrautControl also tracks quadratic humidity-weighted
filter wear above `60% RH` against an `8,000 h` service-life reference. Because
high humidity during clone rooting is physically expected, **Propagation /
Cloning** (and **Seedling / Clone**) with a propagation dome exempts capacitive
RH probes from the `saturated_rh` plausibility lockout while keeping `P1` mold
ceilings, jump, and flatline guards armed.*

*†Target Leaf VPD bands govern the active lights-on transpiration period; at
night stomata close, so `target_rh_pct`, dew-point spread, and hard RH ceilings
take priority. During `60/60` **Drying**, `0.75–1.05 kPa` represents 24/7
air/surface VPD.*

*‡In **Autopilot** and **Advisor** modes, **Curing** runs passive standby
monitoring (with grow lights locked off). Switching **Operating mode** to
**Manual** enables active room/tent conditioning during Curing while keeping
grow lights locked off.*

## Mother-Plant Mode (`run_type: mother`)

Dedicated vegetative mother tents do not follow a finite seed-to-harvest
timeline. Starting a run with `run_type: mother` (via the **Run & Maintenance**
card's **New run** confirmation bar or `kraut_control.start_new_run`) or
switching an active run via `kraut_control.update_run_metadata` puts that run
into perpetual vegetative mode:

- **Permanent vegetative targets:** Runs stay on vegetative `18/6` photoperiod
  and climate profiles (`early_veg` by default) with no planned run end.
- **No harvest or phase-plan deadlines:** Phase-plan timelines,
  `phase_plan_due` reminders, harvest readiness windows, and Run-Plan Calendar
  flip/harvest milestones are hidden and suppressed automatically.
- **30-day rolling energy rate:** Instead of projecting remaining days to
  harvest, the electricity forecast switches to a `rolling_30d` 30-day rolling
  cost model based on measured daily energy consumption.
- **Cuttings log & genetics lineage:** Log cutting batches in the Grow Journal
  with the `cuttings` preset tag and optional `cuttings_count` (`1–500`) to
  track cumulative cuttings taken per mother run, and link new clone runs back
  to their source mother growbox or custom mother label for full genetics
  lineage across cards and exported grow reports.

## Manual Target Mode (`operating_mode: manual`)

Alongside phase-driven **Autopilot**, **Manual (Targets)** lets you specify
direct climate targets live (without reloading or altering `phase_day`,
`flower_days`, photoperiod schedules, or irrigation profiles) while preserving
coupled Lung-Room psychrometrics, compressor cycle guards, and the full
`P0`–`P1` safety stack.

Because air temperature, relative humidity, and Leaf VPD share only **two
independent thermodynamic degrees of freedom**, **Manual target axes**
(`manual_target_mode`) selects one of five consistent combinations:

- **`temp_vpd` (Temperature + Leaf VPD):** Regulates temperature (`12.0–32.0 °C`,
  `±0.5 °C` band with a `12.0 °C` floor, plus optional `manual_night_temp_drop`
  of `0.0–8.0 °C`) and 24/7 VPD (`0.30–2.20 kPa`, `±0.10 kPa` band, smoothly
  converging to air VPD at night via the 15-minute stomatal ramp), deriving
  equivalent RH% analytically for smart humidifiers/dehumidifiers and coupled
  Lung-Room demand (`75%` hard RH ceiling, or `68%` with an activated carbon
  filter and no Propagation/Seedling dome).
- **`temp_rh` (Temperature + RH):** Classic climate-chamber control (`±0.5 °C`
  and `25–80% RH`, `±2% RH` band) without VPD steering, preserving tighter
  active-phase RH ceilings when the target fits below them while giving
  explicit higher RH targets at least `4%` headroom above the target band (and
  still enforcing active-phase dew-point and carbon-filter `68%` `P1`
  ceilings).
- **`vpd_only` (Leaf VPD only):** Floats with ambient temperature (only
  `P1 > 31.0 °C` / `P0 ≥ 43.0 °C` thermal protection engages cooling) while
  actively steering moisture to the 24/7 target VPD (`75%` hard ceiling, or
  `68%` with an activated carbon filter and no Propagation/Seedling dome).
- **`rh_only` (RH only):** Pure hygrostat control with coupled psychrometrics
  and ambient temperature floating within `P0`/`P1` thermal bounds.
- **`temp_only` (Temperature only):** Pure thermostat control with `P1`
  dew-point, active-phase *Botrytis*, and carbon-filter (`≤ 68% RH`) mold
  protection always armed.

## Grow-Light Intensity Modes & Automatic Lux-to-PPFD Conversion

When a dimmable or stepped grow light (`light.*`, `number.*`, or `select.*`) is
configured, KrautControl exposes **Light intensity mode** and **Maximum
grow-light intensity** (`10–100%`) as `EntityCategory.CONFIG` controls:

- **`manual_percent` (Fixed maximum — default):** Drives lights to the
  configured **Maximum grow-light intensity** outside sunrise/sunset ramps
  (`20 min` default), `P1` thermal dimming (`> 31.0 °C`), and opt-in `P3`
  heat-limited dimming.
- **`phase_preset` (Phase-based presets):** Automatically scales fixture output
  to the active phase's horticultural preset (capped by **Maximum grow-light
  intensity**): *Propagation / Cloning* `25%`, *Seedling* `35%`, *Early Veg*
  `55%`, *Late Veg* `75%`, *Stretch* `85%`, *Early / Mid Flower* `100%`, *Late
  Flower* `95%`, *Drying / Curing* `0%` (or a custom phase recipe's
  `target_light_intensity_pct`).
- **`ppfd_target` (Opt-in sensor-guided PPFD control):** Unlocked when a
  canopy PPFD/Lux sensor is linked. Whenever measured PPFD falls outside the
  active phase's target PPFD band `[low, high]`, KrautControl slews fixture
  output proportionally (`0.5–2.0%` per `30 s` tick) and holds steady once
  inside the band — strictly clamped to `[min_dim_percent, max_light_intensity]`
  and frozen during sunrise/sunset ramps, tending pauses, open-door periods,
  `P1` thermal dimming, missing-temperature derating, active `P3` heat-limited
  dimming, `Advisor` mode, or sensor occlusion (`0–10 µmol/m²/s` while already
  lit, which also flags `ppfd_sensor_occluded` on `device_fault`) so shadows or
  covered probes never cause light bleaching.
- **Automatic `lx → PPFD` conversion & DLI integration:** Daily Light Integral
  is integrated per tick via `DLI = PPFD × Hours_On × 0.0036` (Faust & Logan,
  2018) and resets cleanly at `lights_on_time` (or, when no light sensor is
  linked and an optional calibrated 100% `nominal_ppfd_umol` is configured in
  Options — disabled when left blank — scaled by fixture dim level). If a linked
  light sensor reports in `lx` (`device_class: illuminance`), KrautControl converts illuminance to
  `µmol/m²/s` using the configurable **Lux-to-PPFD conversion factor** (default
  `0.0185`). Because conversion factors depend on lamp spectrum (Thimijan &
  Heins, 1983) and photopic lux meters under-count `660 nm` deep red, `0.0185`
  matches modern **full-spectrum white + `660 nm` red grow LEDs** (`~0.017–0.019`,
  roughly `±10–20%` accuracy), whereas pure `3,500–4,000 K` white LEDs sit
  closer to `~0.0145–0.0155` and red-blue (“blurple”) or HPS fixtures require a
  spectrum-specific factor.

## Photoperiod vs. Autoflower Decoupling

When **Genetics** is set to **Autoflower**:

- Switching phases to *Stretch*, *Early Flower*, or *Late Flower* applies the
  flowering VPD, temperature, airflow, mold-guard, and substrate dryback targets
  while keeping your configured vegetative light cycle (`autoflower_hours_on`,
  default `18 h`, e.g., `18/6` or `20/4`).
- Target canopy PPFD scales automatically (`PPFD = DLI × 10⁶ / (Hours_On × 3600)`)
  so daily **DLI** stays within the healthy corridor despite longer light hours
  (for example, `40–50 mol/m²/d` in Early/Mid Flower corresponds to
  `926–1,157 µmol/m²/s` on `12/12` photoperiod vs. `617–772 µmol/m²/s` on `18/6`
  autoflower).
- Dark-period door light-leak alarms are suppressed during flowering, and the
  **Inspection light (10 min)** button remains available during dark hours
  (unlike photoperiod flowering, where both the UI button and the engine refuse
  it to protect the uninterrupted dark period). When shifting `lights_on_time`
  gradually via `kraut_control.shift_lights_on_time`, flowering nights never
  shrink below their full duration.

## Dynamic Day/Night Stomatal Leaf VPD & Core Psychrometrics

KrautControl's pure psychrometric engine (`engine/psychrometrics.py`) computes
saturation vapor pressure $e_s(T)$ and analytical dew point $T_d$ using the
Alduchov & Eskridge (1996) Magnus coefficients (`a = 0.61094 kPa`, `b = 17.625`,
`c = 243.04 °C`, relative error `< 0.4%` across `−40` to `+50 °C`), actual
vapor pressure $e_a = e_s(T_{\text{air}}) \cdot \text{RH} / 100$, stomatal Leaf
VPD $\max(0,\; e_s(T_{\text{leaf}}) - e_a)$, and ideal-gas water-vapor mass
density $\text{AH} = e_a \cdot 2166.74 / (T_{\text{air}} + 273.15)$ in `g/m³`
(Monteith & Unsworth, 2013). Condensation checks evaluate **leaf** dew-point
spread ($T_{\text{leaf}} - T_d$) because cooler transpiring leaf surfaces reach
dew point — and the free-water threshold that triggers *Botrytis cinerea*
germination (Williamson et al., 2007) — before bulk air does.

Leaf temperature depends on both radiative load and **active evaporative
transpiration** (Nelson & Bugbee, 2015; Grossiord et al., 2020): modern LEDs
emit far less downward longwave infrared radiation than HPS lamps (making
LED-lit leaves roughly `1.3 °C` cooler than under HPS at equal PPFD), and
well-watered, actively transpiring leaves under LEDs typically sit
`1.0–2.0 °C` below ambient air (KrautControl default: `−1.5 °C`). Under water
stress or stagnant airflow, however, reduced transpiration can warm leaves
toward — or above — ambient air. Once lights turn off, stomata close,
evaporative cooling subsides, and leaf temperature converges toward ambient air
(`~0.0 °C` offset).

- Without an IR sensor, KrautControl interpolates linearly across a **15-minute
  stomatal transition ramp** (`stomatal_ramp_minutes`) between **Day leaf
  offset** (`−1.5 °C`) and **Night leaf offset** (`0.0 °C`), preventing false
  nighttime low-VPD alarms and unnecessary overnight dehumidifier runs.
- With a physical **IR leaf temperature sensor**, readings are clamped within
  `T_air ± 5.0 °C` so a misaligned probe aimed at an LED heatsink or wet soil
  cannot corrupt VPD control.

## Multi-Probe Sensor Placement & Vertical Stratification

When multiple temperature or humidity probes are mounted inside a growbox, you
can assign each physical probe device under **Configure → Sensor Placement**
(`canopy`, `upper`, `lower`, `controller_probe`, `monitor_only`; existing
setups without explicit placements keep the default list-order rule where the
first probe is `canopy` and subsequent probes are `lower`). Readings outside
physical bounds (`[−40, +70] °C`, `[1, 100]% RH`) or stale (`> 60 min` in the
tent/Lung Room) drop out and flag `sensor_degraded`.

- **Two-stage placement-aware outlier filter:** Within each co-located
  placement group (`≥ 3` probes), readings deviating more than `±4.0 °C` or
  `±12.0% RH` from the group median (Leys et al., 2013) are rejected; with `2`
  probes or bimodal splits, all readings remain active while flagging
  `sensor_probe_spread` / `sensor_degraded`. Across `≥ 2` distinct vertical
  placements, wider cross-stratum bounds (`±10.0 °C` / `±30.0% RH`) preserve
  genuine vertical gradients while still catching a fallen or LED-touching
  probe.
- **Control channel (`P3`):** Applies the configured `fusion_strategy`
  (`average`, `canopy_priority` with `3.0 / 1.5 / 1.0` weights for
  `canopy / controller_probe / upper & lower`, or `worst_case` using maximum
  temp and RH) across active control probes.
- **Mold & dew-point channel (`P1`):** Always evaluates worst-case (highest RH
  and lowest temperature) across active `canopy` + `lower` probes (falling back
  to remaining control probes if neither exists) — never less conservative than
  the fused `P3` reading.
- **Thermal protection channel (`P1`/`P0`):** Evaluates the maximum of active
  `canopy` probes first so hot lamp-zone exhaust readings (`upper`) do not
  false-trip dimming, and falls back deterministically
  (`upper → controller_probe → lower`, never `monitor_only`) with
  `sensor_degraded` active if all canopy probes fail.
- **Monitor-only probes:** Strictly excluded from fusion, outlier rejection,
  safety guards, and unavailable-sensor faults; shown in charts and the
  *Devices & Control* sensor list only.
- **Vertical stratification (`|ΔT| > 3.0 °C` or `|ΔRH| > 10.0%`):** Compares
  top-vs-bottom group means (`upper` vs. `lower` → `canopy` vs. `lower` →
  `upper` vs. `canopy`), triggering a proportional, bounded `P3` circulation
  mixing boost (`+15..+30 pp` in `5%` steps within quiet-hour and Drying caps)
  and a post-warmup (`72 h`) Setup Advisor hint when persistent (`≥ 15%` of
  observed hours).

## 5-Tier Conflict Priority Stack & Anti-Windup

When environmental goals conflict (for example a warm, humid summer night where
a compressor dehumidifier adds sensible heat), KrautControl resolves trade-offs
deterministically. A lower tier can never override a higher tier:

1. **`P0` — Life, Property & Flood Safety:** Evaluated in strict internal
   precedence:
   - **Smoke / heat fire shutdown (`emergency_fire_shutdown`, highest `P0`
     priority):** When any linked growbox (`fire_detectors`) or coupled
     Lung-Room (`room_fire_detectors`) smoke, heat, or fire detector reports an
     alarm, KrautControl immediately latches an emergency shutdown and cuts
     **all** electrical and air-moving loads — grow lights, heaters, coolers,
     humidifiers, dehumidifiers, exhaust and circulation fans, irrigation
     pumps/valves (`locked_fire`), and coupled Lung-Room HRV/ERV ventilation
     and extract fans — so airflow does not feed oxygen to a fire or spread
     smoke, while holding automated shading covers in place. Cascaded across
     all growboxes sharing a triggered Lung Room, enforced even in **Standby**,
     **Curing**, and **Advisor** modes, persisted across Home Assistant
     restarts, and cleared only via explicit administrator acknowledgement
     after physical inspection.
   - **Water-leak lockout & irrigation pulse watchdog:** Turns off irrigation
     valves and inspection light on floor water leaks and latches
     `locked_pulse_watchdog` if a watering pulse overruns its safety ceiling.
   - **Critical thermal light shutoff:** Cuts grow lights at `≥ 43.0 °C`
     (latched with `3.0 °C` recovery hysteresis requiring `< 40.0 °C`), drives
     emergency max exhaust purge, and forces heaters, dehumidifiers, and
     humidifiers OFF.

   All `P0` OFF cutoffs bypass Standby, Advisor, tending, cycle guards, manual
   holds, and explicit actuator exclusions.
2. **`P1` — Crop-Loss & Mold Prevention:** Flowering dark-period light-leak
   guard, Lung-Room mold ceiling (`≤ 62% RH` default, `100%` HRV/ERV override),
   *Botrytis* dew-point and hard RH ceilings (including the `68% RH`
   carbon-filter ceiling when active), linear thermal light dimming
   (`> 31.0 °C`), missing canopy-temperature fail-safe (`70%` dimmable light
   cap / `60%` exhaust floor), curing jar burp alert (`≥ 64.0% RH` default),
   and irrigation daily-cap, `ΔVWC` response, and offline leak-sensor guards.
   Bypasses quiet hours, cycle guards, and manual holds.
3. **`P2` — Equipment & Filter Protection:** Compressor/relay `180 s` min-on
   and min-off cycle guards, psychrometric pre-dark purge, tending /
   maintenance / window-open pauses, empty-tank appliance shutoff (`< 2.5 W`
   after `90 s` settle), actuator power-loss watchdogs (lights, fans, heaters,
   coolers, and Lung-Room hardware), irrigation empty-reservoir/dry-run and
   VWC-sensor-loss guards, PPFD sensor occlusion (`≤ 10 µmol/m²/s`), inspection
   light (`15%`), tending odor negative-pressure floor, and LED
   `min_dim_percent` dead-zone floor.
4. **`P3` — Agronomic Optimization:** Leaf VPD band → Day/Night temperature →
   DLI curve → substrate dryback → opt-in heat-limited light trim, canopy
   circulation boosts & breeze variation, and `CO₂` fresh-air boosts.
5. **`P4` — Comfort & Energy Cascade:** Bedroom quiet hours (both tent fans and
   independent Lung-Room quiet hours capping HRV/ERV speed, optionally pausing
   noisy `P2`–`P4` room appliances, and suppressing automated shading cover
   movement), Lung-Room comfort temperature guardrails (`min_room_temp_c` /
   `max_room_temp_c`, default `16–26 °C`), optional odor negative-pressure
   baseline in Flower/Drying, and passive air exchange before active appliances.

> [!IMPORTANT]
> **Safety boundary for fire-detector coupling:** KrautControl's `P0` fire
> shutdown runs inside Home Assistant and is an **additional risk-mitigation
> layer only**. It cannot operate if Home Assistant, the network, or smart-plug
> radio links are down and is **never** a substitute for certified standalone
> smoke/heat detectors (EN 14604 / UL 217), RCD/GFCI and circuit-breaker
> electrical protection, or hardware-level cutoffs.

### Exhaust Authority, Dynamic PI Headroom & Anti-Windup

By comparing tent temperature and absolute humidity (`g/m³`) against the **Lung
Room** independently on each axis (`0.5 °C` and `0.5 g/m³` feasibility
deadbands), KrautControl tracks a unified exhaust-authority signal across tent
appliances, Lung-Room assist, and unmet-demand counters:

- **Dynamic PI headroom & conditional anti-windup:** Proportional gains
  (`16 %/°C` cooling/passive heating, `90 %/kPa` low VPD, `4 %/% RH`) combine
  with an integral term (`K_i = 2.0`) whose ceiling scales dynamically to usable
  fan headroom (`balance_cap − min_exhaust − P_eff`) with conditional-integration
  anti-windup (Åström & Rundqwist, 1989; Åström & Hägglund, 2006) so sustained
  moderate errors smoothly climb all the way to the fan cap instead of stalling
  in a dead zone below appliance staging thresholds.
- **Asymptotic gradient floor:** When intake air is still physically cooler
  (`> 0.5 °C`) or drier (`> 0.5 g/m³`) than the tent but within the asymptotic
  authority floor (`≤ 1.2 °C` or `≤ 0.6 g/m³`), KrautControl freezes PI integral
  windup while keeping the proportional fan response active (preventing
  minimum-speed limit cycling) and immediately escalates to tent appliances and
  Lung-Room assist.
- **Sustained fan saturation & manual holds:** When exhaust remains pinned at
  `≥ 95%` of `effective_fan_cap` for `3 minutes` (`180 s`, with release
  hysteresis below `90%`), during any `P0`/`P1` thermal or mold override, when
  `effective_fan_cap ≤ 0%`, or while a `P2`/`P3` user manual hold keeps exhaust
  below the requested speed (`> 1.0%` shortfall), KrautControl marks exhaust
  authority as used up and escalates to tent coolers/dehumidifiers and
  Lung-Room assist.
- **Tent appliance midpoint hysteresis & latched Lung-Room assist:** Tent
  coolers stage at exhausted cooling authority, `dry_cooling_constrained`, or
  `≥ 85%` of `effective_fan_cap`; tent dehumidifiers stage at exhausted drying
  authority, heat/moisture retention, `hot_intake_drying_constrained`, or
  `≥ 75%` cap. Once a tent cooler, heater, dehumidifier, or humidifier turns on
  at a band edge, it stays latched on until crossing the target band midpoint
  (with immediate override by safety, conflict, or empty-tank guards) so
  compressors and relays do not chatter at band edges. Likewise, Lung-Room
  cooling and dehumidification assist stay latched until the tent returns in
  band or the room reaches its target, and shared Lung-Room appliances enforce
  the same `180 s` min-on/min-off cycle protection (`P0`/`P1` bypass) as tent
  appliances.
- **Dynamic Lung-Room pre-cooling:** While tent exhaust authority is used up
  and the tent remains `≥ 0.3 °C` above target, the coupled Lung-Room cooling
  setpoint steps down smoothly (`0.5 °C / 10 min`, up to `−4.0 °C` below the
  active `temp_band.low − 1.5 °C` base), guided by a learned bounded
  `room_to_tent_gain` EMA (`0.30–1.00`, initial `0.75`), frozen if the room
  cooler is already at capacity (`≥ 30 min`) or a `≥ 0.5 °C` room drop produces
  no tent cooling, hard-floored by both `min_room_temp_c` and the room
  dew-point condensation margin (`dew_point + 2.5 °C`), and released slowly once
  the tent returns in band.
- **Day/night transition feed-forward:** For split day/night schedules, the
  effective temperature band interpolates linearly over `45 min` after
  lights-on and lights-off. After lights-on, tent and Lung-Room heating hold
  for `sunrise_ramp_minutes + 10 min` (and up to the warmup horizon if the
  learned 30-minute `lamp_warmup_rise_c` EMA projects reaching `day_temp.low`)
  unless canopy temperature drops more than `3.0 °C` below the active
  (interpolated) band floor or `1.0 °C` below `night_temp.low`. After
  lights-off, active tent and Lung-Room cooling hold for `30 min` (while passive
  exhaust stays active) unless canopy temperature exceeds the active
  (interpolated) band ceiling by more than `2.5 °C` or a `P0`/`P1` thermal
  override fires.
- **Psychrometric pre-dark purge:** During the pre-dark window (`20 min` default
  before lights-off), KrautControl projects current air to `night_temp.midpoint`
  at constant absolute humidity (aborted if the tent is cold,
  `T_tent < day_temp.low − 0.3 °C`). Whenever predicted night RH exceeds the
  effective night ceiling (`min(target_rh.high, effective_max_rh)` in RH modes,
  or the night VPD / mold ceiling in manual modes), humidification pauses
  immediately and dry-exhaust purging scales linearly from `min_exhaust` up to
  `70%` at `≥ 10%` predicted RH excess (capped by `effective_fan_cap` so quiet
  hours remain respected).
- **Smart dehumidifier heat-trap guard & cooler-as-dehumidifier:** Non-mold
  in-tent compressor dehumidification is blocked when canopy is in `P1` thermal
  override or projected waste heat would breach the band ceiling
  (`T_tent + 1.5 °C > temp_band.high + 0.8 °C`), unless mitigated by active
  heating demand, cool intake exhaust running `< 65%` of `effective_fan_cap`
  (leaving `> 35%` spare cooling headroom with unexhausted intake gradient and
  no manual hold), or the `30 min` post-lights-off cooldown. When truly
  heat-trapped, a configured tent cooler can assist dehumidification
  (`active_cooling_dehumidify`) while canopy temperature stays at least `0.5 °C`
  above `temp_band.low` (or `≥ 18.0 °C` when temperature is uncontrolled).
- **Drying `60/60` effort check & curing over-dry alert:** Drying equilibrium
  tracks passive holding inside the `55–62% RH` band with exhaust near baseline
  (`desired_exhaust ≤ min_exhaust + 10%` and `pi_integral ≤ 2.0`), soft-pausing
  brief moisture interventions for up to `15 min` (`900 s`, linear `1×` decay)
  before resetting, while `> 64% RH` resets immediately. Curing jars emit a `P3`
  `curing_jar_too_dry` hint below `55% RH` alongside `P1` burp alerts.
- **Additional `P3` climate levers & multi-tent arbitration:**
  - *Heat-limited light dimming (opt-in):* Disabled by default
    (`heat_limited_light_max_cut_pct = 0%`). When enabled (`1–20%`), smoothly
    reduces LED intensity (`≤ 2%/tick`, down to `min_dim_percent`) while cooling
    authority is exhausted and `temp_err ≥ 0.8 °C` (holding in `(0, 0.8 °C)` and
    releasing at `≤ 0 °C`), freezing the closed-loop PPFD controller while
    active and keeping `P1`/`P0` thermal protection unchanged.
  - *Circulation heat, stratification & breeze variation:* Canopy circulation
    ramps toward max speed on heat spikes when cooling authority is exhausted
    (`P3`, respecting quiet hours), on RH spikes (`> target_rh.high + 3%`), or
    on `P1` thermal/mold overrides; scales proportionally (`+15..+30 pp` in `5%`
    steps) on vertical stratification (`|ΔT| > 3.0 °C` or `|ΔRH| > 10.0%`); and
    optionally applies a deterministic `P3` unipolar sinusoidal wind-effect wave
    (`+0` to `+15` percentage points above base, `6 min` period, `5%` steps,
    variable/stepped fans only — never duty-cycling binary switches) via
    **Canopy breeze variation** while preserving the `20%` flowering
    anti-stagnation floor and `25%` Drying anti-case-hardening lock.
  - *Warm-intake passive heating:* When the Lung Room is warmer than a cold
    tent (`T_lung − 0.5 °C > T_tent`) without worsening high RH, exhaust
    modulates proportionally to warm the tent (`passive_exhaust_heating`) and
    stages the tent heater behind it when `T_lung ≥ temp_band.low + 0.5 °C`
    (while exhaust stays `< 75%` cap and `temp_err > −1.5 °C`).
  - *In-band VPD temperature headroom:* When temperature is inside the band
    (band width `≥ 0.4 °C`) and RH is acceptable, mild VPD deviations
    (`≤ 0.15 kPa`) gently lean on in-band temperature headroom
    (`vpd_thermal_headroom_heating` / `vpd_thermal_headroom_cooling`) before
    engaging humidifiers or dehumidifiers.
  - *Staged & AH-matched Lung-Room arbitration:* Room heating (staged behind a
    tent heater unless `temp_err ≤ −1.0 °C`) and humidification (staged unless
    blocked, `vpd_err ≥ 0.20 kPa`, or `rh_deficit ≥ 6%`) use error-driven heat
    setpoints and absolute-humidity-projected RH targets
    (`dehum ≤ max_room_rh_pct − 5%`, `hum ≤ max_room_rh_pct − 3%`), leverage free
    outdoor heat/moisture via HRV/ERV, apply room-wide cold-outdoor guards and
    losing-side ventilation boost filtering across tents, pick `min` (cooling
    and RH) / `max` (heating) same-direction setpoints and same-tier thermal
    error magnitude (`≥ 0.5 °C` difference) while preserving strict `P1`
    dominance and phase mold-sensitivity order (*Drying → Late Flower → Early
    Flower → Stretch → Curing → Late Veg → Early Veg → Seedling →
    Propagation*), and
    optionally trigger a gentle `P3` fresh-air HRV/ERV boost
    (`arbiter_co2_fresh_air_boost`, up to `50%`) on lights-on CO₂ depletion
    (`> 0` and `< 400 ppm`) or any-time high CO₂ (`> 1,200 ppm`).

### P3 Psychrometric Conflict Balancing & Nighttime Stomatal Control

Inside **`P3` (`Agronomic Optimization`)**, KrautControl resolves coupled
temperature-vs-humidity trade-offs automatically using live psychrometrics
while keeping **`P0` / `P1` safety tiers** (`≥ 43.0 °C` shutoff, `> 31.0 °C`
thermal light dimming, and mold / dew-point ceilings) unconditional:

- **Warm & dry (`cooling_vs_humidifying`):** When a tent is warmer than its
  target band while Leaf VPD is too high (too dry), KrautControl tests a
  constant-AH/T air-mixing step (`25%` mix fraction) to check whether Lung-Room
  intake improves both temperature and Leaf VPD (e.g., cool, moist basement air
  → full passive cooling) or strips moisture (dry room air → balanced `P3`
  exhaust scaled and capped by the relative thermal vs. VPD urgency share with
  PI anti-windup). In-tent humidifiers stay active up to moderate exhaust
  (`max(min_exhaust + 35%, 65% of effective_fan_cap)` with a `5%` hysteresis
  band down to `min_exhaust + 15%` to leverage evaporative cooling) before
  pausing with `humidifier_suspended_for_exhaust`. In the Lung Room,
  closed-loop cooling (`room_climate` AC and `shading_covers` at outdoor
  `≥ 24.0 °C`) is requested early while keeping room ventilation throttled;
  without room AC, HRV / ERV ventilation blends smoothly toward a balanced
  middle speed (`60%` of span once cooling share `≥ 0.35`) instead of jumping
  directly from minimum to `P1` maximum.
- **Cold & humid (`heating_vs_dehumidifying`):** When a cool tent needs heat
  and dehumidification below `P1` mold ceilings, exhaust avoids locking out
  warmer, drier Lung-Room air, freezes PI integral while retaining heat, and
  allows an in-tent compressor dehumidifier to run synergistically (drying and
  warming simultaneously). If RH is already at or below `target_rh_pct.high`,
  low VPD caused purely by cold air does not trigger unnecessary drying.
- **Warm & humid (`dehumidifying_heat_trap` / `drying_vs_hot_intake`):** When
  compressor waste heat would overheat the tent, the in-tent dehumidifier
  reports `dehumidifier_heat_trap_guard` explicitly and delegates drying to the
  Lung Room (or a configured tent cooler via `active_cooling_dehumidify`); when
  Lung-Room intake is drier yet hotter than the tent in `P3`, drying exhaust is
  balanced against heat gain until `P1` mold guard requires full purging.
- **Nighttime stomatal VPD decoupling:** During dark periods of vegetative and
  flowering phases (when plant stomata close), moisture control and stability
  scoring follow `target_rh_pct`, dew-point spread, and hard RH ceilings rather
  than chasing daytime transpiration VPD bands (`DRYING` retains `24/7` surface
  VPD, and `manual` VPD modes retain `24/7` VPD smoothly converging to air VPD
  via the 15-minute stomatal ramp).
- **Dashboard & Setup Advisor transparency:** Active conflicts surface as a
  discrete, Recorder-clean `climate_conflict` attribute and calm informational
  chip on `kraut-control-status-card` and `kraut-control-overview-card`, while
  Setup Advisor tracks saturated humidifier/cooler and conflict hours to detect
  capacity bottlenecks even when appliances are already installed.

### Lung-Room Heat/Enthalpy Recovery (HRV / ERV) & Odor Negative Pressure

For central room ventilation (such as Meltem M-WRG-II units), the Lung Room
subentry lets you select the heat-exchanger type (`ventilation_recovery_type`):

- **`none` (Direct exhaust / no heat recovery):** Full outdoor temperature and
  moisture exchange (`η_T = 0%`, `η_H = 0%`, `0.5 °C` / `0.5 g/m³` deadbands).
  Supports passive summer night cooling when outdoor air is cooler (including
  with a temperature-only outdoor `sensor.*` binding), and pauses winter boosts
  if outdoor air would chill the room at or below `min_room_temp_c`. Pair a
  temperature-only outdoor `sensor.*` with the optional **Outdoor humidity
  sensor** (or use a `weather.*` entity) to also unlock absolute-humidity
  (`g/m³`) outdoor dehumidification boosts.
- **`heat_recovery` (HRV):** Models post-exchanger supply air at
  `~88%` thermal recovery and `0%` moisture recovery
  ($T_{\text{eff}} = T_{\text{out}} + 0.88 \cdot (T_{\text{room}} - T_{\text{out}})$).
  Allows dry winter air to dehumidify the room safely without false cold-air
  lockouts — blocking only at deep frost (`≤ −5.0 °C`, bypassed on acute `P1`
  room mold breach) or unheated chill (`≤ min_room_temp_c − 1.5 °C`) — derives
  residual cooling/heating when the effective post-exchanger delta reaches
  `≥ 1.5 °C`, and supports an opt-in **Summer bypass** toggle
  (`ventilation_summer_bypass`) for units that bypass the core on cool nights
  (`10.0 °C ≤ T_out < T_room` while `T_room ≥ 22.0 °C`) to deliver full passive
  cooling.
- **`enthalpy` (ERV):** Models `~82%` thermal recovery and `~58%` moisture
  recovery ($\text{AH}_{\text{eff}} = \text{AH}_{\text{out}} + 0.58 \cdot (\text{AH}_{\text{room}} - \text{AH}_{\text{out}})$),
  reflecting reduced outdoor drying capacity so an active room dehumidifier
  assists earlier when needed (also supports residual `≥ 1.5 °C` cooling/heating,
  the `≤ −5.0 °C` frost shutoff, and the optional **Summer bypass** toggle).

When separate supply and extract fan entities are configured, you can optionally
enable **Odor negative pressure** (`+5%` to `+20%` extract surplus over supply,
default `+10%`). It activates automatically **only during Early Flower, Late
Flower, and Drying** (preserving balanced HRV efficiency in Seedling/Veg) and
never exceeds quiet-hours or max-speed ceilings.

> **Safety Warning:** Never enable negative-pressure imbalance in rooms with
> open fireplaces, wood stoves, or room-air-dependent gas heaters (risk of
> hazardous flue-gas backdraft).

## Scientific References

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation
  of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609.
  DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450%281996%29035%3C0601:IMFAOS%3E2.0.CO;2).
- Monteith, J. L., & Unsworth, M. H. (2013). *Principles of Environmental
  Physics: Plants, Animals, and the Atmosphere* (4th ed.). Academic Press. ISBN:
  `978-0-12-386910-4`.
- Nelson, J. A., & Bugbee, B. (2015). *Analysis of Environmental Effects on Leaf
  Temperature under Sunlight, High Pressure Sodium and Light Emitting Diodes*.
  PLOS ONE, 10(10), e0138930.
  DOI: [10.1371/journal.pone.0138930](https://doi.org/10.1371/journal.pone.0138930).
- Grossiord, C., Buckley, T. N., Cernusak, L. A., Novick, K. A., Poulter, B.,
  Siegwolf, R. T. W., Sperry, J. S., & McDowell, N. G. (2020). *Plant responses
  to rising vapor pressure deficit*. New Phytologist, 226(6), 1550–1566.
  DOI: [10.1111/nph.16485](https://doi.org/10.1111/nph.16485).
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of
  hydrocarbons and water on BPL activated carbon*. Industrial & Engineering
  Chemistry Research, 31(4), 1122–1130.
  DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022).
- Williamson, B., Tudzynski, B., Tudzynski, P., & van Kan, J. A. L. (2007).
  *Botrytis cinerea: the cause of grey mould disease*. Molecular Plant
  Pathology, 8(5), 561–580.
  DOI: [10.1111/j.1364-3703.2007.00417.x](https://doi.org/10.1111/j.1364-3703.2007.00417.x).
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and
  High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257.
  DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18).
- Thimijan, R. W., & Heins, R. D. (1983). *Photometric, Radiometric, and Quantum
  Light Units of Measure: A Review of Procedures for Interconversion*.
  HortScience, 18(6), 818–822.
  DOI: [10.21273/HORTSCI.18.6.818](https://doi.org/10.21273/HORTSCI.18.6.818).
- Leys, C., Ley, C., Klein, O., Bernard, P., & Licata, L. (2013). *Detecting
  outliers: Do not use standard deviation around the mean, use absolute
  deviation around the median*. Journal of Experimental Social Psychology,
  49(4), 764–766.
  DOI: [10.1016/j.jesp.2013.03.013](https://doi.org/10.1016/j.jesp.2013.03.013).
- Åström, K. J., & Rundqwist, L. (1989). *Integrator Windup and How to Avoid
  It*. Proceedings of the 1989 American Control Conference, 1693–1698.
  DOI: [10.23919/ACC.1989.4790464](https://doi.org/10.23919/ACC.1989.4790464).
- Åström, K. J., & Hägglund, T. (2006). *Advanced PID Control*. ISA. ISBN:
  `978-1-55617-942-6`.
