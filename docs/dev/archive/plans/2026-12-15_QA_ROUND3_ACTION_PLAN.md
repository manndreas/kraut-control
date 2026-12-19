# KrautControl — Umsetzungsplan aus Q&A-Runde 3

> **Status:** Abgeschlossen (`v0.11.0`) · Abgeleitet aus [2026-12-14_QA_ROUND3.md](../qa/2026-12-14_QA_ROUND3.md) (Fragen `#1–#38`, Stand `v0.10.1`)  
> **Arbeitsweise:** Schrittweise Umsetzung nach Arbeitspaketen; konkrete Implementierungsdetails werden jeweils beim Start eines Pakets ausgearbeitet.

Dieser Plan bündelt alle angenommenen Erkenntnisse, Bugfixes und Feature-Ideen aus [2026-12-14_QA_ROUND3.md](../qa/2026-12-14_QA_ROUND3.md) in **11 priorisierte Arbeitspakete** — geordnet nach Alltagsnutzen, Fehlerbehebung, technischen Abhängigkeiten und Risiko. Bewusst abgelehnte Vorschläge sind am Ende dokumentiert, damit alle 38 Punkte nachvollziehbar abgedeckt sind.

## Legende

- **Aufwand:** `XS` (< 1 h) · `S` (1–3 h / kompakter Slice) · `M` (½–1 Tag / 1–2 Sessions) · `L` (1–3 Tage / größerer Umbau)
- **Risiko:**
  - `Niedrig` — Doku, Styling, Layout oder reine Anzeige ohne Eingriff in Regelung/Persistenz
  - `Mittel` — Änderungen an Engine-Statuslogik, Adaptern, Flows, Persistenz (`Store`), Services oder Frontend-Architektur
  - `Hoch` — Eingriffe in sicherheitskritische `P0`-Subsysteme (Flut, Brand, Übertemperatur, Gas)

---

## Priorisierte Gesamtübersicht

| Prio | Paket | Arbeitspaket | Q&A-Punkte | Aufwand | Risiko | Abhängigkeit / Hinweis |
| :---: | :---: | --- | --- | :---: | :---: | --- |
| **1** | **AP 1** | Branch-/PR-Workflow, CI-Schutz & Marketplace-Terminologie | `#38`, `#29` | `S` | `Niedrig` | **Zuerst umsetzen**, damit alle Folgepakete sauber über PRs laufen |
| **2** | **AP 2** | Ehrliche Telemetrie, Status-Logik & Capability-Gating | `#7`, `#2`, `#27`, `#33` | `M` | `Mittel` | Behebt die zentralen Live-Betriebs-Bugs (Status, DLI, Dimmlicht, Logbook) |
| **3** | **AP 3** | Dashboard-Aufräumen, Gerätenamen & Grid-Alignment | `#1`, `#25`, `#5`, `#15`, `#16`, `#26`, `#31` | `S`–`M` | `Niedrig` | Baut auf AP 2 auf; räumt Growbox- & Lung-Room-Views komplett auf |
| **4** | **AP 4** | Hardware-Adapter, Stromausfall-Schutz & Lung-Room-Nachtruhe | `#3`, `#30`, `#28` | `M` | `Mittel` | Hoher Praxisnutzen für Live-Hardware (UIS-Umluft, Power-Guard, KWL-Ruhe) |
| **5** | **AP 5** | Subentry-Sections & Kamera-Vereinfachung (nur HA-native Kameras) | `#8`, *Live-Fund* | `S` | `Niedrig` | Ideal direkt nach oder zusammen mit AP 4 (nimmt neue Lung-Room-Felder & Kamera-Rückbau auf) |
| **6** | **AP 6** | Field Guide, Setup-Advisor & 1-Klick-Report-Download | `#12`, `#13`, `#34`, `#11` | `M` | `Niedrig` | Eigenständige UX-Aufwertung ohne Eingriff in die Regelung |
| **7** | **AP 7** | AI Grow Check 2.0 (Prompt, Markdown, Chips, Auswahl, Upload) | `#19`, `#18`, `#17`, `#32`, `#21`, `#20`, `#22` | `M` | `Mittel` | Optional nach AP 8 umsetzen, falls Frontend-Anteil direkt in Lit/TS entstehen soll |
| **8** | **AP 8** | Frontend-Fundament (TypeScript + Lit) & Dashboard-Modularisierung | `#24`, `#6` | `M`–`L` | `Mittel` | Strategische Basis vor den großen neuen interaktiven Custom Cards |
| **9** | **AP 9** | Neue Cockpit-Widgets: 24h-Lichtzyklus & Geräteübersicht mit Exklusion | `#9`, `#10` | `M`–`L` | `Mittel` | Profitiert stark von AP 3 (Light/Airflow-Split) und AP 8 (Lit/TS) |
| **10** | **AP 10** | Grow-Tagebuch & Foto-Timeline | `#14` | `M`–`L` | `Mittel` | Baut auf AP 6 (Export) und AP 8 (Lit/TS) auf; in 2 Stufen teilbar |
| **11** | **AP 11** | Visuelle Aufwertung: Field-Guide-Illustrationen & Handbuch-Bilder | `#37` | `M`–`L` | `Niedrig` | Unabhängig von Code-Paketen; jederzeit parallel oder vor Release |

