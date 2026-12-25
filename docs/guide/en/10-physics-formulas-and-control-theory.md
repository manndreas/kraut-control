# 10 — Physics, Formulas & Control Theory (Under the Hood)

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/10-physik-formeln-und-regelungstechnik.md) · [← 09 Science vs. Bro-Science](./09-science-vs-bro-science.md)

**Reading time:** ~7 min · **Related tech doc:** [Phases & VPD](../../PHASES_AND_VPD.md)

Chapters `00–09` focus on practical decisions in front of your tent. This bonus chapter is for curious engineers, Home Assistant tinkerers, and data nerds who want to see the **exact equations, constants, and control algorithms** running inside KrautControl's pure Python engine. Every decision — from Leaf VPD and dew-point guards to exhaust PI anti-windup and thermal light dimming — runs **100% locally, offline, and deterministically**, with zero cloud dependencies and **no black-box AI in the control loop**.

> [!TIP]
> **At a Glance (TL;DR)**
>
> - Every tick maps a pure `TickSnapshot → TickResult` using analytical psychrometrics (**Alduchov & Eskridge 1996**), ideal-gas moisture density, and deterministic `P0`–`P4` safety arbitration.
> - **Absolute humidity (`g/m³`)**, not relative humidity (`%`), decides whether intake air from your Lung Room can physically dry your tent.
> - **Asymptotic PI anti-windup** freezes integral buildup once tent air approaches the Lung-Room intake floor, stopping fans from screaming at `100%` for zero benefit.

## On This Page

