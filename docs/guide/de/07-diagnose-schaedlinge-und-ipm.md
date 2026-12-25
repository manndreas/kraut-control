# 07 – Diagnose, Schädlinge & IPM

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/07-diagnostics-pests-and-ipm.md) · [← 06 Training & Pflanzenführung](./06-training-und-pflanzenfuehrung.md) · [08 Ernte, Trocknung & Curing →](./08-ernte-trocknung-und-curing.md)

**Lesezeit:** ~6 Min. · **Passende Tech-Doku:** [Diagnose & Fehlerbehebung](../../DIAGNOSTICS.md)

Früher oder später verfärbt sich ein Blatt gelb, bekommt braune Punkte oder rollt sich verdächtig ein – und die wichtigste Fähigkeit im Indoor-Anbau ist in diesem Moment **Ruhe bewahren**. Panisches Durchspülen, drei Zusatzflaschen auf einmal und gleichzeitiges Verstellen der LED richten fast immer mehr Schaden an als das eigentliche Ausgangsproblem. Gute Diagnose funktioniert wie ein sauberer Gesundheitscheck: erst Schädlinge und Schimmel ausschließen, dann Klima und Wurzelzone prüfen (`pH`, `EC`, `VPD`, Gießrhythmus) und stets **nur eine Variable gleichzeitig** anpassen, während der Neuaustrieb beobachtet wird.

> [!TIP]
> **Kurzfassung (TL;DR)**
>
> - **Diagnose-Regel Nr. 1:** **Zuerst Umwelt & Wurzelzone prüfen** (Blatt-VPD, Gieß-/Drain-pH, Drain-EC, Topfgewicht, LED-PPFD), bevor irgendein neuer Zusatz gekauft oder dosiert wird.
> - **Alte untere vs. neue obere Blätter** trennt sofort **mobile** (`N, P, K, Mg`) von **immobilen** (`Ca, Fe, S, B, Mn, Zn`) oder Lichtstress-Problemen.
> - **Integrierter Pflanzenschutz (IPM)** gewinnt durch Vorbeugung und Lebenszyklus-Verständnis – einmaliges Behandeln verpasst Eier/Puppen, und **auf offene Blüten gehören keinerlei Spritzmittel**.

## Auf dieser Seite

