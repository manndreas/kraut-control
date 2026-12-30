# Kraut-Praxis-Handbuch (Deutsch)

[🏠 KrautControl-Startseite](../../../README.md) · [🌐 English](../en/README.md) · [📖 Glossar](./glossar.md) · [📊 Dashboard-Doku](../../DASHBOARD.md)

Willkommen im **Kraut-Praxis-Handbuch** – einem kompakten, wissenschaftlich fundierten Gesamtwerk rund um **Kraut** in drei Teilen: vom ersten Growbox-Aufbau und der Ernte (Teil I) über Terpene, Weiterverarbeitung und das `ECS` (Teil II) bis zu Kulturgeschichte, Mythencheck und Regelungstechnik (Teil III). Jedes Kapitel liest sich in rund `6–8 Min.`, verbindet klare Praxis mit peer-reviewter Wissenschaft und verknüpft den Anbau direkt mit der Physik-Engine und dem Home-Assistant-Dashboard von **KrautControl**.

> [!TIP]
> **Auch direkt in Home Assistant verfügbar:** Im Tab **Kraut-Guide** des KrautControl-Seitenleisten-Dashboards stehen ein interaktives Blatt-Diagnose-Tool, der optionale schreibgeschützte **KI-Check**, PPFD-/DLI-, Blatt-VPD-, Nacht-, EC-/RO-Mix- und Kalibrierungs-/Salztest-Rechner, Live-Zielwerttabellen, das nach 3 Teilen gegliederte Handbuch sowie automatische phasenabhängige Tipps in der Tagebuch-Ansicht (**Durchgang & Tagebuch**) jeder Growbox bereit.

## Schnelle Lesepfade

Nicht sicher, wo der Einstieg am sinnvollsten ist? Die folgenden Lesepfade führen direkt zum jeweiligen Ziel:

- **Der erste Durchgang aus Samen:** [00 Planung & Setup](./00-planung-und-setup-basics.md) → [01 Genetik](./01-genetik-und-botanik.md) → [03 Licht](./03-licht-und-photosynthese.md) → [04 Klima & VPD](./04-klima-vpd-und-luftfuehrung.md) → [05 Substrate](./05-substrate-und-wurzelzone.md) → [06 Nährstoffe](./06-naehrstoffe-ph-und-ec.md) *(Kap. 02 gern später lesen)*
- **Mutterpflanzen, Stecklinge & eigene Zucht:** [01 Genetik](./01-genetik-und-botanik.md) → [02 Vermehrung, Stecklinge & Zucht](./02-vermehrung-stecklinge-und-zucht.md) → [08 Diagnose & `HLVd`-Hygiene](./08-diagnose-schaedlinge-und-ipm.md)
- **An den Blättern stimmt etwas nicht:** Direkt zu [08 Diagnose, Schädlinge & IPM](./08-diagnose-schaedlinge-und-ipm.md) und [06 Nährstoffe, pH & EC](./06-naehrstoffe-ph-und-ec.md)
- **Ernte, Aroma & Weiterverarbeitung:** [09 Ernte, Trocknung & Curing](./09-ernte-trocknung-und-curing.md) → [10 Terpene & Genuss](./10-terpene-aroma-und-genuss.md) → [11 Hash, Rosin & Edibles](./11-weiterverarbeitung-hash-rosin-und-edibles.md) → [12 ECS & Wirkung](./12-ecs-wirkstoffe-und-wirkung.md)
- **Ertrag & Qualität verfeinern:** Fokus auf [03 Licht & DLI](./03-licht-und-photosynthese.md), [05 Crop Steering](./05-substrate-und-wurzelzone.md), [07 Pflanzenführung](./07-training-und-pflanzenfuehrung.md) und [10 Terpene & Aroma](./10-terpene-aroma-und-genuss.md)
- **Hintergrund, Mythen & Technik:** [13 Kulturgeschichte](./13-kulturgeschichte-domestizierung-und-nutzpflanze.md) · [14 Wissenschaft vs. Bro-Science](./14-wissenschaft-vs-bro-science.md) · [15 Physik & Regelungstechnik](./15-physik-formeln-und-regelungstechnik.md)

