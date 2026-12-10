# Kraut Growing Field Guide (English)

[🏠 KrautControl Home](../../../README.md) · [🌐 Deutsch](../de/README.md) · [📊 Dashboard Guide](../../DASHBOARD.md)

Welcome to the **Kraut Growing Field Guide** — a compact, science-backed handbook covering indoor **kraut** cultivation from your first growbox purchase to jarred, well-cured flowers. Each chapter takes around 5–6 minutes to read, blends practical fundamentals (tent sizing, substrate and fertilizer selection, watering habits, and calm troubleshooting) with real plant physiology, and connects directly to **KrautControl's** physics engine and Home Assistant dashboard.

> [!TIP]
> **Also available live inside Home Assistant:** Open the **Field Guide** tab in your KrautControl sidebar dashboard for an interactive leaf-symptom triage tool, PPFD/DLI & Leaf-VPD calculators, live target tables, and automatic phase-specific tips on every growbox screen.

## Quick Reading Paths

Not sure where to start? Pick the path that matches your goal right now:

- **Planning your first grow from scratch:** [00 Planning & Setup](./00-planning-and-setup-basics.md) → [01 Genetics](./01-genetics-and-botany.md) → [04 Substrates](./04-substrates-and-root-zone.md) → [05 Nutrients](./05-nutrients-ph-and-ec.md)
- **Setting up light & climate properly:** [02 Light & Photosynthesis](./02-light-and-photosynthesis.md) → [03 Climate, VPD & Airflow](./03-climate-vpd-and-airflow.md)
- **Something looks wrong with a leaf:** Jump straight to [07 Diagnostics, Pests & IPM](./07-diagnostics-pests-and-ipm.md) and [05 Nutrients, pH & EC](./05-nutrients-ph-and-ec.md)
- **Approaching harvest:** Read [08 Harvest, Drying & Curing](./08-harvest-drying-and-curing.md) and [09 Science vs. Bro-Science](./09-science-vs-bro-science.md)
- **Dialing in yield & quality:** Focus on [02 Light & DLI](./02-light-and-photosynthesis.md), [04 Crop Steering](./04-substrates-and-root-zone.md), and [06 Canopy Training](./06-training-and-canopy.md)
- **Curious about the math under the hood:** Jump straight to [10 Physics, Formulas & Control Theory](./10-physics-formulas-and-control-theory.md)

## Chapters

| # | Chapter | Reading Time | Key Topics | KrautControl Tech Doc |
| --- | --- | --- | --- | --- |
| **00** | [Planning & Setup Basics](./00-planning-and-setup-basics.md) | ~6 min | Growbox sizing, height math, Lung Room selection, LED & exhaust sizing, starter kit, safety & local laws | [Setup Guide](../../SETUP.md) |
| **01** | [Genetics & Botany](./01-genetics-and-botany.md) | ~5 min | Choosing seeds/clones, genotype vs. phenotype, photoperiod vs. autoflower, germination, stress | [Setup Guide](../../SETUP.md) |
| **02** | [Light & Photosynthesis](./02-light-and-photosynthesis.md) | ~5 min | Picking an LED, PAR spectrum, PPFD vs. DLI, hanging distance, CO₂ & saturation | [Phases & VPD](../../PHASES_AND_VPD.md) |
| **03** | [Climate, VPD & Airflow](./03-climate-vpd-and-airflow.md) | ~6 min | Temp/RH fundamentals, Leaf VPD, stomata, dew-point spikes, fan & sensor placement | [Phases & VPD](../../PHASES_AND_VPD.md) |
| **04** | [Substrates & Root Zone](./04-substrates-and-root-zone.md) | ~6 min | Choosing Soil, Living Soil, Coco or Hydro; pot sizing, watering basics, dryback & crop steering | [Irrigation](../../IRRIGATION.md) |
| **05** | [Nutrients, pH & EC](./05-nutrients-ph-and-ec.md) | ~6 min | Choosing mineral vs. organic nutrients, mixing order, mobile vs. immobile, pH/EC & lockout | [Irrigation](../../IRRIGATION.md) |
| **06** | [Training & Canopy Management](./06-training-and-canopy.md) | ~5 min | Choosing a training style, apical dominance, LST, Topping, Mainlining, SCROG, SOG, defoliation & cola support | [Controls](../../CONTROLS.md) |
| **07** | [Diagnostics, Pests & IPM](./07-diagnostics-pests-and-ipm.md) | ~6 min | Calm triage workflow, leaf decision tree, deficiencies, pests incl. broad/russet mites, mold, HLVd, weekly IPM | [Diagnostics](../../DIAGNOSTICS.md) |
| **08** | [Harvest, Drying & Curing](./08-harvest-drying-and-curing.md) | ~5 min | Harvest prep, trichome ripeness, wet vs. dry trim, `60/60` physics, water activity (`aw`), curing jars, long-term storage | [Drying & Curing](../../DRYING_AND_CURING.md) |
| **09** | [Science vs. Bro-Science](./09-science-vs-bro-science.md) | ~5 min | Critical evidence review of 48 h darkness, flushing, ice water, PK boosters, UV-B, Indica/Sativa labels & high-leverage habits | [Phases & VPD](../../PHASES_AND_VPD.md) |
| **10** | [Physics, Formulas & Control Theory](./10-physics-formulas-and-control-theory.md) | ~7 min | Exact engine equations: Magnus vapor pressure, Leaf VPD, ideal-gas `g/m³`, AKF wear, DLI/PPFD, sensor fusion & PI anti-windup | [Phases & VPD](../../PHASES_AND_VPD.md) |

## Grow Timeline at a Glance

A typical photoperiod run from seed — autoflowers compress the same steps into `~10–13` weeks without a light flip:

