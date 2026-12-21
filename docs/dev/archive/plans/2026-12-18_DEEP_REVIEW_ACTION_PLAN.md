# KrautControl — Aktionsplan für vollständige Code- & Integrations-Reviews

> **Projektstand:** `v0.12.0` (vollständiges `R1`–`R16` Review abgeschlossen)
> **Arbeitsbranch:** `feat/wishlist-ux-overhaul` (lokale Commits pro Slice, kein Push, nach jedem Schritt Freigabe abwarten)
> **Umfang:** ~59.000 LOC Produktivcode (Python + TypeScript/Lit, ohne Build-Artefakte), ~45.000 LOC Tests (Python ~28.800 + Vitest/Browser ~16.150), ~10.500 LOC Doku/Field Guide, ~7.700 LOC Übersetzungen/Locales
> **Ziel:** Jeden einzelnen Aspekt der Integration systematisch, tiefgehend und ohne Kontext-Überlastung reviewen, Findings priorisieren und sauber mit Regressionstests umsetzen.

---

## 1. Grundprinzip: Warum 16 Slices in 5 Blöcken?

Ein einzelnes Gesamt-Review würde bei dieser Codebasis zwangsläufig oberflächlich bleiben. Durch die Aufteilung in **16 fachlich abgeschlossene Slices (`R1`–`R16`)** mit jeweils ~2.300–6.500 LOC Produktivcode bleibt jeder Durchgang tief genug, um:

- echte Logik-, Physik-, Race-Condition- und Edge-Case-Bugs zu finden,
- die verbindlichen Invarianten aus [AGENTS.md](../../../../AGENTS.md) zeilengenau zu prüfen,
- Home-Assistant-Best-Practices (Async, Lifecycle, WS-Subscriptions, Recorder, Security, Hassfest, Quality Scale) konsequent abzugleichen,
- und Findings sofort sauber isoliert mit gezielten Regressionstests umzusetzen.

```mermaid
flowchart TD
    B1["Block 1: Kern-Logik & Hardware (R1–R3)"] --> B2["Block 2: HA-Runtime, Flows & Plattformen (R4–R7)"]
    B2 --> B3["Block 3: Features, Media, AI & WS/Dashboard-Backend (R8–R10)"]
    B3 --> B4["Block 4: TypeScript + Lit Frontend (R11–R14)"]
    B4 --> B5["Block 5: i18n, Doku, Tests, CI & Quality Scale (R15–R16)"]
```

---

## 2. Standard-Ablauf pro Review-Slice (Step-by-Step)

Jeder Slice `R1` bis `R16` durchläuft denselben wiederholbaren 5-Schritte-Zyklus auf dem aktuellen Arbeitsbranch:

```mermaid
flowchart LR
    S1["1. Deep Review (Read-Only)"] --> S2["2. Finding-Report & Triage"]
    S2 --> S3["3. Fix + Tests auf Branch"]
    S3 --> S4["4. make check & lokaler Commit"]
    S4 --> S5["5. Tracker-Update & Freigabe"]
```

### Schritt 1 — Deep Review (Read-Only)

Alle Dateien des Slices werden vollständig gelesen und gegen **6 verbindliche Prüfachsen** auditiert:

1. **Korrektheit & Fachlogik:** Physik, Grenzfälle, Off-by-one, Zeit-/Zeitzonen-Logik, Neustart-/Grace-Verhalten, Multi-Tent-Isolation.
2. **Sicherheit & Safety-Invarianten:** `P0`–`P4` Prioritäten, Dark-Period Light-Leak-Guard, Auth/Pfad-Traversal bei Views/Exports, WS-Permissions, XSS/Injection im Frontend, Datenintegrität im `Store`.
3. **Home-Assistant-Konformität:** Non-blocking Async, Event-/Timer-/WS-Subscription-Cleanup beim Unload/Disconnect, `event.context`-Verarbeitung, Recorder-Hygiene, `unique_id`-Stabilität, Hassfest-Regeln.
4. **Architektur & Wartbarkeit:** Kopplung, Duplikate, zyklomatische Komplexität, tote Codepfade, saubere Typisierung (auch über `mypy --strict` / `tsc` / Biome `noExplicitAny` hinaus, z. B. `cast`-/`as`-Annahmen).
5. **UX, i18n & Barrierefreiheit:** Verständliche Meldungen, EN/DE-Parität, „Kraut“-Terminologie, Responsive-Verhalten, Tastatur/Screenreader-Basics im Frontend.
6. **Test-Wirksamkeit (nicht nur Coverage):** Testen die zugehörigen Tests echtes Verhalten und Randfälle — oder nur Happy Paths / übermäßige Mocks?

### Schritt 2 — Strukturierter Finding-Report & Triage

Für den Slice entsteht eine kompakte, durchnummerierte Finding-Liste (`R<n>-01`, `R<n>-02`, …) mit:

- **Severity:**
  - `P0 Blocker` — Safety-Verletzung, Datenverlust, Security-Lücke, Crash im Normalbetrieb
  - `P1 High` — Funktionaler Bug, Race Condition, Memory/Listener/Subscription-Leak, fehlerhafte Hardware-Ansteuerung
  - `P2 Medium` — Edge-Case-Schwäche, irreführende Telemetrie/UX, Architektur-/Wartbarkeits-Schuld, relevante Testlücke
  - `P3 Low` — Kleiner Cleanup, Konsistenz, Lesbarkeit, Doku-Präzisierung
- **Kategorie**, **Datei & Zeilenbereich**, **Problembeschreibung**, **konkreter Fix-Vorschlag**.
- **Gemeinsame Triage-Entscheidung** vor jeder Code-Änderung:
  - **Umsetzen (dieser Slice)**
  - **Querschnitts-Backlog** (wenn mehrere Slices betroffen sind — konsolidierte Umsetzung am Block-Ende)
  - **In `docs/dev/IDEAS.md` parken** (bewusste Produkt-/Feature-Idee statt Review-Finding)
  - **Verwerfen / Akzeptieren** (mit kurzer Begründung)

### Schritt 3 — Gezielte Umsetzung auf dem Arbeitsbranch

