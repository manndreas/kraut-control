# Connoisseur Drying (`60/60`) & Curing Guide

Post-harvest drying and curing determine a large share of final aroma,
smoothness, and shelf life. KrautControl includes dedicated physics guards for
both stages.

For trichome maturity evaluation, wet vs. dry trimming, and a step-by-step
harvest workflow, see Field Guide
[09 — Harvest, Drying & Curing](./guide/en/09-harvest-drying-and-curing.md)
(and [10 — Terpenes, Aroma & Connoisseur Science](./guide/en/10-terpenes-aroma-and-connoisseur-science.md)
for aroma chemistry, volatile preservation, and sensory evaluation).

> **Why is it called `60/60`?** The term comes from the classic US slow-drying
> rule of thumb: **`60 °F` (`≈ 15.6 °C`) and `60%` relative humidity** (drying
> VPD `≈ 0.71 kPa`). Because `15.6 °C` is rarely achievable in normal living
> spaces without dedicated chillers and raises cold-surface condensation risk,
> KrautControl's built-in **Drying (`60/60`)** profile targets a practical
> indoor corridor of **`18.0–20.0 °C`** and **`55–60% RH`** (`62% RH` hard
> ceiling, `0.75–1.05 kPa` air/surface VPD, dew-point spread `≥ 3.0 °C`) over
> `10–14 days`.

## Starting Post-Harvest Drying

During Early and Late Flower, the optional **Harvest Readiness Assistant** on
the **Run & Maintenance** card tracks your reference harvest window
(`56–70` flower days for photoperiod, `65–85` run days for autoflower, or `±5 d`
around a custom target day in `21–240`), logs structured trichome checks
(`Clear / Cloudy / Amber`, summing to `100%` — classifying **Immature** at
`≥ 40%` clear or `< 60%` cloudy + amber, **Approaching peak**, **Peak harvest
window** at `≥ 80%` cloudy + amber with `≤ 20%` clear, and **Heavy amber** at
`> 40%` amber), verifies whether your coupled Lung Room sits inside the `60/60`
drying-readiness band (`16.0–20.5 °C`, `50–62% RH`), and can surface a one-shot
`2 h` pre-lights-on advisory slot (`harvest_slot_open`) when **End of dark
period** and **Mark harvest-ready** are enabled — without ever touching lights
or auto-switching phases.

When you are ready to harvest, enter post-harvest drying in two ways:

1. **Dashboard button (recommended):** Press **Finish run (Drying)** in the
   **Run & Maintenance** card (`custom:kraut-control-run-card`) in the growbox's
   **Grow Journal** subview and confirm the inline prompt.
2. **Automation / action:** Call `kraut_control.finish_run` (or switch the
   **Growth phase** selector to **Drying (60/60)** if you do not want to
   archive a run summary yet).

Using **Finish run** archives your cultivation run's total days, flowering
days, phase timeline, `kWh`, estimated cost, and stability score into
`run_history` (and automatically resets **Operating mode** from **Manual** back
to **Autopilot** so flower manual setpoints never carry into fresh-harvest
`60/60` drying). When drying completes and you later click **Finish drying
(Curing)** (with optional **Dry yield (g)** in the inline confirmation bar,
parking the growbox in **Curing / Standby** with **Standby** mode) or **New
run**, KrautControl enriches that same archived run with your `drying_days`,
`drying_energy_kwh`, optional `dry_yield_grams`, notes, and post-harvest
journal entries instead of overwriting the cultivation metrics.

### Automatic `60/60` Drying Protections

1. **Hard Light Lockout (`0/24`):**
   Grow lights are locked off (`lock_light_off`) across all active control and
   genetics modes (`Autopilot`, `Manual`, `Photoperiod`, and `Autoflower` —
   including custom phase recipes based on **Drying**) so light cannot
   photochemically degrade `Δ⁹-THC` into `CBN` or strip volatile terpenes
   (Zamengo et al., 2019). Need to inspect trichomes or stems? Press
   **Inspection light (10 min)** for a bounded `15%` low-intensity window
   (clamped to `min_dim_percent`–`max_light_intensity_pct`, unavailable in
   read-only **Advisor** mode or during active `P0` emergencies) that shuts off
   automatically.
2. **Anti-Case-Hardening Circulation Lock:**
   During Veg and Flower, KrautControl boosts canopy fans on humidity, heat, or
   stratification spikes and supports optional breeze variation. In **Drying**,
   all circulation boosts and breeze variation are **strictly disabled** and
   airflow is capped at a gentle indirect ceiling (`25%`, further bounded by
   **Maximum circulation speed** and **Quiet hours** — and also capped at
   `min(min_circulation_pct, 25%)` during **Maintenance pause (30 min)** so
   tending never raises airflow above the drying limit). If `P1` mold risk
   triggers during drying, KrautControl bypasses quiet hours and enforces at
   least the `20%` anti-stagnation floor without exceeding the `25%` drying
   cap — preventing rapid outer-bract **case hardening** that halts enzymatic
   chlorophyll breakdown prematurely (Hörtensteiner & Kräutler, 2011) while
   trapping moisture inside dense cores.