| When | Phase | Key Tasks | Chapters |
| --- | --- | --- | --- |
| **Before day 0** | Planning & setup | Build the tent, run it empty for `24–48 h` to test climate, check light leaks | [00](./00-planning-and-setup-basics.md) |
| **Weeks 1–2** | Germination & seedling | Gentle light (`12–18` DLI), small waterings, dome if needed | [01](./01-genetics-and-botany.md), [04](./04-substrates-and-root-zone.md) |
| **Weeks 3–6+** | Vegetative | Ramp DLI, start LST/topping, pot up, scout weekly for pests | [02](./02-light-and-photosynthesis.md), [05](./05-nutrients-ph-and-ec.md), [06](./06-training-and-canopy.md), [07](./07-diagnostics-pests-and-ipm.md) |
| **Flower weeks 1–3** | Stretch (`12/12`) | Seal light leaks, raise LED with the canopy, lollipop ~day `18–21`, add a support net | [03](./03-climate-vpd-and-airflow.md), [06](./06-training-and-canopy.md) |
| **Flower weeks 4–7** | Early / mid flower | Peak DLI, flowering VPD, no more foliar sprays, watch night RH spikes | [02](./02-light-and-photosynthesis.md), [03](./03-climate-vpd-and-airflow.md), [07](./07-diagnostics-pests-and-ipm.md) |
| **Last 2–3 weeks** | Late flower | RH `42–48%`, gentle DLI/EC taper, daily *Botrytis* and trichome checks | [05](./05-nutrients-ph-and-ec.md), [08](./08-harvest-drying-and-curing.md) |
| **Harvest + `10–14` days** | Drying | Slow `60/60` drying in full darkness | [08](./08-harvest-drying-and-curing.md) |
| **Then `2–8` weeks** | Curing | Jars at `58–62% RH`, burp as needed, then store long-term | [08](./08-harvest-drying-and-curing.md) |

## Glossary

- **AKF (activated carbon filter):** Odor filter on the exhaust; loses efficiency above `~68% RH`.
- **`aw` (water activity):** Free water available to microbes in dried flowers; `aw ≈ jar RH / 100`.
- **Bracts:** The small leaf-like structures around each flower (often called "calyxes"); main site of resin trichomes.
- **Burping:** Briefly opening curing jars to release moisture.
- **Chemotype:** A plant's measurable profile of resin compounds and terpenes.
- **Crop steering:** Using irrigation timing and dryback to push growth vegetative or generative.
- **DLI (Daily Light Integral):** Total photons per day in `mol/m²/d`.
- **Dryback:** Drop in substrate moisture (`VWC`) between irrigations.
- **EC (electrical conductivity):** Measure of dissolved nutrient salts in `mS/cm`.
- **Leaf VPD:** Vapor pressure deficit between the leaf interior and the surrounding air, in `kPa`.
- **Lollipopping:** Removing weak, shaded lower growth to focus energy and airflow on the top.
- **Lung Room:** The room surrounding the tent that supplies its intake air.
- **Node:** The point on a stem where leaves and side shoots emerge.
- **PPFD:** Instantaneous photosynthetic photon flux at the canopy in `µmol/m²/s`.
- **Runoff / drain:** Water that drains out of the pot after irrigation.
- **SCROG / SOG:** Screen of Green (training under a net) / Sea of Green (many small plants flipped early).
- **Stretch:** Rapid vertical growth during the first `2–3` weeks of flowering.
- **Trichomes:** Tiny resin glands on flowers and sugar leaves.
- **VWC:** Volumetric water content of the substrate in `%`.

## Quick Reference — Core KrautControl Targets

All numbers in this handbook match KrautControl's built-in horticultural presets:

| Phase | Photoperiod (Photo / Auto) | Day Temp | Night Temp | Target RH | Leaf VPD | Target DLI (`mol/m²/d`) |
| --- | --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `18/6` / `18–20h` | `24.0–25.0 °C` | `21.5–22.5 °C` | `65–68%`* | `0.40–0.80 kPa` | `12–18` |
| **Early Veg** | `18/6` / `18–20h` | `24.5–25.5 °C` | `21.0–22.0 °C` | `60–65%` | `0.80–1.00 kPa` | `20–30` |
| **Late Veg** | `18/6` / `18–20h` | `24.5–25.5 °C` | `20.5–21.5 °C` | `55–60%` | `0.90–1.20 kPa` | `30–40` |
| **Stretch** | `12/12` / unchanged | `24.0–25.0 °C` | `22.0–23.0 °C` | `52–58%` | `1.00–1.30 kPa` | `35–45` |
| **Early / Mid Flower** | `12/12` / unchanged | `24.0–25.0 °C` | `20.0–21.0 °C` | `48–52%` | `1.20–1.40 kPa` | `40–50` |
| **Late Flower** | `12/12` / unchanged | `22.0–24.0 °C` | `18.0–20.0 °C` | `42–48%` | `1.30–1.60 kPa` | `35–45` |
| **Drying (`60/60`)** | `0/24` (locked off) | `18.0–20.0 °C` | `18.0–20.0 °C` | `55–60%` | `0.75–1.05 kPa` | — |
| **Curing / Standby** | `0/24` (off) | `17.0–21.0 °C` | `17.0–21.0 °C` | `58–62%` | — | — |

*\*Up to `65–72%` (`75%` max) with a propagation dome or without an activated carbon filter. Leaf VPD bands apply to the active lights-on transpiration period; at night stomata close, so dew-point spread and RH ceilings take priority (during `60/60` Drying, `0.75–1.05 kPa` represents air/surface VPD).*

---

[Start Reading: Chapter 00 — Planning & Setup Basics →](./00-planning-and-setup-basics.md)