- Alle Änderungen laufen direkt auf dem aktuellen Branch (`feat/wishlist-ux-overhaul`).
- Für jeden funktionalen Fix zuerst einen **Regressionstest** ergänzen, der ohne den Fix fehlschlägt.
- **Change-Checklist aus [AGENTS.md](../../../../AGENTS.md) prüfen:**
  - `strings.json` + `make i18n-sync` (`translations/{en,de}.json`, `locale/{en,de}.json`), `icons.json`
  - `STORAGE_MINOR_VERSION` / `CONFIG_ENTRY_MINOR_VERSION` + `migration.py`
  - `make ws-types` (`frontend/schemas.py` → `frontend/src/generated/ws_types.ts`)
  - `npm run build` (`custom_components/kraut_control/frontend/bundle/` + Chunks)
  - `make svg-gen` (`docs/images/guide/*.svg`)
  - Syrupy-Snapshots (`pytest --snapshot-update` + zeilenweise Diff-Prüfung)
  - `CHANGELOG.md` (`[Unreleased]`) & betroffene `docs/`

### Schritt 4 — Lokales Quality Gate & Commit (ohne Push)

- Vollständigen CI-Mirror lokal ausführen: `make check` (`ruff`, `mypy --strict` über Code/Tests/Tools, `ws-types`, `biome check`, `tsc --noEmit`, `esbuild` Code-Split-Build, `node --check`, `vitest run --coverage`, `markdownlint-cli2`, `pytest` mit `>= 98%` Branch-Coverage) sowie `python tools/sync_translations.py --check`.
- Bei Frontend-UI-/Card-Änderungen zusätzlich `make test-browser` (echter Chromium via Playwright Vitest Browser Mode).
- Bei Engine-Änderungen zusätzlich `make simulate`.
- Slice-Status in diesem Dokument fortschreiben und sauber mit Conventional Commit (`fix(scope): ...` / `refactor(scope): ...`) **lokal committen — nicht pushen**.

### Schritt 5 — Freigabe-Gate vor dem nächsten Slice

- Nach jedem abgeschlossenen Slice-Commit wird gestoppt und auf die ausdrückliche Freigabe für den nächsten Slice gewartet.

> [!TIP]
> **Regel gegen Scope-Creep:** Wenn in einem Slice mehr als ~8–10 umzusetzende Findings anfallen oder ein größerer Architektur-Umbau nötig wird, teilen wir die Umsetzung in **Commit A (Safety/Bugs)** und **Commit B (Refactors/Cleanup)**, damit jede Änderung sauber nachvollziehbar bleibt.

---

## 3. Gesamtübersicht aller 16 Review-Slices

| Slice | Block | Schwerpunkt | Umfang (ca. Prod-LOC) | Risiko | Status | Findings / Commit |
| :---: | :---: | --- | :---: | :---: | :---: | --- |
| **R1** | 1 | Pure Engine Teil 1: Psychrometrie, Fusion, Profile, Photoperiode, Klima-Regler | ~4.825 | Hoch | Erledigt | 12/12 umgesetzt (`R1-01`–`R1-12`; `pre_dark_purge` bleibt unter Ruhezeit) |
| **R2** | 1 | Pure Engine Teil 2: Lung-Room-Arbiter, WRG/ERV-Physik & Bewässerung | ~2.280 | Hoch | Erledigt | 10/10 umgesetzt (`R2-01`–`R2-10`; WRG/ERV-Tiefstfrost blockiert Normal-Entfeuchtung immer, `P1` `room_mold_breach` behält KWL-Schimmelschutz) |
| **R3** | 1 | Hardware-Adapter, Composite-Geräte, Manual Override & KWL-Dispatch | ~3.445 | Hoch | Erledigt | 9/9 umgesetzt (`R3-01`–`R3-09`; **Meilenstein 1 erreicht**) |
| **R4** | 2 | Integration Lifecycle, Coordinator (6 Module), Telemetrie & Lung-Room Runtime | ~4.625 | Hoch | Erledigt | 9/9 umgesetzt (`R4-01`–`R4-09`; schließt `XB-01`, `XB-02` & `R4`-Teil von `XB-03`) |
| **R5** | 2 | Config-/Options-/Subentry-Flows, `Store` & Migrationen | ~4.290 | Mittel | Erledigt | 9/9 umgesetzt (`R5-01`–`R5-09`) |
| **R6** | 2 | HA Entity-Plattformen (7 Plattformen) & Recorder-Hygiene | ~2.500 | Mittel | Erledigt | 9/9 umgesetzt (`R6-01`–`R6-09`) |
| **R7** | 2 | Services, Trigger/Conditions, Blueprints, Repairs, Logbook & Diagnostics | ~3.820 | Mittel | Erledigt | 9/9 umgesetzt (`R7-01`–`R7-09`; schließt `R7`-Teil von `XB-03`; **Meilenstein 2 erreicht**) |
| **R8** | 3 | Run-Lifecycle, Grow-Journal, Kamera/Media & ZIP-Export (inkl. Security) | ~3.830 | Mittel–Hoch | Erledigt | 10/10 umgesetzt (`R8-01`–`R8-10`) |
| **R9** | 3 | AI Grow Check (`ai_advisor`), Setup-Advisor & Field-Guide-Backend | ~2.310 | Mittel | Erledigt | 8/8 umgesetzt (`R9-01`–`R9-08`) |
| **R10** | 3 | Python-Dashboard-Generator, Cockpit-Widgets, WS-API, `schemas` & `subscriptions` | ~6.485 | Mittel–Hoch | Erledigt | 9/9 umgesetzt (`R10-01`–`R10-09`; schließt `XB-03`; **Meilenstein 3 erreicht**) |
| **R11** | 4 | Frontend-Core (TS/Lit), Code-Splitting, `WsSubscriptionController`, Nav, Status & Export | ~4.750 (1) | Mittel | Erledigt | 9/9 umgesetzt (`R11-01`–`R11-09`) |
| **R12** | 4 | Cockpit-Widgets (TS/Lit): Actuators, Climate-Chart & 24h-Light-Cycle | ~5.000 | Mittel | Erledigt | 8/8 umgesetzt (`R12-01`–`R12-08`) |
| **R13** | 4 | Grow-Journal-Card (TS/Lit), Actions, Timeline & Media-Loader | ~4.730 | Mittel | Erledigt | 8/8 umgesetzt (`R13-01`–`R13-08`; inkl. Real-Chromium-Fix für `ha-card` `@container` & `<kc-tooltip>` Overflow) |
| **R14** | 4 | Field-Guide-Card (TS/Lit), Tabs, `ai_client`, Physik-Rechner, Markdown & SVGs | ~8.510 (2) | Mittel | Erledigt | 7/7 umgesetzt (`R14-01`–`R14-07`; inkl. P0-XSS-Fix, SVG-Generator-Sync & Real-Chromium-Test; **Meilenstein 4 erreicht**) |
| **R15** | 5 | i18n (EN/DE), `sync_translations`, Strings, Icons, Terminologie & Doku/Guide | ~12.900 (3) | Niedrig | Erledigt | 7/7 umgesetzt (`R15-01`–`R15-07`; inkl. `XB-04` generierter Frontend-Card-i18n, Hassfest-Fix, P0–P4-Tooltips & Doku-/Formel-Abgleich) |
| **R16** | 5 | Test-Architektur (pytest/Vitest/Browser), CI/CD, Biome/uv-Tooling & Quality Scale | Querschnitt | Mittel | Erledigt | 8/8 umgesetzt (`R16-01`–`R16-08`; WS-/Browser-Flake-Härtung, Multi-Tent-Reload-E2E, CI-Chromium & `Makefile`-Parität, `npm`-Dependabot, `mypy`-Test-Schärfung & Quality-Scale-Re-Audit; **Meilenstein 5 erreicht**) |

