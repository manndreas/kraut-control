# Kraut-Glossar (Deutsch)

[🏠 Handbuch-Start](./README.md) · [🌐 English](../en/glossary.md) · [🏠 KrautControl-Startseite](../../../README.md)

Kompaktes Nachschlagewerk für alle wichtigen Gartenbau-, Physik- und **KrautControl**-Begriffe aus Dashboard und Handbuch.

**Direkt zu:** [Klima & Luftführung](#klima-psychrometrie--luftführung) · [Licht & Photoperiode](#licht--photoperiode) · [Botanik & Training](#botanik--pflanzenführung) · [Substrate & Nährstoffe](#substrate-bewässerung--nährstoffe) · [Diagnose & Ernte](#diagnose-schädlinge--ernte) · [KrautControl-Begriffe](#krautcontrol-konzepte)

---

## Klima, Psychrometrie & Luftführung

- **Absolute Luftfeuchte (`g/m³`):** Tatsächliche Masse an Wasserdampf pro Kubikmeter Luft, unabhängig von der Temperatur. Entscheidet darüber, ob Zuluft ein wärmeres Zelt physikalisch überhaupt entfeuchten kann ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Aktivkohlefilter (AKF):** Geruchsfilter an der Abluft mit mikroporöser Aktivkohle. Oberhalb von `60 % rF` belegt Wasserdampf die Mikroporen und beschleunigt den Verschleiß quadratisch – KrautControl begrenzt die Luftfeuchtigkeit in Zelten mit Aktivkohlefilter daher auf `68 % rF` ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Grenzschicht (Boundary Layer):** Dünne Schicht aus feuchter, stehender Luft direkt an der Blattoberfläche; eine sanfte Umluft durchbricht sie, sodass die Stomata effizient transpirieren und `CO₂` aufnehmen können ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Taupunkt & Taupunktabstand (`°C`):** Temperatur, bei der Luft `100 % rF` erreicht und Wasserdampf zu flüssigem Wasser kondensiert. Ein Abstand (`T_Blatt − T_Taupunkt`) von mindestens `2,5–3,5 °C` verhindert Kondensation und *Botrytis* an den Blüten ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **DIF (`T_Tag − T_Nacht`):** Differenz zwischen Tag- und Nachttemperatur am Blätterdach. Ein geringer oder ausgeglichener DIF (`0 °C`) im Stretch kann übermäßiges Höhenwachstum dämpfen ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Enthalpiewärmetauscher (ERV):** Wärmetauscher, der sowohl Wärme (`ca. 80–85 %`) als auch einen großen Teil der Feuchte (`ca. 50–65 %`) zurückgewinnt – verhindert zu trockene Winterluft, reduziert jedoch die Entfeuchtungsleistung im Sommer ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Wärmetauscher mit Wärmerückgewinnung (WRG):** Kreuzgegenstrom-Wärmetauscher, der `ca. 85–90 %` der Raumwärme erhält, aber fast `100 %` der Feuchte abführt – ideal, um im Winter feuchte Räume ohne starkes Auskühlen zu entfeuchten ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **KWL (Kontrollierte Wohnraumlüftung):** Mechanische Raumlüftung mit Wärmerückgewinnung, die Raum- und Außenluft austauscht und von der Lung-Room-Steuerung in KrautControl koordiniert wird ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Blatt-VPD (`kPa`):** Dampfdruckdefizit zwischen dem wassergesättigten Blattinneren (bei Blatttemperatur, unter LEDs meist `ca. 1,5 °C` kühler als die Umgebungsluft) und der Zeltluft – der Hauptantrieb der Transpiration ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Lung Room:** Der Raum rund um die Growbox, aus dem die Zuluft stammt und in den die Abluft meist wieder abgegeben wird; eine Klimatisierung des Lung Rooms stabilisiert ein oder mehrere Zelte besonders gleichmäßig ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Magnus-Formel:** Psychrometrische Gleichung (auf Basis der Alduchov-Eskridge-Konstanten), mit der KrautControl Sättigungsdampfdruck, Blatt-VPD und Taupunkt lokal berechnet ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Unterdruck (Negative Pressure):** Leichter Sog im Zelt (die Zeltwände ziehen sich minimal nach innen) durch eine dauerhafte Mindestabluft, damit die gesamte Abluft zuverlässig durch den Aktivkohlefilter strömt und keine Gerüche entweichen ([Kap. 00](./00-planung-und-setup-basics.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Nacht-rF-Spike:** Rascher Anstieg der relativen Luftfeuchte nach Licht-Aus, weil abkühlende Luft bei konstantem Wassergehalt (`g/m³`) weniger Wasserdampf aufnehmen kann; wird durch den Pre-Dark-Purge abgefedert ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Relative Luftfeuchte (`rF, %`):** Anteil des vorhandenen Wasserdampfs an der maximal möglichen Aufnahmemenge bei der aktuellen Temperatur – steigt beim Abkühlen stets an, selbst wenn keine zusätzliche Feuchtigkeit hinzukommt ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Sättigungsdampfdruck (SVP):** Maximaler Wasserdampf-Partialdruck in gesättigter Luft bei einer bestimmten Temperatur (`kPa`); steigt exponentiell mit der Temperatur und bildet die Basis für die Berechnung des Blatt-VPD ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Stomata (Spaltöffnungen):** Mikroskopische Poren auf der Blattunterseite für die `CO₂`-Aufnahme und Wasserabgabe; sie öffnen sich bei Licht und schließen sich nachts oder bei extremem VPD ([Kap. 02](./02-licht-und-photosynthese.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Transpiration:** Verdunstung von Wasser über die Stomata; zieht Wasser und immobile Nährstoffe wie Kalzium durch das Xylem nach oben und kühlt zugleich die Blätter ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).

## Licht & Photoperiode

- **Autoflower:** Tagneutrale Genetik, die unabhängig von der Tageslänge automatisch nach dem biologischen Alter (`ca. 3–4 Wochen`) zu blühen beginnt und über die gesamte Blüte hinweg unter `18/6` oder `20/4` bleibt ([Kap. 01](./01-genetik-und-botanik.md)).
- **Dunkelphasen-Störlichtschutz:** Strikte Sicherheitsregel in KrautControl, die Grow-Licht, Inspektionslicht und Kamera-Snapshots während photoperiodischer Blüte-Dunkelphasen blockiert, um Zwitterbildung oder ein Zurückfallen in die Wachstumsphase (Revegging) zu verhindern ([Kap. 02](./02-licht-und-photosynthese.md)).
- **DLI (Tageslichtintegral, `mol/m²/d`):** Gesamte tägliche Dosis photosynthetisch wirksamer Photonen am Blätterdach: `PPFD × Lichtstunden × 0,0036` ([Kap. 02](./02-licht-und-photosynthese.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Foxtailing (Fuchsschwanzbildung):** Turmartiges Übereinanderwachsen neuer Brakteen auf reifenden Blüten; kann eine harmlose Sorteneigenschaft oder eine Stressreaktion auf Hitze und zu hohe PPFD sein ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Lichtsättigungspunkt:** Einzelblatt-PPFD-Obergrenze (`ca. 900–1.050 µmol/m²/s` bei normalem Raum-`CO₂`), oberhalb der zusätzliches Licht die Photosynthese kaum noch steigert und Lichtstress oder Lichtbrand auslösen kann ([Kap. 02](./02-licht-und-photosynthese.md)).
- **PAR / ePAR (`400–700` / `400–750 nm`):** Photosynthetisch aktive Strahlung (Wellenlängenbereich für die Photosynthese); ePAR schließt Fernrot (`700–750 nm`, Emerson-Effekt) mit ein ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Photoperiodisch:** Kurztag-Genetik, die bei `18/6` in der Wachstumsphase bleibt und die Blüte einleitet, sobald die ununterbrochene Dunkelphase `12 Std.` (`12/12`) erreicht ([Kap. 01](./01-genetik-und-botanik.md)).
- **PPFD (`µmol/m²/s`):** Momentane Photonenflussdichte auf Höhe des Blätterdachs; die Zielwerte richten sich je nach täglicher Lichtdauer nach dem angestrebten DLI ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Sonnenauf- & -untergangsrampe:** Sanfte Dimmkurve dimmbarer LEDs beim Ein- und Ausschalten, die Temperatur- und Feuchteübergänge abmildert und den Stomata einen ruhigen Übergang ermöglicht ([Kap. 02](./02-licht-und-photosynthese.md)).
- **Tacoing / Lichtstress:** Nach oben eingerollte Blattränder („Kanu-Form“) und aufgehellte Spitzen infolge zu hoher PPFD, Strahlungswärme oder eines zu hohen VPD ([Kap. 02](./02-licht-und-photosynthese.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).

## Botanik & Pflanzenführung

- **Apikaldominanz:** Hormonelle (Auxin-)Hemmung unterer Seitentriebe durch den Haupttrieb; lässt sich durch LST oder Topping durchbrechen, um ein gleichmäßiges Blätterdach zu erzielen ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Brakteen:** Kleine blattartige Hüllen um jede Einzelblüte (umgangssprachlich „Kelche“); hier sitzen die Drüsentrichome besonders dicht ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Chemotyp:** Messbares biochemisches Profil aus Harzbestandteilen und Terpenen – deutlich aussagekräftiger als pauschale „Indica/Sativa“-Etiketten ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 09](./09-wissenschaft-vs-bro-science.md)).
- **Entlaubung (Defoliation):** Gezieltes Entfernen überlappender Fächerblätter, die den Luftstrom blockieren oder Blüten beschatten; am besten maßvoll um Blütetag `21` statt eines radikalen Kahlschlags ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Genotyp vs. Phänotyp:** Der Genotyp (`G`) ist der feste DNA-Bauplan; der Phänotyp (`P = G + E + G×E`) ist die tatsächliche Ausprägung unter den jeweiligen Umweltbedingungen im Zelt (`E`) ([Kap. 01](./01-genetik-und-botanik.md)).
- **Lollipopping:** Entfernen schwacher, beschatteter unterer Triebe um Blütetag `18–21` für eine bessere Luftzirkulation und um die Energie auf die Hauptblüten zu bündeln ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **LST / Topping / Mainlining:** Low-Stress-Training (sanftes Biegen und Herunterbinden), Topping (Kappen der Hauptspitze über einem Nodium) und Mainlining (symmetrischer Grundaufbau) ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Nodium (Blattknoten):** Stelle am Stängel, an der Blätter und Seitentriebe entspringen; der Internodienabstand spiegelt Lichtstärke und DIF wider ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **SCROG / SOG:** Screen of Green (wenige Pflanzen flächig unter einem Netz) vs. Sea of Green (viele kleine Pflanzen, die früh mit minimaler Vegi in die Blüte geschickt werden) ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Seneszenz (Herbstfärbung):** Natürliches Vergilben oder Violettfärben älterer Fächerblätter in den letzten `2–3` Blütewochen, während die Pflanze ausreift und mobile Nährstoffe aus den Blättern abzieht ([Kap. 01](./01-genetik-und-botanik.md)).
- **Stretch:** Rasches Höhenwachstum (`1,5×–3×`) durch Gibberelline in den ersten `2–3` Wochen nach Einleitung der Blüte ([Kap. 01](./01-genetik-und-botanik.md), [Kap. 06](./06-training-und-pflanzenfuehrung.md)).
- **Supercropping:** High-Stress-Technik, bei der die Innenfasern eines zu hohen Triebs vorsichtig weichgedrückt werden, sodass er um `ca. 90°` waagerecht umgelegt werden kann, ohne die äußere Haut zu beschädigen ([Kap. 06](./06-training-und-pflanzenfuehrung.md)).

## Substrate, Bewässerung & Nährstoffe

- **Puffern (Kokos):** Einweichen von rohem Kokos-Substrat in Cal-Mag-Lösung vor dem Einpflanzen, damit die Bindungsplätze mit `Ca²⁺` und `Mg²⁺` gesättigt sind, statt diese später der Nährlösung zu entziehen ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Cal-Mag:** Nährstoffzusatz mit Kalzium (`Ca`) und Magnesium (`Mg`), häufig nötig bei weichem Wasser, Osmosewasser, Kokos-Substrat und leistungsstarken Vollspektrum-LEDs ([Kap. 04](./04-substrate-und-wurzelzone.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **KAK / CEC (Kationenaustauschkapazität):** Fähigkeit eines Substrats, positiv geladene Nährstoff-Ionen (`Ca²⁺`, `Mg²⁺`, `K⁺`) zu binden und abzupuffern; hoch in Erde und Kokos, nahezu null in Steinwolle ([Kap. 04](./04-substrate-und-wurzelzone.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Crop Steering:** Gezielte Steuerung über Bewässerungszeiten, Pulsmengen und Dryback-Tiefe hin zu vegetativem Wachstum (geringere Drybacks) oder generativem Blütenaufbau (tiefere Drybacks) ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Dryback:** Kontrollierter Rückgang der Substratfeuchte (`VWC`) zwischen zwei Bewässerungszyklen, um frischen Sauerstoff in den Wurzelraum zu ziehen ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **EC (`mS/cm`) & PPM:** Elektrische Leitfähigkeit als Maß für gelöste Nährsalze; PPM-Skalen unterscheiden sich je nach Messgerät (`500`, `640` oder `700 × EC`), daher ist `EC` die eindeutigere Messgröße ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Living Soil:** Biologisch aktives organisches Substrat oder Erdbeet, in dem Mikroorganismen und Mykorrhiza feste Dünger aufschließen; bevorzugt gleichmäßige Feuchte (`45–60 % VWC`) ohne Drain ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Lockout (Nährstoffsperre):** Zustand, in dem Wurzeln vorhandene Nährstoffe nicht mehr aufnehmen können – meist verursacht durch einen falschen pH-Wert, Salzstau (zu hoher EC) oder Nährstoff-Antagonismus ([Kap. 05](./05-naehrstoffe-ph-und-ec.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Mobile vs. immobile Nährstoffe:** Mobile Elemente (`N, P, K, Mg`) verlagert die Pflanze von alten Blättern nach oben (Mängel beginnen **unten**); immobile Elemente (`Ca, S, Fe`) bleiben fest gebunden (Mängel beginnen **oben**) ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Nährstoffbrand (Blattspitzen):** Trockene, braun-gelbe Blattspitzen durch zu hohen osmotischen Druck (hoher EC-Wert) oder zu tiefen Dryback, der Salze in der Wurzelzone aufkonzentriert ([Kap. 05](./05-naehrstoffe-ph-und-ec.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Perlit & Substratbelüftung:** Geblähtes Vulkanglas (`20–30 %` Beimischung in Erde oder Kokos) für hohe Luftporosität, guten Wasserabfluss und Schutz vor Sauerstoffmangel an den Wurzeln ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **pH-Wert:** Maß für den Säure- bzw. Basengehalt der Nährlösung (`6,0–6,8` in Erde, `5,6–6,2` in Kokos/Hydro); außerhalb dieses Fensters fallen wichtige Nährstoffe aus oder werden blockiert ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **RO- / Osmosewasser:** Membrangefiltertes Wasser nahe `0,0 mS/cm` EC; wird oft mit Leitungswasser auf eine saubere Basis von `0,2–0,4 mS/cm` verschnitten ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Wurzelzonentemperatur:** Temperatur von Substrat oder Nährlösungstank (ideal `18–22 °C`); kalte Töpfe bremsen die Phosphoraufnahme, warme Tanks (`> 24 °C`) verlieren gelösten Sauerstoff und fördern *Pythium* ([Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Drain / Runoff:** Überschüssige Nährlösung (`10–20 %`), die bei mineralisch gedüngter Erde oder Kokos unten aus dem Topf abläuft, um überschüssige Salze auszuspülen und EC sowie pH im Wurzelraum zu kontrollieren ([Kap. 04](./04-substrate-und-wurzelzone.md), [Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **Drain-EC & Drain-pH:** Kontrollmessung des Ablaufwassers im Vergleich zum Gießwasser: Ein deutlich höherer Drain-EC warnt vor Salzstau; ein stark abweichender Drain-pH weist auf Probleme in der Wurzelzone hin ([Kap. 05](./05-naehrstoffe-ph-und-ec.md)).
- **VWC (Volumetrischer Wassergehalt, `%`):** Wasseranteil am Substratvolumen, gemessen über Bodenfeuchtesonden für den Pulse-&-Soak-Autopiloten ([Kap. 04](./04-substrate-und-wurzelzone.md)).

## Diagnose, Schädlinge & Ernte

- **`60/60`-Trocknung:** Klassische US-Faustformel (`60 °F ≈ 15,5 °C` / `60 % rF`) für langsames Trocknen über `10–14 Tage`; KrautControl nutzt wohnraumtaugliche `18–20 °C` und `55–60 % rF` im selben VPD-Fenster ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **`aw` (Wasseraktivität):** Anteil des für Mikroorganismen und Schimmel frei verfügbaren Wassers in getrockneten Blüten (`aw ≈ Glas-rF / 100`); Zielbereich `0,58–0,62` (`58–62 % rF`) ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- ***Botrytis* (Grauschimmel / Budrot):** Aggressiver Schimmelpilz tief im Inneren dichter Spätblüte-Colas bei einer rF über `ca. 60 %` oder bei Taupunkt-Kondensation ([Kap. 03](./03-klima-vpd-und-luftfuehrung.md), [Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Burpen (Lüften):** Kurzes Öffnen luftdichter Curing-Gläser (`5–15 Min.`) in den ersten Wochen, sobald die Luftfeuchtigkeit im Glas auf `≥ 64 %` steigt ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Case Hardening:** Zu schnelles Trocknen (`< 5 Tage` in warmer oder trockener Luft), wodurch die Außenschicht zu schnell austrocknet und verhärtet, während im Inneren Restfeuchte und Chlorophyll eingeschlossen bleiben ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Chlorose & Nekrose:** Chlorose bezeichnet die Vergilbung durch Chlorophyll-Abbau (noch lebendes Gewebe); Nekrose ist braunes, abgestorbenes Gewebe, das sich nicht mehr regeneriert ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Curing (Reifung im Glas):** Mehrwöchige, kontrollierte Nachreifung getrockneter Blüten in luftdichten Gläsern bei `58–62 % rF` (`aw 0,58–0,62`) für Feuchteausgleich, Chlorophyll-Abbau und Terpenerhalt ([Kap. 08](./08-ernte-trocknung-und-curing.md)).
- **Trauermücken (Fungus Gnats):** Kleine dunkle Mücken über dauerfeuchter Erde, deren Larven feine Wurzeln anfressen; lassen sich durch sauberen Dryback, Gelbtafeln, `BTI` oder *SF*-Nematoden bekämpfen ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **HLVd (Hop Latent Viroid, *HpLVd*):** Systemisches Viroid, übertragen vor allem über unsterile Scheren oder infizierte Stecklinge; führt zu spröden Ästen, Kümmerwuchs und schwacher Harzbildung („Dudding“) ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **IPM (Integrierter Pflanzenschutz):** Mehrstufiges Konzept aus Quarantäne, sauberen Werkzeugen, Gelb-/Blautafeln, wöchentlicher Kontrolle der Blattunterseiten und Nützlingen – vor dem Einsatz von Spritzmitteln ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Echter Mehltau (PM):** Oberflächlicher Pilzbefall mit weißem, mehlartigem Belag, begünstigt durch stehende Luft und starke Tag-Nacht-rF-Schwankungen ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Spinnmilben (Spider Mites):** Winzige saugende Spinnentiere, die warm-trockene Zelte bevorzugen und feine helle Sprenkel auf der Blattoberseite sowie zarte Gespinste an den Triebspitzen hinterlassen ([Kap. 07](./07-diagnose-schaedlinge-und-ipm.md)).
- **Trichome:** Mikroskopische gestielte Harzdrüsen auf Brakteen und Zuckerblättern, deren Köpfe von klar über milchig bis bernsteinfarben reifen ([Kap. 08](./08-ernte-trocknung-und-curing.md)).

## KrautControl-Konzepte

- **Advisor-Modus (Schattenmodus):** Risikofreier Beobachtungsmodus, in dem die komplette Physik-Engine Live-Empfehlungen berechnet, ohne Geräte aktiv zu schalten (nur `P0`-Notabschaltungen bleiben aktiv) ([Setup-Guide](../../SETUP.md)).
- **Autopilot / Manuell / Advisor / Standby:** Die vier Betriebsmodi von KrautControl: **Autopilot** regelt nach dem Phasenprofil, **Manuell** steuert direkt nach eigenen Temp-/rF-/VPD-Zielwerten, **Advisor** berechnet ausschließlich Empfehlungen ohne aktive Eingriffe und **Standby** pausiert die Regelung sauber zwischen zwei Durchgängen ([Steuerung](../../CONTROLS.md)).
- **Steuerungsstufen (`T0`–`T4`):** Hardware-Fähigkeitsskala unter **Mein Setup** von `T0` (nicht vorhanden) und `T1` (nur Messung) über `T2` (An/Aus) und `T3` (mehrstufig) bis `T4` (stufenlos / Regelkreis) ([Kap. 00](./00-planung-und-setup-basics.md)).
- **Hysterese & Totband:** Bewusster Puffer zwischen Ein- und Ausschaltschwelle, der verhindert, dass Relais, Schaltsteckdosen und Lüfter ständig um einen Sollwert herum ein- und ausschalten (Takten) ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Manuelle Übersteuerung (Manual Override Hold):** Automatische Pausenzeit (Standard `30 Min.`), die über den `event.context` von Home Assistant greift, sobald ein verknüpftes Gerät manuell verstellt wird ([Steuerung](../../CONTROLS.md)).
- **PI-Regler & Anti-Windup:** Proportional-Integral-Abluftregler, der dauerhafte Klimaabweichungen sanft ausregelt und den Integralanteil einfriert, sobald die physikalischen Grenzen des Lung Rooms erreicht sind ([Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Pre-Dark-Purge:** Automatischer Abluftschub in den letzten `20 Min.` vor Licht-Aus (bei trockenerer Zuluft in `g/m³`), um den Nacht-rF-Spike abzufangen ([Phasen & VPD](../../PHASES_AND_VPD.md), [Kap. 03](./03-klima-vpd-und-luftfuehrung.md)).
- **Prioritäten-Hierarchie (`P0`–`P4`):** Strikte deterministische Sicherheitsordnung von `P0` (Leck-/Überhitzungs-Notaus), `P1` (Schimmel-/Hitzedimmen) und `P2` (Geräte-/Filterschutz) bis `P3` (VPD/Klima) und `P4` (Nachtruhe/Komfort) ([Phasen & VPD](../../PHASES_AND_VPD.md), [Kap. 10](./10-physik-formeln-und-regelungstechnik.md)).
- **Pulse & Soak:** Sensorgeführte Bewässerung mit kurzen, dosierten Pulsen und festen Einwirkpausen inklusive `ΔVWC`-Reaktionsprüfung ([Bewässerung](../../IRRIGATION.md), [Kap. 04](./04-substrate-und-wurzelzone.md)).
- **Nachtruhe & Stabilitätswert:** Die Nachtruhe begrenzt reguläre Lüftergeräusche in der Nacht (`P4`, jederzeit durch den `P0`–`P1`-Hitze- und Schimmelschutz übersteuerbar); der Stabilitätswert bildet als gleitender `0–100 %`-Score Abweichungen von Temperatur-, Blatt-VPD-/rF- und Schimmelzielen ab ([Steuerung](../../CONTROLS.md)).
- **Wartungspause / Pflegemodus (Tending):** Zeitgesteuerte Pause (`30-Min.`-Button oder optionaler Türkontakt), die Zelt-Klimageräte (Luftbefeuchter, Luftentfeuchter, Heizung, Kühlung) sowie Raumlüftungsschübe aussetzt, helle LEDs tagsüber auf `15 %` dimmt und während der Arbeiten im Zelt eine sanfte Mindestabluft aufrechterhält ([Steuerung](../../CONTROLS.md)).

---

[🏠 Handbuch-Start](./README.md) · [🌐 English](../en/glossary.md) · [Jetzt lesen: 00 – Planung & Setup-Basics →](./00-planung-und-setup-basics.md)
