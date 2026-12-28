# Kraut Growing Field Guide (English)

[🏠 KrautControl Home](../../../README.md) · [🌐 Deutsch](../de/README.md) · [📖 Glossary](./glossary.md) · [📊 Dashboard Guide](../../DASHBOARD.md)

Welcome to the **Kraut Growing Field Guide** — a compact, science-backed handbook covering indoor **kraut** cultivation from your first growbox purchase to jarred, well-cured flowers. Each chapter takes around `6–8 min` to read, blends practical fundamentals (tent sizing, substrate and fertilizer selection, watering habits, and calm troubleshooting) with peer-reviewed plant physiology, and connects directly to **KrautControl's** physics engine and Home Assistant dashboard.

> [!TIP]
> **Also available live inside Home Assistant:** Open the **Field Guide** tab in your KrautControl sidebar dashboard for an interactive leaf-symptom triage tool, the optional read-only **AI Check**, PPFD/DLI, Leaf-VPD, Night, and EC/RO-mix calculators, live target tables, and automatic phase-specific tips in every growbox's Run & Journal view.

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
| **00** | [Planning & Setup Basics](./00-planning-and-setup-basics.md) | ~6 min | Growbox sizing, height math, Lung Room selection, LED & exhaust sizing, negative pressure, carbon-filter RH, starter kit, safety & light-tightness | [Setup Guide](../../SETUP.md) |
| **01** | [Genetics & Botany](./01-genetics-and-botany.md) | ~6 min | Choosing seeds/clones, genotype/chemotype, photoperiod vs. autoflower, germination, cloning, light leaks incl. `850 nm` NIR | [Setup Guide](../../SETUP.md) |
| **02** | [Light & Photosynthesis](./02-light-and-photosynthesis.md) | ~6 min | Picking an LED, PAR/ePAR spectrum, PPFD vs. DLI, lux conversion, hanging distance, CO₂ & saturation | [Phases & VPD](../../PHASES_AND_VPD.md) |
| **03** | [Climate, VPD & Airflow](./03-climate-vpd-and-airflow.md) | ~7 min | Temperature/RH fundamentals, Leaf VPD, boundary layer, DIF, night spikes, HRV/ERV, fan & sensor placement | [Phases & VPD](../../PHASES_AND_VPD.md) |
| **04** | [Substrates & Root Zone](./04-substrates-and-root-zone.md) | ~7 min | Choosing Soil, Living Soil, Coco or Hydro; pot sizing, watering basics, moderate dryback & crop steering | [Irrigation](../../IRRIGATION.md) |
| **05** | [Nutrients, pH & EC](./05-nutrients-ph-and-ec.md) | ~7 min | Mineral vs. organic nutrients, mixing order, alkalinity/KH, `NO₃⁻`/`NH₄⁺` pH drift, mobile vs. immobile, EC/PPM & tapering | [Irrigation](../../IRRIGATION.md) |
| **06** | [Training & Canopy Management](./06-training-and-canopy.md) | ~6 min | Choosing a training style, apical dominance, LST, Topping, Mainlining, SCROG, SOG, lollipopping, defoliation, stretch, thigmomorphogenesis & HLVd sanitation | [Controls](../../CONTROLS.md) |
| **07** | [Diagnostics, Pests & IPM](./07-diagnostics-pests-and-ipm.md) | ~7 min | Calm 4-step triage, leaf decision tree, deficiencies, pests incl. broad/russet mites & root aphids, beneficial optima, mold, HLVd & IPM | [Diagnostics](../../DIAGNOSTICS.md) |
| **08** | [Harvest, Drying & Curing](./08-harvest-drying-and-curing.md) | ~7 min | Harvest prep, trichome ripeness, wet vs. dry trim, `60/60` physics, water activity (`aw`/ASTM), curing jars & long-term storage | [Drying & Curing](../../DRYING_AND_CURING.md) |
| **09** | [Science vs. Bro-Science](./09-science-vs-bro-science.md) | ~6 min | Evidence review of `48–72 h` darkness, flushing, white ash, ice water, molasses, PK boosters, UV-A/B, Indica/Sativa labels & high-leverage habits | [Phases & VPD](../../PHASES_AND_VPD.md) |
| **10** | [Physics, Formulas & Control Theory](./10-physics-formulas-and-control-theory.md) | ~8 min | Exact engine equations: Magnus vapor pressure, Leaf VPD, ideal-gas `g/m³`, HRV/ERV balance, carbon-filter wear, median fusion, PI anti-windup & `P0`–`P4` | [Phases & VPD](../../PHASES_AND_VPD.md) |