Hinweise zu den Umfangsangaben: (1) inkl. generierter `ws_types.ts` (539 LOC); (2) inkl. CSS-Styles (~1.090 LOC) und SVG-Templates/Generator (~1.740 LOC); (3) JSON-Übersetzungskataloge + Markdown-Dokumentation + `sync_translations.py`.

---

## 4. Detailplan pro Review-Slice

### Block 1 — Kern-Logik, Safety-Stack & Hardware-Steuerung

#### R1 — Pure Engine Teil 1: Psychrometrie, Fusion, Profile, Photoperiode & Klima-Regelkreis

- **Dateien:**
  - [const.py](../../../../custom_components/kraut_control/const.py)
  - `engine/`: [\_\_init\_\_.py](../../../../custom_components/kraut_control/engine/__init__.py), [models.py](../../../../custom_components/kraut_control/engine/models.py), [psychrometrics.py](../../../../custom_components/kraut_control/engine/psychrometrics.py), [fusion.py](../../../../custom_components/kraut_control/engine/fusion.py), [profiles.py](../../../../custom_components/kraut_control/engine/profiles.py), [photoperiod.py](../../../../custom_components/kraut_control/engine/photoperiod.py), [climate_plan.py](../../../../custom_components/kraut_control/engine/climate_plan.py), [controller.py](../../../../custom_components/kraut_control/engine/controller.py), [tick_status.py](../../../../custom_components/kraut_control/engine/tick_status.py)
- **Zugehörige Tests:** `test_engine_{psychrometrics,fusion,profiles,lighting,climate_safety}.py`
- **Spezifische Prüfpunkte:**
  - **Pure-Engine-Invariante:** Strikte Abwesenheit von `homeassistant`, `asyncio`, `datetime.now()`, `time.monotonic()`, globalem mutablem Zustand.
  - **Safety-Stack `P0`–`P4`:** Kann irgendein untergeordneter Tier (z. B. Quiet Hours, Eco, Komfort, Ramp) ein höheres Tier (Übertemperatur-Lichtabschaltung, Spätblüte-Schimmeldeckel, Leak-Cutoff) abschwächen oder verzögern?
  - **Dark-Period Light-Leak-Guard:** Lückenlose Durchsetzung in Photoperiode, Sunrise/Sunset-Ramp, Inspection-Light und Übergängen über Mitternacht sowie DST-Umstellungen.
  - **Psychrometrie & Sensor-Fusion:** Numerische Stabilität bei Extremwerten (`0%` / `100%` RH, Minusgrade, `NaN`/`inf`), Ausreißer-Behandlung bei Multi-Sensor-Fusion, Leaf-VPD-Formeln und Taupunktabstand.
  - **Tick-Status-Ehrlichkeit:** Keine fälschliche „Optimal“-Meldung bei ungedeckten Abweichungen oder fehlender Hardware.

#### R2 — Pure Engine Teil 2: Multi-Tent Lung-Room-Arbiter, WRG/ERV-Physik & Bewässerung

- **Dateien:**
  - [arbiter.py](../../../../custom_components/kraut_control/engine/arbiter.py), [lung_demand.py](../../../../custom_components/kraut_control/engine/lung_demand.py), [irrigation.py](../../../../custom_components/kraut_control/engine/irrigation.py)
  - [simulate_climate.py](../../../../tools/simulate_climate.py)
- **Zugehörige Tests:** `test_engine_lung_room.py`, `test_kwl_ventilation_physics.py`, `test_irrigation.py`
- **Spezifische Prüfpunkte:**
  - **Multi-Tent-Arbitrierung:** Konfliktauflösung (z. B. Zelt A in Trocknung 60/60 vs. Zelt B in früher Veg), Priorität von `P1`-Schimmelschutz über `P4`-Lung-Room-Nachtruhe, Hysterese gegen Takten (Ping-Pong).
  - **WRG/ERV & Geruchs-Unterdruck:** Plausibilität von `T_eff`/`AH_eff`, Frostschutz-Schwellen (`<= -5 °C`), Sommer-Bypass-Logik, strenge Begrenzung des Unterdrucks auf Early/Late Flower & Drying.
  - **Bewässerungs-Watchdogs (`P0`):** Puls-Maximaldauer, Tagesvolumen-Limit, `ΔVWC`-Anstiegs-Watchdog, Lockout-Zustände, Leck-Sensor-Sofortstopp, Neustart mitten im Puls.

#### R3 — Hardware-Adapter, Composite-Geräte, Manual Override & KWL-Dispatch

- **Dateien:**
  - `adapters/`: [\_\_init\_\_.py](../../../../custom_components/kraut_control/adapters/__init__.py), [base.py](../../../../custom_components/kraut_control/adapters/base.py), [composite.py](../../../../custom_components/kraut_control/adapters/composite.py), [entities.py](../../../../custom_components/kraut_control/adapters/entities.py), [factory.py](../../../../custom_components/kraut_control/adapters/factory.py), [override.py](../../../../custom_components/kraut_control/adapters/override.py), [room_ventilation.py](../../../../custom_components/kraut_control/adapters/room_ventilation.py)
- **Zugehörige Tests:** `test_adapters_{climate_and_convergence,composite,domains,uis}.py`
- **Spezifische Prüfpunkte:**
  - **Service-Call-Attribution & `event.context`:** Saubere Trennung eigener Writes (inkl. `Via KrautControl`-Kontext) vs. echter Nutzer-Eingriffe; keine Selbst-Triggerung von Manual-Override-Holds.
  - **Write-Coalescing & Konvergenz:** `30 s`-Drosselung darf `P0`-Notabschaltungen (Flut, Übertemperatur, Licht-aus) niemals ausbremsen.
  - **Hardware-Besonderheiten:** AC-Infinity-UIS-Stufen/Modi, `SwitchedDimmerAdapter`-Reihenfolge (einschalten vs. dimmen ohne Lichtblitz in der Dunkelphase), asymmetrischer Supply/Extract-Dispatch bei KWL, Umgang mit `unavailable`/`unknown`-Ziel-Entities.
  - **Stromausfall-/Watt-Überwachung:** Fehlalarm-Sicherheit durch Settle-Zeiten und Schwellenwerte.

