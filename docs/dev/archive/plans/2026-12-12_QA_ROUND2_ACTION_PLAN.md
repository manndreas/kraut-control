# KrautControl — Priorisierter Aktionsplan & Offene Fragen

> **Archived (`v0.10.0`, 2026-12-11):** 12 der 18 Ideen aus diesem Plan wurden in `v0.10.0` umgesetzt und in [IDEAS_ARCHIVE.md](../IDEAS_ARCHIVE.md) archiviert. Die 6 verbleibenden offenen Ideen (`#2`, `#3`, `#5`, `#7`, `#8`, `#20`) sowie deren offene Entscheidungen (`O2`, `O3`, `O7`, `O9`, `O11`) wurden zentral in [IDEAS.md](../../IDEAS.md) konsolidiert.  
> **Quellen:** [Feature Ideas & Backlog](../../IDEAS.md), [Implemented Archive](../IDEAS_ARCHIVE.md) & [QA_ROUNDS_1_2.md](../qa/2026-12-10_QA_ROUNDS_1_2.md)

Dieser Plan bündelt alle offenen Ideen aus [`IDEAS.md`](../../IDEAS.md) in eine
technisch saubere, risiko- und nutzenpriorisierte Reihenfolge — inklusive
Abhängigkeiten (z. B. *erst* OptionsFlow aufräumen, *erst* alle neuen
Guide-Texte fertigstellen, *dann* 10-Sprachen-i18n) sowie einer zentralen
Sammlung aller **offenen Fragen & Entscheidungen** zum schrittweisen Abarbeiten.

## Legende

- **Aufwand:** `S` (kompakt, 1–3 h / 1 Slice) · `M` (mittel, ½–1 Tag / 1–2 Sessions) · `L` (großes Subsystem, eigener Safety-/Architektur-Plan nötig)
- **Risiko:** `Niedrig` (Doku/UI ohne Regelungseingriff) · `Mittel` (Flow-/Store-/Frontend-Umbau, neue Entities/Services/Adapter) · `Hoch` (`P0`-Sicherheitslogik: Wasser/Flut, Gas/CO₂, Chemikalien/Dosierung)

---

## Priorisierte Gesamtübersicht

