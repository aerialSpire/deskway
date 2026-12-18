# Regeln für den Terminalstatus

[English](../terminal-status-rules.md) · [简体中文](../zh-Hans/terminal-status-rules.md) · [繁體中文](../zh-Hant/terminal-status-rules.md) · [日本語](../ja/terminal-status-rules.md) · Deutsch · [Español](../es/terminal-status-rules.md) · [Português (Brasil)](../pt-BR/terminal-status-rules.md)

Deskway erfasst für jede Shell die jüngste Ausgabe, Terminalglocken und Benachrichtigungen. Es akzeptiert
OSC-9-Textbenachrichtigungen und OSC 777 `notify;title;body`. Glocken und Benachrichtigungen werden zurückgesetzt, sobald sich ein
Steuergerät verbindet oder der lokale Terminalbereich den Fokus erhält.

Eine Glocke oder Benachrichtigung ist eine Erinnerung. Der Filter „Wartet“ und die Tastenkombination für das nächste wartende Terminal erfassen Terminals, die eine Eingabe benötigen.
Codex kann weiterlaufen, während eine Frage offen ist. Deskway führt dieses Terminal unter
**Erfordert Aufmerksamkeit**, bis die Frage beantwortet ist. Das Ansehen eines Terminals bestätigt Hinweise und ungelesene Ergebnisse.
Es beantwortet jedoch keine Frage und erteilt keine Berechtigung. **Erfordert Aufmerksamkeit** fasst aktive Wartezustände
sowie ungelesene Fehler und Abschlüsse in dieser Reihenfolge zusammen. Der Zähler öffnet die computerübergreifende Liste.
Die Filter der Seitenleiste und des Hochformats wenden dieselbe Regel auf die ausgewählten Computer an.

<a name="program-reports"></a>

## Programmberichte