- [Psychrometrics: Vapor Pressure, Leaf VPD & Dew Point](#psychrometrics-vapor-pressure-leaf-vpd--dew-point)
- [Absolute Humidity, Air-Exchange Feasibility & Night Spikes](#absolute-humidity-air-exchange-feasibility--night-spikes)
- [Carbon-Filter Humidity Wear Model](#carbon-filter-humidity-wear-model)
- [Light Physics: PPFD, DLI, Lux Conversion & Thermal Dimming](#light-physics-ppfd-dli-lux-conversion--thermal-dimming)
- [Multi-Sensor Fusion & Outlier Rejection](#multi-sensor-fusion--outlier-rejection)
- [PI Exhaust Control, Anti-Windup & Deterministic Priorities](#pi-exhaust-control-anti-windup--deterministic-priorities)
- [Scientific References](#scientific-references)

## Psychrometrics: Vapor Pressure, Leaf VPD & Dew Point

Implemented in [`engine/psychrometrics.py`](../../../custom_components/kraut_control/engine/psychrometrics.py).

### Saturation & Actual Vapor Pressure (Alduchov & Eskridge 1996)

For air or leaf temperature $T$ in `°C` (`−40` to `+50 °C`), saturation vapor pressure $e_s(T)$ in `kPa` uses the Alduchov & Eskridge (1996) Magnus coefficients ($a = 0.61094\text{ kPa}$, $b = 17.625$, $c = 243.04\text{ °C}$):

$$
e_s(T) = 0.61094 \cdot \exp\!\left(\frac{17.625 \cdot T}{T + 243.04}\right)
$$

Ambient actual vapor pressure $e_a$ in `kPa` (with relative humidity $\text{RH}$ clamped to `[1, 100]%`) is:

$$
e_a(T_{\text{air}}, \text{RH}) = e_s(T_{\text{air}}) \cdot \frac{\text{RH}}{100}
$$

### Air VPD vs. Stomatal Leaf VPD

Transpiration is driven by the vapor-pressure gradient between saturated leaf intercellular air at $T_{\text{leaf}}$ and surrounding canopy air:

$$
\text{VPD}_{\text{air}} = \max\!\bigl(0,\; e_s(T_{\text{air}}) - e_a\bigr), \qquad
\text{VPD}_{\text{leaf}} = \max\!\bigl(0,\; e_s(T_{\text{leaf}}) - e_a\bigr)
$$

- **Without an IR leaf probe:** KrautControl linearly interpolates the leaf offset across a **`15 min` stomatal transition ramp** between **Day leaf offset** (`−1.5 °C`, transpiring under LEDs) and **Night leaf offset** (`0.0 °C`, stomata closed).
- **With an IR leaf probe:** Measured $T_{\text{IR}}$ is clamped to $[T_{\text{air}} - 5.0,\; T_{\text{air}} + 5.0]\text{ °C}$ so a misaligned probe aimed at an LED heatsink or wet pot cannot corrupt VPD.

> **Worked example:** At `25.0 °C` air, `55% RH`, and `−1.5 °C` leaf offset ($T_{\text{leaf}} = 23.5\text{ °C}$):
> $e_s(25.0) \approx 3.162\text{ kPa}$, $e_a \approx 1.739\text{ kPa}$, $e_s(23.5) \approx 2.890\text{ kPa}$ → **Air VPD `1.42 kPa`**, **Leaf VPD `1.15 kPa`**. Ignoring leaf cooling overestimates plant drying force by ~24%!

### Analytical Dew Point & Condensation Margin

Inverting Magnus analytically gives the dew point $T_d$ in `°C`:

$$
\gamma = \ln\!\left(\frac{\text{RH}}{100}\right) + \frac{17.625 \cdot T_{\text{air}}}{243.04 + T_{\text{air}}}, \qquad
T_d = \frac{243.04 \cdot \gamma}{17.625 - \gamma}
$$

Condensation and *Botrytis* risk trigger whenever the leaf dew-point spread $\Delta T_d = T_{\text{leaf}} - T_d$ falls below the phase floor (`2.5 °C` veg, `3.0 °C` flower/drying, `3.5 °C` late flower).

## Absolute Humidity, Air-Exchange Feasibility & Night Spikes

From the ideal gas law for water vapor (Monteith & Unsworth, 2013) ($\frac{M_w}{R} \cdot 1000 = \frac{18.01528}{8.314462618} \cdot 1000 \approx 2166.74$), water-vapor mass density $\text{AH}$ in `g/m³` is:

$$
\text{AH}(T, \text{RH}) = \frac{e_a(T, \text{RH}) \cdot 2166.74}{T + 273.15}
$$

### Why Intake Feasibility Uses `g/m³`, Not `% RH`

When KrautControl evaluates whether pulling Lung-Room air into the tent cools or dries the canopy (`evaluate_ventilation_feasibility`), it evaluates each axis independently against its deadband:

- **Can cool:** $T_{\text{lung}} + 0.5\text{ °C} < T_{\text{tent}}$
- **Can dehumidify:** $\text{AH}_{\text{lung}} + 0.5\text{ g/m}^3 < \text{AH}_{\text{tent}}$

> **Worked example:** Tent at `26.0 °C / 58% RH` holds **`14.10 g/m³`**. A cooler Lung Room at `20.0 °C / 68% RH` looks “more humid” in `% RH`, yet holds only **`11.73 g/m³`** — pulling that air into the warm tent actively **dries** the canopy by `2.37 g/m³`!

### Constant-Moisture Cooling Forecast (Night RH Spikes)

When lights turn off and air cools from $T_1$ to $T_2$ at constant $\text{AH}$ (`estimate_rh_at_temperature_pct`), relative humidity jumps to:

$$
\text{RH}(T_2) = \text{clamp}_{[1,100]}\!\left(\frac{\text{AH} \cdot (T_2 + 273.15)}{2166.74 \cdot e_s(T_2)} \cdot 100\right)
$$

> **Worked example:** Air at `25.0 °C / 55% RH` (`12.64 g/m³`) cooled to `19.0 °C` after lights-off jumps straight to **`77.7% RH`** — which is why KrautControl runs a `20 min` pre-dark purge before lights-off.

## Carbon-Filter Humidity Wear Model

Activated carbon stays at nominal `1.0×` wear up to `60% RH`. Above `60% RH`, water vapor competes for micropores and accelerates wear quadratically (`carbon_filter_wear_multiplier`):

$$
w(\text{RH}) =
\begin{cases}
1.0 & \text{if } \text{RH} \le 60\% \\
1.0 + \left(\dfrac{\text{RH} - 60}{10}\right)^2 & \text{if } \text{RH} > 60\%
\end{cases}
$$

> **Worked example:** `60% RH` → `1.0×` wear · `70% RH` → `2.0×` wear · `80% RH` → `5.0×` wear. That is why KrautControl caps carbon-filter-equipped tents at `68% RH` during Seedling unless a propagation dome is used.

## Light Physics: PPFD, DLI, Lux Conversion & Thermal Dimming

Implemented in [`engine/profiles.py`](../../../custom_components/kraut_control/engine/profiles.py), [`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py), and [`engine/lighting.py`](../../../custom_components/kraut_control/engine/lighting.py).

### DLI ↔ PPFD & Per-Tick Integration

Daily Light Integral ($\text{DLI}$ in `mol/m²/d`) converts to and from canopy PPFD ($\mu\text{mol}/\text{m}^2/\text{s}$) over $h_{\text{on}}$ light hours:

$$
\text{DLI} = \frac{\text{PPFD} \cdot h_{\text{on}} \cdot 3600}{10^6} = \text{PPFD} \cdot h_{\text{on}} \cdot 0.0036, \qquad
\text{PPFD} = \frac{\text{DLI} \cdot 10^6}{h_{\text{on}} \cdot 3600}
$$

Each `30 s` tick integrates $\Delta\text{DLI} = \frac{\text{PPFD}_{\text{eff}} \cdot \Delta t}{10^6}$ and resets automatically when crossing `lights_on_time`.

> **Worked example:** Target flower DLI `42 mol/m²/d` requires **`972 µmol/m²/s`** on `12/12` photoperiod, but only **`648 µmol/m²/s`** on an `18/6` autoflower schedule.

### Illuminance (`lx`) to PPFD Conversion

When a light sensor reports Lux (`device_class: illuminance`), KrautControl estimates PPFD with the configurable white-LED factor (`default 0.0185`):

$$
\text{PPFD} \approx \text{Lux} \cdot 0.0185
$$

*(This factor matches modern `3,000–4,000 K` full-spectrum white + `660 nm` red LEDs within roughly `±10–15%`; blurple LEDs or HPS lamps require a different factor.)*

### Linear Thermal Dimming & PPFD Slew Limiting

- **Thermal dimming (`P1` → `P0`):** Above `31.0 °C` (`thermal_dim_start_c`), fixture output ramps down linearly toward `min_dim_percent` as canopy temperature approaches `43.0 °C` (`thermal_critical_shutoff_c`), where `P0` cuts light to `0%`:
  $$
  L_{\text{cap}}(T) = L_{\text{ceil}} - (L_{\text{ceil}} - L_{\text{floor}}) \cdot \frac{\min(T - 31,\, 12)}{12}
  $$
- **Closed-loop `ppfd_target` slew guard:** Adjusts at most **`2.0%` per `30 s` tick** and freezes whenever the tent door is open, during sunrise/sunset ramps, or when a lit canopy reads `≤ 10 µmol/m²/s` (sensor occlusion protection).

## Multi-Sensor Fusion & Outlier Rejection

Implemented in [`engine/fusion.py`](../../../custom_components/kraut_control/engine/fusion.py).

1. **Placement isolation & physical bounds:** Probes marked `monitor_only` are excluded before fusion, outlier filtering, and fault checks (they remain visible in charts only). Plausible control probes must lie within `[−40, +70] °C` and `[1, 100]% RH`.
2. **Placement-aware median outlier filter (`≥ 3` probes):** Computes the median $m$ within co-located probes and rejects deviations beyond `±4.0 °C` or `±12.0% RH`; across distinct vertical placements, wider bounds (`±10.0 °C` / `±30.0% RH`) preserve genuine vertical stratification while still catching a fallen or wet sensor (with `2` probes, wide spread flags degradation without discarding either reading).
3. **Per-channel semantics & `P3` fusion strategy:**
   - **Control (`P3` Leaf VPD / temperature):** Combines active control probes via `AVERAGE` (arithmetic mean), `CANOPY_PRIORITY` (weighted mean: `canopy = 3.0`, `controller_probe = 1.5`, `upper = 1.0`, `lower = 1.0`), or `WORST_CASE` (maximum).
   - **Mold & dew-point guard (`P1`):** Always evaluates conservatively using the highest RH and lowest temperature across active `canopy` + `lower` probes (never less protective than the fused `P3` reading).
   - **Thermal light dimming & shutoff (`P1`/`P0`):** Uses active `canopy` probes first; if all canopy probes go offline or stale, falls back deterministically (`upper → controller_probe → lower`, never `monitor_only`) and flags `sensor_degraded`.
4. **Vertical stratification detection:** When probes exist at distinct vertical levels (`upper`/`canopy` vs. `lower`, or `upper` vs. `canopy`), KrautControl tracks `ΔT` and `ΔRH` top-to-bottom. Sustained gradients above `3.0 °C` or `10.0% RH` trigger a gentle bounded `P3` circulation mixing boost (respecting quiet hours and Drying airflow caps) and a post-warmup Setup Advisor tip.

## PI Exhaust Control, Anti-Windup & Deterministic Priorities

![Deterministic P0-P4 safety priority stack and lights-off dew-point spread control](../../images/guide/ch10-priority-stack-and-dewpoint.svg)

KrautControl's proportional-integral exhaust loop uses conditional integration / anti-windup (Åström & Hägglund, 2006) whenever the tent reaches the physical Lung-Room floor, while lighting conversions follow horticultural PPFD/DLI standards (Bugbee, 2016).

Implemented in [`engine/exhaust_and_air.py`](../../../custom_components/kraut_control/engine/exhaust_and_air.py) (orchestrated by [`engine/climate_plan.py`](../../../custom_components/kraut_control/engine/climate_plan.py)) and [`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py).

### Exhaust PI Law with Asymptotic Anti-Windup

When passive air exchange can cool or dry the tent, exhaust speed combines proportional error (`K_p,temp = 16.0%/°C`, `K_p,vpd = 90.0%/kPa`, `K_p,rh = 4.0%/%`) with a dynamically bounded integral term (`K_i = 2.0`, capped by remaining usable fan headroom $I_{\max} = \max\!\bigl(0,\; (u_{\text{cap}} - u_{\min} - P) / K_i\bigr)$, where $u_{\text{cap}}$ is `effective_fan_cap` or the conflict-balancing cap):

$$
u_{\text{exhaust}} = \text{clamp}_{[u_{\min},\, u_{\text{cap}}]}\!\left(u_{\min} + P + 2.0 \cdot I\right)
$$

Crucially, KrautControl checks **asymptotic authority exhaustion**:

- **Cooling floor reached:** $T_{\text{tent}} \le T_{\text{lung}} + 1.2\text{ °C}$
- **Drying floor reached:** $\text{AH}_{\text{tent}} \le \text{AH}_{\text{lung}} + 0.6\text{ g/m}^3$

Whenever exhaust authority is saturated, the integral $I$ **freezes** instead of winding up — preventing noisy `100%` fan lock-in when the Lung Room itself needs active conditioning.

### Deterministic `P0`–`P4` Priority Stack (No Black-Box AI)

Every actuator command carries an explicit `PriorityTier` (`0` highest, `4` lowest). A lower tier can never override a higher tier, and in shared Lung Rooms [`arbitrate_lung_room`](../../../custom_components/kraut_control/engine/arbiter.py) resolves competing demands deterministically: for opposing heating vs. cooling demands within the same priority tier, a temperature-error margin of `≥ 0.5 °C` wins first, and otherwise ties break by `(priority_tier, phase_mold_sensitivity, growbox_id)` so *Drying* and *Late Flower* always outrank *Seedling* humidification requests. Because the entire control loop is pure, deterministic math, every decision is reproducible offline and inspectable in diagnostics without any cloud or AI dependency.

## Scientific References

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450(1996)035%3C0601:IMFAOS%3E2.0.CO;2). *(Magnus saturation vapor pressure coefficients `0.61094`, `17.625`, `243.04`.)*
- Monteith, J. L., & Unsworth, M. H. (2013). *Principles of Environmental Physics* (4th ed.). Academic Press. *(Leaf-to-air vapor-pressure deficit, stomatal conductance, and ideal-gas water-vapor density.)*
- Bugbee, B. (2016). *Toward an Optimal Spectral Quality for Plant Growth and Development: The Importance of Radiation Capture*. Acta Horticulturae, 1134, 1–12. DOI: [10.17660/ActaHortic.2016.1134.1](https://doi.org/10.17660/ActaHortic.2016.1134.1). *(PPFD, DLI, and white-LED photometric conversion context.)*
- Åström, K. J., & Hägglund, T. (2006). *Advanced PID Control*. ISA. *(PI control with conditional integration / anti-windup under actuator or physical authority saturation.)*

---

[← 09 — Science vs. Bro-Science](./09-science-vs-bro-science.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/10-physik-formeln-und-regelungstechnik.md)
