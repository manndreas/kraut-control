# KrautControl — Architektur-, UX- & Feature-Masterplan

> **Status:** Planungs- & Konzeptphase (`v0.1.0-skeleton`)  
> **Repository / Paketname:** `kraut-control`  
> **Home-Assistant-Domain:** `kraut_control`  
> **Ziel-Distribution:** HACS & Home Assistant Marketplace

Dieses Dokument definiert die technische Richtung, das Bedienkonzept, den
Feature-Umfang und die Roadmap mit Fortschritts-Checkboxen für **KrautControl**.
Vor Beginn der eigentlichen Implementierung dient dieser Plan als zentrale
Diskussions- und Iterationsgrundlage.

---

## 1. Produktvision & Leitprinzipien

**KrautControl** ist eine **100 % hersteller- und hardwareunabhängige**
Home-Assistant-Integration zur vollautomatischen Steuerung und Überwachung von
Growboxen, Indoor-Gewächshäusern, Anzuchtstationen und Trocknungszelten.

1. **Autopilot by Default („Einrichten & läuft“):**
   Nach minimaler Grundeinrichtung ist der Automatik-Modus standardmäßig aktiv
   und hält Temperatur, Luftfeuchtigkeit, VPD, Lichtzyklus und (optional)
   Bewässerung mit praxiserprobten Standardwerten stabil.
2. **Progressive Disclosure gegen Feature-Überfrachtung:**
   Trotz großem Funktionsumfang bleibt die Bedienung radikal aufgeräumt:
   Optionale Funktionen (Lung Room, Bewässerung, CO₂, Experten-Tuning) tauchen
   nur dann in Formularen, Entitäten und Dashboards auf, wenn sie tatsächlich
   genutzt werden.
3. **Physik statt blinder Einzelregeln:**
   KrautControl betrachtet **Growbox ↔ Lung Room ↔ Außenluft** als gekoppeltes
   thermodynamisches System (Taupunkt, Leaf-VPD, absolute Feuchte in `g/m³`) und
   verhindert aktiv, dass Geräte gegeneinander arbeiten.
4. **Universelle Hardware-Freiheit:**
   Egal ob Zigbee-Sensor + günstige Funksteckdose, Shelly/ESPHome-Eigenbau,
   AC-Infinity-UIS-Setup oder Meltem-Wohnraumlüftung — jede in Home Assistant
   vorhandene Entität lässt sich einbinden.
5. **Marketplace- & Core-nahe Code-Qualität:**
   Aufgebaut nach den Standards aus `meltem-ha` (Python `>= 3.14`, striktes
   Typing mit Mypy & Pyright, Ruff, `>= 98 %` Branch-Coverage, Syrupy-Snapshots,
   Hassfest & HACS Validation).

---

## 2. UX-Konzept: Maximale Features bei einfacher Bedienbarkeit

Damit KrautControl trotz Bewässerung, Mehr-Zonen-Physik und Phasenprofilen
für Einsteiger selbsterklärend bleibt, gelten vier feste UX-Regeln:

### 2.1 Der 60-Sekunden-Quick-Setup (`ConfigFlow`)

Der initiale Einrichtungs-Assistent fragt **ausschließlich das Nötigste** ab
(maximal 3 kurze Schritte, keine „Wall of Settings“):

1. **Basis:** Name der Growbox + Temperatur- & Feuchtesensor(en) im Zelt +
   aktuelle Wachstumsphase (z. B. *Vegetativ*).
2. **Kern-Aktoren (alle optional):** Licht, Abluftlüfter, Umluftlüfter.
3. **Klima-Helfer (alle optional):** Befeuchter, Entfeuchter, Heizung/Klima.

Mit Klick auf *Fertigstellen* startet sofort der **Automatik-Modus** mit den
Sollwerten der gewählten Wachstumsphase.

### 2.2 Modulare Erweiterung über `ConfigSubentries` (Baukasten-Prinzip)

Zusatzsysteme werden **nicht** in ein riesiges Konfigurationsformular gequetscht,
sondern direkt auf der Integrationsseite als modulare Bausteine
(`ConfigSubentryFlow`) hinzugefügt oder bearbeitet:

