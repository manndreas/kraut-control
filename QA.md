# KrautControl — Fragen & Antworten

Dokumentation der schrittweisen Q&A-Runde zur Home-Assistant-Integration `kraut_control`.

---

## 1. Tatsächlich konfigurierte Werte im Field Guide anzeigen, wenn sie von den Empfehlungen abweichen — gute Idee?

**Frage:**

> Im Guide die tatsächlich konfigurierten Werte mit anzeigen, falls sie von den Empfehlungen abweichen; meinst du, das ist eine gute Idee?

**Antwort:**

**Ja, das ist eine sehr gute Idee** — unter der Voraussetzung, dass Abweichungen **additiv** (Empfehlung *plus* konfigurierter Wert) und **nur bei tatsächlicher Abweichung** angezeigt werden.

### Warum das sinnvoll ist

1. **Transparenz & Fehlersuche genau am richtigen Ort:**
   Wer im Field Guide nachschlägt (z. B. bei Blatt-Symptomen oder beim Prüfen der Zielwerte), will wissen, ob das eigene Zelt überhaupt nach Standard läuft. Wenn vor Wochen ein Temperatur-Offset (`+2 °C`), ein VPD-Offset, ein eigenes Phasen-Rezept (`phase_recipe`), eine andere Autoflower-Photoperiode (`20/4`) oder eigene Bewässerungspulse eingestellt wurden, macht ein direkter Vergleich *Empfehlung vs. aktiv konfiguriert* solche Abweichungen sofort sichtbar.
2. **Schließt eine reale Lücke im aktuellen Stand:**
   - **Growbox-Cockpit ([`build_phase_tip_markdown`](./custom_components/kraut_control/frontend/field_guide.py)):** Zeigt in der Kopfzeile bereits die effektiven Zielwerte (`effective_targets`), kennzeichnet aber nicht, dass/wo sie vom Standardprofil abweichen — während die Bullet-Tipps darunter noch feste Standardzahlen nennen.
   - **Field-Guide-Tab ([`build_field_guide_view`](./custom_components/kraut_control/frontend/field_guide.py) & [`kraut-control-field-guide-card.js`](./custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)):** Zeigt trotz `Aktiv · <Zelt>`-Badge derzeit nur die eingebauten `PHASE_PROFILES` / `SUBSTRATE_PROFILES` (ohne Offsets, Custom Recipes oder abweichende Bewässerungspulse). Zudem werden `autoflower_hours_on`, `carbon_filter_installed` und `propagation_dome_used` aktuell in [`dashboard.py`](./custom_components/kraut_control/frontend/dashboard.py) nur vom ersten konfigurierten Zelt (`first_entry`) übernommen.
3. **Kein Rauschen bei Standard-Setups (Progressive Disclosure):**
   Da die Zusatzanzeige nur erscheint, wenn ein Wert wirklich abweicht, bleibt die Ansicht für Standard-Nutzer komplett unverändert und aufgeräumt.

### Worauf man achten sollte (Fallstricke)

1. **Empfehlung nicht überschreiben, sondern gegenüberstellen:**
   Der Guide dient als wissenschaftliche Referenz. Der Standardwert sollte immer sichtbar bleiben und die eigene Abweichung klar davon abgesetzt werden (idealerweise inkl. Grund/Quelle, z. B. *Offset*, *Custom Recipe*, *AKF-Limit*).
2. **Multi-Tent sauber handhaben:**
   Wenn mehrere Zelte in derselben Phase unterschiedlich konfiguriert sind, werden überladene Tabellenzellen auf Mobilgeräten schnell unleserlich. Eine kompakte Zusammenfassung „Abweichungen in deinen Zelten“ direkt über/unter der Matrix oder dezente Sub-Zeilen pro abweichendem Zelt skalieren deutlich besser.
3. **Sinnvollen Umfang wählen:**
   - **Sinnvoll im Guide:** Photoperiode (Autoflower / Custom Recipe), Tag-/Nacht-Temperatur (inkl. Offsets / Recipe), Ziel-rF (inkl. AKF-Cap / Anzuchthaube / Recipe), Blatt-VPD (inkl. Offset / Recipe), Blatt-Temperatur-Offset, Bewässerungs-Pulsdauer (`pulse_seconds` vs. Substrat-Standard) sowie ggf. Curing-Burp-Schwelle (`burp_alert_rh_pct` falls ≠ `64 %`).
   - **Nicht sinnvoll im Guide:** Reine Hardware-/Komfort-Parameter wie `min_exhaust_pct`, `quiet_max_fan_pct` oder `manual_hold_minutes`.
4. **Aktualität im Frontend bedenken:**
   Die Dashboard-Konfiguration wird über die Lovelace-Strategy beim Laden der View in Python erzeugt. Werden Offsets über `number`-Entities zur Laufzeit geändert (ohne ConfigEntry-Reload), spiegelt eine rein statisch in Python generierte Card-Config die Änderung erst beim nächsten Dashboard-Reload wider — oder man liest entsprechende Werte bzw. aktualisiert sie gezielt über `hass.states` in der JS-Card.
5. **Doppelung im Field-Guide-Tab vermeiden:**
   Im Field-Guide-Tab existieren aktuell sowohl die Tabellen in der interaktiven JS-Card (*Targets*-Tab) als auch die Markdown-Tabellen darunter. Die Abweichungsanzeige sollte konsistent geplant werden (z. B. primär im Cockpit-Tipp + in der interaktiven Card bzw. als kleiner Abweichungsblock).

### Empfohlene Umsetzung (Kurzskizze)

- **Cockpit-Tipp ([`build_phase_tip_markdown`](./custom_components/kraut_control/frontend/field_guide.py)):** Effektive Ziele mit dem Basis-`PhaseProfile` vergleichen; bei Abweichung kompakt anzeigen (z. B. aktive Werte + Hinweis auf den Standardwert / das aktive Custom Recipe).
- **Field-Guide-Tab ([`dashboard.py`](./custom_components/kraut_control/frontend/dashboard.py) + [`kraut-control-field-guide-card.js`](./custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)):** `active_entries` für alle Zelte (auch bei 1 Zelt) um tatsächlich abweichende Zielwerte inkl. Ursache anreichern und im *Targets*-Tab nur dann eine kompakte Gegenüberstellung anzeigen, wenn mindestens eine Abweichung vorliegt.

---

## 2. Sollten wir mehr dedizierte Adapter für gängige Marken einbauen?

**Frage:**

> Sollten wir mehr dedicated adapters für gängige Marken einbauen?

**Antwort:**

**Kurzfassung: Nein für „Marken-Adapter auf Vorrat“ — Ja für sehr wenige, markenunabhängige *Muster*-Adapter (Composite Patterns) bei echtem Multi-Entity-Bedarf.**

### Warum das aktuelle Design bereits fast alle Marken abdeckt