---

## Arbeitspakete im Detail

### AP 1 — Branch-/PR-Workflow, CI-Schutz & Marketplace-Terminologie

- **Priorität:** `1` · **Aufwand:** `S` · **Risiko:** `Niedrig`
- **Q&A-Bezug:** `#38`, `#29`
- **Ziel:** Saubere Entwicklungs-Leitplanken etablieren, bevor die eigentlichen Code-Pakete starten, und alle veralteten „HACS“-Bezeichnungen auf den Home Assistant Marketplace aktualisieren.
- **Umfang:**
  - [x] GitHub-Branch-Schutz / Ruleset auf `main` (keine direkten Pushes, PR + grüne CI Pflicht, automatisches Löschen gemergter Branches).
  - [x] CI-Workflow schärfen (`concurrency`-Abbruch für PRs, zentraler Aggregator-Check, Kompatibilität mit Release-Workflow sicherstellen).
  - [x] Verbindlichen Branch-/PR-/Merge-Ablauf in `AGENTS.md` dokumentieren.
  - [x] Alle nutzer- und entwicklerseitigen „HACS“-Referenzen auf **Home Assistant Marketplace** umstellen (Doku, README, UI-Strings; technische Manifest-/Action-Namen intakt lassen).

---

### AP 2 — Ehrliche Telemetrie, Status-Logik & Capability-Gating

- **Priorität:** `2` · **Aufwand:** `M` · **Risiko:** `Mittel`
- **Q&A-Bezug:** `#7`, `#2`, `#27`, `#33`
- **Ziel:** Alle funktionalen und fachlichen Ungenauigkeiten aus dem Live-Betrieb beheben, sodass Statusmeldungen, Sensoren, Schalter und Logbook-Einträge jederzeit verlässlich und wahrheitsgetreu sind.
- **Umfang:**
  - [x] **Regler-Status korrigieren (`#7`):** „Optimal“ nur noch bei tatsächlich erfülltem Zielband melden; bei fehlender/unwirksamer Hardware ehrlichen Status (z. B. *Außerhalb Zielband*) ausweisen.
  - [x] **Übersetzungen & lesbare Namen (`#7`):** Alle Status-/Fehler-Gründe vollständig in EN/DE übersetzen (inkl. Test-Absicherung gegen künftige rohe Keys) und bei Manual Override menschenlesbare Gerätenamen statt roher Entity-IDs anzeigen.
  - [x] **Live-Statusfarbe ohne Einfrieren (`#7`):** Widersprüchliche stille Rot-Übersteuerung auf „Optimal“ entfernen und Status-Farbe/Untertitel reaktiv im Browser umschalten lassen.
  - [x] **Ehrlicher DLI (`#2`):** Keine unkalibrierte `750 µmol/m²/s`-Schätzung mehr ohne Lichtsensor; DLI nur bei echtem PPFD-/Lux-Sensor oder bewusst kalibriertem Referenz-PPFD anlegen (inkl. Mess-/Schätz-Kennzeichnung).
  - [x] **Dimmer-Gating & klare Pflege-Labels (`#27`):** `inspection_dim_enabled` nur bei tatsächlich dimmbarer Lampe anlegen; unklare Kurz-Labels (*Licht (10m)*, *Dimmlicht*) eindeutig benennen und selten genutzte Config-Schalter sinnvoll einordnen.
  - [x] **Logbook nach Manual Hold (`#33`):** Meltem-`inactive` nicht mehr fälschlich als `0%` interpretieren und die Wiederübernahme nach Ablauf einer manuellen Haltezeit verständlich formulieren.

---

### AP 3 — Dashboard-Aufräumen, Gerätenamen & Grid-Alignment