- **Modul „Lung Room / Aufstellraum“:** Verknüpft Raum-Klimasensoren,
  Fenster-/Türkontakte, Wohnraumlüftung, Raum-Befeuchter/-Entfeuchter oder
  Raumheizung/-klima.
- **Modul „Bewässerungszone“ (`1..N` Zonen):** Erlaubt eine gemeinsame
  Zeltbewässerung *oder* getrennte Zonen pro Pflanze/Topf (jeweils mit eigener
  Pumpe/Ventil, optionalem Bodenfeuchtesensor und Sicherheitslimits).
- **Modul „Eigenes Phasen-Rezept“:** Für Nutzer, die eigene Wachstums-/Trocknungs-Profile
  neben den Standard-Presets definieren möchten.

### 2.3 Kein Entity-Spam (*Capability-Driven Entities*)

- **Dynamische Entitätserzeugung:** Es werden ausschließlich Entitäten für
  tatsächlich konfigurierte Fähigkeiten erzeugt (kein Bewässerungs-Button ohne
  Pumpe, keine CO₂-Werte ohne CO₂-Sensor, keine Lung-Room-Diagnose ohne Lung Room).
- **Saubere Gruppierung auf der Gerätekarte:**
  - **Primäre Steuerelemente (immer sichtbar, ~6–8 Stück):** Haupt-Klima/Modus,
    aktive Wachstumsphase, Automatik-Schalter, Wartungspause-Button, Live-VPD,
    Klartext-Statussensor sowie (falls vorhanden) „Jetzt gießen“.
  - **`EntityCategory.CONFIG`:** Sollwert-Feintuning (Tag/Nacht-Offsets,
    Blatt-Temperatur-Offset, Min/Max-Lüfterstufen, Ruhezeiten, Bewässerungs-Schwellen).
  - **`EntityCategory.DIAGNOSTIC`:** Abgeleitete Physikwerte (`g/m³`,
    Taupunktdifferenz, DLI, Stabilitäts-Score, Laufzeitzähler); reine
    Experten-Metriken sind standardmäßig deaktiviert (`entity_registry_enabled_default=False`).

### 2.4 Transparente Klartext-Kommunikation

Jede Growbox besitzt einen **Klartext-Statussensor** (`sensor.<name>_status`),
der jederzeit in verständlicher Sprache erklärt, **was** der Regler gerade tut
und **warum** — z. B.:

- `Optimal · VPD 1,05 kPa im Zielbereich (Abluft Stufe 2)`
- `Befeuchten aktiv · Zimmerlüftung gedrosselt (Außenluft trockener)`
- `Kühlen aktiv · Abluft Stufe 6`
- `Pausiert · Fenster im Aufstellraum offen`
- `Wartungspause · noch 18 Min.`
- `Warnung · Luftbefeuchter-Tank vermutlich leer (< 2 W)`

---

## 3. Technische Systemarchitektur (4 Schichten)

Die Codebasis trennt strikt zwischen Home-Assistant-unabhängiger Domänenlogik
(`engine/`) und der HA-Anbindung (`adapters/`, Plattformen, Flows):

### Schicht 1: Zonen- & Sensor-Fusionsschicht

- **Zone 1 – Growbox / Canopy (Pflicht):**
  - Einzel- oder Multi-Sensor-Fusion (z. B. *Oben / Canopy*, *Unten / Topfbereich*,
    *Controller-Sonde*) mit wählbarer Gewichtung (*Mittelwert*, *Canopy-Vorrang*,
    *Maximum*) und automatischem Ausfall-Fallback bei leeren Sensorbatterien.
  - **Blatttemperatur:** Echter IR-Blattsensor *oder* konfigurierbarer
    Leaf-Offset (z. B. `-1,5 °C` unter LED) für präzisen **Leaf-VPD**.
  - Optionale Sensoren: Licht/Lux/PPFD, CO₂, Bodenfeuchte/EC/Bodentemperatur,
    Zelttür-/Reißverschlusskontakt, Wassermelder, Stromverbrauch (`W` / `kWh`).