| Prio | Welle | Idee # | Thema | Aufwand | Risiko | Abhängigkeit / Hinweis |
| --- | --- | --- | --- | --- | --- | --- |
| **1** | Welle 1 | **#19** | OptionsFlow aufräumen (Kamera-Menüpunkt + `section`-Blöcke) | `S` | `Niedrig` | Schafft saubere Heimat für spätere Optionen (`#2`, `#6`, `#8`) |
| **2** | Welle 1 | **#9** | Climate Stability Score nachschärfen (Attribute, Schimmel-Penalty, Dropout-Freeze) | `S` | `Niedrig` | Eigenständig, schneller Qualitätsgewinn |
| **3** | Welle 1 | **#7** | HACS Default Repository Submission (+ optionaler Support-Link) | `S` | `Niedrig` | Externer PR auf `hacs/default`, großer Reichweiten-Hebel |
| **4** | Welle 1 | **#2** | Dynamischer Stromtarif (`CONF_ELECTRICITY_PRICE_ENTITY`) | `S` | `Mittel` | Erfordert `STORAGE_MINOR_VERSION`-Bump für inkrementelle Kosten |
| **5** | Welle 2 | **#12** | Natives Home Assistant Activity Log (`logbook.py` + Dashboard-Card) | `M` | `Niedrig–Mittel` | Sehr hoher Alltags-/Vertrauensnutzen; striktes Anti-Spam nötig |
| **6** | Welle 2 | **#14** | Eigener Lung-Room-Dashboard-Tab + KWL Min./Max.-Fanspeed & Raum-Regler | `M` | `Mittel` | Entschlackt Zelt-Tabs, Basis für `#8` (Stufe 1) |
| **7** | Welle 2 | **#18** | Setup-Fähigkeiten-Übersicht & datengetriebene Hardware-Empfehlungen | `M` | `Niedrig–Mittel` | Starkes Alleinstellungsmerkmal; nutzt bestehende Engine-Sättigung |
| **8** | Welle 2 | **#8 (Stufe 1)** | CO₂-Sichtbarkeit & KWL-Frischluft-Boost bei CO₂-Depletion | `S` | `Niedrig–Mittel` | Baut sauber auf `#14` (KWL-Regelung) auf |
| **9** | Welle 3 | **#13** | Eigenständiges zweisprachiges Glossar (`glossary.md` / `glossar.md` + Suche) | `S` | `Niedrig` | Vor `#20` umsetzen |
| **10** | Welle 3 | **#16** | Diagnose-Triage ausbauen (~25–27 häufige Indoor-Fälle + „Oft verwechselt mit“) | `S` | `Niedrig` | Vor `#10`, `#17` und `#20` umsetzen |
| **11** | Welle 3 | **#15** | Neue Rechner (Nacht-Spike / Zuluft `g/m³`, EC↔PPM & RO-Mix, Reverse-DLI) | `S` | `Niedrig` | Vor `#10` und `#20` umsetzen |
| **12** | Welle 3 | **#10** | Live-Zeltwerte & Ist-vs.-Optimal-Vergleiche im gesamten Field Guide | `M` | `Niedrig–Mittel` | Baut auf `#15` & `#16` auf; echte `hass.states`-Live-Updates + Zelt-Umschalter |
| **13** | Welle 3 | **#17** | Schematische SVG-Symptom-Illustrationen (parametrischer Baukasten) | `M` | `Niedrig` | Direkt nach `#16`, damit alle ~25–27 Symptome in einem Rutsch versorgt sind |
| **14** | Welle 3 | **#11** | Wissenschaftliche Quellen-Aufwertung (Inline-Zitate, verifizierte DOIs, Lücken) | `M` | `Niedrig` | Jede Quelle & DOI einzeln gegen Primärdatenbank verifizieren |
| **15** | Welle 3 | **#20** | 10-Sprachen-Dashboard & Field-Guide-Card via lokale `frontend/i18n/*.json` | `M` | `Mittel` | **Bewusst am Ende von Welle 3**, sobald alle neuen Texte stabil sind |
| **16** | Welle 4 | **#6** | Nativer Read-Only AI Grow Check Service (`kraut_control.analyze_growbox`) | `M` | `Mittel` | Streng Opt-in & capability-gated; **kein** eigenes Chat-UI |
| **17** | Welle 4 | **#5 (Stufe 1–2)** | Multi-Plant-Bewässerung: Doku, Doppel-Aktor-Guard (`S`) & Zonen-VWC-Override (`M`) | `S`–`M` | `Niedrig–Mittel` | Ohne Master-Pump-Komplexität eigenständig umsetzbar |
| **18** | Welle 5 | **#5 (Stufe 3)** | Multi-Plant-Bewässerung: Gemeinsame `master_pump` & sequenzielle Queue | `L` | `Hoch` | Post-`v1.0`; eigener `P0`-Flutsicherheits-Plan erforderlich |
| **19** | Welle 5 | **#8 (Stufe 2)** | Aktive CO₂-Anreicherung (`CO2_VALVE`) + KWL-Drosselung & `P0`-Watchdogs | `L` | `Hoch` | Post-`v1.0`; eigener `P0`-Personenschutz-Plan erforderlich |
| **20** | Welle 5 | **#3** | Aktive peristaltische Nährstoff- & pH-Dosierung (`nutrient_reservoir`) | `L` | `Hoch` | Post-`v1.0`; eigener `P0`-Kalibrier-/Chemieschutz-Plan erforderlich |

---

## Welle 1 — Quick Wins & Fundament

### 1.1 OptionsFlow aufräumen (`#19`)

