# 03 – Licht & Photosynthese

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/03-light-and-photosynthesis.md) · [← 02 Vermehrung & Zucht](./02-vermehrung-stecklinge-und-zucht.md) · [04 Klima & VPD →](./04-klima-vpd-und-luftfuehrung.md)

**Lesezeit:** ~6 Min. · **Passende Tech-Doku:** [Phasen & VPD](../../PHASES_AND_VPD.md)

Licht ist im wahrsten Sinne des Wortes die Nahrung der Pflanze: Wasser und Dünger stellen die Bausteine bereit, doch erst Photonen liefern die Energie, um aus Kohlendioxid Zucker, Stängel, Blüten und aromatisches Harz aufzubauen. Gleichzeitig passieren bei der Beleuchtung besonders häufig Fehlkäufe oder Fehler, die unnötigen Pflanzenstress auslösen – sei es durch ineffiziente Billiglampen mit Fantasie-Wattangaben oder durch zu starkes Licht auf junge Sämlinge und Autoflowers. Dieses Kapitel erklärt, worauf es beim LED-Kauf wirklich ankommt, wie **PPFD** und **DLI** zusammenhängen, wie der passende Lampenabstand gewählt wird und ab wann „mehr Licht“ keinen Vorteil mehr bringt.

> [!TIP]
> **Kurz & einfach zusammengefasst**
>
> - **Es zählt die tägliche Lichtmenge (DLI), nicht Watt oder Lumen:** Entscheidend ist, wie viel nutzbares Licht über den ganzen Tag am Blätterdach ankommt – nicht das Werbeversprechen auf dem Karton.
> - **Woran man eine gute Grow-LED erkennt:** Echte Stromaufnahme (`300–400 W/m²`), hohe Effizienz (`≥ 2,5 µmol/J`), Vollspektrum-Weiß mit `660 nm`-Rot, gleichmäßige Ausleuchtung und zuverlässiges Dimmen.
> - **Mehr Licht ist nicht automatisch besser:** Für normale Hobbyzelte ohne extra CO₂ liegt der beste Bereich in der Blüte bei rund **`850–1.000 µmol/m²/s`** (`12/12`) bzw. **`600–770 µmol/m²/s`** bei Autoflowers (`18/6`). Darüber steigen Hitze, Nährstoffbedarf und Stromkosten schneller als der Nutzen.
> - **Lieber richtig aufhängen und dimmen statt zu tief hängen:** Der empfohlene Herstellerabstand (`30–45 cm`) leuchtet auch die Ecken sauber aus; die Stärke wird am Dimmer eingestellt.
> - **Dunkelheit in der Blüte heißt wirklich dunkel:** Bei photoperiodischen Pflanzen darf in der 12-Stunden-Nacht kein Störlicht ins Zelt fallen – auch keine Kamera-Nachtsicht-LEDs.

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

Produktnamen wie „1.000 W Equivalent“ lassen sich getrost ignorieren – entscheidend sind die **echte Stromaufnahme ab Steckdose** (als Richtwert **`300–400 W/m²`** bzw. `~800–1.100 µmol/s` Photonenfluss pro Quadratmeter) und eine seriöse **PPFD-Karte** für genau die jeweilige Zeltgröße:

- **Balken-LEDs (Bar-Style) vs. Quantum Boards:** Mehrteilige Balkenleuchten verteilen die Dioden bis nah an die Zeltwände. Das sorgt für deutlich gleichmäßigere Werte in den Ecken und eine bessere passive Wärmeabfuhr (besonders ab `80 × 80 cm`). Kompakte Quantum Boards eignen sich hervorragend für `60 × 60 cm`-Zelte und Anzuchtboxen.
- **Effizienz (`µmol/J`):** Gute moderne Vollspektrum-Lampen (Weiß + `660 nm`-Rot) erreichen **`2,5–3,0+ µmol/J`** als echte Systemeffizienz – also inklusive Strom-, Wärme-, Optik- und Treiberverlusten statt bloßer Einzelchip-Werte aus dem Datenblatt (Kusuma et al., 2020). Höhere Effizienz bedeutet mehr verwertbare Photonen und weniger Abwärme im Zelt.
- **Dimmbarkeit & Smart-Anbindung:** Unbedingt eine stufenlos dimmbare LED (`10–100 %`) wählen, damit junge Sämlinge nicht überlastet werden oder verbrennen. Modelle mit 0–10-V- oder PWM-Eingang (z. B. über ESPHome, Shelly oder einen Smart-Controller) ermöglichen in KrautControl automatische Sonnenauf- und -untergangsrampen, Phasen-Presets sowie thermisches Schutzdimmen. Glimmt ein Treiber bei `0 %` Dimmsignal leicht nach, trennt eine vorgeschaltete Schaltsteckdose die Lampe in der Dunkelphase sauber vom Netz.
- **Externer Treiber (Bonus):** LED-Netzteile erreichen typischerweise `85–95 %` Wirkungsgrad (Kusuma et al., 2020). Lässt sich der Treiber außerhalb des Zeltes montieren, sinkt die Wärmelast im Zelt in warmen Sommerräumen bei modernen Netzteilen um etwa `5–10 %`.

