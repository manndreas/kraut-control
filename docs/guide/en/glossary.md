# Kraut Growing Glossary (English)

[🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/glossar.md) · [🏠 KrautControl Home](../../../README.md)

Quick alphabetical-by-topic reference for the horticulture, physics, and **KrautControl** terms used across the dashboard and handbook.

**Jump to:** [Climate & Airflow](#climate-psychrometrics--airflow) · [Light & Photoperiod](#light--photoperiod) · [Botany & Training](#botany--canopy-training) · [Substrates & Nutrients](#substrates-irrigation--nutrients) · [Diagnostics & Harvest](#diagnostics-pests--harvest) · [KrautControl Terms](#krautcontrol-concepts)

---

## Climate, Psychrometrics & Airflow

- **Absolute Humidity (`g/m³`):** Actual mass of water vapor per cubic meter of air, independent of temperature. Determines whether intake air can physically dry a warmer tent ([Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Activated Carbon Filter:** Exhaust odor filter packed with microporous carbon. Above `60% RH`, water vapor competes for micropores and accelerates wear sharply (modeled quadratically in KrautControl) — KrautControl caps filter-equipped tents at `68% RH` ([Ch. 00](./00-planning-and-setup-basics.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Boundary Layer:** Thin cushion of humid, `CO₂`-depleted stagnant air clinging to leaf surfaces; gentle oscillating airflow (`~0.3–0.5 m/s`) disrupts it so stomata can transpire and absorb `CO₂` efficiently ([Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Dew Point & Dew-Point Spread (`°C`):** The temperature at which air reaches `100% RH` and water vapor condenses into liquid water. Keeping `T_leaf − T_dew_point` above `2.5–3.5 °C` prevents condensation and *Botrytis* on buds ([Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **DIF (`T_day − T_night`):** Difference between daytime and nighttime canopy temperatures. A smaller DIF (`~2 °C`) during Stretch curbs internode elongation in many ornamentals (in kraut, zero to moderate positive DIF favors flower yield while strongly negative DIF fails to shorten stems) and prevents severe night RH spikes ([Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 06](./06-training-and-canopy.md)).
- **Enthalpy Heat Exchanger (ERV):** Ventilation core that recovers both heat (`~80–85%`) and a large share of moisture (`~50–65%`), keeping winter air less dry but reducing summer dehumidification power ([Ch. 00](./00-planning-and-setup-basics.md), [Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Heat Recovery Exchanger (HRV):** Cross-counterflow heat exchanger recovering `~85–90%` of indoor warmth while exchanging nearly `100%` of water vapor — ideal for drying a humid room in winter without chilling it ([Ch. 00](./00-planning-and-setup-basics.md), [Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **HRV / ERV (Room Ventilation):** Mechanical whole-room heat-recovery ventilation that exchanges indoor air with outdoor air, coordinated by KrautControl's Lung-Room controller ([Ch. 00](./00-planning-and-setup-basics.md), [Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Leaf VPD (`kPa`):** Vapor pressure deficit between the saturated leaf interior (at leaf temperature, typically `~1.5 °C` cooler than air under LEDs) and surrounding tent air — the primary driver of transpiration ([Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Lung Room:** The room surrounding your tent that supplies intake air and receives tent exhaust; conditioning the Lung Room stabilizes one or multiple tents smoothly ([Ch. 00](./00-planning-and-setup-basics.md), [Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Magnus Equation:** Psychrometric formula (Alduchov-Eskridge constants) used by KrautControl to compute saturation vapor pressure, Leaf VPD, and dew point offline ([Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Negative Pressure:** Slight vacuum inside the tent (walls pull gently inward) maintained by continuous minimum exhaust so all odor exits through the carbon filter ([Ch. 00](./00-planning-and-setup-basics.md), [Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Night RH Spike:** Rapid jump in relative humidity after lights-off as cooling air holds less moisture at constant absolute humidity (`g/m³`); mitigated by Pre-Dark Purge ([Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Relative Humidity (`RH, %`):** Ratio of current water vapor to the maximum air can hold at that exact temperature — always rises when air cools, even without adding moisture ([Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Saturation Vapor Pressure (SVP):** Maximum partial pressure of water vapor in saturated air at a given temperature (`kPa`); rises exponentially with temperature and forms the basis of Leaf VPD ([Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Stomata:** Microscopic pores on the underside of leaves that regulate `CO₂` uptake and water transpiration; they open under light and close in darkness or extreme VPD ([Ch. 02](./02-light-and-photosynthesis.md), [Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Transpiration:** Evaporation of water through leaf stomata, pulling water and immobile nutrients like calcium upward through the xylem while cooling the leaf ([Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 05](./05-nutrients-ph-and-ec.md)).

## Light & Photoperiod

- **Autoflower:** Day-neutral genetics that flower automatically by age (`~3–5 weeks`) rather than night length, keeping an `18/6` or `20/4` light schedule across bloom ([Ch. 01](./01-genetics-and-botany.md)).
- **Dark-Period Light-Leak Guard:** Strict KrautControl safety rule blocking grow lights, inspection light, and camera snapshots during photoperiod flowering dark periods to prevent hermaphroditic stress or revegging ([Ch. 01](./01-genetics-and-botany.md), [Ch. 02](./02-light-and-photosynthesis.md)).
- **DLI (Daily Light Integral, `mol/m²/d`):** Cumulative daily dose of photosynthetic photons hitting the canopy: `PPFD × light hours × 0.0036` ([Ch. 02](./02-light-and-photosynthesis.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Foxtailing:** Spire-like stacking of new bracts on top of maturing colas; can be a harmless genetic trait or a heat/excess-PPFD stress reaction near the lamp ([Ch. 02](./02-light-and-photosynthesis.md), [Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Light Saturation Point:** Single-leaf PPFD threshold (typically `~1,000–1,400 µmol/m²/s` at ambient `CO₂`, flattening above `~800–1,000 µmol/m²/s`) where individual leaf photosynthesis plateaus — whole-canopy yield can still rise further, but light-stress and bleaching risk climbs ([Ch. 02](./02-light-and-photosynthesis.md), [Ch. 09](./09-science-vs-bro-science.md)).
- **PAR / ePAR (`400–700` / `400–750 nm`):** Photosynthetically Active Radiation wavelength band driving plant photosynthesis; ePAR includes far-red (`700–750 nm`) Emerson enhancement ([Ch. 02](./02-light-and-photosynthesis.md)).
- **Photoperiodic:** Short-day genetics that remain vegetative under `18/6` light and initiate flowering once uninterrupted dark periods reach `12 h` (`12/12`) ([Ch. 01](./01-genetics-and-botany.md)).
- **PPFD (`µmol/m²/s`):** Instantaneous photosynthetic photon flux density measured at canopy height; target values scale with photoperiod hours to hit daily DLI ([Ch. 02](./02-light-and-photosynthesis.md)).
- **Sunrise / Sunset Ramp:** Gradual dimming curve on dimmable LEDs at lights-on and lights-off that softens temperature and humidity transitions and lets stomata wake smoothly ([Ch. 02](./02-light-and-photosynthesis.md)).
- **Tacoing / Light Stress:** Upward curling (“canoeing”) of upper leaf margins and pale tops caused by excessive PPFD, radiant heat, or high VPD ([Ch. 02](./02-light-and-photosynthesis.md), [Ch. 07](./07-diagnostics-pests-and-ipm.md)).

## Botany & Canopy Training

- **Apical Dominance:** Coordinated control by auxin, inhibiting strigolactones, promoting cytokinins, and sugar demand through which the terminal shoot suppresses lower side branches; broken by LST or topping ([Ch. 06](./06-training-and-canopy.md)).
- **Bracts:** Small teardrop-shaped leaf structures enveloping each individual flower (often colloquially called “calyxes”); densest site of resin trichomes ([Ch. 01](./01-genetics-and-botany.md), [Ch. 08](./08-harvest-drying-and-curing.md)).
- **Chemotype:** A plant's inherited cannabinoid profile (chemotypes I–V, from `THCA`-dominant type I to cannabinoid-free type V) paired with its terpenes — far more informative than broad “Indica/Sativa” folklore ([Ch. 01](./01-genetics-and-botany.md), [Ch. 09](./09-science-vs-bro-science.md)).
- **Defoliation:** Selective removal of overlapping fan leaves to improve airflow and light penetration (moderately around flower `day 21`) — radical stripping (“schwazzing”) has no controlled evidence of higher yield ([Ch. 06](./06-training-and-canopy.md), [Ch. 09](./09-science-vs-bro-science.md)).
- **Genotype vs. Phenotype:** Genotype (`G`) is the fixed DNA blueprint; Phenotype (`P = G + E + G × E`) is the actual plant expression shaped by your tent environment (`E`) ([Ch. 01](./01-genetics-and-botany.md)).
- **Lollipopping:** Removing weak, deeply shaded lower shoots (bottom `25–30%`) around flowering `day 18–21` to boost under-canopy airflow, eliminate airy “popcorn” buds, and improve harvest uniformity ([Ch. 06](./06-training-and-canopy.md)).
- **LST / Topping / Mainlining:** Low-Stress Training (gentle bending/tying), Topping (removing the main tip above a node), and Mainlining (symmetrical manifold framing) ([Ch. 06](./06-training-and-canopy.md)).
- **Node:** Point along the stem where fan leaves and lateral branches emerge; internode spacing reflects light intensity and DIF ([Ch. 01](./01-genetics-and-botany.md), [Ch. 06](./06-training-and-canopy.md)).
- **SCROG / SOG:** Screen of Green (weaving fewer plants horizontally under a trellis net) vs. Sea of Green (many small plants flipped early into single-cola bloom) ([Ch. 06](./06-training-and-canopy.md)).
- **Senescence (Fade):** Natural late-flower yellowing or purpling of older fan leaves during the final `2–3 weeks` as the plant finishes ripening and withdraws mobile nutrients ([Ch. 01](./01-genetics-and-botany.md)).
- **Stretch:** Rapid vertical stem elongation (`1.5×–2.5×`, up to `3×` in lanky cultivars) driven by gibberellins during the first `2–3 weeks` after switching to flowering ([Ch. 01](./01-genetics-and-botany.md), [Ch. 06](./06-training-and-canopy.md)).
- **Supercropping:** High-stress technique gently pinching and softening a tall branch's inner fibers so it bends `~90°` horizontally without snapping the outer skin ([Ch. 06](./06-training-and-canopy.md)).

## Substrates, Irrigation & Nutrients

- **Buffering (Coco):** Soaking raw coco coir in a Cal-Mag solution before planting so its cation-exchange sites saturate with `Ca²⁺`/`Mg²⁺` instead of stripping them from your feed ([Ch. 04](./04-substrates-and-root-zone.md)).
- **Cal-Mag:** Supplemental calcium (`Ca`) and magnesium (`Mg`), commonly needed with soft/RO water, coco coir, and intense full-spectrum LEDs ([Ch. 04](./04-substrates-and-root-zone.md), [Ch. 05](./05-nutrients-ph-and-ec.md)).
- **CEC (Cation Exchange Capacity):** A substrate's ability to hold and release positively charged nutrient ions (`Ca²⁺`, `Mg²⁺`, `K⁺`); high in soil/coco, near zero in rockwool ([Ch. 04](./04-substrates-and-root-zone.md), [Ch. 05](./05-nutrients-ph-and-ec.md)).
- **Crop Steering:** Using irrigation timing, pulse volume, and dryback depth to steer plants toward vegetative growth (smaller drybacks) or generative flower stacking (deeper drybacks) ([Ch. 04](./04-substrates-and-root-zone.md)).
- **Dryback:** Controlled decline in substrate moisture (`VWC`) between irrigation events, pulling fresh oxygen into the root zone ([Ch. 04](./04-substrates-and-root-zone.md)).
- **EC (`mS/cm`) & PPM:** Electrical conductivity measuring total dissolved mineral salts; PPM scales vary by meter (`500`, `640`, or `700 × EC`), so EC is the universal standard ([Ch. 05](./05-nutrients-ph-and-ec.md)).
- **Living Soil:** Biologically active organic soil bed where microbes and mycorrhizae break down solid amendments; prefers steady moderate moisture (`45–60% VWC`) and zero runoff ([Ch. 04](./04-substrates-and-root-zone.md)).
- **Lockout:** Inability of roots to absorb nutrients that are physically present in the medium, usually caused by out-of-range pH, excess EC salt buildup, or mineral antagonism ([Ch. 05](./05-nutrients-ph-and-ec.md), [Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Mobile vs. Immobile Nutrients:** Mobile elements (`N, P, K, Mg`) relocate from older lower leaves to new growth (deficiencies start **low**); immobile elements (`Ca, Fe, S, B, Mn, Zn`) cannot relocate (deficiencies start **high**) ([Ch. 05](./05-nutrients-ph-and-ec.md)).
- **Nutrient Burn (Tip Burn):** Crisp brown/yellow scorched leaf tips caused by excessive osmotic salt pressure (high EC) or overly aggressive drybacks concentrating root-zone salts ([Ch. 05](./05-nutrients-ph-and-ec.md), [Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Perlite & Aeration:** Expanded volcanic glass mixed at `20–30%` into soil or coco to maintain air-filled porosity, speed drainage, and protect roots from hypoxia ([Ch. 04](./04-substrates-and-root-zone.md)).
- **pH:** Acidity or basicity of the root-zone solution (`6.0–6.8` in soil, `5.6–6.2` in coco, `5.5–6.0` in rockwool/hydro); outside this window key macro- and micronutrients precipitate or become unavailable ([Ch. 05](./05-nutrients-ph-and-ec.md)).
- **RO (Reverse Osmosis) Water:** Membrane-filtered water near `0.0 mS/cm` EC; often blended with tap water to a clean `0.2–0.4 mS/cm` base while lowering excessive carbonate alkalinity ([Ch. 05](./05-nutrients-ph-and-ec.md)).
- **Root-Zone Temperature:** Temperature of substrate or nutrient reservoir (ideal `18–22 °C`); cold pots slow phosphorus uptake, while warm reservoirs (`> 24 °C`) lose dissolved oxygen and invite *Pythium* ([Ch. 04](./04-substrates-and-root-zone.md)).
- **Runoff / Drain:** Excess nutrient solution draining from the bottom of mineral/coco pots (`10–20%`) to flush accumulated salts and measure root-zone EC/pH ([Ch. 04](./04-substrates-and-root-zone.md), [Ch. 05](./05-nutrients-ph-and-ec.md)).
- **Runoff EC & pH:** Diagnostic measurement of drained pot water compared to inflow: runoff EC much higher than inflow signals salt buildup; drifting pH reveals root-zone imbalance ([Ch. 05](./05-nutrients-ph-and-ec.md)).
- **VWC (Volumetric Water Content, `%`):** Percentage of substrate volume occupied by water, measured by soil-moisture probes for Pulse & Soak automation; budget capacitive probes should be calibrated for your substrate ([Ch. 04](./04-substrates-and-root-zone.md)).

## Diagnostics, Pests & Harvest

- **`60/60` Drying:** Classic US rule of thumb (`60 °F ≈ 15.6 °C` / `60% RH`) for slow `10–14 day` drying; KrautControl targets a practical indoor `18–20 °C` & `55–60% RH` in the same drying-VPD window ([Ch. 08](./08-harvest-drying-and-curing.md)).
- **`aw` (Water Activity):** Free, unbound water available to microbes in dried flowers (`aw = equilibrium RH / 100` after `12–24 h` sealed; distinct from bulk moisture `%`); ASTM safe corridor `0.55–0.65`, curing target `0.58–0.62` (`58–62% RH`) ([Ch. 08](./08-harvest-drying-and-curing.md)).
- ***Botrytis* (Bud Rot):** Aggressive gray mold thriving inside dense late-flower colas when RH exceeds `~60%` or dew-point condensation (free surface water) occurs ([Ch. 03](./03-climate-vpd-and-airflow.md), [Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Burping:** Briefly opening airtight curing jars (`10–15 min`) during the first weeks whenever jar RH rises to `≥ 64% RH` to vent excess moisture ([Ch. 08](./08-harvest-drying-and-curing.md)).
- **Case Hardening:** Rapid drying (`< 5 days` in dry/warm air) that crisps the outer bud shell while trapping moisture and harsh chlorophyll inside ([Ch. 08](./08-harvest-drying-and-curing.md)).
- **Chlorosis & Necrosis:** Chlorosis is yellowing caused by loss of chlorophyll (still living tissue); necrosis is brown, dead, crispy tissue that cannot recover once damaged ([Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Curing:** Multi-week controlled aging of dried flowers in airtight jars at `58–62% RH` (`aw 0.58–0.62`) to equalize internal moisture, degrade chlorophyll, and preserve terpenes ([Ch. 08](./08-harvest-drying-and-curing.md)).
- **Fungus Gnats:** Tiny dark flies hovering over damp topsoil whose larvae nibble fine roots; controlled via proper dryback, yellow sticky traps, `Bti`, *Steinernema feltiae* nematodes, or *Stratiolaelaps scimitus* soil predatory mites ([Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **HLVd (Hop Latent Viroid, *HpLVd*):** Systemic viroid spread mainly via unsterilized shears or infected clones, causing brittle stems, stunted growth, and weak resin (“dudding”; sanitize tools with `~0.5–1.0%` NaOCl bleach, not alcohol) ([Ch. 06](./06-training-and-canopy.md), [Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **IPM (Integrated Pest Management):** Layered prevention routine — quarantine, clean tools, yellow/blue sticky traps, weekly leaf-underside scouting, and beneficial predators before sprays ([Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Powdery Mildew (PM):** Surface fungal pathogen (*Golovinomyces*) forming white flour-like patches — unlike *Botrytis*, needs no free water and thrives in stagnant air and wide day/night RH swings ([Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Spider Mites:** Tiny sap-sucking arachnids thriving in hot, dry tents, leaving fine pale stippling on upper leaf surfaces and delicate webbing under tips ([Ch. 07](./07-diagnostics-pests-and-ipm.md)).
- **Trichomes:** Microscopic stalked resin glands on bracts and sugar leaves whose heads shift from clear → cloudy/milky → amber as harvest ripeness progresses (always judge harvest on bracts, as sugar leaves ripen `1–2 weeks` earlier) ([Ch. 08](./08-harvest-drying-and-curing.md)).

## KrautControl Concepts

- **Advisor / Shadow Mode:** Risk-free observation mode where KrautControl runs the full physics engine and shows live recommendations without controlling hardware (only `P0` emergency shutoffs remain armed) ([Setup Guide](../../SETUP.md)).
- **Autopilot / Manual / Advisor / Standby:** The four operating modes of KrautControl: Autopilot controls bound devices from phase presets, Manual regulates direct custom temp/RH/VPD targets, Advisor calculates read-only recommendations, and Standby pauses control cleanly between runs ([Controls](../../CONTROLS.md)).
- **Control Tiers (`T0`–`T4`):** Hardware capability scale in My Setup from `T0` (not configured) and `T1` (monitor only) through `T2` (on/off) and `T3` (stepped) up to `T4` (variable / closed-loop control) ([Ch. 00](./00-planning-and-setup-basics.md)).
- **Hysteresis & Deadband:** Intentional buffer between turn-on and turn-off thresholds (in KrautControl including midpoint latches, `0.5 °C` and `0.5 g/m³` deadbands, and `180 s` min-on/min-off cycle guards) that prevents relays, compressors, and fans from short-cycling ([Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Manual Override Hold:** Automatic pause window (default `30 min`) triggered via Home Assistant `event.context` whenever you adjust a bound actuator manually ([Controls](../../CONTROLS.md)).
- **PI Controller & Anti-Windup:** Proportional-Integral exhaust control loop with dynamic fan-headroom scaling that eliminates steady climate error while conditionally freezing integral buildup once physical Lung-Room floors (`≤ 1.2 °C` / `≤ 0.6 g/m³`) or fan caps are reached ([Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Pre-Dark Purge:** Psychrometric exhaust boost during the final `20 min` before lights-off (scaling proportionally up to `70%` when intake air is drier in `g/m³`) whenever predicted night RH would exceed target ([Phases & VPD](../../PHASES_AND_VPD.md), [Ch. 03](./03-climate-vpd-and-airflow.md)).
- **Priority Stack (`P0`–`P4`):** Strict deterministic safety hierarchy from `P0` (leak/over-temperature shutoffs), `P1` (mold/thermal dimming), and `P2` (equipment/filter guards) down to `P3` (VPD/climate) and `P4` (quiet hours/comfort) ([Phases & VPD](../../PHASES_AND_VPD.md), [Ch. 10](./10-physics-formulas-and-control-theory.md)).
- **Pulse & Soak:** Closed-loop irrigation strategy firing short metered water pulses followed by mandatory soak pauses while verifying `ΔVWC` sensor response ([Irrigation](../../IRRIGATION.md), [Ch. 04](./04-substrates-and-root-zone.md)).
- **Quiet Hours & Stability Score:** Quiet Hours cap routine fan noise at night (`P4`, always overridden by `P0`–`P1` thermal and mold safety); Stability Score is a continuous `0–100%` moving average (`EMA`) penalizing deviations from temperature, Leaf-VPD/RH, and mold targets ([Controls](../../CONTROLS.md)).
- **Tending / Maintenance Pause:** Timed pause (`30 min` button or optional door contact) that pauses tent climate appliances (humidifier, dehumidifier, heater, cooler) and Lung-Room boosts, dims blinding LEDs to `15%` during lights-on, and holds gentle exhaust while working in the tent ([Controls](../../CONTROLS.md)).

---

[🏠 Guide Home](./README.md) · [🌐 Deutsch](../de/glossar.md) · [Start Reading: 00 — Planning & Setup Basics →](./00-planning-and-setup-basics.md)