- **Aufwand / Risiko:** `S` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #25](../qa/2026-12-10_QA_ROUNDS_1_2.md#25-kamera-als-eigenen-menüpunkt-auslagern--sind-die-konfigurations-dialoge-mittlerweile-zu-voll)
- [x] Eigenen Options-Menüpunkt `camera` (*Kamera, WebRTC & Timelapse*) in [`options_flow.py`](../../../../custom_components/kraut_control/flows/options.py) & [`flow_helpers.py`](../../../../custom_components/kraut_control/flows/helpers.py) ausgliedern (`6` Kamera-Felder aus `auxiliary_sensors` verschieben).
- [x] `tuning` (aktuell `18` Felder) mit nativen einklappbaren `section(..., {"collapsed": ...})`-Blöcken gliedern (Kern, Ruhezeiten, Experten-Offsets/Verzögerungen, Dashboard/Guide & Auto-Export) sowie Leistungssensoren/Lux-Faktor in `auxiliary_sensors` sauber gruppieren.
- [x] Alle `entry.options`-Keys flach & 100 % rückwärtskompatibel behalten; `strings.json`, alle 10 `translations/*.json`, Flow-Tests & Snapshots aktualisieren.

### 1.2 Climate Stability Score nachschärfen (`#9`)

- **Aufwand / Risiko:** `S` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #14](../qa/2026-12-10_QA_ROUNDS_1_2.md#14-eigene-score-entity-für-optimale-verhältnisse-einführen--oder-ist-das-schon-der-klimastabilitätswert)
- [x] In [`engine/controller.py`](../../../../custom_components/kraut_control/engine/controller.py) (`_update_counters`) `instant_score` bei `condensation_risk` oder `relative_humidity_pct > effective_max_rh_pct` abwerten und bei `grow_metrics is None` den vorherigen EMA-Wert einfrieren (statt Richtung `100.0` zu ziehen).
- [x] Auf `sensor.<name>_stability_score` ([`sensor.py`](../../../../custom_components/kraut_control/sensor.py)) kompakte Diagnose-Attribute (`instant_score`, `run_average_score`, `temp_penalty`, `vpd_penalty`, `limiting_factor`) ergänzen — keine redundante zweite Score-Entity.
- [x] Engine- & Sensor-Tests für Schimmel-Penalty, Dropout-Freeze und Attribute ergänzen.

### 1.3 HACS Default Repository Submission (`#7`)

- **Aufwand / Risiko:** `S` / `Niedrig` · **Bezug:** [IDEAS.md #7](../../IDEAS.md#7-home-assistant-marketplace-default-repository-submission--optional-options-menu-support-link)
- [ ] Alle HACS-Default-Kriterien (`hacs.json`, Releases, Topics, Beschreibung, Brand-Assets, CI-Checks) final verifizieren und PR bei `hacs/default` einreichen.
- [ ] Optional (siehe Offene Frage O2): Subtilen Doku-/Sponsor-Link in `options.step.init.description` (alle 10 Sprachen) ergänzen.

### 1.4 Dynamischer Stromtarif (`#2`)

- **Aufwand / Risiko:** `S` / `Mittel` · **Bezug:** [IDEAS.md #2](../../IDEAS.md#2-dynamic-electricity-tariff-entity-conf_electricity_price_entity)
- [ ] Optionale Entity `CONF_ELECTRICITY_PRICE_ENTITY` (`sensor.*` / `input_number.*`) mit Fallback auf statisches `electricity_price_per_kwh` ergänzen.
- [ ] Inkrementelle Kostenintegration pro Tick (`run_cost += delta_kwh * max(0.0, current_price)`) in `StoredGrowboxState` & `LastRunSummary` persistieren (`STORAGE_MINOR_VERSION` erhöhen + Migration in [`store.py`](../../../../custom_components/kraut_control/persistence/store.py)).
- [ ] Tests für schwankende Spotpreise, Fallback bei `unavailable` und Store-Migration schreiben.

---

## Welle 2 — Kern-UX: Transparenz, Lung Room & Setup-Advisor

### 2.1 Natives Home Assistant Activity Log (`#12`)

- **Aufwand / Risiko:** `M` / `Niedrig–Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #17](../qa/2026-12-10_QA_ROUNDS_1_2.md#17-activity-log-der-integration-mit-nachvollziehbaren-gründen--gibt-es-das-schon-und-wäre-es-was-fürs-dashboard)
- [x] Kompaktes Event `kraut_control_activity` aus [`coordinator.py`](../../../../custom_components/kraut_control/coordinator/__init__.py) & [`lung_room.py`](../../../../custom_components/kraut_control/lung_room.py) feuern — streng gefiltert auf `AdapterWriteResult.dispatched == True` (plus `P0/P1`-Trips, Lockouts, Manual Holds, Wartungspausen, Phasenwechsel) und mit Entprellung für stufenlose Lüfter/Dimmer (`reason_key`-Wechsel oder signifikanter Stufensprung; Rampen nur Start/Ende).
- [x] Native Plattform `custom_components/kraut_control/logbook.py` (`async_describe_events`) implementieren, `logbook` in `manifest.json` (`after_dependencies`) deklarieren und 10-sprachige Satzbausteine anbinden.
- [x] Native Lovelace-`type: logbook`-Card in einer *Aktivität*-Section in [`frontend/dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py) einbauen (Zero-JS) + Tests & Snapshots.

### 2.2 Eigener Lung-Room-Dashboard-Tab & KWL-Regler (`#14`)

- **Aufwand / Risiko:** `M` / `Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #20](../qa/2026-12-10_QA_ROUNDS_1_2.md#20-zusätzlicher-dashboard-tab-für-lung-rooms-inkl-kwl-minmax-lüftergeschwindigkeit--raum-einstellungen)
- [x] Konfigurierbare `min_room_ventilation_pct` & `max_room_ventilation_pct` in Engine (`_build_lung_room_demand` / `arbiter.py`), Subentry-Flow und als Live-`EntityCategory.CONFIG`-`number`-Entities (zusammen mit `max_room_rh_pct`, `min_room_temp_c`, `max_room_temp_c`) umsetzen — synchronisiert über alle Growboxen desselben `room_key`, unter Wahrung von `P1`-Schimmelschutz.
- [x] Capability-gated **Lung Room(s)**-Dashboard-Tab in [`frontend/dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py) einführen (Arbiter-Status, beteiligte Zelte, Raumklima, Raum-Aktoren inkl. KWL/Rollos, Live-Raum-Einstellungen; nach `room_key` dedupliziert).
- [x] Growbox-Cockpits entschlacken: großen 7–8-Kacheln-Lung-Room-Block auf kompakten Status-/Feuchte-Delta-Kontext + bedingten `lung_room_mold_risk`-Alarm reduzieren.

