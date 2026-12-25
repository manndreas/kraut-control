# Connoisseur Drying (`60/60`) & Curing Guide

Post-harvest drying and curing make or break terpene preservation and smoothness.
KrautControl includes dedicated physics guards for both stages.

> **Why is it called `60/60`?** The term comes from the classic US slow-drying
> rule of thumb: **`60 °F` (`~15.5 °C`) and `60%` relative humidity**. Because
> `15.5 °C` is rarely achievable in normal living spaces without dedicated AC
> and raises cold-surface condensation risk, KrautControl's built-in **Drying
> (`60/60`)** profile targets a practical indoor corridor of **`18–20 °C`** and
> **`55–60% RH`** (`0.75–1.05 kPa` surface VPD) over `10–14 days`.

## Starting Post-Harvest Drying

You can enter post-harvest drying in two ways:

1. **Dashboard button (recommended):** Press **Finish run (Drying)** in the
   **Run & Maintenance** card (`custom:kraut-control-run-card`) in the growbox's
   **Grow Journal** subview and confirm the inline prompt.
2. **Automation / action:** Call `kraut_control.finish_run` (or switch the
   **Growth phase** selector to **Drying (60/60)** if you do not want to
   archive a run summary).

Using **Finish run** archives your cultivation run's total days, flowering
days, phase timeline, `kWh`, estimated cost, and stability score into
`run_history`. When drying completes and you later click **Finish drying
(Curing)** or **Start new run**, KrautControl enriches that same archived run
with your `drying_days` and `drying_energy_kwh` instead of overwriting the
cultivation metrics.

### Automatic `60/60` Drying Protections

1. **Hard Light Lockout (`0/24`):**
   Grow lights are locked off regardless of genetics mode (`Photoperiod` or
   `Autoflower`) so UV/blue light cannot degrade THC into CBN. Need to inspect
   trichomes or stems? Press **Inspection light (10 min)** for a bounded `15%`
   low-intensity window that shuts off automatically.
2. **Anti-Case-Hardening Circulation Lock:**
   During Veg and Flower, KrautControl boosts canopy fans on humidity spikes. In
   **Drying**, circulation humidity boost is **strictly disabled** and capped at
   a gentle indirect ceiling (`25%`, further bounded by **Maximum circulation
   speed** and **Quiet hours** unless `P1` mold protection requires higher
   airflow) so outer bracts never dry crispy while inner stems remain wet.
3. **Odor Negative-Pressure Floor:**
   Exhaust modulation stays active above your minimum negative-pressure speed so
   harvest aromas never escape the carbon filter.
4. **Dehumidifier Heat-Trap Prevention:**
   In-tent compressor dehumidifiers release sensible + latent condensation heat
   that can push a small drying tent past `23 °C` and volatilize monoterpenes
   (myrcene, limonene). KrautControl suppresses in-zone dehumidifier activation
   near the `20 °C` ceiling unless `P1` *Botrytis* dew-point/mold risk requires
   emergency intervention, preferring passive Lung-Room air exchange first.
5. **24-Hour Drying Equilibrium Detector:**
   Once tent humidity holds steady inside `55–62% RH` for 24 continuous hours
   without active humidification, dehumidification, or elevated passive drying
   exhaust (allowing a 15-minute soft pause for brief interventions before
   resetting, while `> 64% RH` resets immediately), the **Drying equilibrium
   reached** binary sensor (`drying_equilibrium_ready`) turns `on` — signaling
   that buds are ready for final trim and jarring (into sealed curing jars
   targeting `58–62% RH`).

---

## Curing Jars & Grove Bags (`curing_container` Subentries)

Drop inexpensive wireless/BLE hygrometers (such as Govee, Xiaomi/BTHome, or
SwitchBot probes) into your curing jars or Grove Bags and add a **Curing
container** subentry per container:

- Creates a dedicated child device with live **Humidity** (`%`) and **Burp
  needed** (`binary_sensor`). An optional temperature probe
  (`container_temp_sensor`) can also be linked for diagnostics and
  missing-sensor health checks.
- Whenever container humidity reaches or exceeds your **Burp alert threshold**
  (default `64.0% RH`), **Burp needed** turns `on` and fires the
  `kraut_control.curing_burp_needed` automation trigger so you can vent moisture
  before mold or ammonia notes develop.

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
  yet), top-first **Burp needed** alerts, shared-scale `58–62% RH` sweet-spot
  gauges with `< 55%` stall and burp-threshold markers, clickable humidity and
  temperature probes (including offline state), last-burped timestamps, and an
  inline **Log burp** container picker writing straight into the Grow Journal.

<picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-drying-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-drying-light.webp"><img alt="KrautControl Drying 60/60 and Curing Jars dashboard" src="./images/screenshots/dashboard-drying-dark.webp"></picture>