## PAR, PPFD & Daily Light Integral (DLI)

![PPFD-Verteilung am Blätterdach, Lampenabstand und DLI-Kurven für 18 Std. vs. 12 Std.](../../images/guide/ch03-ppfd-dli-distance-de.svg)

- **PAR (Photosynthetisch aktive Strahlung, `400–700 nm`):** Der Wellenlängenbereich, den Chlorophyll und Carotinoide für die Photosynthese nutzen – historisch abgeleitet aus den Quantenausbeute- und Wirkungsspektren von Kulturpflanzen (McCree, 1972). Lumen messen dagegen die für das menschliche Auge sichtbare Helligkeit (mit Spitze bei `555 nm` Grün), nicht die pflanzenwirksamen Photonen.
- **PPFD (`µmol/m²/s`):** Die momentane Photonenmenge pro Quadratmeter und Sekunde auf dem Blätterdach – vergleichbar mit der Regenstärke in `mm/Stunde`.
- **DLI (`mol/m²/d`):** Die gesamte tägliche Photonendosis über die komplette Lichtphase (Faust & Logan, 2018) – vergleichbar mit der Tagesregenmenge in `mm/Tag`.

```text
DLI (mol/m²/d) = PPFD (µmol/m²/s) × Lichtstunden × 0,0036
```

Warum der DLI aussagekräftiger ist als die PPFD allein: `700 µmol/m²/s` über `18 Std.` (Autoflower) ergeben **`45,4 mol/m²/d`** – exakt dieselbe Tagesdosis wie `1.050 µmol/m²/s` über `12 Std.` (photoperiodisch). Wer hingegen `1.000 µmol/m²/s` über `18 Std.` fährt, landet bei `64,8 mol/m²/d` – deutlich mehr, als die meisten Heim-Setups über Kühlung, Nährstoffversorgung und Genetik auffangen können. Ausgebleichte Spitzen sind die typische Folge.

## Spektrum & Photomorphogenese

Licht liefert sowohl **Energie** (für Zucker- und Biomasseaufbau) als auch **Steuersignale** (für Wuchsform, Blattdicke und Stomata-Öffnung):

| Bereich | Wellenlänge | Gartenbauliche Wirkung |
| --- | --- | --- |
| **Blau** | `400–500 nm` | Fördert kompakte Internodien, dickere Blätter und das Öffnen der Stomata. Ein höherer Blauanteil (`~15–20 %`) hält die Vegi kompakt; in der Blüte senkte ein Anstieg von `4 %` auf `20 %` Blau den trockenen Blütenertrag jedoch linear um `~12 %` ohne Wirkstoff-Gewinn (Westmoreland et al., 2021), und Terpen-Effekte bleiben gering sowie stark sortenabhängig. Ein moderater Blauanteil (`~10–15 %`) in einer effizienten Vollspektrum-LED (Weiß + `660 nm`-Rot) bietet den besten Kompromiss. |
| **Grün** | `500–600 nm` | Oft unterschätzt: Grünes Licht wird *nicht* verschwendet, sondern dringt wegen geringerer Absorption an der Blattoberfläche tiefer ins innere Blattgewebe (Mesophyll) sowie bis ins beschattete untere Blätterdach vor – besonders bei starkem Weißlicht (Terashima et al., 2009) – und ermöglicht zugleich eine realistische Beurteilung der Blattfarbe mit bloßem Auge. |
| **Rot** | `600–700 nm` | Höchste Quanteneffizienz pro Watt (`660 nm`-Tiefrot-Peak; Kusuma et al., 2020); fördert schnelles Biomassewachstum und dichte Blüten. |
| **Far-Red (Fernrot)** | `700–750 nm` | Löst Schattenflucht-Streckung aus und steigert die Photosynthese synergistisch mit kürzerwelligem Licht über den Emerson-Effekt bei vergleichbarer Effizienz bis `~40 %` der PAR-Photonen (`~30 %` des gesamten ePAR-Flusses `400–750 nm`; Zhen & Bugbee, 2020); ein zu hoher Far-Red-Anteil verstärkt jedoch unerwünschten Stretch. |
| **UV-A / UV-B** | `280–400 nm` | Häufig als Harz-Booster beworben – kontrollierte Kraut-Versuche zeigten durch zusätzliches UV-B jedoch **keinen Wirkstoff-Gewinn**, sondern Einbußen bei Spitzenertrag und Qualität (Rodriguez-Morrison et al., 2021b), und auch UV-A bzw. UV-A + UV-B steigerten weder Ertrag noch Wirkstoffgehalte (Llewellyn et al., 2022). Zusätzliche UV-Lampen lohnen sich daher nicht und belasten Augen, Haut sowie Kunststoffe unnötig. |

