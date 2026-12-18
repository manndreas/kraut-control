# KrautControl — Fragen & Antworten (Runde 3)

Dokumentation der schrittweisen Q&A-Runde zur Home-Assistant-Integration `kraut_control` (ab Stand `v0.10.1`).  
Vergangene Runden (`#1–#26`) liegen im Archiv unter [QA.md](./QA.md).

---

## 1. Externe Aktor-Tiles zeigen auf dem Dashboard nur „Einschaltstufe“ ohne Gerätebezug — wie lösen wir die Gerätenamen-Zwickmühle?

**Frage:**

> Bei mir steht auf dem Dashboard „Einschaltstufe“ ohne direkten Hinweis darauf, dass es sich um die Abluft handelt — das ist ungünstig. Das ist eine Zwickmühle, denn bei anderen Entities brauchen wir den Gerätenamen nicht. Wie lösen wir das?

**Antwort:**

### Ursache im Code (und Befund aus der Live-Instanz)

Die Zwickmühle entsteht, weil [`_external_entity_tile()`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Zeilen 911–924) dieselbe Kurzname-Logik (`_short_entity_name()`) verwendet wie `_tile_if_present()` für KrautControls eigene Entities:

- **Bei eigenen KrautControl-Entities (`_tile_if_present`):** Alle gehören zum selben Growbox-/Lung-Room-/Zonen-Gerät (`Growbox Andi`), dessen Name bereits in der Tab- bzw. Sektionsüberschrift steht. Hier ist das Weglassen des Gerätenamens genau richtig.
- **Bei externen Hardware-Entities (`_external_entity_tile`):** Externe Integrationen mit `has_entity_name = True` (z. B. AC Infinity UIS, Shelly, Zigbee, ESPHome, Meltem) legen die Geräteidentität im **Gerätenamen** ab (`Abluft`, `Umluft Unten`, `Umluft Oben`, `Schlafzimmerfenster`) und im Entity-Namen nur die Unterfunktion (`Einschaltstufe`, `Schalter`, `Output 1`, `Kontakt`).
- **Live-Befund:** `number.andi_growbox_exhaust_air_on_power_level` hat in Home Assistant den `friendly_name` **`"Abluft Einschaltstufe"`** (analog `Umluft Unten Einschaltstufe` und `Umluft Oben Einschaltstufe`). Durch `card["name"] = _short_entity_name(reg_entry)` wirft KrautControl das Gerätepräfix `"Abluft"` aktiv weg — bei mehreren UIS-Ports stünde sogar mehrfach identisch `"Einschaltstufe"` auf dem Dashboard. Dasselbe Problem betrifft auch Fensterkontakte und Raum-Hardware im *Lung Room*-Tab.

### Lösungsoptionen im Vergleich

1. **Option A (Empfehlung — einfach, HA-nativ & löst die Zwickmühle sauber): Eigene Entities kurz halten, bei externen Entities `card["name"]` weglassen**
   - **`_tile_if_present()` (KrautControl-eigene Entities):** Unverändert — behält `_short_entity_name()` (kein Gerätenamen-Spam).
   - **`_external_entity_tile()` (externe Hardware & Fensterkontakte):** Kein `card["name"]` setzen, sodass Home Assistants native `tile`-Card automatisch den vollständigen `friendly_name` anzeigt:
     - `number.andi_growbox_exhaust_air_on_power_level` → **`Abluft Einschaltstufe`**
     - `number.andi_growbox_lower_fan_on_power_level` → **`Umluft Unten Einschaltstufe`**
     - `light.andi_growbox_growlight` → **`Steckdose Growlight`** (bleibt kompakt, da Haupt-Entity ohne separaten Entity-Namen)
     - Fensterkontakte im Lung-Room-Tab → **`Schlafzimmer Fenster`** statt nur **`Fenster`** / **`Kontakt`**
   - **Zusatzvorteile:** Funktioniert sauber für Multi-Slots (`1..N` Umluftlüfter, Fenster, Rollos), respektiert eigene Benennungen des Nutzers und übernimmt Umbenennungen in HA sofort live ohne Dashboard-Reload.
   - **Optionaler Feinschliff (falls nötig):** Wenn ein externes Gerät ein generisches `number.*`-Icon hat (Schieberegler statt Lüfter), könnte man optional ein rollenpassendes Fallback-Icon oder (nur falls der `friendly_name` wirklich kein Gerätepräfix enthält) die Rolle ergänzen. Ein bloßes Weglassen von `card["name"]` deckt aber ~95 % aller Fälle bereits perfekt ab.

2. **Option B (Rollennamen statt Entity-Namen, z. B. „Abluft“ / „Grow-Lampe“):**
   - KrautControl kennt für 1:1-Slots die lokalisierte Rolle (`logbook.roles`), aber das skaliert schlecht bei Multi-Slots (`1..N` Umluftlüfter / Fenster / Rollos, die dann alle gleich heißen würden) und verdeckt nutzerdefinierte Gerätenamen sowie die konkrete Unter-Entity (`Einschaltstufe` vs. `Steckdose`).

3. **Option C (Hybrid: `friendly_name` + Zelt-/Raumnamen-Präfix entfernen):**
   - Wie Option A, aber falls ein Nutzer seine externen Geräte nach dem Muster `"Growbox Andi Abluft Einschaltstufe"` benannt hat, würde nur das redundante Tab-Präfix `"Growbox Andi "` entfernt.
   - Nachteil gegenüber Option A: Ein statisch berechneter `card["name"]`-String friert Umbenennungen bis zum nächsten Dashboard-Reload ein; daher ist **Option A** der sauberste Standard (und Option C höchstens ein späterer Feinschliff).

### Empfehlung

**Option A** umsetzen: `_short_entity_name()` ausschließlich für KrautControl-eigene Entities (`_tile_if_present`) nutzen und in `_external_entity_tile()` das `card["name"]`-Override entfernen, damit Home Assistant für fremde Geräte standardmäßig den `friendly_name` (`<Gerät> <Entity>`) rendert. Betrifft sowohl die Zelt-Aktoren (*Licht & Luftstrom*) als auch Fensterkontakte und Raum-Hardware im *Lung Room*-Tab.

---

## 2. Woher kennt die Integration meinen DLI ohne Lichtsensor — und sollten wir das ändern?

**Frage:**

> Woher weiß die Integration meinen DLI? Ich habe keinen Lichtsensor verbaut, dennoch wird mir ein „Tägliches Lichtintegral (DLI)“ angezeigt?

**Antwort:**

### Woher der Wert aktuell kommt

KrautControl **schätzt** den Wert aktuell blind über eine fest einprogrammierte Standard-Annahme:

