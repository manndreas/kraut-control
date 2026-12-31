# Control Engine Overview

Visual reference for how **KrautControl** turns Home Assistant sensor states
into safe, deterministic actuator commands on every controller tick.

- For horticultural targets and VPD science, see
  [PHASES_AND_VPD.md](../PHASES_AND_VPD.md).
- For psychrometric equations, PI control formulas, and scientific citations,
  see [15-physics-formulas-and-control-theory.md](../guide/en/15-physics-formulas-and-control-theory.md).
- For architectural rationale and non-goals, see [ADRS.md](./ADRS.md).
- For actionable contributor invariants and validation gates, see
  [AGENTS.md](../../AGENTS.md).

All constants and thresholds below were verified directly against `const.py`,
`engine/`, `coordinator/`, `lung_room/`, and `adapters/`.

## Modular `engine/` Package Map

| Module | Responsibility |
| --- | --- |
| `controller.py` | Pure `evaluate_tick` entry point, immutable `TickContext` builder, Standby/Advisor/Autopilot/Manual routing |
| `models.py`, `profiles.py` | Immutable snapshot/result dataclasses, `PriorityTier`, `command_rank`, hysteresis timer primitive (`advance_hysteresis_timer`), phase & substrate profiles |
| `psychrometrics.py`, `fusion.py`, `sensor_plausibility.py` | Leaf VPD, Magnus dew point, `g/m³` absolute humidity, single-axis intake feasibility, placement-aware multi-probe fusion & outlier rejection, and clock-free plausibility detectors (capacitive RH saturation, flatlines, jump spikes, probe disagreement) |
| `photoperiod.py`, `lighting.py` | DST-safe photoperiod windows, gradual lights-on shifts, `is_manual_inspection_light_active`, `evaluate_light_schedule`, thermal dimming/shutoff, PPFD loop, dark-period lamp guards |
| `climate_needs.py`, `climate_plan.py` | `evaluate_climate_needs` (45 min transitions, sunrise/sunset holds, pre-dark purge, VPD headroom, conflict shares), tending pause plan, and `compute_climate_and_fan_plan` orchestration |
| `exhaust_and_air.py` | `compute_exhaust_plan` (`P` + dynamic-headroom `PI`, `_select_exhaust_setpoint` cascade), `update_exhaust_saturation`, and `compute_circulation_commands` (stratification mixing, unipolar breeze variation, drying lock) |
| `appliances.py`, `cycle_guards.py` | `compute_heat_limited_light_cut`, `compute_tent_appliance_plan`, midpoint latches, heat-trap guards, and `180 s` min-on/min-off `cycle_guards` |
| `lung_demand.py`, `arbiter.py`, `arbiter_commands.py`, `lung_reconcile.py` | Per-tent Lung-Room demand (dynamic pre-cooling with learned thermal gain, AH-projected RH targets, CO₂ fresh-air boost), multi-tent `arbitrate_lung_room` and room command builders (`build_fire_shutdown_commands`, `build_ventilation_commands`, thermal/moisture/shading commands), and same-tick `reconcile_lung_room_assist` |
| `counters.py`, `power_faults.py`, `tick_status.py` | `update_counters` (DLI, carbon-filter wear, drying `60/60`, lamp warmup EMA, role energy), `evaluate_limited_actuators`, `evaluate_actuator_power_faults` & `check_empty_tank_wattage`, `compute_climate_errors`, `resolve_headline_status` |
| `capacity.py`, `action_hints.py`, `irrigation.py` | Actuator saturation/oversizing diagnostics, live advisory action hints, and 5-layer crop-steering irrigation state machine |
| `energy_forecast.py`, `harvest.py`, `climate_series.py`, `weather_forecast.py` | Phase-plan defaults & phase-aware electricity cost projections, advisory harvest readiness, DST-safe hourly day/night export series, and 5-day outdoor heat-wave advisory evaluation (`evaluate_heat_wave_advisory`) |

---

## 1. Coordinator Tick Lifecycle

One growbox tick runs serialized under `coord.tick_lock` in
`coordinator/tick.py` (`async_execute_tick`). The default cadence is **30 s**
(`DEFAULT_TICK_INTERVAL_SECONDS`), shortened automatically by computed sub-tick
wake-ups whenever a shorter deadline is pending:

- irrigation pulse end or soak deadline (`next_irr_wakeup`),
- debounced tent-door (`10 s`) or Lung-Room window (`30 s`) contact expiry,
- maintenance-pause or manual inspection-light timer expiry,
- a pending gradual lights-on shift step (`lights_on_shift.next_step_at_utc`), or
- an upcoming guarded flowering lights-off boundary (so inspection lighting is
  cut right before the dark period starts).

```mermaid
flowchart TD
    T["Tick trigger (30 s timer or computed sub-tick wake-up)"] --> LOCK["Acquire coord.tick_lock + daily budget rollover"]
    LOCK --> P1["Phase 1: read_tick_inputs (HA states, sensor fusion, adapters, dt capped at 600 s)"]
    P1 --> P2A["Phase 2a: evaluate_tick (pure engine: TickSnapshot -> TickResult)"]
    P2A --> P2B{"Linked Lung Room?"}
    P2B -- "Yes" --> ARB["Phase 2b: arbitrate_lung_room -> reconcile_lung_room_assist (same-tick sync)"]
    P2B -- "No" --> P3
    ARB --> P3["Phase 3: sync_stored_state (irrigation zones & hints, standalone energy, shift/harvest latch, holds, exclusions, timer/dark-guard expiry)"]
    P3 --> SAVE["Phase 4a (commit_tick): Persist Store BEFORE dispatch (async_save on change, else async_delay_save 300 s)"]
    SAVE --> DISP["async_dispatch_tick_commands (P0/P1 irrigation -> P0/P1 tent -> P2-P4 tent -> P2-P4 irrigation)"]
    DISP --> ACT["emit_safety_and_hold_activities + re-save holds if P0/P1 cleared a hold"]
    ACT --> SNAP["has_due_scheduled_snapshot -> queue_scheduled_snapshot (deferred after tick_lock; honors dark-period guard)"]
    SNAP --> PUB["Phase 4b: publish_tick (schedule sub-tick wake-up, collect_device_faults, sync_coordinator_repairs)"]
```

