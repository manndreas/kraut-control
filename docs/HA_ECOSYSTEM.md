# Home Assistant Ecosystem Guide (Tile Features, Assist & Smart-Home Bridges)

KrautControl fits natively into Home Assistant beyond its built-in sidebar
dashboard: you can embed KrautControl controls into standard Home Assistant
**Tile Cards**, ask or control your growboxes through **Home Assistant Assist**
(voice or text, including LLM Assist agents), and selectively expose safe
telemetry to **HomeKit Bridge**, **Google Assistant**, **Alexa**, and
**Matter**.

## 1. Native Home Assistant Tile Card Features

KrautControl provides two custom **Tile Card features** so you can build compact
overview tiles on your own Home Assistant `sections` dashboards without giving
up `P0`–`P4` safety guards or flowering dark-period protection:

- **`custom:kraut-control-mode-feature`** — Operating-mode selector (`Autopilot`,
  `Manual`, `Advisor`, `Standby`) paired with safe one-tap tending actions
  (**Maintenance pause (30 min)** / **Resume Autopilot** and **Inspection light
  (10 min)**). Configurable via `show_modes` and `show_actions` (both default
  `true`). All actions go through the coordinator's `P0`–`P4` lockouts and
  flowering dark-period light-leak guard.
- **`custom:kraut-control-climate-feature`** — Compact live readout showing
  canopy temperature, relative humidity, Leaf VPD (`kPa`), active growth phase,
  and optional climate stability directly inside a native Tile Card.
  Configurable via `show_vpd` (`true`), `show_phase` (`true`), and
  `show_stability` (`false`).

### Copy-Paste Lovelace Tile Card YAML

Use either feature (or both together) on a standard Home Assistant `tile` card
bound to your growbox's primary `climate` or `sensor` entity:

```yaml
type: tile
entity: climate.my_growbox_climate
name: My Growbox
icon: mdi:sprout
features:
  - type: custom:kraut-control-climate-feature
  - type: custom:kraut-control-mode-feature
```

Read-only telemetry tile (climate readout only, ideal for shared family
dashboards):

```yaml
type: tile
entity: sensor.my_growbox_controller_status
name: Flower Tent
features:
  - type: custom:kraut-control-climate-feature
```

> [!NOTE]
> Both Tile Card features automatically resolve the parent KrautControl growbox
> from the tile's `entity`. When a `P0` emergency fire shutdown or flowering
> dark-period light-leak guard is active, unsafe actions are disabled or refused
> with an explanation rather than bypassed.

## 2. Home Assistant Assist (Voice & Text)

KrautControl registers three native Home Assistant **Assist intents**
automatically whenever Home Assistant's `intent` integration is loaded. Every
intent is localized in **English (`en`)** and **German (`de`)**, reuses
KrautControl's domain read models, and enforces the same `P0`–`P4` and
dark-period guards as the dashboard and service actions.

| Intent | Slots | Safety & Targeting Behavior |
| --- | --- | --- |
| **`KrautControlStatus`** | `name` *(optional)*, `metric` *(optional: `all`, `climate`, `vpd`, `temperature`, `humidity`, `phase`, `stability`, `alerts`; default `all`)* | Strictly **read-only**. Matches by growbox name, custom HA device name, or growbox entity name/alias (case-insensitive). Enforces HA entity read permissions and Voice Assistant exposure settings. Omitting `name` summarizes all accessible loaded growboxes. |
| **`KrautControlMaintenancePause`** | `name` *(optional)*, `action` *(optional: `start`, `resume`; default `start`)* | Auto-resolves only when a single growbox is configured; **refuses ambiguity** when multiple growboxes exist without `name` (even while a sibling is reloading). Enforces HA entity control permissions and assistant exposure, blocks `P0` emergencies and Standby/Advisor resume calls, and preserves admin actuator exclusions when a non-admin user resumes Autopilot. |
| **`KrautControlInspectionLight`** | `name` *(optional)* | Auto-resolves for a single growbox; refuses ambiguity with multiple growboxes. Enforces HA entity control permissions and assistant exposure, and refuses when no grow light is bound, during `P0` emergencies, in read-only Advisor mode, or when the flowering **dark-period light-leak guard** is active. |

### Using with LLM Assist Agents

