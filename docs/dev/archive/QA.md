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
   - **Growbox-Cockpit ([`build_phase_tip_markdown`](../../../custom_components/kraut_control/frontend/field_guide.py)):** Zeigt in der Kopfzeile bereits die effektiven Zielwerte (`effective_targets`), kennzeichnet aber nicht, dass/wo sie vom Standardprofil abweichen — während die Bullet-Tipps darunter noch feste Standardzahlen nennen.
   - **Field-Guide-Tab ([`build_field_guide_view`](../../../custom_components/kraut_control/frontend/field_guide.py) & [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)):** Zeigt trotz `Aktiv · <Zelt>`-Badge derzeit nur die eingebauten `PHASE_PROFILES` / `SUBSTRATE_PROFILES` (ohne Offsets, Custom Recipes oder abweichende Bewässerungspulse). Zudem werden `autoflower_hours_on`, `carbon_filter_installed` und `propagation_dome_used` aktuell in [`dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py) nur vom ersten konfigurierten Zelt (`first_entry`) übernommen.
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

- **Cockpit-Tipp ([`build_phase_tip_markdown`](../../../custom_components/kraut_control/frontend/field_guide.py)):** Effektive Ziele mit dem Basis-`PhaseProfile` vergleichen; bei Abweichung kompakt anzeigen (z. B. aktive Werte + Hinweis auf den Standardwert / das aktive Custom Recipe).
- **Field-Guide-Tab ([`dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py) + [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)):** `active_entries` für alle Zelte (auch bei 1 Zelt) um tatsächlich abweichende Zielwerte inkl. Ursache anreichern und im *Targets*-Tab nur dann eine kompakte Gegenüberstellung anzeigen, wenn mindestens eine Abweichung vorliegt.

---

## 2. Sollten wir mehr dedizierte Adapter für gängige Marken einbauen?

**Frage:**

> Sollten wir mehr dedicated adapters für gängige Marken einbauen?

**Antwort:**

**Kurzfassung: Nein für „Marken-Adapter auf Vorrat“ — Ja für sehr wenige, markenunabhängige *Muster*-Adapter (Composite Patterns) bei echtem Multi-Entity-Bedarf.**

### Warum das aktuelle Design bereits fast alle Marken abdeckt

KrautControl ist bewusst auf Home Assistants Standard-Entity-Domains aufgebaut (`light`, `fan`, `switch`, `number`, `select`, `humidifier`, `climate`, `valve`, `cover` in [`adapters/entities.py`](../../../custom_components/kraut_control/adapters/entities.py)) und hat `"requirements": []`. Selbst die beiden bestehenden Composite-Adapter in [`adapters/composite.py`](../../../custom_components/kraut_control/adapters/composite.py) sind architektonisch keine Marken-Treiber, sondern lösen **Multi-Entity-Steuerungsmuster**:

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
   Viele LED-Treiber (MeanWell, SANlight, Mars Hydro, Spider Farmer) und EC-Lüfter dimmen per `0–10 V` / PWM nur bis ~`10 %` herunter und schalten bei `0 V` nicht komplett stromlos (Standby-Verbrauch oder leichtes Nachglimmen in der Blüte-Dunkelphase). Deshalb hängen viele Grower zusätzlich einen Smart-Plug (`switch.*`) davor. Aktuell akzeptiert `CONF_GROW_LIGHT` in [`adapters/factory.py`](../../../custom_components/kraut_control/adapters/factory.py) nur eine einzige Entity. Ein generischer *Switch + Dimmer*-Adapter ist 100 % markenagnostisch und hilft sofort bei fast allen dimmbaren LEDs/EC-Lüftern.
2. **Verallgemeinerung von `AcInfinityUisAdapter` (nur bei echtem Nutzerbedarf):**
   Aktuell wird `AcInfinityUisAdapter` in [`adapters/factory.py`](../../../custom_components/kraut_control/adapters/factory.py) nur für `CONF_EXHAUST_FAN` instanziiert — nicht für Grow-Lights oder Umluft-Ports am selben UIS-Controller. Wenn Nutzer-Issues mit konkreten Entity-Dumps für AC-Infinity-Licht/Umluft oder ähnliche Smart-Hubs (z. B. Vivosun GrowHub, Spider Farmer GGS mit `mode_select` + `level_number`) auftauchen, lohnt sich eine Verallgemeinerung zu einem generischen `ModeAndLevelAdapter` statt einzelner Marken-Klassen.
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

In KrautControl wird „60/60“ als etablierter Szenebegriff im Namen der Phase verwendet (`Drying (60/60)` / `Trocknung (60/60)`). Die tatsächlich hinterlegten Zielwerte in [`engine/profiles.py`](../../../custom_components/kraut_control/engine/profiles.py) sind jedoch bewusst wohnraumtauglich auf **`18,0–20,0 °C`** und **`55–60 % rF`** (hartes Maximum `62 % rF`, VPD `0,75–1,05 kPa`) ausgelegt.

Der Grund ist auch in Kapitel 08 ([`docs/guide/de/08-ernte-trocknung-und-curing.md`](../../guide/de/08-ernte-trocknung-und-curing.md)) erläutert: Echte `15,5 °C` (`60 °F`) lassen sich im normalen Wohnraum ohne Klimakammer/AC kaum halten und erhöhen an kühlen Flächen das Taupunkt-Risiko, während `18–20 °C` bei `55–60 % rF` den praxisnahen Kompromiss im selben langsamen Trocknungs-VPD-Fenster treffen.

### Ergänzung / To-do-Idee: Terminologie direkt im Programm erklären

**Anmerkung:**

> Wir sollten diese Terminologie irgendwo im Programm erklären.

**Konkreter Befund & passende Stellen im Programm:**

Aktuell taucht „60/60“ an vielen Stellen direkt in der Home-Assistant-UI auf (`Trocknung (60/60)` in Phasen-Auswahl, Bestätigungsdialogen, Cockpit-Tipp und Field-Guide-Tab), die Erklärung (`60 °F ≈ 15,5 °C / 60 % rF`) steht bisher aber nur im externen GitHub-Handbuch (Kapitel 08). Sinnvolle Stellen für eine kurze Inline-Erklärung direkt in der UI:

1. **Cockpit-Phasen-Tipp ([`frontend/field_guide.py`](../../../custom_components/kraut_control/frontend/field_guide.py), `_PHASE_GUIDANCE[GrowthPhase.DRYING]`):** Im ersten Tipp direkt ein kurzer Klammerzusatz, z. B. *„Langsame `60/60`-Trocknung (US-Faustformel `60 °F ≈ 15,5 °C` / `60 % rF`, wohnraumtauglich auf `18–20 °C` & `55–60 % rF`)“*.
2. **Field-Guide-Tab — Trocknungs-Checkliste & Kapitel-08-Kurzfassung ([`frontend/field_guide.py`](../../../custom_components/kraut_control/frontend/field_guide.py) & [`frontend/kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)):** Derselbe knappe Hinweis in der Checkliste sowie in der Kurzfassung von Kapitel 08, damit die Bedeutung direkt im Dashboard (und per Kapitel-Suche nach `60/60`) sichtbar ist.
3. **Tech-Doku ([`docs/DRYING_AND_CURING.md`](../../DRYING_AND_CURING.md)):** Kurze Einordnung direkt in der Einleitung (Begriffsherkunft + warum KrautControl `18–20 °C` / `55–60 % rF` als Standard nutzt).

---

## 4. Die Kameraintegration funktioniert nicht mit meinem WebRTC-Setup in HA — wie könnte man das lösen?

**Frage:**

> Die Kameraintegration funktioniert nicht mit meinem derzeitigen WebRTC-Setup in HA. Wie könnte man das lösen?

**Antwort:**

### Ursache im aktuellen KrautControl-Code

Im aktuellen Stand gibt es drei konkrete Engstellen für WebRTC-Setups:

1. **Nur `camera.*` / `image.*`-Entities auswählbar ([`flow_helpers.py`](../../../custom_components/kraut_control/flow_helpers.py)):** Wer `AlexxIT/WebRTC` (`custom:webrtc-camera`) direkt mit einer `rtsp://`-URL oder einem `go2rtc`-Streamnamen ohne HA-Kamera-Entity nutzt, kann gar nichts auswählen.
2. **Hart verdrahtetes `picture-entity` mit `camera_view: "auto"` ([`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py)):**
   - `camera_view: "auto"` zeigt in Home Assistant standardmäßig nur periodische Standbilder — das eingebaute HA-Core-WebRTC startet erst bei `camera_view: "live"`.
   - Wer zwingend `custom:webrtc-camera` braucht (z. B. wegen H.265/HEVC, MSE-Fallback, speziellem `go2rtc`-Routing oder direkter Stream-URL), kann diese Karte aktuell nicht über die Dashboard-Strategy nutzen.
3. **Snapshots verlangen `camera.async_get_image()` ([`snapshots.py`](../../../custom_components/kraut_control/snapshots.py)):** Stream-only-Kameras ohne konfigurierte Still-Image-URL liefern dort keinen JPEG-Frame, sodass tägliche Snapshots und Timelapse-GIFs scheitern.

### Sofort-Workaround im eigenen HA-Setup (ohne Code-Änderung)

Falls `go2rtc` (als Add-on, in HA Core oder via `AlexxIT/WebRTC`) im Einsatz ist, lässt sich in HA eine **Generic Camera**-Entity anlegen:

- **Standbild-URL (Still Image URL):** `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` → liefert sofort JPEGs für `picture-entity` *und* für `snapshots.py` / Timelapse.
- **Stream-Quelle (Stream Source URL):** `rtsp://<go2rtc-host>:8554/<stream_name>` → ermöglicht auch natives HA-Core-WebRTC.

### Saubere Lösungen in KrautControl (empfohlene Erweiterungen)

1. **`camera_view` konfigurierbar machen (`auto` vs. `live`):**
   Kleinster Eingriff in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py) & OptionsFlow: In der Zelt-Detailansicht optional `camera_view: "live"` erlauben (in der Multi-Tent-Übersicht ggf. weiter `auto` zum Bandbreitensparen). Damit funktioniert Home Assistants natives Core-WebRTC direkt out of the box.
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

- Im Lung-Room-Subentry ([`flow_helpers.py`](../../../custom_components/kraut_control/flow_helpers.py), `build_lung_room_schema`) ist derzeit **nur die Feuchte-Obergrenze** konfigurierbar: `max_room_rh_pct` (Standard: `62,0 %`).
- Für die **Raumtemperatur** sind in [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) (`_build_lung_room_demand`) aktuell feste Werte hardcodiert:
  - **Beim Kühlen (`req_cool`):** `target_room_temp_c = max(16.0, temp_band.low - 1.5)` — ein Schlafzimmer kann also bis auf **`16,0 °C`** heruntergekühlt werden.
  - **Beim Heizen (`req_heat`):** `target_room_temp_c = min(26.0, temp_band.midpoint)` — der Raum kann bis auf **`26,0 °C`** aufgeheizt werden.
- Auch die **Raumlüftung** (`room_ventilation_entity`, z. B. Meltem) prüft bei `req_cool` / `req_dehum` (`75 %`) oder `room_mold_breach` (`100 %`) aktuell **keine** Mindest-Raumtemperatur, wenn kalte Außenluft angesaugt wird.
- Für das Schlafzimmer-Szenario gibt es bisher nur **Ruhezeiten** (`quiet_hours_enabled`, `quiet_max_fan_pct`, `quiet_max_circulation_pct`) zur Geräuschbegrenzung, aber kein Raum-Temperaturband.

### Warum sich das sehr lohnt & wie man es sauber umsetzen würde

Der Use Case „Growbox im Schlaf- oder Wohnzimmer“ ist absolut typisch — im Schlafzimmer wollen viele ein enges Komfortband (z. B. **nicht unter `19–20 °C`**, aber auch **nicht über `21–22 °C`**). Das passt perfekt ins bestehende Lung-Room-Modell:

1. **Zwei optionale Felder im `lung_room`-Subentry:**
   - `min_room_temp_c` (Standard `16,0 °C` → rückwärtskompatibel)
   - `max_room_temp_c` (Standard `26,0 °C` → rückwärtskompatibel)
   Beide werden über `_sync_shared_lung_room_siblings` in [`subentry_flow.py`](../../../custom_components/kraut_control/subentry_flow.py) automatisch zwischen Zelten im selben Lung Room synchronisiert.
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
3. **Echter Mehrwert statt generischer Theorie:** [`docs/PHASES_AND_VPD.md`](../../PHASES_AND_VPD.md) erklärt das Verhalten bisher nur konzeptionell ohne Gleichungen. In [`custom_components/kraut_control/engine/`](../../../custom_components/kraut_control/engine) stecken aber bereits lauter echte, sauber implementierte Modelle, die dort 1:1 dokumentiert werden können.

### Welche realen Formeln aus KrautControl ins Kapitel gehören

- **Psychrometrie ([`engine/psychrometrics.py`](../../../custom_components/kraut_control/engine/psychrometrics.py)):**
  - Sättigungsdampfdruck $e_s(T)$ nach **Alduchov & Eskridge (1996)** (Magnus-Formel: $a = 0{,}61094\text{ kPa}$, $b = 17{,}625$, $c = 243{,}04\text{ °C}$)
  - Luft-VPD vs. **Blatt-VPD** ($\max(0,\, e_s(T_\text{leaf}) - e_a)$), inkl. 15-Minuten-Stomata-Rampe (`-1,5 °C` Tag ↔ `0,0 °C` Nacht) und IR-Clamping (`±5 °C`)
  - **Analytischer Taupunkt** $T_d$ & **Taupunktabstand** ($T_\text{leaf} - T_d$ gegen *Botrytis*)
  - **Absolute Luftfeuchte** in $\text{g/m}^3$ über das ideale Gasgesetz ($\text{AH} = \frac{e_a \cdot 2166{,}74}{T + 273{,}15}$) — plus anschauliches Rechenbeispiel, warum `21 °C / 70 % rF` im Lung Room absolut *trockener* sein kann als `26 °C / 60 % rF` im Zelt
  - **Konstante-AH-Prognose** (`estimate_rh_at_temperature_pct`) zur Vorhersage von Nacht-rF-Spitzen beim Abkühlen
  - **Quadratisches AKF-Verschleißmodell** oberhalb `60 % rF`: $1 + \left(\frac{\text{rF} - 60}{10}\right)^2$
- **Licht & Photobiologie ([`engine/profiles.py`](../../../custom_components/kraut_control/engine/profiles.py), [`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py)):**
  - **PPFD ↔ DLI** ($\text{DLI} = \text{PPFD} \cdot h_\text{on} \cdot 0{,}0036$) und zeitdiskrete DLI-Integration pro Tick
  - **Lux → PPFD**-Faktor (`0,0185` für Vollspektrum-Weiß-LEDs) inkl. Grenzen bei anderen Spektren
  - **Lineares Thermal Dimming** zwischen `31 °C` und `43 °C` (P0-Abschaltung) sowie PPFD-Slew-Rate-Begrenzung (`<= 2 % / Tick`)
- **Sensorfusion & Regelungstechnik ([`engine/fusion.py`](../../../custom_components/kraut_control/engine/fusion.py), [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py)):**
  - Median-Ausreißerfilter ab `>= 3` Sensoren (`±4 °C`, `±12 % rF`) und gewichtete `CANOPY_PRIORITY`-Fusion (`3,0 / 1,5 / 1,0`)
  - **PI-Abluftregler mit asymptotischem Anti-Windup** (Einfrieren des Integrals bei erreichter Lung-Room-Autoritätsgrenze)
  - Kurzübersicht zur deterministischen `P0`–`P4`-Priorisierung und Multi-Tent-Arbitrierung ([`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py))

### Tipps für eine richtig gute Umsetzung

- **Kurze Rechenbeispiele pro Formel:** Zu jeder Gleichung ein 1–2-zeiliges Praxisbeispiel macht den Unterschied zwischen „trockener Formelsammlung“ und echtem „Aha!“-Erlebnis.
- **GitHub-LaTeX nutzen:** GitHub rendert `$...$` / `$$...$$` nativ sauber; in der HA-Dashboard-Card (`CHAPTERS_QUICK`) reichen wie bei den anderen Kapiteln 3 prägnante Klartext-Bullets + Link zum Vollkapitel.
- **Sync-Checkliste aus [`AGENTS.md`](../../../AGENTS.md) mitnehmen:** EN + DE strukturgleich (`docs/guide/{en,de}/10-*.md`), Kapitelübersicht in beiden `README.md`, `CHAPTERS` in [`frontend/field_guide.py`](../../../custom_components/kraut_control/frontend/field_guide.py), `CHAPTERS_QUICK` in [`frontend/kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js) sowie [`test_field_guide.py`](../../../tests/components/kraut_control/test_field_guide.py) (`len(md_files)` + ggf. Konstanten-Sync-Check) und „Kraut“-Terminologie beachten.

---

## 7. Im Field Guide stehen die Phasen-Zielwerte doppelt (oben im Tab und immer noch einmal unten) — wie lösen?

**Frage:**

> Im Guide stehen die Phasen-Zielwerte immer unten da. Das ist komisch: Wenn ich oben auch Phasen-Zielwerte auswähle, steht quasi 2× dasselbe da.

**Antwort:**

**Absolut berechtigter UX-Befund.** Ein Blick in [`build_field_guide_view`](../../../custom_components/kraut_control/frontend/field_guide.py) zeigt, dass die Dopplung sogar noch weiter geht:

- **Oben (Sektion 1):** `custom:kraut-control-field-guide-card` mit 4 Tabs (*Diagnose*, *Rechner*, *Zielwerte*, *Handbuch*). Der Tab *Zielwerte* enthält bereits die bessere Version der Phasen- & Substrat-Tabellen (mit Photoperiodisch/Autoflower-Umschalter, PPFD-Spalte und `Aktiv · <Zelt>`-Badges), und *Handbuch* enthält bereits alle 10 Kapitel inkl. GitHub-Links.
- **Unten (Sektionen 2 & 3):** Zwei statische Markdown-Karten (`build_phase_matrix_markdown` und `build_substrate_and_handbook_markdown`), die im Kern dieselbe Phasen-Tabelle, dieselbe Substrat-Tabelle und dieselben 10 Kapitel-Links noch einmal rendern. Der **einzige** Inhalt unten, der oben nicht existiert, ist die kurze `60/60`-Trocknungs- & Curing-Checkliste.

### Lösungsoptionen

1. **Option A (Empfehlung — am saubersten):**
   Die redundanten Markdown-Sektionen 2 & 3 aus [`build_field_guide_view`](../../../custom_components/kraut_control/frontend/field_guide.py) entfernen und die kurze `60/60`-Trocknungs-/Curing-Checkliste direkt in die interaktive JS-Card übernehmen (z. B. im Tab *Zielwerte* unter den Tabellen oder im Tab *Handbuch*).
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
   - **Verbesserung:** In [`README.md`](../../../README.md) / [`docs/SETUP.md`](../../SETUP.md) einen kompakten Abschnitt *„Neu bei Home Assistant?“* ergänzen (kurzer Starter-Pfad mit 2–3 typischen Beispiel-Geräten + Hinweis, warum Sensoren zuerst in HA auftauchen müssen) — und mittelfristig die Aufnahme ins offizielle **HACS Default Repository** anstreben, damit der *Custom Repository*-Schritt ganz wegfällt.
2. **Profi-Felder aus Schritt 2 des Setup-Wizards ausblenden:**
   In [`flow_helpers.py`](../../../custom_components/kraut_control/flow_helpers.py) (`build_step_actuators_schema`) erscheinen `exhaust_mode_select` (*Controller-Modus-Auswahl*) und `exhaust_power_sensor` direkt auf oberster Ebene. Für Einsteiger mit normalem Lüfter am Smart-Plug ist das verwirrend.
   - **Verbesserung:** Beide Felder in eine eingeklappte `Erweitert`-Sektion packen (oder erst in den Options / Reconfigure anbieten), sodass Schritt 2 nur noch *Lampe, Licht-Startzeit, Abluft, AKF, Umluft* zeigt.
3. **Sichererer Einstiegs-Hinweis beim Start-Betriebsmodus:**
   In Schritt 3 steht `operating_mode` standardmäßig auf `Autopilot`. Klickt ein Anfänger schnell durch (und übersieht z. B. die voreingestellte Licht-Startzeit `06:00`), schaltet KrautControl sofort Geräte.
   - **Verbesserung:** Im Wizard klarer hervorheben (oder standardmäßig bei laufendem Grow / generell als Empfehlung für Tag 1), erst 24 h im **Advisor (Shadow Mode)** zu starten, bis alle Sensoren & Zeitpläne geprüft sind.
4. **Fachjargon an Einstiegsstellen kurz in Alltagssprache übersetzen:**
   Begriffe wie `VPD`, `DLI`, `PPFD`, `Lung Room`, `60/60`, `VWC`, `AKF`, `Photoperiodisch` vs. `Autoflower` tauchen direkt in der UI auf.
   - **Verbesserung:** Kurze Klammer-Erklärungen an den ersten Kontaktpunkten (z. B. *Lung Room = Raum rund um das Zelt*, *Autoflower = Selbstblüher*, *60/60 = siehe Frage 3*) sowie im Setup-/Dashboard-Kontext sofort erkennbar machen, ob der aktuelle Wert im Zielbereich liegt.
5. **„Wann wechsle ich in die nächste Phase?“ & Tag-1-Orientierung:**
   KrautControl wechselt Wachstumsphasen bewusst nicht blind automatisch — ein Grow-Anfänger weiß aber oft nicht, *wann* er von *Sämling* auf *Frühe Vegi* oder *Stretch* umstellen soll, und ob er die 4 Subentry-Typen (*Lung Room*, *Bewässerung*, *Rezepte*, *Curing-Gläser*) sofort anlegen muss.
   - **Verbesserung:** Im Cockpit-Phasen-Tipp ([`frontend/field_guide.py`](../../../custom_components/kraut_control/frontend/field_guide.py)) pro Phase eine knappe 1-Zeilen-Faustregel ergänzen (*„Weiter zur nächsten Phase, wenn …“*) und in [`docs/SETUP.md`](../../SETUP.md) eine kurze *„Die ersten 3 Schritte nach dem Setup“*-Checkliste aufnehmen.
6. **Kleiner technischer Stolperstein bei Sensoren ohne `device_class`:**
   Der Setup-Selector filtert strikt auf `device_class: temperature` / `humidity`. Bei manchen günstigen MQTT-/Tuya-/Template-Sensoren fehlt diese Eigenschaft, sodass der Sensor kommentarlos nicht in der Auswahlliste erscheint.
   - **Verbesserung:** Kurzer Troubleshooting-Hinweis in [`docs/SETUP.md`](../../SETUP.md) / [`docs/DIAGNOSTICS.md`](../../DIAGNOSTICS.md), wie man `device_class` prüft/setzt.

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
   Analog zu [`blueprints/automation/kraut_control/critical_safety_alerts.yaml`](../../../blueprints/automation/kraut_control/critical_safety_alerts.yaml) ein Blueprint, der `kraut_control.export_run_data` + aktuellen Snapshot/Kamera an `ai_task.generate_data` übergibt und das Ergebnis per Push/Notification schickt. Null Wartungslast im Integrations-Core, und der Nutzer kann Prompt, Zeitplan und Modell frei anpassen.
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
2. **100 % Local-First & Offline-Fähigkeit:** KrautControl (`iot_class: "calculated"`, `"requirements": []`, reine Python-Engine unter [`engine/`](../../../custom_components/kraut_control/engine)) benötigt im Betrieb weder Internet noch Hersteller-Cloud, API-Keys oder Abos — ideal für Ausfallsicherheit und Privatsphäre.
3. **Ehrliche Abgrenzung gegen KI-Buzzword-Müdigkeit:** Viele Nutzer sind genervt von Produkten, die simple Schwellwerte als „AI“ vermarkten. Explizit zu sagen *„Keine KI in der Regelung — reine Psychrometrie und deterministische Regeln“* schafft sofort Glaubwürdigkeit.

### Kein Widerspruch zu Frage 9 — im Gegenteil

Beides lässt sich glasklar und ehrlich nebeneinander positionieren:

- **Kernprinzip:** *„100 % lokal, offline & deterministisch im Regelbetrieb — optionale KI-Analyse nur auf expliziten Wunsch.“*
- **Steuerung & Sicherheit:** **0 % KI**, **0 % Cloud**, funktioniert komplett offline — keine KI hat jemals Schreibzugriff auf Aktoren oder Schutzgrenzen.
- **Optionale KI-Analyse (Frage 9):** Strikt **Opt-in** und rein **beratend (Read-Only)** über die vom Nutzer selbst gewählte HA-`ai_task`-Entity — und mit lokalem **Ollama** auf Wunsch sogar ebenfalls 100 % offline.
- Wenn Frage 9 zunächst als **separater, optionaler Blueprint** ausgeliefert wird, bleibt der Integrations-Kern sogar buchstäblich 100 % KI- und netzwerkfrei.

### Wo man das gut herausstellen kann

- Direkt in [`README.md`](../../../README.md) im Überblick (*„100 % local, offline & deterministic — no cloud, no AI in the control loop“*).
- Passend dazu im geplanten Physik-/Formel-Kapitel (Frage 6) als bewusster Kontrast zu intransparenten Black-Box-Controllern.

---

## 11. Wie funktioniert das aktuell mit mehreren Pflanzen in einem Zelt, die unterschiedliche Bewässerungsbedürfnisse haben?

**Frage:**

> Wie funktioniert das aktuell mit mehreren Pflanzen in einem Zelt, die unterschiedliche Bewässerungsbedürfnisse haben?

**Antwort:**

### Was heute schon funktioniert (`0..N` Bewässerungszonen pro Growbox)

Pro Growbox lassen sich beliebig viele separate **`irrigation_zone`-Subentries** anlegen (z. B. eine Zone pro Pflanze oder pro Gruppe mit ähnlichem Wasserbedarf). In [`coordinator.py`](../../../custom_components/kraut_control/coordinator.py) (`_evaluate_all_irrigation_zones`) wird jede Zone **völlig eigenständig** gesteuert und bekommt ein eigenes Child-Device in Home Assistant:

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

[`.github/FUNDING.yml`](../../../.github/FUNDING.yml) enthält bereits `github: manndreas` und `ko_fi: manndreas`. Um das innerhalb von Home Assistant wirklich dezent und stilvoll einzubinden, eignen sich vor allem drei Stellen:

### Die besten (dezenten) Stellen

1. **Kleine Fußzeile in der Field-Guide-Card ([`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)) — beste Stelle in der UI:**
   Ganz unten in der Card (oder speziell im Tab *Handbuch*) eine unaufdringliche Zeile in `--secondary-text-color` (`~0.78rem`), z. B.:
   *„KrautControl ist Open Source · Projekt freiwillig unterstützen: GitHub Sponsors · Ko-fi“*.
   Der Field Guide ist der redaktionelle Info-/Hilfe-Bereich — das eigentliche Growbox-Cockpit bleibt so zu 100 % ablenkungsfrei.
2. **Ein kurzer Satz in [`README.md`](../../../README.md) unter `Contributing & Support` (wirkt automatisch auch in HACS in HA!):**
   Da [`hacs.json`](../../../hacs.json) `"render_readme": true` setzt, rendert Home Assistant / HACS die `README.md` direkt beim Durchstöbern und Aktualisieren der Integration. Ein einziger sachlicher Satz am Ende (oder ein kleiner Badge neben *License*) erreicht Nutzer genau dort, wo sie Updates ansehen.
3. **Optional in der Beschreibung des Options-Hauptmenüs (`options.step.init.description` in [`strings.json`](../../../custom_components/kraut_control/strings.json) / [`translations/*.json`](../../../custom_components/kraut_control/translations)):**
   Home Assistant rendert Markdown-Links in Flow-Beschreibungen. Im Konfigurations-Hauptmenü (*Einstellungen → Konfigurieren*) ganz unten ein knapper Link (*„Hilfe & Doku · Projekt unterstützen“*) ist sehr diskret, weil Nutzer dort nur gezielt hineinschauen.

### Stellen, die man bewusst vermeiden sollte

- **Nicht im Growbox-Cockpit oder in der Multi-Tent-Übersicht** (wirkt im Alltag wie Werbung).
- **Nicht im 3-Schritt-Onboarding-Wizard, in Repairs oder in Notifications** (wirkt wie Nagware und passt nicht zur HA-UX-Philosophie).
- **Nicht als eigene Entity** (bläht Device-Registry / Recorder auf) und **nicht als eigenes Feld in `manifest.json`** (Hassfest verbietet unbekannte Keys).

---

## Runde 2

## 13. CO₂-Steuerung über Zimmerlüftung (KWL) und Kopplung mit CO₂-Anreicherung — ist das denkbar und was berücksichtigen wir schon?

**Frage:**

> Wäre eine CO₂-Steuerung über Zimmerlüfter (KWL) denkbar? Wenn weniger gelüftet wird, steigt auch CO₂... bzw. wenn CO₂ angereichert wird mit einem Gerät, sollte man weniger lüften, oder? Berücksichtigen wir solche Dinge schon?

**Antwort:**

### 1. Was KrautControl heute schon berücksichtigt (und was noch nicht)

- **CO₂-Sensor (`CONF_CO2_SENSOR`) existiert bereits als optionales Feld:**
  In [`options_flow.py`](../../../custom_components/kraut_control/options_flow.py) / [`flow_helpers.py`](../../../custom_components/kraut_control/flow_helpers.py) lässt sich ein Zelt-CO₂-Sensor (`SensorDeviceClass.CO2`) verknüpfen, und [`coordinator.py`](../../../custom_components/kraut_control/coordinator.py) liest ihn in `snapshot.growbox.co2_ppm` ein. Im Dashboard und in den abgeleiteten Sensoren wird er aktuell allerdings noch nicht sichtbar genutzt.
- **Ein erster Engine-Hook für ein CO₂-Ventil existiert bereits — aber nur in eine Richtung:**
  In [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) ist `ActuatorRole.CO2_VALVE` als Prototyp angelegt:
  - CO₂ wird nur freigegeben, wenn Licht an ist, die Zelttür geschlossen ist, kein Tending/Wartungsmodus aktiv ist, `co2_ppm < 800.0` liegt **und** die Zelt-Abluft ruhig läuft (`desired_exhaust <= min_exhaust + 15.0`). Läuft die Abluft stärker hoch, pausiert das Ventil (`co2_suspended_for_exhaust`), damit kein Gas sofort abgesaugt wird.
  - **Wichtig:** `ActuatorRole.CO2_VALVE` ist in [`adapters/factory.py`](../../../custom_components/kraut_control/adapters/factory.py) sowie in Config-/Options-Flows noch **nicht** verdrahtet — es gibt aktuell noch kein konfigurierbares CO₂-Gerät.
- **KWL / Lung-Room-Steuerung berücksichtigt CO₂ heute noch gar nicht:**
  In `_build_lung_room_demand` ([`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py)) und [`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py) steuert KrautControl die Raumlüftung (`room_ventilation`, z. B. Meltem) bisher nur anhand von Feuchte/Schimmel (`P1`), Kühlbedarf (`P3`, mit Komfort-Temperatur-Guardrails) sowie **Befeuchter-Drosselung** (`throttle_ventilation`, wenn Außenluft trockener als die Raumluft ist). Die umgekehrte Kopplung (Abluft oder KWL gezielt *für CO₂* drosseln oder bei CO₂-Mangel hochfahren) existiert noch nicht.

### 2. CO₂-Steuerung über KWL *ohne* CO₂-Gerät — warum es physikalisch auf den Raum ankommt

Hier muss man zwei gegensätzliche Fälle trennen:

1. **Ungenutzter Growraum / Keller (keine Menschen im Raum):**
   Pflanzen **verbrauchen** tagsüber bei Licht-an CO₂ durch Photosynthese — sie erzeugen keines. Wenn die KWL dort *weniger* lüftet, **sinkt** der CO₂-Wert oft unter Außenluftniveau (`~420 ppm`, teilweise auf `300–350 ppm`), was das Wachstum bremst.
   - **Was hier wirklich hilft, ist das Gegenteil:** ein **CO₂-Frischluft-Boost der KWL**, sobald `co2_ppm` bei Licht-an unter z. B. `400–450 ppm` fällt, um kostenlos Außenluft (`~420 ppm`) nachzuführen (unter `P3`, begrenzt durch `P1`-Feuchte und die neuen Komfort-Temperatur-Guardrails).
2. **Bewohnter Lung Room (Arbeitszimmer, Wohnzimmer, Schlafzimmer):**
   Nur weil Menschen (oder Haustiere) CO₂ ausatmen, steigt der CO₂-Wert beim Drosseln der KWL tatsächlich an (oft `800–1400+ ppm`).
   - **Trotzdem ist gezieltes „CO₂-Anstauen durch KWL-Abschalten“ im Wohnraum keine gute Idee:**
     - **Gesundheit & Wohnkomfort:** Ab ~`1000 ppm` (Pettenkofer-Grenze) sinkt die Konzentrationsfähigkeit; über `1200–1500 ppm` drohen Müdigkeit, Kopfschmerzen und schlechter Schlaf. Eine Smart-Home-Integration sollte bewohnte Räume nicht absichtlich stickig halten.
     - **Feuchte-/Schimmelrisiko:** Gerade in Wohnungen ist die KWL oft die wichtigste Feuchteabfuhr. Drosselt man sie, steigt die Raum-rF schneller Richtung `max_room_rh_pct` (`P1`).

### 3. KWL & Abluft *mit* aktivem CO₂-Anreicherungsgerät

Hier stimmt die Intuition physikalisch vollständig:

- **KWL-Drosselung während aktiver CO₂-Anreicherung ist sehr sinnvoll** — und folgt exakt demselben Muster wie die bereits eingebaute Befeuchter-Drosselung (`throttle_ventilation` in [`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py)): Solange das Zelt in den Lung Room ausbläst (Zelt ↔ Raum-Kreislauf) und die KWL pausiert/gedrosselt ist, bleibt das angereicherte CO₂ im Raum statt sofort nach draußen abgeführt zu werden.
- **Grenzen bei der Zelt-Abluft:**
  - Bläst die Zelt-Abluft direkt aus dem Fenster nach draußen, zieht selbst ein normaler Grunddurchsatz zugeführtes CO₂ binnen Minuten weg (vgl. Field Guide Kapitel 02).
  - Bei Geruchsfilter (AKF) darf der Zelt-Unterdruck (`min_exhaust_pct`) nicht einfach auf `0 %` fallen — im geschlossenen Zelt-↔-Raum-Kreislauf ist das aber unproblematisch, weil die Luft im Lung Room bleibt.
- **Unverzichtbare `P0`-Sicherheit bei aktiver CO₂-Begasung:**
  Ein hängendes Magnetventil kann CO₂ in kleinen oder bewohnten Räumen auf gesundheitsgefährdende Werte treiben (MAK-Grenzwert `5000 ppm`). Aktive CO₂-Steuerung braucht daher ein eigenes Sicherheitskonzept analog zur Bewässerung: Pflicht-CO₂-Sensor mit Staleness-Check, konfigurierbares Hard-Cap (z. B. `1400–1500 ppm` im Wohnraum), Puls-/Tages-Watchdog, sofortige Sperre bei Dunkelphase/offener Tür/Wartung sowie **KWL-Notlüftungs-Boost (`P0`/`P1`)** bei Überschreiten des Sicherheitslimits.

### 4. Fazit & sinnvolle Ausbaustufen (in `docs/dev/IDEAS.md` erfasst)

- **Stufe 1 (`S`, risikofrei, sofort alltagstauglich):** `CONF_CO2_SENSOR` im Dashboard sichtbar machen + optionaler **KWL-Frischluft-Boost bei CO₂-Depletion** (`< 400–450 ppm` bei Licht-an) sowie optionaler Raumluft-Schutz bei sehr hohem CO₂ (`> 1200–1500 ppm`).
- **Stufe 2 (`L`, eigenes Safety-Konzept):** Volle Unterstützung für `ActuatorRole.CO2_VALVE` inkl. **KWL-Drosselung während aktiver CO₂-Anreicherung** (analog zur Befeuchter-Drosselung) und `P0`-Gas-/Ventil-Watchdogs.

---

## 14. Eigene „Score“-Entity für optimale Verhältnisse einführen — oder ist das schon der Klimastabilitätswert?

**Frage:**

> Sollten wir eine „Score“-Entity einführen, die anzeigt, wie nah wir an den optimalen Verhältnissen sind — sinnvoll? Oder ist das quasi der Klimastabilitätswert, den es schon gibt?

**Antwort:**

**Kurzfassung: Ja, das ist im Wesentlichen bereits genau der bestehende `stability_score` (*Klimastabilitätswert*) — eine zweite Score-Entity wäre redundant und eher verwirrend. Den bestehenden Sensor gezielt zu schärfen ist der deutlich bessere Weg.**

### 1. Was `stability_score` heute tatsächlich misst

Trotz des Namens „Stabilität“ misst `_update_counters` in [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) nicht bloß Schwankungen/Varianz, sondern konkret die **Zielband-Treue (`0–100 %`) zu den optimalen Phasen-Verhältnissen**:

- **Temperatur-Abzug:** `18` Punkte pro `°C` außerhalb des aktiven Tag-/Nacht-Zielbands.
- **Feuchte-/VPD-Abzug:** `120` Punkte pro `kPa` Blatt-VPD außerhalb des Phasen-Zielbands (im *Curing* ohne VPD stattdessen `4` Punkte pro `% rF`).
- **Kombination & Glättung:** `max(temp, vpd) + 0.35 * min(temp, vpd)` ergibt den `instant_score` (`100 %`, sobald beide im Optimalband liegen). Per exponentiellem gleitenden Durchschnitt (`0.9 * alt + 0.1 * neu`, Halbwertszeit ca. 3–4 Min. bei 30 s-Ticks) wird daraus `stability_score_ema`.
- **Langzeit-Durchschnitt inklusive:** Parallel wird `run_stability_sum_hours / run_stability_hours` (zeitgewichtet ohne Tending-Pausen) für Run-Berichte und `last_run_stability_score` mitgeführt.
- **Bereits prominent integriert:** Als Entity (`sensor.<name>_stability_score` in [`sensor.py`](../../../custom_components/kraut_control/sensor.py)), als Badge direkt im Canopy-Header und als Telemetrie-Tile in [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py).

### 2. Warum keine zweite Score-Entity sinnvoll ist

1. **Verwirrung & Doppeldeutigkeit:** Zwei `0–100 %`-Scores nebeneinander (*Klimastabilität 94 %* vs. *Optimum-Score 81 %*) zwingen Nutzer zum Rätseln, worin der Unterschied liegt.
2. **Entity- & Recorder-Hygiene:** Eine weitere laufend fluktuierende Prozent-Entity widerspricht dem Prinzip *Zero Entity Spam* und erzeugt unnötige Recorder-Schreibvorgänge.
3. **Kein vermischter „Alles-in-einem“-Score (Klima + DLI + VWC + EC/pH):**
   - Weil Licht-, Bodenfeuchte- und Nährstoffsensoren optional sind, wäre ein gemischter Gesamt-Score zwischen Setups und Runs nicht mehr fair vergleichbar.
   - Kennzahlen wie DLI füllen sich über den Tag (morgens nach Licht-an ist der Tages-DLI naturgemäß noch klein), und Substrat-VWC folgt gewollten Dryback-Zyklen — das in einen Live-Klima-Score einzurechnen würde irreführende Abzüge produzieren.

### 3. Wo man den bestehenden `stability_score` stattdessen sinnvoll verbessern kann

- **Transparenz über Attribute am bestehenden Sensor (kein neuer Sensor nötig):** z. B. `instant_score`, `run_average_score`, `temp_penalty`, `vpd_penalty` und `limiting_factor` (so sieht man sofort *warum* der Score gerade z. B. bei `78 %` liegt).
- **Schimmel-/Kondensations-Penalty ergänzen:** Wenn `condensation_risk` aktiv ist oder `rh > effective_max_rh_pct` überschritten wird, sollte `instant_score` spürbar abgewertet werden — aktuell kann der Score bei hoher Temperatur + passendem VPD trotz überschrittenem rF-/AKF-Limit nahe `100 %` bleiben.
- **Sensor-Ausfall einfrieren:** Wenn `grow_metrics is None` (Sensor kurz `unavailable`), setzt der Code aktuell `instant_score = 100.0` und zieht die EMA künstlich hoch; sauberer ist es, den vorherigen EMA-Wert unverändert zu halten.

---

## 15. Im Kraut-Guide noch an mehr Stellen aktuelle Einstellungen und Messwerte zum Vergleich mit den Optimalwerten anzeigen?

**Frage:**

> Können wir im Kraut-Guide noch an mehr Stellen die aktuellen Einstellungen und Messwerte mit anzeigen? Zum Vergleich mit den Optimalwerten.

**Antwort:**

**Ja — das hat sogar sehr hohen Praxisnutzen, solange der Guide nicht zum zweiten Cockpit überladen wird.** Gerade weil die interaktive Card ([`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)) bereits direkten Zugriff auf `this._hass` hat, lässt sich der Vergleich *Ist vs. Optimal* sehr elegant und sogar **echtzeit-live** umsetzen.

### 1. Was heute schon da ist — und wo die aktuellen Grenzen liegen

- **Targets-Tab:** Zeigt bereits eine Abweichungs-Box (`deviations-box`) für konfigurierte Zielwerte (Offsets, Custom Recipes, Autoflower-Stunden, Pulsdauer, Curing-Burp), aber **keine Live-Messwerte**.
- **Calculators-Tab:** Hat den Button *„Live-Zeltwerte laden“* — allerdings aktuell nur als **eingefrorenen Snapshot** aus [`dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py) (`_entry_live_telemetry`) beim Laden der View und **nur für das erste Zelt (`first_entry`)**.
- **Diagnostics-Tab:** Rein statisch — kennt die aktuellen Zeltwerte nicht.
- **Cockpit-Phasen-Tipp ([`build_phase_tip_markdown`](../../../custom_components/kraut_control/frontend/field_guide.py)):** Zeigt effektive Zielwerte und Abweichungen (dort fehlen aber aktuell noch `day_leaf_offset_c`, `irrigation_pulses` und `curing_burp_thresholds`, die im Targets-Tab schon angezeigt werden).

### 2. Der wichtigste Architektur-Hebel: Entity-IDs + Zelt-Umschalter statt statischer Snapshots

Statt in Python Momentaufnahmen (`live_telemetry`) einzufrieren, übergibt [`dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py) pro Growbox die **Entity-IDs** der relevanten Sensoren (Canopy-Temp, rF, Blatt-VPD, Taupunktabstand, DLI, Phase, Stabilität sowie optional PPFD, Substrat-VWC, EC, pH, Wassertemp., Trocknungs-Gleichgewicht und Curing-Glas-rF) an die JS-Card.

- Die Card liest die Werte live aus `this._hass.states` (immer aktuell ohne Browser-Reload).
- Bei `>= 2` Zelten erlaubt ein kleiner **Zelt-Umschalter** im Card-Header, jedes beliebige Zelt als Live-Kontext auszuwählen (nicht mehr nur `first_entry`).
- Wichtig technisch: Bei `hass`-Updates nur die Live-Badges/Werte gezielt im DOM aktualisieren (kein volles Re-Render), damit Suchfeld, Slider und Scroll-Position stabil bleiben.

### 3. Die sinnvollsten Stellen für Ist-vs.-Optimal-Vergleiche im Kraut-Guide

1. **Targets-Tab — Live-Ist-vs.-Soll-Streifen & Substrat-/Post-Harvest-Vergleich (höchster Nutzen):**
   - **Oben im Tab („Dein Zelt jetzt vs. Optimal“):** Kompakte Gegenüberstellung der aktuellen Messwerte neben dem effektiven Zielband der aktiven Phase — Temp, rF, Blatt-VPD, Taupunktabstand und (falls vorhanden) DLI/PPFD, jeweils mit dezentem Status-Indikator (*im Band* / *knapp* / *außerhalb*).
   - **Substrat-Tabelle:** Wenn Bewässerungszonen mit VWC-, pH-, EC- oder Wassertemperatur-Sensoren existieren, die aktuellen Zonen-Messwerte direkt unter/neben der Substrat-Empfehlung anzeigen.
   - **60/60-Trocknungs- & Curing-Checkliste:** Wenn das gewählte Zelt in *Drying* oder *Curing* läuft, Live-Zelt-Temp/rF, Fortschritt bis `drying_equilibrium_ready` (`24 h`) bzw. aktuelle Curing-Glas-rF vs. `58–62 %` / Burp-Schwelle einblenden.
2. **Diagnostics-Tab (Blatt- & Schädlings-Triage) — kontextbezogener Live-Plausibilitäts-Check (echtes Alleinstellungsmerkmal!):**
   - Je nach gewähltem Symptom unter *„Zuerst prüfen“* automatisch nur die **physiologisch passenden** Live-Werte als kleinen Kontext-Block einblenden:
     - Hitzestress / Tacoing / Lichtbrand → Live-Temp, Blatt-VPD & PPFD/DLI vs. Phasen-Ziel.
     - Kalzium-/Transpirationsmangel → Live-Blatt-VPD (`< 0,4` oder `> 1,6 kPa`) & ggf. pH/EC.
     - Mehltau / Botrytis → Live-rF, Taupunktabstand & `condensation_risk`.
     - Überwässerung / Wurzelfäule → Live-Substrat-VWC & ggf. Wassertemperatur (vs. `18–22 °C`).
   - 100 % deterministisch (keine KI-Spekulation), erspart Hin- und Herwechseln zwischen Cockpit und Guide.
3. **Calculators-Tab — Bewertung gegen das *eigene aktive Phasen-Ziel*:**
   - Aktuell bewerten `_dliStatus` und `_vpdStatus` nur gegen globale Standardbänder. Mit dem gewählten Zelt kann der Rechner zusätzlich anzeigen, ob der berechnete Wert im **aktiven Zielband des eigenen Zelts** liegt (inkl. Offsets / Custom Recipe) — und *„Live-Werte laden“* übernimmt auch das konfigurierte `day_leaf_temp_offset_c` (auch ohne IR-Sensor) und funktioniert für jedes Zelt.
4. **Cockpit-Phasen-Tipp (`build_phase_tip_markdown`):**
   - Dort stehen Live-Messwerte bereits direkt darüber als Tiles und Sparklines — daher im Cockpit-Tipp bewusst **keine** doppelten Messwerte einbauen, sondern nur die fehlenden Konfigurations-Abweichungen (Blatt-Offset, Bewässerungs-Puls, Curing-Burp) angleichen.
5. **Handbook-Tab (`Chapters`):**
   - Bewusst **sauber und zeitlos** als Nachschlagewerk halten (keine Live-Zahlen in jeder der 11 Kapitel-Karten, damit das Lesen ruhig bleibt).

---

## 16. Mehr wissenschaftliche Quellenangaben im Kraut-Guide ergänzen und Aussagen direkt hinterlegen?

**Frage:**

> Können wir noch mehr wissenschaftliche Quellenangaben im Guide machen bzw. noch mehr Aussagen mit Quellen hinterlegen?

**Antwort:**

**Ja — unbedingt! Die Basis im Guide ist schon sehr ordentlich, aber gerade bei Inline-Verweisen, klickbaren DOIs und einigen gezielten Themenlücken lässt sich die wissenschaftliche Glaubwürdigkeit deutlich steigern.**

### 1. Bestandsaufnahme des aktuellen Stands ([`docs/guide/`](../../guide))

- **Gute Grundlage:** Alle 11 Kapitel (`00–10`, EN & DE) haben bereits einen Abschnitt *Scientific References / Wissenschaftliche Quellen* mit jeweils `3–7` seriösen Standardwerken und Peer-Reviewed-Papers (insgesamt ~`44` Einträge, u. a. Bugbee, Rodriguez-Morrison & Zheng, Westmoreland, Alduchov & Eskridge, Grossiord, Marschner, Raviv, Taiz & Zeiger, Danziger & Bernstein, Williamson, Fontana, Åström & Hägglund).
- **Vier konkrete Schwachstellen heute:**
  1. **Kaum Inline-Zuordnung im Text:** Im gesamten 11-Kapitel-Handbuch gibt es derzeit nur rund **6** Inline-Zitate `(Autor, Jahr)`. Bei fast allen konkreten Zahlenwerten und Kernaussagen muss der Leser raten, welche Quelle am Kapitelende welche Aussage belegt.
  2. **Keine klickbaren DOI-Links:** Aktuell enthält keines der 11 Kapitel direkte `https://doi.org/...`-Links. Verifizierte DOIs machen jede Quelle mit einem Klick überprüfbar.
  3. **Gezielte Quellen-Lücken in einzelnen Kapiteln:**
     - **Kapitel 01 (Genetik & Störlicht):** Direkte Quellen zu *Night-Interruption / Lichtlecks* und zur genetischen Basis von *Autoflower*-Blüte fehlen noch.
     - **Kapitel 04 (Dryback & Crop Steering):** Neben dem allgemeinen Lehrbuch (Raviv 2019) fehlen konkrete Peer-Reviewed-Studien zu kontrolliertem Trockenstress / Dryback in der Blüte.
     - **Kapitel 05 (Nährstoffe, pH & EC):** Phosphor (Westmoreland & Bugbee 2022) ist stark belegt; für **Stickstoff- und Kalium-Dosis-Wirkungskurven** sowie **Substrat-pH-Dynamik in erdlosen Medien** lassen sich starke Primärstudien ergänzen.
     - **Kapitel 07 (Diagnose, Schädlinge & IPM):** *Botrytis*, *Pythium* und biologischer Pflanzenschutz sind abgedeckt — für **Echten Mehltau**, **Hop Latent Viroid (HLVD / *HpLVd*)** und **Weichhaut-/Rostmilben** fehlen noch konkrete Literaturverweise.
     - **Kapitel 08 (Ernte, Trocknung & Curing):** Aktuell nur 3 allgemeine Quellen; hier lohnen sich spezifische Referenzen zu **Trichom-Reifung**, **Trocknungstemperatur / Terpenverlust** und **Lagerungsabbau durch Licht, Wärme und Sauerstoff**.
     - **Kapitel 09 (Wissenschaft vs. Bro-Science):** Bei Mythen ohne publizierte Wirksamkeitsbelege (z. B. *48–72 h Dunkelheit vor Ernte*, *Eiswasser-Schock*) die **Evidenzstufe** explizit benennen (*„kein peer-reviewed Nachweis“* vs. *„Industrie-Versuch“* vs. *„Peer-Reviewed-Studie“*).
  4. **Trennung von Peer-Reviewed vs. Praxis-Heuristik:** Explizit kennzeichnen, was direkt aus Studien/Physik stammt und was bewährte Gartenbau-Praxisregel ist (wie bereits vorbildlich bei Rx Green Technologies 2020 als *not peer-reviewed* geschehen).

### 2. Worauf man bei der Umsetzung achten sollte

1. **Verifikationspflicht (keine ungeprüften Zitate):** Jede neue Quelle und jede DOI vor dem Einbau einzeln gegen Crossref / PubMed / Verlagsseite prüfen — Titel, Autoren, Jahr, Journal, DOI und ob das Paper die Aussage wirklich stützt.
2. **Lesbarkeit wahren:** Das Handbuch bleibt ein Praxis-Guide, keine Dissertation. Kurze Inline-Verweise `(Autor, Jahr)` gezielt an **Kernaussagen, Schwellenwerten und Mythen-Checks** setzen — nicht nach jedem Satz.
3. **Repo-Invarianten einhalten:** EN- und DE-Kapitel strukturell synchron halten (`test_field_guide.py`) und in Original-Paper-Titeln weiterhin konsequent `Ca…is` statt des ausgeschriebenen Gattungsnamens verwenden.
4. **Dashboard-Card schlank halten:** Die Quellenlisten gehören in die Markdown-Kapitel; die JS-Card verlinkt bereits direkt dorthin.

---

## 17. Activity Log der Integration (mit nachvollziehbaren Gründen) — gibt es das schon und wäre es was fürs Dashboard?

**Frage:**

> Haben wir irgendwo sowas wie ein Activity Log der Integration? Z. B. „8:52 Rollo wegen Sonne runtergefahren um Temperatur zu senken“; „8:55 Abluft von 40 auf 50 % um mehr Feuchte abzuführen“ usw. — wäre vielleicht auch was fürs Dashboard.

**Antwort:**

### 1. Aktueller Stand: Noch nicht — aber die Architektur ist bereits perfekt darauf vorbereitet

- **Heute gibt es noch kein Activity Log:** Weder eine `logbook.py`-Plattform, noch eigene `hass.bus`-Events, noch eine Protokoll-Card im Dashboard ([`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py)).
- Sichtbar sind bisher nur grobe Zustandswechsel von `sensor.<name>_status` (z. B. `optimal → dehumidifying`) sowie die Standard-HA-Logbucheinträge auf einzelnen Zielgeräten (z. B. *„Rollo geschlossen“*), aber **ohne** die eigentliche KrautControl-Begründung (*warum* geschaltet wurde).
- **Alle Daten sind im Code aber schon vorhanden:**
  - Jeder `ActuatorCommand` ([`engine/models.py`](../../../custom_components/kraut_control/engine/models.py)) liefert bereits `role`, `actuator_id`, `turn_on`, `level_pct`, `priority` (`P0–P4`) und einen sprechenden, deterministischen `reason_key` (z. B. `solar_heat_gain_shading`, `mold_guard_purge`, `pre_dark_purge`, `arbiter_throttle_for_humidification`, `vpd_humidifying`, `passive_exhaust_modulation`, `emergency_thermal_purge`).
  - Jeder Adapter kennt den vorherigen Ist-Zustand (`prev_is_on`, `prev_level_pct`) und meldet über `AdapterWriteResult.dispatched` ([`adapters/base.py`](../../../custom_components/kraut_control/adapters/base.py)) exakt zurück, ob tatsächlich ein Befehl gesendet wurde.

### 2. Warum das ein hervorragendes Feature ist — und wie man es Home-Assistant-nativ umsetzt

Statt einer eigenen Custom-JS-Log-Card bietet Home Assistant dafür eine erstklassige eingebaute Schnittstelle:

1. **Eigenes Event `kraut_control_activity`** (gefeuert per `hass.bus.async_fire(...)` mit `device_id` / `entity_id` des jeweiligen Growbox-, Lung-Room- oder Bewässerungs-Devices sowie kompakten Feldern wie `role`, `target_entity_id`, `from_state`/`to_state`, `reason_key`, `priority`).
2. **Native HA-Plattform `custom_components/kraut_control/logbook.py` (`async_describe_events`):**
   - Übersetzt die Events automatisch in verständliche Sätze direkt im **HA-Aktivitätsprotokoll** und auf der jeweiligen **Geräteseite**:
     - *„08:52 — Rollo Wohnzimmer geschlossen (Sonnenschutz zur Temperatursenkung · P3)“*
     - *„08:55 — Abluft von 40 % auf 50 % erhöht (VPD / Feuchte abführen · P3)“*
     - *„09:02 — Bewässerung Zone 1: 20 s Puls gestartet (Bodenfeuchte unter Zielband · P3)“*
     - *„09:10 — KWL gedrosselt (Luftfeuchtigkeit beim Befeuchten halten · P3)“*
     - *„09:15 — Manueller Eingriff an Abluft erkannt (30 Min. Manual Hold)“*
3. **Zero-JS Dashboard-Integration:**
   - Eine native Lovelace-`type: logbook`-Card (z. B. `hours_to_show: 24`) in einer eigenen *Aktivität*-Section im Growbox-Cockpit zeigt das Protokoll sofort im nativen HA-Design an — ohne zusätzliches Frontend-JavaScript.

### 3. Entscheidende Guardrails (Anti-Spam & Recorder-Hygiene)

Damit das Activity Log ein echtes Highlight bleibt und weder den Benutzer noch die Recorder-Datenbank überflutet:

1. **Nur echte, relevante Änderungen loggen:**
   - Nur bei `apply_res.dispatched == True` (niemals auf jedem 30 s-Tick oder bei `coalesced`).
   - **Binäre & Ereignis-Wechsel immer sofort loggen:** An/Aus von Befeuchter, Entfeuchter, Heizung, Klima, Rollo, Bewässerungspuls, KWL-Boost/Drosselung, Sicherheits-Events (`P0`/`P1`), Manual Hold, Wartungspause, Phasenwechsel, Lockouts.
   - **Stufenlose Regler (Abluft, Umluft, Licht-Rampen) entprellen:** Bei PI-Abluft oder einer 20-Minuten-Sonnenaufgangsrampe (`2 %` pro Tick) nicht jeden Kleinstschritt loggen, sondern nur bei **Wechsel des `reason_key`** oder bei signifikanter Stufenänderung (z. B. `>= 10 %` seit dem letzten Log-Eintrag; für Rampen nur Start & Ende).
2. **Lokalisierung in den 10 Sprachen:**
   - Die Satzbausteine für `reason_key` über Home Assistants Übersetzungssystem (`async_get_translations` anhand `hass.config.language`) aus `strings.json` / `translations/*.json` beziehen, damit das Logbuch auf Deutsch auch wirklich deutsch erscheint.
3. **Hassfest & Recorder-Disziplin:**
   - `logbook` in `manifest.json` unter `after_dependencies` eintragen.
   - Event-Payload minimal halten (nur IDs, Zahlen, Keys — keine langen Freitexte in der DB speichern).

---

## 18. AI-Analyse oder einen AI Chat Agent direkt ins Dashboard aufnehmen?

**Frage:**

> Sollten wir die AI-Analyse oder einen AI Chat Agent direkt mit ins Dashboard aufnehmen?

**Antwort:**

**Differenzierte Antwort: Ja für eine streng optionale, *capability-gated* On-Demand-AI-Analyse (erst sichtbar, wenn der Nutzer bewusst eine `ai_task.*`-Entity verknüpft) — aber Nein für einen eigenen eingebauten AI Chat Agent im Dashboard.**

### 1. On-Demand AI-Analyse im Dashboard: **Ja — unter klaren Bedingungen**

- **Echter UX-Gewinn gegenüber dem reinen Blueprint:**
  Mit [`ai_grow_check.yaml`](../../../blueprints/automation/kraut_control/ai_grow_check.yaml) gibt es bereits den Read-Only-Blueprint, aber Nutzer müssen ihn erst importieren, konfigurieren und das Ergebnis in den Benachrichtigungen öffnen.
  Wenn ein Nutzer in den Optionen explizit eine `ai_task.*`-Entity hinterlegt, bietet ein kompakter **„AI Grow Check“-Button** (mit Ergebnis-Anzeige direkt in der UI, ggf. ergänzt um ein optionales 1-Zeilen-Fokusfeld wie *„Blattspitzen prüfen“*) enormen Komfort — egal ob im Growbox-Cockpit oder im *Diagnostics*-Tab des Field Guide.
- **Unverzichtbare Guardrails:**
  1. **Standardmäßig 100 % unsichtbar (Progressive Disclosure & Local-First-Markenkern):** Wer keine `ai_task.*`-Entity konfiguriert hat, sieht im Dashboard keinerlei KI-Elemente oder Hinweise. So bleibt das Versprechen *„100 % lokal, offline & deterministisch — keine KI in der Regelung“* vollständig gewahrt.
  2. **Kein Recorder-Bloat:** Antworten laufen über `SupportsResponse.OPTIONAL` (Service `kraut_control.analyze_growbox`), nicht als lange Texte in Entity-States.
  3. **Dunkelphasen-Schutz im Code:** In einer Blüte-Dunkelphase darf der Service niemals ein Foto aufnehmen oder das Licht einschalten (auch nicht auf Knopfdruck).

### 2. Eigener AI Chat Agent im Dashboard: **Nein**

1. **Home Assistant hat bereits Assist:** Oben rechts in jeder HA-Ansicht ist **Assist** (`conversation.*` mit Ollama, OpenAI, Claude, Gemini) nativ eingebaut. Ein eigenes Chat-Fenster im KrautControl-Dashboard würde das Rad neu erfinden.
2. **Widerspruch zu Thin-JS / Fat-Python:** Ein gutes Chat-UI (Verlauf, Streaming/Ladezustand, Markdown-Rendering, Fehlerbehandlung, Mobile-UX, Kontext-Reset) bringt erhebliche Frontend-Komplexität und Wartungslast.
3. **Höheres Halluzinations- & Sicherheitsrisiko:** Der strukturierte One-Shot-Check (`ai_task.generate_data`) läuft mit festem, konservativem Prompt, exakten Daten aus `export_run_data` und klaren Verifikationshinweisen (30×-Lupe, pH/Drain-EC). Ein offener Chat verleitet zu riskanten Freitext-Fragen (bis hin zu falschen Dosier- oder Schaltratschlägen).
4. **Außenwirkung:** Ein Chat-Widget im Growbox-Cockpit wirkt schnell wie aufgesetzter AI-Hype statt ruhiger, deterministischer Regelungstechnik.

### 3. Der beste Mittelweg

- **Strukturierte On-Demand-Analyse + optionales Fokus-Feld** (über Idee #6 in [`docs/dev/IDEAS.md`](../IDEAS.md)): Deckt ~80 % des gewünschten Chat-Nutzens (gezielte Frage mit vollem Telemetrie- & Licht-an-Kamera-Kontext) bei minimaler Komplexität und vollen Sicherheits-Guardrails ab.
- **Für echte Chat-Nutzer:** Statt eigenem Chat-UI lieber dokumentieren, wie sich KrautControl-Entitäten / `export_run_data` sauber mit **Home Assistant Assist** nutzen lassen.

---

## 19. Ein richtiges eigenständiges Glossar statt nur eines Abschnitts in der Guide-README?

**Frage:**

> Sollten wir ein richtiges Glossar hinzufügen, statt nur einem Kapitel in der Guide-README?

**Antwort:**

**Ja — das ist eine sehr sinnvolle, kompakte Verbesserung (`Effort: S`), besonders für Einsteiger.**

### 1. Warum das aktuelle Glossar in der README zu kurz greift

In [`docs/guide/en/README.md`](../../guide/en/README.md) und [`docs/guide/de/README.md`](../../guide/de/README.md) stehen aktuell nur **19 knappe Einzeiler** mitten auf der Startseite:

- **Viele wichtige Begriffe aus UI, Handbuch und Tech-Docs fehlen komplett:** u. a. *Taupunkt / Taupunktabstand*, *Absolute Luftfeuchtigkeit (`g/m³`)*, *PAR / ePAR*, *Photoperiodisch vs. Autoflower*, *Genotyp / Phänotyp*, *Stomata*, *Transpiration*, *Apikaldominanz*, *LST / Topping / Mainlining*, *DIF*, *60/60*, *Case Hardening*, *Lockout*, *KAK/CEC*, *Cal-Mag*, *RO-/Osmosewasser*, *IPM*, *Botrytis*, *HLVd*, *Tacoing*, *KWL*, *Pulse & Soak*, *Pre-Dark Purge*, *Advisor-Modus* und *Manual Hold*.
- **In Home Assistant selbst noch gar nicht durchsuchbar:** In [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js) gibt es aktuell noch kein Glossar — wer in HA über einen Fachbegriff stolpert, muss erst nach GitHub wechseln.

### 2. Wie ein richtiges Glossar ideal aufgebaut wird

1. **Eigene zweisprachige Dateien:** [`docs/guide/en/glossary.md`](../../guide/en/README.md) und [`docs/guide/de/glossar.md`](../../guide/de/README.md) mit alphabetischer A–Z-Sprungleiste (oder klarer Gruppierung nach *Klima & Physik*, *Licht*, *Botanik & Training*, *Substrat & Nährstoffe*, *Schädlinge & Ernte*, *KrautControl-Begriffe*).
2. **Umfang bewusst fokussiert halten (~45–60 Begriffe):** Jeder Fachbegriff, der tatsächlich in KrautControl-UI, Guide oder Tech-Docs auftaucht — mit prägnanter 1–2-Satz-Erklärung, Einheit/Zielbereich (wo sinnvoll) und direktem Link ins passende Handbuch-Kapitel (*„Mehr in Kap. 03“*). Kein aufgeblähtes 500-Begriffe-Lexikon.
3. **Prominente Verlinkung ohne Doppelpflege:**
   - Den bisherigen 19-Zeilen-Block in `docs/guide/{en,de}/README.md` durch einen klaren Link auf das eigenständige Glossar ersetzen (Single Source of Truth) und das Glossar in der Kapitel-Fußzeile (`📖 Glossar`) verlinken.
4. **Direkt im Dashboard durchsuchbar (ohne Tab-Überladung):**
   - Im bestehenden *Handbuch*-Tab der [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js) lässt sich das Glossar über einen kleinen Umschalter (*Kapitel | Glossar*) oder direkt über das bestehende Suchfeld durchsuchbar machen — so bleibt die mobile Tab-Leiste bei 4 Tabs und Einsteiger können jeden Begriff direkt in HA nachschlagen.
5. **Test-Parität:** In [`test_field_guide.py`](../../../tests/components/kraut_control/test_field_guide.py) prüfen, dass EN- und DE-Glossar synchron bleiben und keine unzulässigen Begriffe oder kaputten Links enthalten.

---

## 20. Zusätzlicher Dashboard-Tab für Lung Rooms (inkl. KWL Min./Max.-Lüftergeschwindigkeit & Raum-Einstellungen)?

**Frage:**

> Zusätzlichen Dashboard-Tab für Lung Rooms? Einstellungen wie Min./Max. KWL-Fanspeed und solche Dinge wären dort gut aufgehoben und würde das Ganze vielleicht etwas übersichtlicher machen bzw. die anderen Tabs entschlacken — was denkst du?

**Antwort:**

**Ja — das ist eine richtig gute Idee und löst gleich mehrere echte UX- und Architektur-Lücken auf einmal.**

### 1. Was heute im Dashboard und in der Engine noch suboptimal ist

- **Wiederholung bei Multi-Tent:** In [`frontend/dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py) rendert heute **jeder** Growbox-Tab eine komplette *Lung Room*-Section mit Status, Schimmel-Alarm und 6 Raum-Sensoren. Teilen sich 2–3 Zelte denselben Lung Room, wiederholt sich derselbe Raum-Block in jedem einzelnen Zelt-Tab.
- **Raum-Aktoren und Raum-Einstellungen fehlen im Dashboard:** Die eigentlichen Raumgeräte (KWL / Raumlüftung, Raum-Entfeuchter, Raum-Befeuchter, Raum-Klima, Sonnenschutz-Rollos) sowie die Raum-Grenzwerte (`max_room_rh_pct`, `min_room_temp_c`, `max_room_temp_c`) tauchen heute gar nicht als bedienbare Tiles/Regler im Dashboard auf, sondern sind tief im Subentry-Konfigurationsdialog versteckt.
- **KWL Min./Max.-Lüftergeschwindigkeit existiert heute noch gar nicht:** In [`number.py`](../../../custom_components/kraut_control/number.py) gibt es Min./Max.-Regler bisher nur für Zelt-Abluft und Zelt-Umluft. In `_build_lung_room_demand` ([`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py)) sind die KWL-Stufen aktuell fest verdrahtet (`0 %` beim Drosseln, `75 %` beim Kühlen/Entfeuchten, `100 %` bei `room_mold_breach`). Gerade für Wohnraum-KWLs (z. B. Meltem) sind ein **Mindest-Durchsatz** (hygienische Grundlüftung statt komplett `0 %`) und ein **Komfort-Maximum** (Geräuschgrenze tagsüber/nachts) im Alltag extrem wertvoll.

### 2. Wie ein eigener Lung-Room-Tab die Oberfläche klarer macht

- **Strikt *capability-gated*:** Der Tab erscheint nur, wenn mindestens ein `lung_room`-Subentry konfiguriert ist (bei 1 Raum z. B. *„Lung Room · `<Name>`“*, bei `>= 2` verschiedenen physischen Räumen ein Tab *„Lung Rooms“* mit je einer Section pro dedupliziertem `room_key`).
- **Inhalte im Lung-Room-Tab:**
  1. **Arbiter-Status & beteiligte Zelte:** Aktiver Status (`lung_room_status`), welches Zelt gerade die Priorität führt, Fenster-offen-Status, roter Schimmel-Alarm (`lung_room_mold_risk`).
  2. **Raumklima & Verlauf:** Raum-Temperatur, rF, VPD, Taupunkt, absolute Feuchte (`g/m³`).
  3. **Raum-Aktoren direkt im Blick:** KWL / Raumlüftung, Raum-(Ent)Feuchter, Raum-Klima, Sonnenschutz-Rollos.
  4. **Raum-Feintuning (`EntityCategory.CONFIG` `number`-Entities):** `max_room_rh_pct`, `min_room_temp_c`, `max_room_temp_c` sowie **neu** `min_room_ventilation_pct` / `max_room_ventilation_pct` (inkl. optionalem Ruhezeit-Limit für die KWL).
- **Entschlackte Growbox-Tabs:**
  - Im Growbox-Cockpit entfällt der große 7–8-Kacheln-Lung-Room-Block. Stattdessen bleibt dort nur ein **schlanker Kontext-Bezug** erhalten: z. B. `Feuchte-Delta (g/m³)` (ob die Raumluft überhaupt trocknen kann), kompakter `lung_room_status`-Chip/Link zum Lung-Room-Tab und der bedingte rote `lung_room_mold_risk`-Alarm.

### 3. Wichtige Architektur-Guardrails

1. **Deduplizierung & Synchronisation geteilter Räume:** Teilen mehrere Growboxen denselben Lung Room (`room_key`), erscheint er im Lung-Room-Tab nur **einmal**; Änderungen an Raum-Einstellungen müssen konsistent auf alle teilenden `lung_room`-Subentries und den `LungRoomDomainCoordinator` synchronisiert werden.
2. **Sicherheits-Priorität bei KWL-Limits:** Ein Komfort-Maximum (`max_room_ventilation_pct` / Ruhezeit-Deckel) begrenzt `P3`-Anforderungen, während ein `P1`-Schimmelalarm (`room_mold_breach`) wie bei der Zelt-Abluft darüber hinaus lüften darf (bzw. sauber dokumentiert das harte Limit einhält).
3. **Dashboard-Tab-Reihenfolge:** *Übersicht* (ab 2 Zelten) → *Growbox-Tabs* → *Lung Room(s)* → *Kraut-Guide*.

---

## 21. Noch mehr Rechner für den Kraut-Guide — sinnvolle Ideen oder eher Spielerei?

**Frage:**

> Noch mehr Rechner für den Guide — Ideen? Oder wenig sinnvoll?

**Antwort:**

**Gezielt 2 (maximal 3) weitere physikalisch saubere Rechner sind sehr sinnvoll — mehr wäre Überladung.** Im *Calculators*-Tab von [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js) existieren bisher zwei starke Rechner (*PPFD ↔ DLI* und *Leaf VPD & Taupunkt*).

### 1. Die sinnvollsten neuen Rechner (hoher Alltagsnutzen, 100 % markenunabhängig)

1. **Favorit #1 — Nacht-Spike- & Zuluft-Machbarkeits-Rechner (`g/m³`):**
   - **Nacht-Spike-Simulator:** *„Im Zelt herrschen tagsüber `25 °C / 55 % rF` — was passiert mit der rF, wenn nach Licht-aus die Temperatur bei gleicher absoluter Feuchte (`g/m³`) auf `19 °C` fällt?“* → Zeigt sofort den Sprung Richtung `~79 % rF` und ob Kondensation droht (direkter Aha-Effekt für *Pre-Dark Purge* und Nachttemperatur, exakt nach Kapitel 03 & 10).
   - **Zuluft-Check (Zelt vs. Lung Room):** Berechnet `g/m³` in beiden Zonen und `Δ g/m³` → klares Urteil, ob mehr Abluft überhaupt trocknen/kühlen kann oder ob ein Entfeuchter nötig ist. Lässt sich wie der VPD-Rechner per 1 Klick mit Live-Werten vorbelegen.
2. **Favorit #2 — EC ↔ PPM & Leitungswasser/Osmose(RO)-Mischrechner:**
   - **EC (`mS/cm`) ↔ PPM-Umrechner** für alle drei gängigen Skalen (`500` Hanna/US, `640` Eutech, `700` Truncheon/EU) — verhindert eine der häufigsten Anfänger-Fallen bei Dünger-Tabellen (Kapitel 05).
   - **RO-Mischungsrechner:** *„Leitungswasser EC `0,75`, Ziel-Basis `0,35` für `10 L` — wie viel Liter Osmosewasser?“* (simple, exakte lineare Mischungsregel).
3. **Optional #3 — Zelt-, LED-, Abluft- & Höhen-Planer (passend zu Kapitel 00):**
   - Eingabe: `Breite × Tiefe × Höhe` → Grundfläche (`m²`), Volumen (`m³`), empfohlene LED-Leistung (`300–400 W/m²`), leise EC-Abluft-Dimensionierung (`m³/h` inkl. AKF-Reserve) und verbleibende nutzbare Pflanzenhöhe (abzgl. AKF, LED, Lampenabstand, Topf).
   - Eher ein Einmal-Tool beim Planen/Erweitern als ein Alltagsrechner, aber sehr hilfreich für Einsteiger.
4. **Kleine Verbesserung am bestehenden DLI-Rechner (kein eigener Kasten nötig):**
   - Optionaler **Reverse-Modus** (*Ziel-DLI vorgeben → nötiger PPFD für `12 h / 18 h / 20 h`*).

### 2. Welche Rechner man bewusst *nicht* bauen sollte

- **Marken-Dünger-Dosierrechner (`ml/L`):** Markenabhängig, ständig veraltet, Überdüngungsrisiko.
- **pH-Up/Down-Säurerechner:** Ohne gemessene Karbonathärte (KH / Pufferkapazität) des Wassers physikalisch nicht seriös berechenbar.
- **Ertrags-Prognoserechner (`g/W`):** Zu viele unbekannte Faktoren (Genetik, Training, Klima) — wäre reine Kaffeesatzleserei.

### 3. UX-Leitlinie

Maximal `4` Rechner-Karten insgesamt (sauberes `2×2`-Grid auf Desktop oder kompakte Kategorie-Pills *Licht & VPD | Luft & Nacht-Spike | Wasser & EC | Zelt-Planer*), damit der Tab auf Smartphones übersichtlich bleibt.

---

## 22. Diagnose im Kraut-Guide um weitere häufige Krankheiten, Schädlinge und Nährstoffprobleme erweitern — gute Idee?

**Frage:**

> Diagnose im Guide noch weiter ausbauen mit mehr Krankheiten, Schädlingen, Nährstoffproblemen — aber nichts super Seltenes. Gute Idee?

**Antwort:**

**Ja — das ist eine sehr gute Idee, solange es gezielt bei den ~8–10 häufigsten Indoor-Alltagsfällen bleibt** (Ausbau von aktuell `17` auf ca. `25–27` Einträge, d. h. `4–6` übersichtliche Symptom-Pills pro Zone).

### 1. Lücken im aktuellen Stand (Triage-Card vs. Kapitel 07)

Der Abgleich zwischen `TRIAGE_ZONES` ([`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js)) und Kapitel 07 ([`07-diagnose-schaedlinge-und-ipm.md`](../../guide/de/07-diagnose-schaedlinge-und-ipm.md)) zeigt zwei klare Gruppen fehlender Alltagsklassiker:

- **Bereits in Kapitel 07 beschrieben, aber in der interaktiven Triage-Card noch fehlend:**
  1. **Wurzelfäule (*Pythium*)** — plötzliches Welken bei Licht trotz feuchtem Substrat, braune/schleimige Wurzeln (besonders wichtig für Coco/Hydro/DWC).
  2. **Windbrand** — einseitig gekrallte/verknitterte Blätter direkt im Ventilatorstrahl (wird extrem oft mit Stickstoff-Überschuss verwechselt!).
  3. **Blattläuse** — weiche Kolonien an zarten Trieben + klebriger Honigtau.
  4. **Weiße Fliege** — kleine weiße Motten beim Schütteln + Honigtau.
- **Häufige Indoor-Probleme, die in der Triage (und teils auch in Kap. 07) noch ganz fehlen:**
  5. **Unterwässerung / Trockenstress** — papierdünne, schlaffe Blätter + federleichter Topf (wichtiges direktes Gegenstück zur Überwässerung!).
  6. **pH-Fluktuation / Multi-Lockout** — unregelmäßige braun-gelbe Flecken & verdrehte Blätter, die aussehen wie „3 Mängel gleichzeitig“ (einer der häufigsten Anfänger-Fälle).
  7. **Zwitterbildung / „Bananen“ (Nanners) & Pollensäcke** — in der Zone *Blüten & Colas* enorm hilfreich bei Störlicht-/Stress-Schock in der Blüte.
  8. **Foxtailing (Hitze-/Licht- vs. Genetik-Foxtails)** — sehr häufig unter starken LEDs in der späten Blüte.
  9. **Umfallkrankheit (*Damping-Off*) bei Sämlingen** — häufigster Woche-1-Verlust bei zu nassem Substrat unter Anzuchthauben.
  10. **Schwefel-Mangel (`S`)** — gleichmäßiges Vergilben *neuer* Triebe (sehr nützlich zur sauberen Abgrenzung von `N`-Mangel unten und `Fe`-Lockout mit scharf grünen Adern).

### 2. Was man bewusst *draußen* lassen sollte

- **Seltene Spurenelement-Einzelmängel** (`B`, `Mo`, `Cu`, `Cl`, isoliert `Zn`/`Mn`) — optisch kaum zuverlässig unterscheidbar und fast immer schlicht ein pH-Lockout; sie würden Anfänger nur in Fehldiagnosen locken.
- **Typische Outdoor-/Exoten-Probleme** (z. B. Blatt-Septoria, seltene Viren wie TMV-Spekulationen).

### 3. Hoher Diagnose-Hebel ohne UI-Bloat: „Oft verwechselt mit …“

Zusätzlich zu den ~8–10 fehlenden Klassikern bringt eine knappe 1-Zeilen-Rubrik **„Oft verwechselt mit …“** (z. B. *Windbrand ↔ N-Überschuss*, *K-Mangel ↔ EC-Salzstau*, *Weichhautmilben ↔ Ca-Mangel*, *Überwässerung ↔ Unterwässerung*) enormen Praxisnutzen und verhindert klassische Fehlbehandlungen.

---

## 23. SVG-basierte Beispielillustrationen für Krankheiten und Nährstoffimbalanzen im Kraut-Guide?

**Frage:**

> Könnten wir vielleicht sogar (am besten SVG-basierte) Beispielillustrationen der einzelnen Krankheiten oder Nährstoffimbalanzen zum Guide hinzufügen?

**Antwort:**

**Ja — das ist eine richtig starke Idee! Schematische SVG-Illustrationen sind für einen Indoor-Grow-Guide in vielerlei Hinsicht sogar besser als Fotos.**

### 1. Warum SVGs hier ideal sind

1. **Didaktisch oft klarer als Fotos:** Unter Grow-LEDs verfälschen echte Handyfotos Blattfarben stark. Eine saubere, botanisch-schematische Infografik hebt genau das **entscheidende Diagnosemuster** hervor:
   - *N-Mangel:* ganzes unteres Blatt gleichmäßig blassgelb
   - *Mg-Mangel:* sattgrüne Blattadern, gelbe Zwischenräume (interveinale Chlorose)
   - *K-Mangel:* braun-gelbe Blattränder (Randnekrose)
   - *Ca-Mangel:* unregelmäßige rostbraune Flecken + leicht verdrehte junge Spitze
   - *Fe-Lockout:* leuchtend gelbes oberes Blatt mit messerscharfen grünen Adern
   - *N-Überschuss vs. Lichtstress:* Seitenansicht „Adlerkralle“ abwärts vs. „Tacoing“ (Ränder aufwärts + helle Spitze)
   - *EC-Burn:* nur äußerste `1–3 mm` Blattspitzen knusprig braun
   - *Über- vs. Unterwässerung:* Haltungs-Silhouette (schwere gekrümmte Bogenblätter vs. papierdünn schlaff)
   - *Mehltau / Spinnmilben / Thripse:* weiße mehlige Inseln vs. feine Saugpunkte + Fäden vs. silbrige Fraßbahnen + schwarze Kotpünktchen
   - *Zonen-Bonus:* Eine kleine Pflanzen-Silhouette im Schritt 1 der Triage, die die gewählte Zone (*unten / oben / ganz / Blüten / Oberfläche*) optisch markiert.
2. **100 % lokal, offline, rechtssicher & winzig:** Keine Urheberrechtsprobleme, keine externen Bild-URLs, keine zusätzlichen Python-Dependencies — und das komplette Set wiegt nur wenige Kilobyte.

### 2. Grenzen & gestalterische Leitplanken

1. **Kein falscher Fotorealismus:** Für Blattmuster, Haltung und Oberflächen-Schädlinge sind SVGs top. Bei schwer visualisierbaren Problemen (z. B. *HLVd*, mikroskopische *Weichhautmilben* oder *Botrytis* tief in einer Blüte) lieber eine ehrliche **Schema-/Lupen- bzw. Querschnitts-Grafik** nutzen — plus eine kurze Unterzeile *„Schematische Darstellung — echte Symptome variieren je nach Sorte und Stadium“*.
2. **Dark- & Light-Mode-Tauglichkeit:** Keine harten schwarzen Linien, die im HA-Dark-Mode verschwinden — entweder neutrale, auf beiden Hintergründen lesbare Farben mit eigener dezenter Kachel-Fläche oder CSS-Variablen (`var(--primary-text-color)`) im Shadow DOM der Card.
3. **Modularer SVG-Generator statt 25 Einzelzeichnungen (einheitlicher Stil & minimaler Pflegeaufwand):**
   - Eine gemeinsame stilisierte Grund-Blattform (plus 2–3 kleine Zusatz-Silhouetten für Seitenansicht/Blüte/Pflanzenzonen) kombiniert mit wiederverwendbaren Symptom-Layern (Adern, Randnekrose, Rostpunkte, Spitzenbrand, Belag, Saugpunkte) ergibt einen **100 % konsistenten Lehrbuch-Stil** bei minimaler Dateigröße (`~8–12 KB`) und ohne Build-Step in [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js).
   - Optional lassen sich daraus auch statische SVGs unter `docs/images/guide/` für die Markdown-Kapitel `05` und `07` (auf GitHub) erzeugen.

---

## 24. Fähigkeiten-Übersicht der konfigurierten Geräte + datengetriebene Anschaffungs-Empfehlungen — gute Idee?

**Frage:**

> Wir brauchen sowas wie eine Übersicht, welche „Fähigkeiten“ wir mit den aktuell in HA eingerichteten Geräten haben (beleuchten, entfeuchten, befeuchten, kühlen, heizen, Umluft, Abluft, bewässern usw. — jeweils an/aus oder dimmbar?). Und da die meisten Leute nicht alles haben werden, wäre eine Empfehlung schön, welches Gerät man anschaffen sollte, um den Grow in seiner persönlichen Umgebung noch besser zu machen (z. B. wenn die Integration erkennt, dass die Luftfeuchte oft zu hoch ist → Luftentfeuchter empfehlen). Wie findest du die Idee?

**Antwort:**

**Das ist eine herausragende Produktidee — vermutlich eine der wertvollsten Erweiterungen dieser gesamten Runde!** Sie macht *Progressive Disclosure* („klein anfangen, gezielt ausbauen“) für normale Nutzer überhaupt erst greifbar und liefert echten, persönlichen Nutzen aus der eigenen Physik-Engine.

### 1. Warum das perfekt zu KrautControl passt

1. **Sofortige Klarheit über das eigene Setup (Teil 1 — Fähigkeiten-Matrix):**
   Viele Nutzer wissen nach dem Setup nicht genau, was KrautControl mit ihrer aktuellen Hardware tatsächlich regeln kann und in welcher Feinheit. Alle Infos sind bereits über `entry.data`, `entry.options`, Subentries und die Adapter bekannt (analog zu `has_dimmable_grow_light` / `has_variable_circulation_fan` in [`number.py`](../../../custom_components/kraut_control/number.py)):
   - Pro Fähigkeit (**Licht, Abluft, Umluft, Entfeuchtung, Befeuchtung, Kühlung, Heizung, Bewässerung, Lung Room, Sicherheit/Sensoren**) klar anzeigen:
     - `Nicht vorhanden` · `Passiv / Nur Messung` · `An / Aus` · `Stufen` · `Stufenlos dimmbar` (z. B. inkl. *0 W-Trennschalter*, *AKF aktiv*, *PPFD-Regelkreis*, *Pulse & Soak VWC*).
2. **Persönliche, datengetriebene Hardware-Empfehlungen (Teil 2 — „Setup-Advisor“):**
   KrautControl weiß in [`engine/controller.py`](../../../custom_components/kraut_control/engine/controller.py) schon auf **jedem Tick**, wann vorhandene Hardware an ihre physikalischen Grenzen stößt (`drying_saturated`, `cooling_saturated`, `mold_risk`, `thermal_dimming_active`, `need_heating` ohne Heizung, `need_humidifying` ohne Befeuchter). Zählt man diese ungedeckten Bedarfstunden kompakt in `PersistentCounters` (`store.py`, null Recorder-Spam!) mit, entstehen 100 % faktenbasierte Empfehlungen mit echter Begründung:
   - *Häufig zu hohe rF + Abluft am Limit / `drying_saturated` (kein Entfeuchter):* → **Luftentfeuchter** (vorzugsweise im Lung Room gegen Zelt-Wärmestau) — inkl. konkreter Zahl (*„in den letzten 7 Tagen 19 % der Zeit über Ziel-rF bei voller Abluft“*).
   - *Häufig zu hoher VPD / trockene Luft (kein Befeuchter):* → **Luftbefeuchter** (oder in der Sämlingsphase zuerst eine günstige **Anzuchthaube**).
   - *Häufig zu kalt (v. a. nachts, keine Heizung):* → **Heizung / Heizmatte**.
   - *Häufig `cooling_saturated` oder `thermal_dimming_active`:* → **Dimmbare LED** (falls nur An/Aus), **variable EC-Abluft**, **Sonnenschutz-Rollos** oder **Raumkühlung**.
   - *Abluft oder Licht nur An/Aus bei vielen Schaltzyklen / VPD-Wellen:* → **Stufenlose EC-Abluft** bzw. **dimmbare LED (0–10 V / PWM)** (schaltet Rampen & Thermal Dimming frei).
   - *Aktive Bewässerung ohne `leak_sensor`:* → **Wasserleck-Sensor (`P0`)** als günstigstes Hochsicherheits-Upgrade.
   - *Wiederkehrende Feuchte-/Temperaturprobleme ohne Lung-Room-Sensoren:* → **Zusätzlicher Temp/rF-Sensor im Lung Room**, damit die `g/m³`-Machbarkeitsprüfung greift.

### 2. Worauf man unbedingt achten sollte (damit es nicht nach „Kauf-mehr-Werbung“ wirkt)

1. **Richtiger Platz:** **Nicht** als dauerhaftes Banner im Haupt-Cockpit! Ideal aufgehoben in einem eigenen Bereich *„Mein Setup & Empfehlungen“* im **Kraut-Guide** (oder auf einer kompakten Diagnose-/Setup-Sektion) **sowie** als Abschnitt *„Setup-Auswertung für den nächsten Durchgang“* im exportierten Run-Report ([`export.py`](../../../custom_components/kraut_control/export.py)).
2. **Mindest-Beobachtungszeit (Warmup):** Empfehlungen erst nach z. B. `>= 48–72 h` laufender Daten (ohne Tending-/Tür-offen-Zeiten) anzeigen — niemals wenige Minuten nach dem Onboarding.
3. **Positives Feedback statt Kaufzwang:** Wenn das Zelt stabil läuft (*z. B. Stabilität `>= 90 %` und kaum ungedeckte Sättigungsstunden*), explizit bestätigen: *„Deine aktuelle Hardware deckt deine Umgebung gut ab — kein Upgrade nötig ✓“*.
4. **100 % markenneutral:** Immer nur die Gerätekategorie + physikalische Begründung nennen und optional auf [`docs/HARDWARE_RECIPES.md`](../../HARDWARE_RECIPES.md) / Kapitel `00` verlinken.

---

## 25. Kamera als eigenen Menüpunkt auslagern — sind die Konfigurations-Dialoge mittlerweile zu voll?

**Frage:**

> Sollten beim Reconfigure die Kamera evtl. ein extra Punkt sein? Findest du es nicht mittlerweile zu crowded, die einzelnen Menüpunkte?

**Antwort:**

**Ja, absolut — dein Gefühl täuscht nicht!** Ein genauer Blick in [`flow_helpers.py`](../../../custom_components/kraut_control/flow_helpers.py), [`config_flow.py`](../../../custom_components/kraut_control/config_flow.py) und [`options_flow.py`](../../../custom_components/kraut_control/options_flow.py) bestätigt das sehr deutlich:

### 1. Bestandsaufnahme der aktuellen Feldzahlen

- **Reconfigure ([`config_flow.py`](../../../custom_components/kraut_control/config_flow.py), 3-Schritt-Setup):** Ist weiterhin angenehm schlank — Schritt 1 (`6` Felder), Schritt 2 (`5` Felder + `2` eingeklappte `section`-Blöcke), Schritt 3 (`5` Felder).
- **Konfigurieren ([`options_flow.py`](../../../custom_components/kraut_control/options_flow.py), OptionsFlow) — hier ist es tatsächlich zu voll geworden:**
  - **`tuning`: 18 Felder** in einer einzigen, ungruppierten Liste (Sensor-Fusion, Blatt-Offsets, Dimmer-Floor, Autoflower-Stunden, Anzuchthaube, Manual-Hold, 5 Ruhezeit-Felder, Tür-Verzögerung, Strompreis, 2 Dashboard-/Guide-Schalter, 2 Auto-Export-Felder).
  - **`auxiliary_sensors`: 16 Felder** in einer Liste — **davon allein 6 reine Kamera-/WebRTC-/Timelapse-Felder** (`tent_camera`, `camera_view`, `camera_card_type`, `camera_stream_url`, `camera_snapshots_per_day`, `camera_timelapse_gif`). Wer keine Kamera hat, sieht trotzdem 6 Kamera-Felder; wer nur schnell die Kamera umstellen will, scrollt erst an 10 Sensoren vorbei.
  - **`manage_run`:** 2 kurze, sehr saubere Formulare (`4` bzw. `3` Felder).

### 2. Empfohlene Neugliederung (100 % rückwärtskompatibel!)

1. **Kamera, WebRTC & Timelapse als eigenen Menüpunkt (`camera`) im Options-Hauptmenü:**
   Das Hauptmenü unter **Konfigurieren** bekommt **4 (oder 5) glasklare Punkte**:
   - **1. Klima, Licht & Feintuning (`tuning`)** — strukturiert mit Home Assistants nativen einklappbaren `section(..., {"collapsed": ...})` (wie bereits erfolgreich in Schritt 2 von `config_flow.py`):
     - Kernoptionen oben (`fusion_strategy`, `autoflower_hours_on`, `propagation_dome_used`, `manual_hold_minutes`, `electricity_price_per_kwh`)
     - *Ruhezeiten / Quiet Hours* (`5` Felder, nur aufgeklappt wenn aktiv)
     - *Experten-Offsets & Verzögerungen* (Blatt-Temp-Offsets, `min_dim_percent`, Tür-Debounce)
     - *Dashboard, Kraut-Guide & Auto-Export* (`4` Felder — alternativ auch als eigener 5. Menüpunkt *„Dashboard & Berichte“*)
   - **2. Zusatz- & Leistungssensoren (`auxiliary_sensors`)** — schrumpft sofort von `16` auf `10` reine Sensor-Felder (mit einklappbarer `section` für die `3` Leistungs-/Watt-Sensoren und den Lux→PPFD-Faktor noch übersichtlicher!).
   - **3. Kamera, WebRTC & Timelapse (`camera`)** — die `6` zusammengehörigen Kamera-Felder sauber isoliert (optional WebRTC-Stream-URL in einer einklappbaren `section`). Wer keine Kamera nutzt, öffnet diesen Punkt gar nicht erst.
   - **4. Durchgang verwalten (`manage_run`)** — unverändert schlank.
2. **Kein Breaking Change:** Alle Options-Keys bleiben beim Speichern flach in `entry.options` erhalten (genau wie `SECTION_ADVANCED_LIGHT` / `SECTION_ADVANCED_EXHAUST` in `config_flow.py`), sodass bestehende Installationen nahtlos weiterlaufen.
3. **Zukunftssicher:** Kommende optionale Einstellungen (z. B. dynamischer Stromtarif oder optionales `ai_task`-Feld) lassen sich sauber einordnen, ohne wieder lange Formularwände zu erzeugen.

---

## 26. Dashboard und Kraut-Guide in alle 10 Sprachen übersetzen — wie am besten strukturieren (externe Assets)?

**Frage:**

> Wie könnten wir das Dashboard und den Guide in alle Sprachen übersetzen? (Externe Assets?)

**Antwort:**

**Kurzfassung: Ja zu *ausgelagerten, lokal gebündelten* JSON-Assets (`frontend/i18n/<lang>.json`) direkt in der Integration — aber Nein zu *remote* nachgeladenen Assets aus dem Internet.** Und dabei sauber zwischen **UI/Dashboard/Card (alle 10 Sprachen)** und den **11 langen Markdown-Kapiteln (EN/DE)** trennen.

### 1. Warum *lokale* JSON-Assets besser sind als Inline-Text oder Remote-CDNs

- **Warum nicht alles direkt in JS/Python einbetten?**
  Aktuell sind `en` und `de` hart in [`dashboard.py`](../../../custom_components/kraut_control/frontend/dashboard.py), [`field_guide.py`](../../../custom_components/kraut_control/frontend/field_guide.py) und [`kraut-control-field-guide-card.js`](../../../custom_components/kraut_control/frontend/kraut-control-field-guide-card.js) kodiert. Bei 10 Sprachen (`ar, de, en, es, fr, it, pl, pt, tr, uk`) würde die JS-Card von ~`75 KB` auf `300+ KB` anschwellen — und jeder Browser würde 9 ungenutzte Sprachen mitladen.
- **Warum keine Remote-Assets (z. B. von GitHub Raw / CDN nachladen)?**
  Das würde das Kernversprechen **„100 % lokal & offline“** brechen und in abgeschotteten Smart-Home-VLANs oder bei GitHub-Störungen fehlschlagen.
- **Warum nicht in Home Assistants `strings.json` / `translations/*.json` stopfen?**
  Hassfest prüft das Schema von `strings.json` streng — beliebige eigene Dashboard-/Guide-Strukturen sind dort nicht erlaubt.

### 2. Die ideale 3-Schichten-Architektur

1. **Ein gemeinsamer lokaler Ordner `custom_components/kraut_control/frontend/i18n/<lang>.json` (10 Dateien):**
   - Enthält pro Sprache sauber getrennt:
     - `dashboard`: Überschriften, Buttons, Bestätigungsdialoge (`_DASHBOARD_LABELS`)
     - `cockpit_tips`: Phasen- & Substrat-Tipps + Labels (`field_guide.py`)
     - `guide_card`: UI-Strings, Rechner-Labels, Symptom-Triage, Kapitel-Kurzfassungen (und künftig Glossar)
   - Über **einen** `StaticPathConfig` in [`frontend/__init__.py`](../../../custom_components/kraut_control/frontend/__init__.py) lokal unter `/kraut_control_static/i18n/` ausliefern (mit `?v={_MANIFEST_VERSION}` als Cache-Buster — 100 % offline, null CORS-Probleme).
2. **Lazy Loading in der JS-Card & sauberes Laden in Python:**
   - **Python (`dashboard.py` / `field_guide.py`):** Lädt die passende `<lang>.json` gecacht im Speicher (Fallback auf `en.json`). Optional kann der WebSocket-Call `kraut_control/dashboard_config` künftig sogar die persönliche `hass.locale.language` des Browsers berücksichtigen statt nur `hass.config.language`.
   - **JS-Card (`kraut-control-field-guide-card.js`):** Lädt einmalig genau **eine** Datei per `fetch("/kraut_control_static/i18n/" + lang + ".json?v=" + version)` (~`20 KB`, im Browser gecacht) mit Fallback auf `en`. Für Arabisch (`ar`) automatisch `dir="rtl"` setzen.
   - **Qualitätssicherung & Community:** Ein einziger Pytest (analog zu `test_strings.py`) prüft Key-Parität, Platzhalter und `Ca…is`-Terminologie über alle 10 JSON-Dateien. Community-Übersetzer müssen weder Python noch JS anfassen.
3. **Die 11 langen Handbuch-Kapitel ([`docs/guide/`](../../guide)) bewusst bei EN + DE belassen:**
   - `11` wissenschaftliche Lang-Kapitel × `10` Sprachen wären `110` lange Markdown-Dateien (`~1,5 MB` Prosa), die bei jeder fachlichen Änderung synchron gepflegt werden müssten.
   - Mit den lokalen `i18n/*.json`-Assets bekommen **alle 10 Sprachen** eine zu 100 % lokalisierte Home-Assistant-Oberfläche (Dashboard, Cockpit-Tipps, Rechner, Diagnose-Triage, Zielwert-Tabellen, Kapitel-Kurzfassungen, Glossar), während der *„Vollständiges Kapitel auf GitHub lesen“*-Link bei den 8 weiteren Sprachen sauber auf `en` verweist (oder später auf freiwillige Community-Übersetzungen).