**Why persist before dispatch?** Irrigation pulse start timestamps, daily
runtime budgets, thermal shutoff latches, and lockouts must survive a Home
Assistant crash or restart that happens mid-dispatch.

**Why queue scheduled snapshots after dispatch?** Deferring camera HTTP I/O
until after `tick_lock` is released guarantees slow or hung cameras never delay
persistence, `P0` cutoffs, irrigation pulse shutoffs, or leak interrupts.

**Why arbitrate the Lung Room before `sync_stored_state`?** Calling
`LungRoomDomainCoordinator.async_update_demand` (`lung_room/coordinator.py`,
which runs `engine/arbiter.py` + `engine/arbiter_commands.py` and dispatches
shared room commands under `room.lock`)
followed by `reconcile_lung_room_assist` (`engine/lung_reconcile.py`) in the
same tick ensures a growbox actively heated, cooled, humidified, or
dehumidified by its shared Lung Room immediately reports honest active status
(for example `HEATING` / `lung_room_heating_assist`) and rolls back false
`unmet_demand` increments with zero 1-tick lag.

---

## 2. Inside `evaluate_tick`

`engine/controller.py` (`evaluate_tick`) is strictly pure and clock-free: it
never imports `homeassistant`, `asyncio`, `datetime.now()`, or
`time.monotonic()`.

```mermaid
flowchart TD
    IN["TickSnapshot"] --> CTX["_build_tick_context"]
    subgraph CTX_BOX ["Context Build (immutable TickContext)"]
        C1["Photoperiod window (DST-aware) + next_light_transition_utc"]
        C2["Zone psychrometrics (canopy leaf-temp offset or IR clamped +-5 C)"]
        C3["Curing jars (P1 >= 64% burp, P3 < 55% dry) + debounced door/window contacts"]
        C4["Auto-tending (lights-on only, 10 s delay, 120 s linger) + inspection light (blocked on dark guard)"]
        C5["P0 leak detection + evaluate_light_schedule (manual / preset / PPFD loop + thermal dim/shutoff)"]
        C6["Light wattage & flowering dark-period guards (door / lamp-on 2 min grace) + empty-tank check (< 2.5 W after 90 s)"]
        C1 --> C2 --> C3 --> C4 --> C5 --> C6
    end
    CTX --> FIRE{"P0 fire_shutdown active?"}
    FIRE -- "Yes" --> FSD["_evaluate_fire_shutdown_tick: ALL tent & irrigation loads OFF (incl. exhaust & circulation), freeze counters, emit fire_shutdown demand for Lung Room"]
    FIRE -- "No" --> MODE{"Mode or Phase?"}
    MODE -- "STANDBY or passive CURING" --> SB["_evaluate_standby_tick: telemetry, P0 leak valve lockouts, safe inspection light, freeze stability/unmet"]
    MODE -- "ADVISOR, AUTOPILOT, or MANUAL" --> PLAN["compute_climate_and_fan_plan (honors control_temperature / control_rh / vpd_control_24h)"]
    PLAN --> PF{"OperatingMode == ADVISOR?"}
    PF -- "Yes" --> ADV["Skip power-fault check, update_counters from observed hardware (freeze climate_loop, saturation, role_load & PPFD target), keep planned_commands, emit ONLY P0 OFF cutoffs"]
    PF -- "No (AUTOPILOT / MANUAL)" --> AUTO["evaluate_actuator_power_faults + update_counters (DLI, filter wear, latches, warmup EMA, drying 60/60) + emit full commands"]
    FSD --> FIN["_finalize_tick_result (compute_action_hints)"]
    SB --> FIN
    ADV --> FIN
    AUTO --> FIN
```

Key light-schedule rules inside `evaluate_light_schedule` (`engine/lighting.py`):

- **Thermal protection:** `P1` linear thermal dimming starts above
  `thermal_dim_start_c` (**31.0 °C**); `P0` thermal shutoff latches at
  `>= thermal_critical_shutoff_c` (**43.0 °C**) and recovers only on a
  confirmed canopy temperature strictly below `43.0 - thermal_shutoff_recovery_hysteresis_c`
  (**3.0 °C**, i.e. **`< 40.0 °C`**; missing temperature never clears the latch).
- **Missing canopy temperature fail-safe:** During lights-on without valid
  canopy temperature, dimmable lights cap at `missing_temp_light_cap_pct`
  (**70%**, `P1`, without hard-cutting non-dimmable relays), exhaust holds at
  least `missing_temp_exhaust_floor_pct` (**60%**, `P1`), and the PPFD closed
  loop freezes.
- **PPFD closed loop (`PPFD_TARGET`):** Slews `0.5–2.0%/tick`; freezes during
  sunrise/sunset ramps, tending, open door, thermal dimming, missing canopy
  temperature, active `P3` heat-limited light dimming, Advisor mode, or sensor
  occlusion (`0 <= ppfd <= 10 µmol/m²/s` while already lit).
- **Flowering dark-period guard:** Whenever `dark_period_light_leak_guard` is
  active and `not is_lights_on`, inspection light is blocked/cancelled,
  scheduled and manual camera snapshots are refused, an open tent door
  (outside an explicit maintenance pause) emits
  `flowering_dark_period_door_open` (`P1`), and any lamp still reported ON
  after the **2 min** grace emits `flowering_dark_period_light_on` (`P1`).

---

## 3. Climate Plan Pipeline

`engine/climate_plan.py` (`compute_climate_and_fan_plan`) orchestrates the
modular stage helpers: `engine/climate_needs.py` resolves needs first, then
`engine/exhaust_and_air.py` computes passive airflow and canopy circulation,
`engine/appliances.py` and `engine/cycle_guards.py` compute optional light trim
and in-tent appliances, `engine/lung_demand.py` builds coupled Lung-Room demand,
and `engine/tick_status.py` resolves headline status and unmet-demand flags.

