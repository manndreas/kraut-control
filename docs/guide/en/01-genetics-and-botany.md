# 01 — Genetics & Botany

[🏠 Guide Home](./README.md) · [📖 Glossary](./glossary.md) · [🌐 Deutsch](../de/01-genetik-und-botanik.md) · [← 00 Planning & Setup](./00-planning-and-setup-basics.md) · [02 Light & Photosynthesis →](./02-light-and-photosynthesis.md)

**Reading time:** ~6 min · **Related tech doc:** [Setup Guide](../../SETUP.md)

No climate controller, LED fixture, or nutrient line can unlock traits that are not already encoded in your plant's DNA. Genetics set your cultivar's natural ceiling for vigor, flower structure, mold resistance, flowering time, and aromatic complexity — while your indoor environment determines how much of that potential actually shows up at harvest. This chapter explains how kraut biology works from seed selection and germination through lifecycle stages, cloning, and stress prevention so you can pick cultivars that genuinely fit your tent.

> [!TIP]
> **At a Glance (TL;DR)**
>
> - **Genotype** is the genetic blueprint; **Phenotype** is the living result — `Phenotype = Genetics + Environment + G × E` (Falconer & Mackay, 1996).
> - **Photoperiod feminized seeds** are usually the most forgiving starting point for beginners because you control when flowering starts and can recover from early veg mistakes.
> - **Unpollinated female flowers** produce the resin- and terpene-rich glandular trichomes you are growing for — eliminate dark-period light leaks (including `850 nm` camera night-vision LEDs) and chronic stress to prevent pollen sacs or anthers (intersex / hermaphroditism).

## On This Page