- **Zone 2 – Lung Room / Aufstellraum (Optional):**
  - Raumtemperatur & Raumluftfeuchte, beliebig viele Fenster-/Türkontakte,
    Raumlüftung, Raum-Befeuchter/-Entfeuchter, Heizung/Klimaanlage, Rollläden.
- **Zone 3 – Außenluft-Referenz (Optional):**
  - `weather.*`-Entität oder Außensensoren (Temperatur / RLF) zur Berechnung der
    Außen-Feuchtefracht.

### Schicht 2: Psychrometrie- & Physik-Engine (`engine/psychrometrics.py`)

Deterministische, vollständig unit-getestete Berechnungen:

- **Air-VPD & Leaf-VPD (`kPa`)** inkl. Phasen-Zielkorridoren.
- **Taupunkt (`°C`)** & Taupunktabstand (Frühwarnung vor Kondensation/Blütenschimmel
  beim Übergang in die Dunkelphase).
- **Absolute Luftfeuchte (`g/m³`)** in Box, Lung Room und Außenluft:
  - Prüft vor jedem Lüftungseingriff, ob die angesaugte Luft die Box tatsächlich
    trocknet oder befeuchtet.
  - Verhindert im Winter, dass die Wohnraumlüftung frisch erzeugte Luftfeuchte
    sofort nach außen abführt.

### Schicht 3: Universelle Hardware-Adapter (`adapters/`)

Abstraktionsschicht von konkreten Home-Assistant-Entitäten auf logische Rollen:

- **Stufenlose & mehrstufige Lüfter:**
  - Standard-`fan` (`percentage` 0–100 %, `preset_mode` oder An/Aus)
  - **Komposit-Adapter (z. B. AC Infinity UIS):** Kombiniert `number` (Stufe 0–10),
    `select` (Modus) und optionalen Mess-Zwischenstecker nahtlos zu einem
    logischen Lüfter
  - **Raumlüftungs-Adapter (z. B. Meltem):** Steuert Preset-`select` (`inactive`,
    `low`, `medium`, `high`) oder getrennte Zu-/Abluft-`fan`-Entitäten
  - Einfache `switch`-Lüfter (An/Aus oder Intervallbetrieb)
- **Licht-Aktoren:**
  - Schaltbare `light`/`switch`-Entitäten sowie dimmbare `light`- (`brightness`)
    oder `number`-Kanäle (0–10 V / PWM / ESPHome / Shelly)
- **Klima- & Feuchte-Aktoren:**
  - Native `humidifier`- und `climate`-Entitäten (Heizung, Split-AC, TRVs)
  - Beliebige Smart-Plugs (`switch` / `fan`) für klassische Luftbefeuchter,
    Entfeuchter, Heizmatten oder Heizlüfter — optional gekoppelt mit einem
    `sensor.*_power` (`W`) zur Betriebskontrolle
- **Bewässerungs-Aktoren:**
  - `switch`-/`valve`-Entitäten für Pumpen und Magnetventile (inkl. optionalem
    Durchfluss-, Tankfüllstands- oder Leistungs-Sensor)
- **Beschattung (Optional):**
  - `cover`-Entitäten im Lung Room (z. B. Hitzeschutz im Sommer)

### Schicht 4: Koordinierter Autopilot-Regelkern (`engine/controller.py`)

- **Effizienz-Kaskade (Passiv vor Aktiv):**
  Erst Abluft-/Raumluftstrom modulieren → erst bei physikalischem Bedarf aktive
  Verbraucher (Befeuchter, Entfeuchter, AC, Zuheizer) zuschalten.
- **Gegenseitige Verriegelung (Anti-Conflict):**
  Kein gleichzeitiges Heizen & Kühlen; kein Befeuchten gegen Hochlast-Abluft
  oder Entfeuchter; CO₂-Sperre während starker Abluft-Spülung.
- **Sanfte Regelung & Geräteschutz:**
  Gedämpfte Proportional-/PI-Anpassung für regelbare Lüfter (kein hektisches
  Auf- und Abtouren); konfigurierbare Hysterese sowie **Mindest-Ein- und
  Mindest-Pausenzeiten** für Steckdosen, Pumpen und Kompressoren.