- **Priorität:** `3` · **Aufwand:** `S`–`M` · **Risiko:** `Niedrig`
- **Q&A-Bezug:** `#1`, `#25`, `#5`, `#15`, `#16`, `#26`, `#31`
- **Ziel:** Das bestehende Growbox- und Lung-Room-Dashboard strukturell aufräumen, alle externen Geräte eindeutig lesbar machen und dauerhaft saubere Zeilen-Paarungen garantieren.
- **Umfang:**
  - [x] **Externe Gerätenamen wiederherstellen (`#1`, `#25`):** Bei verknüpften Fremd-Entities (Abluft, Umluft, Fenster-/Türkontakte, Raum-Hardware) den vollständigen HA-`friendly_name` anzeigen, während eigene KrautControl-Kacheln kompakt bleiben.
  - [x] **Licht & Luftstrom trennen (`#31`):** Growbox-Sektion sauber in *Beleuchtung* (capability-gated) und *Luftstrom & Klima-Aktoren* aufteilen.
  - [x] **Systemisches Grid-Alignment (`#5`):** Zusammengehörige Paare (*Min/Max Abluft*, *Min/Max Umluft*, *Min/Max Temp*, *Min/Max Lüftung*, *EC/pH*, *Phasen-/Grow-Tag*, *Energie*, *Buttons*) garantiert nebeneinander ausrichten und per Test absichern; nebenbei ungültiges `numeric-input`-Styling bereinigen.
  - [x] **Doppelungen & Ballast entfernen (`#15`, `#16`):** DLI und Taupunkt aus *Durchgang & Energie* sowie doppeltes `Δ Feuchte`-Badge im Lung-Room-Tab entfernen; Lung-Room-Summary-Sektion vom Growbox-Tab streichen und nur den bedingten Raum-Schimmel-Alarm ins Cockpit umziehen.
  - [x] **Höhere Aktivitäts-Karten (`#26`):** Logbook-Karten auf Growbox- und Lung-Room-Tab höher ansetzen (`rows: 7–8`), damit mehr Einträge ohne Scrollen sichtbar sind.

---

### AP 4 — Hardware-Adapter, Stromausfall-Schutz & Lung-Room-Nachtruhe

- **Priorität:** `4` · **Aufwand:** `M` · **Risiko:** `Mittel`
- **Q&A-Bezug:** `#3`, `#30`, `#28`
- **Ziel:** Die Hardware-Steuerung und -Überwachung im Live-Betrieb spürbar verbessern — insbesondere für AC-Infinity-Umluft, Smart-Plug-Leistungssensoren und Schlafzimmer-/Wohnraum-Lung-Rooms.
- **Umfang:**
  - [x] **AC Infinity 10-Stufen-Umluft & UIS-Auto-Discovery (`#3`):** UIS-Stufen- und Modus-Support auf `1..N` Umluftlüfter (und weitere UIS-Ports) ausweiten — idealerweise über automatische Erkennung der Geschwister-Modus-Entity am selben HA-Device inkl. allgemeiner Konflikterkennung und Advisor-Anzeige.
  - [x] **Stromausfall-Warnung für Aktoren (`#30`):** Ausfallerkennung für die Abluft aktivieren sowie weitere Aktoren (Umluft, Heizung, Kühlung, Raumgeräte) über zugehörige Smart-Plug-Power-Sensoren überwachen — mit rollengerechten, fehlalarmfreien Watt-Schwellen und Settle-Zeiten.
  - [x] **Nachtruhe im Lung Room (`#28`):** Eigene konfigurierbare Ruhezeit für Lung-Room-Geräte (KWL-Obergrenze, optionales Pausieren lauter Raum-Klimageräte, keine automatischen Rollo-Fahrten), wobei `P1`-Schimmelschutz der `P4`-Nachtruhe stets übergeordnet bleibt.

---

### AP 5 — Subentry-Sections & Kamera-Vereinfachung (nur HA-native Kameras)

