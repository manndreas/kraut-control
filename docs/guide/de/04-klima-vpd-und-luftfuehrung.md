# 04 – Klima, VPD & Luftführung

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/04-climate-vpd-and-airflow.md) · [← 03 Licht](./03-licht-und-photosynthese.md) · [05 Substrate →](./05-substrate-und-wurzelzone.md)

**Lesezeit:** ~7 Min. · **Passende Tech-Doku:** [Phasen & VPD](../../PHASES_AND_VPD.md)

Temperatur und Luftfeuchtigkeit werden oft wie zwei unabhängige Werte betrachtet – für Pflanzen bilden sie jedoch ein einziges, physikalisch gekoppeltes System. Warme Luft kann deutlich mehr Wasserdampf aufnehmen als kalte Luft; deshalb fühlen sich `55 % rF` bei `25 °C` für ein Blatt völlig anders an als `55 % rF` bei `18 °C`. Wer **Blatt-VPD**, **Taupunkt**, **Grenzschicht** und die Luftführung zwischen Zelt und Lung Room – einschließlich der richtigen Lüfter- und Sensorposition – versteht, beugt Schimmel vor, stabilisiert die Nährstoffaufnahme und hält das Zelt leise, ohne dass Geräte gegeneinander arbeiten.

> [!TIP]
> **Kurz & einfach zusammengefasst**
>
> - **Temperatur und Luftfeuchte gehören zusammen:** Der **Blatt-VPD** zeigt in einer Zahl, wie stark die Zeltluft Wasser aus den Blättern zieht – viel genauer als Temperatur oder `% rF` allein.
> - **Blätter unter LEDs sind tagsüber etwas kühler:** Gut gewässerte Blätter liegen bei Licht meist `1,0–2,0 °C` unter der Lufttemperatur und gleichen sich nachts wieder an.
> - **Schimmel entsteht vor allem direkt nach Licht-Aus:** Wenn das Zelt abkühlt, schnellt die Luftfeuchte hoch – deshalb in der Blüte mindestens `3,0 °C` (Spätblüte `≥ 3,5 °C`) Abstand zum Taupunkt halten und `2–3 Std.` vor Licht-Aus nicht mehr gießen.
> - **Aktivkohlefilter trocken halten:** Ab `60 % rF` verschleißt Aktivkohle deutlich schneller – mit montiertem Filter die Abluft dauerhaft unter `68 % rF` halten.
> - **Sanfte Umluft & richtige Sensorposition:** Blätter sollen sich leicht wiegen (kein Dauer-Orkan); der Hauptsensor hängt auf Höhe der obersten Spitzen, leicht vor direktem LED-Licht geschützt.

## Auf dieser Seite