> [!NOTE]
> **Rechtlicher Hinweis:** Dieses Handbuch dient ausschließlich der sachlichen Gartenbau- und Wissenschaftsinformation und ersetzt weder Rechts- noch medizinische Beratung. Regeln zu Anbau, Vermehrung, Weiterverarbeitung, Besitz und Konsum unterscheiden sich je nach Land und Region stark und ändern sich regelmäßig – bitte informiere dich vorab eigenverantwortlich über die aktuell geltenden Bestimmungen an deinem Wohnort.

## Kapitelübersicht

### Teil I – Anbau & Ernte (`00`–`09`)

| # | Kapitel | Lesezeit | Schwerpunkte | KrautControl-Tech-Doku |
| --- | --- | --- | --- | --- |
| **00** | [Planung & Setup-Basics](./00-planung-und-setup-basics.md) | ~6 Min. | Growbox-Größe, Höhenrechnung, Stellplatz/Lung Room, LED- & Abluft-Größe, Unterdruck, AKF-rF, Starter-Set, Sicherheit & Lichtdichtheit | [Setup-Guide](../../SETUP.md) |
| **01** | [Genetik & Botanik](./01-genetik-und-botanik.md) | ~6 Min. | Samen-/Sortenwahl, Genotyp/Chemotyp, Photoperiodisch vs. Autoflower, Keimung, Störlicht inkl. `850-nm`-NIR | [Setup-Guide](../../SETUP.md) |
| **02** | [Vermehrung, Stecklinge & Zucht-Grundlagen](./02-vermehrung-stecklinge-und-zucht.md) | ~7 Min. | Mutterpflanzen, Stecklinge bewurzeln (`IBA`, unbeschnittene Blätter), `HLVd`-Bleichlaugen-Hygiene, `F1`/`F2`/`IBL`/`S1`/`BX`, `STS`-Feminisierung & Saatgut-Lagerung | [Setup-Guide](../../SETUP.md) |
| **03** | [Licht & Photosynthese](./03-licht-und-photosynthese.md) | ~6 Min. | LED-Auswahl, PAR-/ePAR-Spektrum, PPFD vs. DLI, Lux-Umrechnung, Lampenabstand, CO₂ & Lichtsättigung | [Phasen & VPD](../../PHASES_AND_VPD.md) |
| **04** | [Klima, VPD & Luftführung](./04-klima-vpd-und-luftfuehrung.md) | ~7 Min. | Temperatur-/rF-Grundlagen, Blatt-VPD, Grenzschicht, DIF, Nacht-Spikes, WRG/ERV, Lüfter- & Sensorposition | [Phasen & VPD](../../PHASES_AND_VPD.md) |
| **05** | [Substrate & Wurzelzone](./05-substrate-und-wurzelzone.md) | ~7 Min. | Erde, Living Soil, Kokos oder Hydro wählen; Topfgrößen, Gieß-Basics, moderater Dryback & Crop Steering | [Bewässerung](../../IRRIGATION.md) |
| **06** | [Nährstoffe, pH & EC](./06-naehrstoffe-ph-und-ec.md) | ~7 Min. | Mineralisch vs. organisch, Mischreihenfolge, Alkalinität/KH, `NO₃⁻`/`NH₄⁺`-pH-Drift, mobil vs. immobil, EC/PPM & Ausschleichen | [Bewässerung](../../IRRIGATION.md) |
| **07** | [Training & Pflanzenführung](./07-training-und-pflanzenfuehrung.md) | ~6 Min. | Strategie-Wahl, Apikaldominanz, LST, Topping, Mainlining, SCROG, SOG, Lollipopping, Entlaubung, Stretch, Thigmomorphogenese & HLVd-Hygiene | [Steuerung](../../CONTROLS.md) |
| **08** | [Diagnose, Schädlinge & IPM](./08-diagnose-schaedlinge-und-ipm.md) | ~7 Min. | Ruhige 4-Schritt-Diagnose, Entscheidungsbaum, Mängel, Schädlinge inkl. Weichhaut-/Rostmilben & Wurzelläusen, Nützlings-Optima, Schimmel, HLVd & IPM | [Diagnose](../../DIAGNOSTICS.md) |
| **09** | [Ernte, Trocknung & Curing](./09-ernte-trocknung-und-curing.md) | ~7 Min. | Ernte-Vorbereitung, Trichom-Reife, Nass- vs. Trocken-Trimm, `60/60`-Physik, Wasseraktivität (`aw`/ASTM), Curing-Gläser & Lagerung | [Trocknung & Curing](../../DRYING_AND_CURING.md) |

