# 08 – Diagnose, Schädlinge & IPM

[🏠 Handbuch-Start](./README.md) · [📖 Glossar](./glossar.md) · [🌐 English](../en/08-diagnostics-pests-and-ipm.md) · [← 07 Training & Pflanzenführung](./07-training-und-pflanzenfuehrung.md) · [09 Ernte, Trocknung & Curing →](./09-ernte-trocknung-und-curing.md)

**Lesezeit:** ~7 Min. · **Passende Tech-Doku:** [Diagnose & Fehlerbehebung](../../DIAGNOSTICS.md)

Früher oder später verfärbt sich ein Blatt gelb, bekommt braune Punkte oder rollt sich verdächtig ein – und die wichtigste Fähigkeit im Indoor-Anbau ist es in diesem Moment, **Ruhe zu bewahren**. Panisches Durchspülen, drei Zusatzmittel auf einmal und gleichzeitiges Verstellen der LED richten fast immer mehr Schaden an als das eigentliche Ausgangsproblem. Eine gute Diagnose funktioniert wie ein systematischer Gesundheitscheck: Zuerst Schädlinge und Schimmel ausschließen, dann Klima und Wurzelzone prüfen (`pH`, `EC`, `VPD`, Gießrhythmus) und stets **nur eine Variable gleichzeitig** anpassen, während man den Neuaustrieb beobachtet.

> [!TIP]
> **Kurz & einfach zusammengefasst**
>
> - **Erst prüfen, dann handeln:** Bevor du zu einer neuen Düngerflasche greifst, kontrolliere zuerst Schädlinge, Klima (`VPD`, Temperatur) und Wurzelzone (`pH`, Drain-`EC`, Topfgewicht).
> - **Wo das Problem startet, grenzt die Ursache ein:** Verfärbungen an **alten, unteren Blättern** deuten auf mobile Nährstoffe (`N, P, K, Mg`) hin; Probleme an **neuen, oberen Trieben** auf immobile Elemente (`Ca, Fe, S, B, Mn, Zn`) oder Lichtstress.
> - **Immer nur eine Sache ändern:** Nach jeder Anpassung `3–5 Tage` abwarten und am **Neuaustrieb** prüfen, ob sich das Problem stoppt – alte Schäden werden nicht wieder grün.
> - **Keine Spritzmittel auf ausgebildete Blüten:** In der Blüte gehören weder Öle noch Schwefel oder Seifen auf die Blüten – dort helfen nur Nützlinge, sauberes Absammeln und ein trockenes Klima.
> - **Vorbeugen spart Wochen:** Fremde Stecklinge `10–14 Tage` getrennt beobachten, wöchentlich mit der Lupe unter die Blätter schauen und Scheren gegen Viroide (`HLVd`) mit frischer Bleichlauge statt nur Alkohol desinfizieren.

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

1. **Zuerst auf Schädlinge und Pilze prüfen (`30×`-Lupe, bei Verdacht auf Weichhaut-/Rostmilben `60×–100×`):** Blattunterseiten, Stängelgabelungen, Substratoberfläche, Abflusslöcher und das Innere dichter Blüten auf winzige bewegliche Punkte, feine Saugstellen, Gespinste, mehligen Belag oder graubraune Fäulnis kontrollieren.
2. **Messwerte der letzten `24–72 Std.` ansehen:** Den Verlauf von Temperatur, rF, Blatt-VPD, Taupunktabstand, PPFD/DLI und Bodenfeuchte (VWC) prüfen. Ein einziger Nachmittag mit `33 °C` oder `1,9 kPa` Trockenstress erklärt eingerollte Blätter deutlich häufiger als ein seltener Mikronährstoffmangel.
3. **Wurzelzone prüfen:** Den Topf anheben (dauernass oder federleicht?), sicherstellen, dass das **pH-Messgerät kalibriert** ist, und pH- sowie EC-Wert von Gieß- und Drainwasser messen (in Living Soil ohne Drain stattdessen Substratfeuchte und bei Bedarf den Slurry-pH prüfen).
4. **Immer nur eine Variable ändern und `3–5 Tage` abwarten** *(bei organischem Dünger `5–7 Tage`)*: Bereits nekrotisch geschädigte Blätter werden nicht wieder grün – der Erfolg zeigt sich daran, dass sich die Symptome **nicht weiter ausbreiten** und **neue Triebe gesund nachwachsen** (Marschner, 2012; Cockson et al., 2019).

