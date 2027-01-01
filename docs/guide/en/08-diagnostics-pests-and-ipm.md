# 08 — Diagnostics, Pests & IPM

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/08-diagnose-schaedlinge-und-ipm.md) · [← 07 Training & Canopy](./07-training-and-canopy.md) · [09 Harvest, Drying & Curing →](./09-harvest-drying-and-curing.md)

**Reading time:** ~7 min · **Related tech doc:** [Diagnostics & Troubleshooting](../../DIAGNOSTICS.md)

Sooner or later, a leaf turns yellow, develops brown spots, or curls strangely — and the hardest skill in indoor growing is **staying calm**. Panic-flushing, dumping three extra supplements at once, and swinging light height on the same afternoon cause far more crop damage than the original issue ever would. Good diagnostics work like a calm medical checkup: rule out pests and mold first, verify your environment and root-zone basics (`pH`, `EC`, `VPD`, watering rhythm), and change **one variable at a time** while watching new growth for recovery.

> [!TIP]
> **Quick & Simple Summary**
>
> - **Check first, react second:** Before reaching for another nutrient bottle, inspect for pests and verify climate (`VPD`, temperature) and root-zone basics (`pH`, runoff `EC`, pot weight).
> - **Symptom location narrows the cause:** Issues starting on **older lower leaves** point to mobile nutrients (`N, P, K, Mg`); issues on **new upper shoots** point to immobile elements (`Ca, Fe, S, B, Mn, Zn`) or light stress.
> - **Change one thing at a time:** Wait `3–5 days` after any fix and watch **new growth** to confirm recovery — old damaged leaves never turn green again.
> - **No sprays on formed flowers:** Oils, sulfur, and soaps do not belong on buds — once flowering starts, rely strictly on beneficial predators, manual removal, and clean climate control.
> - **Prevention saves weeks:** Quarantine outside clones for `10–14 days`, check leaf undersides weekly with a loupe, and sanitize shears against viroids (`HLVd`) with fresh diluted bleach rather than alcohol alone.

## On This Page

