# 03 – Klima, VPD & Luftführung

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/03-climate-vpd-and-airflow.md) · [← 02 Licht](./02-licht-und-photosynthese.md) · [04 Substrate →](./04-substrate-und-wurzelzone.md)

**Lesezeit:** ~6 Min. · **Passende Tech-Doku:** [Phasen & VPD](../../PHASES_AND_VPD.md)

Temperatur und Luftfeuchtigkeit werden oft wie zwei unabhängige Werte betrachtet – für Pflanzen bilden sie jedoch ein einziges, physikalisch gekoppeltes System. Warme Luft kann deutlich mehr Wasserdampf aufnehmen als kalte Luft; deshalb fühlen sich `55 % rF` bei `25 °C` für ein Blatt völlig anders an als `55 % rF` bei `18 °C`. Wer **Blatt-VPD**, **Taupunkt** und die Luftführung zwischen Zelt und Lung Room – einschließlich der richtigen Lüfter- und Sensorposition – versteht, beugt Schimmel vor, stabilisiert die Nährstoffaufnahme und hält das Zelt leise, ohne dass Geräte gegeneinander arbeiten.

> [!TIP]
> **Kurzfassung (TL;DR)**
>
> - Der **Blatt-VPD (`kPa`)** beschreibt die tatsächliche Verdunstungskraft an den Spaltöffnungen – weitaus präziser als Temperatur oder Luftfeuchtigkeit isoliert betrachtet.
> - Transpirierende Blätter sind unter LEDs bei eingeschaltetem Licht meist **`1,0–2,0 °C` kühler als die Zeltluft** und gleichen sich nachts wieder an die Umgebungstemperatur an (`~0 °C` Differenz).
> - Der **Taupunktabstand** (`T_Blatt − T_Taupunkt`) ist der wichtigste Frühindikator für Schimmel: In der Blüte sollte er bei `≥ 3,0 °C` und in der späten Blüte bei `≥ 3,5 °C` liegen.
> - **Die Sensorposition zählt:** Den Haupt-Blätterdachsensor auf Höhe der obersten Pflanzenspitzen aufhängen und leicht vor direkter LED-Strahlung abschatten.

## Auf dieser Seite

