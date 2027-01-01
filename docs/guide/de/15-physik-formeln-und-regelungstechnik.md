# 15 – Physik, Formeln & Regelungstechnik (Hinter den Kulissen)

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/15-physics-formulas-and-control-theory.md) · [← 14 Wissenschaft vs. Bro-Science](./14-wissenschaft-vs-bro-science.md)

**Lesezeit:** ~8 Min. · **Passende Tech-Doku:** [Phasen & VPD](../../PHASES_AND_VPD.md) · [Engine-Übersicht](../../dev/ENGINE_OVERVIEW.md)

Die Kapitel `00–10` konzentrieren sich auf praktische Entscheidungen vor dem Zelt. Dieses Bonus-Kapitel richtet sich an neugierige Technik-Fans, Home-Assistant-Bastler und Daten-Nerds, die genau sehen wollen, welche **Gleichungen, Konstanten und Regelalgorithmen** in der reinen Python-Engine von KrautControl arbeiten. Jede einzelne Entscheidung – von Blatt-VPD, Taupunktschutz und WRG-/ERV-Bilanz bis hin zu PI-Anti-Windup, Mindestlaufzeiten und thermischem Dimmen – läuft **100 % lokal, offline und deterministisch**, komplett ohne Cloud und **ohne Black-Box-KI in der Regelung**.

> [!TIP]
> **Kurz & einfach zusammengefasst**
>
> - **Reine Physik statt Black-Box:** Jeder Regelzyklus (Tick) rechnet lokal und reproduzierbar aus den aktuellen Messwerten (`TickSnapshot`) die passenden Gerätebefehle (`TickResult`) aus – komplett offline und ohne KI in der Regelung.
> - **Absolute Feuchte (`g/m³`) schlägt `% rF`:** Erst der tatsächliche Wassergehalt pro Kubikmeter zeigt zuverlässig, ob Zuluft aus dem Lung Room oder über eine WRG-/ERV-Lüftung das Zelt wirklich entfeuchten kann.
> - **Schutz vor Fehlmessungen & Gerätetaktung:** Ein Median-Filter fängt einzelne ausreißende Sensoren ab; der Abluftregler stoppt sein Aufregeln an physikalischen Grenzen (Anti-Windup), und `3-Min.`-Mindestlaufzeiten schonen Kompressoren und Relais.
> - **Sicherheit hat immer Vorrang (`P0`–`P4`):** Not-Aus bei Rauch/Feuer, Wasserleck oder Überhitzung (`P0`) sowie Schimmel- und Dunkelphasen-Schutz (`P1`) überstimmen jederzeit Komfortziele, Nachtruhe oder manuelles Halten.

## Auf dieser Seite

