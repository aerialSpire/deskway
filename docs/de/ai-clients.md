# KI-Clients

[English](../ai-clients.md) · [简体中文](../zh-Hans/ai-clients.md) · [繁體中文](../zh-Hant/ai-clients.md) · [日本語](../ja/ai-clients.md) · Deutsch · [Español](../es/ai-clients.md) · [Português (Brasil)](../pt-BR/ai-clients.md)

Mit Deskway nutzen KI-Clients, die das [Model Context Protocol](https://modelcontextprotocol.io)
sprechen, Ihre [Geräte](devices.md) als Tools: Computer, Smartphones, Tablets, Emulatoren und Simulatoren.
Sie sehen den Bildschirm, bedienen Maus, Tastatur und Touchscreen,
führen Befehle aus, lesen und schreiben Dateien und öffnen und beenden Apps. Funktioniert mit Claude Code, Codex,
ChatGPT und anderen MCP-Clients.

Öffnen Sie **Meine Geräte → KI-Client hinzufügen** und wählen Sie, wie sich die KI-App verbindet.

| Option | Wo Deskway läuft | Was Sie kopieren |
|---|---|---|
| **Lokale Installation** · MCP über stdio | Installieren Sie `deskway` auf dem Computer, auf dem Ihr KI-Client läuft. Es meldet sich als eines der Geräte Ihres Kontos an. | **Installations-Prompt kopieren** |
| **Remoteverbindung** · MCP über HTTPS | Ihr Deskway-Server betreibt das Client-Profil. Eine KI-App mit Unterstützung für Remote-MCP verbindet sich direkt über HTTPS. | **MCP-Adresse kopieren** |

Codex unterstützt beide Optionen.

<a name="safeguards"></a>

## Schutzmechanismen

Eine Passwortänderung entzieht lokalen und Remote-KI-Clients den Zugriff. Genehmigen Sie die Clients erneut, nachdem Sie sich mit dem neuen Passwort angemeldet haben. Jeder Computer prüft die Freigabe des Clients und den Zugriff auf das Gerät, dem ein Aufruf gilt.

Ein lokaler KI-Client meldet sich mit seinem eigenen Geräteschlüssel an. Sie genehmigen ihn in einem angemeldeten Browser,
indem Sie den angezeigten 16-stelligen Code eingeben. Neue lokale KI-Anmeldungen akzeptiert der Server nur
innerhalb von 10 Minuten, nachdem Sie auf **Installations-Prompt kopieren** geklickt haben. Remote-Anwendungen verwenden die unten beschriebene
Genehmigung im Browser.

Die Genehmigung allein gewährt noch keinen Zugriff auf ein Gerät. Die KI-Steuerung bleibt für jedes Gerät deaktiviert,
bis Sie dafür unter **KI-Steuerung zulassen** eine Stufe wählen – neben dem Namen unter **Meine Geräte** oder auf der
Detailseite des Geräts in der Karte „KI“. Die Stufe legt fest, was KI-Clients dürfen:
**Ansehen**, **Standard** oder **Voll** ([was jede Stufe erlaubt](devices.md#access)). Jeder Aufruf wird damit
abgeglichen, auch in bereits offenen Sitzungen. Bis zu acht KI-Geräte können einen Computer gleichzeitig nutzen,
parallel zu einer Person. Browser und Host zeigen an, wer verbunden ist.
Im Host-Panel beendet **Verbindung trennen** eine einzelne KI-Sitzung, **KI-Steuerung beenden** beendet alle.
Um die Steuerung wieder zu ermöglichen, wählen Sie an derselben Stelle wieder eine Stufe.
Jeder Computer zeichnet seine KI-Aktivität selbst auf, auch die Aufrufe an die Smartphones und Simulatoren, die er
bereitstellt. Sie finden sie auf der Detailseite des Geräts
oder rufen sie mit dem Tool `audit_read` ab.

**Voll** umfasst bei einem Computer auch Administratorrechte und wird vorher bestätigt. Stand ein Computer ohne sie auf
**Voll**, erhält er sie, wenn Sie **Voll** erneut wählen. Unter Windows
muss der angemeldete Benutzer dafür Administrator sein. Auf einem Mac muss jede Verwendung direkt am
Mac bestätigt werden. Linux-Hosts führen Befehle und Dateivorgänge als Host-Benutzer aus und lehnen Rechteerweiterungen ab.
Unter Linux verwenden `run` und `proc_start` mit einem Befehl `$SHELL -lc`, ein interaktives `proc_start`
verwendet `$SHELL -l`. Ist `SHELL` nicht gesetzt, ist `/bin/sh` die Standard-Shell. Für Befehle hängt Deskway
die Verzeichnisse an, die die interaktive Shell des Host-Benutzers zu PATH hinzufügt. Ein Anmeldeprofil, das
PATH zurücksetzt – wie das von Debian –, verwirft sie.

<a name="requirements"></a>

## Voraussetzungen

- Für eine lokale Verbindung läuft auf dem Rechner der KI Windows (x64 oder ARM64), macOS (Apple Silicon oder
  Intel) oder Linux (x64 oder ARM64). Unter Linux benötigen die Release-Binärdateien glibc 2.35 oder neuer, OpenSSL
  3.0 und CA-Zertifikate. Debian 12 und Ubuntu 22.04 oder neuer bringen diese mit. Führen Sie `deskway` unter
  Ihrem eigenen Benutzer aus.
- Linux-Server-Releases enthalten die KI-Client-Programme für Windows x64, macOS und Linux. Ein natives Programm für Windows ARM64 lässt sich separat bauen. Ein Administrator kann
  eigene Dateien bereitstellen, wie unter [Selbst hosten, Schritt 5](self-hosting.md#5-ai-client-programs) beschrieben.
- Auf den zu steuernden Computern läuft eine aktuelle Version von Deskway Host. Ein Computer mit einer älteren
  Version zeigt „Dieser Deskway Host ist zu alt für die KI-Steuerung. Aktualisieren Sie ihn, um die KI-Steuerung zu nutzen.“

<a name="connect-an-ai-client-with-a-local-install"></a>

## KI-Client über eine lokale Installation verbinden

1. Öffnen Sie im Browser **Meine Geräte** und wählen Sie **KI-Client hinzufügen**.
2. Klicken Sie auf **Installations-Prompt kopieren** und fügen Sie den Prompt in Ihren KI-Client ein. Mit dem Kopieren beginnt das
   10-minütige Zeitfenster für neue KI-Anmeldungen.
3. Der KI-Client arbeitet den Prompt selbstständig ab: Er lädt das `deskway`-Programm für sein
   System von Ihrem Server herunter, prüft dessen SHA-256-Hash und führt `deskway login` aus, das einen Genehmigungscode
   anzeigt. Anschließend fügt er `deskway mcp` als MCP-Server hinzu.
4. Sobald die Anfrage im Browser erscheint, fügen Sie den Code in **Vom KI-Client angezeigter Code** ein oder tippen ihn ab,
   um **Genehmigen** zu aktivieren.
5. Wählen Sie unter **Meine Geräte** neben dem Namen jedes Geräts, das die KI nutzen darf, eine Stufe.

Der verbundene Client erscheint unter **Meine Geräte** als **Lokaler KI-Client**. Für die manuelle Einrichtung wählen Sie
**Lokale Installation** und öffnen **Manuell verbinden, ohne Prompt**. Dort finden Sie den Download für jedes
System und die unten beschriebenen Befehle.

<a name="connect-a-remote-application"></a>

## Remote-Anwendung verbinden

1. Öffnen Sie **Meine Geräte → KI-Client hinzufügen → Remoteverbindung** und klicken Sie auf **MCP-Adresse kopieren**.
   Die auf `/mcp` endende HTTPS-Adresse verwenden Sie auch für künftige Verbindungen.
2. Geben Sie diese Adresse in Ihrer KI-App ein und starten Sie dort die Verbindung. Die App öffnet in Ihrem Browser eine
   Deskway-Genehmigungsseite, die nur für diese eine Anmeldung gilt.
3. Verwenden Sie auf dem Computer, auf dem Sie die Verbindung gestartet haben, einen bei Deskway angemeldeten Browser. Prüfen Sie den Anwendungsnamen und die Callback-Adresse, bevor Sie auf **Genehmigen** klicken.
   Öffnet sich die Seite in einem nicht angemeldeten Browser, kopieren Sie sie mit **Seitenlink kopieren** und öffnen sie in einem vertrauenswürdigen
   Browser auf demselben Computer. Mit **Abbrechen** verweigern Sie den Zugriff.

Ist der Callback eine Loopback-Adresse wie `127.0.0.1:3123` oder `[::1]:3123`,
sendet der Browser die Genehmigung an ein Programm auf demselben Computer wie
der Browser zurück. Genehmigen Sie dort nur, wenn Sie die Verbindung von diesem Computer aus gestartet haben.

Eine genehmigte Anwendung hat unter **Meine Geräte** genau einen Eintrag **Remote-App · HTTPS**, auch wenn Sie sich
auf mehreren Geräten bei ihr anmelden. Wählen Sie in ihrem Menü **Entfernen**, um alle ihre Anmeldungen zu beenden. Ein Konto
kann bis zu 32 Remote-Anwendungen verbinden. Zur Einrichtung des Servers siehe
[Selbst hosten](self-hosting.md#remote-mcp).

<a name="connection-progress-and-diagnostics"></a>

### Verbindungsfortschritt und Diagnose

Unter **Meine Geräte → KI-Client hinzufügen → Remoteverbindung** sehen Sie den letzten Versuch, den Deskway
für Ihr Konto aufgezeichnet hat. Die Aufzeichnung beginnt, sobald ein angemeldeter Browser eine gültige Genehmigungsseite aufruft.

| Fortschritt | Was Deskway aufgezeichnet hat |
|---|---|
| Warten auf Genehmigung | Ein angemeldeter Browser hat die Genehmigungsseite geöffnet. |
| Genehmigt | Deskway hat einen Anmeldecode ausgestellt, der zwei Minuten gültig ist. |
| Code abgelaufen | Deskway hat den Code ausgestellt, doch die App hat ihn nicht rechtzeitig eingelöst. |
| Angemeldet | Die App hat den Code gegen ein Token eingetauscht. |
| Verbunden | Deskway hat die erste authentifizierte Anfrage der App an `/mcp` erhalten. |
| Abgebrochen, fehlgeschlagen oder Anfrage abgelaufen | Die Genehmigung wurde abgebrochen, hat einen Fehler zurückgegeben, oder die Genehmigungsanfrage ist abgelaufen. |

Deskway kann nicht erkennen, welcher Computer den Browser geöffnet hat, ob ein Callback-Listener lief
oder ob die App Tools gefunden hat. Der Fortschritt liegt im Arbeitsspeicher des Servers und ist nach einem
Neustart des Servers leer.

**Diagnosedaten kopieren** enthält Deskway-Origin und MCP-Adresse, Phase, Anwendungsnamen,
die User-Agents von Client und Browser, Fehlercode und Erläuterung (sofern vorhanden), Callback-Host und
-Port, ob es sich um Loopback handelt, sowie Zeitstempel in UTC. Nicht enthalten sind der Genehmigungslink, der Anfrageschlüssel,
Callback-Pfad und -Query, der Autorisierungscode, der OAuth-State, Tokens, Cookies, Geräteschlüssel und
das Kontopasswort.

OAuth-Fehler können eine `error_description` mit der Ursache und Hinweisen zur Prüfung enthalten. So kann etwa
ein `invalid_request` melden, dass `resource` mehr als einmal gesendet wurde.

<a name="client-setup-notes"></a>

### Hinweise zur Client-Einrichtung

- **Codex, lokal.** Nach der Installation von Deskway und der Anmeldung führen Sie
  `codex mcp add deskway -- /full/path/to/deskway mcp` aus.
- **Codex, remote.** Führen Sie `codex mcp add deskway --url https://desk.example.net/mcp` aus.
  Um die Anmeldung erneut zu starten, führen Sie `codex mcp login deskway` aus.
- **Claude Code, remote.** Führen Sie
  `claude mcp add --transport http deskway https://desk.example.net/mcp` aus.
- **ChatGPT im Web.** Fügen Sie einen benutzerdefinierten Connector oder eine App mit der MCP-Adresse und OAuth hinzu. Werden Sie
  gefragt, wie der Client registriert werden soll, wählen Sie die dynamische Client-Registrierung (DCR). Mit dem
  Client-Metadatendokument (CIMD) von ChatGPT funktioniert Deskway noch nicht.

<a name="manual-setup"></a>

## Manuelle Einrichtung

Öffnen Sie unter **KI-Client hinzufügen → Lokale Installation** den Punkt **Manuell verbinden, ohne Prompt**.
Laden Sie die Datei für Ihr System vom Server herunter und prüfen Sie ihren SHA-256-Wert. Speichern Sie sie in Ihrem Benutzerordner
als `deskway` (unter Windows `deskway.exe`). Unter macOS und Linux machen Sie sie mit
`chmod +x /full/path/to/deskway` ausführbar. Klicken Sie auf **Installations-Prompt kopieren** und melden Sie sich dann innerhalb von 10 Minuten mit dem vollständigen Pfad an:

```sh
/full/path/to/deskway login --server https://desk.example.net --user me --name "Local AI client"
```

Der Befehl gibt einen Genehmigungscode aus und wird beendet. Geben Sie den Code im Browser ein und genehmigen Sie die Anfrage.
Führen Sie dann `/full/path/to/deskway login --wait` aus; der Befehl endet, sobald die Anfrage genehmigt ist.
Fügen Sie anschließend
`deskway mcp` mit seinem vollständigen Pfad zur MCP-Konfiguration der Anwendung hinzu:

```json
{ "command": "/full/path/to/deskway", "args": ["mcp"] }
```

Zur Überprüfung der Einrichtung führen Sie `deskway devices` aus. Der Befehl listet die Geräte des Kontos und zeigt zu jedem,
ob die KI-Steuerung zugelassen ist und auf welcher Stufe.

<a name="commands"></a>

## Befehle

| Befehl | Funktion |
|---|---|
| `deskway login URL --user NAME [--name NAME]` | Meldet diesen Rechner an. Verwenden Sie für einen [lokalen Server](self-hosting.md#local-mode) die vollständige gepinnte Adresse. Ein Browser genehmigt die Anmeldung. |
| `deskway logout [--forget]` | Meldet ab. `--forget` löscht zusätzlich den Geräteschlüssel |
| `deskway mcp` | Der MCP-Server, den ein KI-Client startet (stdio) |
| `deskway gateway --listen IP:PORT` | Stellt MCP über HTTP auf Loopback für Remote-KI-Clients bereit |
| `deskway gateway --listen unix:PATH` | Stellt MCP über HTTP auf einem privaten Unix-Socket unter Linux und macOS bereit |
| `deskway devices` | Listet die Geräte des Kontos als JSON: Art, Host, Zugriff, KI-Stufe und welche Tools jedem fehlen |
| `deskway call DEVICE TOOL [JSON] [--save FILE]` | Führt einen einzelnen Tool-Aufruf aus, so wie ein KI-Client es tun würde. `--save` schreibt das Bild eines Screenshots in eine Datei |
| `deskway screenshot DEVICE FILE` | Speichert einen Screenshot |
| `deskway run DEVICE COMMAND` | Führt einen Befehl aus |
| `deskway open DEVICE APP` | Öffnet eine App |
| `deskway install DEVICE PATH` | Installiert eine App auf einem Smartphone, Emulator oder Simulator |
| `deskway type DEVICE TEXT`, `deskway key DEVICE KEYS` | Gibt Text ein oder drückt Tasten |
| `deskway copy-to DEVICE FROM TO`, `deskway copy-from DEVICE FROM TO` | Kopiert eine Datei auf ein Gerät oder von einem Gerät |

Die Gerätebefehle sind Kurzformen von `deskway call` und enden mit Status 1, wenn der Aufruf fehlschlägt.
Ein Beispiel mit einem Smartphone, auch dazu, auf welchem Rechner welcher Pfad liegt, steht unter
[Geräte](devices.md#from-the-command-line).

Standardmäßig teilen sich KI-Clients mit demselben Deskway-Profil einen Proxy und eine Verbindung zu jedem
verwendeten Computer. Ein mit `--own-proxy` gestartetes Gateway hat einen eigenen Proxy und eigene Verbindungen.

`deskway` speichert seine Anmeldung unter Windows in `%LOCALAPPDATA%\Deskway\cli` und unter macOS in
`~/Library/Application Support/Deskway/cli`. Unter Linux verwendet es
`$XDG_STATE_HOME/deskway/cli`, wenn `XDG_STATE_HOME` ein absoluter Pfad ist, andernfalls `~/.local/state/deskway/cli`.
Setzen Sie `DESKWAY_CLI_HOME`, um einen anderen Ordner zu verwenden. Unter Linux hat der Zustandsordner den Modus
`0700`, und `device.json` enthält den unversiegelten Geräteschlüssel mit Modus `0600`.

<a name="serve-mcp-over-http"></a>

## MCP über HTTP bereitstellen

Betreiben Sie das Gateway für einen Remote-MCP-Client, der sich über HTTPS verbindet. Melden Sie zuerst
`deskway` an und genehmigen Sie es, und starten Sie das Gateway dann unter demselben Benutzer mit demselben Profil:

```sh
deskway gateway --listen 127.0.0.1:8765
```

Das Gateway stellt Streamable HTTP unter `http://127.0.0.1:8765/mcp` bereit. Es kann auch auf
`[::1]` lauschen. Jeder lokale Prozess kann diesen Listener erreichen. Schalten Sie einen authentifizierenden HTTPS-Server
davor, bevor Sie Fernzugriff anbieten, und begrenzen Sie Anfragetexte vor dem Weiterleiten auf 2 MiB.
Wer das Gateway erreichen kann, kann als dieser genehmigte Deskway-KI-Client agieren. Für einen vorgeschalteten
Server, der den öffentlichen Host-Header beibehält, setzen Sie `--public-host mcp.example.net` (einschließlich eines
vom Standard abweichenden HTTPS-Ports, falls verwendet). Sendet ein Aufrufer einen Origin-Header, muss dessen Origin mit der
lokalen HTTP-Authority der Anfrage oder der konfigurierten öffentlichen HTTPS-Authority übereinstimmen.

Unter Linux und macOS kann sich ein Supervisor, der unter demselben Benutzer läuft, über einen Unix-Socket verbinden:

```sh
mkdir -m 700 "$HOME/deskway-gateway"
deskway gateway --listen "unix:$HOME/deskway-gateway/mcp.sock" --own-proxy
```

Verwenden Sie einen absoluten Socket-Pfad in einem vorhandenen Verzeichnis, das dem Gateway-Benutzer gehört und
keine Gruppen- oder sonstigen Berechtigungen hat. Das Gateway legt den Socket mit Modus `0600` an. Unter macOS darf das
Verzeichnis zudem keine erweiterten Zugriffssteuerungslisten haben. Senden Sie HTTP-Anfragen über den Socket an `/mcp`.
Den Zugriff regeln die Unix-Berechtigungen; das Gateway prüft `Host` und `Origin`
auf diesem Listener nicht. Unter Windows gibt es die Form `unix:` nicht.

Mit `--own-proxy` betreibt das Gateway einen eigenen Proxy im selben Prozess. Ein Supervisor muss
es mit einer stdin-Pipe starten und das einzige Schreibende so lange offen halten, wie das
Gateway laufen soll. Wird die Pipe geschlossen oder der Supervisor beendet, stoppt das Gateway. Unter Unix stoppen es
auch `SIGTERM` und `SIGINT`. Bei einem geordneten Beenden entfernt das Gateway seinen Socket. Der Start schlägt fehl, wenn der Socket-Pfad
bereits existiert. Nach einem erzwungenen Beenden wie `SIGKILL` muss der Supervisor sicherstellen, dass der
Gateway-Prozess beendet ist, und die Socket-Datei entfernen, bevor er das Gateway neu startet.
Verwenden Sie ein separates Profil, wenn andere Deskway-Clients gleichzeitig ihren gemeinsamen Proxy benötigen.

Das Gateway schreibt eine Bereitschaftszeile nach stderr, sobald es HTTP bereitstellt. Sie lautet
`Gateway listening at http://IP:PORT/mcp` für TCP mit der tatsächlich gebundenen Adresse und dem Port bzw.
`Gateway listening at unix:PATH` für einen Unix-Socket. Schlägt der Start fehl, endet das Gateway mit einem Exitcode ungleich null und
einer Fehlermeldung auf stderr. Löscht `deskway logout` die Anmeldung des Profils oder kann der eigene Proxy sie nicht erneuern,
gibt das Gateway seine Verbindungen frei und meldet den Fehler auf stderr. Ist die Anmeldung nicht mehr vorhanden,
endet es mit Status 3. Nach einem erzwungenen
Beenden endet seine KI-Sitzung, sobald der Computer den Verbindungsverlust erkennt.

Das Gateway stellt MCP `2025-06-18` und `2025-11-25` mit dem Initialisierungs-Handshake sowie
`2026-07-28` mit Metadaten pro Anfrage und `server/discover` bereit. Anfragen sind unabhängig von
der HTTP-Verbindung, Antworten verwenden JSON. Clients, die bei der Initialisierung die nicht unterstützte
Revision `2025-03-26` anfordern, bietet das Gateway `2025-11-25` an. Clients können die
angebotene Revision verwenden, sofern sie sie unterstützen. Das Gateway unterstützt eine genehmigte Identität pro Prozess.
Verwenden Sie für getrennte Identitäten separate `DESKWAY_CLI_HOME`-Verzeichnisse und Prozesse.

Das HTTP-Gateway verwendet zustandslose Anfragen. Anfragen über ein Profil teilen sich einen Aufrufer.
Jede `deskway mcp`-Verbindung hat einen eigenen Aufrufer, auch wenn sie ein KI-Gerät und einen Proxy
mit anderen Fenstern teilt.

Der Computer hält eine KI-Sitzung aufrecht, solange ein Tool-Aufruf auf seine Antwort wartet. Die Sitzung endet
nach 10 Minuten ohne Tool-Aufruf, Tool-Antwort oder Tunnelverkehr. Der gemeinsame Proxy beendet sie
außerdem, wenn sich sein letzter Client trennt oder wenn Sie `release` aufrufen. Das Gateway bietet
dieselben Tool-Annotationen wie `deskway mcp`. Verwenden Sie stdio für `copy_to`, `copy_from`, `tunnel`,
`tunnel_list` und `tunnel_close`, da diese Pfade oder Ports auf dem Rechner verwenden, auf dem Deskway läuft.

CLI-Ausgaben und -Diagnosen sowie die JSON-RPC-Fehlermeldungen und Tool-Fehler des Gateways
sind auf Englisch.

<a name="remote-call-limits"></a>

### Limits für Remote-Aufrufe

- `--call-timeout-seconds` beträgt standardmäßig 240 Sekunden, einschließlich der Zeit für den Verbindungsaufbau zum
  Computer. Der Proxy verwirft Aufrufe, die bei Ablauf der Frist noch in der Warteschlange stehen. Ein bereits gesendeter Aufruf kann
  auch nach der Zeitüberschreitung noch wirksam werden. Prüfen Sie das Ergebnis, bevor Sie es erneut versuchen. Das Gateway wiederholt
  einen Aufruf nie, wenn die Verbindung geschlossen wird.
- `--max-result-chars` beträgt standardmäßig 150.000 Zeichen serialisiertes Tool-Ergebnis-JSON. Das
  Minimum liegt bei 512 Zeichen, damit Platz für eine Limit-Fehlermeldung bleibt. Ein größeres Ergebnis wird vollständig
  abgelehnt. Fordern Sie weniger an, sofern das Tool dies unterstützt, oder bitten Sie den Betreiber des Gateways, das
  Limit zu erhöhen. Die Verbindung zum Computer hat zusätzlich ein eigenes Nachrichtenlimit von 1 MiB.

Ein HTTP-POST kann bis zu 2 MiB JSON einschließlich MCP-Anfragemetadaten enthalten. Das Gateway
verarbeitet bis zu 32 Anfragen gleichzeitig und gibt HTTP `503` zurück, wenn alle Plätze belegt sind.

Jeder weitergeleitete Aufruf kann Zeit für den Auf- oder Wiederaufbau einer Verbindung benötigen. Die folgende Tabelle beschreibt
die Wartezeiten und Ausgaben der Tools selbst, nachdem die Verbindung steht.

| Tools | Dauer und Ergebnisgröße |
|---|---|
| `devices`, `device_info` | Verzeichnis- und Geräteinformationen werden ohne angeforderte Wartezeit zurückgegeben. Das Ergebnis wächst mit der Anzahl der Geräte bzw. Displays. |
| `release` | Der Proxy gibt die Verbindung frei und sendet eine kurze Bestätigung. |
| `audit_read` | Liest das begrenzte Audit-Protokoll. Eine Seite kann das Ergebnislimit überschreiten. Verringern Sie `limit` und lesen Sie mit `offset` weiter. |
| `screenshot` | Die Aufnahme kann bis zu 15 Sekunden dauern. Base64 vergrößert das JPEG vor seinen JSON-Feldern um etwa ein Drittel. Ein detaillierter Screenshot kann das Limit überschreiten. Fordern Sie eine kleinere `max_width` an. |
| `wait_for` | Kann bis zu 60 Sekunden plus eine weitere Abfrage und Aufnahme warten. Gibt ein kleines Status- und Zeitergebnis zurück. |
| `click`, `move`, `drag`, `scroll`, `key`, `type` | Senden Eingaben und geben kurze Bestätigungen zurück. |
| `gesture` | Bis zu 10 Finger mit je 1 bis 100 Punkten. Läuft über `duration_ms`, standardmäßig 400 ms und höchstens 10 Sekunden. |
| `run`, `proc_read`, `proc_start` | `run` kann bis zu 600 Sekunden warten, `proc_read` bis zu 30 Sekunden. Verwenden Sie ein kürzeres `wait_ms`. `proc_start` wartet kurz auf erste Ausgaben. Jedes dieser Tools kann umfangreiche Ausgaben liefern. Leiten Sie große Ausgaben in eine Datei um und lesen Sie sie mit `fs_read` abschnittsweise. Auf einem Android-Gerät über ADB gibt es kein `proc_read`. Dort stoppt `run` den Befehl, sobald `wait_ms` abgelaufen ist. |
| `proc_write`, `proc_kill` | Senden Eingaben an ein Programm bzw. beenden es. Das Schreiben kann warten, bis das Programm Eingaben annimmt. Das Beenden wartet bis zu fünf Sekunden auf das Programmende. Beide geben kleine Ergebnisse zurück. |
| `proc_list`, `fs_list` | Programmeinträge und Verzeichniseinträge können das Ergebnislimit überschreiten. Listen Sie nach Möglichkeit einen kleineren Ordner auf. |
| `fs_read` | Liest bis zu 256 KiB pro Aufruf. Text oder Base64 können das Ergebnislimit überschreiten. Verwenden Sie eine kleinere `length` und setzen Sie bei `next` fort. |
| `fs_stat`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Geben im Normalfall kleine Ergebnisse zurück. Die Dauer im Dateisystem hängt von Datei, Verzeichnis und Speicher ab. Das Hashen liest die gesamte Datei, rekursives Löschen durchläuft den gesamten Baum. |
| `clipboard_get`, `clipboard_set` | Das Lesen gibt den Text der Zwischenablage zurück, der das Ergebnislimit überschreiten kann. Das Schreiben gibt eine kurze Bestätigung zurück. |
| `windows`, `app_list`, `ui_tree` | Fenster-, Anwendungs- und Bedienungshilfen-Listen können das Limit überschreiten. Fordern Sie bei `ui_tree` weniger Ebenen oder Knoten an. |
| `window_act`, `app_open`, `app_quit`, `ui_act` | Führen eine Aktion aus und geben im Normalfall ein kleines Ergebnis zurück. `app_quit` kann bis zu fünf Sekunden warten, auf einem Smartphone mit der Deskway-App auch `app_open`, bis die App im Vordergrund ist. |
| `app_install`, `app_uninstall` | Geben ein kleines Ergebnis zurück, sobald das Gerät fertig ist. Bei einer großen App dauert es so lange, wie das Gerät braucht. |
| `logs` | Standardmäßig die letzten 200 Zeilen, höchstens 5.000. Verwenden Sie `filter` und weniger `lines`, wenn das Ergebnis das Limit überschreitet. |
| `notifications` | Die Liste wächst mit den angezeigten Benachrichtigungen. Antworten und Entfernen geben ein kleines Ergebnis zurück. |
| `virtual_devices` | Einen Simulator anzulegen, zu starten oder zurückzusetzen kann eine Minute oder länger dauern. |
| `copy_to`, `copy_from`, `tunnel`, `tunnel_list`, `tunnel_close` | Über stdio verfügbar. |

<a name="updates"></a>

## Neuinstallation

Installieren Sie den lokalen KI-Client nur dann neu, wenn ein Server-Upgrade die Protokollversion ändert. Öffnen Sie in einem
angemeldeten Browser **Meine Geräte → KI-Client hinzufügen**, kopieren Sie den Installations-Prompt und
übergeben Sie ihn erneut an Ihre KI. Behalten Sie Ihre Anmeldung und Ihren Geräteschlüssel und ersetzen Sie Deskway am bisherigen
Pfad. Sperrt das laufende Programm die Datei, benennen Sie die alte Datei an Ort und Stelle um (zum Beispiel in
`deskway.old.exe`) und speichern Sie die neue unter dem ursprünglichen Namen. Der vorhandene MCP-Eintrag
verweist bereits auf diesen Pfad. Installieren Sie nur von einem Server, dem Sie vertrauen – auch bei einer Neuinstallation.

<a name="tools"></a>

## Tools

Sie können Ihren KI-Client zum Beispiel bitten:

- Kopiere Design.pdf von der Workstation im Büro in den Ordner „Downloads“ auf meinem MacBook.
- Öffne auf der Workstation im Büro die Bild-App und erstelle eine blaue Berglandschaft.
- Unterstützt Ihr KI-Client geplante Aufgaben, bitten Sie ihn, jeden Morgen um 9 Uhr die Arbeitsnotizen von gestern auf Ihrem MacBook aufzuräumen.

Die Tools sind in [`proto/tools.json`](../../proto/tools.json) definiert. `devices` listet die Geräte
des Kontos und nennt in `missing_tools` die Tools, die ein Gerät dieser Art haben kann und die diesem fehlen.
`copy_to` und `copy_from` funktionieren mit jedem Gerät, das die Datei-Tools hat.

| Gruppe | Tools | Stufe | Geräte |
|---|---|---|---|
| Gerät | `device_info` | Ansehen | alle |
| Protokoll | `audit_read` | Ansehen | Hosts |
| Bildschirm | `screenshot`, `wait_for` | Ansehen | alle mit Bildschirm |
| Maus und Tastatur | `click`, `move`, `drag`, `scroll`, `key`, `type` | Standard | alle mit Bildschirm |
| Touch | `gesture` (bis zu 10 Finger) | Standard | Smartphones |
| Fenster und Apps | `windows`, `app_list` | Ansehen | alle mit Bildschirm |
| | `app_open`, `app_quit` | Standard | alle mit Bildschirm |
| | `window_act` | Standard | Computer |
| Bedienungshilfen-Baum | `ui_tree` | Ansehen | alle mit Bildschirm |
| | `ui_act` | Standard | alle mit Bildschirm |
| Befehle | `run` | Voll | alle außer iOS |
| Programme | `proc_start`, `proc_write`, `proc_read`, `proc_kill`, `proc_list` | Voll | Hosts |
| Deskway-Terminals | `terminal_list`, `terminal_read`, `terminal_write`, `terminal_open`, `terminal_rename`, `terminal_close` | Voll | Hosts |
| Dateien | `fs_list`, `fs_stat`, `fs_read`, `fs_write`, `fs_hash`, `fs_move`, `fs_delete` | Voll | alle |
| Zwischenablage | `clipboard_get`, `clipboard_set` | Voll | alle mit Bildschirm |
| Apps installieren | `app_install`, `app_uninstall` | Voll | Smartphones |
| Systemprotokoll | `logs` | Voll | Smartphones |
| Benachrichtigungen | `notifications` (auflisten, antworten, entfernen) | Voll | Smartphones mit der Deskway-App |
| Simulatoren | `virtual_devices` (auflisten, anlegen, starten, stoppen, zurücksetzen, löschen) | Voll | ein Mac mit Xcode |
| Netzwerk | `tunnel` (erreicht vom Rechner der KI aus einen Port auf dem Loopback des Geräts), `tunnel_list`, `tunnel_close` | Voll | Hosts |

Hosts sind Computer und Smartphones, auf denen Deskway selbst läuft. „Smartphones“ steht hier auch für Tablets, Emulatoren
und Simulatoren. Einigen Geräten fehlen Tools aus ihrer Gruppe:

- **Ein Linux-Computer** hat die Tools für einen Bildschirm erst mit dem
  [virtuellen Desktop](install-host-linux.md#virtual-desktop-optional). Ohne ihn meldet `device_info` eine leere
  Display-Liste. `signed_in` ist `true` für den Benutzer, unter dem der Host läuft.
- **Die Deskway-App für Android** kann die Zwischenablage und das Systemprotokoll nicht lesen und keine Apps beenden oder
  installieren. Ihre Befehle und Dateien erreichen den Speicher des Smartphones, sobald
  in der App **Dateien** zugelassen ist (`device_info` nennt den Ordner dann als `files`), vorher nur die Ordner der App.
- **Ein echtes iPhone oder iPad** hat weder `run` noch Tools für Dateien, Zwischenablage oder Systemprotokoll.
  Simulatoren fehlt nur `run`.

Auf der Stufe **Standard** nimmt `app_open` den Namen einer App oder eine Adresse mit `http` oder `https`. Pfade und Argumente
erfordern **Voll**. `app_install` liest eine Datei des Computers, der das Gerät bereitstellt, und erfordert deshalb auch dort
**Voll**. Kopieren Sie die Datei zuerst mit `copy_to` dorthin. Wird ein Aufruf abgelehnt, steht der Grund in der
Fehlermeldung und im Protokoll: `ai_off`, `not_allowed` (die Stufe reicht nicht), `paused` (jemand hat die Sitzung angehalten) oder
`in_use` (jemand nutzt das Smartphone über seinen
[anderen Eintrag](devices.md#two-entries-of-one-phone)).

`devices` meldet in `in_use_by` die KI-Geräte, die das jeweilige Gerät nutzen. Dateien und die Zwischenablage
werden gemeinsam genutzt. Jeder Aufrufer hat seinen eigenen letzten Screenshot. Handelt ein anderer Aufrufer, nachdem Ihr letzter
Aufruf von `screenshot`, `ui_tree` oder `windows` begonnen hat, geben Zeiger-, Touch- und Tastatur-Tools
`screen_changed` zurück. Erstellen Sie dann einen neuen Screenshot und entscheiden Sie neu. Zeiger-Tools benötigen immer einen neueren
`screenshot`, da ihre Positionen dessen Pixeln entsprechen. `window_act`, `ui_act`, `app_open`
und `app_quit` können weiterhin auf ihre benannten Ziele wirken.

`proc_list` zeigt nur gespeicherte Programme, die von KI-Clients gestartet wurden. Jeder Eintrag enthält `started_by`
(den Namen des Starters) und `mine` (ob Sie dasselbe KI-Client-Gerät verwenden, das das Programm gestartet hat).
Laufende Programme zeigen zusätzlich `running_for` in Sekunden. Jeder KI-Client kann jedes dieser
Programme lesen oder beenden.

Programme laufen weiter, wenn eine KI-Sitzung endet. Bei einer Trennung vor der Antwort kann das Ergebnis eines
gesendeten Aufrufs unbekannt bleiben. Prüfen Sie nach dem erneuten Verbinden mit `proc_list`, welche Programme Sie gestartet haben,
bevor Sie Arbeit wiederholen. Ausgabe und Exitcode erhalten Sie mit `proc_read`. Ein Offset hinter dem Ende
liefert leeren Text und den aktuellen End-Offset.

Deskway-Terminals sind die Terminals, die Personen im Shell-Fenster oder im Browser öffnen. Programme aus
`run` und `proc_start` gehören nicht dazu. `terminal_list` zeigt jedes Terminal mit der Nummer und dem Namen,
die Personen sehen. `terminal_read` liefert den aktuellen Bildschirm oder die Ausgabe ab einem Offset und
übernimmt das Terminal nicht. `terminal_write` tippt in das Terminal; der KI-Client hält es wie das Gerät
einer Person. Hat jemand anderes es geöffnet, liefert der Aufruf `held`, bis er `take` übergibt. Diese Person
sieht dann, dass der KI-Client das Terminal übernommen hat, und kann es auf dieselbe Weise zurückholen. Hat
der Inhaber in den letzten 10 Sekunden getippt, ist zusätzlich `force` nötig. Die Werkzeugbeschreibung bittet
KI-Clients, ein Terminal 20 Sekunden lang nicht zurückzuholen, nachdem es ihnen jemand abgenommen hat. Endet
die KI-Sitzung, sind ihre Terminals wieder frei.

`terminal_open` öffnet ein neues Terminal, mit `cwd` in einem bestimmten Ordner. Es erscheint bei den
Terminals der Personen, die es auch übernehmen können. Damit eignet es sich für Arbeiten, die jemand
verfolgen oder weiterführen möchte, etwa eine weitere KI-Sitzung. Es bleibt offen, wenn die KI-Sitzung endet.
`terminal_rename` benennt ein Terminal, ohne es zu übernehmen. `terminal_close` beendet die Shell und alles,
was darin läuft; für `take` und `force` gelten dieselben Regeln wie bei `terminal_write`. Auf einem gesperrten Computer verweigern diese Werkzeuge den
Dienst, auch wenn **Zugriff im gesperrten Zustand** aktiviert ist.

<a name="troubleshooting"></a>

## Fehlerbehebung

| Symptom | Prüfen |
|---|---|
| Die lokale Anmeldung wird sofort abgelehnt | Klicken Sie unter **KI-Client hinzufügen** erneut auf **Installations-Prompt kopieren**. Neue lokale Anmeldungen werden nach dem Kopieren zehn Minuten lang akzeptiert. |
| `timed out waiting for OAuth callback` | Prüfen Sie **Remoteverbindung**. War die Genehmigung erfolgreich und ist der Code abgelaufen, starten Sie erneut in der App und genehmigen Sie auf diesem Computer in einem angemeldeten Browser. |
| `invalid_client` mit Verweis auf das Client-Metadatendokument | Die App weist sich mit einem Client-Metadatendokument (CIMD) aus. Deskway konnte es nicht abrufen, oder es enthält keinen Callback, den Deskway akzeptiert: `https`, `http://127.0.0.1` oder `http://[::1]`. Callbacks auf `localhost` werden nicht berücksichtigt. Bietet die App dynamische Client-Registrierung (DCR) an, verwenden Sie stattdessen diese. |
| `invalid_request` mit wiederholtem `resource` | Prüfen Sie `error_description`. Die Autorisierungsanfrage muss `resource` genau einmal senden, und zwar mit der exakten, auf `/mcp` endenden MCP-Adresse. Entfernen Sie eine doppelte Ressourceneinstellung, falls die App sie automatisch hinzugefügt hat. |
| Der SHA-256-Wert stimmt nicht überein | Führen Sie die Datei nicht aus. Laden Sie sie erneut vom Server herunter; weicht der Wert weiterhin ab, informieren Sie den Administrator des Servers |
| `devices` listet ein Gerät, aber Aufrufe werden mit `ai_off` abgelehnt | Wählen Sie unter **Meine Geräte** neben dem Namen des Geräts eine Stufe. Hat jemand die KI-Steuerung am Computer beendet, wählen Sie dort erneut eine Stufe |
| `not_allowed` | Das Tool braucht eine höhere Stufe, als das Gerät hat. Wählen Sie sie an derselben Stelle. |
| `offline` | Das Gerät oder sein Computer ist nicht erreichbar. Gibt es einen verknüpften Eintrag desselben Smartphones, nennt ihn die Fehlermeldung. |
| `full` | Auf dem Computer laufen bereits acht KI-Sitzungen. Warten Sie, bis eine Sitzung endet, oder bitten Sie jemanden am Computer, eine zu trennen. |
| Ein Tool wird als nicht unterstützt gemeldet | Dieses Gerät bietet das Tool nicht an. Rufen Sie `devices` auf, um zu sehen, welche Tools ihm fehlen. |
| Ein Dateivorgang wird verweigert | Prüfen Sie die Berechtigungen des Arbeitsbereich-Benutzers für den Pfad. |
