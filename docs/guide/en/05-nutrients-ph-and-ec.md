# 05 — Nutrients, pH & EC

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/05-naehrstoffe-ph-und-ec.md) · [← 04 Substrates](./04-substrates-and-root-zone.md) · [06 Training & Canopy →](./06-training-and-canopy.md)

**Reading time:** ~6 min · **Related tech doc:** [Modular Irrigation](../../IRRIGATION.md)

Walk into any hydroponics shop and you will face a wall of colorful bottles promising "explosive resin" and "mega buds." In reality, plants cannot tell whether a nitrate or potassium ion came from a $60 designer bottle or a $15 agricultural salt — they only care that the **right elements** arrive in a **balanced ratio**, at the **right pH**, and at a **sane EC**. This chapter cuts through fertilizer marketing to help you pick the right nutrient system for your substrate, mix solutions cleanly without precipitation, and master the pH/EC fundamentals that prevent most feeding issues.

> [!TIP]
> **At a Glance (TL;DR)**
>
> - **Keep your nutrient lineup simple:** A balanced base fertilizer (1-part or A+B), **Cal-Mag** (if using soft/RO water or Coco), and **pH Down** cover practically everything your plants need.
> - **Check pH and runoff EC before adding more fertilizer** — most apparent "deficiencies" are actually **pH lockout** or **salt accumulation**, not empty soil.
> - **Mobile nutrients** (`N, P, K, Mg`) show up on **lower, older leaves** first; **immobile nutrients** (`Ca, Fe, S, B, Mn, Zn`) show up on **upper, new growth** first.

## On This Page

