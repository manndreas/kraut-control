# 03 — Climate, VPD & Airflow

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/03-klima-vpd-und-luftfuehrung.md) · [← 02 Light](./02-light-and-photosynthesis.md) · [04 Substrates →](./04-substrates-and-root-zone.md)

**Reading time:** ~6 min · **Related tech doc:** [Phases & VPD](../../PHASES_AND_VPD.md)

Temperature and humidity are often treated as two separate checkboxes on a wall chart, yet plants experience them as a single coupled physical system. Warm air holds dramatically more water vapor than cool air, so `55% RH` at `25 °C` feels completely different to a leaf than `55% RH` at `18 °C`. Understanding **Leaf VPD**, **dew point**, and how air moves through your tent and Lung Room — plus where fans and sensors belong — lets you prevent mold, unlock steady nutrient uptake, and keep fans whisper-quiet without appliances fighting each other.

> [!TIP]
> **At a Glance (TL;DR)**
>
> - **Leaf VPD (`kPa`)** measures the real drying pull on a leaf's stomata — far more accurate than looking at temperature or RH separately.
> - Transpiring leaves under LEDs are typically **`1.0–2.0 °C` cooler than tent air** during lights-on and equalize near `0 °C` offset at night.
> - **Dew-point spread** (`T_leaf − T_dew`) is your #1 mold early-warning metric: keep it `≥ 3.0 °C` in flower and `≥ 3.5 °C` in late flower.
> - **Sensor placement matters:** Hang your primary canopy probe shaded from direct LED radiation right at top-canopy height.

## On This Page