KrautControl ist bewusst auf Home Assistants Standard-Entity-Domains aufgebaut (`light`, `fan`, `switch`, `number`, `select`, `humidifier`, `climate`, `valve`, `cover` in [`adapters/entities.py`](./custom_components/kraut_control/adapters/entities.py)) und hat `"requirements": []`. Selbst die beiden bestehenden Composite-Adapter in [`adapters/composite.py`](./custom_components/kraut_control/adapters/composite.py) sind architektonisch keine Marken-Treiber, sondern lösen **Multi-Entity-Steuerungsmuster**:

- **`AcInfinityUisAdapter`:** Verknüpft eine Stufen-Entity (`number.*`, `0–10`) mit einem separaten Modus-`select.*` (`On`/`Off`/`Auto`/`VPD`/`Schedule`) und erkennt Regelkonflikte, damit KrautControl nicht gegen eine interne Controller-Automatik arbeitet.
- **`RoomVentilationAdapter`:** Steuert zentrale/dezentrale Raumlüftungen (z. B. Meltem, Zehnder, Vallox) über `fan`/`select` + optionalem separatem `extract_fan` inkl. transientem Snapshot/Restore und Standby-Freigabe.

Alle gängigen Einzelgeräte (SANlight/Mars Hydro/Spider Farmer/Lumatek über Shelly 0–10 V, ESPHome, Zigbee/Matter; Prima Klima/Systemair/Ruck EC-Lüfter; Trotec/Comfee/Midea/Govee/Levoit Luft(ent)feuchter & Heizungen) laufen bereits sauber über die generischen Entity-Adapter.

### Warum markenspezifische Adapter meist ein Anti-Pattern sind

1. **Hohe Wartungslast ohne eigene Hardware:** Third-Party-HACS-Integrationen (z. B. Spider Farmer GGS, Vivosun GrowHub, Mars Hydro, Govee, Tuya) ändern Entity-Strukturen, `select`-Optionen oder Attribute regelmäßig. Ohne physisches Testgerät brechen markenspezifische Adapter leicht stillschweigend.
2. **UI- und Komplexitäts-Bloat:** Jeder Marken-Sonderweg drückt in `config_flow.py` / `options_flow.py` und untergräbt das Prinzip *Progressive Disclosure* (`<= 3` Setup-Schritte) sowie das Kernversprechen „100 % markenunabhängig“.
3. **Falsche Schicht:** Protokoll-, Cloud- oder BLE-Eigenheiten gehören in die jeweilige Geräte-Integration (HA Core, ESPHome, HACS), nicht in KrautControl.

### Wo sich neue (musterbasierte) Composite-Adapter wirklich lohnen

Statt nach Marken solltest du nach **wiederkehrenden Multi-Entity-Lücken** priorisieren, die viele Marken gleichzeitig lösen:

1. **Höchster Praxisnutzen — `SwitchedDimmerAdapter` (`switch` + `number`/`light`):**
   Viele LED-Treiber (MeanWell, SANlight, Mars Hydro, Spider Farmer) und EC-Lüfter dimmen per `0–10 V` / PWM nur bis ~`10 %` herunter und schalten bei `0 V` nicht komplett stromlos (Standby-Verbrauch oder leichtes Nachglimmen in der Blüte-Dunkelphase). Deshalb hängen viele Grower zusätzlich einen Smart-Plug (`switch.*`) davor. Aktuell akzeptiert `CONF_GROW_LIGHT` in [`adapters/factory.py`](./custom_components/kraut_control/adapters/factory.py) nur eine einzige Entity. Ein generischer *Switch + Dimmer*-Adapter ist 100 % markenagnostisch und hilft sofort bei fast allen dimmbaren LEDs/EC-Lüftern.
2. **Verallgemeinerung von `AcInfinityUisAdapter` (nur bei echtem Nutzerbedarf):**
   Aktuell wird `AcInfinityUisAdapter` in [`adapters/factory.py`](./custom_components/kraut_control/adapters/factory.py) nur für `CONF_EXHAUST_FAN` instanziiert — nicht für Grow-Lights oder Umluft-Ports am selben UIS-Controller. Wenn Nutzer-Issues mit konkreten Entity-Dumps für AC-Infinity-Licht/Umluft oder ähnliche Smart-Hubs (z. B. Vivosun GrowHub, Spider Farmer GGS mit `mode_select` + `level_number`) auftauchen, lohnt sich eine Verallgemeinerung zu einem generischen `ModeAndLevelAdapter` statt einzelner Marken-Klassen.
3. **Doku statt Code für den Rest:**
   Für gängige Marken-Kombinationen (z. B. *AC Infinity UIS*, *SANlight/MeanWell + Shelly 0–10 V*, *Prima Klima EC + ESPHome*, *Trotec/Govee + Smart Plug mit Power-Sensor*) bringt eine kompakte „Hardware-Rezepte / Getestete Setups“-Doku in `docs/` deutlich mehr Nutzerwert bei null Wartungsrisiko.

---

## 3. Warum heißt es „60/60 Drying“?

**Frage:**

> Warum heißt es 60/60 Drying?

**Antwort:**

**„60/60“ kommt aus dem US-amerikanischen Raum und steht für `60 °F` (≈ `15,5 °C`) und `60 %` relative Luftfeuchte (rF).**

### Fachlicher Hintergrund

Die Faustformel beschreibt das klassische Klima für langsames, aromenschonendes Trocknen über etwa `10–14 Tage`:

- **Kühl (`60 °F` / niedriges Temperaturniveau):** Flüchtige Monoterpene (z. B. Myrcen, Limonen) verflüchtigen sich bei Wärme deutlich schneller; kühlere Luft erhält Aroma und Wirkstoffe.
- **Mittlere Luftfeuchte (`60 % rF`):** Feucht genug, damit die Außenschicht nicht binnen 3–4 Tagen knusprig austrocknet (**Case Hardening**) und Chlorophyll-Abbau („Heu“-Vermeidung) langsam ablaufen kann — gleichzeitig trocken genug, um Schimmel (*Botrytis*) zu verhindern.

### Umsetzung in KrautControl

In KrautControl wird „60/60“ als etablierter Szenebegriff im Namen der Phase verwendet (`Drying (60/60)` / `Trocknung (60/60)`). Die tatsächlich hinterlegten Zielwerte in [`engine/profiles.py`](./custom_components/kraut_control/engine/profiles.py) sind jedoch bewusst wohnraumtauglich auf **`18,0–20,0 °C`** und **`55–60 % rF`** (hartes Maximum `62 % rF`, VPD `0,75–1,05 kPa`) ausgelegt.

Der Grund ist auch in Kapitel 08 ([`docs/guide/de/08-ernte-trocknung-und-curing.md`](./docs/guide/de/08-ernte-trocknung-und-curing.md)) erläutert: Echte `15,5 °C` (`60 °F`) lassen sich im normalen Wohnraum ohne Klimakammer/AC kaum halten und erhöhen an kühlen Flächen das Taupunkt-Risiko, während `18–20 °C` bei `55–60 % rF` den praxisnahen Kompromiss im selben langsamen Trocknungs-VPD-Fenster treffen.