> [!NOTE]
> **Erholungspuffer: Photoperiodisch vs. Autoflower:** Bei **photoperiodischem** Kraut lässt sich die `18/6`-Vegi vor der Blüteumstellung einfach um `1–2 Wochen` verlängern, bis ein Mangel oder Schädlingsbefall vollständig ausgestanden ist. Bei **Autoflowers** läuft die innere Blüteuhr unaufhaltsam weiter – saubere Vorbeugung bei pH und Gießrhythmus in den Wochen `1–4` zahlt sich hier doppelt aus.

## Schneller Blatt-Entscheidungsbaum

Derselbe Ablauf steht auch als **interaktiver 2-Klick-Helfer** im Home-Assistant-Dashboard unter **Kraut-Guide → Diagnose** bereit:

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
   │   └── Dunkelgrün + bronze/violette Flecken ────────▶ Phosphor-Mangel (P) (oder kalte Wurzeln < 16 °C)
   ├── Obere / neueste Blätter (Immobile Nährstoffe oder Licht/Hitze)
   │   ├── Rostbraune Flecken + verdrehte junge Spitzen ▶ Kalzium-Mangel (Ca) (VPD & Kokos-Puffer prüfen)
   │   ├── Leuchtend gelbe Triebe, scharf grüne Adern ──▶ Eisen-Lockout (Fe) (Wurzel-pH fast immer zu hoch)
   │   ├── Gleichmäßig blass-hellgrüne neue Spitzen ────▶ Schwefel-Mangel (S)
   │   ├── Glänzend verdrehte, verkrüppelte Triebe ─────▶ Weichhautmilben? (mit 60×–100× prüfen – siehe Schädlinge)
   │   └── Weiß/gelb gebleichte Spitzen nur unter LED ──▶ Lichtstress / zu hoher DLI (LED dimmen/höher)
   └── Ganze Pflanze / Haltung
       ├── Dunkel-glänzend grün + „Adlerkrallen“ abwärts ▶ Stickstoff-Überschuss (N sofort reduzieren)
       ├── 1–3 mm verbrannte braune Spitzen überall ────▶ Leichter EC-/Salzüberschuss (leicht verdünnen)
       ├── Schwere hängende Blätter + nasser Topf ──────▶ Überwässerung / Sauerstoffmangel an den Wurzeln
       ├── Schlaffe, dünne Blätter + federleichter Topf ▶ Trockenstress / Unterwässerung
       └── Verdrehte/gekrallte Blätter nur im Lüfterzug ▶ Windbrand (Ventilator indirekt ausrichten)