Home Assistant LLM conversation agents (OpenAI, Google Generative AI, Anthropic,
Ollama, and other Assist tool-calling agents) discover `KrautControlStatus`,
`KrautControlMaintenancePause`, and `KrautControlInspectionLight` automatically
along with their descriptions and slot schemas — no YAML sentences are required.
You can ask naturally in English or German (for example, *"How is the flower
tent doing?"*, *"What is the Leaf VPD in my growbox?"*, *"Start a maintenance
pause for the veg tent"*, or *"Turn on the inspection light"*).

### Custom Sentences Templates for Rule-Based Local Assist

If you use Home Assistant's built-in offline rule-based **Assist** pipeline
(without an LLM), drop either or both of the files below into your Home
Assistant config directory and reload Assist sentences under **Developer Tools →
YAML → Conversation**.

#### German (`<config>/custom_sentences/de/kraut_control.yaml`)

```yaml
language: "de"
lists:
  growbox:
    wildcard: true
intents:
  KrautControlStatus:
    data:
      - sentences:
          - "Wie geht es [dem|der|meinem|meiner] (Zelt|Growbox|KrautControl)"
          - "Wie geht's [dem|der|meinem|meiner] (Zelt|Growbox)"
          - "Status [von|für] [dem|der|meinem|meiner] (Zelt|Growbox)"
          - "Wie ist der Status [von] {growbox:name}"
          - "Wie geht es {growbox:name}"
          - "Wie geht's {growbox:name}"
        slots:
          metric: "all"
      - sentences:
          - "Wie ist das Klima [im|in der] (Zelt|Growbox)"
          - "Wie ist das Klima [in|von] {growbox:name}"
        slots:
          metric: "climate"
      - sentences:
          - "Wie hoch ist der [Blatt-]VPD [im|in der] (Zelt|Growbox)"
          - "Wie hoch ist der [Blatt-]VPD [in|von] {growbox:name}"
        slots:
          metric: "vpd"
      - sentences:
          - "Wie warm ist es [im|in der] (Zelt|Growbox)"
          - "Wie hoch ist die Temperatur [im|in der] (Zelt|Growbox)"
          - "Wie ist die Temperatur [in|von] {growbox:name}"
        slots:
          metric: "temperature"
      - sentences:
          - "Wie hoch ist die (Luftfeuchte|Luftfeuchtigkeit) [im|in der] (Zelt|Growbox)"
          - "Wie ist die (Luftfeuchte|Luftfeuchtigkeit) [in|von] {growbox:name}"
        slots:
          metric: "humidity"
      - sentences:
          - "In welcher Phase ist [das|die] (Zelt|Growbox)"
          - "Welche Phase hat {growbox:name}"
        slots:
          metric: "phase"
      - sentences:
          - "Wie ist die [Klima-]Stabilität [im|in der] (Zelt|Growbox)"
          - "Wie ist die [Klima-]Stabilität [von] {growbox:name}"
        slots:
          metric: "stability"
      - sentences:
          - "Gibt es (Warnungen|Alarme) [im|in der] (Zelt|Growbox)"
          - "Gibt es (Warnungen|Alarme) [für|in] {growbox:name}"
        slots:
          metric: "alerts"

  KrautControlMaintenancePause:
    data:
      - sentences:
          - "(Starte|Aktiviere) [die] Wartungspause [im|in der|für] [das|die] (Zelt|Growbox)"
          - "(Starte|Aktiviere) [die] Wartungspause [für] {growbox:name}"
          - "Pausiere [das|die] (Zelt|Growbox) [zur Pflege]"
          - "Pausiere {growbox:name} [zur Pflege]"
        slots:
          action: "start"
      - sentences:
          - "(Setze|Starte) [den] Autopilot [im|in der|für] [das|die] (Zelt|Growbox) [fort]"
          - "(Setze|Starte) [den] Autopilot [für] {growbox:name} [fort]"
          - "Beende [die] Wartungspause [im|in der|für] [das|die] (Zelt|Growbox)"
          - "Beende [die] Wartungspause [für] {growbox:name}"
        slots:
          action: "resume"

  KrautControlInspectionLight:
    data:
      - sentences:
          - "(Schalte|Mach) [das] Inspektionslicht [im|in der|für] [das|die] (Zelt|Growbox) (an|ein)"
          - "(Schalte|Mach) [das] Inspektionslicht [für|in] {growbox:name} (an|ein)"
          - "Inspektionslicht [für] {growbox:name}"
          - "Inspektionslicht (an|ein)"
```

#### English (`<config>/custom_sentences/en/kraut_control.yaml`)

```yaml
language: "en"
lists:
  growbox:
    wildcard: true
intents:
  KrautControlStatus:
    data:
      - sentences:
          - "How is [the|my] (tent|growbox) [doing]"
          - "(What is|Check) [the|my] (tent|growbox) status"
          - "How is {growbox:name} [doing]"
          - "(What is|Check) [the] status of {growbox:name}"
        slots:
          metric: "all"
      - sentences:
          - "What is the climate in [the|my] (tent|growbox)"
          - "What is the climate in {growbox:name}"
        slots:
          metric: "climate"
      - sentences:
          - "What is the [leaf] VPD in [the|my] (tent|growbox)"
          - "What is the [leaf] VPD in {growbox:name}"
        slots:
          metric: "vpd"
      - sentences:
          - "What is the temperature in [the|my] (tent|growbox)"
          - "What is the temperature in {growbox:name}"
        slots:
          metric: "temperature"
      - sentences:
          - "What is the humidity in [the|my] (tent|growbox)"
          - "What is the humidity in {growbox:name}"
        slots:
          metric: "humidity"
      - sentences:
          - "What phase is [the|my] (tent|growbox) in"
          - "What phase is {growbox:name} in"
        slots:
          metric: "phase"
      - sentences:
          - "What is the [climate] stability of [the|my] (tent|growbox)"
          - "What is the [climate] stability of {growbox:name}"
        slots:
          metric: "stability"
      - sentences:
          - "Are there any alerts in [the|my] (tent|growbox)"
          - "Are there any alerts for {growbox:name}"
        slots:
          metric: "alerts"

  KrautControlMaintenancePause:
    data:
      - sentences:
          - "(Start|Enable) [a] maintenance pause [for|on] [the|my] (tent|growbox)"
          - "(Start|Enable) [a] maintenance pause [for|on] {growbox:name}"
          - "Pause [the|my] (tent|growbox) [for tending]"
          - "Pause {growbox:name} [for tending]"
        slots:
          action: "start"
      - sentences:
          - "Resume autopilot [for|on] [the|my] (tent|growbox)"
          - "Resume autopilot [for|on] {growbox:name}"
          - "(End|Stop) [the] maintenance pause [for|on] [the|my] (tent|growbox)"
          - "(End|Stop) [the] maintenance pause [for|on] {growbox:name}"
        slots:
          action: "resume"

  KrautControlInspectionLight:
    data:
      - sentences:
          - "Turn on [the] inspection light [in|for] [the|my] (tent|growbox)"
          - "Turn on [the] inspection light [in|for] {growbox:name}"
          - "Inspection light [for] {growbox:name}"
          - "Inspection light on"
```

## 3. HomeKit Bridge, Google Assistant, Alexa & Matter Exposure Matrix

KrautControl assigns Home Assistant `device_class`, `unit_of_measurement`, and
`entity_category` (`CONFIG` / `DIAGNOSTIC`) metadata so smart-home bridges map
primary sensors cleanly and keep admin-only safety controls out of accidental
voice or guest exposure.

Use the matrix below when selecting entities in **HomeKit Bridge**, **Google
Assistant**, **Amazon Alexa**, or **Matter Bridge** integrations:

| Exposure Tier | KrautControl Entities | Rationale & Safety Notes |
| --- | --- | --- |
| **Safe & Recommended to Expose** | `sensor.<tent>_canopy_temperature`, `sensor.<tent>_canopy_humidity`, `sensor.<tent>_canopy_co2`, `sensor.<lung_room>_temperature`, `sensor.<lung_room>_humidity`, `sensor.<jar>_temperature`, `sensor.<jar>_humidity`, `sensor.<zone>_soil_moisture`, `binary_sensor.<tent>_emergency_fire_shutdown`, `binary_sensor.<lung_room>_emergency_fire_shutdown` | Standard `temperature`, `humidity`, `carbon_dioxide`, `moisture`, and `safety` device classes map natively to HomeKit, Google Home, Alexa, and Matter tiles/alerts. Strictly read-only — cannot disrupt climate control, photoperiods, or irrigation. |
| **Optional (Read-Only / Convenience)** | `climate.<tent>_climate`, `button.<tent>_maintenance_pause_30_min`, `button.<tent>_resume_autopilot`, `button.<tent>_inspection_light_10_min`, `sensor.<tent>_leaf_vpd`, `sensor.<tent>_climate_stability_score`, `binary_sensor.<tent>_condensation_mold_risk`, `binary_sensor.<tent>_flowering_dark_period_light_leak`, `binary_sensor.<jar>_burp_needed`, `binary_sensor.<zone>_irrigation_safety_lockout`, `calendar.<tent>_run_plan` | `climate.<tent>_climate` is bounded (`12–35 °C`, `AUTO`/`OFF` only) and shifts phase offsets or enters Standby cleanly without raw relay bypasses. `button.<tent>_inspection_light_10_min` and `button.<tent>_maintenance_pause_30_min` enforce the `P0`–`P4` safety stack and flowering dark-period light-leak guard. Avoid exposing `climate.*` or tending buttons on shared guest speakers where casual voice commands could enter Standby unintentionally. |
| **Do NOT Expose** | `select.<tent>_growth_phase`, `select.<tent>_operating_mode`, `select.<tent>_manual_target_axes`, `select.<tent>_light_intensity_mode`, all `number.*` & `switch.*` (`EntityCategory.CONFIG`), `button.<tent>_acknowledge_fire_shutdown`, `button.<zone>_reset_irrigation_lockout`, `button.<zone>_water_now_bounded_pulse`, and underlying raw actuator entities (`light.*`, `fan.*`, `valve.*`, `switch.*` plugs) | **Safety & crop-loss protection:** `acknowledge_fire_shutdown` and `reset_irrigation_lockout` are admin-only `EntityCategory.CONFIG` recovery controls that require physical inspection before clearing `P0` fire or flood/watchdog lockouts. Switching `growth_phase` by voice can alter photoperiods mid-flower. Exposing raw underlying grow lights, valves, or heaters bypasses KrautControl's `P0`–`P4` guards and flowering dark-period light-leak lockout (triggering manual holds or light leaks). |

> [!IMPORTANT]
> Never expose raw underlying grow lights, irrigation valves, or heaters to
> HomeKit, Google Assistant, Alexa, or Matter once they are managed by
> KrautControl. If you need voice access to check tent status, pause tending, or
> trigger a dark-period-safe inspection light, use the dedicated **Home
> Assistant Assist** intents above instead.