- [Choosing Seeds, Clones & Cultivar Traits](#choosing-seeds-clones--cultivar-traits)
- [Genotype, Phenotype & Chemotype](#genotype-phenotype--chemotype)
- [Photoperiod vs. Autoflower](#photoperiod-vs-autoflower)
- [Germination & Early Seedling Basics](#germination--early-seedling-basics)
- [Plant Anatomy, Lifecycle & Sexual Expression](#plant-anatomy-lifecycle--sexual-expression)
- [Mother Plants & Cloning](#mother-plants--cloning)
- [Stress & Hermaphroditism Prevention](#stress--hermaphroditism-prevention)
- [How KrautControl Helps](#how-krautcontrol-helps)
- [Scientific References](#scientific-references)

## Choosing Seeds, Clones & Cultivar Traits

When browsing cultivars, ignore marketing superlatives and look at practical agronomic traits that match your growbox:

- **Feminized vs. Regular seeds:** **Feminized seeds** produce female plants `~99%` of the time, saving space and time in small home tents. **Regular seeds** produce roughly `50%` males and `50%` females — useful for breeding or hunting resilient mother plants, but requiring timely sexing and culling of males.
- **Seeds vs. Clones:** Seeds start pest-free and develop a strong central taproot, though every seed is a unique individual. **Clones** from a trusted source skip germination and guarantee uniform height and harvest timing — *always* quarantine outside clones for `10–14 days` to catch pests (note that latent viroids such as HLVd often remain asymptomatic in veg and can only be ruled out reliably via tested clean mother stock and sterile tools).
- **Match traits to your tent:** In shorter tents (`160–180 cm`), favor **compact, moderate-stretch cultivars (`8–9 week` flowering window)** over lanky `11–13 week` lines. In damper basements, prioritize cultivars bred for **open flower structure and *Botrytis* resistance**.
- **Keep mixed-strain tents simple:** Growing four wildly different cultivars under one light often means one tall plant touches the LED while a short neighbor starves in shade. On early runs, growing one or two cultivars with similar height and flowering duration makes canopy and nutrient management far smoother.

## Genotype, Phenotype & Chemotype

Every seed carries a unique **genotype** (its DNA code), even when two seeds come from the same pack — much like human siblings. What you actually see, smell, and harvest in your tent is the **phenotype**:

```text
Phenotype = Genotype (G) + Environment (E) + Interaction (G × E)
```

Two identical cuttings share the exact same genotype, yet one grown at `25 °C` and `45 mol/m²/d` DLI will look, stack, and smell noticeably different from a clone grown at `19 °C` under weak light. Noticeably cooler late-flower nights, for instance, can reveal purple anthocyanin pigments — but only in genetically predisposed lines; cold intensifies the color, it does not create it.

Modern plant science classifies kraut primarily by **chemotype** — its inherited **cannabinoid** ratio (chemotypes I–V: `THCA`-dominant type I, balanced `THCA`/`CBDA` type II, `CBDA`-dominant type III, `CBGA`-dominant type IV, and cannabinoid-free type V; de Meijer et al., 2003, 2009) paired with its aromatic **terpenes** (such as myrcene, limonene, pinene, β-caryophyllene, terpinolene, and linalool) — rather than leaf width or broad “Indica/Sativa” labels (Watts et al., 2021). Broad vs. narrow leaf morphology correlates with plant stature and stretch, not reliably with cannabinoid or aromatic profile.

## Photoperiod vs. Autoflower

![Lifecycle phases and Photoperiod vs. Autoflower light schedules](../../images/guide/ch01-lifecycle-photoperiod.svg)

In short-day plants, even weak red or white night-interruption light — and even `850 nm` near-infrared (NIR) LEDs from night-vision cameras — breaks phytochrome night-length measurement (Meng & Runkle, 2015; Kusuma et al., 2021), whereas autoflowers flower independently of photoperiod via recessive `Autoflower1` genetics (Toth et al., 2022).

Biologically, **photoperiod** kraut is a **short-day plant**: its leaves measure uninterrupted darkness via the light-sensitive **phytochrome (`Pr/Pfr`)** pigment system (Thomas & Vince-Prue, 1997; Zhang et al., 2021) and initiate flowering once day length drops below a cultivar-specific critical threshold. In controlled trials, those thresholds ranged from roughly `13¾` to `15½ h` of light depending on cultivar; `12/12` is the practical standard because it triggers flowering reliably and quickly across virtually all photoperiod genetics (Zhang et al., 2021). **Autoflower** kraut carries recessive **day-neutral** flowering genetics derived from northern short-summer lines, triggering bloom automatically by biological age (`~3–5 weeks` from sprout) regardless of day length.

| Trait | Photoperiod Kraut | Autoflower Kraut |
| --- | --- | --- |
| **Flowering trigger** | Uninterrupted dark period (`12/12` cycle via phytochrome) | Biological age (`~3–5 weeks` from sprout; day-neutral `Autoflower1` locus — Toth et al., 2022) |
| **Total seed-to-harvest** | Flexible: typically `12–16 weeks` (`4–6 wks` veg + `8–10 wks` flower) | Fixed: typically `10–13 weeks` (`75–95 days` from sprout) |
| **Veg duration** | Fully controlled by you (weeks to months) | Fixed by genetics — early setbacks shrink final yield permanently |
| **Light schedule in flower** | `12 h` on / `12 h` off | Typically `18/6` or `20/4` for entire life |
| **Dark-period light leaks** | **Critical risk** — stalls bloom or triggers pollen sacs | Tolerant (does not rely on phytochrome night length) |
| **Cloning / mothering** | Ideal — cuttings stay vegetative under `18/6` | Not practical — cuttings inherit the mother's biological age |
| **Beginner friendliness** | **Very high** — mistakes can be fixed before flipping `12/12` | Moderate — fast and light-leak forgiving, but zero margin for early stunting |

## Germination & Early Seedling Basics

Successful germination needs only **moisture, warmth (`22–25 °C`), oxygen, and darkness** — never soggy standing water (if pre-soaking seeds in water, do not exceed `12–18 h` or the embryo can suffocate from oxygen deprivation):

1. **Direct into lightly moistened medium (lowest root-damage risk):** Plant the seed `0.5–1.0 cm` deep in a small starter plug or light, low-nutrient seed-starting mix, cover gently, and moisten with plain water (no full-strength fertilizer — the seed carries its own nutrient reserves for the first days).
2. **Damp paper towel method:** Fold seeds between moist (not dripping) paper towels inside a vented container at `23–25 °C`. As soon as a `0.5–1.5 cm` white taproot emerges (`24–72 h`), transfer gently taproot-down without touching the fragile root hairs.
3. **Avoid “damping-off”:** The #1 seedling killer is cold, waterlogged soil that lets *Pythium* — a fungus-like water mold (oomycete) — rot the stem at the soil line. Keep media airy, mildly warm, and remove any propagation dome as soon as the first true serrated leaves open well.

## Plant Anatomy, Lifecycle & Sexual Expression

Kraut is naturally **dioecious** — male and female reproductive structures normally grow on separate plants — and progresses through five distinct stages:

1. **Seedling / Clone (`1–2 weeks`):** Builds root mass and initial true leaves under gentle light (`12–18 mol/m²/d`).
2. **Vegetative (`3–6+ weeks`):** Rapid stem, root, and leaf expansion; ideal window for training and canopy shaping.
3. **Stretch / Transition (`2–3 weeks`):** Hormonal shifts (gibberellins & auxins; Taiz et al., 2015) drive **`1.5×–2.5×`** vertical elongation while pre-flowers reveal sex at stem nodes.
4. **Flower / Ripening (`6–8+ weeks`):** Female inflorescences form paired white, later orange-brown stigmas (“pistils”) emerging from swollen **bracts** (often loosely called “calyxes”) densely coated in **glandular trichomes** — microscopic resin glands synthesizing cannabinoid acids and aromatic terpenes (Livingston et al., 2020). Male plants form smooth grape-like pollen sacs; pollination diverts energy from resin into seeds.
5. **Senescence & Harvest:** Plant growth slows as trichomes mature and older fan leaves fade naturally.

## Mother Plants & Cloning

Taking cuttings from a standout female mother locks in an exact **genotype** for uniform canopy height, identical flowering time, and repeatable aroma across perpetual runs:

- Keep mother plants under `18/6` light at moderate DLI (`20–30 mol/m²/d`) and steady vegetative nutrition.
- Fresh cuttings lack roots and cannot yet replace fast transpiration. An auxin rooting gel (e.g. `0.2%` indole-3-butyric acid, `IBA`) more than doubles rooting success (`2.1×`) compared with organic willow extract, whereas routinely clipping healthy leaf tips actually lowers rooting rates (`71%` → `53%`) and creates extra wound sites (Caplan et al., 2018). Provide gentle light (`~10–16 mol/m²/d`, `~150–250 µmol/m²/s` at `18 h`) and high local humidity (`65–72% RH` under a dome, `75%` max, Leaf VPD `0.4–0.8 kPa`) for `7–10 days`, gradually venting the dome as roots appear.

## Stress & Hermaphroditism Prevention

Under severe stress, genetically female kraut can develop **hermaphroditic** pollen sacs at stem nodes or exposed yellow banana-like anthers (“nanners”) directly inside female flowers (Punja & Holmes, 2020). Exposed “nanners” are especially tricky because they lack enclosing sepals and can shed viable pollen onto neighboring flowers immediately. The single biggest factor remains **genetic predisposition**: some lines are far more prone than others, and a few isolated nanners in overripe late flower are normal for certain cultivars. Accidental self-pollinated seeds from stressed hermaphrodites produce nearly all-female offspring (Punja & Holmes, 2020) but frequently inherit that elevated intersex tendency — unlike purposefully bred feminized seeds, where breeders temporarily block ethylene signaling (e.g. with silver thiosulfate, `STS`) on stress-tested, genetically stable `XX` females to produce clean `XX` pollen (Lubell & Brand, 2018). Stable genetics from a reputable source is therefore the best prevention. The main preventable triggers are:

1. **Dark-period light leaks** during photoperiod flowering — even brief room light, glowing device LEDs, or **`850 nm` night-vision IR LEDs on security cameras** shift the `Pr/Pfr` phytochrome ratio and can delay bloom significantly or trigger intersex pollen sacs (Meng & Runkle, 2015; Kusuma et al., 2021).
2. **Sustained heat stress** (`> 31 °C`) or extreme `> 12 °C` day/night swings.
3. **Chronic root trauma** (severe wilting, root rot, or heavy structural pruning deep into flower).

> [!WARNING]
> Before flipping photoperiod kraut to `12/12`, step inside the zipped tent (or check with lights off and room lights on) to seal zipper pinholes and intake reflections — and strictly disable or tape over both glowing device LEDs and **camera IR night-vision LEDs**.

## How KrautControl Helps

- **Photoperiod / Autoflower Decoupling:** Selecting **Autoflower** keeps your `18/6` or `20/4` light schedule automatically across flowering phases while applying flowering VPD, mold guards, and DLI-scaled PPFD targets.
- **Dark-Period Light-Leak & Camera Guard:** Link a **Tent door / zipper contact sensor** under **Auxiliary sensors, power monitoring & AI check** to trigger immediate **Flowering dark-period light leak** (`dark_period_light_leak`) alerts if a photoperiod flowering tent opens (or a grow light stays on) during lights-off; KrautControl's dark-period guard also blocks grow lights, inspection lights, and camera snapshots automatically during photoperiod flowering nights.
- **Propagation Dome Option:** Enabling **Propagation dome used for seedlings/clones** under **Control, quiet hours, expert offsets & dashboard** lifts the `68%` carbon-filter RH cap during **Seedling / clone** so the profile can target the full `65–72% RH` band (`75%` max).

## Scientific References

- Falconer, D. S., & Mackay, T. F. C. (1996). *Introduction to Quantitative Genetics* (4th ed.). Longman. *(Quantitative basis of `Phenotype = G + E + G × E` and environmental expression across identical genotypes.)*
- de Meijer, E. P. M., Bagatta, M., Carboni, A., Crucitti, P., Moliterni, V. M. C., Ranalli, P., & Mandolino, G. (2003). *The inheritance of chemical phenotype in Ca…is sativa L.* Genetics, 163(1), 335–346. DOI: [10.1093/genetics/163.1.335](https://doi.org/10.1093/genetics/163.1.335). *(Mendelian inheritance of cannabinoid chemotypes I–III via co-dominant alleles at the B locus.)*
- de Meijer, E. P. M., Hammond, K. M., & Sutton, A. (2009). *The inheritance of chemical phenotype in Ca…is sativa L. (IV): Cannabinoid-free plants*. Euphytica, 168(1), 95–112. DOI: [10.1007/s10681-009-9894-7](https://doi.org/10.1007/s10681-009-9894-7). *(Genetic basis of upstream cannabinoid knockout chemotype V alongside CBGA-dominant chemotype IV, independent of terpenoid synthesis.)*
- Watts, S., McElroy, M., Migicovsky, Z., Maassen, H., van Velzen, R., & Myles, S. (2021). *Ca…is labelling is associated with genetic variation in terpene synthase genes*. Nature Plants, 7(10), 1330–1334. DOI: [10.1038/s41477-021-01003-y](https://doi.org/10.1038/s41477-021-01003-y). *(Why commercial “Indica/Sativa” labels poorly reflect genetic ancestry and why chemotype/terpene profiles are far more informative.)*
- Zhang, M., Anderson, S. L., Brym, Z. T., & Pearson, B. J. (2021). *Photoperiodic Flowering Response of Essential Oil, Grain, and Fiber Hemp (Ca…is sativa L.) Cultivars*. Frontiers in Plant Science, 12, 694153. DOI: [10.3389/fpls.2021.694153](https://doi.org/10.3389/fpls.2021.694153). *(Cultivar-specific critical day lengths ranging from `13¾` to `15½ h`; `12/12` triggers fastest across all tested cultivars.)*
- Thomas, B., & Vince-Prue, D. (1997). *Photoperiodism in Plants* (2nd ed.). Academic Press. *(Phytochrome `Pr/Pfr` night-length measurement in short-day plants vs. day-neutral flowering physiology.)*
- Taiz, L., Zeiger, E., Møller, I. M., & Murphy, A. (2015). *Plant Physiology and Development* (6th ed.). Sinauer Associates. *(Hormonal control of floral transition, gibberellin-mediated stem elongation, and abiotic stress responses.)*
- Toth, J. A., Stack, G. M., Carlson, C. H., & Smart, L. B. (2022). *Identification and mapping of major-effect flowering time loci Autoflower1 and Early1 in Ca…is sativa L.* Frontiers in Plant Science, 13, 991680. DOI: [10.3389/fpls.2022.991680](https://doi.org/10.3389/fpls.2022.991680). *(Genetic basis of recessive `Autoflower1` day-neutral flowering independent of photoperiod.)*
- Livingston, S. J., Quilichini, T. D., Booth, J. K., Wong, D. C. J., Rensing, K. H., Laflamme-Yonkman, J., Castellarin, S. D., Bohlmann, J., Page, J. E., & Samuels, A. L. (2020). *Ca…is glandular trichomes alter morphology and metabolite content during flower maturation*. The Plant Journal, 101(1), 37–56. DOI: [10.1111/tpj.14516](https://doi.org/10.1111/tpj.14516). *(Biosynthesis and accumulation of cannabinoid acids and terpenes in stalked glandular trichomes across flower maturation.)*
- Caplan, D., Stemeroff, J., Dixon, M., & Zheng, Y. (2018). *Vegetative propagation of ca…is by stem cuttings: effects of leaf number, cutting position, rooting hormone, and leaf tip removal*. Canadian Journal of Plant Science, 98(5), 1126–1132. DOI: [10.1139/cjps-2018-0038](https://doi.org/10.1139/cjps-2018-0038). *(`0.2%` IBA gel increased rooting success `2.1×` over willow extract, whereas clipping leaf tips reduced rooting success from `71%` to `53%`.)*
- Meng, Q., & Runkle, E. S. (2015). *Low-intensity blue light in night-interruption lighting does not influence flowering of herbaceous ornamentals*. Scientia Horticulturae, 186, 230–238. DOI: [10.1016/j.scienta.2015.01.038](https://doi.org/10.1016/j.scienta.2015.01.038). *(Why even low-intensity red/white light leaks during the dark period disrupt phytochrome night-length measurement in short-day crops.)*
- Kusuma, P., Westmoreland, F. M., Zhen, S., & Bugbee, B. (2021). *Photons from NIR LEDs can delay flowering in short-day soybean and Ca…is: Implications for phytochrome activity*. PLOS ONE, 16(7), e0255232. DOI: [10.1371/journal.pone.0255232](https://doi.org/10.1371/journal.pone.0255232). *(Direct evidence in kraut that `850 nm` night-vision camera NIR LEDs activate phytochrome and can delay flowering by up to `12 days`.)*
- Punja, Z. K., & Holmes, J. E. (2020). *Hermaphroditism in Marijuana (Ca…is sativa L.) Inflorescences – Impact on Floral Morphology, Seed Formation, Progeny Sex Ratios, and Genetic Variation*. Frontiers in Plant Science, 11, 718. DOI: [10.3389/fpls.2020.00718](https://doi.org/10.3389/fpls.2020.00718). *(Morphology of hermaphroditic anthers in female inflorescences, self-pollination, and all-female progeny from hermaphroditic seed.)*
- Lubell, J. D., & Brand, M. H. (2018). *Foliar Sprays of Silver Thiosulfate Produce Male Flowers on Female Hemp Plants*. HortTechnology, 28(6), 743–747. DOI: [10.21273/HORTTECH04188-18](https://doi.org/10.21273/HORTTECH04188-18). *(Ethylene-action inhibition via `3 mM` silver thiosulfate on genetically female plants to induce male flowers for stable feminized seed breeding.)*

---

[← 00 — Planning & Setup Basics](./00-planning-and-setup-basics.md) · [🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/01-genetik-und-botanik.md) · [Next: 02 — Light & Photosynthesis →](./02-light-and-photosynthesis.md)
