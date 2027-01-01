# 04 — Climate, VPD & Airflow

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/04-klima-vpd-und-luftfuehrung.md) · [← 03 Light](./03-light-and-photosynthesis.md) · [05 Substrates →](./05-substrates-and-root-zone.md)

**Reading time:** ~7 min · **Related tech doc:** [Phases & VPD](../../PHASES_AND_VPD.md)

Temperature and humidity are often treated as two separate checkboxes on a wall chart, yet plants experience them as a single coupled physical system. Warm air holds dramatically more water vapor than cool air, so `55% RH` at `25 °C` feels completely different to a leaf than `55% RH` at `18 °C`. Understanding **Leaf VPD**, **dew point**, the **leaf boundary layer**, and how air moves through your tent and Lung Room — plus where fans and sensors belong — lets you prevent mold, unlock steady nutrient uptake, and keep fans whisper-quiet without appliances fighting each other.

> [!TIP]
> **Quick & Simple Summary**
>
> - **Temperature and humidity work together:** **Leaf VPD** combines both into one number showing how strongly air pulls moisture from leaves — far more useful than checking temperature or `% RH` alone.
> - **Leaves under LEDs run slightly cooler during the day:** Well-watered leaves typically sit `1.0–2.0 °C` below tent air while lights are on, then match room temperature at night.
> - **Mold risk peaks right after lights-off:** Cooling air makes RH spike sharply — keep dew-point spread `≥ 3.0 °C` in flower (`≥ 3.5 °C` in late flower) and avoid watering `2–3 h` before dark.
> - **Protect your carbon filter from moisture:** Wear accelerates above `60% RH` — with a carbon filter installed, keep exhaust RH consistently below `68%`.
> - **Gentle airflow & smart sensor placement:** Leaves should rustle softly (no direct wind blast); hang your main probe at top-canopy level, lightly shaded from direct LED light.

## On This Page

