# Kraut-Praxis-Handbuch (Deutsch)

[🏠 KrautControl Startseite](../../../README.md) · [🌐 English](../en/README.md) · [📊 Dashboard-Doku](../../DASHBOARD.md)

Willkommen im **Kraut-Praxis-Handbuch** — einem kompakten, wissenschaftlich fundierten Leitfaden für den Indoor-Anbau von **Kraut**, vom ersten Zeltkauf bis zur sauber gereiften Ernte im Glas. Jedes Kapitel liest sich in rund 5–6 Minuten, verbindet konkrete Praxis-Basics (Growbox-Größe, Substrat- und Düngerwahl, Gießrhythmus, ruhige Fehlersuche) mit echter Pflanzenphysiologie und verknüpft alles direkt mit der Physik-Engine und dem Home-Assistant-Dashboard von **KrautControl**.

> [!TIP]
> **Auch direkt in Home Assistant verfügbar:** Öffne den Tab **Kraut-Guide** in deinem KrautControl-Sidebar-Dashboard für ein interaktives Blatt-Diagnose-Tool, PPFD/DLI- & Blatt-VPD-Rechner, Live-Zielwerttabellen sowie automatische phasenabhängige Tipps in jedem Growbox-Cockpit.

## Schnelle Lesepfade

Nicht sicher, wo du anfangen sollst? Wähle den Pfad, der gerade zu deinem Ziel passt:

- **Dein erster Grow von Grund auf:** [00 Planung & Setup](./00-planung-und-setup-basics.md) → [01 Genetik](./01-genetik-und-botanik.md) → [04 Substrate](./04-substrate-und-wurzelzone.md) → [05 Nährstoffe](./05-naehrstoffe-ph-und-ec.md)
- **Licht & Klima sauber einrichten:** [02 Licht & Photosynthese](./02-licht-und-photosynthese.md) → [03 Klima, VPD & Luftführung](./03-klima-vpd-und-luftfuehrung.md)
- **An den Blättern stimmt etwas nicht:** Direkt zu [07 Diagnose, Schädlinge & IPM](./07-diagnose-schaedlinge-und-ipm.md) und [05 Nährstoffe, pH & EC](./05-naehrstoffe-ph-und-ec.md)
- **Kurz vor der Ernte:** Lies [08 Ernte, Trocknung & Curing](./08-ernte-trocknung-und-curing.md) und [09 Wissenschaft vs. Bro-Science](./09-wissenschaft-vs-bro-science.md)
- **Ertrag & Qualität verfeinern:** Fokus auf [02 Licht & DLI](./02-licht-und-photosynthese.md), [04 Crop Steering](./04-substrate-und-wurzelzone.md) und [06 Pflanzenführung](./06-training-und-pflanzenfuehrung.md)
- **Neugierig auf die Mathematik dahinter:** Direkt zu [10 Physik, Formeln & Regelungstechnik](./10-physik-formeln-und-regelungstechnik.md)

## Kapitelübersicht