```

## Schnellreferenz – Mängel, Überschüsse & Umweltstress

Die Zuordnung von Blattmustern zu mobilen vs. immobilen Elementen folgt etablierter Pflanzenernährung und direkten Kraut-Mangelstudien (Marschner, 2012; Cockson et al., 2019); die vollständige Übersicht aller Makro- und Mikronährstoffe (`P, K, S, Fe, B, Mn, Zn`) sowie der pH-/EC-Fenster steht in [06 – Nährstoffe, pH & EC](./06-naehrstoffe-ph-und-ec.md).

![4-Schritte-Diagnose, Nährstoff- und Stress-Blattmuster, Pflanzenhaltung sowie IPM-Pyramide und biologische Schädlingsbekämpfung](../../images/guide/ch08-diagnostics-pests-and-ipm-de.svg)

| Sichtbares Zeichen | Wahrscheinlichste Ursache | Erster Check | Korrektur |
| --- | --- | --- | --- |
| **Untere Blätter gleichmäßig gelb** | `N`-Mangel | Gieß-EC & Blütewoche | Ausgewogene Stickstoffgabe (Vegi-/Blütedünger) moderat erhöhen (leichtes Aufhellen in den letzten `2 Wochen` vor der Ernte ist normale Seneszenz) |
| **Aufhellung zwischen grünen Adern (unten/Mitte)** | `Mg`-Mangel | Wurzel-pH & LED-PPFD | pH korrigieren; `0,5–1,0 g/L` Bittersalz (`MgSO₄·7H₂O`) oder ausgewogenes Cal-Mag ergänzen |
| **Rostflecken auf mittleren/oberen Fächerblättern** | `Ca`-Mangel | VPD, pH, Leitungswasser-EC | Blatt-VPD `≥ 0,8 kPa` halten; Cal-Mag (`0,3–0,4 mS/cm` Basis in weichem Wasser, Osmosewasser oder Kokos) |
| **Aufgehellte/gebleichte Spitzen oder nach oben gerollte Ränder („Tacoing“)** | Hitze, zu hoher VPD oder zu hohe PPFD/DLI | Blatttemperatur, VPD, DLI | LED um `10–15 %` dimmen oder höher hängen, Blätterdach kühlen oder Blatt-VPD wieder `< 1,5 kPa` bringen |
| **Gebremster Wuchs + violette Stiele/Blätter + langsam trocknende Töpfe** | Kältestress (Luft `< 18 °C` oder Wurzeln `< 16 °C`) | Nachttemperatur & Topf-/Bodentemperatur (`18–22 °C`) | Töpfe vom kalten Boden isolieren, Zuluft/Zelt leicht erwärmen und kein eiskaltes Gießwasser nutzen (von harmloser genetischer Violettfärbung abgrenzen) |
| **Dunkelgrüne „Adlerkrallen“ abwärts** | `N`-Überschuss | Düngeschema & Stickstoffanteil im Cal-Mag | Stickstoff zurückfahren – besonders ab Blütetag 21 nach dem Stretch |
| **Verbrannte Ränder + hoher Drain-EC** | Salzstau / Überdüngung | Drain-EC vs. Gieß-EC | Mit milderer, ausgewogener Nährlösung auf `15 %` Drain gießen (Kokos nie mit reinem Osmose- oder destilliertem Wasser spülen) |
| **Schwere hängende Blätter + nasser Topf** | Sauerstoffmangel an den Wurzeln | Topfgewicht / VWC-Kurve | Gießen pausieren, bis der Topf spürbar leichter wird; Gießabstände verlängern & Topf erhöht stellen |
| **Schlaffe, papierdünne Blätter + federleichter Topf** | Unterwässerung / Trockenstress | Topfgewicht / VWC-Untergrenze | Langsam in 2–3 kleinen, zeitversetzten Gaben gießen, damit trockene Stellen im Substrat wieder Wasser aufnehmen können |
| **Unregelmäßige braun-gelbe Flecken + verdrehte Blätter** | pH-Schwankung / Multi-Lockout | Kalibriertes pH-Messgerät + Drain-pH | Keine Booster geben; den pH-Wert im Wurzelraum ruhig mit sauber eingestellter Basis-Nährlösung korrigieren |
| **Lokal nach unten eingerollte Blätter am Clip-Lüfter** | Windbrand | Lüfterrichtung & Stufe | Ventilator über bzw. quer durch das Blätterdach ausrichten, Blätter nur sanft bewegen lassen |
| **Hellgelbe „Bananen“ (Nanners) oder Pollensäcke** | Zwitterbildung (Störlicht / Stress) | Lichtlecks in der Dunkelphase, `850 nm`-Kamera-IR-LEDs & Status-LEDs | Störlicht sofort abdichten; einzelne späte „Bananen“ mit feuchter Pinzette entfernen, früh und stark betroffene Pflanzen aussortieren |
| **Fingerförmige Blüten-Auswüchse *nur* ganz oben** | Hitze-/Licht-Foxtailing (vs. Genetik) | Blätterdach-Temperatur (`22–24 °C`) & DLI | LED um `10–15 %` dimmen und kühlen (gleichmäßige Foxtails an der gesamten Pflanze sind normale Sortengenetik) |

## Typische Indoor-Schädlinge & biologische Bekämpfung

Eine Schädlingsbekämpfung scheitert meist daran, dass bei einer einmaligen Anwendung nur **erwachsene Tiere** erfasst werden, während Eier und Puppen `5–10 Tage` später nachschlüpfen. Deshalb stets den gesamten Lebenszyklus über **`2–3 Wochen`** mit passenden Nützlingen abdecken (van Lenteren et al., 2018; Cranshaw et al., 2019):

| Schädling | Frühe Anzeichen | Bevorzugtes Klima | Wirksame Maßnahmen (Lebenszyklus-orientiert) |
| --- | --- | --- | --- |
| **Trauermücken** (*Bradysia* spp.) | Kleine schwarze Mücken über feuchter Erde; durchsichtige Larven fressen an den Feinwurzeln | Dauerfeuchte Substratoberfläche (Erde / Living Soil) | Gelbtafeln (gegen Adulte) + **`Bti` (*Bacillus thuringiensis* subsp. *israelensis*)** oder ***Steinernema feltiae*-Nematoden** zweimal im Abstand von `7–10 Tagen` gießen oder präventiv ***Stratiolaelaps scimitus*** (Raubmilben) ins Substrat; die obersten `2 cm` leicht abtrocknen lassen |
| **Spinnmilben** (*Tetranychus urticae*) | Feine weiß-gelbe Saugpunkte auf der Blattoberseite; winzige bewegliche Milben & Gespinste auf der Unterseite | **Heiße, trockene Luft** (`> 27 °C`, niedrige rF) | Temperatur senken; Raubmilben ans Klima anpassen (***Neoseiulus californicus*** arbeitet auch in trockener Blüte `< 60 % rF` zuverlässig; ***Phytoseiulus persimilis*** braucht `20–27 °C` und `≥ 60 % rF` für sicheren Eischlupf; De Courcy Williams et al., 2004); wöchentlich nachkontrollieren |
| **Thripse** (*Frankliniella* spp.) | Silbrig glänzende Fraßspuren mit winzigen schwarzen Kotpunkten; flinke, längliche Larven | Warmes Indoor-Blätterdach | Blautafeln + ***Neoseiulus* (syn. *Amblyseius*) *cucumeris*** (`L1`-Larven, höhere rF) bzw. ***Amblyseius swirskii*** (wärmeliebend) / ***Orius*** (alle Stadien inkl. Adulter; Achtung: bei `12/12`-Kurztag Diapause-Risiko!) am Laub **plus** *Steinernema feltiae* oder *Stratiolaelaps scimitus* im Substrat gegen Puppen |
| **Blattläuse** | Weiche, birnenförmige Kolonien an zarten Trieben; klebriger „Honigtau“ | Weiches, stickstoffreiches Pflanzengewebe | Mechanisch abstreifen, Stickstoffüberschuss senken, Florfliegenlarven (*Chrysoperla carnea*) oder Schlupfwespen (*Aphidius colemani*); Kaliseife nur in der Vegi |
| **Wurzelläuse** (*Rhopalosiphum rufiabdominale*) | Wachstumsstopp & Vergilben wie bei chronischem pH-Lockout oder *Pythium*; winzige wachsige, olivblasse Läuse an Wurzeln/Abflusslöchern; geflügelte Stadien werden oft mit Trauermücken verwechselt (`30×`-Lupe: zwei Hinterleibsröhrchen/Siphonen und zwei Flügelpaare; Cranshaw & Wainwright-Evans, 2020) | Warmer Wurzelraum (`20–28 °C`) in Erde, Kokos oder Hydro; meist über Stecklinge oder befallene Erde eingeschleppt | Strikte Stecklings-Quarantäne; Gelbtafeln am Topfrand; Bodenraubmilben (*Stratiolaelaps scimitus*) + wiederholte ***Beauveria bassiana***-Wurzelgüsse alle `7–10 Tage` (chlorfreies Wasser). Starker Befall lässt sich im laufenden Durchgang selten vollständig tilgen – Substrat entsorgen, Töpfe & Zelt gründlich reinigen |
| **Weichhaut- & Rostmilben** (*Polyphagotarsonemus latus*, *Aculops ca…cola*) | Weichhautmilben: glänzend verdrehter, verkrüppelter Neuaustrieb, der wie Herbizidschaden oder `Ca`-Mangel aussieht. Rostmilben: nach oben rollende, matte, bronzefarbene Blätter und Stängel, von unten nach oben fortschreitend. **Selbst bei `30×` kaum sichtbar** – `60×–100×`-Lupe oder USB-Mikroskop nutzen (Cranshaw et al., 2019) | Warmes Blätterdach; fast immer über Stecklinge eingeschleppt | Strikte Stecklings-Quarantäne; stark befallene Pflanzen entsorgen. In der Vegi: präventiv/früh Raubmilben (z. B. *A. swirskii*, *A. andersoni* oder *N. californicus*) oder Netzschwefel – **niemals Schwefel in der Blüte** und niemals mit Ölen kombinieren. Bei starkem Befall hilft oft nur ein sauberer Neustart |
| **Weiße Fliege** (*Trialeurodes vaporariorum*, *Bemisia tabaci*) | Winzige weiße Fliegen, die bei Berührung auffliegen; klebriger Honigtau auf den Blättern | Warme, stehende Luft | Gelbtafeln auf Blätterdachhöhe, Umluft verbessern + Schlupfwespen (*Encarsia formosa*, `20–27 °C`) oder *A. swirskii*; Kaliseife nur in der Vegi |

### Klima-Optima wichtiger Nützlinge

Nützlinge sind lebende Organismen – außerhalb ihres Temperatur-/rF-Fensters bricht der Eischlupf oder die Jagdaktivität ein (De Courcy Williams et al., 2004; van Lenteren et al., 2018):

| Nützling | Zielschädling | Temperatur-Optimum | rF / Feuchte | Praxis-Hinweis |
| --- | --- | --- | --- | --- |
| ***Phytoseiulus persimilis*** | Spinnmilben (alle Stadien) | `20–27 °C` *(Ausfall `> 30 °C`)* | `≥ 60 % rF` *(ideal `65–75 %`)* | Schneller Spezialist für Vegi & Stretch; bei `< 55–60 % rF` in der Blüte vertrocknen Eier |
| ***Neoseiulus californicus*** | Spinn-, Weichhaut- & Rostmilben | `13–32 °C` *(ideal `20–30 °C`)* | `40–80 % rF` | Deutlich trockenheits- & hitzetoleranter als *P. persimilis* – erste Wahl für die Blüte |
| ***Amblyseius swirskii*** | Thripse (`L1`), Weiße Fliege, Weichhaut- & Rostmilben | `20–32 °C` *(ideal `25–28 °C`, inaktiv `< 18 °C`)* | `≥ 60 % rF` | Wärmeliebend; Zuchttütchen (Sachets) puffern die lokale Feuchte auch in trockeneren Zelten |
| ***Neoseiulus* (syn. *Amblyseius*) *cucumeris*** | Thripse (`L1`), Weichhautmilben | `20–27 °C` | `≥ 65–70 % rF` | Kältetoleranter als *A. swirskii*, aber empfindlich gegen trockene Luft (`< 60 % rF`) |
| ***Stratiolaelaps scimitus*** *(früher *Hypoaspis miles*)* | Trauermückenlarven, Thripspuppen, Wurzellaus-Nymphen | `15–30 °C` *(ideal `22–28 °C`)* | Gleichmäßig feuchtes Substrat | Bodenraubmilbe; ideal präventiv in Erde, Living Soil oder Kokos (Oberfläche nicht staubtrocken werden lassen) |
| ***Steinernema feltiae*** (`SF`-Nematoden) | Trauermückenlarven, Thripspuppen | `12–25 °C` Substrat *(ideal `15–22 °C`)* | Feuchtes Substrat *(Wasserfilm nötig)* | Licht-/UV-empfindlich (kurz vor Licht-Aus gießen); Substrat einige Tage feucht halten, nach `7–10 Tagen` wiederholen |
| **`Bti`** (*Bacillus thuringiensis* subsp. *israelensis*) | Trauermückenlarven (*Bradysia*) | `18–28 °C` Substrat | Feuchte oberste Substratschicht | Hochselektiv gegen Mückenlarven; problemlos mit Raubmilben & Nematoden kombinierbar, nach `7–10 Tagen` wiederholen |

> [!WARNING]
> **Eiserne Blüte-Regel & Spritzmittel-Sicherheit:** **Niemals Neemöl/Azadirachtin, Pflanzenöle, Netzschwefel, Kaliseife oder chemische Spritzmittel auf ausgebildete Blüten sprühen.** Rückstände lagern sich dauerhaft im klebrigen Harz an, verderben das Aroma und sind beim Erhitzen und Inhalieren gesundheitlich bedenklich (Schwefel tötet zudem Raubmilben). Auch **in der Wachstumsphase (Vegi)** gilt: **Schwefel und Öle (z. B. Neemöl) niemals mischen** und mindestens **`3–4 Wochen` (`21–30 Tage`)** Abstand einhalten (sonst starke Blattverbrennungen) – und niemals unter heißem LED-Licht (`> 28 °C`) sprühen, sondern erst kurz vor Licht-Aus. In der Blüte ausschließlich auf **Nützlinge**, mechanische Entfernung und ein sauberes Klima setzen.

## Krankheiten & Schimmelprävention

| Erreger | Erkennungsmerkmal | Hauptursache | Sofortmaßnahme |
| --- | --- | --- | --- |
| **Echter Mehltau** (*Golovinomyces ambrosiae*, syn. *G. spadiceus*; früher *G. cichoracearum* s. l.) | Weißer, mehlartiger Belag auf Blattoberseiten; lässt sich abwischen, kehrt aber rasch zurück | Eingeschleppte Sporen (Stecklinge, Kleidung, Zuluft) + dichtes, schlecht belüftetes Blätterdach. Anders als *Botrytis* braucht Mehltau **kein freies Wasser** (flüssiges Wasser hemmt Sporen teils sogar) und breitet sich schon bei moderater rF (`~20–25 °C`) aus; große Tag-Nacht-Sprünge fördern ihn zusätzlich (Punja et al., 2019) | Befallene Blätter vorsichtig entfernen und sofort eintüten, indirekte Umluft & Abluft verstärken, rF und Taupunktabstand strikt einhalten *(nur in der Vegi optional Kaliumhydrogencarbonat oder Netzschwefel – niemals auf Blüten!)* |
| ***Botrytis cinerea* (Grauschimmel / Budrot)** | Grau-braune, matschige Fäulnis **im Inneren** dichter Blüten; einzelne Zuckerblätter werden plötzlich gelb/trocken und lassen sich ohne Widerstand herausziehen | Taupunkt-Kondensation oder Mikroklima `> 90 % rF` im Inneren dichter Blüten (`rF > 55–60 %` in der späten Blüte; Williamson et al., 2007; Punja et al., 2019) | Umluft kurz ausschalten, **einen Beutel über die befallene Blüte stülpen und sie mit einer in `70-%`-Isopropanol desinfizierten Schere großzügig herausschneiden** (Sporen nicht abschütteln!; zwischen getrennten Pflanzen wegen HLVd Bleichlauge nutzen), rF auf `42–48 %` senken und alle dichten Tops täglich kontrollieren |
| **Wurzel- & Stammfäule (*Pythium* spp. & *Fusarium* spp.)** | *Pythium* (Eipilz/Oomyzet): schleimige, braune, faulig riechende Wurzeln; plötzliches Welken bei Licht trotz nassem Substrat. *Fusarium* (echter Pilz): Stammfußfäule, bräunlich verfärbte Leitbündel im unteren Stängel, plötzliches Welken einzelner Äste | Warmer (`> 24 °C`), sauerstoffarmer Wurzelraum oder Lichteinfall im Hydro-Tank (*Pythium*; Sutton et al., 2006) bzw. infizierte Stecklinge/Substrate (*Fusarium*; Punja et al., 2019) | Bei *Pythium*: Wasser/Wurzeln auf `18–20 °C` kühlen, Belüftung & Dryback erhöhen, Hydro-Tank lichtdicht machen und *Bacillus amyloliquefaciens* einsetzen. **Gefäß-*Fusarium* ist nicht heilbar** – betroffene Pflanzen samt Substrat entsorgen |
| **Umfallkrankheit / Damping-Off (*Pythium* / *Fusarium*)** | Der Stängel junger Sämlinge (Woche 1) wird am Boden dünn und braun, schnürt ein und kippt um | Tropfnasses, kühles, stickiges Anzuchtsubstrat unter geschlossener Haube | Umgefallene Sämlinge lassen sich nicht retten; mit nur leicht feuchtem, sterilem Substrat bei `24–25 °C` und belüfteter Haube neu starten |
| **Hop Latent Viroid (HLVd, „Dudding“)** | Gestauchte, spröde Pflanzen mit kleineren, luftigen, harzärmeren Blüten; Stecklinge bewurzeln schlecht, Mutterpflanzen bauen mit der Zeit ab – oft wochenlang ohne sichtbare Symptome | Übertragung über Pflanzensaft: verunreinigte Werkzeuge, infizierte Stecklinge und Mutterpflanzen (Adkar-Purushothama et al., 2023) | **Nicht heilbar.** Mutterpflanzen im Labor testen lassen (RT-PCR), positiv getestete Pflanzen entsorgen, harzfreie Klingen `≥ 1 Min.` in frisch verdünnte **`~0,5–1,0 %` NaOCl-Bleichlauge** tauchen (z. B. `10 %` einer `5–8-%`-Haushaltsbleiche bzw. `1 + 2` bei europäischer `2,5–3-%`-Bleiche – Etikett beachten; **`70-%`-Alkohol / -Isopropanol inaktiviert HLVd nicht**, Adkar-Purushothama et al., 2023; Punja et al., 2025) und mit getestetem Material oder Samen neu starten |

## Wöchentliche IPM-Routine

Zehn ruhige Minuten pro Woche ersparen einen Monat Krisenmanagement:

1. **Quarantäne für jeden fremden Steckling (`10–14 Tage` räumlich getrennt):** Eingeschleppte Klone sind die häufigste Quelle für Milben, Thripse, Wurzelläuse und Viroide.
2. **Passive Zuluft filtern** (feines Staub-/Insektennetz) und nie direkt nach der Gartenarbeit in derselben Kleidung ans Zelt gehen.
3. **Zeltboden sauber halten:** Abgefallene Blätter und Erdreste sofort entfernen (abgestorbenes Pflanzenmaterial bietet Nährboden für *Botrytis* und Trauermücken).
4. **`5–10 Min.` Lupen- & Klebetafel-Check pro Woche:** Einmal pro Woche Blattunterseiten (unten und Mitte), Hauptstängel, Substratoberfläche und Gelb-/Blautafeln (Frühwarnsystem, keine alleinige Bekämpfung) mit einer `30×`-Lupe prüfen – bei verdrehtem oder bronzefarbenem Neuaustrieb mit `60×–100×` nachkontrollieren.
5. **Scherenhygiene sauber trennen:** Harz und Pilzsporen mit `70-%`-Isopropanol entfernen. Zwischen verschiedenen Mutterpflanzen oder Klonen die harzfreie Klinge `1–2 Min.` in frisch angesetzter **`~0,5–1,0 %` Natriumhypochlorit-Bleichlauge** desinfizieren (z. B. `10 %` einer `5–8-%`-Haushaltsbleiche; genaue Verdünnung je nach Etikett inkl. europäischer `2,5–3-%`-Chlorreiniger siehe [07 Training](./07-training-und-pflanzenfuehrung.md)). In direkten HLVd-Tests im Pflanzensaft wirkte frische Bleichlauge deutlich zuverlässiger als Virkon S (Punja et al., 2025). **Bleichlauge niemals mit Säuren (z. B. pH-Minus) mischen** – es entsteht giftiges Chlorgas.

## So hilft KrautControl

- **Proaktive Schimmel- & Taupunkt-Überwachung:** Überwacht `condensation_risk` (**Kondensations- / Schimmelrisiko**), `lung_room_mold_risk` und strenge Spätblüte-Grenzen (`≤ 52 %` hartes rF-Maximum, `≥ 3,5 °C` Taupunktabstand) rund um die Uhr, damit *Botrytis* gar nicht erst ein Kondensationsfenster bekommt.
- **Interaktive Dashboard-Diagnose & schreibgeschützter KI-Grow-Check:** Im Tab **Kraut-Guide → Diagnose** wählst du Blattbereich und Symptom und siehst sofort passende Live-Werte, Prüfschritte und Verwechslungshinweise. Mit einer optionalen `ai_task.*`-Entität startet **Mit KI-Check prüfen** (oder der Tab **KI-Check** bzw. die Blaupause **KrautControl: AI Grow Check (Read-Only via HA AI Task)**) eine rein lesende Auswertung aus Live-Daten, Verlauf, optionalen Lichtphasen-Kamerabildern (nachts strikt gesperrt) und bis zu `3` temporären Blatt-Nahaufnahmen, die direkt danach gelöscht werden (null KI in der Klimaregelung).
- **Störlicht-, Sensor- & Wurzelzonen-Wächter:** **Störlicht (Blüte-Dunkelphase)** (`dark_period_light_leak`) warnt sofort bei geöffneter Zelttür oder aktiver Lampe während photoperiodischer Nächte gegen Störlicht-Zwitter; **Sensor-Fusion eingeschränkt** (`sensor_degraded`) erkennt hängende oder stark abweichende Sonden, und **Tank-Abweichung (EC/pH/Temp.)** (`reservoir_nutrient_drift`) meldet zu warme Nährlösungen (`> 24 °C`) oder pH-/EC-Drift, bevor *Pythium* oder Lockout entstehen.
- **Sicherheits-Alarme & IPM-Tagebuch:** Die Blaupause **KrautControl: Critical Safety & Outage Alerts** meldet Lecks, Ausfälle, Störlicht und Schimmelrisiken direkt aufs Smartphone; im **Grow-Tagebuch & Verlauf** lassen sich Lupenchecks, Nützlings-Ausbringungen und Erholungsverläufe sauber mit dem Tag **`IPM / Gesundheit`** und Fotos dokumentieren.

## Wissenschaftliche Quellen

- Marschner, P. (Hrsg.). (2012). *Marschner's Mineral Nutrition of Higher Plants* (3. Aufl.). Academic Press. *(Diagnose-Zuordnung mobiler vs. immobiler Mangelsymptome am Blatt.)*
- Cockson, P., Landis, H., Smith, T., Hicks, K., & Whipker, B. E. (2019). *Characterization of Nutrient Disorders of Ca…is sativa*. Applied Sciences, 9(20), 4432. DOI: [10.3390/app9204432](https://doi.org/10.3390/app9204432). *(Experimentelle Dokumentation typischer Makro- und Mikronährstoff-Mangelsymptome bei Kraut.)*
- van Lenteren, J. C., Bolckmans, K., Köhl, J., Ravensberg, W. J., & Urbaneja, A. (2018). *Biological control using invertebrates and microorganisms: plenty of new opportunities*. BioControl, 63(1), 39–59. DOI: [10.1007/s10526-017-9801-4](https://doi.org/10.1007/s10526-017-9801-4). *(Wissenschaftliche Basis biologischer Schädlingsbekämpfung mit Raubmilben, Nematoden und Bti.)*
- Cranshaw, W., Schreiner, M., Britt, K., Kuhar, T. P., McPartland, J., & Grant, J. (2019). *Developing Insect Pest Management Systems for Hemp in the United States: A Work in Progress*. Journal of Integrated Pest Management, 10(1), 26. DOI: [10.1093/jipm/pmz023](https://doi.org/10.1093/jipm/pmz023). *(Biologie und IPM-Bestimmung von Rost-/Weichhautmilben, Spinnmilben, Blattläusen und Thripsen.)*
- De Courcy Williams, M. E., Kravar-Garde, L., Fenlon, J. S., & Sunderland, K. D. (2004). *Phytoseiid mites in protected crops: the effect of humidity and food availability on egg hatch and adult life span of Iphiseius degenerans, Neoseiulus cucumeris, N. californicus and Phytoseiulus persimilis (Acari: Phytoseiidae)*. Experimental & Applied Acarology, 32(1–2), 1–13. DOI: [10.1023/B:APPA.0000018170.46836.11](https://doi.org/10.1023/B:APPA.0000018170.46836.11). *(Einfluss von Luftfeuchtigkeit auf Eischlupf und Lebensdauer von P. persimilis, N. californicus und N. cucumeris.)*
- Cranshaw, W., & Wainwright-Evans, S. (2020). *Ca…is sativa as a Host of Rice Root Aphid (Hemiptera: Aphididae) in North America*. Journal of Integrated Pest Management, 11(1), 15. DOI: [10.1093/jipm/pmaa008](https://doi.org/10.1093/jipm/pmaa008). *(Biologie, Verwechslung mit Trauermücken und Indoor-IPM gegen Wurzelläuse.)*
- Williamson, B., Tudzynski, B., Tudzynski, P., & van Kan, J. A. L. (2007). *Botrytis cinerea: the cause of grey mould disease*. Molecular Plant Pathology, 8(5), 561–580. DOI: [10.1111/j.1364-3703.2007.00417.x](https://doi.org/10.1111/j.1364-3703.2007.00417.x). *(Mikroklima-Feuchte, Kondensation und Infektionsbiologie von Botrytis.)*
- Punja, Z. K., Collyer, D., Scott, C., Lung, S., Holmes, J., & Sutton, D. (2019). *Pathogens and Molds Affecting Production and Quality of Ca…is sativa L.* Frontiers in Plant Science, 10, 1120. DOI: [10.3389/fpls.2019.01120](https://doi.org/10.3389/fpls.2019.01120). *(Epidemiologie von Echtem Mehltau, Botrytis-Budrot sowie Pythium- und Fusarium-Wurzelerregern im Indoor-Anbau.)*
- Sutton, J. C., Sopher, C. R., Owen-Going, T. N., Liu, W., Grodzinski, B., Hall, J. C., & Benchimol, R. L. (2006). *Etiology and epidemiology of Pythium root rot in hydroponic crops: current knowledge and perspectives*. Summa Phytopathologica, 32(4), 307–321. DOI: [10.1590/S0100-54052006000400001](https://doi.org/10.1590/S0100-54052006000400001). *(Wurzel-Hypoxie, warme Nährlösungen und Pythium-Prävention.)*
- Adkar-Purushothama, C. R., Sano, T., & Perreault, J.-P. (2023). *Hop Latent Viroid: A Hidden Threat to the Ca…is Industry*. Viruses, 15(3), 681. DOI: [10.3390/v15030681](https://doi.org/10.3390/v15030681). *(Übertragung von HLVd über Scheren/Stecklinge, „Dudding“-Symptome und RT-PCR-Tests.)*
- Punja, Z. K., Scott, C., Tso, H. H., Munz, J., & Buirs, L. (2025). *Transmission, Spread, Longevity and Management of Hop Latent Viroid, a Widespread and Destructive Pathogen Affecting Ca…is (Ca…is sativa L.) Plants in North America*. Plants, 14(5), 830. DOI: [10.3390/plants14050830](https://doi.org/10.3390/plants14050830). *(Direkte HLVd-Desinfektionstests: Frisch verdünnte Bleichlauge baut HLVd-RNA im Pflanzensaft zuverlässig ab, während Alkohole versagen und Virkon im Pflanzensaft kaum wirkt.)*

---

[← 07 – Training & Pflanzenführung](./07-training-und-pflanzenfuehrung.md) · [🏠 Handbuch-Start](./README.md) · [🌐 English](../en/08-diagnostics-pests-and-ipm.md) · [Weiter: 09 – Ernte, Trocknung & Curing →](./09-ernte-trocknung-und-curing.md)