```mermaid
flowchart TD
    START["Grow-light command + P0 leak valve OFF cutoffs"] --> TEND{"tending_active and not P0 emergency?"}
    TEND -- "Yes" --> TP["_build_tending_plan: min_exhaust, min_circulation, cycle-guarded appliances OFF"]
    TEND -- "No" --> NEEDS["evaluate_climate_needs: 45 min transition band, sunrise/sunset holds, feasibility, mold/filter cap, pre-dark purge, conflict shares, passive heat, VPD headroom"]
    NEEDS --> EXH["compute_exhaust_plan: P-term + dynamic-headroom PI + conflict balancing + cascade + P2/P3 hold check"]
    EXH --> AUTH["update_exhaust_saturation (>= 95% cap for 180 s with 90% release, or gradient floor / P0 / P1 / manual hold)"]
    AUTH --> LIGHT["apply_heat_limited_light_dimming (opt-in P3 0-20%, <= 2%/tick at temp_err >= 0.8 C)"]
    LIGHT --> CIRC["compute_circulation_commands (Drying lock, stratification mixing boost, unipolar breeze +0..+15%, +3% RH & heat-spike boosts)"]
    CIRC --> APPL["compute_tent_appliance_plan: cooler/heater & dehumidifier/humidifier (midpoint latches, interlocks, 180 s cycle guards)"]
    APPL --> LUNG["build_lung_room_demand (dynamic pre-cooling, AH-projected RH targets, HRV/ERV & CO2 fresh-air boost)"]
    LUNG --> HEAD["resolve_headline_status + _derive_climate_conflict + active_moisture_intervention + _evaluate_plan_diagnostics + UnmetDemandFlags"]
```

Notable physics details in `evaluate_climate_needs` (`engine/climate_needs.py`)
and `compute_exhaust_plan` (`engine/exhaust_and_air.py`):

- **45-minute transition band:** On split photoperiods (`0 < hours_on < 24`),
  day/night temperature targets interpolate linearly over
  `DEFAULT_TRANSITION_WINDOW_MINUTES` (**45 min**) after each transition.
- **Feed-forward transition holds:**
  - *Post-lights-on heater hold:* suppresses tent and Lung-Room heating for
    `hold = sunrise_ramp_minutes + 10 min`, and extends up to
    `max(45 min, hold + 15 min)` if the learned 30-min `lamp_warmup_rise_c` EMA
    projects reaching `day_temp_c.low`. Bypassed when `temp_err < -3.0 °C` or
    `T_tent < night_temp_c.low - 1.0 °C`.
  - *Post-lights-off active-cooler hold:* suppresses tent and Lung-Room active
    cooling for **30 min** so passive exhaust removes residual lamp heat first.
    Bypassed on `temp_err > 2.5 °C`, `high_temp_override`, or `P0` shutoff.
- **Single-axis feasibility & gradient floors (`engine/psychrometrics.py`):**
  Temperature and absolute-humidity axes are evaluated independently (`0.5 °C` /
  `0.5 g/m³` deadbands). Physical feasibility (`can_vent_cool`, `can_vent_dry`)
  is kept separate from the asymptotic authority floor (**1.2 °C** cooling /
  **0.6 g/m³** drying) so the P-term keeps holding steady airflow instead of
  dropping to `min_exhaust`, while PI integration freezes and active
  appliance/room assist escalates immediately.
- **Dynamic-headroom PI anti-windup & mold-approach pre-ramp:** Proportional
  gains are `16 %/°C` (`_KP_TEMP`, scaled `0.75×` to `12 %/°C` for
  `vpd_headroom_cool`), `90 %/kPa` (`_KP_VPD_LOW`), `4 %/% RH`
  (`_KP_RH_EXCESS`), and `8 %/% RH` (`_KP_MOLD_APPROACH` when the worst-case
  mold/controller RH probe enters the pre-limit approach band below
  `effective_max_rh_pct`, blocking humidification and VPD warming headroom so
  the tent stabilizes before hitting `P1`); integral gain is `2.0`
  (`_KI_EXHAUST`, adding `0.25 * raw_err` or `0.35 * mold_approach_excess` per
  `30 s` tick scaled up to `4×`). The integral ceiling scales dynamically to
  usable fan headroom up to `balance_cap`, freezes when authority is lost,
  Lung-Room temperature is unknown, heat/moisture retention is active, exhaust
  is manually held (or all exhaust fans are excluded), or output is already at
  cap, decays smoothly into `odor_baseline` when in band (avoiding a cliff drop
  to `min_exhaust` when `proportional == 0` while intake remains safe), carries
  a bumpless handoff floor across `P1` `mold_guard_purge`, and bleeds down when
  conflict balancing strongly favors retention (`balance_share < 0.35`).
- **Exhaust slew-rate limiting (active control only):** To prevent 1-tick fan
  jumps (for example on `pre_dark_purge` onset or recovery), `P2`/`P3` exhaust
  changes are slew-limited to **`+15%` up / `-10%` down per `30 s` tick**
  (scaled linearly by `dt`); `P0`/`P1` safety overrides ramp **upward
  unthrottled** and use `-10%/30 s` downward. `OperatingMode.ADVISOR` remains
  stateless with all hysteresis latches and slew limits disabled.
- **In-band Leaf-VPD temperature headroom:** When `vpd_control_active`,
  `control_temperature`, `temp_err == 0`, band width `>= 0.4 °C`, and no
  mold/carbon-filter/pre-dark/thermal override is active:
  - *Low VPD (`vpd_err < 0`, `RH <= rh_upper_ref`, heat source available):*
    holds exhaust low / gently warms toward `temp_band.high - 0.1 °C`
    (`vpd_thermal_headroom_heating`; tent heater engages below
    `band.high - 0.35 °C` and releases at `band.high - 0.15 °C`); defers the
    dehumidifier on mild errors (`abs(vpd_err) <= 0.15 kPa`).
  - *High VPD (`vpd_err > 0`, `RH` in `[target_rh.low, rh_upper_ref]`,
    `can_vent_cool`, non-drying intake, `T_tent > band.low + 0.25 °C`):*
    gently vents cool, non-drying intake toward `temp_band.low + 0.1 °C`
    (`vpd_thermal_headroom_cooling`); defers the humidifier on mild errors
    (`vpd_err <= 0.15 kPa` while exhaust is unheld).