### Teil II – Aroma, Weiterverarbeitung & Wirkung (`10`–`12`)

| # | Kapitel | Lesezeit | Schwerpunkte | KrautControl-Tech-Doku |
| --- | --- | --- | --- | --- |
| **10** | [Terpene, Aroma & Genusswissenschaft](./10-terpene-aroma-und-genuss.md) | ~7 Min. | Mono-/Sesquiterpene, flüchtige Schwefelverbindungen (VSCs) & Ester, Aroma-Erhalt, Decarboxylierung, Verdampfung vs. Verbrennung, Entourage-Evidenz & Sensorik | [Trocknung & Curing](../../DRYING_AND_CURING.md) |
| **11** | [Weiterverarbeitung & Veredelung: Hash, Rosin & Edibles](./11-weiterverarbeitung-hash-rosin-und-edibles.md) | ~7 Min. | Lösungsmittelfreies Dry Sift & Ice-Water-Hash (`µm`-Siebe), Rosin-Pressen, Öl-/Butter-Infusionen, `11-OH-THC`, Dosier-Formel & Küchensicherheit | [Trocknung & Curing](../../DRYING_AND_CURING.md) |
| **12** | [ECS, Wirkstoffe & verantwortungsvoller Umgang](./12-ecs-wirkstoffe-und-wirkung.md) | ~7 Min. | `CB1`/`CB2`-Rezeptoren, `AEA`/`2-AG`, `THC`/`CBD`/`CBG`/`CBN`/`THCV`, Zeitverlauf je Anwendungsform, biphasische Dosis, Toleranz, `CYP450` & Risiken | – |

### Teil III – Hintergrund, Wissenschaft & Technik (`13`–`15`)

| # | Kapitel | Lesezeit | Schwerpunkte | KrautControl-Tech-Doku |
| --- | --- | --- | --- | --- |
| **13** | [Kulturgeschichte, Domestizierung & Nutzpflanze](./13-kulturgeschichte-domestizierung-und-nutzpflanze.md) | ~7 Min. | Ostasien-Domestizierung (`~10.000 v. Chr.`), Pamir-Räucherschalen, Seefahrtshanf, historische Arzneibücher, Prohibition, ECS-Entdeckung & moderne Hybriden | – |
| **14** | [Wissenschaft vs. Bro-Science](./14-wissenschaft-vs-bro-science.md) | ~6 Min. | Faktencheck zu `48–72 Std.` Dunkelheit, Spülen/Flushing, weißer Asche, Eiswasser, Melasse, PK-Boostern, UV-A/B, Indica/Sativa & echten Hebeln | [Phasen & VPD](../../PHASES_AND_VPD.md) |
| **15** | [Physik, Formeln & Regelungstechnik](./15-physik-formeln-und-regelungstechnik.md) | ~8 Min. | Exakte Engine-Formeln: Magnus-Dampfdruck, Blatt-VPD, ideales Gasgesetz (`g/m³`), WRG-/ERV-Bilanz, AKF-Verschleiß, Median-Fusion, PI-Anti-Windup & `P0`–`P4` | [Phasen & VPD](../../PHASES_AND_VPD.md) |

## Durchgangs-Zeitplan auf einen Blick

Ein typischer photoperiodischer Durchgang ab Samen – Autoflowers durchlaufen dieselben Schritte ohne Lichtumstellung in `~10–13 Wochen`:

