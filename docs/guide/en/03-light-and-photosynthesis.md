# 03 — Light & Photosynthesis

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/03-licht-und-photosynthese.md) · [← 02 Propagation & Breeding](./02-propagation-clones-and-breeding.md) · [04 Climate & VPD →](./04-climate-vpd-and-airflow.md)

**Reading time:** ~6 min · **Related tech doc:** [Phases & VPD](../../PHASES_AND_VPD.md)

Light is literally the food source of your plants: water and nutrients supply building blocks, while photons provide the energy to turn carbon dioxide into sugars, stems, flowers, and aromatic resin. Yet lighting is also one of the easiest places to waste money or accidentally stress a healthy tent — either by buying inefficient fixtures marketed with inflated “watt-equivalent” claims, or by blasting seedlings and autoflowers with far more daily light than they can process. This chapter explains how to choose a solid LED, how **PPFD** and **DLI** really work, how to set hanging height, and where light hits diminishing returns.

> [!TIP]
> **Quick & Simple Summary**
>
> - **Daily light dose (DLI) matters, not watts or lumens:** Plants care how much usable light reaches the canopy across the whole day — not marketing numbers on the box.
> - **How to spot a solid grow LED:** True wall draw (`300–400 W/m²`), high efficiency (`≥ 2.5 µmol/J`), full-spectrum white + `660 nm` red diodes, even corner spread, and smooth dimming.
> - **More light is not automatically better:** For home tents at normal room CO₂, the sweet spot in flower is around **`850–1,000 µmol/m²/s`** on `12/12` (or **`600–770 µmol/m²/s`** on `18/6` for autoflowers). Beyond that, heat, nutrient demand, and power cost climb faster than gains.
> - **Hang at the right height and use the dimmer:** Hanging at the recommended height (`30–45 cm`) lights corners evenly; dial intensity with the dimmer rather than dropping the lamp too close.
> - **Darkness in flower means pitch dark:** During `12/12` flowering nights, block all stray light — including camera night-vision LEDs.

## On This Page