---

### Block 2 — Home-Assistant-Runtime, Flows & Integration-Schnittstellen

#### R4 — Integration Lifecycle, Coordinator (6 Module), Telemetrie & Shared Lung-Room Runtime

- **Dateien:**
  - [\_\_init\_\_.py](../../../../custom_components/kraut_control/__init__.py), [models.py](../../../../custom_components/kraut_control/models.py), [identifiers.py](../../../../custom_components/kraut_control/identifiers.py)
  - `coordinator/`: [\_\_init\_\_.py](../../../../custom_components/kraut_control/coordinator/__init__.py), [activity.py](../../../../custom_components/kraut_control/coordinator/activity.py), [config.py](../../../../custom_components/kraut_control/coordinator/config.py), [dispatch.py](../../../../custom_components/kraut_control/coordinator/dispatch.py), [irrigation.py](../../../../custom_components/kraut_control/coordinator/irrigation.py), [telemetry.py](../../../../custom_components/kraut_control/coordinator/faults.py)
  - [telemetry.py](../../../../custom_components/kraut_control/telemetry.py), [lung_room.py](../../../../custom_components/kraut_control/lung_room.py)
- **Zugehörige Tests:** `test_init.py`, `test_coordinator.py`, `test_telemetry.py`
- **Spezifische Prüfpunkte:**
  - **Setup / Reload / Unload:** Vollständiges Abmelden aller Listener, Timer, Subentry-Hooks und Shared-Lung-Room-Registrierungen (kein Leak bei wiederholtem Reload oder Löschen eines Zelts aus einem Multi-Tent-Verbund).
  - **Neue Coordinator-Aufteilung:** Saubere Schnittstellen & Datenfluss zwischen `__init__.py` (1.474 LOC) und den ausgelagerten Submodulen `activity.py`, `dispatch.py` und `irrigation.py` (keine zirkulären Abhängigkeiten oder impliziten Zustandsmutationen); weiteres Refactoring-Potenzial in `__init__.py` und `lung_room.py` (966 LOC).
  - **Concurrency & Reentrancy:** Gleichzeitige Ticks, Event-Listener (z. B. Leck-Sensor), Push-Subscription-Listener und Service-Calls (z. B. `Water Now` / Phasenwechsel) — Locks, Race Conditions, Exception-Handling.
  - **Startup-Grace & Recovery:** Verhalten bei HA-Neustart, wenn Quell-Sensoren verzögert hochkommen oder fehlen; Übergang in `sensor_degraded` ohne False-Positive-Notabschaltungen.

#### R5 — Config-, Options-, Subentry-Flows, Persistenz (`Store`) & Migrationen

- **Dateien:**
  - [config_flow.py](../../../../custom_components/kraut_control/config_flow.py)
  - `flows/`: [\_\_init\_\_.py](../../../../custom_components/kraut_control/flows/__init__.py), [helpers.py](../../../../custom_components/kraut_control/flows/helpers.py), [options.py](../../../../custom_components/kraut_control/flows/options.py), [options_schemas.py](../../../../custom_components/kraut_control/flows/options_schemas.py), [selectors.py](../../../../custom_components/kraut_control/flows/selectors.py), [subentry.py](../../../../custom_components/kraut_control/flows/subentry.py), [subentry_schemas.py](../../../../custom_components/kraut_control/flows/subentry_schemas.py)
  - [store.py](../../../../custom_components/kraut_control/persistence/store.py), [migration.py](../../../../custom_components/kraut_control/persistence/migration.py)
- **Zugehörige Tests:** `test_config_flow.py`, `test_options_flow.py`, `test_subentry_flow.py`, `test_store_and_migration.py`
- **Spezifische Prüfpunkte:**
  - **Progressive Disclosure:** Initialer Setup-Flow `<= 3` Schritte, mid-run-safe, saubere Validierungen (z. B. Min <= Max, Unterdruck nur mit separatem Abluftlüfter, Reconfigure-Pfade).
  - **Subentry-Konsistenz:** 1-Klick-Lung-Room-Sharing und `_RoomConfigSignature`-Konflikterkennung bei nachträglichen Änderungen.
  - **Persistenz & Migrationen:** Atomare/sichere Schreibvorgänge in `store.py`, Vorwärts-/Abwärts-Robustheit bei korrupten oder alten JSON-Ständen (`STORAGE_MINOR_VERSION = 8`, `CONFIG_ENTRY_MINOR_VERSION`), keine Datenverluste beim Reload/Downgrade-Guard.

#### R6 — Home-Assistant Entity-Plattformen & Recorder-Hygiene

- **Dateien:**
  - [entity.py](../../../../custom_components/kraut_control/entity.py), [sensor.py](../../../../custom_components/kraut_control/sensor.py), [binary_sensor.py](../../../../custom_components/kraut_control/binary_sensor.py), [number.py](../../../../custom_components/kraut_control/number.py), [switch.py](../../../../custom_components/kraut_control/switch.py), [select.py](../../../../custom_components/kraut_control/select.py), [button.py](../../../../custom_components/kraut_control/button.py), [climate.py](../../../../custom_components/kraut_control/climate.py)
- **Zugehörige Tests:** `test_entities.py`, `test_snapshots.py`
- **Spezifische Prüfpunkte:**
  - **Capability-Gating:** Keine überflüssigen Entities für unkonfigurierte Hardware (z. B. DLI ohne Lichtsensor/Kalibrierung, Dimm-Schalter ohne Dimmer).
  - **Identitäten & Recorder-Hygiene:** `unique_id` auf `entry_id`/`subentry_id`, `has_entity_name = True`, `PARALLEL_UPDATES = 0`, korrekte `device_class`, `state_class`, `entity_category`, `suggested_display_precision`, `_unrecorded_attributes` gegen Recorder-Bloat.
  - **User-Actions & Safety:** Blockieren von `switch`/`button`/`climate`-Befehlen während aktiver `P0`-Sperren oder Dark-Period-Guard (inkl. verständlicher Fehlermeldung).

#### R7 — Services, Automationen, Blueprints, Repairs, Logbook & Diagnostics

