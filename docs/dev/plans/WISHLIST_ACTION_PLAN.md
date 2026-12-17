# KrautControl Wishlist, UX-Audit & Aktionsplan

> **Status:** Abgenommen & architekturgeprüft — bereit zur Umsetzung (`P1a` / `P1b`–`P8`)
> **Basis:** Repo-Stand `v0.11.0` + Read-Only-Prüfung der produktiven Home-Assistant-Instanz + Code-/Invarianten-Review (Dezember 2026)
> **Perspektive:** Softwarearchitektur (Clean Code, `AGENTS.md`-Invarianten & DX), UX/UI-Design und Indoor-Grow-Praxis

Dieses Dokument bündelt **alle Fragen, Beobachtungen und Vorschläge** aus der Wishlist, ergänzt sie um **eigene Funde aus Code-Review, Screenshot-Analyse und Live-Instanz** sowie ein **unabhängiges UX- & Architektur-Audit**, und strukturiert alles in **abgegrenzte, risikoarme Umsetzungspakete (`P1a`, `P1b`, `P2`–`P5`, `P6a`, `P6b`, `P7`, `P8`)**.

---

## Legende & Bewertungsmaßstab

- **Aufwand:**
  - `XS` — Mini-Fix / CSS / Text (< 1 h)
  - `S` — Kompakter Slice (1–3 h, wenige Dateien + Tests)
  - `M` — Mittleres Feature / Refactoring (0,5–1 Tag, Backend + Frontend + Tests)
  - `L` — Größeres Subsystem / neue Custom Card / Architektur-Erweiterung (1–2+ Tage)
- **Risiko:** `Niedrig` (UI/Styling/Docs) · `Mittel` (Adapter/Store/Coordinator/WS) · `Hoch` (Regelkern/Safety/`P0`–`P1`/Hardware-Steuerung)
- **Nutzen:** `Hoch` (löst echten Bug, Sicherheits-/Auth-Problem oder zentralen UX-Schmerz) · `Mittel` (deutlicher Komfort-/Übersichtsgewinn) · `Niedrig` (Nice-to-have / Feinschliff)
- **Status:** `Nein` (offen) · `Teilweise` · `Ja` (umgesetzt)

---

## 1. Gesamtübersicht (alle Punkte auf einen Blick)

| ID | Bereich | Thema | Aufwand | Risiko | Nutzen | Paket | Umgesetzt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **W-01** | Cockpit | 2. Zeile im Regler-Status wird abgeschnitten | `S` | `Niedrig` | `Hoch` | `P2` | Ja |
| **W-02** | Cockpit / Engine | Falschmeldung „keine aktive Heizung / kein aktiver Befeuchter“ trotz aktivem Lung Room | `M` | `Mittel` | `Hoch` | `P1b` | Ja |
| **W-03** | Cockpit | Redundanter Growbox-Name vor „Cockpit“ | `XS` | `Niedrig` | `Mittel` | `P3` | Ja |
| **W-04** | Luftstrom & Klima | Abluft und Umluft sauber gruppieren & Labels kürzen | `S` | `Niedrig` | `Mittel` | `P3` | Ja |
| **W-05** | Blätterdach & VPD | Nutzen von Taupunkt vs. Taupunktabstand (Spread) | `XS` | `Niedrig` | `Mittel` | `P3` | Ja |
| **W-06** | Blätterdach & VPD | Echte Temp-/rF-/VPD-Graphen (1 Tab-Card mit Live-Pills & Idealbereich) | `L` | `Mittel` | `Hoch` | `P5` | Ja |
| **W-07** | Beleuchtung / Guide | „Pre-Dark-Purge“ erklären, Tooltips + Glossar-Suche & Ausbau | `M` | `Niedrig` | `Hoch` | `P2` / `P7` | Ja |
| **W-08** | Beleuchtung | Sonnenauf-/untergang als Farbverlauf im Balken | `XS` | `Niedrig` | `Mittel` | `P2` | Ja |
| **W-09** | Beleuchtung | Zu kleine Fonts im 24h-Lichtzyklus-SVG & Chips | `S` | `Niedrig` | `Hoch` | `P2` | Ja |
| **W-10** | Geregelte Geräte | Keine Auto-Aktualisierung (v. a. Wattzahl) ohne F5 | `S` | `Niedrig` | `Hoch` | `P1a` | Ja |
| **W-11** | Geregelte Geräte | Pause-Button nur als Icon (ohne Text) | `XS` | `Niedrig` | `Mittel` | `P4` | Ja |
| **W-12** | Geregelte Geräte | Geräte gleicher Funktion gruppieren (z. B. Umluft) | `M` | `Niedrig` | `Mittel` | `P4` | Ja |
| **W-13** | Geregelte Geräte | An/Aus platzsparend über Icon-Farbe + animierten Dot | `S` | `Niedrig` | `Mittel` | `P4` | Ja |
| **W-14** | Geregelte Geräte | Unklare 2 Werte (`100% → 30%`) + Smart-Plug-Anzeige | `S` | `Niedrig` | `Hoch` | `P4` | Ja |
| **W-15** | Geregelte Geräte | Breiteres Tabellen-/Grid-Layout statt vertikaler Liste | `M` | `Niedrig` | `Hoch` | `P4` | Ja |
| **W-16** | Geregelte Geräte | Button „Alle Pausen aufheben“ neben „X pausiert“ | `S` | `Niedrig` | `Mittel` | `P4` | Ja |
| **W-17** | Geregelte Geräte | Bewertung: „Alles pausieren“-Button nötig? | `XS` | `Niedrig` | `Niedrig` | `—` | Entschieden (Nein) |
| **W-18** | Geregelte Geräte | Meltem zeigt nur Zuluft, nicht Abluft | `S` | `Niedrig` | `Hoch` | `P4` | Ja |
| **W-19** | Geregelte Geräte / Global | Trennstriche statt verschachtelter Box-in-Box-Cards | `S` | `Niedrig` | `Hoch` | `P2` / `P4` | Ja |
| **W-20** | Geregelte Geräte | Bestehende Haltezeit / Pause verlängern können | `S` | `Niedrig` | `Mittel` | `P4` | Ja |
| **W-21** | Tagebuch & Timeline | Breiteres 2–3-Spalten-Layout (im Subview) | `M` | `Niedrig` | `Hoch` | `P3` / `P6b` | Teilweise (`P3` erledigt) |
| **W-22** | Tagebuch & Timeline | Notizen bearbeiten, löschen & rückwirkend für vergangene Tage anlegen | `M` | `Mittel` | `Hoch` | `P6a` / `P6b` | Teilweise (`P6a` erledigt) |
| **W-23** | Tagebuch & Timeline | Direkter Button „Snapshot jetzt“ | `S` | `Niedrig` | `Hoch` | `P6b` | Nein |
| **W-24** | Tagebuch & Timeline | Fotos/Snapshots & Einträge wieder löschen können | `M` | `Mittel` | `Hoch` | `P6a` / `P6b` | Teilweise (`P6a` erledigt) |
| **W-25** | Tagebuch & Timeline | Download als ZIP inkl. Fotos & Timelapse-GIF | `M` | `Mittel` | `Hoch` | `P6a` / `P6b` | Teilweise (`P6a` erledigt) |
| **W-26** | Tagebuch / Snapshots | Bug: 3. Bild um 0:00 Uhr bei 2 Bilder/Tag & Nacht-Lichtplan | `S` | `Mittel` | `Hoch` | `P1a` | Ja |
| **W-27** | Tagebuch & Timeline | Grafische Grow-Timeline mit Phasen- & Event-Markern | `M` | `Niedrig` | `Hoch` | `P6b` | Nein |
| **W-28** | Tagebuch / Export | CSV-Export komplett entfernen (UI + Service + Options-Migration; MD, JSON & ZIP reichen) | `S` | `Niedrig` | `Mittel` | `P6a` | Ja |
| **W-29** | Tagebuch / Runs | Grow-Metadaten (Name, Genetik, Sorte/Breeder, Substrat, Trockenertrag `g` / `g/kWh`) | `M` | `Mittel` | `Hoch` | `P6a` / `P6b` | Teilweise (`P6a` erledigt) |
| **W-30** | Tagebuch & Timeline | Kalender-/Datums-Timeline mit Tagesansicht | `M` | `Niedrig` | `Mittel` | `P6b` | Nein |
| **W-31** | Tagebuch / Kamera | 4×/Tag Snapshots + Speicheranalyse (kein Stündlich nötig) | `S` | `Niedrig` | `Mittel` | `P6a` | Ja |
| **W-32** | Durchgang & Energie | Separate Energie-Kachel / Strukturierung | `S` | `Niedrig` | `Mittel` | `P3` | Ja |
| **W-33** | Durchgang & Energie | Stromkosten-Hochrechnung für den gesamten Grow | `S` | `Niedrig` | `Mittel` | `P3` | Ja |
| **W-34** | Kraut-Guide | Schriftgrößen überall prüfen und anheben | `S` | `Niedrig` | `Hoch` | `P2` / `P7` | Ja |
| **W-35** | Kraut-Guide | Rechner einzeln umschaltbar statt 2×2-Wand | `S` | `Niedrig` | `Hoch` | `P7` | Ja |
| **W-36** | Kraut-Guide | AI Grow Check als eigener Tab / Pill | `S` | `Niedrig` | `Hoch` | `P7` | Ja |
| **W-37** | Kraut-Guide | Box „Live in Growbox“ oben in Zielwerte entfernen/verschlanken | `S` | `Niedrig` | `Mittel` | `P7` | Ja |
| **W-38** | Kraut-Guide | Hover-Hervorhebung für alle Tabellenzeilen | `XS` | `Niedrig` | `Mittel` | `P7` | Ja |
| **W-39** | Kraut-Guide | Deutlich unterscheidbare Tier-Farben (`T0`–`T4`) in „Mein Setup“ | `XS` | `Niedrig` | `Mittel` | `P7` | Ja |
| **W-40** | Kraut-Guide | Einheitliche SVG-Icons statt ungleicher Unicode-Symbole (Kern/Hoch/Bedarf/Komfort) | `S` | `Niedrig` | `Mittel` | `P7` | Ja |
| **W-41** | Kraut-Guide | „Grow-Bericht herunterladen“ aus „Mein Setup“ entfernen | `XS` | `Niedrig` | `Mittel` | `P7` | Ja |
| **W-42** | Kraut-Guide | Kapitelübersicht einspaltig (1 breite Karte pro Zeile) | `XS` | `Niedrig` | `Mittel` | `P7` | Ja |
| **W-43** | Kraut-Guide | Glossar einspaltig, alphabetisch sortiert & Suche normalisiert | `S` | `Niedrig` | `Hoch` | `P7` | Ja |
| **W-44** | AI Grow Check | Fehler `[object Object]` + Live-Ursache `max output tokens reached` | `S` | `Niedrig` | `Hoch` | `P1a` | Ja |
| **W-45** | Alle Dashboards | Unabhängiges UX-Audit aller Dashboards & Karten | `—` | `—` | `Hoch` | `P2`–`P7` | Analysiert (s. Abschnitt 3) |
| **W-46** | Alle Dashboards | Systemweites Typografie-Audit & Mindest-Schriftgrößen | `S` | `Niedrig` | `Hoch` | `P2` | Ja |
| **W-47** | Alle Dashboards | `<select>`-Boxen einheitlich und ausreichend hoch stylen | `S` | `Niedrig` | `Hoch` | `P2` | Ja |
| **W-48** | Alle Dashboards | Doppelte Informationen systemweit eliminieren | `M` | `Niedrig` | `Hoch` | `P3` | Ja |
| **W-49** | Alle Dashboards | „Grow-Bericht herunterladen“ zentral ins Tagebuch verlagern | `S` | `Niedrig` | `Mittel` | `P3` / `P6b` | Teilweise (`P3` erledigt) |
| **W-50** | Alle Dashboards | „Heruntergeladen“-Meldung als Snackbar/Toast statt inline | `S` | `Niedrig` | `Mittel` | `P2` | Ja |
| **W-51** | Alle Dashboards | Overcrowded Dashboards per Subviews pro Zelt lösen | `M` | `Niedrig` | `Hoch` | `P3` | Ja |
| **W-52** | Funktional / Hardware | AC Infinity Umluftventilatoren: `ON`-Modus, Live-Bindung & Cloud-Timeouts | `M` | `Mittel` | `Hoch` | `P1b` | Ja |
| **W-53** | Funktional / Konsole | Browser-Konsole: `probe` (restricted port) & `401` bei Snapshot-JPEGs | `S` | `Niedrig` | `Hoch` | `P1a` | Ja |
| **W-54** | Funktional / Auth | HA-Benachrichtigung „Login attempt failed“ (23× im Live-Log) | `S` | `Mittel` | `Hoch` | `P1a` | Ja |
| **W-55** | Generelles | Strukturierte UX- & Review-/Bugfix-Passes als fester Prozess | `—` | `—` | `Hoch` | `P1a`–`P8` | Definiert |
| **W-56** | Generelles / KWL | Meltem KWL: WRG/Enthalpie-Physik + opt-in Geruchsschutz-Unterdruck | `L` | `Mittel` | `Hoch` | `P8` | Nein |
| **W-57** | Generelles / Genetik | Autoflower vs. Photoperiodisch sichtbar & pro Run wählbar machen | `S` | `Niedrig` | `Hoch` | `P6a` / `P6b` | Teilweise (`P6a` erledigt) |
| **W-58** | Generelles / Tooling | Screenshot-Suite auf alle Features erweitern + TinyPNG-ähnliche lokale Kompression | `M` | `Niedrig` | `Mittel` | `P8` | Nein |
| **W-59** | Generelles / Docs | README auf 4–5 Hero-Screenshots verschlanken | `XS` | `Niedrig` | `Mittel` | `P8` | Nein |
| **W-60** | Generelles / UX | Direkte Geräte-Regler im Autopilot & Rolle von `climate.growbox_climate` | `S` | `Niedrig` | `Hoch` | `P3` | Ja |
| **B-01** | Bonus-Fund (Kritisch!) | `climate.andi_room_thermostat` (nur `heat`) wird als `COOLER` (❄️ Kühlung) geführt, meldet `is_on=False` & riskiert `30 °C` Setback | `S` | `Mittel` | `Hoch` | `P1b` | Ja |
| **B-02** | Bonus-Fund (DX) | `adapters/base.py` loggt `TimeoutError` als leeren String (`…: `) | `XS` | `Niedrig` | `Mittel` | `P1a` | Ja |
| **B-03** | Bonus-Fund (Cold-Boot-Bug) | `has_dimmable_grow_light()` legt `switch.*_pflege_dimmlicht` & Dimm-Entities beim Kaltstart fälschlich neu an | `S` | `Niedrig` | `Mittel` | `P1b` | Ja |

---

## 2. Detailanalyse aller Fragen, Befunde & Lösungen

### 2.1 Cockpit

#### W-01 — Text in der zweiten Zeile des Regler-Status wird fast immer abgeschnitten

- **Befund:** In `frontend/dashboard.py` (Z. 1200–1259) nutzt der Regler-Status eine native HA `tile`-Card mit `state_content: ["state", "status_reason"]`. Home Assistant rendert beide Teile in einer einzelnen `white-space: nowrap; text-overflow: ellipsis`-Zeile (`Außerhalb Zielband · zu trocken (kein aktiver B…`). Bei deutschen Strings sprengt das auf 12 Spalten (Desktop-Spalte ~360 px) fast immer die Breite.
- **Entschiedene Lösung:**
  - Eine schlanke **`custom:kraut-control-status-card`** im Cockpit mit mehrzeiligem Status-Grund (bricht sauber um, schneidet nie ab), farbiger Status-Leiste, P0–P4-Kontext, ehrlichen Lung-Room-Hinweisen (aus W-02) und einem direkten Schnell-Action-Button („Autopilot fortsetzen“) bei aktivem Hold/Pause. Zusätzlich prägnantere `status_reason`-Strings in `locale/{de,en}.json`; die native HA-`tile` bleibt für eigene User-Dashboards voll nutzbar.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` · **Umgesetzt:** Nein

#### W-02 — „Außerhalb Zielband · zu kalt (keine aktive Heizung)“ obwohl Lung-Room-Heizung aktiv ist

- **Befund (Code- und Live-Verifizierung):** **Du hast völlig recht — das ist ein echter Logik-Bug!**
  - In `engine/controller.py` (Z. 1336–1366) prüft `_resolve_headline_status()` ausschließlich **Zelt-interne Aktoren** (`snapshot.actuators`). Die Engine weiß beim Berechnen des Zelt-Status überhaupt nicht, ob der gekoppelte Lung Room eine Heizung, Kühlung, einen Befeuchter oder Entfeuchter besitzt und gerade aktiv gegensteuert!
  - Dasselbe passiert auf deinem Screenshot #1 auch für die Luftfeuchte: `Außerhalb Zielband · zu trocken (kein aktiver B…)`, während Screenshot #4 gleichzeitig `Steckdose Luftbefeuchter · Andis Zimmer · An · Lung-Room-Befeuchtung` zeigt!
  - **Zusätzliche Auswirkung:** Auch `unmet_flags` (Z. 1375–1384) zählt `need_heating and not actual_heater_on` bzw. `need_humidifying and not actual_hum_on` hoch, obwohl der Lung Room bereits aktiv hilft — das verfälscht perspektivisch die Empfehlungen im Hardware-Advisor („Mein Setup“)!
- **Lösung (deterministisch & konform zu Pure-Engine-Invariante #2):**
  1. **Reihenfolge in `coordinator.py` begradigen:** Aktuell läuft `evaluate_tick()` in Z. 1394, speichert `unmet_demand` bereits in Z. 1422 / 1472 und ruft `_domain_arbiter.async_update_demand()` erst danach in Z. 1497 auf. Künftig wird die Lung-Room-Arbitrierung **vor** der finalen Counter-Persistierung ausgewertet und das Ergebnis über eine reine Engine-Funktion `reconcile_lung_room_assist(...)` in `engine/` zurückgeführt (kein 1-Tick-Lag und keine falsche Anzeige bei Multi-Tent-Konflikten!).
  2. Ist das Zelt z. B. zu kalt und der Arbiter steuert die Lung-Room-Heizung aktiv (und nicht pausiert/gehalten) zugunsten dieses Zelts an, wechselt der Status ehrlich auf `HEATING` mit Grund `lung_room_heating_assist` („Heizen über Lung Room“) statt `OUT_OF_RANGE` („keine aktive Heizung“) — und `unmet_demand` wird für diesen Tick **nicht** fälschlich inkrementiert. Analog für `HUMIDIFYING` („Befeuchten über Lung Room“), `DEHUMIDIFYING` und `COOLING_ACTIVE`.
  3. Erst wenn **weder** Zelt-Aktor **noch** Lung-Room-Aktor aktiv helfen können, wird `OUT_OF_RANGE` gemeldet — mit differenzierter, ehrlicher Ursache (z. B. „Raum-Temperaturlimit erreicht“, „Raumgerät pausiert“, „Lung Room durch Schimmelschutz belegt“ vs. „keine Heizung konfiguriert“; bilingual in `locale/{de,en}.json` & `strings.json`/`translations/{de,en}.json`).
- **Aufwand:** `M` · **Risiko:** `Mittel` (Engine + Coordinator + Arbiter-Reihenfolge + Tests + i18n) · **Nutzen:** `Hoch` · **Paket:** `P1b` · **Umgesetzt:** Nein

#### W-03 — Vor dem „Cockpit“-Titel steht redundant der Growbox-Name

- **Befund:** `locale/de.json` Z. 190 definiert `"cockpit": "{name} · Cockpit"`. Da der Tab direkt darüber bereits `Growbox Andi` heißt, ist der Präfix reine Doppelung (auf der Multi-Tent-Übersicht steht der Zeltname bereits separat als eigene Überschrift).
- **Lösung:** Auf dem Growbox-Tab nur noch `Cockpit` anzeigen (`heading: labels["cockpit_short"]` bzw. `"Cockpit"`). In der standalone Section-Strategy (`section: cockpit` auf eigenen User-Dashboards) optional `show_name` / Fallback mit Name beibehalten.
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P3` · **Umgesetzt:** Nein

