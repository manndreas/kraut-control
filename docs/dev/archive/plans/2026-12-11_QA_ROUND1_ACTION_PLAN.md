# KrautControl — Maßnahmenplan aus der Q&A-Runde

> **Archived (`v0.9.0`, 2026-12-11):** Waves 1–3 were implemented and shipped in `v0.9.0`. Remaining deferred items (#8 HACS Default submission, #9 Stage 2 native AI service, #11 multi-plant irrigation extensions, #12 optional options-menu link) were migrated to [Feature Ideas & Backlog](../../IDEAS.md).

Konkrete, umsetzbare Doings abgeleitet aus [QA_ROUNDS_1_2.md](../qa/2026-12-10_QA_ROUNDS_1_2.md), jeweils mit realistischer **Aufwands-** und **Risikoeinschätzung** (inkl. Berücksichtigung der Repo-Qualitätsgates: `>= 98 %` Branch-Coverage, `mypy --strict`, `pyright`, `ruff`, Syrupy-Snapshots, Hassfest und 10 Übersetzungen).

## Legende

- **Aufwand:** `XS` (< 1 h) · `S` (1–3 h) · `M` (½–1 Tag) · `L` (1–3 Tage)
- **Risiko:** `Niedrig` (Doku/UI ohne Eingriff in Regelung) · `Mittel` (Flow-/Schema-/Frontend-Änderungen oder neue Adapter/Services) · `Hoch` (Eingriff in Sicherheits-/Steuerungslogik, Multi-Tent-Arbitrierung oder Aktor-Koordination)

## Gesamtübersicht

| # | Thema | Aufwand | Risiko | Empfohlene Welle |
| --- | --- | --- | --- | --- |
| **1** | Abweichende Zelt-Werte im Field Guide anzeigen | `M` | `Niedrig` | Welle 2 (nach/mit #7) |
| **2** | Musterbasierte Adapter (`SwitchedDimmer` + Hardware-Rezepte) | `S` (Doku) / `M` (Adapter) | `Niedrig` (Doku) / `Mittel` (Adapter) | Welle 3 |
| **3** | Terminologie „60/60“ direkt in der UI erklären | `XS` | `Niedrig` | Welle 1 (Quick Win) |
| **4** | Kamera-Support für WebRTC-Setups verbessern | `S`–`M` | `Niedrig`–`Mittel` | Welle 2 |
| **5** | Lung-Room-Temperaturgrenzen (`min`/`max_room_temp_c`) | `M` | `Mittel` | Welle 3 |
| **6** | Neues Field-Guide-Kapitel 10 (Physik & Formeln für Nerds) | `M` | `Niedrig` | Welle 2 |
| **7** | Doppelte Phasen-/Substrat-Tabellen im Field Guide bereinigen | `S` | `Niedrig` | Welle 1 (Quick Win) |
| **8** | Einsteigerfreundlichkeit (HA- & Grow-Neulinge) verbessern | `S`–`M` | `Niedrig`–`Mittel` | Welle 1 & 2 |
| **9** | Optionale KI-Analyse (`ai_task`) per Blueprint / Service | `S` (Blueprint) / `M` (Service) | `Niedrig` (Blueprint) / `Mittel` (Service) | Welle 3 |
| **10** | „No AI in operation / 100 % lokal & offline“ klar positionieren | `XS` | `Niedrig` | Welle 1 (Quick Win) |
| **11** | Multi-Pflanzen-Bewässerung (Master-Pumpe, Queue, Custom VWC) | `M`–`L` | `Mittel`–`Hoch` | Welle 4 (Post-v1.0) |
| **12** | Subtile GitHub-Sponsors- & Ko-fi-Links integrieren | `XS` | `Niedrig` | Welle 1 (Quick Win) |

---

## 1. Abweichende konfigurierte Werte im Field Guide anzeigen

Bezug: [QA_ROUNDS_1_2.md #1](../qa/2026-12-10_QA_ROUNDS_1_2.md#1-tatsächlich-konfigurierte-werte-im-field-guide-anzeigen-wenn-sie-von-den-empfehlungen-abweichen--gute-idee)

- **Aufwand:** `M` — Betrifft Python-Payload ([`dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py), [`field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py)), JS-Rendering ([`kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts)) sowie Tests & Syrupy-Snapshots ([`test_field_guide.py`](../../../../tests/components/kraut_control/test_field_guide.py), [`test_snapshots.py`](../../../../tests/components/kraut_control/test_snapshots.py)).
- **Risiko:** `Niedrig` — Reine Anzeige-Erweiterung ohne Eingriff in die Engine. Einziges UX-Risiko ist Überladung bei Multi-Tent-Setups; durch „nur bei Abweichung“ und kompakte Zelt-Zusammenfassung leicht vermeidbar.

### Doings (#1)

- [x] In [`frontend/dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py) `active_entries` für **alle** geladenen Zelte (auch bei 1 Zelt) erzeugen und pro Zelt nur echte Abweichungen vom jeweiligen Basis-`PhaseProfile` / `SubstrateProfile` serialisieren (Photoperiode, Tag-/Nacht-Temp, Ziel-rF inkl. AKF/Haube, Blatt-VPD, Blatt-Temp-Offset, `pulse_seconds`, `burp_alert_rh_pct` — jeweils inkl. Ursache wie *Offset*, *Custom Recipe*, *AKF-Limit*). Damit entfällt auch die aktuelle Einschränkung, dass AKF/Dome/Autoflower im Guide-Tab nur von `first_entry` kommen.
- [x] In [`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py) (`build_phase_tip_markdown`) `effective_targets` mit dem unmodifizierten `PHASE_PROFILES[phase]` vergleichen und bei Abweichung in der Kopfzeile kompakt markieren (z. B. aktiv konfiguriert vs. Standard-Empfehlung).
- [x] In [`frontend/kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts) im Tab *Zielwerte* nur dann einen kompakten Abschnitt „Abweichende Konfigurationen deiner Zelte“ (oder dezente Sub-Zeile) rendern, wenn mindestens eine Abweichung vorliegt.
- [x] Unit-Tests in [`test_field_guide.py`](../../../../tests/components/kraut_control/test_field_guide.py) für Standard-Setup (keine Abweichungsbox), Offset-/Custom-Recipe-Setup und Multi-Tent ergänzen sowie Dashboard-Snapshots prüfen/aktualisieren.

---

## 2. Dedizierte Adapter vs. markenagnostische Muster-Adapter

Bezug: [QA_ROUNDS_1_2.md #2](../qa/2026-12-10_QA_ROUNDS_1_2.md#2-sollten-wir-mehr-dedizierte-adapter-für-gängige-marken-einbauen)

- **Aufwand:** `S` für Hardware-Rezepte-Doku · `M` für den generischen `SwitchedDimmerAdapter` (Adapter + Flow/Schema + `CONFIG_ENTRY_MINOR_VERSION`-Migration + 10 Übersetzungen + Tests).
- **Risiko:** `Niedrig` für Doku · `Mittel` für `SwitchedDimmerAdapter` (Synchronisierung von `switch` + `number`/`light` inkl. `ManualOverrideTracker`-Echo-Unterdrückung und Dunkelphasen-Sicherheit, sodass das Relais beim Einschalten/Ausschalten nicht gegen den Dimmer kämpft).

### Doings (#2)

- [x] Eine kompakte Doku-Seite `docs/HARDWARE_RECIPES.md` (verlinkt aus [`README.md`](../../../../README.md) & [`docs/SETUP.md`](../../../SETUP.md)) anlegen, die gängige Marken-Setups (*AC Infinity UIS*, *SANlight/MeanWell + Shelly 0–10 V*, *Prima Klima/Ruck EC + ESPHome*, *Trotec/Govee + Smart Plug*) auf die bestehenden generischen Adapter mappt.
- [x] Optionales Composite-Pattern `SwitchedDimmerAdapter` (`switch.*` Netzschalter + `number.*`/`light.*` Dimmer) in [`adapters/composite.py`](../../../../custom_components/kraut_control/adapters/composite.py) & [`adapters/factory.py`](../../../../custom_components/kraut_control/adapters/factory.py) konzipieren und umsetzen (z. B. optionales Feld `grow_light_power_switch` im Erweitert-Bereich, damit `0–10 V`-LEDs in der Dunkelphase sauber stromlos geschaltet werden).
- [x] Keine markenspezifischen Einzel-Adapter auf Vorrat anlegen; `AcInfinityUisAdapter` erst bei konkreten Nutzer-Issues mit Entity-Dumps zu einem generischen `ModeAndLevelAdapter` (auch für Licht/Umluft) verallgemeinern.

---

## 3. Terminologie „60/60 Drying“ direkt im Programm erklären

Bezug: [QA_ROUNDS_1_2.md #3](../qa/2026-12-10_QA_ROUNDS_1_2.md#3-warum-heißt-es-6060-drying)

- **Aufwand:** `XS` — Reine Text-Anpassung an 3–4 Stellen (EN/DE), kein Schema- oder Logik-Umbau.
- **Risiko:** `Niedrig` — Keine funktionalen Risiken; lediglich bestehende String-/Guide-Tests und Snapshots prüfen.

### Doings (#3)

- [x] In [`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py) im ersten Tipp von `_PHASE_GUIDANCE[GrowthPhase.DRYING]` (EN & DE) kurz die Herkunft erklären: US-Faustformel `60 °F` (≈ `15,5 °C`) / `60 % rF`, wohnraumtauglich geregelt auf `18–20 °C` & `55–60 % rF`.
- [x] Denselben knappen Klammerhinweis in `_GUIDE_TEXT[...]["drying_checklist"]` ([`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py)) sowie in Kapitel 08 von `CHAPTERS_QUICK` ([`frontend/kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts)) ergänzen.
- [x] In der Einleitung von [`docs/DRYING_AND_CURING.md`](../../../DRYING_AND_CURING.md) einen kurzen Erklärsatz zur Herkunft von `60/60` und dem `18–20 °C`-Wohnraum-Zielkorridor hinzufügen.

---

## 4. Kamera-Integration für WebRTC-Setups in Home Assistant erweitern

Bezug: [QA_ROUNDS_1_2.md #4](../qa/2026-12-10_QA_ROUNDS_1_2.md#4-die-kameraintegration-funktioniert-nicht-mit-meinem-webrtc-setup-in-ha--wie-könnte-man-das-lösen)

- **Aufwand:** `S` für konfigurierbares `camera_view` (`auto` vs. `live`) · `M` inkl. optionaler `custom:webrtc-camera`-Unterstützung, optionaler Stream-URL, 10 Übersetzungen, Migration und Tests.
- **Risiko:** `Niedrig`–`Mittel` — `camera_view: "live"` ist natives HA-Standardverhalten (sehr geringes Risiko). Bei `custom:webrtc-camera` besteht das kleine UX-Risiko, dass Nutzer die Option aktivieren, ohne die HACS-Karte installiert zu haben → klarer Hilfetext in `data_description` erforderlich. Für Snapshots weiterhin nur HA-`camera.*`/`image.*`-Entities nutzen (kein SSRF-Risiko durch freie Backend-HTTP-URLs).

### Doings (#4)

- [x] In [`const.py`](../../../../custom_components/kraut_control/const.py), [`flow_helpers.py`](../../../../custom_components/kraut_control/flows/helpers.py) und [`options_flow.py`](../../../../custom_components/kraut_control/flows/options.py) eine Kamera-Option `camera_view` (`auto` / `live`, Standard `auto`) ergänzen und in [`frontend/dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py) in der Zelt-Detailansicht anwenden (damit HA Core's natives WebRTC sofort greift).
- [x] Optionalen Karten-Typ `camera_card_type` (`picture_entity` Standard vs. `webrtc_camera`) + optionales Feld `camera_stream_url` (RTSP-URL oder `go2rtc`-Streamname) ergänzen; bei Wahl von `webrtc_camera` in [`frontend/dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py) eine `custom:webrtc-camera`-Karte rendern (mit Hinweis in den Übersetzungen, dass `AlexxIT/WebRTC` installiert sein muss).
- [x] In [`docs/SETUP.md`](../../../SETUP.md) und [`docs/DIAGNOSTICS.md`](../../../DIAGNOSTICS.md) das `go2rtc`-Rezept (*Generic Camera* mit `/api/frame.jpeg?src=<stream>` als Still-Image-URL für Snapshots/Timelapse + RTSP-Stream-URL) dokumentieren.
- [x] Alle 10 Sprachdateien ([`strings.json`](../../../../custom_components/kraut_control/strings.json), [`translations/*.json`](../../../../custom_components/kraut_control/translations)), `CONFIG_ENTRY_MINOR_VERSION` / [`migration.py`](../../../../custom_components/kraut_control/persistence/migration.py) (falls nötig) sowie Flow- und Dashboard-Tests aktualisieren.

---

## 5. Konfigurierbare Lung-Room-Temperaturgrenzen (z. B. Schlafzimmer-Komfortband)

Bezug: [QA_ROUNDS_1_2.md #5](../qa/2026-12-10_QA_ROUNDS_1_2.md#5-konfigurierbare-lung-room-schwellwerte-z-b-schlafzimmer-nicht-unter-20-c--können-wir-das-schon)

- **Aufwand:** `M` — Erfordert Erweiterungen in [`const.py`](../../../../custom_components/kraut_control/const.py), [`engine/models.py`](../../../../custom_components/kraut_control/engine/models.py), [`engine/controller.py`](../../../../custom_components/kraut_control/engine/controller.py), [`engine/arbiter.py`](../../../../custom_components/kraut_control/engine/arbiter.py), [`coordinator.py`](../../../../custom_components/kraut_control/coordinator/__init__.py), [`flow_helpers.py`](../../../../custom_components/kraut_control/flows/helpers.py), [`subentry_flow.py`](../../../../custom_components/kraut_control/flows/subentry.py), 10 Übersetzungen, Doku und Tests.
- **Risiko:** `Mittel` — Greift in die Lung-Room-Regelung und Multi-Tent-Arbitrierung ein. Kritisch: `P1`-Bausubstanz-/Schimmelschutz (`room_mold_breach`) darf durch Komfortgrenzen nicht stillschweigend ausgehebelt werden, und bei bestehenden Setups müssen die Defaults (`16,0 °C` / `26,0 °C`) exakt das bisherige Verhalten bewahren.

### Doings (#5)

- [x] Im `lung_room`-Subentry ([`flow_helpers.py`](../../../../custom_components/kraut_control/flows/helpers.py), [`subentry_flow.py`](../../../../custom_components/kraut_control/flows/subentry.py)) zwei optionale Komfortgrenzen ergänzen: `min_room_temp_c` (Default `16,0 °C`, z. B. Bereich `12–26 °C`) und `max_room_temp_c` (Default `26,0 °C`, z. B. Bereich `16–32 °C`) inkl. Validierung (`min < max`) und automatischer Synchronisation in `_sync_shared_lung_room_siblings`.
- [x] In [`engine/controller.py`](../../../../custom_components/kraut_control/engine/controller.py) (`_build_lung_room_demand`) die hardcodierten `16.0` / `26.0` ersetzen und als **passiven Guardrail** umsetzen:
  - Kein `req_cool` und kein `P3`-Raumlüftungs-Boost mit kälterer Außenluft, sobald der Lung Room `<= min_room_temp_c` ist; Kühl-Zieltemperatur nach unten auf `min_room_temp_c` begrenzen.
  - Kein `req_heat`, sobald der Lung Room `>= max_room_temp_c` ist; Heiz-Zieltemperatur nach oben auf `max_room_temp_c` begrenzen.
  - Echten `P1`-Schimmelschutz (`room_mold_breach`) gemäß `P0`–`P4`-Hierarchie übergeordnet halten.
- [x] In [`engine/arbiter.py`](../../../../custom_components/kraut_control/engine/arbiter.py) bei mehreren Zelten im selben Lung Room konservativ arbitrieren (engstes gemeinsames Komfortband).
- [x] Umfassende Engine- & Flow-Tests ([`test_engine_lung_room.py`](../../../../tests/components/kraut_control/test_engine_lung_room.py), [`test_subentry_flow.py`](../../../../tests/components/kraut_control/test_subentry_flow.py)) sowie Doku in [`docs/SETUP.md`](../../../SETUP.md) und [`docs/PHASES_AND_VPD.md`](../../../PHASES_AND_VPD.md) ergänzen.

---

## 6. Neues Field-Guide-Kapitel 10: Physik, Formeln & Regelungstechnik („Nerd-Kapitel“)

Bezug: [QA_ROUNDS_1_2.md #6](../qa/2026-12-10_QA_ROUNDS_1_2.md#6-ein-nerd-kapitel-im-grow-guide-mit-den-mathematischen-und-physikalischen-formeln-der-integration--gute-idee)

- **Aufwand:** `M` — Zwei strukturgleiche Kapitel (EN & DE) mit überprüften Formeln + Rechenbeispielen, plus Registrierung in den Indizes, im Frontend und in den Tests.
- **Risiko:** `Niedrig` — Keine Laufzeit- oder Regelungsrisiken; wichtig ist nur sauberer Sync mit den echten Engine-Konstanten, Einhaltung der „Kraut“-Terminologie und Bestehen von `markdownlint-cli2` + [`test_field_guide.py`](../../../../tests/components/kraut_control/test_field_guide.py).

### Doings (#6)

- [x] Zweisprachiges Kapitel 10 anlegen: `docs/guide/en/10-physics-formulas-and-control-theory.md` und `docs/guide/de/10-physik-formeln-und-regelungstechnik.md` — inkl. GitHub-LaTeX-Gleichungen, kurzen 1-Zeilen-Rechenbeispielen und direkten Links auf [`engine/psychrometrics.py`](../../../../custom_components/kraut_control/engine/psychrometrics.py), [`engine/photoperiod.py`](../../../../custom_components/kraut_control/engine/photoperiod.py), [`engine/fusion.py`](../../../../custom_components/kraut_control/engine/fusion.py), [`engine/controller.py`](../../../../custom_components/kraut_control/engine/controller.py) und [`engine/arbiter.py`](../../../../custom_components/kraut_control/engine/arbiter.py):
  - Alduchov-Eskridge-Magnus ($e_s$, $e_a$), Air- vs. Leaf-VPD, Stomata-Rampe, Taupunkt & Spread, absolute Luftfeuchte ($\text{g/m}^3$), Konstante-AH-Nachtspike-Prognose, quadratischer AKF-Verschleiß
  - PPFD ↔ DLI, Lux → PPFD (`0,0185`), lineares Thermal Dimming (`31–43 °C`)
  - Median-Ausreißerfilter, gewichtete Sensorfusion, PI-Anti-Windup und `P0`–`P4`-Hierarchie
- [x] Kapitel 10 in [`docs/guide/en/README.md`](../../../guide/en/README.md), [`docs/guide/de/README.md`](../../../guide/de/README.md), `CHAPTERS` ([`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py)) und `CHAPTERS_QUICK` ([`frontend/kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts)) eintragen.
- [x] [`test_field_guide.py`](../../../../tests/components/kraut_control/test_field_guide.py) aktualisieren (Dateizahl `23 -> 25` + Sync-Check ausgewählter Formel-Konstanten gegen `engine/`), `markdownlint-cli2` ausführen und Snapshots prüfen.

---

## 7. Doppelte Phasen- und Substrat-Tabellen im Field Guide bereinigen

Bezug: [QA_ROUNDS_1_2.md #7](../qa/2026-12-10_QA_ROUNDS_1_2.md#7-im-field-guide-stehen-die-phasen-zielwerte-doppelt-oben-im-tab-und-immer-noch-einmal-unten--wie-lösen)

- **Aufwand:** `S` — Schlanker Umbau in [`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py) & [`frontend/kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts) plus Anpassung der Field-Guide- und Snapshot-Tests.
- **Risiko:** `Niedrig` — Reine UI-Bereinigung; darauf achten, dass die `60/60`-Trocknungs- & Curing-Checkliste dabei nicht verloren geht und ungenutzte Helper sauber entfernt werden (wegen `>= 98 %` Coverage-Gate!).

### Doings (#7)

- [x] Die kurze `60/60`-Trocknungs- & Curing-Checkliste (EN & DE, inkl. `60/60`-Erklärung aus #3) in [`frontend/kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts) übernehmen (z. B. kompakt unterhalb der Tabellen im Tab *Zielwerte*).
- [x] In [`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py) (`build_field_guide_view`) die redundanten Markdown-Sektionen 2 & 3 (doppelte Phasen-Matrix, Substrat-Tabelle und Kapitel-Links) entfernen und nicht mehr benötigte Builder sauber aufräumen.
- [x] [`test_field_guide.py`](../../../../tests/components/kraut_control/test_field_guide.py) und Syrupy-Snapshots aktualisieren sowie `node --check` auf der JS-Card ausführen.

---

## 8. Einsteigerfreundlichkeit für HA- und Grow-Neulinge verbessern

Bezug: [QA_ROUNDS_1_2.md #8](../qa/2026-12-10_QA_ROUNDS_1_2.md#8-kann-jemand-mit-wenig-bis-keiner-ahnung-von-ha-und-growen-krautcontrol-installierennutzen--oder-sollten-wir-nachbessern)

- **Aufwand:** `S` für Doku-, Übersetzungs- und Phasen-Tipp-Verbesserungen · `M` inkl. Umbau von Setup-Schritt 2 (`Erweitert`-Sektion) und ggf. Default-Modus-Überarbeitung (inkl. 10 Übersetzungen & Flow-Tests).
- **Risiko:** `Niedrig`–`Mittel` — Doku- & Text-Verbesserungen sind risikolos. Bei Änderungen am `ConfigFlow` (eingeklappte `section` in Schritt 2 oder Änderung des Default-`operating_mode`) müssen `reconfigure`, alle Flow-Tests ([`test_config_flow.py`](../../../../tests/components/kraut_control/test_config_flow.py), [`test_options_flow.py`](../../../../tests/components/kraut_control/test_options_flow.py), [`test_subentry_flow.py`](../../../../tests/components/kraut_control/test_subentry_flow.py)) und das Demo-Screenshot-Skript ([`tools/capture_screenshots.py`](../../../../tools/capture_screenshots.py)) sauber mitgezogen werden.

### Doings (#8)

- [x] In [`README.md`](../../../../README.md) und [`docs/SETUP.md`](../../../SETUP.md) einen kompakten Abschnitt *„Neu bei Home Assistant?“* (Voraussetzung: Sensoren/Steckdosen zuerst in HA anlegen + HACS-Kurzpfad), eine *„Tag-1-Checkliste nach dem Setup“* sowie einen kurzen Hinweis zu fehlenden Sensoren im Dropdown (`device_class: temperature` / `humidity`) ergänzen.
- [x] In [`flow_helpers.py`](../../../../custom_components/kraut_control/flows/helpers.py) (`build_step_actuators_schema`) die beiden Profi-Felder `exhaust_mode_select` und `exhaust_power_sensor` in eine eingeklappte `Erweitert`-Sektion verschieben (oder nur noch in Options/Reconfigure anzeigen), damit Schritt 2 für Anfänger deutlich ruhiger wird.
- [x] In [`strings.json`](../../../../custom_components/kraut_control/strings.json) und allen [`translations/*.json`](../../../../custom_components/kraut_control/translations) in Schritt 3 klar hervorheben, dass *Advisor / Shadow Mode* für die ersten 24 h (besonders bei laufendem Grow) empfohlen wird, und zentrale Begriffe (*Lung Room*, *Autoflower*) am ersten Kontaktpunkt kurz in Alltagssprache einordnen.
- [x] Im Cockpit-Phasen-Tipp ([`frontend/field_guide.py`](../../../../custom_components/kraut_control/frontend/field_guide.py), `_PHASE_GUIDANCE`) pro Phase eine knappe 1-Zeilen-Orientierung ergänzen (*„Wann weiter zur nächsten Phase?“*).
- [ ] Mittelfristig (externer Prozess): KrautControl für das offizielle **HACS Default Repository** einreichen, damit der „Custom Repository“-Schritt für HA-Neulinge komplett entfällt.

---

## 9. Optionale KI-Analyse über Home Assistant `ai_task` (Button / Automation)

Bezug: [QA_ROUNDS_1_2.md #9](../qa/2026-12-10_QA_ROUNDS_1_2.md#9-kamera-bilder--sensor-logs-an-die-in-home-assistant-hinterlegte-ki-zur-analyse-senden--per-button-oder-automation)

- **Aufwand:** `S` für Stufe 1 (importierbarer HA-Blueprint) · `M` für Stufe 2 (native Service-Action `kraut_control.analyze_growbox` + optionaler Dashboard-Button + Tests + 10 Übersetzungen).
- **Risiko:** `Niedrig` für den Blueprint (0 Eingriff in den Core) · `Mittel` für die native Service-Action (Abhängigkeit von optionaler `ai_task`-Plattform, saubere Fehlerbehandlung wenn kein Vision-/AI-Task-Provider existiert, strikte Einhaltung von Dunkelphasen-Schutz & Recorder-Hygiene).

### Doings (#9)

- [x] **Stufe 1 (empfohlener Start):** Einen optionalen, importierbaren HA-Blueprint `blueprints/automation/kraut_control/ai_grow_check.yaml` erstellen, der `kraut_control.export_run_data` (Format `markdown` oder `json`) + optional den letzten Tages-Snapshot/Kamera an HA Core's natives `ai_task.generate_data` übergibt (mit konservativem Diagnose-Prompt, Read-Only, lokalem Ollama-Hinweis) und das Ergebnis als Notification sendet; in [`docs/AUTOMATION_EXAMPLES.md`](../../../AUTOMATION_EXAMPLES.md) dokumentieren.
- [ ] **Stufe 2 (optional nach Praxistest):** Falls sich der Blueprint bewährt, eine rein beratende Service-Action `kraut_control.analyze_growbox` (`SupportsResponse.OPTIONAL`, `ai_task` in `after_dependencies`, strikt ohne Dunkelphasen-Foto-Trigger) inkl. optionalem Dashboard-Button (nur sichtbar bei expliziter Aktivierung / gewählter `ai_task`-Entity) nachziehen.

---

## 10. „No AI in operation“ (100 % lokal, offline & deterministisch) positionieren

Bezug: [QA_ROUNDS_1_2.md #10](../qa/2026-12-10_QA_ROUNDS_1_2.md#10-no-ai-used-during-operation-als-qualitätsmerkmal--lokal-offline--deterministisch-trotz-optionaler-ki-analyse)

- **Aufwand:** `XS` — Reine Doku-/Positionierungs-Anpassung.
- **Risiko:** `Niedrig` — Kein technisches Risiko; nur darauf achten, dass die Formulierung sauber zwischen *0 % KI im Regelbetrieb* und *optionaler, rein beratender KI-Analyse* (#9) trennt.

### Doings (#10)

- [x] In [`README.md`](../../../../README.md) in der „At a Glance“-Tabelle eine eigene Zeile ergänzen (z. B. **„100 % local, offline & deterministic — zero cloud, zero AI in the control loop“**) und klarstellen, dass alle Regel- und Sicherheitsentscheidungen rein physikalisch und offline laufen.
- [x] Im neuen Formel-Kapitel 10 (#6) und in [`docs/PHASES_AND_VPD.md`](../../../PHASES_AND_VPD.md) das Prinzip „deterministische Psychrometrie statt Black-Box-KI“ kurz als Architektur-Leitbild festhalten.

---

## 11. Mehrere Pflanzen mit unterschiedlichem Wasserbedarf im selben Zelt

Bezug: [QA_ROUNDS_1_2.md #11](../qa/2026-12-10_QA_ROUNDS_1_2.md#11-wie-funktioniert-das-aktuell-mit-mehreren-pflanzen-in-einem-zelt-die-unterschiedliche-bewässerungsbedürfnisse-haben)

- **Aufwand:** `S` für Doku & Validierungs-Schutz · `M` für optionale Custom-VWC-Grenzen pro Zone · `L` für eine gemeinsame Master-Pumpe + sequenzielle Zonen-Queue (Engine-State-Machine, Persistenz in [`store.py`](../../../../custom_components/kraut_control/persistence/store.py), Coordinator-Dispatch, Schema-Migration, 10 Übersetzungen, umfangreiche Edge-Case-Tests).
- **Risiko:** `Mittel`–`Hoch` — Bewässerung ist ein `P0`-Hochwassersicherheitsbereich! Bei Master-Pumpe + Ventil-Sequenzierung müssen Leck-Lockout, Leer-Tank-Erkennung, Ventil-Vorlauf/Nachlauf, Neustart-Persistenz und `ΔVWC`-Watchdog in jeder Teilphase absolut wasserdicht bleiben.

### Doings (#11)

- [ ] **Quick Win (Doku & Schutz):** In [`docs/IRRIGATION.md`](../../../IRRIGATION.md) klar dokumentieren, wie Multi-Pflanzen-Setups heute über `1..N` `irrigation_zone`-Subentries aufgebaut werden (eigene kleine Pumpe pro Zone vs. Workaround für gemeinsame Master-Pumpe + Einzelventile) — und in [`subentry_flow.py`](../../../../custom_components/kraut_control/flows/subentry.py) prüfen/warnen, falls zwei Zonen versehentlich denselben `irrigation_actuator` wählen.
- [ ] **Erweiterung A (`M`):** Optionale VWC-Zielband-Überschreibung (`custom_vwc_low_pct` / `custom_vwc_high_pct`) pro `irrigation_zone`-Subentry in [`engine/irrigation.py`](../../../../custom_components/kraut_control/engine/irrigation.py) & [`flow_helpers.py`](../../../../custom_components/kraut_control/flows/helpers.py) ergänzen, damit Pflanzen im selben Substrat individuell trockener/feuchter gesteuert werden können.
- [ ] **Erweiterung B (`L`, ggf. zunächst in [`docs/dev/IDEAS.md`](../../IDEAS.md) parken):** Gemeinsame `master_pump`-Koordination + sequenzielle Zonen-Queue (immer nur 1 Ventil aktiv, definierte Ventil-Öffnungs-/Schließreihenfolge, gemeinsamer `P0`-Abbruch) erst nach einem dedizierten Design-/Sicherheitsplan unter `docs/dev/plans/` umsetzen.

---

## 12. Subtile GitHub-Sponsors- & Ko-fi-Links integrieren

Bezug: [QA_ROUNDS_1_2.md #12](../qa/2026-12-10_QA_ROUNDS_1_2.md#12-links-zu-github-sponsors--ko-fi-subtil-in-der-integration-platzieren--wo-wäre-das-möglich)

- **Aufwand:** `XS` — Wenige Zeilen in 2–3 Dateien, kein Schema- oder Logik-Umbau.
- **Risiko:** `Niedrig` — Keine funktionalen Risiken; bei Änderungen an `strings.json` alle 10 Übersetzungen synchron halten (`test_strings.py`).

### Doings (#12)

- [x] In [`README.md`](../../../../README.md) unter `## Contributing & Support` einen einzelnen, sachlichen Satz mit Links zu `https://github.com/sponsors/manndreas` und `https://ko-fi.com/manndreas` ergänzen (erscheint dank `"render_readme": true` in [`hacs.json`](../../../../hacs.json) automatisch auch in HACS innerhalb von Home Assistant).
- [x] In [`frontend/kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts) ganz unten im Card-Footer (oder im Tab *Handbuch*) eine unaufdringliche 1-Zeilen-Fußzeile in `--secondary-text-color` (`0.78rem`) mit dezenten Links zu GitHub Sponsors & Ko-fi hinzufügen (EN & DE).
- [ ] Optional: In `options.step.init.description` ([`strings.json`](../../../../custom_components/kraut_control/strings.json) + alle 10 [`translations/*.json`](../../../../custom_components/kraut_control/translations)) einen diskreten Footer-Link ergänzen.

---

## Empfohlene Umsetzungsreihenfolge (Wellen)

Um Snapshot-Updates, Übersetzungen und Frontend-Änderungen sinnvoll zu bündeln statt Dateien mehrfach anzufassen:

1. **Welle 1 — Schnelle UX- & Doku-Quick-Wins (`XS`–`S`, Risiko `Niedrig`):**
   - **#10** („No AI in operation“ in `README.md`) + **#12** (subtile Sponsor-Links in `README.md` & Field-Guide-Footer) + **#3** („60/60“-Erklärung) + **#7** (doppelte Field-Guide-Tabellen aufräumen) + **#8** (Doku-Teil & „Wann nächste Phase?“-Tipps).
2. **Welle 2 — Field Guide & Kamera-Komfort (`S`–`M`, Risiko `Niedrig`–`Mittel`):**
   - **#1** (abweichende Zelt-Werte im aufgeräumten Field Guide aus #7) + **#6** (Nerd-Kapitel 10 Physik & Formeln) + **#4** (`camera_view: live` + optionales `custom:webrtc-camera` & `go2rtc`-Doku) + **#8** (Setup-Schritt 2 `Erweitert`-Sektion).
3. **Welle 3 — Erweiterte Steuerung & Ökosystem (`S`–`M`, Risiko `Mittel`):**
   - **#5** (Lung-Room `min_room_temp_c` / `max_room_temp_c`) + **#2** (`HARDWARE_RECIPES.md` + optional `SwitchedDimmerAdapter`) + **#9** (optionaler `ai_grow_check.yaml`-Blueprint via `ai_task`).
4. **Welle 4 — Spezialisierte Bewässerungs-Ausbaustufen (`M`–`L`, Risiko `Mittel`–`Hoch`):**
   - **#11** (erst Doku + Duplikat-Aktor-Check, dann optionale Custom-VWC-Grenzen pro Zone; Master-Pumpe + Queue als separates vertikales Feature-Slice mit eigenem Sicherheitsplan).