- [The Calm 4-Step Diagnostic Method](#the-calm-4-step-diagnostic-method)
- [Fast Leaf-Symptom Decision Tree](#fast-leaf-symptom-decision-tree)
- [Quick Reference — Deficiencies, Toxicities & Environmental Stress](#quick-reference--deficiencies-toxicities--environmental-stress)
- [Common Indoor Pests & Biological Controls](#common-indoor-pests--biological-controls)
- [Diseases & Mold Prevention](#diseases--mold-prevention)
- [Weekly Preventive IPM Routine](#weekly-preventive-ipm-routine)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## The Calm 4-Step Diagnostic Method

Whenever something looks off in your tent, resist guessing from a single photo and walk through these four checks in order:

1. **Scout for living culprits first (`30×` loupe, or `60×–100×` if broad/russet mites are suspected):** Check leaf undersides, stem nodes, topsoil, drainage holes, and inside dense buds for moving specks, stippling, webbing, powdery spots, or mushy gray rot.
2. **Audit the last `24–72 h` of readings:** Review canopy temperature, RH, Leaf VPD, dew-point spread, PPFD/DLI, and soil moisture (VWC) trends. A single `33 °C` afternoon or `1.9 kPa` dry spell explains curling leaves far better than a rare micronutrient deficiency.
3. **Check the root zone:** Lift the pot (waterlogged vs. bone dry?), confirm your **pH pen is calibrated**, and measure feed vs. runoff pH/EC (in no-runoff Living Soil, check moisture consistency and a soil-slurry pH test if needed).
4. **Change one variable and wait `3–5 days`** *(or `5–7 days` with organic feeds)*: Necrotic damaged leaves never turn green again — judge whether your fix worked strictly by checking that symptoms **stop spreading** and **new shoots emerge clean** (Marschner, 2012; Cockson et al., 2019).

> [!NOTE]
> **Autoflower vs. Photoperiod recovery margin:** With **photoperiod** kraut, you can hold `18/6` veg for an extra `1–2 weeks` until a deficiency or pest issue is 100% resolved before flipping to flower. With **autoflowers**, the internal bloom clock keeps ticking — making preventive pH and watering accuracy during weeks `1–4` especially rewarding.

## Fast Leaf-Symptom Decision Tree

This same flow is also available as an **interactive 2-click triage tool** inside the Home Assistant **Field Guide → Diagnostics** dashboard tab:

```text
1. Inspect under leaves (30× loupe) + topsoil + dense buds for pests or mold?
   ├── Yes ──▶ Treat pest/pathogen immediately (see tables below)
   └── No  ──▶ Step 2

2. Verify Basics: pH in window, VPD in range, PPFD sane, pot not waterlogged?
   ├── No  ──▶ Fix environment/pH/EC first — then observe new growth!
   └── Yes ──▶ Step 3

3. Where did the symptom appear first?
   ├── Lower / Older Leaves (Mobile nutrients)
   │   ├── Even pale yellow, bottom-up ────────────────▶ Nitrogen (N) deficiency (or natural late fade)
   │   ├── Yellow between dark green veins ────────────▶ Magnesium (Mg) deficiency (check pH & Ca:Mg)
   │   ├── Brown/yellow scorched leaf edges ───────────▶ Potassium (K) deficiency (or high-EC salt burn)
   │   └── Dark green + bronze/purple blotches ────────▶ Phosphorus (P) deficiency (or cold roots < 16 °C)
   ├── Upper / Newest Leaves (Immobile nutrients or Light/Heat)
   │   ├── Rusty brown spots + twisted young tips ─────▶ Calcium (Ca) deficiency (check VPD & Coco buffer)
   │   ├── Bright yellow new shoots, crisp green veins ▶ Iron (Fe) lockout (root pH almost always too high)
   │   ├── Uniform pale lime-green new top growth ─────▶ Sulfur (S) deficiency
   │   ├── Glossy, twisted, stunted new growth ────────▶ Broad mites? (check at 60×–100× — see pests below)
   │   └── Bleached white/yellow tops only under LED ──▶ Light stress / excess DLI (dim or raise LED)
   └── Whole Plant / General Posture
       ├── Dark glossy green + downward “claw” tips ───▶ Nitrogen toxicity (reduce N immediately)
       ├── Burnt 1–3 mm brown tips across canopy ──────▶ Mild EC/salt excess (lower feed EC slightly)
       ├── Heavy, curled-under droopy leaves + wet pot ▶ Overwatering / root hypoxia
       ├── Limp, papery leaves + feather-light pot ────▶ Underwatering
       └── Twisted/clawed leaves only in fan blast ────▶ Wind burn (aim fan indirectly)
```

## Quick Reference — Deficiencies, Toxicities & Environmental Stress

Linking leaf patterns to mobile vs. immobile elements follows established plant nutrition principles and controlled disorder studies in kraut (Marschner, 2012; Cockson et al., 2019); see [06 — Nutrients, pH & EC](./06-nutrients-ph-and-ec.md) for the complete macro- and micronutrient chart (`P, K, S, Fe, B, Mn, Zn`) and substrate pH/EC windows.

![4-step diagnostic checkup, nutrient & stress leaf patterns, plant posture, and IPM pyramid with biological pest controls](../../images/guide/ch08-diagnostics-pests-and-ipm-en.svg)

| Visual Cue | Most Likely Cause | First Check | Corrective Step |
| --- | --- | --- | --- |
| **Lower leaves uniformly yellow** | `N` deficiency | Feed EC & flower week | Raise balanced veg/bloom `N` slightly (mild fade in final `2 weeks` of flower is normal senescence) |
| **Interveinal yellowing on mid/lower leaves** | `Mg` deficiency | Root pH & LED PPFD | Correct pH; add `0.5–1.0 g/L` Epsom salt (`MgSO₄·7H₂O`) or balanced Cal-Mag |
| **Rusty spots on upper/mid fan leaves** | `Ca` deficiency | VPD, pH, tap-water EC | Keep Leaf VPD `≥ 0.8 kPa`; add Cal-Mag (`0.3–0.4 mS/cm` base in soft/RO water or Coco) |
| **Pale/bleached tops or upward-curling edges (“tacoing”)** | Heat, excess VPD, or high PPFD/DLI | Leaf temp, VPD, DLI | Dim LED `10–15%` or raise fixture, cool canopy, or bring Leaf VPD back `< 1.5 kPa` |
| **Slow growth + purple petioles/leaves + slow-drying pots** | Cold stress (air `< 18 °C` or roots `< 16 °C`) | Night canopy temp & pot/floor temp (`18–22 °C`) | Insulate pots off cold floors, warm intake/tent air slightly, and avoid ice-cold irrigation water (distinguish from harmless genetic purpling) |
| **Dark green clawed tips (“ram's horns”)** | `N` toxicity | Feed formula & Cal-Mag `N` | Dial back nitrogen — especially once Stretch finishes around flowering day 21 |
| **Crisp burnt margins + high runoff EC** | Salt buildup / EC burn | Runoff EC vs. input EC | Irrigate to `15%` runoff with milder balanced solution; never flush Coco with plain RO or distilled water |
| **Droopy heavy leaves + soggy pot** | Root oxygen starvation | Pot weight / VWC trend | Pause watering until pot lightens cleanly; widen dryback window and elevate pot |
| **Limp papery leaves + feather-light pot** | Underwatering / drought | Pot weight / VWC floor | Re-wet slowly in 2–3 small staggered pulses so dry pockets re-absorb evenly |
| **Patchy brown/yellow blotches + twisted leaves** | pH fluctuation / multi-lockout | Calibrated pH pen + runoff pH | Do not add boosters; reset root-zone pH gently with a balanced moderate-EC feed |
| **Local downward curling near clip fan** | Wind burn | Fan aim & speed | Point fan above/across canopy or lower speed so leaves only rustle gently |
| **Bright yellow “nanners” or pollen sacs** | Hermaphroditism (light leak / stress) | Dark-period light leaks, `850 nm` camera IR LEDs & status LEDs | Seal every light leak immediately; pluck isolated late “nanners” with wet tweezers or remove heavily affected plants early |
| **Finger-like bract spires *only* on top colas** | Heat / light foxtailing (vs. genetic) | Canopy temp (`22–24 °C`) & DLI | Dim LED `10–15%` and cool canopy (uniform whole-plant foxtailing is normal cultivar genetics) |

## Common Indoor Pests & Biological Controls

Pest control fails most often because growers treat **adults once** and forget that eggs and soil pupae hatch `5–10 days` later. Always target the **full lifecycle** across **`2–3 weeks`** using climate-matched biological controls (van Lenteren et al., 2018; Cranshaw et al., 2019):

| Pest | Early Signs | Preferred Conditions | Effective Controls (Lifecycle-Aware) |
| --- | --- | --- | --- |
| **Fungus gnats** (*Bradysia* spp.) | Tiny dark flies hovering over wet soil; translucent larvae chew fine root hairs | Constantly damp topsoil (Soil / Living Soil) | Yellow sticky cards (adults) + **`Bti` (*Bacillus thuringiensis* subsp. *israelensis*)** or ***Steinernema feltiae* nematodes** applied twice `7–10 days` apart, or preventive ***Stratiolaelaps scimitus*** soil predatory mites; let top `2 cm` dry slightly |
| **Spider mites** (*Tetranychus urticae*) | Fine white/yellow stippling dots on leaf tops; microscopic moving mites & webbing underneath | **Hot, dry air** (`> 27 °C`, low RH) | Drop temp; match predatory mites to climate (***Neoseiulus californicus*** stays effective in dry `< 60% RH` flower, whereas ***Phytoseiulus persimilis*** needs `20–27 °C` and `≥ 60% RH` for reliable egg hatch; De Courcy Williams et al., 2004); repeat checks weekly |
| **Thrips** (*Frankliniella* spp.) | Silvery shiny trails speckled with tiny black fecal dots; slender fast-moving larvae | Warm indoor canopies | Blue sticky cards + ***Neoseiulus* (syn. *Amblyseius*) *cucumeris*** (`L1` larvae, higher RH) or ***Amblyseius swirskii*** (warm canopies) / ***Orius*** (all stages incl. adults; note diapause risk under `12/12` short-day flower!) on foliage **plus** *Steinernema feltiae* or *Stratiolaelaps scimitus* in substrate for soil pupae |
| **Aphids** | Soft pear-shaped clusters on tender stems/undersides; sticky “honeydew” | Over-fertilized soft vegetative shoots | Wipe/rinse manually, lower excess nitrogen, lacewing larvae (*Chrysoperla carnea*) or parasitic wasps (*Aphidius colemani*); potassium insecticidal soap in veg only |
| **Rice root aphids** (*Rhopalosiphum rufiabdominale*) | Stunted growth & yellowing mimicking chronic pH lockout or *Pythium*; tiny waxy pale-olive aphids on roots/drainage holes; winged adults (*alates*) often mistaken for fungus gnats (`30×` loupe: two rear cornicles/tailpipes and two wing pairs; Cranshaw & Wainwright-Evans, 2020) | Warm root zones (`20–28 °C`) in soil, coco, or hydro; usually brought in with clones or infested potting media | Strict clone quarantine; yellow sticky cards at pot rim; soil predatory mites (*Stratiolaelaps scimitus*) + repeated ***Beauveria bassiana*** root drenches every `7–10 days` (chlorine-free water). Heavy outbreaks rarely clear completely mid-run — discard infested media and sanitize pots & tent thoroughly |
| **Broad mites & russet mites** (*Polyphagotarsonemus latus*, *Aculops ca…cola*) | Broad mites: glossy, twisted, stunted new growth that mimics herbicide damage or `Ca` deficiency. Russet mites: upward-curling, dull, bronzed leaves and stems spreading bottom-up. **Barely visible even at `30×`** — use a `60×–100×` loupe or USB microscope (Cranshaw et al., 2019) | Warm canopies; almost always introduced with clones | Strict clone quarantine; remove heavily infested plants. In veg: preventive/early predatory mites (e.g. *A. swirskii*, *A. andersoni*, or *N. californicus*) or wettable sulfur — **never apply sulfur in flower** and never combine with oils. Heavy infestations are often only solvable by starting over clean |
| **Whiteflies** (*Trialeurodes vaporariorum*, *Bemisia tabaci*) | Tiny white moths that flutter up when touched; sticky honeydew on leaves | Warm, still air | Yellow sticky cards at canopy height, boost airflow + *Encarsia formosa* parasitic wasps (`20–27 °C`) or *A. swirskii*; potassium soap in veg only |

### Climate Optima for Key Beneficials

Beneficials are living organisms — outside their temperature and humidity window, egg hatch and predation drop sharply (De Courcy Williams et al., 2004; van Lenteren et al., 2018):

| Beneficial | Target Pest | Temp. Optimum | RH / Moisture | Practical Note |
| --- | --- | --- | --- | --- |
| ***Phytoseiulus persimilis*** | Spider mites (all stages) | `20–27 °C` *(fails `> 30 °C`)* | `≥ 60% RH` *(ideal `65–75%`)* | Fast specialist for Veg & Stretch; eggs desiccate in dry flower (`< 55–60% RH`) |
| ***Neoseiulus californicus*** | Spider, broad & russet mites | `13–32 °C` *(ideal `20–30 °C`)* | `40–80% RH` | Far more drought- & heat-tolerant than *P. persimilis* — first choice for flowering |
| ***Amblyseius swirskii*** | Thrips (`L1`), whiteflies, broad & russet mites | `20–32 °C` *(ideal `25–28 °C`, inactive `< 18 °C`)* | `≥ 60% RH` | Warmth-loving; slow-release breeding sachets buffer local humidity in drier tents |
| ***Neoseiulus* (syn. *Amblyseius*) *cucumeris*** | Thrips (`L1`), broad mites | `20–27 °C` | `≥ 65–70% RH` | Tolerates cooler rooms than *A. swirskii*, but sensitive to dry air (`< 60% RH`) |
| ***Stratiolaelaps scimitus*** *(formerly *Hypoaspis miles*)* | Fungus gnat larvae, thrips pupae, root aphid nymphs | `15–30 °C` *(ideal `22–28 °C`)* | Consistently moist substrate | Soil predatory mite; ideal preventively in soil, Living Soil, or coco (avoid bone-dry topsoil) |
| ***Steinernema feltiae*** (`SF` nematodes) | Fungus gnat larvae, thrips pupae | `12–25 °C` root zone *(ideal `15–22 °C`)* | Moist substrate *(water film needed)* | Light/UV-sensitive (apply just before lights-off); keep media moist for several days, repeat in `7–10 days` |
| **`Bti`** (*Bacillus thuringiensis* subsp. *israelensis*) | Fungus gnat larvae (*Bradysia*) | `18–28 °C` root zone | Moist top substrate layer | Highly selective against gnat larvae; safe alongside predatory mites & nematodes, repeat in `7–10 days` |

> [!WARNING]
> **Hard Flowering Rule & Spray Safety:** **Never spray neem oil/azadirachtin, horticultural oils, wettable sulfur, potassium soap, or chemical pesticides onto formed flowers.** Residues trap permanently inside sticky resin, ruin flavor/aroma, and pose inhalation hazards when heated (sulfur also kills predatory mites). Even **during vegetative growth**, **never mix sulfur and oils (such as neem oil)** and leave at least **`3–4 weeks` (`21–30 days`)** between them to prevent severe phytotoxic leaf burn — and never spray oils or sulfur under hot LED light (`> 28 °C`); apply right before lights-off. Once flowering starts, rely strictly on **beneficial predators**, clean manual removal, and climate tuning.

## Diseases & Mold Prevention

| Pathogen | What It Looks Like | Root Cause | Action |
| --- | --- | --- | --- |
| **Powdery Mildew** (*Golovinomyces ambrosiae*, syn. *G. spadiceus*; formerly *G. cichoracearum* s. l.) | White flour-like dusty patches on leaf tops that wipe off transiently and return | Spores carried in (clones, clothing, intake air) + dense, stagnant canopy. Unlike *Botrytis*, PM needs **no free water** (liquid water can even inhibit spore germination) and spreads at moderate RH (`~20–25 °C`); wide day/night swings accelerate it (Punja et al., 2019) | Carefully remove & bag affected leaves, strengthen indirect airflow & exhaust, keep RH & dew-point spread strictly inside targets *(in veg only: optional potassium bicarbonate or wettable sulfur — never on formed flowers!)* |
| ***Botrytis cinerea* (Bud Rot)** | Gray-brown mushy decay **inside** dense colas; isolated sugar leaves turn suddenly yellow/crispy and pull out effortlessly | Dew-point condensation or `> 90% RH` microclimate inside thick buds (`RH > 55–60%` in late flower; Williamson et al., 2007; Punja et al., 2019) | Pause fans briefly, **bag and cut out affected colas generously** with `70%` isopropyl-sanitized shears (do not shake spores!; between separate plants use bleach against HLVd), lower RH to `42–48%`, inspect every dense cola daily |
| **Root & Crown Rot (*Pythium* spp. & *Fusarium* spp.)** | *Pythium* (water mold/oomycete): slimy brown foul-smelling roots, sudden daytime wilting despite wet substrate. *Fusarium* (true fungus): crown rot, brown vascular tissue inside the lower stem, sudden wilting of single branches | Warm (`> 24 °C`), oxygen-starved root zone or light-leaking hydro tank (*Pythium*; Sutton et al., 2006) or contaminated clones/media (*Fusarium*; Punja et al., 2019) | For *Pythium*: cool water/roots to `18–20 °C`, boost aeration & dryback, light-proof hydro reservoirs, inoculate with *Bacillus amyloliquefaciens*. **Vascular *Fusarium* has no cure** — discard affected plants and contaminated media cleanly |
| **Seedling Damping-Off (*Pythium* / *Fusarium*)** | Week-1 seedling stem pinches thin and brown right at soil level and collapses | Saturated, cool, stagnant starter media under a sealed humidity dome | Collapsed seedlings cannot be saved; restart in lightly moist (never soggy) sterile media at `24–25 °C` with vented dome airflow |
| **Hop Latent Viroid (HLVd, “dudding”)** | Stunted, brittle plants with smaller, airy, less resinous buds; clones root poorly and mothers decline over time — often symptomless for weeks | Spread via plant sap: contaminated tools, infected clones and mothers (Adkar-Purushothama et al., 2023) | **No cure.** Lab-test mothers (RT-PCR), discard positive plants, soak resin-clean tools for `≥ 1 min` in freshly diluted **`~0.5–1.0%` active NaOCl bleach** (e.g., `10%` of `5–8%` household bleach or `1 + 2` for European `2.5–3%` bleach — check label strength; **`70%` alcohol / isopropanol does NOT inactivate HLVd**, Adkar-Purushothama et al., 2023; Punja et al., 2025), and restart from tested stock or seed |

## Weekly Preventive IPM Routine

Ten calm minutes a week beats a month of firefighting:

1. **Quarantine every incoming clone (`10–14 days` in a separate space):** Outside cuttings are the #1 vector for mites, thrips, root aphids, and latent viroids.
2. **Filter passive intakes** with fine mesh socks and avoid stepping straight from an outdoor garden into your tent in the same clothes.
3. **Keep the tent floor spotless:** Clear fallen dead leaves and spilled soil immediately (dead plant debris feeds both *Botrytis* and fungus gnats).
4. **Run a `5–10 min` weekly loupe & sticky-card check:** Inspect leaf undersides (lower and mid canopy), main stems, topsoil, and yellow/blue monitoring cards (early-warning indicator, not a standalone cure) with a `30×` loupe — switch to `60×–100×` if new growth looks glossy/twisted or bronzed.
5. **Separate resin cleaning from viroid sanitation:** Clean resin and fungal spores off shears with `70%` isopropyl alcohol. Between separate mother plants or clones, soak resin-free blades for `1–2 min` in freshly diluted **`~0.5–1.0%` sodium hypochlorite** bleach (e.g., `10%` of `5–8%` household bleach; check label dilution for European `2.5–3%` products in [07 Training](./07-training-and-canopy.md)). Direct HLVd sap assays show fresh bleach is markedly more reliable than Virkon S (Punja et al., 2025). **Never mix bleach with acids (such as pH-Down)** — doing so releases toxic chlorine gas.

## How KrautControl Helps

- **Proactive Mold & Dew-Point Guards:** Tracks `condensation_risk` (**Condensation / mold risk**), `lung_room_mold_risk`, and strict late-flower ceilings (`≤ 52%` hard RH max, `≥ 3.5 °C` dew-point spread) continuously so *Botrytis* never gets a condensation window.
- **Interactive Dashboard Triage & Read-Only AI Grow Check:** Open **Field Guide → Diagnostics** in Home Assistant, tap your canopy zone and symptom, and get matching live tent readings, checks, and look-alike warnings. With an optional `ai_task.*` entity configured, **Check with AI** (or the **AI Check** tab / **KrautControl: AI Grow Check (Read-Only via HA AI Task)** blueprint) runs a strictly read-only review using live telemetry, run history, optional lights-on camera frames (strictly blocked at night), and up to `3` temporary close-up photos that are deleted right afterward (zero AI in the control loop).
- **Light-Leak, Sensor & Root-Zone Guards:** **Flowering dark-period light leak** (`dark_period_light_leak`) alerts immediately if a tent door opens or lamp turns on during photoperiod nights to help prevent intersex stress; **Sensor fusion degraded** (`sensor_degraded`) catches stale or disagreeing probes, and **Reservoir EC/pH/temp drift** (`reservoir_nutrient_drift`) flags warm tanks (`> 24 °C`) or pH/EC drift before *Pythium* or lockout takes hold.
- **Automated Safety Alerts & IPM Journal:** Pair the **KrautControl: Critical Safety & Outage Alerts** blueprint with mobile notifications for leaks, outages, light leaks, and mold risk, and log weekly scouting, beneficial releases, and recovery notes in **Grow journal & timeline** with the **`IPM / Health`** tag and photos.

## Scientific References

- Marschner, P. (Ed.). (2012). *Marschner's Mineral Nutrition of Higher Plants* (3rd ed.). Academic Press. *(Diagnostic localization of mobile vs. immobile element deficiency symptoms.)*
- Cockson, P., Landis, H., Smith, T., Hicks, K., & Whipker, B. E. (2019). *Characterization of Nutrient Disorders of Ca…is sativa*. Applied Sciences, 9(20), 4432. DOI: [10.3390/app9204432](https://doi.org/10.3390/app9204432). *(Experimental characterization of macro- and micronutrient deficiency symptoms in kraut.)*
- van Lenteren, J. C., Bolckmans, K., Köhl, J., Ravensberg, W. J., & Urbaneja, A. (2018). *Biological control using invertebrates and microorganisms: plenty of new opportunities*. BioControl, 63(1), 39–59. DOI: [10.1007/s10526-017-9801-4](https://doi.org/10.1007/s10526-017-9801-4). *(Evidence base for biological IPM using predatory mites, entomopathogenic nematodes, and Bti.)*
- Cranshaw, W., Schreiner, M., Britt, K., Kuhar, T. P., McPartland, J., & Grant, J. (2019). *Developing Insect Pest Management Systems for Hemp in the United States: A Work in Progress*. Journal of Integrated Pest Management, 10(1), 26. DOI: [10.1093/jipm/pmz023](https://doi.org/10.1093/jipm/pmz023). *(Biology and IPM identification of russet/broad mites, spider mites, aphids, and thrips.)*
- De Courcy Williams, M. E., Kravar-Garde, L., Fenlon, J. S., & Sunderland, K. D. (2004). *Phytoseiid mites in protected crops: the effect of humidity and food availability on egg hatch and adult life span of Iphiseius degenerans, Neoseiulus cucumeris, N. californicus and Phytoseiulus persimilis (Acari: Phytoseiidae)*. Experimental & Applied Acarology, 32(1–2), 1–13. DOI: [10.1023/B:APPA.0000018170.46836.11](https://doi.org/10.1023/B:APPA.0000018170.46836.11). *(Effect of relative humidity on egg hatch and lifespan in P. persimilis, N. californicus, and N. cucumeris.)*
- Cranshaw, W., & Wainwright-Evans, S. (2020). *Ca…is sativa as a Host of Rice Root Aphid (Hemiptera: Aphididae) in North America*. Journal of Integrated Pest Management, 11(1), 15. DOI: [10.1093/jipm/pmaa008](https://doi.org/10.1093/jipm/pmaa008). *(Biology, confusion with fungus gnats, and indoor IPM for rice root aphids.)*
- Williamson, B., Tudzynski, B., Tudzynski, P., & van Kan, J. A. L. (2007). *Botrytis cinerea: the cause of grey mould disease*. Molecular Plant Pathology, 8(5), 561–580. DOI: [10.1111/j.1364-3703.2007.00417.x](https://doi.org/10.1111/j.1364-3703.2007.00417.x). *(Microclimate humidity, free moisture condensation, and Botrytis infection dynamics.)*
- Punja, Z. K., Collyer, D., Scott, C., Lung, S., Holmes, J., & Sutton, D. (2019). *Pathogens and Molds Affecting Production and Quality of Ca…is sativa L.* Frontiers in Plant Science, 10, 1120. DOI: [10.3389/fpls.2019.01120](https://doi.org/10.3389/fpls.2019.01120). *(Epidemiology of indoor powdery mildew, Botrytis bud rot, and Pythium/Fusarium root pathogens in controlled environments.)*
- Sutton, J. C., Sopher, C. R., Owen-Going, T. N., Liu, W., Grodzinski, B., Hall, J. C., & Benchimol, R. L. (2006). *Etiology and epidemiology of Pythium root rot in hydroponic crops: current knowledge and perspectives*. Summa Phytopathologica, 32(4), 307–321. DOI: [10.1590/S0100-54052006000400001](https://doi.org/10.1590/S0100-54052006000400001). *(Root hypoxia, warm reservoir temperatures, and Pythium prevention.)*
- Adkar-Purushothama, C. R., Sano, T., & Perreault, J.-P. (2023). *Hop Latent Viroid: A Hidden Threat to the Ca…is Industry*. Viruses, 15(3), 681. DOI: [10.3390/v15030681](https://doi.org/10.3390/v15030681). *(Transmission of HLVd via tools/clones, “dudding” symptoms, and RT-PCR testing.)*
- Punja, Z. K., Scott, C., Tso, H. H., Munz, J., & Buirs, L. (2025). *Transmission, Spread, Longevity and Management of Hop Latent Viroid, a Widespread and Destructive Pathogen Affecting Ca…is (Ca…is sativa L.) Plants in North America*. Plants, 14(5), 830. DOI: [10.3390/plants14050830](https://doi.org/10.3390/plants14050830). *(Direct HLVd disinfection assays confirming freshly diluted bleach reliably degrades HLVd RNA in plant sap while alcohols fail and Virkon is ineffective in sap.)*

---

[← 07 — Training & Canopy Management](./07-training-and-canopy.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/08-diagnose-schaedlinge-und-ipm.md) · [Next: 09 — Harvest, Drying & Curing →](./09-harvest-drying-and-curing.md)
