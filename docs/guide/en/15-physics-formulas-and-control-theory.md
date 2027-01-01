# 15 — Physics, Formulas & Control Theory (Under the Hood)

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/15-physik-formeln-und-regelungstechnik.md) · [← 14 Science vs. Bro-Science](./14-science-vs-bro-science.md)

**Reading time:** ~8 min · **Related tech docs:** [Phases & VPD](../../PHASES_AND_VPD.md) · [Engine Overview](../../dev/ENGINE_OVERVIEW.md)

Chapters `00–10` focus on practical decisions in front of your tent. This bonus chapter is for curious engineers, Home Assistant tinkerers, and data nerds who want to see the **exact equations, constants, and control algorithms** running inside KrautControl's pure Python engine. Every decision — from Leaf VPD, dew-point guards, and HRV/ERV balances to exhaust PI anti-windup, cycle guards, and thermal light dimming — runs **100% locally, offline, and deterministically**, with zero cloud dependencies and **no black-box AI in the control loop**.

> [!TIP]
> **Quick & Simple Summary**
>
> - **Pure physics instead of a black box:** Every control tick calculates exact actuator commands (`TickResult`) locally and reproducibly from sensor readings (`TickSnapshot`) — 100% offline with zero AI in the control loop.
> - **Absolute humidity (`g/m³`) beats `% RH`:** Only actual water mass per cubic meter tells you reliably whether Lung-Room air or HRV/ERV ventilation can physically dry your tent.
> - **Built-in protection against bad sensors & short-cycling:** A median filter rejects single rogue probes, exhaust PI control freezes at physical limits (anti-windup), and `3 min` minimum timers protect compressors and relays.
> - **Safety always wins (`P0`–`P4`):** Emergency fire, leak, or overheat shutoffs (`P0`) and mold or dark-period guards (`P1`) always override comfort targets, quiet hours, or manual holds.

## On This Page