- [Wie Temperatur, rF & absolute Feuchte zusammenhängen](#wie-temperatur-rf--absolute-feuchte-zusammenhängen)
- [Was ist Blatt-VPD und warum ist er entscheidend](#was-ist-blatt-vpd-und-warum-ist-er-entscheidend)
- [Blatttemperatur vs. Lufttemperatur](#blatttemperatur-vs-lufttemperatur)
- [Klima- & VPD-Zielwerte nach Phase](#klima---vpd-zielwerte-nach-phase)
- [Taupunkt, Nacht-Spikes & Schimmelprävention](#taupunkt-nacht-spikes--schimmelprävention)
- [Klima-Besonderheiten: Photoperiodisch vs. Autoflower](#klima-besonderheiten-photoperiodisch-vs-autoflower)
- [Luftwechsel, Lüfter- & Sensorpositionierung](#luftwechsel-lüfter---sensorpositionierung)
- [Umgang mit Warm-&-Trocken-Konflikten (Luftbefeuchter am Limit)](#umgang-mit-warm--trocken-konflikten-luftbefeuchter-am-limit)
- [So hilft KrautControl](#so-hilft-krautcontrol)
- [Wissenschaftliche Quellen](#wissenschaftliche-quellen)

## Wie Temperatur, rF & absolute Feuchte zusammenhängen

Luft verhält sich wie ein Schwamm, der mit steigender Temperatur größer wird:

- **Absolute Luftfeuchtigkeit (`g/m³`):** Die tatsächliche Wassermenge in Gramm pro Kubikmeter Luft.
- **Relative Luftfeuchtigkeit (`% rF`):** Wie stark dieser „Schwamm“ bei der aktuellen Temperatur bereits gesättigt ist.

Kühlt die Luft nach Licht-Aus ab, beansprucht exakt dieselbe Wassermenge (`g/m³`) plötzlich einen deutlich größeren Anteil der nun kleineren Aufnahmekapazität – die `% rF` steigt sprunghaft an, obwohl kein Tropfen neues Wasser ins Zelt gelangt ist. Umgekehrt senkt schon leichtes Erwärmen kalter Zuluft die `% rF` ganz ohne Luftentfeuchter.

## Was ist Blatt-VPD und warum ist er entscheidend

![Blatt-VPD-Karte und gekoppelter 3-Zonen-Luftaustausch (g/m³)](../../images/guide/ch03-vpd-coupled-climate.svg)

Ein steigender VPD erhöht den Verdunstungssog an den Spaltöffnungen (Stomata), bis diese sich zum Schutz vor Wasserstress schließen (Grossiord et al., 2020).

Das **Dampfdruckdefizit (VPD – Vapor Pressure Deficit)** beschreibt den Druckunterschied zwischen der wassergesättigten Luft im Blattinneren (`100 % rF` bei Blatttemperatur) und der Feuchtigkeit der umgebenden Zeltluft. Es wirkt als **Antrieb für den Transpirationsstrom**, der Wasser und gelöste Mineralien von den Wurzeln bis ins Blätterdach zieht:

- **Zu niedriger VPD (`< 0,4 kPa` Vegi / `< 0,8 kPa` Blüte):** Die Luft ist nahezu gesättigt. Die Transpiration stockt, der Kalziumtransport bricht ein (Rostflecken oder verkrüppelte neue Spitzen) und feuchte Oberflächen begünstigen Mehltau sowie *Botrytis* (Budrot).
- **Optimaler VPD (`0,8–1,2 kPa` Vegi, `1,2–1,6 kPa` Blüte):** Die Stomata bleiben weit geöffnet für eine hohe CO₂-Aufnahme, während Wasser und Nährstoffe gleichmäßig durch die Pflanze transportiert werden.
- **Zu hoher VPD (`> 1,6–1,8 kPa`):** Die Verdunstung übersteigt die Wasseraufnahme der Wurzeln. Die Stomata schließen sich zum Selbstschutz – die CO₂-Aufnahme stoppt, Blattränder rollen sich nach oben („Tacoing“) und Salze reichern sich im Substrat an, weil die Pflanze übermäßig viel Wasser zieht.

## Blatttemperatur vs. Lufttemperatur

Klassische NDL-/HPS-Lampen gaben viel Infrarot-Strahlungswärme ab, sodass Blätter oft *wärmer* als die Luft waren. Moderne LEDs erzeugen kaum Strahlungswärme – durch die Verdunstungskälte liegen transpirierende Blätter bei eingeschaltetem Licht typischerweise **`~1,5 °C` unter der Lufttemperatur** (Nelson & Bugbee, 2015).

Diese `1,5 °C` verschieben den VPD bereits um **`~0,25–0,35 kPa`**. Bei `25,0 °C` Lufttemperatur und `55 % rF` (Alduchov & Eskridge, 1996) ergibt sich:

- **Luft-VPD** = `1,42 kPa`
- **Blatt-VPD** (bei `23,5 °C` Blatttemperatur) = **`1,15 kPa`** – mitten im Zielbereich für Späte Vegi / Stretch.

Geht das Licht aus, schließen sich die Stomata, die Verdunstungskühlung endet und die Blatttemperatur gleicht sich wieder der Lufttemperatur an (`~0,0 °C` Offset).

## Klima- & VPD-Zielwerte nach Phase

| Phase | Tag-Lufttemp. | Nacht-Lufttemp. | Ziel-rF | Ziel-Blatt-VPD (Tag) | Min. Taupunktabstand |
| --- | --- | --- | --- | --- | --- |
| **Sämling / Steckling** | `24,0–25,0 °C` | `21,5–22,5 °C` | `65–68 %`* | `0,40–0,80 kPa` | `2,5 °C` |
| **Frühe Vegi** | `24,5–25,5 °C` | `21,0–22,0 °C` | `60–65 %` | `0,80–1,00 kPa` | `2,5 °C` |
| **Späte Vegi** | `24,5–25,5 °C` | `20,5–21,5 °C` | `55–60 %` | `0,90–1,20 kPa` | `2,5 °C` |
| **Stretch** | `24,0–25,0 °C` | `22,0–23,0 °C` | `52–58 %` | `1,00–1,30 kPa` | `3,0 °C` |
| **Frühe / mittlere Blüte** | `24,0–25,0 °C` | `20,0–21,0 °C` | `48–52 %` | `1,20–1,40 kPa` | `3,0 °C` |
| **Späte Blüte** | `22,0–24,0 °C` | `18,0–20,0 °C` | `42–48 %` | `1,30–1,60 kPa` | `3,5 °C` |

*\*Bis `65–72 %` unter einer Anzuchthaube oder ohne Aktivkohlefilter.*

**Tag-VPD vs. Nacht-Klima:** Das **Blatt-VPD-Zielband** dient vor allem dazu, die aktive Transpiration bei eingeschaltetem Licht zu steuern. Nachts sind die Stomata geschlossen – statt das Zelt künstlich aufzuheizen oder auf `< 30 % rF` herunterzutrocknen, um bei `18–20 °C` noch `1,4 kPa` zu erzwingen, haben in der Dunkelphase die **rF-Obergrenze und der Taupunktabstand** Vorrang zum Schutz vor Kondensation.

> [!IMPORTANT]
> **Aktivkohlefilter-Grenze (AKF):** Aktivkohle verliert oberhalb von **`68–70 % rF`** rapide an Filterwirkung, weil Wasserdampf die Mikroporen belegt (Rudisill et al., 1992). Mit montiertem AKF sollte die Abluft dauerhaft unter `68 % rF` bleiben – für feuchte Stecklinge empfiehlt sich eine kleine Anzuchthaube, statt das ganze Zelt stark zu befeuchten.

## Taupunkt, Nacht-Spikes & Schimmelprävention

Das höchste Schimmelrisiko im gesamten Durchgang entsteht **15–45 Minuten nach Licht-Aus**:

1. Die LED geht aus und die Temperatur fällt rasch um `3–6 °C`.
2. Die relative Luftfeuchtigkeit springt sofort um `15–25 %` nach oben.
3. Kühlt das Innere dichter Blüten bis auf den **Taupunkt** ab, bildet sich mikroskopisch feines Kondenswasser – ideale Bedingungen für *Botrytis cinerea*.

**Vier bewährte Maßnahmen gegen nächtliche Feuchtespitzen:**

- **In den letzten `2–3 Stunden` vor Licht-Aus nicht mehr gießen**, damit die Verdunstung vor Beginn der Dunkelphase abklingt.
- **Tag-Nacht-Temperaturabfall moderat halten (`2–4 °C`)** – im Stretch sogar nur `~2 °C`, was übermäßiges Höhenwachstum voraussichtlich dämpft (bei Zierpflanzen gut belegt, bei Kraut bislang kaum untersucht).
- **Im Hochsommer die Lichtphase in die Nacht legen** (`20:00–08:00` bei `12/12`): Kühle Nachtluft puffert die LED-Abwärme ab, während wärmere Tagesluft die Luftfeuchtigkeit in der Dunkelphase niedrig hält.
- **Den Lung Room konditionieren (`≤ 62 % rF`):** Den Umgebungsraum zu entfeuchten arbeitet deutlich gleichmäßiger und heizt das enge Zelt nicht unnötig auf.

## Klima-Besonderheiten: Photoperiodisch vs. Autoflower

Für beide Genetiken gelten in der Blüte **dieselben Blatt-VPD- und Schimmelgrenzen**, doch der unterschiedliche Tag-Nacht-Rhythmus verändert die Klimabelastung spürbar:

- **Autoflower-Blüte (`18/6` oder `20/4`):** Längere Lichtphasen bedeuten **mehr tägliche Abwärme und mehr verdunstetes Wasser**, das Abluft und Lung Room abführen müssen; dafür kühlt das Zelt in den kurzen `4–6 Std.` Dunkelheit weniger tief aus (und kurzes Öffnen löst keinen Störlicht-Stress aus).
- **Photoperiodische Blüte (`12/12`):** Zwölf volle Stunden Dunkelheit lassen Wände, Töpfe und dichte Blüten komplett auf Raumtemperatur abkühlen – deshalb sind **Pre-Darkness-Purge**, **Taupunktabstand (`≥ 3,0–3,5 °C`)** und eine nächtliche Entfeuchtung des Lung Rooms hier besonders wichtig.

## Luftwechsel, Lüfter- & Sensorpositionierung

Selbst leistungsstarke Technik erzeugt bei falscher Platzierung problematische Mikroklimata:

- **Zuluft unten, Abluft oben:** Warme, feuchte Luft steigt nach oben. Passive Zuluftöffnungen unten nutzen (mit Lichtfalle bzw. Schlauchbogen und feinem Staubnetz) und oben an der Decke über den AKF absaugen.
- **Leichter Unterdruck:** Die Zeltwände sollten sich leicht nach innen ziehen, sodass die gesamte Abluft durch den Aktivkohlefilter strömt und keine Gerüche über Reißverschlüsse entweichen.
- **Zweistufige Umluft:** Einen sanft schwenkenden Umluftventilator leicht *über* bzw. quer über das obere Blätterdach richten und in dichten Blütezelten einen zweiten, sanften Ventilator *unterhalb* des ausgelichteten Blätterdachs platzieren. Die Blätter sollten sich nur leicht bewegen – Ventilatoren niemals im Dauerstrahl direkt auf einzelne Triebe richten (Gefahr von Windbrand und gekrallten Blättern).
- **Saubere Sensorposition:** Sensoren nie auf nasse Erde oder direkt in den Abluftstrom legen. Die Haupt-**Blätterdach**-Sonde auf **Höhe der obersten Blüten** aufhängen – idealerweise mit einer kleinen weißen Kappe vor direkter LED-Strahlung geschützt, da sie sonst schnell `1–2 °C` zu viel anzeigt.
- **Multi-Sensor-Setups & Klimaschichtung:** Bei zwei oder mehr Sonden jeder physischen Sonde unter **Konfigurieren → Sensorpositionierung** ihre Rolle zuweisen: **Blätterdach** (Hauptregelung für Blatt-VPD und Übertemperaturschutz), **Oben** (nahe Lampe/Abluft – erkennt Hitzestau, ohne den Blätterdach-VPD zu verzerren), **Unten** (unter dem Blätterdach / nahe Substrat – erkennt kühle, feuchte Schimmelnester), **Controller-Sonde** oder **Nur Überwachung** (reine Anzeige im Diagramm ohne Einfluss auf Regelung oder Alarme). Ein dauerhafter vertikaler Unterschied von über `3 °C` oder `10 % rF` zwischen oben und unten deutet auf schwache Durchmischung hin – in diesem Fall die Umluft sanft über das Blätterdach ausrichten und KrautControls `P3`-Schichtungs-Boost arbeiten lassen.

## Umgang mit Warm-&-Trocken-Konflikten (Luftbefeuchter am Limit)

In beheizten Wohnräumen oder bei trockenem Sommerwetter entsteht im beleuchteten Zelt häufig ein Zielkonflikt: **Die Temperatur liegt leicht über dem Zielband, gleichzeitig ist die rF zu niedrig (hoher Blatt-VPD)** und der Luftbefeuchter läuft bereits am Anschlag. Dreht die Zelt-Abluft nun auf `100 %`, zieht sie noch trockenere Raumluft nach und saugt die befeuchtete Luft schneller wieder ab, als der Luftbefeuchter nachliefern kann.

**Bewährte Maßnahmen an der Ursache:**

- **Den Lung Room befeuchten statt gegen die Abluft zu arbeiten:** Ein ausreichend dimensionierter Luftbefeuchter im Umgebungsraum erhöht die absolute Feuchte (`g/m³`) der Zuluft, sodass jeder Luftwechsel das Zelt näher ans VPD-Ziel bringt.
- **Wärmeeintrag im Zelt senken:** Abnehmbare LED-Netzteile außerhalb des Zeltes montieren, die Lichtphase in kühlere Nachtstunden legen oder die maximale Lichtintensität in extrem trockenen Phasen minimal reduzieren.
- **LED-Temperaturspielraum nutzen:** Unter modernen LEDs (kühlere Blattoberfläche als bei NDL) ermöglicht ein um `+1,0 bis +1,5 °C` erhöhter **Tagtemperatur-Offset** oft eine ruhige Abluft und einen stabilen Blatt-VPD ohne Wachstumseinbußen.

## So hilft KrautControl

- **Dynamischer Tag-/Nacht-Blatt-VPD:** Führt den Blatt-Offset weich über 15 Minuten zwischen `−1,5 °C` (Tag) und `0,0 °C` (Nacht) – oder bindet ein echtes IR-Blattthermometer mit `±5 °C`-Sicherheitsbegrenzung ein – und regelt die Dunkelphase anhand von rF und Taupunktabstand, sobald sich die Stomata schließen.
- **Gekoppelte 3-Zonen-Psychrometrie & Konflikt-Balance:** Vergleicht die absolute Feuchte (`g/m³`) zwischen **Zelt ↔ Lung Room ↔ Außenluft**, verhindert PI-Windup an physikalischen Grenzen, balanciert `P3`-Abluft und Raumlüftung bei Kühl-/Feuchte-Konflikten automatisch aus (bei striktem Vorrang von `P1`-Übertemperaturschutz und Schimmelgrenzen) und zeigt aktive Kompromisse direkt auf den Status-Karten an.
- **Pre-Darkness-Purge & Schimmelwächter:** Führt überschüssige Feuchtigkeit kurz vor Licht-Aus gezielt ab, schützt den AKF bei `68 % rF` und warnt per `condensation_risk` sowie `lung_room_mold_risk` rechtzeitig vor Kondensation am Taupunkt.
- **Abgestufte Umluft & optionale Windvariation:** Steuert Umluftventilatoren nach einer klaren Hierarchie – Trocknungs-Obergrenze (`25 %` gegen Case-Hardening), `P1`-Schimmel-/Hitze-Override, `P3`-Feuchte-/Hitze-Boost, proportionaler `P3`-Schichtungs-Boost (`+15 bis +30 Prozentpunkte` in `5 %`-Schritten bei Multi-Sensor `ΔT > 3 °C` oder `ΔrF > 10 %`) sowie Grundumluft mit optionalem Schalter **Umluft-Windvariation** (`+0 bis +15 %` über Grundstufe, deterministische `6-Minuten`-Welle nur für regelbare/gestufte Ventilatoren; reine Ein-/Aus-Schaltsteckdosen bleiben zum Relaisschutz konstant) – samt Angabe des aktuellen Regelgrunds und Begrenzungs-Chips in der Karte **Geregelte Geräte**.

## Wissenschaftliche Quellen

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450(1996)035%3C0601:IMFAOS%3E2.0.CO;2). *(Exakte Magnus-Koeffizienten der Psychrometrie-Engine in KrautControl.)*
- Grossiord, C., Buckley, T. N., Cernusak, L. A., Novick, K. A., Poulter, B., Siegwolf, R. T. W., Sperry, J. S., & McDowell, N. G. (2020). *Plant responses to rising vapor pressure deficit*. New Phytologist, 226(6), 1550–1566. DOI: [10.1111/nph.16485](https://doi.org/10.1111/nph.16485). *(Stomata-Regulation, Transpirationsstrom und Trockenstress über verschiedene VPD-Bereiche.)*
- Nelson, J. A., & Bugbee, B. (2015). *Analysis of Environmental Effects on Leaf Temperature under Sunlight, High Pressure Sodium and Light Emitting Diodes*. PLOS ONE, 10(10), e0138930. DOI: [10.1371/journal.pone.0138930](https://doi.org/10.1371/journal.pone.0138930). *(Warum Blätter unter LEDs typischerweise kühler als die Umgebungsluft bleiben.)*
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of hydrocarbons and water on BPL activated carbon*. Industrial & Engineering Chemistry Research, 31(4), 1122–1130. DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022). *(Feuchte-Sättigungsgrenze von Aktivkohlefiltern oberhalb von ca. `68 % rF`.)*

---

[← 02 – Licht & Photosynthese](./02-licht-und-photosynthese.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/03-climate-vpd-and-airflow.md) · [Weiter: 04 – Substrate & Wurzelzone →](./04-substrate-und-wurzelzone.md)