| Wann | Phase | Wichtigste Aufgaben | Kapitel |
| --- | --- | --- | --- |
| **Vor Tag 0** | Planung & Aufbau | Zelt aufbauen, `24–48 Std.` leer laufen lassen und Klima testen, Störlicht prüfen | [00](./00-planung-und-setup-basics.md) |
| **Woche 1–2** | Keimung, Anzucht & Sämling | Sanftes Licht (`6–12` DLI Anzucht, `12–18` DLI Sämling), kleine Gießmengen, ggf. Anzuchthaube | [01](./01-genetik-und-botanik.md), [02](./02-vermehrung-stecklinge-und-zucht.md), [05](./05-substrate-und-wurzelzone.md) |
| **Woche 3–6+** | Vegi | DLI steigern, LST/Topping starten, umtopfen, wöchentlich auf Schädlinge prüfen | [03](./03-licht-und-photosynthese.md), [06](./06-naehrstoffe-ph-und-ec.md), [07](./07-training-und-pflanzenfuehrung.md), [08](./08-diagnose-schaedlinge-und-ipm.md) |
| **Blütewoche 1–3** | Stretch (`12/12`) | Störlicht (inkl. Kamera-NIR) abdichten, LED mitführen, Lollipopping `ca. Tag 18–21`, Stütznetz einziehen | [04](./04-klima-vpd-und-luftfuehrung.md), [07](./07-training-und-pflanzenfuehrung.md) |
| **Blütewoche 4–7** | Frühe / mittlere Blüte | Spitzen-DLI, Blüte-VPD, keine Blattspritzungen mehr, Nacht-rF-Spitzen im Blick | [03](./03-licht-und-photosynthese.md), [04](./04-klima-vpd-und-luftfuehrung.md), [08](./08-diagnose-schaedlinge-und-ipm.md) |
| **Letzte 2–3 Wochen** | Späte Blüte | rF `42–48 %`, DLI/EC sanft absenken, täglich *Botrytis*- und Trichom-Check | [06](./06-naehrstoffe-ph-und-ec.md), [09](./09-ernte-trocknung-und-curing.md), [10](./10-terpene-aroma-und-genuss.md) |
| **Ernte + `10–14 Tage`** | Trocknung | Langsame `60/60`-Trocknung in voller Dunkelheit | [09](./09-ernte-trocknung-und-curing.md), [10](./10-terpene-aroma-und-genuss.md) |
| **Danach `2–8 Wochen`** | Curing & Veredelung | Gläser bei `58–62 % rF` (`12–24 Std.` Ausgleich), bei Bedarf lüften, danach lagern oder weiterverarbeiten | [09](./09-ernte-trocknung-und-curing.md), [10](./10-terpene-aroma-und-genuss.md), [11](./11-weiterverarbeitung-hash-rosin-und-edibles.md) |

## Glossar

Ein Gartenbau-, Aroma-, Wirkstoff-, Physik- oder KrautControl-Fachbegriff gesucht? Das eigenständige **[📖 Kraut-Glossar (`103` Begriffe inkl. Kapitel-Links)](./glossar.md)** bietet schnelle Antworten – auch direkt in Home Assistant durchsuchbar unter **Kraut-Guide → Handbuch → Glossar**.

## Schnellreferenz – KrautControl-Zielwerte im Überblick

Alle Werte in diesem Handbuch entsprechen exakt den eingebauten KrautControl-Profilen:

| Phase | Photoperiode (Photo / Auto) | Tag-Temp. | Nacht-Temp. | Ziel-rF | Blatt-VPD | Ziel-DLI (`mol/m²/d`) |
| --- | --- | --- | --- | --- | --- | --- |
| **Anzucht / Stecklinge** | `18/6` / `18–20 Std.` | `24,5–26,0 °C` | `22,0–23,5 °C` | `63–66 %`* | `0,30–0,60 kPa` | `6–12` |
| **Sämling / Steckling** | `18/6` / `18–20 Std.` | `24,0–25,0 °C` | `21,5–22,5 °C` | `65–68 %`* | `0,40–0,80 kPa` | `12–18` |
| **Frühe Vegi** | `18/6` / `18–20 Std.` | `24,5–25,5 °C` | `21,0–22,0 °C` | `60–65 %` | `0,80–1,00 kPa` | `20–30` |
| **Späte Vegi** | `18/6` / `18–20 Std.` | `24,5–25,5 °C` | `20,5–21,5 °C` | `55–60 %` | `0,90–1,20 kPa` | `30–40` |
| **Stretch / Übergang** | `12/12` / unverändert | `24,0–25,0 °C` | `22,0–23,0 °C` | `52–58 %` | `1,00–1,30 kPa` | `35–45` |
| **Frühe / mittlere Blüte** | `12/12` / unverändert | `24,0–25,0 °C` | `20,0–21,0 °C` | `48–52 %` | `1,20–1,40 kPa` | `40–50` |
| **Späte Blüte / Reife** | `12/12` / unverändert | `22,0–24,0 °C` | `18,0–20,0 °C` | `42–48 %` | `1,30–1,60 kPa` | `35–45` |
| **Trocknung (`60/60`)** | `0/24` (gesperrt) | `18,0–20,0 °C` | `18,0–20,0 °C` | `55–60 %` | `0,75–1,05 kPa` | – |
| **Curing / Standby** | `0/24` (aus) | `17,0–21,0 °C` | `17,0–21,0 °C` | `58–62 %` (`max. 64 %`) | – | – |