### 2.3 Setup-Fähigkeiten-Übersicht & Hardware-Empfehlungen (`#18`)

- **Aufwand / Risiko:** `M` / `Niedrig–Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #24](../qa/2026-12-10_QA_ROUNDS_1_2.md#24-fähigkeiten-übersicht-der-konfigurierten-geräte--datengetriebene-anschaffungs-empfehlungen--gute-idee)
- [x] Deterministische Fähigkeiten-Matrix pro Growbox ableiten (*Licht, Abluft, Umluft, Entfeuchtung, Befeuchtung, Kühlung, Heizung, Bewässerung, Lung Room, Sicherheit* → `Nicht vorhanden` / `Passiv` / `An/Aus` / `Stufen` / `Dimmbar`).
- [x] Kompakte Sättigungs-/Bedarfs-Stundenzähler in `PersistentCounters` ([`store.py`](../../../../custom_components/kraut_control/persistence/store.py), `STORAGE_MINOR_VERSION`-Bump) mitführen (Warmup `>= 48–72 h`, Tending ausgeschlossen).
- [x] Markenneutralen *Setup-Advisor* (inkl. positivem „Alles gut abgedeckt ✓“-Status) im Kraut-Guide und als Abschluss-Abschnitt im Run-Report ([`export.py`](../../../../custom_components/kraut_control/runs/export.py)) anzeigen.

### 2.4 CO₂-Sichtbarkeit & KWL-Depletion-Boost (`#8` Stufe 1)