## Ziel-DLI, PPFD & Lampenabstand nach Phase

Alle Werte entsprechen exakt den integrierten KrautControl-Phasenprofilen:

| Phase | Ziel-DLI (`mol/m²/d`) | PPFD bei `18 Std.` (`µmol/m²/s`) | PPFD bei `12 Std.` (`µmol/m²/s`) | KrautControl-Dimm-Preset | Üblicher LED-Abstand |
| --- | --- | --- | --- | --- | --- |
| **Anzucht / Stecklinge** | `6–12` | `93–185` | – | `25 %` | `50–65 cm` |
| **Sämling / Steckling** | `12–18` | `185–278` | – | `35 %` | `45–60 cm` |
| **Frühe Vegi** | `20–30` | `309–463` | – | `55 %` | `40–50 cm` |
| **Späte Vegi** | `30–40` | `463–617` | – | `75 %` | `35–45 cm` |
| **Stretch** | `35–45` | `540–694` *(Auto)* | `810–1.042`* | `85 %` | `30–40 cm` |
| **Frühe / mittlere Blüte** | `40–50` | `617–772` *(Auto)* | `926–1.157`* | `100 %` | `25–35 cm` |
| **Späte Blüte** | `35–45` | `540–694` *(Auto)* | `810–1.042`* | `95 %` | `30–40 cm` |

*\*Bei normalem Raum-CO₂ (`~400–450 ppm`) liegt der sichere Sweet Spot bei `38–43 mol/m²/d` (`~880–1.000 µmol/m²/s` bei `12/12`); der obere Bereich (`45–50 DLI` bzw. `> 1.000 µmol/m²/s`) empfiehlt sich nur für sehr lichthungrige Sorten bei optimaler Wurzelversorgung oder mit zusätzlicher CO₂-Anreicherung. Die Dimm-Presets (`35 %` → `100 %` → `95 %`) setzen eine zur Zeltfläche passende Lampe (`~300–400 W/m²`) im empfohlenen Abstand voraus – überdimensionierte LEDs über **Maximale Lichtintensität** deckeln oder per `ppfd_target` regeln.*

### Abstand vs. Dimmen

Hängt eine LED zu nah an den Pflanzen (`< 20–25 cm`), entsteht in der Mitte ein intensiver Hotspot, während die Ecken im Halbschatten liegen. Wer die Lampe im empfohlenen Herstellerabstand (`30–45 cm` bei Balkenleuchten) aufhängt und die Intensität sauber über den **Dimmer** regelt, erreicht eine spürbar gleichmäßigere Ausleuchtung des gesamten Blätterdachs. Da die Lichtintensität mit jedem Zentimeter Abstand rasch abfällt, erzeugen schon `15–20 cm` Höhenunterschied zwischen Haupt-Cola und Seitentrieben große PPFD-Lücken – ein möglichst ebenes Blätterdach ([Kap. 07](./07-training-und-pflanzenfuehrung.md)) hält alle Spitzen im selben produktiven DLI-Bereich.

> [!NOTE]
> Das sanfte Absenken des DLI in der **Späten Blüte** (`40–50` → `35–45 mol/m²/d`) zusammen mit etwas kühleren Temperaturen (`22–24 °C`) wirkt dem Ausgasen flüchtiger Monoterpene und hitzebedingtem Foxtailing entgegen. Dies lässt sich aus der Flüchtigkeit der Terpene und der allgemeinen Pflanzenphysiologie ableiten; direkte Studien an Kraut dazu sind bislang allerdings rar.