---

### 2.2 Luftstrom & Klima

#### W-04 — Abluft und Umluft sind optisch gemischt & Labels werden abgeschnitten

- **Befund:** In `dashboard.py` Z. 2039–2091 packt `_build_airflow_section()` erst alle externen Hardware-Tiles über `_pack_variable_tiles()` (Zeile 1: `Abluft Einsch…` [6 Sp.] + `Steckdose U…` [6 Sp.]; Zeile 2: `Steckdose Umluft Unten` [volle Breite!]) und erst danach die gepaarten Tuning-Tiles (`Min. Abluft` / `Max. Abluft`). Dadurch steht Abluft oben links, daneben Umluft 1, darunter Umluft 2 in voller Breite, und dann wieder Abluft Min/Max!
- **Lösung:**
  1. Klare **funktionale Gruppierung** (mit Sub-Headings oder getrennten Gruppen):
     - **Gruppe Abluft:** Abluft-Status (kompakt) + direkt darunter `Min. Abluft` / `Max. Abluft` (6+6).
     - **Gruppe Umluft:** beide Umluft-Ventilatoren (und ggf. `Min./Max. Umluft`, sobald stufenlose/AC-Infinity-Umluft aktiv ist) sauber beieinander.
     - **Gruppe Zusatzklima** (falls im Zelt vorhanden: Befeuchter/Entfeuchter/Heizung/Kühlung).
     - **Komfort:** `Nachtruhe` am Ende.
  2. **Im Zusammenhang mit W-51 & W-60:** Wenn direkte Hardware-Schalter aus dem Autopilot-Haupttab in den Subview „Geräte & Regelung“ wandern, schrumpft „Luftstrom & Klima“ im Haupttab auf eine super saubere, nicht-überladene Sektion: Abluft-Readout + `Min./Max. Abluft` + `Nachtruhe`!
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P3` · **Umgesetzt:** Nein

---

### 2.3 Blätterdach & Blatt-VPD

#### W-05 — Ist der Taupunkt hier wirklich eine nützliche Info?

- **Grow-Experten- & UX-Antwort:**
  - Ein isolierter **Taupunkt** (`14,6 °C`) oben rechts in der Heading-Badge zwingt den Nutzer zum Kopfrechnen (`26,4 °C − 1,5 °C − 14,6 °C = 10,3 °C Abstand`). Im täglichen Blick aufs Cockpit liefert der Rohwert kaum sofortige Handlungsrelevanz — besonders nicht in Sämlings-/Vegiphase.
  - **Deutlich nützlicher** für Grower ist der **Taupunktabstand (Dew-Point Spread `ΔT = T_Blatt − T_Taupunkt`)** — und zwar kontextsensitiv:
    - Ab `≥ 3,5 °C` (oder in Sämling/Vegi) ist alles entspannt; im Badge reicht der Wert oder er wird erst als Hinweis/Warnung prominent, wenn der Abstand unter `4,0 °C` fällt (bzw. in **Blüte / Spätblüte / Trocknung**, wo *Botrytis* real droht).
  - **Entscheidung:** Den rohen Taupunkt-Badge aus der Überschrift durch den **kontextsensitiven Taupunktabstand (`ΔT … °C`)** ersetzen — die Warnschwelle berechnet sich dynamisch relativ zu `effective_targets.min_dew_point_spread_c` (z. B. `min_dew_point_spread_c + 1,0 °C`, Default `4,0 °C`, damit auch Custom Phase Recipes respektiert werden!): in Sämling/Vegi ruhig ausgeblendet (solange oberhalb der Schwelle), und automatisch sichtbar ab **Blüte / Spätblüte / Trocknung** sowie sofort als Warnung unterhalb der Schwelle. Der Roh-Taupunkt bleibt als Sensor für Details/Tooltips erhalten.
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P3` · **Umgesetzt:** Nein

#### W-06 — Echte Graphen für Temperatur, Luftfeuchte und VPD mit eingezeichnetem Idealbereich

- **Befund:** Aktuell rendert `dashboard.py` (Z. 1852–1880) drei HA-Standard-`sensor`-Cards (`graph: line`). Diese haben **keine Y-Achsen-Skala**, **kein Zielband**, **keinen Tag/Nacht-Hintergrund** und keinen Hover-Tooltip mit exakten Werten. Man sieht nur eine orange Zickzacklinie und weiß optisch nicht, ob man im grünen Band liegt.
- **Lösung (100% lokal, zero-dependency, HACS-/Marketplace-konform):**
  - Eine neue native Lit-Card **`custom:kraut-control-climate-chart-card`** (wie die bereits hervorragenden SVG-Charts im Field Guide!).
  - **Datenquelle:** Native HA-WebSocket-API `history/history_during_period` (für `24h`, hochauflösend) und `recorder/statistics_during_period` (für `7d`, extrem schnell) + die aktiven Tag-/Nacht-Zielbänder aus einem kompakten `kraut_control/climate_targets`-Endpoint (oder aus den Entity-Attributen).
  - **Darstellung:**
    - **Entschiedenes Layout (1 kompakte Card mit Metrik-Tabs):** Eine einzige aufgeräumte Card mit **3 Tab-Pills inkl. Live-Werten** (`Blatt-VPD 1,25 kPa` | `Temp 25,4 °C` | `rF 54 %`) + Zeitraum-Pills (`6h` / `24h` / `7d`). So sind alle 3 Live-Werte immer auf einen Blick sichtbar, während der aktive Graph maximale Höhe & Klarheit ohne Scrollen erhält!
    - **Grünes Idealbereich-Band** (bei Temperatur sogar getrennt nach **Tag-Band** und **Nacht-Band** passend zum Lichtzyklus!).
    - **Dezente Dunkelphasen-Schattierung** im Hintergrund, sodass man sofort sieht, ob ein rF-Spike exakt beim Licht-Aus entsteht!
    - **Rote gestrichelte Linie** für die Schimmel-/AKF-Obergrenze (bei rF) bzw. Taupunkt-Schwelle sowie klare Legenden-Kennzeichnung („Aktuelles Zielband“ über `24h`/`7d`).
    - **Interaktiver Hover-/Touch-Crosshair** mit exaktem Zeitstempel & Wert.
    - **Technische Guardrails:** Unterstützt sowohl das komprimierte HA-History-Format (`s` / `lu` bei `minimal_response: true`) als auch unkomprimierte Payloads, nutzt Downsampling (z. B. Bucket-Min/Max oder LTTB für flüssiges Mobile-SVG bei 2.880 Punkten/24h) und degradiert sauber mit freundlichem Leerzustand, falls die optionale `recorder`-Integration deaktiviert oder frisch gestartet ist.
    - Passt optimal in den 1-Screen-Haupttab (und optional breit auf Custom Dashboards)!
- **Aufwand:** `L` · **Risiko:** `Mittel` (HA Recorder/History WS Edge-Cases & Downsampling abfangen) · **Nutzen:** `Hoch` · **Paket:** `P5` · **Umgesetzt:** Nein

---

### 2.4 Beleuchtung

#### W-07 — Was ist „Pre-Dark-Purge“? Tooltips & Glossar-Ausbau

- **Fachliche Erklärung (Grow-Praxis):**
  - **Pre-Dark-Purge** („Vorentfeuchtung vor Licht-aus“) ist eine automatische Schutzphase von standardmäßig `20 Minuten` **unmittelbar bevor die Grow-Lampe abschaltet**.
  - **Physik dahinter:** Sobald die Lampe ausgeht, sinkt die Luft- und Blatttemperatur im Zelt um 3–6 °C. Da kältere Luft deutlich weniger Wasserdampf aufnehmen kann, schießt die relative Luftfeuchte sprunghaft nach oben (**Nacht-rF-Spike** → Risiko für Kondensation an kühlen Blüten & *Botrytis*/Blütenfäule).
  - Durch kurzes Hochfahren der Abluft (auf mind. 70 %, sofern die Lung-Room-Luft trockener ist) **vor** dem Abschalten senkt KrautControl die absolute Feuchte im Zelt rechtzeitig ab, sodass der Nacht-Spike abgeflacht wird.
- **Warum es im Glossar „nicht gefunden“ wurde (Bug!):**
  - Der Begriff **ist** im Glossar (`locale/field_guide/de.json`), dort aber geschrieben als **`Pre-Dark Purge`** (mit Leerzeichen), während die Beleuchtungs-Card (`locale/de.json` Z. 261) **`Pre-Dark-Purge`** (mit Bindestrich) anzeigt! Die einfache `.includes(q)`-Suche findet deshalb 0 Treffer!