| # | Kapitel | Lesezeit | Schwerpunkte | KrautControl Tech-Doku |
| --- | --- | --- | --- | --- |
| **00** | [Planung & Setup-Basics](./00-planung-und-setup-basics.md) | ~6 Min. | Growbox-Größe, Höhenrechnung, Stellplatz/Lung Room, LED- & Abluft-Größe, Starter-Set, Sicherheit & Gesetze | [Setup-Guide](../../SETUP.md) |
| **01** | [Genetik & Botanik](./01-genetik-und-botanik.md) | ~5 Min. | Samen-/Sortenwahl, Genotyp vs. Phänotyp, Photoperiodisch vs. Autoflower, Keimung, Stress | [Setup-Guide](../../SETUP.md) |
| **02** | [Licht & Photosynthese](./02-licht-und-photosynthese.md) | ~5 Min. | LED-Auswahl, PAR-Spektrum, PPFD vs. DLI, Lampenabstand, CO₂ & Lichtsättigung | [Phasen & VPD](../../PHASES_AND_VPD.md) |
| **03** | [Klima, VPD & Luftführung](./03-klima-vpd-und-luftfuehrung.md) | ~6 Min. | Temp-/rF-Grundlagen, Blatt-VPD, Stomata, Nacht-Spikes, Lüfter- & Sensorposition | [Phasen & VPD](../../PHASES_AND_VPD.md) |
| **04** | [Substrate & Wurzelzone](./04-substrate-und-wurzelzone.md) | ~6 Min. | Erde, Living Soil, Coco oder Hydro wählen; Topfgrößen, Gieß-Basics, Dryback & Crop Steering | [Bewässerung](../../IRRIGATION.md) |
| **05** | [Nährstoffe, pH & EC](./05-naehrstoffe-ph-und-ec.md) | ~6 Min. | Mineralisch vs. organisch wählen, Mischreihenfolge, mobil vs. immobil, pH/EC & Lockout | [Bewässerung](../../IRRIGATION.md) |
| **06** | [Training & Pflanzenführung](./06-training-und-pflanzenfuehrung.md) | ~5 Min. | Strategie-Wahl, Apikaldominanz, LST, Topping, Mainlining, SCROG, SOG, Entlaubung & Stützen | [Steuerung](../../CONTROLS.md) |
| **07** | [Diagnose, Schädlinge & IPM](./07-diagnose-schaedlinge-und-ipm.md) | ~6 Min. | Ruhige 4-Schritt-Diagnose, Entscheidungsbaum, Mängel, Schädlinge inkl. Weichhaut-/Rostmilben, Schimmel, HLVd, IPM | [Diagnose](../../DIAGNOSTICS.md) |
| **08** | [Ernte, Trocknung & Curing](./08-ernte-trocknung-und-curing.md) | ~5 Min. | Ernte-Vorbereitung, Trichom-Reife, Nass- vs. Trocken-Trimm, `60/60`-Physik, Curing-Fahrplan, Lagerung | [Trocknung & Curing](../../DRYING_AND_CURING.md) |
| **09** | [Wissenschaft vs. Bro-Science](./09-wissenschaft-vs-bro-science.md) | ~5 Min. | Faktencheck zu 48 h Dunkelheit, Spülen/Flushing, Eiswasser, PK-Boostern, UV-B, Indica/Sativa & echten Hebeln | [Phasen & VPD](../../PHASES_AND_VPD.md) |
| **10** | [Physik, Formeln & Regelungstechnik](./10-physik-formeln-und-regelungstechnik.md) | ~7 Min. | Exakte Engine-Formeln: Magnus-Dampfdruck, Blatt-VPD, ideales Gasgesetz (`g/m³`), AKF-Verschleiß, DLI/PPFD, Sensorfusion & PI-Anti-Windup | [Phasen & VPD](../../PHASES_AND_VPD.md) |

## Grow-Zeitplan auf einen Blick

Ein typischer photoperiodischer Durchgang ab Samen — Autoflowers durchlaufen dieselben Schritte ohne Lichtumstellung in `~10–13` Wochen:

| Wann | Phase | Wichtigste Aufgaben | Kapitel |
| --- | --- | --- | --- |
| **Vor Tag 0** | Planung & Aufbau | Zelt aufbauen, `24–48 h` leer laufen lassen und Klima testen, Störlicht prüfen | [00](./00-planung-und-setup-basics.md) |
| **Woche 1–2** | Keimung & Sämling | Sanftes Licht (`12–18` DLI), kleine Gießmengen, ggf. Anzuchthaube | [01](./01-genetik-und-botanik.md), [04](./04-substrate-und-wurzelzone.md) |
| **Woche 3–6+** | Vegi | DLI steigern, LST/Topping starten, umtopfen, wöchentlich auf Schädlinge prüfen | [02](./02-licht-und-photosynthese.md), [05](./05-naehrstoffe-ph-und-ec.md), [06](./06-training-und-pflanzenfuehrung.md), [07](./07-diagnose-schaedlinge-und-ipm.md) |
| **Blütewoche 1–3** | Stretch (`12/12`) | Störlicht abdichten, LED mitführen, Lollipopping ca. Tag `18–21`, Stütznetz einziehen | [03](./03-klima-vpd-und-luftfuehrung.md), [06](./06-training-und-pflanzenfuehrung.md) |
| **Blütewoche 4–7** | Frühe / mittlere Blüte | Spitzen-DLI, Blüte-VPD, keine Blattspritzungen mehr, Nacht-rF-Spitzen im Blick | [02](./02-licht-und-photosynthese.md), [03](./03-klima-vpd-und-luftfuehrung.md), [07](./07-diagnose-schaedlinge-und-ipm.md) |
| **Letzte 2–3 Wochen** | Späte Blüte | rF `42–48%`, DLI/EC sanft absenken, täglich *Botrytis*- und Trichom-Check | [05](./05-naehrstoffe-ph-und-ec.md), [08](./08-ernte-trocknung-und-curing.md) |
| **Ernte + `10–14` Tage** | Trocknung | Langsame `60/60`-Trocknung in voller Dunkelheit | [08](./08-ernte-trocknung-und-curing.md) |
| **Danach `2–8` Wochen** | Curing | Gläser bei `58–62% rF`, bei Bedarf lüften, danach langfristig lagern | [08](./08-ernte-trocknung-und-curing.md) |

## Glossar