- **Priorität:** `5` · **Aufwand:** `S` · **Risiko:** `Niedrig`
- **Q&A-Bezug:** `#8`, *Live-Fund (Kamera-OptionsFlow)*
- **Ziel:** Die drei langen, ungruppierten Subentry-Formulare genauso übersichtlich gestalten wie den OptionsFlow, ohne die bestehende Datenstruktur zu brechen — und den Sonderpfad für AlexxIT `custom:webrtc-camera` vollständig zurückbauen, sodass ausschließlich HA-native Kameras unterstützt werden und Live-Ansicht, Snapshots, Timelapse & AI Grow Check einheitlich funktionieren.
- **Umfang:**
  - [x] **Lung Room** (inkl. der neuen Nachtruhe-Felder aus AP 4) in wenige Kernfelder + thematische einklappbare Sections gliedern.
  - [x] **Bewässerungszone** in Kernfelder + *Zeitplan/Watchdogs* + *Tank-/Nährlösungssensoren* gliedern.
  - [x] **Phasen-Rezept** optisch klar in Basisdaten, *Temperaturen* und *Luftfeuchte/VPD* unterteilen.
  - [x] 100 % flache, rückwärtskompatible Speicherung in `subentry.data` sicherstellen.
  - [x] **AlexxIT-WebRTC-Sonderpfad komplett entfernen (*Live-Fund*):** `camera_card_type` (`custom:webrtc-camera`) und `camera_stream_url` aus OptionsFlow, Dashboard-Builder, Konstanten, Diagnostics, Übersetzungen, Tests und Doku entfernen; nur noch HA-native `camera.*`-/`image.*`-Entitäten über `picture-entity` (inkl. `camera_view: live` für natives HA-WebRTC via eingebautem `go2rtc`) unterstützen. Bestehende Altkonfigurationen mit gespeicherten `camera_card_type`/`camera_stream_url`-Keys fehlertolerant ignorieren bzw. beim Speichern bereinigen; Fehler `camera_required_for_snapshots` an `camera_snapshots_per_day` statt `tent_camera` hängen; in `HARDWARE_RECIPES.md` / `DIAGNOSTICS.md` auf HA-Bordmittel (**Generic Camera** + natives WebRTC) verweisen.

---

### AP 6 — Field Guide, Setup-Advisor & 1-Klick-Report-Download

- **Priorität:** `6` · **Aufwand:** `M` · **Risiko:** `Niedrig`
- **Q&A-Bezug:** `#12`, `#13`, `#34`, `#11`
- **Ziel:** Den interaktiven Field Guide alltagstauglicher, klarer und Multi-Tent-fähiger machen sowie Zwischen- und Abschlussberichte direkt per Browser-Download zugänglich machen.
- **Umfang:**
  - [x] **Rechner automatisch live (`#12`):** Schieberegler standardmäßig live mit den aktuellen Zeltwerten vorbefüllen und mitführen; den manuellen Button entfernen und nur noch nach händischer Simulation einen dezenten Reset-Button anzeigen.
  - [x] **„Mein Setup“ als 2-Achsen-System (`#13`):** Regelungs-Tier-Liste (`T0`–`T4` + Legende), Wichtigkeits-Bewertung & Sortierung der Subsysteme (phasenbewusst, z. B. Trocknungszelt), ehrliche Setup-Stufe im Header und klare Kopplung an die 72h-Advisor-Daten.
  - [x] **Multi-Tent-/Multi-Zone-Charts (`#34`):** Im Phasen-Verlaufschart alle Zelte farbcodiert mit Namen in der Legende ausweisen; in Rechner-Charts Zeltname statt bloßem „Live“ zeigen; im VWC-Chart mehrere Zonen mobil unterscheidbar beschriften.
  - [x] **1-Klick-Report-Download (`#11`):** Zwischen- und Abschlussberichte (`Markdown`, `JSON`, `CSV`) direkt authentifiziert aus dem Dashboard im Browser herunterladen können.

---

### AP 7 — AI Grow Check 2.0