- **Dateien:**
  - [services.py](../../../../custom_components/kraut_control/services/__init__.py), [services.yaml](../../../../custom_components/kraut_control/services.yaml)
  - [automation.py](../../../../custom_components/kraut_control/automation.py), [trigger.py](../../../../custom_components/kraut_control/trigger.py), [triggers.yaml](../../../../custom_components/kraut_control/triggers.yaml), [condition.py](../../../../custom_components/kraut_control/condition.py), [conditions.yaml](../../../../custom_components/kraut_control/conditions.yaml)
  - [critical_safety_alerts.yaml](../../../../blueprints/automation/kraut_control/critical_safety_alerts.yaml), [ai_grow_check.yaml](../../../../blueprints/automation/kraut_control/ai_grow_check.yaml)
  - [repairs.py](../../../../custom_components/kraut_control/repairs/__init__.py), [logbook.py](../../../../custom_components/kraut_control/logbook.py), [diagnostics.py](../../../../custom_components/kraut_control/diagnostics.py), [system_health.py](../../../../custom_components/kraut_control/system_health.py)
- **Zugehörige Tests:** `test_logbook.py`, `test_repairs_and_diagnostics.py`, `test_run_lifecycle_and_alerts.py`
- **Spezifische Prüfpunkte:**
  - **Service-Validierung & Hassfest:** Übersetzte `ServiceValidationError`s, korrekte `supports_response`-Verträge, keine `device`-Filter in `services.yaml`-Target-Blöcken.
  - **Repairs-Lifecycle:** Sauberes Anlegen **und** automatisches Aufräumen behobener Issues (keine verwaisten Repairs nach Fix oder Unload); sichere Ausführung der AC-Infinity-Fix-Flows.
  - **Logbook & Activity-Attribution:** Debouncing, keine Noise-Flut auf Growbox-Activity-Cards durch `kraut_control_command`, konsistente EN/DE-Formulierung, korrekte `(Manual)`/`(Manuell)`-Zuordnung.
  - **Diagnostics-Redaction:** Sicherstellen, dass keine sensiblen Daten (z. B. Kamera-URLs/Tokens, freie Notizen falls sensibel, interne Pfade) unredaktiert exportiert werden.

---

### Block 3 — Produkt-Features, Media/Export, AI & WS/Dashboard-Backend

#### R8 — Run-Lifecycle, Grow-Journal, Kamera/Snapshots/Media & Export (inkl. Security)

- **Dateien:**
  - [run_lifecycle.py](../../../../custom_components/kraut_control/runs/lifecycle.py), [journal.py](../../../../custom_components/kraut_control/runs/journal.py), [journal_service.py](../../../../custom_components/kraut_control/runs/journal_service.py)
  - [snapshots.py](../../../../custom_components/kraut_control/runs/snapshots.py), [media_source.py](../../../../custom_components/kraut_control/media_source.py), [export.py](../../../../custom_components/kraut_control/runs/export.py)
  - [export_zip_view.py](../../../../custom_components/kraut_control/frontend/export_zip_view.py), [snapshots_view.py](../../../../custom_components/kraut_control/frontend/snapshots_view.py)
- **Zugehörige Tests:** `test_grow_journal.py`, `test_journal_crud.py`, `test_snapshots_camera.py`, `test_run_lifecycle_and_alerts.py`
- **Spezifische Prüfpunkte:**
  - **HTTP-Security & Pfad-Sicherheit:** Authentifizierung (`requires_auth`), Admin-/Zugriffsrechte, Schutz gegen Path-Traversal (`..`, Symlinks) in `snapshots_view.py`, `export_zip_view.py`, `media_source.py` und beim Löschen/Upload von Fotos; Schutz gegen übergroße Uploads/ZIP-Bomben und Non-blocking-I/O (`async_add_executor_job` für Dateisystem/ZIP).
  - **Dark-Period-Guard bei Snapshots:** Sowohl automatische (inkl. 4×/Tag) als auch manuelle Kamera-Snapshots während aktiver Blüte-Dunkelphase zuverlässig blockiert.
  - **Journal-CRUD & Run-Metadaten:** Backdating-Validierung (auch auf archivierten Runs), `g/kWh`-Berechnung bei Division-durch-0 / fehlender Energie, Konsistenz zwischen Store-Referenzen und Dateien auf Disk (Orphan-Cleanup).

#### R9 — AI Grow Check (`ai_advisor`), Setup-Advisor & Field-Guide-Backend

- **Dateien:**
  - [ai_advisor.py](../../../../custom_components/kraut_control/advisors/ai.py), [setup_advisor.py](../../../../custom_components/kraut_control/advisors/setup.py), [field_guide.py](../../../../custom_components/kraut_control/frontend/field_guide.py)
- **Zugehörige Tests:** `test_ai_analyze.py`, `test_setup_advisor.py`, `test_field_guide.py`
- **Spezifische Prüfpunkte:**
  - **AI-Sicherheit (Read-Only):** Prompt-Aufbau, keine unkontrollierte Daten-Exfiltration, robuster Umgang mit Timeouts/Fehlern von `ai_task`, Validierung hochgeladener/angehängter Bilder (Größe, MIME-Type, Temp-File-Cleanup), Prompt-Injection-Härtung durch Nutzer-Freitexte.
  - **Setup-Advisor:** Vollständigkeit der Prüfregeln (inkl. UIS-Konflikte, Sensor-Lücken, WRG/Unterdruck-Warnungen), keine falschen Warnungen bei gültigen Minimal-Setups.
  - **Field-Guide-Backend:** Performance beim Laden/Cachen der Markdown-Kapitel (kein blockierendes Disk-I/O im Event Loop), Sync mit `engine/profiles.py`.

#### R10 — Python-Dashboard-Generator, Cockpit-Widgets, WebSocket-API, Schemas & Push-Subscriptions

- **Dateien:**
  - [frontend/\_\_init\_\_.py](../../../../custom_components/kraut_control/frontend/__init__.py), [schemas.py](../../../../custom_components/kraut_control/frontend/schemas.py), [subscriptions.py](../../../../custom_components/kraut_control/frontend/subscriptions.py)
  - [generate_ws_types.py](../../../../tools/generate_ws_types.py)
  - `frontend/dashboard/`: [\_\_init\_\_.py](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py), [common.py](../../../../custom_components/kraut_control/frontend/dashboard/common.py), [guide_context.py](../../../../custom_components/kraut_control/frontend/dashboard/guide_context.py), [lung_rooms_view.py](../../../../custom_components/kraut_control/frontend/dashboard/lung_rooms_view.py), [sections_climate.py](../../../../custom_components/kraut_control/frontend/dashboard/sections_climate.py), [sections_run.py](../../../../custom_components/kraut_control/frontend/dashboard/sections_run.py), [views.py](../../../../custom_components/kraut_control/frontend/dashboard/views.py)
  - `frontend/widgets/`: [\_\_init\_\_.py](../../../../custom_components/kraut_control/frontend/widgets/__init__.py), [actuators.py](../../../../custom_components/kraut_control/frontend/widgets/actuators.py), [climate.py](../../../../custom_components/kraut_control/frontend/widgets/climate.py), [common.py](../../../../custom_components/kraut_control/frontend/widgets/common.py), [journal.py](../../../../custom_components/kraut_control/frontend/widgets/journal.py), [light_cycle.py](../../../../custom_components/kraut_control/frontend/widgets/light_cycle.py), [nav.py](../../../../custom_components/kraut_control/frontend/widgets/nav.py)
