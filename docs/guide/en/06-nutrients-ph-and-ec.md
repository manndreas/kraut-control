# 06 — Nutrients, pH & EC

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/06-naehrstoffe-ph-und-ec.md) · [← 05 Substrates](./05-substrates-and-root-zone.md) · [07 Training & Canopy →](./07-training-and-canopy.md)

**Reading time:** ~7 min · **Related tech doc:** [Modular Irrigation](../../IRRIGATION.md)

Walk into any hydroponics shop and you will face a wall of colorful bottles promising “explosive resin” and “mega buds.” In reality, plants cannot tell whether a nitrate or potassium ion came from a \$60 designer bottle or a \$15 agricultural salt — they only care that the **right elements** arrive in a **balanced ratio**, at the **right pH**, and at a **sane EC**. This chapter cuts through fertilizer marketing to help you pick the right nutrient system for your substrate, mix solutions cleanly without precipitation, and master the pH, EC, and water-quality fundamentals that prevent most feeding issues.

> [!TIP]
> **Quick & Simple Summary**
>
> - **Fewer bottles, better results:** A solid base fertilizer (1-part or A+B), **Cal-Mag** (for soft/RO water or Coco without coco-specific nutrients), and **pH Down** cover almost everything your plants need.
> - **Check pH and runoff EC before feeding more:** Most apparent “deficiencies” are really **pH lockout** or **salt buildup**, not an empty pot.
> - **Location reveals the nutrient:** Symptoms starting on **lower, older leaves** point to mobile nutrients (`N, P, K, Mg`); symptoms on **upper, new shoots** point to immobile elements (`Ca, Fe, S, B, Mn, Zn`).
> - **Never mix concentrates straight & know your tap water:** Stir each part into full water in order (adjust pH last) and check your local water hardness once before starting.
> - **Taper gently before harvest instead of starving:** Lower feed EC mildly over the last `7–10 days` rather than running weeks of plain water.

## On This Page