## Grow Timeline at a Glance

A typical photoperiod run from seed — autoflowers compress the same steps into `~10–13 weeks` without a light flip:

| When | Phase | Key Tasks | Chapters |
| --- | --- | --- | --- |
| **Before day 0** | Planning & setup | Build the tent, run it empty for `24–48 h` to test climate, check light leaks | [00](./00-planning-and-setup-basics.md) |
| **Weeks 1–2** | Germination & seedling | Gentle light (`12–18` DLI), small waterings, dome if needed | [01](./01-genetics-and-botany.md), [04](./04-substrates-and-root-zone.md) |
| **Weeks 3–6+** | Vegetative | Ramp DLI, start LST/topping, pot up, scout weekly for pests | [02](./02-light-and-photosynthesis.md), [05](./05-nutrients-ph-and-ec.md), [06](./06-training-and-canopy.md), [07](./07-diagnostics-pests-and-ipm.md) |
| **Flower weeks 1–3** | Stretch (`12/12`) | Seal light leaks (incl. camera NIR), raise LED with the canopy, lollipop `~day 18–21`, add a support net | [03](./03-climate-vpd-and-airflow.md), [06](./06-training-and-canopy.md) |
| **Flower weeks 4–7** | Early / mid flower | Peak DLI, flowering VPD, no more foliar sprays, watch night RH spikes | [02](./02-light-and-photosynthesis.md), [03](./03-climate-vpd-and-airflow.md), [07](./07-diagnostics-pests-and-ipm.md) |
| **Last 2–3 weeks** | Late flower | RH `42–48%`, gentle DLI/EC taper, daily *Botrytis* and trichome checks | [05](./05-nutrients-ph-and-ec.md), [08](./08-harvest-drying-and-curing.md) |
| **Harvest + `10–14 days`** | Drying | Slow `60/60` drying in full darkness | [08](./08-harvest-drying-and-curing.md) |
| **Then `2–8 weeks`** | Curing | Jars at `58–62% RH` (`12–24 h` equilibration), burp as needed, then store long-term | [08](./08-harvest-drying-and-curing.md) |

## Glossary

Looking up a horticulture, psychrometrics, or KrautControl term? Browse the dedicated **[📖 Kraut Growing Glossary (`80` terms with chapter links)](./glossary.md)** — also searchable directly inside Home Assistant under **Field Guide → Handbook → Glossary**.

## Quick Reference — Core KrautControl Targets

All numbers in this handbook match KrautControl's built-in horticultural presets:

| Phase | Photoperiod (Photo / Auto) | Day Temp | Night Temp | Target RH | Leaf VPD | Target DLI (`mol/m²/d`) |
| --- | --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `18/6` / `18–20 h` | `24.0–25.0 °C` | `21.5–22.5 °C` | `65–68%`* | `0.40–0.80 kPa` | `12–18` |
| **Early Veg** | `18/6` / `18–20 h` | `24.5–25.5 °C` | `21.0–22.0 °C` | `60–65%` | `0.80–1.00 kPa` | `20–30` |
| **Late Veg** | `18/6` / `18–20 h` | `24.5–25.5 °C` | `20.5–21.5 °C` | `55–60%` | `0.90–1.20 kPa` | `30–40` |
| **Stretch** | `12/12` / unchanged | `24.0–25.0 °C` | `22.0–23.0 °C` | `52–58%` | `1.00–1.30 kPa` | `35–45` |
| **Early / Mid Flower** | `12/12` / unchanged | `24.0–25.0 °C` | `20.0–21.0 °C` | `48–52%` | `1.20–1.40 kPa` | `40–50` |
| **Late Flower** | `12/12` / unchanged | `22.0–24.0 °C` | `18.0–20.0 °C` | `42–48%` | `1.30–1.60 kPa` | `35–45` |
| **Drying (`60/60`)** | `0/24` (locked off) | `18.0–20.0 °C` | `18.0–20.0 °C` | `55–60%` | `0.75–1.05 kPa` | — |
| **Curing / Standby** | `0/24` (off) | `17.0–21.0 °C` | `17.0–21.0 °C` | `58–62%` (`64%` max) | — | — |

*\*Up to `65–72%` (`75%` max) with a propagation dome or without an activated carbon filter. Leaf VPD bands apply to the active lights-on transpiration period; at night stomata close, so dew-point spread and RH ceilings take priority (during `60/60` Drying, `0.75–1.05 kPa` represents air/surface VPD).*

---

[Start Reading: Chapter 00 — Planning & Setup Basics →](./00-planning-and-setup-basics.md)
