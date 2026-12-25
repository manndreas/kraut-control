# 02 – Licht & Photosynthese

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/02-light-and-photosynthesis.md) · [← 01 Genetik](./01-genetik-und-botanik.md) · [03 Klima & VPD →](./03-klima-vpd-und-luftfuehrung.md)

**Lesezeit:** ~5 Min. · **Passende Tech-Doku:** [Phasen & VPD](../../PHASES_AND_VPD.md)

Licht ist im wahrsten Sinne des Wortes die Nahrung der Pflanzen: Wasser und Dünger liefern die Bausteine, doch erst Photonen liefern die Energie, um aus Kohlendioxid Zucker, Stängel, Blüten und aromatisches Harz aufzubauen. Gleichzeitig ist Beleuchtung eine der häufigsten Stellen für Fehlkäufe oder ungewollten Pflanzenstress – sei es durch ineffiziente Billiglampen mit Fantasie-Wattangaben oder durch zu grelles Licht auf junge Sämlinge und Autoflowers. Dieses Kapitel erklärt, worauf es beim LED-Kauf wirklich ankommt, wie **PPFD** und **DLI** zusammenhängen, wie der passende Lampenabstand gewählt wird und ab wann „mehr Licht“ nichts mehr bringt.

> [!TIP]
> **Kurzfassung (TL;DR)**
>
> - Pflanzen zählen **Photonen pro Tag (DLI)**, nicht Steckdosen-Watt oder Lumen – `DLI = PPFD × Lichtstunden × 0,0036`.
> - Beim Kauf auf **echte Leistungsaufnahme** (`300–400 W/m²`), hohe System-Effizienz (`≥ 2,5 µmol/J`), **Vollspektrum-Weiß + `660 nm`-Rot**, gleichmäßige Ausleuchtung und zuverlässiges **Dimmen** achten.
> - Einzelne Blätter sättigen bei normalem Raum-CO₂ um `900–1.000 µmol/m²/s`, der Ertrag der ganzen Pflanze kann aber darüber hinaus weiter steigen. Für Hobbyzelte ist `~850–1.000 µmol/m²/s` (bei `12/12`) ein sinnvoller Sweet Spot: Darüber sinkt der Zugewinn pro Watt, während die Ansprüche an Kühlung, Nährstoffe und Genetik steigen.

## Auf dieser Seite