- **Zugehörige Tests:** `test_dashboard_layout.py`, `test_cockpit_widgets.py`, `test_ws_contracts.py`, `test_ws_subscriptions.py`
- **Spezifische Prüfpunkte:**
  - **WS-Push-Subscriptions (`subscriptions.py`):** Sauberes Unsubscribe bei Client-Disconnect & Entry-Unload (keine Memory-/Listener-Leaks), Coalescing-/Debounce-Timing, Schutz gegen Exceptions im Push-Callback, Fehlerverhalten bei gelöschtem/ungültigem `entry_id`, Berechtigungen (Read-Only vs. Schreib-Commands).
  - **Typed WS-Contracts (`schemas.py` & `generate_ws_types.py`):** Deckungsgleichheit von `TypedDict`-Schemas, tatsächlichen Widget-Payloads und generiertem `ws_types.ts` (Optionals, `NotRequired`, Union-Literals).
  - **Static-Resource-Auslieferung & Caching:** Korrekte Trennung zwischen Entry-Shell (`bundle/kraut-control-strategy.js`, Cache-Busting) und immutable gehashten Chunks (`bundle/chunks/`, `cache_headers=True`) — keine 404/Stale-Chunk-Probleme nach Integration-Update.
  - **Layout-Invarianten:** Grid-Alignment zusammengehöriger Kachel-Paare, korrekte `friendly_name`-Darstellung externer Geräte, Capability-Gating aller Sektionen/Karten.

---

### Block 4 — TypeScript + Lit Frontend

#### R11 — Frontend-Core, Code-Splitting, `WsSubscriptionController`, Nav, Status & Report-Download

- **Dateien:**
  - [build.mjs](../../../../frontend/build.mjs), [tsconfig.json](../../../../tsconfig.json)
  - `frontend/src/`: [index.ts](../../../../frontend/src/index.ts), [registry.ts](../../../../frontend/src/registry.ts), [strategy.ts](../../../../frontend/src/strategy.ts), [types.ts](../../../../frontend/src/types.ts), [errors.ts](../../../../frontend/src/errors.ts), [toast.ts](../../../../frontend/src/toast.ts), [export_client.ts](../../../../frontend/src/export_client.ts)
  - [ws_subscription.ts](../../../../frontend/src/controllers/ws_subscription.ts), [lazy_wrappers.ts](../../../../frontend/src/cards/lazy_wrappers.ts), [ws_types.ts](../../../../frontend/src/generated/ws_types.ts)
  - [tooltip.ts](../../../../frontend/src/components/tooltip.ts), [tokens.ts](../../../../frontend/src/styles/tokens.ts)
  - `frontend/src/cards/`: [shared.ts](../../../../frontend/src/cards/shared.ts), [nav-card.ts](../../../../frontend/src/cards/nav/nav-card.ts), [status-card.ts](../../../../frontend/src/cards/status/status-card.ts), [phase-tip-card.ts](../../../../frontend/src/cards/phase_tip/phase-tip-card.ts)
- **Zugehörige Tests:** `frontend/tests/{strategy,errors,toast,tooltip,export_client,nav_card,status_card,phase_tip_card,ws_subscription,lazy_wrappers,core_utils}.test.ts`
- **Spezifische Prüfpunkte:**
  - **Code-Splitting & `lazy_wrappers.ts`:** Verhalten bei Chunk-Ladefehler (Netzwerkabbruch / Update-Wechsel), sauberes Forwarding von `hass`, `setConfig`, `getCardSize`, `getGridOptions`, Race Conditions bei schnellem Mount → Unmount vor Chunk-Resolve; Lit CSS/HTML-Minifier in `build.mjs` (keine zerstörten Styles/Whitespace).
  - **`WsSubscriptionController`:** Garantiertes Unsubscribe in `hostDisconnected`, Fallback auf `callWS`, Verhalten bei Reconnect / Key-Wechsel / gleichzeitigen In-Flight-Subscriptions.
  - **Lit-Lifecycle & Performance:** Vermeidung unnötiger Re-Renders bei jedem `hass`-Update, Memory-Leaks bei Event-Listenern / `ResizeObserver` / Timern, Light/Dark HA-Theme-Tokens.
  - **Report-Download:** Authentifizierter `fetchWithAuth`, `URL.revokeObjectURL`-Cleanup, Fehler-Toasts.

#### R12 — Interaktive Cockpit-Widgets: Actuators, Climate-Chart & 24h-Light-Cycle

- **Dateien:**
  - [actuators-card.ts](../../../../frontend/src/cards/actuators/actuators-card.ts), `frontend/src/cards/actuators/` ([helpers.ts](../../../../frontend/src/cards/actuators/helpers.ts), [styles.ts](../../../../frontend/src/cards/actuators/styles.ts))
  - [climate-chart-card.ts](../../../../frontend/src/cards/climate_chart/climate-chart-card.ts), `frontend/src/cards/climate_chart/` ([series.ts](../../../../frontend/src/cards/climate_chart/series.ts), [styles.ts](../../../../frontend/src/cards/climate_chart/styles.ts))
  - [light-cycle-card.ts](../../../../frontend/src/cards/light_cycle/light-cycle-card.ts), `frontend/src/cards/light_cycle/` ([geometry.ts](../../../../frontend/src/cards/light_cycle/geometry.ts), [styles.ts](../../../../frontend/src/cards/light_cycle/styles.ts))