---

## 4. Feature-Katalog im Detail

### 4.1 Wachstumsphasen & Rezepte (Lifecycle Profiles)

Mitgelieferte, wissenschaftlich abgestimmte Presets (jederzeit individuell
überschreibbar):

| Phase | Lichtzyklus | Tag-Temp | Nacht-Temp | Ziel-RLF | Ziel-VPD | Besonderheiten |
| --- | --- | --- | --- | --- | --- | --- |
| **Keimling / Steckling** | `18/6` | 24–25 °C | 22 °C | 70–75 % | `0,4–0,8 kPa` | Sanfte Umluft, gedimmtes Licht |
| **Vegetativ (früh)** | `18/6` | 25 °C | 21–22 °C | 60–65 % | `0,8–1,0 kPa` | Aktives Wachstum |
| **Vegetativ (spät)** | `18/6` | 25 °C | 21 °C | 55–60 % | `0,9–1,2 kPa` | Stärkere Umluft |
| **Stretch / Übergang** | `12/12` | 24–25 °C | 22–23 °C | 52–58 % | `1,0–1,3 kPa` | Kleines Tag/Nacht-ΔT für kurze Internodien |
| **Blüte (früh/mittel)** | `12/12` | 24–25 °C | 20–21 °C | 48–52 % | `1,2–1,4 kPa` | Störlicht-Überwachung aktiv |
| **Blüte (spät / Reife)** | `12/12` | 22–24 °C | 18–20 °C | 42–48 % | `1,3–1,6 kPa` | Schimmelschutz-Priorität |
| **Trocknung (Drying)** | `0/24` (Aus) | 18–20 °C | 18–20 °C | 55–60 % | `0,7–0,9 kPa` | Licht hart gesperrt, sanfte Umluft, AKF aktiv |
| **Curing / Ruhemodus** | `0/24` (Aus) | Überwachung | Überwachung | 58–62 % | — | Nur Überwachung / Alarme |

### 4.2 Licht, Photoperiode & Pflanzenschutz

- **Reboot-sichere Photoperiode:** Berechnet den Soll-Zustand jederzeit aus der
  aktuellen Uhrzeit (übersteht HA-Neustarts und Stromausfälle fehlerfrei).
- **Sunrise / Sunset Dimming:** Sanftes Hoch-/Herunterdimmen für unterstützte Lampen.
- **Pre-Lights-Off Purge:** Erhöht die Abluft kurz vor Beginn der Dunkelphase,
  um den Feuchte-Anstieg beim Abkühlen abzufangen.
- **Thermischer Lichtschutz:** Stufenweises Herunterdimmen ab Warnschwelle
  (z. B. 31 °C) und harte Notabschaltung ab Kritisch-Schwelle (z. B. 45 °C).
- **Watt-Plausibilitätsprüfung & Störlicht-Wächter:**
  - Warnt, wenn das Licht laut Zeitplan `an` sein muss, der Leistungssensor aber
    `0 W` meldet (oder umgekehrt ein Relais klebt).
  - Warnt in der Blütephase sofort, wenn während der Dunkelphase die Zelttür
    geöffnet wird.
- **DLI-Tracking:** Tageslichtintegral (`mol/m²/d`) aus PPFD-/Lux-Sensor oder
  Nenn-PPFD.

### 4.3 Lüftung, Geruchsschutz & Schlafzimmer-Komfort

- **Unterdruck-Garantie:** Konfigurierbare Mindeststufe der Abluft im Automatikbetrieb,
  damit jederzeit Unterdruck für den Aktivkohlefilter herrscht.
- **Schlaf-/Flüstermodus (Quiet Hours):** Zeitfenster mit reduzierter
  Maximal-Lüfterstufe für Boxen in Wohn- oder Schlafräumen (Sicherheits-Notkühlung
  bricht das Limit im Ernstfall kontrolliert).