- **Drying 60/60 equilibrium effort check:** Drying equilibrium counts hours in
  the **55–62% RH** band without active moisture intervention. Active drying
  exhaust (`desired_exhaust > min_exhaust + 10%` or `pi_integral > 2.0` while
  `need_drying` or `mold_approach_excess > 0.0`) counts as intervention; brief
  interventions pause accumulation (and decay `1×` linearly on calm ticks) up
  to **15 min** (`900 s`) before resetting, while `RH > 64%` resets immediately.

---

## 4. Exhaust Decision Cascade

`_select_exhaust_setpoint` in `engine/exhaust_and_air.py` evaluates branches in
strict top-to-bottom order. `effective_fan_cap` equals `max_exhaust` on any
`P0`/`P1` safety override (`thermal_shutoff_active`, `high_temp_override`,
`mold_risk`, `missing_temp_failsafe`), and `comfort_max_exhaust` (clamped by
`quiet_max_fan_pct` during quiet hours) otherwise.

```mermaid
flowchart TD
    E0{"P0: thermal_shutoff_active (>= 43 C latched)?"} -- "Yes" --> R0["max_exhaust · P0 · emergency_thermal_purge"]
    E0 -- "No" --> E1{"P1: mold_risk (condensation or RH > max, -1.5% release) AND can_vent_dry?"}
    E1 -- "Yes" --> R1["graduated P1 target (full max_exhaust on condensation / >= +3% RH) · P1 · mold_guard_purge"]
    E1 -- "No" --> E2{"P1: high_temp_override (> 31 C, -0.5 C release) AND (proportional > 0 OR can_vent_cool)?"}
    E2 -- "Yes" --> R2["proportional_exhaust (or max_exhaust if P = 0) · P1 · passive_exhaust_*"]
    E2 -- "No" --> E3{"P1: missing_temp_failsafe (canopy temp lost)?"}
    E3 -- "Yes" --> R3["max(failsafe_floor 60%, proportional_exhaust) · P1 · missing_temp_failsafe_exhaust"]
    E3 -- "No" --> E4{"P2: pre_dark_purge_active (predicted night RH > night RH ceiling)?"}
    E4 -- "Yes" --> R4["max(scaled purge_floor min..70%, proportional_exhaust) · P2 · pre_dark_purge"]
    E4 -- "No" --> E5{"P3: retain_heat_or_moisture?"}
    E5 -- "Yes" --> R5["min_exhaust · P3 · retain_heat_or_moisture"]
    E5 -- "No" --> E6{"P3: proportional > 0?"}
    E6 -- "Yes" --> R6["proportional_exhaust (up to balance_cap) · P3 · balanced_* / passive_exhaust_* / vpd_thermal_headroom_cooling"]
    E6 -- "No" --> R7["in-band decaying PI coast-down or min_exhaust · P3 · odor_baseline"]
```

Cascade nuances worth remembering:

- **Pre-dark purge scaling:** Within `pre_dark_purge_minutes` (**20 min**
  default) before lights-off, constant-AH projection estimates night RH at
  `night_temp_c.midpoint`. Purge is skipped when `control_temperature` is
  disabled, when `T_tent < day_temp_c.low - 0.3 °C`, or when
  `predicted_night_rh` stays at or below the night RH ceiling
  (`min(target_rh_pct.high, effective_max_rh_pct)` in RH modes, the
  Leaf-VPD-derived night RH bound in 24h VPD-only mode, or
  `effective_max_rh_pct` otherwise). Otherwise, humidification is blocked and
  the dry-exhaust purge floor scales linearly from `min_exhaust` to **70%**
  over **0–10%** predicted RH excess (capped by `effective_fan_cap` so quiet
  hours are respected).
- **Manual hold awareness:** When a `P2`/`P3` exhaust actuator is manually held
  below `desired_exhaust - 1.0%`, `hold_constrained` is raised so cooling/drying
  authority escalates immediately to tent appliances and the Lung Room without
  breaking the user's manual fan hold.

---

## 5. Appliance Staging, Latches & Lung-Room Interlocks

Active appliances only engage after passive airflow is either ineffective,
constrained by a conflict/hold, or approaching saturation. All `P2–P4` binary
and dual-mode appliances honor **180 s** min-on / min-off cycle guards
(`DEFAULT_MIN_CYCLE_ON_SECONDS` / `DEFAULT_MIN_CYCLE_OFF_SECONDS`); `P0`/`P1`
commands and empty-tank shutoffs (`< 2.5 W` after **90 s** settle,
`DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS`) bypass cycle guards immediately.