- **Aufwand / Risiko:** `S` / `Niedrig–Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #13](../qa/2026-12-10_QA_ROUNDS_1_2.md#13-co₂-steuerung-über-zimmerlüftung-kwl-und-kopplung-mit-co₂-anreicherung--ist-das-denkbar-und-was-berücksichtigen-wir-schon)
- [ ] Wenn `CONF_CO2_SENSOR` konfiguriert ist, Zelt-CO₂ sichtbar in Diagnostik/Dashboard einbinden.
- [ ] In `_build_lung_room_demand` / `arbiter.py` einen sanften `P3`-KWL-Frischluft-Boost bei Licht-an-CO₂-Mangel (`< 400–450 ppm`) ergänzen (respektiert `P1`-Schimmelregeln und Komfort-Temperatur-Guardrails) sowie optionalen Wohnraum-Frischluft-Boost bei sehr hohem CO₂ (`> 1200–1500 ppm`).

---

## Welle 3 — Kraut Field Guide 2.0 (Inhalte, Live-Vergleich, Visuals & 10 Sprachen)

> **Wichtige Ausführungsreihenfolge:** Erst die inhaltlichen/strukturellen Erweiterungen (`#13`, `#16`, `#15`, `#10`, `#17`) fertigstellen und **zuletzt** `#20` (10-Sprachen-Auslagerung), damit keine Texte doppelt übersetzt werden müssen.

### 3.1 Eigenständiges zweisprachiges Glossar (`#13`)

- **Aufwand / Risiko:** `S` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #19](../qa/2026-12-10_QA_ROUNDS_1_2.md#19-ein-richtiges-eigenständiges-glossar-statt-nur-eines-abschnitts-in-der-guide-readme)
- [x] `docs/guide/en/glossary.md` & `docs/guide/de/glossar.md` (~`45–60` zentrale Begriffe inkl. Kapitel-Links) erstellen; alten 19-Zeilen-Block in `docs/guide/{en,de}/README.md` durch Link ersetzen und Kapitel-Fußzeilen verlinken.
- [x] Glossar im *Handbuch*-Tab von [`kraut-control-field-guide-card.js`](../../../../frontend/src/cards/field_guide/field-guide-card.ts) durchsuchbar machen (*Kapitel | Glossar*-Umschalter, weiter 4 Top-Level-Tabs) und EN/DE-Parität in `test_field_guide.py` absichern.

### 3.2 Diagnose-Triage ausbauen (`#16`)