- **Umluft-Choreografie:** Kontinuierliche Grundbewegung gegen stehende
  Feuchtenester, optionaler Wechsel-/Brisen-Modus zwischen oberem und unterem
  Lüfter sowie automatischer Feuchte-Boost.

### 4.4 Modulare Bewässerungs- & Substratsteuerung

Wird nur aktiviert, wenn mindestens eine **Bewässerungszone** hinzugefügt wurde:

- **Drei wählbare Modi (einfach bis fortgeschritten):**
  1. **Zeit-/Intervall-Modus (ohne Bodenfeuchtesensor):** Bewässert z. B. alle
     `N` Tage oder täglich `X` Minuten nach „Licht an“ für `Y` Sekunden / `Z` ml.
  2. **Feuchte-Autopilot (mit Bodenfeuchtesensor):** Wartet bis zum eingestellten
     *Dryback*-Minimum (z. B. 35 %) und bewässert in **Puls-/Einzieh-Zyklen**
     (*Pulse & Soak*, z. B. 15 s Pumpe → 5 Min. warten, bis Zielwert 60 %
     erreicht ist), damit Erde/Substrat gleichmäßig durchfeuchtet und nichts
     überläuft.
  3. **Phasen-gekoppeltes Crop-Steering (Optional):** Passt Dryback-Fenster und
     Startverzögerung nach „Licht an“ automatisch an Vegetativ vs. Blüte an;
     optionale Sperre in der Dunkelphase.
- **Mehrfach-Sicherheitsnetz gegen Wasserschäden (Pflicht bei Pumpen):**
  - **Hardware-Watchdog / Max-Laufzeit:** Harte Abschaltung nach maximal `X`
    Sekunden pro Puls und maximal `Y` Sekunden pro Tag — verhindert
    Überschwemmung selbst dann, wenn ein Bodenfeuchtesensor aus dem Topf fällt
    oder einfriert!
  - **Wassermelder-Not-Aus:** Sofortige Sperre aller Pumpen/Ventile bei
    aktivem Lecksensor (`binary_sensor` `moisture`).
  - **Trockenlauf- & Tank-Leer-Schutz:** Sperrt die Pumpe bei leerem Tank
    (Schwimmerschalter oder unplausible Pumpen-Wattaufnahme) und meldet ein
    Repair-Issue.
  - **Manueller Gieß-Button:** Ein Klick für einen definierten Einzel-Gießimpuls
    inkl. automatischem Stopp.

### 4.5 Raum-, Sicherheits- & Geräte-Gesundheit

- **Fenster-Offen-Erkennung:** Pausiert Lung-Room-Befeuchter, Heizung und AC
  automatisch bei offenem Zimmerfenster.
- **Lung-Room-Schimmelschutz:** Deckelt die Befeuchtung zuverlässig ab einer
  maximalen Raum-RLF (z. B. 62 %) bzw. kritischem Taupunkt im Zimmer.
- **Tank-Leer- & Aktor-Diagnose:** Erkennt über Smart-Plug-Leistung (`W`) oder
  ausbleibende Klima-Reaktion, wenn Befeuchter/Entfeuchter leer oder gestört sind.
- **30-Minuten-Wartungspause:** Pausiert auf Knopfdruck Regler-Eingriffe und
  Tür-Alarme während der Pflanzenpflege und schaltet sich danach von selbst
  wieder scharf.

### 4.6 Grow-Run-Statistiken, Energie & Out-of-the-Box Dashboards

- **Run- & Blütetag-Zähler:** Zählt Gesamt-Growtage und Tage in der aktuellen
  Phase (z. B. *Blütetag 21 / Woche 3*).
- **Energie & Stromkosten (`RestoreSensor`):** Summiert Leistung (`W`),
  Gesamt-`kWh` und `kWh` / `€` des aktuellen Grow-Runs.
- **Integrierte Dashboard-Strategie (`custom:kraut-control`):**
  Baut automatisch ein mehrspaltiges, modernes Home-Assistant-`sections`-Dashboard
  aus nativen HA-Karten (`tile`, `heading`, `gauge`, `history-graph`) passend zu
  den konfigurierten Modulen auf — plus Service-Action zum Exportieren als
  editierbares Dashboard-YAML/JSON.