### Ergänzung / To-do-Idee: Terminologie direkt im Programm erklären

**Anmerkung:**

> Wir sollten diese Terminologie irgendwo im Programm erklären.

**Konkreter Befund & passende Stellen im Programm:**

Aktuell taucht „60/60“ an vielen Stellen direkt in der Home-Assistant-UI auf (`Trocknung (60/60)` in Phasen-Auswahl, Bestätigungsdialogen, Cockpit-Tipp und Field-Guide-Tab), die Erklärung (`60 °F ≈ 15,5 °C / 60 % rF`) steht bisher aber nur im externen GitHub-Handbuch (Kapitel 08). Sinnvolle Stellen für eine kurze Inline-Erklärung direkt in der UI:

1. **Cockpit-Phasen-Tipp ([`frontend/field_guide.py`](./custom_components/kraut_control/frontend/field_guide.py), `_PHASE_GUIDANCE[GrowthPhase.DRYING]`):** Im ersten Tipp direkt ein kurzer Klammerzusatz, z. B. *„Langsame `60/60`-Trocknung (US-Faustformel `60 °F ≈ 15,5 °C` / `60 % rF`, wohnraumtauglich auf `18–20 °C` & `55–60 % rF`)“*.
2. **Field-Guide-Tab — Trocknungs-Checkliste & Kapitel-08-Kurzfassung ([`frontend/field_guide.py`](./custom_components/kraut_control/frontend/field_guide.py) & [`frontend/kraut-control-field-guide-card.js`](./custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)):** Derselbe knappe Hinweis in der Checkliste sowie in der Kurzfassung von Kapitel 08, damit die Bedeutung direkt im Dashboard (und per Kapitel-Suche nach `60/60`) sichtbar ist.
3. **Tech-Doku ([`docs/DRYING_AND_CURING.md`](./docs/DRYING_AND_CURING.md)):** Kurze Einordnung direkt in der Einleitung (Begriffsherkunft + warum KrautControl `18–20 °C` / `55–60 % rF` als Standard nutzt).

---

## 4. Die Kameraintegration funktioniert nicht mit meinem WebRTC-Setup in HA — wie könnte man das lösen?

**Frage:**

> Die Kameraintegration funktioniert nicht mit meinem derzeitigen WebRTC-Setup in HA. Wie könnte man das lösen?

**Antwort:**

### Ursache im aktuellen KrautControl-Code

Im aktuellen Stand gibt es drei konkrete Engstellen für WebRTC-Setups:

1. **Nur `camera.*` / `image.*`-Entities auswählbar ([`flow_helpers.py`](./custom_components/kraut_control/flow_helpers.py)):** Wer `AlexxIT/WebRTC` (`custom:webrtc-camera`) direkt mit einer `rtsp://`-URL oder einem `go2rtc`-Streamnamen ohne HA-Kamera-Entity nutzt, kann gar nichts auswählen.
2. **Hart verdrahtetes `picture-entity` mit `camera_view: "auto"` ([`frontend/dashboard.py`](./custom_components/kraut_control/frontend/dashboard.py)):**
   - `camera_view: "auto"` zeigt in Home Assistant standardmäßig nur periodische Standbilder — das eingebaute HA-Core-WebRTC startet erst bei `camera_view: "live"`.
   - Wer zwingend `custom:webrtc-camera` braucht (z. B. wegen H.265/HEVC, MSE-Fallback, speziellem `go2rtc`-Routing oder direkter Stream-URL), kann diese Karte aktuell nicht über die Dashboard-Strategy nutzen.
3. **Snapshots verlangen `camera.async_get_image()` ([`snapshots.py`](./custom_components/kraut_control/snapshots.py)):** Stream-only-Kameras ohne konfigurierte Still-Image-URL liefern dort keinen JPEG-Frame, sodass tägliche Snapshots und Timelapse-GIFs scheitern.

### Sofort-Workaround im eigenen HA-Setup (ohne Code-Änderung)

Falls `go2rtc` (als Add-on, in HA Core oder via `AlexxIT/WebRTC`) im Einsatz ist, lässt sich in HA eine **Generic Camera**-Entity anlegen:

- **Standbild-URL (Still Image URL):** `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` → liefert sofort JPEGs für `picture-entity` *und* für `snapshots.py` / Timelapse.
- **Stream-Quelle (Stream Source URL):** `rtsp://<go2rtc-host>:8554/<stream_name>` → ermöglicht auch natives HA-Core-WebRTC.

### Saubere Lösungen in KrautControl (empfohlene Erweiterungen)

1. **`camera_view` konfigurierbar machen (`auto` vs. `live`):**
   Kleinster Eingriff in [`frontend/dashboard.py`](./custom_components/kraut_control/frontend/dashboard.py) & OptionsFlow: In der Zelt-Detailansicht optional `camera_view: "live"` erlauben (in der Multi-Tent-Übersicht ggf. weiter `auto` zum Bandbreitensparen). Damit funktioniert Home Assistants natives Core-WebRTC direkt out of the box.
2. **Optionalen Karten-Typ `custom:webrtc-camera` unterstützen:**
   In den Kamera-Optionen optional auswählbar machen:
   - *Standard (`picture-entity`)* wie bisher, **oder**
   - *WebRTC Camera Card (`custom:webrtc-camera`)* mit Übergabe der gewählten `camera.*`-Entity **oder** einer optionalen Stream-URL / `go2rtc`-Stream-ID.
   Bleibt komplett optional (kein harter HACS-Zwang), deckt aber AlexxIT WebRTC, MSE-Fallback, H.265 und URL-only-Streams sauber ab.
3. **Live-Ansicht und Snapshot-Quelle optional entkoppeln:**
   Wenn für den Live-Stream eine reine WebRTC/RTSP-URL genutzt wird, können tägliche Snapshots & Timelapse weiterhin sauber funktionieren, wenn man optional eine separate `camera.*`/`image.*`-Snapshot-Entity (z. B. über `go2rtc /api/frame.jpeg` als Generic Camera) oder einen `go2rtc`-Frame-Fallback unterstützt. (Eine HA-Entity als Snapshot-Quelle ist dabei sicherer und HA-idiomatischer als beliebige unvalidierte HTTP-URLs im Backend.)

---

## 5. Konfigurierbare Lung-Room-Schwellwerte (z. B. Schlafzimmer nicht unter 20 °C) — können wir das schon?

**Frage:**

> Konfigurierbare Schwellwerte, z. B. dass es im Lung Room nicht weniger als 20 Grad haben darf — können wir das schon? Ein gängiger Use Case ist eine Growbox im Schlafzimmer; manche mögen da halt eine bestimmte Temperatur.

**Antwort:**

**Nein, aktuell noch nicht für die Lung-Room-Temperatur.**

### Aktueller Stand im Code