- [Choosing a Fertilizer System (Mineral vs. Organic)](#choosing-a-fertilizer-system-mineral-vs-organic)
- [Mixing Order & Meter Care Basics](#mixing-order--meter-care-basics)
- [Macro- & Micronutrients (Mobile vs. Immobile)](#macro---micronutrients-mobile-vs-immobile)
- [pH Availability Windows & Root-Zone pH Drift](#ph-availability-windows--root-zone-ph-drift)
- [EC, Osmotic Pressure, Feeding Ranges & Late Flower](#ec-osmotic-pressure-feeding-ranges--late-flower)
- [Photoperiod vs. Autoflower Feeding Nuances](#photoperiod-vs-autoflower-feeding-nuances)
- [Nutrient Antagonisms & Lockout (Mulder's Chart)](#nutrient-antagonisms--lockout-mulders-chart)
- [Water Quality, Alkalinity & Cal-Mag Basics](#water-quality-alkalinity--cal-mag-basics)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## Choosing a Fertilizer System (Mineral vs. Organic)

Your fertilizer should match your chosen substrate (see [05 — Substrates & Root Zone](./05-substrates-and-root-zone.md)) and how hands-on you want feeding to be:

| System | How It Works | Pros | Trade-Offs |
| --- | --- | --- | --- |
| **Mineral / Salt-Based (Liquid or Dry Powder)** | Pre-dissolved plant-available ions (`NO₃⁻`, `K⁺`, `Ca²⁺`, etc.) | Instant uptake, exact EC/pH control, clean in drip lines & reservoirs, cheap per liter (especially dry powders) | Easier to overfeed if you skip EC checks; requires checking pH consistently |
| **Bottled Organic Liquids** | Molasses, kelp, and fermented plant/fish extracts broken down by soil microbes | Forgiving in soil, supports microbial life | Cannot be measured reliably with standard EC meters (organic molecules carry little charge); clogs automated drip emitters quickly; `3–7 day` lag when fixing deficiencies |
| **Dry Organic Amendments / Living Soil** | Slow-release meals, compost, worm castings, and rock dusts top-dressed every `3–4 weeks` | Water-only daily routine, zero mixing bottles, self-buffering rhizosphere | Requires larger pots (`≥ 20 L`, ideally `30–40+ L`) and anticipating bloom needs `2 weeks` ahead |

### What Bottles Do You Actually Need

- **Minimum effective kit:** A proven **1-part or 2-part (A+B) base nutrient** (veg + bloom or all-stage), **Cal-Mag** (for soft/RO water or non-coco nutrients in Coco), and **pH Down** based on phosphoric or nitric acid. *Important for reservoirs & drip lines:* Skip organic citric acid in holding tanks — it fuels bacterial slime/biofilm and drifts pH back up within `12–24 h`. In Living Soil with moderate alkalinity, acid adjustment is rarely needed at all.
- **Skip on early runs:** Expensive sugar/carb boosters, “terpene enhancers,” enzymes, and heavy PK `0-50-30` powders — they complicate ratios and frequently trigger potassium-induced magnesium lockout.
- **Start at `50–70%` of manufacturer charts:** Many feed charts are written for `1,000+ µmol/m²/s` CO₂-enriched rooms and burn ordinary home-tent plants. Read your leaves and runoff EC, not the label maximum.

## Mixing Order & Meter Care Basics

When mixing mineral nutrients, **never mix concentrated liquids together undiluted** — concentrated calcium reacts instantly with sulfates and phosphates into insoluble gypsum (`CaSO₄`) or calcium phosphate that clouds out of solution:

1. Fill your container with room-temperature water (`18–22 °C`).
2. *(Optional)* Add **Silica** first into the full volume of water, stir thoroughly, and wait `10–15 min`. Alkaline potassium silicate (`K₂SiO₃`) pushes pH past `9.5` and precipitates insoluble calcium silicate (`CaSiO₃`) once calcium is added — gently lower pH near `6.5–7.0` before adding `Cal-Mag`. Never pour concentrated acid onto undiluted silicate, and stay below `~50 mg/L` elemental `Si` (`~110 mg/L SiO₂`; `15–35 mg/L Si` is typical) so it does not polymerize into unabsorbable silica gel. Stabilized monosilicic acid (`H₄SiO₄`) is already acidic and needs no pre-lowering.
3. Add **Cal-Mag** (if needed) and stir well.
4. Add **Base A** (calcium/nitrogen part), stir thoroughly, then add **Base B** (phosphorus/magnesium/sulfate part) *(for 3-part lines, add **Micro** first because it holds `Ca` and chelated `Fe`, then **Grow**, then **Bloom**)*.
5. *(Optional)* Stir in **supplements** (e.g. Epsom salt `MgSO₄·7H₂O`, humic/fulvic acids) one at a time — then measure **EC** and dilute with plain water if too strong.
6. Adjust **pH last**, let sit `5–10 min`, and recheck. Handle concentrated pH-Down acids with gloves and eye protection, always add acid to water (never the reverse), and never let acids come into contact with bleach.

> [!IMPORTANT]
> **Care for your pH & EC pens:** Cheap uncalibrated pH pens drift silently and cause endless mystery lockouts. Run a 2-point calibration monthly (`pH 4.01` and `7.01` — pour into small cups rather than dipping into stock bottles), rinse after use, and **always store glass electrodes wet in `KCl` storage solution (`3 M KCl`)** — never dry and never in distilled or RO water! EC pens are far sturdier, yet still benefit from a quick rinse after use and an occasional check against a `1.413 mS/cm` calibration solution (readings are temperature-compensated, ATC, to `25 °C`).

## Macro- & Micronutrients (Mobile vs. Immobile)

Nutrient mobility and rhizosphere availability follow classical plant mineral physiology (Marschner, 2012), and the characteristic deficiency patterns have been documented directly in kraut (Cockson et al., 2019). Modern soilless flowering trials also demonstrate that moderate, balanced N-P-K outperforms heavy overdosing: peak flower yield occurred around `160–194 mg/L` nitrogen depending on system (with excess `N` sharply depressing active-compound and terpene concentrations; Saloner & Bernstein, 2021; Bevan et al., 2021), just `25–59 mg/L` elemental phosphorus (Westmoreland & Bugbee, 2022; Bevan et al., 2021), and moderate `60–175 mg/L` potassium (Saloner & Bernstein, 2022a).

Knowing whether an element is **mobile** (the plant relocates it from old leaves to new shoots) or **immobile** (locked into existing tissue) immediately narrows down any leaf symptom:

![Schematic nutrient deficiency and salt-stress leaf patterns](../../images/guide/nutrient-deficiencies-overview.svg)

| Nutrient | Group | Mobility | Core Physiological Role | Classic Deficiency Cue |
| --- | --- | --- | --- | --- |
| **Nitrogen (`N`)** | Primary Macro | **Mobile** | Chlorophyll, amino acids, proteins, vegetative vigor | Uniform pale yellowing starting on lowest old leaves |
| **Phosphorus (`P`)** | Primary Macro | **Mobile** | ATP energy transfer, root growth, flower development | Dark blue-green older leaves, bronze/purple blotches, slow growth *(cold roots `< 16 °C` mimic P deficiency)* |
| **Potassium (`K`)** | Primary Macro | **Mobile** | Stomatal regulation, water balance, enzyme activation, bud density | Scorched brown/yellow leaf **margins** on older/mid leaves |
| **Magnesium (`Mg`)** | Secondary Macro | **Mobile** | Central atom of every chlorophyll molecule | **Interveinal chlorosis** (yellow between green veins) on older/mid leaves *(intense LED PPFD raises Mg demand)* |
| **Calcium (`Ca`)** | Secondary Macro | **Immobile** | Cell-wall structure, membrane stability, root tips | Rusty necrotic spots, twisted new leaves, weak stems *(moves only via transpiration!)* |
| **Sulfur (`S`)** | Secondary Macro | **Immobile** | Terpene precursors, amino acids, chlorophyll formation | Pale lime-green **new upper leaves** *(looks like N, but starts at the top!)* |
| **Iron (`Fe`)** | Micro | **Immobile** | Chlorophyll synthesis & electron transport | Bright yellow **new shoots** with crisp green veins *(often triggered by high pH)* |
| **Boron / Manganese / Zinc (`B, Mn, Zn`)** | Micro | **Immobile** | Hormone synthesis, growing tips, enzyme cofactors | Hooked/distorted tips, patchy upper interveinal spotting |

## pH Availability Windows & Root-Zone pH Drift

![Root-zone pH nutrient availability chart comparing Soil and Coco/Hydro corridors](../../images/guide/ch06-ph-nutrient-availability.svg)

`pH` is logarithmic — a shift of `1.0` equals a **10-fold** change in acidity. Outside the right window, minerals precipitate chemically even when the pot is full of fertilizer.

**Soil** sits roughly `0.5 pH` units higher than **Coco and Hydro** for straightforward chemical reasons: mineral soils contain clays and iron/aluminum oxides that lock up phosphorus at low pH (and release toxic aluminum below `pH 5.5`). Soilless media and hydro lack those clays, keeping `P` (`H₂PO₄⁻`) and micronutrients (`Fe, Mn, Zn, Cu, B`) most available at `5.5–6.2`. Standard `Fe-EDTA` chelates also begin losing iron above `pH 6.5` (`Fe-DTPA` holds to `~7.5`, and red `Fe-EDDHA` up to `9.0` in alkaline water; Marschner, 2012; Bugbee, 2004):

| Substrate | Ideal Feed / Root-Zone pH | Why This Window Works |
| --- | --- | --- |
| **Standard Soil** | `6.0–6.8` *(sweet spot `6.3–6.5`)* | Balances both macronutrients (`Ca, Mg, P`) and micronutrients (`Fe, Mn, Zn`) |
| **Living Soil** | `6.2–6.8` *(mild drift tolerated)* | Microbial exudates actively buffer rhizosphere pH around root hairs |
| **Coco Coir** | `5.6–6.2` *(sweet spot `5.8–6.0`)* | Keeps `Fe, Mn, P` soluble while maintaining reliable `Ca/Mg` uptake |
| **Rockwool / Hydro** | `5.5–6.0` *(sweet spot `5.7–5.8`)* | Zero soil buffering — tight precision prevents rapid micronutrient lockout |

Allowing gentle drift *within* the band (e.g. `5.7 → 6.1` in Coco or `6.2 → 6.6` in Soil) actually supports broader mineral uptake than obsessing over a single rigid decimal point.

### Why Root-Zone pH Drifts (`NO₃⁻` vs. `NH₄⁺`)

Even a perfectly adjusted nutrient solution shifts pH inside pots and reservoirs because roots maintain charge balance as they absorb ions (Jeong et al., 2016; Bugbee, 2004):

- **Nitrate nitrogen (`NO₃⁻`, anion):** Uptake removes `H⁺` or excretes `OH⁻`/`HCO₃⁻` — pushing root-zone and reservoir pH **upward**.
- **Ammonium nitrogen (`NH₄⁺`, cation):** Uptake releases `H⁺` protons — pushing root-zone and reservoir pH **downward** rapidly.

In a controlled kraut trial, pure nitrate (`0% NH₄⁺`) delivered the highest flower yield as well as peak active-compound and terpene levels, while modest ammonium fractions (`10–30% NH₄⁺`; hydro formulas typically use `5–15%`) barely affected plant function or secondary metabolites (with slightly smaller buds than pure nitrate) and help counterbalance upward pH drift — whereas `50% NH₄⁺` cut yield by `46%` and `100% NH₄⁺` proved lethal (Saloner & Bernstein, 2022b; Bugbee, 2004). Gently rising reservoir pH therefore often signals healthy nitrate uptake (or high water alkalinity), whereas a sudden pH plunge warns of excess `NH₄⁺`, salt buildup, or root decay.

## EC, Osmotic Pressure, Feeding Ranges & Late Flower

**Electrical Conductivity (`EC`, in `mS/cm`; `1.0 mS/cm = 1,000 µS/cm`)** measures total dissolved mineral salts. Always prefer `EC` over `PPM`, because `PPM` uses three conflicting conversion scales (`500` US/Hanna, `640` EU/Eutech, and `700` AU/Truncheon).

Roots pull water by **osmosis** — water moves from lower salt concentration (substrate) into higher salt concentration (root cells). If substrate EC climbs too high, osmotic stress slows water intake and scorches leaf tips.

| Phase | Typical Feed EC (`mS/cm`, Mineral Soil) | Typical Feed EC (`mS/cm`, Coco / Hydro) |
| --- | --- | --- |
| **Seedling / Clone** | `0.3–0.6` *(water only in rich soil)* | `0.4–0.8` |
| **Early Veg** | `0.8–1.2` | `1.0–1.4` |
| **Late Veg** | `1.0–1.5` | `1.3–1.8` |
| **Stretch & Early Flower** | `1.2–1.8` | `1.6–2.2` |
| **Mid / Peak Flower** | `1.4–2.0` | `1.8–2.4` *(up to `2.6` under high DLI)* |
| **Late Flower / Ripening** | `0.6–1.2` *(taper gently)* | `1.0–1.5` *(avoid sudden starvation)* |

*(In **Living Soil / dry organics**, irrigate with plain water only — EC steering does not apply.)*

> [!WARNING]
> **Check Runoff EC & Root-Zone pH Properly (Coco / Mineral Soil):** Measure steady runoff EC (`10–20%` runoff, or a *Pour-Through* sample `30–60 min` after watering; in non-draining soil, a `1:2` substrate-to-RO/distilled-water *slurry* steeped `15–30 min`). Note that the first trickle from a bone-dry pot skews EC artificially high. If true runoff EC sits more than `0.5–0.8 mS/cm` above feed EC, salts are accumulating — usually from deep dryback or high VPD. Increase irrigation volume (`10–20%` runoff) or lower feed EC slightly before adding supplements, and **never “chase” runoff pH with extreme out-of-range feed pH** (e.g. pouring `pH 4.5` to pull down `6.6` runoff) — always feed *inside* your substrate's target window.

### Late Flower: Gentle EC Tapering Instead of Radical “Flushing”

Two very different practices are routinely lumped together under “flushing”:

- **Corrective leaching for acute salt buildup:** If runoff EC has spiked severely, flushing with a **mild, pH-adjusted nutrient solution** (`~0.5–0.8 mS/cm`) resets the root zone — in Coco, avoid plain RO water so you do not trigger osmotic shock or strip `Ca/Mg` from the cation-exchange sites.
- **Pre-harvest tapering:** An industry blind trial found no smoothness or flavor advantage from `14 days` of plain water (see [14 — Science vs. Bro-Science](./14-science-vs-bro-science.md)). A peer-reviewed *HortScience* study further confirmed that prolonged plain-water flushing (`2–4 weeks`) lowered mobile `N`, `P`, and `K` in flower tissue, yet measurably **reduced inflorescence dry weight and total active-compound yield per area (`g/m²`)** (Alden & Faust, 2025). The practical, yield-safe approach is **gently tapering EC over the final `7–10 days`** (down to `1.0–1.5 mS/cm` in Coco/Hydro or `0.6–1.2 mS/cm` in mineral soil) — saving fertilizer and preventing late salt stress without turning sugar leaves necrotic and inviting *Botrytis*.

## Photoperiod vs. Autoflower Feeding Nuances

- **Gentler EC for autoflowers:** Autoflowers generally prefer **`10–25%` lighter feed EC** than vigorous photoperiod lines — especially during weeks `2–5`. Because they spend fewer weeks building root mass before bloom, excess early nitrogen easily triggers dark clawed leaves and slows flower initiation.
- **Clean bloom transition:** Keep vegetative nutrition active until vertical **stretch slows** (roughly week `5–6` from sprout on autoflowers, or day `14–21` after flipping `12/12` on photoperiods), then switch cleanly to bloom ratios without excess nitrogen — beyond `~160 mg/L N`, extra flowering nitrogen adds no biomass while sharply reducing active-compound and terpene concentrations (Saloner & Bernstein, 2021).

## Nutrient Antagonisms & Lockout (Mulder's Chart)

Just as **Liebig's Law of the Minimum** caps growth at whichever single resource is scarcest (see [Ch. 03](./03-light-and-photosynthesis.md)), over-supplying one mineral ion actively creates new deficiencies by competitively blocking or precipitating other elements at the root membrane (**antagonism**; Mulder, 1953; Bugbee, 2004):

- **Excess Potassium (`K`)** → blocks **Magnesium (`Mg`)** and **Calcium (`Ca`)** (the classic PK-booster mistake!). In controlled flowering trials, moderate `60–175 mg/L K` delivered full yield, whereas `240 mg/L K` inhibited `Ca` and `Mg` uptake and reduced resin actives and terpenoids (Saloner & Bernstein, 2022a; Bevan et al., 2021).
- **Excess Phosphorus (`P`)** → precipitates **Zinc (`Zn`)**, **Iron (`Fe`)**, and **Calcium (`Ca`)**. In continuous liquid fertigation, just `25 mg/L` (`25 ppm`) elemental `P` was already enough for maximum yield and active-compound content — `50` and `75 mg/L` added zero yield, multiplied leachate `P` up to 12-fold, and cut phosphorus-use efficiency from `80%` to `31%` (Westmoreland & Bugbee, 2022; DWC optimum sat around `~59 mg/L P`, Bevan et al., 2021). Mega-dosing `150+ mg/L P` PK boosters therefore only adds salt load *(note: bottle NPK labels list oxides `P₂O₅`/`K₂O` — elemental `P = P₂O₅ × 0.436`, `K = K₂O × 0.830`)*.
- **Excess Calcium (`Ca`)** → competes with **Magnesium (`Mg`)** and **Potassium (`K`)** (aim roughly for a `3:1` to `4:1` `Ca:Mg` mass ratio, e.g. `120–160 mg/L Ca` to `35–50 mg/L Mg`).
- **Excess Ammonium Nitrogen (`NH₄⁺`)** → suppresses uptake of `Ca²⁺`, `Mg²⁺`, and `K⁺` cations and acidifies the root zone rapidly (Jeong et al., 2016; Saloner & Bernstein, 2022b).

## Water Quality, Alkalinity & Cal-Mag Basics

Before your first run, check your local municipal water report. Alongside **starting EC**, **total hardness (`GH`, `Ca²⁺ + Mg²⁺`)** and especially **carbonate hardness / alkalinity (`KH`, bicarbonate `HCO₃⁻`)** decide how steady your pot pH stays (Albano et al., 2017). Reports usually list alkalinity as `mg/L CaCO₃`, `°dH`, or acid capacity in `mmol/L` (`1 mmol/L ≈ 50 mg/L CaCO₃ ≈ 2.8 °dH`):

- **Alkalinity ≠ starting pH:** Two tap waters can both measure `pH 7.8` — soft water with low alkalinity (`< 50 mg/L CaCO₃` / `< 3 °dH KH`) drops to `pH 6.0` with a single drop of acid, whereas hard water with high alkalinity (`> 150 mg/L CaCO₃` / `> 8–9 °dH KH`) acts like liquid limestone, consumes large amounts of acid, and steadily drives substrate pH upward week after week (Albano et al., 2017).
- **Very soft / RO / rainwater (`EC < 0.2 mS/cm`, low alkalinity):** Lacks baseline `Ca`/`Mg` and carbonate buffering (pH swings wildly). Remineralize to `~0.3–0.4 mS/cm` with Cal-Mag before mixing base nutrients.
- **Moderate tap water (`EC 0.3–0.5 mS/cm`, alkalinity `~50–120 mg/L CaCO₃` / `3–7 °dH KH`):** Ideal starting point for most growers.
- **Very hard / high-alkalinity tap water (`EC > 0.7 mS/cm` or alkalinity `> 150 mg/L CaCO₃`):** High bicarbonates push substrate pH upward persistently — blend with **RO water** down to a clean `0.2–0.4 mS/cm` base EC or use a hard-water nutrient line.

### Cal-Mag, Epsom Salt & Household Water Softeners

- **Lopsided tap-water `Ca:Mg`:** Many municipal water supplies carry plenty of calcium (`80–120 mg/L`) but very little magnesium (`5–15 mg/L`). Rather than piling on extra Cal-Mag (which drives `Ca` too high), adding **`0.2–0.5 g/L` Epsom salt (`MgSO₄·7H₂O`)** supplies `~20–50 mg/L` elemental magnesium plus sulfur cleanly without extra calcium or nitrogen *(up to `0.5–1.0 g/L` short-term for acute `Mg` deficiency)*.
- **Hidden nitrogen in Cal-Mag:** Most liquid Cal-Mag supplements are built on calcium nitrate (`Ca(NO₃)₂`, typically `NPK 2-0-0` to `4-0-0`) — factor that nitrogen into mid- and late-flower feeding.
- **Coco and Cal-Mag:** As noted in [Ch. 05](./05-substrates-and-root-zone.md), pre-buffered Coco paired with a coco-specific base nutrient and moderate tap water often covers Ca/Mg already; with soft/RO water or general-purpose base nutrients, include Cal-Mag consistently.
- **Chlorine vs. chloramine in tap water:** Many European utilities do not chlorinate continuously, and low residual **free chlorine** (`< 0.5–1 mg/L`) reacts rapidly with organic matter in soil/coco or gasses off if aerated for `24 h` — whereas higher residuals (`≥ 1–2 mg/L`) can injure sensitive hydroponic roots and live microbial drenches (*Bacillus*, *Beauveria*). **Chloramine (`NH₂Cl`)**, however, **does not evaporate** in open buckets: if your water report lists chloramine (or high free chlorine), neutralize it via a **catalytic activated-carbon filter** or a pinch of **ascorbic acid (vitamin C, `~5–10 mg/L`**, about `~2.5 mg` per `1 mg` chlorine/chloramine).
- **Avoid salt-based household water softeners:** Ion-exchange softeners swap `Ca²⁺` and `Mg²⁺` for **sodium (`Na⁺`)** — EC stays high, yet the water becomes harmful to plants while providing zero calcium or magnesium. Always draw unsoftened cold water *before* the softener, or filter it through an RO system.

## How KrautControl Helps

- **Live Reservoir Telemetry & Drift Alerts:** Inside any **Irrigation zone** sub-entry under **Reservoir, pump & nutrient sensors**, link optional read-only sensors (**Reservoir/substrate EC sensor**, **Reservoir pH sensor**, **Reservoir water temperature sensor**) for trend monitoring without automated dosing and automatic `P2` **Reservoir EC/pH/temp drift** alerts (`0.4–3.2 mS/cm`, `pH 5.4–6.8`, `16–24 °C`).
- **EC & RO Mix Calculator, Targets & Diagnostics in the Field Guide:** Under **Calculators → EC & RO mix**, KrautControl converts `EC` live across all three `PPM` scales (`500` US/Hanna, `640` EU/Eutech, `700` AU/Truncheon) and computes the exact blend of **Tap water** and **RO / distilled water** for your **Target base EC**. Under **Targets → Substrates & pH/EC** and **Diagnostics**, substrate pH/EC corridors and mobile/immobile symptom triage stay one tap away.
- **VPD-Protected Calcium Transport:** Because calcium travels exclusively through xylem transpiration (Marschner, 2012), holding Leaf VPD inside KrautControl's target window directly prevents VPD-induced calcium tip burn.

## Scientific References

- Marschner, P. (Ed.). (2012). *Marschner's Mineral Nutrition of Higher Plants* (3rd ed.). Academic Press. *(Phloem mobility vs. immobility of macro- and micronutrients, soil vs. soilless rhizosphere pH availability, and xylem-only calcium transport.)*
- Bugbee, B. (2004). *Nutrient Management in Recirculating Hydroponic Culture*. Acta Horticulturae, 648, 99–112. DOI: [10.17660/ActaHortic.2004.648.12](https://doi.org/10.17660/ActaHortic.2004.648.12). *(Mass-balance mineral nutrition, EC/pH stability, `NH₄⁺`/`NO₃⁻` pH buffering, and avoiding excessive phosphorus accumulation.)*
- Mulder, D. (1953). *Les éléments mineurs en culture fruitière*. Iº Convegno Nazionale di Frutticoltura Montana, Saint-Vincent, pp. 188–198. *(Foundational framework for mineral antagonisms and synergisms — “Mulder’s Chart”.)*
- Cockson, P., Landis, H., Smith, T., Hicks, K., & Whipker, B. E. (2019). *Characterization of Nutrient Disorders of Ca…is sativa*. Applied Sciences, 9(20), 4432. DOI: [10.3390/app9204432](https://doi.org/10.3390/app9204432). *(Systematic visual symptom progression and foliar reference ranges for mobile and immobile nutrient disorders in kraut.)*
- Westmoreland, F. M., & Bugbee, B. (2022). *Sustainable Ca…is Nutrition: Elevated root-zone phosphorus significantly increases leachate P and does not improve yield or quality*. Frontiers in Plant Science, 13, 1015652. DOI: [10.3389/fpls.2022.1015652](https://doi.org/10.3389/fpls.2022.1015652). *(`25 mg/L` P sufficed for maximum yield and quality; `50–75 mg/L` multiplied leachate P up to 12-fold and dropped P-use efficiency from `80%` to `31%`.)*
- Bevan, L., Jones, M., & Zheng, Y. (2021). *Optimisation of Nitrogen, Phosphorus, and Potassium for Soilless Production of Ca…is sativa in the Flowering Stage Using Response Surface Analysis*. Frontiers in Plant Science, 12, 764103. DOI: [10.3389/fpls.2021.764103](https://doi.org/10.3389/fpls.2021.764103). *(Flowering DWC response-surface optima: `~194 mg/L` N and `~59 mg/L` P, with no yield response across `60–340 mg/L` K.)*
- Saloner, A., & Bernstein, N. (2021). *Nitrogen supply affects ca…oid and terpenoid profile in medical Ca…is (Ca…is sativa L.)*. Industrial Crops and Products, 167, 113516. DOI: [10.1016/j.indcrop.2021.113516](https://doi.org/10.1016/j.indcrop.2021.113516). *(Optimal inflorescence biomass at `160 mg/L` N; higher N added no yield while sharply lowering active-compound and terpenoid concentrations.)*
- Saloner, A., & Bernstein, N. (2022a). *Effect of Potassium (K) Supply on Ca…oids, Terpenoids and Plant Function in Medical Ca…is*. Agronomy, 12(5), 1242. DOI: [10.3390/agronomy12051242](https://doi.org/10.3390/agronomy12051242). *(Optimal flowering potassium range `60–175 mg/L` vs. Ca/Mg antagonism and reduced secondary metabolites at `240 mg/L` K.)*
- Saloner, A., & Bernstein, N. (2022b). *Nitrogen Source Matters: High NH4/NO3 Ratio Reduces Ca…oids, Terpenoids, and Yield in Medical Ca…is*. Frontiers in Plant Science, 13, 830224. DOI: [10.3389/fpls.2022.830224](https://doi.org/10.3389/fpls.2022.830224). *(Exclusive nitrate maximized yield and resin; `50% NH₄⁺` reduced yield by `46%` and inhibited `Ca`/`Mg`/`K`, while `100% NH₄⁺` was lethal.)*
- Jeong, K. Y., Nelson, P. V., Niedziela, C. E., Jr., & Dickey, D. A. (2016). *Effect of Plant Species, Fertilizer Acidity/Basicity, and Fertilizer Concentration on pH of Soilless Root Substrate*. HortScience, 51(12), 1596–1601. DOI: [10.21273/HORTSCI11237-16](https://doi.org/10.21273/HORTSCI11237-16). *(How ammonium/nitrate ratios and fertilizer strength steer root-zone pH drift in soilless substrates.)*
- Albano, J. P., Altland, J. E., Merhaut, D. J., Wilson, S. B., & Wilson, P. C. (2017). *Irrigation Water Acidification to Neutralize Alkalinity for Nursery Crop Production: Substrate pH, Electrical Conductivity, Nutrient Concentrations, and Plant Nutrition and Growth*. HortScience, 52(10), 1401–1405. DOI: [10.21273/HORTSCI11439-17](https://doi.org/10.21273/HORTSCI11439-17). *(Unneutralized high-alkalinity irrigation water steadily raises container substrate pH and impairs nutrition; targeted acidification stabilizes substrate pH and growth.)*
- Alden, M. J., & Faust, J. E. (2025). *Exploring the Legacy Practice of Flushing in Controlled-environment Production of High-CBD Ca…is (Ca…is sativa)*. HortScience, 60(10), 1818–1825. DOI: [10.21273/HORTSCI18752-25](https://doi.org/10.21273/HORTSCI18752-25). *(Multi-week plain-water pre-harvest flushing lowered floral N/P/K concentrations but reduced inflorescence dry mass and total active-compound yield per area.)*

---

[← 05 — Substrates & Root Zone](./05-substrates-and-root-zone.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/06-naehrstoffe-ph-und-ec.md) · [Next: 07 — Training & Canopy Management →](./07-training-and-canopy.md)