- **AKF (Aktivkohlefilter):** Geruchsfilter an der Abluft; verliert oberhalb von `~68% rF` an Wirkung.
- **`aw` (Wasseraktivität):** Für Mikroben verfügbares freies Wasser in getrockneten Blüten; `aw ≈ Glas-rF / 100`.
- **Brakteen:** Kleine blattartige Hüllen um jede Einzelblüte (umgangssprachlich „Kelche“); Hauptsitz der Harztrichome.
- **Burpen:** Curing-Gläser kurz öffnen, um Feuchtigkeit abzulassen.
- **Chemotyp:** Messbares Profil einer Pflanze aus Harzbestandteilen und Terpenen.
- **Crop Steering:** Wachstum über Bewässerungszeitpunkte und Dryback gezielt vegetativ oder generativ lenken.
- **DLI (Daily Light Integral):** Gesamte tägliche Photonenmenge in `mol/m²/d`.
- **Drain:** Wasser, das nach dem Gießen unten aus dem Topf läuft.
- **Dryback:** Rückgang der Substratfeuchte (`VWC`) zwischen zwei Bewässerungen.
- **EC (elektrische Leitfähigkeit):** Maß für gelöste Nährsalze in `mS/cm`.
- **Blatt-VPD:** Dampfdruckdefizit zwischen Blattinnerem und umgebender Luft in `kPa`.
- **Lollipopping:** Schwache, beschattete untere Triebe entfernen, um Energie und Luftstrom nach oben zu lenken.
- **Lung Room:** Der Raum um das Zelt, aus dem die Zuluft kommt.
- **Nodium (Blattknoten):** Stelle am Stängel, an der Blätter und Seitentriebe austreiben.
- **PPFD:** Momentane photosynthetisch wirksame Photonenmenge am Blätterdach in `µmol/m²/s`.
- **SCROG / SOG:** Screen of Green (Training unter einem Netz) / Sea of Green (viele kleine Pflanzen, früh in die Blüte).
- **Stretch:** Schnelles Höhenwachstum in den ersten `2–3` Blütewochen.
- **Trichome:** Winzige Harzdrüsen auf Blüten und Zuckerblättern.
- **VWC:** Volumetrischer Wassergehalt des Substrats in `%`.

## Schnellreferenz — KrautControl-Zielwerte im Überblick

Alle Werte in diesem Handbuch entsprechen exakt den eingebauten KrautControl-Profilen:

| Phase | Photoperiode (Photo / Auto) | Tag-Temp | Nacht-Temp | Ziel-rF | Blatt-VPD | Ziel-DLI (`mol/m²/d`) |
| --- | --- | --- | --- | --- | --- | --- |
| **Sämling / Steckling** | `18/6` / `18–20 h` | `24,0–25,0 °C` | `21,5–22,5 °C` | `65–68%`* | `0,40–0,80 kPa` | `12–18` |
| **Frühe Vegi** | `18/6` / `18–20 h` | `24,5–25,5 °C` | `21,0–22,0 °C` | `60–65%` | `0,80–1,00 kPa` | `20–30` |
| **Späte Vegi** | `18/6` / `18–20 h` | `24,5–25,5 °C` | `20,5–21,5 °C` | `55–60%` | `0,90–1,20 kPa` | `30–40` |
| **Stretch / Übergang** | `12/12` / unverändert | `24,0–25,0 °C` | `22,0–23,0 °C` | `52–58%` | `1,00–1,30 kPa` | `35–45` |
| **Frühe / Mittlere Blüte** | `12/12` / unverändert | `24,0–25,0 °C` | `20,0–21,0 °C` | `48–52%` | `1,20–1,40 kPa` | `40–50` |
| **Späte Blüte / Reife** | `12/12` / unverändert | `22,0–24,0 °C` | `18,0–20,0 °C` | `42–48%` | `1,30–1,60 kPa` | `35–45` |
| **Trocknung (`60/60`)** | `0/24` (gesperrt) | `18,0–20,0 °C` | `18,0–20,0 °C` | `55–60%` | `0,75–1,05 kPa` | — |
| **Curing / Standby** | `0/24` (aus) | `17,0–21,0 °C` | `17,0–21,0 °C` | `58–62%` | — | — |

*\*Bis `65–72%` (`75%` Max) mit Anzuchthaube oder ohne Aktivkohlefilter. Blatt-VPD-Zielbänder gelten für die aktive Lichtphase; nachts schließen sich die Stomata, sodass Taupunktabstand und rF-Obergrenze Vorrang haben (bei der `60/60`-Trocknung beschreibt `0,75–1,05 kPa` den Luft-/Oberflächen-VPD).*

---

[Jetzt lesen: Kapitel 00 — Planung & Setup-Basics →](./00-planung-und-setup-basics.md)