- [Psychrometrics: Vapor Pressure, Leaf VPD & Dew Point](#psychrometrics-vapor-pressure-leaf-vpd--dew-point)
- [Absolute Humidity, Intake Feasibility, HRV/ERV & Night Spikes](#absolute-humidity-intake-feasibility-hrverv--night-spikes)
- [Carbon-Filter Humidity Wear Model](#carbon-filter-humidity-wear-model)
- [Light Physics: PPFD, DLI, Lux Conversion & Thermal Dimming](#light-physics-ppfd-dli-lux-conversion--thermal-dimming)
- [Multi-Sensor Fusion & Outlier Rejection](#multi-sensor-fusion--outlier-rejection)
- [PI Exhaust Control, Hysteresis, Circulation & Deterministic Priorities](#pi-exhaust-control-hysteresis-circulation--deterministic-priorities)
- [Scientific References](#scientific-references)

## Psychrometrics: Vapor Pressure, Leaf VPD & Dew Point

Implemented in [`engine/psychrometrics.py`](../../../custom_components/kraut_control/engine/psychrometrics.py).

### Saturation & Actual Vapor Pressure (Alduchov & Eskridge, 1996)

For air or leaf temperature $T$ in `°C` (`−40` to `+50 °C`, relative error `< 0.4%`), saturation vapor pressure $e_s(T)$ in `kPa` uses the Alduchov & Eskridge (1996) Magnus coefficients ($a = 0.61094\text{ kPa}$, $b = 17.625$, $c = 243.04\text{ °C}$):

$$
e_s(T) = 0.61094 \cdot \exp\!\left(\frac{17.625 \cdot T}{T + 243.04}\right)
$$

Ambient actual vapor pressure $e_a$ in `kPa` (with relative humidity $\text{RH}$ clamped to `[1, 100]%` via `clamp_rh_pct`) is:

$$
e_a(T_{\text{air}}, \text{RH}) = e_s(T_{\text{air}}) \cdot \frac{\text{RH}}{100}
$$

### Air VPD vs. Stomatal Leaf VPD

Transpiration is driven by the vapor-pressure gradient between saturated leaf intercellular air at $T_{\text{leaf}}$ and surrounding canopy air (Monteith & Unsworth, 2013):

$$
\text{VPD}_{\text{air}} = \max\!\bigl(0,\; e_s(T_{\text{air}}) - e_a\bigr), \qquad
\text{VPD}_{\text{leaf}} = \max\!\bigl(0,\; e_s(T_{\text{leaf}}) - e_a\bigr)
$$

For smart humidifiers, dehumidifiers, and coupled Lung Rooms, `rh_pct_for_leaf_vpd` inverts this relationship analytically to an equivalent ambient RH setpoint via $e_{a,\text{target}} = e_s(T_{\text{leaf}}) - \text{VPD}_{\text{target}}$.

- **Without an IR leaf probe:** KrautControl linearly interpolates the leaf offset across a **`15 min` stomatal transition ramp** (`stomatal_ramp_minutes`) between **Day leaf offset** (`−1.5 °C`, transpiring under LEDs) and **Night leaf offset** (`0.0 °C`, stomata closed).
- **With an IR leaf probe:** Measured $T_{\text{IR}}$ is clamped to $[T_{\text{air}} - 5.0,\; T_{\text{air}} + 5.0]\text{ °C}$ so a misaligned probe aimed at an LED heatsink or wet pot cannot corrupt VPD.

> **Worked example:** At `25.0 °C` air, `55% RH`, and `−1.5 °C` leaf offset ($T_{\text{leaf}} = 23.5\text{ °C}$):
> $e_s(25.0) \approx 3.162\text{ kPa}$, $e_a \approx 1.739\text{ kPa}$, $e_s(23.5) \approx 2.890\text{ kPa}$ → **Air VPD `1.42 kPa`**, **Leaf VPD `1.15 kPa`**. Ignoring leaf cooling overestimates plant drying force by roughly `24%`.

### Analytical Dew Point & Condensation Margin

Inverting the Magnus equation analytically (Alduchov & Eskridge, 1996) gives the dew point $T_d$ in `°C`:

$$
\gamma = \ln\!\left(\frac{\text{RH}}{100}\right) + \frac{17.625 \cdot T_{\text{air}}}{243.04 + T_{\text{air}}}, \qquad
T_d = \frac{243.04 \cdot \gamma}{17.625 - \gamma}
$$

*(To avoid floating-point cancellation, `dew_point_c` evaluates the algebraically equivalent form $T_d = T_{\text{air}} - \frac{u}{1 + (b \cdot c)/(-\ln(\text{RH}/100) \cdot u)}$ with $u = c + T_{\text{air}}$, guaranteeing $T_d \le T_{\text{air}}$ across the entire domain.)*

Condensation and *Botrytis* alerts trigger whenever the **leaf** dew-point spread $\Delta T_d = T_{\text{leaf}} - T_d$ — evaluated on cooler leaf surfaces where condensation forms first — falls below the phase floor (`2.5 °C` Seedling/Veg, `3.0 °C` Stretch/Early Flower/Drying/Curing, `3.5 °C` Late Flower; in the worked example above, $T_d \approx 15.3\text{ °C}$ and $\Delta T_d \approx 8.2\text{ °C}$).

## Absolute Humidity, Intake Feasibility, HRV/ERV & Night Spikes

From the ideal gas law for water vapor (Monteith & Unsworth, 2013; factor `1,000` converts `1 kPa = 1,000 Pa`, giving $\frac{M_w}{R} \cdot 1000 = \frac{18.01528\text{ g/mol}}{8.314462618\text{ J/(mol}\cdot\text{K)}} \cdot 1000 \approx 2166.74\text{ g}\cdot\text{K}/(\text{m}^3\cdot\text{kPa})$), water-vapor mass density $\text{AH}$ in `g/m³` is:

$$
\text{AH}(T, \text{RH}) = \frac{e_a(T, \text{RH}) \cdot 2166.74}{T + 273.15}
$$

### Why Intake Feasibility Uses `g/m³`, Not `% RH`

When KrautControl evaluates whether pulling Lung-Room air into the tent can cool, warm, dry, or humidify the canopy (`evaluate_ventilation_feasibility`), it evaluates the temperature and moisture axes **independently** against their deadbands (so a missing humidity probe never disables temperature feasibility):

- **Can cool / passively heat:** $T_{\text{lung}} + 0.5\text{ °C} < T_{\text{tent}}$ or $T_{\text{lung}} - 0.5\text{ °C} > T_{\text{tent}}$
- **Can dehumidify / humidify:** $\text{AH}_{\text{lung}} + 0.5\text{ g/m}^3 < \text{AH}_{\text{tent}}$ or $\text{AH}_{\text{lung}} - 0.5\text{ g/m}^3 > \text{AH}_{\text{tent}}$

> **Worked example:** Tent at `26.0 °C / 58% RH` holds **`14.10 g/m³`**. A cooler Lung Room at `20.0 °C / 68% RH` looks “more humid” in `% RH`, yet holds only **`11.73 g/m³`** — pulling that air into the warm tent actively **dries** the canopy by `2.37 g/m³`.

### HRV/ERV Heat & Moisture Balance in the Lung Room

For coupled outdoor ventilation (**Outdoor → Lung Room**), `evaluate_ventilation_feasibility` models recovery cores via linear efficiencies $(\eta_T, \eta_H)$ (`recovery_efficiencies`) to compute effective post-exchanger supply air:

$$
T_{\text{eff}} = T_{\text{out}} + \eta_T \cdot (T_{\text{room}} - T_{\text{out}}), \qquad
\text{AH}_{\text{eff}} = \text{AH}_{\text{out}} + \eta_H \cdot (\text{AH}_{\text{room}} - \text{AH}_{\text{out}})
$$

| Recovery core (`ventilation_recovery_type`) | Thermal recovery $\eta_T$ | Moisture recovery $\eta_H$ | Thermal threshold & safety guards |
| --- | --- | --- | --- |
| **Direct exhaust (`none`)** | `0%` | `0%` | `0.5 °C` / `0.5 g/m³` deadband |
| **HRV (`heat_recovery`)** | `88%` | `0%` | `≥ 1.5 °C` effective post-core delta; deep-frost shutoff `≤ −5.0 °C` |
| **ERV (`enthalpy`)** | `82%` | `58%` | `≥ 1.5 °C` effective post-core delta; deep-frost shutoff `≤ −5.0 °C` |

With opt-in **Summer bypass** (`ventilation_summer_bypass`), the engine sets $\eta_T = \eta_H = 0$ whenever the room is warm ($T_{\text{room}} \ge 22.0\text{ °C}$) and cooler outdoor air lies above the winter cutoff ($10.0\text{ °C} \le T_{\text{out}} < T_{\text{room}}$). Deep-frost shutoff (`≤ −5.0 °C`) yields only to an acute `P1` room mold breach.

> **Worked example:** Cold winter outdoor air at `5.0 °C / 80% RH` (`5.43 g/m³`) meets a Lung Room at `21.0 °C / 60% RH` (`10.97 g/m³`):
> An **HRV** (`88% / 0%`) supplies $T_{\text{eff}} = 19.1\text{ °C}$ and $\text{AH}_{\text{eff}} = 5.43\text{ g/m}^3$ (`−5.54 g/m³` drying with minimal heat loss); an **ERV** (`82% / 58%`) supplies $T_{\text{eff}} = 18.1\text{ °C}$ and $\text{AH}_{\text{eff}} = 8.64\text{ g/m}^3$ (`−2.33 g/m³`, roughly `42%` of the HRV drying capacity).

### Constant-Moisture Cooling Forecast (Night RH Spikes)

When lights turn off and air cools from $T_1$ to $T_2$ at constant $\text{AH}$ (`estimate_rh_at_temperature_pct`), relative humidity jumps to:

$$
\text{RH}(T_2) = \text{clamp}_{[1,100]}\!\left(\frac{\text{AH} \cdot (T_2 + 273.15)}{2166.74 \cdot e_s(T_2)} \cdot 100\right)
$$

> **Worked example:** Air at `25.0 °C / 55% RH` (`12.64 g/m³`) cooled to `19.0 °C` after lights-off jumps straight to **`77.7% RH`**. That is why KrautControl projects current air to `night_temp_c.midpoint` during the final `20 min` before lights-off (`evaluate_pre_dark_purge_need`): if predicted night RH exceeds the ceiling (and the tent is not cold, $T_{\text{tent}} \ge T_{\text{day,low}} - 0.3\text{ °C}$), humidification pauses immediately and dry exhaust scales linearly from `min_exhaust` up to `70%` over `0–10%` predicted RH excess (capped by `effective_fan_cap` so quiet hours stay respected).

## Carbon-Filter Humidity Wear Model

Above roughly `60% RH`, water vapor increasingly competes with organic odor molecules for activated-carbon micropores, and adsorption capacity drops sharply above `68–70% RH` due to pore filling (Rudisill et al., 1992). KrautControl represents this physical threshold with a heuristic quadratic wear multiplier (`carbon_filter_wear_multiplier`), integrating weighted exhaust runtime hours against an `8,000 h` service-life reference (`counters.py`, check hint at `85%` = `6,800` wear-hours, replacement alert at `95%`):

$$
w(\text{RH}) =
\begin{cases}
1.0 & \text{if } \text{RH} \le 60\% \\
1.0 + \left(\dfrac{\text{RH} - 60}{10}\right)^2 & \text{if } \text{RH} > 60\%
\end{cases}
$$

> **Worked example:** `60% RH` → `1.0×` · `68% RH` → `1.64×` · `70% RH` → `2.0×` · `80% RH` → `5.0×` wear. That is why KrautControl caps carbon-filter-equipped tents at `68% RH` during Seedling unless a propagation dome is used.

## Light Physics: PPFD, DLI, Lux Conversion & Thermal Dimming

Implemented in [`engine/profiles.py`](../../../custom_components/kraut_control/engine/profiles.py), [`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py), [`engine/lighting.py`](../../../custom_components/kraut_control/engine/lighting.py), [`engine/counters.py`](../../../custom_components/kraut_control/engine/counters.py), and [`engine/appliances.py`](../../../custom_components/kraut_control/engine/appliances.py).

### DLI ↔ PPFD & Per-Tick Integration

Daily Light Integral ($\text{DLI}$ in `mol/m²/d`; Faust & Logan, 2018) converts to and from canopy PPFD (`µmol/m²/s`) over $h_{\text{on}}$ light hours:

$$
\text{DLI} = \frac{\text{PPFD} \cdot h_{\text{on}} \cdot 3600}{10^6} = \text{PPFD} \cdot h_{\text{on}} \cdot 0.0036, \qquad
\text{PPFD} = \frac{\text{DLI} \cdot 10^6}{h_{\text{on}} \cdot 3600}
$$

On each `30 s` tick (splitting partial ticks cleanly across `lights_on` / `lights_off` transitions), `integrate_dli_step` adds $\Delta\text{DLI} = \frac{\text{PPFD}_{\text{eff}} \cdot \Delta t}{10^6}$ and resets automatically when crossing `lights_on_time`. Without a PAR/Lux probe, KrautControl estimates $\text{PPFD}_{\text{eff}} = \text{PPFD}_{\text{nominal}} \cdot (L / 100)$ from the optional calibrated `100%` value (blank = disabled in Home Assistant; engine fallback `750 µmol/m²/s`).

> **Worked example:** Target flower DLI `42 mol/m²/d` requires **`972 µmol/m²/s`** on `12/12` photoperiod, but only **`648 µmol/m²/s`** on an `18/6` autoflower schedule.

### Illuminance (`lx`) to PPFD Conversion

When a light sensor reports Lux (`device_class: illuminance` or unit `lx`), KrautControl estimates PPFD with the configurable conversion factor (`default 0.0185`):

$$
\text{PPFD} \approx \text{Lux} \cdot 0.0185
$$

The factor depends strongly on lamp spectrum (Thimijan & Heins, 1983): because lux sensors follow human photopic sensitivity (`555 nm` green peak) and severely under-count `660 nm` deep red, pure `3,500–4,000 K` white LEDs sit closer to `~0.0145–0.0155` (`~0.015`), whereas modern full-spectrum white **+ `660 nm` red** grow LEDs sit around `~0.017–0.019` (default **`0.0185`**, roughly `±10–20%` accuracy, matching [Ch. 03](./03-light-and-photosynthesis.md); red-blue “blurple” LEDs or HPS lamps require a different factor).

### Thermal Dimming, Shutoff, P3 Heat Trim & PPFD Closed Loop

- **Thermal dimming (`P1`) & critical shutoff (`P0`):** Above `31.0 °C` (`thermal_dim_start_c`), `evaluate_light_schedule` ramps output down linearly toward `min_dim_percent` ($L_{\text{floor}}$, default `10%`, never raising light above an active sunrise/sunset ramp):
  $$
  L_{\text{cap}}(T) = L_{\text{ceil}} - (L_{\text{ceil}} - L_{\text{floor}}) \cdot \frac{\min(T - 31,\, 12)}{12} \qquad (31.0\text{ °C} < T < 43.0\text{ °C})
  $$
  At `≥ 43.0 °C` (`thermal_critical_shutoff_c`), `P0` latches the light OFF (`0%`) and requires a confirmed canopy temperature drop of **`3.0 °C` hysteresis** (`< 40.0 °C`, `thermal_shutoff_recovery_hysteresis_c`; missing temperature never clears the latch).
- **Missing-temp fail-safe (`P1`):** If canopy temperature is lost during lights-on, dimmable lights cap at **`70%`** (leaving non-dimmable relays on so photoperiod stays intact) and exhaust holds at least **`60%`**.
- **Opt-in `P3` heat-limited light trim (`appliances.py`):** Disabled by default (`0%`, configurable up to `20%`); trims light smoothly by up to `2.0%` per `30 s` tick while cooling authority is exhausted and `temp_err ≥ 0.8 °C` (holding in `(0, 0.8 °C)`, releasing at `≤ 0 °C`) without touching `P0`/`P1` protection.
- **Closed-loop `ppfd_target` slew guard:** Adjusts proportionally within **`0.5–2.0%` per `30 s` tick** and freezes immediately when the tent door is open, during tending, sunrise/sunset ramps, `P1` thermal dimming, missing canopy temperature, active `P3` heat-limited dimming, Advisor mode, or sensor occlusion (`0 ≤ PPFD ≤ 10 µmol/m²/s` while already lit).

## Multi-Sensor Fusion & Outlier Rejection

Implemented in [`engine/fusion.py`](../../../custom_components/kraut_control/engine/fusion.py) and [`engine/sensor_plausibility.py`](../../../custom_components/kraut_control/engine/sensor_plausibility.py).

1. **Placement isolation, staleness & physical bounds:** Probes marked `monitor_only` are strictly excluded before fusion, outlier filtering, and fault checks (charts only). Stale (`> 60 min` in tent/Lung Room), unavailable, or non-finite readings drop out and set `degraded = True`. Plausible control probes must lie within `[−40, +70] °C` and `[1, 100]% RH`.
2. **Two-stage placement-aware median outlier filter:**
   - **Stage 1 (co-located placement group, `≥ 3` probes):** Computes the group median $m$ — which, unlike mean ± standard deviation, is not pulled by a single rogue sensor (Leys et al., 2013) — and rejects readings with $|x_i - m| > \Delta_{\max}$. KrautControl intentionally uses **fixed physical tolerances** (`±4.0 °C` / `±12.0% RH`) rather than a sample-MAD scale so tightly clustered healthy probes (e.g. `24.0 / 24.0 / 24.2 °C`) cannot trigger zero-MAD false rejections. With `2` probes or bimodal splits where every probe exceeds $\Delta_{\max}$, all readings are retained and `probe_spread_detected` flags `sensor_degraded`.
   - **Stage 2 (cross-stratum across vertical levels):** Across `≥ 2` distinct placements, `2.5×` wider bounds (`±10.0 °C` / `±30.0% RH`) preserve genuine vertical stratification while still catching a fallen, wet, or LED-touching probe (re-checking Stage-1 spread afterward so healthy survivors are not blamed once the faulty probe is evicted).
3. **Per-channel semantics & `P3` fusion strategy:**
   - **Control (`P3` Leaf VPD / temperature):** Combines active control probes via `AVERAGE` (arithmetic mean), `CANOPY_PRIORITY` (weighted mean: `canopy = 3.0`, `controller_probe = 1.5`, `upper = 1.0`, `lower = 1.0`), or `WORST_CASE` (maximum of temperature and RH).
   - **Mold & dew-point guard (`P1`):** Always evaluates conservatively across active `canopy` + `lower` probes using the **highest RH** and **lowest temperature** (never less protective than the fused `P3` reading).
   - **Thermal light dimming & shutoff (`P1`/`P0`):** Uses the maximum of active `canopy` probes first; if all canopy probes go offline or stale, falls back deterministically (`upper → controller_probe → lower`, never `monitor_only`) and flags `sensor_degraded`.
4. **Vertical stratification detection:** Compares group means (`top − bottom`, priority `upper` vs. `lower` → `canopy` vs. `lower` → `upper` vs. `canopy`). Gradients above `|ΔT| > 3.0 °C` or `|ΔRH| > 10.0% RH` trigger a proportional `P3` circulation mixing boost (`+15` to `+30` percentage points in `5%` steps, respecting quiet hours and the `25%` Drying cap) plus a post-warmup (`72 h`) Setup Advisor tip when sustained (`≥ 15%` of observed hours).
5. **Four sensor plausibility guards beyond staleness (`sensor_plausibility.py`):**
   - **Saturated RH (`saturated_rh`):** Flags capacitive humidity probes stuck at `≥ 99.0%` for `≥ 30 min` (`1,800 s`) during active dehumidification (clears below `98.0%`, exempt under a Propagation/Seedling dome). Multi-probe tents exclude only the faulty probe; single-probe RH loss pauses moisture appliances safely without weakening `P0`/`P1` thermal protection.
   - **Flatline (`flatline`):** Flags frozen ADC/radio readings unchanging within `±0.001` for `≥ 3 h` (`10,800 s`) during active climate control or light transitions (disabled during passive Standby/Curing monitoring).
   - **Implausible jump (`implausible_jump`):** Rejects sudden raw jumps exceeding `5.0 °C` or `25.0% RH` within `≤ 120 s` (absorbing a single-tick glitch silently, faulting on sustained jumps, suppressing while doors/windows are open plus a `5 min` cooldown, and re-baselining cleanly after `5 min` at a consistent new plateau).
   - **Multi-probe disagreement (`probe_disagreement`):** Surfaces calibrated sibling-probe divergence flagged by the median fusion stage (`±4.0 °C` / `±12.0% RH` co-located) as a dedicated plausibility fault.

## PI Exhaust Control, Hysteresis, Circulation & Deterministic Priorities

![Deterministic P0-P4 safety priority stack and lights-off dew-point spread control](../../images/guide/ch15-priority-stack-and-dewpoint-en.svg)

Implemented in [`engine/exhaust_and_air.py`](../../../custom_components/kraut_control/engine/exhaust_and_air.py) (orchestrated by [`engine/climate_plan.py`](../../../custom_components/kraut_control/engine/climate_plan.py)), [`engine/appliances.py`](../../../custom_components/kraut_control/engine/appliances.py), [`engine/cycle_guards.py`](../../../custom_components/kraut_control/engine/cycle_guards.py), and [`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py).

### Exhaust PI Law with Conditional Anti-Windup

When passive air exchange can cool, passively heat, or dry the tent, the proportional term $P$ takes the maximum across active demand axes (`K_p,temp = 16.0%/°C` for cooling/passive heating or `12.0%/°C` for mild VPD cooling headroom, `K_p,vpd = 90.0%/kPa`, `K_p,rh = 4.0%/%`). During `P3` conflict balancing (e.g. a warm, dry tent), the urgency share $s \in [0, 1]$ scales both $P_{\text{eff}} = s \cdot P$ and the ceiling $u_{\text{bal}} = u_{\min} + s \cdot (u_{\text{cap}} - u_{\min})$ (otherwise $P_{\text{eff}} = P$, $u_{\text{bal}} = u_{\text{cap}} = \text{effective\_fan\_cap}$):

$$
u_{\text{exhaust}} = \text{clamp}_{[u_{\min},\, u_{\text{bal}}]}\!\left(u_{\min} + P_{\text{eff}} + 2.0 \cdot I\right), \qquad
I_{\max} = \max\!\left(0,\; \frac{u_{\text{bal}} - u_{\min} - P_{\text{eff}}}{2.0}\right)
$$

The integral term $I$ (`K_i = 2.0`) increments per tick by $\Delta I = 0.25 \cdot e_{\text{raw}} \cdot (\Delta t / 30\text{ s})$ (with $e_{\text{raw}} = \max\!\bigl(|\Delta T|,\; 3.0 \cdot \max(0, -\Delta\text{VPD}),\; 0.2 \cdot \Delta\text{RH}\bigr)$ across integrable axes, scaled by $s$ under conflict balancing and with $\Delta t / 30\text{ s} \le 4.0$) up to dynamic fan headroom $I_{\max}$, decays cleanly once in band ($I \leftarrow \max(0,\; 0.6^{\Delta t/30}\cdot I - 0.5\cdot\Delta t/30)$), and bleeds smoothly when conflict balancing strongly favors retention ($s < 0.35$, factor $0.8^{\Delta t/30}$).

Crucially, KrautControl applies **conditional-integration anti-windup** (Åström & Rundqwist, 1989; Åström & Hägglund, 2006) at the **asymptotic authority floor**:

- **Cooling floor reached:** $T_{\text{tent}} \le T_{\text{lung}} + 1.2\text{ °C}$
- **Drying floor reached:** $\text{AH}_{\text{tent}} \le \text{AH}_{\text{lung}} + 0.6\text{ g/m}^3$

Whenever exhaust authority is saturated — or output is already at $u_{\text{bal}}$, Lung-Room temperature is unknown, heat/moisture retention is active, or the fan is manually held — $I$ **freezes** instead of winding up. Keeping the feasibility deadbands (`0.5 °C` / `0.5 g/m³`) below the authority floors (`1.2 °C` / `0.6 g/m³`) lets the P-term hold steady airflow (avoiding minimum-speed limit cycling) while escalating immediately to tent appliances or the Lung Room. Sustained fan saturation debounces over **`180 s`** at `≥ 95%` of `effective_fan_cap` (release hysteresis below `90%`).

### Hysteresis, Cycle Guards & Canopy Breeze Modulation

- **Midpoint hysteresis & staging (`appliances.py`):** Active tent appliances (cooler at `≥ 85%` exhaust cap or exhausted cooling authority, dehumidifier at `≥ 75%` cap or exhausted drying authority, heater, and humidifier) stay **latched ON** after engaging at a band edge until crossing the **band midpoint**. Safety interlocks override immediately: dehumidifier heat-trap guard (`T + 1.5 °C > T_band,high + 0.8 °C` without heat mitigation), humidifier-vs-exhaust interlock with `5%` hysteresis, and empty-tank shutoff (`< 2.5 W` after `90 s`).
- **Min-on & min-off cycle guards (`cycle_guards.py`):** All `P2`–`P4` binary and dual-mode climate appliances (tent and shared Lung Room) enforce **`180 s` (`3 min`)** minimum ON and **`180 s`** minimum OFF timers plus strict mutual exclusion (heater ↔ cooler, humidifier ↔ dehumidifier; Åström & Hägglund, 2006). `P0`/`P1` safety overrides and empty-tank faults bypass cycle guards immediately.
- **Deterministic canopy breeze variation (`exhaust_and_air.py`):** Opt-in `P3` baseline modulation for variable/stepped fans only (never duty-cycling `switch.*` relays) applies a unipolar **`6 min` sine wave** (`360 s`) quantized in **`5%` steps** across $[u_{\text{base}},\; \min(u_{\max},\; u_{\text{base}} + 15\%)]$:
  $$
  u_{\text{breeze}}(t) = Q_{5\%}\!\left(u_{\text{base}} + \frac{A}{2}\left(1 + \sin\!\frac{2\pi\,(t \bmod 360\text{ s})}{360\text{ s}}\right)\right), \qquad
  A = \min\!\bigl(15\%,\; u_{\max} - u_{\text{base}}\bigr)
  $$
  Unipolar shifting avoids flat-clipping at the floor, preserves the `20%` flowering anti-stagnation minimum, and yields to the `25%` Drying anti-case-hardening cap and `P1`/`P3` boosts.

### Deterministic `P0`–`P4` Priority Stack & Lung-Room Arbitration

Every actuator command carries an explicit `PriorityTier` (`0` highest, `4` lowest). A lower tier can never override a higher tier:

| Tier | Protection Layer | Key Triggers & Hard Preemption Rules |
| --- | --- | --- |
| **`P0`** | **Life, Fire & Flood Safety** | Smoke/heat emergency fire shutdown (restart-persisted all-load electrical & air-moving cutoff across growboxes and coupled Lung Rooms until admin acknowledgement), water-leak valve lockout, irrigation pulse watchdog, critical thermal light shutoff (`≥ 43.0 °C`, `3.0 °C` hysteresis), emergency max exhaust purge, heater/dehumidifier OFF. Bypasses Standby, Advisor, Curing, tending, cycle guards, manual holds, and exclusions (for OFF cutoffs). |
| **`P1`** | **Crop & Mold Guard** | *Botrytis*/dew-point & carbon-filter/room mold ceilings (`100%` room ventilation on room mold breach), linear thermal light dimming (`> 31.0 °C`), missing-temp fail-safe (`70%` light / `60%` exhaust), flowering dark-period light-leak guard, irrigation daily-cap & `ΔVWC` watchdogs, curing burp alert (`≥ 64% RH`). Bypasses quiet hours, cycle guards, and manual holds. |
| **`P2`** | **Equipment & Filter Guard** | Psychrometric pre-dark purge, tending/maintenance/window-open pauses, empty-tank shutoff (`< 2.5 W` after `90 s`), actuator power faults, PPFD occlusion (`≤ 10 µmol/m²/s`), empty-reservoir / dry-run pump lockout, inspection light (`15%`). |
| **`P3`** | **Agronomic Targets** | Leaf VPD / RH / Temp PI exhaust, conflict balancing, tent & Lung-Room appliances, opt-in heat-limited light trim (`0–20%`), stratification & breeze circulation, `CO₂` fresh-air boost (`< 400 ppm` lights-on or `> 1,200 ppm` up to `50%` room ventilation). |
| **`P4`** | **Comfort & Efficiency** | Standby monitoring, quiet-hours caps & room appliance pause, optional odor negative-pressure baseline (`+5` to `+20%` extract surplus in Flower/Drying). |

In shared Lung Rooms, [`arbitrate_lung_room`](../../../custom_components/kraut_control/engine/arbiter.py) resolves competing demands from active-control tents (`AUTOPILOT` / `MANUAL`) deterministically (`ADVISOR` and `STANDBY` never hijack hardware, while open windows pause globally at `P2`). Higher-priority tiers always dominate strictly.

When opposing demands share the same tier, a fixed tie-break applies: for heating vs. cooling, a temperature-error margin of `≥ 0.5 °C` wins first. Otherwise — and always for dehumidifying vs. humidifying — demands rank by `(axis_priority, phase_mold_sensitivity)` (*Drying → Late Flower → Early Flower → Stretch → Curing → Late Veg → Early Veg → Seedling → Propagation*), favoring dehumidifying/cooling on equal phase before breaking remaining winner-attribution ties by `growbox_id`. Same-direction demands across multiple tents adopt the strictest bounded setpoint (`min` for cooling and RH targets, `max` for heating). Because the entire control loop is pure, deterministic math, every decision is reproducible offline and inspectable in diagnostics with zero cloud or black-box AI dependency.

## Scientific References

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450%281996%29035%3C0601:IMFAOS%3E2.0.CO;2). *(Magnus coefficients `0.61094`, `17.625`, `243.04` for saturation vapor pressure and dew point.)*
- Monteith, J. L., & Unsworth, M. H. (2013). *Principles of Environmental Physics: Plants, Animals, and the Atmosphere* (4th ed.). Academic Press. ISBN: `978-0-12-386910-4`. *(Leaf-to-air vapor-pressure deficit, transpiration physics, and ideal-gas water-vapor density.)*
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of hydrocarbons and water on BPL activated carbon*. Industrial & Engineering Chemistry Research, 31(4), 1122–1130. DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022). *(Competitive water adsorption in activated-carbon micropores above `~60% RH` and sharp capacity drop above `68–70% RH`.)*
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257. DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18). *(Horticultural DLI definition and daily photon-dose integration from PPFD and photoperiod.)*
- Thimijan, R. W., & Heins, R. D. (1983). *Photometric, Radiometric, and Quantum Light Units of Measure: A Review of Procedures for Interconversion*. HortScience, 18(6), 818–822. DOI: [10.21273/HORTSCI.18.6.818](https://doi.org/10.21273/HORTSCI.18.6.818). *(Spectrum-dependent interconversion between photometric lux and quantum PPFD units.)*
- Leys, C., Ley, C., Klein, O., Bernard, P., & Licata, L. (2013). *Detecting outliers: Do not use standard deviation around the mean, use absolute deviation around the median*. Journal of Experimental Social Psychology, 49(4), 764–766. DOI: [10.1016/j.jesp.2013.03.013](https://doi.org/10.1016/j.jesp.2013.03.013). *(Robustness of the median against single outliers compared to the arithmetic mean.)*
- Åström, K. J., & Rundqwist, L. (1989). *Integrator Windup and How to Avoid It*. Proceedings of the 1989 American Control Conference, 1693–1698. DOI: [10.23919/ACC.1989.4790464](https://doi.org/10.23919/ACC.1989.4790464). *(Foundations of integrator windup and conditional integration under actuator or process saturation.)*
- Åström, K. J., & Hägglund, T. (2006). *Advanced PID Control*. ISA. ISBN: `978-1-55617-942-6`. *(Industrial PI control with conditional anti-windup, deadbands, and switching hysteresis.)*

---

[← 14 — Science vs. Bro-Science](./14-science-vs-bro-science.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/15-physik-formeln-und-regelungstechnik.md)
