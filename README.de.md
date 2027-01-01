[🇺🇸 English](README.md) | [🇯🇵 日本語](README.ja.md) | [🇨🇳 简体中文](README.zh-CN.md) | [🇰🇷 한국어](README.ko.md) | [🇪🇸 Español](README.es.md) | **🇩🇪 Deutsch** | [🇫🇷 Français](README.fr.md) | [🇵🇹 Português (BR)](README.pt-BR.md)

# Illustrator MCP Server

[![npm](https://img.shields.io/npm/v/illustrator-mcp-server.svg?style=flat-square&colorA=18181B&colorB=18181B)](https://www.npmjs.com/package/illustrator-mcp-server)
[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg?style=flat-square&colorA=18181B)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-18181B.svg?style=flat-square&colorA=18181B)]()
[![Illustrator](https://img.shields.io/badge/Illustrator-CC%202024%2B-18181B.svg?style=flat-square&colorA=18181B)](https://www.adobe.com/products/illustrator.html)
[![MCP](https://img.shields.io/badge/MCP-Compatible-18181B.svg?style=flat-square&colorA=18181B)](https://modelcontextprotocol.io/)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-FF5E5B?style=flat&logo=ko-fi&logoColor=white)](https://ko-fi.com/cyocun)

Ein [MCP-Server (Model Context Protocol)](https://modelcontextprotocol.io/) zum Auslesen, Bearbeiten und Exportieren von Adobe-Illustrator-Designdaten — mit 66 integrierten Werkzeugen.

Steuere Illustrator direkt aus KI-Assistenten wie Claude — extrahiere Designinformationen für die Webumsetzung, prüfe druckfertige Daten und exportiere Assets.

Alles, was Adobes offizieller Illustrator MCP (Beta) kann — und mehr. Siehe den [Vergleich](#-vergleich-mit-adobes-offiziellem-illustrator-mcp).

[![illustrator mcp server MCP server](https://glama.ai/mcp/servers/ie3jp/illustrator-mcp-server/badges/card.svg)](https://glama.ai/mcp/servers/ie3jp/illustrator-mcp-server)

> [!NOTE]
> Im Erweiterungsverzeichnis und im Plugin-Marketplace von Claude wird dieses Projekt als **Design Bridge by IE3** geführt. Die Verzeichnisse von Anthropic erlauben keine Markennamen anderer Unternehmen im Eintragsnamen, daher der andere Name – es ist dasselbe Projekt, und das npm-Paket heißt weiterhin `illustrator-mcp-server`. Wenn Sie das Claude-Code-Plugin unter seinem früheren Namen (`illustrator@ie3jp-illustrator`) installiert haben, installieren Sie es wie unter [Claude Code](#-schnellstart) beschrieben neu.

---

## 🎨 Galerie

Alle unten gezeigten Artworks wurden vollständig von Claude durch natürlichsprachige Konversation erstellt — ohne manuelle Bedienung von Illustrator.

<table>
<tr>
<td align="center"><img src="docs/images/example-event-poster.png" width="300" alt="Event-Poster — SYNC TOKYO 2026" /><br><b>Event-Poster</b></td>
<td align="center"><img src="docs/images/example-logo-concepts.png" width="300" alt="Logo-Konzepte — Slow Drip Coffee Co." /><br><b>Logo-Konzepte</b></td>
</tr>
<tr>
<td align="center"><img src="docs/images/example-business-card.png" width="300" alt="Visitenkarte — KUMO Studio" /><br><b>Visitenkarte</b></td>
<td align="center"><img src="docs/images/example-twilight-geometry.png" width="300" alt="Twilight Geometry — abstrakte geometrische Landschaft" /><br><b>Twilight Geometry</b></td>
</tr>
</table>

> Siehe [ausführliche Aufschlüsselungen](#beispiel-smpte-testbild) weiter unten für Prompts, Tool-Einsatz und Zeichenflächen-Struktur.

---

> [!TIP]
> Die Entwicklung und Pflege dieses Tools kostet Zeit und Ressourcen.
> Wenn es Dir im Arbeitsalltag hilft, bedeutet Deine Unterstützung viel — [☕ spendier mir einen Kaffee!](https://ko-fi.com/cyocun)

---

## 🚀 Schnellstart

### 🛠️ Claude Code

Erfordert [Node.js 20+](https://nodejs.org/).

```bash
claude mcp add illustrator-mcp -- npx -y illustrator-mcp-server@latest
```

Oder als Plugin installieren – es bündelt den MCP-Server mit einem Preflight-Skill für die Druckvorstufe (funktioniert auch in Claude Cowork):

```
/plugin install ie3-design-bridge --marketplace ie3jp/illustrator-mcp-server
```

Bei Claude Code vor v2.1.275 fügen Sie zuerst den Marketplace hinzu:

```
/plugin marketplace add ie3jp/illustrator-mcp-server
/plugin install ie3-design-bridge@ie3
```

Wenn Sie den Server bereits mit `claude mcp add` hinzugefügt haben, entfernen Sie ihn zuerst (`claude mcp remove illustrator-mcp`), damit er nicht doppelt läuft.

### 🖥️ Claude Desktop

1. Lade **`illustrator-mcp-server.mcpb`** aus den [GitHub Releases](https://github.com/ie3jp/illustrator-mcp-server/releases/latest) herunter
2. Öffne Claude Desktop → **Settings** → **Extensions**
3. Ziehe die `.mcpb`-Datei per Drag & Drop in das Extensions-Panel
4. Klicke auf den Button **Install**

<details>
<summary><strong>Alternative: manuelle Konfiguration (immer aktuell via npx)</strong></summary>

> [!NOTE]
> Die `.mcpb`-Extension aktualisiert sich nicht automatisch. Lade zum Aktualisieren die neue Version herunter und installiere sie erneut. Wenn Du automatische Updates bevorzugst, verwende stattdessen die npx-Methode unten.

Erfordert [Node.js 20+](https://nodejs.org/). Öffne die Konfigurationsdatei und füge die Verbindungseinstellungen hinzu.

#### 1. Konfigurationsdatei öffnen

Aus der Claude-Desktop-Menüleiste:

**Claude** → **Settings...** → **Developer** (in der linken Seitenleiste) → Klicke auf den Button **Edit Config**

#### 2. Einstellungen hinzufügen

```json
{
  "mcpServers": {
    "illustrator": {
      "command": "npx",
      "args": ["-y", "illustrator-mcp-server@latest"]
    }
  }
}
```

> [!NOTE]
> Wenn Du Node.js über einen Versionsmanager (nvm, mise, fnm usw.) installiert hast, findet Claude Desktop `npx` möglicherweise nicht. In diesem Fall gib den vollständigen Pfad an:
> ```json
> "command": "/full/path/to/npx"
> ```
> Führe `which npx` im Terminal aus, um den Pfad zu ermitteln.

#### 3. Speichern und neu starten

1. Speichere die Datei und schließe den Texteditor
2. **Beende Claude Desktop vollständig** (⌘Q / Ctrl+Q) und öffne es erneut

</details>

### 🤖 Codex CLI

Erfordert [Node.js 20+](https://nodejs.org/).

```bash
codex mcp add illustrator -- npx -y illustrator-mcp-server@latest
```

Damit wird der Server in `~/.codex/config.toml` eingetragen. Falls der erste Start abbricht, während npx das Paket herunterlädt, ergänzen Sie `startup_timeout_sec = 60` im Abschnitt `[mcp_servers.illustrator]`.

> [!CAUTION]
> KI kann Fehler machen. Verlasse Dich nicht zu sehr auf die Ausgabe — **die finale Kontrolle der Abgabedaten muss immer ein Mensch durchführen**. Die Nutzerin oder der Nutzer trägt die Verantwortung für die Ergebnisse.

> [!NOTE]
> **macOS:** Erlaube beim ersten Start den Automatisierungszugriff unter Systemeinstellungen > Datenschutz & Sicherheit > Automation.

> [!NOTE]
> Die meisten Werkzeuge laufen ohne App-Wechsel, Du kannst also weiterarbeiten, während Illustrator im Hintergrund gesteuert wird. Werkzeuge, die Text schreiben (`create_text_frame`, `create_path_text`, `place_style_guide`, `place_color_chips`, `modify_object` mit `contents`, `manage_datasets` mit `import_csv` / `apply_dataset`), holen Illustrator jedoch nach vorn: Text im Hintergrund anzulegen oder zu ändern blockierte in Messungen rund vier Minuten pro Aufruf. `create_crop_marks` und `export_pdf` mit japanischen Schnittmarken brauchen den Vordergrund ebenfalls, weil sie einen Menübefehl ausführen.

> [!NOTE]
> **Deine Dateien sind standardmäßig geschützt.** `close_document` verwirft ungespeicherte Änderungen nur, wenn Du das ausdrücklich angibst (`save: false`), und `export`, `export_pdf`, `save_document` (Speichern unter) sowie `extract_design_tokens` ersetzen eine vorhandene Datei nur mit `overwrite: true`. Wenn Du genau das willst, sag Claude einfach „ohne Speichern schließen" oder „Datei überschreiben".

### Mehrere Illustrator-Versionen

Wenn Du mehrere Versionen von Illustrator installiert hast, kannst Du Claude im Gespräch mitteilen, welche Version verwendet werden soll. Sag einfach so etwas wie „Nutze Illustrator 2024" und das Werkzeug `set_illustrator_version` steuert diese Version an.


**Unterstützte Versionen:** Illustrator 2024 (v28) und neuer sind verifiziert. Illustrator 2020–2023 (v24–v27) sollten funktionieren – sämtliche von diesem Server genutzten ExtendScript-APIs existieren seit v24 –, sind aber **nicht verifiziert**. Die Werkzeuge geben auf diesen Versionen daher eine Warnung zurück. Versionen älter als 2020 (v24) werden abgelehnt. Wenn auf einer nicht verifizierten Version etwas nicht funktioniert, [erstelle bitte ein Issue](https://github.com/ie3jp/illustrator-mcp-server/issues).
> [!NOTE]
> Wenn Illustrator bereits läuft, verbindet sich der Server unabhängig von der Versionseinstellung mit der laufenden Instanz. Die Version wird nur verwendet, um die korrekte Version zu starten, solange Illustrator noch nicht läuft.

### Umgebungsvariablen

| Variable | Standard | Beschreibung |
|---|---|---|
| `ILLUSTRATOR_MCP_TIMEOUT_NORMAL` | `30000` | Timeout in Millisekunden für normale Werkzeuge |
| `ILLUSTRATOR_MCP_TIMEOUT_HEAVY` | `60000` | Timeout in Millisekunden für aufwendige Werkzeuge (Platzieren/Importieren von Dateien, Export, Preflight, Styleguides und Farbchips, Größenvarianten) |
| `ILLUSTRATOR_MCP_NO_UPDATE_CHECK` | nicht gesetzt | Auf `1` setzen, um die Versionsprüfung gegen npm beim Start zu überspringen. Gibt es eine neuere Version, weist die erste Tool-Antwort darauf hin und erklärt das Update. |

Erhöhe diese Werte, wenn ein einzelner Aufruf länger als der Standard braucht: etwa beim Import eines großen SVG mit `import_svg_as_editable` (100+ Objekte) oder bei `get_document_structure` / `export_pdf` auf einem umfangreichen Dokument.

Die Werte müssen positive ganze Zahlen in Millisekunden sein. Alles andere (`0`, eine negative Zahl, eine nicht numerische Zeichenkette oder ein Wert über 2147483647) fällt auf den Standardwert zurück. Sie werden einmalig beim Serverstart eingelesen.

```json
{
  "mcpServers": {
    "illustrator": {
      "command": "npx",
      "args": ["-y", "illustrator-mcp-server@latest"],
      "env": {
        "ILLUSTRATOR_MCP_TIMEOUT_NORMAL": "60000",
        "ILLUSTRATOR_MCP_TIMEOUT_HEAVY": "180000"
      }
    }
  }
}
```

---

## 🎬 Was Du tun kannst

```
Du:     Zeig mir alle Textinformationen in diesem Dokument
Claude:  → list_text_frames → get_text_frame_detail
         Im Dokument befinden sich 12 Textrahmen.
         Die Überschrift „My Design" verwendet Noto Sans JP Bold 48px, Farbe #333333 ...
```

```
Du:     Führe einen Preflight für die Druckvorstufe durch
Claude:  → preflight_check
         ⚠ 2 Warnungen:
         - Bild mit geringer Auflösung: image_01.jpg (150dpi) — 300dpi oder höher empfohlen
         - Nicht in Pfade umgewandelte Schriften: 3 Textrahmen
```

```
Du:     Prüfe Texte auf Inkonsistenzen
Claude:  → check_text_consistency
         📝 Konsistenzbericht:
         ⚠ „Contact Us" vs „Contact us" — abweichende Groß-/Kleinschreibung
         ❌ „Lorem ipsum" (an 2 Stellen) — Platzhaltertext verblieben
```

```
Du:     Erstelle Banner-Größenvarianten aus diesem A4-Flyer
Claude:  → get_document_info → resize_for_variation
         3 Größenvarianten erstellt:
         - 728×90 / 300×250 / 160×600
```

---

## 🆚 Vergleich mit Adobes offiziellem Illustrator MCP

**Kurz gesagt: Alles, was der offizielle MCP kann, kann dieses Projekt auch — und noch einiges mehr.** Adobe liefert einen integrierten MCP-Server in der **Illustrator Beta** (ab 30.4, Stand August 2026 weiterhin nur in der Beta), ausgerichtet auf die Analyse und Stapelverarbeitung bestehender Dokumente. Dieses Projekt deckt dieselben Workflows ab — Analyse, Massen-Umfärbung, Varianten, Stapel-Export von Zeichenflächen, Schrift- / Verknüpfungsprüfungen — und ergänzt, was der offizielle Server nicht bietet: **das Erstellen von Grund auf, das Speichern von Dokumenten, Druck- und Druckvorstufen-Prüfungen sowie Design-System-Werkzeuge**. Und das alles läuft im stabilen Illustrator — ganz ohne Beta.

| | Dieses Projekt | Adobes offizieller MCP (Beta) |
|---|---|---|
| Installation | npm (`npx -y illustrator-mcp-server@latest`) oder `.mcpb` per Ein-Klick-Installation | In Illustrator Beta integriert — Auth-Schlüssel + URL in den App-Einstellungen abrufen, Verbindung über `mcp-remote` |
| Unterstützte Versionen | Illustrator 2024+ verifiziert / 2020+ unverifiziert (macOS / Windows) | Nur Illustrator Beta 30.4+ |
| Anzahl der Werkzeuge | 66 | ca. 40 |
| Analyse & Stapelverarbeitung bestehender Dokumente | ✅ Struktur- / Farb- / Schriftanalyse, Massen-Umfärbung, Varianten & Datensätze, Stapel-Export aller Zeichenflächen (`artboard:all`), Preflight für Schriften & defekte Verknüpfungen | ✅ Sein Hauptfokus |
| Objekte von Grund auf erstellen | ✅ Kompletter Satz — Dokumente, Formen, Pfade, Textrahmen, Pfadtext, Verläufe | ❌ Keine neuen Objekte, Textrahmen oder Dokumente \* |
| Dokumente speichern | ✅ `save_document` (Speichern / Speichern unter) | ❌ Nur Export \* |
| Druck & Druckvorstufe | ✅ Schnittmarken, Preflight, Überdrucken- / Separationsinfos, Umwandlung in Pfade, Farbprofile | — |
| Designsystem | ✅ Design-Tokens, WCAG-Kontrastprüfung, Styleguides, Textkonsistenz | — |

\* Basierend auf Nutzerberichten, Stand April 2026 (Beta). Der offizielle Server wird aktiv weiterentwickelt — den aktuellen Stand findest Du in der [Adobe-Dokumentation](https://helpx.adobe.com/illustrator/desktop/connect-with-other-apps-and-tools/about-using-ai-tools-with-illustrator.html).

---

## 📖 Rezepte

<details>
<summary><b>Farben und Schriften für CSS extrahieren</b></summary>

```
Du:     Fasse die Farben und Typografie in diesem Design zusammen

Claude:  → get_colors → list_text_frames → get_text_frame_detail

         ■ Farbpalette
         - Primary: #1A73E8 (CMYK: 85,50,0,0)
         - Secondary: #34A853
         - Text: #202124
         - Hintergrund: #FFFFFF

         ■ Typografie
         - Überschriften: Noto Sans JP Bold / 32px
         - Fließtext: Noto Sans JP Regular / 16px / line-height: 1.75
         - Bildunterschriften: Noto Sans JP Medium / 12px
```

</details>

<details>
<summary><b>Zeichenflächen als SVG / PNG exportieren</b></summary>

```
Du:     Exportiere alle Zeichenflächen als SVG mit in Pfade umgewandeltem Text

Claude:  → get_artboards → convert_to_outlines → export (wiederholt)

         4 Zeichenflächen exportiert:
         - /output/header.svg
         - /output/hero.svg
         - /output/feature.svg
         - /output/footer.svg
```

</details>

<details>
<summary><b>PDF/X-1a-Konformität vor der Abgabe prüfen</b></summary>

```
Du:     Prüfe, ob dieses Dokument PDF/X-1a-konform ist

Claude:  → preflight_check (target_pdf_profile: "x1a")

         ❌ Fehler bei der PDF/X-1a-Konformität:
         - Transparenzen auf 3 Objekten (X-1a verbietet Transparenz)
         - RGB-Farben an 2 Stellen gefunden (X-1a verlangt ausschließlich CMYK/Sonderfarben)

         ⚠ Warnungen:
         - 5 nicht in Pfade umgewandelte Schriften (Einbetten empfohlen)
         - Bild „photo_02.jpg" mit 150dpi (300dpi empfohlen)
```

</details>

<details>
<summary><b>Bildqualität für den Druck prüfen</b></summary>

```
Du:     Prüfe die Qualität der platzierten Bilder für den Druck

Claude:  → get_images (include_print_info: true)

         ■ Bildqualitätsbericht:
         ✅ hero.psd — CMYK, effektiv 350ppi
         ⚠ icon_set.png — RGB (Diskrepanz zum CMYK-Dokument), effektiv 300ppi
         ❌ photo_bg.jpg — CMYK, effektiv 72ppi (zu stark vergrößert)
           → Durch ein Bild mit 300dpi+ in Originalgröße ersetzen
```

</details>

<details>
<summary><b>WCAG-Farbkontrastverhältnisse prüfen</b></summary>

```
Du:     Prüfe die Textkontrastverhältnisse

Claude:  → check_contrast (auto_detect: true)

         ■ WCAG-Kontrastbericht:
         ❌ „Caption" auf „hellgrau" — 2.8:1 (AA nicht bestanden)
         ⚠ „Subheading" auf „weiß" — 4.2:1 (AA Large OK, AA Normal nicht bestanden)
         ✅ „Body text" auf „weiß" — 12.1:1 (AAA bestanden)
```

</details>

---

## Workflow-Vorlagen

Vorgefertigte Workflow-Vorlagen stehen im Prompt-Picker von Claude Desktop zur Verfügung.

| Vorlage | Beschreibung |
|----------|-------------|
| `quick-layout` | Text einfügen und Claude ordnet ihn auf der Zeichenfläche als Überschrift, Fließtext und Bildunterschrift an |
| `print-preflight-workflow` | Umfassende 7-stufige Druckvorstufen-Prüfung (Dokument → Preflight → Überdrucken → Farbauszüge → Bilder → Farben → Text) |

---

## Werkzeug-Referenz

### Read-Werkzeuge (21)

<details>
<summary>Zum Aufklappen klicken</summary>

| Werkzeug | Beschreibung |
|---|---|
| `get_document_info` | Dokument-Metadaten (Maße, Farbmodus, Profil usw.) |
| `get_artboards` | Informationen zu Zeichenflächen (Position, Größe, Ausrichtung) |
| `get_layers` | Ebenenstruktur als Baum |
| `get_document_structure` | Vollständiger Baum: Ebenen → Gruppen → Objekte in einem Aufruf |
| `list_text_frames` | Liste der Textrahmen (Schrift, Größe, Stilname) |
| `get_text_frame_detail` | Alle Attribute eines bestimmten Textrahmens (Unterschneidung, Absatzeinstellungen usw.) |
| `get_colors` | Verwendete Farbinformationen (Farbfelder, Verläufe, Sonderfarben; jede verwendete Farbe einmal mit Nutzungszahl). `include_diagnostics` für Druckanalyse |
| `get_path_items` | Pfad-/Formdaten (Füllung, Kontur, Ankerpunkte) |
| `get_groups` | Gruppen, Schnittmasken und zusammengesetzte Pfadstruktur |
| `get_effects` | Effekte und Aussehen-Infos (Deckkraft, Füllmethode) |
| `get_images` | Info zu eingebetteten/verknüpften Bildern (Auflösung, Erkennung defekter Verknüpfungen). `include_print_info` für effektive Auflösung je Achse und Farbraum-Diskrepanz |
| `get_symbols` | Symboldefinitionen und -instanzen |
| `get_guidelines` | Informationen zu Hilfslinien |
| `get_overprint_info` | Überdrucken-Einstellungen von Pfaden, Text und Rasterbildern + K100/Tiefschwarz-Erkennung, mit einer heuristischen Einstufung allein anhand der Farbwerte (die Absicht kann sie nicht erkennen) |
| `get_separation_info` | Farbauszugs-Info (tatsächlich verwendete Prozess- und Sonderfarbenplatten mit Nutzungszählung; Druckfarben ohne erkannte Nutzung werden separat aufgeführt) |
| `get_selection` | Details der aktuell ausgewählten Objekte |
| `find_objects` | Suche nach Kriterien (Name, Typ, Farbe, Schrift usw.) |
| `check_contrast` | Prüfung des WCAG-Farbkontrasts (manuell oder automatische Erkennung überlappender Paare) |
| `extract_design_tokens` | Design-Tokens als CSS Custom Properties, JSON oder Tailwind-Config extrahieren (beim Schreiben in eine Datei wird eine vorhandene nur mit `overwrite: true` ersetzt) |
| `list_fonts` | Listet in Illustrator verfügbare Schriften auf (kein Dokument erforderlich) |
| `convert_coordinate` | Punkte zwischen Zeichenflächen- und Dokument-Koordinatensystemen umrechnen |

</details>

### Modify-Werkzeuge (41)

<details>
<summary>Zum Aufklappen klicken</summary>

| Werkzeug | Beschreibung |
|---|---|
| `create_rectangle` | Rechteck erstellen (unterstützt abgerundete Ecken) |
| `create_ellipse` | Ellipse erstellen |
| `create_line` | Linie erstellen |
| `create_text_frame` | Textrahmen erstellen (Punkt- oder Flächentext), optional mit Laufweite, Zeilenabstand und Absatzausrichtung. `font_name` muss exakt dem Namen aus `list_fonts` entsprechen — eine unbekannte Schrift führt zu einem Fehler statt zu einem stillen Ersatz |
| `create_path` | Benutzerdefinierten Pfad erstellen (mit Bézier-Griffen) |
| `place_image` | Eine Raster-/PDF-Bilddatei verknüpft oder eingebettet platzieren (SVG wird abgelehnt — nutze `import_svg_as_editable`) |
| `import_svg_as_editable` | Eine SVG-Datei als bearbeitbare Illustrator-Pfade/-Texte/-Gruppen importieren (nicht als verknüpftes Bild) |
| `modify_object` | Eigenschaften eines vorhandenen Objekts ändern (inkl. Laufweite, Zeilenabstand und Ausrichtung von Text). Füllung/Kontur auf einer Gruppe oder einem zusammengesetzten Pfad wird auf alle enthaltenen Pfade und Texte angewendet |
| `convert_to_outlines` | Text in Pfade umwandeln |
| `create_document` | Neues Dokument erstellen (Größe, Farbmodus) |
| `close_document` | Aktives Dokument schließen (bei ungespeicherten Änderungen wird ohne Angabe von `save` nicht geschlossen) |
| `resize_for_variation` | Größenvarianten aus einer Quell-Zeichenfläche erstellen (proportionale Skalierung) |
| `align_objects` | Mehrere Objekte ausrichten und verteilen |
| `replace_color` | Farben dokumentweit suchen und ersetzen (mit Toleranz) |
| `manage_layers` | Ebenen hinzufügen, umbenennen, ein-/ausblenden, sperren/entsperren, neu anordnen oder löschen |
| `place_color_chips` | Eindeutige Farben extrahieren und Farbfeld-Swatches außerhalb der Zeichenfläche platzieren |
| `save_document` | Aktives Dokument speichern oder „Speichern unter" („Speichern unter" ersetzt eine vorhandene Datei nur mit `overwrite: true`) |
| `open_document` | Ein Dokument aus einem Dateipfad öffnen |
| `group_objects` | Objekte gruppieren (unterstützt Schnittmasken) |
| `ungroup_objects` | Eine Gruppe auflösen und Kinder freigeben |
| `duplicate_objects` | Objekte duplizieren mit optionalem Versatz |
| `set_z_order` | Stapelreihenfolge ändern (vorn/hinten) |
| `move_to_layer` | Objekte auf eine andere Ebene verschieben |
| `delete_objects` | Objekte per UUID löschen (gesperrte Objekte benötigen `force_unlock`; `undo` kann es rückgängig machen, die Schritte folgen aber dem Illustrator-Protokoll, nicht den MCP-Aufrufen) |
| `manage_artboards` | Zeichenflächen hinzufügen, entfernen, skalieren, umbenennen, neu anordnen |
| `manage_swatches` | Farbfelder hinzufügen, aktualisieren oder löschen |
| `manage_linked_images` | Platzierte Bilder neu verknüpfen oder einbetten |
| `manage_datasets` | Datensätze auflisten/anwenden/erstellen, Variablen importieren/exportieren |
| `apply_graphic_style` | Einen Grafikstil auf Objekte anwenden |
| `list_graphic_styles` | Alle Grafikstile im Dokument auflisten |
| `apply_text_style` | Zeichen- oder Absatzformat auf Text anwenden |
| `list_text_styles` | Alle Zeichen- und Absatzformate auflisten |
| `create_gradient` | Verläufe erstellen und auf Objekte anwenden |
| `create_path_text` | Text entlang eines Pfads erstellen (optional Laufweite und Ausrichtung; für `font_name` gilt dieselbe exakte Namensregel wie bei `create_text_frame`) |
| `place_symbol` | Symbolinstanzen platzieren oder ersetzen |
| `select_objects` | Objekte nach UUID auswählen (Mehrfachauswahl unterstützt) |
| `create_crop_marks` | Schnittmarken (Beschnittzeichen) erstellen mit automatischer Stilerkennung nach Locale (japanische Doppellinie / westliche Einzellinie) |
| `place_style_guide` | Einen visuellen Styleguide außerhalb der Zeichenfläche auf einer nicht druckenden Ebene platzieren (Farben, Schriften, Abstände, Ränder, Hilfslinienabstände). Messmarkierungen auf der Zeichenfläche selbst nur auf Wunsch (`annotate_artboard`) |
| `make_trap_stroke` | Überfüllung für gefüllte Pfade: eine Kontur in der Farbe der Fläche, auf Überdrucken gesetzt, damit ein Passerfehler im Druck keine weiße Lücke lässt. Nur Volltonflächen werden überfüllt; Verläufe, Muster und gesperrte Objekte stehen in `skipped` |
| `toggle_prepress_view` | Druckvorstufen-Ansicht oder -Panel umschalten, damit ein Mensch prüfen kann: Überdruckenvorschau, Druckaufteilung, Separationsvorschau, Transparenzreduzierungsvorschau, Attribute-Panel |
| `undo` | Rückgängig-/Wiederholen-Operationen (mehrstufig) |

</details>

### Export-Werkzeuge (2)

<details>
<summary>Zum Aufklappen klicken</summary>

| Werkzeug | Beschreibung |
|---|---|
| `export` | SVG- / PNG- / JPG-Export (nach Zeichenfläche, Auswahl oder UUID — bei Auswahl/UUID wird nur dieses Objekt exportiert; eine vorhandene Datei wird nur mit `overwrite: true` ersetzt) |
| `export_pdf` | Druckfertiger PDF-Export (Schnittmarken, Beschnitt, selektive Neuberechnung der Auflösung, Output Intent) |

</details>

### Utility (4)

<details>
<summary>Zum Aufklappen klicken</summary>

| Werkzeug | Beschreibung |
|---|---|
| `preflight_check` | Druckvorstufen-Prüfung (RGB-Vermischung, defekte Verknüpfungen, niedrige Auflösung, Weißüberdruck, Zusammenspiel von Transparenz und Überdrucken, PDF/X-Konformität usw.). Meldet, welche Prüfungen vollständig oder nur teilweise erfolgt sind (`coverage`) |
| `check_text_consistency` | Textkonsistenzprüfung (Platzhaltererkennung, Schreibweisen-Abweichungen, vollständige Textauflistung für LLM-Analyse) |
| `set_workflow` | Workflow-Modus setzen (web/print), um das automatisch erkannte Koordinatensystem zu überschreiben |
| `set_illustrator_version` | Festlegen, welche Illustrator-Version verwendet wird, wenn mehrere installiert sind |

</details>

---

## Koordinatensystem

Der Server erkennt das Koordinatensystem automatisch anhand des Dokuments:

| Dokumenttyp | Koordinatensystem | Ursprung | Y-Achse |
|---|---|---|---|
| CMYK / Print | `document` | unten links | nach oben |
| RGB / Web | `artboard-web` | oben links der Zeichenfläche | nach unten |

- **CMYK-Dokumente** verwenden das native Koordinatensystem von Illustrator, das den Erwartungen von Druckdesignerinnen und Druckdesignern entspricht
- **RGB-Dokumente** verwenden ein web-artiges Koordinatensystem, mit dem die KI leichter arbeiten kann
- Verwende `set_workflow`, um das automatisch erkannte Koordinatensystem bei Bedarf zu überschreiben
- Alle Tool-Antworten enthalten ein Feld `coordinateSystem`, das angibt, welches System aktiv ist
- Schlägt die automatische Erkennung fehl, geben die Werkzeuge einen Fehler zurück, statt zu raten — gib `coordinate_system` explizit an oder nutze `set_workflow`

---

## Beispiel: SMPTE-Testbild

Ein 1920×1080 SMPTE-Farbbalken-Testbild, vollständig durch natürlichsprachige Anweisungen an Claude erstellt.

**Prompt:**

> Erstelle ein 1920x1080 Video-Testbild

**Ergebnis:**

<img src="docs/images/example-smpte-test-pattern.png" width="720" alt="SMPTE-Farbbalken-Testbild, generiert von Claude via illustrator-mcp-server" />

**Zeichenflächen-Struktur** (via `get_document_structure`):

<details>
<summary>Zum Aufklappen klicken</summary>

```
Labels
├── title-safe-label        (text)    — "TITLE SAFE (10%)"
├── action-safe-label       (text)    — "ACTION SAFE (5%)"
├── credit-label            (text)    — "Generated by illustrator-mcp-server"
├── test-label              (text)    — "SMPTE COLOR BARS — TEST PATTERN"
├── format-label            (text)    — "Full HD — 16:9"
└── resolution-label        (text)    — "1920 x 1080"

Center Cross
├── title-safe              (path)    — 1536×864 stroke rectangle
├── action-safe             (path)    — 1728×972 stroke rectangle
├── cross-circle            (path)    — 150×150 center circle
├── cross-v                 (path)    — vertical crosshair
└── cross-h                 (path)    — horizontal crosshair

Color Bars
├── pluge-black … pluge-navy   (path ×9)  — PLUGE / grayscale bottom strip
├── rev-white … rev-blue       (path ×7)  — reverse color middle strip
└── bar-white … bar-blue       (path ×7)  — 75% SMPTE color bars
```

</details>

> Verwendete Werkzeuge: `create_document`, `manage_layers`, `create_rectangle` ×23, `create_line` ×2, `create_ellipse`, `create_text_frame` ×6, `modify_object` ×4, `save_document`, `export`

---

## Beispiel: Twilight Geometry

Eine abstrakte, geometrische Landschaftsgrafik — vollständig von Claude erstellt, ohne weitere menschliche Designvorgabe als „mach, worauf Du Lust hast".

**Prompt:**

> Make an art piece of your own imagination in Illustrator. Take your time. Create whatever you like.

**Claudes Vorgehen:**

> Ich erstelle „Twilight Geometry" — eine abstrakte Landschaft mit geometrischen Himmelselementen. Ein tiefer Verlauf als Dämmerhimmel, geschichtete Berg-Silhouetten, ein Halbmond mit dekorativen Ringen und über die Leinwand verstreute Sterne.

> Rautenförmige Sterne in verschiedenen Farben — warme Weißtöne, kühles Blau, lavendelfarbenes Violett — jeder einzelne leicht unterschiedlich, um verschiedene Sterntypen anzudeuten. Konstellationslinien verbinden sie. Drahtgitter-Dreiecke und ein Hexagon schweben am Himmel für eine mystische Atmosphäre.

> Am unteren Rand eine Wasseroberfläche, in der sich das Mondlicht als schimmernde Wellenlinien spiegelt, die nach unten hin ausblenden.

**Claudes Reflexion:**

> Es ist besser geworden, als ich erwartet hatte. Ich finde, die Mischwelt aus Geometrie und Natur ist gut rübergekommen.

**Ergebnis:**

<img src="docs/images/example-twilight-geometry.png" width="720" alt="Twilight Geometry — abstrakte geometrische Landschafts-Grafik, generiert von Claude via illustrator-mcp-server" />

> Verwendete Werkzeuge: `create_document`, `manage_layers` ×4, `create_rectangle` ×2, `create_gradient` ×2, `create_path` ×11, `create_ellipse` ×14, `create_line` ×4, `create_text_frame` ×2, `modify_object`, `set_z_order`, `export`

---

## Bekannte Einschränkungen

| Einschränkung | Details |
|---|---|
| Windows-Unterstützung | Windows nutzt PowerShell-COM-Automatisierung — von einem Mitwirkenden auf Illustrator 2026 (30.7.0) per Smoke-Test geprüft; die regelmäßigen Tests auf echter Hardware laufen nur unter macOS |
| Live-Effekte | Parameter von Schlagschatten und anderen Effekten können erkannt, aber nicht ausgelesen werden |
| Farbprofile | Nur Zuweisung von Farbprofilen — eine vollständige Konvertierung ist nicht verfügbar |
| Beschnittseinstellungen | Beschnittseinstellungen können nicht ausgelesen werden (Einschränkung der Illustrator-API) |
| WebP-Export | Nicht unterstützt — verwende stattdessen PNG oder SVG |
| Japanische Schnittmarken | Der PDF-Export erzeugt die Marken mit dem TrimMark-Befehl vorübergehend im Dokument, exportiert und entfernt sie anschließend. Nur für Dokumente mit einer Zeichenfläche — bei mehreren Zeichenflächen wird ein Fehler zurückgegeben |
| Einbetten von Schriften | Einbettungsmodus (vollständig/Subset) kann nicht direkt gesteuert werden — nutze PDF-Vorgaben |
| Größenvarianten | Nur proportionale Skalierung — Text muss ggf. anschließend manuell nachjustiert werden |
| Glyphen-Fallback bei SVG-Text | Illustrator greift innerhalb einer `font-family`-Liste nicht Glyphe für Glyphe auf die nächste Schrift zurück. Ist die erste Schrift installiert, enthält eine Glyphe aber nicht, verwirft `import_svg_as_editable` dieses Zeichen stillschweigend und meldet trotzdem Erfolg. Verwende pro Textelement nur eine `font-family` und wähle eine Schrift, die die benötigten Glyphen enthält. Eine *nicht installierte* Schrift wird dagegen ersetzt und ist nicht betroffen; diesen anderen Fall deckt `preflight_check` ab |
| Objekt-IDs | Die Werkzeuge identifizieren Objekte über eine UUID in einem unsichtbaren Tag am Objekt; daher können auch reine Lesewerkzeuge das Dokument als geändert markieren. Objektnotizen (Attribute-Bedienfeld) bleiben unberührt; bis v1.14.0 stand die UUID in der Notiz, und diese IDs funktionieren weiterhin |

---

<br>

# Für Entwicklerinnen und Entwickler

## Architektur

```mermaid
flowchart LR
    Claude <-->|MCP Protocol| Server["MCP Server\n(TypeScript/Node.js)"]

    Server -.->|generate| Runner["run-{uuid}.scpt / .ps1"]
    Server -.->|generate| JSX["script-{uuid}.jsx\n(BOM UTF-8)"]
    Server -.->|write| PF["params-{uuid}.json"]

    Runner -->|execFile| osascript
    Runner -->|execFile| PS["powershell.exe"]

    osascript -->|do javascript| AI["Adobe Illustrator\n(ExtendScript/JSX)"]
    PS -->|DoJavaScript| AI

    JSX -.->|execute| AI
    PF -.->|read| AI
    AI -.->|write| RF["result-{uuid}.json"]
    RF -.->|read| Server
```

---

## Aus dem Quellcode bauen

```bash
git clone https://github.com/ie3jp/illustrator-mcp-server.git
cd illustrator-mcp-server
npm install
npm run build
claude mcp add illustrator-mcp -- node /path/to/illustrator-mcp-server/dist/index.js
```

### Überprüfen

```bash
npx @modelcontextprotocol/inspector npx illustrator-mcp-server
```

### Tests

```bash
# Unit-Tests
npm test

# E2E-Smoketest (Illustrator muss laufen)
npm run build   # E2E runs dist/index.js
npx tsx test/e2e/e2e-test.ts        # every tool (192 cases)
npx tsx test/e2e/e2e-behaviors.ts   # behavior & regression checks (101 cases)
npx tsx test/e2e/e2e-cmyk-only.ts
npx tsx test/e2e/svg-import-test.ts
```

Die E2E-Suites erstellen eigene Dokumente, fassen andere geöffnete Dokumente nicht an und schließen ihre Dokumente ohne zu speichern. `e2e-test.ts` ruft jedes registrierte Werkzeug auf (RGB + CMYK, automatische Koordinatensystem-Erkennung); `e2e-behaviors.ts` prüft Verhalten, das in der echten App gelten muss – Notizen bleiben erhalten, Teilfehler werden gemeldet, Dateien werden nicht überschrieben, Schnittmarken und PDF-Export lassen Ihre Grafik unverändert.

---

## Datenschutzerklärung (Privacy Policy)

illustrator-mcp-server läuft vollständig auf Ihrem Computer. Es erhebt keine personenbezogenen Daten, enthält keine Telemetrie und baut selbst nur eine Netzwerkverbindung auf: eine Versionsprüfung gegen die npm-Registry beim Start, die weder personenbezogene Daten noch Dokumentdaten sendet (mit `ILLUSTRATOR_MCP_NO_UPDATE_CHECK=1` abschaltbar). Werkzeugparameter und Dokumentdaten gehen nur an Ihr lokales Illustrator und zurück an den aufrufenden MCP-Client; temporäre Dateien werden nach jedem Aufruf gelöscht. Siehe die vollständige [Datenschutzerklärung](https://github.com/ie3jp/illustrator-mcp-server/blob/main/PRIVACY.md).

---

## Haftungsausschluss

Dieses Tool automatisiert viele Illustrator-Operationen, aber KI kann Fehler machen. Extrahierte Daten, Preflight-Ergebnisse und Dokumentänderungen sollten immer von einem Menschen überprüft werden. **Verlasse Dich nicht auf dieses Tool als Deine einzige Qualitätskontrolle.** Nutze es als Assistenz neben Deiner eigenen manuellen Prüfung, besonders bei Druckabgaben und Kundenlieferungen. Die Autorinnen und Autoren übernehmen keine Haftung für Schäden oder Verluste, die aus der Nutzung dieser Software oder ihrer Ergebnisse entstehen.

---

## Lizenz

[MIT](LICENSE)