- [Die ruhige 4-Schritt-Diagnose](#die-ruhige-4-schritt-diagnose)
- [Schneller Blatt-Entscheidungsbaum](#schneller-blatt-entscheidungsbaum)
- [Schnellreferenz – Mängel, Überschüsse & Umweltstress](#schnellreferenz--mängel-überschüsse--umweltstress)
- [Typische Indoor-Schädlinge & biologische Bekämpfung](#typische-indoor-schädlinge--biologische-bekämpfung)
- [Krankheiten & Schimmelprävention](#krankheiten--schimmelprävention)
- [Wöchentliche IPM-Routine](#wöchentliche-ipm-routine)
- [So hilft KrautControl](#so-hilft-krautcontrol)
- [Wissenschaftliche Quellen](#wissenschaftliche-quellen)

## Die ruhige 4-Schritt-Diagnose

Wenn im Zelt etwas ungewöhnlich aussieht, nicht voreilig anhand eines einzelnen Blattfotos raten, sondern ruhig diese vier Schritte abarbeiten:

1. **Lebende Verursacher zuerst prüfen (`30×`-Lupe):** Blattunterseiten, Stängelgabelungen, Substratoberfläche und das Innere dichter Blüten auf winzige bewegliche Punkte, feine Saugpunkte, Gespinste, mehligen Belag oder graubraune Fäulnis kontrollieren.
2. **Messwerte der letzten 24–72 Std. ansehen:** Den Verlauf von Temperatur, rF, Blatt-VPD, Taupunktabstand und PPFD/DLI prüfen. Ein einziger Nachmittag mit `33 °C` oder `1,9 kPa` Trockenstress erklärt gerollte Blätter deutlich häufiger als ein seltener Mikronährstoffmangel.
3. **Wurzelzone prüfen:** Topf anheben (dauernass oder federleicht?), sicherstellen, dass das **pH-Meter kalibriert** ist, und Gieß- vs. Drain-pH/EC messen.
4. **Nur eine Sache ändern und `3–5 Tage` beobachten:** Alte geschädigte Blätter werden nicht wieder grün – der Erfolg zeigt sich daran, dass sich Schäden **nicht weiter ausbreiten** und **neue Triebe gesund nachwachsen**.

> [!NOTE]
> **Erholungspuffer: Photoperiodisch vs. Autoflower:** Bei **photoperiodischem** Kraut lässt sich die `18/6`-Vegi vor der Blüteumstellung einfach 1–2 Wochen verlängern, bis ein Mangel oder Schädlingsbefall komplett ausgestanden ist. Bei **Autoflowers** läuft die innere Blüteuhr weiter – saubere Prävention bei pH und Gießrhythmus in den Wochen `1–4` zahlt sich hier doppelt aus.

## Schneller Blatt-Entscheidungsbaum

Derselbe Ablauf steht auch als **interaktiver 2-Klick-Helfer** im Home-Assistant-Dashboard unter **Kraut-Guide** bereit:

```text
1. Blattunterseiten (30×-Lupe), Substratoberfläche & dichte Blüten geprüft: Schädlinge oder Schimmel sichtbar?
   ├── Ja   ──▶ Schädling/Pilz sofort behandeln (siehe Tabellen unten)
   └── Nein ──▶ Schritt 2

2. Basics-Check: pH im Fenster, VPD im Zielband, PPFD plausibel, Topf nicht dauernass?
   ├── Nein ──▶ Zuerst Klima/pH/EC korrigieren – danach Neuaustrieb beobachten!
   └── Ja   ──▶ Schritt 3

3. Wo traten die Symptome zuerst auf?
   ├── Untere / ältere Blätter (Mobile Nährstoffe)
   │   ├── Gleichmäßig hellgelb von unten nach oben ────▶ Stickstoff-Mangel (N) (oder normale Spätreife)
   │   ├── Gelb zwischen dunkelgrünen Blattadern ───────▶ Magnesium-Mangel (Mg) (pH & Ca:Mg prüfen)
   │   ├── Braun/gelb verbrannte Blattränder ───────────▶ Kalium-Mangel (K) (oder Salz-/EC-Stau)
   │   └── Dunkelgrün + bronze/violette Flecken ────────▶ Phosphor-Mangel (P) (oder kalte Wurzeln < 16 °C)
   ├── Obere / neueste Blätter (Immobile Nährstoffe oder Licht/Hitze)
   │   ├── Rostbraune Flecken + verdrehte junge Spitzen ▶ Kalzium-Mangel (Ca) (VPD & Kokos-Puffer prüfen)
   │   ├── Leuchtend gelbe Triebe, scharf grüne Adern ──▶ Eisen-Lockout (Fe) (Wurzel-pH fast immer zu hoch)
   │   ├── Gleichmäßig blass-hellgrüne neue Spitzen ────▶ Schwefel-Mangel (S)
   │   ├── Glänzend verdrehte, verkrüppelte Triebe ─────▶ Weichhautmilben? (mit 60×+ prüfen – siehe Schädlinge)
   │   └── Weiß/gelb gebleichte Spitzen nur unter LED ──▶ Lichtstress / zu hoher DLI (LED dimmen/höher)
   └── Ganze Pflanze / Haltung
       ├── Dunkel-glänzend grün + „Adlerkrallen“ abwärts ▶ Stickstoff-Überschuss (N sofort reduzieren)
       ├── 1–3 mm verbrannte braune Spitzen überall ────▶ Leichter EC-/Salzüberschuss (leicht verdünnen)
       ├── Schwere hängende Blätter + nasser Topf ──────▶ Überwässerung / Wurzelsauerstoffmangel
       ├── Schlaffe, dünne Blätter + federleichter Topf ▶ Trockenstress / Unterwässerung
       └── Verdrehte/gekrallte Blätter nur im Lüfterzug ▶ Windbrand (Ventilator indirekt ausrichten)
```

## Schnellreferenz – Mängel, Überschüsse & Umweltstress

![Schematische Übersicht typischer Indoor-Stress-, Schädlings- und Schimmelmuster](../../images/guide/diagnostics-patterns-overview.svg)

| Sichtbares Zeichen | Wahrscheinlichste Ursache | Erster Check | Korrektur |
| --- | --- | --- | --- |
| **Untere Blätter gleichmäßig gelb** | `N`-Mangel | Gieß-EC & Blütewoche | Ausgewogenes Vegi-/Blüte-`N` moderat erhöhen (leichtes Aufhellen in den letzten 2 Blütewochen ist normal) |
| **Aufhellung zwischen grünen Adern (unten/Mitte)** | `Mg`-Mangel | Wurzel-pH & LED-PPFD | pH korrigieren; `0,5–1,0 g/L` Bittersalz (`MgSO₄`) oder Cal-Mag ergänzen |
| **Rostflecken auf mittleren/oberen Fächerblättern** | `Ca`-Mangel | VPD, pH, Leitungswasser-EC | VPD `≥ 0,8 kPa` halten; Cal-Mag (`0,3–0,4 mS/cm` Basis in weichem Wasser, Osmosewasser oder Kokos) |
| **Blattränder rollen nach oben („Tacoing“)** | Hitze, zu hoher VPD oder PPFD | Blatttemp., VPD, DLI | Temperatur/DLI senken oder Blatt-VPD wieder unter `1,5 kPa` bringen |
| **Dunkelgrüne „Adlerkrallen“ abwärts** | `N`-Überschuss | Düngeschema & Cal-Mag-`N` | Stickstoff zurückfahren – besonders ab Blütetag 21 nach dem Stretch |
| **Verbrannte Ränder + hoher Drain-EC** | Salzstau / Überdüngung | Drain-EC vs. Gieß-EC | Mit milderer, ausgewogener Lösung auf `15 %` Drain gießen (Kokos nie mit reinem Osmose- oder destilliertem Wasser spülen) |
| **Schwere hängende Blätter + nasser Topf** | Wurzelsauerstoffmangel | Topfgewicht / VWC-Kurve | Gießen pausieren, bis der Topf spürbar leichter wird; Dryback erweitern & Topf hochstellen |
| **Schlaffe papierdünne Blätter + federleichter Topf** | Unterwässerung / Trockenstress | Topfgewicht / VWC-Untergrenze | Langsam in 2–3 kleinen zeitversetzten Pulsen wässern, damit Trockennester wieder aufnehmen |
| **Unregelmäßige braun-gelbe Flecken + verdrehte Blätter** | pH-Fluktuation / Multi-Lockout | Kalibriertes pH-Meter + Drain-pH | Keine Booster zugeben; Wurzel-pH ruhig mit sauber eingestellter Basis-Nährlösung zurückführen |
| **Lokal nach unten eingerollte Blätter am Clip-Lüfter** | Windbrand | Lüfterrichtung & Stufe | Ventilator über/quer durch das Dach ausrichten, Blätter nur sanft rascheln lassen |
| **Hellgelbe „Bananen“ (Nanners) oder Pollensäcke** | Zwitterbildung (Störlicht / Stress) | Dunkelphasen-Lichtlecks & IR-LEDs | Störlicht sofort abdichten; einzelne späte „Bananen“ mit feuchter Pinzette ziehen, stark betroffene Pflanzen früh entfernen |
| **Fingerförmige Blüten-Türmchen *nur* ganz oben** | Hitze-/Licht-Foxtailing (vs. Genetik) | Blätterdach-Temp. (`22–24 °C`) & DLI | LED `10–15 %` dimmen und kühlen (gleichmäßige Foxtails an der ganzen Pflanze sind normale Sortengenetik) |

## Typische Indoor-Schädlinge & biologische Bekämpfung

Schädlingsbekämpfung scheitert meist daran, dass nur **erwachsene Tiere einmalig** erwischt werden, während Eier und Puppen `5–10 Tage` später neu schlüpfen. Stets den gesamten Lebenszyklus über **`2–3` Wochen** mit passenden Nützlingen abdecken (van Lenteren et al., 2018; Cranshaw et al., 2019):

| Schädling | Frühe Anzeichen | Bevorzugtes Klima | Wirksame Maßnahmen (Lebenszyklus-orientiert) |
| --- | --- | --- | --- |
| **Trauermücken** (*Bradysia*) | Kleine schwarze Fliegen über nasser Erde; glasige Larven fressen Feinwurzeln | Dauerfeuchte Substratoberfläche (Erde / Living Soil) | Gelbtafeln (Adulte) + **`BTI` (*Bacillus thuringiensis israelensis*)** oder ***Steinernema feltiae*-Nematoden** zweimal im Abstand von `7–10 Tagen` gießen; oberste `2 cm` leicht abtrocknen lassen |
| **Spinnmilben** (*Tetranychus urticae*) | Feine weiß-gelbe Saugpunkte oben; winzige bewegliche Milben & Gespinste unten | **Heiße, trockene Luft** (`> 27 °C`, niedrige rF) | Temperatur senken; Raubmilben gezielt wählen (***Neoseiulus californicus*** verträgt trockene Blüte `< 55 % rF` zuverlässig; ***Phytoseiulus persimilis*** braucht `≥ 55–60 % rF` für guten Eischlupf); wöchentlich nachkontrollieren |
| **Thripse** (*Frankliniella*) | Silbrig glänzende Fraßspuren mit winzigen schwarzen Kotpunkten; flinke längliche Larven | Warmes Indoor-Blätterdach | Blautafeln + ***Neoseiulus* (syn. *Amblyseius*) *cucumeris*** (`L1`-Larven) bzw. ***A. swirskii*** / ***Orius*** (größere Stadien) am Laub **plus** *Steinernema*-Nematoden ins Substrat gegen Puppen |
| **Blattläuse** | Weiche birnenförmige Kolonien an zarten Trieben; klebriger „Honigtau“ | Weiches, stickstoffüberfüttertes Gewebe | Mechanisch abstreifen, Kaliseife (nur in der Vegi), Florfliegenlarven (*Chrysoperla carnea*) |
| **Weichhaut- & Rostmilben** (*Polyphagotarsonemus latus*, *Aculops cannabicola*) | Weichhautmilben: glänzend verdrehter, verkrüppelter Neuaustrieb, der wie Herbizidschaden oder Ca-Mangel aussieht. Rostmilben: nach oben rollende, matte, bronzefarbene Blätter und Stängel, von unten nach oben fortschreitend. **Selbst mit `30×` kaum sichtbar** – `60×+`-Lupe oder USB-Mikroskop nutzen | Warmes Blätterdach; fast immer mit Stecklingen eingeschleppt | Strikte Stecklings-Quarantäne; stark befallene Pflanzen entfernen. In der Vegi: Raubmilben (z. B. *A. swirskii* oder *N. californicus* gegen Weichhautmilben) oder Netzschwefel – **niemals Schwefel in der Blüte**. Starker Befall lässt sich oft nur durch einen sauberen Neustart lösen |
| **Weiße Fliege** | Winzige weiße Motten, die bei Berührung auffliegen; klebriger Honigtau auf Blättern | Warme, stehende Luft | Gelbtafeln + Schlupfwespen (*Encarsia formosa*) oder *A. swirskii*; Kaliseife nur in der Vegi |

> [!WARNING]
> **Eiserne Blüte-Regel – Niemals Neemöl, Schwefel oder chemische Spritzmittel auf gebildete Blüten sprühen.** Rückstände kleben dauerhaft im Harz fest und ruinieren Aroma und Sicherheit. In der Blüte ausschließlich auf **Nützlinge**, mechanische Entfernung und Klima setzen.

## Krankheiten & Schimmelprävention

| Erreger | Erkennungsmerkmal | Hauptursache | Sofortmaßnahme |
| --- | --- | --- | --- |
| **Echter Mehltau** | Weißer mehlartiger Belag auf Blattoberseiten, kurzzeitig abwischbar, kehrt schnell zurück | Eingeschleppte Sporen (Stecklinge, Kleidung, Zuluft) + dichtes, schlecht belüftetes Blätterdach. Anders als *Botrytis* braucht Mehltau **kein freies Wasser** und breitet sich schon bei moderater rF aus; große Tag-Nacht-Sprünge fördern ihn zusätzlich | Befallene Blätter vorsichtig entfernen & eintüten, indirekte Umluft & Abluft stärken, rF & Taupunktabstand strikt einhalten |
| ***Botrytis* (Grauschimmel / Budrot)** | Grau-braune matschige Fäulnis **innen** in dichten Blüten; einzelne Zuckerblätter werden plötzlich gelb/trocken und lassen sich widerstandslos herausziehen | Taupunkt-Kondensation im Inneren dichter Blüten (`rF > 55–60 %` in der späten Blüte; Williamson et al., 2007; Punja et al., 2019) | Umluft kurz ausschalten, **befallene Blüten im Beutel mit in `70 %` Isopropanol desinfizierter Schere großzügig herausschneiden** (Sporen nicht abschütteln!), rF auf `42–48 %` senken, alle dichten Tops täglich kontrollieren |
| **Wurzelfäule (*Pythium*, ein Eipilz/Oomyzet)** | Schleimige braune, faulig riechende Wurzeln; plötzliches Welken bei Licht trotz nassem Substrat | Warmer (`> 24 °C`), sauerstoffarmer Wurzelraum oder Lichtleck im Hydro-Tank (Sutton et al., 2006) | Wasser auf `18–20 °C` kühlen, Belüftung erhöhen, Hydro-Tank lichtdicht machen, nützliche Wurzelmikroben (*Bacillus amyloliquefaciens*) einsetzen |
| **Umfallkrankheit / Damping-Off (*Pythium* / *Fusarium*)** | Sämling (Woche 1) schnürt am Boden dünn und braun ein und kippt um | Tropfnasses, kühles, stickiges Anzuchtsubstrat unter geschlossener Haube | Umgefallene Sämlinge sind nicht rettbar; mit nur leicht feuchtem sterilem Substrat bei `24–25 °C` und belüfteter Haube neu starten |
| **Hop Latent Viroid (HLVd, „Dudding“)** | Gestauchte, spröde Pflanzen mit kleineren, luftigen, harzärmeren Blüten; Stecklinge bewurzeln schlecht, Mutterpflanzen bauen mit der Zeit ab – oft wochenlang symptomlos | Übertragung über Pflanzensaft: verunreinigte Werkzeuge, infizierte Stecklinge und Mutterpflanzen (Adkar-Purushothama et al., 2023) | **Nicht heilbar.** Mutterpflanzen im Labor testen lassen (RT-PCR), positive Pflanzen entsorgen, Werkzeug mit Bleichlauge desinfizieren (Alkohol wirkt nicht) und mit getestetem Material oder Samen neu starten |

## Wöchentliche IPM-Routine

Zehn ruhige Minuten pro Woche sparen einen Monat Krisenmanagement:

1. **Quarantäne für jeden fremden Steckling** (`10–14 Tage` räumlich getrennt) – eingeschleppte Klone sind die häufigste Quelle für Milben, Thripse und Viroide.
2. **Passive Zuluft filtern** (feines Staub-/Insektennetz) und nie direkt nach Gartenarbeit in derselben Kleidung ans Zelt gehen.
3. **Zeltboden sauber halten:** Abgefallene Blätter und Erdreste sofort entfernen (totes Pflanzenmaterial nährt *Botrytis* und Trauermücken).
4. **5-Minuten-Lupencheck am Wochenende:** Einmal pro Woche Blattunterseiten (unten und Mitte), Leimtafeln und Hauptstängel mit `30×`-Lupe prüfen – Scheren nach Gebrauch mit `70 %` Isopropanol von Harz befreien und zwischen verschiedenen Mutterpflanzen/Klonen kurz in auf `0,5–1,0 %` Natriumhypochlorit verdünnter Bleichlauge (Verdünnung je nach Etikett-Gehalt: siehe [06 Training](./06-training-und-pflanzenfuehrung.md)) oder `2–3 %` Virkon S gegen Viroide desinfizieren.

## So hilft KrautControl

- **Proaktive Schimmel- & Taupunkt-Wächter:** Überwacht `condensation_risk`, `lung_room_mold_risk` und strenge Spätblüte-Grenzen (`≤ 52 %` hartes rF-Maximum, `≥ 3,5 °C` Taupunktabstand) rund um die Uhr, damit *Botrytis* kein Kondensationsfenster bekommt.
- **Interaktive Dashboard-Diagnose:** Im Tab **Kraut-Guide** in Home Assistant einfach Blattbereich und Symptom auswählen, um sofort die passende Prüf- und Maßnahmenliste zu erhalten.
- **Automatische Sicherheits-Benachrichtigungen:** Die Blaupause **Critical Safety & Outage Alerts** lässt sich mit Handy-Benachrichtigungen kombinieren, damit Klima-, Leck- oder Schimmelrisiken sofort auffallen.

## Wissenschaftliche Quellen

- Williamson, B., Tudzynski, B., Tudzynski, P., & van Kan, J. A. L. (2007). *Botrytis cinerea: the cause of grey mould disease*. Molecular Plant Pathology, 8(5), 561–580. DOI: [10.1111/j.1364-3703.2007.00417.x](https://doi.org/10.1111/j.1364-3703.2007.00417.x). *(Mikroklima-Feuchte, Kondensation und Infektionsbiologie von Botrytis.)*
- van Lenteren, J. C., Bolckmans, K., Köhl, J., Ravensberg, W. J., & Urbaneja, A. (2018). *Biological control using invertebrates and microorganisms: plenty of new opportunities*. BioControl, 63(1), 39–59. DOI: [10.1007/s10526-017-9801-4](https://doi.org/10.1007/s10526-017-9801-4). *(Wissenschaftliche Basis biologischer Schädlingsbekämpfung mit Raubmilben, Nematoden und BTI.)*
- Sutton, J. C., et al. (2006). *Etiology and epidemiology of Pythium root rot in hydroponic crops: current knowledge and perspectives*. Summa Phytopathologica, 32(4), 307–321. DOI: [10.1590/S0100-54052006000400001](https://doi.org/10.1590/S0100-54052006000400001). *(Wurzel-Hypoxie, warme Nährlösungen und Pythium-Prävention.)*
- Marschner, P. (Hrsg.). (2012). *Marschner's Mineral Nutrition of Higher Plants* (3. Aufl.). Academic Press. *(Diagnose-Zuordnung mobiler vs. immobiler Mangelsymptome am Blatt.)*
- Punja, Z. K., Collyer, D., Scott, C., Lung, S., Holmes, J., & Sutton, D. (2019). *Pathogens and Molds Affecting Production and Quality of Ca…is sativa L.* Frontiers in Plant Science, 10, 1120. DOI: [10.3389/fpls.2019.01120](https://doi.org/10.3389/fpls.2019.01120). *(Epidemiologie von Echtem Mehltau, Botrytis-Budrot und Wurzelerregern im Indoor-Anbau.)*
- Adkar-Purushothama, C. R., Sano, T., & Perreault, J.-P. (2023). *Hop Latent Viroid: A Hidden Threat to the Ca…is Industry*. Viruses, 15(3), 681. DOI: [10.3390/v15030681](https://doi.org/10.3390/v15030681). *(Übertragung von HLVd über Scheren/Stecklinge, „Dudding“-Symptome, RT-PCR-Tests und Bleichlaugen-Desinfektion.)*
- Cranshaw, W., Schreiner, M., Britt, K., Kuhar, T. P., McPartland, J., & Grant, J. (2019). *Developing Insect Pest Management Systems for Hemp in the United States: A Work in Progress*. Journal of Integrated Pest Management, 10(1), 26. DOI: [10.1093/jipm/pmz023](https://doi.org/10.1093/jipm/pmz023). *(Biologie und IPM-Bestimmung von Rost-/Weichhautmilben, Spinnmilben, Blattläusen und Thripsen.)*

---

[← 06 – Training & Pflanzenführung](./06-training-und-pflanzenfuehrung.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/07-diagnostics-pests-and-ipm.md) · [Weiter: 08 – Ernte, Trocknung & Curing →](./08-ernte-trocknung-und-curing.md)