- **Tiefe HA-Integration:** Eigene Automation-Triggers, Conditions & Service
  Actions, interaktive Repair-Flows (z. B. bei umbenannten Quell-Entitäten),
  anonymisierter Diagnostics-Download und System-Health-Anbindung.

---

## 5. Offene Punkte für unsere Plan-Iteration

Bevor wir mit Meilenstein 1 starten, können wir folgende Punkte gemeinsam
feinschleifen:

- **Punkt A – Steuerungsumfang im Lung Room:** Soll KrautControl die
  Wohnraumlüftung / Heizung im Lung Room bei Abwesenheit oder Ende des Grows auf
  einen definierbaren „Normalwert“ zurückstellen (State-Restore)?
- **Punkt B – Bewässerungs-Tiefe zum Start (`v1.0`):** Reichen für `v1.0`
  Zeit-Intervall + Bodenfeuchte-Puls/Soak + Sicherheits-Watchdogs, während
  Düngerdosierung/EC-pH-Regelung nur als reine Überwachungssensoren eingebunden
  werden?
- **Punkt C – Namensschema der erzeugten Entitäten:** Sollen alle Entitäten
  standardmäßig englische `snake_case`-IDs mit lokalisierten deutschen/englischen
  Anzeigenamen über `has_entity_name = True` erhalten (analog `meltem-ha` und
  Home-Assistant-Core-Standard)?

---

## 6. Roadmap & Progress-Checkliste

### Phase 0 — Konzept, UX-Feinschliff & Repo-Skelett

- [x] Projektname (`KrautControl` / `kraut-control` / `kraut_control`) festlegen
- [x] Referenz-Architektur und Qualitäts-Stack aus `meltem-ha` übernehmen
- [x] Skelett-Repository inkl. CI, Release-Workflow, Linting & Typprüfung anlegen
- [x] Vollständigen Masterplan inkl. UX-Konzept & Bewässerung dokumentieren
- [ ] Offene Design-Fragen (Abschnitt 5) gemeinsam finalisieren

### Phase 1 — Domänenmodell & Psychrometrie-Engine (`v0.1`)

- [ ] Typisierte Datenmodelle für Zonen, Phasenprofile und Regler-Entscheidungen (`models.py`, `const.py`)
- [ ] Psychrometrie-Modul (`engine/psychrometrics.py`): Air-VPD, Leaf-VPD, Taupunkt, Absolute Feuchte (`g/m³`), Lüftungs-Machbarkeitschecks
- [ ] Multi-Sensor-Fusion mit Ausfall-Fallback und Plausibilitätsgrenzen (`engine/fusion.py`)
- [ ] Mitgelieferte Standard-Phasenprofile (*Keimling* bis *Trocknung* & *Curing*) (`engine/profiles.py`)
- [ ] Vollständige Unit-Tests der Physik- und Fusionsschicht (`>= 98 %` Coverage)

### Phase 2 — Universelle Hardware-Adapter & Quick-Setup (`v0.2`)

- [ ] Adapter-Protokolle & Implementierungen für `fan`, `switch`, `light`, `humidifier`, `climate`, `number`, `select`, `valve`, `cover`
- [ ] Spezial-/Komposit-Adapter für **AC Infinity UIS** (`number` 0–10 + `select` + Plug) und **Wohnraumlüftung / Meltem**
- [ ] Schlanker 3-Schritt-`ConfigFlow` (60-Sekunden-Quick-Setup, Automatik standardmäßig aktiv)
- [ ] `OptionsFlow` & `ConfigSubentryFlow` für modulare Erweiterungen (*Lung Room*, *Bewässerungszonen*, *Eigene Phasen-Rezepte*)
- [ ] Config-Entry-Versionierung & Migrationsgerüst (`migration.py`)
- [ ] Flow- & Adapter-Tests inkl. Validierung aller Feld-Beschreibungen (`data_description`)

### Phase 3 — Klima-, Licht- & Lüfter-Autopilot (`v0.3`)