- **Lösung:**
  1. **Schreibweise vereinheitlichen** (`Pre-Dark Purge` überall) + **Glossar-Suche normalisieren** (Bindestriche/Leerzeichen/Umlaute tolerant matchen).
  2. **Systemweites leichtgewichtiges Tooltip-Konzept** (Hover/Focus auf Desktop + Tap/Info-Icon `?` mit `Escape`-/Outside-Tap-Schließen auf Touch-Geräten, barrierefrei via Shadow-DOM-lokalem `aria-describedby`) für Fachbegriffe in allen Custom Cards: `Pre-Dark Purge`, `P0`–`P4`, `Blatt-VPD`, `DLI`, `Haltezeit`, `Nachtruhe`, `Ist → Soll`, `T0`–`T4`, `Stabilitätswert`.
  3. **Glossar deutlich ausbauen** (von 54 auf ~75–85 Einträge, **strukturell 1:1 synchron in `locale/field_guide/{de,en}.json`** und strikt unter Wahrung der *„Kraut“*-Terminologie nach `AGENTS.md`-Invariante #6): fehlende KrautControl- & Grow-Begriffe ergänzen (z. B. *Sonnenauf-/untergangs-Rampe*, *Manual Hold / Haltezeit*, *P0–P4 Prioritätsstufen*, *Enthalpiewärmetauscher / ERV*, *WRG*, *Runoff EC/pH*, *VWC / Dryback*, *Case Hardening*, *Burpen*, *Autopilot / Advisor / Standby*, *Lichtstress / Foxtailing*, *Hysterese*, *PI-Regler*).
- **Aufwand:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` (Tooltips + Schreibweise) & `P7` (Glossar-Ausbau) · **Umgesetzt:** Nein

#### W-08 — Stellt der Balken die Übergangsphase (Sonnenauf-/untergang) als Farbverlauf dar?

- **Befund (Code-Prüfung):** **Ja, das ist bereits vollständig implementiert!**
  - In `frontend/src/cards/light-cycle-card.ts` (Z. 124–131 & 581–620) werden `lc-sunrise-grad` und `lc-sunset-grad` als sanfte Farbverläufe über die Balken-Enden gerendert — **aber nur, wenn `is_dimmable === true`** und `sunrise_ramp_minutes` / `sunset_ramp_minutes > 0`.
  - In deinem Live-Setup ist `light.andi_growbox_growlight` eine **Schaltsteckdose** (`is_dimmable: false` im Live-WS-Payload!), daher liefert das Backend `sunrise_ramp_minutes: 0` und `sunset_ramp_minutes: 0`, weshalb der Verlauf bei dir korrekt ausgeblendet ist.
- **UX-Verbesserung:**
  - Bei 20 Min. Rampe auf einer 24h-Skala (1440 Min.) ist das Segment nur `~1,4 %` der Balkenbreite (~8 px breit!) — optisch kaum erkennbar. Vorschlag: Eine visuelle Mindestbreite (z. B. 14–16 px im SVG) plus klarerer Orange-Violett-Verlauf und ein Tooltip mit exakter Rampen-Zeit (`06:00–06:20`, `17:40–18:00`) machen die Rampe sofort sichtbar.
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P2` · **Umgesetzt:** Teilweise (Basis vorhanden, Sichtbarkeit verbessern)

#### W-09 — Fonts in der Beleuchtungs-Card generell zu klein

- **Befund (Root Cause im Code & Screenshot):**
  - `light-cycle-card.ts` definiert `<svg viewBox="0 0 600 72">` mit `.lc-axis-lbl { font-size: 10.5px; }` und `.lc-now-lbl { font-size: 10.5px; }`.
  - In einer Standard-3-Spalten-Dashboard-Sektion ist die Card nur ca. **340–380 px** breit! Das SVG skaliert proportional um Faktor `0.6`, sodass `10.5px` effektiv zu **`~6,3 px`** schrumpfen — praktisch unlesbar!
  - Auch `.lc-chip` (`0.72rem` ≈ 11,5 px) und `.lc-countdown` (`0.82rem`) sind zu fein.
- **Lösung:**
  - `viewBox` auf `0 0 400 78` umstellen (oder SVG-Text auf `14–15px` im `600`-Koordinatensystem anheben → effektiv mind. `11–12px` auf schmalen Cards, besser noch HTML-Achsenlabels unter dem Balken, die exakt die System-Fontgröße `0.8rem` / `13px` nutzen und **nie** mit dem SVG mitschrumpen!).
  - Statuszeile auf `0.95rem`, Countdown auf `0.88rem`, Chips auf `0.82rem` mit ausreichendem Padding anheben.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` · **Umgesetzt:** Nein

---

### 2.5 Geregelte Geräte

#### W-10 — Karte aktualisiert sich nicht automatisch (v. a. Wattzahl), nur nach F5

- **Befund (Root Cause 100 % bestätigt!):**
  - In `frontend/src/cards/actuators-card.ts` (Z. 484–516) entscheidet `_computeWatchKey()`, ob ein neuer WebSocket-Fetch (`kraut_control/actuator_overview`) ausgelöst wird.
  - `_computeWatchKey()` prüft **nur** `status`, `lung_room_status` und `dev.actuator_id` (`state` + `percentage`/`brightness`).
  - **Was komplett fehlt:**
    1. Die verknüpften **Power-Sensoren** (`power_sensor_entity_id`)! Ändert sich die Wattzahl an einer Steckdose (z. B. `sensor.andi_growbox_plug_growlight_power`), bleibt `_computeWatchKey()` identisch → die Wattzahl friert bis zum nächsten F5 ein!
    2. Änderungen an **Sollwerten/Gründen/Prioritäten** bei unverändertem Top-Level-Status (z. B. Abluft-Ziel springt von `25%` auf `50%`, während Status weiter `cooling_passive` bleibt).
- **Lösung:**
  1. Backend `widgets.py` liefert pro Gerät optional `power_sensor_entity_id` sowie einen kompakten `tick_signature`-Wert (bzw. `last_updated` des Status-Sensors / `canopy_temperature`) mit.
  2. `_computeWatchKey()` beobachtet zusätzlich alle `power_sensor_entity_id`-States (gerundet auf 0,5 W oder mit leichtem Debounce von ~2–3 s, damit kein WS-Spam entsteht) **und** die `last_updated`-Timestamp des Status-Sensors (oder einen 30s-Refresh im bestehenden Timer), sodass Live-Wattzahlen, Ist/Soll und Gründe jederzeit ohne F5 aktuell bleiben!
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P1a` · **Umgesetzt:** Nein

#### W-11 — Pause-Button ohne Text (nur Pause-Icon)

- **Bewertung:** Sehr gute UX-Entscheidung. In einer kompakten Liste/Tabelle nimmt `⏸ Pausieren` pro Zeile fast 95 px weg und wiederholt sich 7× untereinander. Ein sauberer Icon-Button (`<ha-icon icon="mdi:pause">` bzw. `mdi:play` bei aktivem Pause/Hold) mit `title`-Tooltip, `aria-label` und `36×36 px` Touch-Target spart enorm Platz und wirkt wesentlich moderner.
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-12 — Geräte mit gleicher Funktion optisch gruppieren (z. B. beide Umluftventilatoren)

- **Bewertung:** Sehr sinnvoll — gerade wenn beide Umluftventilatoren exakt dasselbe Ziel & denselben Grund haben (`Blätterdach-Grundumluft`), wiederholen sich Icon, Rolle, Bereich, Priorität und Grund 1:1.
- **Lösung:** Zwei saubere Ansätze (Kombination empfohlen):
  1. **Bereichs-Gruppierung** (falls `scope: all`): Klare Zwischenüberschriften `Growbox` · `Bewässerung` · `Lung Room` (entfällt sauber, wenn Lung-Room-Geräte in den Lung-Room-Tab wandern!).
  2. **Rollen-Gruppierung bei ≥ 2 Geräten derselben Rolle** (z. B. `Umluft (2)`): Gemeinsamer Gruppenkopf mit gemeinsamem Grund/Priorität und kompakten Unterzeilen pro Lüfter (Name, Status-Dot, Ist/Soll, Watt, Einzel-Pause-Icon). Das spart ~35–40 % vertikale Höhe, ohne die Einzelkontrolle zu verlieren.
- **Aufwand:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-13 — An/Aus-Status über Icon-Farbe + farbigen/animierten Dot darstellen

- **Bewertung:** Top-Idee! Aktuell braucht das Gerät eine eigene `An · `-Textangabe in einer Monospace-Pill, während das Geräte-Icon links immer einheitlich blau ist — egal ob das Gerät läuft oder aus ist!
- **Lösung:**
  - **Aktiv (An):** Icon in Rollen-/Aktivfarbe (z. B. Amber für Lampe, Cyan für Lüfter, Blau für Befeuchter, Orange für Heizung) + dezenter grüner/aktiver Status-Dot (optional mit sanftem CSS-Pulse bei aktiv regelnden Geräten, `prefers-reduced-motion` respektieren!).
  - **Inaktiv (Aus):** Gedämpftes Icon (`--disabled-text-color`) + grauer Dot.
  - **Pausiert / Hold:** Amber-Icon + Amber-Badge mit Restzeit.
  - **Störung / Nicht verfügbar:** Rotes Icon + roter Dot.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-14 — Was bedeuten die zwei Werte (`100% → 30%`)? (+ Smart-Plug-Bug!)

- **Befund (Live-Analyse):**
  - Die zwei Werte bedeuten **`Ist → Soll`** (aktuell gemessener Hardware-Zustand → vom Controller berechneter Zielwert). Das Label `Ist` / `Soll` existiert zwar in `locale/de.json`, wird aber im Frontend **nirgends angezeigt**!
  - **Schlimmer noch (Live-Bug auf deinen Screenshots!):** Bei deinen binären Schaltsteckdosen (`fan.andi_growbox_upper_fan`, `fan.andi_growbox_lower_fan`, `fan.andi_room_plug_humidifier`) fehlt `FanEntityFeature.SET_SPEED`. Trotzdem liefert `_format_actual_state` **`An · 100%`** und `_format_target_state` **`30%`** (bzw. **`57%`** Ziel-rF beim Luftbefeuchter!). Das sieht aus, als ob die Steckdose auf 30 % dimmen sollte und bei 100 % festhängt!
- **Lösung:**
  1. **Ehrliche Anzeige nach Geräte-Fähigkeit:**
     - **Binäre Geräte (Schaltsteckdose / Fan ohne `SET_SPEED` / nicht-dimmbare Lampe):** Nur `An` / `Aus` (und bei Abweichung `Aus → An` bzw. bei Befeuchter-Steckdose `An (Ziel 57 % rF)`), **keine Fake-Prozentwerte `100% → 30%`**!
     - **Stufige/Variable Geräte:** Klar formatiert mit Spaltenkopf oder Tooltip (`Ist → Soll`). Wenn `Ist == Soll` (konvergiert), reicht ein einziger sauberer Wert (z. B. `20 %` oder `Stufe 2`) statt redundantem `20% → 20%`! Nur bei echter Abweichung (`Ist ≠ Soll`) wird der Pfeil `Stufe 2 (20 %) → 50 %` hervorgehoben — sofort auf einen Blick erkennbar, wo gerade nachgeregelt wird (oder wie bei deiner Abluft ein Dispatch-Problem hängt!).
  2. **Tabellen-Header / Tooltip:** Spaltenüberschrift `Ist / Soll` (im Tabellen-Layout) + Tooltip `Aktueller Zustand → Sollwert des Autopiloten`.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-15 — Breiteres Tabellen-/Grid-Layout statt extrem in die Höhe gezogener Kartenliste

- **Befund:** In einer schmalen 1-Spalten-Sektion (1/3 Desktop-Breite) wächst `Geregelte Geräte` mit 7 Geräten auf über 750 px Höhe.
- **Lösung:**
  - Im neuen Subview **„Geräte & Regelung“** bekommt die Card `column_span: 2` (volle Breite).
  - **Responsive Container-Query (`@container`):**
    - **Desktop (`≥ 680 px`):** Kompakte, ruhige **Tabellen-Ansicht** mit 6 klaren Spalten:
      `Gerät & Rolle` | `Status` (Dot + Ist/Soll) | `Leistung` (W) | `Regelgrund` | `Prio` (P0–P4) | `Aktion` (Pause/Resume/Verlängern)
      → 7 Geräte passen auf **~320 px Höhe** statt ~780 px!
    - **Mobile (`< 680 px`):** Schlanke, 2-zeilige Listenansicht mit Trennstrichen (keine verschachtelten Karten).
- **Aufwand:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-16 — Button „Alle Pausen aufheben“ neben „X pausiert“

- **Bewertung:** Sehr sinnvoll! Wenn mehrere Geräte manuell pausiert oder gehalten sind, muss man sonst jedes einzeln anklicken.
- **Lösung:** Sobald `excluded_count + manual_hold_count > 0`, erscheint direkt neben dem Summary-Badge ein kompakter Button **`Alle fortsetzen`**. **Wichtig (Scope-Isolation):** Er ruft **nicht** `button.press` auf `resume_autopilot` auf (da `async_resume_autopilot()` auch Zelt-Wartungspausen, Pflege-Dimmlicht und Lung-Room-Pausen über Geschwister-Zelte hinweg löscht!), sondern gibt gezielt per `kraut_control.set_actuator_exclusion(excluded=False)` ausschließlich die pausierten/gehaltenen `actuator_id`s des aktuellen Card-Scopes (`tent` vs. `lung_room`) frei (`clear_exclusion` + `clear_hold` greifen dabei sowohl im Zelt als auch im Lung Room sauber).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-17 — Brauchen wir einen „Alles pausieren“-Button?

- **UX- & Grow-Experten-Antwort:** **Nein, bewusst weglassen!**
  - Für Pflegearbeiten am Zelt existiert bereits prominent im Cockpit **„Pause (30m)“** (Wartungspause). Diese ist fachlich deutlich besser als ein blindes „Alles pausieren“, weil sie aktive Klimatechnik pausiert, aber **sanfte Grundabluft (Geruchsschutz/AKF)** und die **Licht-Photoperiode** schützt.
  - Ein „Alle Geräte pausieren“-Button würde zudem die Gefahr erhöhen, versehentlich Abluft + Lampe + Lung-Room-Schimmelwächter dauerhaft einzufrieren.
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Niedrig` · **Paket:** `—` · **Umgesetzt:** Entschieden (bewusst nicht einbauen)

#### W-18 — Warum sehe ich vom Meltem-Gerät nur die Zuluft, nicht die Abluft?

- **Befund (Code- und Live-Verifizierung):**
  - In `lung_room.py` (Z. 261–273) bündelt `RoomVentilationAdapter` sowohl `primary_entity_id` (`fan.andi_room_ventilation_supply`, „Lüftung Zuluft“) als auch `extract_fan_entity_id` (`fan.andi_room_ventilation_extract`, „Lüftung Abluft“) in **einem einzigen Adapter** mit `actuator_id = primary_entity_id`.
  - `widgets.py` (Z. 450–451) zeigt deshalb nur eine Zeile mit dem Namen der ersten Entity („Lüftung Zuluft“). Das erweckt den falschen Eindruck, die Abluft werde nicht geregelt — tatsächlich steuert `RoomVentilationAdapter` beide synchron!
- **Entschiedene Lösung:**
  - In `widgets.py` & `actuators-card.ts` wird `RoomVentilationAdapter` mit gesetztem `extract_entity_id` als **1 kompakte Verbund-Zeile** dargestellt: z. B. `Raumlüftung (Zu-/Abluft)` mit beiden Werten **`Zu 20 % · Ab 20 %`** (bzw. bei aktivem Geruchsschutz-Unterdruck aus `P8` **`Zu 20 % · Ab 30 %`**) und einem gemeinsamen Pause-Icon für das Gesamtgerät. Das WS-Payload-Schema in `widgets.py` liefert bereits in `P4` getrennte Felder (`supply_level_pct` / `extract_level_pct` sowie `target_supply_pct` / `target_extract_pct`), sodass `P8` ohne erneuten Frontend-Umbau andockt.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P4` · **Umgesetzt:** Nein

#### W-19 — Trennstriche statt Box-in-Box-Cards (auch im Tagebuch/Timeline etc.)

- **UX-Bewertung:** **Absoluter Volltreffer!** Box-in-Box (`.ha-card` → `.ac-row` mit Rahmen + Hintergrund → `.ac-state-pill` mit Rahmen + Hintergrund) erzeugt im Dark- wie Light-Mode extrem viel visuelles Rauschen („Border Soup“).
- **Lösung (Design-System-Regel für alle KrautControl-Cards):**
  - Innerhalb einer `ha-card` werden Listen-Items (`Geregelte Geräte`, `Grow-Tagebuch-Timeline`, `Kapitelübersicht`, `Glossar`, `Setup-Empfehlungen`) durch **feine `1px solid var(--divider-color)` Trennstriche** getrennt, statt jedes Element in eine eigene umrahmte Box zu packen.
  - Subtile Hintergrund-Einfärbung nur für **Ausnahmezustände** (Hover, Pausiert/Amber, Fehler/Rot, aktive Phase).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` / `P4` · **Umgesetzt:** Nein

#### W-20 — Möglichkeit, die Haltezeit / Pause zu verlängern

- **Bewertung:** Sehr praktisch im Alltag (z. B. man hat 30 Min. pausiert, das Training dauert aber doch länger — oder ein automatischer Manual Hold läuft in 4 Min. ab).
- **Lösung:**
  - Bei jedem Gerät im Zustand `excluded` oder `manual_hold` neben dem `▶`-Fortsetzen-Button ein kompaktes `+`-Icon (`Verlängern`) anbieten, das dieselben Zeit-Chips (`+30 Min.`, `+2 h`, `+24 h`, `Bis auf Widerruf`) öffnet.
  - Backend: `set_actuator_exclusion` unterstützt optional `extend: true` (addiert `duration_minutes` auf die aktuelle Restzeit statt ab `now` neu zu starten) — oder überschreibt sauber ab `now + duration` (noch intuitiver: `+30 Min.` rechnet ab `max(now, existing_until) + 30 min`).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P4` · **Umgesetzt:** Nein

---

### 2.6 Grow-Tagebuch & Timeline

#### W-21 — Breiteres 2–3-Spalten-Layout für Grow-Tagebuch & Timeline

- **Bewertung:** Im aktuellen 3-Spalten-Haupttab quetscht sich das Tagebuch in eine ~350 px schmale Spalte: Kategorie-Pills brechen auf 3 Zeilen um, Fotostreifen zeigt kaum 2,5 Bilder, Text-Notizen wirken gedrängt.
- **Lösung:** Im neuen Subview **„Tagebuch & Verlauf“** (siehe W-51) bekommt die Journal-Card **`column_span: 2`** (Desktop ~800–1100 px Breite!). Dadurch können wir ein sauberes 2-Spalten-Innenlayout (oder breiten Fotostreifen + Timeline + aufklappbaren Composer) nutzen.
- **Aufwand:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P3` / `P6b` · **Umgesetzt:** Nein

#### W-22 — Grow-Notizen erstellen, bearbeiten, löschen & rückwirkend für vergangene Tage anlegen

- **Befund:** Aktuell gibt es nur `kraut_control.add_journal_entry` (append-only, immer mit `now_utc`). Es gibt kein Bearbeiten, kein Löschen und keinen wählbaren Zeitstempel.
- **Lösung:**
  1. **Backend-Services & Store (`P6a`):**
     - `add_journal_entry` um optionales `timestamp` und optionales `run_id` (auch nachträglich in archivierten Runs!) erweitern:
       - **Zeitstempel-Validierung:** Beim aktiven Run gegen `[run_started_at, now_utc]`, bei archivierten Runs gegen `[run.started_at, run.drying_finished_at or run.finished_at]`, inkl. automatischer Berechnung von `run_day` und `phase` aus `phase_history`.
       - **Klimakontext-Backfill aus HA-Recorder:** Über `recorder.get_instance(hass).async_add_executor_job(...)` abfragen; da HA Roh-States standardmäßig nach 10 Tagen (`purge_keep_days`) löscht, für ältere Rückdatierungen automatisch auf die unbegrenzt gespeicherte Langzeitstatistik (`statistics_during_period`) zurückfallen (und bei deaktiviertem `recorder` sauber `None` liefern).
     - Neue Services `update_journal_entry` (`entry_id`, `text`, `category`, `timestamp`, `snapshot_path`, optional `run_id`) und `delete_journal_entry` (`entry_id`, optional `run_id`).
     - Einträge chronologisch sortiert halten; bei Mutationen des jüngsten archivierten Runs **zwingend `run_history[i]` und `last_run_summary` synchron via `dataclasses.replace(...)` aktualisieren**!
  2. **Frontend (`journal-card.ts`, `P6b`):**
     - **Eingeklappter Composer (`+ Neuer Eintrag`)** — spart im Normalzustand ~260 px Höhe!
     - Im Composer optionales Feld **Datum/Uhrzeit** (Default: „Jetzt“, per Klick änderbar für Rückdatierung).
     - An jeder Notiz dezente Icon-Aktionen `✎` (Inline-Edit) und `🗑` (mit Bestätigung).
- **Aufwand:** `M` · **Risiko:** `Mittel` (Store-Mutationen + Recorder-Fallback für > 10 Tage) · **Nutzen:** `Hoch` · **Paket:** `P6a` / `P6b` · **Umgesetzt:** Nein

#### W-23 — Direkter Button „Snapshot jetzt“

- **Befund:** Der Service `kraut_control.capture_snapshot` existiert im Backend längst! Im UI musste man bisher aber eine Notiz schreiben und „Live-Foto anhängen“ anhaken, um manuell ein Foto auszulösen.
- **Lösung:** Ein direkter Button **`📷 Snapshot jetzt`** in der Foto-Timeline-Kopfzeile (nur sichtbar wenn `has_camera`, deaktiviert mit erklärendem Tooltip bei Dunkelphasen-Schutz → Invariant #4 bleibt 100 % gewahrt!). Nach Auslösen lädt die Galerie sofort neu und zeigt eine kurze Snackbar-Bestätigung.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P6b` · **Umgesetzt:** Nein

#### W-24 — Fotos / Snapshots wieder löschen können

- **Befund:** Aktuell gibt es keine Löschfunktion für Snapshots (weder im UI noch als Service). Verwackelte oder versehentliche Fotos bleiben dauerhaft im Run und im Timelapse-GIF.
- **Lösung:**
  1. Neuer Service `kraut_control.delete_snapshot` (`file_path`, optional `run_id`, in `P6a`):
     - Entfernt den Eintrag aus `current_run_snapshots` bzw. aus `run_history` **und synchron aus `last_run_summary`** (damit `collect_entry_allowed_snapshot_paths()` in `snapshots_view.py` gelöschte Archiv-Fotos sofort aus der HTTP-Whitelist entfernt!),
     - löst ggf. Referenzen `snapshot_path` in `RunJournalEntry` sauber auf `None` auf,
     - löscht die zugehörige JPEG-Datei sicher (Path-Traversal-geschützt innerhalb `kraut_control_exports/snapshots/`),
     - markiert/regeneriert bei Bedarf das `timelapse.gif` (falls noch `≥ 2` Fotos übrig sind, sonst löscht es das veraltete GIF).
  2. Im UI (`P6b`): Lösch-Icon (`🗑`) in der Lightbox und an Snapshot-Timeline-Einträgen mit Bestätigungsdialog.
- **Aufwand:** `M` · **Risiko:** `Mittel` (Dateisystem-Löschung + Store-Sync → strikte Pfad-Validierung wie in `snapshots_view.py`) · **Nutzen:** `Hoch` · **Paket:** `P6a` / `P6b` · **Umgesetzt:** Nein

#### W-25 — Download als ZIP inkl. Bildern & Timelapse-GIF

- **Befund:** Bisherige Browser-Downloads laufen als Text über WebSocket (`export_run_data` → MD/JSON/CSV), was für Binärdaten (JPEGs + GIFs, leicht 10–100 MB) ungeeignet ist.
- **Lösung (sauber, streaming-/speicherschonend, zero-dependency):**
  - Neuer authentifizierter HTTP-Endpoint `/api/kraut_control/export_zip/{entry_id}/{run_selection}` (analog `KrautControlSnapshotView`, `requires_auth = True`, strikte Pfad-Prüfung über `collect_entry_allowed_snapshot_paths()`, in `P6a`).
  - Schreibt das Archiv im Executor mit Python-Stdlib `zipfile.ZipFile` in eine **temporäre Datei auf Disk** (kein voller RAM-Buffer bei ~110-MB-Runs!) und liefert es per File-Streaming aus (JPEGs/GIF mit `ZIP_STORED`, Textdateien mit `ZIP_DEFLATED`):
    - `report.md` (human-readable Bericht inkl. relativer Bild-Links `photos/day006_….jpg`!)
    - `report.json` (machine-readable Komplettdaten)
    - `photos/*.jpg` (alle Snapshots des Durchgangs)
    - `timelapse.gif` (falls bereits auf Disk vorhanden — kein ungedrosseltes On-the-fly-PIL-Rendering über 400 Frames während des HTTP-Requests, um CPU-/RAM-Spikes auf Raspberry-Pi-Systemen zu vermeiden!)
  - Download im Frontend (`P6b`) über `hass.fetchWithAuth(...)` → `Blob` → Browser-Download (kein `authSig`-Problem!).
- **Aufwand:** `M` · **Risiko:** `Mittel` (Temp-Datei + Streaming statt RAM-Buffer bei großen Runs) · **Nutzen:** `Hoch` · **Paket:** `P6a` / `P6b` · **Umgesetzt:** Nein

#### W-26 — Bug: 2 Bilder/Tag eingestellt, aber um 0:00 (15.12.) kam ein 3. Bild

- **Befund (100 % in Code & Live-Daten nachgewiesen!):**
  - **Nein, das ist definitiv NICHT beabsichtigt — das ist ein klarer Mitternachts-Bug bei Nacht-Lichtplänen!**
  - Dein Lichtplan läuft **`10:00–04:00` (18/6)** und überquert damit Mitternacht.
  - In `snapshots.py` (Z. 72–79) wird der Slot-Key mit dem **aktuellen Kalenderdatum (`local_date`)** gebildet:
    - 14.12. 13:37 CET → `2026-12-14:morning` (OK)
    - 14.12. 22:57 CET → `2026-12-14:afternoon` (OK)
    - **15.12. 00:00:14 CET** → Licht läuft noch im **selben** Lichtzyklus (`elapsed_m = 840 min ≥ 777 min`), aber `local_date` ist auf `2026-12-15` gesprungen! Da `2026-12-15:afternoon` noch nicht existiert, löst er **sofort um 00:00 Uhr** ein 3. Foto aus!
    - Seitdem verschieben sich im Live-Log **jeden Abend** alle Nachmittags-Shots auf exakt `00:00 CET` (`2026-12-15:afternoon`, `2026-12-16:afternoon`, `2026-12-17:afternoon`)!
- **Lösung (DST- & `24/0`-sicher!):**
  - In `evaluate_photoperiod_window()` (`engine/photoperiod.py` Z. 106–120) wird `anchor_utc` des laufenden Lichttags bereits DST-exakt berechnet. Wir beziehen den Slot-Key in `select_due_snapshot_slot()` bei `hours_on < 24.0` auf dieses **DST-exakte Startdatum des laufenden Lichttags** (`cycle_date = anchor_utc.astimezone(local_dt.tzinfo).date().isoformat()`, bzw. `(now_utc - timedelta(minutes=photoperiod.minutes_into_period)).astimezone(local_dt.tzinfo).date().isoformat()` — **niemals** Wall-Clock-Subtraktion `local_dt - timedelta(...)` auf `ZoneInfo`-Objekten, und bei `hours_on >= 24.0` bleibt `local_date` erhalten, da `minutes_into_period` dort `1440.0` beträgt!).
  - Dadurch gehören `10:00–04:00` eindeutig zu **einem** Lichtzyklus-Tag (`2026-12-14:morning` um ~12:42, `2026-12-14:afternoon` um ~22:57, und um `00:00` bleibt `cycle_date` noch `2026-12-14` → kein doppelter Shot!).
  - Plus gezielte Unit-Tests in `test_snapshots.py` für Overnight-Lichtpläne (`10:00–04:00`, `20:00–14:00`, `18:00–06:00`), `24/0`-Dauerlicht und Sommer-/Winterzeit-Umstellungsnächte.
- **Aufwand:** `S` · **Risiko:** `Mittel` (Regressionstests für Tag-, Nacht-, `24/0`- und DST-Lichtpläne) · **Nutzen:** `Hoch` · **Paket:** `P1a` · **Umgesetzt:** Nein

#### W-27 & W-30 — Echte grafische Grow-Timeline & interaktive Datums-/Kalender-Timeline

- **UX-Konzept (W-27 und W-30 elegant vereint statt zwei konkurrierender Widgets):**
  - Eine **zweistufige interaktive Grow-Timeline** direkt oben im Tagebuch (volle Subview-Breite):
    1. **Makro-Balken (Gesamt-Durchgang, analog Beleuchtungs-Card):** Horizontaler Balken von Tag 1 bis Heute (bzw. Ernte), farbig segmentiert nach **Wachstumsphasen** (`Sämling`, `Frühe Vegi`, `Späte Vegi`, `Stretch`, `Blüte`, `Trocknung`). Darauf kleine Marker-Punkte/Icons für Tage mit Fotos (`📷`), Notizen (`📝`) oder Meilensteinen (`★`).
    2. **Mikro-Ansicht / Tag-Leiste (oder aufklappbarer Monatskalender):** Klick auf einen Tag (oder Phasen-Segment) filtert die Timeline darunter auf genau diesen Tag (mit aktivem Chip `Tag 7 · 15.12. ✕` zum Zurücksetzen auf „Alle Tage“) und zeigt eine kompakte **Tages-Karte**: Fotos dieses Tages, Notizen dieses Tages und (sofern verfügbar) Tages-Klima-Kontext (Min/Ø/Max Temp, rF, VPD).
  - **Vorteil:** Fühlt sich wie eine native App an, bleibt ohne Overload (Kalender-Grid optional per Toggle `📅 Kalender` einblendbar, Makro-Timeline immer kompakt sichtbar) und löst beide Wünsche aus einem Guss!
- **Aufwand:** `M` (Makro-Timeline) + `M` (Tages-/Kalender-Filter) · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P6b` · **Umgesetzt:** Nein

#### W-28 — CSV-Export entfernen (MD + JSON reichen)

- **Bewertung:** Vollkommen richtig! CSV verliert die hierarchische Struktur (Phasen, Journal-Notizen, Snapshots, Setup-Advisor) und bläht die UI mit einem 3. Download-Button auf.
  - **Markdown (`.md`)** deckt *human-readable* perfekt ab.
  - **JSON (`.json`)** deckt *machine-readable* / Weiterverarbeitung / KI-Analyse perfekt ab.
  - **ZIP (`.zip`, aus W-25)** deckt das Komplettpaket inkl. Fotos & Timelapse ab.
- **Entscheidung (Clean Code & saubere Options-Migration):** CSV wird **komplett entfernt** — aus allen UI-Buttons (`journal-card.ts`, `report_download.ts`), aus `export.py`, aus `EXPORT_FORMATS` (`const.py`), aus dem Service `kraut_control.export_run_data` (`services.yaml`, `services.py`), aus `strings.json` + `translations/{en,de}.json`, aus den Tests und aus den Docs.
  - **Wichtig für Bestandsinstallationen:** `CONFIG_ENTRY_MINOR_VERSION` bumpen und in `migration.py` gespeicherte Optionen `entry.options[CONF_AUTO_EXPORT_FORMAT] == "csv"` automatisch auf `"markdown"` migrieren (plus defensiver Fallback in `flow_helpers.py` / `run_lifecycle.py`), damit der OptionsFlow niemals an einem veralteten `"csv"`-Wert scheitert. Im `CHANGELOG.md` explizit unter `Removed` (Breaking Change für `export_run_data`) dokumentieren.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P6a` · **Umgesetzt:** Nein

#### W-29 — Grow-Metadaten angeben & bearbeiten (Name, Genetik, Sorte/Breeder, Substrat …)

- **Befund:** `StoredGrowboxState` hat bereits `current_run_name: str | None`, aber man konnte ihn bisher nur beim Start eines neuen Runs über OptionsFlow/Service setzen — **nicht** im laufenden Run und **nicht** direkt im Tagebuch! Weitere Metadaten (Sorte/Strain, Züchter/Breeder, Genetik pro Run, Pflanzenanzahl, Topfgröße/Substrat, Notiz) fehlen noch.
- **Lösung:**
  - `RunMetadata` (optionales Dataclass-Feld an `StoredGrowboxState` & `LastRunSummary`, `STORAGE_MINOR_VERSION` +1, in `P6a`):
    - `run_name` (z. B. `Winter-Run #1 — Northern Lights`)
    - `cultivar` / Sorte (z. B. `Northern Lights #5`)
    - `breeder` (optional)
    - `genetics_type` (`photoperiod` / `autoflower` — verknüpft direkt mit W-57!)
    - `plant_count` (optional)
    - `substrate_note` (z. B. `11 L Bio-Erde`, optional)
    - `dry_yield_grams` (`Trockenertrag (g)`, optional — beim Abschließen oder nachträglich im Archiv pflegbar → berechnet automatisch die Effizienz **`g/kWh`** im Archiv-Header sowie in MD/JSON-Exporten!)
  - Neuer Service `kraut_control.update_run_metadata` (`P6a`) + ein dezenter **„✎ Run bearbeiten“**-Dialog/Inline-Panel direkt neben dem Run-Dropdown im Tagebuch (`P6b`)!
  - Auch für **archivierte Runs** editierbar (wobei Änderungen am jüngsten Archiv-Run synchron `run_history` **und** `last_run_summary` aktualisieren und das Editieren eines archivierten `genetics_type` niemals `entry.data[CONF_GENETICS_TYPE]` des aktuell laufenden Runs überschreibt!).
- **Aufwand:** `M` · **Risiko:** `Mittel` (Store-Migration + Archiv-Sync + Export-Integration) · **Nutzen:** `Hoch` · **Paket:** `P6a` / `P6b` · **Umgesetzt:** Nein

#### W-31 — 4×/Tag oder stündliche Snapshots + echte Speicherberechnung

- **Live-Messung deiner aktuellen Kamerabilder (`camera.andis_growbox_growbox_cam`, JPEG Q=85):**
  - Gemessene Dateigrößen aus deiner Live-Instanz: `267,7 KB`, `264,4 KB`, `264,1 KB`, `267,2 KB`, `320,4 KB` → **Ø ~277 KB (~0,27 MB) pro Snapshot**.
- **Speicherbedarf pro Grow-Durchgang** (Annahme: 100 Tage Gesamtdauer = 35 Tage Vegi @ 18h Licht + 65 Tage Blüte @ 12h Licht → ca. 1.410 Lichtstunden):

| Einstellung | Bilder / Tag (Ø) | Bilder / 100-Tage-Run | Speicher / Run | Speicher / 5 Runs | Aktuelles Limit (`MAX_SNAPSHOTS_PER_RUN`) |
| --- | --- | --- | --- | --- | --- |
| `1× / Tag` | 1 | 100 | **~27 MB** | ~135 MB | 500 (reicht locker) |
| `2× / Tag` (aktuell) | 2 | 200 | **~55 MB** | ~275 MB | 500 (reicht locker) |
| `4× / Tag` | 4 | 400 | **~111 MB** | ~555 MB | 500 (reicht für 125 Tage) |
| `Stündlich` (nur Licht an) | ~14,1 | ~1.410 | **~390 MB** | ~1,95 GB | **500 → würde älteste 910 Fotos abschneiden!** |

- **Entscheidung:** `CAMERA_SNAPSHOTS_PER_DAY_OPTIONS` auf **`0`, `1`, `2`, `4`** erweitern (**kein** `Stündlich` — `4× / Tag` liefert bei ~111 MB/Run den optimalen Sweet Spot für Timelapse-Qualität & schlanke HA-Backups; `MAX_SNAPSHOTS_PER_RUN = 500` reicht damit für bis zu 125 Tage locker aus). In `snapshots.py` **beide** Zweige von `select_due_snapshot_slot()` (`hours_on < 24.0` photoperioden-relativ **und** `hours_on >= 24.0` Dauerlicht-Uhrzeiten) um die 4 Slots ergänzen.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P6a` · **Umgesetzt:** Nein

---

### 2.7 Durchgang & Energie

#### W-32 — Separate Kachel / Sektion für Energie?

- **Befund:** Aktuell mischt „Durchgang & Energie“ Laufzeit (`Phasentag`, `Grow-Tag`), Qualität (`Stabilität`), Energie (`Energie (Run)`, `Gesamtenergie`, `Stromkosten`), destruktive Lifecycle-Aktionen (`Grow abschließen`, `Neuen Durchgang starten`) UND den Report-Download in einer einzigen Sektion.
- **Lösung (im neuen Subview „Tagebuch & Verlauf“):**
  - Saubere Trennung in zwei thematische Sektionen:
    1. **Durchgang & Lebenszyklus:** `Phasentag` / `Grow-Tag`, `Stabilität`, `Grow abschließen`, `Neuen Durchgang starten`.
    2. **Energie & Kosten:** `Energie (Run)`, `Gesamtenergie`, `Stromkosten (bisher)` + neu **`Prognose Gesamtkosten`** (W-33) + optional Live-Gesamtleistung (`W`) als Heading-Badge!
  - Der **Report-Download** wandert (wie in W-49 gewünscht) komplett ins **Grow-Tagebuch**, nicht mehr hierher.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P3` · **Umgesetzt:** Nein

#### W-33 — Stromkosten-Hochrechnung („Wie teuer wird der Grow voraussichtlich?“)

- **Grow-Experten- & Rechenmodell:**
  - Eine rein lineare Hochrechnung (`bisherige Kosten / Tag × 100`) ist am Anfang (Sämling mit gedimmter oder kleiner Leistung, bei dir aktuell 36–75 W) oft zu niedrig, weil in der Blüte mehr Lichtleistung läuft, während bei `12/12` die Lichtstunden um 33 % sinken.
  - **Ehrliches, nachvollziehbares Modell (ohne Magie):**
    - Standard-Restdauer nach Genetik & aktueller Phase abschätzen (z. B. typische Richtwerte: Photoperiodisch ~105 Tage gesamt / Autoflower ~80 Tage gesamt — oder Resttage ab aktueller Phase, z. B. Sämling +95 d, Frühe Vegi +80 d, Späte Vegi +65 d, Stretch +55 d, Frühe Blüte +35 d, Späte Blüte +14 d, Trocknung +7 d, **Curing +0 d**).
    - Berechnung: `geschätzte Gesamtkosten = bisherige_kosten + (Ø_kWh_pro_Tag_der_letzten_Tage × erwartete_Resttage × Strompreis)`.
    - Optional erst ab `≥ 24 h` Laufzeit anzeigen (sonst `unknown` / „Sammelt Daten…“), und in den Sensor-Attributen transparent `avg_daily_kwh`, `avg_daily_cost`, `assumed_remaining_days` ausgeben (mit klarem Label „Prognose (Ø aktuell)“).
    - **HA-Entity-Guardrail (`AGENTS.md`-Invarianten #1 & #5):** Strikt über `_has_power_telemetry` capability-gaten und `device_class = SensorDeviceClass.MONETARY` zwingend mit **`state_class = None`** konfigurieren (da Home Assistant `MEASUREMENT` bei `MONETARY` verbietet und sinkende Prognosewerte auf `TOTAL` unzulässig sind).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P3` · **Umgesetzt:** Nein

---

### 2.8 Kraut-Guide

#### W-34 — Schriftgrößen im gesamten Kraut-Guide prüfen & anheben

- **Befund:** In `frontend/src/field_guide/styles.ts` liegen viele Texte bei `0.70rem–0.78rem` (11–12,5 px): `.eyebrow` (`0.74rem`), `.metric-label` (`0.74rem`), `.badge` (`0.76rem`), `.tier-legend` (`0.76rem`), `.hint` (`0.8rem`), `.chart-legend` (`0.74rem`), `.symptom-svg-caption` (`0.7rem`). Das strengt bei normaler Desktop-Auflösung unnötig an.
- **Lösung:** Einheitliche Typografie-Skala in `tokens.ts`, die sich direkt an den **HA-nativen Schriftgrößen & Design-Tokens** (`--ha-font-size-*`, `--ha-card-header-font-size`, `--ha-line-height-*`) orientiert — sodass Custom Cards nahtlos zu nativen HA-Tiles & Themes passen und Theme-Skalierungen automatisch übernehmen (mit lesbarer Untergrenze, nichts unter `12–13 px`):
  - `--kc-font-xs: var(--ha-font-size-s, 0.8125rem)` (Sekundärtexte, Badges, Legenden, Hints — angelehnt an HA-Tile-Secondary, nie kleiner!)
  - `--kc-font-sm: var(--ha-font-size-m, 0.875rem)` (`14 px` — Standard-HA-Body: Tabellen, Chips, Buttons, Labels, Tile-Primary)
  - `--kc-font-md: var(--ha-font-size-m, 0.875rem)` bis `0.9375rem` (Fließtext, Aufzählungen, KI-Antworten, Notizen)
  - `--kc-font-lg: var(--ha-font-size-l, 1rem)` (`16 px` — Panel-Titel, Sektions-Überschriften)
  - `--kc-font-xl: var(--ha-font-size-xl, var(--ha-card-header-font-size, 1.25rem))` (`20 px` — Card-Titel)
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` / `P7` · **Umgesetzt:** Nein

#### W-35 — Rechner nicht alle 4 gleichzeitig anzeigen, sondern umschaltbar

- **Befund:** Auf `field-guide-calculators-dark.png` sind alle 4 Rechner in einem 2×2-Grid gestapelt. Dadurch sind die Charts (insbesondere die VPD-Heatmap) schmal gequetscht und die Seite sehr lang.
- **Lösung:** Oben eine saubere **Sub-Navigation (4 Pills)**:
  `☀️ PPFD ↔ DLI` | `🌡️ Blatt-VPD & Taupunkt` | `🌙 Nacht-Spike & Zuluft` | `💧 EC / PPM & RO-Mix`
  - Nur der gewählte Rechner wird gerendert — auf Desktop im großzügigen **2-Spalten-Layout** (links Slider + KPIs, rechts großes, gestochen scharfes Chart!). Auswahl in `sessionStorage` merken.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-36 — AI Grow Check als eigener Tab / Pill

- **Befund:** Aktuell klebt der AI Grow Check ganz unten im Tab „Diagnose“ unterhalb der kompletten Blatt-Triage — viele Nutzer übersehen ihn oder müssen weit scrollen.
- **Lösung:** Eigener Top-Level-Tab im Kraut-Guide (nur sichtbar, wenn `ai_task_entity` konfiguriert ist — oder mit freundlichem Einrichtungs-Hinweis):
  `Diagnose` | `✨ KI-Check` | `Rechner` | `Zielwerte` | `Mein Setup` | `Handbuch`
  - Optional im Diagnose-Tab einen kleinen Link-Button „Mit KI-Check zu diesem Symptom weiterfragen →“, der direkt in den Tab `✨ KI-Check` springt und den Symptom-Prompt vorbefüllt! Das verbindet beide Tabs genial.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-37 — Box „Live in Growbox“ oben im Tab Zielwerte einsparen

- **Befund:** In `field-guide-targets-dark.png` nimmt die Box `⚡ Live in …` oben ~220 px ein, obwohl die aktuellen Werte direkt darunter als Live-Marker im Phasen-Chart sichtbar sind.
- **Lösung:**
  - Die große `live-box` oben im Tab `Zielwerte` **entfernen**!
  - Stattdessen in der **Phasen-Tabelle** bei der aktiven Zeile (`.row-active`) dezent den aktuellen Live-Wert in der jeweiligen Spalte anzeigen (z. B. `24–26 °C` + kleiner farbiger Chip `Ist: 25,4 °C`), oder als kompakte 1-Zeilen-Statusleiste nur für zusätzliche Werte, die nicht im Chart vorkommen (Taupunktabstand, pH/EC, Curing-Gläser).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-38 — Gehoverte Tabellenzeilen überall hervorheben

- **Lösung:** In `styles.ts` global für alle Tabellen im Field Guide (und im neuen Tabellen-Layout von `actuators-card.ts`):
  ```css
  tbody tr {
    transition: background-color 0.12s ease;
  }
  tbody tr:hover {
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  }
  tbody tr.row-active:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 15%, transparent);
  }
  ```
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-39 — Deutlich unterschiedlichere Farben bei „Mein Setup“

- **Befund:** In `setup.ts` Z. 38–43 mappen `T1 (passive)` auf `badge-accent` (Blau) und sowohl `T2 (on_off)` als auch `T3 (stepped)` auf `badge-info` (ebenfalls Blau!). Drei von fünf Stufen sehen fast identisch aus!
- **Lösung:** Klare, farbenblindfreundliche Progression über alle 5 Stufen:
  - `T0 · Nicht vorhanden` → **Neutral Grau** (`badge-soft`)
  - `T1 · Nur Messung` → **Violett / Indigo** (`#8b5cf6`)
  - `T2 · An / Aus` → **Amber / Gold** (`#f59e0b`)
  - `T3 · Mehrstufig` → **Sky / Blau** (`#0ea5e9`)
  - `T4 · Stufenlos / Regelkreis` → **Smaragd / Grün** (`#22c55e`)
  - Dasselbe auch für die Wichtigkeit (`Kern` = Blau, `Hoch` = Amber, `Bedarf` = Teal, `Komfort` = Neutral, `Nicht benötigt` = Gedimmt).
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-40 — Einheitliche SVG-Icons für Kern / Hoch / Bedarf / Komfort

