# Coupled Climate Conflict Resolution & UX Transparency — Action Plan

> **Parent specifications:** [MASTER_PLAN.md](./MASTER_PLAN.md) ·
> [UI_STYLE_GUIDE.md](../UI_STYLE_GUIDE.md) ·
> [PHASES_AND_VPD.md](../../PHASES_AND_VPD.md) ·
> [AGENTS.md](../../../AGENTS.md)
> **Working branch:** `feat/climate-conflict-resolution`
> **Status:** `Implemented` — all 4 slices implemented and validated on `feat/climate-conflict-resolution`
> **Design decision:** **Option 1 (Zero-Config Automatic Psychrometric Balance)** —
> no extra `select` entity clutter; existing `day_temp_offset`, `night_temp_offset`,
> `vpd_offset`, and custom `phase_recipe` target bands naturally bias the `P3`
> trade-off curve while `P0` / `P1` safety tiers remain unconditional.

---

## 1. Motivation & Root-Cause Summary

Real-world indoor kraut grows regularly encounter coupled thermodynamic
trade-offs across **Growbox ↔ Lung Room ↔ Outdoor air** where a single actuator
moves temperature and humidity in competing directions. A full audit of the
`2 × 2` `(Temperature × Moisture/VPD)` matrix across day/night periods and
multi-tent Lung Rooms identified five coupled issues (`A`–`E`):

1. **Case A — Warm & Dry (`need_cooling` + `need_humidifying`):**
   - **Tent exhaust crushes VPD:** `_compute_exhaust_plan` (`engine/climate_plan.py`)
     currently gives `P3` cooling `100%` authority (`KP_TEMP = 16.0` plus up to
     `+40%` PI integral windup) whenever `can_vent_cool` is true, ignoring
     `vpd_err > 0` even when Lung-Room intake air is bone-dry (`can_vent_dry = True`).
     Even a harmless `+0.8 °C` LED temperature overshoot winds exhaust to
     `80–100%`, flushing internal moisture out of the tent and spiking Leaf VPD
     into stomatal-closure territory (`1.8–2.2 kPa`).
   - **Premature tent humidifier cutoff + misleading `"idle"` reason:** An
     in-tent humidifier is cut off hard at `desired_exhaust > min_exhaust + 15%`
     (losing both moisture and `-0.5 to -1.5 °C` latent evaporative cooling) and
     labeled `"idle"` (*"target band reached"* / *"Zielband erreicht"*).
   - **Asymmetric Lung-Room response:** `req_cool` waits until `cooling_saturated`
     (`T_tent <= T_lung + 1.2 °C`), leaving closed-loop `room_climate` (AC) and
     `shading_covers` idle while dry room air strips tent humidity. Meanwhile,
     room ventilation (KWL/HRV/fans) switches binarily from `min_vent` (`P3`) to
     `max_vent` (`P1` `high_temp_override` at `> 31 °C`) with no balanced middle
     ground when no room AC is installed.
2. **Case B — Cold & Humid (`need_heating` + `need_drying`):**
   - **Exhaust + dehumidifier deadlock:** `retain_heat_or_moisture` pins exhaust
     at `min_exhaust` whenever `need_heating and not mold_risk`, while
     `want_dehum` requires `desired_exhaust >= effective_fan_cap * 0.75` whenever
     `can_vent_dry` is true — leaving *both* exhaust drying and the compressor
     dehumidifier off until `P1` `mold_risk`, even though a compressor
     dehumidifier (`sensible_heat_factor = 1.35`) **warms and dries**
     simultaneously, and even when no heater is configured at all.
   - **Silent PI windup during `retain_heat_or_moisture`:** `pi_integral`
     accumulates moisture error in the background while `_select_exhaust_setpoint`
     clamps exhaust to `min_exhaust`, causing a sudden fan jump and oscillation
     at `temp_band.low`.
   - **Warm Lung Room locked out at night:** `retain_heat_or_moisture` assumes
     exhaust always cools the tent, throttling airflow to `min_exhaust` even
     when a dark tent has cooled *below* a warmer, drier living room
     (`feasibility.can_heat_target == True`).
   - **Unrecovered Lung-Room ventilation vs. heating:** With
     `VentilationRecoveryType.NONE`, `req_dehum` boosts room ventilation to
     `max_vent` against active `req_heat` whenever `T_room > min_room_temp_c`.