```mermaid
flowchart LR
    subgraph TENT ["Tent Appliance Staging (engine/appliances.py + cycle_guards.py)"]
        COOL["Cooler: cooling_authority_used_up OR dry_cooling_constrained OR exhaust >= 85% cap (or latent dehum if dehum heat-trapped & T >= band.low + 0.5 C) · latch until T <= midpoint"]
        HEAT["Heater: need_heating unless deferred by warm intake (T_lung >= band.low + 0.5 C, exhaust < 75% cap, temp_err > -1.5 C) or sunrise hold; also gentle VPD warming · latch until T >= midpoint"]
        DEHUM["Dehumidifier: drying_authority_used_up OR exhaust_retaining OR hot_intake_drying_constrained OR exhaust >= 75% cap · blocked by heat-trap if high_temp_override or T + 1.5 C > ceiling without mitigation · latch until VPD/RH midpoint"]
        HUM["Humidifier: need_humidifying · blocked by mold/filter-cap/pre-dark/drying/VPD-cool · OFF if exhaust > hum_off_cap = max(min+35%, 65% cap), ON <= hum_off_cap - 5% (floor min+15%) · latch until VPD/RH midpoint"]
        CO2["CO2 fresh-air boost: canopy CO2 < 400 ppm (lights on) or > 1200 ppm (any time) -> up to 50% P3 room ventilation"]
    end

    subgraph ROOM ["Coupled Lung Room & Multi-Tent Arbiter (engine/lung_demand.py + arbiter.py)"]
        LD["Demand staging: cool/dehum latched · dynamic pre-cooling (-0.5 C / 10 min, max -4.0 C, learned gain, dew-point floored) · room heat if no tent heater or err <= -1.0 C · room hum if no tent hum, blocked, vpd_err >= 0.20, or rh_def >= 6%"]
        RH["AH-projected room RH targets: dehum <= max_room_rh - 5%, hum <= max_room_rh - 3%"]
        REC["HRV/ERV outdoor feasibility: HRV 88%/0%, ERV 82%/58%, residual >= 1.5 C delta, -5 C frost shutoff, opt-in >= 10 C summer bypass"]
        ARB["Multi-tent arbitration: P1 > P3, thermal error tiebreak >= 0.5 C, min cool / max heat setpoints, cold-outdoor deferral or 60%-span mid_vent_cap during heating, 180 s room cycle guards"]
        LD --> RH --> REC --> ARB
    end

    TENT --> ROOM
```

Verified threshold table:

| Appliance / Lever | Engage / Boost Condition | Block / Defer / Release Condition |
| --- | --- | --- |
| **Tent Cooler** | `cooling_authority_used_up`, `dry_cooling_constrained`, or `desired_exhaust >= 85%` of `effective_fan_cap`; fallback latent dehum (`active_cooling_dehumidify`) when in-tent dehum is heat-trapped and `T_tent >= band.low + 0.5 °C` (`>= 18.0 °C` when temp uncontrolled) | Sunset hold (`30 min`, bypassed if `temp_err > 2.5 °C` or `P0`/`P1`); latched ON until `T_tent <= temp_band.midpoint`; mutual exclusion vs. Heater |
| **Tent Heater** | `need_heating` (not deferred), or in-band VPD headroom (`vpd_headroom_warm` without warm intake: engages `< band.high - 0.35 °C`, releases at `band.high - 0.15 °C`) | Deferred by warm Lung-Room intake when `T_lung >= band.low + 0.5 °C`, exhaust active and unheld, `desired_exhaust < 75%` cap, and `temp_err > -1.5 °C`; sunrise hold (`sunrise_ramp + 10 min` + warmup EMA, bypassed at `< -3.0 °C` or `< night.low - 1.0 °C`); blocked by `pre_dark_purge_active`, `want_cooler`, `P0`/`P1` heat; latched ON until `T_tent >= temp_band.midpoint` |
| **Tent Dehumidifier** | `drying_authority_used_up`, `exhaust_retaining`, `hot_intake_drying_constrained`, or `desired_exhaust >= 75%` of `effective_fan_cap` | **Heat-trap guard:** blocked when non-mold and (`high_temp_override` or `T_tent + 1.5 °C > ceiling`, where `ceiling = band.high + 0.8 °C` when temp-controlled or `thermal_dim_start_c` otherwise), unless mitigated (non-`P0`/`P1` only) by `need_heating`, spare cool exhaust `< 65%` cap, or `< 30 min` post-lights-off; deferred on mild `abs(vpd_err) <= 0.15 kPa` VPD warming headroom; blocked on `P0` shutoff; latched ON until crossing Leaf-VPD or RH midpoint |
| **Tent Humidifier** | `need_humidifying` (not deferred by mild `vpd_err <= 0.15 kPa` VPD cooling headroom) | Blocked by `mold_risk`, `akf_ceiling_hit` (`68%` default), the `-2.0% RH` pre-ceiling / `mold_approach_excess > 0` guard, `pre_dark_humidity_risk`, `need_drying`, `want_dehum`, `P0` shutoff. **Exhaust interlock:** suspends above `hum_off_cap = max(min_exhaust + 35%, effective_fan_cap * 0.65)`; re-enables at `<= max(min_exhaust + 15%, hum_off_cap - 5%)` (`5%` hysteresis). Latched ON until crossing Leaf-VPD or RH midpoint |
| **Canopy Circulation** | Baseline `min_circulation_pct` (`30%` default; `20%` anti-stagnation floor when humid in flower/drying with `-1.5%` RH release hysteresis, or on `mold_risk`); opt-in `P3` **Canopy breeze variation** (unipolar **`+0` to `+15%`** across `[base, min(comfort_max_circ, base + 15%)]`, `6 min` deterministic sine wave quantized to `5%` steps on non-binary fans only); proportional `P3` stratification mixing boost (`+15..+30 pp` in `5%` steps on `\|ΔT\| > 3.0 °C` or `\|ΔRH\| > 10.0%`, releasing at `<= 2.5 °C` / `<= 8.0%`); boosts to `comfort_max_circ` on `RH > target_rh.high + 3%` (`-2%` release hysteresis; `> effective_max_rh - 2%` in non-RH modes) or exhausted cooling authority with `temp_err >= 1.0 °C` (`< 0.5 °C` release, `heat_spike_canopy_boost`); graduated `45%..100%` on mild RH-only `P1` mold (`< +2.0% RH`) and full `raw_max_circ` on condensation, `>= +2.0% RH` mold breach, or `high_temp_override` | Drying anti-case-hardening locks to `drying_circulation_pct` (**25%**, quiet-capped unless `mold_risk`, which enforces the **20%** floor); binary `switch.*` fans never duty-cycle for breeze variation |
| **P3 Heat-Limited Light Trim** | Opt-in (`heat_limited_light_max_cut_pct` `0–20%`, default `0%`); ramps down `<= 2%/tick` (scaled by `dt`) when `cooling_authority_used_up` and `temp_err >= 0.8 °C` | Holds in `(0, 0.8 °C)`, releases `2%/tick` at `temp_err <= 0 °C`; never overrides `P0`/`P1` light protection or inspection dim; freezes `PPFD_TARGET` closed loop |
| **CO₂ Fresh-Air Boost** | Active HRV/ERV fresh-air boost: lights-on `< 400 ppm` or any-time `> 1200 ppm` → up to `50%` `P3` room ventilation | Yields to window-open, room mold breach, cold-outdoor guard, humidification throttle, and room quiet-hours ceiling |
| **Lung-Room Assist & Arbiter** | **P0 fire short-circuit** (`fire_shutdown_active`, evaluated before `if not active:` and `if window_open:`): cuts all room HRV/ERV ventilation, extract fans, and room climate appliances OFF while holding `SHADING_COVER` in place. Normal assist: cool/dehum assist latched until tent recovers or room hits target; dynamic pre-cooling steps `-0.5 °C / 10 min` (max `-4.0 °C`, triggered at `temp_err >= 0.3 °C` while saturated, tuned by learned `room_to_tent_gain` EMA `[0.30, 1.00]`, freezing deeper steps when cooler is at capacity or shows no tent cooling benefit, floored by `min_room_temp_c` & `2.5 °C` dew-point spread); room heat staged behind tent heater (`temp_err <= -1.0 °C`); room hum staged behind tent hum (blocked, `vpd_err >= 0.20`, or `rh_deficit >= 6%`); shading closes on `req_cool` and outdoor `>= 24 °C` (outside quiet hours) | Window open pauses non-fire room appliances (`P2`); cold-outdoor guard (`-5 °C` deep-frost shutoff for HRV/ERV; unheated chill margin `1.5 °C`); room-wide heating defers cold unrecovered outdoor drying (with room dehum) or caps at `mid_vent_cap` (`min_vent + 60% * (max_vent - min_vent)`) without dehum, bypassed on `P1` safety/mold; `180 s` room cycle guards on separate & dual-mode climate entities |