- **Priorität:** `7` · **Aufwand:** `M` · **Risiko:** `Mittel`
- **Q&A-Bezug:** `#19`, `#18`, `#17`, `#32`, `#21`, `#20`, `#22`
- **Ziel:** Den optionalen, strikt beratenden AI Grow Check qualitativ und ergonomisch auf ein rundes Niveau heben — mit besserem Kontext, lesbarer Formatierung, Schnell-Prompts, Datenkontrolle und eigenem Foto-Upload.
- **Umfang:**
  - [x] **System-Prompt & Kontext refactoren (`#19`):** Starres 8-Bullet-Limit abschaffen; Live-Snapshot, aktive Zielbänder, Hardware-Matrix und DLI-Status mitgeben; Nutzerfrage (`focus`) priorisieren; Blueprint auf dieselbe Service-Action vereinheitlichen.
  - [x] **Markdown-Rendering & Headline-Polish (`#18`, `#32`):** KI-Antworten XSS-sicher als formatiertes Markdown darstellen und das überflüssige „Optionaler“ aus der aktiven Card-Überschrift entfernen.
  - [x] **Standard-Prompt-Chips (`#17`):** Anklickbare, zweisprachige Fokus-Vorschläge (inkl. kontextsensitivem Chip für das gerade gewählte Diagnose-Symptom), die das Fokus-Feld vorbefüllen ohne versehentlich sofort Tokens zu verbrauchen.
  - [x] **Auswählbare Datenquellen (`#21`):** Kompaktes Multiselect (Standard: alles Verfügbare aktiv, Auswahl gemerkt) für Privatsphäre, Fokus und lokale Modelle.
  - [x] **Eigene Fotos anhängen (`#20`):** Mobilfreundlicher Upload (1–3 Fotos mit clientseitiger Verkleinerung) über temporäre, authentifizierte Bereitstellung mit sofortiger Löschung nach der Analyse (Zeltkamera-Dunkelphasen-Guard bleibt unberührt).
  - [x] **Demo-Screenshot (`#22`):** Offline-fähigen Mock-`ai_task` im Screenshot-Generator ergänzen und Light-/Dark-Screenshots des AI Grow Checks mit Beispielfrage und formatierter Antwort erzeugen.

---

### AP 8 — Frontend-Fundament (TypeScript + Lit) & Dashboard-Modularisierung

- **Priorität:** `8` · **Aufwand:** `M`–`L` · **Risiko:** `Mittel`
- **Q&A-Bezug:** `#24`, `#6`
- **Ziel:** Das wachsende Custom-Frontend auf den offiziellen Home-Assistant-Standard (**TypeScript + Lit**) heben und KrautControl-Bausteine sauber in eigenen Dashboards wiederverwendbar machen.
- **Umfang:**
  - [x] **Migration auf TypeScript + Lit + kompakten Build (`#24`):** Field Guide und Strategy in saubere, typgeprüfte Lit-Komponenten überführen (automatisches XSS-Escaping, natives DOM-Diffing, einzelnes kompaktes Bundle + CI-Drift-Check).
  - [x] **Section- & View-Strategies (`#6`):** Bestehende Python-Sektionen (*Phasen-Tipp*, *Cockpit*, *Beleuchtung*, *Luftstrom*, *Klima*, *Bewässerung*, *Aktivität*, …) sowie ganze Views per Strategy in beliebigen eigenen HA-Dashboards nutzbar machen.
  - [x] **Selbst-hydrierende Einzel-Cards im HA-Karten-Picker (`#6`):** Eigenständige Live-`phase-tip-card` und Zero-Config-Hydrierung für die Field-Guide-Card (inkl. `window.customCards`-Registrierung).

---

### AP 9 — Neue Cockpit-Widgets: 24h-Lichtzyklus & Geräteübersicht mit Exklusion

- **Priorität:** `9` · **Aufwand:** `M`–`L` · **Risiko:** `Mittel`
- **Q&A-Bezug:** `#9`, `#10`
- **Ziel:** Zwei zentrale „Glaskasten“-Widgets für den Alltag: sofortige Orientierung im Lichtzyklus und volle Transparenz inkl. gezielter Pause-Kontrolle über jedes geregelte Gerät.
- **Umfang:**
  - [x] **24h-Lichtzyklus-Anzeige (`#9`):** Kompakte grafische Zeitleiste (inkl. Über-Mitternacht-Zyklen, Live-Marker, Rampen, Pre-Dark-Purge, Nachtruhe-Markierung, Blüte-Schutz-Hinweis, `0/24` & `24/0`) + DST-sicherer nächster Schaltzeitpunkt.
  - [x] **Live-Geräteübersicht & temporäre Exklusion (`#10`):** Kompakte Übersicht aller geregelten Geräte (Ist → Soll, übersetzter Grund, `P0`–`P4`-Priorität, laufende Manual Holds) mit 1-Klick-Exklusion pro Gerät (zeitbegrenzt oder bis auf Widerruf, neustartfest im `Store` + Service-Action; `P0`-Notabschaltungen bleiben scharf).

---

### AP 10 — Grow-Tagebuch & Foto-Timeline