- **Befund:** `locale/de.json` Z. 364–368 nutzt die Unicode-Zeichen `★`, `●`, `◐`, `○`, `—`, die in macOS/iOS/Windows-Schriftarten völlig unterschiedlich groß und vertikal versetzt gerendert werden (deutlich sichtbar in `field-guide-setup-dark.png`).
- **Lösung:** Die Präfix-Symbole aus den Locale-Strings trennen (nur saubere Wörter `Kern`, `Hoch`, `Bedarf`, `Komfort`, `Nicht benötigt`) und in `setup.ts` einheitliche **`14×14 px` Inline-SVGs** (`vertical-align: middle`, konsistente `stroke-width="1.8"`) pro Stufe rendern:
  - `core`: gefüllter Stern
  - `high`: gefüllter Kreis / Aufwärtspfeil
  - `situational`: halb gefüllter Kreis
  - `optional`: leerer Kreis
  - `not_needed`: feiner Bindestrich
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-41 — „Grow-Bericht herunterladen“ aus „Mein Setup“ entfernen

- **Befund:** Der Grow-Bericht-Download existiert aktuell an **3 verschiedenen Stellen** (Durchgang & Energie, Grow-Tagebuch, Mein Setup). Im Tab „Mein Setup“ (Hardware-Inventar & Kaufberatung) passt er thematisch am wenigsten.
- **Lösung:** Den `setup-download-bar`-Block aus `frontend/src/field_guide/tabs/setup.ts` (Z. 282–360) und die zugehörigen Hilfsfunktionen aus `field-guide-card.ts` entfernen. Downloads leben künftig an **einer einzigen klaren Stelle**: im **Grow-Tagebuch & Verlauf** (siehe W-49)!
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-42 — Kapitelübersicht im Handbuch einspaltig (1 breite Karte pro Zeile)

- **Befund:** `.chapter-grid` nutzt `grid-template-columns: repeat(auto-fit, minmax(260px, 1fr))` → auf Desktop 3 schmale Spalten, die jeden Bulletpoint auf 3–4 Zeilen zerreißen.
- **Lösung:** `.chapter-grid` auf einspaltige Liste (`display: flex; flex-direction: column; gap: 0` mit feinen Trennstrichen nach W-19 oder `gap: 10px` bei voller Breite) umstellen. Jedes Kapitel bekommt eine ruhige, schnell scanbare Zeile mit Kapitel-Nummer-Badge, Titel, kompakten Key-Takeaways und Rechts-Link `Kapitel öffnen ↗`.
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P7` · **Umgesetzt:** Nein

#### W-43 — Glossar einspaltig & alphabetisch sortiert

- **Befund:**
  1. Das Glossar nutzt ebenfalls das 3-Spalten-Grid (`.chapter-grid`).
  2. Die 54 Einträge in `locale/field_guide/de.json` sind **nicht alphabetisch sortiert**, sondern nach englischen Kategorien (`Absolute…`, `AKF`, `Taupunkt`, `DIF`, `KWL`, `Blatt-VPD`, `Lung Room` …) — auf Deutsch wirkt das komplett willkürlich!
- **Lösung:**
  1. Einspaltiges Listen-Layout mit Trennstrichen (ruhiger & schneller lesbar).
  2. In `chapters.ts` die Glossar-Einträge **automatisch per `localeCompare(b.term, loc.number_locale || "en", { sensitivity: "base" })`** sortieren (funktioniert dann automatisch für DE, EN und jede zukünftige Sprache!).
  3. Zusätzlich optionale **Kategorie-Filter-Pills** (`Alle`, `Klima & VPD`, `Licht`, `Substrat & Wasser`, `Regelung`, `Ernte`) + normalisierte Suche (`-` und Leerzeichen äquivalent behandeln, sodass `Pre-Dark-Purge` auch `Pre-Dark Purge` findet!).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P7` · **Umgesetzt:** Nein

---

### 2.9 AI Grow Check

#### W-44 — Fehler „AI grow check fehlgeschlagen: [object Object]“ *(in Wishlist als `[x]` markiert — hier vollständige Live-Aufklärung!)*

- **Zwei gekoppelte Ursachen (im Live-System-Log eindeutig nachgewiesen!):**
  1. **Frontend-Bug (in ALLEN 5 Custom Cards!):** Home Assistants `hass.callWS(...)` wirft bei Fehlern kein JS-`Error`-Objekt, sondern ein plain Object `{ code: "home_assistant_error", message: "..." }`. Die bestehende Zeile `err instanceof Error ? err.message : String(err)` (in `field-guide-card.ts` Z. 1089, `journal-card.ts` Z. 759/919/951, `actuators-card.ts` Z. 555/616, `light-cycle-card.ts` Z. 534, `report_download.ts` Z. 456) macht daraus **`"[object Object]"`**!
  2. **Echte Live-Ursache (aus HA-Log):**
     `Error during service call to kraut_control.analyze_growbox: OpenAI response incomplete: max output tokens reached`
     Der OpenAI-AI-Task (`ai_task.openai_ai_task`) hat das konfigurierte Ausgabe-Token-Limit erreicht (passiert sehr häufig bei Reasoning-Modellen wie `gpt-5` / `o3` / `o4-mini`, weil interne Reasoning-Tokens vom `max_tokens`-Budget abgehen, oder wenn in der OpenAI-Integration `max_tokens` z. B. auf 250–500 steht!).