---

## 6. `P0`–`P4` Safety Priority Stack

Lower numerical `PriorityTier` values strictly dominate higher ones across the
engine, Lung-Room arbiter, and dispatch layer (`engine/models.py`). A lower tier
can never override a higher tier.

```mermaid
flowchart TD
    P0["P0 · Life & Flood Safety (0): fire shutdown (EMERGENCY_FIRE_SHUTDOWN > leak > thermal; ALL electrical & air-moving loads OFF incl. exhaust, circulation, irrigation & Lung-Room ventilation, SHADING_COVER held, manual admin ack), leak lockout (valves OFF, inspection OFF), irrigation pulse watchdog, critical thermal light shutoff (>= 43 C, 3 C hyst -> < 40 C), max exhaust purge, heater/dehum/hum OFF · bypasses Standby, Curing, Advisor, tending, cycle guards, holds, AND exclusions (OFF cutoffs)"]
    P1["P1 · Crop & Mold Guard (1): botrytis/carbon-filter mold ceiling, Lung-Room mold breach (100% HRV/ERV), thermal light dimming (> 31 C), canopy temp-loss fail-safe (70% dim cap / 60% exhaust floor), flowering dark-period leak guard, irrigation daily-cap, ΔVWC & offline leak-sensor watchdogs, curing jar burp (>= 64%) · bypasses quiet hours, cycle guards, and manual holds (clears hold on dispatch)"]
    P2["P2 · Equipment & Filter Guard (2): psychrometric pre-dark purge, tending / maintenance / window-open pauses, empty-tank shutoff (< 2.5 W after 90 s), actuator power faults, PPFD occlusion, empty-reservoir/dry-run & VWC-sensor-unavailable irrigation guards, inspection light · bypasses dispatch backoff & rate-limit escalation, honors manual holds & cycle guards (except empty-tank)"]
    P3["P3 · Agronomic Target (3): VPD/RH/Temp PI exhaust, conflict balancing, tent & room heating/cooling/humidifying/dehumidifying, opt-in P3 light trim, HRV/ERV CO2 fresh-air boost, curing over-dry hint (< 55%) · honors quiet hours, cycle guards, holds, and exclusions"]
    P4["P4 · Comfort & Efficiency (4): standby monitoring, quiet-hours room appliance pause, optional Lung-Room odor negative-pressure baseline (+5..+20% extract surplus in Flower/Drying) · yields to all active control and safety tiers"]

    P0 --> P1 --> P2 --> P3 --> P4
```

---

## 7. Command Deduplication & Dispatch Pipeline

`coordinator/dispatch.py` (`async_dispatch_tick_commands`) and
`adapters/base.py` (`HardwareAdapter.async_apply`) guarantee that shared
hardware never receives conflicting writes in the same tick and that manual user
interventions are respected safely.

```mermaid
flowchart TD
    IN["TickResult.commands + irrigation_runtimes"] --> DEDUP["Deduplicate shared watched_entity_ids via command_rank: P0/P1 first, then ON > OFF, then priority"]
    DEDUP --> ORDER["4-wave dispatch order: 1. P0/P1 irrigation -> 2. P0/P1 tent -> 3. P2-P4 tent -> 4. P2-P4 irrigation"]
    ORDER --> EXCL{"Excluded actuator?"}
    EXCL -- "Yes & NOT P0 OFF cutoff" --> SKIP_E["Skip (actuator_excluded)"]
    EXCL -- "No (or P0 OFF cutoff)" --> HOLD{"Manual hold active?"}
    HOLD -- "Yes & NOT P0/P1" --> SKIP_H["Skip (manual_hold_active)"]
    HOLD -- "No (or P0/P1)" --> CONV{"Live state already converged?"}
    CONV -- "Yes" --> COAL_C["Coalesce (already_converged), clear failure state"]
    CONV -- "No" --> BACK{"In failure backoff (30 s..120 s)?"}
    BACK -- "Yes & same ON/OFF, same preset, P3/P4" --> COAL_B["Coalesce (dispatch_backoff)"]
    BACK -- "No" --> HYST{"Coarse-step fan within Schmitt hysteresis band?"}
    HYST -- "Yes & P2-P4, converged with last cmd, outer mode/power live" --> COAL_H["Coalesce (step_hysteresis), keep _last_applied_command"]
    HYST -- "No" --> RATE{"Within 30 s min_command_interval?"}
    RATE -- "Yes & P2-P4, same ON/OFF, same preset, no P2 shift" --> COAL_R["Coalesce (rate_limited)"]
    RATE -- "No" --> SEND["Dispatch HA service call (15 s timeout) with tracked Context ID + 15 s echo window"]
    SEND --> POST["Sync sibling adapters + update activity debouncer (10% continuous delta) + clear hold if P0/P1 succeeded"]
```