- **Priorität:** `10` · **Aufwand:** `M`–`L` · **Risiko:** `Mittel`
- **Q&A-Bezug:** `#14`
- **Ziel:** Ein schlankes, datengetriebenes Grow-Tagebuch auf Basis der bereits vorhandenen Run-Historie und Kamera-Snapshots — sowohl für schnelle Notizen im laufenden Durchgang als auch für den späteren Rückblick.
- **Umfang (gut in 2 Teil-Slices umsetzbar):**
  - [x] **Stufe 1 — Notizen, Service & Report-Anbindung:** Datierte Tagebuch-Einträge (Kategorie, Text, automatischer Klima-Kontext, optionaler lichtphasenkonformer Kamera-Snapshot) im versionierten `Store`, Service-Action zum Hinzufügen sowie Übernahme in Reports und AI Grow Check.
  - [x] **Stufe 2 — Visuelle Timeline & Foto-Galerie:** Geschützter, authentifizierter Zugriff auf gespeicherte Snapshots/Timelapses + übersichtliche Tagebuch-Card mit Run-Switcher (aktueller & archivierte Durchgänge), Quick-Add und chronologischer Zeitleiste.

---

### AP 11 — Visuelle Aufwertung: Field-Guide-Illustrationen & Handbuch-Bilder

- **Priorität:** `11` · **Aufwand:** `M`–`L` · **Risiko:** `Niedrig`
- **Q&A-Bezug:** `#37`
- **Ziel:** Die schlichten parametrischen Diagnose-SVGs optisch deutlich aufwerten und die 9 bislang unbebilderten Handbuch-Kapitel mit einheitlichen, klaren Grafiken anreichern.
- **Umfang:**
  - [x] Fein ausgearbeitete botanische Vektor-Illustrationen für die Diagnose-Triage und Übersichts-Poster (Kapitel 05 & 07) in Light/Dark-Qualität.
  - [x] Möglichst sprachneutrale, lizenzfreie Grafiken für die Handbuch-Kapitel `00–10` (u. a. Zelt-Luftstrom, Lebenszyklus, PPFD/DLI, VPD & `g/m³`, Dryback-Kurven, pH-Verfügbarkeit, Training, Trichom-Reifegrade, `P0`–`P4`-Schema).
  - [x] Abschließende Aktualisierung aller Light-/Dark-Screenshots vor dem Release.

---

## Bewusst nicht verfolgt (Abgelehnt)

| Q&A # | Thema | Begründung |
| :---: | --- | --- |
| **`#4`** | Oszillierende Lüfter über AC Infinity | Über UIS/AC-Infinity-API nicht exponiert; mechanische Oszillation bleibt im Grow ohnehin dauerhaft an. |
| **`#23`** | KI darf autonom Settings ändern („Advanced Mode“) | Widerspricht dem Kernversprechen *„100 % lokal/offline & keine KI im Regelkreis“* und birgt reales Drift-/Fehlsteuerungsrisiko. |
| **`#35`** | Komplett eigenes HTML-Dashboard (`panel_custom`) | Hoher Wartungs- und Nachbau-Aufwand; widerspricht der Modularisierung für eigene Nutzer-Dashboards (`#6`). Der Hybrid aus Lovelace + Lit-Cards deckt alles besser ab. |
| **`#36`** | Separate eigene REST-API | Home Assistants eingebaute REST-/WebSocket-/Service-API deckt externe Zugriffe bereits vollständig und sicher ab; nur gezielte interne WebSocket-/Binär-Endpunkte bei Bedarf. |

---

## Hinweise zur flexiblen Reihenfolge & Bezug zu `IDEAS.md`

- **AP 4 & AP 5:** Können bei Bedarf getauscht oder direkt hintereinander geschnitten werden (AP 5 räumt das Lung-Room-Formular auf, in dem AP 4 die Raum-Nachtruhe ergänzt).
- **AP 7 vs. AP 8:** Falls du den Frontend-Teil von *AI Grow Check 2.0* (Prompt-Chips, Markdown, Multiselect, Foto-Upload) nicht erst in Vanilla-JS und später noch einmal in Lit anfassen willst, lässt sich **AP 8** problemlos **vor AP 7** ziehen — oder AP 7 zuerst beim Backend (Prompt-Refactor & Blueprint) starten.
- **Zusammenspiel mit [IDEAS.md](../../IDEAS.md):** Bestehende offene Ideen aus früheren Runden (insbesondere `#7` Marketplace Default Submission, `#2` dynamischer Stromtarif, `#8` CO₂-Sichtbarkeit & KWL-Boost, `#5` Multi-Plant-Bewässerung, `#20` weitere Sprachen) bleiben unverändert im Backlog und lassen sich nach Bedarf zwischen den Paketen einplanen.