- [Choosing a Grow Light (Practical Basics)](#choosing-a-grow-light-practical-basics)
- [PAR, PPFD & Daily Light Integral (DLI)](#par-ppfd--daily-light-integral-dli)
- [Spectrum & Photomorphogenesis](#spectrum--photomorphogenesis)
- [Target DLI, PPFD & Hanging Height by Phase](#target-dli-ppfd--hanging-height-by-phase)
- [Photoperiod vs. Autoflower Lighting Strategy](#photoperiod-vs-autoflower-lighting-strategy)
- [Light Saturation, CO₂ & Liebig's Law](#light-saturation-co₂--liebigs-law)
- [Measuring Light Accurately](#measuring-light-accurately)
- [Shifting Light Cycles & Photoperiods Safely](#shifting-light-cycles--photoperiods-safely)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## Choosing a Grow Light (Practical Basics)

Ignore “1000W equivalent” product titles — always check the **actual power draw from the wall** (roughly **`300–400 W/m²`** or `~800–1,100 µmol/s` photon flux per square meter) and a published **PPFD map** for your exact tent size:

- **Bar-style LEDs vs. Quantum Boards:** Multi-bar fixtures spread diodes close to the tent edges, giving dramatically more even corner-to-corner PPFD and better passive heat dissipation (especially in `80 × 80 cm` and larger tents). Compact quantum boards work great in `60 × 60 cm` tents and propagation cabinets.
- **Efficiency (`µmol/J`):** Quality modern full-spectrum fixtures (white + `660 nm` red) achieve **`2.5–3.0+ µmol/J`** true system efficacy — accounting for current droop, thermal droop, optical, and driver losses rather than bare diode datasheet claims (Kusuma et al., 2020). Higher efficiency means more usable photons and less waste heat to exhaust.
- **Dimmability & Smart Control:** Always pick a fixture with smooth dimming (`10–100%`) so seedlings aren't cooked at full blast. Fixtures supporting `0–10 V` / PWM dimming (via ESPHome, Shelly, or smart controllers) unlock KrautControl's automatic sunrise/sunset ramps, phase presets, and thermal protection dimming. If a dimmer leaves faint afterglow at `0%`, pair it with an upstream relay or smart plug for clean dark-period cutoffs.
- **Remote driver mounting (bonus):** LED drivers typically operate at `85–95%` efficiency (Kusuma et al., 2020). Mounting the driver outside the tent cuts indoor heat load by `~5–10%` (for modern high-efficiency drivers) in warm summer rooms.

## PAR, PPFD & Daily Light Integral (DLI)

![PPFD canopy distribution, hanging height, and DLI curves for 18 h vs. 12 h](../../images/guide/ch03-ppfd-dli-distance-en.svg)

- **PAR (Photosynthetically Active Radiation, `400–700 nm`):** The wavelength band driving chlorophyll and carotenoid photosynthesis, grounded in crop photosynthetic action and quantum-yield curves (McCree, 1972). Lumens measure human eye brightness (peaking at `555 nm` green), not plant-usable photons.
- **PPFD (`µmol/m²/s`):** Instantaneous photon flux landing on one square meter of canopy every second — like measuring rain rate in `mm/hour`.
- **DLI (`mol/m²/d`):** Total photons collected across the entire lights-on day (Faust & Logan, 2018) — like measuring total daily rainfall in `mm/day`.

```text
DLI (mol/m²/d) = PPFD (µmol/m²/s) × Hours_On × 0.0036
```

Why DLI beats PPFD alone: `700 µmol/m²/s` for `18 h` (autoflower) delivers **`45.4 mol/m²/d`** — the exact same daily photon dose as `1,050 µmol/m²/s` for `12 h` (photoperiod)! Running `1,000 µmol/m²/s` for `18 h` delivers `64.8 mol/m²/d` — far more than most home setups can support with cooling, nutrition, and genetics, so bleached tops are the typical result.

## Spectrum & Photomorphogenesis

Light serves both as **energy** (fixing carbon into sugars) and as **architectural signals** (shaping internode spacing, leaf thickness, and stomatal opening):

| Band | Wavelength | Primary Horticultural Role |
| --- | --- | --- |
| **Blue** | `400–500 nm` | Drives compact internodes, thicker leaves, and stomatal opening. A higher blue share (`~15–20%`) keeps veg plants stocky; in flower, however, raising blue from `4%` to `20%` lowered dry flower yield linearly by `~12%` with no potency gain (Westmoreland et al., 2021), while terpene responses remain minor and strongly cultivar-dependent. Moderate blue (`~10–15%`) inside a high-efficacy full-spectrum LED (white + `660 nm` red) gives the best balance. |
| **Green** | `500–600 nm` | Often misunderstood — green light is *not* wasted; because upper leaf layers absorb it less strongly, it penetrates deeper into both the inner leaf mesophyll and shaded lower canopy leaves (especially under strong white light; Terashima et al., 2009) and lets your eyes spot leaf deficiencies accurately. |
| **Red** | `600–700 nm` | Highest photon efficacy per watt (`660 nm` deep-red LED peak; Kusuma et al., 2020); drives rapid biomass and dense flower production. |
| **Far-Red** | `700–750 nm` | Triggers shade-avoidance elongation and works synergistically with shorter PAR wavelengths via the Emerson effect, matching PAR efficiency when added up to `~40%` of PAR (`~30%` of total ePAR `400–750 nm` photon flux; Zhen & Bugbee, 2020); too much far-red promotes unwanted stem stretch. |
| **UV-A / UV-B** | `280–400 nm` | Frequently marketed as a potency booster — yet controlled kraut trials with supplemental UV-B found **no active-compound gain** and lower apical yield and quality (Rodriguez-Morrison et al., 2021b), and combined UV-A / UV-B trials confirmed **no yield or potency increase** (Llewellyn et al., 2022). Extra UV fixtures are not worth the cost, eye/skin risk, or material wear. |

## Target DLI, PPFD & Hanging Height by Phase

Values align directly with KrautControl's built-in horticultural presets:

| Phase | Target DLI (`mol/m²/d`) | PPFD at `18 h` (`µmol/m²/s`) | PPFD at `12 h` (`µmol/m²/s`) | KrautControl Preset Dim | Typical LED Height |
| --- | --- | --- | --- | --- | --- |
| **Propagation / Cloning** | `6–12` | `93–185` | — | `25%` | `50–65 cm` |
| **Seedling / Clone** | `12–18` | `185–278` | — | `35%` | `45–60 cm` |
| **Early Veg** | `20–30` | `309–463` | — | `55%` | `40–50 cm` |
| **Late Veg** | `30–40` | `463–617` | — | `75%` | `35–45 cm` |
| **Stretch** | `35–45` | `540–694` *(Auto)* | `810–1,042`* | `85%` | `30–40 cm` |
| **Early / Mid Flower** | `40–50` | `617–772` *(Auto)* | `926–1,157`* | `100%` | `25–35 cm` |
| **Late Flower** | `35–45` | `540–694` *(Auto)* | `810–1,042`* | `95%` | `30–40 cm` |

*\*At ambient CO₂ (`~400–450 ppm`), `38–43 mol/m²/d` (`~880–1,000 µmol/m²/s` on `12/12`) is the safe sweet spot; the upper end (`45–50 DLI` / `> 1,000 µmol/m²/s`) is reserved for high-light cultivars with dialed-in root nutrition or CO₂-enriched rooms. Built-in dim presets (`35%` → `100%` → `95%`) assume a fixture properly sized to your tent (`~300–400 W/m²`) at manufacturer height — cap oversized LEDs via **Maximum grow-light intensity** or use `ppfd_target` mode.*

### Hanging Distance vs. Dimming

When a fixture hangs too close (`< 20–25 cm`), the center gets blasted with a bright hot spot while corners stay dim. Hanging the LED at its manufacturer's sweet spot (`30–45 cm` for most bar fixtures) and adjusting **dimming percentage** produces a far more uniform canopy than lowering a dimmed light onto the leaves. Because light intensity drops off sharply with distance, even a `15–20 cm` height gap between main colas and side branches creates wide PPFD differences — maintaining a level canopy ([Ch. 07](./07-training-and-canopy.md)) keeps every top inside the same productive DLI band.

> [!NOTE]
> Slightly tapering DLI in **Late Flower** (`40–50` → `35–45 mol/m²/d`) alongside cooler canopy temperatures (`22–24 °C`) plausibly reduces monoterpene evaporation and late-stage heat foxtailing. This follows from terpene volatility and general crop physiology; direct kraut trials are still scarce.

## Photoperiod vs. Autoflower Lighting Strategy

Because **DLI** is the product of PPFD and daily light hours, photoperiod and autoflower kraut require **different instantaneous PPFD targets** during flowering:

- **Photoperiod (`18/6` Veg → `12/12` Flower):** When you cut daily light from `18 h` down to `12 h`, instantaneous PPFD must rise substantially (`810–1,157 µmol/m²/s`; ideally `~850–1,000 µmol/m²/s` without supplemental CO₂) to deliver `35–50 mol/m²/d` DLI inside only `12 h`. Never disturb the 12-hour dark period — plants are not blind to green “work lights” either (only brief, very dim narrowband green is relatively low-risk in a true emergency, while indicator LEDs, driver afterglow, and `850 nm` camera IR LEDs must stay off; see [Ch. 01](./01-genetics-and-botany.md)).
- **Autoflower (`18/6` or `20/4` throughout):** Because the fixture stays on `50–67%` longer each day during bloom, autoflowers reach the exact same `40–50 mol/m²/d` peak DLI at **much gentler PPFD** (`617–772 µmol/m²/s` at `18 h`, or `556–694 µmol/m²/s` at `20 h`). Blasting an autoflower with `1,000 µmol/m²/s` for `18–20 h` (`~65–72 mol/m²/d`) frequently bleaches the upper canopy.
- **Why `18/6` or `20/4` usually beats `24/0` for autoflowers:** Autoflowers *tolerate* `24 h` continuous light, but `18/6` or `20/4` is usually the smarter choice. At **equal dimmer setting (PPFD)**, it saves `17–25%` electricity and avoids pushing DLI into bleaching. Even at **equal DLI** (where `24/0` is simply dimmed lower for similar power — mainly helpful as steady heat in very cold basements), `18/6` or `20/4` gives fixtures and drivers a daily cooling break and keeps a normal dark period for circadian starch breakdown and carbon export (Graf & Smith, 2011) with no practical yield loss.

## Light Saturation, CO₂ & Liebig's Law

Photosynthesis obeys **Liebig's Law of the Minimum**: growth is limited by whichever essential input is scarcest — light, CO₂, water, nutrients, or temperature.

- **Ambient CO₂ (`400–450 ppm`):** *Single-leaf* photosynthesis rises nearly linearly up to `~800–1,000 µmol/m²/s`, then flattens out (typically saturating around `1,000–1,400 µmol/m²/s` depending on cultivar and acclimation). Whole-plant yield behaves differently: in controlled `12/12` indoor trials at ambient CO₂, dry flower yield and apical bud density rose linearly up to `~1,800 µmol/m²/s` (`~437 ppm`; Rodriguez-Morrison et al., 2021a; confirmed proportionally across `600–1,000 µmol/m²/s` by Llewellyn et al., 2022) because extra photons reach shaded lower leaves — while **active-compound concentration (`%`) remained unchanged**. In a home tent the practical ceiling is usually set by heat, VPD, nutrition, power cost, or cultivar; bleached, upward-curling (“taco”) top leaves are the signal to dim.
- **Enriched CO₂ (`750–1,200 ppm` in a sealed room):** Elevated CO₂ suppresses photorespiration, markedly boosts net photosynthesis and water-use efficiency (tested up to `750 ppm`, with single-leaf photosynthesis peaking at `30 °C` and `1,500 µmol/m²/s`; Chandra et al., 2008), and allows warmer canopy air (`~27–29 °C`), lifting practical canopy PPFD ceilings to `1,100–1,400 µmol/m²/s` — provided temperature, irrigation, and EC scale up together. Running CO₂ bags or tanks inside a continuously vented hobby tent wastes gas because the exhaust fan immediately pulls it out.

## Measuring Light Accurately

- **Best:** A full-spectrum quantum PAR sensor (`µmol/m²/s`; ideally an ePAR `400–750 nm` sensor if running heavy far-red bars).
- **Practical budget option:** A calibrated lux meter or Zigbee/ESPHome `illuminance` sensor multiplied by a spectrum-matched conversion factor (Thimijan & Heins, 1983). Because lux sensors follow human-eye sensitivity (`555 nm` green peak) and under-count `660 nm` deep red, the factor depends on your spectrum: pure `3,500–4,000 K` white LEDs sit near **`~0.0145–0.0155`**, while modern full-spectrum white **+ `660 nm` red** grow LEDs sit around **`~0.017–0.019`** (KrautControl default **`0.0185`**, so `40,000 lx ≈ 740 µmol/m²/s`, roughly `±10–20%` accuracy; unsuitable for red-blue “blurple” fixtures). Smartphone PAR apps give useful ballpark checks *if* you pick the matching spectrum and place the required paper diffuser cleanly over the front camera.
- Always measure flat at **canopy height** across the center and all four corners to verify uniformity.

## Shifting Light Cycles & Photoperiods Safely

Occasionally you need to move your daily `lights_on_time` — for example to run LEDs during cooler night hours in summer, align with quiet hours, or match your daily routine. How you shift depends on the phase:

- **Vegetative & autoflower phases (`18/6` / `20/4`):** Plants tolerate moderate shifts well, though gradual steps (`30–60 min/day`) keep transpiration and irrigation windows steady.
- **Photoperiod flowering (`12/12`):** The **uninterrupted dark period** triggers and maintains floral hormone signaling. Never shorten a flowering night below `12 h`:
  - **Shifting later** (e.g. `06:00 → 08:00`) extends darkness on each transition night — biologically safe.
  - **Shifting earlier** (e.g. `06:00 → 04:00`) must **shorten the light period** on each transition day (e.g. `11.5 h` on) so the following dark period remains a full `12 h`.
- **Direct edits vs. gradual shift:** Changing `lights_on_time` in **Reconfigure** or `photoperiod_hours_on` in an active custom recipe takes effect immediately and can interrupt an ongoing dark period. Prefer gradual daily steps whenever plants are in flower.

## How KrautControl Helps

- **Three Light Intensity Modes:** Choose `manual_percent`, automatic `phase_preset` dimming (`35%` → `100%` → `95%`), or bounded sensor-guided `ppfd_target` control when a canopy light sensor is linked (including automatic occlusion protection if a leaf shades the sensor).
- **Automatic `lx → PPFD` Conversion, Calibrated Estimate & Live DLI:** Any Home Assistant `illuminance` sensor converts automatically via the configurable **Lux-to-PPFD conversion factor** (default `0.0185`) to track live `daily_light_integral` (`mol/m²/d`). Even without a permanent light sensor, entering a one-time measurement under **Calibrated 100% canopy PPFD (optional)** enables an estimated live DLI sensor scaled by dimmer output.
- **Thermal Protection & Ramps:** Linear `P1` thermal dimming starts above `31 °C`, and latched `P0` emergency shutoff protects at `43 °C` (re-enabling only below `40 °C` with `3 °C` hysteresis). Opt-in `P3` heat-limited dimming (up to `20%` cut when cooling is maxed out) plus configurable 20-minute sunrise/sunset ramps prevent climate and stomatal shock.
- **Dark-Period Guard & Afterglow Cutoff:** An optional **Upstream grow-light power switch** eliminates standby draw and LED afterglow. During photoperiod flowering nights, the **dark-period light-leak guard** strictly blocks grow lights, **Inspection light (10 min)**, and camera snapshots while alerting on open doors or unexpected wattage.
- **Gradual Schedule Shifts & Phase Plan:** Use **Settings → Light & photoperiod → Shift lights-on time gradually** (or `kraut_control.shift_lights_on_time`) to move `lights_on_time` in daily steps (default `30 min/day`, including across midnight) while guaranteeing flowering nights never shrink and keeping sunset ramps and `P2` Pre-Dark Purge aligned. Track optional target durations per phase on the **Run & maintenance** card (strictly advisory — phases never switch automatically).

## Scientific References

- McCree, K. J. (1972). *The action spectrum, absorptance and quantum yield of photosynthesis in crop plants*. Agricultural Meteorology, 9, 191–216. DOI: [10.1016/0002-1571(71)90022-7](https://doi.org/10.1016/0002-1571%2871%2990022-7). *(Foundational definition of PAR `400–700 nm` quantum efficiency.)*
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257. DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18). *(DLI concept and photon-accumulation crop modeling.)*
- Kusuma, P., Pattison, P. M., & Bugbee, B. (2020). *From physics to fixtures to food: current and potential LED efficacy*. Horticulture Research, 7, 56. DOI: [10.1038/s41438-020-0283-7](https://doi.org/10.1038/s41438-020-0283-7). *(System efficacy of modern white + `660 nm` red fixtures up to `~3.4 µmol/J`, including current, thermal, optical, and `85–95%` driver efficiencies.)*
- Westmoreland, F. M., Kusuma, P., & Bugbee, B. (2021). *Ca…is lighting: Decreasing blue photon fraction increases yield but efficacy is more important for cost effective production of ca…oids*. PLOS ONE, 16(3), e0248988. DOI: [10.1371/journal.pone.0248988](https://doi.org/10.1371/journal.pone.0248988). *(Raising blue fraction from `4%` to `20%` keeps plants shorter but lowers dry flower yield by `~12%` with no effect on active-compound concentration.)*
- Terashima, I., Fujita, T., Inoue, T., Chow, W. S., & Oguchi, R. (2009). *Green Light Drives Leaf Photosynthesis More Efficiently than Red Light in Strong White Light: Revisiting the Enigmatic Question of Why Leaves are Green*. Plant and Cell Physiology, 50(4), 684–697. DOI: [10.1093/pcp/pcp034](https://doi.org/10.1093/pcp/pcp034). *(Deep mesophyll and lower-canopy penetration of `500–600 nm` green light.)*
- Zhen, S., & Bugbee, B. (2020). *Far-red photons have equivalent efficiency to traditional photosynthetic photons: Implications for redefining photosynthetically active radiation*. Plant, Cell & Environment, 43(5), 1259–1272. DOI: [10.1111/pce.13730](https://doi.org/10.1111/pce.13730). *(ePAR `400–750 nm` and synergistic far-red photosynthesis up to `~40%` of PAR / `~30%` of total photon flux.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021a). *Ca…is Yield, Potency, and Leaf Photosynthesis Respond Differently to Increasing Light Levels in an Indoor Environment*. Frontiers in Plant Science, 12, 646020. DOI: [10.3389/fpls.2021.646020](https://doi.org/10.3389/fpls.2021.646020). *(Leaf photosynthesis saturates well below `1,800 µmol/m²/s`, while flower yield rises linearly up to it with unchanged active-compound concentration.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021b). *Ca…is Inflorescence Yield and Ca…oid Concentration Are Not Increased With Exposure to Short-Wavelength Ultraviolet-B Radiation*. Frontiers in Plant Science, 12, 725078. DOI: [10.3389/fpls.2021.725078](https://doi.org/10.3389/fpls.2021.725078). *(No active-compound gain from short-wavelength UV-B; apical yield and quality losses instead.)*
- Llewellyn, D., Golem, S., Foley, E., Dinka, S., Jones, A. M. P., & Zheng, Y. (2022). *Indoor grown Ca…is yield increased proportionally with light intensity, but ultraviolet radiation did not affect yield or ca…oid content*. Frontiers in Plant Science, 13, 974018. DOI: [10.3389/fpls.2022.974018](https://doi.org/10.3389/fpls.2022.974018). *(Proportional yield scaling across `600–1,000 µmol/m²/s`; neither UV-A nor UV-A + UV-B increased yield or active-compound content.)*
- Graf, A., & Smith, A. M. (2011). *Starch and the clock: the dark side of plant productivity*. Trends in Plant Science, 16(3), 169–175. DOI: [10.1016/j.tplants.2010.12.003](https://doi.org/10.1016/j.tplants.2010.12.003). *(Circadian regulation of nocturnal starch degradation and carbon export during the dark period.)*
- Chandra, S., Lata, H., Khan, I. A., & ElSohly, M. A. (2008). *Photosynthetic response of Ca…is sativa L. to variations in photosynthetic photon flux densities, temperature and CO2 conditions*. Physiology and Molecular Biology of Plants, 14(4), 299–306. DOI: [10.1007/s12298-008-0027-x](https://doi.org/10.1007/s12298-008-0027-x). *(Interactive effects of PPFD, elevated temperature, and CO₂ enrichment on net photosynthesis and water-use efficiency.)*
- Thimijan, R. W., & Heins, R. D. (1983). *Photometric, Radiometric, and Quantum Light Units of Measure: A Review of Procedures for Interconversion*. HortScience, 18(6), 818–822. DOI: [10.21273/HORTSCI.18.6.818](https://doi.org/10.21273/HORTSCI.18.6.818). *(Spectral dependence of Lux-to-PPFD conversion factors between photometric and quantum light units.)*

---

[← 02 — Propagation, Clones & Breeding Basics](./02-propagation-clones-and-breeding.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/03-licht-und-photosynthese.md) · [Next: 04 — Climate, VPD & Airflow →](./04-climate-vpd-and-airflow.md)