## Lichtstrategie für Photoperiodisch vs. Autoflower

Da sich der **DLI** aus PPFD und Lichtstunden errechnet, benötigen photoperiodisches Kraut und Autoflowers in der Blüte **deutlich unterschiedliche PPFD-Werte**:

- **Photoperiodisch (`18/6` Vegi → `12/12` Blüte):** Sobald die Lichtzeit von `18 Std.` auf `12 Std.` verkürzt wird, muss die PPFD spürbar ansteigen (`810–1.157 µmol/m²/s`; ohne CO₂ idealerweise `~850–1.000 µmol/m²/s`), damit in `12 Std.` trotzdem `35–50 mol/m²/d` DLI zusammenkommen. Die 12-stündige Dunkelphase muss dabei strikt lichtdicht bleiben – Pflanzen sind auch für grüne „Arbeitslampen“ nicht völlig blind (allenfalls kurzes, sehr schwaches Schmalband-Grün gilt im echten Notfall als relativ risikoarm; Status-LEDs, Treiber-Nachglimmen und `850 nm`-Kamera-Nachtsicht-LEDs müssen konsequent ausbleiben, vgl. [Kap. 01](./01-genetik-und-botanik.md)).
- **Autoflower (durchgehend `18/6` oder `20/4`):** Da die LED in der Blüte `50–67 %` länger pro Tag läuft, erreichen Autoflowers exakt denselben Spitzen-DLI (`40–50 mol/m²/d`) schon bei **deutlich moderaterer PPFD** (`617–772 µmol/m²/s` bei `18 Std.` bzw. `556–694 µmol/m²/s` bei `20 Std.`). Wer eine Autoflower `18–20 Std.` lang mit `1.000 µmol/m²/s` beleuchtet (`~65–72 mol/m²/d`), bleicht häufig das obere Blätterdach aus.
- **Warum `18/6` oder `20/4` bei Autoflowers meist sinnvoller ist als `24/0`:** Autoflowers *verkraften* zwar `24 Std.` Dauerlicht, aber `18/6` oder `20/4` ist im Alltag klar im Vorteil. Bei **gleicher Dimmstufe (PPFD)** sparst du direkt `17–25 %` Strom und rutschst nicht unnötig in zu hohe DLI-Werte mit Lichtbleiche. Selbst bei **gleichem DLI** (wo `24/0` niedriger gedimmt läuft und ähnlich viel Strom braucht – höchstens in sehr kalten Kellern als Wärmequelle interessant) gönnen `18/6` oder `20/4` Lampe und Netzteil eine tägliche Abkühlpause. Außerdem behält die Pflanze ihre natürliche Dunkelphase für den nächtlichen Stärkeabbau und -transport (Graf & Smith, 2011) – ohne praktischen Ertragsnachteil.

## Lichtsättigung, CO₂ & Liebigsches Minimumgesetz

Die Photosynthese folgt dem **Liebigschen Minimumgesetz**: Das Wachstum wird immer durch den knappsten Faktor begrenzt – sei es Licht, CO₂, Wasser, Nährstoffe oder Temperatur.

- **Umgebungs-CO₂ (`400–450 ppm`):** Die Photosynthese *eines einzelnen Blattes* steigt bis etwa `800–1.000 µmol/m²/s` nahezu linear an und flacht darüber ab (die Sättigung liegt je nach Sorte und Anpassung meist um `1.000–1.400 µmol/m²/s`). Der Gesamtertrag der Pflanze verhält sich jedoch anders: In kontrollierten Indoor-Versuchen unter `12/12` bei Umgebungs-CO₂ stiegen trockener Blütenertrag und Blütendichte linear bis `~1.800 µmol/m²/s` (`~437 ppm`; Rodriguez-Morrison et al., 2021a; proportional über `600–1.000 µmol/m²/s` bestätigt durch Llewellyn et al., 2022), weil zusätzliches Licht auch tiefer liegende, beschattete Blätter erreicht – die **Wirkstoff-Konzentration (`%`) blieb dabei unverändert**. Im Hobbyzelt setzen meist Hitze, VPD, Nährstoffe, Stromkosten oder die Sorte die praktische Grenze; ausgebleichte, nach oben eingerollte Spitzenblätter („Taco-Blätter“) sind ein klares Signal zum Dimmen.
- **CO₂-Anreicherung (`750–1.200 ppm` im geschlossenen Raum):** Erhöhtes CO₂ dämpft die Photorespiration, steigert Nettophotosynthese und Wassernutzungseffizienz deutlich (getestet bis `750 ppm`, mit Einzelblatt-Maximum bei `30 °C` und `1.500 µmol/m²/s`; Chandra et al., 2008) und erlaubt wärmere Luft am Blätterdach (`~27–29 °C`). Dadurch steigt die sinnvoll nutzbare PPFD-Grenze auf `1.100–1.400 µmol/m²/s` – vorausgesetzt, Temperatur, Bewässerung und EC werden gemeinsam angehoben. In einem dauerhaft belüfteten Hobbyzelt saugt die Abluft zugeführtes CO₂ hingegen sofort wieder ab.

