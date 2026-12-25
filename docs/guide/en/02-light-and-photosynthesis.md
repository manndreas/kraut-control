# 02 — Light & Photosynthesis

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/02-licht-und-photosynthese.md) · [← 01 Genetics](./01-genetics-and-botany.md) · [03 Climate & VPD →](./03-climate-vpd-and-airflow.md)

**Reading time:** ~5 min · **Related tech doc:** [Phases & VPD](../../PHASES_AND_VPD.md)

Light is literally the food source of your plants: water and nutrients supply building blocks, while photons provide the energy to turn carbon dioxide into sugars, stems, flowers, and aromatic resin. Yet lighting is also one of the easiest places to waste money or accidentally stress a healthy tent — either by buying inefficient fixtures marketed with inflated “watt-equivalent” claims, or by blasting seedlings and autoflowers with far more daily light than they can process. This chapter explains how to choose a solid LED, how **PPFD** and **DLI** really work, how to set hanging height, and where light hits diminishing returns.

> [!TIP]
> **At a Glance (TL;DR)**
>
> - Plants count **photons per day (DLI)**, not wall watts or lumens — `DLI = PPFD × Hours_On × 0.0036`.
> - Look for **true wall wattage** (`300–400 W/m²`), high efficiency (`≥ 2.5 µmol/J`), **full-spectrum white + `660 nm` red diodes**, even spatial spread, and reliable **dimming**.
> - Single leaves saturate around `900–1,000 µmol/m²/s` at ambient CO₂, yet whole-plant yield can keep rising well beyond that. For home tents, `~850–1,000 µmol/m²/s` (on `12/12`) is a sensible sweet spot: above it, gains per watt shrink while demands on cooling, nutrition, and genetics climb.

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

Ignore “1000W equivalent” product titles — always check the **actual power draw from the wall** and a published **PPFD map** for your exact tent size:

- **Bar-style LEDs vs. Quantum Boards:** Multi-bar fixtures spread diodes close to the tent edges, giving dramatically more even corner-to-corner PPFD and better passive heat dissipation (especially in `80 × 80 cm` and larger tents). Compact quantum boards work great in `60 × 60 cm` tents and propagation cabinets.
- **Efficiency (`µmol/J`):** Quality modern fixtures achieve **`2.5–2.9+ µmol/J`** (system efficacy, not just bare diode ratings). Higher efficiency means more usable photons and less waste heat to exhaust.
- **Dimmability & Smart Control:** Always pick a fixture with smooth dimming (`10–100%`) so seedlings aren't cooked at full blast. Fixtures supporting `0–10 V` / PWM dimming (via ESPHome, Shelly, or smart controllers) unlock KrautControl's automatic sunrise/sunset ramps, phase presets, and thermal protection dimming.
- **Remote driver mounting (bonus):** Being able to mount the LED driver outside the tent cuts indoor heat load by `~5–10%` (the driver's conversion losses) in warm summer rooms.

## PAR, PPFD & Daily Light Integral (DLI)

![PPFD canopy distribution, hanging height, and DLI curves for 18 h vs. 12 h](../../images/guide/ch02-ppfd-dli-distance.svg)

- **PAR (Photosynthetically Active Radiation, `400–700 nm`):** The wavelength band driving chlorophyll and carotenoid photosynthesis. Lumens measure human eye brightness, not plant-usable photons.
- **PPFD (`µmol/m²/s`):** Instantaneous photon flux landing on one square meter of canopy every second — like measuring rain rate in `mm/hour`.
- **DLI (`mol/m²/d`):** Total photons collected across the entire lights-on day — like measuring total daily rainfall in `mm/day`.

```text
DLI (mol/m²/d) = PPFD (µmol/m²/s) × Hours_On × 0.0036
```

Why DLI beats PPFD alone: `700 µmol/m²/s` for `18 h` (autoflower) delivers **`45.4 mol/m²/d`** — the exact same daily photon dose as `1,050 µmol/m²/s` for `12 h` (photoperiod)! Running `1,000 µmol/m²/s` for `18 h` delivers `64.8 mol/m²/d` — far more than most home setups can support with cooling, nutrition, and genetics, so bleached tops are the typical result.

## Spectrum & Photomorphogenesis

Light serves both as **energy** (fixing carbon into sugars) and as **architectural signals** (telling the plant how tall, bushy, or resinous to grow):

| Band | Wavelength | Primary Horticultural Role |
| --- | --- | --- |
| **Blue** | `400–500 nm` | Drives compact internodes, thicker leaves, stomatal opening, and terpene synthesis. Higher blue (`15–25%`) keeps vegetative plants stocky. |
| **Green** | `500–600 nm` | Often misunderstood — green light is *not* wasted; it penetrates deep through upper leaves to power lower foliage (Terashima et al., 2009) and lets your eyes spot leaf deficiencies accurately. |
| **Red** | `600–700 nm` | Highest photon efficiency per watt (`660 nm` deep red peak); drives rapid biomass and dense flower production. |
| **Far-Red** | `700–750 nm` | Triggers shade-avoidance elongation and boosts photosynthetic efficiency via the Emerson effect (ePAR, `400–750 nm`; Zhen & Bugbee, 2020); too much far-red stretches stems. |
| **UV-A / UV-B** | `280–400 nm` | Stress signal for some secondary metabolites in many crops — but controlled kraut trials found **no cannabinoid gain** (Rodriguez-Morrison et al., 2021b) from supplemental UV-B, only yield and quality losses. Not worth buying extra UV for. |

## Target DLI, PPFD & Hanging Height by Phase

Values align directly with KrautControl's built-in horticultural presets:

| Phase | Target DLI (`mol/m²/d`) | PPFD at `18 h` (`µmol/m²/s`) | PPFD at `12 h` (`µmol/m²/s`) | KrautControl Preset Dim | Typical LED Height |
| --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `12–18` | `185–278` | — | `35%` | `45–60 cm` |
| **Early Veg** | `20–30` | `309–463` | — | `55%` | `40–50 cm` |
| **Late Veg** | `30–40` | `463–617` | — | `75%` | `35–45 cm` |
| **Stretch** | `35–45` | `540–694` *(Auto)* | `810–1,042`* | `85%` | `30–40 cm` |
| **Early / Mid Flower** | `40–50` | `617–772` *(Auto)* | `926–1,157`* | `100%` | `25–35 cm` |
| **Late Flower** | `35–45` | `540–694` *(Auto)* | `810–1,042`* | `95%` | `30–40 cm` |

*\*At ambient CO₂ (`~400–450 ppm`), `38–43 mol/m²/d` (`~880–1,000 µmol/m²/s` on `12/12`) is the safe sweet spot; the upper end (`45–50 DLI` / `> 1,000 µmol/m²/s`) is reserved for high-light cultivars with dialed-in root nutrition or CO₂-enriched rooms.*

### Hanging Distance vs. Dimming

When a fixture hangs too close (`< 20–25 cm`), the center gets blasted with a bright hot spot while corners stay dim. Hanging the LED at its manufacturer's sweet spot (`30–45 cm` for most bar fixtures) and adjusting **dimming percentage** produces a far more uniform canopy than lowering a dimmed light onto the leaves.

> [!NOTE]
> Slightly tapering DLI in **Late Flower** (`40–50` → `35–45 mol/m²/d`) alongside cooler canopy temperatures (`22–24 °C`) plausibly reduces monoterpene evaporation and late-stage heat foxtailing. This follows from terpene volatility and general crop physiology; direct kraut trials are still scarce.

## Photoperiod vs. Autoflower Lighting Strategy

Because **DLI** is the product of PPFD and daily light hours, photoperiod and autoflower kraut require **different instantaneous PPFD targets** during flowering:

- **Photoperiod (`18/6` Veg → `12/12` Flower):** When you cut daily light from `18 h` down to `12 h`, instantaneous PPFD must rise substantially (`810–1,157 µmol/m²/s`; ideally `~850–1,000 µmol/m²/s` without supplemental CO₂) to deliver `35–50 mol/m²/d` DLI inside only 12 hours. Never disturb the 12-hour dark period!
- **Autoflower (`18/6` or `20/4` throughout):** Because the fixture stays on 50–67% longer each day during bloom, autoflowers reach the exact same `40–50 mol/m²/d` peak DLI at **much gentler PPFD** (`617–772 µmol/m²/s` at `18 h`, or `556–694 µmol/m²/s` at `20 h`). Blasting an autoflower with `1,000 µmol/m²/s` for `18–20 h` (`65–72 mol/m²/d`) frequently bleaches the upper canopy.
- **Why `18/6` or `20/4` beats `24/0` for autoflowers:** While autoflowers *tolerate* 24-hour continuous light, `18/6` or `20/4` cuts electricity costs by `17–25%`, gives fixtures and drivers a daily cooling break, and provides a brief dark period for normal diurnal carbon-starch export with virtually identical yields at equal DLI.

## Light Saturation, CO₂ & Liebig's Law

Photosynthesis obeys **Liebig's Law of the Minimum**: growth is limited by whichever essential input is scarcest — light, CO₂, water, nutrients, or temperature.

- **Ambient CO₂ (`400–450 ppm`):** *Single-leaf* photosynthesis rises nearly linearly up to ~`800–950 µmol/m²/s`, then begins to flatten. Whole-plant yield does not have to follow: in a commercial indoor trial on `12/12`, flower yield rose linearly up to `~1,800 µmol/m²/s` (Rodriguez-Morrison et al., 2021a), because extra light also reaches shaded lower leaves. In a home tent the practical limit is usually set by heat, VPD, nutrition, or cultivar — bleached, upward-curling (“taco”) top leaves are the signal to dim.
- **Enriched CO₂ (`900–1,200 ppm` in a sealed room):** Raises the light saturation point to `1,100–1,400 µmol/m²/s`, provided canopy temperatures (`27–29 °C`), irrigation, and EC are scaled up together. Running CO₂ bags or tanks inside a continuously vented hobby tent wastes gas because the exhaust fan immediately pulls it out.

## Measuring Light Accurately

- **Best:** A full-spectrum quantum PAR sensor (`µmol/m²/s`).
- **Practical budget option:** A calibrated lux meter or Zigbee/ESPHome `illuminance` sensor multiplied by the spectrum factor — **`~0.0185`** for `3,500–4,000 K` full-spectrum white LEDs (so `40,000 lx ≈ 740 µmol/m²/s`). Smartphone PAR apps are convenient for ballpark checks, *provided* you use a proper paper diffuser over the front camera as instructed.
- Always measure flat at **canopy height** across the center and all four corners to verify uniformity.

## Shifting Light Cycles & Photoperiods Safely

Occasionally you need to move your daily `lights_on_time` — for example to run LEDs during cooler night hours in summer, align with quiet hours, or match your daily routine. How you shift depends on the phase:

- **Vegetative & autoflower phases (`18/6` / `20/4`):** Plants tolerate moderate shifts well, though gradual steps (`30–60 min/day`) keep transpiration and irrigation windows steady.
- **Photoperiod flowering (`12/12`):** The **uninterrupted dark period** triggers and maintains floral hormone signaling. Never shorten a flowering night below `12 h`:
  - **Shifting later** (e.g. `06:00 → 08:00`) extends darkness on each transition night — biologically safe.
  - **Shifting earlier** (e.g. `06:00 → 04:00`) must **shorten the light period** on each transition day (e.g. `11.5 h` on) so the following dark period remains a full `12 h`.
- **Direct edits vs. gradual shift:** Changing `lights_on_time` in Reconfigure or `photoperiod_hours_on` in an active custom recipe takes effect immediately and can interrupt an ongoing dark period. Prefer gradual daily steps whenever plants are in flower.

## How KrautControl Helps

- **Three Light Intensity Modes:** Choose `manual_percent`, automatic `phase_preset` dimming (`35%` → `100%` → `95%`), or sensor-guided `ppfd_target` control when a canopy light sensor is linked.
- **Automatic `lx → PPFD` Conversion & Live DLI:** Any Home Assistant `illuminance` sensor converts automatically via the configurable **Lux-to-PPFD conversion factor** (default `0.0185`) to track live `daily_light_integral` (`mol/m²/d`).
- **Thermal Dimming & Sunrise/Sunset Ramps:** Linear thermal dimming begins at `31 °C` (`P1`), critical light shutoff protects at `43 °C` (`P0`), and gentle 20-minute sunrise/sunset ramps avoid sudden stomatal shock.
- **Gradual Schedule Shifts & Phase Plan:** Use **Settings → Light & photoperiod → Shift lights-on time gradually** (or `kraut_control.shift_lights_on_time`) to move `lights_on_time` in daily steps (default `30 min/day`, including across midnight) while guaranteeing flowering nights never shrink and `P2` Pre-Dark Purge stays aligned. Track optional target durations per phase on the **Run & Maintenance** card (strictly advisory — phases never switch automatically).

## Scientific References

- McCree, K. J. (1972). *The action spectrum, absorptance and quantum yield of photosynthesis in crop plants*. Agricultural Meteorology, 9, 191–216. DOI: [10.1016/0002-1571(71)90022-7](https://doi.org/10.1016/0002-1571(71)90022-7). *(Foundational definition of PAR `400–700 nm` quantum efficiency.)*
- Zhen, S., & Bugbee, B. (2020). *Far-red photons have equivalent efficiency to traditional photosynthetic photons: Implications for redefining photosynthetically active radiation*. Plant, Cell & Environment, 43(5), 1259–1272. DOI: [10.1111/pce.13730](https://doi.org/10.1111/pce.13730). *(ePAR `400–750 nm` and synergistic far-red photosynthesis.)*
- Terashima, I., Fujita, T., Inoue, T., Chow, W. S., & Oguchi, R. (2009). *Green Light Drives Leaf Photosynthesis More Efficiently than Red Light in Strong White Light: Revisiting the Enigmatic Question of Why Leaves are Green*. Plant and Cell Physiology, 50(4), 684–697. DOI: [10.1093/pcp/pcp034](https://doi.org/10.1093/pcp/pcp034). *(Deep canopy penetration of `500–600 nm` green light.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021a). *Ca…is Yield, Potency, and Leaf Photosynthesis Respond Differently to Increasing Light Levels in an Indoor Environment*. Frontiers in Plant Science, 12, 646020. DOI: [10.3389/fpls.2021.646020](https://doi.org/10.3389/fpls.2021.646020). *(Leaf photosynthesis saturates well below `1,800 µmol/m²/s`, while flower yield rises linearly up to it.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021b). *Ca…is Inflorescence Yield and Cannabinoid Concentration Are Not Increased With Exposure to Short-Wavelength Ultraviolet-B Radiation*. Frontiers in Plant Science, 12, 725078. DOI: [10.3389/fpls.2021.725078](https://doi.org/10.3389/fpls.2021.725078). *(No commercially relevant cannabinoid or terpene gain from UV-B; yield and quality losses instead.)*
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257. DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18). *(DLI concept and photon-accumulation crop modeling.)*

---

[← 01 — Genetics & Botany](./01-genetics-and-botany.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/02-licht-und-photosynthese.md) · [Next: 03 — Climate, VPD & Airflow →](./03-climate-vpd-and-airflow.md)