- **Zugehörige Tests:** `frontend/tests/{actuators_card,actuators_helpers,climate_chart_card,climate_series,light_cycle_card,light_cycle_geometry}.test.ts`
- **Spezifische Prüfpunkte:**
  - **Geometrie & Zeit-Logik:** 24h-Lichtzyklus über Mitternacht, 24/0 (Autoflower) und 0/24 (Drying), Sunrise/Sunset-Bögen, Zeitzonen-/DST-Korrektheit.
  - **Chart-Performance & Edge Cases:** Umgang mit leeren/lückenhaften Recorder-Serien, Ausreißern, sehr kleinen/schmalen Viewports (`@container`), Touch/Hover/Keyboard-Tooltips.
  - **Actuators & Push-Updates:** Zusammenspiel von `WsSubscriptionController` mit optimistischem UI, Exklusions-Toggle, KWL-Anzeige `In X% · Out Y%`, Race Conditions bei schnellen Klicks.

#### R13 — Grow-Journal-Card, Actions, Zwei-Ebenen-Timeline & Media-Loader

- **Dateien:**
  - [journal-card.ts](../../../../frontend/src/cards/journal/journal-card.ts)
  - `frontend/src/cards/journal/`: [actions.ts](../../../../frontend/src/cards/journal/actions.ts), [formatters.ts](../../../../frontend/src/cards/journal/formatters.ts), [media_loader.ts](../../../../frontend/src/cards/journal/media_loader.ts), [render_panels.ts](../../../../frontend/src/cards/journal/render_panels.ts), [render_timeline.ts](../../../../frontend/src/cards/journal/render_timeline.ts), [styles.ts](../../../../frontend/src/cards/journal/styles.ts), [timeline.ts](../../../../frontend/src/cards/journal/timeline.ts)
- **Zugehörige Tests:** `frontend/tests/{journal_card,journal_helpers}.test.ts`
- **Spezifische Prüfpunkte:**
  - **Push-Subscription vs. Formular-State:** Überschreibt ein eingehender `subscribe_journal`-Push laufende Benutzereingaben im Composer, Inline-Edit oder Run-Metadaten-Panel?
  - **CRUD-Robustheit & `actions.ts`:** Gleichzeitiges Editieren/Löschen, Bestätigungs-Dialoge, Backdating-Validierung, Umgang mit langen Runs (100+ Tage / viele Fotos).
  - **Media-Loader & Speicherhygiene:** Blob-URL-Caching & `revokeObjectURL` (Memory-Leak-Gefahr bei vielen Fotos), Fehler-Fallbacks, Lazy-Loading, Lightbox-Tastaturnavigation (`Escape`, Pfeiltasten, Fokus-Trap).
  - **Komplexität:** [journal-card.ts](../../../../frontend/src/cards/journal/journal-card.ts) (1.784 LOC) auf klare Entkopplung von State/Events/Rendering prüfen.

#### R14 — Field-Guide-Card, Tabs, `ai_client`, Physik-Rechner, Markdown-Renderer & SVG-Generator

- **Dateien:**
  - [field-guide-card.ts](../../../../frontend/src/cards/field_guide/field-guide-card.ts)
  - `frontend/src/cards/field_guide/`: [ai_client.ts](../../../../frontend/src/cards/field_guide/ai_client.ts), [charts.ts](../../../../frontend/src/cards/field_guide/charts.ts), [fallbacks.ts](../../../../frontend/src/cards/field_guide/fallbacks.ts), [image_resize.ts](../../../../frontend/src/cards/field_guide/image_resize.ts), [live.ts](../../../../frontend/src/cards/field_guide/live.ts), [markdown.ts](../../../../frontend/src/cards/field_guide/markdown.ts), [physics.ts](../../../../frontend/src/cards/field_guide/physics.ts), [styles.ts](../../../../frontend/src/cards/field_guide/styles.ts), [svgs.ts](../../../../frontend/src/cards/field_guide/svgs.ts), `tabs/*.ts` (6 Dateien)
  - [generate_guide_svgs.mjs](../../../../tools/generate_guide_svgs.mjs)
- **Zugehörige Tests:** `frontend/tests/{field_guide_card,field_guide_live,ai_client,markdown,physics,image_resize,svgs_charts}.test.ts`
- **Spezifische Prüfpunkte:**
  - **XSS-Sicherheit:** Tiefenprüfung von [markdown.ts](../../../../frontend/src/cards/field_guide/markdown.ts) (Links `javascript:`, HTML-Injection, Attribute-Escaping — besonders für AI-Check-Antworten), `unsafeHTML` / `unsafeSVG`-Verwendung.
  - **Physik-Parität:** Übereinstimmung zwischen [physics.ts](../../../../frontend/src/cards/field_guide/physics.ts) und [engine/psychrometrics.py](../../../../custom_components/kraut_control/engine/psychrometrics.py) sowie [fallbacks.ts](../../../../frontend/src/cards/field_guide/fallbacks.ts) und [engine/profiles.py](../../../../custom_components/kraut_control/engine/profiles.py).
  - **Image-Resize & `ai_client.ts`:** Verhalten bei sehr großen Handy-Fotos, EXIF/Canvas-Fehlerpfaden, Upload-Abbruch/Timeout, Doppelklick-Schutz.

---

### Block 5 — Sprache, Dokumentation, Tests, CI/CD & Quality Scale

#### R15 — Internationalisierung (EN/DE), `sync_translations`, UI-Strings, Icons & Dokumentation

- **Dateien:**
  - [i18n.py](../../../../custom_components/kraut_control/i18n.py), [sync_translations.py](../../../../tools/sync_translations.py)
  - [strings.json](../../../../custom_components/kraut_control/strings.json), `translations/{en,de}.json`, `locale/{en,de}.json`, `locale/field_guide/{en,de}.json`, [icons.json](../../../../custom_components/kraut_control/icons.json)
  - [README.md](../../../../README.md), `docs/*.md` (10 Dateien), `docs/guide/{en,de}/*.md` (27 Dateien)
- **Zugehörige Tests:** `test_strings.py`, `test_i18n.py`, `test_field_guide.py`
- **Spezifische Prüfpunkte:**
  - **Hassfest-String-Regeln & Sync-Tool:** Keine gequoteten `{placeholder}`, gültige Key-Syntax, vollständige `data_description`-Qualität, Robustheit von `tools/sync_translations.py` (z. B. Platzhalter-Parität zwischen EN und DE).
  - **Zentrale Frontend-Card-i18n (`XB-04`):** Generierter, typisierter Card-Übersetzungskatalog aus den Frontend-Sektionen von `locale/{en,de}.json` (z. B. `frontend/src/generated/card_i18n.ts` + `tCard(...)`) als Single Source of Truth für alle Lit-Cards — ersetzt verstreute `isDe ? ... : ...`-Fallbacks und englische Inline-Defaults.
  - **Sprach- & Fachqualität (EN/DE):** Konsistente Fachbegriffe, keine unübersetzten Rest-Keys, strikte „Kraut“-Terminologie, Abgleich der User-Doku (`CONTROLS.md`, `SETUP.md`, `DASHBOARD.md`, `AUTOMATION_EXAMPLES.md`, `PHASES_AND_VPD.md`, `IRRIGATION.md`, `DRYING_AND_CURING.md`) mit dem aktuellen Stand inkl. `[Unreleased]`-Features (WRG/ERV, Unterdruck, Journal 2.0, Activity Attribution, WS-Subscriptions).