## Licht richtig messen

- **Optimal:** Ein Vollspektrum-Quantum-PAR-Sensor (`µmol/m²/s`; bei LEDs mit starkem Fernrot-Anteil idealerweise ein ePAR-Sensor für `400–750 nm`).
- **Gute Budget-Option:** Ein kalibriertes Luxmeter oder ein Zigbee-/ESPHome-`illuminance`-Sensor, multipliziert mit einem zum Lampenspektrum passenden Umrechnungsfaktor (Thimijan & Heins, 1983). Weil Lux-Sensoren auf das menschliche Auge (`555 nm` Grün) geeicht sind und `660 nm`-Tiefrot kaum erfassen, hängt der Faktor vom Spektrum ab: Reine `3.500–4.000 K`-Weiß-LEDs liegen bei **`~0,0145–0,0155`**, moderne Vollspektrum-Weiß-LEDs **mit `660 nm`-Rotanteil** bei **`~0,017–0,019`** (KrautControl-Standard **`0,0185`**, also `40.000 lx ≈ 740 µmol/m²/s`, Genauigkeit grob `±10–20 %`; für rot-blaue „Blurple“-LEDs ungeeignet). Smartphone-PAR-Apps liefern eine brauchbare Grobeinschätzung, *wenn* das richtige Spektrum gewählt ist und der vorgeschriebene Papier-Diffusor sauber über der Frontkamera liegt.
- Immer waagerecht auf **Höhe des Blätterdachs** messen – sowohl mittig als auch in allen vier Ecken.

## Lichtzyklus & Photoperiode sicher verschieben

Gelegentlich muss die tägliche `lights_on_time` verschoben werden – etwa um die LED im Sommer in die kühleren Nachtstunden zu legen, die Nachtruhe einzuhalten oder sie an den eigenen Tagesablauf anzupassen. Das sichere Vorgehen hängt von der Phase ab:

- **Vegetations- & Autoflower-Phasen (`18/6` / `20/4`):** Pflanzen verkraften moderate Verschiebungen problemlos; kleine Schritte (`30–60 Min./Tag`) bringen Transpiration und Bewässerungsrhythmus nicht aus dem Takt.
- **Photoperiodische Blüte (`12/12`):** Die **ununterbrochene Dunkelphase** steuert die Blütenhormone. Eine Nacht in der Blüte darf niemals unter `12 Std.` verkürzt werden:
  - **Nach später verschieben** (z. B. `06:00 → 08:00`) verlängert die Nacht an jedem Übergangstag und ist biologisch unbedenklich.
  - Beim **Verschieben nach früher** (z. B. `06:00 → 04:00`) muss die **Lichtphase** am Übergangstag verkürzt werden (z. B. `11,5 Std.` Licht), damit die anschließende Dunkelphase volle `12 Std.` behält.
- **Direkte Änderung vs. sanfte Verschiebung:** Eine direkte Änderung von `lights_on_time` unter **Neu konfigurieren** oder von `photoperiod_hours_on` in einem aktiven Rezept greift sofort und kann eine laufende Dunkelphase unterbrechen. In der Blüte sollte daher bevorzugt schrittweise verschoben werden.

## So hilft KrautControl