- Im Lung-Room-Subentry ([`flow_helpers.py`](./custom_components/kraut_control/flow_helpers.py), `build_lung_room_schema`) ist derzeit **nur die Feuchte-Obergrenze** konfigurierbar: `max_room_rh_pct` (Standard: `62,0 %`).
- Für die **Raumtemperatur** sind in [`engine/controller.py`](./custom_components/kraut_control/engine/controller.py) (`_build_lung_room_demand`) aktuell feste Werte hardcodiert:
  - **Beim Kühlen (`req_cool`):** `target_room_temp_c = max(16.0, temp_band.low - 1.5)` — ein Schlafzimmer kann also bis auf **`16,0 °C`** heruntergekühlt werden.
  - **Beim Heizen (`req_heat`):** `target_room_temp_c = min(26.0, temp_band.midpoint)` — der Raum kann bis auf **`26,0 °C`** aufgeheizt werden.
- Auch die **Raumlüftung** (`room_ventilation_entity`, z. B. Meltem) prüft bei `req_cool` / `req_dehum` (`75 %`) oder `room_mold_breach` (`100 %`) aktuell **keine** Mindest-Raumtemperatur, wenn kalte Außenluft angesaugt wird.
- Für das Schlafzimmer-Szenario gibt es bisher nur **Ruhezeiten** (`quiet_hours_enabled`, `quiet_max_fan_pct`, `quiet_max_circulation_pct`) zur Geräuschbegrenzung, aber kein Raum-Temperaturband.

### Warum sich das sehr lohnt & wie man es sauber umsetzen würde

Der Use Case „Growbox im Schlaf- oder Wohnzimmer“ ist absolut typisch — im Schlafzimmer wollen viele ein enges Komfortband (z. B. **nicht unter `19–20 °C`**, aber auch **nicht über `21–22 °C`**). Das passt perfekt ins bestehende Lung-Room-Modell:

1. **Zwei optionale Felder im `lung_room`-Subentry:**
   - `min_room_temp_c` (Standard `16,0 °C` → rückwärtskompatibel)
   - `max_room_temp_c` (Standard `26,0 °C` → rückwärtskompatibel)
   Beide werden über `_sync_shared_lung_room_siblings` in [`subentry_flow.py`](./custom_components/kraut_control/subentry_flow.py) automatisch zwischen Zelten im selben Lung Room synchronisiert.
2. **Wirkung als passiver Komfort-Guardrail (empfohlen statt aktiver Raumheizung):**
   - **Kühlung / AC (`req_cool`):** Unterdrücken, sobald der Lung Room bereits `<= min_room_temp_c` ist; Zieltemperatur nach unten auf `min_room_temp_c` begrenzen.
   - **Heizung (`req_heat`):** Unterdrücken, sobald der Lung Room bereits `>= max_room_temp_c` ist; Zieltemperatur nach oben auf `max_room_temp_c` begrenzen.
   - **Raumlüftung (`desired_vent_pct`):** Wenn der Raum bereits `<= min_room_temp_c` ist und Außenluft kälter ist, keinen `P3`-Lüftungs-Boost mehr auslösen (nur echter `P1`-Bausubstanz-/Schimmelschutz überstimmt im Ernstfall Komfortgrenzen — sauber passend zur `P0`–`P4`-Hierarchie).
   - **Kein Konflikt mit bestehender Hausheizung:** Als passiver Guardrail verhindert KrautControl, dass *eigene* Kühlung/Lüftung/Heizung das Schlafzimmer ungemütlich macht, ohne gegen bestehende Heizkörperthermostate oder Nachtabsenkungen zu arbeiten.
3. **Optionaler Ausbau später:** Falls gewünscht, ließen sich `min_room_temp_c` / `max_room_temp_c` später zusätzlich als `number`-Entities am Lung-Room-Device exposen (damit Nutzer per HA-Automation z. B. tagsüber andere Schlafzimmer-Grenzen setzen können als nachts).

---

## 6. Ein „Nerd-Kapitel“ im Grow Guide mit den mathematischen und physikalischen Formeln der Integration — gute Idee?

**Frage:**

> Wie findest du diese Idee: Wir fügen im Grow Guide noch ein Kapitel für Nerds ein mit mathematischen Formeln und physikalischen Formeln und so weiter… was wir in der Integration nutzen?

**Antwort:**

**Sehr starke Idee — passt perfekt zu KrautControl und zur Home-Assistant-Zielgruppe.**

### Warum das richtig gut passt

1. **Stärkt die Positionierung als „physics-aware autopilot“:** Viele Home-Assistant-Nutzer sind technik- und datenaffin und wollen nachvollziehen können, *wie* KrautControl Leaf-VPD, Taupunkt, Entfeuchtungs-Machbarkeit oder DLI tatsächlich berechnet.
2. **Hält die Praxis-Kapitel `00–09` schlank:** Einsteiger lesen Kapitel `00–09` ohne Formel-Hürde weiter in ~5–6 Min., während Technik-Fans gezielt in ein **Kapitel `10 — Physik, Formeln & Regelungstechnik`** springen können.
3. **Echter Mehrwert statt generischer Theorie:** [`docs/PHASES_AND_VPD.md`](./docs/PHASES_AND_VPD.md) erklärt das Verhalten bisher nur konzeptionell ohne Gleichungen. In [`custom_components/kraut_control/engine/`](./custom_components/kraut_control/engine) stecken aber bereits lauter echte, sauber implementierte Modelle, die dort 1:1 dokumentiert werden können.

### Welche realen Formeln aus KrautControl ins Kapitel gehören

- **Psychrometrie ([`engine/psychrometrics.py`](./custom_components/kraut_control/engine/psychrometrics.py)):**
  - Sättigungsdampfdruck $e_s(T)$ nach **Alduchov & Eskridge (1996)** (Magnus-Formel: $a = 0{,}61094\text{ kPa}$, $b = 17{,}625$, $c = 243{,}04\text{ °C}$)
  - Luft-VPD vs. **Blatt-VPD** ($\max(0,\, e_s(T_\text{leaf}) - e_a)$), inkl. 15-Minuten-Stomata-Rampe (`-1,5 °C` Tag ↔ `0,0 °C` Nacht) und IR-Clamping (`±5 °C`)
  - **Analytischer Taupunkt** $T_d$ & **Taupunktabstand** ($T_\text{leaf} - T_d$ gegen *Botrytis*)
  - **Absolute Luftfeuchte** in $\text{g/m}^3$ über das ideale Gasgesetz ($\text{AH} = \frac{e_a \cdot 2166{,}74}{T + 273{,}15}$) — plus anschauliches Rechenbeispiel, warum `21 °C / 70 % rF` im Lung Room absolut *trockener* sein kann als `26 °C / 60 % rF` im Zelt
  - **Konstante-AH-Prognose** (`estimate_rh_at_temperature_pct`) zur Vorhersage von Nacht-rF-Spitzen beim Abkühlen
  - **Quadratisches AKF-Verschleißmodell** oberhalb `60 % rF`: $1 + \left(\frac{\text{rF} - 60}{10}\right)^2$