*\*Mit Anzuchthaube oder ohne Aktivkohlefilter: `75–85 %` (`max. 88 %`) in Anzucht / Stecklinge und `65–72 %` (`max. 75 %`) in Sämling / Steckling. Blatt-VPD-Zielbänder gelten für die aktive Lichtphase; nachts schließen sich die Stomata, sodass Taupunktabstand und rF-Obergrenze Vorrang haben (bei der `60/60`-Trocknung beschreibt `0,75–1,05 kPa` den Luft-/Oberflächen-VPD).*

## Weiterführende Standardwerke & Fachliteratur

Zusätzlich zu den peer-reviewten Fachartikeln am Ende jedes Kapitels bieten diese anerkannten Standardwerke fundierte Vertiefung – bewusst ausgewählt als **wissenschaftliche Fachliteratur** statt populärer Foren-„Grow-Bibeln“, in denen sich oft widerlegte Mythen halten (vgl. [Kap. 14](./14-wissenschaft-vs-bro-science.md)):

- **Pflanzenphysiologie & Indoor-Klima:**
  - Taiz, L., Zeiger, E., Møller, I. M., & Murphy, A. (2022). *Plant Physiology and Development* (7. Aufl., Sinauer Associates / Oxford University Press) – internationales Standardwerk zu Photosynthese, Transpiration, Wasserhaushalt, Mineralstoffernährung und Phytohormonen.
  - Prof. Bruce Bugbee / Utah State University Crop Physiology Laboratory – frei zugängliche Fachvorträge und peer-reviewte Publikationen zu PPFD/DLI, Lichtspektren, VPD und kontrolliertem Indoor-Anbau.
- **Botanik, Evolution & Kulturgeschichte:**
  - Small, E. (2016). *Ca…is: A Complete Guide* (CRC Press / Taylor & Francis) – umfassendes wissenschaftliches Nachschlagewerk zu Botanik, Taxonomie, Domestizierung, Faser-/Samenhanf und Kulturgeschichte.
  - Clarke, R. C., & Merlin, M. D. (2013). *Ca…is: Evolution and Ethnobotany* (University of California Press) – interdisziplinäres Standardwerk zu Ursprung, früher Domestizierung und globaler Verbreitung.
- **Anbauwissenschaft & Bodenbiologie:**
  - Chandra, S., Lata, H., & ElSohly, M. A. (Hrsg., 2017). *Ca…is sativa L. – Botany and Biotechnology* (Springer) – wissenschaftlicher Sammelband zu Vermehrung, Zucht, Drüsentrichomen, Sekundärmetaboliten und Biotechnologie.
  - Lowenfels, J., & Lewis, W. (2010). *Teaming with Microbes: The Organic Gardener's Guide to the Soil Food Web* (Timber Press) – verständlicher Klassiker zu Bodenmikrobiologie, Mykorrhiza und den Grundlagen von Living Soil.
- **Diagnose, Schädlinge & Pflanzenschutz (IPM):**
  - McPartland, J. M., Clarke, R. C., & Watson, D. P. (2000). *Hemp Diseases and Pests: Management and Biological Control* (CABI Publishing) – klassisches Fachbuch zur Bestimmung und biologischen Regulierung von Schädlingen, Pilzen und Pathogenen.
- **Wirkstoffe, `ECS` & Risikominimierung:**
  - Pertwee, R. G. (Hrsg., 2014). *Handbook of Ca…is* (Oxford University Press) – akademisches Referenzwerk zu Pharmakologie, `ECS`, pflanzlichen Wirkstoffen und klinischer Forschung.
  - Fischer, B. et al. (2022). *Lower-Risk Ca…is Use Guidelines (LRCUG)* (*International Journal of Drug Policy*, 99, 103381; DOI: [10.1016/j.drugpo.2021.103381](https://doi.org/10.1016/j.drugpo.2021.103381)) – frei zugängliche, evidenzbasierte internationale Empfehlungen zur Risikominimierung.

---

[Jetzt lesen: Kapitel 00 – Planung & Setup-Basics →](./00-planung-und-setup-basics.md)