- **Lösung:**
  1. Zentrale Utility `extractHaErrorMessage(err: unknown): string` in `frontend/src/errors.ts` erstellen (liest `err.message`, `err.error?.message`, `err.code`, Fallback `JSON.stringify`) und in **allen** Custom Cards einsetzen → nie wieder `[object Object]`!
  2. In `ai_advisor.py` die Prompt-Instruktion um eine klare Längen-Richtlinie ergänzen („Keep the response focused and concise (~250–450 words)“) und bei einem Fehler mit `max output tokens` eine hilfreiche, lokalisierte Erklärung einblenden („Das Ausgabe-Token-Limit deiner AI-Task-Integration wurde erreicht — erhöhe `Max tokens` in den Einstellungen der OpenAI-/AI-Integration oder wähle weniger Datenquellen.“).
  3. **Sofort-Tipp für deine Live-Instanz:** In Home Assistant unter *Einstellungen → Geräte & Dienste → OpenAI Conversation → OpenAI AI Task → Konfigurieren* das Feld **Maximale Anzahl von Tokens** erhöhen (z. B. auf `2000`–`4000`, besonders bei Reasoning-Modellen).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P1a` · **Umgesetzt:** Nein (Code-Fix ausstehend)

---

### 2.10 Übergreifende Dashboard- & UX-Punkte

#### W-46 — Textgrößen überall gegenprüfen

- **Befund:** In mehreren Custom Cards sind Sekundärtexte, Badges, SVG-Achsen und Metadaten zu klein (`0.68rem–0.75rem`, bzw. `~6,3 px` im skalierten Light-Cycle-SVG).
- **Lösung:** Ein gemeinsames CSS-Token-Modul `frontend/src/styles/tokens.ts` für alle Lit-Cards einführen, das sich konsequent an den **HA-nativen Schriftgrößen** (`--ha-font-size-s/m/l/xl`, `--ha-card-header-font-size`, `--ha-line-height-*`) orientiert (mit lesbarer Untergrenze sowie einheitlichen Radien, Spacing, Select-Styling, Hover-States und Focus-Rings). Verhindert visuelles Auseinanderdriften gegenüber nativen HA-Cards (DX + UX!).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` · **Umgesetzt:** Nein

#### W-47 — `<select>`-Boxen ordentlich stylen (zu wenig hoch)