#### R16 — Test-Architektur, CI/CD, Tooling, Security & Integration Quality Scale (Abschluss)

- **Dateien:**
  - `tests/components/kraut_control/` (40 Dateien), `frontend/tests/` (28 Dateien) & `frontend/tests/browser/` (2 Dateien)
  - [.github/workflows/ci.yml](../../../../.github/workflows/ci.yml), [.github/workflows/release.yml](../../../../.github/workflows/release.yml), [dependabot.yml](../../../../.github/dependabot.yml)
  - [manifest.json](../../../../custom_components/kraut_control/manifest.json), [pyproject.toml](../../../../pyproject.toml), [uv.lock](../../../../uv.lock), [package.json](../../../../package.json), [biome.json](../../../../biome.json), [vitest.config.ts](../../../../vitest.config.ts), [vitest.browser.config.ts](../../../../vitest.browser.config.ts), [Makefile](../../../../Makefile), [hacs.json](../../../../hacs.json)
  - [capture_screenshots.py](../../../../tools/capture_screenshots.py), [INTEGRATION_QUALITY_SCALE.md](../../INTEGRATION_QUALITY_SCALE.md), [SECURITY.md](../../../../SECURITY.md), [CHANGELOG.md](../../../../CHANGELOG.md)
- **Spezifische Prüfpunkte:**
  - **Test-Sufficiency:** Kritische Pfade mit „schwachen“ Assertions, übermäßigem Mocking oder fehlenden End-to-End-Szenarien (z. B. Multi-Tent + Lung-Room + Override + Reload); Prüfung der V8-Coverage-Excludes (`vitest.config.ts`) und der `mypy`-Overrides auf `tests.*` (`pyproject.toml`); Bewertung, ob `test:browser` (Vitest Chromium) in CI aufgenommen werden sollte.
  - **CI/CD & Supply-Chain:** Action-Pinning, Permissions (`contents: read`), Release-Gate-Integrität, `uv.lock` + `package-lock.json` Konsistenz, Abgleich `Makefile` (`check`) vs. `ci.yml` (`sync_translations.py --check`).
  - **Repo-Hygiene:** Unerwünschte Dateien (z. B. lokale `.DS_Store`-Dateien in `brand/`, `docs/`, `docs/images/`), `.gitignore`, Screenshot-Aktualität.
  - **Quality-Scale-Re-Audit:** Aktualisierung von [INTEGRATION_QUALITY_SCALE.md](../../INTEGRATION_QUALITY_SCALE.md) auf den neuesten Stand nach allen Fixes (inkl. Verweis auf `mypy --strict` ohne `pyright`, WS-Subscriptions, aktualisierte Snapshot-Anzahl).

---

## 5. Querschnitts-Backlog & Tracking-Struktur

Findings, die mehrere Slices gleichzeitig betreffen (z. B. ein gemeinsames Refactoring-Muster, einheitliches Error-Handling oder geteilte CSS-/Typ-Strukturen), werden nicht provisorisch in einem einzelnen Slice geflickt, sondern hier gesammelt und nach dem jeweiligen Block sauber als eigenes Paket umgesetzt:

| ID | Herkunft | Beschreibung | Betroffene Slices | Priorität | Status |
| :---: | :---: | --- | --- | :---: | :---: |
| `XB-01` | `R1-01` | Im Coordinator `stored_state.inspection_light_until` sofort auf `None` zurücksetzen, sobald `dark_period_light_leak_guard` das Inspektionslicht beim Eintritt in die Dunkelphase abbricht (ergänzt den sofortigen Engine-Cutoff im Standby). | `R1`, `R4` | `P1` | Erledigt (`R4-02`) |
| `XB-02` | `R2` | In `coordinator/irrigation.py` (`rollover_daily_budget_if_needed`) prüfen, ob `LOCKED_DAILY_CAP` beim lokalen Mitternachts-Rollover bewusst gelatcht bleiben soll (manuelle Sicherheitsbestätigung) oder explizit dokumentiert/behandelt werden muss. | `R2`, `R4` | `P2` | Erledigt (`R4-03`: bleibt gelatcht + Clear Lockout setzt Tagesbudget gezielt zurück) |
| `XB-03` | `R3-09` | Telemetrie (`coordinator/faults.py`), Repairs (`repairs.py`) und Cockpit-Widgets (`frontend/widgets/{actuators,nav}.py`) prüfen aktuell `isinstance(adapter, AcInfinityUisAdapter)` statt auch `SwitchedDimmerAdapter` (mit innerem UIS-Dimmer über `has_controller_mode_conflict()` / `mode_entity_id`) zu berücksichtigen. | `R3`, `R4`, `R7`, `R10` | `P2` | Erledigt (`R4-08`, `R7-03` & `R10-05`) |
| `XB-04` | `R12` | Zentralen, typisierten Frontend-i18n-Helper (z. B. generiertes `frontend/src/generated/card_i18n.ts` aus den Card-Sektionen von `locale/{en,de}.json` + `tCard(...)`) einführen, um alle Inline-Fallbacks (`isDe ? ... : ...` und englische `_lbl`-Defaults) in sämtlichen Lit-Cards durch eine einzige JSON-Quelle zu ersetzen. | `R11`–`R15` | `P2` | Erledigt (`R15-03` & `R15-04`: `card_i18n.ts` + `tCard`/`resolveCardLabels` über alle Lit-Cards) |

---

## 6. Meilensteine

- **Meilenstein 1:** Nach `R3` (gesamter Safety-, Physik- und Hardware-Kern auditiert & gehärtet)
- **Meilenstein 2:** Nach `R7` (gesamte Home-Assistant-Integration-Schicht auditiert)
- **Meilenstein 3:** Nach `R10` (gesamtes Python-Backend inkl. Media/Export/AI/WS-Subscriptions/Dashboard auditiert)
- **Meilenstein 4:** Nach `R14` (gesamtes TypeScript+Lit-Frontend inkl. Lazy-Bundle & Push-Subscriptions auditiert)
- **Meilenstein 5:** Nach `R16` (i18n, Doku, CI/CD, Quality Scale & Release-Readiness)