- [Choosing a Fertilizer System (Mineral vs. Organic)](#choosing-a-fertilizer-system-mineral-vs-organic)
- [Mixing Order & Meter Care Basics](#mixing-order--meter-care-basics)
- [Macro- & Micronutrients (Mobile vs. Immobile)](#macro---micronutrients-mobile-vs-immobile)
- [pH Availability Windows by Substrate](#ph-availability-windows-by-substrate)
- [EC, Osmotic Pressure & Feeding Ranges](#ec-osmotic-pressure--feeding-ranges)
- [Photoperiod vs. Autoflower Feeding Nuances](#photoperiod-vs-autoflower-feeding-nuances)
- [Nutrient Antagonisms & Lockout (Mulder's Chart)](#nutrient-antagonisms--lockout-mulders-chart)
- [Water Quality & Cal-Mag Basics](#water-quality--cal-mag-basics)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## Choosing a Fertilizer System (Mineral vs. Organic)

Your fertilizer should match your chosen substrate (see [04 — Substrates & Root Zone](./04-substrates-and-root-zone.md)) and how hands-on you want feeding to be:

| System | How It Works | Pros | Trade-Offs |
| --- | --- | --- | --- |
| **Mineral / Salt-Based (Liquid or Dry Powder)** | Pre-dissolved plant-available ions (`NO₃⁻`, `K⁺`, `Ca²⁺`, etc.) | Instant uptake, exact EC/pH control, clean in drip lines & reservoirs, cheap per liter (especially dry powders) | Easier to overfeed if you skip EC checks; requires checking pH consistently |
| **Bottled Organic Liquids** | Molasses, kelp, and fermented plant/fish extracts broken down by soil microbes | Forgiving in soil, mild aroma/soil support | Cannot be measured reliably with standard EC meters; clogs automated drip emitters quickly; `3–7 day` lag when fixing deficiencies |
| **Dry Organic Amendments / Living Soil** | Slow-release meals, compost, worm castings, and rock dusts top-dressed every `3–4 weeks` | Water-only daily routine, zero mixing bottles, self-buffering rhizosphere | Requires larger pots (`>= 20 L`) and anticipating bloom needs `2 weeks` ahead |

### What Bottles Do You Actually Need

- **Minimum effective kit:** A proven **1-part or 2-part (A+B) base nutrient** (veg + bloom or all-stage) + **Cal-Mag** (for soft/RO water or Coco) + **pH Down** (phosphoric or nitric acid for reservoirs & drip lines; avoid organic citric acid inside holding tanks because it fuels bacterial slime/biofilm and rebounds upward within `12–24 h` — in Living Soil with moderate alkalinity, acid adjustment is rarely needed at all).
- **Skip on early runs:** Expensive sugar/carb boosters, enzymes, "terpene enhancers," and heavy PK `0-50-30` powders — they complicate ratios and frequently trigger potassium-induced magnesium lockout.
- **Start at `50–70%` of manufacturer charts:** Many feed charts are written for `1000+ µmol/m²/s` CO₂-enriched rooms and burn ordinary home-tent plants. Read your leaves and runoff EC, not the label maximum.

## Mixing Order & Meter Care Basics

When mixing mineral nutrients, **never mix concentrated liquids together undiluted** — concentrated calcium and sulfates/phosphates instantly react into insoluble chalk (gypsum) that drops out of solution:

1. Fill your container with room-temperature water (`18–22 °C`).
2. *(Optional)* Add **Silica** first, stir thoroughly, and wait 10–15 minutes (alkaline potassium silicate `K₂SiO₃` spikes pH past `9.5` — pre-lower back near `pH ~7` before adding `Cal-Mag` so calcium silicate cannot cloud out; stabilized monosilicic acid `H₄SiO₄` is acidic instead).
3. Add **Cal-Mag** and stir well.
4. Add **Base A** (calcium/nitrogen part), stir thoroughly, then add **Base B** (phosphorus/magnesium/sulfate part).
5. Measure **EC** — dilute with plain water if too strong.
6. Adjust **pH last**, let sit 5–10 minutes, and recheck. Handle concentrated pH-Down acids with gloves and eye protection, always add acid to water (never the reverse), and never let acids come into contact with bleach.

> [!IMPORTANT]
> **Care for your pH pen:** Cheap uncalibrated pens drift silently and cause endless mystery lockouts. Calibrate monthly with `pH 4.01` and `7.01` buffer solutions, rinse after use, and **always store glass probes wet in KCl storage solution** — never dry and never in distilled/RO water!

## Macro- & Micronutrients (Mobile vs. Immobile)

Nutrient mobility and rhizosphere availability follow classical plant mineral physiology (Marschner, 2012), while modern soilless flowering trials show moderate balanced N/P/K outperforms extreme PK loading (Bevan et al., 2021; Westmoreland & Bugbee, 2022; Saloner & Bernstein, 2022).

Knowing whether an element is **mobile** (the plant relocates it from old leaves to new shoots) or **immobile** (locked into existing tissue) immediately narrows down any leaf symptom:

![Schematic nutrient deficiency and salt-stress leaf patterns](../../images/guide/nutrient-deficiencies-overview.svg)

| Nutrient | Group | Mobility | Core Physiological Role | Classic Deficiency Cue |
| --- | --- | --- | --- | --- |
| **Nitrogen (`N`)** | Primary Macro | **Mobile** | Chlorophyll, amino acids, proteins, vegetative vigor | Uniform pale yellowing starting on lowest old leaves |
| **Phosphorus (`P`)** | Primary Macro | **Mobile** | ATP energy transfer, root growth, flower development | Dark blue-green older leaves, bronze/purple blotches, slow growth |
| **Potassium (`K`)** | Primary Macro | **Mobile** | Stomatal regulation, water balance, enzyme activation, bud density | Scorched brown/yellow leaf **margins** on older/mid leaves |
| **Magnesium (`Mg`)** | Secondary Macro | **Mobile** | Central atom of every chlorophyll molecule | **Interveinal chlorosis** (yellow between green veins) on older/mid leaves |
| **Calcium (`Ca`)** | Secondary Macro | **Immobile** | Cell-wall structure, membrane stability, root tips | Rusty necrotic spots, twisted new leaves, weak stems (moves only via transpiration!) |
| **Sulfur (`S`)** | Secondary Macro | **Immobile** | Terpene precursors, amino acids, chlorophyll formation | Pale lime-green **new upper leaves** (looks like N, but starts at the top) |
| **Iron (`Fe`)** | Micro | **Immobile** | Chlorophyll synthesis & electron transport | Bright yellow **new shoots** with crisp green veins (often triggered by high pH) |
| **Boron / Manganese / Zinc (`B, Mn, Zn`)** | Micro | **Immobile** | Hormone synthesis, growing tips, enzyme cofactors | Hooked/distorted tips, patchy upper interveinal spotting |

## pH Availability Windows by Substrate

![Root-zone pH nutrient availability chart comparing Soil and Coco/Hydro corridors](../../images/guide/ch05-ph-nutrient-availability.svg)

`pH` is logarithmic — a shift of `1.0` equals a **`10×`** change in acidity! Outside the right range, minerals precipitate chemically even if the pot is full of fertilizer:

| Substrate | Ideal Feed / Root-Zone pH | Why This Window Works |
| --- | --- | --- |
| **Standard Soil** | `6.0–6.8` *(sweet spot `6.3–6.5`)* | Balances both macronutrients (`Ca, Mg, P`) and micronutrients (`Fe, Mn, Zn`) |
| **Living Soil** | `6.2–6.8` *(mild drift tolerated)* | Microbial exudates actively buffer rhizosphere pH around root hairs |
| **Coco Coir** | `5.6–6.2` *(sweet spot `5.8–6.0`)* | Keeps `Fe, Mn, P` soluble while maintaining reliable `Ca/Mg` uptake |
| **Rockwool / Hydro** | `5.5–6.0` *(sweet spot `5.7–5.8`)* | Zero soil buffering — tight precision prevents rapid micronutrient lockout |

Allowing gentle drift *within* the band (e.g. `5.7 → 6.1` in Coco or `6.2 → 6.6` in Soil) actually supports broader mineral uptake than obsessing over a single rigid decimal point.

## EC, Osmotic Pressure & Feeding Ranges

**Electrical Conductivity (`EC`, in `mS/cm`)** measures total dissolved mineral salts (always prefer `EC` over `PPM` because `PPM` uses two conflicting conversion scales — `500` vs. `700`).

Roots pull water by **osmosis** — water moves from lower salt concentration (substrate) into higher salt concentration (root cells). If substrate EC climbs too high, osmotic stress slows water intake and scorches leaf tips.

| Phase | Typical Feed EC (`mS/cm`, Mineral Soil) | Typical Feed EC (`mS/cm`, Coco / Hydro) |
| --- | --- | --- |
| **Seedling / Clone** | `0.3–0.6` *(water only in rich soil)* | `0.4–0.8` |
| **Early Veg** | `0.8–1.2` | `1.0–1.4` |
| **Late Veg** | `1.0–1.5` | `1.3–1.8` |
| **Stretch & Early Flower** | `1.2–1.8` | `1.6–2.2` |
| **Mid / Peak Flower** | `1.4–2.0` | `1.8–2.4` *(up to `2.6` under high DLI)* |
| **Late Flower / Ripening** | `0.6–1.2` *(taper gently)* | `1.0–1.5` *(avoid sudden starvation)* |

> [!WARNING]
> **Watch Runoff EC (Coco / Mineral Soil):** If runoff EC is more than `0.5–0.8 mS/cm` higher than input EC, salts are building up in the pot (often from excessive dryback or high VPD). Increase irrigation volume or lower feed EC slightly before adding supplements.

## Photoperiod vs. Autoflower Feeding Nuances

- **Gentler EC for autoflowers:** Autoflowers generally prefer **`10–25%` lighter feed EC** than vigorous photoperiod lines — especially during weeks `2–5`. Because they spend fewer weeks building root mass before bloom, excess early nitrogen easily triggers dark clawed leaves and slows flower initiation.
- **Earlier bloom transition:** Keep vegetative nutrition active until vertical **stretch slows** (roughly week `5–6` from sprout on autoflowers, or day `14–21` after flipping `12/12` on photoperiods), then shift cleanly to bloom ratios so potassium and calcium support flower stacking without excess nitrogen.

## Nutrient Antagonisms & Lockout (Mulder's Chart)

Excess of one mineral ion can competitively block uptake of another (Mulder, 1953; Bugbee, 2004), and ammonium-to-nitrate ratios directly steer root-zone pH drift in soilless media (Jeong et al., 2016).

Excess of one mineral actively blocks absorption of another at the root membrane (**antagonism**):

- **Excess Potassium (`K`)** → blocks **Magnesium (`Mg`)** and **Calcium (`Ca`)** (the classic PK-booster mistake!).
- **Excess Phosphorus (`P`)** → precipitates **Zinc (`Zn`)**, **Iron (`Fe`)**, and **Calcium (`Ca`)**. In a controlled kraut trial, just `25 ppm` (mg/L) elemental `P` in continuous liquid feed was already enough for maximum yield and cannabinoid content — `50` and `75 ppm` added no yield, only far more `P` in the runoff. Mega-dosing `150+ ppm P` therefore only adds salt load.
- **Excess Calcium (`Ca`)** → competes with **Magnesium (`Mg`)** and **Potassium (`K`)** (aim roughly for a `3:1` to `4:1` `Ca:Mg` ratio).
- **Excess Ammonium Nitrogen (`NH₄⁺`)** → suppresses `Ca/Mg/K` uptake and acidifies the root zone rapidly.

## Water Quality & Cal-Mag Basics

Check your local municipal water report (or measure starting EC):

- **Very soft / RO / rainwater (`EC < 0.2 mS/cm`):** Lacks baseline `Ca`/`Mg` and carbonate buffering (pH bounces wildly). Remineralize to `~0.3–0.4 mS/cm` with Cal-Mag before mixing base nutrients.
- **Moderate tap water (`EC 0.3–0.5 mS/cm`):** Ideal starting point for most growers.
- **Very hard tap water (`EC > 0.7 mS/cm`):** High bicarbonates push pH upward and crowd out balanced nutrients — blend `50/50` with RO water or use a hard-water nutrient line.

## How KrautControl Helps

- **Live Reservoir Telemetry & Drift Alerts:** Link optional `EC`, `pH`, and `water_temperature` sensors on any Irrigation Zone subentry to monitor trends and receive automatic **Reservoir EC/pH/temp drift** alerts (`0.4–3.2 mS/cm`, `pH 5.4–6.8`, `16–24 °C`).
- **VPD-Protected Calcium Transport:** Because Calcium travels exclusively through xylem transpiration, holding Leaf VPD inside KrautControl's target window directly prevents VPD-induced calcium tip burn.

## Scientific References

- Marschner, P. (Ed.). (2012). *Marschner's Mineral Nutrition of Higher Plants* (3rd ed.). Academic Press. *(Phloem mobility vs. immobility of macro- and micronutrients, rhizosphere pH availability, and xylem-only calcium transport.)*
- Bugbee, B. (2004). *Nutrient Management in Recirculating Hydroponic Culture*. Acta Horticulturae, 648, 99–112. DOI: [10.17660/ActaHortic.2004.648.12](https://doi.org/10.17660/ActaHortic.2004.648.12). *(Mass-balance mineral nutrition, EC/pH stability, and avoiding excessive phosphorus accumulation.)*
- Mulder, D. (1953). *Les éléments mineurs en culture fruitière*. Convegno Nazionale di Frutticoltura, Ferrara. *(Foundational framework for mineral antagonisms and synergisms — "Mulder's Chart".)*
- Westmoreland, F. M., & Bugbee, B. (2022). *Sustainable Ca…is Nutrition: Elevated root-zone phosphorus significantly increases leachate P and does not improve yield or quality*. Frontiers in Plant Science, 13, 1015652. DOI: [10.3389/fpls.2022.1015652](https://doi.org/10.3389/fpls.2022.1015652). *(`25 mg/L` P was sufficient for maximum yield and quality; `50–75 mg/L` only increased P leaching.)*
- Bevan, L., Jones, M., & Zheng, Y. (2021). *Optimisation of Nitrogen, Phosphorus, and Potassium for Soilless Production of Ca…is sativa in the Flowering Stage Using Response Surface Analysis*. Frontiers in Plant Science, 12, 764103. DOI: [10.3389/fpls.2021.764103](https://doi.org/10.3389/fpls.2021.764103). *(Response-surface dose-response curves for flowering N, P, and K in soilless media.)*
- Saloner, A., & Bernstein, N. (2022). *Effect of Potassium (K) Supply on Cannabinoids, Terpenoids and Plant Function in Medical Ca…is*. Agronomy, 12(5), 1242. DOI: [10.3390/agronomy12051242](https://doi.org/10.3390/agronomy12051242). *(Optimal flowering potassium range vs. excessive K antagonizing Ca/Mg without extra yield.)*
- Jeong, K. Y., Nelson, P. V., Niedziela, C. E., & Dickey, D. A. (2016). *Effect of Plant Species, Fertilizer Acidity/Basicity, and Fertilizer Concentration on pH of Soilless Root Substrate*. HortScience, 51(12), 1596–1601. DOI: [10.21273/hortsci11237-16](https://doi.org/10.21273/hortsci11237-16). *(How ammonium/nitrate ratios and feed strength drive root-zone pH drift in soilless substrates.)*

---

[← 04 — Substrates & Root Zone](./04-substrates-and-root-zone.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/05-naehrstoffe-ph-und-ec.md) · [Next: 06 — Training & Canopy Management →](./06-training-and-canopy.md)