1. **Sensor-Freischaltung ([`sensor.py`](../../../custom_components/kraut_control/sensor.py)):** `daily_light_integral` nutzt `capability_fn=_has_light_or_ppfd` — der Sensor wird also auch dann erstellt, wenn **kein** `ppfd_sensor`, sondern nur eine `grow_light`-Entity konfiguriert ist.
2. **Berechnung ([`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py), `integrate_dli_step`):**
   - **Mit PPFD-/Lux-Sensor:** Es wird der reale Messwert (`measured_ppfd_umol`) über die Zeit integriert.
   - **Ohne Lichtsensor:** Fallback auf **`DEFAULT_NOMINAL_PPFD_UMOL = 750,0 µmol/m²/s`** ([`const.py`](../../../custom_components/kraut_control/const.py)) × aktueller Dimmstufe (`dim_level_pct / 100`).
3. **Zusätzliche Lücke:** Das Feld `nominal_ppfd_umol` existiert zwar in [`engine/models.py`](../../../custom_components/kraut_control/engine/models.py), ist aber **nirgends im ConfigFlow oder OptionsFlow konfigurierbar** — es sind also immer pauschal `750 µmol/m²/s` (`2,70 mol/m²/h` bei 100 %). Bei einer nicht über HA dimmbaren Steckdose (wie deiner `light.andi_growbox_growlight`, auch wenn die Lampe extern auf `25 %` steht) rechnet die Engine einfach volle `750 µmol/m²/s` hoch.

### Warum das ungünstig / irreführend ist

- **Scheingenauigkeit:** Der Wert erscheint mit zwei Nachkommastellen im Dashboard-Badge, in der Telemetrie und im Field-Guide-Live-Vergleich — ohne jeden Hinweis, dass es sich um eine unkalibrierte Schätzung handelt.
- **Oft um Faktor `2–4×` daneben:** Ohne Kenntnis von Lampenleistung, Zeltfläche, Abstand und externem Dimmer führt `750 µmol/m²/s` (besonders in der Sämlingsphase) zu komplett falschen Zahlen und irreführenden Field-Guide-Vergleichen.

### Lösungsoptionen

1. **Option A (Empfehlung): DLI-Sensor nur mit echtem PPFD-/Lux-Sensor *oder* bewusst kalibriertem Referenz-PPFD**
   - `_has_light_or_ppfd` umstellen: Der Sensor wird nur angelegt, wenn entweder ein `ppfd_sensor` verknüpft ist **oder** der Nutzer in den Optionen explizit seinen gemessenen 100 %-PPFD-Wert (`nominal_ppfd_umol`, z. B. per PAR-Meter oder Photone-App auf Blätterdachhöhe) hinterlegt hat.
   - Zusätzlich ein Attribut `source: "measured" | "estimated"` am Sensor (und im UI bei Schätzung klar als geschätzt kennzeichnen).
2. **Option B (Noch strenger / minimal): DLI-Sensor ausschließlich bei vorhandenem `ppfd_sensor`**
   - Kein neues Konfigurationsfeld, 100 % echte Messdaten — verzichtet aber auf eine kalibrierte Schätzung für Nutzer mit dimmbarer LED und bekannter 100 %-PPFD-Messung.
3. **Option C (Nur „geschätzt“ dran schreiben, `750 µmol/m²/s` behalten):**
   - **Nicht empfohlen**, da eine unkalibrierte `750 µmol/m²/s`-Annahme ohne Kenntnis von Lampe und Abstand kaum Mehrwert bietet und Nutzer verunsichert.

### Empfehlung

**Option A** (oder **Option B**, falls die Optionen maximal schlank bleiben sollen): Ohne Lichtsensor und ohne explizit kalibrierten Referenz-PPFD keinen „Geister-DLI“ erzeugen.

---

## 3. AC Infinity Umluftlüfter (10 Stufen) wie bei der Abluft mit UIS-Modus-Support unterstützen

**Frage:**

> Meine AC-Infinity-Umluft wird nur als An/Aus erkannt, obwohl sie auch 10 Stufen hat. Sollten wir das unterstützen wie bei der Abluft auch?

**Antwort:**

**Ja, absolut — das lohnt sich sehr und passt perfekt zur bestehenden Engine!**

### Befund im Code & in der Live-Instanz

1. **Engine kann es längst:** [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) berechnet für Umluftlüfter bereits feingranulare Prozentwerte (Grundumluft, Nachtruhe-Cap `quiet_max_circulation_pct`, sanfte Trocknungs-Umluft `25 %`, Pflege-Drosselung, Feuchte-Boost `75 %`).
2. **Aktuelle Lücke in [`adapters/factory.py`](../../../custom_components/kraut_control/adapters/factory.py):**
   - `CONF_CIRCULATION_FANS` erlaubt im Selector ([`flow_helpers.py`](../../../custom_components/kraut_control/flows/helpers.py)) zwar schon `number.*`, aber `build_tent_adapters()` instanziiert `AcInfinityUisAdapter` aktuell **nur für `CONF_EXHAUST_FAN`** — für `CONF_CIRCULATION_FANS` wird lediglich der generische `create_entity_adapter()` aufgerufen.
   - Ohne den zugehörigen UIS-Modus (`select.*_mode`, z. B. `select.andi_growbox_lower_fan_mode` / `select.andi_growbox_upper_fan_mode`) schaltet ein bloßer `NumberActuatorAdapter` einen auf `"Off"` stehenden Port nicht ein und erkennt keinen Konflikt mit autonomen Controller-Modi (`Auto`, `VPD`, `Cycle`, `Schedule`).
   - Deshalb sind in deiner Live-Instanz aktuell wohl die Smart-Plug-`fan.*`-Entities (`fan.andi_growbox_lower_fan` / `fan.andi_growbox_upper_fan`, ohne `SET_SPEED`) verknüpft — die `setup_advisor.py` korrekt nur als **An / Aus** erkennt.
   - Zusätzlich liest [`coordinator.py`](../../../custom_components/kraut_control/coordinator/__init__.py) (Zeilen 1357–1360) bei einem `controller_mode_conflict` aktuell hart nur `CONF_EXHAUST_MODE_SELECT` aus statt der `mode_entity_id` des betroffenen Adapters.

### Saubere Architektur-Lösung (ohne Formular-Bloat bei `1..N` Lüftern)

Statt im Setup-Wizard für jeden Umluftlüfter ein eigenes manuelles `mode_select`-Dropdown hinzuzufügen, lässt sich der UIS-Modus über die Home-Assistant-**EntityRegistry automatisch erkennen** (in deiner Live-Instanz verifiziert):

1. **Auto-Discovery über `device_id` in `adapters/factory.py`:**
   - Jede AC-Infinity-UIS-Stufen-Entity (`number.*_on_power_level`, z. B. `platform == "ac_infinity"`, `device_id = ...`) teilt sich in HA dasselbe Gerät mit ihrer aktivierten Geschwister-Entity `select.*_mode` (Optionen `Off`, `On`, `Auto`, `VPD`, `Cycle`, `Schedule`, …).
   - Sobald ein `number.*`-Aktor (Abluft, Umluft `1..N`, künftig auch Grow-Licht / Befeuchter) ein solches aktiviertes Geschwister-`select.*` am selben HA-Device besitzt, instanziiert `build_tent_adapters()` **automatisch** `AcInfinityUisAdapter` mit diesem `mode_select_entity_id`.
   - Ein manuell gesetztes `CONF_EXHAUST_MODE_SELECT` behält dabei Vorrang (100 % rückwärtskompatibel für Nicht-AC-Infinity-Hubs oder getrennte Devices).
2. **Allgemeine Konflikterkennung in `coordinator.py`:**
   - `AcInfinityUisAdapter` exponiert `mode_entity_id` als Property; `coordinator.py` nutzt `adapter.mode_entity_id or act_id` für `controller_mode_conflict` — damit funktionieren Störungsmeldungen, Repairs und Manual-Hold-Tracking für **alle** UIS-Ports (Abluft + alle Umluftlüfter).
3. **Setup Advisor (`setup_advisor.py`):**
   - Zeigt bei `circulation` automatisch `controller_guard` in den Details an, sobald mindestens ein Umluftlüfter über `AcInfinityUisAdapter` läuft (analog zur Abluft).
   - Sobald du in *Reconfigure* die beiden `number.andi_growbox_*_fan_on_power_level`-Entities statt der Smart-Plug-`fan.*` verknüpfst, erkennt der Advisor sofort die 10-stufige Regelbarkeit statt „An / Aus“.

### Zusammenspiel mit Frage #1

Mit `number.*_on_power_level` für Abluft *und* beide Umluftlüfter wird der Fix aus **Frage #1** (`card["name"]` bei externen Entities weglassen) besonders wichtig — sonst stünde im Dashboard dreimal nur `"Einschaltstufe"` statt `"Abluft Einschaltstufe"`, `"Umluft Unten Einschaltstufe"` und `"Umluft Oben Einschaltstufe"`.

---

## 4. Support für oszillierende Lüfter über AC Infinity — möglich oder sinnvoll?

**Frage:**

> Support für oszillierende Lüfter über AC Infinity? Oszillation kann man aber glaube ich nicht über die AC-Infinity-API einstellen — kann also sein, dass das unmöglich ist.

**Antwort:**

**Kurzfassung: Für AC Infinity technisch tatsächlich nicht möglich — und auch markenübergreifend kaum lohnend.**

### 1. Bestätigung (Live-Instanz & AC Infinity UIS)

- **Live-Befund:** Ein Check aller `deviceSiblings` deiner AC-Infinity-Umluftgeräte (inkl. deaktivierter Entities) bestätigt: Die HA-Integration `ac_infinity` stellt **keinerlei Oszillations-Entity** bereit.
- **Technischer Grund:** Bei AC Infinity Cloudray-Lüftern wird die Oszillation lokal über die Taste am Lüfter selbst gesteuert; das UIS-Steuerprotokoll und die dahinterliegende Cloud-API liefern im Kern nur Port-Modus (`Off`/`On`/`Auto`/…) und Leistungsstufe (`0–10`).

### 2. Lohnt sich generischer `fan.oscillate`-Support (`FanEntityFeature.OSCILLATE`) für andere Marken?

Auch für andere smarte Ventilatoren mit nativem HA-`oscillate`-Attribut ist der Mehrwert in KrautControl gering:

- In Vegi und Blüte bleibt die Oszillation ohnehin **dauerhaft an** (verhindert Windbrand auf einzelnen Blättern und durchmischt das Blätterdach gleichmäßig).
- In der **Trocknung (`60/60`)** richtet man den Lüfter ohnehin indirekt gegen Boden/Zeltwand und drosselt ihn über `drying_circulation_pct` (`25 %`).
- Ein automatisches Abschalten der Oszillation (z. B. in der Nachtruhe) birgt sogar das Risiko, dass der Lüfter in einem ungünstigen Winkel stehenbleibt und dauerhaft direkt auf eine Blüte bläst.

### Fazit

Kein Kandidat für `IDEAS.md`: Oszillation bleibt schlicht mechanisch eingeschaltet; der echte Regelungsgewinn bei AC Infinity Cloudray liegt in der **10-Stufen-UIS-Unterstützung aus Frage #3**.

---

## 5. Zusammengehörige Entities im Dashboard immer nebeneinander darstellen (z. B. Min/Max Abluft & Min/Max Umluft)

**Frage:**

> Im Dashboard sollten zusammengehörige Entities immer nebeneinander stehen, z. B. bei `docs/images/screenshots/dashboard-tent-dark.png` sollte „Min/Max Exhaust“ nebeneinander dargestellt werden und auch „Min/Max Circ“ nebeneinander.

**Antwort:**

**Absolut richtig — das ist ein klarer, systemischer Grid-Alignment-Bug in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py).**

### Ursache im Screenshot (`dashboard-tent-dark.png`) und weitere betroffene Stellen

In Home Assistants 12-Spalten-`sections`-Grid fließt jedes `6`-Spalten-Tile direkt hinter das vorherige. Sobald **vor einem `6+6`-Paar** eine ungerade Anzahl `6`-Spalten-Tiles steht, verschiebt sich das gesamte restliche Raster um eine halbe Zeile:

1. **Licht & Luftstrom (`_build_lighting_and_airflow_section`, Zeilen 1419–1505):**
   - `max_light_intensity` steht mit `columns=6` allein → zieht `min_exhaust_speed` neben sich und zerreißt **`Min/Max Abluft`**, **`Min/Max Umluft`** und die **Schalter-Zeile** (`Quiet hours` / `Auto-tending` / `Tending dim`).
   - **Versteckter 2. Fall:** Fehlt die dimmbare Lampe (`light_intensity_mode` + `max_light_intensity` existieren nicht) und es sind z. B. 3 oder 5 externe Aktoren verknüpft, rutscht `Min exhaust` direkt neben den letzten externen Aktor.
2. **Lung Room — Raum-Hardware & Feintuning (`_build_lung_rooms_view`, Zeilen 1058–1105):**
   - Gleiches Muster für **`Min/Max Temp.`** und **`Min/Max Lüftung`** (im Code ist `lung_room_max_rh` zwar bereits auf `columns="full"` gesetzt, im aktuellen Screenshot `dashboard-lung-room-dark.png` aber noch ungerade mit 6 Spalten sichtbar — nach einem Fix unbedingt Screenshots neu erzeugen).
3. **Durchgang & Energie (`_build_run_telemetry_section`, Zeilen 1735–1839):**
   - **`Phasentag` + `Durchgangstag`** (Paar), dazwischen optional `DLI` + `Taupunkt` + `Stabilität` (= 3 Karten → ungerade!) → zerreißt **`Energie (Run)` + `Gesamtenergie`** und schiebt ggf. den Action-Button *Grow abschließen* direkt neben *Stromkosten*.
4. **Bewässerung (`_build_irrigation_section`, Zeilen 1565–1675):**
   - Je nachdem, ob `soil_moisture` aktiv ist, können **`EC` + `pH`** in getrennte Zeilen rutschen.
5. **Cockpit (`_build_cockpit_section`, Zeilen 1143–1303):**
   - Fehlt ein Grow-Licht (z. B. reines Trocknungszelt), steht `Pause (30m)` allein mit `columns=6` statt `columns="full"`.

### Empfohlene strukturelle Lösung

Statt manuell einzelne `columns`-Werte zu flicken, führen wir in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) eine **explizite Zeilen-/Paar-Ausrichtung** ein:

1. **Semantische Paare & Singletons definieren (`_pack_tile_groups` Helper):**
   - Zusammengehörige Paare immer gemeinsam platzieren (`6 + 6`, oder `"full"` falls nur eine Hälfte existiert):
     - `(min_exhaust_speed, max_exhaust_speed)`
     - `(min_circulation_speed, max_circulation_speed)`
     - `(auto_tending_enabled, inspection_dim_enabled)` (und `quiet_hours_enabled` davor als `"full"`, wenn alle 3 da sind)
     - `(lung_room_min_temp, lung_room_max_temp)` und `(lung_room_min_ventilation, lung_room_max_ventilation)`
     - `(reservoir_ec, reservoir_ph)`
     - `(phase_day, run_day)`, `(run_energy, lifetime_energy)`, `(btn_finish_*, btn_start_new)`
   - Singletons ohne Gegenstück (`max_light_intensity`, `lung_room_max_rh`, einzelnes `maintenance_pause`, einzelnes `run_electricity_cost`) erhalten automatisch `columns="full"`.
2. **Saubere Zeilengrenze nach variablen Blöcken:**
   - Vor einem Paar-Block darf der Spalten-Offset nie bei `6` stehen: Entweder erhält das letzte ungerade Tile eines variablen Blocks (z. B. externe Aktoren, Telemetrie-Trio) `columns="full"`, oder eine kompakte `heading_style: "subtitle"`-Zwischenüberschrift (12 Spalten) trennt z. B. *Hardware* von *Limits & Steuerung* bzw. *Telemetrie* von *Durchgangs-Aktionen*.
3. **Automatischer Grid-Alignment-Test in `pytest`:**
   - Ein deterministischer Test läuft über alle generierten Sektionen (mit/ohne Dimmer, ungerade Aktorzahlen, mit/ohne DLI/Energie) und prüft, dass jedes definierte Paar am Spalten-Offset `0` + `6` derselben Zeile landet.
4. **Kleiner Nebenfund aus den Screenshots:**
   - In `dashboard.py` steht `{"type": "numeric-input", "style": "box"}` — HA kennt dort aber nur `"buttons"` oder `"slider"` (weshalb `"box"` still auf Slider zurückfällt). Beim Dashboard-Feinschliff direkt bereinigen (`"buttons"` oder explizit `"slider"`).

---

## 6. Dashboard modularisieren, damit z. B. Phasen-Tipps oder einzelne Sektionen in eigenen Dashboards nutzbar sind — gute Idee?

**Frage:**

> Sollten wir das Dashboard modularisieren, damit man z. B. Phasen-Tipps auch in eigenen Dashboards verwenden kann?

**Antwort:**

**Ja, eine sehr starke Idee — vor allem für erfahrene Home-Assistant-Nutzer, die ein eigenes zentrales Dashboard pflegen.** Und sie lässt sich ohne JS-Bloat sehr sauber auf der bestehenden „Thin-JS / Fat-Python“-Architektur aufbauen.

### Aktuelle Einschränkung

- Bisher registriert [`frontend/bundle/kraut-control-strategy.js`](../../../custom_components/kraut_control/frontend/bundle/kraut-control-strategy.js) nur eine **Dashboard-Strategy** (`ll-strategy-dashboard-kraut-control`) für das gesamte Sidebar-Dashboard.
- Die **Phasen-Tipps** (`_build_field_guide_tip_section` / `build_phase_tip_markdown`) werden nur statisch beim Laden des KrautControl-Dashboards als `markdown`-Card erzeugt. Kopiert man das YAML über `export_dashboard_yaml` in ein eigenes Dashboard, friert der Text ein und aktualisiert sich bei einem Phasenwechsel nicht mehr.
- Auch `custom:kraut-control-field-guide-card` erwartet derzeit die große, in Python generierte Config (`tent_contexts`, `setup_advisor`, `phases`, `substrates`) und ist nicht im HA-Karten-Picker (`window.customCards`) registriert.

### Empfohlene 2-Stufen-Architektur (100 % HA-nativ, kein Recorder-Bloat)

1. **Stufe 1 (`S` — größter Hebel): Lovelace *Section-Strategy* & *View-Strategy* (`custom:kraut-control`)**
   - Home Assistant unterstützt neben Dashboard-Strategies nativ **Section-Strategies** (`ll-strategy-section-kraut-control`, für einzelne Sektionen in beliebigen `sections`-Dashboards) und **View-Strategies** (`ll-strategy-view-kraut-control`, für einzelne Tabs im eigenen Haupt-Dashboard).
   - Weil [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) bereits sauber in modulare Builder zerlegt ist (`_build_cockpit_section`, `_build_canopy_physics_section`, `_build_lighting_and_airflow_section`, `_build_lung_room_summary_section`, `_build_irrigation_section`, `_build_drying_and_curing_section`, `_build_run_telemetry_section`, `_build_field_guide_tip_section`, `_build_activity_log_section`), reichen ~`30 Zeilen` JS + optionale WebSocket-Parameter (`view`, `section`, `growbox`):

     ```yaml
     strategy:
       type: custom:kraut-control
       growbox: Growbox Andi        # optional bei 1 Zelt
       section: phase_tip           # cockpit | canopy | light_airflow | lung_room | irrigation | drying_curing | telemetry | phase_tip | activity
     ```

   - **Vorteil:** Null doppelter Code; alle bestehenden nativen HA-Karten (Tiles, Gauge, Sparklines, Logbook, Phasen-Tipp) sind sofort als fertige Bausteine im eigenen Dashboard nutzbar und bleiben aktuell.

2. **Stufe 2 (`S`–`M` — für einzelne Karten & HA-Karten-Picker): Selbst-hydrierende Custom Cards**
   - **`custom:kraut-control-phase-tip-card`:** Schlanke Einzelkarte (~`60–80 Zeilen` JS), die per WebSocket (`kraut_control/phase_tip`) den aktuellen Phasen-Tipp inkl. Zielwert-Abweichungen holt und bei Änderung der `growth_phase`-Entity live neu lädt — perfekt, wenn man den Tipp innerhalb einer *eigenen* Sektion platzieren will.
   - **Zero-Config-Hydrierung für `custom:kraut-control-field-guide-card`:** Wenn der Nutzer einfach nur `type: custom:kraut-control-field-guide-card` (optional mit `initial_tab: calculators | diagnostics | targets | setup | chapters`) in sein Dashboard setzt, lädt die Card ihre fehlende Python-Config automatisch per WebSocket nach.
   - Beide Cards über `window.customCards` im visuellen HA-Karten-Picker sichtbar machen.

### Bewusst vermeiden

- **Keinen Text-/Markdown-Sensor für Phasen-Tipps anlegen** (255-Zeichen-Limit + unnötiger Recorder-Bloat; widerspricht Invariant #5).
- **Keine eigenen JS-Nachbauten** für Cockpit/Klima/Abluft — dafür bleibt die Section-Strategy auf Basis nativer HA-Cards der beste Weg.

---

## 7. Dashboard-Status-Kachel: Technische Strings & Entity-IDs, falsches „Optimal“ bei 46 % rF im Sämling und widersprüchliche rote/grüne Icon-Farbe

**Frage:**

> Dashboard: Warum sind hier „technische“ Strings (`vpd_and_climate_in_target_band`) und Entity-IDs (`light.andi_growbox_growlight`) auf dem Dashboard? Und warum ist der Regler-Status „Optimal“, wenn meine Luftfeuchte beim Sämling nur 46 % ist? Und warum hat das Icon trotz identischem Status manchmal grüne und manchmal rote Farbe?

**Antwort:**

Alle drei Beobachtungen treffen **echte Bugs** im Zusammenspiel aus `engine/controller.py`, `sensor.py` und `frontend/dashboard.py`:

### 1. Warum technische Strings & rohe Entity-IDs erscheinen

- **Fehlende Übersetzungen für Headline-`reason_key`s:**
  [`sensor.py`](../../../custom_components/kraut_control/sensor.py) übersetzt `status_reason` per `t_or(lang, f"logbook.reasons.{reason_key}", reason_key)`. Die Keys aus `_resolve_headline_status()` in [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) (u. a. `vpd_and_climate_in_target_band`, `mold_ceiling_guard`, `active_cooling_engaged`, `active_heating_engaged`, `pre_lights_off_moisture_purge`, `lung_room_window_open`, `manual_actuator_hold_active`, `appliance_tank_likely_empty`) fehlen aber in `locale/{de,en}.json` → Fallback gibt den rohen Python-Key aus. Dasselbe gilt für rohe `fault_reasons` auf der Ausfall-Kachel.
- **Rohe Entity-IDs bei Manual Override:**
  [`sensor.py`](../../../custom_components/kraut_control/sensor.py) schreibt rohe `actuator_id`s (`light.andi_growbox_growlight`) in `manual_override_actuators`, und [`dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) zeigt genau dieses Attribut direkt als `state_content` an.
- **Fix:**
  - Alle `reason_key`s und `fault_reasons` vollständig in `locale/{de,en}.json` pflegen **+ Pytest-Guard**, der künftig jeden unübersetzten Key fehlschlagen lässt.
  - Ein eigenes menschenlesbares Attribut (z. B. `manual_override_names` mit `friendly_name`s wie `Steckdose Growlight`) für die Dashboard-Kachel verwenden, während `manual_override_actuators` die stabilen Entity-IDs für Automationen behält.

### 2. Warum „Optimal“ angezeigt wird, obwohl die Sämlings-rF nur 46 % beträgt

- **Logik-Bug in `_resolve_headline_status()` ([`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py), Zeilen 1324–1331 & 1638–1740):**
  Der Status wird aktuell nur danach bestimmt, ob gerade ein **Aktor** aktiv regelt (`want_hum = has_hum and (...)`, `want_heater = has_heater and (...)`, `want_cooler = has_cooler and (...)`).
- Ohne Luftbefeuchter (`has_hum = False`) ist `want_hum` immer `False` — also fällt die Funktion in den Default-Return `ControllerStatus.OPTIMAL` mit `"vpd_and_climate_in_target_band"`, **selbst wenn rF (`46 %`) und VPD deutlich außerhalb des Sämlings-Zielbands liegen**! (Die Engine kennt den ungedeckten Bedarf sogar bereits direkt darunter in `unmet_flags`, nutzt ihn aber nicht für den Status.)
- **Fix:**
  - `ControllerStatus.OPTIMAL` nur noch zurückgeben, wenn Temperatur, rF und Blatt-VPD tatsächlich im Zielband liegen.
  - Bei ungedecktem Bedarf ohne wirksame Hardware einen ehrlichen Status wie **`out_of_range`** (z. B. *„Außerhalb Zielband · Zu trocken (kein Befeuchter)“*, *„Zu kalt (keine Heizung)“*, *„Zu warm (Kühlgrenze erreicht)“*) setzen.

### 3. Warum das Icon trotz identischem Status einmal grün und einmal rot ist

- **Doppelter Design-Bug in [`_entry_status_color_and_content()`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Zeilen 737–771):**
  1. Die Funktion übersteuert `color = "green"` auf `"red"`, sobald parallel `device_fault_reasons`, `condensation_risk` oder `rF > max_rh` aktiv ist — obwohl der Status selbst weiter `Optimal` lautet (*rotes Häkchen + „Optimal“*).
  2. Noch gravierender: `card["color"]` und `card["state_content"]` werden in Python **einmalig beim Laden der Dashboard-View** statisch eingefroren. Wird die Seite in einem Moment geladen, in dem kurz ein Fehler aktiv war, bleibt die Kachel rot, selbst wenn der Status längst wieder normal ist — bis zum nächsten kompletten Browser-Reload. (Dasselbe Einfrieren passiert bei `state_content` nach Ende eines `manual_override`.)
- **Fix (100 % echtzeitfähig ohne Custom-JS):**
  - Keine stille Rot-Übersteuerung auf „Optimal“ (für `device_fault` / `condensation_risk` erscheinen ohnehin eigene rote Alert-Kacheln direkt darüber).
  - Statt einer einzigen statisch eingefärbten Kachel mehrere schlanke **`visibility`-Varianten** der Status-Kachel erzeugen (z. B. Grün für `optimal`, Blau/Cyan für aktive Klimaregelung / `advisor_observing`, Amber für `out_of_range` / `paused_*` / `manual_override` / `inspection_light`, Rot für `emergency_*` / `fault_*`, Grau für `standby`) — mit jeweils passendem `state_content` (`manual_override_names` bei `manual_override`, `advisor_recommendation` bei `advisor`, `status_reason` sonst). Home Assistant schaltet Farbe und Untertitel dann **sofort live im Browser** um.

---

## 8. Lung-Room- und andere Subentry-Setups in einklappbare Dropdown-Sections unterteilen — sinnvoll?

**Frage:**

> Das Lung-Room-Setup und andere Setups sind mittlerweile ziemlich groß. Denkst du, es sollte auch aufgeteilt oder in Dropdown-Sections unterteilt werden, so wie z. B. „Schlafzimmer-Nachtruhe“ in den Growbox-Optionen?

**Antwort:**

**Ja, absolut — das ist eine sehr sinnvolle UX-Verbesserung!** Während `config_flow.py` und `options_flow.py` in `v0.10.0` bereits sauber auf einklappbare `section(...)`-Blöcke umgestellt wurden, sind die Subentry-Formulare in [`flow_helpers.py`](../../../custom_components/kraut_control/flows/helpers.py) noch lange flache Listen.

### Bestandsaufnahme aller Formulare

- **Bereits schlank / gut gegliedert:** Setup-Wizard Schritte 1–3 (`6` / `5+2 Sections` / `5`), Optionen *Tuning* (`4–5` + `3 Sections`), *Kamera* (`6`), *Durchgang verwalten* (`4`/`3`), *Zusatzsensoren* (`8` + `1 Section`), Subentry *Curing-Glas* (`4`).
- **Aktuell zu lang (0 Sections):**
  1. **Lung Room (`build_lung_room_schema`):** **`17` flache Felder** am Stück.
  2. **Bewässerungszone (`build_irrigation_zone_schema`):** **`14` flache Felder** am Stück.
  3. **Eigenes Phasen-Rezept (`build_phase_recipe_schema`):** **`12` flache Zahlenfelder** am Stück.

### Empfohlenes Muster: Einklappbare `section(...)`-Blöcke statt mehr Wizard-Schritte

- **Warum Sections besser sind als zusätzliche Schritte:** Beim Bearbeiten bestehender Subentries sieht man auf einer Seite sofort alle Themenbereiche, klappt gezielt die eine gesuchte Gruppe auf und speichert mit einem Klick (kein Durchklicken durch 3 Schritte). Beim Speichern werden die Keys wie im OptionsFlow wieder flach in `subentry.data` gemergt → **100 % rückwärtskompatibel ohne Migration**.

### Konkreter Zuschnitt

1. **Lung Room (`3` Kernfelder + `3` Sections):**
   - **Oben (immer sichtbar):** Raumname, Raum-Temperatursensoren, Raum-Feuchtesensoren.
   - **Section 1 — *Raumlüftung (KWL) & Fensterkontakte* (`collapsed` wenn leer):** `room_ventilation_entity`, `room_extract_fan`, `window_sensors`, `window_open_delay_seconds`.
   - **Section 2 — *Raum-Klimageräte & Beschattung* (`collapsed` wenn leer):** `room_dehumidifier`, `room_humidifier`, `room_climate`, `shading_covers`.
   - **Section 3 — *Komfort-, Schimmel- & Lüftungsgrenzen* (`collapsed` wenn Standardwerte aktiv):** `max_room_rh_pct`, `min_room_temp_c`, `max_room_temp_c`, `min_room_ventilation_pct`, `max_room_ventilation_pct`, `standby_release_policy`.
2. **Bewässerungszone (`5` Kernfelder + `2` Sections):**
   - **Oben (immer sichtbar):** Zonenname, Pumpe/Ventil, Substrat, Bewässerungsmodus, Bodenfeuchte-Sensor.
   - **Section 1 — *Zeitplan & Flutschutz-Watchdogs* (`collapsed` bei Defaults):** `interval_hours`, `pulse_seconds`, `max_pulse_watchdog_seconds`, `daily_max_seconds`.
   - **Section 2 — *Tank-, Pumpen- & Nährlösungs-Sensoren* (`collapsed` wenn leer):** `reservoir_empty_sensor`, `pump_power_sensor`, `ec_sensor`, `ph_sensor`, `water_temp_sensor`.
3. **Phasen-Rezept (`4` Kernfelder + `2` visuell gruppierte Sections):**
   - **Oben:** Rezeptname, Basis-Phase, Photoperiode, Lichtintensität.
   - **Section 1 — *Temperaturen (Tag & Nacht)*** + **Section 2 — *Luftfeuchte & Blatt-VPD*** (hier eher `collapsed: False`, da die Werte beim Anlegen aktiv ausgefüllt werden, aber optisch sauber gegliedert).

---

## 9. Grafische 24h-Lichtzyklus-Anzeige im Dashboard (aktuelle Position + nächster Schaltzeitpunkt) — gute Idee?

**Frage:**

> Idee: Wir fügen im Dashboard eine schöne grafische Anzeige hinzu, wo im Lichtzyklus wir uns gerade befinden (z. B. Licht von 10–22 Uhr, und dann die derzeitige Uhrzeit markieren), mit nächstem Schaltzeitpunkt falls zutreffend und solchen Dingen. Wie findest du das?

**Antwort:**

**Sehr starke Idee — hoher Alltagsnutzen und visuell ein echtes Highlight fürs Cockpit!**

### Warum das eine echte Lücke schließt

Aktuell sieht man auf dem gesamten Dashboard nirgends, von wann bis wann die Lichtphase läuft, wann der nächste Schaltzeitpunkt ist oder wann die geschützte Blüte-Dunkelphase startet (extrem hilfreich vor dem Öffnen des Zelts zum Gießen/Pflegen). Man müsste dafür heute extra *Reconfigure → Schritt 2* öffnen.

### Wie die Anzeige ideal aussieht (kompakter 24h-SVG-Balken)

Eine schlanke, zero-dependency Inline-SVG-Custom-Card (`custom:kraut-control-light-cycle-card`, im selben Light-/Dark-Mode-Stil wie die `v0.10.1` Field-Guide-Charts) in der Sektion **Licht & Luftstrom** (`columns="full"`, ca. 2 Grid-Zeilen hoch):

- **24h-Zeitleiste (`00:00–24:00`):**
  - Klares **Licht-** (warmes Amber/Gold) vs. **Dunkel-Segment** (dunkles Indigo/Blau) — inklusive sauberer Darstellung von **Über-Mitternacht-Zyklen** (z. B. `20:00–08:00` im Sommer).
  - **Live-Zeitmarker** für die aktuelle Uhrzeit (wandert im Browser automatisch mit).
  - **Feindetails direkt im Balken:** Sanfter Verlauf für Sonnenauf-/untergangs-Rampen (bei dimmbarer Lampe), dezente Markierung für *Pre-Dark-Purge* (letzte `20 Min.` vor Licht-aus) und optionale Markierung der **Nachtruhe (`quiet_hours`)**, falls aktiv.
- **Kompakte Status-/Countdown-Zeile:**
  - Z. B. *„Tagphase (`12/12`) · Licht aus um `22:00` (in `10 h 35 min`)“* bzw. in der Blüte-Dunkelphase mit Schutz-Hinweis *„Dunkelphase geschützt · Licht an um `10:00` (in `4 h 12 min`)“*.
  - Sonderfälle sauber abgefangen: `0/24` in Trocknung/Curing (*„Dauerhaft dunkel — kein Schaltzeitpunkt“*) und `24/0` bei Autoflowern (*„Dauerlicht `24/0`“*).

### Saubere technische Umsetzung

1. **Exakter nächster Schaltzeitpunkt aus der Engine:** [`evaluate_photoperiod_window()`](../../../custom_components/kraut_control/engine/photoperiod.py) berechnet `minutes_until_transition` bereits DST-sicher — ideal als optionaler `SensorDeviceClass.TIMESTAMP`-Sensor `next_light_transition` (oder Attribut an `status`, ändert sich nur `2×/Tag` → minimaler Recorder-Fußabdruck und gleichzeitig nützlich für eigene HA-Automationen wie *„30 Min. vor Licht-aus erinnern“*).
2. **Modular wiederverwendbar (passend zu Frage #6):** Über `window.customCards` registriert, lässt sich die Lichtzyklus-Card auch einzeln in eigenen Dashboards einbetten.
3. **Capability-Gating:** Nur anzeigen, wenn eine Grow-Lampe konfiguriert ist (oder in aktiven Lichtphasen).

---

## 10. Gesamtübersicht aller geregelten Geräte (Was tun sie gerade & warum?) inkl. temporärer Exklusion pro Gerät — gute Idee?

**Frage:**

> Idee: Wir fügen irgendwo im Dashboard eine Gesamtübersicht aller geregelten Geräte ein — was sie gerade tun und warum — mit der Möglichkeit, Geräte temporär aus der Steuerung zu exkludieren. Wie findest du das?

**Antwort:**

**Hervorragende Idee — macht aus KrautControl einen echten „Glaskasten statt Blackbox“ und löst ein häufiges Alltagsproblem!**

### Warum das perfekt zur bestehenden Architektur passt

1. **Alle Daten existieren bereits in der Engine:** Jeder Tick erzeugt in [`TickResult.commands`](../../../custom_components/kraut_control/engine/models.py) und `RoomArbitrationResult.commands` pro Aktor bereits exakt `turn_on`, `level_pct`, `priority` (`P0`–`P4`) und `reason_key` — und in `snapshot.actuators` liegen Ist-Zustand und `manual_hold_until`. Bisher sieht man historisch zwar das `Activity`-Log, aber nirgends den **Live-Status + Grund pro Gerät** auf einen Blick.
2. **Feingranulare Kontrolle pro Gerät:** Bisher gibt es nur die globale *Wartungspause* (pausiert das ganze Zelt) oder den starren *Manual Hold* (30 Min. nach manuellem Eingriff). Mit einer gezielten Exklusion pro Gerät (z. B. *30 Min.*, *2 h*, *24 h*, *Bis auf Widerruf* + *Wieder aktivieren*) lassen sich typische Alltagsszenarien sauber lösen (z. B. einen zweiten Umluftlüfter im Sämlingsstadium pausieren, die KWL eine Nacht lang manuell lassen oder ein defektes Gerät auskoppeln, ohne den restlichen Autopiloten abzuschalten).

### Empfohlene Architektur (ohne Entity-Spam)

- **Kein Entity-Bloat:** Keine eigenen Switch-/Timer-Entities pro Aktor anlegen.
- **Backend (`store.py` + `coordinator.py` + `services.py`):**
  - Persistierte `excluded_actuators: dict[str, datetime | None]` (`None` = bis auf Widerruf, sonst UTC-Ablaufzeit) in `StoredGrowboxState` (`STORAGE_MINOR_VERSION`-Bump) → überlebt Home-Assistant-Neustarts sauber.
  - Eine gemeinsame **Service-Action** (`kraut_control.set_actuator_exclusion`) + WebSocket-Endpunkt (`kraut_control/actuator_overview`) — damit auch in eigenen HA-Automationen nutzbar.
  - Integriert sich nahtlos in das bestehende [`ManualOverrideTracker`](../../../custom_components/kraut_control/adapters/override.py)-Modell und wird über *Autopilot fortsetzen* optional wieder aufgehoben.
- **Frontend (`custom:kraut-control-actuators-card`):**
  - Kompakte Zero-Build-Card (auch modular für eigene Dashboards nach Frage #6), die pro Gerät zeigt:
    - **Gerätename & Rolle** (mit Tap → nativer HA-`more-info`-Dialog des Geräts)
    - **Ist-Zustand & Soll-Kommando** (z. B. `Stufe 2 (20 %)` → Ziel `25 %`)
    - **Übersetzter Grund + Prioritäts-Badge** (`P3 · Grundabluft`, `P1 · Schimmelschutz`, `P4 · Nachtruhe`)
    - **Steuerungsstatus & 1-Klick-Aktion:** Aktiv → *Pausieren (30m / 2h / 24h / Manuell)*; bei aktivem Manual Hold oder Exklusion: Restzeit-Badge + *Aktivieren*.

### Sicherheits-Leitplanken

- **Routine (`P2`–`P4`) komplett aussetzen**, solange ein Gerät exkludiert ist.
- **`P0`-Notabschaltungen (Wasserleck, `>= 43 °C` Übertemperatur) bleiben scharf** (analog zum *Advisor*-Modus, mit klarem Hinweis in der UI), damit eine vergessene Exklusion nie den Basis-Schutz aushebelt.
- **Sichtbarkeit gegen Vergessen:** Aktive Exklusionen klar farblich (Amber) kennzeichnen (und im Cockpit sichtbar halten, ähnlich wie beim aktiven Manual Hold).

---

## 11. Kann man Grow-Reports auch zwischendrin (während eines laufenden Durchgangs) herunterladen?

**Frage:**

> Nach einem Grow können ja Reports erstellt werden — kann man die auch zwischendrin runterladen?

**Antwort:**

**Technisch ja (Zwischenberichte werden bereits voll unterstützt) — aber bisher fehlt noch ein bequemer 1-Klick-Browser-Download direkt im Dashboard.**

### Was heute schon funktioniert

Über die Service-Action **`kraut_control.export_run_data`** ([`services.yaml`](../../../custom_components/kraut_control/services.yaml) / [`export.py`](../../../custom_components/kraut_control/export.py)) lässt sich jederzeit mitten im Grow ein Zwischenbericht erzeugen:

- **`run_selection: current`** exportiert den **aktuell laufenden Durchgang** inkl. `status: "active"`, bisherigen Phasentagen, Energie/Stromkosten, Stabilitätswert, Recorder-Langzeitstatistiken bis zum aktuellen Zeitpunkt, Setup-Advisor-Matrix und bisherigen Snapshots/Timelapse. (Alternativ `latest`, `all` oder eine gezielte `run_id`.)
- **Formate:** `markdown`, `json` oder `csv`.
- **Ausgabe:** Entweder direkt als Action-Response (unter *Entwicklerwerkzeuge → Aktionen*) oder mit `save_to_file: true` auf dem Server unter `<config>/kraut_control_exports/`.

### Aktuelle UX-Lücke

- Im Dashboard gibt es aktuell **keinen** Download-Button — und Dateien unter `<config>/kraut_control_exports/` lassen sich ohne SSH/Samba/File-Editor nicht direkt im Browser herunterladen.

### Empfohlene Verbesserung (`S` — sehr sauber & ohne Sicherheitsrisiko)

- **1-Klick-„Bericht herunterladen“-Button im Dashboard** (z. B. in *Durchgang & Energie* oder im *Mein Setup*-Tab, mit Formatwahl `Markdown` / `JSON` / `CSV` und *Aktueller Durchgang* / *Alle Durchgänge*):
  - Ruft über die bestehende, authentifizierte HA-Session direkt `kraut_control.export_run_data` (mit `return_response`) auf und startet per `Blob` + `<a download="..."/>` sofort den Browser-Download.
  - **Vorteil:** Nutzt zu 100 % die bestehende `export.py`-Logik, funktioniert für laufende **und** abgeschlossene Runs, und legt keine ungeschützten Dateien in `/local/` (`www/`) ab.

---

## 12. Im Kraut-Guide gibt es einen Button „Live-Zeltwerte laden“ — warum nicht automatisch live laden und den Button entfernen?

**Frage:**

> Im Kraut-Praxis-Guide ist ein Button „Live-Zeltwerte laden“. Diese sollten jedoch immer geladen sein und automatisch refreshen — dann können wir den Button entfernen. Oder verstehe ich da was falsch?

**Antwort:**

**Du hast im Kern völlig recht — mit einem kleinen aber wichtigen Detail für den *Was-wäre-wenn*-Simulator!**

### Was der Button aktuell macht (und warum er irritiert)

- In den Tabs **Diagnose** und **Zielwerte** werden die Live-Zeltwerte bereits **automatisch geladen und live aktualisiert** (dort gibt es den Button nicht).
- Der Button `⚡ Live-Zeltwerte laden` sitzt ausschließlich im Tab **Rechner** ([`frontend/src/field_guide/tabs/calculators.ts`](../../../frontend/src/field_guide/tabs/calculators.ts) & [`field-guide-card.ts`](../../../frontend/src/cards/field-guide-card.ts)):
  - Aktuell starten die Schieberegler der 4 Rechner (PPFD↔DLI, Blatt-VPD/Taupunkt, Nacht-Spike, EC/RO-Mix) beim Öffnen mit **festen Beispielwerten** (`24,5 °C`, `52 % rF`, `750 PPFD`, `12 h`, `21 °C / 48 %` Raum) statt direkt mit deinen echten Live-Zeltwerten. Erst ein Klick auf den Button übernimmt die Live-Werte in die Slider.
- **Warum blindes Dauer-Auto-Refresh auf den Slidern aber auch stören würde:**
  - Die Rechner sind interaktive **Was-wäre-wenn-Simulatoren** (z. B. *„Wie verändert sich mein VPD, wenn ich die Temperatur auf 27 °C anhebe?“*). Würde jeder eingehende Sensor-Tick (alle 30 s) die Slider blind überschreiben, würden deine gerade ausprobierten Szenarien ständig zurückschnappen.

### Die optimale Lösung (kombiniert beides sauber)

1. **Standardmäßig immer Live & automatisch aktualisiert (`_calcDirty = false`):**
   - Beim Öffnen des *Rechner*-Tabs **und** beim Umschalten auf ein anderes Zelt (Multi-Tent) werden die Slider automatisch mit den echten Live-Zelt- und Lung-Room-Werten initialisiert und aktualisieren sich live mit `hass`, solange kein Slider manuell verschoben wurde.
   - **Im normalen Live-Zustand gibt es gar keinen Button** — die Oberfläche bleibt komplett aufgeräumt.
2. **Kontextueller Reset-Button erst nach manuellem Spielen (`_calcDirty = true`):**
   - Erst sobald der Nutzer tatsächlich einen Schieberegler bewegt, stoppt das Live-Nachziehen für die Slider (damit nichts wegspringt) und es erscheint dezent **„↺ Auf Live-Werte zurücksetzen“** — ein Klick schaltet wieder zurück in den automatischen Live-Sync.

---

## 13. „Mein Setup“ im Praxis-Guide ausbauen: Tier-Liste für Regelungsstufen & Bewertung der Subsysteme nach Wichtigkeit

**Frage:**

> Das „Mein Setup“ im Praxis-Guide sollte ausgebaut werden:
>
> - An/Aus, Stufenlos dimmbar, Nicht vorhanden und was es sonst noch gibt in eine Art „Tier-Liste“ unterteilen
> - In der Tabelle die Subsysteme nach Wichtigkeit bewerten
>
> Kannst du dir ein System für so etwas überlegen?

**Antwort:**

**Sehr gute Idee — aktuell wirken in [`setup_advisor.py`](../../../custom_components/kraut_control/setup_advisor.py) alle 10 Subsysteme gleich wichtig (z. B. wirkt fehlende Kühlung/Heizung wie ein Mangel, und im Trocknungszelt steht „Beleuchtung: Nicht vorhanden“). Ein klares 2-Achsen-System löst das sehr elegant — ohne künstlichen Kaufzwang.**

### Achse 1: Regelungs-Tier-Liste (`T0`–`T4` + kompakte Legende in der Card)

| Tier | Stufe / Badge | Bedeutung | Beispiele |
| :---: | --- | --- | --- |
| **`T0`** | **Nicht vorhanden** (`—`) | Kein Gerät/Sensor verknüpft | Optional oder nicht verbaut |
| **`T1`** | **Nur Messung** (`Passiv`) | Liest Live-Werte & warnt, regelt nicht aktiv | Zelt-/Raumsensoren, Leck-/Türkontakt, EC/pH, Kamera |
| **`T2`** | **An / Aus** (`Basis`) | Automatisches Schalten per Relais/Steckdose | LED am Smart-Plug, AC-Lüfter, Kompressor-Entfeuchter, Intervall-Pumpe |
| **`T3`** | **Mehrstufig** (`Fortgeschritten`) | Diskrete Leistungsstufen / Presets | Stufentrafo, mehrstufige KWL (Meltem), 10-Stufen-AC-Infinity-UIS |
| **`T4`** | **Stufenlos / Regelkreis** (`Optimal`) | Präzise Modulation oder Sensor-Feedback-Loop | `0–10 V`/PWM-LED (+ PPFD-Loop), EC-Abluft (PI), Pulse-&-Soak-VWC, Zielwert-Klima |

*(Wichtig: Bei **Sicherheit & Sensoren** ist „Nur Messung“ kein Defizit — dort besser den Abdeckungsgrad anzeigen, z. B. Basis-Klima vs. + Sicherheit `Leck P0`/`Türkontakt` vs. + Telemetrie `PPFD`/`IR-Blatt`/`Leistung`.)*

### Achse 2: Wichtigkeit der Subsysteme (sortiert & kontextabhängig nach Phase)

Die Tabelle erhält eine eigene **Wichtigkeits-Spalte** (und wird danach gruppiert/sortiert):

1. **★ Kern (Pflicht):** Beleuchtung, Abluft (inkl. AKF), Umluft, Klima- & Sicherheits-Sensoren *(im Trocknungs-/Curing-Zelt: Beleuchtung & Bewässerung automatisch als **Nicht benötigt** markieren statt „Nicht vorhanden“!)*.
2. **● Hoch (Empfohlen):** Lung Room (mind. Raumsensoren für `g/m³`-Check), Entfeuchtung (besonders späte Blüte / Trocknung).
3. **◐ Bedarf (Situativ — raumabhängig):** Befeuchtung, Heizung, Kühlung / Beschattung.
4. **○ Komfort (Optional):** Automatische Bewässerung *(sobald mindestens 1 Bewässerungszone aktiv ist, rutscht der Boden-Lecksensor automatisch in **★ Kern / Sicherheit**!)*.

### Zusammenspiel mit dem 72h-Hardware-Advisor & Setup-Profil-Badge

- **Kein irreführender „65/100“-Punktescore:** Ein Keller-Grower ohne Klimaanlage soll nicht „abgestraft“ werden, wenn sein Raum gar keine Kühlung braucht. Stattdessen eine ehrliche **Setup-Stufe** im Header pro Zelt (*Basis-Monitoring* → *Starter-Autopilot* → *Präzisions-Autopilot* → *Voll-Autopilot*).
- **Direkte Rückkopplung aus den 72h-Daten:** Bei *Bedarfs*-Subsystemen auf `T0` nach 72 h ohne Engpass ein dezentes *„Für deinen Raum nicht nötig ✓“* anzeigen; bei realem Engpass direkt in der Zeile markieren und auf die konkrete Empfehlung darunter verlinken.
- **Einheitliche Einordnung auch bei Frage #3:** 10-Stufen-UIS-Lüfter (`0–10`, `step: 1`) lassen sich sauber als **`T3` Mehrstufig** (oder `T4` bei stufenlosen `0–100 %`-EC-Lüftern) einordnen, sodass die Tier-Liste konsistent bleibt.

---

## 14. Grow-Tagebuch & Notizen (inkl. Verlauf & Kamera-Aufnahmen) — sinnvoll in Home Assistant oder deplatziert?

**Frage:**

> In welcher Form wäre es denkbar, eine Art Grow-Tagebuch bzw. Grow-Notizen zu implementieren, wo ich mir im Nachhinein den Verlauf ansehen kann — vielleicht sogar inkl. Bildaufnahmen von der Kamera usw.? Oder wäre das in Home Assistant deplatziert?

**Antwort:**

**Kurzfassung: Ein *schlankes, datengetriebenes* Grow-Tagebuch passt hervorragend in KrautControl — 80 % des Backends existieren sogar schon!** Ein aufgeblähtes Social-/CMS-Tool wäre dagegen fehl am Platz.

### Warum das in Home Assistant sogar *besser* funktioniert als in separaten Apps

- In externen Grow-Tagebuch-Apps muss man Klima, Phasenwechsel und Fotos ständig manuell doppelt pflegen.
- KrautControl speichert in [`store.py`](../../../custom_components/kraut_control/store.py) (`StoredGrowboxState` & `LastRunSummary`) bereits heute vollautomatisch pro Durchgang (und für bis zu 25 archivierte Runs):
  - `phase_history` (alle Phasenwechsel mit Datum & Dauer),
  - `snapshots` (tägliche Kamera-JPEGs inkl. `run_day`, `phase`, `phase_day`, `canopy_temp_c`, `canopy_rh_pct`, `leaf_vpd_kpa`),
  - Energie, Stromkosten, Stabilitätswert und Timelapse-GIF.
- **Was heute noch fehlt:** (1) Datierte Zwischen-Notizen während des laufenden Grows (bisher gibt es nur ein einmaliges `notes`-Feld am Run-Ende) und (2) eine sichtbare Timeline/Galerie im Dashboard, um laufende und abgeschlossene Runs inkl. Fotos direkt in HA durchzublättern.

### Sauberes, HA-gerechtes Design (2 Stufen, 0 Recorder-Bloat)

1. **Stufe 1 (`S`–`M` — Datenmodell, Service & Report-Integration):**
   - `RunJournalEntry` im versionierten `Store` (außerhalb des Recorders, archiviert in `LastRunSummary.journal`):
     - `timestamp_utc`, `run_day`, `phase`, `phase_day`, optionale Kategorie (`note`, `watering_feeding`, `training`, `defoliation`, `transplant`, `ipm`, `milestone`), `text`
     - **Automatischer Klima-Kontext** (`temp`, `rh`, `leaf_vpd`) im Moment des Eintrags
     - **Optionales Kamera-Foto** (1-Klick-Snapshot bei Licht an — in der Blüte-Dunkelphase strikt durch Invariant #4 blockiert — oder Verweis auf den letzten Tages-Snapshot)
   - Service-Action `kraut_control.add_journal_entry` → auch per HA-Automation, NFC-Tag oder Assist-Sprachbefehl nutzbar.
   - Automatische Übernahme in den Markdown-/JSON-Report ([`export.py`](../../../custom_components/kraut_control/export.py)) und als Kontext in den optionalen KI-Check (`analyze_growbox`).
2. **Stufe 2 (`M` — Visuelle Timeline & Foto-Verlauf im Dashboard):**
   - **Geschützter, authentifizierter Snapshot-Endpunkt (`HomeAssistantView`):** Liefert gespeicherte JPEGs und Timelapse-GIFs aus `<config>/kraut_control_exports/snapshots/` nur über HA-Auth (kein ungeschützter `/local/`-Ordner, mit striktem Path-Traversal-Schutz).
   - **Zero-Build Custom Card (`custom:kraut-control-journal-card`, optional als eigener Tab oder in *Durchgang & Energie*):**
     - **Run-Switcher:** Aktueller Durchgang *oder* jeder archivierte Run (`run-001`, `run-002`, …).
     - **Quick-Add-Formular:** Kategorie-Pill + Kurznotiz + optional *„Kamera-Foto anhängen“*.
     - **Chronologische Zeitleiste:** Kombiniert automatisch Phasen-Meilensteine, eigene Notizen (mit Klima-Kontext) und Kamera-Snapshots (inkl. Foto-Strip / Lightbox / Timelapse-GIF) + 1-Klick-Report-Download (passend zu Frage #11).

### Bewusste Abgrenzung (was *nicht* rein sollte)

Kein Rich-Text-CMS, keine GB-schwere Medienverwaltung für manuelle Smartphone-RAW-Uploads und kein Dünge-Lagerbestand — Fokus bleibt klar auf **kompaktem Praxis-Log + automatischen Zelt-Snapshots + sauberem Rückblick**.

---

## 15. DLI und Taupunkt sind aktuell zweimal auf dem Growbox-Dashboard — ist das gut so?

**Frage:**

> DLI und Taupunkt sind momentan 2× auf dem Growbox-Dashboard — denkst du, das ist gut so?

**Antwort:**

**Nein — das ist unnötige Dopplung und sogar thematisch an der falschen Stelle.**

### Aktueller Stand in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py)

1. **`dew_point` (Taupunkt):** Erscheint als Heading-Badge in **Blätterdach & Blatt-VPD** (Zeile 1321) **und** noch einmal als eigenes Tile in **Durchgang & Energie** (Zeile 1748).
2. **`daily_light_integral` (DLI):** Erscheint als Heading-Badge in **Licht & Luftstrom** (Zeile 1502) **und** noch einmal als eigenes Tile in **Durchgang & Energie** (Zeile 1747).
3. **Verwandter Nebenfund:** Im **Lung-Room-Tab** erscheint auch `lung_room_moisture_delta` doppelt (als Heading-Badge in Zeile 964 **und** als beschriftetes Tile `Δ Feuchte` direkt daneben in Zeile 1044).

### Warum Weglassen in *Durchgang & Energie* gleich dreifach hilft

1. **Saubere thematische Trennung:** Taupunkt gehört zu *Blätterdach & Blatt-VPD*, DLI gehört zu *Licht & Luftstrom* — beide haben in *Durchgang & Energie* inhaltlich nichts zu suchen.
2. **Kein visuelles Rauschen:** Weniger doppelte Zahlen auf derselben Seite.
3. **Perfektes Grid-Alignment (passend zu Frage #5):** Ohne DLI und Taupunkt bleiben in *Durchgang & Energie* nur noch saubere Paare und Singletons:
   - `Phasentag` + `Durchgangstag` (`6 + 6`)
   - `Stabilität` (`full`)
   - `Energie (Run)` + `Gesamtenergie` (`6 + 6`)
   - `Stromkosten` (`full`)
   - Durchgangs-Buttons (`6 + 6`)

### Feinschliff-Hinweis zu den Heading-Badges

- Bei **DLI** ist das Heading-Badge (`0,05 mol/m²/d`) durch die Einheit selbsterklärend — sobald DLI (nach Frage #2) ohne Lichtsensor/Kalibrierung ausgeblendet wird, taucht es auch nur noch bei echtem Nutzen auf.
- Beim **Taupunkt** sieht ein Nutzer im Heading-Badge nur ein Tropfen-Icon + `15,4 °C` (ohne Beschriftung „Taupunkt“). Hier ist zu überlegen, ob der Taupunkt statt als unbeschriftetes Heading-Badge lieber als beschriftetes Tile (oder gemeinsam mit VPD/Klima) in *Blätterdach & Blatt-VPD* steht — Hauptsache nur **einmal**.
- Im **Lung-Room-Tab** sollte das doppelte Heading-Badge `lung_room_moisture_delta` wegfallen, weil das beschriftete Tile `Δ Feuchte` ohnehin direkt daneben steht.
- *(Einzige sinnvolle Ausnahme bei Badges: `phase_day` oben im Cockpit-Header als Schnellblick + als Paar mit `run_day` unten in *Durchgang & Energie*.)*

---

## 16. Die „Lung Room“-Sektion im Growbox-Dashboard ganz weglassen, da es einen eigenen Lung-Room-Tab gibt — gute Idee?

**Frage:**

> Ich denke, die „Lung Room“-Info können wir im Growbox-Dashboard ganz weglassen, da wir ja einen eigenen Lung-Room-Tab haben und die Infos, die momentan auf dem Growbox-Dashboard auftauchen (`Raum-Status` + `Δ Feuchte`), mMn eher unwichtig sind.

**Antwort:**

**Volle Zustimmung — macht das Growbox-Dashboard spürbar schlanker und aufgeräumter!**

### Warum Weglassen genau richtig ist

- Seit `v0.10.0` existiert oben in der Tab-Leiste ohnehin der eigene **Lung-Room-Tab** mit vollständigem Raumklima, Verlauf, Fensterkontakten, Hardware, Limits und Aktivitätslog.
- [`_build_lung_room_summary_section()`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Zeilen 1507–1562) belegt auf dem Growbox-Tab eine eigene Grid-Sektion nur für `Raum-Status` + `Δ Feuchte (g/m³)` — letzteres ist ein reiner Experten-Diagnosewert, der im Zelt-Cockpit kaum Mehrwert bietet und im 3-Spalten-Layout oft Platz/Balance kostet.

### Einzige Sicherheits-Ausnahme beim Entfernen

- Bisher hing die rote bedingte Alarm-Kachel **`lung_room_mold_risk`** (`visibility: state == "on"`, 0 px im Normalbetrieb) in dieser Summary-Sektion (Zeilen 1546–1561).
- **Wichtig:** Diese eine bedingte Alert-Kachel beim Entfernen der Sektion einfach in **`_build_tent_alert_tiles()`** ganz oben ins Cockpit umziehen (mit `tap_action` → Navigation zum Lung-Room-Tab). So verbraucht der Lung Room im Normalbetrieb **0 px** auf dem Growbox-Tab, aber ein echtes Raum-Schimmelrisiko bleibt im Zelt-Cockpit trotzdem sofort sichtbar.
- *(Bei der Dashboard-Modularisierung aus Frage #6 kann `section: lung_room` weiterhin als optionaler Baustein für eigene Dashboards bereitstehen.)*

---

## 17. AI Grow Check: Vorformulierte Standard-Prompts zum Anklicken hinzufügen — gute Idee?

**Frage:**

> AI Grow Check: Einige vorformulierte Standard-Prompts zum Anklicken hinzufügen.

**Antwort:**

**Sehr gute, kompakte UX-Idee (`S`-Aufwand, hoher praktischer Nutzen — besonders mobil).**

### Warum sich das lohnt

- In [`renderAiCheckHtml()`](../../../frontend/src/field_guide/tabs/diagnostics.ts) steht aktuell nur ein leeres Textfeld `in-ai-focus` + *Prüfen*-Button. Vorgefertigte Prompt-Chips beseitigen das „Leeres-Feld-Syndrom“, sparen Tipparbeit am Handy und liefern durch gezielte Fragestellungen deutlich bessere Antworten.
- Läuft komplett über den bestehenden `focus`-Parameter von `kraut_control.analyze_growbox` ([`services.py`](../../../custom_components/kraut_control/services.py)) und zweisprachig über `locale/field_guide/{en,de}.json`.

### Empfohlene Prompt-Chips (5–6 kompakte Pills)

1. **Gesamt-Check:** Wochen-Check zu Klima, VPD-Stabilität, Auffälligkeiten und den wichtigsten nächsten Schritten.
2. **Klima & Nacht-rF:** Prüfung auf VPD-Drift, Nacht-Feuchtespitzen, Taupunkt-/Schimmelrisiko und Regelengpässe.
3. **Blatt- & Pflanzenbild** *(wenn Kamera konfiguriert)*: Einschätzung zu Wuchsbild, Blattfarbe, Kronendach und sichtbaren Stress-/Mangelzeichen.
4. **Phasenwechsel-Check:** Einschätzung anhand von Phasentag, Verlauf und ggf. Foto, ob der Übergang in die nächste Phase ansteht *(in `drying`/`curing` stattdessen „60/60-Trocknungs-Check“)*.
5. **Energie & Optimierung:** Prüfung von Stromverbrauch, Laufzeiten und Effizienz-Potenzialen.
6. **Kontext-Bonus — Aktuelles Diagnose-Symptom:** Da der AI Grow Check direkt im *Diagnose*-Tab liegt, kann ein dynamischer Chip *„Symptom prüfen: {ausgewähltes Symptom}“* direkt auf den gerade angesehenen Triage-Fall Bezug nehmen.

### UX-Detail gegen versehentliche Token-Kosten

- Ein Klick auf einen Chip **füllt das Fokus-Textfeld vor** (sodass man es optional noch ergänzen kann) und löst **nicht** blind sofort einen kostenpflichtigen KI-Aufruf aus — erst der bewusste Klick auf **Prüfen** startet die Analyse.

---

## 18. AI Grow Check: Markdown-Antwort formatiert rendern statt als Plain Text in `<pre>`

**Frage:**

> AI Grow Check: Der Output ist anscheinend Markdown-formatiert — dann sollten wir es auch so anzeigen und nicht als Plain Text.

**Antwort:**

**Absolut richtig — kleiner Fix (`S`), riesiger Lesbarkeitsgewinn!**

### Aktueller Stand

In [`frontend/src/field_guide/tabs/diagnostics.ts`](../../../frontend/src/field_guide/tabs/diagnostics.ts) wird die KI-Antwort derzeit unverarbeitet als `<pre class="ai-pre">${esc(ai.result.analysis || "")}</pre>` gerendert — dadurch sieht man rohe `**…**`, `###`-Überschriften und `-`-Listen in Monospace-Schrift.

### Empfohlene Umsetzung (XSS-sicher & zero-dependency)

- **Kleiner, strikt escapender Markdown-Renderer (~`50 Zeilen` JS in `frontend/field_guide/`):**
  1. **Sicherheit zuerst:** Der gesamte LLM-Text wird *zuerst* vollständig mit `esc()` HTML-escaped — kein rohes HTML oder `<script>` aus einer KI-Antwort kann jemals ausgeführt werden.
  2. **Saubere Markdown-Teilmenge:** Erst auf dem escapten Text werden Überschriften (`#`–`###`), Listen (`-`/`*`/`1.`), Fett (`**…**`), Kursiv (`*…*`), Inline-Code (`` `…` ``), Absätze und einfache Markdown-Tabellen in typografisch sauberes HTML (passend zu `styles.js` in Light & Dark Mode) umgewandelt.
  3. **Vorteil gegenüber `<ha-markdown>`:** Funktioniert unabhängig von HA-Frontend-Interna, passt optisch exakt in die Field-Guide-Card und ist direkt in `frontend/tests/` inkl. XSS-Edge-Cases unit-testbar.

---

## 19. AI Grow Check: System-Prompt grundlegend refactoren (weg von starren „max 8 Bullet Points“ + besserer Kontext)

**Frage:**

> AI Grow Check: Wir müssen den System-Prompt refactoren. Unter anderem gibt er momentan immer 8 Spiegelstriche aus — unnötige Einschränkung, und auch sonst ist er glaube ich weit entfernt von optimal.

**Antwort:**

**Volle Zustimmung — ein Blick auf [`_build_ai_grow_check_instructions()`](../../../custom_components/kraut_control/services.py) (Zeilen 369–397) und [`ai_grow_check.yaml`](../../../blueprints/automation/kraut_control/ai_grow_check.yaml) bestätigt gleich mehrere klare Schwachstellen.**

### Schwächen im aktuellen Prompt

1. **Starre `max 8 bullet points`-Vorgabe:** Zwingt Modelle oft in eine künstliche, flache 8-Punkte-Liste statt einer natürlichen, gut lesbaren Struktur.
2. **Aktuelle Live-Zeltwerte & aktive Zielbänder fehlen im Kontext:** Das LLM bekommt derzeit nur `format_export_markdown` (historische Durchschnitte/Metadaten), aber **nicht** den aktuellen Live-Snapshot (momentane Temp, rF, Blatt-VPD, Taupunktabstand, Lung Room, laufende Alarme, aktive Zielbänder, Licht an/aus). Gerade in den ersten Tagen eines Runs urteilt die KI dadurch fast blind.
3. **`focus` wird nur als Nebensatz angehängt (`Extra user focus: …`):** Bei gezielten Fragen (oder Prompt-Chips aus Frage #17) spult das Modell trotzdem erst das generische 3-Punkte-Schema ab.
4. **Fehlendes Hardware-Bewusstsein:** Ohne expliziten Hinweis schlägt das LLM schnell Maßnahmen für Geräte vor, die gar nicht verbaut sind (oder verlässt sich ohne Lichtsensor auf den unkalibrierten `750 µmol/m²/s`-DLI aus Frage #2).
5. **Prompt-Dopplung im Blueprint:** [`ai_grow_check.yaml`](../../../blueprints/automation/kraut_control/ai_grow_check.yaml) dupliziert den alten Prompt im YAML statt direkt `kraut_control.analyze_growbox` aufzurufen.

### Empfohlenes Refactoring

1. **Strukturierter Live- + Ziel- + Verlaufs-Kontext:**
   - **Live-Snapshot:** Aktuelle Phase & Phasentag, Genetik, Lichtstatus, Temp, rF, Blatt-VPD, Taupunktabstand, Lung Room, Bodenfeuchte/EC/pH, aktive Warnungen/Regler-Status.
   - **Aktive Zielbänder:** Exakte Soll-Fenster (inkl. AKF-Cap / Anzuchthaube / Custom Recipe) + klarer Vermerk, ob PPFD/DLI echt gemessen oder nicht vorhanden ist.
   - **Hardware-Matrix** (aus `setup_advisor.py`) + **Verlauf/Statistiken** (und künftig letzte Tagebuch-Einträge aus Frage #14).
2. **Bessere Prompt-Regeln (ohne starres Bullet-Limit):**
   - **Nutzerfrage (`focus`) zuerst:** Wenn gesetzt, direkt und priorisiert beantworten; nur gravierende sonstige Auffälligkeiten kurz anmerken.
   - **Saubere Markdown-Struktur** (passend zum Markdown-Renderer aus Frage #18): bei allgemeinem Check z. B. `### Kurzfazit`, `### Befunde (Klima & Pflanze)` und `### Nächste Schritte` — so kurz wie möglich, so ausführlich wie nötig.
   - **Wissenschaftliche Disziplin:** Klar zwischen *beobachteten Fakten* (Telemetrie/Foto) und *Vermutungen* trennen; keine Empfehlungen für nicht vorhandene Hardware; bei Foto explizit LED-Farbstich & fehlende Makro-Sicht (Trichome/Milben) berücksichtigen.
3. **Single Source of Truth:**
   - Den Blueprint [`ai_grow_check.yaml`](../../../blueprints/automation/kraut_control/ai_grow_check.yaml) direkt auf `kraut_control.analyze_growbox` umstellen, sodass der Prompt nur noch an **einer** Stelle gepflegt wird.

---

## 20. AI Grow Check: Eigene Bilder (z. B. Handy-Nahaufnahmen) zur Analyse anhängen — gute Idee & wie technisch umsetzen?

**Frage:**

> AI Grow Check: Man sollte vielleicht auch eigene Bilder zur Analyse anhängen können, falls man welche mit der Handykamera o. ä. gemacht hat.

**Antwort:**

**Sehr starke Idee — fachlich sogar der größte Qualitätssprung für den AI Grow Check!**

### Warum eigene Fotos die Zeltkamera ideal ergänzen

- Eine fest installierte Weitwinkel-Zeltkamera zeigt Gesamtwuchs und Hängen, aber weder Blattunterseiten noch feine Blattflecken, Schädlinge oder Trichome — und LED-Licht verfälscht Farben.
- Eine schnelle **Handy-Nahaufnahme** (z. B. bei neutralem Licht) kombiniert mit KrautControls Live-Telemetrie und Zielbändern (Frage #19) liefert deutlich bessere Diagnose-Ergebnisse.
- **Kein Konflikt mit dem Dunkelphasen-Schutz:** Ein tagsüber gemachtes Handyfoto lässt sich auch abends in Ruhe analysieren, während die Zeltkamera in der Blüte-Dunkelphase strikt durch Invariant #4 gesperrt bleibt.

### Saubere technische Umsetzung (`M` — sicher & ohne Datenmüll)

Home Assistants `ai_task.generate_data` unterstützt bereits nativ **mehrere Anhänge** (`attachments` mit `multiple: True`) über `media-source://`-URIs:

1. **Frontend in [`renderAiCheckHtml()`](../../../frontend/src/field_guide/tabs/diagnostics.ts):**
   - Kompakter **„📷 Foto anhängen“**-Button (`<input type="file" accept="image/*" multiple>`, öffnet am Handy direkt Kamera/Fotomediathek) mit Mini-Vorschau + Entfernen-`×` (z. B. bis zu `3` Fotos).
   - **Client-seitige Komprimierung per `<canvas>`:** Verkleinert 5–12 MB-Handyfotos vor dem Upload automatisch auf max. `1600 px` JPEG (~`150–300 KB`) → schnell, mobilfreundlich, spart Vision-Tokens.
2. **Backend (sicher & ephemer, kein Speicher-Bloat):**
   - Authentifizierter Upload-Endpunkt / WebSocket-Übergabe (hart gedeckelt in Anzahl & Dateigröße) + kleine, temporäre `media_source`-Auflösung (`media-source://kraut_control/ai_upload/<token>`), die das Bild an `ai_task.generate_data` weitergibt und es im `finally`-Block **sofort wieder löscht** (keine Dateien in `/local/`).
   - Optional in `services.yaml` (`analyze_growbox`) zusätzlich ein `attachments`-Feld (`MediaSelector`) für Automationen oder bereits in HA-Medien abgelegte Bilder.
3. **Prompt-Kontext (mit Frage #19):** Dem Modell klar mitteilen, ob ein *Zeltkamera-Bild*, *eigene Nutzer-Nahaufnahmen* oder *beides* anhängen, und beim Zeltkamera-Fallback ggf. Checkbox *„Zeltkamera einschließen“* anbieten.

---

## 21. AI Grow Check: Auswählbare Datenquellen per Multiselect (Standard: alles) — gute Idee?

**Frage:**

> AI Grow Check: Man sollte evtl. auswählen können, welche Daten in den Grow Check einbezogen werden (per Dropdown-Multiselect). Standardmäßig alles.

**Antwort:**

**Gute, sehr praxisnahe Ergänzung — hilfreich für Privatsphäre (z. B. kurz ohne Kamera-Foto), geringeren Token-Verbrauch, lokale Ollama-Modelle mit kleinem Kontextfenster und fokussierte Rückfragen.**

### Sinnvolle Daten-Bausteine (dynamisch nur anzeigen, was im Zelt existiert)

- **Live-Klima & Zielbänder** (Temp, rF, Blatt-VPD, Taupunkt, Lichtstatus, Warnungen)
- **Verlaufs- & Langzeitstatistiken** (Min/Avg/Max, Phasenverlauf, Stabilitätswert — vereinheitlicht `include_statistics`)
- **Hardware-Setup** (Fähigkeitsmatrix, damit die KI keine fehlenden Geräte empfiehlt)
- **Lung Room** *(falls konfiguriert)*
- **Bewässerung, VWC & EC/pH** *(falls konfiguriert)*
- **Energie & Stromkosten** *(falls Leistungssensoren konfiguriert)*
- **Tagebuch-Notizen** *(sobald Frage #14 umgesetzt ist)*
- **Zeltkamera-Foto** *(falls Kamera konfiguriert — vereinheitlicht `include_camera`; bei Dunkelphase weiter gesperrt)*

### UX- & Technik-Empfehlung

- **Progressive Disclosure:** Standardmäßig ist alles aktiv; die Auswahl liegt als kompaktes Dropdown-Multiselect / Pill **„Daten: Alle (N/N) ▾“** (oder eingeklapptes `<details>`) direkt neben dem Foto-Button, damit die Box im Alltag schlank bleibt.
- **Auswahl merken:** Gewählte Datenquellen im `sessionStorage` der Card merken (praktisch z. B. wenn jemand generell ohne Zeltkamera analysieren möchte).
- **Rückwärtskompatibles Backend:** In `kraut_control.analyze_growbox` ([`services.yaml`](../../../custom_components/kraut_control/services.yaml) / [`services.py`](../../../custom_components/kraut_control/services.py)) ein optionales `include_sections`-Multiselect ergänzen (Default: alle verfügbaren Bereiche), während `include_camera` und `include_statistics` für bestehende Automationen weiter funktionieren.

---

## 22. AI Grow Check: Screenshot mit Beispielfrage & formatierter Antwort in den Screenshot-Generator aufnehmen

**Frage:**

> AI Grow Check: Screenshot zu unserem Screenshot-Generator vom AI Grow Check hinzufügen mit Beispielfrage und Antwort.

**Antwort:**

**Sehr gute Idee — zeigt das optionale Feature direkt in Light & Dark Mode, ohne dass Nutzer es erst selbst mit einem LLM einrichten müssen.**

### Saubere, 100 % offline-fähige Umsetzung in [`tools/capture_screenshots.py`](../../../tools/capture_screenshots.py)

1. **Deterministische Demo-`ai_task`-Entity (nur unter `tools/demo_config/`):**
   - Eine winzige (~30 Zeilen) Mock-Integration `demo_ai_task` ausschließlich im Demo-Config-Ordner stellt `ai_task.demo_advisor` bereit und liefert auf `ai_task.generate_data` ohne Internet/API-Key eine realistische, gut strukturierte Markdown-Beispielantwort (passend zu *Flower Tent 1* und dem refaktorierten Prompt aus Frage #19).
   - Vorteil gegenüber einem reinen Browser-State-Trick: Testet bei `make screenshots` gleichzeitig den echten End-to-End-Fluss (`Card → kraut_control.analyze_growbox → ai_task.generate_data → Markdown-Renderer`).
2. **Fokussierter Capture in Light & Dark Mode:**
   - `capture_screenshots.py` verknüpft `ai_task.demo_advisor` an *Flower Tent 1*, wählt eine realistische Beispielfrage / einen Prompt-Chip, startet die Analyse, wartet auf `.ai-result-box` und speichert **`field-guide-ai-check-light.png`** & **`field-guide-ai-check-dark.png`** (plus Link in `README.md`).
3. **Empfohlene Reihenfolge:** Direkt zusammen mit bzw. nach den AI-Grow-Check-Upgrades (Fragen #17–#21) umsetzen, damit der Screenshot bereits Prompt-Chips, Daten-Auswahl, Foto-Button und das formatierte Markdown-Ergebnis zeigt.

---

## 23. AI Grow Check: Soll die KI optional Settings ändern dürfen („Advanced Mode“) — oder ist das zu gefährlich / widerspricht dem Offline-Versprechen?

**Frage:**

> AI Grow Check: Kann der AI Grow Check theoretisch auch Settings ändern (als Advanced Mode)? Oder denkst du, das ist gefährlich und würde unserem „100 % offline / keine KI im Regelbetrieb“-Statement widersprechen?

**Antwort:**

**Technisch ja — aber klare Empfehlung: NEIN zu autonomen KI-Änderungen (auch nicht als „Advanced Mode“).**

### Warum autonomes Ändern problematisch wäre

1. **Verwässert ein starkes Alleinstellungsmerkmal:** KrautControls klares Vertrauensversprechen (*„100 % lokal, offline & deterministisch — keine KI im Regelkreis, AI Grow Check ist strikt Read-Only“*, vgl. Runde 1 #10) ist in der Home-Assistant-Community extrem wertvoll. Ein „AI darf selbst Settings ändern“-Modus weicht genau diese Garantie auf — insbesondere bei Cloud-LLMs.
2. **Reales Fehlsteuerungs- & Drift-Risiko:** LLMs halluzinieren gelegentlich oder fehlinterpretieren LED-Farbstiche und kurzzeitige Sensor-Ausreißer. Selbst wenn harte `P0`/`P1`-Grenzen im Code geschützt blieben, drohen schleichende Parameter-Drift (z. B. verschobene Offsets oder Lüfter-Limits) und intransparentes Debugging (*„Warum wurde das verstellt?“*).
3. **Geringer praktischer Mehrwert:** Die wichtigsten Erkenntnisse einer Grow-Analyse sind ohnehin physische Handlungen (*Lampenabstand, pH/EC prüfen, Lupe, Lüften, Entfeuchter/Tank*) — und die wenigen relevanten Software-Regler stehen bereits direkt im Cockpit.

### Einziger vertretbarer Mittelweg (falls später je gewünscht): Reines „Human-in-the-Loop“

- Wenn überhaupt, dürfte die KI niemals selbst schreiben, sondern höchstens strukturierte **Vorschläge** auf einer strengen Whitelist harmloser Tuning-Parameter (z. B. `min_exhaust_speed`, Temperatur-/VPD-Offset — **niemals** `P0`/`P1`-Schutzgrenzen, Photoperiode/Dunkelphase oder Bewässerungs-Watchdogs) als **„Vorschlag übernehmen“-Button mit Bestätigung** anbieten.
- **Fazit:** Autonomes Ändern klar ablehnen; selbst Human-in-the-Loop hat niedrige Priorität — die klare **100 % Read-Only**-Positionierung ist vertrauenswürdiger und sauberer.

---

## 24. Field Guide & künftige Custom Cards auf TypeScript + React / Angular / Lit umstellen?

**Frage:**

> Sollten wir unseren Field Guide lieber als TypeScript- und React- oder Angular-Anwendung o. ä. implementieren, jetzt wo er immer größer und umfangreicher wird?

**Antwort:**

**Kurzfassung: Klares NEIN zu React oder Angular — aber ein klares JA zu TypeScript, entweder leichtgewichtig per `checkJs` (kurzfristig) oder als **TypeScript + Lit** (sobald weitere interaktive Cards dazukommen).**

### Aktueller Stand

Das Frontend liegt aktuell bei **`4.288 Zeilen`** Vanilla-JS über 9 Dateien (`kraut-control-field-guide-card.js`: `1.116` Zeilen, `tabs.js`: `880` Zeilen) ohne Build-Step und ohne Typechecker.

### Warum React & Angular für Home Assistant nicht passen

- **Angular:** Deutlich zu schwergewichtig für Lovelace-Cards; passt architektonisch nicht zu Shadow-DOM-Web-Components.
- **React:** Bringt unnötigen Runtime-Overhead (`~45 KB+`), reibt sich mit Shadow DOM, nativen `<ha-*>`-Web-Components und Home Assistants hochfrequentem `set hass(hass)`-Lifecycle.

### Die zwei wirklich passenden Wege für Home Assistant

1. **Weg A (Kurzfristig / geringster Aufwand): Zero-Build beibehalten + `tsc --noEmit` (`checkJs: true`) & feinere Module**
   - Wie in `ha-copilot`: Volle TypeScript-Prüfung über `jsconfig.json` + JSDoc-Typen, ohne Build-Pipeline und ohne eingecheckte `dist/`-Artefakte.
   - `tabs.js` in einzelne Tab-Module aufteilen (`tabs/diagnostics.js`, `tabs/calculators.js`, …).
   - Ideal, solange das Frontend im Bereich ~`4–6k` Zeilen bleibt.

2. **Weg B (Empfohlene Ziel-Architektur bei weiterem Ausbau): TypeScript + Lit + `esbuild`**
   - **Lit ist der offizielle Home-Assistant-Frontend-Standard:** Das gesamte HA-Frontend nutzt Lit + TypeScript (`~5–7 KB` Footprint, native Web Components & Shadow DOM).
   - **Löst echte Schmerzpunkte der aktuellen Codebasis:** Automatisches XSS-sicheres Templating (`html`-Tagged-Templates) und feingranulares DOM-Diffing ersetzen sämtliches manuelles `innerHTML`, `esc()`, `_updateLiveDom()` und Fokus-Wiederherstellen (`renderAndRestoreFocus`).
   - **Perfekt für die neuen Karten aus Runde 3:** *Lichtzyklus-Card*, *Geräteübersicht mit Exklusion*, *Grow-Tagebuch-Timeline*, *AI-Check mit Upload/Chips/Multiselect* und *Phasen-Tipp-Card* lassen sich in **einem** schnellen `esbuild`-Bundle ausliefern (weniger HTTP-Requests).
   - **Preis (ehrlich eingeplant):** Eine kleine Node-Build-Stufe (`npm run build`) plus CI-Drift-Check (oder HACS-Release-Zip), damit das ausgelieferte JS-Bundle immer zum TS-Quellcode passt.

### Empfehlung

- **Jetzt sofort (für kleinere Fixes/Features):** Bei Zero-Build bleiben, große Dateien sauber splitten und optional `tsc --noEmit` (`checkJs`) ergänzen.
- **Sobald der nächste große Frontend-Block startet (Tagebuch, Geräteübersicht, Lichtzyklus, modulare Cards):** Gezielt auf **TypeScript + Lit + `esbuild`** wechseln — nicht auf React oder Angular.

---

## 25. Bestätigung aus der Live-Instanz: Fenster-/Türkontakte im Lung-Room-Tab zeigen alle nur „Kontakt“

**Frage:**

> In meiner Live-Instanz wird in „Andis Zimmer“ für die Kontaktsensoren an den Türen und Fenstern das Gerät nicht angezeigt — nur 3× „Kontakt“, deshalb weiß man nicht, welche Tür/Fenster gemeint ist. Bei Abluft dasselbe („Einschaltstufe“). Hängt evtl. mit der früheren Frage zusammen.

**Antwort:**

**Ja — das ist zu 100 % exakt derselbe Bug aus Frage #1!**

- In [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Zeile 1006) werden die Fenster-/Türkontakte über genau dasselbe [`_external_entity_tile()`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Zeilen 911–924) erzeugt wie die Zelt-Aktoren (`Abluft Einschaltstufe`) und die Raum-Hardware (`Meltem` usw.).
- Weil `_external_entity_tile()` dort `_short_entity_name()` aufruft, wird bei allen drei Kontaktsensoren der Gerätename (z. B. *Balkontür*, *Fenster links*, *Fenster rechts*) abgeschnitten, sodass dreimal identisch **„Kontakt“** übrig bleibt.
- **Ein einziger Fix löst beides (und alle weiteren externen Geräte) gleichzeitig:** In `_external_entity_tile()` das `card["name"]`-Override entfernen → Home Assistant zeigt automatisch für jede externe Entity ihren vollständigen `friendly_name` (`<Gerät> <Entity>`), während KrautControls eigene Entities (`_tile_if_present`) weiter kurz bleiben.
- *(Schönes Detail im Screenshot nebenbei: Bei 3 Kontakten entsteht unten auch wieder eine einzelne 6-Spalten-Kachel — passt direkt zum Grid-Alignment aus Frage #5 — und oben rechts ist das doppelte `↔ 1,39 g/m³`-Badge aus Frage #15 zu sehen.)*

---

## 26. „Aktivität“-Karten (Logbook) höher machen, damit man mehr Einträge ohne Scrollen sieht

**Frage:**

> Kann man die „Aktivität“-Cards ein wenig höher machen, damit man mehr Aktivität auf einmal sieht, ohne zu scrollen?

**Antwort:**

**Ja, trivialer 2-Zeilen-Fix (`S`)!**

- Beide `logbook`-Karten in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Lung-Room-Tab Zeile 1121 und Growbox-Tab Zeile 1949) sind aktuell hart auf **`"grid_options": {"columns": "full", "rows": 4}`** (~`220 px`) begrenzt — dadurch passen nach Abzug des Datums-Headers nur ~`2–3` Einträge hinein.
- **Empfehlung:** Auf **`"rows": 7`** oder **`"rows": 8`** (~`400–450 px`) erhöhen. Das zeigt direkt `6–8` Einträge auf einen Blick, harmoniert im 3-Spalten-Layout gut mit der Höhe der Nachbarsektionen und bleibt bei vielen Events sauber scrollbar (besser als `"rows": "auto"`, das bei Logbook-Karten leicht zu niedrig oder endlos lang wird).

---

## 27. Warum „Dimmlicht“ ohne Funktion scheint, was der Unterschied zu „Licht (10m)“ ist und wie wir Naming & Platzierung verbessern

**Frage:**

> Der Button „Dimmlicht“ auf dem Dashboard scheint bei mir ohne Funktion zu sein. Außerdem: Warum ist links „Licht (10m)“ und ganz rechts „Dimmlicht“ (was macht das überhaupt)? Was ist der Unterschied zwischen *Tending dim* (im Deutschen nur „Dimmlicht“) und dem 10m-„Inspect“-Licht (im Deutschen nur „Licht“)?

**Antwort:**

**Volltreffer — das deckt sowohl einen echten Capability-Gating-Bug als auch schlechte Kurz-Labels auf!**

### 1. Der Unterschied zwischen den beiden Entities

- **„Licht (10m)“ (`button.*_inspection_light` — *Inspektionslicht (10 Min)*, links im Cockpit):**
  - Eine **Sofort-Aktion (Taster)**: Schaltet die Grow-Lampe für `10 Minuten` auf blendfreie `15 %` (im Veg-Dunkelfenster kurzes Arbeitslicht; in der Blüte-Dunkelphase durch Invariant #4 gesperrt).
- **„Dimmlicht“ (`switch.*_inspection_dim_enabled` — *Pflege-Dimmlicht*, rechts in *Licht & Luftstrom*):**
  - Ist **kein** direkter Lichtschalter, sondern ein **`CONFIG`-Einstellungs-Switch** ([`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py), Zeilen 193–195): Legt fest, ob die Lampe während einer *Wartungspause (30m)* oder bei geöffneter Zelttür (*Tür-Pflege*) in der Lichtphase automatisch auf `15 %` abgedimmt werden soll. Beim Umschalten passiert sofort also sichtbar gar nichts.

### 2. Warum „Dimmlicht“ in deinem Setup sogar komplett wirkungslos ist (Bug!)

- In [`switch.py`](../../../custom_components/kraut_control/switch.py) (Zeile 65) prüft `inspection_dim_enabled` nur `bool(entry.data.get(CONF_GROW_LIGHT))` — **nicht, ob die Lampe überhaupt dimmbar ist!**
- Da deine `light.andi_growbox_growlight` für HA eine reine An/Aus-Steckdose ist, kann KrautControl gar nicht auf `15 %` abdimmen — der Switch hat also buchstäblich keine Wirkung (Verstoß gegen Invariant #1: keine Entities für nicht vorhandene Hardware-Fähigkeiten).

### 3. Warum links vs. rechts — und wie wir es klarer lösen

- Die Trennung war gedacht als **Alltags-Taster** links im Cockpit (`Pause (30m)` + `Inspektion (10m)`) vs. **Konfigurations-Schalter** rechts (`Nachtruhe`, `Tür-Pflege`, `Pflege-Dimmen`). Durch die zu stark gekürzten deutschen Labels (`Licht (10m)` und `Dimmlicht`) ging dieser Unterschied aber völlig verloren.
- **Empfohlene Fixes:**
  1. **Echtes Dimmer-Capability-Gating in [`switch.py`](../../../custom_components/kraut_control/switch.py):** `inspection_dim_enabled` nur noch anlegen, wenn `grow_light` tatsächlich dimmbar ist (analog zu `max_light_intensity` / `light_intensity_mode`).
  2. **Sprechende Labels in `locale/{de,en}.json`:**
     - `tile_inspect`: **`Inspektion (10m)`** (EN: `Inspect (10m)`) statt `Licht (10m)`.
     - `tile_tending_dim`: **`Bei Pause dimmen`** / **`Pflege-Dimmen`** (EN: `Dim on tending`) statt `Dimmlicht`.
  3. **Dashboard entschlacken:** Selten genutzte `CONFIG`-Toggles wie `Pflege-Dimmen` (und ggf. `Tür-Pflege`) lassen sich gut als reine Geräte-Config-Entities belassen statt auf dem Haupt-Dashboard zu stehen (wo im Alltag eigentlich nur `Nachtruhe` gelegentlich umgeschaltet wird) — oder zumindest eindeutig benannt und sauber paarweise gruppiert (Frage #5).

---

## 28. Beachten Lung-Room-Geräte (z. B. KWL / Raumentfeuchter) bereits die Nachtruhe?

**Frage:**

> Die Geräte im Lung Room sollten auch Nachtruhe beachten (z. B. KWL). Ist das bereits der Fall?

**Antwort:**

**Nein — aktuell noch nicht.**

### Aktueller Stand im Code

- `quiet_hours` wird in [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) (Zeilen 850 & 1067–1074) bisher **ausschließlich** auf **Zelt-Abluft** (`quiet_max_fan_pct`) und **Zelt-Umluft** (`quiet_max_circulation_pct`) angewendet.
- Im Lung-Room-Arbiter ([`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py)) bzw. in `_build_lung_room_demand()` kommt `quiet_hours` überhaupt nicht vor: Eine KWL (z. B. Meltem) kann nachts bei normalem `P3`-Bedarf bis `max_room_ventilation_pct` (`75 %`) hochdrehen, und ein Raum-Entfeuchter/AC oder Beschattungs-Rollos laufen nachts uneingeschränkt.

### Empfohlene Umsetzung (`S`–`M` — passt perfekt zum Schlafzimmer-Use-Case)

- **Nachtruhe direkt am Lung Room konfigurierbar** (als einklappbare Section im `lung_room`-Subentry nach Frage #8 + Live-Switch & `quiet_max_room_ventilation_pct`-Slider im Lung-Room-Tab, automatisch synchronisiert über alle Zelte im selben Raum):
  1. **Raumlüftung / KWL (`room_ventilation`):** Bei `P3`-Bedarf auf **`quiet_max_room_ventilation_pct`** (z. B. `25–35 %`, mind. `min_room_ventilation_pct`) begrenzen — **`P1`-Schimmelalarm (`room_mold_breach`) überstimmt `P4`-Nachtruhe weiterhin** (konform zu Invariant #3).
  2. **Laute Raum-Klimageräte (`room_dehumidifier`, `room_cooler`, optional `room_humidifier`):** Optionaler Toggle *„Raum-Klimageräte während Nachtruhe pausieren (außer P1-Schimmelalarm)“* — enorm hilfreich bei Kompressor-Entfeuchtern im Schlafzimmer.
  3. **Sonnenschutz-Rollos (`shading_covers`):** Während der Nachtruhe keine automatischen Fahrten (z. B. im Sommer um 06:15 Uhr).
- **Transparenz:** Eigener übersetzter Grund (`arbiter_quiet_hours_cap`), sichtbar im Activity Log und in der geplanten Geräteübersicht (Frage #10).

---

## 29. Alle „HACS“-Referenzen auf „Home Assistant Marketplace“ umstellen

**Frage:**

> Wir sollten alle Referenzen auf „HACS“ entfernen — es heißt jetzt Marketplace.

**Antwort:**

**Volle Zustimmung — kleiner, sauberer Cleanup (`S`), der die Doku und UI-Strings auf Stand Home Assistant `2026.11+` bringt.**

### Betroffene Stellen (vollständiger Repo-Audit)

1. **Nutzer-Doku & README (auf *Home Assistant Marketplace* umstellen — inkl. Wegfall des „erst HACS installieren“-Schritts, da Marketplace in HA `2026.11+` eingebaut ist, analog zu `meltem-ha/README.md`):**
   - [`README.md`](../../../README.md) (Badge-Alt-Text, *New to Home Assistant?*, *Installation* → *Settings → Marketplace → Add from link*)
   - [`docs/SETUP.md`](../../SETUP.md), [`docs/REMOVE_INTEGRATION.md`](../../REMOVE_INTEGRATION.md), [`docs/DASHBOARD.md`](../../DASHBOARD.md)
2. **UI-Strings (EN & DE):**
   - [`strings.json`](../../../custom_components/kraut_control/strings.json) & [`translations/{en,de}.json`](../../../custom_components/kraut_control/translations/de.json) (Zeilen 90 & 342: `webrtc_camera` / `camera_card_type`)
3. **Entwickler-Doku:**
   - [`docs/dev/IDEAS.md`](../IDEAS.md) (#7 → *Marketplace Default Repository*), [`docs/dev/INTEGRATION_QUALITY_SCALE.md`](../INTEGRATION_QUALITY_SCALE.md), [`docs/dev/plans/MASTER_PLAN.md`](../plans/MASTER_PLAN.md), [`CONTRIBUTING.md`](../../../CONTRIBUTING.md), [`AGENTS.md`](../../../AGENTS.md)
4. **Technisch bewusst beibehalten (nicht per blindem Replace kaputtmachen):**
   - [`hacs.json`](../../../hacs.json) (Metadaten-Dateiname + `release.yml`) und die Action-URI `hacs/action@...` in [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml) (Job-Name kann auf *Marketplace Validation* aktualisiert werden).
   - *(Hinweis: In den Literaturverzeichnissen von Kapitel 00 & 03 nicht versehentlich den Autor `Hacskaylo, J. J. (1992)` erwischen.)*

---

## 30. Warnung, wenn ein Gerät (Grow-Lampe, Lüfter, Heizung usw.) an sein sollte, aber keinen Strom zieht — was gibt es schon & was fehlt?

**Frage:**

> Wenn ein Growlight, Lüfter oder sonstiges Gerät an sein sollte, aber keinen Strom zieht, sollten wir eine Warnung zeigen — natürlich nur, wenn die dafür notwendigen Sensoren vorhanden sind.

**Antwort:**

**Sehr sinnvoll — ein Teil davon existiert bereits, aber es gibt noch klare Lücken (u. a. ausgerechnet bei der Abluft!).**

### Bestandsaufnahme im aktuellen Code

- **Bereits implementiert:**
  - **Grow-Lampe (`CONF_POWER_SENSOR`):** [`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py) prüft nach `90 s` Settle-Zeit auf `grow_light_no_power` (`< 8 W`, skaliert mit Dimmstufe) sowie in der Dunkelphase auf `grow_light_stuck_on` (`> 5 W`).
  - **Luftbefeuchter & Entfeuchter (`CONF_HUMIDIFIER_POWER_SENSOR`, `CONF_DEHUMIDIFIER_POWER_SENSOR`):** [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) (`_check_empty_tank_wattage`) warnt nach `60 s` bei `< 2,5 W` (`*_tank_empty_or_idle`).
  - **Bewässerungspumpe (`CONF_PUMP_POWER_SENSOR`):** Trockenlaufschutz bei zu geringer Leistung während eines Pulses (`locked_empty_reservoir`).
- **Aktuelle Lücken:**
  1. **Abluft (`CONF_EXHAUST_POWER_SENSOR`):** Das Sensor-Feld existiert bereits in Schritt 2 und wird für kWh gezählt, aber **nirgends auf `0 W`/Ausfall geprüft** — obwohl in `locale/de.json` sogar schon der Übersetzungsschlüssel `exhaust_fan_failure` vorbereitet ist!
  2. **Umluft (`1..N`), Heizung, Kühlung & Lung-Room-Geräte:** Haben bisher weder eine Power-Ausfallprüfung noch eine automatische Power-Sensor-Erkennung.

### Empfohlene Erweiterung (`S`–`M`)

1. **Abluft-Ausfallprüfung direkt aktivieren (`exhaust_fan_failure`):** Sobald `CONF_EXHAUST_POWER_SENSOR` verknüpft (und nicht geteilt) ist und die Abluft trotz `turn_on = True` nach `60 s` keine Leistung zieht → `device_fault` + Alarm-Trigger + Repair.
2. **Auto-Discovery für Smart-Plug-Power-Sensoren über `EntityRegistry`:** Hängt am selben HA-Device (`device_id`) eines verknüpften Aktors (Umluft, Heizung, Kühlung, Lampe, Befeuchter, Entfeuchter, Raumgeräte) eindeutig ein aktivierter `sensor.*` mit `device_class == power`, diesen automatisch für die Plausibilitätsprüfung nutzen — ohne das Setup mit vielen Extra-Feldern zu überladen.
3. **Wichtige Fehlalarm-Schutzregeln (u. a. aus deiner Live-Instanz verifiziert):**
   - **Sehr niedrige Schwelle für kleine EC-/Umluftlüfter (`<= 0,5 W`):** In deiner Live-Instanz zieht `Umluft Oben` auf Stufe 1 nur **`1,2 W`** und `Umluft Unten` **`3,2 W`** — ein zu hoher Schwellwert wie `2,5 W` würde Fehlalarme auslösen!
   - **Vorsicht bei Geräten mit eigenem internem Thermostat/Hygrostat (`climate.*`, `humidifier.*`, Heizung mit Drehregler):** Diese gehen bei erreichtem Zielwert intern auf `1–2 W` Standby, obwohl der Plug an ist → hier nur bei wirklich `~0 W` (ausgesteckt/defekt) oder bei anhaltender Zielverfehlung warnen.
   - **Weiterhin respektieren:** `60–90 s` Settle-Zeit, Startup-Grace-Period und `power_sensor_shared`-Ausschluss.

---

## 31. „Licht & Luftstrom“ auf dem Growbox-Dashboard in zwei getrennte Sektionen aufteilen — gute Idee?

**Frage:**

> Light und Airflow im Growbox-Dashboard vielleicht aufteilen? Momentan wirkt es etwas durcheinander.

**Antwort:**

**Ja, absolut — das löst das Durcheinander sofort und harmoniert perfekt mit mehreren anderen Ideen aus dieser Runde!**

### Warum das aktuell überladen wirkt

In [`_build_lighting_and_airflow_section()`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) (Zeilen 1419–1505) stecken derzeit vier verschiedene Themen in einer einzigen Sektion: externe Aktoren (Lampe, Abluft, Umluft, Befeuchter, Entfeuchter, Heizung, Kühlung), Licht-Modus/Max-Licht, Abluft-/Umluft-Limits und Pflege-/Nachtruhe-Schalter — was zudem das Grid-Alignment (Frage #5) durcheinandergebracht hat.

### Saubere Aufteilung in zwei eigenständige Sektionen

1. **Sektion „Beleuchtung“ (`_build_lighting_section`, capability-gated — im Trocknungszelt automatisch ausgeblendet):**
   - Heading-Badge: **`DLI`** *(nur wenn gemessen oder kalibriert — Frage #2)*
   - **24h-Lichtzyklus-Anzeige** *(Frage #9)*
   - **Grow-Lampe** (`columns="full"` mit vollem `friendly_name` nach Frage #1)
   - **Licht-Modus** & **Max. Licht** *(jeweils `columns="full"`, nur bei dimmbarer Lampe)*
2. **Sektion „Luftstrom & Klima-Aktoren“ (`_build_airflow_section`):**
   - Verknüpfte Lüfter & Klima-Aktoren (bzw. künftig die **Geräteübersicht mit Live-Grund & Exklusion** aus Frage #10)
   - Garantiert nebeneinander ausgerichtete Paare (Frage #5): **`Min./Max. Abluft`** (`6 + 6`) und **`Min./Max. Umluft`** (`6 + 6`)
   - **`Nachtruhe`** (und ggf. `Tür-Pflege`) sauber darunter.

### Zusätzliche Synergien

- Da die alte **Lung-Room-Summary-Sektion** vom Growbox-Tab entfällt (Frage #16), bleibt das 3-Spalten-Layout trotz der Aufteilung ausgewogen und kompakt.
- Für die **Dashboard-Modularisierung (Frage #6)** lassen sich `section: lighting` und `section: airflow` getrennt in eigenen Dashboards wiederverwenden.

---

## 32. AI Grow Check: „Optionaler“ aus der Frontend-Überschrift entfernen

**Frage:**

> AI Grow Check: Stichwort „optional“ aus der Headline im Frontend entfernen — unnötig.

**Antwort:**

**Volle Zustimmung — kleiner, sofort einleuchtender Feinschliff.**

- Die Box erscheint ohnehin nur, wenn der Nutzer bewusst eine `ai_task`-Entity verknüpft hat; „Optionaler“ gehört in Doku/Optionen, nicht in die Überschrift der aktiven Card.
- In [`locale/field_guide/de.json`](../../../custom_components/kraut_control/locale/field_guide/de.json) (Zeile 182) aktuell `"Optionaler AI Grow Check (Nur Lesen)"` → knackiger machen zu **`"AI Grow Check (Nur Lesen)"`** (EN in [`locale/field_guide/en.json`](../../../custom_components/kraut_control/locale/field_guide/en.json): **`"AI Grow Check (Read-Only)"`** — oder schlicht **`"AI Grow Check"`** mit dezenter *Nur-Lesen*-Badge daneben).

---

## 33. Aktivitätslog nach Manual Hold: Warum steht bei der Raumlüftung „0% → 20%“ statt „nach manueller Pause → 20%“?

**Frage:**

> Wenn man manuell bei einem Gerät eingreift (z. B. Zimmerlüfter auf Intensiv) und dann nach 30 Min. die Automatik wieder greift, steht da, dass der Lüfter von `0%` auf `20%` gestellt wurde — er war aber nicht auf `0%`. Wäre hier nicht ein Text wie „von gehalten zu 20%“ o. ä. besser?

**Antwort:**

**Absolut berechtigter Bug- & UX-Befund — hier greifen ein echter Auslese-Bug bei Meltem (`inactive` → `0%`) und fehlender Manual-Hold-Kontext im Logbook zusammen.**

### Ursache im Code (auch in deiner Live-Instanz verifiziert)

1. **`inactive` wird fälschlich als `0%` interpretiert:**
   - Bei deiner Meltem M-WRG-II steht `select.andi_room_ventilation_preset_mode` außerhalb eines aktiven Schnellmodus auf **`"inactive"`** (d. h. regulärer Basisbetrieb / nicht `0%` aus!).
   - [`RoomVentilationAdapter._read_hardware_state()`](../../../custom_components/kraut_control/adapters/composite.py) (Zeilen 614–616) behandelt `off_opt` (`"inactive"`) jedoch pauschal wie `STATE_OFF` (`is_on = False, level_pct = 0.0`).
   - [`command_state_transition()`](../../../custom_components/kraut_control/logbook.py) (Zeilen 168–169) macht aus `not prev_snap.is_on` dann automatisch `from_state = 0` → im Logbook erscheint fälschlicherweise **`Raumlüftung 0% → 20%`**.
2. **Kein Hinweis auf abgelaufenen Manual Hold:**
   - In [`lung_room.py`](../../../custom_components/kraut_control/lung_room.py) (Zeile 462) wird der Debouncer beim Ablauf eines Manual Holds zwar korrekt zurückgesetzt, aber der anschließende Logbook-Eintrag weiß nicht, dass es sich um die **Wiederübernahme nach einer manuellen Haltezeit** handelt.

### Saubere Lösung (`S`)

1. **`inactive` ≠ `0%` in `RoomVentilationAdapter`:** Wenn eine `select.*`-Entity auf `inactive` steht (regulärer Modus ohne Preset-Override), `level_pct = None` liefern statt `0.0` (und in `command_state_transition()` bei unbekanntem numerischem Vorzustand `from_state = None` lassen → `Raumlüftung → 20%` statt falscher `0% → 20%`).
2. **Klare Manual-Hold-Wiederübernahme im Logbook (`logbook.py` + `locale/{de,en}.json`):**
   - Wenn der erste Befehl nach Ablauf eines Manual Holds feuert, dies explizit kennzeichnen:
     - Ist der reale Vorzustand bekannt (z. B. `100 %`): **`Raumlüftung 100% → 20% (nach manueller Haltezeit · …)`**.
     - Ist der Vorzustand nicht numerisch bekannt (z. B. Meltem `inactive` / Preset): **`Raumlüftung (manuell gehalten) → 20% (…)`** — klar, ehrlich und ohne erfundene `0%`.

---

## 34. Multi-Tent in den Field-Guide-Graphen: Werden mehrere Live-Punkte angezeigt — und wie kennzeichnen wir sie sauber?

**Frage:**

> Werden in den Graphen im Guide auch mehrere Live-Punkte angezeigt, wenn man mehrere Growboxen hat? Wenn ja, sollte man auch irgendwie kennzeichnen, welcher Punkt welche Growbox ist.

**Antwort:**

### Aktueller Stand in [`frontend/src/field_guide/charts.ts`](../../../frontend/src/field_guide/charts.ts)

- **Phasen-Verlaufschart (`renderPhaseProfileChartSvg`):** Hebt zwar die Phasen-Spalten **aller** Zelte blau hervor, zeichnet aber nur **einen** Live-Punkt — nämlich für das oben im Zelt-Switcher ausgewählte Zelt — und beschriftet ihn in der Legende nur pauschal als `● Live` (ohne Zeltnamen). Bei 2+ Zelten ist dadurch nicht auf den ersten Blick klar, zu welchem Zelt der Punkt gehört.
- **VPD-Heatmap & DLI-Balken (Tab *Rechner*):** Zeigen ebenfalls nur **einen** Punkt für das oben gewählte Zelt (mit Label `Live` statt Zeltname).
- **Substrat-VWC-Korridore (`renderSubstrateVwcChartSvg`):** Zeichnet bei mehreren Bewässerungszonen desselben Zelts **mehrere Punkte** in derselben Farbe — der Zonenname steht nur im SVG-`<title>`-Tooltip (auf Mobilgeräten nicht sichtbar).

### Empfohlene Verbesserung (`S`)

1. **Phasen-Verlaufschart (Tab *Zielwerte*):** Alle konfigurierten Growboxen gleichzeitig als farbcodierte Live-Punkte zeichnen (`Zelt 1`, `Zelt 2`, …) und in der **Chart-Legende namentlich ausweisen** (`● Flower Tent 1` · `● Drying Tent 60/60`) — inkl. kleinem Versatz bei identischer Phase und Hover-`<title>`. Passt perfekt zu den `Aktiv · <Zelt>`-Badges in der Tabelle darunter.
2. **Rechner-Charts (VPD-Heatmap & DLI-Balken):** Weiter fokussiert auf das oben gewählte Zelt, aber in der Legende klar **`● {Zeltname}`** statt neutralem `● Live` anzeigen.
3. **Substrat-VWC-Korridore:** Bei `>= 2` Bewässerungszonen pro Substrat unterscheidbare Farben + Zonennamen in der Legende anzeigen (mobil lesbar ohne Hover).

---

## 35. Komplett eigenes HTML-Dashboard (`panel_custom`) statt Lovelace — sinnvoll oder zu viel Aufwand?

**Frage:**

> Sollten wir ein komplett eigenes HTML-Dashboard statt Home Assistant Lovelace nutzen? So wären wir deutlich flexibler, es ist aber natürlich auch mehr Aufwand. Was denkst du?

**Antwort:**

**Klare Empfehlung: Nein zu einem komplett eigenen HTML-Panel (`panel_custom`) — stattdessen beim *Hybrid-Ansatz* (Lovelace `sections` + gezielte Custom Cards) bleiben.**

### Warum der Hybrid-Ansatz für KrautControl deutlich besser passt

1. **Keine der aktuellen Dashboard-Schwächen liegt an Lovelace selbst:** Alle Schmerzpunkte aus dieser Runde (fehlende Gerätenamen #1/#25, Min/Max-Alignment #5, eingefrorene Status-Farbe #7, doppelte Metriken #15, Logbook-Höhe #26, Light/Airflow-Split #31) lassen sich direkt und dauerhaft in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard/__init__.py) lösen.
2. **Kein Nachbau von HA-Core-Komponenten:** Mit Lovelace bekommst du native Themes, `more-info`-Dialoge, Sparklines, `climate`-Controls, Logbook, `picture-entity`, `custom:webrtc-camera`, Companion-App-Verhalten und `export_dashboard_yaml` kostenlos — in einem eigenen HTML-Panel müsste man all das selbst bauen und bei HA-Updates nachpflegen.
3. **Volle Modularität für eigene Dashboards (Frage #6):** Ein monolithisches `panel_custom` lässt sich nicht als Einzelbaustein in ein bestehendes HA-Dashboard einbetten. Der Hybrid-Ansatz erlaubt dagegen sowohl das fertige KrautControl-Dashboard *als auch* einzelne Sektionen und Custom Cards in eigenen Dashboards.
4. **95 % der gestalterischen Freiheit genau dort, wo sie zählt:** Für die wirklich spezialisierten Ansichten reichen 4–5 fokussierte Custom Cards (perspektivisch in **TypeScript + Lit**, vgl. Frage #24):
   - *Field Guide* (existiert bereits)
   - *24h-Lichtzyklus* (Frage #9)
   - *Live-Geräteübersicht & Exklusion* (Frage #10)
   - *Grow-Tagebuch & Foto-Timeline* (Frage #14)
   - *Live-Phasen-Tipp* (Frage #6)

### Fazit

Lovelace `sections` als stabiles, snapshot-getestetes Grundgerüst behalten und gezielt dort eigene Lit/TS-Custom-Cards einsetzen, wo native HA-Karten an Grenzen stoßen — das liefert das beste Verhältnis aus Flexibilität, HA-Integration, Modularität und Wartbarkeit.

---

## 36. Sollten wir eine eigene API bauen?

**Frage:**

> Sollten wir eine API bauen?

**Antwort:**

**Kurzfassung: Nein zu einer separaten, eigenen REST-API — Home Assistant *ist* bereits eure API!** Gezielte interne WebSocket-/Datei-Endpunkte nur dort, wo HA-Services nicht reichen (Custom Cards & Binärbilder).

### Warum Home Assistants eingebaute API bereits alles abdeckt

- Alle **Entities** (`sensor`, `binary_sensor`, `climate`, `select`, `number`, `switch`), **Events** (`kraut_control_activity`) und **Service Actions mit `SupportsResponse`** (`export_run_data`, `export_dashboard_config`, `analyze_growbox`, `start_new_run`, `finish_run`, `capture_snapshot` — sowie künftig `set_actuator_exclusion` & `add_journal_entry`) sind automatisch über Home Assistants offizielle, authentifizierte **REST-API** (`/api/services/kraut_control/...?return_response`) und **WebSocket-API** erreichbar — inkl. Token-Auth, Rollenrechten und Reverse-Proxy-Support.
- Eine separate eigene REST-API würde nur doppelte Wartungslast, eigene Versionierung und unnötige Sicherheitsangriffsfläche schaffen, ohne echten Mehrwert für externe Clients (Skripte, n8n, Node-RED, MCP, Assist).

### Wo kleine, gezielte interne Endpunkte trotzdem sinnvoll sind

1. **Interne `websocket_api`-Commands** (wie bereits `kraut_control/dashboard_config`): Für unsere eigenen Custom Cards (`actuator_overview`, `phase_tip`, `journal`) — schnell, authentifiziert, kein Recorder-Overhead.
2. **Authentifizierte `HomeAssistantView` ausschließlich für Binärdaten:** Sicheres Ausliefern gespeicherter Snapshot-JPEGs / Timelapse-GIFs fürs Grow-Tagebuch (Frage #14) bzw. temporärer Foto-Uploads (Frage #20) — immer mit `requires_auth = True` und strenger Pfadvalidierung.
3. **Falls externe Tools einen kompakten Live-Status als 1 JSON-Antwort brauchen:** Lieber als native HA-Service-Action (`SupportsResponse.ONLY`) statt als eigene HTTP-Route — dann funktioniert sie überall in HA (REST, WebSocket, Automationen, Assist).

---

## 37. Bilder im Field Guide überarbeiten und den großen Guide (`docs/guide/`) reichhaltig bebildern — wie am besten angehen?

**Frage:**

> Bilder im Field Guide sollten wir überarbeiten — ich denke, das geht noch schöner. Außerdem sollten wir Bilder zum großen Guide hinzufügen.

**Antwort:**

**Absolut richtig — das wertet sowohl den Field Guide in Home Assistant als auch das GitHub-Handbuch massiv auf!**

### Bestandsaufnahme

- **Interaktiver Field Guide ([`frontend/src/field_guide/svgs.ts`](../../../frontend/src/field_guide/svgs.ts)):** Die aktuellen parametrischen SVGs sind zwar winzig und offline-fähig, wirken optisch aber noch sehr schlicht/technisch (glatte Grundformen ohne Blattzähnung, feine Blattadern oder klare Makro-Details).
- **Großes Handbuch ([`docs/guide/{de,en}/`](../../guide/README.md)):** Von **11 Kapiteln** haben aktuell nur **2 Kapitel** (Kapitel 05 & 07) je ein Übersichts-SVG — die übrigen 9 Kapitel sind weitgehend unbebildert.

### Empfohlene Gestaltung & Architektur

1. **Überarbeitung der Field-Guide-Illustrationen (`custom_components/.../frontend/field_guide/`):**
   - Aufwertung zu fein ausgearbeiteten **botanischen Vektor-Illustrationen** (gesägte Blattform, Haupt-/Seitenadern, realistische Chlorose-/Nekrose-Verläufe, klare Zonen-Hervorhebung an einer sauberen Pflanzen-Silhouette, Makro-Ausschnitte bei Schädlingen/Schimmel/Wurzeln) — bleibt gestochen scharf, Light-/Dark-Mode-kompatibel und winzig im Integrations-Paket.
   - Einheitliche Optik zwischen Dashboard-Card und den Übersichts-Postern in Kapitel 05 & 07.
2. **Bebilderung des großen Handbuchs (`docs/images/guide/`, bläht `custom_components/` nicht auf!):**
   - Gezielt **1–2 aussagekräftige, möglichst sprachneutrale Grafiken** (Symbole + Einheiten statt viel Fließtext → 1 Datei für EN & DE!) im einheitlichen wissenschaftlichen „Botanical Field Guide“-Stil (SVG oder kompaktes WebP):
     - **Kap. 00:** Zelt-Aufbau & Luftstrom-Querschnitt (Einlass → Umluft → AKF/Abluft → Lung Room)
     - **Kap. 01:** Lebenszyklus-Zeitstrahl & Vergleich Photoperiodisch vs. Autoflower
     - **Kap. 02:** PPFD-Verteilung, Abstandsgesetz & DLI-Kurve
     - **Kap. 03:** Blatt-VPD-Karte & gekoppeltes System Growbox ↔ Lung Room ↔ Außenluft (`g/m³`)
     - **Kap. 04:** Dryback-Kurven (Standard-Erde vs. Living Soil vs. Coco/Rockwool — Pulse & Soak)
     - **Kap. 05:** pH-Nährstoffverfügbarkeits-Chart + überarbeitetes Mangel-Poster
     - **Kap. 06:** Trainingsmethoden-Übersicht (LST, Topping, SCROG, Lollipopping)
     - **Kap. 07:** Überarbeitetes Stress-/Schädlings-/Schimmel-Poster
     - **Kap. 08:** **Trichom-Reifegrade** (klar → milchig → bernstein auf Brakteen vs. Zuckerblättern!) + `60/60`-Trocknung & Curing-Zone
     - **Kap. 10:** Taupunkt- & `P0`–`P4`-Regelungsdiagramm
3. **Lizenz- & Pflege-Vorteil:** Eigene Vektor- und generierte Botanical-Illustrationen sind zu 100 % frei von fremden Foto-Urheberrechten und stilistisch aus einem Guss (sowie perfekt für Light/Dark-Mode per `<picture>`).

---

## 38. CI, GitHub-Branch-Schutz & `AGENTS.md` auf strikten Branch- & PR-Workflow umstellen

**Frage:**

> CI updaten: Immer nur auf Branches arbeiten, nie direkt auf `main` pushen erlauben, `AGENTS.md` entsprechend updaten, sodass automatisch ein Branch erstellt, ein PR eröffnet, auf CI gewartet und dann gemergt & der Branch wieder gelöscht wird — eben der Standard / Best Practice.

**Antwort:**

**Absolut sinnvoll — das ist der goldene Standard für saubere, agentengestützte Entwicklung.**

### 3 Bausteine, die sauber zusammenspielen müssen

1. **GitHub Repository Ruleset für `main` (erzwingt das Verbot direkter Pushes serverseitig):**
   - *Require a pull request before merging* (`required_approving_review_count: 0` im Solo-Repo, damit nach grüner CI direkt gemergt werden kann, aber direkte Pushes auf `main` blockiert sind).
   - *Require status checks to pass* (am besten gegen einen einzelnen Aggregator-Job `CI Gate`, + *Require branches to be up to date*).
   - *Block force pushes* & *Restrict deletions* auf `main`.
   - In den Repo-Settings **„Automatically delete head branches“** aktivieren.
2. **Feinschliff in [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml):**
   - **`concurrency`-Gruppe ergänzen** (`cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}`), damit ältere PR-Runs bei neuen Commits abgebrochen werden, `main`-Runs aber immer durchlaufen.
   - **Zentralen Aggregator-Job (`CI Gate`)** am Ende von `ci.yml` ergänzen (`needs: [...]`, `if: always()`), damit das Ruleset nur **einen** Check pinnen muss und künftige neue Jobs automatisch mitgeschützt sind.
   - **Wichtig für [`release.yml`](../../../.github/workflows/release.yml):** `push: branches: [main]` in `ci.yml` unbedingt behalten, da `release.yml` (Zeile 58) gezielt auf den grünen `ci.yml`-Run des Merge-Commits auf `main` prüft.
3. **Standard-Workflow in [`AGENTS.md`](../../../AGENTS.md) festschreiben:**
   - Niemals direkt auf `main` arbeiten/pushen.
   - Ablauf für jede Aufgabe:
     1. Aktuelles `main` ziehen → Feature-Branch anlegen (`feat/...`, `fix/...`, `docs/...`, `chore/...`).
     2. Lokal `make check` bestehen, Conventional Commits erstellen, Branch pushen.
     3. PR mit `gh pr create` öffnen.
     4. Mit `gh pr checks --watch` auf vollständige grüne CI warten (bei Fehlern auf demselben Branch fixen — niemals Branch-Protection umgehen).
     5. Nach grüner CI mit `gh pr merge --squash --delete-branch` (oder `--merge`) mergen, lokal zurück auf `main` (`git pull --ff-only`) und lokalen Branch löschen.
     6. Bei Releases nach dem Merge des Release-PRs den grünen `main`-CI-Run abwarten, bevor der `vX.Y.Z`-Tag gepusht wird.