- [Eine gute Grow-LED auswählen (Praxis-Basics)](#eine-gute-grow-led-auswählen-praxis-basics)
- [PAR, PPFD & Daily Light Integral (DLI)](#par-ppfd--daily-light-integral-dli)
- [Spektrum & Photomorphogenese](#spektrum--photomorphogenese)
- [Ziel-DLI, PPFD & Lampenabstand nach Phase](#ziel-dli-ppfd--lampenabstand-nach-phase)
- [Lichtstrategie für Photoperiodisch vs. Autoflower](#lichtstrategie-für-photoperiodisch-vs-autoflower)
- [Lichtsättigung, CO₂ & Liebigsches Minimumgesetz](#lichtsättigung-co₂--liebigsches-minimumgesetz)
- [Licht richtig messen](#licht-richtig-messen)
- [Lichtzyklus & Photoperiode sicher verschieben](#lichtzyklus--photoperiode-sicher-verschieben)
- [So hilft KrautControl](#so-hilft-krautcontrol)
- [Wissenschaftliche Quellen](#wissenschaftliche-quellen)

## Eine gute Grow-LED auswählen (Praxis-Basics)

Produktnamen wie „1000W Equivalent“ lassen sich getrost ignorieren – entscheidend sind die **echte Stromaufnahme ab Steckdose** und eine seriöse **PPFD-Karte** für genau die jeweilige Zeltgröße:

- **Balken-LEDs (Bar-Style) vs. Quantum Boards:** Mehrteilige Balkenleuchten verteilen die Dioden bis nah an die Zeltwände, was deutlich gleichmäßigere Ecken-Werte und eine kühlere passive Wärmeabgabe bringt (besonders ab `80 × 80 cm`). Kompakte Quantum Boards funktionieren hervorragend in `60 × 60 cm`-Zelten und Anzuchtboxen.
- **Effizienz (`µmol/J`):** Gute moderne Lampen erreichen **`2,5–2,9+ µmol/J`** als echte Systemeffizienz (nicht nur den nackten Chip-Datenblattwert). Mehr Effizienz bedeutet mehr verwertbare Photonen und weniger Abwärme im Zelt.
- **Dimmbarkeit & Smart-Anbindung:** Unbedingt eine stufenlos dimmbare LED (`10–100 %`) wählen, damit Sämlinge nicht gebrutzelt werden. Modelle mit 0–10-V- oder PWM-Eingang (z. B. über ESPHome, Shelly oder Smart-Controller) schalten in KrautControl automatische Sonnenauf- und -untergangsrampen, Phasen-Presets und thermisches Schutzdimmen frei.
- **Externer Treiber (Bonus):** Lässt sich das Netzteil außerhalb des Zeltes montieren, sinkt die Wärmelast in warmen Sommerräumen um ca. `5–10 %` (die Umwandlungsverluste des Treibers).

## PAR, PPFD & Daily Light Integral (DLI)

![PPFD-Verteilung am Blätterdach, Lampenabstand und DLI-Kurven für 18 Std. vs. 12 Std.](../../images/guide/ch02-ppfd-dli-distance.svg)

- **PAR (Photosynthetisch aktive Strahlung, `400–700 nm`):** Der Wellenlängenbereich, den Chlorophyll und Carotinoide nutzen. Lumen messen nur menschliche Helligkeit, nicht pflanzenwirksame Photonen.
- **PPFD (`µmol/m²/s`):** Die momentane Photonenmenge pro Quadratmeter und Sekunde auf dem Blätterdach – vergleichbar mit Regenstärke in `mm/Stunde`.
- **DLI (`mol/m²/d`):** Die gesamte tägliche Photonendosis über die gesamte Lichtzeit – vergleichbar mit der Tagesregenmenge in `mm/Tag`.

```text
DLI (mol/m²/d) = PPFD (µmol/m²/s) × Lichtstunden × 0,0036
```

Warum der DLI wichtiger ist als PPFD allein: `700 µmol/m²/s` über `18 Std.` (Autoflower) liefern **`45,4 mol/m²/d`** – exakt dieselbe Tagesdosis wie `1.050 µmol/m²/s` über `12 Std.` (Photoperiodisch)! Wer `1.000 µmol/m²/s` über `18 Std.` fährt, landet bei `64,8 mol/m²/d` – weit mehr, als die meisten Heim-Setups mit Kühlung, Nährstoffen und Genetik abfangen können; gebleichte Spitzen sind die typische Folge.

## Spektrum & Photomorphogenese

Licht liefert zugleich **Energie** (für Zucker- und Biomasseaufbau) und **Steuersignale** (für Wuchsform, Blattdicke und Aromabildung):

| Bereich | Wellenlänge | Gartenbauliche Wirkung |
| --- | --- | --- |
| **Blau** | `400–500 nm` | Fördert kompakte Internodien, dickere Blätter, Stomata-Öffnung und Terpenbildung. Höherer Blauanteil (`15–25 %`) hält die Vegi gedrungen. |
| **Grün** | `500–600 nm` | Oft missverstanden – Grün wird *nicht* verschwendet, sondern durchdringt obere Blätter tief bis ins untere Blätterdach (Terashima et al., 2009) und erlaubt realistische Blattdiagnose mit bloßem Auge. |
| **Rot** | `600–700 nm` | Höchste Quanteneffizienz pro Watt (`660 nm`-Peak); treibt schnellen Biomasse- und dichten Blütenaufbau. |
| **Far-Red (Fernrot)** | `700–750 nm` | Löst Schattenflucht-Streckung aus und steigert die Photosynthese über den Emerson-Effekt (ePAR, `400–750 nm`; Zhen & Bugbee, 2020); zu viel Far-Red vergrößert den Stretch. |
| **UV-A / UV-B** | `280–400 nm` | Bei vielen Kulturen ein Stresssignal für sekundäre Pflanzenstoffe – kontrollierte Kraut-Versuche (Rodriguez-Morrison et al., 2021b) fanden durch zusätzliches UV-B aber **keinen Cannabinoid-Gewinn**, sondern Ertrags- und Qualitätsverluste. Extra-UV lohnt den Kauf nicht. |

## Ziel-DLI, PPFD & Lampenabstand nach Phase

Alle Werte entsprechen exakt den eingebauten KrautControl-Phasenprofilen:

| Phase | Ziel-DLI (`mol/m²/d`) | PPFD bei `18 Std.` (`µmol/m²/s`) | PPFD bei `12 Std.` (`µmol/m²/s`) | KrautControl-Dimm-Preset | Üblicher LED-Abstand |
| --- | --- | --- | --- | --- | --- |
| **Sämling / Steckling** | `12–18` | `185–278` | – | `35 %` | `45–60 cm` |
| **Frühe Vegi** | `20–30` | `309–463` | – | `55 %` | `40–50 cm` |
| **Späte Vegi** | `30–40` | `463–617` | – | `75 %` | `35–45 cm` |
| **Stretch** | `35–45` | `540–694` *(Auto)* | `810–1.042`* | `85 %` | `30–40 cm` |
| **Frühe / mittlere Blüte** | `40–50` | `617–772` *(Auto)* | `926–1.157`* | `100 %` | `25–35 cm` |
| **Späte Blüte** | `35–45` | `540–694` *(Auto)* | `810–1.042`* | `95 %` | `30–40 cm` |

*\*Bei normalem Raum-CO₂ (`~400–450 ppm`) liegt der sichere Sweet Spot bei `38–43 mol/m²/d` (`~880–1.000 µmol/m²/s` bei `12/12`); das obere Band (`45–50 DLI` bzw. `> 1.000 µmol/m²/s`) empfiehlt sich nur für sehr lichtstarke Sorten bei optimaler Wurzelversorgung oder mit CO₂-Anreicherung.*

### Abstand vs. Dimmen

Hängt eine LED zu dicht (`< 20–25 cm`), entsteht in der Mitte ein greller Hotspot, während die Ecken im Halbschatten stehen. Die Lampe im Hersteller-Optimum (`30–45 cm` bei Balkenleuchten) aufzuhängen und die Intensität sauber über den **Dimmer** zu regeln liefert ein spürbar gleichmäßigeres Blätterdach.

> [!NOTE]
> Das sanfte Absenken des DLI in der **Späten Blüte** (`40–50` → `35–45 mol/m²/d`) gemeinsam mit etwas kühleren Temperaturen (`22–24 °C`) verringert plausibel das Ausgasen flüchtiger Monoterpene und hitzebedingtes Foxtailing. Das folgt aus der Flüchtigkeit der Terpene und allgemeiner Pflanzenphysiologie; direkte Kraut-Studien dazu sind noch rar.

## Lichtstrategie für Photoperiodisch vs. Autoflower

Da sich der **DLI** aus PPFD mal Lichtstunden ergibt, benötigen photoperiodisches Kraut und Autoflowers in der Blüte **deutlich unterschiedliche PPFD-Werte**:

- **Photoperiodisch (`18/6` Vegi → `12/12` Blüte):** Sobald die Lichtzeit von `18 Std.` auf `12 Std.` verkürzt wird, muss der PPFD kräftig ansteigen (`810–1.157 µmol/m²/s`; ohne CO₂ ideal `~850–1.000 µmol/m²/s`), damit in nur 12 Stunden trotzdem `35–50 mol/m²/d` DLI ankommen. Die 12-Stunden-Dunkelphase bleibt strikt tabu!
- **Autoflower (durchgehend `18/6` oder `20/4`):** Weil die LED in der Blüte 50–67 % länger pro Tag brennt, erreichen Autoflowers exakt denselben Spitzen-DLI (`40–50 mol/m²/d`) bei **viel sanfterem PPFD** (`617–772 µmol/m²/s` bei `18 Std.` bzw. `556–694 µmol/m²/s` bei `20 Std.`). Wer eine Autoflower `18–20 Std.` mit `1.000 µmol/m²/s` beschießt (`65–72 mol/m²/d`), bleicht häufig das obere Blätterdach aus.
- **Warum `18/6` oder `20/4` bei Autoflowers besser ist als `24/0`:** Autoflowers *verkraften* zwar 24 Stunden Dauerlicht, doch `18/6` oder `20/4` spart `17–25 %` Strom, gönnt LED und Treibern eine tägliche Abkühlpause und erlaubt normalen nächtlichen Stärke-Export bei nahezu identischem Ertrag pro DLI.

## Lichtsättigung, CO₂ & Liebigsches Minimumgesetz

Photosynthese folgt dem **Liebigschen Minimumgesetz**: Das Wachstum wird immer vom knappsten Faktor begrenzt – Licht, CO₂, Wasser, Nährstoffe oder Temperatur.

- **Umgebungs-CO₂ (`400–450 ppm`):** Die Photosynthese *eines einzelnen Blattes* steigt bis ca. `800–950 µmol/m²/s` fast linear an und flacht dann ab. Der Ertrag der ganzen Pflanze muss dem nicht folgen: In einem kommerziellen Indoor-Versuch unter `12/12` stieg der Blütenertrag linear bis `~1.800 µmol/m²/s` (Rodriguez-Morrison et al., 2021a), weil zusätzliches Licht auch beschattete untere Blätter erreicht. Im Hobbyzelt setzen meist Hitze, VPD, Nährstoffe oder die Sorte die praktische Grenze – gebleichte, nach oben eingerollte Spitzenblätter („Taco-Blätter“) sind das Signal zum Dimmen.
- **CO₂-Anreicherung (`900–1.200 ppm` im geschlossenen Raum):** Hebt die Sättigung auf `1.100–1.400 µmol/m²/s` – sofern Temperatur (`27–29 °C`), Bewässerung und EC mitwachsen. In einem dauerhaft abgesaugten Hobbyzelt zieht die Abluft zugeführtes CO₂ sofort wieder hinaus.

## Licht richtig messen

- **Optimal:** Ein Vollspektrum-Quantum-PAR-Sensor (`µmol/m²/s`).
- **Gute Budget-Option:** Ein kalibriertes Luxmeter oder ein Zigbee-/ESPHome-`illuminance`-Sensor, multipliziert mit dem Spektrumfaktor – ca. **`0,0185`** für Vollspektrum-Weiß-LEDs mit `3.500–4.000 K` (`40.000 lx ≈ 740 µmol/m²/s`). Smartphone-PAR-Apps taugen für eine solide Grobeinschätzung, *sofern* der vorgeschriebene Papier-Diffusor sauber über der Frontkamera liegt.
- Immer waagerecht auf **Blätterdach-Höhe** messen – sowohl mittig als auch in allen vier Ecken.

## Lichtzyklus & Photoperiode sicher verschieben

Gelegentlich muss die tägliche `lights_on_time` verschoben werden – etwa um die LED im Sommer in die kühleren Nachtstunden zu legen, die Nachtruhe anzupassen oder den Tagesablauf zu treffen. Das sichere Vorgehen hängt von der Phase ab:

- **Vegetations- & Autoflower-Phasen (`18/6` / `20/4`):** Pflanzen verkraften moderate Verschiebungen gut; sanfte Schritte (`30–60 Min./Tag`) halten Transpiration und Bewässerungsfenster ruhig.
- **Photoperiodische Blüte (`12/12`):** Die **ununterbrochene Dunkelphase** steuert die Blütenhormone. Eine Blüte-Nacht darf niemals unter `12 Std.` verkürzt werden:
  - **Nach später verschieben** (z. B. `06:00 → 08:00`) verlängert die Nacht an jedem Übergangstag – biologisch sicher.
  - Beim **Verschieben nach früher** (z. B. `06:00 → 04:00`) muss die **Lichtphase** am Übergangstag verkürzt werden (z. B. `11,5 Std.` Licht), damit die anschließende Dunkelphase volle `12 Std.` behält.
- **Direkte Änderung vs. sanfter Shift:** Eine direkte Änderung von `lights_on_time` in *Neu konfigurieren* oder von `photoperiod_hours_on` in einem aktiven Rezept wirkt sofort und kann eine laufende Dunkelphase stören. In der Blüte bevorzugt schrittweise Tagesverschiebungen nutzen.

## So hilft KrautControl

- **Drei Licht-Modi:** Zur Auswahl stehen `manual_percent`, automatisches `phase_preset`-Dimmen (`35 %` → `100 %` → `95 %`) oder sensorgeführte `ppfd_target`-Regelung mit verknüpftem Lichtsensor.
- **Automatische `lx → PPFD`-Umrechnung & Live-DLI:** Jeder HA-`illuminance`-Sensor rechnet automatisch über den konfigurierbaren **Umrechnungsfaktor Lux zu PPFD** (Standard `0,0185`) in `µmol/m²/s` um und integriert das tägliche Lichtintegral (`daily_light_integral`, `mol/m²/d`).
- **Thermisches Dimmen & Sonnenauf- und -untergang:** Lineares Schutzdimmen ab `31 °C` (`P1`), Notabschaltung ab `43 °C` (`P0`) und sanfte 20-Minuten-Rampen verhindern Stomata-Schocks.
- **Sanfter Licht-Shift & Phasenplan:** Über **Einstellungen → Licht & Photoperiode → Einschaltzeit schrittweise verschieben** (oder `kraut_control.shift_lights_on_time`) wandert `lights_on_time` schrittweise pro Zyklus (Standard `30 Min./Tag`, auch über Mitternacht), ohne dass Blüte-Nächte schrumpfen, während der `P2`-Pre-Dark-Purge sauber ausgerichtet bleibt. Optionale Soll-Tage pro Phase lassen sich auf der **Durchgang & Wartung**-Karte planen (rein beratend – Phasen wechseln nie automatisch).

## Wissenschaftliche Quellen

- McCree, K. J. (1972). *The action spectrum, absorptance and quantum yield of photosynthesis in crop plants*. Agricultural Meteorology, 9, 191–216. DOI: [10.1016/0002-1571(71)90022-7](https://doi.org/10.1016/0002-1571(71)90022-7). *(Grundlegende Definition der photosynthetischen Quantenausbeute im PAR-Bereich `400–700 nm`.)*
- Zhen, S., & Bugbee, B. (2020). *Far-red photons have equivalent efficiency to traditional photosynthetic photons: Implications for redefining photosynthetically active radiation*. Plant, Cell & Environment, 43(5), 1259–1272. DOI: [10.1111/pce.13730](https://doi.org/10.1111/pce.13730). *(Erweitertes ePAR-Spektrum `400–750 nm` und synergistischer Fernrot-Effekt.)*
- Terashima, I., Fujita, T., Inoue, T., Chow, W. S., & Oguchi, R. (2009). *Green Light Drives Leaf Photosynthesis More Efficiently than Red Light in Strong White Light: Revisiting the Enigmatic Question of Why Leaves are Green*. Plant and Cell Physiology, 50(4), 684–697. DOI: [10.1093/pcp/pcp034](https://doi.org/10.1093/pcp/pcp034). *(Tiefenwirkung von grünem Licht `500–600 nm` im Blätterdach.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021a). *Ca…is Yield, Potency, and Leaf Photosynthesis Respond Differently to Increasing Light Levels in an Indoor Environment*. Frontiers in Plant Science, 12, 646020. DOI: [10.3389/fpls.2021.646020](https://doi.org/10.3389/fpls.2021.646020). *(Blatt-Photosynthese sättigt deutlich unter `1.800 µmol/m²/s`, der Blütenertrag steigt bis dorthin linear.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021b). *Ca…is Inflorescence Yield and Cannabinoid Concentration Are Not Increased With Exposure to Short-Wavelength Ultraviolet-B Radiation*. Frontiers in Plant Science, 12, 725078. DOI: [10.3389/fpls.2021.725078](https://doi.org/10.3389/fpls.2021.725078). *(Kein kommerziell relevanter Cannabinoid- oder Terpengewinn durch UV-B, stattdessen Ertrags- und Qualitätsverluste.)*
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257. DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18). *(DLI-Konzept und tägliche Photonendosis-Steuerung im Gartenbau.)*

---

[← 01 – Genetik & Botanik](./01-genetik-und-botanik.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/02-light-and-photosynthesis.md) · [Weiter: 03 – Klima, VPD & Luftführung →](./03-klima-vpd-und-luftfuehrung.md)