- **Drei Licht-Modi:** Zur Auswahl stehen `manual_percent`, automatisches `phase_preset`-Dimmen (`35 %` → `100 %` → `95 %`) oder die begrenzte, sensorgeführte `ppfd_target`-Regelung mit verknüpftem Lichtsensor (inkl. Abschattungsschutz, falls ein Blatt den Sensor verdeckt).
- **Automatische `lx → PPFD`-Umrechnung, kalibrierte Schätzung & Live-DLI:** Jeder HA-`illuminance`-Sensor rechnet über den konfigurierbaren **Umrechnungsfaktor Lux zu PPFD** (Standard `0,0185`) automatisch in `µmol/m²/s` um und integriert daraus das tägliche Lichtintegral (`daily_light_integral`, `mol/m²/d`). Auch ohne dauerhaften Lichtsensor ermöglicht ein einmalig gemessener Wert unter **Kalibrierter 100-%-Blätterdach-PPFD (optional)** einen geschätzten Live-DLI-Sensor anhand der Dimmstufe.
- **Thermischer Schutz & Sonnenrampen:** Über `31 °C` dimmt `P1` das Licht linear herunter, ab `43 °C` greift eine verriegelte `P0`-Notabschaltung (Freigabe erst wieder unter `40 °C`, also `3 °C` Hysterese). Eine optionale `P3`-Hitze-Lichtdimmung (bis `20 %` Reduktion bei ausgeschöpfter Kühlung) sowie konfigurierbare 20-Minuten-Sonnenauf-/-untergangsrampen verhindern Klima- und Stomata-Schocks.
- **Dunkelphasen-Schutz & Nachglimm-Trennung:** Ein optionaler **Vorgeschalteter Lampen-Netzschalter** unterbindet Standby-Verbrauch und LED-Nachglimmen. Gleichzeitig sperrt der **Dunkelphasen-Störlichtschutz** in der photoperiodischen Blüte-Nacht Grow-Licht, **Inspektionslicht (10 Min.)** und Kamera-Snapshots und warnt sofort bei offener Tür oder unerwarteter Leistungsaufnahme.
- **Sanfter Licht-Shift & Phasenplan:** Über **Einstellungen → Licht & Photoperiode → Einschaltzeit schrittweise verschieben** (oder `kraut_control.shift_lights_on_time`) wandert `lights_on_time` schrittweise pro Zyklus (Standard `30 Min./Tag`, auch über Mitternacht), ohne dass die Dunkelphasen in der Blüte verkürzt werden; Sonnenuntergangsrampe und `P2`-Pre-Dark-Purge bleiben automatisch darauf abgestimmt. Optionale Soll-Tage pro Phase lassen sich auf der Karte **Durchgang & Wartung** planen (rein beratend – Phasen wechseln nie automatisch).

## Wissenschaftliche Quellen