- **Aufwand / Risiko:** `S` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #22](../qa/2026-12-10_QA_ROUNDS_1_2.md#22-diagnose-im-kraut-guide-um-weitere-häufige-krankheiten-schädlinge-und-nährstoffprobleme-erweitern--gute-idee)
- [x] `TRIAGE_ZONES` von `17` auf `~25–27` häufige Indoor-Fälle erweitern (*Pythium*, Windbrand, Blattläuse, Weiße Fliege, Unterwässerung, pH-Fluktuation/Multi-Lockout, Zwitter/„Bananen“, Foxtailing, Umfallkrankheit/*Damping-Off*, Schwefel-Mangel) und Kapitel `07` (EN/DE) synchron halten.
- [x] Jedes Triage-Ergebnis um eine knappe Zeile **„Oft verwechselt mit …“** ergänzen; seltene Exoten (`B`, `Mo`, `Cu`, `Cl`) draußen lassen.

### 3.3 Zusätzliche Rechner (`#15`)

- **Aufwand / Risiko:** `S` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #21](../qa/2026-12-10_QA_ROUNDS_1_2.md#21-noch-mehr-rechner-für-den-kraut-guide--sinnvolle-ideen-oder-eher-spielerei)
- [x] **Nacht-Spike- & Zuluft-Machbarkeits-Rechner (`g/m³`)** und **EC ↔ PPM (`500`/`640`/`700`) + Leitungswasser/RO-Mischrechner** (plus Reverse-DLI-Umschalter im bestehenden Lichtrechner) in den *Calculators*-Tab integrieren (kompaktes `2×2`-Grid; optional Kap.-00-Zeltplaner je nach Frage O8a).

### 3.4 Live-Zeltwerte & Ist-vs.-Optimal-Vergleiche im Guide (`#10`)

- **Aufwand / Risiko:** `M` / `Niedrig–Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #15](../qa/2026-12-10_QA_ROUNDS_1_2.md#15-im-kraut-guide-noch-an-mehr-stellen-aktuelle-einstellungen-und-messwerte-zum-vergleich-mit-den-optimalwerten-anzeigen)
- [x] Pro Growbox die relevanten Entity-IDs aus [`dashboard.py`](../../../../custom_components/kraut_control/frontend/dashboard/__init__.py) übergeben statt eingefrorener `first_entry`-Snapshots; kompakten **Zelt-Umschalter** im Header von `kraut-control-field-guide-card.js` ergänzen und gezielte DOM-Updates in `set hass()` ohne Flackern/Fokusverlust umsetzen.
- [x] **Targets-Tab:** Live-Streifen *Dein Zelt jetzt vs. Ziel* (Temp, rF, Blatt-VPD, Taupunktabstand, DLI/PPFD), Substrat-Istwerte (`VWC`/`pH`/`EC`/`Wassertemp.`) und Live-Trocknungs-/Curing-Fortschritt einbinden.
- [x] **Diagnostics-Tab:** Symptom-spezifischen Live-Kontext unter *„Zuerst prüfen“* anzeigen (Temp/VPD/PPFD bei Tacoing, VPD/pH/EC bei Ca-Mangel, rF/Taupunktabstand bei Schimmel, VWC/Wassertemp. bei Wurzelstress).
- [x] **Calculators-Tab:** Ergebnisse zusätzlich gegen das aktive Phasen-Ziel des gewählten Zelts bewerten und `day_leaf_temp_offset_c` auch ohne IR-Sensor übernehmen; fehlende Abweichungen im Cockpit-Tipp (`build_phase_tip_markdown`) angleichen.

### 3.5 Schematische SVG-Symptom-Illustrationen (`#17`)

- **Aufwand / Risiko:** `M` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #23](../qa/2026-12-10_QA_ROUNDS_1_2.md#23-svg-basierte-beispielillustrationen-für-krankheiten-und-nährstoffimbalanzen-im-kraut-guide)
- [x] Parametrischen SVG-Baukasten (Grund-Blatt, Seitenansicht, Blüte, Zonen-Silhouette + modulare Symptom-Layer) für alle `~25–27` Triage-Einträge in `kraut-control-field-guide-card.js` implementieren (`~8–12 KB`, Zero-Build, Light- & Dark-Mode-kontraststark, Kennzeichnung *„Schematische Darstellung“*).
- [x] Optional (siehe Frage O8b): statische `.svg`-Exporte unter `docs/images/guide/` für die Markdown-Kapitel `05` & `07`.

### 3.6 Wissenschaftliche Quellen-Aufwertung (`#11`)

- **Aufwand / Risiko:** `M` / `Niedrig` · **Bezug:** [QA_ROUNDS_1_2.md #16](../qa/2026-12-10_QA_ROUNDS_1_2.md#16-mehr-wissenschaftliche-quellenangaben-im-kraut-guide-ergänzen-und-aussagen-direkt-hinterlegen)
- [x] Alle 11 Kapitel (EN & DE) um gezielte Inline-`(Autor, Jahr)`-Verweise an Kernaussagen/Schwellenwerten und **einzeln verifizierte** `https://doi.org/...`-Links erweitern.
- [x] Gezielte Themenlücken (Kap. `01`, `04`, `05`, `07`, `08`) mit verifizierter Primärliteratur schließen und in Kap. `09` Evidenzstufen klar ausweisen; EN/DE-Parität & `Ca…is`-Regel per `test_field_guide.py` prüfen.

### 3.7 10-Sprachen-Dashboard & Field-Guide-Card (`#20`)

- **Aufwand / Risiko:** `M` / `Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #26](../qa/2026-12-10_QA_ROUNDS_1_2.md#26-dashboard-und-kraut-guide-in-alle-10-sprachen-übersetzen--wie-am-besten-strukturieren-externe-assets)
- [ ] Alle Frontend-Texte (`dashboard`, `cockpit_tips`, `guide_card` inkl. Triage, Rechner, Kapitel-Kurzfassungen, Glossar, Setup-Advisor) in lokale gebündelte Dateien `custom_components/kraut_control/frontend/i18n/<lang>.json` für alle 10 Sprachen auslagern.
- [ ] Ordner per `StaticPathConfig` in [`frontend/__init__.py`](../../../../custom_components/kraut_control/frontend/__init__.py) mit `?v={_MANIFEST_VERSION}` lokal ausliefern; Lazy Loading + `en`-Fallback + `dir="rtl"` für `ar` in der JS-Card; automatischer Paritäts- & Terminologie-Test analog `test_strings.py`.
- [ ] Lange Markdown-Kapitel (`docs/guide/`) bewusst bei EN + DE belassen (`en`-Fallback-Link für übrige Sprachen).

---

## Welle 4 — Optionale Power-User-Erweiterungen

### 4.1 Nativer Read-Only AI Grow Check Service (`#6`)

- **Aufwand / Risiko:** `M` / `Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #9](../qa/2026-12-10_QA_ROUNDS_1_2.md#9-kamera-bilder--sensor-logs-an-die-in-home-assistant-hinterlegte-ki-zur-analyse-senden--per-button-oder-automation) & [QA_ROUNDS_1_2.md #18](../qa/2026-12-10_QA_ROUNDS_1_2.md#18-ai-analyse-oder-einen-ai-chat-agent-direkt-ins-dashboard-aufnehmen)
- [x] Optionales `ai_task_entity`-Feld (Opt-in), Read-Only-Service `kraut_control.analyze_growbox` (`SupportsResponse.OPTIONAL`, `ai_task` in `after_dependencies`, strikter Dunkelphasen-Schutz im Code) und streng capability-gated Dashboard-Trigger inkl. 1-Zeilen-Fokusfeld — **kein** eigenes Chat-Agent-UI.

### 4.2 Multi-Plant-Bewässerung Stufe 1 & 2 (`#5` Teil 1 & 2)

- **Aufwand / Risiko:** `S`–`M` / `Niedrig–Mittel` · **Bezug:** [QA_ROUNDS_1_2.md #11](../qa/2026-12-10_QA_ROUNDS_1_2.md#11-wie-funktioniert-das-aktuell-mit-mehreren-pflanzen-in-einem-zelt-die-unterschiedliche-bewässerungsbedürfnisse-haben)
- [ ] Multi-Plant-Doku in [`docs/IRRIGATION.md`](../../../IRRIGATION.md) ergänzen & Warnung in `subentry_flow.py`, falls zwei Zonen denselben `irrigation_actuator` binden (`S`).
- [ ] Optionale benutzerdefinierte VWC-Grenzen (`custom_vwc_low_pct` / `custom_vwc_high_pct`) pro `irrigation_zone`-Subentry implementieren (`M`).

---

## Welle 5 — Sicherheitskritische Post-`v1.0`-Großprojekte (`P0`)

> **Pflicht-Voraussetzung:** Jedes dieser drei Subsysteme greift in `P0`-Sicherheitsbereiche (Wasser/Flut, Gas/Personenschutz, Säuren/Chemikalien) ein und benötigt **vor** der Implementierung einen eigenen Vertical-Slice-Sicherheitsplan unter `docs/dev/plans/`.

- [ ] **`#5` (Stufe 3) — Gemeinsame `master_pump` & sequenzielle Bewässerungs-Queue (`L` / `Hoch`):** Ventil-vor-Pumpe-Sequenzierung, Reboot-Persistenz, hängende Ventile, Trockenlauf-Wattprüfung und `ΔVWC`-Watchdogs über gequeuete Zonen.
- [ ] **`#8` (Stufe 2) — Aktive CO₂-Anreicherung (`CO2_VALVE`) + KWL-Drosselung (`L` / `Hoch`):** Pflicht-CO₂-Sensor mit Staleness-Check, Wohnraum-Hard-Cap + erzwungener KWL-Notlüftungs-Boost, Ventil-Puls-/Tages-Watchdogs, Dunkelphasen-/Tür-/Wartungssperre.
- [ ] **`#3` — Aktive peristaltische Nährstoff- & pH-Dosierung (`nutrient_reservoir`, `L` / `Hoch`):** Geführte Durchfluss-Kalibrierung (`ml/s`), Pflicht-Mischpausen, harte Einzeldosis- & Tageslimits, Sonden-Plausibilitäts-/Staleness-Lockouts.

---

## Offene Fragen & Entscheidungen (zentral gebündelt)

Vor dem Start der jeweiligen Welle kurz festlegen — empfohlene Defaults stehen jeweils dabei:

| ID | Idee # | Offene Frage / Entscheidung | Optionen & Empfehlung |
| --- | --- | --- | --- |
| **O1** | `#19` | Wie viele Menüpunkte unter **Konfigurieren (`OptionsFlow`)**? | **4 Punkte** (*Feintuning* mit `section`-Blöcken, *Zusatzsensoren*, *Kamera & Timelapse*, *Durchgang verwalten*) *(Empfehlung)* vs. **5 Punkte** (+ eigener Punkt *Dashboard & Export*). |
| **O2** | `#7` | Support-/Doku-Link in `options.step.init.description` mit aufnehmen? | Nur HACS-Default-PR *(Empfehlung: noch sauberer)* vs. zusätzlich dezenter Link in allen 10 Sprachdateien. |
| **O3** | `#2` | Umgang mit Tarif-Sensoren in `ct/kWh` statt `€/kWh`? | Einheit (`ct`/`cent`) automatisch erkennen und durch `100` teilen *(Empfehlung)* vs. strikt Hauptwährung/kWh erwarten. |
| **O4** | `#12` | Activity-Log-Entprellung, Sichtbarkeit & Export? | Stufenlose Lüfter ab **`>= 10 %` Sprung** oder `reason_key`-Wechsel loggen *(Empfehlung)*; immer im Cockpit sichtbar vs. Options-Schalter; wichtige `P0/P1`-/Phasen-Events optional auch im Run-Report (`export.py`)? |
| **O5** | `#14` | KWL-Max-Limit bei `P1`-Schimmelalarm & Tab-Sichtbarkeit? | `P1` (`room_mold_breach`) darf `max_room_ventilation_pct` bis `100 %` übersteuern *(Empfehlung, analog Zelt-Abluft)* vs. striktes Hartlimit; Tab bereits ab **1 Lung Room** anzeigen *(Empfehlung)* vs. erst ab `>= 2` Zelten. |
| **O6** | `#18` | Platzierung & Warmup-Fenster des Setup-Advisors? | Eigener Bereich im **Kraut-Guide** + Run-Report *(Empfehlung)* vs. eigene Sektion im Übersichts-Tab; Warmup **`72 h`** *(Empfehlung)* vs. `48 h` / `7 Tage`. |
| **O7** | `#8` | CO₂-Schwellen (Stufe 1) & Abgrenzung geschlossener Raum (Stufe 2)? | Stufe 1: Depletion-Boost ab **`< 400 ppm`** *(Empfehlung)*; Hoch-CO₂-Wohnraum-Boost (`> 1200–1400 ppm`) als Opt-in? Stufe 2: Wie unterscheiden, ob Zelt-Abluft in den Lung Room oder direkt nach draußen geht? |
| **O8a** | `#15` | Zelt-/LED-/Abluft-Planer (Kap. 00) gleich mit in den *Calculators*-Tab? | Kompaktes **`2×2`-Grid** (DLI, VPD, Nacht-Spike/Zuluft, EC/PPM/RO) *(Empfehlung)* vs. 5. Karte mit Pill-Gruppen. |
| **O8b** | `#17` | SVGs auch als statische Dateien für GitHub-Markdown (`05`/`07`)? | Erst inline in der JS-Card, optional kleiner Generator für `docs/images/guide/*.svg` *(Empfehlung: beides aus derselben Quelle)*. |
| **O9** | `#20` | Dashboard-Sprache nach Browser-User oder HA-Server? | WebSocket-Abruf um `language` (`hass.locale.language`) erweitern *(Empfehlung)*; Review-Prozess für die 8 weiteren Sprachen (`es, fr, it, pl, pt, tr, uk, ar`)? |
| **O10** | `#6` | Platzierung des optionalen AI-Grow-Check-Buttons (falls umgesetzt)? | Im *Diagnostics*-Tab des Field Guide *(Empfehlung: direkt beim Troubleshooting)* vs. im Growbox-Cockpit vs. beides (streng nur wenn `ai_task.*` konfiguriert). |
| **O11** | `#3`, `#5`, `#8` | Priorisierung der drei großen Post-`v1.0`-`P0`-Subsysteme? | Reihenfolge festlegen oder bewusst erst nach realem Community-Feedback zu `v1.0` entscheiden *(Empfehlung)*. |