- [How Temperature, RH & Absolute Humidity Connect](#how-temperature-rh--absolute-humidity-connect)
- [What Is Leaf VPD and Why Does It Matter](#what-is-leaf-vpd-and-why-does-it-matter)
- [Leaf Temperature vs. Air Temperature](#leaf-temperature-vs-air-temperature)
- [Phase-by-Phase Climate & VPD Targets](#phase-by-phase-climate--vpd-targets)
- [Dew Point, Night Spikes & Mold Prevention](#dew-point-night-spikes--mold-prevention)
- [Photoperiod vs. Autoflower Climate Considerations](#photoperiod-vs-autoflower-climate-considerations)
- [Air Exchange, Fan & Sensor Placement](#air-exchange-fan--sensor-placement)
- [Handling Warm & Dry Conflicts (Humidifier at 100%)](#handling-warm--dry-conflicts-humidifier-at-100)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## How Temperature, RH & Absolute Humidity Connect

Think of air as a sponge whose capacity expands with heat:

- **Absolute Humidity (`g/m³`):** The actual grams of water floating in one cubic meter of air.
- **Relative Humidity (`% RH`):** How *full* the air sponge currently is at its current temperature.

When air cools down at lights-off, the exact same amount of water (`g/m³`) suddenly fills a much higher percentage of the smaller cold sponge — causing `% RH` to shoot upward even though no extra water entered the tent! Conversely, warming up chilly incoming air lowers `% RH` automatically without a dehumidifier.

## What Is Leaf VPD and Why Does It Matter

![Leaf VPD map and coupled three-zone g/m³ air exchange diagram](../../images/guide/ch03-vpd-coupled-climate.svg)

Rising VPD increases evaporative demand at the stomata until they close to guard against hydraulic stress (Grossiord et al., 2020).

**Vapor Pressure Deficit (VPD)** is the pressure difference between the saturated air inside a leaf's stomatal cavities (`100% RH` at leaf temperature) and the water vapor in the tent air outside. It acts as the **suction engine** pulling water and dissolved minerals from roots to canopy:

- **Too low VPD (`< 0.4 kPa` veg / `< 0.8 kPa` flower):** Air is nearly saturated. Transpiration stalls, calcium transport stops (causing rusty spots and twisted new growth), and moist surfaces invite powdery mildew and *Botrytis* (bud rot).
- **Optimal VPD (`0.8–1.2 kPa` veg, `1.2–1.6 kPa` flower):** Stomata stay wide open for rapid CO₂ intake while pulling water and nutrients smoothly through the plant.
- **Too high VPD (`> 1.6–1.8 kPa`):** Evaporation outpaces root uptake. Stomata close to avoid wilting, halting CO₂ uptake, curling leaf margins upward (“tacoing”), and concentrating mineral salts inside the substrate as plants drink excess water.

## Leaf Temperature vs. Air Temperature

Old HPS lamps threw intense radiant infrared heat onto leaves, making foliage *warmer* than tent air. Modern LEDs emit almost no radiant IR, so evaporative cooling typically puts transpiring leaves **`~1.5 °C` cooler** than ambient air during lights-on (Nelson & Bugbee, 2015).

That `1.5 °C` difference shifts VPD by **`~0.25–0.35 kPa`**! At `25.0 °C` air and `55% RH` (Alduchov & Eskridge, 1996):

- **Air VPD** = `1.42 kPa`
- **Leaf VPD** (at `23.5 °C` leaf temp) = **`1.15 kPa`** — dead center for Late Veg / Stretch.

Once lights switch off, stomata close, evaporative cooling stops, and leaf temperature converges back toward air temperature (`~0.0 °C` offset).

## Phase-by-Phase Climate & VPD Targets

| Phase | Day Air Temp | Night Air Temp | Target RH | Target Leaf VPD (Day) | Min Dew-Point Spread |
| --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `24.0–25.0 °C` | `21.5–22.5 °C` | `65–68%`* | `0.40–0.80 kPa` | `2.5 °C` |
| **Early Veg** | `24.5–25.5 °C` | `21.0–22.0 °C` | `60–65%` | `0.80–1.00 kPa` | `2.5 °C` |
| **Late Veg** | `24.5–25.5 °C` | `20.5–21.5 °C` | `55–60%` | `0.90–1.20 kPa` | `2.5 °C` |
| **Stretch** | `24.0–25.0 °C` | `22.0–23.0 °C` | `52–58%` | `1.00–1.30 kPa` | `3.0 °C` |
| **Early / Mid Flower** | `24.0–25.0 °C` | `20.0–21.0 °C` | `48–52%` | `1.20–1.40 kPa` | `3.0 °C` |
| **Late Flower** | `22.0–24.0 °C` | `18.0–20.0 °C` | `42–48%` | `1.30–1.60 kPa` | `3.5 °C` |

*\*Up to `65–72%` inside a propagation dome or when no activated carbon filter is mounted.*

**Daytime VPD vs. Nighttime Climate:** The **Leaf VPD band** governs active stomatal transpiration while lights are on. Once lights turn off and stomata close, do not overheat or over-dry the tent to `< 30% RH` chasing `1.4 kPa` at `18–20 °C` — at night, **RH ceilings and dew-point spread** take priority to prevent condensation.

> [!IMPORTANT]
> **Activated Carbon Filter Limit:** Granular activated carbon loses odor-adsorption capacity quickly above **`68–70% RH`** as water vapor plugs micropores (Rudisill et al., 1992). Once a carbon filter is mounted, keep tent exhaust below `68% RH` — use a small local dome for high-humidity clones instead of fogging the whole tent.

## Dew Point, Night Spikes & Mold Prevention

The single highest mold window in indoor growing occurs **15–45 minutes after lights-off**:

1. The LED switches off and canopy temperature drops `3–6 °C`.
2. Relative humidity jumps `15–25%` instantly as the air cools.
3. If dense inner flowers cool to the **dew point**, microscopic water droplets condense inside the buds — giving *Botrytis cinerea* spores everything they need to germinate.

**Four proven habits to eliminate night spikes:**

- **Stop watering `2–3 hours` before lights-off** so transpiration tapers before darkness arrives.
- **Keep day/night drop moderate (`2–4 °C`)** — and even tighter (`~2 °C`) during Stretch, which likely helps curb stem elongation (well documented in ornamentals, hardly studied in kraut).
- **Schedule lights-on at night during hot summers** (`20:00–08:00` for `12/12`) so cool night air offsets LED heat while warm daytime air keeps dark-period RH down!
- **Condition the Lung Room (`≤ 62% RH`):** Dehumidifying the surrounding room is far gentler and avoids trapping compressor waste heat inside a small tent.

## Photoperiod vs. Autoflower Climate Considerations

Both genetics share the **same Leaf VPD and mold-ceiling physics** during flowering, but their day/night rhythm changes your climate workload:

- **Autoflower flowering (`18/6` or `20/4`):** Longer lit hours mean **more total daily heat and transpiration vapor** entering the Lung Room, while the shorter `4–6 h` dark window cools less deeply than a 12-hour night (and opening the tent briefly for maintenance will not cause photoperiod light-leak stress).
- **Photoperiod flowering (`12/12`):** Twelve uninterrupted hours of darkness allow walls, pots, and dense buds to cool all the way down to ambient room temperature — making **pre-darkness purge**, **dew-point margin (`≥ 3.0–3.5 °C`)**, and overnight Lung-Room dehumidification especially critical.

## Air Exchange, Fan & Sensor Placement

Good hardware in the wrong position still creates bad microclimates:

- **Intake low, exhaust high:** Warm, humid air naturally rises. Open passive intakes near the bottom (use dark duct bends or mesh filters to block light leaks and dust) and pull exhaust from the top ceiling through your carbon filter.
- **Slight negative pressure:** Tent fabric should bow gently inward so 100% of aroma passes through the carbon filter instead of leaking through zippers.
- **Layered canopy circulation:** Place one gentle oscillating fan slightly *above* or across the top canopy and, in dense flower tents, a second low fan moving air *under* the skirted canopy. Leaves should rustle softly — never blast a single branch point-blank (which causes curled “wind-burn” claws).
- **Accurate sensor placement:** Never lay a hygrometer on wet soil or directly in an exhaust stream. Hang your main **Canopy** probe at **top-bud level**, ideally shielded from direct LED light by a small white cap so radiant heating doesn't skew readings `1–2 °C` high.
- **Multi-probe setups & stratification:** When running two or more probes, assign each physical device's role under **Configure → Sensor placement**: **Canopy** (primary Leaf VPD and thermal dimming/shutoff), **Upper** (near lamp/exhaust — detects heat pockets without distorting canopy VPD), **Lower** (below canopy / near substrate — catches cool, humid mold pockets), **Controller probe**, or **Monitor only** (charted without affecting control or alerts). A sustained vertical spread above `3 °C` or `10% RH` between top and bottom points to weak vertical air mixing — aim a circulation fan gently across the canopy boundary and let KrautControl apply its `P3` stratification mixing boost.

## Handling Warm & Dry Conflicts (Humidifier at 100%)

In heated living spaces or dry summer weather, a lit tent often faces a classic tug-of-war: **canopy temperature is slightly above target while RH is too low (high Leaf VPD)** and the humidifier is already running flat out. Cranking tent exhaust to `100%` pulls in even drier room air, washing out moisture faster than the humidifier can replace it.

**Practical levers that solve the root cause:**

- **Condition the Lung Room instead of fighting exhaust:** Moving or upsizing the humidifier into the surrounding Lung Room raises intake `g/m³` so every cubic meter drawn into the tent starts closer to target VPD.
- **Cut sensible heat inside the tent:** Mount detachable LED drivers outside the tent, shift lights-on into cooler night hours, or trim peak light intensity slightly during dry spells.
- **Use LED thermal headroom:** Under modern LEDs (cooler leaf surface than HPS), raising **Day temperature offset** by `+1.0 to +1.5 °C` often lets KrautControl keep exhaust calm and Leaf VPD locked in without harming vigor.

## How KrautControl Helps

- **Dynamic Day/Night Stomatal Leaf VPD:** Smoothly ramps leaf offset from `−1.5 °C` (day) to `0.0 °C` (night) over 15 minutes — or fuses an IR leaf thermometer with `±5 °C` clamping — and switches dark-period control to RH and dew-point safety once stomata close.
- **Coupled 3-Zone Psychrometrics & Conflict Balancing:** Compares **Tent ↔ Lung Room ↔ Outdoor** absolute humidity (`g/m³`), freezes PI windup at physical limits, automatically balances `P3` exhaust and room ventilation when cooling conflicts with preserving humidity (while keeping `P1` thermal dimming and mold ceilings unconditional), and surfaces active trade-offs directly on status cards.
- **Pre-Darkness Purge & Mold Guards:** Flushes damp air right before lights-off, enforces the `68% RH` carbon-filter limit, and triggers `condensation_risk` and `lung_room_mold_risk` alerts before dew-point contact occurs.
- **Layered Canopy Circulation & Optional Breeze Variation:** Automatically steps circulation through a clear hierarchy — Drying `25%` anti-case-hardening lock, `P1` mold/heat overrides, `P3` RH/heat boosts, proportional `P3` vertical stratification mixing (`+15..+30 pp` in `5%` steps when multi-probe `ΔT > 3 °C` or `ΔRH > 10%`), and baseline canopy airflow with an opt-in **Canopy breeze variation** toggle (`+0..+15%` above baseline, `6 min` deterministic wave for variable/stepped fans; pure on/off switches stay steady to protect relays) — with active reasons and quiet/max caps surfaced on the **Regulated Devices** card.

## Scientific References

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450(1996)035%3C0601:IMFAOS%3E2.0.CO;2). *(Exact Magnus saturation vapor-pressure coefficients used in KrautControl's psychrometric engine.)*
- Grossiord, C., Buckley, T. N., Cernusak, L. A., Novick, K. A., Poulter, B., Siegwolf, R. T. W., Sperry, J. S., & McDowell, N. G. (2020). *Plant responses to rising vapor pressure deficit*. New Phytologist, 226(6), 1550–1566. DOI: [10.1111/nph.16485](https://doi.org/10.1111/nph.16485). *(Stomatal closure, hydraulic stress, and transpiration mechanics across VPD bands.)*
- Nelson, J. A., & Bugbee, B. (2015). *Analysis of Environmental Effects on Leaf Temperature under Sunlight, High Pressure Sodium and Light Emitting Diodes*. PLOS ONE, 10(10), e0138930. DOI: [10.1371/journal.pone.0138930](https://doi.org/10.1371/journal.pone.0138930). *(Why LED-grown leaves typically run cooler than ambient air compared to HPS lighting.)*
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of hydrocarbons and water on BPL activated carbon*. Industrial & Engineering Chemistry Research, 31(4), 1122–1130. DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022). *(Moisture saturation limits in granular activated carbon filters.)*

---

[← 02 — Light & Photosynthesis](./02-light-and-photosynthesis.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/03-klima-vpd-und-luftfuehrung.md) · [Next: 04 — Substrates & Root Zone →](./04-substrates-and-root-zone.md)
