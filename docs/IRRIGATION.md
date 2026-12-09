# Modular Irrigation & Substrate Crop Steering

Irrigation controls and sensors remain completely hidden unless you add one or
more **Irrigation Zone** subentries to a growbox (`1..N` zones per tent).

## Substrate Presets

| Preset | Veg VWC Band | Flower VWC Band | Pulse / Soak | Post-Lights-On Delay | Pre-Lights-Off Cutoff | `ΔVWC` Watchdog |
| --- | --- | --- | --- | --- | --- | --- |
| **Standard Soil** | `38–62%` | `32–58%` | `20 s` / `5 min` | `30 min` | `120 min` | `>= 1.5%` within `3` pulses |
| **Living Soil / Peat** | `48–60%` | `45–56%` | `15 s` / `8 min` | `30 min` | `150 min` | `>= 1.0%` within `3` pulses |
| **Coco / Rockwool** | `50–68%` | `35–62%` | `12 s` / `4 min` | `90 min` | `180 min` | `>= 2.0%` within `2` pulses |

- **Living Soil** maintains a narrow moisture band so organic peat never turns
  hydrophobic and beneficial soil biology stays active.
- **Coco / Rockwool** enforces post-sunrise ramp delay and pre-sunset cutoff to
  steer root-zone dryback between vegetative and generative phases.

## Operating Modes

1. **Schedule / Interval Mode (no soil probe required):**
   Waters every `N` hours for `pulse_seconds`, strictly guarded by the daytime
   crop-steering window so plants are never watered in the dark.
2. **Soil-Moisture Autopilot (*Pulse & Soak*):**
   Waits until substrate moisture drops to the phase's lower dryback target,
   then applies short pulses separated by soak pauses until the upper target VWC
   is reached — preventing channeling and runoff overflow.

## Five-Layer Flood & Hardware Safety Interlocks

Every automatic and manual watering action is protected by five independent
layers:

1. **`P0` Floor Leak-Sensor Cutoff (`locked_leak`):** Any linked `moisture` leak
   sensor immediately closes all valves/pumps and latches a lockout.
2. **Empty-Reservoir & Dry-Run Lockout (`locked_empty_reservoir`):** Triggered
   by a reservoir float switch *or* abnormally low pump smart-plug wattage
   (`< 3 W` after `5 s`).
3. **Max-Pulse Runtime Watchdog (`locked_pulse_watchdog`):** Hard per-pulse
   cutoff protecting against stuck relays or missed state updates.
4. **Reboot-Persisted Daily Runtime Cap (`locked_daily_cap`):** Stored atomically
   on disk (`Store`) so Home Assistant restarts never reset the daily water
   budget.
5. **Closed-Loop `ΔVWC` Response Watchdog (`locked_no_moisture_response`):** If
   `N` pulse-and-soak cycles fail to raise soil moisture by at least
   `min_delta_vwc_pct`, KrautControl locks out the zone *before* the daily cap
   can be pumped onto the floor — catching dislodged drippers, kinked lines, or
   probes that slipped out of the pot.

## Manual Watering, Reservoir Telemetry & Lockout Reset

- **Water now (bounded pulse):** Executes a single pulse bounded by both the
  pulse watchdog and remaining daily budget, closing automatically on the exact
  second.
- **Read-Only Reservoir Monitoring (`v1.0`):** Optional EC (`mS/cm`), pH, and
  water temperature (`°C`) sensors expose live measurements plus a **Reservoir
  EC/pH/temp drift** binary alert (`0.4–3.2 mS/cm`, `pH 5.4–6.8`, `16–24 °C`).
- **Clearing a Lockout:** Inspect the tent, probes, and reservoir first, then
  press **Reset irrigation lockout** on the zone device or complete the
  interactive issue in **Settings → System → Repairs**.