- McCree, K. J. (1972). *The action spectrum, absorptance and quantum yield of photosynthesis in crop plants*. Agricultural Meteorology, 9, 191–216. DOI: [10.1016/0002-1571(71)90022-7](https://doi.org/10.1016/0002-1571%2871%2990022-7). *(Grundlegende Definition der photosynthetischen Quantenausbeute im PAR-Bereich `400–700 nm`.)*
- Faust, J. E., & Logan, J. (2018). *Daily Light Integral: A Research Review and High-Resolution Maps of the United States*. HortScience, 53(9), 1250–1257. DOI: [10.21273/hortsci13144-18](https://doi.org/10.21273/hortsci13144-18). *(DLI-Konzept und Steuerung der täglichen Photonendosis im Gartenbau.)*
- Kusuma, P., Pattison, P. M., & Bugbee, B. (2020). *From physics to fixtures to food: current and potential LED efficacy*. Horticulture Research, 7, 56. DOI: [10.1038/s41438-020-0283-7](https://doi.org/10.1038/s41438-020-0283-7). *(Systemeffizienz moderner weißer + `660 nm`-roter LEDs bis `~3,4 µmol/J`, inkl. Strom-, Wärme-, Optik- und `85–95 %`-Treiberwirkungsgrad.)*
- Westmoreland, F. M., Kusuma, P., & Bugbee, B. (2021). *Ca…is lighting: Decreasing blue photon fraction increases yield but efficacy is more important for cost effective production of ca…oids*. PLOS ONE, 16(3), e0248988. DOI: [10.1371/journal.pone.0248988](https://doi.org/10.1371/journal.pone.0248988). *(Ein höherer Blauanteil von `4 %` auf `20 %` hält Pflanzen kompakter, senkt den trockenen Blütenertrag aber um `~12 %` ohne Effekt auf die Wirkstoff-Konzentration.)*
- Terashima, I., Fujita, T., Inoue, T., Chow, W. S., & Oguchi, R. (2009). *Green Light Drives Leaf Photosynthesis More Efficiently than Red Light in Strong White Light: Revisiting the Enigmatic Question of Why Leaves are Green*. Plant and Cell Physiology, 50(4), 684–697. DOI: [10.1093/pcp/pcp034](https://doi.org/10.1093/pcp/pcp034). *(Tiefenwirkung von grünem Licht `500–600 nm` im Blatt-Mesophyll und im unteren Blätterdach.)*
- Zhen, S., & Bugbee, B. (2020). *Far-red photons have equivalent efficiency to traditional photosynthetic photons: Implications for redefining photosynthetically active radiation*. Plant, Cell & Environment, 43(5), 1259–1272. DOI: [10.1111/pce.13730](https://doi.org/10.1111/pce.13730). *(Erweitertes ePAR-Spektrum `400–750 nm` und synergistischer Fernrot-Effekt bis `~40 %` der PAR-Photonen bzw. `~30 %` Gesamtanteil.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021a). *Ca…is Yield, Potency, and Leaf Photosynthesis Respond Differently to Increasing Light Levels in an Indoor Environment*. Frontiers in Plant Science, 12, 646020. DOI: [10.3389/fpls.2021.646020](https://doi.org/10.3389/fpls.2021.646020). *(Die Blatt-Photosynthese sättigt deutlich unter `1.800 µmol/m²/s`, während der Blütenertrag bis dorthin linear ansteigt – bei unveränderter Wirkstoff-Konzentration.)*
- Rodriguez-Morrison, V., Llewellyn, D., & Zheng, Y. (2021b). *Ca…is Inflorescence Yield and Ca…oid Concentration Are Not Increased With Exposure to Short-Wavelength Ultraviolet-B Radiation*. Frontiers in Plant Science, 12, 725078. DOI: [10.3389/fpls.2021.725078](https://doi.org/10.3389/fpls.2021.725078). *(Kein Wirkstoff-Gewinn durch kurzwelliges UV-B, stattdessen Rückgang von Spitzenertrag und Blütenqualität.)*
- Llewellyn, D., Golem, S., Foley, E., Dinka, S., Jones, A. M. P., & Zheng, Y. (2022). *Indoor grown Ca…is yield increased proportionally with light intensity, but ultraviolet radiation did not affect yield or ca…oid content*. Frontiers in Plant Science, 13, 974018. DOI: [10.3389/fpls.2022.974018](https://doi.org/10.3389/fpls.2022.974018). *(Proportionaler Ertragszuwachs von `600` bis `1.000 µmol/m²/s`; weder UV-A noch UV-A + UV-B steigerten Ertrag oder Wirkstoffgehalt.)*
- Graf, A., & Smith, A. M. (2011). *Starch and the clock: the dark side of plant productivity*. Trends in Plant Science, 16(3), 169–175. DOI: [10.1016/j.tplants.2010.12.003](https://doi.org/10.1016/j.tplants.2010.12.003). *(Zirkadian regulierter nächtlicher Stärkeabbau und Kohlenstofftransport in der Dunkelphase.)*
- Chandra, S., Lata, H., Khan, I. A., & ElSohly, M. A. (2008). *Photosynthetic response of Ca…is sativa L. to variations in photosynthetic photon flux densities, temperature and CO2 conditions*. Physiology and Molecular Biology of Plants, 14(4), 299–306. DOI: [10.1007/s12298-008-0027-x](https://doi.org/10.1007/s12298-008-0027-x). *(Zusammenspiel von PPFD, erhöhter Temperatur und CO₂-Anreicherung auf Nettophotosynthese und Wassernutzungseffizienz.)*
- Thimijan, R. W., & Heins, R. D. (1983). *Photometric, Radiometric, and Quantum Light Units of Measure: A Review of Procedures for Interconversion*. HortScience, 18(6), 818–822. DOI: [10.21273/HORTSCI.18.6.818](https://doi.org/10.21273/HORTSCI.18.6.818). *(Spektralabhängigkeit von Lux-zu-PPFD-Umrechnungsfaktoren zwischen photometrischen und Quanten-Lichteinheiten.)*

---

[← 02 – Vermehrung, Stecklinge & Zucht](./02-vermehrung-stecklinge-und-zucht.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/03-light-and-photosynthesis.md) · [Weiter: 04 – Klima, VPD & Luftführung →](./04-klima-vpd-und-luftfuehrung.md)