Der Host beantwortet [OSC-7501](https://www.superlogical.com/rex/docs/build/program-status)-Abfragen
und liest Berichte direkt aus der laufenden PTY-Ausgabe, auch ohne Prozessübereinstimmung.
Er verwendet App, Zustand und Blockierungsgrund. Nachrichten- und Titelinhalte aus Berichten werden
nicht veröffentlicht. Gemeldete App-Namen können die Tastaturverarbeitung nicht verändern.

- Blockierte Einträge haben Vorrang vor laufender Arbeit. Das Ende eines untergeordneten Eintrags schließt niemals den übergeordneten ab.
- Root-Berichte, auch Leerlaufberichte, bestimmen den Aufgabenzustand, bis sie zurückgesetzt werden. Ein Codex-Titel kann
  dennoch eine offene Frage signalisieren, während die Aufgabe läuft. Ein Zurücksetzen mit ID
  entfernt den zugehörigen Teilbaum. Ein vollständiges Zurücksetzen des Terminals löscht alle Einträge.
- Done bedeutet, dass der Durchlauf beendet ist; Error bedeutet, dass er fehlgeschlagen ist. Eine neue Shell-Eingabeaufforderung (OSC 133 A) oder
  das Beenden des letzten passenden Prozesses setzt laufende Arbeit zurück. Ungelesene Ergebnisse bleiben erhalten, bis sie
  bestätigt oder ersetzt werden. Ein Leerlaufbericht allein verwirft kein ungelesenes Root-Ergebnis.

Claude Code 2.1.295 und neuer erfordert eine erfolgreiche Abfrage. Manche Multiplexer und Windows-ConPTY-Versionen
können verhindern, dass Antworten das Programm erreichen.

<a name="fallback-rules"></a>

## Ersatzregeln

Eine Statusregel ergänzt einen Zustand `working`, `waiting` oder `done`, wenn ein Terminalprogramm genügend
Informationen ausgibt, um seinen Fortschritt zu erkennen. Regeldateien enthalten JSON und können keine Befehle ausführen. Die Terminals im Browser und Deskway Shell
zeigen anhand dieser Zustände einen Aktivitätsring, ein Abschlusszeichen oder einen Hinweis auf erforderliche Aufmerksamkeit. Die Anzeigen für Gruppen und Zeilen beschreibt
[Terminalgruppen](overview.md#terminal-groups).

<a name="rule-files"></a>

## Regeldateien

Legen Sie `*.json`-Dateien unter `status-rules` im Konfigurationsordner des Hosts ab. Der Host lädt die Dateien beim Start.

| Host | Standardordner |
| --- | --- |
| Windows-Dienst | `%ProgramData%\Deskway\status-rules` |
| Eigenständiger Windows-Host | `%APPDATA%\Deskway\status-rules` |
| macOS | `~/Library/Application Support/Deskway/status-rules` |
| Linux | `$XDG_STATE_HOME/deskway/status-rules` oder `~/.local/state/deskway/status-rules` |

Ist `DESKWAY_HOME` gesetzt, lautet der Ordner `$DESKWAY_HOME/status-rules`.

Der Host-Build bettet jede JSON-Datei aus `host/status-rules/` ein. Um eine integrierte Regel hinzuzufügen, genügt es,
ihre JSON-Datei in dieses Verzeichnis zu legen. Eine Benutzerdatei mit derselben `id` ersetzt die entsprechende integrierte Regel. Benutzerdateien werden in
der Reihenfolge ihrer Dateinamen gelesen. Jede ungültige Datei wird übersprungen und beim Start protokolliert.

Die eingebetteten Regel-IDs `claude-code` und `codex` lassen sich mit lokal geprüften
Mustern überschreiben. Setzen Sie in Claude Code `preferredNotifChannel` auf `iterm2`, um OSC-9-Benachrichtigungen zu erhalten.
Aktivieren Sie in Codex `tui.notifications` für Terminalbenachrichtigungen. Ob Benachrichtigungen zugestellt werden, hängt
vom Programm und vom Fokus des Terminals ab. Deskway liest die Signale, die die CLI ausgibt.

Die Vorgabe für Claude Code erkennt wechselnde Titel, die Rückkehr zu einem bekannten Ruhetitel nach getaner
Arbeit sowie ausdrückliche Hinweise zu Berechtigungen und Eingaben. Codex nutzt den Aktivitäts-Spinner, den ausdrücklichen Hinweis „Agent turn complete“ nach getaner Arbeit, beide
Titelvarianten von „Action Required“ sowie bestimmte Genehmigungs- und Fragebenachrichtigungen. Ein angehaltener
Codex-Spinner allein setzt die Aktivitätsanzeige zurück, ohne den Abschluss zu bestätigen.

<a name="version-1"></a>

## Version 1

Dieses Beispiel beschreibt ein Programm, das einen Titel schreibt und einen Hinweis sendet, wenn es eine Eingabe benötigt.

```json
{
  "version": 1,
  "id": "build-runner",
  "name": "Build Runner",
  "detect": { "process": ["build-runner"] },
  "states": [
    { "when": { "notice": { "contains_any": ["Approval required"] } }, "state": "waiting" },
    { "when": { "title": { "prefix_any": ["Build Runner compiling"] } }, "state": "working" },
    { "when": { "title": { "prefix_none": ["Build Runner compiling"] } }, "after": "working", "state": "done" }
  ]
}
```

- `id` besteht aus 1–64 ASCII-Kleinbuchstaben, Ziffern oder Bindestrichen. `name` ist der Anzeigename mit bis zu
  64 Zeichen.
- `detect.process` nimmt bis zu 32 Prozessnamen mit jeweils bis zu 64 Zeichen auf. Ein Name passt auf den
  Dateinamen der ausführbaren Datei ohne Erweiterung, unabhängig von Groß- und Kleinschreibung. Unter Windows prüft der Host die
  laufenden Prozesse des Terminal-Jobs ohne die Shell selbst und löst Namen mit einem Prozess-Snapshot pro Takt auf.
  Die Zugehörigkeit bleibt erhalten, wenn ein zwischengeschalteter Launcher beendet wird. Unter macOS und Linux prüft der Host
  die Vordergrund-Prozessgruppe des PTY. Die Abtastung erfolgt höchstens einmal pro Sekunde, solange ein Terminal in
  den letzten zehn Sekunden Ausgabe hatte oder eine aktive Regel besitzt. Die Regel löst sich, sobald ihr letzter
  passender Prozess endet. Ein ungelesenes Ergebnis kann sichtbar bleiben.
- Unter macOS und Linux prüft das optionale `version_dir` unter `detect` das Ende des übergeordneten Verzeichnisses
  der ausführbaren Datei, wenn diese einen Versionsnamen trägt (zum Beispiel `builder/versions/2.3.1`).
  Geben Sie `builder/versions` mit durch Schrägstriche getrennten Bestandteilen an. Der abgetastete Name und der aufgelöste
  Dateiname müssen übereinstimmen. Eine Überschreibung, die einen vorhandenen Prozessnamen beibehält, erbt dessen Versionsverzeichnis,
  sofern sie kein eigenes angibt. Eine leere Prozessliste deaktiviert die Regel weiterhin.
- Jede `when`-Bedingung kann `title` (OSC 0/2), `notice` (OSC 9/777) und `bell`
  (`true` oder `false`) verwenden. Alle Felder einer Bedingung müssen zutreffen. Jeder Hinweis wird von der
  aktiven Regel nur einmal ausgewertet. Sein Text bleibt sichtbar, bis der Hinweis zurückgesetzt wird.
- `title` und `notice` verwenden jeweils eines von `prefix_any`, `contains_any` und `equals_any`. Der Abgleich erfolgt
  wörtlich und unter Beachtung der Groß- und Kleinschreibung. Verwenden Sie bis zu 32 Zeichenfolgen pro Matcher und bis zu 64 Zeichen pro Zeichenfolge.
- Ein Titel-Matcher kann zusätzlich `prefix_none` verwenden. Er verlangt einen Titel, der mit keiner der
  aufgeführten Zeichenfolgen beginnt. Das optionale `after` beschränkt einen Übergang auf den angegebenen vorherigen Zustand. Eine Regel
  kann mit `after: "working"` einen angehaltenen Spinner als abgeschlossen kennzeichnen und den anfänglichen Leerlauftitel
  ohne Zustand lassen.
- Verwenden Sie bis zu 32 `states`-Einträge pro Datei. Der erste passende Übergang setzt `working`, `waiting`,
  `done`, `error` (fehlgeschlagenes Ergebnis) oder `idle`. Ein Übergang zu `waiting` kann optional einen
  `reason` mit `permission`, `question` oder `auth` angeben. `idle`
  setzt den angezeigten Plugin-Zustand zurück und lässt `status` in der Terminalzeile weg. Ein leeres
  `detect.process` deaktiviert die Regel. Dateien dürfen bis zu 256 KiB groß sein.