- [How Temperature, RH & Absolute Humidity Connect](#how-temperature-rh--absolute-humidity-connect)
- [What Is Leaf VPD and Why Does It Matter](#what-is-leaf-vpd-and-why-does-it-matter)
- [Leaf Temperature vs. Air Temperature](#leaf-temperature-vs-air-temperature)
- [Phase-by-Phase Climate & VPD Targets](#phase-by-phase-climate--vpd-targets)
- [Dew Point, Night Spikes & Mold Prevention](#dew-point-night-spikes--mold-prevention)
- [Photoperiod vs. Autoflower Climate Considerations](#photoperiod-vs-autoflower-climate-considerations)
- [Air Exchange, Boundary Layer, Fan & Sensor Placement](#air-exchange-boundary-layer-fan--sensor-placement)
- [Handling Warm & Dry Conflicts (Humidifier at 100%)](#handling-warm--dry-conflicts-humidifier-at-100)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## How Temperature, RH & Absolute Humidity Connect

Think of air as a sponge whose capacity expands with heat:

- **Absolute Humidity (`g/m³`):** The actual grams of water floating in one cubic meter of air — independent of temperature.
- **Relative Humidity (`% RH`):** How *full* the air sponge currently is at its current temperature.

One worked example makes the coupling immediately clear (Alduchov & Eskridge, 1996): tent air at `25.0 °C` and `55% RH` holds **`12.6 g/m³`** of water vapor. Cool that exact air parcel by `6 °C` down to `19.0 °C` at lights-off, and relative humidity jumps straight to **`77.7% RH`** even though not a single drop of extra water entered the tent. Conversely, cooler Lung-Room air at `20.0 °C` and `60% RH` looks “more humid” on a standard hygrometer yet carries only **`10.3 g/m³`** — pulling it into the warmer tent **actively dehumidifies** the canopy by `2.3 g/m³` without a dehumidifier. That is why every air-exchange decision must compare **absolute humidity (`g/m³`)**, never `% RH` alone.

## What Is Leaf VPD and Why Does It Matter

![Leaf VPD map and coupled three-zone g/m³ air exchange diagram](../../images/guide/ch04-vpd-coupled-climate-en.svg)

Rising VPD increases evaporative demand at the stomata until they close to guard against hydraulic stress (Grossiord et al., 2020).

**Vapor Pressure Deficit (VPD)** is the pressure difference between the saturated air inside a leaf's stomatal cavities (`100% RH` at leaf temperature) and the water vapor in the tent air outside. It acts as the **suction engine** pulling water and dissolved minerals from roots to canopy:

- **Too low VPD (`< 0.4 kPa` seedling / `< 0.8 kPa` veg / `< 1.0 kPa` flower):** Air is nearly saturated and transpiration stalls. Because calcium (`Ca²⁺`) moves upward almost exclusively with the xylem transpiration stream and cannot be redistributed via the phloem, chronically low VPD quickly triggers calcium-deficiency symptoms such as rusty spots or twisted young tips even when substrate calcium is plentiful (White & Broadley, 2003). Moist surfaces also invite powdery mildew and *Botrytis* (bud rot); in a controlled flowering trial on kraut, sustained elevated humidity (`78–98% RH`, VPD `0.25–0.62 kPa`) delayed flowering by roughly three weeks and sharply lowered flower biomass and active-compound levels (Corredor-Perilla et al., 2025).
- **Optimal VPD (`0.4–0.8 kPa` seedling/clone, `0.8–1.2 kPa` veg, `1.2–1.6 kPa` flower):** Stomata stay wide open for rapid CO₂ intake while pulling water and nutrients smoothly through the plant.
- **Too high VPD (`> 1.6–1.8 kPa`):** Evaporative demand outpaces root water supply. Stomata close progressively to guard against hydraulic stress (Grossiord et al., 2020), curbing CO₂ assimilation and curling leaf margins upward (“tacoing”), while high water loss relative to nutrient uptake concentrates mineral salts inside the substrate.

## Leaf Temperature vs. Air Temperature

Old HPS lamps radiate intense downward infrared heat directly onto leaves, whereas modern LEDs push most waste heat upward by convection from heatsinks and drivers. That keeps LED-lit leaves roughly **`1.3 °C` cooler** than under HPS at equal light intensity (Nelson & Bugbee, 2015).

Even more decisive than the fixture type is **evaporative cooling through active transpiration** (Nelson & Bugbee, 2015): well-watered, actively transpiring leaves under LEDs typically sit **`1.0–2.0 °C` below ambient air** while lights are on (KrautControl default: **`−1.5 °C`**). When water stress or stagnant air slows evaporation, even LED-lit leaves warm back toward — or above — air temperature. A quick spot-check with an inexpensive handheld IR thermometer confirms the real offset in your tent.

At typical `24–26 °C` canopy temperatures, that `1.5 °C` difference already shifts VPD by **`~0.25–0.30 kPa`**. At `25.0 °C` air and `55% RH` (Alduchov & Eskridge, 1996):

- **Air VPD** = `1.42 kPa`
- **Leaf VPD** (at `23.5 °C` leaf temp) = **`1.15 kPa`** (`0.27 kPa` lower — dead center for Late Veg / Stretch, whereas Air VPD falsely reads like Mid Flower).

Once lights switch off, stomata close, evaporative cooling stops, and leaf temperature converges back toward air temperature (`~0.0 °C` offset).

## Phase-by-Phase Climate & VPD Targets

| Phase | Day Air Temp | Night Air Temp | Target RH | Hard Max RH | Target Leaf VPD (Day) | Min Dew-Point Spread |
| --- | --- | --- | --- | --- | --- | --- |
| **Propagation / Cloning** | `24.5–26.0 °C` | `22.0–23.5 °C` | `68%`* | `68%`* | `0.30–0.60 kPa` | `1.5 °C` |
| **Seedling / Clone** | `24.0–25.0 °C` | `21.5–22.5 °C` | `65–68%`* | `68%`* | `0.40–0.80 kPa` | `2.5 °C` |
| **Early Veg** | `24.5–25.5 °C` | `21.0–22.0 °C` | `60–65%` | `68%` | `0.80–1.00 kPa` | `2.5 °C` |
| **Late Veg** | `24.5–25.5 °C` | `20.5–21.5 °C` | `55–60%` | `65%` | `0.90–1.20 kPa` | `2.5 °C` |
| **Stretch** | `24.0–25.0 °C` | `22.0–23.0 °C` | `52–58%` | `62%` | `1.00–1.30 kPa` | `3.0 °C` |
| **Early / Mid Flower** | `24.0–25.0 °C` | `20.0–21.0 °C` | `48–52%` | `58%` | `1.20–1.40 kPa` | `3.0 °C` |
| **Late Flower** | `22.0–24.0 °C` | `18.0–20.0 °C` | `42–48%` | `52%` | `1.30–1.60 kPa` | `3.5 °C` |

*\*With a propagation dome or without an activated carbon filter: target RH `75–85%` (`88%` hard max) in Propagation / Cloning and `65–72%` (`75%` hard max) in Seedling / Clone. Post-harvest targets for **Drying** (`18.0–20.0 °C`, `55–60% RH`, `62%` max, `0.75–1.05 kPa` air VPD, `≥ 3.0 °C` spread) and **Curing** (`17.0–21.0 °C`, `58–62% RH`, `64%` max) are covered in [Chapter 09](./09-harvest-drying-and-curing.md).*

**Daytime VPD vs. Nighttime Climate:** The **Leaf VPD band** governs active stomatal transpiration while lights are on. Once lights turn off and stomata close, do not overheat or over-dry the tent to `< 30–35% RH` chasing `1.4–1.6 kPa` at `18–20 °C` — at night, **RH ceilings and dew-point spread** take priority to prevent condensation.

> [!IMPORTANT]
> **Activated Carbon Filter Limit:** Above roughly **`60% RH`**, water vapor increasingly competes with organic odor molecules for activated carbon micropores and accelerates filter wear; above **`68–70% RH`**, pore filling causes odor-adsorption capacity to drop sharply (Rudisill et al., 1992). Once a carbon filter is mounted, keep tent exhaust below `68% RH` — use a small vented propagation dome for high-humidity clones instead of fogging the whole tent.

## Dew Point, Night Spikes & Mold Prevention

The single highest mold window in indoor growing occurs **`15–45 min` after lights-off**:

1. The LED switches off and canopy temperature drops `3–6 °C`.
2. At constant absolute humidity, relative humidity jumps immediately by **`10–25 percentage points`**.
3. Residual transpired moisture lingers inside dense colas; if the cooling inner bud nears the **dew point**, microscopic water films condense directly on flower tissue — and free surface water or microclimate humidity `> 90–95% RH` is exactly what *Botrytis cinerea* conidia need to germinate and trigger bud rot (Williamson et al., 2007; Punja & Ni, 2021). That is why a sensor safety margin (`≥ 3.0 °C` in flower, `≥ 3.5 °C` in late flower) matters long before a tent hygrometer ever reads `100% RH`.

**Four proven habits to eliminate night spikes:**

- **Stop watering `2–3 h` before lights-off** so substrate evaporation and canopy transpiration taper before darkness arrives.
- **Keep day/night temperature difference (DIF = `T_day − T_night`) moderate (`2–4 °C`)** — and even tighter (`~2 °C` DIF) during Stretch: a smaller or zero DIF reliably curbs internode elongation across many ornamentals (Erwin et al., 1989); kraut-specific stretch evidence remains sparse, yet a narrow Stretch DIF reliably prevents severe night RH spikes.
- **Schedule lights-on at night during hot summers** (`20:00–08:00` for `12/12`) so cool night air offsets LED heat while warm daytime air keeps dark-period RH down.
- **Condition the Lung Room (`≤ 62% RH`):** Dehumidifying the surrounding room lowers intake `g/m³` smoothly and avoids trapping compressor waste heat inside a small tent.

## Photoperiod vs. Autoflower Climate Considerations

Both genetics share the **same Leaf VPD, circulation, and mold-ceiling physics** during flowering, but their day/night rhythm changes your climate workload:

- **Autoflower flowering (`18/6` or `20/4`):** Stomata transpire across **`18–20 h` per day** — releasing more daily water vapor into the Lung Room (plus extra daily heat if LEDs are not dimmed to match DLI; see [Chapter 03](./03-light-and-photosynthesis.md)) — while the shorter `4–6 h` dark window cools less deeply than a 12-hour night (and opening the tent briefly for maintenance will not cause photoperiod light-leak stress).
- **Photoperiod flowering (`12/12`):** Twelve uninterrupted hours of darkness allow walls, pots, and dense buds to cool all the way down to ambient room temperature — making **pre-darkness purge**, **dew-point margin (`≥ 3.0–3.5 °C`)**, and overnight Lung-Room dehumidification especially critical.

## Air Exchange, Boundary Layer, Fan & Sensor Placement

Good hardware in the wrong position still creates bad microclimates:

- **Intake low, exhaust high & no air short-circuit:** Warm, humid air naturally rises. Open passive intakes near the bottom (use dark duct bends or fine mesh filters to block light leaks and dust) and pull exhaust from the top ceiling through your carbon filter (see [Chapter 00](./00-planning-and-setup-basics.md) for `1–2×` tent volume/min sizing). Always route humid exhaust away from passive intakes so moist air is not drawn straight back in.
- **Slight negative pressure:** Tent fabric should bow gently inward so 100% of aroma passes through the carbon filter instead of leaking through zippers.
- **Leaf boundary layer & layered canopy circulation (`~0.3–0.5 m/s`):** Every leaf is wrapped in a thin **boundary layer** of humid, CO₂-depleted stagnant air. Raising canopy air speed from still air to gentle movement around **`~0.3–0.5 m/s`** sharply lowers boundary-layer resistance, lifting net photosynthesis (which plateaus near `0.5 m/s`) and transpiration while breaking up humid pockets inside dense colas (Kitaya et al., 2003). Place one gentle oscillating fan slightly *above* or across the top canopy and, in dense flower tents, a second gentle fan moving air *under* the skirted canopy. Leaves should rustle softly — never blast a single branch point-blank (which strips the boundary layer unevenly and causes curled “wind-burn” claws).
- **Lung-Room ventilation (Direct vs. HRV vs. ERV):** When the surrounding room uses mechanical whole-room ventilation, the exchanger core shapes drying power: **direct exhaust** exchanges full outdoor heat and moisture; a **heat-recovery exchanger (HRV)** (`~88%` heat, `0%` moisture recovery) uses dry winter air to dehumidify the room without chilling it; an **enthalpy exchanger (ERV)** (`~82%` heat, `~58%` moisture recovery) preserves winter humidity but reduces summer outdoor drying capacity, so an active room dehumidifier assists earlier. *(Never enable negative-pressure room exhaust in rooms with open fireplaces or room-air-dependent gas heaters.)*
- **Accurate sensor placement & care:** Never lay a hygrometer on wet soil, directly in an exhaust stream, or in ultrasonic humidifier mist (droplets and mineral dust skew capacitive RH sensors). Hang your main **Canopy** probe at **top-bud level**, ideally shielded from direct LED light by a small white cap so radiant heating does not skew readings `1–2 °C` high. Place multiple probes side by side briefly before mounting to spot factory offsets.
- **Multi-probe setups & stratification:** When running two or more probes, assign each device's role under **Configure → Sensor placement**:
  - **Canopy:** Primary Leaf VPD and thermal dimming/shutoff control.
  - **Upper** (near lamp/exhaust): Tracks heat pockets and vertical spread without false-tripping thermal dimming — pair with **Canopy priority** fusion so `3×` canopy weighting keeps lamp heat from skewing Leaf VPD.
  - **Lower** (below canopy / near substrate): Paired with **Canopy** in the worst-case mold/dew-point channel to catch cool, humid pockets early.
  - **Controller probe** or **Monitor only:** Charted without affecting control or alerts.
  A sustained top-to-bottom spread above `3.0 °C` or `10% RH` points to weak mixing — aim a gentle circulation fan across the canopy boundary and let KrautControl run its `P3` stratification mixing boost.

## Handling Warm & Dry Conflicts (Humidifier at 100%)

In heated living spaces or dry summer weather, a lit tent often faces a classic tug-of-war: **canopy temperature is slightly above target while RH is too low (high Leaf VPD)** and the humidifier is already running flat out. Cranking tent exhaust to `100%` pulls in even drier room air (lower `g/m³`), washing out moisture faster than the humidifier can replace it.

**Practical levers that solve the root cause:**

- **Condition the Lung Room instead of fighting exhaust:** Moving or upsizing the humidifier into the surrounding Lung Room raises intake `g/m³` so every cubic meter drawn into the tent starts closer to target VPD *(use RO/distilled water in ultrasonic humidifiers — or choose an evaporative wick unit — so mineral dust does not clog carbon-filter pre-filters or RH probes)*.
- **Cut sensible heat inside the tent:** Mount detachable LED drivers outside the tent, shift lights-on into cooler night hours, or trim peak light intensity slightly (or enable opt-in heat-limited light dimming) during extreme dry spells.
- **Use LED thermal headroom:** Under modern LEDs, raising **Day temperature offset** by `+1.0` to `+1.5 °C` often lets KrautControl keep exhaust calm and Leaf VPD locked in without harming vigor.

## How KrautControl Helps

- **Dynamic Day/Night Stomatal Leaf VPD:** Smoothly ramps leaf offset between `−1.5 °C` (day) and `0.0 °C` (night) over `15 min` — or fuses an IR leaf thermometer with `±5.0 °C` clamping — and switches dark-period control to RH targets, hard ceilings, and dew-point safety once stomata close.
- **Coupled 3-Zone Psychrometrics & Conflict Balancing:** Compares **Tent ↔ Lung Room ↔ Outdoor** absolute humidity (`g/m³`) including HRV/ERV heat-exchanger and summer-bypass modeling, freezes PI windup at physical limits, automatically balances `P3` exhaust and room ventilation in cooling-vs-humidity or drying-vs-heat/cold conflicts (while keeping `P0`/`P1` thermal protection and mold ceilings unconditional), and surfaces active trade-offs directly on status cards.
- **Psychrometric Pre-Darkness Purge & Mold Guards:** Projects predicted nighttime RH at constant `g/m³` during the final `20 min` before lights-off, pauses humidification and scales dry-exhaust purging proportionally (up to `70%` exhaust) when night RH would exceed target, enforces the `68% RH` carbon-filter limit (plus quadratic wear tracking above `60% RH`), and triggers `condensation_risk` (**Condensation / mold risk**) and `lung_room_mold_risk` alerts before dew-point contact occurs.
- **Layered Canopy Circulation & Optional Breeze Variation:** Circulation fans follow a clear hierarchy: Drying `25%` anti-case-hardening cap (with a `20%` flowering/mold anti-stagnation floor), `P1` mold/heat overrides, `P3` RH/heat boosts, and proportional `P3` vertical stratification mixing (`+15` to `+30` percentage points in `5%` steps when multi-probe `|ΔT| > 3.0 °C` or `|ΔRH| > 10%`). On top of baseline airflow, the opt-in **Canopy breeze variation** toggle adds a gentle `6 min` wave (`+0` to `+15` percentage points for variable/stepped fans; pure on/off switches stay steady to protect relays). Active reasons and limit chips appear directly on the **Regulated devices** card.

## Scientific References

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450%281996%29035%3C0601:IMFAOS%3E2.0.CO;2). *(Exact Magnus saturation vapor-pressure coefficients used in KrautControl's psychrometric engine for vapor pressure, dew point, and absolute humidity.)*
- Grossiord, C., Buckley, T. N., Cernusak, L. A., Novick, K. A., Poulter, B., Siegwolf, R. T. W., Sperry, J. S., & McDowell, N. G. (2020). *Plant responses to rising vapor pressure deficit*. New Phytologist, 226(6), 1550–1566. DOI: [10.1111/nph.16485](https://doi.org/10.1111/nph.16485). *(Stomatal closure, hydraulic stress, and transpiration mechanics across VPD bands.)*
- White, P. J., & Broadley, M. R. (2003). *Calcium in Plants*. Annals of Botany, 92(4), 487–511. DOI: [10.1093/aob/mcg164](https://doi.org/10.1093/aob/mcg164). *(Xylem-bound calcium transport via the transpiration stream and why chronically low VPD triggers calcium-deficiency disorders.)*
- Corredor-Perilla, I. C., Kwon, T.-H., & Park, S.-H. (2025). *Elevated relative humidity significantly decreases ca…oid concentrations while delaying flowering development in Ca…is sativa L.* Frontiers in Plant Science, 16, 1678142. DOI: [10.3389/fpls.2025.1678142](https://doi.org/10.3389/fpls.2025.1678142). *(Direct flowering trial in kraut showing that sustained high RH / low VPD delayed flowering and sharply reduced flower biomass and secondary metabolites.)*
- Nelson, J. A., & Bugbee, B. (2015). *Analysis of Environmental Effects on Leaf Temperature under Sunlight, High Pressure Sodium and Light Emitting Diodes*. PLOS ONE, 10(10), e0138930. DOI: [10.1371/journal.pone.0138930](https://doi.org/10.1371/journal.pone.0138930). *(Leaf energy balance under LED vs. HPS: roughly `1.3 °C` cooler foliage under LEDs and the dominant role of transpiration and plant water status.)*
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of hydrocarbons and water on BPL activated carbon*. Industrial & Engineering Chemistry Research, 31(4), 1122–1130. DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022). *(Competitive water-vapor adsorption in activated carbon micropores above `~60% RH` and sharp capacity drop above `68–70% RH`.)*
- Williamson, B., Tudzynski, B., Tudzynski, P., & van Kan, J. A. L. (2007). *Botrytis cinerea: the cause of grey mould disease*. Molecular Plant Pathology, 8(5), 561–580. DOI: [10.1111/j.1364-3703.2007.00417.x](https://doi.org/10.1111/j.1364-3703.2007.00417.x). *(Epidemiology of grey mould: role of free surface water, condensation, and high microclimate RH in spore germination and infection.)*
- Punja, Z. K., & Ni, L. (2021). *The bud rot pathogens infecting ca…is (Ca…is sativa L., ma…na) inflorescences: symptomology, species identification, pathogenicity and biological control*. Canadian Journal of Plant Pathology, 43(6), 827–854. DOI: [10.1080/07060661.2021.1936650](https://doi.org/10.1080/07060661.2021.1936650). *(Bud rot pathogens such as Botrytis cinerea inside dense inflorescences and the importance of microclimate humidity and air movement.)*
- Erwin, J. E., Heins, R. D., & Karlsson, M. G. (1989). *Thermomorphogenesis in Lilium longiflorum*. American Journal of Botany, 76(1), 47–52. DOI: [10.1002/j.1537-2197.1989.tb11283.x](https://doi.org/10.1002/j.1537-2197.1989.tb11283.x). *(Foundational study establishing the DIF concept — day minus night temperature — for controlling internode elongation in ornamentals.)*
- Kitaya, Y., Tsuruyama, J., Shibuya, T., Yoshida, M., & Kiyota, M. (2003). *Effects of air current speed on gas exchange in plant leaves and plant canopies*. Advances in Space Research, 31(1), 177–182. DOI: [10.1016/S0273-1177(02)00747-0](https://doi.org/10.1016/S0273-1177%2802%2900747-0). *(Reduction of leaf boundary-layer resistance and gains in photosynthesis and transpiration at gentle air speeds around `0.2–0.5 m/s`.)*

---

[← 03 — Light & Photosynthesis](./03-light-and-photosynthesis.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/04-klima-vpd-und-luftfuehrung.md) · [Next: 05 — Substrates & Root Zone →](./05-substrates-and-root-zone.md)
