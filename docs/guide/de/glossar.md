# Kraut-Glossar (Deutsch)

[🏠 Handbuch-Start](./README.md) · [🌐 English](../en/glossary.md) · [🏠 KrautControl Startseite](../../../README.md)

Kompaktes Nachschlagewerk für alle wichtigen Gartenbau-, Physik- und **KrautControl**-Begriffe aus Dashboard und Handbuch.

**Springe zu:** [Klima & Luftführung](#klima-psychrometrie--luftführung) · [Licht & Photoperiode](#licht--photoperiode) · [Botanik & Training](#botanik--pflanzenführung) · [Substrate & Nährstoffe](#substrate-bewässerung--nährstoffe) · [Diagnose & Ernte](#diagnose-schädlinge--ernte) · [KrautControl-Begriffe](#krautcontrol-konzepte)

---

## Klima, Psychrometrie & Luftführung

- **Absolute Luftfeuchtigkeit (`g/m³`):** Tatsächliche Masse an Wasserdampf pro Kubikmeter Luft, unabhängig von der Temperatur. Entscheidet darüber, ob Zuluft ein wärmeres Zelt physikalisch überhaupt trocknen kann ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **AKF (Aktivkohlefilter):** Geruchsfilter an der Abluft mit mikroporöser Aktivkohle. Oberhalb von `~68 % rF` verstopft Wasserdampf die Poren und beschleunigt den Verschleiß ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Grenzschicht (Boundary Layer):** Dünnes Polster aus feuchter, stehender Luft direkt an der Blattoberfläche; sanfte Umluft bricht sie auf, damit Stomata effizient transpirieren und `CO₂` aufnehmen ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Taupunkt & Taupunktabstand (`°C`):** Temperatur, bei der Luft `100 % rF` erreicht und flüssig kondensiert. Ein Abstand `T_Blatt - T_Taupunkt` über `2,5–3,5 °C` verhindert *Botrytis*-Kondensation an Blüten ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **DIF (`T_Tag - T_Nacht`):** Differenz zwischen Tag- und Nachttemperatur am Blätterdach. Ein geringer oder Null-DIF im Stretch bremst übermäßiges Höhenwachstum ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Enthalpiewärmetauscher (ERV):** Wärmetauscher, der sowohl Wärme (`~80–85 %`) als auch einen großen Teil der Feuchte (`~50–65 %`) zurückgewinnt – hält Winterluft angenehmer, reduziert aber die Entfeuchtung im Sommer ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Wärmerückgewinnung (WRG / HRV):** Kreuzgegenstrom-Wärmetauscher, der `~85–90 %` der Raumwärme hält, aber fast `100 %` der Feuchte austauscht – ideal, um im Winter feuchte Räume ohne Auskühlung zu trocknen ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **KWL (Kontrollierte Wohnraumlüftung):** Mechanische Raumlüftung mit Wärmerückgewinnung, die Raum- und Außenluft austauscht und vom KrautControl-Lung-Room-Arbiter gesteuert wird ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Blatt-VPD (`kPa`):** Dampfdruckdefizit zwischen dem gesättigten Blattinneren (bei Blatttemperatur, unter LEDs meist `~1,5 °C` kühler als Luft) und der Zeltluft – der Hauptantrieb der Transpiration ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Lung Room:** Der Raum rund um das Zelt, der Zuluft liefert und Abluft aufnimmt; seine Klimatisierung stabilisiert ein oder mehrere Zelte besonders ruhig ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Magnus-Formel:** Psychrometrische Gleichung (Alduchov-Eskridge-Konstanten), mit der KrautControl Sättigungsdampfdruck, Blatt-VPD und Taupunkt lokal berechnet ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Unterdruck (Negative Pressure):** Leichter Sog im Zelt (Wände ziehen sich leicht nach innen) durch dauerhafte Mindestabluft, damit alle Gerüche sicher durch den AKF laufen ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Nacht-rF-Spike:** Rascher Anstieg der relativen Luftfeuchte nach Licht-aus, weil abkühlende Luft bei konstantem `g/m³` weniger Wasser fasst; wird durch Pre-Dark Purge abgefedert ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Relative Luftfeuchte (`rF, %`):** Verhältnis des vorhandenen Wasserdampfs zur maximal möglichen Menge bei genau dieser Temperatur – steigt beim Abkühlen immer an, selbst ohne zusätzliche Feuchte ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Sättigungsdampfdruck (SVP):** Maximaler Wasserdampf-Partialdruck, den Luft bei einer bestimmten Temperatur aufnehmen kann (`kPa`); steigt exponentiell mit der Wärme und bildet die Basis für Blatt-VPD ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Stomata (Spaltöffnungen):** Mikroskopische Poren auf der Blattunterseite für `CO₂`-Aufnahme und Wasserabgabe; sie öffnen sich bei Licht und schließen nachts oder bei extremem VPD ([Kap. 02](./02-licht-und-photosynthese.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Transpiration:** Verdunstung von Wasser über die Stomata; zieht Wasser und immobile Nährstoffe wie Kalzium durch das Xylem nach oben und kühlt die Blätter ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).

## Licht & Photoperiode

- **Autoflower:** Tagneutrale Genetik, die automatisch nach Alter (`~3–4` Wochen) blüht statt nach Nachtlänge und über die gesamte Blüte bei `18/6` oder `20/4` bleibt ([Kap. 01](./01-genetik-und-botanik.md)).
- **Dunkelphasen-Störlichtschutz:** Strikte KrautControl-Sicherheitsregel, die Licht, Pflege-Dimmlicht und Kamera-Snapshots während der Blüte-Dunkelphase blockiert, um Zwitterstress oder Re-Vegging zu verhindern ([Kap. 02](./02-licht-und-photosynthese.md)).
- **DLI (Daily Light Integral, `mol/m²/d`):** Gesamte tägliche Dosis photosynthetisch wirksamer Photonen am Blätterdach: `PPFD × Lichtstunden × 0,0036` ([Kap. 02](./02-licht-und-photosynthese.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Foxtailing (Fuchsschwanzbildung):** Turmartiges Übereinanderwachsen neuer Brakteen auf reifenden Blüten; kann eine harmlose Sorteneigenschaft oder eine Stressreaktion auf Hitze und zu hohe PPFD sein ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Lichtsättigungspunkt:** PPFD-Obergrenze (`ca. 900–1050 µmol/m²/s` bei normalem `CO₂`), oberhalb der zusätzliches Licht die Photosynthese nicht mehr steigert, sondern Lichtstress oder Bleichen auslöst ([Kap. 02](./02-licht-und-photosynthese.md)).
- **PAR / ePAR (`400–700` / `400–750 nm`):** Wellenlängenbereich für die Photosynthese; ePAR schließt Fernrot (`700–750 nm`, Emerson-Effekt) mit ein ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Photoperiodisch:** Kurztag-Genetik, die bei `18/6` vegetativ bleibt und die Blüte einleitet, sobald ununterbrochene Dunkelphasen `12 h` (`12/12`) erreichen ([Kap. 01](./01-genetik-und-botanik.md)).
- **PPFD (`µmol/m²/s`):** Momentane Photonenflussdichte auf Höhe des Blätterdachs; Zielwerte richten sich nach der täglichen Lichtdauer für das DLI-Ziel ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Sonnenauf- & -untergangsrampe:** Sanfte Dimmkurve dimmbarer LEDs beim Ein- und Ausschalten, die Temperatur- und Feuchteübergänge abmildert und Stomata ruhig hochfahren lässt ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Tacoing / Lichtstress:** Aufwärtsrollen der Blattränder („Kanu-Form“) und aufgehellte Spitzen durch zu hohe PPFD, Strahlungswärme oder zu hohen VPD ([Kap. 02](./02-licht-und-photosynthese.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).

## Botanik & Pflanzenführung

- **Apikaldominanz:** Hormonelle (Auxin-)Hemmung unterer Seitentriebe durch den Haupttrieb; wird durch LST oder Topping gebrochen für ein gleichmäßiges Blätterdach ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Brakteen:** Kleine blattartige Hüllen um jede Einzelblüte (umgangssprachlich „Kelche“); dichtester Sitz der Harztrichome ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Chemotyp:** Messbares biochemisches Profil aus Harzbestandteilen und Terpenen – deutlich aussagekräftiger als pauschale „Indica/Sativa“-Etiketten ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 09](./09-wissenschaft-vs-bro-science.md)).
- **Entlaubung (Defoliation):** Gezieltes Entfernen überlappender Fächerblätter, die Luftstrom blockieren oder Blüten beschatten; am besten maßvoll um Blütetag `21` statt radikaler Kahlschläge ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Genotyp vs. Phänotyp:** Genotyp (`G`) ist der feste DNA-Bauplan; Phänotyp (`P = G + E + G×E`) ist die tatsächliche Ausprägung unter deinem Zeltklima (`E`) ([Kap. 01](./01-genetik-und-botanik.md)).
- **Lollipopping:** Entfernen schwacher, beschatteter unterer Triebe um Blütetag `18–21` für bessere Luftzirkulation und Fokus auf die Hauptblüten ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **LST / Topping / Mainlining:** Low-Stress-Training (sanftes Biegen/Binden), Topping (Kappen der Hauptspitze über einem Nodium) und Mainlining (symmetrischer Grundaufbau) ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Nodium (Blattknoten):** Stelle am Stängel, an der Blätter und Seitentriebe entspringen; der Internodienabstand spiegelt Lichtstärke und DIF wider ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **SCROG / SOG:** Screen of Green (wenige Pflanzen flächig unter einem Netz) vs. Sea of Green (viele kleine Pflanzen, früh als Einzeltriebe in die Blüte) ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Seneszenz (Herbstfärbung):** Natürliches Vergilben oder Violettfärben älterer Fächerblätter in den letzten `2–3` Blütewochen, während die Pflanze ausreift und mobile Nährstoffe abbaut ([Kap. 01](./01-genetik-und-botanik.md)).
- **Stretch:** Schnelles Höhenwachstum (`1,5×–3×`) durch Gibberelline in den ersten `2–3` Wochen nach Blüteeinleitung ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Supercropping:** High-Stress-Technik, bei der die Innenfasern eines zu hohen Triebs vorsichtig weichgedrückt werden, sodass er `~90°` waagerecht umgelegt werden kann, ohne die Außenhaut zu brechen ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).

## Substrate, Bewässerung & Nährstoffe

- **Puffern (Coco):** Einweichen von rohem Coco-Substrat in Cal-Mag-Lösung vor dem Einpflanzen, damit die Bindungsplätze mit `Ca²⁺`/`Mg²⁺` gesättigt sind und sie nicht aus der Nährlösung ziehen ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Cal-Mag:** Ergänzung mit Kalzium (`Ca`) und Magnesium (`Mg`), häufig nötig bei weichem/Osmosewasser, Coco-Substrat und starken Vollspektrum-LEDs ([Kap. 04](./04-substrate-und-wurzelzone.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **KAK / CEC (Kationenaustauschkapazität):** Fähigkeit eines Substrats, positiv geladene Nährstoff-Ionen (`Ca²⁺`, `Mg²⁺`, `K⁺`) zu puffern; hoch in Erde/Coco, nahe null in Steinwolle ([Kap. 04](./04-substrate-und-wurzelzone.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Crop Steering:** Gezielte Lenkung über Bewässerungszeiten, Pulsmengen und Dryback-Tiefe in Richtung vegetatives Wachstum oder generativen Blütenaufbau ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Dryback:** Kontrollierter Rückgang der Substratfeuchte (`VWC`) zwischen zwei Gießvorgängen, um frischen Sauerstoff an die Wurzeln zu ziehen ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **EC (`mS/cm`) & PPM:** Elektrische Leitfähigkeit als Maß für gelöste Nährsalze; PPM-Skalen unterscheiden sich je nach Messgerät (`500`, `640` oder `700 × EC`), daher ist EC eindeutig ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Living Soil:** Biologisch aktives organisches Erdbeet, in dem Mikroben und Mykorrhiza feste Dünger aufschließen; bevorzugt gleichmäßige Feuchte (`35–48 % VWC`) ohne Drain ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Lockout (Nährstoffsperre):** Wurzeln können vorhandene Nährstoffe nicht aufnehmen – meist durch falschen pH, zu hohe EC-Salzanreicherung oder Nährstoff-Antagonismus ([Kap. 05](./05-naehrstoffe-ph-und-ec.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Mobile vs. Immobile Nährstoffe:** Mobile Elemente (`N, P, K, Mg`) wandern von alten Blättern nach oben (Mangel startet **unten**); immobile (`Ca, S, Fe`) wandern nicht (Mangel startet **oben**) ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Nährstoffbrand (Blattspitzen):** Trockene braun-gelbe Blattspitzen durch zu hohen osmotischen Salzgehalt (hohe EC) oder zu tiefen Dryback, der Salze in der Wurzelzone aufkonzentriert ([Kap. 05](./05-naehrstoffe-ph-und-ec.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Perlit & Substratbelüftung:** Geblähtes Vulkanglas (`20–30 %` Beimischung in Erde oder Coco) für hohe Luftporosität, zügigen Ablauf und Schutz vor Sauerstoffmangel an den Wurzeln ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **pH-Wert:** Säure-/Basengrad der Nährlösung (`6,0–6,8` in Erde, `5,6–6,2` in Coco/Hydro); außerhalb dieses Fensters fallen wichtige Nährstoffe aus ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **RO- / Osmosewasser:** Membran-gefiltertes Wasser nahe `0,0 mS/cm` EC; wird oft mit Leitungswasser auf eine saubere Basis von `0,2–0,4 mS/cm` verschnitten ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Wurzelzonentemperatur:** Temperatur von Substrat oder Nährstofftank (ideal `18–22 °C`); kalte Töpfe bremsen Phosphoraufnahme, warme Tanks (`> 24 °C`) verlieren Sauerstoff und fördern *Pythium* ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Drain / Runoff:** Überschüssige Nährlösung (`10–20 %`), die bei Mineral-/Coco-Töpfen unten abläuft, um Salze auszuspülen und Wurzelzonen-EC/pH zu prüfen ([Kap. 04](./04-substrate-und-wurzelzone.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Drain-EC & Drain-pH:** Kontrollmessung des Ablaufwassers im Vergleich zum Gießwasser: deutlich höhere Drain-EC warnt vor Salzstau; driftender Drain-pH zeigt Wurzelzonen-Probleme ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **VWC (Volumetrischer Wassergehalt, `%`):** Wasseranteil am Substratvolumen, gemessen durch Bodenfeuchtesonden für den Pulse-&-Soak-Autopiloten ([Kap. 04](./04-substrate-und-wurzelzone.md)).

## Diagnose, Schädlinge & Ernte

- **`60/60`-Trocknung:** Klassische US-Faustformel (`60 °F ≈ 15,5 °C` / `60 % rF`) für langsames Trocknen über `10–14` Tage; KrautControl nutzt wohnraumtaugliche `18–20 °C` & `55–60 % rF` im selben VPD-Fenster ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **`aw` (Wasseraktivität):** Freies, für Schimmel verfügbares Wasser in getrockneten Blüten (`aw ≈ Glas-rF / 100`); Zielbereich `0,58–0,62` (`58–62 % rF`) ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- ***Botrytis* (Grauschimmel / Budrot):** Aggressiver Schimmelpilz tief in dichten Spätblüte-Colas bei rF über `~60 %` oder Taupunkt-Kondensation ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Burpen (Lüften):** Kurzes Öffnen luftdichter Curing-Gläser (`5–15 Min.`) in den ersten Wochen, sobald die Glas-rF auf `≥ 64 %` steigt ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Case Hardening:** Zu schnelles Trocknen (`< 5` Tage in warmer/trockener Luft), das die Außenschicht knusprig versiegelt, während innen Feuchte und Chlorophyll stecken bleiben ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Chlorose & Nekrose:** Chlorose ist Vergilbung durch Chlorophyll-Abbau (noch lebendes Gewebe); Nekrose ist braunes, abgestorbenes Gewebe, das sich nicht mehr regeneriert ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Curing (Reifung im Glas):** Mehrwöchige kontrollierte Nachreifung getrockneter Blüten in luftdichten Gläsern bei `58–62 % rF` (`aw 0,58–0,62`) für Feuchteausgleich, Chlorophyll-Abbau und Terpen-Erhalt ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Trauermücken (Fungus Gnats):** Kleine dunkle Fliegen über dauerfeuchter Erde, deren Larven feine Wurzeln anfressen; bekämpft durch sauberen Dryback, Gelbtafeln, Bti oder SF-Nematoden ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **HLVd (Hop Latent Viroid, *HpLVd*):** Systemisches Viroid, übertragen v. a. über unsterile Scheren oder befallene Stecklinge; führt zu spröden Ästen, Kümmerwuchs und schwachem Harz ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **IPM (Integrierter Pflanzenschutz):** Gestufte Prävention aus Quarantäne, sauberen Werkzeugen, Gelb-/Blautafeln, wöchentlicher Blattunterseiten-Kontrolle und Nützlingen ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Echter Mehltau (PM):** Oberflächlicher Pilzbefall mit weißen mehlartigen Inseln, begünstigt durch stehende Luft und starke Tag-/Nacht-rF-Schwankungen ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Spinnmilben (Spider Mites):** Winzige saugende Spinnentiere, die warm-trockene Zelte lieben und feine helle Sprenkel auf der Blattoberseite sowie zarte Gespinste an Triebspitzen hinterlassen ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Trichome:** Mikroskopische gestielte Harzdrüsen auf Brakteen und Zuckerblättern, deren Köpfe von klar → milchig → bernsteinfarben reifen ([Kap. 08](./08-ernte-trocknung-und-curing.md)).

## KrautControl-Konzepte

- **Advisor- / Shadow-Modus:** Risikofreier Beobachtungsmodus, in dem die komplette Physik-Engine Empfehlungen berechnet, ohne ein einziges Gerät zu schalten ([Setup-Guide](../../SETUP.md)).
- **Autopilot / Advisor / Standby:** Die drei Betriebsmodi von KrautControl: Autopilot regelt aktiv alle gebundenen Geräte, Advisor berechnet nur lesend Empfehlungen, Standby pausiert sauber zwischen Durchgängen ([Steuerung](../../CONTROLS.md)).
- **Steuerungsstufen (`T0`–`T4`):** Hardware-Fähigkeitsskala in Mein Setup von `T0` (nicht vorhanden) und `T1` (nur Messung) über `T2` (An/Aus) und `T3` (mehrstufig) bis `T4` (stufenlos / Regelkreis) ([Kap. 00](./00-planung-und-setup-basics.md)).
- **Hysterese & Totband:** Bewusster Puffer zwischen Ein- und Ausschaltschwelle, der verhindert, dass Relais, Steckdosen und Lüfter um einen Sollwert herum hektisch takten ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Manual Override Hold:** Automatische Pausenzeit (Standard `30 Min.`), die über Home Assistants `event.context` greift, sobald du einen Aktor manuell verstellst ([Steuerung](../../CONTROLS.md)).
- **PI-Regler & Anti-Windup:** Proportional-Integral-Abluftregler, der dauerhafte Klimaabweichungen sanft ausregelt und den Integralanteil einfriert, sobald physische Lung-Room-Grenzen erreicht sind ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Pre-Dark Purge:** Automatischer Abluft-Schub in den letzten `20 Min.` vor Licht-aus (bei trockenerer Zuluft in `g/m³`), um den Nacht-rF-Spike abzufangen ([Phasen & VPD](../../PHASES_AND_VPD.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Prioritäten-Hierarchie (`P0`–`P4`):** Strikte deterministische Sicherheitsordnung von `P0` (Leck-/Überhitzungs-Notaus) und `P1` (Schimmel/Dimmen) bis `P3` (VPD/Klima) und `P4` (Nachtruhe/Komfort) ([Phasen & VPD](../../PHASES_AND_VPD.md)).
- **Pulse & Soak:** Regelkreis-Bewässerung mit kurzen dosierten Pulsen und Pflicht-Einwirkpausen inkl. `ΔVWC`-Reaktionsprüfung ([Bewässerung](../../IRRIGATION.md), [Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Nachtruhe & Stabilitätswert:** Nachtruhe begrenzt reguläre Lüftergeräusche nachts (`P4`, von `P0`–`P2` Sicherheit jederzeit übersteuerbar); der Stabilitätswert zeigt den Anteil der Zeit innerhalb der Zielbänder ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Wartungs- / Pflegemodus (Tending):** Zeitgesteuerte Pause (`30 Min.`-Button oder optionaler Türkontakt), die Befeuchtung/CO₂ pausiert, grelle LEDs auf `15 %` dimmt und sanfte Abluft hält ([Steuerung](../../CONTROLS.md)).

---

[🏠 Handbuch-Start](./README.md) · [🌐 English](../en/glossary.md) · [Jetzt lesen: 00 – Planung & Setup-Basics →](./00-planung-und-setup-basics.md)