Key dispatch and override mechanics:

- **Shared-entity ranking (`command_rank`):** Returns
  `(int(priority) for P0/P1 active ON or non-idle OFF cutoffs else 10, 0 if turn_on else 1, int(priority))`
  (lowest tuple wins). This ensures `P0`/`P1` safety cutoffs and emergencies
  always win over normal commands, while at `P2–P4` (and idle `OFF`s) an active
  `ON` command beats an idle `OFF` on a dual-role entity (for example a shared
  heater/cooler `climate.*` entity). After dispatch, `sync_sibling_command`
  aligns `_last_applied_command` on every sibling adapter watching the same
  entity (and clears sibling manual holds on `P0`/`P1` emergency dispatch) so
  convergence and fault checks stay consistent; `rate_limited` and
  `step_hysteresis` coalesced skips intentionally leave `_last_applied_command`
  untouched on both the adapter and its shared-entity siblings.
- **Manual override tracking (`adapters/override.py`):** Every outgoing service
  call carries a fresh Home Assistant `Context` ID (tracked in a 256-entry FIFO
  queue with a **5 min** TTL, matching both `ctx.id` and `ctx.parent_id`) and
  opens a **15 s** echo-suppression window (`DEFAULT_ECHO_SUPPRESSION_SECONDS`;
  post-setup settle is also **15 s**). External state/control-attribute changes
  outside those windows place only that actuator on a timed manual hold
  (`30 min` default). `StartupGraceTracker` (**90 s** after
  `EVENT_HOMEASSISTANT_STARTED` or entry reload) suppresses transient boot
  fault/repair alarms without pausing safety control.
- **Non-Autopilot irrigation safety:** In **Standby**,
  `select_winning_irrigation_commands` still dispatches explicit manual *Water
  Now* pulses, pulse-end shutoffs (so valves never stick open), and `P0`/`P1`
  or lockout safety cutoffs. In read-only **Advisor** mode, manual pulses are
  never dispatched; only pulse-end shutoffs and `P0`/`P1` or lockout safety
  cutoffs dispatch.

---

## 8. Where to Look When Surprised