3. **Odor Negative-Pressure Floor:**
   Exhaust modulation stays active above your minimum negative-pressure speed
   (`min_exhaust_pct`, default `25%`) — and optional Lung-Room odor
   negative-pressure extract surplus (`+5..+20%`) remains active during Drying
   — so harvest aromas stay contained inside the carbon filter.
4. **Dehumidifier Heat-Trap Prevention:**
   In-tent compressor dehumidifiers release sensible + latent condensation heat
   that can push a small drying tent past `21–23 °C` and rapidly volatilize
   monoterpenes such as myrcene, limonene, and pinene while resin actives remain
   comparatively stable (Loreto & Schnitzler, 2010; Chen et al., 2021; Addo et
   al., 2024). KrautControl suppresses non-mold in-tent dehumidifier activation
   whenever projected waste heat would breach the drying ceiling
   (`T_tent + 1.5 °C > 20.8 °C`, i.e., above `19.3 °C`, unless mitigated by
   heating demand or cool intake exhaust running `< 65%` of its effective cap)
   and delegates drying to passive Lung-Room exchange or a configured tent
   cooler (`active_cooling_dehumidify` while `T_tent ≥ 18.5 °C`), allowing
   emergency in-tent dehumidification only on `P1` *Botrytis* dew-point/mold
   risk.
5. **24-Hour Drying Equilibrium Detector:**
   Once tent humidity holds steady inside `55–62% RH` for `24` continuous hours
   without active humidification, dehumidification, or elevated passive drying
   exhaust (`desired_exhaust > min_exhaust + 10%` or `pi_integral > 2.0` while
   drying) — pausing accumulation for up to `15 min` (`900 s`, decaying linearly
   at `1×` on calm ticks) during brief interventions before resetting, pausing
   without reset during calm `< 55% RH` / `62–64% RH` drift or temporary sensor
   outages, while `> 64% RH` triggers an immediate reset — the **Drying
   equilibrium reached** binary sensor (`drying_equilibrium_ready`) turns `on`
   and fires the `kraut_control.drying_equilibrium_ready` automation trigger.
   This signals that flowers are ready for final dry-trim and jarring into
   sealed containers targeting `58–62% RH`.

---

## Curing Jars, Water Activity (`a_w`) & Storage (`curing_container` Subentries)

### Water Activity (`a_w`) vs. Bulk Moisture Content

Post-harvest mold safety is governed by **water activity (`a_w`)** — the ratio
of free, unbound water vapor pressure above the flower to pure water at the same
temperature — rather than total **moisture content (% by weight)** (`~10–12%`
in finished dry flower; Das et al., 2022). Two cultivars at the same `11%`
moisture weight can sit at very different `a_w` levels depending on their
moisture sorption isotherm. Common storage molds (*Aspergillus*, *Penicillium*,
*Eurotium*) generally require `a_w ≥ 0.70–0.75`, rare xerophilic molds and
yeasts can grow slowly down to `a_w 0.61–0.65`, and microbial proliferation
stops completely below `a_w 0.60` (Fontana, 2007). Industry standard
**`ASTM D8197-22`** therefore specifies **`a_w 0.55–0.65`** (`55–65% RH` at
equilibrium inside a sealed jar) as the safe dry-flower corridor to prevent
storage molds and mycotoxins without over-drying trichomes (ASTM International,
2022; Gwinn et al., 2023). KrautControl's golden curing zone of
**`58–62% RH`** (`a_w 0.58–0.62`, at `17–21 °C` in darkness) sits squarely
inside that specification.

### Monitoring Jars & Grove Bags

Drop pre-verified wireless/BLE hygrometers (such as Govee, Xiaomi/BTHome, or
SwitchBot probes; tolerating up to `2 h` between sleepy BLE broadcasts before
flagging stale) into your curing jars (`70–75%` full) or breathable curing bags
and add a **Curing container** subentry per container:

- **Allow `12–24 h` for jar equilibration:** After jarring freshly trimmed
  flowers, wait **`12–24 h`** for core moisture and jar air to equalize before
  trusting the reading — early `2–6 h` checks frequently under-read true bud
  moisture by several percentage points. If RH climbs above `68–70% RH`, spread
  flowers back out on a tray for `2–6 h` before re-jarring rather than relying
  on burping or humidity packs.