3. **Case C — Warm & Humid (`need_cooling` + `need_drying`):**
   - **Unwired `dehumidifier_heat_trap_guard` reason:** When `dehum_heat_blocked`
     suppresses an in-tent compressor dehumidifier to prevent overheating, the
     OFF command currently reports `"idle"` instead of the already-translated
     `dehumidifier_heat_trap_guard` key.
   - **Hot, dry Lung-Room intake (`can_dehumidify_target` + `can_heat_target`):**
     In `P3` (below `P1` `mold_risk`), full-speed drying exhaust from a hotter
     attic/room (`T_lung > T_tent + 0.5 °C`) pulls sensible heat into an already
     over-warm tent without weighing thermal vs. moisture penalties.
4. **Case D — False Nighttime Transpiration-VPD Conflict (`not is_lights_on`):**
   - [PHASES_AND_VPD.md](../../PHASES_AND_VPD.md) documents that target Leaf-VPD
     bands apply to the active lights-on transpiration period (and `24/7`
     `DRYING` surface VPD), while closed nighttime stomata rely on
     `target_rh_pct`, dew-point spread, and hard RH ceilings.
   - `climate_plan.py` and `compute_stability_breakdown` (`engine/tick_status.py`)
     currently enforce `target_leaf_vpd_kpa` during dark hours too. In cool
     *Late Flower* nights (`19.0 °C`, `45% RH` — dead-center of `18–20 °C` and
     `42–48% RH`), physical VPD is `1.21 kPa < 1.30 kPa`, triggering all-night
     dehumidification below `42% RH` and limiting the 24h reference simulator to
     `52 / 1440` `optimal` minutes.
5. **Case E — Multi-Tent Shared Lung-Room Attribution & Setup Advisor Blind Spot:**
   - When Tent A (*Veg*, too dry) loses shared Lung-Room arbitration to Tent B
     (*Late Flower / Drying*, mold-sensitive drying/vent boost), Tent A falls
     back to generic `out_of_range_too_dry` without naming the higher-priority
     sibling tent reservation.
   - `UnmetDemandCounters` currently counts `unmet_humidify_hours` only when
     `not actual_hum_on`. A humidifier running nonstop at `100%` capacity while
     VPD stays far above target logs `0.0 h` unmet demand, causing Setup Advisor
     to report *"Your current hardware covers your environment well — no upgrade
     needed ✓"* (`advisor.ui.all_good`).

---

## 2. Architectural Guardrails & Non-Goals