- [ ] Koordinierter Klima-/VPD-Regelkern (Passiv-vor-Aktiv-Kaskade, Anti-Conflict-Matrix, PI-/Stufenregelung, Mindestschaltzeiten)
- [ ] Neustart-feste Photoperioden-Steuerung inkl. Sunrise/Sunset-Rampen, Pre-Lights-Off-Purge und DLI-Berechnung
- [ ] Schutzfunktionen: Thermische Lichtdimmung/Not-Aus, Störlicht-Warnung in der Blüte, Watt-Plausibilitätscheck
- [ ] Komfort- & Raumlogik: Unterdruck-Mindeststufe, Schlaf-/Flüstermodus (Quiet Hours), Fenster-Offen-Pause, Lung-Room-Schimmelschutz
- [ ] Geräte-Gesundheit: Tank-Leer-Erkennung über Smart-Plug-Wattmessung / Reaktionskontrolle + 30-Minuten-Wartungspause
- [ ] Offline-24h-Klimasimulator unter `tools/` + deterministische Regler-Szenariotests

### Phase 4 — Modulare Bewässerungssteuerung (`v0.4`)

- [ ] Subentry-Modul für `1..N` Bewässerungszonen (`engine/irrigation.py`)
- [ ] Betriebsmodus 1: Zeit-/Intervall-Bewässerung gekoppelt an „Licht an“ (keine Nachtbewässerung)
- [ ] Betriebsmodus 2: Bodenfeuchte-Autopilot mit *Dryback*-Fenster und *Pulse-&-Soak*-Zyklen
- [ ] Betriebsmodus 3: Phasen-abhängige Feuchteziele (Vegetativ vs. Blüte)
- [ ] Sicherheits-Schutzschalter: Max-Pulsdauer-Watchdog, Tageslimit, Wassermelder-Not-Aus, Tank-Leer-/Trockenlauf-Sperre
- [ ] Manueller „Jetzt gießen“-Button mit automatischem Sicherheits-Stopp

### Phase 5 — Entitäten, HA-Ökosystem & Dashboards (`v0.5`)

- [ ] Capability-gesteuerte Plattformen (`climate`, `select`, `number`, `switch`, `sensor`, `binary_sensor`, `button`) ohne Entity-Spam
- [ ] Klartext-Statussensor, Klima-Stabilitäts-Score, Grow-/Blütetag-Tracker sowie Energie- & Stromkosten-`RestoreSensor`
- [ ] Eigene Automation Triggers (`triggers.yaml`), Conditions (`conditions.yaml`) & Service Actions (`services.yaml`)
- [ ] Interaktive Repair-Flows (`repairs.py`) bei fehlenden/umbenannten Quell-Entitäten oder Tank-Leer-Störungen
- [ ] Anonymisierter `diagnostics.py`-Export, `system_health.py` & Syrupy-Snapshots (`test_snapshots.py`)
- [ ] Integrierte Lovelace Dashboard Strategy (`custom:kraut-control`) + Dashboard-Export-Action

### Phase 6 — Praxis-Erprobung, Feinschliff & HACS/Marketplace-Release (`v1.0.0`)

- [ ] Live-Alltagstest an realer Hardware (AC Infinity + Meltem + Smart-Plug-Befeuchter)
- [ ] Lokales Branding (`custom_components/kraut_control/brand/icon.png` & `logo.png`) und `icons.json`
- [ ] Vollständige Übersetzungen (`de`, `en` + weitere Sprachen)
- [ ] Vollständige Endnutzer-Dokumentation (`SETUP.md`, `CONTROLS.md`, `PHASES_AND_VPD.md`, `IRRIGATION.md`, `DASHBOARD.md`, `AUTOMATION_EXAMPLES.md`, `DIAGNOSTICS.md`, `REMOVE_INTEGRATION.md`)
- [ ] Internes Audit gegen die Home Assistant Integration Quality Scale (`docs/dev/INTEGRATION_QUALITY_SCALE.md`)
- [ ] Tag `v1.0.0`, GitHub-Release-ZIP und Einreichung für HACS / Home Assistant Marketplace