- **Dedicated container subentry & entities:** Each **Curing container**
  subentry configures **Container/cultivar name** (`container_name`, default
  `Jar 1`), required **Container humidity sensor**
  (`container_humidity_sensor`), optional **Container temperature sensor**
  (`container_temp_sensor`), and **Burp alert humidity threshold**
  (`burp_alert_rh_pct`, `55.0–75.0%` in `0.5%` steps, default `64.0%`). It
  creates a child device with live **Humidity** (`%`), optional **Temperature**
  (`°C`), and **Burp needed** (`binary_sensor`). See
  [Controls & Entities → Curing Container Entities](./CONTROLS.md#curing-container-entities-curing_container-subentry-device).
- **Container RH bands, `P1` burp alerts & `P3` over-dry stall warnings:**
  KrautControl classifies each live container reading into five bands (or
  **Unavailable** when offline or stale `> 2 h`, which keeps **Burp needed**
  inactive):
  - **Burp needed** (`≥ burp_alert_rh_pct`, default `≥ 64.0% RH`): **Burp
    needed** turns `on` (`P1` `curing_burp_needed`) and fires the
    `kraut_control.curing_burp_needed` automation trigger so you can vent
    moisture before mold or ammonia notes develop.
  - **Elevated** (`> 62.0%` up to `< burp_alert_rh_pct`, default
    `62.1–63.9% RH`): slightly moist; monitor closely.
  - **Optimal** (`58.0–62.0% RH`): golden curing sweet spot (always evaluated
    against `58–62% RH` on container gauges even if **Manual** mode overrides
    tent humidity).
  - **Slightly dry** (`55.0–57.9% RH`): inside `ASTM D8197-22`, approaching the
    lower stall margin.
  - **Too dry** (`< 55.0% RH`, `a_w < 0.55`): emits a `P3` `curing_jar_too_dry`
    event and shows a stall hint on the card so you stop burping before
    enzymatic curing stalls.
- **Curing phase climate behavior:** In **Autopilot**, **Advisor**, and
  **Standby** modes, **Curing / Standby** runs passive standby monitoring
  (actuators released, `0/24` with `lock_light_off`; `P0` smoke/heat emergency
  fire shutdown, `P0` leak cutoffs, and container monitoring remain armed in
  Drying, Curing, and Standby). If you want active tent or Lung-Room
  climate conditioning for a dedicated curing cabinet, switch **Operating
  mode** to **Manual** — unset manual targets auto-seed to `19.0 °C` /
  `60% RH` (`temp_rh`) from the built-in `17.0–21.0 °C` / `58–62% RH`
  (`64% RH` hard ceiling) Curing profile, while grow lights stay locked off
  (`lock_light_off`), circulation remains capped at `≤ 25%`, and minimum odor
  exhaust drops to `0%`.

### Long-Term Storage & Cold Condensation Warning

Once curing finishes (`4–8 weeks`), store flowers **whole** (ground flowers
oxidize and lose monoterpenes markedly faster than intact buds; Milay et al.,
2020), in airtight dark glass with minimal headspace at a stable
**`15–20 °C`** (`58–62% RH`). Light and elevated storage temperatures
(`22–25 °C`) steadily accelerate `Δ⁹-THC` oxidation into `CBN` and monoterpene
depletion (Zamengo et al., 2019; Milay et al., 2020).

> **Cold-Storage Condensation Warning:** Although steady cold storage (`4 °C`
> or `−20 °C`) slows chemical decay in laboratory studies (Milay et al., 2020;
> Zamengo et al., 2019), opening a cold jar directly in warm room air causes
> immediate **dew-point condensation** on chilled flowers and glass walls (mold
> risk). If storing cold, keep containers tightly sealed and allow them to warm
> completely to room temperature *before* opening.

---

## Drying & Curing Dashboard Card

Whenever a growbox enters **Drying (`60/60`)** or **Curing** — or has one or
more **Curing container** subentries configured — KrautControl automatically
renders the **Drying & Curing** card (`custom:kraut-control-curing-card`):
during post-harvest phases it is promoted directly beneath **Canopy & Leaf
VPD** in Column 2 on active growboxes (or to the top of Column 3 on dedicated
drying tents without a grow light):

- **Drying `60/60` equilibrium tracker:** Shows drying day (`Day X · 10–14 d`,
  or `Plan: X d` when a custom drying duration is set in the phase plan),
  the 24-hour passive equilibrium progress bar with honest reset/waiting status
  and explanatory tooltip, clickable `60/60` Temperature/Humidity target-band
  check chips, and a quick link to **Run & Maintenance** once equilibrium is
  reached.
- **Curing container gauges:** Shows curing day/week context when active (with
  an admin-only **Add curing container** shortcut when no jars are configured
  yet during Drying or Curing), **Burp needed** alerts (per-jar pills plus a
  top-first alert banner on standalone cards), shared-scale (`45–75%` default,
  auto-expanding) `58–62% RH` sweet-spot gauges with `< 55%` stall and
  burp-threshold markers, clickable humidity and temperature probes (including
  offline state, per-container calibration offset badges with `Raw → corrected`
  tooltips, and calm yearly recalibration-due reminders), persisted last-burped
  timestamps, and an inline **Log burp**
  container picker (`Escape` cancels; defaults to due jars or skips **Too dry**
  / offline jars and warns before logging a `< 55% RH` container) writing via
  `kraut_control.add_journal_entry` with `curing_container_ids` so last-burped
  timestamps survive container renames and run rollovers (and recompute
  automatically if a burp entry is edited or deleted).

<picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-drying-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-drying-light.webp"><img alt="KrautControl Drying 60/60 and Curing Jars dashboard" src="./images/screenshots/dashboard-drying-dark.webp"></picture>

## Scientific References

- Hörtensteiner, S., & Kräutler, B. (2011). *Chlorophyll breakdown in higher
  plants*. Biochimica et Biophysica Acta (BBA) — Bioenergetics, 1807(8),
  977–988.
  DOI: [10.1016/j.bbabio.2010.12.007](https://doi.org/10.1016/j.bbabio.2010.12.007).
- Loreto, F., & Schnitzler, J.-P. (2010). *Abiotic stresses and induced BVOCs*.
  Trends in Plant Science, 15(3), 154–166.
  DOI: [10.1016/j.tplants.2009.12.006](https://doi.org/10.1016/j.tplants.2009.12.006).
- Chen, C., Wongso, I., Putnam, D. H., Khir, R., & Pan, Z.-L. (2021). *Effect of
  hot air and infrared drying on the retention of ca…diol and terpenes in
  industrial hemp (Ca…is sativa L.)*. Industrial Crops and Products, 172,
  114051.
  DOI: [10.1016/j.indcrop.2021.114051](https://doi.org/10.1016/j.indcrop.2021.114051).
- Addo, P. W., Gariepy, Y., Shearer, M., Taylor, N., MacPherson, S., Raghavan,
  V., Orsat, V., & Lefsrud, M. (2024). *Microwave-assisted hot air drying of
  Ca…is sativa: Effect of vacuum and pre-freezing on drying kinetics and
  quality*. Industrial Crops and Products, 218, 119015.
  DOI: [10.1016/j.indcrop.2024.119015](https://doi.org/10.1016/j.indcrop.2024.119015).
- Das, P. C., Vista, A. R., Tabil, L. G., & Baik, O.-D. (2022). *Postharvest
  Operations of Ca…is and Their Effect on Ca…oid Content: A Review*.
  Bioengineering, 9(8), 364.
  DOI: [10.3390/bioengineering9080364](https://doi.org/10.3390/bioengineering9080364).
- Fontana, A. J., Jr. (2007). *Minimum Water Activity Limits for Growth of
  Microorganisms*. In G. V. Barbosa-Cánovas et al. (Eds.), *Water Activity in
  Foods: Fundamentals and Applications* (pp. 405–407). Blackwell Publishing /
  IFT Press.
  DOI: [10.1002/9780470376454.app4](https://doi.org/10.1002/9780470376454.app4).
- ASTM International (2022). *ASTM D8197-22: Standard Specification for
  Maintaining Acceptable Water Activity (aw) Range (0.55 to 0.65) for Dry Ca…is
  Flower Intended for Human/Animal Use*.
  DOI: [10.1520/D8197-22](https://doi.org/10.1520/D8197-22).
- Gwinn, K. D., Leung, M. C. K., Stephens, A. B., & Punja, Z. K. (2023). *Fungal
  and mycotoxin contaminants in Ca…is and hemp flowers: implications for
  consumer health and directions for further research*. Frontiers in
  Microbiology, 14, 1278189.
  DOI: [10.3389/fmicb.2023.1278189](https://doi.org/10.3389/fmicb.2023.1278189).
- Milay, L., Berman, P., Shapira, A., Guberman, O., & Meiri, D. (2020).
  *Metabolic Profiling of Ca…is Secondary Metabolites for Evaluation of Optimal
  Postharvest Storage Conditions*. Frontiers in Plant Science, 11, 583605.
  DOI: [10.3389/fpls.2020.583605](https://doi.org/10.3389/fpls.2020.583605).
- Zamengo, L., Bettin, C., Badocco, D., Di Marco, V., Miolo, G., & Frison, G.
  (2019). *The role of time and storage conditions on the composition of hashish
  and ma…na samples: A four-year study*. Forensic Science International,
  298, 131–137.
  DOI: [10.1016/j.forsciint.2019.02.058](https://doi.org/10.1016/j.forsciint.2019.02.058).