- **Why live psychrometrics instead of historical black-box learning in the 30s loop:**
  - `engine/` must remain a pure, clock-free function `TickSnapshot -> TickResult`
    ([AGENTS.md](../../../AGENTS.md) Invariant #2). Online regression over past
    fan/sensor trajectories is vulnerable to unmodeled disturbances (door/window
    openings, watering pulses, cloud cover, empty tanks, canopy LAI growth) and
    violates KrautControl's zero-black-box control guarantee.
  - Live Tent + Lung-Room (+ optional Outdoor) sensors already provide exact
    temperature and absolute humidity (`g/m³`), allowing analytical evaluation
    of mixing direction and authority in real time.
  - Historical runtime accumulation belongs in **`PersistentCounters` → Setup
    Advisor** (72h warmup-gated hardware bottleneck diagnosis).
- **Non-negotiable `P0`–`P4` safety hierarchy (Invariant #3):**
  - Every trade-off / compromise in this plan operates strictly inside **`P3`
    (`PriorityTier.P3_AGRONOMIC_TARGET`)**.
  - **`P0`** (`leak_detected`, `thermal_critical_shutoff_c >= 43 °C`) and **`P1`**
    (`mold_risk`, `room_mold_breach`, `high_temp_override > thermal_dim_start_c`,
    `dark_period_light_leak_guard`) immediately preempt all `P3` brakes and
    cycle guards.
- **Recorder hygiene (Invariant #5):**
  - Any new status/conflict metadata on `sensor.<growbox>_status` or
    `sensor.<growbox>_lung_room_status` must be **discrete enum strings or
    booleans** (never per-tick fluctuating floats) so Home Assistant's Recorder
    writes rows only on genuine state/regime transitions.

---

## 3. Progress Tracker

| Slice | Work Package | Status | Target Files |
| --- | --- | --- | --- |
| **Slice 1** | Pure Engine Conflict Matrix (`A`–`E`), Nighttime VPD & Lung-Room Coupling | `[x] Done` | `engine/{models,psychrometrics,climate_plan,lung_demand,arbiter,tick_status}.py`, `tests/components/kraut_control/test_engine_*.py` |
| **Slice 2** | Saturated-Hardware & Conflict Counters + Setup Advisor Bottlenecks | `[x] Done` | `const.py`, `engine/{models,tick_status}.py`, `persistence/{codec,store}.py`, `advisors/setup.py`, `tests/components/kraut_control/test_{setup_advisor,store_and_migration}.py` |
| **Slice 3** | Truthful Reason Keys, Discrete Conflict Status & Dashboard UX | `[x] Done` | `sensor.py`, `coordinator/read_models.py`, `frontend/schemas.py`, `frontend/widgets/{overview,actuators}.py`, `frontend/src/cards/{status,overview}/`, `locale/{en,de}.json`, `strings.json`, `translations/{en,de}.json` |
| **Slice 4** | Field Guide EN/DE Sync, Docs, 24h Simulator Benchmarks & Full Check Gate | `[x] Done` | `docs/PHASES_AND_VPD.md`, `docs/CONTROLS.md`, `docs/guide/{en,de}/`, `locale/field_guide/{en,de}.json`, `tools/simulate_climate.py`, `CHANGELOG.md` |

---

## 4. Detailed Technical Specification by Slice

### Slice 1 — Pure Engine Conflict Matrix (`A`–`E`), Nighttime VPD & Lung-Room Coupling

#### 4.1.1 Nighttime Stomatal VPD Decoupling (Case D)

- Introduce a pure helper `is_vpd_control_active(*, is_lights_on: bool, phase: GrowthPhase, target_vpd: RangeBand | None) -> bool` used identically by `_evaluate_climate_needs` (`engine/climate_plan.py`) and `compute_stability_breakdown` (`engine/tick_status.py`):
  - Returns `True` when `target_vpd is not None` and `(is_lights_on or phase is GrowthPhase.DRYING)`.
  - Returns `False` during dark periods of vegetative/flowering phases (stomata closed).
- When `is_vpd_control_active` is `False`:
  - `vpd_err = 0.0`; moisture demand is driven cleanly by `target_rh_pct` (`rh_tent > target_rh_pct.high` or `mold_risk` for `need_drying`; `rh_tent < target_rh_pct.low` for `need_humidifying`, still gated by `not mold_risk`, `not akf_ceiling_hit`, `not in_pre_dark_purge`).
  - `compute_stability_breakdown` scores moisture via `target_rh_pct.signed_error(rh) * 4.0` (`limiting_factor = "humidity"`) plus `mold_penalty`, eliminating false nighttime VPD penalties when both `night_temp_c` and `target_rh_pct` are inside target.
  - Note: `sensor.<growbox>_leaf_vpd` continues reporting live physical Leaf VPD `24/7` unchanged.

#### 4.1.2 Consistent Agronomic Urgency Weights & Psychrometric Mixing Check (Cases A, B, C)

- Define shared pure penalty helpers (matching `compute_stability_breakdown` weights so control and scoring never disagree):
  - `thermal_urgency = abs(temp_err) * 18.0`
  - `moisture_urgency = abs(vpd_err) * 120.0` (when VPD control active) else `abs(rh_err) * 4.0`
- **Case A (`need_cooling` and `need_humidifying` in `P3`, i.e. `not high_temp_override` and `not thermal_shutoff_active`):**
  - Check whether Lung-Room intake air actually worsens VPD (`intake_dries_tent`):
    - If `feasibility is not None`: compute whether mixing toward `(T_lung, AH_lung)` dries the tent (`feasibility.can_dehumidify_target` and asymptotic Leaf VPD at `(T_lung, RH_lung)` with current leaf delta does not improve VPD, or `AH_lung + ah_deadband < AH_tent`). When `not feasibility.can_dehumidify_target` (cool & humid Lung Room), **no conflict exists** (`alpha = 1.0`, full passive cooling).
    - If `feasibility is None` (no Lung-Room sensors): treat simultaneous `need_cooling and need_humidifying` as `intake_dries_tent = True`.
  - When `intake_dries_tent` is `True`:
    - Compute cooling share $\alpha = \frac{P_{\text{cool}}}{P_{\text{cool}} + P_{\text{dry}}} \in (0.0, 1.0)$ where $P_{\text{cool}} = \text{temp\_err} \cdot 18.0$ and $P_{\text{dry}} = \max(\text{vpd\_err} \cdot 120.0, \text{rh\_deficit} \cdot 4.0)$.
    - Scale proportional cooling gain and cap `P3` exhaust at `balanced_cap = min_exhaust + alpha * (effective_fan_cap - min_exhaust)`.
    - **Anti-windup:** Freeze `pi_integral` accumulation (and decay gently when $\alpha < 0.35$) whenever `desired_exhaust` is clamped by `balanced_cap`, preventing integral windup to `100%` on steady `+0.5–1.5 °C` LED heat.
    - Emit `exhaust_reason = "balanced_exhaust_cooling_vs_humidity"` and `climate_conflict = "cooling_vs_humidifying"` whenever the `P3` dry-cooling cap actively constrains exhaust below unconstrained cooling demand (or when `high_temp_override` preempts `need_humidifying`).
- **Tent Humidifier Interlock & Hysteresis (Case A):**
  - Replace the hard `desired_exhaust <= min_exhaust + 15.0` gate in `climate_plan.py`:
    - Immediately block humidification during `in_pre_dark_purge` (reason `"pre_dark_purge"`), `mold_risk`, `thermal_shutoff_active`, or `want_dehum`.
    - Otherwise allow in-tent humidification (leveraging evaporative cooling) up to `hum_exhaust_off_threshold = max(min_exhaust + 35.0, effective_fan_cap * 0.65)`, with a `5.0%` hysteresis band (`hum_exhaust_on_threshold = hum_exhaust_off_threshold - 5.0`) keyed off whether any non-excluded tent humidifier is currently `is_on`.
    - When `needs.need_humidifying` is `True` and humidification is suppressed solely by high exhaust airflow, emit `reason_key = "humidifier_suspended_for_exhaust"` on the OFF command (never `"idle"`).
- **Case B (`need_heating` and `need_drying` below `P1` `mold_risk`):**
  - **Warm intake check:** `retain_heat_or_moisture` only applies for `need_heating` when Lung-Room air is **not warmer** than the tent (`feasibility is None or not feasibility.can_heat_target`). If `feasibility.can_heat_target` is `True` (e.g. dark tent cooler than living room) and `need_drying and can_vent_dry` holds, allow exhaust to pull warm, dry room air in!
  - **Unblock compressor dehumidifier synergy:** When `need_heating` holds exhaust at `min_exhaust` (`retain_heat_or_moisture`), allow `want_dehum = True` for an available tent dehumidifier (bypassing the `desired_exhaust >= 75%` staging gate because passive venting was intentionally suppressed to retain heat, and compressor waste heat actively assists `need_heating`).
  - **Bare-tent fallback (no heater & no dehumidifier in tent or Lung Room):** If `need_heating and need_drying and can_vent_dry` occurs without *any* configured heating or dehumidifying hardware, balance `P3` exhaust via drying share $\beta = \frac{P_{\text{humid}}}{P_{\text{humid}} + P_{\text{cold}}}$ instead of locking exhaust at `min_exhaust` until `P1` mold breach.
  - **Fix silent PI windup:** Compute whether exhaust is clamped by `retain_heat_or_moisture` *before* advancing `pi_integral` so `pi_integral` never winds up in the background while held at `min_exhaust`.
- **Case C (`need_cooling` and `need_drying`):**
  - Pass an explicit `secondary_blocked_reason="dehumidifier_heat_trap_guard"` into `_MutuallyExclusiveSpec` when `needs.need_drying and dehum_heat_blocked` holds so the tent dehumidifier OFF command truthfully reports `"dehumidifier_heat_trap_guard"` and sets `climate_conflict = "dehumidifying_heat_trap"`.
  - When `need_drying and can_vent_dry` coincides with `need_cooling` **and** hotter Lung-Room air (`feasibility is not None and feasibility.can_heat_target`, i.e. $T_{\text{lung}} > T_{\text{tent}} + 0.5\text{ °C}$) in `P3` (`not mold_risk`), cap `P3` drying exhaust by $\beta = \frac{P_{\text{humid}}}{P_{\text{humid}} + P_{\text{cool}}}$ with reason `"balanced_exhaust_drying_vs_heat"` and `climate_conflict = "drying_vs_hot_intake"` (`P1` `mold_risk` continues to purge at `max_exhaust`).

#### 4.1.3 Coupled Lung-Room Demand, KWL Middle Ground & Multi-Tent Attribution (Cases A, B, E)

- **Early non-drying `req_cool` (`engine/lung_demand.py`):**
  - Trigger `req_cool` when `signals.need_cooling and not room_at_or_below_min_temp` and `(signals.cooling_saturated or signals.dry_cooling_constrained)` (provided `lung_metrics is None or lung_metrics.air_temp_c > target_cool_temp_c + 0.3`). This engages closed-loop `room_climate` (AC) and `shading_covers` (`>= 24 °C` outdoor) before tent humidity is sacrificed.
- **Balanced KWL / Room Ventilation (`lung_demand.py` + `arbiter.py`):**
  - Carry `cooling_vs_humidity_share: float | None` (or explicit balanced `desired_ventilation_pct` + `ventilation_balance_mode`) on `LungRoomDemand`:
    - When `req_cool` and `req_hum` are both active in `P3` and outdoor air is cooler *and* drier (`outdoor_feas.can_cool_target and outdoor_feas.can_dehumidify_target`):
      - In `arbiter.py`, if an active room `cooler_id` (AC) is running (`run_cool and targets.cooler_id is not None`), **prefer closed-room AC cooling**: throttle KWL to `effective_min_vent` (`arbiter_throttle_for_humidification`).
      - If **no room AC** is available (`targets.cooler_id is None`), compute a smooth intermediate KWL target when $\alpha \ge 0.35$:
        `balanced_vent = min_vent + ((alpha - 0.35) / 0.65) * (mid_vent_cap - min_vent)` where `mid_vent_cap = min_vent + 0.6 * (max_vent - min_vent)`, emitting `reason_key = "arbiter_balanced_cool_humidify"` (below $\alpha < 0.35$, hold `min_vent` with `"arbiter_throttle_for_humidification"`).
      - `reconcile_lung_room_assist` recognizes `"arbiter_balanced_cool_humidify"` alongside `"arbiter_room_ventilation_boost"` / `"arbiter_quiet_hours_cap"`.
  - **Cold outdoor vs. active heating without WRG (Case B in Lung Room):**
    - When `cfg.lung_room_ventilation_recovery_type is VentilationRecoveryType.NONE`, `req_heat` and `req_dehum` (non-`room_mold_breach`, `P3`) coincide, and `outdoor_feas.can_cool_target` is true: cap room ventilation to `mid_vent_cap` (or defer to active `dehumidifier_id` when configured in the Lung Room!) so direct cold outdoor air does not fight room heating when a room dehumidifier can dry closed-loop while adding heat.
- **Multi-Tent Sibling Attribution (Case E in `reconcile_lung_room_assist`):**
  - When a growbox remains `ControllerStatus.OUT_OF_RANGE` and `arb.winning_growbox_id` belongs to a *different* growbox whose winning demand opposes or preempts this tent's request (e.g. sibling `DEHUMIDIFYING` / `VENTILATION_BOOST` vs. `out_of_range_too_dry`, or opposing thermal demand), resolve `reason_key = "out_of_range_lung_room_sibling_priority"` and `climate_conflict = "shared_lung_room_priority"`.

---

### Slice 2 — Saturated-Hardware & Conflict Counters + Setup Advisor Bottlenecks

- **Storage & Counter Extension (`STORAGE_MINOR_VERSION`: `9 -> 10`):**
  - Extend `UnmetDemandFlags` and `UnmetDemandCounters` (`engine/models.py`) with backward-compatible `0.0`-defaulted fields serialized in `persistence/codec.py`:
    - `saturated_humidify_hours: float = 0.0` — accumulated when `need_humidifying` persists with substantial deficit (`vpd_err >= 0.20 kPa` when VPD active, or `rh_deficit >= 6.0%`) *even though* tent/room humidification is active (`actual_hum_on` or `hum_assisted`), or when humidification is repeatedly blocked by `cooling_vs_humidifying`.
    - `saturated_cooling_hours: float = 0.0` — accumulated when `need_cooling` persists (`temp_err >= 1.2 °C`) despite active tent/room cooling (`actual_cooler_on` or `cool_assisted`).
    - `heat_humidity_conflict_hours: float = 0.0` — accumulated whenever `climate_conflict == "cooling_vs_humidifying"` is active outside tending/standby.
  - Because `KrautControlStore` uses minor-version bumps with resilient `from_dict()` defaults (`_non_negative_float`), existing user stores upgrade seamlessly without data loss.
- **Setup Advisor Bottleneck Detection (`advisors/setup.py`):**
  - In `_collect_climate_recommendations`:
    - When `cap_by_key["humidification"].tier != TIER_NONE` (humidifier *is* already configured!) and `max(hum_pct, sat_hum_pct, conflict_pct) >= 10.0`:
      - Suppress `room_ok` and `advisor.ui.all_good`.
      - Mark `humidification` as `ADVISOR_STATUS_BOTTLENECK` and emit a dedicated, brand-neutral recommendation `humidifier_at_capacity_or_heat_conflict` (`P3`) explaining the coupled physics and the three practical remedies:
        1. Place/upsize humidification in the **Lung Room** (pre-conditioning intake air instead of fighting tent exhaust).
        2. Reduce sensible heat inside the tent (mount LED drivers outside the tent, shift lights-on to cooler night hours, or lower max light intensity slightly).
        3. Under LED fixtures, consider raising **Day temperature offset** by `+1.0–1.5 °C` so exhaust does not over-ventilate harmless `26–27 °C` canopy warmth.
    - Likewise, when `cap_by_key["cooling"].tier != TIER_NONE` and `sat_cool_pct >= 10.0`, suppress `all_good` and emit `cooling_at_capacity` (`P3`) instead of claiming no bottleneck exists.

---

### Slice 3 — Truthful Reason Keys, Discrete Conflict Status & Dashboard UX

- **Complete, Non-Ambiguous Reason Keys (`locale/{en,de}.json`):**
  - Separate thermal vs. moisture passive exhaust reasons so German/English UI copy always matches the physical cause:
    - `passive_exhaust_cooling`: EN `"exhaust using cooler intake air"` · DE `"Abluft nutzt kühlere Zuluft"`
    - `passive_exhaust_dehumidifying`: EN `"exhaust using drier intake air"` · DE `"Abluft nutzt trockenere Zuluft"`
    - `passive_exhaust_cooling_and_drying`: EN `"exhaust cooling & dehumidifying"` · DE `"Abluft senkt Temperatur & Feuchte"`
    - `balanced_exhaust_cooling_vs_humidity`: EN `"balanced exhaust (cooling vs. preserving humidity)"` · DE `"Abluft-Kompromiss (Kühlen vs. Feuchte halten)"`
    - `balanced_exhaust_drying_vs_heat`: EN `"balanced exhaust (drying vs. warm intake air)"` · DE `"Abluft-Kompromiss (Entfeuchten vs. warme Zuluft)"`
    - `humidifier_suspended_for_exhaust`: EN `"paused during high exhaust airflow"` · DE `"pausiert bei hoher Abluft"`
    - `dehumidifier_heat_trap_guard`: *(already in `locale/{en,de}.json` — wire into engine)*
    - `arbiter_balanced_cool_humidify`: EN `"balanced room ventilation (cooling vs. humidity)"` · DE `"Raumlüftungs-Kompromiss (Kühlen vs. Feuchte halten)"`
    - `out_of_range_lung_room_sibling_priority`: EN `"shared Lung Room reserved by higher-priority growbox"` · DE `"Lung Room durch höher priorisierte Growbox belegt"`
- **Recorder-Clean Status Attributes (`sensor.py`):**
  - Add `climate_conflict: str | None` and localized `climate_conflict_label: str | None` to `_status_extra_attributes` on `sensor.<growbox>_status` (discrete strings only — `None` during normal operation, zero per-tick float churn).
- **Dashboard UX (`kraut-control-status-card` & `kraut-control-overview-card`):**
  - Follow [UI_STYLE_GUIDE.md](../UI_STYLE_GUIDE.md) strictly (`KC_TOKENS`, `KC_CHIP_STYLES`, MDI icons, Light/Dark contrast, `360px` mobile zero-overflow, `0 px` footprint when `climate_conflict` is `None`):
    - **`kraut-control-status-card`:** Watch `attrs.climate_conflict` / `attrs.climate_conflict_label` in `_syncStateSignature()`; render a calm informational trade-off chip in Tier 3 (e.g. `mdi:scale-balance` · *"Kompromiss: Kühlen ↔ Feuchte halten"*) with `<kc-tooltip>` explaining how KrautControl is balancing the conflict.
    - **`kraut-control-overview-card` (`frontend/widgets/overview.py` + `frontend/src/cards/overview/`):** Surface active `climate_conflict` context cleanly alongside status/metrics without alarming red `error` styling (reserve red strictly for `P0`/`P1` safety/fault alerts).
  - Regenerate `frontend/src/generated/ws_types.ts` and `frontend/src/generated/card_i18n.ts` (`make i18n-sync`), rebuild the bundle (`npm run build`), and update/verify Syrupy snapshots line by line.

---

### Slice 4 — Field Guide EN/DE Sync, Docs, Simulator Benchmarks & Full Check Gate

- **Documentation & Field Guide (strict EN/DE structural parity):**
  - Update [docs/PHASES_AND_VPD.md](../../PHASES_AND_VPD.md) (*5-Tier Conflict Priority Stack* — document `P3` psychrometric conflict balancing across all four quadrants and nighttime stomatal RH control).
  - Add a concise troubleshooting sub-section in `docs/guide/en/02-environment-and-vpd.md` & `docs/guide/de/02-klima-und-vpd.md` (plus `08-troubleshooting` / `locale/field_guide/{en,de}.json` triage tip if helpful) covering *"Too warm & too dry (humidifier at 100%)"*, keeping section headings, tables, and `"kraut"` terminology 100% mirrored between EN and DE.
  - Update `CHANGELOG.md` under `## [Unreleased]`.
- **Closed-Loop Physics Verification (`tools/simulate_climate.py` & `pytest`):**
  - Verify 24h closed-loop simulation across:
    1. *Late Flower* standard scenario (confirm nighttime VPD decoupling eliminates false overnight dehumidification and raises `optimal` hours & stability score without mold breaches).
    2. *Warm + Dry* scenario (`T_lung = 23 °C, RH_lung = 30%`, *Early Veg* with LED heat + humidifier at max) — verify zero sawtooth hunting, higher mean stability score than status-quo 100%-exhaust behavior, and immediate `P1` override above `31 °C`.
    3. *Cold + Humid* scenario (`T_lung = 16.5 °C, RH_lung = 62%`) — verify zero PI windup step-jump at `temp_band.low` and proper compressor-dehumidifier thermal synergy.
- **Full Validation Suite (`make check` + Browser Mode):**
  - `ruff format --check`, `ruff check`, `mypy`, `generate_ws_types.py --check`, `sync_translations.py --check`, `npm run format:check`, `npm run typecheck`, `npm run build`, `node --check`, `npm run test:cov`, `npm run test:browser`, `python -m tools.simulate_climate --hours 24`, `pytest` (`>= 98%` statement + branch coverage), and `markdownlint-cli2`.