- [Wie Temperatur, rF & absolute Feuchte zusammenhängen](#wie-temperatur-rf--absolute-feuchte-zusammenhängen)
- [Was ist Blatt-VPD und warum ist er entscheidend](#was-ist-blatt-vpd-und-warum-ist-er-entscheidend)
- [Blatttemperatur vs. Lufttemperatur](#blatttemperatur-vs-lufttemperatur)
- [Klima- & VPD-Zielwerte nach Phase](#klima---vpd-zielwerte-nach-phase)
- [Taupunkt, Nacht-Spikes & Schimmelprävention](#taupunkt-nacht-spikes--schimmelprävention)
- [Klima-Besonderheiten: Photoperiodisch vs. Autoflower](#klima-besonderheiten-photoperiodisch-vs-autoflower)
- [Luftwechsel, Grenzschicht, Lüfter- & Sensorpositionierung](#luftwechsel-grenzschicht-lüfter---sensorpositionierung)
- [Umgang mit Warm-&-Trocken-Konflikten (Luftbefeuchter am Limit)](#umgang-mit-warm--trocken-konflikten-luftbefeuchter-am-limit)
- [So hilft KrautControl](#so-hilft-krautcontrol)
- [Wissenschaftliche Quellen](#wissenschaftliche-quellen)

## Wie Temperatur, rF & absolute Feuchte zusammenhängen

Luft verhält sich wie ein Schwamm, der mit steigender Temperatur größer wird:

- **Absolute Luftfeuchtigkeit (`g/m³`):** Die tatsächliche Wassermenge in Gramm pro Kubikmeter Luft – unabhängig von der Temperatur.
- **Relative Luftfeuchtigkeit (`% rF`):** Wie stark dieser „Schwamm“ bei der aktuellen Temperatur bereits gesättigt ist.

Ein konkretes Rechenbeispiel macht den Unterschied sofort greifbar (Alduchov & Eskridge, 1996): Zeltluft bei `25,0 °C` und `55 % rF` enthält **`12,6 g/m³`** Wasserdampf. Kühlt genau diese Luft nach Licht-Aus um `6 °C` auf `19,0 °C` ab, steigt die relative Luftfeuchte sofort auf **`77,7 % rF`**, obwohl kein Tropfen neues Wasser ins Zelt gelangt ist. Umgekehrt wirkt kühlere Lung-Room-Luft bei `20,0 °C` und `60 % rF` auf dem Hygrometer zwar „feuchter“, enthält aber nur **`10,3 g/m³`** – wird sie ins wärmere Zelt gesaugt, **entfeuchtet** sie das Zelt aktiv um `2,3 g/m³` ganz ohne Luftentfeuchter. Deshalb entscheidet bei jedem Luftaustausch immer die **absolute Feuchte (`g/m³`)**, niemals die `% rF` allein.

## Was ist Blatt-VPD und warum ist er entscheidend

![Blatt-VPD-Karte und gekoppelter 3-Zonen-Luftaustausch (g/m³)](../../images/guide/ch04-vpd-coupled-climate-de.svg)

Ein steigender VPD erhöht den Verdunstungssog an den Spaltöffnungen (Stomata), bis diese sich zum Schutz vor Wasserstress schließen (Grossiord et al., 2020).

Das **Dampfdruckdefizit (VPD – Vapor Pressure Deficit)** beschreibt den Druckunterschied zwischen der wassergesättigten Luft im Blattinneren (`100 % rF` bei Blatttemperatur) und dem Wasserdampf der umgebenden Zeltluft. Es wirkt als **Antrieb für den Transpirationsstrom**, der Wasser und gelöste Mineralien von den Wurzeln bis ins Blätterdach zieht:

- **Zu niedriger VPD (`< 0,4 kPa` Sämling / `< 0,8 kPa` Vegi / `< 1,0 kPa` Blüte):** Die Luft ist fast gesättigt, sodass kaum Wasser verdunstet. Weil Kalzium (`Ca²⁺`) fast nur passiv mit dem Wasserstrom nach oben wandert (im Xylem) und nicht aus älteren Blättern umgelagert werden kann (kein Phloem-Transport), entstehen trotz gut versorgtem Substrat rasch Kalzium-Mangelsymptome wie Rostflecken oder verkrüppelte neue Triebspitzen (White & Broadley, 2003). Zugleich begünstigen feuchte Oberflächen Mehltau sowie *Botrytis* (Budrot). In einem kontrollierten Blüteversuch an Kraut verzögerte dauerhaft zu hohe Luftfeuchte (`78–98 % rF`, VPD `0,25–0,62 kPa`) die Blütenentwicklung um rund drei Wochen und senkte Blütenbiomasse sowie Wirkstoffgehalte massiv (Corredor-Perilla et al., 2025).
- **Optimaler VPD (`0,4–0,8 kPa` Sämling/Steckling, `0,8–1,2 kPa` Vegi, `1,2–1,6 kPa` Blüte):** Die Stomata bleiben weit geöffnet für eine hohe CO₂-Aufnahme, während Wasser und Nährstoffe gleichmäßig durch die Pflanze transportiert werden.
- **Zu hoher VPD (`> 1,6–1,8 kPa`):** Der Verdunstungssog übersteigt die Wassernachlieferung der Wurzeln. Die Stomata schließen sich zunehmend zum Schutz vor hydraulischem Stress (Grossiord et al., 2020) – die CO₂-Aufnahme bricht ein, Blattränder rollen sich nach oben („Tacoing“) und der hohe Wasserentzug im Verhältnis zur Nährstoffaufnahme reichert Salze im Substrat an.

## Blatttemperatur vs. Lufttemperatur

Klassische NDL-/HPS-Lampen strahlen viel Infrarot-Wärme direkt nach unten auf die Blätter ab. Moderne LEDs geben ihre Abwärme dagegen überwiegend nach oben über Kühlkörper und Netzteile an die Luft ab (Konvektion). Deshalb bleiben Blätter unter LEDs bei gleicher Lichtintensität rund **`1,3 °C` kühler** als unter NDL (Nelson & Bugbee, 2015).

Noch wichtiger als die Lampenart ist jedoch die **Verdunstungskühlung durch aktive Transpiration** (Nelson & Bugbee, 2015): Gut gewässerte, aktiv transpirierende Blätter unter LEDs liegen bei Licht meist **`1,0–2,0 °C` unter der Lufttemperatur** (Standardwert in KrautControl: **`−1,5 °C`**). Bei Wasserstress oder stehender Luft lässt diese Kühlung nach – dann erwärmen sich selbst LED-Blätter wieder auf oder sogar über Lufttemperatur. Eine kurze Stichprobe mit einem einfachen Hand-IR-Thermometer zeigt schnell den realen Wert im eigenen Zelt.

Bei typischen `24–26 °C` am Blätterdach verschieben diese `1,5 °C` den VPD bereits um **`~0,25–0,30 kPa`**. Bei `25,0 °C` Lufttemperatur und `55 % rF` (Alduchov & Eskridge, 1996) ergibt sich:

- **Luft-VPD** = `1,42 kPa`
- **Blatt-VPD** (bei `23,5 °C` Blatttemperatur) = **`1,15 kPa`** (`0,27 kPa` niedriger – mitten im Zielbereich für Späte Vegi / Stretch, während der Luft-VPD fälschlich wie Blüte wirkt).

Geht das Licht aus, schließen sich die Stomata, die Verdunstungskühlung endet und die Blatttemperatur gleicht sich wieder der Lufttemperatur an (`~0,0 °C` Offset).

## Klima- & VPD-Zielwerte nach Phase

| Phase | Tag-Lufttemp. | Nacht-Lufttemp. | Ziel-rF | Max. rF (hart) | Ziel-Blatt-VPD (Tag) | Min. Taupunktabstand |
| --- | --- | --- | --- | --- | --- | --- |
| **Anzucht / Stecklinge** | `24,5–26,0 °C` | `22,0–23,5 °C` | `68 %`* | `68 %`* | `0,30–0,60 kPa` | `1,5 °C` |
| **Sämling / Steckling** | `24,0–25,0 °C` | `21,5–22,5 °C` | `65–68 %`* | `68 %`* | `0,40–0,80 kPa` | `2,5 °C` |
| **Frühe Vegi** | `24,5–25,5 °C` | `21,0–22,0 °C` | `60–65 %` | `68 %` | `0,80–1,00 kPa` | `2,5 °C` |
| **Späte Vegi** | `24,5–25,5 °C` | `20,5–21,5 °C` | `55–60 %` | `65 %` | `0,90–1,20 kPa` | `2,5 °C` |
| **Stretch** | `24,0–25,0 °C` | `22,0–23,0 °C` | `52–58 %` | `62 %` | `1,00–1,30 kPa` | `3,0 °C` |
| **Frühe / mittlere Blüte** | `24,0–25,0 °C` | `20,0–21,0 °C` | `48–52 %` | `58 %` | `1,20–1,40 kPa` | `3,0 °C` |
| **Späte Blüte** | `22,0–24,0 °C` | `18,0–20,0 °C` | `42–48 %` | `52 %` | `1,30–1,60 kPa` | `3,5 °C` |

*\*Mit Anzuchthaube oder ohne Aktivkohlefilter: Ziel-rF `75–85 %` (`max. 88 %`) in Anzucht / Stecklinge und `65–72 %` (`max. 75 %`) in Sämling / Steckling. Die Nach-Ernte-Ziele für **Trocknung** (`18,0–20,0 °C`, `55–60 % rF`, `max. 62 %`, `0,75–1,05 kPa` Luft-VPD, `≥ 3,0 °C` Abstand) und **Curing** (`17,0–21,0 °C`, `58–62 % rF`, `max. 64 %`) finden sich in [Kapitel 09](./09-ernte-trocknung-und-curing.md).*

**Tag-VPD vs. Nacht-Klima:** Das **Blatt-VPD-Zielband** dient vor allem dazu, die aktive Transpiration bei eingeschaltetem Licht zu steuern. Nachts sind die Stomata geschlossen – statt das Zelt künstlich aufzuheizen oder auf `< 30–35 % rF` herunterzutrocknen, um bei `18–20 °C` noch `1,4–1,6 kPa` zu erzwingen, haben in der Dunkelphase die **rF-Obergrenze und der Taupunktabstand** Vorrang zum Schutz vor Kondensation.

> [!IMPORTANT]
> **Aktivkohlefilter-Grenze (AKF):** Schon oberhalb von rund **`60 % rF`** konkurriert Wasserdampf zunehmend mit organischen Geruchsstoffen um die Mikroporen der Aktivkohle und beschleunigt den Verschleiß; oberhalb von **`68–70 % rF`** bricht die Filterleistung durch Porenfüllung rapide ein (Rudisill et al., 1992). Mit montiertem AKF sollte die Abluft dauerhaft unter `68 % rF` bleiben – für feuchte Stecklinge empfiehlt sich eine kleine, belüftete Anzuchthaube, statt das ganze Zelt stark zu befeuchten.

## Taupunkt, Nacht-Spikes & Schimmelprävention

Das höchste Schimmelrisiko im gesamten Durchgang entsteht **`15–45 Min.` nach Licht-Aus**:

1. Die LED geht aus und die Temperatur fällt rasch um `3–6 °C`.
2. Bei konstanter absoluter Feuchte springt die relative Luftfeuchtigkeit sofort um **`10–25 Prozentpunkte`** nach oben.
3. Im Inneren dichter Blüten staut sich zudem noch Restfeuchte aus der Transpiration; nähert sich das abkühlende Blüteninnere dem **Taupunkt**, entsteht mikroskopisch feines Kondenswasser – und genau freies Oberflächenwasser oder eine Mikrofeuchte von `> 90–95 % rF` brauchen *Botrytis-cinerea*-Sporen, um rasch auszukeimen und Blütenfäule (Budrot) auszulösen (Williamson et al., 2007; Punja & Ni, 2021). Deshalb ist ein Sicherheitsabstand am Sensor (`≥ 3,0 °C` Blüte, `≥ 3,5 °C` Spätblüte) nötig, lange bevor das Hygrometer im Zelt `100 % rF` anzeigt.

**Vier bewährte Maßnahmen gegen nächtliche Feuchtespitzen:**

- **In den letzten `2–3 Std.` vor Licht-Aus nicht mehr gießen**, damit die Verdunstung aus Substrat und Laub vor Beginn der Dunkelphase abklingt.
- **Tag-Nacht-Temperaturabfall (DIF = `T_Tag − T_Nacht`) moderat halten (`2–4 °C`)** – im Stretch sogar nur `~2 °C` DIF: Ein kleiner oder ausgeglichener DIF dämpft bei vielen Zierpflanzen das Internodien-Längenwachstum zuverlässig (Erwin et al., 1989); bei Kraut ist dieser Streck-Effekt bislang erst wenig untersucht, ein geringer Stretch-DIF verhindert aber in jedem Fall starke Nacht-rF-Spitzen.
- **Im Hochsommer die Lichtphase in die Nacht legen** (`20:00–08:00` bei `12/12`): Kühle Nachtluft puffert die LED-Abwärme ab, während wärmere Tagesluft die Luftfeuchtigkeit in der Dunkelphase niedrig hält.
- **Den Lung Room konditionieren (`≤ 62 % rF`):** Den Umgebungsraum zu entfeuchten senkt die `g/m³` der Zuluft deutlich gleichmäßiger und heizt das enge Zelt nicht zusätzlich mit Kompressor-Abwärme auf.

## Klima-Besonderheiten: Photoperiodisch vs. Autoflower

Für beide Genetiken gelten in der Blüte **dieselben Blatt-VPD-, Umluft- und Schimmelgrenzen**, doch der unterschiedliche Tag-Nacht-Rhythmus verändert die Klimabelastung spürbar:

- **Autoflower-Blüte (`18/6` oder `20/4`):** Die Pflanzen transpirieren **`18–20 Std.` pro Tag** – dadurch gelangt mehr täglicher Wasserdampf in den Lung Room (und ohne DLI-angepasstes Dimmen auch mehr tägliche Abwärme; siehe [Kapitel 03](./03-licht-und-photosynthese.md)) –, während das Zelt in den kurzen `4–6 Std.` Dunkelheit weniger tief auskühlt (und kurzes Öffnen keinen Störlicht-Stress auslöst).
- **Photoperiodische Blüte (`12/12`):** Zwölf volle Stunden Dunkelheit lassen Wände, Töpfe und dichte Blüten komplett auf Raumtemperatur abkühlen – deshalb sind **Pre-Darkness-Purge**, **Taupunktabstand (`≥ 3,0–3,5 °C`)** und eine nächtliche Entfeuchtung des Lung Rooms hier besonders wichtig.

## Luftwechsel, Grenzschicht, Lüfter- & Sensorpositionierung

Selbst leistungsstarke Technik erzeugt bei falscher Platzierung problematische Mikroklimata:

- **Zuluft unten, Abluft oben & kein Luftkurzschluss:** Warme, feuchte Luft steigt nach oben. Passive Zuluftöffnungen unten nutzen (mit Lichtfalle bzw. Schlauchbogen und feinem Staubnetz) und oben an der Decke über den AKF absaugen (Dimensionierung `1–2×` Zeltvolumen/Min. siehe [Kapitel 00](./00-planung-und-setup-basics.md)). Die feuchte Abluft immer von der Zuluft wegführen, damit sie nicht direkt wieder angesaugt wird.
- **Leichter Unterdruck:** Die Zeltwände sollten sich leicht nach innen ziehen, sodass die gesamte Abluft durch den Aktivkohlefilter strömt und keine Gerüche über Reißverschlüsse entweichen.
- **Blatt-Grenzschicht & zweistufige Umluft (`~0,3–0,5 m/s`):** Jedes Blatt ist von einer dünnen **Grenzschicht** aus feuchter, CO₂-armer stehender Luft umgeben. Schon eine sanfte Luftbewegung von **`~0,3–0,5 m/s`** über das Blätterdach durchbricht diese Grenzschicht, steigert Nettophotosynthese (die ab `ca. 0,5 m/s` ein Plateau erreicht) und Transpiration deutlich und verhindert feuchte Schimmelnester im Inneren dichter Blüten (Kitaya et al., 2003). Dafür einen sanft schwenkenden Umluftventilator leicht *über* bzw. quer über das obere Blätterdach richten und in dichten Blütezelten einen zweiten, sanften Ventilator *unterhalb* des ausgelichteten Blätterdachs platzieren. Die Blätter sollten sich nur sanft bewegen – Ventilatoren niemals im Dauerstrahl direkt auf einzelne Triebe richten (Gefahr von Windbrand und gekrallten Blättern).
- **Lung-Room-Lüftung (Direktabluft vs. WRG vs. ERV):** Wird der Aufstellraum über eine kontrollierte Wohnraumlüftung (**KWL**) belüftet, bestimmt der Wärmetauscher die Entfeuchtungsleistung: **Direktabluft** tauscht Wärme und Feuchte vollständig mit der Außenluft; ein **Wärmetauscher mit Wärmerückgewinnung (WRG / HRV)** (`~88 %` Wärme-, `0 %` Feuchterückgewinnung) nutzt trockene Winterluft zum Entfeuchten, ohne den Raum auszukühlen; ein **Enthalpiewärmetauscher (ERV)** (`~82 %` Wärme-, `~58 %` Feuchterückgewinnung) bewahrt im Winter Feuchte, reduziert aber im Sommer die Entfeuchtungsleistung, sodass ein Raum-Luftentfeuchter früher unterstützen muss. *(In Räumen mit offenen Kaminen oder raumluftabhängigen Gasthermen niemals Unterdruck-Abluft aktivieren.)*
- **Saubere Sensorposition & Pflege:** Sensoren nie auf nasse Erde, in den direkten Abluftstrom oder in den Nebel eines Ultraschall-Luftbefeuchters legen (Wassertröpfchen und Kalkstaub verfälschen kapazitive rF-Sensoren). Die Haupt-**Blätterdach**-Sonde auf **Höhe der obersten Blüten** aufhängen – idealerweise mit einer kleinen weißen Kappe vor direkter LED-Strahlung geschützt, da sie sonst schnell `1–2 °C` zu viel anzeigt. Mehrere Sonden vor der Montage kurz nebeneinanderlegen, um eventuelle Werkstoleranzen zu erkennen.
- **Multi-Sensor-Setups & Klimaschichtung:** Bei zwei oder mehr Sonden weist du jeder Sonde unter **Konfigurieren → Sensorpositionierung** ihre Rolle zu:
  - **Blätterdach:** Hauptregelung für Blatt-VPD und Übertemperaturschutz.
  - **Oben** (nahe Lampe/Abluft): Erkennt Hitzestau und vertikale Schichtung, ohne das thermische Dimmen fehlzulösen – am besten mit der Fusion **Blätterdach-Priorität** kombinieren, damit die `3×`-Gewichtung des Blätterdachs den Blatt-VPD vor Lampenwärme schützt.
  - **Unten** (unter dem Blätterdach / nahe Substrat): Fließt gemeinsam mit **Blätterdach** in den Worst-Case-Schimmelschutz ein und erkennt kühle, feuchte Schimmelnester.
  - **Controller-Sonde** oder **Nur Überwachung:** Reine Anzeige im Diagramm ohne Einfluss auf Regelung oder Alarme.
  Ein dauerhafter Unterschied von über `3,0 °C` oder `10 % rF` zwischen oben und unten zeigt schwache Luftdurchmischung an – die Umluft sanft über das Blätterdach ausrichten und KrautControls `P3`-Schichtungs-Boost arbeiten lassen.

## Umgang mit Warm-&-Trocken-Konflikten (Luftbefeuchter am Limit)

In beheizten Wohnräumen oder bei trockenem Sommerwetter entsteht im beleuchteten Zelt häufig ein Zielkonflikt: **Die Temperatur liegt leicht über dem Zielband, gleichzeitig ist die rF zu niedrig (hoher Blatt-VPD)** und der Luftbefeuchter läuft bereits am Anschlag. Dreht die Zelt-Abluft nun auf `100 %`, zieht sie noch trockenere Raumluft (niedrigere `g/m³`) nach und saugt die befeuchtete Luft schneller wieder ab, als der Luftbefeuchter nachliefern kann.

**Bewährte Maßnahmen an der Ursache:**

- **Den Lung Room befeuchten statt gegen die Abluft zu arbeiten:** Ein ausreichend dimensionierter Luftbefeuchter im Umgebungsraum erhöht die absolute Feuchte (`g/m³`) der Zuluft, sodass jeder Luftwechsel das Zelt näher ans VPD-Ziel bringt *(bei Ultraschall-Befeuchtern Osmose- oder destilliertes Wasser nutzen – oder Verdunster wählen –, damit Kalkstaub weder AKF-Vorfilter noch Feuchtesensoren zusetzt)*.
- **Wärmeeintrag im Zelt senken:** Abnehmbare LED-Netzteile außerhalb des Zeltes montieren, die Lichtphase in kühlere Nachtstunden legen oder in extrem trockenen Phasen die maximale Lichtintensität (bzw. das optionale hitzebegrenzte Dimmen) leicht reduzieren.
- **LED-Temperaturspielraum nutzen:** Unter modernen LEDs ermöglicht ein um `+1,0` bis `+1,5 °C` erhöhter **Tagtemperatur-Offset** oft eine ruhige Abluft und einen stabilen Blatt-VPD ohne Wachstumseinbußen.

## So hilft KrautControl

- **Dynamischer Tag-/Nacht-Blatt-VPD:** Führt den Blatt-Offset weich über `15 Min.` zwischen `−1,5 °C` (Tag) und `0,0 °C` (Nacht) – oder bindet ein echtes IR-Blattthermometer mit `±5,0 °C`-Sicherheitsbegrenzung ein – und regelt die Dunkelphase anhand von rF-Zielband, rF-Obergrenze und Taupunktabstand, sobald sich die Stomata schließen.
- **Gekoppelte 3-Zonen-Psychrometrie & Konflikt-Balance:** Vergleicht die absolute Feuchte (`g/m³`) zwischen **Zelt ↔ Lung Room ↔ Außenluft** (inkl. WRG-/ERV-Wärmetauscher- und Sommerbypass-Modell), verhindert PI-Windup an physikalischen Grenzen, balanciert `P3`-Abluft und Raumlüftung bei Kühl-/Feuchte- oder Entfeuchtungs-/Wärme- bzw. Kältekonflikten automatisch aus (bei striktem Vorrang von `P0`/`P1`-Übertemperaturschutz und Schimmelgrenzen) und zeigt aktive Kompromisse direkt auf den Status-Karten an.
- **Psychrometrischer Pre-Darkness-Purge & Schimmelwächter:** Berechnet in den letzten `20 Min.` vor Licht-Aus die erwartete Nacht-rF bei konstanter absoluter Feuchte (`g/m³`) voraus, pausiert bei drohender Überschreitung das Befeuchten und spült mit trockenerer Zuluft proportional vor (bis `70 %` Abluft), schützt den AKF bei `68 % rF` (samt quadratischem Verschleißmodell ab `60 % rF`) und warnt per `condensation_risk` (**Kondensations- / Schimmelrisiko**) sowie `lung_room_mold_risk` rechtzeitig vor Kondensation am Taupunkt.
- **Abgestufte Umluft & optionale Windvariation:** Umluftventilatoren folgen einer klaren Stufenordnung: Trocknungs-Obergrenze (`25 %` gegen Case-Hardening; in Blüte/bei Schimmelrisiko `20 %` Untergrenze gegen stehende Luft), `P1`-Schimmel-/Hitze-Override, `P3`-Feuchte-/Hitze-Boost sowie ein proportionaler `P3`-Schichtungs-Boost (`+15` bis `+30 Prozentpunkte` in `5-%`-Schritten bei Multi-Sensor `|ΔT| > 3,0 °C` oder `|ΔrF| > 10 %`). Auf der Grundstufe sorgt der optionale Schalter **Umluft-Windvariation** für eine sanfte `6-Minuten`-Welle (`+0` bis `+15 Prozentpunkte`, nur für regelbare/gestufte Ventilatoren; reine Ein-/Aus-Steckdosen bleiben zum Relaisschutz konstant). Aktive Regelgründe und Begrenzungs-Chips stehen direkt in der Karte **Geregelte Geräte**.

## Wissenschaftliche Quellen

- Alduchov, O. A., & Eskridge, R. E. (1996). *Improved Magnus Form Approximation of Saturation Vapor Pressure*. Journal of Applied Meteorology, 35(4), 601–609. DOI: [10.1175/1520-0450(1996)035<0601:IMFAOS>2.0.CO;2](https://doi.org/10.1175/1520-0450%281996%29035%3C0601:IMFAOS%3E2.0.CO;2). *(Exakte Magnus-Koeffizienten der Psychrometrie-Engine in KrautControl für Dampfdruck, Taupunkt und absolute Feuchte.)*
- Grossiord, C., Buckley, T. N., Cernusak, L. A., Novick, K. A., Poulter, B., Siegwolf, R. T. W., Sperry, J. S., & McDowell, N. G. (2020). *Plant responses to rising vapor pressure deficit*. New Phytologist, 226(6), 1550–1566. DOI: [10.1111/nph.16485](https://doi.org/10.1111/nph.16485). *(Stomata-Regulation, Transpirationsstrom und hydraulischer Trockenstress über verschiedene VPD-Bereiche.)*
- White, P. J., & Broadley, M. R. (2003). *Calcium in Plants*. Annals of Botany, 92(4), 487–511. DOI: [10.1093/aob/mcg164](https://doi.org/10.1093/aob/mcg164). *(Xylem-gebundener Kalziumtransport über den Transpirationsstrom und warum dauerhaft niedriger VPD Kalziummangel auslöst.)*
- Corredor-Perilla, I. C., Kwon, T.-H., & Park, S.-H. (2025). *Elevated relative humidity significantly decreases ca…oid concentrations while delaying flowering development in Ca…is sativa L.* Frontiers in Plant Science, 16, 1678142. DOI: [10.3389/fpls.2025.1678142](https://doi.org/10.3389/fpls.2025.1678142). *(Direkter Blüteversuch an Kraut: Dauerhaft hohe rF bzw. niedriger VPD verzögerte die Blüte und reduzierte Blütenbiomasse und Sekundärmetaboliten stark.)*
- Nelson, J. A., & Bugbee, B. (2015). *Analysis of Environmental Effects on Leaf Temperature under Sunlight, High Pressure Sodium and Light Emitting Diodes*. PLOS ONE, 10(10), e0138930. DOI: [10.1371/journal.pone.0138930](https://doi.org/10.1371/journal.pone.0138930). *(Energiebilanz von Blättern unter LED vs. NDL: rund `1,3 °C` kühlere Blätter unter LED und dominierender Einfluss von Transpiration und Wasserversorgung.)*
- Rudisill, E. N., Hacskaylo, J. J., & LeVan, M. D. (1992). *Coadsorption of hydrocarbons and water on BPL activated carbon*. Industrial & Engineering Chemistry Research, 31(4), 1122–1130. DOI: [10.1021/ie00004a022](https://doi.org/10.1021/ie00004a022). *(Kompetitive Wasseradsorption in Aktivkohle-Mikroporen ab `ca. 60 % rF` und rapider Kapazitätsverlust oberhalb von `68–70 % rF`.)*
- Williamson, B., Tudzynski, B., Tudzynski, P., & van Kan, J. A. L. (2007). *Botrytis cinerea: the cause of grey mould disease*. Molecular Plant Pathology, 8(5), 561–580. DOI: [10.1111/j.1364-3703.2007.00417.x](https://doi.org/10.1111/j.1364-3703.2007.00417.x). *(Epidemiologie von Grauschimmel: Rolle von Kondenswasser, freier Oberflächenfeuchte und hoher Mikroklima-rF für Sporenkeimung und Infektion.)*
- Punja, Z. K., & Ni, L. (2021). *The bud rot pathogens infecting ca…is (Ca…is sativa L., ma…na) inflorescences: symptomology, species identification, pathogenicity and biological control*. Canadian Journal of Plant Pathology, 43(6), 827–854. DOI: [10.1080/07060661.2021.1936650](https://doi.org/10.1080/07060661.2021.1936650). *(Blütenfäule-Erreger wie Botrytis cinerea in dichten Blütenständen und Bedeutung von Mikroklima-Feuchte und Luftzirkulation.)*
- Erwin, J. E., Heins, R. D., & Karlsson, M. G. (1989). *Thermomorphogenesis in Lilium longiflorum*. American Journal of Botany, 76(1), 47–52. DOI: [10.1002/j.1537-2197.1989.tb11283.x](https://doi.org/10.1002/j.1537-2197.1989.tb11283.x). *(Grundlagenstudie zum DIF-Konzept – Tag- minus Nachttemperatur – für die Steuerung des Internodien-Längenwachstums bei Zierpflanzen.)*
- Kitaya, Y., Tsuruyama, J., Shibuya, T., Yoshida, M., & Kiyota, M. (2003). *Effects of air current speed on gas exchange in plant leaves and plant canopies*. Advances in Space Research, 31(1), 177–182. DOI: [10.1016/S0273-1177(02)00747-0](https://doi.org/10.1016/S0273-1177%2802%2900747-0). *(Abbau des Grenzschichtwiderstands sowie Anstieg von Photosynthese und Transpiration bei sanfter Luftströmung um `0,2–0,5 m/s`.)*

---

[← 03 – Licht & Photosynthese](./03-licht-und-photosynthese.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/04-climate-vpd-and-airflow.md) · [Weiter: 05 – Substrate & Wurzelzone →](./05-substrate-und-wurzelzone.md)