- **Licht & Photobiologie ([`engine/profiles.py`](./custom_components/kraut_control/engine/profiles.py), [`engine/photoperiod.py`](./custom_components/kraut_control/engine/photoperiod.py)):**
  - **PPFD ↔ DLI** ($\text{DLI} = \text{PPFD} \cdot h_\text{on} \cdot 0{,}0036$) und zeitdiskrete DLI-Integration pro Tick
  - **Lux → PPFD**-Faktor (`0,0185` für Vollspektrum-Weiß-LEDs) inkl. Grenzen bei anderen Spektren
  - **Lineares Thermal Dimming** zwischen `31 °C` und `43 °C` (P0-Abschaltung) sowie PPFD-Slew-Rate-Begrenzung (`<= 2 % / Tick`)
- **Sensorfusion & Regelungstechnik ([`engine/fusion.py`](./custom_components/kraut_control/engine/fusion.py), [`engine/controller.py`](./custom_components/kraut_control/engine/controller.py)):**
  - Median-Ausreißerfilter ab `>= 3` Sensoren (`±4 °C`, `±12 % rF`) und gewichtete `CANOPY_PRIORITY`-Fusion (`3,0 / 1,5 / 1,0`)
  - **PI-Abluftregler mit asymptotischem Anti-Windup** (Einfrieren des Integrals bei erreichter Lung-Room-Autoritätsgrenze)
  - Kurzübersicht zur deterministischen `P0`–`P4`-Priorisierung und Multi-Tent-Arbitrierung ([`engine/arbiter.py`](./custom_components/kraut_control/engine/arbiter.py))

### Tipps für eine richtig gute Umsetzung

- **Kurze Rechenbeispiele pro Formel:** Zu jeder Gleichung ein 1–2-zeiliges Praxisbeispiel macht den Unterschied zwischen „trockener Formelsammlung“ und echtem „Aha!“-Erlebnis.
- **GitHub-LaTeX nutzen:** GitHub rendert `$...$` / `$$...$$` nativ sauber; in der HA-Dashboard-Card (`CHAPTERS_QUICK`) reichen wie bei den anderen Kapiteln 3 prägnante Klartext-Bullets + Link zum Vollkapitel.
- **Sync-Checkliste aus [`AGENTS.md`](./AGENTS.md) mitnehmen:** EN + DE strukturgleich (`docs/guide/{en,de}/10-*.md`), Kapitelübersicht in beiden `README.md`, `CHAPTERS` in [`frontend/field_guide.py`](./custom_components/kraut_control/frontend/field_guide.py), `CHAPTERS_QUICK` in [`frontend/kraut-control-field-guide-card.js`](./custom_components/kraut_control/frontend/kraut-control-field-guide-card.js) sowie [`test_field_guide.py`](./tests/components/kraut_control/test_field_guide.py) (`len(md_files)` + ggf. Konstanten-Sync-Check) und „Kraut“-Terminologie beachten.

---

## 7. Im Field Guide stehen die Phasen-Zielwerte doppelt (oben im Tab und immer noch einmal unten) — wie lösen?

**Frage:**

> Im Guide stehen die Phasen-Zielwerte immer unten da. Das ist komisch: Wenn ich oben auch Phasen-Zielwerte auswähle, steht quasi 2× dasselbe da.

**Antwort:**

**Absolut berechtigter UX-Befund.** Ein Blick in [`build_field_guide_view`](./custom_components/kraut_control/frontend/field_guide.py) zeigt, dass die Dopplung sogar noch weiter geht:

- **Oben (Sektion 1):** `custom:kraut-control-field-guide-card` mit 4 Tabs (*Diagnose*, *Rechner*, *Zielwerte*, *Handbuch*). Der Tab *Zielwerte* enthält bereits die bessere Version der Phasen- & Substrat-Tabellen (mit Photoperiodisch/Autoflower-Umschalter, PPFD-Spalte und `Aktiv · <Zelt>`-Badges), und *Handbuch* enthält bereits alle 10 Kapitel inkl. GitHub-Links.
- **Unten (Sektionen 2 & 3):** Zwei statische Markdown-Karten (`build_phase_matrix_markdown` und `build_substrate_and_handbook_markdown`), die im Kern dieselbe Phasen-Tabelle, dieselbe Substrat-Tabelle und dieselben 10 Kapitel-Links noch einmal rendern. Der **einzige** Inhalt unten, der oben nicht existiert, ist die kurze `60/60`-Trocknungs- & Curing-Checkliste.

### Lösungsoptionen

1. **Option A (Empfehlung — am saubersten):**
   Die redundanten Markdown-Sektionen 2 & 3 aus [`build_field_guide_view`](./custom_components/kraut_control/frontend/field_guide.py) entfernen und die kurze `60/60`-Trocknungs-/Curing-Checkliste direkt in die interaktive JS-Card übernehmen (z. B. im Tab *Zielwerte* unter den Tabellen oder im Tab *Handbuch*).
   - **Vorteile:** Keine doppelten Tabellen/Links mehr, viel kompakter (besonders mobil), und künftige Erweiterungen wie Frage #1 (*abweichende Zelt-Werte anzeigen*) müssen im Guide-Tab nur noch an **einer** Stelle gepflegt werden.
2. **Option B (Alternativ — strikte Trennung interaktiv vs. Referenz):**
   Den Tab *Zielwerte* aus der oberen JS-Card entfernen, sodass oben nur *Diagnose*, *Rechner* und *Handbuch* bleiben und die Referenz-Tabellen ausschließlich unten stehen.
   - **Nachteil:** Man verliert den interaktiven Photo/Auto-Umschalter, die PPFD-Spalte und die Zelt-Badges der JS-Card (oder müsste sie nachbauen), und die Seite bleibt mobil deutlich länger.