- [Psychrometrie: Dampfdruck, Blatt-VPD & Taupunkt](#psychrometrie-dampfdruck-blatt-vpd--taupunkt)
- [Absolute Luftfeuchte, Zuluft-Machbarkeit, WRG/ERV & Nacht-Spikes](#absolute-luftfeuchte-zuluft-machbarkeit-wrgerv--nacht-spikes)
- [AKF-Feuchte-Verschleißmodell](#akf-feuchte-verschleißmodell)
- [Lichtphysik: PPFD, DLI, Lux-Umrechnung & Thermisches Dimmen](#lichtphysik-ppfd-dli-lux-umrechnung--thermisches-dimmen)
- [Multi-Sensor-Fusion & Ausreißer-Filter](#multi-sensor-fusion--ausreißer-filter)
- [PI-Abluftregler, Hysterese, Umluft & deterministische Prioritäten](#pi-abluftregler-hysterese-umluft--deterministische-prioritäten)
- [Wissenschaftliche Quellen](#wissenschaftliche-quellen)

## Psychrometrie: Dampfdruck, Blatt-VPD & Taupunkt

Implementiert in [`engine/psychrometrics.py`](../../../custom_components/kraut_control/engine/psychrometrics.py).

### Sättigungs- & tatsächlicher Dampfdruck (Alduchov & Eskridge, 1996)

Für Luft- oder Blatttemperatur $T$ in `°C` (`−40` bis `+50 °C`, relativer Fehler `< 0,4 %`) berechnet KrautControl den Sättigungsdampfdruck $e_s(T)$ in `kPa` mit den Magnus-Koeffizienten nach Alduchov & Eskridge (1996) ($a = 0{,}61094\text{ kPa}$, $b = 17{,}625$, $c = 243{,}04\text{ °C}$):

$$
e_s(T) = 0{,}61094 \cdot \exp\!\left(\frac{17{,}625 \cdot T}{T + 243{,}04}\right)
$$

Der tatsächliche Dampfdruck $e_a$ in `kPa` (wobei die relative Luftfeuchte $\text{rF}$ über `clamp_rh_pct` auf `[1, 100] %` begrenzt wird) lautet:

$$
e_a(T_{\text{air}}, \text{rF}) = e_s(T_{\text{air}}) \cdot \frac{\text{rF}}{100}
$$

### Luft-VPD vs. Stomata-Blatt-VPD

Die Transpiration wird durch das Dampfdruckgefälle zwischen dem wassergesättigten Blattinneren bei $T_{\text{leaf}}$ und der umgebenden Luft angetrieben (Monteith & Unsworth, 2013):

$$
\text{VPD}_{\text{air}} = \max\!\bigl(0,\; e_s(T_{\text{air}}) - e_a\bigr), \qquad
\text{VPD}_{\text{leaf}} = \max\!\bigl(0,\; e_s(T_{\text{leaf}}) - e_a\bigr)
$$

Für smarte Luftbefeuchter, Luftentfeuchter und gekoppelte Lung Rooms invertiert `rh_pct_for_leaf_vpd` die Beziehung analytisch zur äquivalenten Raum-rF über $e_{a,\text{soll}} = e_s(T_{\text{leaf}}) - \text{VPD}_{\text{soll}}$.

- **Ohne IR-Blattsensor:** KrautControl interpoliert den Blatt-Offset linear über eine **15-Minuten-Stomata-Rampe** (`stomatal_ramp_minutes`) zwischen **Tag-Offset** (`−1,5 °C`, aktive Transpiration unter LEDs) und **Nacht-Offset** (`0,0 °C`, Stomata geschlossen).
- **Mit IR-Blattsensor:** Messwerte $T_{\text{IR}}$ werden auf $[T_{\text{air}} - 5{,}0,\; T_{\text{air}} + 5{,}0]\text{ °C}$ begrenzt, damit eine verrutschte Sonde, die versehentlich LED-Kühlkörper oder nasses Substrat misst, die VPD-Regelung nicht verfälscht.

> **Rechenbeispiel:** Bei `25,0 °C` Lufttemperatur, `55 % rF` und `−1,5 °C` Blatt-Offset ($T_{\text{leaf}} = 23{,}5\text{ °C}$):
> $e_s(25{,}0) \approx 3{,}162\text{ kPa}$, $e_a \approx 1{,}739\text{ kPa}$, $e_s(23{,}5) \approx 2{,}890\text{ kPa}$ → **Luft-VPD `1,42 kPa`**, **Blatt-VPD `1,15 kPa`**. Wer die Verdunstungskühlung der Blätter ignoriert, überschätzt den Verdunstungssog um rund `24 %`.

### Analytischer Taupunkt & Kondensations-Reserve

Durch analytische Umstellung der Magnus-Formel (Alduchov & Eskridge, 1996) ergibt sich der Taupunkt $T_d$ in `°C`:

$$
\gamma = \ln\!\left(\frac{\text{rF}}{100}\right) + \frac{17{,}625 \cdot T_{\text{air}}}{243{,}04 + T_{\text{air}}}, \qquad
T_d = \frac{243{,}04 \cdot \gamma}{17{,}625 - \gamma}
$$

*(Um Auslöschungsfehler bei Gleitkommazahlen zu vermeiden, berechnet `dew_point_c` die algebraisch identische Form $T_d = T_{\text{air}} - \frac{u}{1 + (b \cdot c)/(-\ln(\text{rF}/100) \cdot u)}$ mit $u = c + T_{\text{air}}$, sodass stets $T_d \le T_{\text{air}}$ gilt.)*

Kondensations- und *Botrytis*-Warnungen greifen, sobald der **Blatt**-Taupunktabstand $\Delta T_d = T_{\text{leaf}} - T_d$ – gemessen an den kühleren Blättern, da dort zuerst Kondensat ausfällt – den phasenspezifischen Grenzwert unterschreitet (`2,5 °C` Sämling/Vegi, `3,0 °C` Stretch/Frühblüte/Trocknung/Curing, `3,5 °C` Spätblüte; im obigen Beispiel gilt $T_d \approx 15{,}3\text{ °C}$ und damit $\Delta T_d \approx 8{,}2\text{ °C}$).

## Absolute Luftfeuchte, Zuluft-Machbarkeit, WRG/ERV & Nacht-Spikes

Über das ideale Gasgesetz für Wasserdampf (Monteith & Unsworth, 2013; Faktor `1.000` aus `1 kPa = 1.000 Pa`, also $\frac{M_w}{R} \cdot 1000 = \frac{18{,}01528\text{ g/mol}}{8{,}314462618\text{ J/(mol}\cdot\text{K)}} \cdot 1000 \approx 2166{,}74\text{ g}\cdot\text{K}/(\text{m}^3\cdot\text{kPa})$) ergibt sich die absolute Luftfeuchte $\text{AH}$ in `g/m³`:

$$
\text{AH}(T, \text{rF}) = \frac{e_a(T, \text{rF}) \cdot 2166{,}74}{T + 273{,}15}
$$

### Warum die Zuluft-Bewertung `g/m³` statt `% rF` prüft

Wenn KrautControl prüft, ob Luft aus dem Lung Room das Zelt kühlen, wärmen, entfeuchten oder befeuchten kann (`evaluate_ventilation_feasibility`), werden Temperatur- und Feuchteachse **unabhängig voneinander** gegen ihr jeweiliges Totband bewertet (sodass ein fehlender Feuchtesensor die Temperatur-Bewertung nicht blockiert):

- **Kann kühlen / passiv heizen:** $T_{\text{lung}} + 0{,}5\text{ °C} < T_{\text{tent}}$ bzw. $T_{\text{lung}} - 0{,}5\text{ °C} > T_{\text{tent}}$
- **Kann entfeuchten / befeuchten:** $\text{AH}_{\text{lung}} + 0{,}5\text{ g/m}^3 < \text{AH}_{\text{tent}}$ bzw. $\text{AH}_{\text{lung}} - 0{,}5\text{ g/m}^3 > \text{AH}_{\text{tent}}$

> **Rechenbeispiel:** Ein Zelt bei `26,0 °C / 58 % rF` enthält **`14,10 g/m³`**. Ein kühlerer Lung Room bei `20,0 °C / 68 % rF` wirkt in `% rF` zwar „feuchter“, enthält aber nur **`11,73 g/m³`** – diese Zuluft **entfeuchtet** das warme Zelt aktiv um `2,37 g/m³`.

### WRG-/ERV-Wärme- & Feuchtebilanz im Lung Room

Für die gekoppelte Außenluft-Bewertung (**Außenluft → Lung Room**) bildet `evaluate_ventilation_feasibility` Wärmetauscher über lineare Rückgewinnungsgrade $(\eta_T, \eta_H)$ (`recovery_efficiencies`) ab und berechnet die effektive Zuluft hinter dem Wärmetauscher:

$$
T_{\text{eff}} = T_{\text{out}} + \eta_T \cdot (T_{\text{room}} - T_{\text{out}}), \qquad
\text{AH}_{\text{eff}} = \text{AH}_{\text{out}} + \eta_H \cdot (\text{AH}_{\text{room}} - \text{AH}_{\text{out}})
$$

| Wärmetauscher-Typ (`ventilation_recovery_type`) | Wärme-Rückgewinnung $\eta_T$ | Feuchte-Rückgewinnung $\eta_H$ | Thermische Schwelle & Schutzgrenzen |
| --- | --- | --- | --- |
| **Direktabluft (`none`)** | `0 %` | `0 %` | `0,5 °C` / `0,5 g/m³` Totband |
| **WRG / HRV (`heat_recovery`)** | `88 %` | `0 %` | `≥ 1,5 °C` effektiver Rest-Temperaturhub; Tiefstfrost-Schutz `≤ −5,0 °C` |
| **ERV / Enthalpie (`enthalpy`)** | `82 %` | `58 %` | `≥ 1,5 °C` effektiver Rest-Temperaturhub; Tiefstfrost-Schutz `≤ −5,0 °C` |

Bei aktiviertem optionalem **Sommerbypass** (`ventilation_summer_bypass`) setzt die Engine $\eta_T = \eta_H = 0$, sobald der Raum warm ist ($T_{\text{room}} \ge 22{,}0\text{ °C}$) und kühlere Außenluft oberhalb der Wintergrenze anliegt ($10{,}0\text{ °C} \le T_{\text{out}} < T_{\text{room}}$). Der Tiefstfrost-Schutz (`≤ −5,0 °C`) weicht nur bei akutem `P1`-Raum-Schimmelalarm.

> **Rechenbeispiel:** Kalte Winter-Außenluft bei `5,0 °C / 80 % rF` (`5,43 g/m³`) trifft auf einen Lung Room bei `21,0 °C / 60 % rF` (`10,97 g/m³`):
> Mit **WRG** (`88 % / 0 %`) strömt die Luft mit $T_{\text{eff}} = 19{,}1\text{ °C}$ und $\text{AH}_{\text{eff}} = 5{,}43\text{ g/m}^3$ ein (`−5,54 g/m³` Entfeuchtung bei minimalem Wärmeverlust); mit **ERV** (`82 % / 58 %`) ergibt sich $T_{\text{eff}} = 18{,}1\text{ °C}$ und $\text{AH}_{\text{eff}} = 8{,}64\text{ g/m}^3$ (`−2,33 g/m³`, rund `42 %` der WRG-Entfeuchtungsleistung).

### Prognose bei konstanter absoluter Feuchte (Nacht-rF-Spitzen)

Kühlt die Luft nach Licht-Aus bei konstanter absoluter Feuchte $\text{AH}$ von $T_1$ auf $T_2$ ab (`estimate_rh_at_temperature_pct`), steigt die relative Luftfeuchte auf:

$$
\text{rF}(T_2) = \text{clamp}_{[1,100]}\!\left(\frac{\text{AH} \cdot (T_2 + 273{,}15)}{2166{,}74 \cdot e_s(T_2)} \cdot 100\right)
$$

> **Rechenbeispiel:** Luft bei `25,0 °C / 55 % rF` (`12,64 g/m³`), die nach Licht-Aus auf `19,0 °C` abkühlt, springt direkt auf **`77,7 % rF`**. Genau deshalb projiziert KrautControl in den letzten `20 Min.` vor Licht-Aus die erwartete Nacht-rF auf `night_temp_c.midpoint` (`evaluate_pre_dark_purge_need`): Überschreitet sie die Nachtgrenze (und ist das Zelt nicht zu kalt, $T_{\text{tent}} \ge T_{\text{Tag,min}} - 0{,}3\text{ °C}$), stoppt das Befeuchten sofort und die Abluft spült bei trockenerer Zuluft linear von `min_exhaust` bis `70 %` (über `0–10 %` prognostizierten rF-Überschuss, gedeckelt durch `effective_fan_cap` inkl. Nachtruhe).

## AKF-Feuchte-Verschleißmodell

Oberhalb von rund `60 % rF` konkurriert Wasserdampf in den Mikroporen von Aktivkohle zunehmend mit organischen Geruchsstoffen; ab `68–70 % rF` bricht die Adsorptionskapazität durch Porenfüllung rapide ein (Rudisill et al., 1992). KrautControl bildet diese Schwelle als heuristisches, quadratisches Verschleißmodell (`carbon_filter_wear_multiplier`) ab und integriert die gewichteten Betriebsstunden bei laufender Abluft gegen eine Referenz-Standzeit von `8.000 Std.` (`counters.py`, Prüfhinweis ab `85 %` = `6.800` gewichteten Stunden, Wechselwarnung ab `95 %`):

$$
w(\text{rF}) =
\begin{cases}
1{,}0 & \text{für } \text{rF} \le 60\,\% \\
1{,}0 + \left(\dfrac{\text{rF} - 60}{10}\right)^2 & \text{für } \text{rF} > 60\,\%
\end{cases}
$$

> **Rechenbeispiel:** `60 % rF` → `1,0×` · `68 % rF` → `1,64×` · `70 % rF` → `2,0×` · `80 % rF` → `5,0×` Verschleiß. Deshalb begrenzt KrautControl die Luftfeuchtigkeit in Zelten mit AKF in der Sämlingsphase automatisch auf `68 % rF` (sofern keine Anzuchthaube genutzt wird).

## Lichtphysik: PPFD, DLI, Lux-Umrechnung & Thermisches Dimmen

Implementiert in [`engine/profiles.py`](../../../custom_components/kraut_control/engine/profiles.py), [`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py), [`engine/lighting.py`](../../../custom_components/kraut_control/engine/lighting.py), [`engine/counters.py`](../../../custom_components/kraut_control/engine/counters.py) und [`engine/appliances.py`](../../../custom_components/kraut_control/engine/appliances.py).

### DLI ↔ PPFD & zeitdiskrete Integration pro Tick

Das Daily Light Integral ($\text{DLI}$ in `mol/m²/d`; Faust & Logan, 2018) und die momentane PPFD (`µmol/m²/s`) hängen über die täglichen Lichtstunden $h_{\text{on}}$ direkt zusammen:

$$
\text{DLI} = \frac{\text{PPFD} \cdot h_{\text{on}} \cdot 3600}{10^6} = \text{PPFD} \cdot h_{\text{on}} \cdot 0{,}0036, \qquad
\text{PPFD} = \frac{\text{DLI} \cdot 10^6}{h_{\text{on}} \cdot 3600}
$$

In jedem `30-s`-Tick (inkl. anteiliger Aufteilung bei Übergängen über `lights_on` / `lights_off`) integriert `integrate_dli_step` $\Delta\text{DLI} = \frac{\text{PPFD}_{\text{eff}} \cdot \Delta t}{10^6}$ und setzt den Tageszähler exakt bei Überschreiten der `lights_on_time` zurück. Ohne PAR-/Lux-Sensor schätzt KrautControl $\text{PPFD}_{\text{eff}} = \text{PPFD}_{\text{nominal}} \cdot (L / 100)$ über den optionalen kalibrierten `100-%`-Wert (leer = in Home Assistant deaktiviert; Engine-Fallback `750 µmol/m²/s`).

> **Rechenbeispiel:** Ein Blüte-Ziel-DLI von `42 mol/m²/d` erfordert bei `12/12` rund **`972 µmol/m²/s`**, bei `18/6` (Autoflower) dagegen nur **`648 µmol/m²/s`**.

### Umrechnung von Lux (`lx`) in PPFD

Meldet ein Lichtsensor Lux (`device_class: illuminance` oder Einheit `lx`), rechnet KrautControl über den konfigurierbaren Umrechnungsfaktor (Standard `0,0185`) um:

$$
\text{PPFD} \approx \text{Lux} \cdot 0{,}0185
$$

Der Faktor hängt stark vom Lampenspektrum ab (Thimijan & Heins, 1983): Da Lux-Sensoren die Helligkeitskurve des menschlichen Auges (`555 nm` Grün) abbilden und `660 nm`-Tiefrot stark unterbewerten, liegen reine `3.500–4.000 K`-Weiß-LEDs näher bei `~0,0145–0,0155` (`~0,015`), moderne Vollspektrum-Weiß-LEDs **mit `660 nm`-Rotanteil** hingegen bei `~0,017–0,019` (Standard **`0,0185`**, Genauigkeit grob `±10–20 %`, konsistent mit [Kap. 03](./03-licht-und-photosynthese.md); für rot-blaue „Blurple“-LEDs oder NDL/HPS ist der Faktor anzupassen).

### Thermisches Dimmen, Notabschaltung, P3-Hitze-Trim & PPFD-Regelkreis

- **Thermisches Dimmen (`P1`) & Notabschaltung (`P0`):** Oberhalb von `31,0 °C` (`thermal_dim_start_c`) dimmt `evaluate_light_schedule` linear Richtung `min_dim_percent` ($L_{\text{floor}}$, Standard `10 %`, ohne eine aktive Sonnenauf-/-untergangsrampe anzuheben):
  $$
  L_{\text{cap}}(T) = L_{\text{ceil}} - (L_{\text{ceil}} - L_{\text{floor}}) \cdot \frac{\min(T - 31,\, 12)}{12} \qquad (31{,}0\text{ °C} < T < 43{,}0\text{ °C})
  $$
  Ab `43,0 °C` (`thermal_critical_shutoff_c`) verriegelt die `P0`-Notabschaltung die Lampe auf `0 %` und gibt sie erst nach bestätigter Abkühlung um **`3,0 °C` Hysterese** (`< 40,0 °C`, `thermal_shutoff_recovery_hysteresis_c`; niemals bei fehlendem Sensorwert) wieder frei.
- **Sensorausfall-Fail-Safe (`P1`):** Fällt die Blätterdach-Temperatur bei eingeschaltetem Licht aus, deckelt KrautControl dimmbare Lampen auf **`70 %`** (ohne reine Schaltrelais hart abzuschalten) und hält die Abluft auf mindestens **`60 %`**.
- **Optionale `P3`-Hitze-Lichtdimmung (`appliances.py`):** Standardmäßig deaktiviert (`0 %`, opt-in bis `20 %`); reduziert die Intensität bei ausgeschöpfter Kühlautorität und `temp_err ≥ 0,8 °C` sanft um bis zu `2,0 %` pro `30-s`-Tick (hält im Bereich `(0, 0,8 °C)`, gibt ab `≤ 0 °C` wieder frei) und tastet `P0`/`P1`-Schutzgrenzen niemals an.
- **PPFD-Regelkreis (`ppfd_target`):** Regelt proportional mit begrenzter Schrittweite von **`0,5–2,0 %` pro `30-s`-Tick** und friert sofort ein bei offener Zelttür, Pflegemodus, Sonnenauf-/-untergangsrampen, `P1`-Temperaturdimmung, fehlender Blätterdach-Temperatur, aktiver `P3`-Hitze-Lichtdimmung, im Advisor-Modus sowie bei abgeschattetem Sensor (`0 ≤ PPFD ≤ 10 µmol/m²/s` trotz aktiver Lampe).

## Multi-Sensor-Fusion & Ausreißer-Filter

Implementiert in [`engine/fusion.py`](../../../custom_components/kraut_control/engine/fusion.py) und [`engine/sensor_plausibility.py`](../../../custom_components/kraut_control/engine/sensor_plausibility.py).

1. **Positions-Isolation, Veraltung & Plausibilitätsprüfung:** Als `monitor_only` markierte Sonden werden vor Fusion, Ausreißerfilter und Störungsprüfung strikt ausgenommen (reine Diagrammanzeige). Veraltete (`> 60 Min.` im Zelt/Lung Room) sowie nicht verfügbare oder nicht-finite Werte fallen heraus und setzen `degraded = True`. Plausible Regelsonden müssen innerhalb von `[−40, +70] °C` bzw. `[1, 100] % rF` liegen.
2. **Zweistufiger, positionsbewusster Median-Ausreißerfilter:**
   - **Stufe 1 (gleiche Positionsgruppe, `≥ 3` Sonden):** Berechnet den Gruppen-Median $m$ – anders als Mittelwert und Standardabweichung wird der Median von einem einzelnen Ausreißer nicht verzerrt (Leys et al., 2013) – und verwirft Werte mit $|x_i - m| > \Delta_{\max}$. Dabei nutzt KrautControl bewusst **feste physikalische Toleranzen** (`±4,0 °C` bzw. `±12,0 % rF`) statt einer Stichproben-MAD-Skalierung, weil bei drei eng beieinanderliegenden Sonden (z. B. `24,0 / 24,0 / 24,2 °C`) sonst `MAD = 0` zu Fehlverwerfungen führen würde. Bei nur `2` Sonden oder bimodalen Gruppen, in denen alle Sonden die Grenze reißen, bleiben alle Messwerte erhalten und `probe_spread_detected` markiert `sensor_degraded`.
   - **Stufe 2 (über verschiedene Höhenebenen):** Über `≥ 2` unterschiedliche Positionen gelten `2,5×` weitere Grenzen (`±10,0 °C` / `±30,0 % rF`), sodass echte vertikale Klimaschichtung erhalten bleibt, eine heruntergefallene, nasse oder auf der LED liegende Sonde aber sicher abgefangen wird (inkl. Nachprüfung der Stufe-1-Gruppe, damit gesunde Sonden nach Ausschluss des Ausreißers nicht mehr als gestört gelten).
3. **Kanal-Semantik & `P3`-Fusionsstrategie:**
   - **Regelung (`P3` Blatt-VPD / Temperatur):** Kombiniert aktive Regelsonden per `AVERAGE` (arithmetischer Mittelwert), `CANOPY_PRIORITY` (gewichteter Mittelwert: `canopy = 3,0`, `controller_probe = 1,5`, `upper = 1,0`, `lower = 1,0`) oder `WORST_CASE` (Maximum für Temperatur und rF).
   - **Schimmel- & Taupunktschutz (`P1`):** Bewertet unabhängig von der `P3`-Strategie stets konservativ den **höchsten Feuchtewert** und den **niedrigsten Temperaturwert** aller aktiven `canopy`- und `lower`-Sonden (und niemals unkritischer als der fusionierte `P3`-Wert).
   - **Thermisches Dimmen & Notabschaltung (`P1`/`P0`):** Nutzt das Maximum aktiver `canopy`-Sonden; fallen alle Blätterdach-Sonden aus, greift ein deterministischer Fallback (`upper → controller_probe → lower`, niemals `monitor_only`) mit `sensor_degraded`-Markierung.
4. **Vertikale Schichtungserkennung:** Vergleicht Gruppenmittelwerte (`oben − unten`, Priorität `upper` vs. `lower` → `canopy` vs. `lower` → `upper` vs. `canopy`). Überschreitet `|ΔT| > 3,0 °C` oder `|ΔrF| > 10,0 % rF`, aktiviert KrautControl einen proportionalen `P3`-Umluft-Boost (`+15` bis `+30 Prozentpunkte` in `5 %`-Schritten, unter Beachtung von Nachtruhe und `25 %`-Trocknungs-Obergrenze) sowie nach `72 Std.` Lernphase einen Setup-Advisor-Hinweis (ab `≥ 15 %` beobachteter Schichtungszeit).
5. **Vier Sensor-Plausibilitätswächter über reine Veraltung hinaus (`sensor_plausibility.py`):**
   - **Gesättigte rF (`saturated_rh`):** Erkennt kapazitive Feuchtesonden, die trotz aktiver Entfeuchtung `≥ 30 Min.` (`1.800 s`) bei `≥ 99,0 %` feststecken (Freigabe unter `98,0 %`, ausgenommen unter einer Anzucht-/Sämlingshaube). Multi-Sensor-Zelte schließen nur die defekte Sonde aus; bei alleinigem rF-Verlust pausieren Feuchtegeräte sicher, während der thermische `P0`/`P1`-Schutz voll aktiv bleibt.
   - **Flatline (`flatline`):** Erkennt eingefrorene ADC-/Funkwerte ohne Änderung innerhalb von `±0,001` über `≥ 3 Std.` (`10.800 s`) während aktiver Klimaregelung oder Lichtwechsel (im passiven Standby-/Curing-Betrieb deaktiviert).
   - **Unplausibler Sprung (`implausible_jump`):** Verwirft plötzliche Rohwertsprünge über `5,0 °C` bzw. `25,0 % rF` innerhalb von `≤ 120 s` (einzelne Tick-Spitzen werden geräuschlos abgefedert, anhaltende Sprünge gemeldet; bei offenen Türen/Fenstern plus `5-Min.`-Abklingzeit unterdrückt und nach `5 Min.` auf stabilem neuem Plateau sauber neu referenziert).
   - **Sonden-Abweichung (`probe_disagreement`):** Meldet kalibrierte Abweichungen zwischen Schwestersonden aus dem Median-Filter (`±4,0 °C` / `±12,0 % rF` auf derselben Position) als eigenständige Plausibilitätsstörung.

## PI-Abluftregler, Hysterese, Umluft & deterministische Prioritäten

![Deterministisches P0-P4-Prioritätenschema und Taupunktschutz mit Pre-Dark-Purge](../../images/guide/ch15-priority-stack-and-dewpoint-de.svg)

Implementiert in [`engine/exhaust_and_air.py`](../../../custom_components/kraut_control/engine/exhaust_and_air.py) (orchestriert von [`engine/climate_plan.py`](../../../custom_components/kraut_control/engine/climate_plan.py)), [`engine/appliances.py`](../../../custom_components/kraut_control/engine/appliances.py), [`engine/cycle_guards.py`](../../../custom_components/kraut_control/engine/cycle_guards.py) und [`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py).

### PI-Regelgesetz für die Abluft mit bedingtem Anti-Windup

Wenn der Luftaustausch das Zelt physikalisch kühlen, passiv wärmen oder entfeuchten kann, nimmt der Proportionalanteil $P$ das Maximum der aktiven Anforderungsachsen (`K_p,temp = 16,0 %/°C` für Kühlen/passives Wärmen bzw. `12,0 %/°C` für milden VPD-Kühlspielraum, `K_p,vpd = 90,0 %/kPa`, `K_p,rh = 4,0 %/%`). Bei `P3`-Konflikt-Balance (z. B. warmes, trockenes Zelt) skaliert der Dringlichkeitsanteil $s \in [0, 1]$ sowohl $P_{\text{eff}} = s \cdot P$ als auch die Obergrenze $u_{\text{bal}} = u_{\min} + s \cdot (u_{\text{cap}} - u_{\min})$ (sonst $P_{\text{eff}} = P$, $u_{\text{bal}} = u_{\text{cap}} = \text{effective\_fan\_cap}$):

$$
u_{\text{exhaust}} = \text{clamp}_{[u_{\min},\, u_{\text{bal}}]}\!\left(u_{\min} + P_{\text{eff}} + 2{,}0 \cdot I\right), \qquad
I_{\max} = \max\!\left(0,\; \frac{u_{\text{bal}} - u_{\min} - P_{\text{eff}}}{2{,}0}\right)
$$

Der Integralanteil $I$ (`K_i = 2,0`) wächst pro Tick um $\Delta I = 0{,}25 \cdot e_{\text{raw}} \cdot (\Delta t / 30\text{ s})$ (mit $e_{\text{raw}} = \max\!\bigl(|\Delta T|,\; 3{,}0 \cdot \max(0, -\Delta\text{VPD}),\; 0{,}2 \cdot \Delta\text{rF}\bigr)$ über integrierbare Achsen, bei Konflikt-Balance mit $s$ skaliert und mit $\Delta t / 30\text{ s} \le 4{,}0$) bis zur dynamischen Lüfterreserve $I_{\max}$, baut sich im Zielband exponentiell und linear wieder ab ($I \leftarrow \max(0,\; 0{,}6^{\Delta t/30}\cdot I - 0{,}5\cdot\Delta t/30)$) und blutet bei starker Rückhalte-Balance ($s < 0{,}35$) sanft aus ($0{,}8^{\Delta t/30}$).

Entscheidend ist das **bedingte Anti-Windup** (Åström & Rundqwist, 1989; Åström & Hägglund, 2006) an der **asymptotischen Stellautorität**:

- **Kühlgrenze erreicht:** $T_{\text{tent}} \le T_{\text{lung}} + 1{,}2\text{ °C}$
- **Entfeuchtungsgrenze erreicht:** $\text{AH}_{\text{tent}} \le \text{AH}_{\text{lung}} + 0{,}6\text{ g/m}^3$

Ist die physikalische Wirkung der Abluft ausgeschöpft – oder liegt der Ausgang bereits an $u_{\text{bal}}$, fehlt die Lung-Room-Temperatur, ist Wärme-/Feuchterückhaltung aktiv oder steht die Abluft auf manuellem Halten –, **friert** $I$ ein, statt aufzulaufen. Weil die Machbarkeits-Totbänder (`0,5 °C` / `0,5 g/m³`) bewusst unter den Autoritätsgrenzen (`1,2 °C` / `0,6 g/m³`) liegen, hält der P-Anteil stabilen Luftstrom (ohne Zurückfallen auf `min_exhaust`), während sofort an Zeltgeräte oder Lung Room eskaliert wird. Dauerhafte Lüftersättigung wird über **`180 s`** bei `≥ 95 %` von `effective_fan_cap` entprellt (Freigabe-Hysterese unter `90 %`).

### Hysterese, Mindestlaufzeiten & Umluft-Windvariation

- **Mittelpunkt-Hysterese & Stufenschwellen (`appliances.py`):** Aktive Zeltgeräte (Kühler ab `≥ 85 %` Abluft-Cap oder ausgeschöpfter Kühlautorität, Luftentfeuchter ab `≥ 75 %` Cap oder ausgeschöpfter Trocknungsautorität, Heizung und Luftbefeuchter) bleiben nach dem Einschalten am Bandrand **eingerastet (latched)**, bis der **Band-Mittelpunkt** durchschritten wird. Schutzverriegelungen greifen sofort: Hitzefallen-Schutz für Zelt-Entfeuchter (`T + 1,5 °C > T_Band,oben + 0,8 °C` ohne Wärmeabfuhr), Abluft-Verriegelung für Luftbefeuchter mit `5 %`-Hysterese sowie Leertank-Abschaltung (`< 2,5 W` nach `90 s`).
- **Mindesteinschalt- & Mindestausschaltzeiten (`cycle_guards.py`):** Alle `P2`–`P4`-Schalt- und Kombiklimageräte (im Zelt wie im Lung Room) erzwingen **`180 s` (`3 Min.`)** Mindesteinschalt- und **`180 s`** Mindestausschaltzeit sowie strikte gegenseitige Verriegelung (Heizen ↔ Kühlen, Befeuchten ↔ Entfeuchten; Åström & Hägglund, 2006). `P0`/`P1`-Sicherheitsbefehle und Leertank-Fehler übersteuern die Sperrzeiten sofort.
- **Deterministische Umluft-Windvariation (`exhaust_and_air.py`):** Optional für regelbare/gestufte Umluftventilatoren (`P3`-Grundbetrieb; reine Ein-/Aus-Relais werden zum Kontaktschutz niemals getaktet) moduliert eine unipolare **`6-Minuten`-Sinuswelle** (`360 s`) in **`5 %`-Schritten** zwischen Grundstufe $u_{\text{base}}$ und $\min(u_{\max},\; u_{\text{base}} + 15\,\%)$:
  $$
  u_{\text{breeze}}(t) = Q_{5\,\%}\!\left(u_{\text{base}} + \frac{A}{2}\left(1 + \sin\!\frac{2\pi\,(t \bmod 360\text{ s})}{360\text{ s}}\right)\right), \qquad
  A = \min\!\bigl(15\,\%,\; u_{\max} - u_{\text{base}}\bigr)
  $$
  Die unipolare Verschiebung verhindert ein flaches Abschneiden an der Untergrenze, bewahrt den `20 %`-Blüte-Anti-Stagnationsboden und weicht der `25 %`-Trocknungs-Obergrenze sowie `P1`-/`P3`-Boosts.

### Deterministische `P0`–`P4`-Hierarchie & Lung-Room-Arbitrierung

Jeder Aktor-Befehl trägt einen expliziten `PriorityTier` (`0` = höchste, `4` = niedrigste Dringlichkeit). Eine niedrigere Stufe kann niemals eine höhere überstimmen:

| Stufe | Schutzebene | Typische Auslöser & feste Übersteuerungsregeln |
| --- | --- | --- |
| **`P0`** | **Lebens-, Brand- & Flutschutz** | Rauch-/Hitze-Brand-Notabschaltung (neustartfest gespeicherte All-Last- & Luftstrom-Abschaltung über Growboxen und gekoppelte Lung Rooms bis zur Admin-Quittierung), Wasserleck-Ventilsperre, Bewässerungs-Puls-Watchdog, kritischer Lampen-Notaus (`≥ 43,0 °C`, `3,0 °C` Hysterese), Not-Maximalabluft, Heizung/Entfeuchter AUS. Übersteuert Standby, Advisor, Curing, Pflegemodus, Mindestlaufzeiten, manuelles Halten und Exklusionen (bei AUS-Befehlen). |
| **`P1`** | **Ernte- & Schimmelschutz** | *Botrytis*-/Taupunkt- & AKF-/Raum-Schimmelgrenzen (`100 %` Raumlüftung bei Raum-Schimmelalarm), thermisches Lichtdimmen (`> 31,0 °C`), Temperatur-Ausfall-Fail-Safe (`70 %` Licht / `60 %` Abluft), Blüte-Dunkelphasen-Störlichtschutz, Bewässerungs-Tageslimit- & `ΔVWC`-Wächter, Curing-Burp-Alarm (`≥ 64 % rF`). Übersteuert Nachtruhe, Mindestlaufzeiten und manuelles Halten. |
| **`P2`** | **Geräte- & Filterschutz** | Psychrometrischer Pre-Dark-Purge, Pflege-/Wartungs-/Fenster-offen-Pausen, Leertank-Abschaltung (`< 2,5 W` nach `90 s`), Leistungs-Störungsprüfung, PPFD-Abschattung (`≤ 10 µmol/m²/s`), Leertank-/Trockenlauf-Pumpensperre, Inspektionslicht (`15 %`). |
| **`P3`** | **Agronomische Zielregelung** | Blatt-VPD-/rF-/Temperatur-PI-Abluft, Konflikt-Balance, Zelt- & Lung-Room-Geräte, opt-in Hitze-Lichtdimmung (`0–20 %`), Schichtungs- & Windvariations-Umluft, `CO₂`-Frischluft-Boost (`< 400 ppm` bei Licht oder `> 1.200 ppm` auf bis zu `50 %` Raumlüftung). |
| **`P4`** | **Komfort & Effizienz** | Standby-Überwachung, Nachtruhe-Deckel & Raumgeräte-Pause, optionaler Geruchsschutz-Unterdruck (`+5` bis `+20 %` Abluftüberschuss in Blüte/Trocknung). |

In geteilten Lung Rooms löst [`arbitrate_lung_room`](../../../custom_components/kraut_control/engine/arbiter.py) konkurrierende Anforderungen aller aktiv regelnden Zelte (`AUTOPILOT` / `MANUAL`) deterministisch auf (`ADVISOR` und `STANDBY` greifen nie ein; offene Fenster pausieren jedoch global auf `P2`). Höhere `PriorityTier`-Stufen dominieren dabei strikt.

Treffen gegensätzliche Anforderungen derselben Stufe aufeinander, greift eine feste Rangfolge: Bei Heizen gegen Kühlen gewinnt zunächst die größere Temperaturabweichung (ab `≥ 0,5 °C` Vorsprung). Ansonsten – und immer bei Entfeuchten gegen Befeuchten – entscheidet `(axis_priority, phase_mold_sensitivity)` nach der Schimmel-Rangfolge *Trocknung → Spätblüte → Frühblüte → Stretch → Curing → Späte Vegi → Frühe Vegi → Sämling → Vermehrung* (bei Phasengleichstand zugunsten von Entfeuchten bzw. Kühlen; `growbox_id` löst verbleibende Gleichstände der Gewinner-Zuordnung auf). Gleichgerichtete Anforderungen mehrerer Zelte übernehmen jeweils den strengsten zulässigen Sollwert (`min` beim Kühlen und bei rF-Zielen, `max` beim Heizen). Weil die gesamte Regelung auf reiner, deterministischer Mathematik beruht, bleibt jede Entscheidung offline reproduzierbar und in den Diagnosedaten lückenlos nachvollziehbar – ganz ohne Cloud oder Black-Box-KI.

## Wissenschaftliche Quellen

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450%281996%29035%3C0601:IMFAOS%3E2.0.CO;2). *(Magnus-Koeffizienten `0,61094`, `17,625`, `243,04` für Sättigungsdampfdruck und Taupunkt.)*
- Monteith, J. L., & Unsworth, M. H. (2013). *Principles of Environmental Physics: Plants, Animals, and the Atmosphere* (4. Aufl.). Academic Press. ISBN: `978-0-12-386910-4`. *(Blatt-Luft-Dampfdruckdefizit, Transpirationsphysik und ideales Gasgesetz für Wasserdampf.)*
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of hydrocarbons and water on BPL activated carbon*. Industrial & Engineering Chemistry Research, 31(4), 1122–1130. DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022). *(Kompetitive Wasseradsorption in Aktivkohle-Mikroporen ab `ca. 60 % rF` und Kapazitätseinbruch über `68–70 % rF`.)*
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257. DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18). *(Gartenbauliche DLI-Definition und tägliche Photonenintegration aus PPFD und Photoperiode.)*
- Thimijan, R. W., & Heins, R. D. (1983). *Photometric, Radiometric, and Quantum Light Units of Measure: A Review of Procedures for Interconversion*. HortScience, 18(6), 818–822. DOI: [10.21273/HORTSCI.18.6.818](https://doi.org/10.21273/HORTSCI.18.6.818). *(Spektralabhängige Umrechnung zwischen photometrischen Lux- und Quanten-PPFD-Einheiten.)*
- Leys, C., Ley, C., Klein, O., Bernard, P., & Licata, L. (2013). *Detecting outliers: Do not use standard deviation around the mean, use absolute deviation around the median*. Journal of Experimental Social Psychology, 49(4), 764–766. DOI: [10.1016/j.jesp.2013.03.013](https://doi.org/10.1016/j.jesp.2013.03.013). *(Robustheit des Medians gegenüber Einzelausreißern im Vergleich zum arithmetischen Mittelwert.)*
- Åström, K. J., & Rundqwist, L. (1989). *Integrator Windup and How to Avoid It*. Proceedings of the 1989 American Control Conference, 1693–1698. DOI: [10.23919/ACC.1989.4790464](https://doi.org/10.23919/ACC.1989.4790464). *(Grundlagen zu Integrator-Windup und bedingter Integration bei Stellgrößen- oder Prozesssättigung.)*
- Åström, K. J., & Hägglund, T. (2006). *Advanced PID Control*. ISA. ISBN: `978-1-55617-942-6`. *(Industrielle PI-Regelung mit bedingtem Anti-Windup, Totbändern und Schalthysterese.)*

---

[← 14 – Wissenschaft vs. Bro-Science](./14-wissenschaft-vs-bro-science.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/15-physics-formulas-and-control-theory.md)
