# 10 – Physik, Formeln & Regelungstechnik (Hinter den Kulissen)

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/10-physics-formulas-and-control-theory.md) · [← 09 Wissenschaft vs. Bro-Science](./09-wissenschaft-vs-bro-science.md)

**Lesezeit:** ~7 Min. · **Passende Tech-Doku:** [Phasen & VPD](../../PHASES_AND_VPD.md)

Die Kapitel `00–09` konzentrieren sich auf praktische Entscheidungen vor dem Zelt. Dieses Bonus-Kapitel richtet sich an neugierige Technik-Fans, Home-Assistant-Bastler und Daten-Nerds, die genau sehen wollen, welche **Gleichungen, Konstanten und Regelalgorithmen** in KrautControls reiner Python-Engine laufen. Jede einzelne Entscheidung – von Blatt-VPD und Taupunktschutz bis PI-Anti-Windup und Thermischem Dimmen – läuft **100 % lokal, offline und deterministisch**, komplett ohne Cloud und **ohne Black-Box-KI in der Regelung**.

> [!TIP]
> **Kurzfassung (TL;DR)**
>
> - Jeder Regeltick bildet deterministisch `TickSnapshot → TickResult` ab – mit analytischer Psychrometrie (**Alduchov & Eskridge 1996**), idealem Gasgesetz und fester `P0`–`P4`-Prioritätenhierarchie.
> - **Absolute Luftfeuchte (`g/m³`)** – nicht relative Luftfeuchte (`% rF`) – entscheidet, ob Zuluft aus dem Lung Room das Zelt physikalisch trocknen kann.
> - **Asymptotisches PI-Anti-Windup** friert den Integralanteil ein, sobald sich die Zeltluft dem physischen Lung-Room-Boden nähert – kein sinnloses 100-%-Dauerrauschen mehr.

## Auf dieser Seite