- **Befund (in Screenshots #5 & #6 deutlich sichtbar):** Native `<select>`-Elemente auf macOS/Safari (`.jr-select`, `.dl-select`, `.tent-select`, `.setup-download-select`) ignorieren ohne `appearance: none` teilweise `min-height` und `padding`, sodass sie flach, gequetscht und mit systemeigenem Doppelpfeil aussehen.
- **Lösung:** Gemeinsames `.kc-select`-Styling über `tokens.ts`:
  - `appearance: none; -webkit-appearance: none;`
  - Feste, touch-freundliche Höhe `min-height: 40px; height: 40px; padding: 0 36px 0 12px; font-size: 0.9rem;`
  - Sauberer inline-SVG-Chevron rechts (theme-aware via `currentColor` oder Hintergrund-Maske)
  - Einheitlicher Rahmen, Radius (`10px`) und Hover-/Focus-Zustand in Dark & Light Mode.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P2` · **Umgesetzt:** Nein

#### W-48 — Doppelte Informationen systemweit eliminieren

- **Bestandsaufnahme aller aktuellen Duplikate (aus `dashboard.py` & Screenshots):**
  1. **Temp / rF / Leaf-VPD** stehen im Growbox-Tab gleichzeitig **2–3×** nebeneinander: (a) 3 Tiles im Cockpit, (b) Gauge + 3 Sensor-Karten direkt daneben in *Blätterdach & Blatt-VPD*, (c) nochmal Temp in der `Climate`-Tile darunter! → **Lösung:** Aus dem Cockpit entfernen (außer ggf. auf Mobile? Selbst dort kommt *Blätterdach* direkt danach — oder auf der Multi-Tent-Übersicht behalten, wo sie wirklich nötig sind!).
  2. **Grow-Bericht herunterladen** existiert **3×**: im Tagebuch, in *Durchgang & Energie* und in *Mein Setup*. → **Lösung:** Nur noch **1×** zentral im Grow-Tagebuch (W-49)!
  3. **Growbox-Name** steht im Tab-Header UND in `Growbox Andi · Cockpit` direkt darunter. → **Lösung:** Weg aus dem Cockpit-Heading (W-03).
  4. **Lung-Room-Geräte** stehen im Growbox-Tab in *Geregelte Geräte* UND als Hardware-Tiles im Lung-Room-Tab. → **Lösung:** Im Zelt-Subview *Geräte & Regelung* nur `scope: "tent"` zeigen; `scope: "lung_room"` wandert auf den Lung-Room-Tab!
  5. **Externe Hardware-Tiles** (`Steckdose Growlight`, `Abluft`, `Umluft`) erscheinen doppelt — einmal als HA-Tiles in *Beleuchtung* / *Luftstrom* UND direkt darunter nochmal in *Geregelte Geräte*! → **Lösung:** Siehe W-60 & W-51.
  6. **„Live in Growbox“-Box** im Kraut-Guide *Zielwerte* wiederholt die Live-Marker, die 2 cm tiefer im Chart stehen → **Lösung:** Entfernen (W-37).
- **Aufwand:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P3` · **Umgesetzt:** Nein

#### W-49 — „Grow-Bericht herunterladen“ zentral im Grow-Tagebuch & Timeline

- **Lösung:**
  - Die separate `custom:kraut-control-report-download-card` aus *Durchgang & Energie* und den Download-Block aus *Mein Setup* entfernen (die Standalone-Card bleibt für User mit eigenen Dashboards im Card-Picker erhalten!).
  - Im **Grow-Tagebuch** die Export-Leiste sauber bündeln: **`⬇ MD`** · **`⬇ JSON`** · **`⬇ ZIP (inkl. Fotos)`** — bezogen auf den im Dropdown gewählten Run (plus eine Option `Alle Durchgänge` im Export-Menü/Popover, falls man das Gesamtarchiv ziehen will).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P3` / `P6b` · **Umgesetzt:** Nein

#### W-50 — „Heruntergeladen“-Meldungen als Snackbar/Toast statt inline unten in der Card

- **Befund (Screenshot #6):** `Heruntergeladen: kraut-control-growbox-andi-all-2026-12-15.csv` klebt dauerhaft in grün unten in der Card und verschwindet nie wieder.
- **Lösung:**
  - **Primär (100 % HA-nativ!):** Home Assistant stellt das globale UI-Event **`hass-notification`** (`window.dispatchEvent(new CustomEvent("hass-notification", { bubbles: true, composed: true, detail: { message, duration: 4000 } }))`) bereit! Das zeigt exakt die originale Home-Assistant-Snackbar unten links — automatisch gestylt, barrierefrei, nicht-blockierend und verschwindet nach 4 Sekunden von selbst!
  - **Fallback** (für isolierte Tests / Umgebungen ohne HA-Shell): schwebender, automatisch nach 4 s ausblendender Toast-Banner (`position: fixed; bottom: 20px; left: 50%`) für Erfolg, und nur bei echten Fehlern eine schließbare Inline-Fehlermeldung (damit Fehlermeldungen in Ruhe gelesen werden können).
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P2` · **Umgesetzt:** Nein

#### W-51 — Overcrowded Dashboards lösen (Bewertung & Verfeinerung des Subview-Konzepts)

- **UX-Bewertung des bestehenden KI-Vorschlags (Subviews pro Zelt):**
  - **Das Konzept ist architektonisch und UX-seitig hervorragend!** Subviews pro Zelt (`subview: true` in Home Assistant `sections`-Views) sind exakt der moderne Home-Assistant-Standard:
    - Die Top-Tab-Leiste bleibt sauber bei `Growbox Andi | Andis Zimmer | Kraut-Guide` (bzw. bei ≥ 2 Zelten `Alle Growboxen | Zelt 1 | Zelt 2 | …`).
    - Home Assistant liefert automatisch den nativen `← Zurück`-Pfeil (Desktop & Mobil-App).
    - Jede Unterseite hat wieder volle 2–3 Spalten Platz für breite Komponenten (Tagebuch, Geräte-Tabelle, Charts).
    - Alle modularen `ll-strategy-section-kraut-control` Sections bleiben 100 % abwärtskompatibel!
- **Meine UX-Verfeinerungen zum Vorschlag (für das optimale Gesamtbild):**
  1. **Haupt-Tab `Growbox Andi` (passt auf 1 Desktop-Screen ohne Scroll-Wand!):**
     - **Spalte 1 — `Cockpit`:**
       - Alerts (nur bei Gefahr, sonst 0 px)
       - Verbesserter mehrzeiliger Regler-Status (W-01 + W-02)
       - Betriebsmodus (`Autopilot` / `Advisor` / `Standby`) + Wachstumsphase (`Sämling` …) — beide als volle Breite oder kompakte 6+6 ohne Abschneiden
       - Pflege-Aktionen (`Pause 30m` / `Inspektion 10m`, bei aktiver Pause ersetzt durch `Autopilot fortsetzen`)
       - Live-Kamera (`picture-entity`)
       - *(KEINE doppelten Temp/rF/VPD-Tiles mehr, da direkt daneben!)*
     - **Spalte 2 — `Blätterdach & Blatt-VPD`:**
       - Leaf-VPD-Gauge (mit Zielband)
       - Neue **Klima-Verlaufskarte mit Idealbereich** (W-06: VPD, Temp, rF umschaltbar oder gestapelt)
       - *(Kein verwirrendes `Klima`-Thermostat mehr hier — siehe W-60!)*
       - Heading-Badge: Taupunktabstand (statt rohem Taupunkt, W-05)
     - **Spalte 3 — `Beleuchtung` & `Luftstrom & Navigation`:**
       - 24h-Lichtzyklus-Card (mit lesbaren Fonts, W-09) + nur bei dimmbarem Licht `Lichtmodus` / `Max. Licht` *(kein blanker Steckdosen-Toggle im Autopilot, W-60!)*
       - `Luftstrom` kompakt: `Min. Abluft` / `Max. Abluft` + `Nachtruhe` (und ggf. `Min./Max. Umluft` bei stufenlosen Lüftern)
       - Falls konfiguriert: `Bewässerung` oder `Trocknung & Curing` (nur wenn aktiv!)
       - **2 kompakte Navigations-Kacheln (Sprungziele mit Live-Kurzinfo):**
         - `📔 Tagebuch & Verlauf` · `Tag 9 · 8 Fotos · 2 Notizen ›`
         - `⚙️ Geräte & Regelung` · `4 aktiv · 0 pausiert ›` *(zeigt bei Warnung/Pause sofort Amber-Badge!)*
         - *Technische Umsetzung ohne F5-Lag:* Als schlanke reaktive Lit-Komponente `custom:kraut-control-nav-card` (bzw. Modus der Status-Card aus `P2`), die die Live-Zähler und Pausen-/Warn-Badges direkt über `hass`/WS aktuell hält (da keine einzelne native HA-Entity diese kombinierten Live-Strings führt).
  2. **Subview 1 — `Tagebuch & Verlauf` (`path: <tent>-journal`, `subview: true`, `back_path: <tent>`, `max_columns: 3`):**
     - **Oben (Spalte 1–2, breit):** **Grow-Tagebuch & Foto-Timeline** (W-21..W-30) mit eingeklapptem `+ Neuer Eintrag`, grafischer Grow-Timeline, Fotostreifen + `Snapshot jetzt`, zentralem Download (`MD` / `JSON` / `ZIP`) und Timeline-Liste mit Trennstrichen.
     - **Rechts (Spalte 3):**
       - **Phasen-Tipp („Was jetzt wichtig ist“)** — lesen & direkt links notieren!
       - **Durchgang & Lebenszyklus** (`Phasentag`, `Grow-Tag`, `Stabilität`, `Abschließen`, `Neuer Durchgang`)
       - **Energie & Kosten** (separate Sektion, W-32 + Kosten-Prognose, W-33)
     - **Unten (oder Spalte 3):** **Aktivität (Logbook)** — kompakt 24h-Historie.
  3. **Subview 2 — `Geräte & Regelung` (`path: <tent>-devices`, `subview: true`, `back_path: <tent>`, `max_columns: 2`):**
     - **Volle Breite (`column_span: 2`):** **Geregelte Geräte (`scope: "tent"`)** im neuen Tabellen-Layout (W-11..W-20) — hier sind alle Zelt-Geräte mit Ist/Soll, Watt, Regelgrund, Prio und Pause/Verlängern auf einen Blick!
     - **Darunter (2 Spalten):** Fein-Offsets / Experten-Regler (falls man bewusst Offset-Tuning will: z. B. Tag-/Nacht-Temp-Offset bzw. `climate.growbox_climate` mit klarem Untertitel „Temporärer Phasen-Offset“, siehe W-60!).
  4. **Tab `Andis Zimmer` (Lung Room) — ebenfalls entrümpeln & vervollständigen:**
     - Heading ohne Doppelung des Tab-Namens.
     - `Geregelte Raum-Geräte` (`scope: "lung_room"`) hier integrieren (ersetzt die nackten externen Hardware-Tiles im Autopilot, zeigt Meltem Zu-/Abluft, Luftbefeuchter, Heizthermostat sauber mit Grund, Prio, Watt & Pause!).
     - `Aktivität` nicht mehr verloren in Zeile 2 links unter leerem Raum, sondern harmonisch in die 3 Spalten einpassen.
  5. **Routing- & Übergangs-Guardrails:**
     - Explizites `"back_path": view_path` auf jedem Subview setzen (damit der `←`-Button in Multi-Tent-Setups und nach F5 immer ins richtige Zelt zurückspringt) und `<view_path>-journal` / `<view_path>-devices` in `_build_entry_paths()` (`used_paths`) gegen Namenskollisionen reservieren.
     - `KrautControlViewStrategy` (`ll-strategy-view-kraut-control`) um `view: "journal"` und `view: "devices"` für eigene User-Dashboards erweitern.
     - Übergang `P3` → `P5`: Solange `P5` (`climate-chart-card` mit Live-Wert-Tabs) noch nicht aktiv ist, behalten die 3 Standard-`sensor`-Cards in *Blätterdach & Blatt-VPD* klare numerische Live-Werte für Temp/rF/VPD.
- **Aufwand:** `M` · **Risiko:** `Niedrig` (Dashboard-Snapshots in Tests aktualisieren) · **Nutzen:** `Hoch` · **Paket:** `P3` · **Umgesetzt:** Nein

---

### 2.11 Funktionale Änderungen & Live-Probleme

#### W-52 — AC Infinity Umluftventilatoren: `ON`-Modus, Live-Konfiguration & Cloud-API-Timeouts

- **Dreifacher Live-Befund (sehr wichtig!):**
  1. **Aktuelle Live-Konfiguration deiner Umluft:** In deiner laufenden KrautControl-Konfiguration sind als Umluft-Aktoren aktuell **`fan.andi_growbox_upper_fan`** („Steckdose Umluft Oben“) und **`fan.andi_growbox_lower_fan`** („Steckdose Umluft Unten“) eingetragen — das sind **Smart-Plugs** (binär An/Aus), **nicht** die AC-Infinity-UIS-Entities!
     - Deine echten AC-Infinity-Entities existieren aber bereits in Home Assistant:
       - `number.andi_growbox_upper_fan_on_power_level` + `select.andi_growbox_upper_fan_mode` (aktuell `"On"`, Stufe 1)
       - `number.andi_growbox_lower_fan_on_power_level` + `select.andi_growbox_lower_fan_mode` (aktuell `"On"`, Stufe 1)
     - **Aktion für dein Setup:** Wenn du in KrautControl (Reconfigure Schritt 2) statt der Steckdosen `number.andi_growbox_upper_fan_on_power_level` und `number.andi_growbox_lower_fan_on_power_level` hinterlegst, kann KrautControl die 10 Stufen aktiv regeln (und `discover_uis_mode_select` erkennt die zugehörigen `select.*_mode`-Entities automatisch!).
  2. **Wie `AcInfinityUisAdapter` mit `On` / `Off` / `Auto` umgeht (Code-Prüfung `adapters/composite.py` Z. 179–245):**
     - Steht `select.*_mode` auf **`Off`**, schaltet KrautControl ihn vor dem Setzen der Stufe **korrekt auf `On`** (Z. 224–236)!
     - Steht `select.*_mode` jedoch auf **`Auto` / `VPD` / `Schedule` / `Cycle` / `Timer`**, greift absichtlich der **Controller-Konfliktschutz** (`auto_takeover_mode = False`): KrautControl weigert sich, den internen AC-Infinity-Modus zu überschreiben, damit beide Regler keinen „Regel-Krieg“ führen, und meldet `mode_conflict`!
     - **Entschiedene Verbesserungen im Code:**
       - **Sicherer Konfliktschutz bleibt unverändert** (bewusst **kein** Auto-Takeover eines im `Auto`/`VPD`-Modus stehenden AC-Infinity-Ports; im Normalbetrieb werden die Umluft-Ventilatoren auf `number.*_on_power_level` + Modus `On` betrieben).
       - `discover_uis_mode_select()` (`adapters/factory.py` Z. 108) strippt bisher nur englische Suffixe (`_on_power_level`, `_speed`, `_level`) — bei deutschen Entity-IDs wie `*_einschaltstufe` schlägt das Matching fehl, sobald ein Controller mehrere Ports auf demselben HA-Gerät hat! → Deutsche Suffixe (`_einschaltstufe`, `_leistungsstufe`, `_stufe`) + Matching über `unique_id`/Port-Nummer ergänzen.
       - Falls ein UIS-Lüfter im Modus `"Off"` stand und auf `"On"` geschaltet wird: prüfen, ob die AC-Infinity-Integration nach `select_option("On")` eine kurze Settle-Zeit braucht, bevor `number.set_value` angenommen wird (siehe Punkt 3!).
  3. **Kritischer Nebenfund aus deinem Live-Log (AC-Infinity-Cloud-API):**
     - Im HA-Log stehen **2.326 Warnungen** von `custom_components.ac_infinity.core`:
       `Unable to update device controls. Retry attempt 1/4 in 1s … Unable to refresh device settings for controller … port 2`
     - Und **1.162 Warnungen** von `kraut_control.adapters.base`:
       `Failed to dispatch exhaust_fan command to number.andi_growbox_exhaust_air_on_power_level (passive_exhaust_modulation): `
     - Deshalb steht `Abluft Einschaltstufe` im Live-System aktuell bei `Stufe 2 (20 %)` obwohl KrautControl `50 %` anfordert, **und** `binary_sensor.andis_growbox_growbox_andi_gerate_oder_sensorausfall` ist **`on`**!
     - **Ursache:** Die `ac_infinity`-Integration spricht über die AC-Infinity-Cloud-API; bei jedem `number.set_value` + `select.select_option` hintereinander oder bei Cloud-Rate-Limits/Timeouts überschreitet deren 4×-Retry den 15s-Timeout von KrautControl (`DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS = 15.0`).
     - **Lösung in KrautControl:**
       - `adapters/base.py`: `TimeoutError` sauber mit Klassennamen loggen (B-02), und bei Cloud-Adaptern Backoff/Retry-Hygiene verbessern (nicht alle 30 s neu in den 15s-Cloud-Timeout laufen, wenn ein identischer Befehl gerade fehlgeschlagen ist — exponentieller Backoff `30 s → 60 s → 120 s` bei wiederholtem Dispatch-Fehler). **Sicherheits-Guardrails:** Der Backoff wird **sofort durchbrochen**, sobald sich `turn_on` ändert (z. B. Licht-Aus!) oder die Priorität auf `P0`–`P2` eskaliert; während übersprungener Backoff-Ticks bleibt `last_dispatch_failed = True` stabil gesetzt, damit `binary_sensor.*_device_fault` nicht flattert.
       - Prüfen, warum in deiner Live-Instanz Port 2 der AC-Infinity-Integration dauerhaft ablehnt (oft hilft ein Reload der `ac_infinity`-Integration oder das Abmelden einer 2. offenen AC-Infinity-App-Session, da die AC-Infinity-Cloud-API parallele Sessions kickt).
- **Aufwand:** `M` · **Risiko:** `Mittel` · **Nutzen:** `Hoch` · **Paket:** `P1b` · **Umgesetzt:** Nein

#### W-53 & W-54 — Browser-Konsole (`probe` & `401`) + HA-Benachrichtigung „Login attempt failed“

- **100 % aufgeklärt anhand des Live-HA-Systemlogs!**
  1. **`401` auf `day006_*.jpg` + HA-Benachrichtigung „Login attempt failed“ (23× im Live-Log!):**
     - **Beweis aus deinem HA-Log (`homeassistant.components.http.ban`, 23 Vorkommen):**
       `Login attempt or request with invalid authentication from <client> (<LAN-IP>). Requested URL: '/api/kraut_control/snapshots/.../day006_20261214_230014.jpg?authSig=eyJ...'`
     - **Exakte Root Cause in `frontend/src/cards/journal-card.ts`:**
       - Die Card signiert beim Laden der Dashboard-Ansicht **sofort** alle Snapshot-URLs mit `auth/sign_path` und einer Gültigkeit von nur **300 Sekunden (5 Minuten)** (`_SIGNED_URL_TTL_SECONDS = 300`, Z. 44).
       - Die `<img>`-Tags haben aber **`loading="lazy"`** (Z. 1197, 1271, 1310)!
       - Weil die Journal-Card weit unten auf dem Dashboard liegt (oder der Browser-Tab > 5 Minuten offen/im Hintergrund ist), lädt der Browser das Bild erst, **nachdem die 5-Minuten-`authSig` längst abgelaufen ist**!
       - Home Assistant weist die abgelaufene `authSig` mit `401 Unauthorized` ab → `http.ban` wertet **jedes einzelne Bild** als fehlgeschlagenen Login-Versuch → **dauerhafte HA-Benachrichtigung „Login attempt failed“** (und bei aktivierter `ip_ban_enabled`-Konfiguration droht sogar eine IP-Sperre des eigenen Laptops/Handys!!).
     - **Saubere Lösung (100 % immun gegen abgelaufene `authSig`):**
       - In `journal-card.ts` **primär `hass.fetchWithAuth(path)` → `Blob` → `URL.createObjectURL(blob)`** verwenden (der Code dafür existiert in Z. 814–832 sogar schon als Fallback!), kombiniert mit einem **`IntersectionObserver`** (erst laden, wenn die Card/Thumbnails sichtbar werden), einer **Fetch-Concurrency-Begrenzung** (max. 4 parallele Requests) und einem **LRU-Limit für aktive ObjectURLs** (z. B. max. 60–80 Blobs gleichzeitig im RAM mit automatischem `URL.revokeObjectURL`, damit auch 400-Foto-Runs aus `W-31` in der mobilen iOS-HA-App speicherschonend laufen).
       - `hass.fetchWithAuth` nutzt immer das automatisch aktualisierte Bearer-Token im `Authorization`-Header — **niemals** ein ablaufendes `?authSig=` in einem `<img src>`! Dadurch können weder `loading="lazy"`, noch Schlafmodus-Tabs, noch Browser-Cache-Revalidierungen jemals wieder ein `401` oder `http.ban` auslösen!
       - `auth/sign_path` komplett entfernen (bzw. nur noch als allerletzten Not-Fallback, falls `fetchWithAuth` nicht existiert).
  2. **`Failed to load resource: Not allowed to use restricted network port (probe, line 0)`:**
     - **Kommt NICHT aus KrautControl!** (Im gesamten `frontend/src/` existiert kein einziges `probe`.)
     - Ursache ist Home Assistants eigene **WebRTC / `go2rtc` Kamera-Stream-Erkennung** (Safari/WebKit blockiert HTTP/ICE-Probes auf als „restricted“ eingestuften Ports wie 554/8554 beim Laden der `picture-entity`-Kamera-Card; im Live-Log taucht zudem ein `401 Unauthorized` auf `rtsp://<IP>:554/live0` der `camera.andis_growbox_growbox_cam` auf).
     - *Tipp:* In den KrautControl-Kamera-Optionen steht `camera_view` auf `auto` oder `live` — bei Problemen mit dem RTSP/WebRTC-Stream hilft oft das Prüfen der Kamera-Credentials in HA oder `camera_view: auto`.
- **Aufwand:** `S` · **Risiko:** `Mittel` (Concurrency-Limit + LRU-ObjectURL-Cleanup für 400-Foto-Runs) · **Nutzen:** `Hoch` (verhindert auch potenzielle IP-Bans!) · **Paket:** `P1a` · **Umgesetzt:** Nein

---

### 2.12 Generelles

#### W-55 — Noch mehr UX- und Review-/Bugfixing-Passes

- **Vorschlag für den Workflow:**
  - Nach jedem größeren Umsetzungspaket (`P1a`–`P8`) einen verpflichtenden **2-stufigen Review-Pass** fahren:
    1. **Technik-/Code-Pass:** `make check` (Ruff, Mypy strict, Pyright, TypeScript, Unit-Tests ≥ 98 % Branch-Coverage, Markdownlint) + Edge-Case-Audit (Dark-Period-Guard, Multi-Tent, Standby, Unavailable-Entities).
    2. **Visueller UX-Pass (Desktop + Mobile, Dark + Light):** Frische Screenshots mit `capture_screenshots.py` erzeugen und gezielt auf Textabschneidung, Kontrast, Schriftgrößen, Redundanzen und Touch-Targets prüfen, bevor gemerged wird.

#### W-56 — Meltem KWL: Asymmetrische Steuerung (z. B. 20/40) & Unterscheidung WRG vs. Enthalpie (ERV) vs. ohne WRG

- **Tiefgehende Bauphysik- & Grow-Experten-Analyse:**
  1. **Ist-Stand im Code:**
     - `RoomVentilationAdapter` (`adapters/composite.py` Z. 771–772) steuert Zuluft (`primary_entity_id`) und Abluft (`extract_entity_id`) aktuell **immer symmetrisch** (identischer Prozentwert).
     - KrautControl unterscheidet aktuell **nicht** zwischen:
       - **Abluft ohne WRG** (reine Außenluft-Nachströmung: 100 % Temperatur- und Feuchteaustausch),
       - **KWL mit Standard-Wärmerückgewinnung (WRG / Kreuzgegenstrom-WT, z. B. Meltem M-WRG-II Standard):** ~85–90 % **Wärme** bleiben im Raum, aber ~100 % **Feuchte** werden ausgetauscht!
       - **KWL mit Enthalpiewärmetauscher (ERV, z. B. Meltem M-WRG-II E):** ~80–85 % **Wärme** UND ~50–65 % **Feuchte** bleiben im Raum!
  2. **Sollten wir WRG / ERV / Ohne WRG unterscheiden? — EIN KLARES JA! (Hoher physikalischer Nutzen!)**
     - **Warum das für Growbox + Lung Room ein Gamechanger ist:**
       - **Winter + Befeuchtung (dein aktueller Fall!):**
         - Bei *Standard-WRG* bläst die KWL deine teure Luftbefeuchter-Feuchte fast 1:1 nach draußen → starkes Drosseln (`throttle_ventilation`) beim Befeuchten ist sehr wichtig; andererseits trocknet die KWL im Spätblüte-Winter den Raum genial **ohne** dass der Raum auskühlt! (Aktuell blockiert `cold_outdoor_blocked` in `controller.py` Z. 1464 die KWL im Winter bei niedrigen Raumtemperaturen unnötig streng, weil KrautControl denkt, kalte Außenluft würde den Raum auskühlen — mit 88 % WRG kühlt sie den Raum aber kaum ab!)
         - Bei *Enthalpie-WRG (ERV)* bleibt ein Großteil der Feuchte im Raum: Im Winter ist Drosseln weniger kritisch (Feuchte geht langsamer verloren), aber im Sommer/Blüte ist die **Entfeuchtungsleistung der KWL deutlich geringer** (`effective_drying_factor ≈ 0.35–0.45`), sodass ein aktiver Raum-Entfeuchter früher einspringen muss!
       - **Sommer + Kühlung:**
         - Eine KWL mit WRG (ohne Sommer-Bypass) kann den Raum **nicht** effektiv mit kühler Nachtluft kühlen, weil der Wärmetauscher die kühle Außenluft an der warmen Abluft wieder aufwärmt! Nur bei „Ohne WRG“ oder aktivem Sommer-Bypass funktioniert passive Nachtkühlung über KWL!
     - **Saubere Konfiguration (1 Feld im Lung-Room-Subentry, progressiv versteckt unter „Raumlüftung“):**
       `ventilation_recovery_type`: `none` (Keine WRG / Abluft) | `heat_recovery` (WRG — Standard-Wärmetauscher) | `enthalpy` (ERV — Wärme- & Feuchterückgewinnung).
       Damit passen wir `evaluate_ventilation_feasibility()` (für Outdoor → Lung Room) physikalisch exakt an!
  3. **Sollten wir asymmetrischen Betrieb (z. B. 20 m³/h Zuluft / 40 m³/h Abluft) unterstützen? — VORSICHTIG, NUR ALS OPTIONALES EXPERTEN-FEATURE!**
     - **Mögliche Effekte:**
       - *Leichter Unterdruck im Lung Room (Abluft > Zuluft, z. B. 40/20):* Zieht trockene/warme Nachbarraumluft (Flur/Wohnung) unter der Tür nach → hilft gegen Geruchsaustritt aus dem Grow-Zimmer in die Wohnung und kann im Sommer/Winter moderieren, wenn die Wohnung trockener/wärmer als draußen ist.
       - *Leichter Überdruck (Zuluft > Abluft, z. B. 40/20):* Drückt Luft aus dem Raum in die Wohnung (bei blühendem Kraut **unerwünscht**, wenn mal die Zelttür aufgeht!) und kann im Winter feuchte Raumluft in kalte Gebäudefugen drücken (**Bauschaden-/Tauwasserrisiko** in Außenwänden!).
     - **Bauphysikalische & Sicherheits-Risiken:**
       - **Feuerstätten-Sicherheit (Kaminofen/Gastherme):** Unterdruck > 4 Pa ist bei raumluftabhängigen Feuerstätten lebensgefährlich (Abgasrückschlag)!
       - **WRG-Wirkungsgrad bricht ein:** Bei 20/40 arbeitet der Wärmetauscher stark unausgeglichen, Wärmerückgewinnung sinkt deutlich; zudem pfeift Luft unter geschlossenen Zimmertüren.
       - **Meltem-spezifisch:** Schau auf dein eigenes Live-Log (Z. 813): `meltem_ventilation` hat bereits Schutzlogik für balanced vs. unbalanced modes.
     - **Entscheidung (beide Bausteine in `P8`):**
       - **Baustein 1 — `ventilation_recovery_type` (`none` / `heat_recovery` / `enthalpy`):** Im Lung-Room-Subentry einführen (inkl. Sync im „Share existing Lung Room“-Preset in `subentry_flow.py` und Aufnahme in `_RoomConfigSignature` in `lung_room.py` für Multi-Tent-Konsistenz!) und in die Outdoor→Lung-Room-Physik integrieren:
         - Effektive Nach-Wärmetauscher-Zuluftwerte berechnen ($T_{\text{eff}} = T_{\text{out}} + \eta_T \cdot (T_{\text{room}} - T_{\text{out}})$ und $AH_{\text{eff}} = AH_{\text{out}} + \eta_H \cdot (AH_{\text{room}} - AH_{\text{out}})$),
         - **Thermische Gating-Regeln explizit anpassen** (da ein einfaches `1,0 °C`-Deadband auch bei 88 % WRG im Winter `15,6 + 1,0 < 18,0` noch als `can_cool_target = True` werten würde!): Bei `heat_recovery`/`enthalpy` ohne Sommer-Bypass keine aktive Sommer-Kühlung (`req_cool`) über die KWL anfordern, und `cold_outdoor_blocked` im Winter erst unterhalb einer echten Frost-/Auskühlschwelle (bzw. nur wenn **keine** Raumheizung die minimalen ~50 W Lüftungswärmeverluste kompensieren kann) aktivieren!
       - **Baustein 2 — Optionaler Geruchsschutz-Unterdruck (Opt-in):** Begrenztes, konservatives Abluft-Offset über Zuluft (z. B. +10 % bis +20 % Abluft-Überschuss, nur aktivierbar wenn `extract_fan` separat konfiguriert ist und mit deutlichem Sicherheitshinweis zu raumluftabhängigen Feuerstätten). Greift **automatisch nur in Blüte / Spätblüte / Trocknung** (schont den WRG-Wirkungsgrad in Sämling/Vegi). Kein automatischer Überdruck im Wohnraum.
- **Aufwand:** `L` (Phase 1 `M` + Tests/Docs, Phase 2 optional `M`) · **Risiko:** `Mittel` · **Nutzen:** `Mittel` (WRG/ERV: `Hoch` für KWL-Besitzer!) · **Paket:** `P8` · **Umgesetzt:** Nein

#### W-57 — Wo wird festgelegt, ob der aktuelle Grow Autoflower oder Photoperiodisch ist?

- **Befund:** Aktuell ist `CONF_GENETICS_TYPE` (`photoperiod` / `autoflower`) **nur im Setup-Wizard Schritt 1** (`config_flow.py` / „Neu konfigurieren“ auf der Integrations-Seite) versteckt!
  - Im Dashboard, in *Optionen → Durchgang verwalten → Neuen Durchgang starten* und im Service `start_new_run` kommt das Feld **gar nicht** vor!
  - Wer im nächsten Durchgang von Photoperiodisch auf Autoflower (oder umgekehrt) wechselt, merkt gar nicht, wo das umzustellen ist — und fährt dann versehentlich `12/12` auf eine Autoflower oder `18/6` auf eine Photoperiodische!
- **Lösung:**
  1. `genetics_type` **sichtbar anzeigen** (als kleiner Badge im Tagebuch-Header und im Lichtzyklus-Header: z. B. `Photoperiodisch` / `Autoflower`, `P6b`).
  2. Im Dialog **„Neuen Durchgang starten“** (`options_flow.py` + `start_new_run`-Service, `P6a`) und in den neuen **Run-Metadaten** (W-29, direkt im Tagebuch editierbar, `P6b`) wählbar machen.
  3. **Reload-sicherer ConfigEntry-Sync (`P6a`):** Nur Änderungen am **aktuell laufenden** Run (oder `start_new_run`) aktualisieren `entry.data[CONF_GENETICS_TYPE]` — und zwar **nach** `store.async_save(...)` unter Nutzung von `coordinator.suppress_next_reload()`, damit der Update-Listener `_async_reload_entry` (`__init__.py` Z. 207) keinen Unload-Save mit veraltetem In-Memory-State auslöst! Änderungen an **archivierten** Runs bleiben strikt auf das Archiv (`run_history` + `last_run_summary`) beschränkt.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P6a` / `P6b` · **Umgesetzt:** Nein

#### W-58 & W-59 — Screenshot-Funktion updaten (alle Features + leichtgewichtige Optimierung) & README auf 4–5 Hero-Screenshots reduzieren

- **Befund in `tools/capture_screenshots.py`:**
  - Aktuell gibt es 13 Light/Dark-Paare (26 PNGs, insgesamt ~3,3 MB). Es fehlen aber dedizierte Screenshots der neuen v0.11.0- und der kommenden Features: **Grow-Tagebuch & Foto-Timeline**, **Geregelte Geräte (Tabellen-Ansicht)**, **24h-Lichtzyklus**, **Klima-Verlaufskarte mit Zielband**, **Neue Subviews**.
  - `_optimize_png()` (Z. 910–941) nutzt bereits `oxipng` / `optipng` / Pillow — das ist aber nur *verlustfreie* PNG-Kompression (spart ~15–25 %, weswegen `dashboard-tent-dark.png` noch 212 KB groß ist).
- **Lösung:**
  1. **TinyPNG-Qualität 100 % lokal (ohne API-Key/Cloud):** In `_optimize_png()` optional **`pngquant --quality=75-92 --speed 1 --strip --force`** (oder Pillow-Quantisierung als Fallback) **vor** `oxipng` schalten! Das ist exakt die Technik hinter TinyPNG (verlustarme 256-Farben-Palette mit Alpha) und drückt UI-Screenshots typischerweise um **65–75 %** (von ~210 KB auf ~55–70 KB) bei praktisch identischer Schärfe!
  2. **Feature-Abdeckung erweitern:** Screenshot-Targets für alle neuen Ansichten ergänzen (`subview-journal`, `subview-devices`, `climate-chart`, `field-guide-calculators`, `field-guide-ai-check`, `field-guide-handbook`, `dashboard-tent`, `dashboard-lung-room`, `dashboard-overview`, `setup-step1`, `integration-overview`).
  3. **README verschlanken (W-59):** In `README.md` nur noch **4–5 ausgewählte Hero-Screenshots** einbetten:
     1. *Growbox Cockpit* (Hero ganz oben — neuer aufgeräumter 1-Screen-Haupttab inkl. Klima-Chart & Lichtzyklus!)
     2. *Grow-Tagebuch & Foto-Timeline* (Subview)
     3. *Geregelte Geräte & Lung Room* (kompakte Tabelle)
     4. *Kraut Field Guide — Rechner / Zielwerte / KI-Check* (1–2 Highlights)
     - Alle weiteren Feature-Screenshots sauber in `docs/DASHBOARD.md` und `docs/SETUP.md` verlinken statt die README zu überladen.
- **Aufwand:** `M` (Tooling + neue Targets) + `XS` (README) · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P8` · **Umgesetzt:** Nein

#### W-60 — Sollten im Autopilot direkte Geräte-Regler am Dashboard sein (z. B. „Steckdose Growlight“, „Klima Growbox“)?

- **Zuerst: Was stellt „Klima Growbox“ (`climate.andis_growbox_growbox_andi_klima`) überhaupt ein?**
  - In `climate.py` (Z. 39–179) ist das eine **virtuelle Thermostat-Entität** für Home Assistant (praktisch für Sprachassistenten / HA-Klima-Widgets):
    - **Modus `Auto` / `Aus`:** Schaltet zwischen `Autopilot` und `Standby` um.
    - **Temperatur-Band (`18,0 °C` – `20,0 °C`, ±-Buttons):** Verschiebt den **temporären Tag- bzw. Nachttemperatur-Offset** (`OPT_DAY_TEMP_OFFSET_C` / `OPT_NIGHT_TEMP_OFFSET_C`) um bis zu `±5 °C` relativ zum Phasenprofil!
  - **UX-Problem:** Auf dem Dashboard sieht die Tile exakt aus wie ein normaler Raumthermostat — kein normaler Nutzer ahnt, dass ein Klick auf `+` stillschweigend den dauerhaften Phasen-Temperatur-Offset in den Integrations-Optionen ändert!
- **Und was ist mit direkten Hardware-Tiles („Steckdose Growlight“, „Steckdose Umluft“, „Abluft“) im Autopilot?**
  - **UX- & Grow-Experten-Urteil:** **Im Autopilot-Haupt-Cockpit sind anklickbare Hardware-Toggles eine Unfall-Falle!**
    - Ein versehentlicher Tap auf `Steckdose Growlight` beim Scrollen am Handy schaltet das Licht aus/ein (in der Blüte-Dunkelphase brandgefährlich für Störlicht!) und löst sofort einen **30-Minuten-Manual-Hold** aus, über den sich der Nutzer dann wundert.
    - Im Autopilot will der Nutzer auf dem Hauptscreen **beobachten** (Status, Klima, Lichtzyklus) und nur **Autopilot-Parameter** (Phase, Modus, Min/Max-Grenzen, Nachtruhe, Wartungspause) verstellen.
- **Konkrete Lösung:**
  1. **Haupt-Tab `Growbox`:**
     - Direkte Hardware-Toggles (`Steckdose Growlight`, `Abluft`, `Umluft`) **raus** aus den Sektionen *Beleuchtung* und *Luftstrom* (bzw. bei Bedarf nur als nicht-schaltbare Read-Only-Statusanzeige in der Lichtzyklus-Card: `Lampe: An · 75 W`!).
     - `climate.growbox_climate` **raus** aus *Blätterdach & Blatt-VPD* (die Entity bleibt in HA für Sprachassistenten/eigene Dashboards erhalten, wandert aber nicht mehr als verwirrendes Thermostat in den Haupttab!).
  2. **Subview `Geräte & Regelung`:**
     - Wer gezielt ein einzelnes Gerät manuell übersteuern will, geht bewusst in `Geräte & Regelung`, klickt auf `⏸` (Pausieren) oder öffnet per Klick auf den Gerätenamen das HA More-Info-Dialogfenster!
     - Optional darunter eine klar beschriftete Sektion **„Fein-Offsets (Phasen-Anpassung)“** für Temp-/VPD-Offsets — so weiß jeder sofort, was er da verstellt.
  3. **Sonderfall `Standby` / `Advisor`:** Selbst dort reicht der Zugriff über *Geräte & Regelung* völlig aus.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Paket:** `P3` · **Umgesetzt:** Nein

---

### 2.13 Eigene Bonus-Funde (aus Code-Review & Live-Instanz)

#### B-01 (Kritischer Bug!) — Lung-Room-Heizthermostat wird als `COOLER` (❄️ „Kühlung“) geführt, meldet `Aus` beim Heizen & riskiert `30 °C` Setback

- **Fundort:** `custom_components/kraut_control/lung_room.py` Z. 169–170 & Z. 278, `adapters/entities.py` Z. 651–688, Live-Screenshot #4 (`❄️ Heizthermostat · Kühlung · Andis Zimmer`).
- **Root Cause:**
  1. `lung_room.py` weist jedem `CONF_ROOM_CLIMATE` pauschal `cooler_id = clim_id`, `heater_id = clim_id` und dem Adapter hart `role = ActuatorRole.COOLER` zu — auch wenn `climate.andi_room_thermostat` laut HA-State nur `hvac_modes: ["off", "heat"]` unterstützt (reines Heizkörper-Thermostat)!
  2. Dadurch zeigt `Geregelte Geräte` eine **Schneeflocke + „Kühlung“** für dein Heizthermostat!
  3. **Gravierend #1:** In `ClimateActuatorAdapter._read_hardware_state()` (Z. 671) wird `is_on` gegen `self._target_hvac_mode()` (= `"cool"`) geprüft! Wenn das Thermostat also tatsächlich auf `state == "heat"` steht und heizt, liest KrautControl **`is_on = False` („Aus“)**!!
  4. **Gravierend #2 (Sicherheits-Fund im Code-Review):** In `ClimateActuatorAdapter._idle_setback_ha_temp()` (Z. 664) wird bei Thermostaten ohne `HVACMode.OFF` (typisch für viele Zigbee-/Homematic-TRVs) `idle_c = 15.0 if self._role is ActuatorRole.HEATER else 30.0` gesetzt — ein Ausschaltbefehl würde ein falsch als `COOLER` (oder kombiniert) geführtes Heizthermostat ohne `off`-Modus auf **`30,0 °C`** hochdrehen!
- **Lösung (kaltstart- & laufzeitsicher!):**
  - `hvac_modes` **kaltstartsicher** bestimmen: primär aus `hass.states.get(clim_id)`, und falls beim HA-Kaltstart der State noch `None` oder `unavailable` ohne Attribute ist, als Fallback aus `er.async_get(hass).async_get(clim_id).capabilities["hvac_modes"]` (persistent in `.storage/core.entity_registry`!) sowie dynamisch bei jedem Tick aktualisieren:
    - Nur `heat` → `heater_id = clim_id`, `cooler_id = None`, Adapter-Role = `ActuatorRole.HEATER` (Heizkörper-Icon + „Heizung“)!
    - Nur `cool` → `cooler_id = clim_id`, `heater_id = None`, Adapter-Role = `ActuatorRole.COOLER`.
    - Beides (`heat` & `cool`) → kombinierte Behandlung in `ClimateActuatorAdapter._read_hardware_state()` (prüft `state in ("heat", "cool", "heat_cool", "auto")`) und dynamisches Icon/Rollenlabel in `widgets.py` je nach aktivem Modus („Raum-Klima“ / Heizen / Kühlen).
  - `_idle_setback_ha_temp()` strikt vom aktiven bzw. angeforderten `HVACMode` (`HEAT` → `15,0 °C`, `COOL` → `30,0 °C`) abhängig machen — niemals blind `30,0 °C` auf einem heizenden Thermostat!
- **Aufwand:** `S` · **Risiko:** `Mittel` · **Nutzen:** `Hoch` · **Paket:** `P1b` · **Umgesetzt:** Nein

#### B-02 (DX-Bug) — Leere Fehlermeldung im Log bei `TimeoutError`

- **Fundort:** `adapters/base.py` (und Live-Log Z. 808: `Failed to dispatch exhaust_fan command …: `).
- **Root Cause:** `str(TimeoutError())` ist in Python der leere String `""`, daher endet die Logzeile mit `: ` ohne Ursache.
- **Lösung:** `err_detail = str(err) or type(err).__name__` (z. B. `TimeoutError (15s)`).
- **Aufwand:** `XS` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P1a` · **Umgesetzt:** Nein

#### B-03 (Cold-Boot-Bug) — Nicht-dimmbare `light.*`-Lampe legt `switch.*_pflege_dimmlicht` beim Kaltstart immer wieder neu an

- **Fundort:** Live-Instanz Z. 801 (`switch.andis_growbox_growbox_andi_pflege_dimmlicht` dauerhaft `unavailable`) + `custom_components/kraut_control/number.py` Z. 71–89 (`has_dimmable_grow_light()`).
- **Exakte Root Cause (aus Code-Review):**
  - `has_dimmable_grow_light()` gibt für `light.*`-Entities **`True`** zurück, sobald `hass.states.get(entity_id)` beim HA-Kaltstart noch `None` ist (Z. 84) oder während `unavailable` noch keine `supported_color_modes` trägt (Z. 88)!
  - Dadurch legt KrautControl beim Kaltstart fälschlich `switch.*_pflege_dimmlicht` (sowie `max_light_intensity_pct`, `sunrise_ramp_minutes`, `light_intensity_mode`) in der Entity-Registry an; beim späteren Reload mit geladenem State (`supported_color_modes: ["onoff"]`) werden sie nicht mehr instanziiert und bleiben als `unavailable`-Leichen zurück (manuelles Löschen würde beim nächsten HA-Reboot sofort wieder überschrieben!).
- **Lösung:**
  1. In `has_dimmable_grow_light()` bei fehlendem/unvollständigem Live-State als Kaltstart-Fallback `er.async_get(hass).async_get(entity_id).capabilities.get("supported_color_modes")` auswerten (und im Zweifel ohne bekannten Dimm-Modus konservativ `False` liefern bzw. nach State-Bereitschaft synchronisieren).
  2. Wenn eine konfigurierte `light.*`-Entity nachweislich **nicht** dimmbar ist (`onoff`-only), verwaiste Dimm-Entities (`inspection_dim_enabled`, `max_light_intensity_pct`, `sunrise_ramp_minutes`, `light_intensity_mode`) beim Setup automatisch aus der Entity-Registry bereinigen.
- **Aufwand:** `S` · **Risiko:** `Niedrig` · **Nutzen:** `Mittel` · **Paket:** `P1b` · **Umgesetzt:** Nein

---

## 3. Unabhängiges UX-Audit (W-45) — Gesamtbild über alle Dashboards & Karten

Unabhängig von den konkreten Einzelwünschen zeigt der Blick auf das Gesamtsystem (Repo-Screenshots + Live-Screenshots + Frontend-Code) **sieben strukturelle UX-Hebel**, die KrautControl von „sehr mächtig, aber voll“ zu „aufgeräumtes, ruhiges Profi-Tool“ heben:

1. **Informationsarchitektur (Hauptscreen = 5-Sekunden-Check, Subviews = Tiefe):**
   - *Problem:* Aktuell konkurrieren 11 Sektionen auf dem Growbox-Tab um Aufmerksamkeit (Alert-Status, Kamera, Vitals, Gauge, 3 Charts, Thermostat, Lichtzyklus, Hardware-Schalter, 7 Geräte-Boxen, Energie, Tagebuch, Phasen-Tipp, Logbook). Auf dem Handy sind das > 6 Bildschirmhöhen Scrollen.
   - *Zielbild:* Der Haupt-Tab beantwortet in **5 Sekunden**: *„Ist alles im grünen Bereich? Wie sind Klima, Licht und Kamera?“*. Alles rund um Historie/Doku liegt 1 Klick entfernt in **Tagebuch & Verlauf**, alles rund um Regel-Details/Pausen in **Geräte & Regelung**.
2. **Konsistente visuelle Sprache (Trennstriche + MDI/SVG statt Box-in-Box + Emoji-Mix):**
   - *Problem:* Aktuell mischen sich System-Emojis (`📷`, `📝`, `⬇`, `⏸`, `⚡`, `🛡`), Unicode-Formen (`★`, `●`, `◐`) und `<ha-icon>`-MDI-Icons; gleichzeitig haben fast alle Custom Cards verschachtelte Rahmen in Rahmen.
   - *Zielbild:* Einheitliche `<ha-icon>` / crisp Inline-SVGs, Trennstriche statt Box-in-Box, und ein gemeinsames CSS-Token-Modul (`tokens.ts`) für Typografie, Radien, Selects, Badges und Hover-States.
3. **Klare Trennung von Beobachten vs. Eingreifen (Autopilot-Mentalmodell):**
   - *Problem:* Im Autopilot verleiten direkte Hardware-Tiles (`Steckdose Growlight`, `Umluft`) und das `Klima`-Thermostat zu versehentlichen Eingriffen.
   - *Zielbild:* Auf dem Haupt-Tab sind nur **Autopilot-Steuerungen** (Modus, Phase, Min/Max-Grenzen, Nachtruhe, Pause 30m) interaktiv; direkte Hardware-Übersteuerung passiert bewusst im Subview *Geräte & Regelung*.
4. **Lesbarkeit & Typografie-Untergrenze (Desktop & Mobile):**
   - *Problem:* Sub-12px-Texte in Badges, Legenden und skalierten SVGs (bis runter auf ~6,3 px im Lichtzyklus!) sowie abgeschnittene HA-Tile-Titel (`Abluft Einsch…`, `Late Flower / Rip…`, `Room Ventilati…`, `kein aktiver B…`).
   - *Zielbild:* Konsequente Ausrichtung an den **HA-nativen Schriftgrößen** (`--ha-font-size-s/m/l/xl`, `--ha-card-header-font-size`) in allen Custom Cards ohne Sub-12px-Mikrotexte, HTML-Labels statt mitschrumpen-der SVG-Texte wo sinnvoll, und volle Breite für lange Status-/Phasen-Texte.
5. **Ehrliche, selbst-erklärende Datenvisualisierung:**
   - *Problem:* Sparklines ohne Zielband, unbeschriftete `100% → 30%`-Werte, Fachbegriffe ohne Tooltip (`Pre-Dark-Purge`, `P3`, `T2`, `VPD`).
   - *Zielbild:* Echte Klima-Graphen mit grünem Idealbereich + Nacht-Shading (W-06), `Ist / Soll` nur bei echten Abweichungen und fähigkeitsgerecht (keine Fake-Prozente auf Steckdosen), plus einheitliche `?`-Tooltips.
6. **Lung-Room-Tab als echter gleichwertiger Raum-Screen:**
   - *Problem:* Aktuell sind die Lung-Room-Geräte im Growbox-Tab in *Geregelte Geräte* versteckt, während auf dem Lung-Room-Tab nackte Hardware-Tiles stehen und `Aktivität` einsam in Zeile 2 hängt.
   - *Zielbild:* `Geregelte Raum-Geräte` (`scope: "lung_room"`) direkt auf den Lung-Room-Tab, redundante Überschrift entfernen, 3 Spalten optisch ausbalancieren.
7. **Sofortiges, unaufdringliches Feedback & Fehlertoleranz:**
   - *Problem:* `[object Object]`-Fehlermeldungen, stehenbleibende grüne Download-Zeilen, 23× `Login attempt failed` durch abgelaufene `authSig`-URLs.
   - *Zielbild:* Native HA-Snackbars (`hass-notification`), lesbare Fehlertexte über `extractHaErrorMessage()`, und `fetchWithAuth`-Blob-Loading ohne `401`-Spam.

---

## 4. Aktionsplan & Umsetzungspakete (`P1a`, `P1b`, `P2`–`P5`, `P6a`, `P6b`, `P7`, `P8`)

Die Pakete sind so geschnitten, dass jedes Paket einen **eigenen, kompakt review- und testbaren PR** (Branch ab `main`, inkl. `make check` ≥ 98 % Statement- & Branch-Coverage, Changelog & Docs) ergibt und akute Live-Fehler ohne Blockade durch tiefere Engine-/Store-Änderungen sofort zuerst ausgeliefert werden.

### Übergreifende Architektur- & Qualitäts-Guardrails *(gelten für alle Pakete)*

- **Pure Engine (`AGENTS.md` Invariante #2):** `engine/` und `const.py` importieren niemals `homeassistant`, `asyncio`, `datetime.now()` oder `time.monotonic()`.
- **Safety Stack & Blüte-Nachtschutz (Invarianten #3 & #4):** `P0`–`P4`-Prioritäten und `dark_period_light_leak_guard` (kein Störlicht, kein Kamera-Snapshot in geschützter Dunkelphase) bleiben in jedem UI- und Service-Pfad unangetastet.
- **Bilinguale 1:1-Synchronität & „Kraut“-Terminologie (Invariante #6):** Jede Text-, Service-, Status- oder Glossar-Änderung erfolgt synchron in `strings.json` == `translations/en.json` + `translations/de.json`, `locale/{en,de}.json`, `locale/field_guide/{en,de}.json` und `docs/guide/{en,de}/` — ausschließlich mit *„Kraut“*-Terminologie (`test_strings.py`, `test_i18n.py`, `test_field_guide.py`).
- **Hassfest- & Bundle-Disziplin (Invariante #7):** Keine gequoteten `{placeholder}`-Tokens, nur `[a-z0-9_-]+`-Keys, keine `device`-Filter in `services.yaml`, und nach jeder Änderung unter `frontend/src/` das Bundle `kraut-control-strategy.js` per `npm run build` aktuell halten.

---

### Paket `P1a` — Sofort-Hotfixes: Auth/`401`, Mitternachts-Snapshots, Auto-Refresh & Error-UX *(Sofort zuerst!)*

**Ziel:** Akute `401`-/IP-Ban-Warnungen, den 0:00-Uhr-Snapshot-Bug, eingefrorene Wattzahlen und `[object Object]`-Fehler klein, schnell und risikoarm beheben.

- [x] **W-53 / W-54:** `journal-card.ts` von ablaufenden `auth/sign_path`-URLs auf `fetchWithAuth` → `Blob` ObjectURL + `IntersectionObserver` + Concurrency-Limit (max. 4 parallele Requests) + LRU-Eviction (`revokeObjectURL`, max. ~60–80 aktive Blobs) umstellen → beendet `401`-Fehler & HA-„Login attempt failed“-Benachrichtigungen dauerhaft und schont Mobile-WebView-RAM.
- [x] **W-26:** `snapshots.py` + `engine/photoperiod.py`: Slot-Key bei `hours_on < 24.0` auf das DST-exakte Startdatum des Lichtzyklus (`anchor_utc` → lokale TZ, keine `ZoneInfo`-Wall-Clock-Subtraktion; bei `24/0` bleibt `local_date`) umstellen → beendet den 0:00-Uhr-Zusatzsnapshot bei Nacht-Lichtplänen.
- [x] **W-10:** `actuators-card.ts` + `widgets.py`: Power-Sensoren (`power_sensor_entity_id`, gerundet/debounced) + Tick-Signatur in `_computeWatchKey()` beobachten → Wattzahlen & Sollwerte aktualisieren sich automatisch ohne F5.
- [x] **W-44:** Zentrale `extractHaErrorMessage()` in `frontend/src/errors.ts` für alle 5 Custom Cards → nie wieder `[object Object]`; plus concise Prompt + lokalisierter Token-Limit-Fehlerhinweis in `ai_advisor.py`.
- [x] **B-02:** `adapters/base.py` loggt `str(err) or type(err).__name__` (z. B. `TimeoutError`) statt leerem String.

- **Geschätzter Gesamtaufwand `P1a`:** `M` · **Risiko:** `Niedrig`–`Mittel` · **Nutzen:** `Sehr hoch` · **Status:** `Umgesetzt`

---

### Paket `P1b` — Engine-, Arbiter- & Hardware-Stabilität (Lung-Room-Status, Cold-Boot & Cloud-Backoff)

**Ziel:** Falsche Lung-Room-Statusmeldungen, Kaltstart-Races bei Klima-/Licht-Capabilities und Cloud-API-Timeouts sauber im Backend lösen.

- [x] **W-02:** `coordinator.py` + `engine/`: Lung-Room-Arbitrierung **vor** dem Counter-Save ausführen und über reine Engine-Logik `status`, `headline_reason` und `unmet_demand` mit dem tatsächlichen `LungRoomArbitrationResult` + Raum-Pausenstatus abgleichen → ehrliches „Heizen / Befeuchten über Lung Room“ statt falscher „keine aktive Heizung / kein aktiver Befeuchter“-Meldung.
- [x] **B-01:** `lung_room.py` + `adapters/entities.py` + `widgets.py`: `CONF_ROOM_CLIMATE` kaltstartsicher (Live-State mit Fallback auf `entity_registry`-`capabilities["hvac_modes"]` + dynamische Tick-Prüfung) als `HEATER` / `COOLER` / kombiniertes Raum-Klima typisieren; `_idle_setback_ha_temp()` strikt an aktiven/angeforderten `HVACMode` (`HEAT` → `15 °C`, `COOL` → `30 °C`) binden.
- [x] **B-03:** `number.py` (`has_dimmable_grow_light()`) + Setup-Cleanup: Bei `state is None` / `unavailable` beim HA-Kaltstart auf `entity_registry`-`capabilities["supported_color_modes"]` zurückfallen und verwaiste Dimm-Entities bei nachweislich nicht-dimmbaren `onoff`-Lampen automatisch bereinigen.
- [x] **W-52:** `discover_uis_mode_select()` um deutsche Suffixe + Port-Matching erweitern, sicheren Konfliktschutz beibehalten (kein Auto-Takeover), exponentiellen Dispatch-Backoff (`30 s → 60 s → 120 s`) bei wiederholten Cloud-API-Timeouts einführen (sofortiger Durchbruch bei `turn_on`-Wechsel oder `P0`–`P2`; `last_dispatch_failed = True` bleibt während Backoff-Ticks stabil).

- **Geschätzter Gesamtaufwand `P1b`:** `M` · **Risiko:** `Mittel` · **Nutzen:** `Sehr hoch` · **Status:** `Umgesetzt`

---

### Paket `P2` — Design-System, Typografie, Tooltips, Selects & Snackbars *(UI-Fundament)*

**Ziel:** Einheitliche, gut lesbare UI-Basis für alle bestehenden und kommenden Custom Cards schaffen.

- [x] **W-46 / W-34:** Gemeinsames `frontend/src/styles/tokens.ts` ausgerichtet an den **HA-nativen Schriftgrößen** (`--ha-font-size-s/m/l/xl`, `--ha-card-header-font-size`), konsistente Radien, Trennstrich-Listen nach **W-19**, Focus-Rings.
- [x] **W-47:** Einheitliches `.kc-select`-Styling (`appearance: none`, `40 px` Höhe, Custom-Chevron) für alle Dropdowns (Journal, Report, Field Guide).
- [x] **W-50:** Zentrale Toast-/Snackbar-Helper (`hass-notification` Event + Fallback) für Download-, Speicher- und Snapshot-Rückmeldungen.
- [x] **W-07 (Teil 1):** Leichtgewichtige, Shadow-DOM-lokale Tooltip-Komponente (`aria-describedby`, Desktop Hover/Focus + Mobile Tap `?` mit `Escape`-/Outside-Tap-Dismiss) + einheitliche Schreibweise `Pre-Dark Purge`.
- [x] **W-08 / W-09:** `light-cycle-card.ts` Typografie überarbeiten (HTML-Achsenlabels statt mitschrumpen-der SVG-Texte, größere Chips, klarere Rampen-Darstellung mit Tooltip).
- [x] **W-01:** Neue schlanke `custom:kraut-control-status-card` für den Regler-Status im Cockpit (2-zeiliger Umbruch ohne Abschneiden, farbiger Status-Akzent, direkter „Fortsetzen“-Button bei Hold/Pause) + prägnantere `status_reason`-Strings (`de` & `en`).

- **Geschätzter Gesamtaufwand `P2`:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Status:** `Umgesetzt`

---

### Paket `P3` — Dashboard-Entrümpelung & Subview-Architektur

**Ziel:** Jedes Zelt passt auf dem Desktop auf einen aufgeräumten Bildschirm; Duplikate und versehentliche Autopilot-Eingriffe verschwinden.

- [x] **W-51:** Subviews pro Zelt in `frontend/dashboard.py` (inkl. `back_path`, Pfad-Reservierung in `used_paths` und `view: "journal" | "devices"` in `KrautControlViewStrategy`) einführen:
  - Haupt-Tab `<Zelt>` (Cockpit, Blätterdach & VPD mit numerischen Live-Werten bis `P5`, Beleuchtung, Luftstrom kompakt, 2 reaktive Live-Sprungkacheln `Tagebuch & Verlauf` & `Geräte & Regelung` ohne F5-Lag).
  - Subview `Tagebuch & Verlauf` (Journal breit, Phasen-Tipp, Durchgang, Energie, Aktivität).
  - Subview `Geräte & Regelung` (`scope: "tent"` breit + optionale Fein-Offsets).
  - Lung-Room-Tab um `Geregelte Raum-Geräte` (`scope: "lung_room"`) ergänzen und Spalten ausbalancieren.
- [x] **W-03 / W-48:** Redundanten Zelt-Namen vor „Cockpit“ entfernen; doppelte Temp/rF/VPD-Tiles aus Cockpit entfernen; Report-Download nur noch 1× im Tagebuch (**W-49**).
- [x] **W-04:** Abluft und Umluft sauber gruppieren.
- [x] **W-05:** Taupunkt-Badge durch kontextsensitiven Taupunktabstand (`ΔT`) ersetzen (dynamische Schwelle relativ zu `effective_targets.min_dew_point_spread_c`, sichtbar ab Blüte/Spätblüte/Trocknung oder bei Unterschreitung).
- [x] **W-60:** Direkte Hardware-Toggles & `climate.growbox_climate` aus dem Autopilot-Haupttab in den Subview *Geräte & Regelung* verlagern; Lampen-Live-Status (`An · 75 W`) dezent read-only in die Beleuchtungs-Card integrieren.
- [x] **W-32 / W-33:** Energie als eigene Sektion im Subview + neuer capability-gegated Sensor „Stromkosten-Prognose (Run)“ (`SensorDeviceClass.MONETARY`, `state_class = None`, `CURING` = `0` Resttage).

- **Geschätzter Gesamtaufwand `P3`:** `M` · **Risiko:** `Niedrig` (Dashboard-Snapshots + Strategy-Tests aktualisieren) · **Nutzen:** `Hoch` · **Status:** `Umgesetzt`

---

### Paket `P4` — Redesign „Geregelte Geräte“

**Ziel:** Ruhige, selbsterklärende, platzsparende Übersicht für alle geregelten Geräte (Desktop-Tabelle + Mobile-Liste).

- [x] **W-15 / W-19:** Container-Query-basiertes Tabellen-Layout (`≥ 680 px`) mit feinen Trennstrichen statt Box-in-Box.
- [x] **W-13:** Status-Visualisierung über farbige Rollen-Icons + dezenten (animierten) Status-Dot (`prefers-reduced-motion` beachten).
- [x] **W-14:** Fähigkeitsgerechte `Ist / Soll`-Anzeige (keine Fake-Prozente auf binären Steckdosen; Pfeil nur bei echter Abweichung; klare Spaltenköpfe + Tooltip).
- [x] **W-11:** Pause/Resume als reine Icon-Buttons (`36×36 px` mit Tooltip & `aria-label`).
- [x] **W-12:** Optische Gruppierung gleicher Rollen (z. B. `Umluft (2)`).
- [x] **W-16:** `Alle fortsetzen`-Button neben dem `X pausiert`-Badge (strikt scope-isoliert via `set_actuator_exclusion(excluded=False)` pro pausiertem Gerät des Scopes — **kein** globales `resume_autopilot`!).
- [x] **W-18:** Meltem als **1 kompakte Verbund-Zeile** (`Raumlüftung · Zu 20 % / Ab 20 %`, Payload bereits mit getrennten Zu-/Abluft-Feldern für `P8`) mit einem gemeinsamen Pause-Icon statt nur „Lüftung Zuluft“.
- [x] **W-20:** Haltezeit/Pause direkt verlängern (`+30 Min.`, `+2 h`, `+24 h`, `Bis auf Widerruf`).

- **Geschätzter Gesamtaufwand `P4`:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Status:** `Umgesetzt`

---

### Paket `P5` — Echte Klima-Verlaufsgrafiken mit Idealbereich (`custom:kraut-control-climate-chart-card`)

**Ziel:** Aussagekräftige 24h-/7d-Verlaufsdiagramme für Leaf-VPD, Temperatur und Luftfeuchte mit eingezeichnetem grünen Zielband und Nacht-Schattierung.

- [x] **W-06:** Neue zero-dependency Lit-SVG-Card `custom:kraut-control-climate-chart-card`:
  - Lädt `24h`-History (`history/history_during_period`, kompatibel mit komprimiertem `s`/`lu`- und Standard-Format + Downsampling) und `7d`-Statistiken (`recorder/statistics_during_period`), inkl. sauberem Leerzustand ohne `recorder`.
  - Zeigt grünes aktuelles Zielband (bei Temp getrennt nach Tag/Nacht!), Dunkelphasen-Hintergrund, rote Schimmel-/AKF-Obergrenze und interaktiven Hover-/Touch-Tooltip.
  - **1 kompakte Card mit Metrik-Tabs inkl. Live-Werten** (`Blatt-VPD 1,25 kPa` | `Temp 25,4 °C` | `rF 54 %`) + Zeitraum (`6h | 24h | 7d`).
  - Integration in *Blätterdach & Blatt-VPD* direkt unterhalb der **bestehenden Leaf-VPD-Gauge** (ersetzt die 3 namenlosen Standard-Sparklines) + verfügbar im Lovelace Card Picker.

- **Geschätzter Gesamtaufwand `P5`:** `L` · **Risiko:** `Mittel` · **Nutzen:** `Hoch` · **Status:** `Umgesetzt`

---

### Paket `P6a` — Tagebuch-Backend, Store-Migration, Run-Metadaten, Genetik & ZIP/CSV-Export

**Ziel:** Alle Store-, Service-, Recorder-, Migrations- und HTTP-Export-Erweiterungen sauber gekapselt und mit ≥ 98 % Coverage absichern.

- [x] **W-29 / W-57 (Backend & Store):** `RunMetadata` (`STORAGE_MINOR_VERSION` +1) inkl. `run_name`, `cultivar`, `breeder`, `genetics_type`, `plant_count`, `substrate_note`, `dry_yield_grams` (`g/kWh` in Archiv & Export); neuer Service `update_run_metadata` + Genetik-Auswahl in `start_new_run` / `options_flow.py` (mit `coordinator.suppress_next_reload()` nur beim aktiven Run; synchroner Update von `run_history` **und** `last_run_summary` bei Archiv-Runs).
- [x] **W-22 / W-24 (Services):** `add_journal_entry` (Rückdatierung + Recorder-History mit Fallback auf Langzeit-Statistiken für > 10 Tage via `recorder`-Executor), `update_journal_entry`, `delete_journal_entry` und `delete_snapshot` (inkl. sicherem Disk-Cleanup, HTTP-Whitelist-Sync & Timelapse-Pflege).
- [x] **W-25 / W-28:** Authentifizierter Streaming-ZIP-Endpoint (`/api/kraut_control/export_zip/...` über Disk-Tempfile + `collect_entry_allowed_snapshot_paths`) + CSV-Export komplett entfernen (inkl. `CONFIG_ENTRY_MINOR_VERSION`-Bump & Migration von `CONF_AUTO_EXPORT_FORMAT == "csv"` → `"markdown"` in `migration.py`).
- [x] **W-31:** Snapshot-Intervall auf `0`, `1`, `2`, `4× / Tag` erweitern (in `snapshots.py` sowohl für `hours_on < 24.0` als auch für `24/0`-Dauerlicht).

- **Geschätzter Gesamtaufwand `P6a`:** `M`–`L` · **Risiko:** `Mittel` (Store- & Options-Migration + neue Services + HTTP-Endpoint) · **Nutzen:** `Hoch` · **Status:** `Umgesetzt`

---

### Paket `P6b` — Grow-Tagebuch UI 2.0 & Interaktive Grow-/Kalender-Timeline

**Ziel:** Das neue Tagebuch-Backend in einem ruhigen, breiten Subview-Layout mit grafischer Phasen-/Kalender-Timeline erlebbar machen.

- [ ] **W-21 / W-22 (UI):** Breites Subview-Layout, eingeklappter Composer (`+ Neuer Eintrag` mit optionalem Rückdatierungs-Feld), Inline-Edit (`✎`) und Löschen (`🗑`) für Notizen.
- [ ] **W-23 / W-24 (UI):** Direkter `📷 Snapshot jetzt`-Button (respektiert Dunkelphasen-Guard mit Tooltip) + Lösch-Aktion in Lightbox & Timeline.
- [ ] **W-27 / W-30:** Zweistufige interaktive Grow-Timeline (farbiger Phasen-Makrobalken mit Foto-/Notiz-/Meilenstein-Markern + Tages-/Kalender-Filter mit Tages-Klimaübersicht).
- [ ] **W-29 / W-57 / W-25 / W-49 (UI):** Inline-Dialog „✎ Run bearbeiten“ (inkl. Trockenertrag `g` / `g/kWh`), sichtbarer Genetik-Badge (`Photoperiodisch` / `Autoflower`) im Tagebuch- & Lichtzyklus-Header sowie gebündelte Export-Leiste (`⬇ MD` · `⬇ JSON` · `⬇ ZIP`).

- **Geschätzter Gesamtaufwand `P6b`:** `M`–`L` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Status:** `Offen`

---

### Paket `P7` — Kraut-Guide Redesign (UX, Tabs, Rechner, Setup, Handbuch & Glossar)

**Ziel:** Den Kraut-Guide deutlich ruhiger, klarer navigierbar und typografisch angenehmer machen.

- [x] **W-36:** `✨ KI-Check` als eigenen Top-Level-Tab ausgliedern (+ Direkt-Link „Mit KI zu diesem Symptom fragen →“ aus der Diagnose).
- [x] **W-35:** Rechner per Sub-Pills einzeln umschalten + großzügiges 2-Spalten-Layout (Slider links, großes Chart rechts).
- [x] **W-37 / W-38:** Große `Live in Growbox`-Box aus *Zielwerte* entfernen (Live-Werte dezent in aktiver Tabellenzeile) + `tr:hover`-Highlighting für alle Tabellen.
- [x] **W-39 / W-40 / W-41:** Klare 5-Farben-Palette für `T0`–`T4`, einheitliche `14×14 px` SVG-Icons für Kern/Hoch/Bedarf/Komfort, doppelten Report-Download entfernen.
- [x] **W-42 / W-43 / W-07 (Teil 2):** Kapitel & Glossar einspaltig mit Trennstrichen, Glossar automatisch alphabetisch (`localeCompare`) sortiert + Kategorie-Pills + fehlertolerante Suche (`Pre-Dark-Purge` = `Pre-Dark Purge`) + Glossar bilingual (`de` & `en`, strikt *„Kraut“*-konform) auf ~75–85 Begriffe ausbauen.

- **Geschätzter Gesamtaufwand `P7`:** `M` · **Risiko:** `Niedrig` · **Nutzen:** `Hoch` · **Status:** `Umgesetzt`

---

### Paket `P8` — KWL-Physik (WRG/ERV), Screenshot-Suite & README-Feinschliff

**Ziel:** Fortgeschrittene KWL-Bauphysik sauber modellieren und die gesamte Dokumentation/Visualisierung auf den neuen Stand bringen.

- [ ] **W-56:** `ventilation_recovery_type` (`none` / `heat_recovery` / `enthalpy`) im Lung-Room-Subentry (inkl. `_RoomConfigSignature` & „Share existing Lung Room“-Preset) einführen und über effektive Nach-Wärmetauscher-Zuluftformeln ($T_{\text{eff}}, AH_{\text{eff}}$) + explizite Sommer-Kühlungs- und Winter-Frostschutz-Schwellen in die Outdoor→Lung-Room-Physik integrieren; **zusätzlich** opt-in **Geruchsschutz-Unterdruck** (begrenztes Abluft-Offset über Zuluft bei getrennter Zu-/Abluft-Ansteuerung, **automatisch nur in Blüte / Spätblüte / Trocknung**, inkl. Feuerstätten-Sicherheitshinweis).
- [ ] **W-58:** `tools/capture_screenshots.py` auf alle neuen Features & Subviews erweitern + lokale `pngquant` + `oxipng`-Optimierung (TinyPNG-Niveau, 100 % offline).
- [ ] **W-59:** `README.md` auf 4–5 prägnante Hero-Screenshots verschlanken; restliche Feature-Screenshots in `docs/DASHBOARD.md` / `docs/SETUP.md`.
- [ ] **W-55:** Abschließender ganzheitlicher UX-, Accessibility-, Mobile- und Dark/Light-Review-Pass über alle Dashboards.

- **Geschätzter Gesamtaufwand `P8`:** `M`–`L` · **Risiko:** `Mittel` (KWL-Physik in Engine) / `Niedrig` (Tooling/Docs) · **Nutzen:** `Mittel`–`Hoch` · **Status:** `Offen`

---

## 5. Empfohlene Reihenfolge & abgestimmte Design-Entscheidungen

**Empfohlene Reihenfolge:** `P1a` → `P1b` → `P2` → `P3` → `P4` → `P7` → `P5` → `P6a` → `P6b` → `P8`
*(Begründung: `P1a` stoppt sofort `401`/Login-Warnungen, den 0:00-Snapshot-Bug und `[object Object]`; `P1b` zieht Lung-Room-Status, Cold-Boot-Capabilities und Cloud-Backoff sauber nach; `P2`+`P3`+`P4`+`P7` liefern das große sichtbare UX-Upgrade mit kleinem Risiko [wobei `P3` numerische Live-Werte auf den Standard-`sensor`-Cards behält, bis `P5` sie ablöst — alternativ kann `P5` direkt vor `P7` gezogen werden]; `P6a`+`P6b` trennen Tagebuch-Backend/Migration sauber vom Timeline-UI; `P8` rundet KWL-Physik & Screenshots final ab.)*

### Alle abgestimmten Entscheidungen (`P1a`–`P8`)

1. **AC Infinity Auto-Takeover (`W-52`, `P1b`):** **Konfliktschutz reicht** (kein automatisches Überschreiben von `Auto`/`VPD`-Modi; Umluft-Ventilatoren werden auf die echten UIS-`number.*_on_power_level`-Entities umgestellt; deutsche Suffixe + sicherer Cloud-Backoff mit sofortigem Durchbruch bei `turn_on`-Wechsel/`P0`–`P2` werden in `P1b` umgesetzt).
2. **Cockpit Regler-Status & Typografie (`W-01`, `W-34`, `W-46`, `P2`):**
   - Eigene schlanke **`custom:kraut-control-status-card`** (2-zeiliger Umbruch ohne Abschneiden, farbige Status-Leiste, direkter „Fortsetzen“-Button bei Hold/Pause).
   - Alle Schriftgrößen in Custom Cards orientieren sich direkt an den **HA-nativen Schriftgrößen** (`--ha-font-size-s/m/l/xl`, `--ha-card-header-font-size`) für ein nahtloses Gesamtbild mit nativen HA-Cards und Themes.
3. **Blätterdach-Spalte (`W-05` & `W-06`, `P3`/`P5`):**
   - **Leaf-VPD-Gauge bleibt** oberhalb der neuen Klima-Chart-Card.
   - **Taupunktabstand (`ΔT`) kontextsensitiv** — erst sichtbar ab **Blüte / Spätblüte / Trocknung** oder sofort als Warnung relativ zu `effective_targets.min_dew_point_spread_c` (Default `< 4 °C`).
4. **Meltem-Anzeige in „Geregelte Geräte“ (`W-18`, `P4`/`P8`):** **1 kompakte Verbund-Zeile** (`Raumlüftung · Zu 20 % / Ab 30 %`, bereits in `P4` mit getrennten Zu-/Abluft-Payload-Feldern) mit einem gemeinsamen Pause-Icon fürs Gesamtgerät.
5. **Klima-Graphen (`W-06`, `P5`):** **1 kompakte Card mit Metrik-Tabs inkl. Live-Werten** (`Blatt-VPD | Temp | rF` direkt in den Tab-Pills) + grünem aktuellem Zielband + Nacht-Schattierung + Downsampling & optionalem `recorder`-Fallback.
6. **CSV-Export (`W-28`, `P6a`):** **Komplett entfernen** (UI, `export.py`, Service `export_run_data`, Tests & Docs, inkl. `CONFIG_ENTRY_MINOR_VERSION`-Migration von `auto_export_format: "csv"` → `"markdown"`) — `MD`, `JSON` und `ZIP` reichen vollständig.
7. **Tagebuch-Snapshots (`W-31`, `P6a`):** **`0 / 1 / 2 / 4× pro Tag` reichen** (für Tag-/Nacht- wie `24/0`-Pläne, kein `Stündlich` nötig; max. ~111 MB/Run, HA-Backup-freundlich).
8. **Run-Metadaten & Ertrag (`W-29` & `W-57`, `P6a`/`P6b`):** `Name`, `Sorte/Cultivar`, `Breeder`, `Genetik`, `Pflanzenzahl`, `Substrat-Notiz` **plus optionales Feld `Trockenertrag (g)`** beim Abschließen/Bearbeiten (inkl. automatischer `g/kWh`-Auswertung, synchroner Pflege von `run_history` + `last_run_summary` und reload-sicherem `suppress_next_reload()`-Sync nur für den aktiven Run).
9. **KWL-Physik & Geruchsschutz (`W-56`, `P8`):** Physikalische Unterscheidung **`Ohne WRG / WRG / Enthalpie (ERV)`** (mit effektiver Nach-WT-Zuluftphysik & angepassten Sommer-/Winter-Schwellen) **und** opt-in **Geruchsschutz-Unterdruck** (mit Feuerstätten-Hinweis), der **automatisch nur in Blüte / Spätblüte / Trocknung** greift.

> **Alle offenen Design- und Architekturfragen sind geklärt.** Nächster Schritt: Umsetzung von **Paket `P1a`** auf einem dedizierten Topic-Branch ab `main`.