| Symptom | First Files & Functions to Inspect | Likely `reason_key` / Counter / Flag |
| --- | --- | --- |
| All loads locked off with red `P0` fire shutdown banner | `engine/controller.py` (`_evaluate_fire_shutdown_tick`), `engine/arbiter.py` (`_build_fire_shutdown_result`), `engine/arbiter_commands.py` (`build_fire_shutdown_commands`), `coordinator/fire_shutdown.py` (`inspect_fire_shutdown_state`, `async_acknowledge_fire_shutdown`) | `emergency_fire_shutdown`, `locked_fire`, `fire_detector_still_active`, `fire_detector_unavailable_ack_blocked` |
| Exhaust stays at baseline even though tent is warm or humid | `engine/climate_needs.py` (`evaluate_climate_needs`), `engine/exhaust_and_air.py` (`compute_exhaust_plan`), `engine/psychrometrics.py` (`evaluate_ventilation_feasibility`) | `retain_heat_or_moisture`, `can_vent_cool=False`, `can_vent_dry=False`, `vpd_headroom_warm`, `exhaust_held` |
| Exhaust fan won't go above ~45% (or room ventilation stays low) | `engine/exhaust_and_air.py` (`compute_exhaust_plan`, `_compute_exhaust_limit`), `engine/arbiter_commands.py` (`build_ventilation_commands`) | Quiet hours (`comfort_max_exhaust`, `arbiter_quiet_hours_cap`), `balanced_exhaust_*`, `mid_vent_cap` (`60%` of `[min, max]` span on cold-outdoor heating conflict), or user `LimitInfo` (`limited_actuators`, `limit_binding_seconds`) |
| Tent heater won't turn on even though tent is below target | `engine/climate_needs.py` (`transition_feedforward_suppression`), `engine/appliances.py` (`compute_tent_appliance_plan`) | Sunrise hold (`suppress_heater`, `lamp_warmup_rise_c`), warm Lung-Room deferral (`passive_exhaust_heating`), `pre_dark_purge_active`, `min_off_cycle_guard` |
| Tent cooler won't turn on immediately when warm | `engine/climate_needs.py` (`transition_feedforward_suppression`), `engine/appliances.py` (`compute_tent_appliance_plan`), `engine/exhaust_and_air.py` (`update_exhaust_saturation`) | Sunset 30-min hold (`suppress_cooler`), exhaust `< 85%` cap & `< 180 s` at `>= 95%` (`climate_loop.exhaust_saturated_seconds`), `min_off_cycle_guard` |
| Dehumidifier stays off while tent is humid | `engine/appliances.py` (`_is_dehum_heat_mitigated`, `compute_tent_appliance_plan`) | `dehumidifier_heat_trap_guard` (`high_temp_override` or `T + 1.5 > ceiling`), `dehumidifier_tank_empty_or_idle`, `vpd_headroom_warm` (`abs(vpd_err) <= 0.15 kPa`), exhaust `< 75%` cap |
| Humidifier turns off while VPD is still high | `engine/appliances.py` (`compute_tent_appliance_plan`) | `humidifier_suspended_for_exhaust` (`desired_exhaust > hum_off_cap`), `pre_dark_purge`, `akf_ceiling_hit`, `humidifier_tank_empty_or_idle`, `vpd_headroom_cool` |
| Appliance stays ON even after tent returned inside band | `engine/appliances.py` (`compute_tent_appliance_plan`), `engine/cycle_guards.py` (`guarded_binary_command`, `guard_opposing_room_commands`, `guard_shared_climate_command`) | Midpoint hysteresis latch (`climate_loop.{cooler,heater,dehumidifier,humidifier}_latched`, `climate_loop.lung_{cool,dehum}_assist_latched`) or `min_on_cycle_guard` (`180 s`) |
| Grow light dimmed unexpectedly | `engine/lighting.py` (`evaluate_light_schedule`), `engine/appliances.py` (`compute_heat_limited_light_cut`, `apply_heat_limited_light_dimming`) | `thermal_light_dimming` (`P1 > 31 °C`, event `high_temperature_dimming`), `missing_temp_light_derating` (`P1 70%`, event `canopy_temp_sensor_missing`), `heat_limited_light_dimming` (`P3`, `climate_loop.heat_limited_light_cut_pct`), `inspection_light_dim` |
| Inspection light or camera snapshot refused | `engine/controller.py` (`_build_tick_context`), `engine/photoperiod.py` (`is_manual_inspection_light_active`), `coordinator/__init__.py` (`camera_capture_block_key`) | `dark_period_light_leak_guard`, `dark_period_flowering_snapshot_blocked`, `dark_period_snapshot_blocked`, `water_leak_detected`, `critical_over_temperature`, Standby |
| Command planned in engine but hardware did not move | `coordinator/dispatch.py`, `adapters/base.py` (`async_apply`), `adapters/override.py` | `actuator_excluded`, `manual_hold_active`, `already_converged`, `step_hysteresis` (coarse-stepped fans `5–50%` step), `rate_limited` (`30 s`), `dispatch_backoff`, `OperatingMode.ADVISOR` / `STANDBY` |
| Lung Room chooses unexpected direction with 2+ tents | `engine/arbiter.py` (`_resolve_thermal_demands`, `_resolve_opposing_demands`), `engine/arbiter_commands.py` (`build_ventilation_commands`) | Strict `PriorityTier` (`P1 > P3`), same-tier thermal error tiebreak (`>= 0.5 °C`), `PHASE_SENSITIVITY_RANK` (`Drying > Late Flower > … > Propagation`), `window_open_paused` |
| Status shows `OUT_OF_RANGE` vs. active Lung-Room assist | `engine/tick_status.py` (`resolve_headline_status`), `engine/lung_reconcile.py` (`reconcile_lung_room_assist`), `engine/capacity.py` (`reconcile_lung_assist_capacity`) | Room actuator paused/held/unavailable, `window_open_paused`, `arbiter_room_ventilation_boost` not active, or `room_assist:*` sustained `>= 30 min` (`capacity_states`) |
| Actuator shows **At capacity** or **Short-cycling / oversized** | `engine/capacity.py` (`evaluate_capacity_diagnostics`, `is_appliance_oversized`, `is_exhaust_oversized`) | Binary appliance continuous ON `>= 30 min` (`saturation_active_seconds`), exhaust `>= 95%` for `180 s` without user cap, `PPFD_TARGET` at `100%` below target, `min_on_cycle_guard` overshoot, or `>= 168 h` short-cycling / `>= 90%` min-pinned exhaust |
| Live manual action hint appears or auto-cools down | `engine/action_hints.py` (`compute_action_hints`, `apply_irrigation_action_hints`, `apply_action_hint_snooze`) | `action_hints.pending_seconds` (`600 s` persistence, `120 s` for tank), `action_hints.snoozed_until` (`2 h` manual snooze or `6 h` cooldown after `30 min` without error improvement), `action_hints.dismissed_codes` (auto-rearms when condition clears), dark-period guard blocking `open_tent_door_brief` |
| Drying 60/60 equilibrium hours stopped or reset | `engine/climate_plan.py` (`exhaust_active_drying`), `engine/counters.py` (`update_counters`, `drying_equilibrium_state`) | `active_moisture_intervention` (`drying_intervention_seconds` pauses up to `900 s` before reset; `RH > 64%` resets immediately) |

---

## 9. Extension Checklist

Before adding or modifying a control rule, threshold, or actuator coupling:

1. **Preserve the pure-engine boundary:** Put all physics, staging, and
   arbitration inside `engine/` and `const.py` with zero `homeassistant`,
   `asyncio`, `datetime.now()`, or `time.monotonic()` imports. Pass time and
   inputs via `TickSnapshot`.
2. **Never weaken safety tiers:** Keep `P0` > `P1` > `P2` > `P3` > `P4` intact,
   keep flowering dark-period light/camera guards enforced in both the engine
   and user actions, and verify new rules cannot block `P0`/`P1` overrides or
   clear `P0` lockouts silently.
3. **Keep complexity and typing tight:** Functions must stay within Ruff
   `C901 <= 15` (extract cohesive pure helpers when needed) and pass
   `mypy --strict` across `custom_components`, `tests`, and `tools`.
4. **Version persisted state & config changes:**
   - New fields on `PersistentCounters` / `StoredGrowboxState` → bump
     `STORAGE_MINOR_VERSION` and add a migration in `persistence/store.py` +
     `persistence/codec/`.
   - New config/options/subentry keys → bump `CONFIG_ENTRY_MINOR_VERSION` and
     extend `persistence/migration.py`.
5. **Update translations and UI copy:** Any new `reason_key`, `SafetyEvent`
   `message_key`, status, or option requires synced entries in `strings.json`,
   `translations/{en,de}.json`, and `locale/{en,de}.json` (plus
   `locale/field_guide/{en,de}.json` for Field Guide copy), followed by
   `make i18n-sync` and `npm run build` (or `make sync`).
6. **Prove it in tests and the simulator:**
   - Add focused unit tests in `tests/components/kraut_control/` that fail
     without the change and maintain `>= 99.5%` statement + branch coverage.
   - Exercise closed-loop dynamics in `tools/simulate_climate.py`
     (`make simulate`) to catch hunting, windup, or multi-tent fighting.
7. **Keep this document fresh:** Whenever a threshold, priority rule, latch,
   or dispatch guard changes, update the matching diagram and table in this file
   in the same commit.