3. **Option C (Mittelweg):**
   Die doppelten Phasen-, Substrat- und Kapitel-Listen unten entfernen, aber darunter nur nicht-redundante, kompakte Zusatzkarten zeigen — z. B. die `60/60`-Checkliste sowie (passend zu Frage #1) einen Block „Aktive Abweichungen deiner Zelte“, falls mindestens ein Zelt vom Standard abweicht.

**Empfehlung:** **Option A** (oder **Option C**, wenn die `60/60`-Checkliste / aktive Abweichungen bewusst dauerhaft sichtbar unter der Card stehen sollen). Die doppelten Phasen- und Substrat-Tabellen sollten in jedem Fall weg.

---

## 8. Kann jemand mit wenig bis keiner Ahnung von HA und Growen KrautControl installieren/nutzen — oder sollten wir nachbessern?

**Frage:**

> Kann die Integration jemand, der wenig bis keine Ahnung von HA und Growen hat, nutzen/installieren? Oder sollten wir hier irgendwo noch nachbessern?

**Antwort:**

### Ehrliche Einschätzung

- **Wenig Grow-Wissen, aber HA-Grundlagen vorhanden:** **Ja, schon überraschend gut.** Der 3-Schritt-Wizard, das automatisch erzeugte Sidebar-Dashboard, der zweisprachige Field Guide inkl. Kapitel 00 (*Planung & Setup-Basics*) und der *Advisor*-Modus nehmen enorm viel Komplexität ab.
- **Wenig bis keine Ahnung von Home Assistant *und* Growen:** **Aktuell noch holprig.** Die Hürden liegen weniger in der Kernlogik, sondern vor allem bei **Installation**, **einzelnen Profi-Feldern im Setup** und **Fachjargon ohne Übergangshilfe**.

### Die 6 Stellen, an denen Nachbessern am meisten bringt

1. **Installation & HA-Einstieg (größte Hürde):**
   Wer HA gerade erst aufgesetzt hat, stolpert schon über *HACS installieren → Custom Repository hinzufügen → vorher Sensoren/Steckdosen in HA anlegen*.
   - **Verbesserung:** In [`README.md`](./README.md) / [`docs/SETUP.md`](./docs/SETUP.md) einen kompakten Abschnitt *„Neu bei Home Assistant?“* ergänzen (kurzer Starter-Pfad mit 2–3 typischen Beispiel-Geräten + Hinweis, warum Sensoren zuerst in HA auftauchen müssen) — und mittelfristig die Aufnahme ins offizielle **HACS Default Repository** anstreben, damit der *Custom Repository*-Schritt ganz wegfällt.
2. **Profi-Felder aus Schritt 2 des Setup-Wizards ausblenden:**
   In [`flow_helpers.py`](./custom_components/kraut_control/flow_helpers.py) (`build_step_actuators_schema`) erscheinen `exhaust_mode_select` (*Controller-Modus-Auswahl*) und `exhaust_power_sensor` direkt auf oberster Ebene. Für Einsteiger mit normalem Lüfter am Smart-Plug ist das verwirrend.
   - **Verbesserung:** Beide Felder in eine eingeklappte `Erweitert`-Sektion packen (oder erst in den Options / Reconfigure anbieten), sodass Schritt 2 nur noch *Lampe, Licht-Startzeit, Abluft, AKF, Umluft* zeigt.
3. **Sichererer Einstiegs-Hinweis beim Start-Betriebsmodus:**
   In Schritt 3 steht `operating_mode` standardmäßig auf `Autopilot`. Klickt ein Anfänger schnell durch (und übersieht z. B. die voreingestellte Licht-Startzeit `06:00`), schaltet KrautControl sofort Geräte.
   - **Verbesserung:** Im Wizard klarer hervorheben (oder standardmäßig bei laufendem Grow / generell als Empfehlung für Tag 1), erst 24 h im **Advisor (Shadow Mode)** zu starten, bis alle Sensoren & Zeitpläne geprüft sind.
4. **Fachjargon an Einstiegsstellen kurz in Alltagssprache übersetzen:**
   Begriffe wie `VPD`, `DLI`, `PPFD`, `Lung Room`, `60/60`, `VWC`, `AKF`, `Photoperiodisch` vs. `Autoflower` tauchen direkt in der UI auf.
   - **Verbesserung:** Kurze Klammer-Erklärungen an den ersten Kontaktpunkten (z. B. *Lung Room = Raum rund um das Zelt*, *Autoflower = Selbstblüher*, *60/60 = siehe Frage 3*) sowie im Setup-/Dashboard-Kontext sofort erkennbar machen, ob der aktuelle Wert im Zielbereich liegt.
5. **„Wann wechsle ich in die nächste Phase?“ & Tag-1-Orientierung:**
   KrautControl wechselt Wachstumsphasen bewusst nicht blind automatisch — ein Grow-Anfänger weiß aber oft nicht, *wann* er von *Sämling* auf *Frühe Vegi* oder *Stretch* umstellen soll, und ob er die 4 Subentry-Typen (*Lung Room*, *Bewässerung*, *Rezepte*, *Curing-Gläser*) sofort anlegen muss.
   - **Verbesserung:** Im Cockpit-Phasen-Tipp ([`frontend/field_guide.py`](./custom_components/kraut_control/frontend/field_guide.py)) pro Phase eine knappe 1-Zeilen-Faustregel ergänzen (*„Weiter zur nächsten Phase, wenn …“*) und in [`docs/SETUP.md`](./docs/SETUP.md) eine kurze *„Die ersten 3 Schritte nach dem Setup“*-Checkliste aufnehmen.
6. **Kleiner technischer Stolperstein bei Sensoren ohne `device_class`:**
   Der Setup-Selector filtert strikt auf `device_class: temperature` / `humidity`. Bei manchen günstigen MQTT-/Tuya-/Template-Sensoren fehlt diese Eigenschaft, sodass der Sensor kommentarlos nicht in der Auswahlliste erscheint.
   - **Verbesserung:** Kurzer Troubleshooting-Hinweis in [`docs/SETUP.md`](./docs/SETUP.md) / [`docs/DIAGNOSTICS.md`](./docs/DIAGNOSTICS.md), wie man `device_class` prüft/setzt.

---

## 9. Kamera-Bilder & Sensor-Logs an die in Home Assistant hinterlegte KI zur Analyse senden — per Button oder Automation?

**Frage:**

> Bilder/Logs von der Kamera und anderen Sensoren an die in Home Assistant hinterlegte KI senden zur Analyse? Per Button oder Automation? Was hältst du von dieser Idee?

**Antwort:**

**Sehr coole, zeitgemäße Idee — solange sie streng optional (Opt-in), rein beratend (Read-Only) und über Home Assistants native `ai_task`-Plattform umgesetzt wird.**

### Warum das technisch sehr sauber zu KrautControl passt

- **Provider-unabhängig durch HA Core `ai_task`:** Home Assistant `2026.11+` bringt nativ `ai_task.generate_data` inkl. Bild-Anhängen (`AITaskEntityFeature.SUPPORT_ATTACHMENTS`) und strukturierten Antworten mit. KrautControl braucht dafür **keine** eigenen API-Keys und bleibt bei `"requirements": []` — egal ob der Nutzer OpenAI, Claude, Gemini oder lokal **Ollama** (volle Privatsphäre ohne Cloud-Upload!) in HA konfiguriert hat.
- **Starkes Kontextpaket bereits vorhanden:** KrautControl kennt Phase, Phasentag, Genetik, aktuelle vs. Zielwerte (Temp, rF, Blatt-VPD, Taupunktabstand, DLI/PPFD, VWC, EC/pH), letzte Safety-Events/Stabilitätsscore und den letzten (lichtphasenkonformen) Kamera-Snapshot — deutlich aussagekräftiger als ein nacktes Foto allein.

### Wo echter Mehrwert liegt — und wo die Grenzen sind

- **Gute Anwendungsfälle:**
  - **On-Demand- oder Wochen-Check:** Kombiniert Telemetrie-Auffälligkeiten (z. B. wiederkehrende Nacht-rF-Spitzen, VPD-Drift, hohe/niedrige DLI) mit dem Zeltbild.
  - **Vorher-/Nachher-Vergleich:** Aktuelles Foto + Snapshot von vor 7 Tagen für Stretch-, Wuchs- und Verfärbungstrends.
  - **Run-Auswertung:** Lesbare Zusammenfassung eines abgeschlossenen Durchgangs auf Basis von `export_run_data`.
- **Wichtige Grenzen & Leitplanken:**
  - **Keine Wunder bei Makro-Diagnose:** Eine Weitwinkel-Zeltkamera zeigt weder Trichome noch Spinn-/Weichhautmilben auf Blattunterseiten, und LED-Licht verfälscht Blattfarben. Der Prompt sollte daher konservativ bleiben (Unsicherheiten benennen, auf pH/EC-Prüfung & Lupe verweisen, nicht voreilig Dünger empfehlen).
  - **Strikt beratend:** Die KI darf niemals direkt Aktoren oder `P0`–`P4`-Sicherheitsgrenzen verändern.
  - **Datenschutz & Kosten (Opt-in):** Viele Nutzer möchten Zeltfotos nicht ungefragt in externe Clouds senden oder laufende Token-Kosten auslösen → ausschließlich Opt-in und lokale Modelle (z. B. Ollama) explizit als Alternative nennen.
  - **Dunkelphasen-Schutz & Recorder-Hygiene:** In der Blüte-Dunkelphase darf kein neues Foto bei eingeschaltetem Licht ausgelöst werden (höchstens den letzten Tages-Snapshot wiederverwenden). Lange KI-Antworten gehören nicht in einen `sensor`-State (`255`-Zeichen-Limit / Recorder-Bloat), sondern in eine Service-Response, Notification oder in die Run-Notizen/Export-Datei.

### Button vs. Automation — empfohlene Architektur

Am besten **beides über denselben Baustein**, mit **Button als Standard** und **Automation als Opt-in**:

1. **Stufe 1 (geringster Aufwand, sofort testbar): Importierbarer HA-Blueprint**
   Analog zu [`blueprints/automation/kraut_control/critical_safety_alerts.yaml`](./blueprints/automation/kraut_control/critical_safety_alerts.yaml) ein Blueprint, der `kraut_control.export_run_data` + aktuellen Snapshot/Kamera an `ai_task.generate_data` übergibt und das Ergebnis per Push/Notification schickt. Null Wartungslast im Integrations-Core, und der Nutzer kann Prompt, Zeitplan und Modell frei anpassen.
2. **Stufe 2 (falls es sich bewährt — nativ in KrautControl):**
   Eine Service-Action `kraut_control.analyze_growbox` (mit `SupportsResponse.OPTIONAL`, wählbarer `ai_task`-Entity und optionalem `include_camera`) als gemeinsamer Kern:
   - **Per Dashboard-Button (Standard):** Nur sichtbar, wenn der Nutzer das Feature / eine `ai_task`-Entity aktiviert hat (*Progressive Disclosure*) — volle Kosten- und Datenschutz-Kontrolle.
   - **Per Automation (Opt-in):** Dieselbe Action lässt sich bei Bedarf z. B. 1× pro Woche mittags bei Licht an (oder bei wiederkehrenden Warnungen) automatisch auslösen.

---

## 10. „No AI used (during operation)“ als Qualitätsmerkmal — lokal, offline & deterministisch (trotz optionaler KI-Analyse)

**Frage / Gedanke:**

> „No AI used (during operation)“ als Qualitätsmerkmal: Alles funktioniert offline und ohne KI — bis auf die optionalen KI-Features aus Frage 9.

**Antwort:**

**Ein hervorragendes Qualitäts- und Alleinstellungsmerkmal — besonders in der Home-Assistant-Community und im Vergleich zu kommerziellen Cloud-/„AI“-Grow-Controllern.**

### Warum das ein echtes Verkaufs- & Vertrauensargument ist

1. **Deterministische Physik statt Black Box:** Bei sicherheitskritischer Steuerung (Leck-Lockout, Übertemperatur-Abschaltung `>= 43 °C`, *Botrytis*-Taupunktschutz, Blüte-Dunkelphase, Bewässerungs-Watchdog) sind reproduzierbare Mathematik und eine feste `P0`–`P4`-Hierarchie jedem probabilistischen KI-Modell überlegen.
2. **100 % Local-First & Offline-Fähigkeit:** KrautControl (`iot_class: "calculated"`, `"requirements": []`, reine Python-Engine unter [`engine/`](./custom_components/kraut_control/engine)) benötigt im Betrieb weder Internet noch Hersteller-Cloud, API-Keys oder Abos — ideal für Ausfallsicherheit und Privatsphäre.
3. **Ehrliche Abgrenzung gegen KI-Buzzword-Müdigkeit:** Viele Nutzer sind genervt von Produkten, die simple Schwellwerte als „AI“ vermarkten. Explizit zu sagen *„Keine KI in der Regelung — reine Psychrometrie und deterministische Regeln“* schafft sofort Glaubwürdigkeit.

### Kein Widerspruch zu Frage 9 — im Gegenteil

Beides lässt sich glasklar und ehrlich nebeneinander positionieren:

- **Kernprinzip:** *„100 % lokal, offline & deterministisch im Regelbetrieb — optionale KI-Analyse nur auf expliziten Wunsch.“*
- **Steuerung & Sicherheit:** **0 % KI**, **0 % Cloud**, funktioniert komplett offline — keine KI hat jemals Schreibzugriff auf Aktoren oder Schutzgrenzen.
- **Optionale KI-Analyse (Frage 9):** Strikt **Opt-in** und rein **beratend (Read-Only)** über die vom Nutzer selbst gewählte HA-`ai_task`-Entity — und mit lokalem **Ollama** auf Wunsch sogar ebenfalls 100 % offline.
- Wenn Frage 9 zunächst als **separater, optionaler Blueprint** ausgeliefert wird, bleibt der Integrations-Kern sogar buchstäblich 100 % KI- und netzwerkfrei.

### Wo man das gut herausstellen kann

- Direkt in [`README.md`](./README.md) im Überblick (*„100 % local, offline & deterministic — no cloud, no AI in the control loop“*).
- Passend dazu im geplanten Physik-/Formel-Kapitel (Frage 6) als bewusster Kontrast zu intransparenten Black-Box-Controllern.

---

## 11. Wie funktioniert das aktuell mit mehreren Pflanzen in einem Zelt, die unterschiedliche Bewässerungsbedürfnisse haben?

**Frage:**

> Wie funktioniert das aktuell mit mehreren Pflanzen in einem Zelt, die unterschiedliche Bewässerungsbedürfnisse haben?

**Antwort:**

### Was heute schon funktioniert (`0..N` Bewässerungszonen pro Growbox)

Pro Growbox lassen sich beliebig viele separate **`irrigation_zone`-Subentries** anlegen (z. B. eine Zone pro Pflanze oder pro Gruppe mit ähnlichem Wasserbedarf). In [`coordinator.py`](./custom_components/kraut_control/coordinator.py) (`_evaluate_all_irrigation_zones`) wird jede Zone **völlig eigenständig** gesteuert und bekommt ein eigenes Child-Device in Home Assistant:

- **Eigener Aktor pro Zone:** eigene kleine Pumpe (`switch.*`) oder eigenes Magnetventil (`valve.*` / `switch.*`).
- **Eigener Modus & eigene Parameter:** pro Zone frei wählbar zwischen *Intervall* (mit eigenem `interval_hours`, `pulse_seconds`, `daily_max_seconds`) und *Bodenfeuchte-Autopilot (Pulse & Soak)* mit eigenem `soil_moisture_sensor`.
- **Eigenes Substrat-Profil:** jede Zone kann ein eigenes Substrat haben (`standard_soil`, `living_soil`, `coco_rockwool`) — inkl. eigenem VWC-Band, eigener Soak-Pause und eigenem `ΔVWC`-Watchdog.
- **Unabhängige Lockouts (außer P0-Leck):** Fällt z. B. bei Pflanze 1 ein Tropfer ab (`locked_no_moisture_response`), werden Pflanzen 2 und 3 normal weiterbewässert. Nur ein Zelt-Leck (`P0`) sperrt sofort alle Zonen gleichzeitig.
- **Sekundengenaue Timer:** `_schedule_pulse_wakeup` terminiert automatisch den jeweils frühesten Puls-Stopp über alle Zonen hinweg.

### Aktuelle Grenzen & Fallstricke bei mehreren Pflanzen im selben Zelt

1. **Keine eingebaute Master-Pumpe für Ventil-Verteiler:**
   Ein sehr häufiges Setup ist **1 gemeinsame Pumpe + N Einzel-Magnetventile**. Aktuell hat jede Zone nur **einen** Aktor (`irrigation_actuator`), aber kein optionales `master_pump`-Feld.
   - *Heutiger Workaround:* Entweder eine eigene kleine Pumpe pro Zone, oder eine kleine HA-/ESPHome-Automation, die die Hauptpumpe einschaltet, solange mindestens ein Zonenventil offen ist.
2. **Kein sequenzielles Gießen (Queueing) zwischen Zonen:**
   Melden mehrere Pflanzen gleichzeitig Bedarf (z. B. morgens nach Licht-an), schalten ihre Ventile **parallel**. Bei einer gemeinsamen Pumpe fällt dadurch der Druck pro Tropfer ab; sequenzielles Abarbeiten (*Zone 1 → Zone 2 → Zone 3*) wäre für Mehrventil-Systeme deutlich gleichmäßiger.
3. **VWC-Zielband pro Zone nicht individuell überschreibbar:**
   Im *Bodenfeuchte-Autopilot* wird das VWC-Zielband fest aus dem Substrat-Preset + der Zelt-Phase abgeleitet. Haben zwei Pflanzen im selben Substrat unterschiedliche Feuchte-Vorlieben (oder unterschiedlich kalibrierte Bodensensoren), lassen sich aktuell nur `pulse_seconds`, `daily_max_seconds` und `interval_hours` pro Zone anpassen — nicht aber eigene `vwc_low`/`vwc_high`-Grenzen pro Zone.
4. **Gemeinsame Zelt-Phase:**
   Alle Zonen im Zelt teilen sich die Phase der Growbox (Veg vs. Blüte-VWC-Band; in `Drying`/`Curing` pausieren alle). Bei unterschiedlich alten Autoflowers im selben Zelt lässt sich die Wassermenge aber über `pulse_seconds` / `interval_hours` pro Zone individuell abstimmen.
5. **Wichtig: Kein geteilter Aktor für mehrere Zonen:**
   Jede Zone braucht zwingend einen eigenen physischen Aktor — zwei Zonen auf derselben `switch.*`-Entity würden sich gegenseitig Tagesbudget und Watchdog verfälschen.

### Sinnvolle Weiterentwicklungen (falls Multi-Zone-Setups ausgebaut werden sollen)

- Optionales **`master_pump`**-Feld + **sequenzielle Zone-Queue** (immer nur 1 Ventil gleichzeitig aktiv, wenn Zonen eine Master-Pumpe teilen).
- Optionale **VWC-Zielband-Überschreibung (`vwc_low` / `vwc_high`)** pro Bewässerungszone für unterschiedliche Pflanzen oder Sensor-Kalibrierungen.

---

## 12. Links zu GitHub Sponsors / Ko-fi subtil in der Integration platzieren — wo wäre das möglich?

**Frage:**

> Links zu GitHub Sponsors/Ko-fi in der Integration hinzufügen — aber subtil. Wo wäre das möglich?

**Antwort:**

[`.github/FUNDING.yml`](./.github/FUNDING.yml) enthält bereits `github: manndreas` und `ko_fi: manndreas`. Um das innerhalb von Home Assistant wirklich dezent und stilvoll einzubinden, eignen sich vor allem drei Stellen:

### Die besten (dezenten) Stellen

1. **Kleine Fußzeile in der Field-Guide-Card ([`kraut-control-field-guide-card.js`](./custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)) — beste Stelle in der UI:**
   Ganz unten in der Card (oder speziell im Tab *Handbuch*) eine unaufdringliche Zeile in `--secondary-text-color` (`~0.78rem`), z. B.:
   *„KrautControl ist Open Source · Projekt freiwillig unterstützen: GitHub Sponsors · Ko-fi“*.
   Der Field Guide ist der redaktionelle Info-/Hilfe-Bereich — das eigentliche Growbox-Cockpit bleibt so zu 100 % ablenkungsfrei.
2. **Ein kurzer Satz in [`README.md`](./README.md) unter `Contributing & Support` (wirkt automatisch auch in HACS in HA!):**
   Da [`hacs.json`](./hacs.json) `"render_readme": true` setzt, rendert Home Assistant / HACS die `README.md` direkt beim Durchstöbern und Aktualisieren der Integration. Ein einziger sachlicher Satz am Ende (oder ein kleiner Badge neben *License*) erreicht Nutzer genau dort, wo sie Updates ansehen.
3. **Optional in der Beschreibung des Options-Hauptmenüs (`options.step.init.description` in [`strings.json`](./custom_components/kraut_control/strings.json) / [`translations/*.json`](./custom_components/kraut_control/translations)):**
   Home Assistant rendert Markdown-Links in Flow-Beschreibungen. Im Konfigurations-Hauptmenü (*Einstellungen → Konfigurieren*) ganz unten ein knapper Link (*„Hilfe & Doku · Projekt unterstützen“*) ist sehr diskret, weil Nutzer dort nur gezielt hineinschauen.

### Stellen, die man bewusst vermeiden sollte

- **Nicht im Growbox-Cockpit oder in der Multi-Tent-Übersicht** (wirkt im Alltag wie Werbung).
- **Nicht im 3-Schritt-Onboarding-Wizard, in Repairs oder in Notifications** (wirkt wie Nagware und passt nicht zur HA-UX-Philosophie).
- **Nicht als eigene Entity** (bläht Device-Registry / Recorder auf) und **nicht als eigenes Feld in `manifest.json`** (Hassfest verbietet unbekannte Keys).