- [Psychrometrie: Dampfdruck, Blatt-VPD & Taupunkt](#psychrometrie-dampfdruck-blatt-vpd--taupunkt)
- [Absolute Luftfeuchte, Zuluft-Machbarkeit & Nacht-Spikes](#absolute-luftfeuchte-zuluft-machbarkeit--nacht-spikes)
- [AKF-Feuchte-Verschleißmodell](#akf-feuchte-verschleißmodell)
- [Lichtphysik: PPFD, DLI, Lux-Umrechnung & Thermisches Dimmen](#lichtphysik-ppfd-dli-lux-umrechnung--thermisches-dimmen)
- [Multi-Sensor-Fusion & Ausreißer-Filter](#multi-sensor-fusion--ausreißer-filter)
- [PI-Abluftregler, Anti-Windup & deterministische Prioritäten](#pi-abluftregler-anti-windup--deterministische-prioritäten)
- [Wissenschaftliche Quellen](#wissenschaftliche-quellen)

## Psychrometrie: Dampfdruck, Blatt-VPD & Taupunkt

Implementiert in [`engine/psychrometrics.py`](../../../custom_components/kraut_control/engine/psychrometrics.py).

### Sättigungs- & tatsächlicher Dampfdruck (Alduchov & Eskridge 1996)

Für Luft- oder Blatttemperatur $T$ in `°C` (`−40` bis `+50 °C`) berechnet KrautControl den Sättigungsdampfdruck $e_s(T)$ in `kPa` mit den Magnus-Koeffizienten nach Alduchov & Eskridge (1996) ($a = 0{,}61094\text{ kPa}$, $b = 17{,}625$, $c = 243{,}04\text{ °C}$):

$$
e_s(T) = 0{,}61094 \cdot \exp\!\left(\frac{17{,}625 \cdot T}{T + 243{,}04}\right)
$$

Der tatsächliche Dampfdruck $e_a$ in `kPa` (mit auf `[1, 100] %` begrenzter relativer Luftfeuchte $\text{rF}$) lautet:

$$
e_a(T_{\text{air}}, \text{rF}) = e_s(T_{\text{air}}) \cdot \frac{\text{rF}}{100}
$$

### Luft-VPD vs. Stomata-Blatt-VPD

Die Transpiration wird vom Dampfdruckgefälle zwischen dem gesättigten Blattinneren bei $T_{\text{leaf}}$ und der umgebenden Luft getrieben:

$$
\text{VPD}_{\text{air}} = \max\!\bigl(0,\; e_s(T_{\text{air}}) - e_a\bigr), \qquad
\text{VPD}_{\text{leaf}} = \max\!\bigl(0,\; e_s(T_{\text{leaf}}) - e_a\bigr)
$$

- **Ohne IR-Blattsensor:** KrautControl interpoliert den Blatt-Offset linear über eine **15-Minuten-Stomata-Rampe** zwischen **Tag-Offset** (`−1,5 °C`, aktive Transpiration unter LEDs) und **Nacht-Offset** (`0,0 °C`, Stomata geschlossen).
- **Mit IR-Blattsensor:** Messwerte $T_{\text{IR}}$ werden auf $[T_{\text{air}} - 5{,}0,\; T_{\text{air}} + 5{,}0]\text{ °C}$ geklemmt, damit ein verrutschter Sensor auf LED-Kühlkörper oder nassem Substrat die VPD-Regelung nicht verfälscht.

> **Rechenbeispiel:** Bei `25,0 °C` Luft, `55 % rF` und `−1,5 °C` Blatt-Offset ($T_{\text{leaf}} = 23{,}5\text{ °C}$):
> $e_s(25{,}0) \approx 3{,}162\text{ kPa}$, $e_a \approx 1{,}739\text{ kPa}$, $e_s(23{,}5) \approx 2{,}890\text{ kPa}$ → **Luft-VPD `1,42 kPa`**, **Blatt-VPD `1,15 kPa`**. Wer Blattkühlung ignoriert, überschätzt die Verdunstungskraft um ~24 %!

### Analytischer Taupunkt & Kondensations-Reserve

Durch analytische Umstellung der Magnus-Formel ergibt sich der Taupunkt $T_d$ in `°C`:

$$
\gamma = \ln\!\left(\frac{\text{rF}}{100}\right) + \frac{17{,}625 \cdot T_{\text{air}}}{243{,}04 + T_{\text{air}}}, \qquad
T_d = \frac{243{,}04 \cdot \gamma}{17{,}625 - \gamma}
$$

Kondensations- und *Botrytis*-Warnung greifen, sobald der Blatt-Taupunktabstand $\Delta T_d = T_{\text{leaf}} - T_d$ die Phasengrenze unterschreitet (`2,5 °C` Vegi, `3,0 °C` Blüte/Trocknung, `3,5 °C` Spätblüte).

## Absolute Luftfeuchte, Zuluft-Machbarkeit & Nacht-Spikes

Über das ideale Gasgesetz für Wasserdampf (Monteith & Unsworth, 2013; $\frac{M_w}{R} \cdot 1000 = \frac{18{,}01528}{8{,}314462618} \cdot 1000 \approx 2166{,}74$) ergibt sich die absolute Luftfeuchte $\text{AH}$ in `g/m³`:

$$
\text{AH}(T, \text{rF}) = \frac{e_a(T, \text{rF}) \cdot 2166{,}74}{T + 273{,}15}
$$

### Warum Zuluft-Machbarkeit `g/m³` statt `% rF` prüft

Wenn KrautControl prüft, ob Luft aus dem Lung Room das Zelt wirklich kühlen oder trocknen kann (`evaluate_ventilation_feasibility`), bewertet es beide Achsen unabhängig gegen ihr jeweiliges Totband:

- **Kann kühlen:** $T_{\text{lung}} + 0{,}5\text{ °C} < T_{\text{tent}}$
- **Kann entfeuchten:** $\text{AH}_{\text{lung}} + 0{,}5\text{ g/m}^3 < \text{AH}_{\text{tent}}$

> **Rechenbeispiel:** Ein Zelt bei `26,0 °C / 58 % rF` enthält **`14,10 g/m³`**. Ein kühlerer Lung Room bei `20,0 °C / 68 % rF` wirkt in `% rF` „feuchter“, enthält aber nur **`11,73 g/m³`** – diese Zuluft **trocknet** das warme Zelt aktiv um `2,37 g/m³`!

### Konstante-AH-Prognose (Nacht-rF-Spitzen)

Kühlt ein Luftpaket nach Licht-aus bei konstanter absoluter Feuchte $\text{AH}$ von $T_1$ auf $T_2$ ab (`estimate_rh_at_temperature_pct`), steigt die relative Luftfeuchte auf:

$$
\text{rF}(T_2) = \text{clamp}_{[1,100]}\!\left(\frac{\text{AH} \cdot (T_2 + 273{,}15)}{2166{,}74 \cdot e_s(T_2)} \cdot 100\right)
$$

> **Rechenbeispiel:** Luft bei `25,0 °C / 55 % rF` (`12,64 g/m³`), die nach Licht-aus auf `19,0 °C` abkühlt, springt direkt auf **`77,7 % rF`** – genau deshalb fährt KrautControl `20 Min.` vor der Dunkelphase einen Pre-Dark-Purge.

## AKF-Feuchte-Verschleißmodell

Aktivkohle arbeitet bis `60 % rF` mit normalem Verschleiß (`1,0×`). Darüber konkurriert Wasserdampf um die Mikroporen und beschleunigt den Verschleiß quadratisch (`carbon_filter_wear_multiplier`):

$$
w(\text{rF}) =
\begin{cases}
1{,}0 & \text{für } \text{rF} \le 60\,\% \\
1{,}0 + \left(\dfrac{\text{rF} - 60}{10}\right)^2 & \text{für } \text{rF} > 60\,\%
\end{cases}
$$

> **Rechenbeispiel:** `60 % rF` → `1,0×` · `70 % rF` → `2,0×` · `80 % rF` → `5,0×` Verschleiß. Deshalb deckelt KrautControl Zelte mit AKF in der Sämlingsphase auf `68 % rF` (sofern keine Anzuchthaube aktiv ist).

## Lichtphysik: PPFD, DLI, Lux-Umrechnung & Thermisches Dimmen

Implementiert in [`engine/profiles.py`](../../../custom_components/kraut_control/engine/profiles.py), [`engine/photoperiod.py`](../../../custom_components/kraut_control/engine/photoperiod.py) und [`engine/lighting.py`](../../../custom_components/kraut_control/engine/lighting.py).

### DLI ↔ PPFD & Zeitdiskrete Integration pro Tick

Das Daily Light Integral ($\text{DLI}$ in `mol/m²/d`) und die momentane PPFD ($\mu\text{mol}/\text{m}^2/\text{s}$) hängen über die Lichtstunden $h_{\text{on}}$ direkt zusammen:

$$
\text{DLI} = \frac{\text{PPFD} \cdot h_{\text{on}} \cdot 3600}{10^6} = \text{PPFD} \cdot h_{\text{on}} \cdot 0{,}0036, \qquad
\text{PPFD} = \frac{\text{DLI} \cdot 10^6}{h_{\text{on}} \cdot 3600}
$$

Jeder `30-s`-Tick integriert $\Delta\text{DLI} = \frac{\text{PPFD}_{\text{eff}} \cdot \Delta t}{10^6}$ und setzt den Tageszähler exakt bei `lights_on_time` zurück.

> **Rechenbeispiel:** Ein Blüte-Ziel-DLI von `42 mol/m²/d` benötigt bei `12/12` rund **`972 µmol/m²/s`**, bei `18/6` (Autoflower) dagegen nur **`648 µmol/m²/s`**.

### Umrechnung von Lux (`lx`) in PPFD

Meldet ein Lichtsensor Lux (`device_class: illuminance`), rechnet KrautControl über den konfigurierbaren Weiß-LED-Faktor (`Standard 0,0185`) um:

$$
\text{PPFD} \approx \text{Lux} \cdot 0{,}0185
$$

*(Passend für moderne `3.000–4.000 K` Vollspektrum-Weiß-LEDs mit `660 nm` Rot innerhalb ca. `±10–15 %`; für Blurple-LEDs oder NDL/HPS weicht der Faktor ab.)*

### Lineares thermisches Dimmen & PPFD-Slew-Rate-Schutz

- **Thermisches Dimmen (`P1` → `P0`):** Oberhalb von `31,0 °C` (`thermal_dim_start_c`) dimmt die Lampe linear Richtung `min_dim_percent` herunter, bis bei `43,0 °C` (`thermal_critical_shutoff_c`) die `P0`-Notabschaltung auf `0 %` greift:
  $$
  L_{\text{cap}}(T) = L_{\text{ceil}} - (L_{\text{ceil}} - L_{\text{floor}}) \cdot \frac{\min(T - 31,\, 12)}{12}
  $$
- **Closed-Loop `ppfd_target`:** Regelt maximal **`2,0 %` pro `30-s`-Tick** und friert bei offener Zelttür, in Sonnenauf-/-untergangsrampen sowie bei Sensor-Abschattung (`≤ 10 µmol/m²/s` trotz aktiver Lampe) sofort ein.

## Multi-Sensor-Fusion & Ausreißer-Filter

Implementiert in [`engine/fusion.py`](../../../custom_components/kraut_control/engine/fusion.py).

1. **Positions-Isolation & Plausibilitätsprüfung:** Als `monitor_only` markierte Sonden werden vor Fusion, Ausreißerfilter und Störungsprüfung strikt ausgeschlossen (sie erscheinen nur im Diagramm). Plausible Regelsonden müssen in `[−40, +70] °C` bzw. `[1, 100] % rF` liegen.
2. **Positionsbewusster Median-Ausreißerfilter (`≥ 3` Sensoren):** Berechnet den Median $m$ zunächst innerhalb derselben Positionsgruppe und schließt Abweichungen über `±4,0 °C` oder `±12,0 % rF` aus; über verschiedene Höhenebenen greifen weitere Grenzen (`±10,0 °C` / `±30,0 % rF`), damit echte vertikale Schichtung erhalten bleibt, ein heruntergefallener oder nasser Sensor aber sicher abgefangen wird (bei `2` Sonden meldet starke Abweichung eine Verschlechterung ohne Verwerfen).
3. **Kanal-Semantik & `P3`-Fusionsstrategie:**
   - **Regelung (`P3` Blatt-VPD / Temperatur):** Kombiniert aktive Regelsonden per `AVERAGE` (arithmetischer Mittelwert), `CANOPY_PRIORITY` (gewichteter Mittelwert: `canopy = 3,0`, `controller_probe = 1,5`, `upper = 1,0`, `lower = 1,0`) oder `WORST_CASE` (Maximum).
   - **Schimmel- & Taupunktschutz (`P1`):** Bewertet unabhängig von der `P3`-Strategie immer konservativ das Feuchte-Maximum und Temperatur-Minimum über aktive `canopy`- und `lower`-Sonden (niemals schwächer als der fusionierte `P3`-Wert).
   - **Thermisches Dimmen & Notabschaltung (`P1`/`P0`):** Nutzt zuerst aktive `canopy`-Sonden; fallen alle Blätterdach-Sonden aus, greift ein deterministischer Fallback (`upper → controller_probe → lower`, niemals `monitor_only`) mit `sensor_degraded`-Markierung.
4. **Vertikale Schichtungserkennung:** Sind Sonden auf verschiedenen Höhen vorhanden (`upper`/`canopy` vs. `lower` bzw. `upper` vs. `canopy`), erfasst KrautControl `ΔT` und `ΔrF` zwischen oben und unten. Gradienten über `3,0 °C` oder `10,0 % rF` aktivieren einen sanften begrenzten `P3`-Umluft-Boost (unter Beachtung von Nachtruhe und Trocknungs-Limit) sowie nach dem Warmup einen Setup-Advisor-Hinweis.

## PI-Abluftregler, Anti-Windup & deterministische Prioritäten

![Deterministisches P0-P4-Prioritätenschema und Taupunktschutz mit Pre-Dark-Purge](../../images/guide/ch10-priority-stack-and-dewpoint.svg)

Der PI-Abluftregler von KrautControl nutzt bedingte Integration / Anti-Windup (Åström & Hägglund, 2006), sobald das Zelt den physischen Lung-Room-Boden erreicht; die Lichtumrechnungen folgen gartenbaulichen PPFD/DLI-Standards (Bugbee, 2016).

Implementiert in [`engine/exhaust_and_air.py`](../../../custom_components/kraut_control/engine/exhaust_and_air.py) (orchestriert von [`engine/climate_plan.py`](../../../custom_components/kraut_control/engine/climate_plan.py)) und [`engine/arbiter.py`](../../../custom_components/kraut_control/engine/arbiter.py).

### PI-Abluftgesetz mit asymptotischem Anti-Windup

Wenn passiver Luftaustausch das Zelt kühlen oder trocknen kann, kombiniert die Abluft-Regelung Proportionalfehler (`K_p,temp = 16,0 %/°C`, `K_p,vpd = 90,0 %/kPa`, `K_p,rh = 4,0 %/%`) mit einem dynamisch begrenzten Integralanteil (`K_i = 2,0`, begrenzt auf die verbleibende nutzbare Lüfterreserve $I_{\max} = \max\!\bigl(0,\; (u_{\text{cap}} - u_{\min} - P) / K_i\bigr)$, wobei $u_{\text{cap}}$ `effective_fan_cap` bzw. dem Konflikt-Balance-Deckel entspricht):

$$
u_{\text{exhaust}} = \text{clamp}_{[u_{\min},\, u_{\text{cap}}]}\!\left(u_{\min} + P + 2{,}0 \cdot I\right)
$$

Entscheidend ist die **asymptotische Autoritätsprüfung**:

- **Kühl-Boden erreicht:** $T_{\text{tent}} \le T_{\text{lung}} + 1{,}2\text{ °C}$
- **Trocknungs-Boden erreicht:** $\text{AH}_{\text{tent}} \le \text{AH}_{\text{lung}} + 0{,}6\text{ g/m}^3$

Ist die Abluft-Autorität physikalisch erschöpft, **friert** das Integral $I$ ein statt aufzulaufen – so heult der Lüfter nicht nutzlos bei `100 %`, wenn eigentlich der Lung Room konditioniert werden muss.

### Deterministische `P0`–`P4`-Hierarchie (keine Black-Box-KI)

Jeder Aktor-Befehl trägt einen expliziten `PriorityTier` (`0` höchste, `4` niedrigste Dringlichkeit). Eine niedrigere Stufe kann niemals eine höhere überstimmen; in geteilten Lung Rooms löst [`arbitrate_lung_room`](../../../custom_components/kraut_control/engine/arbiter.py) konkurrierende Anforderungen deterministisch auf: Bei gegensätzlichen Heiz- und Kühlanforderungen derselben Prioritätsstufe gewinnt zunächst ein Temperaturfehler-Vorsprung von `≥ 0,5 °C`, ansonsten entscheidet `(priority_tier, phase_mold_sensitivity, growbox_id)`, sodass *Trocknung* und *Spätblüte* immer Vorrang vor *Sämlings*-Befeuchtung haben. Da der gesamte Regelkreis reine, deterministische Mathematik ist, bleibt jede Entscheidung offline reproduzierbar und in den Diagnosedaten nachvollziehbar – ganz ohne Cloud oder KI.

## Wissenschaftliche Quellen

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450(1996)035%3C0601:IMFAOS%3E2.0.CO;2). *(Magnus-Koeffizienten `0,61094`, `17,625`, `243,04` für Sättigungsdampfdruck.)*
- Monteith, J. L., & Unsworth, M. H. (2013). *Principles of Environmental Physics* (4. Aufl.). Academic Press. *(Blatt-Luft-Dampfdruckdefizit, Stomata-Leitfähigkeit und ideales Gasgesetz für Wasserdampf.)*
- Bugbee, B. (2016). *Toward an Optimal Spectral Quality for Plant Growth and Development: The Importance of Radiation Capture*. Acta Horticulturae, 1134, 1–12. DOI: [10.17660/ActaHortic.2016.1134.1](https://doi.org/10.17660/ActaHortic.2016.1134.1). *(PPFD, DLI und photometrische Umrechnung bei Weiß-LEDs.)*
- Åström, K. J., & Hägglund, T. (2006). *Advanced PID Control*. ISA. *(PI-Regelung mit bedingter Integration / Anti-Windup bei physischer Sättigung.)*

---

[← 09 – Wissenschaft vs. Bro-Science](./09-wissenschaft-vs-bro-science.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/10-physics-formulas-and-control-theory.md)
