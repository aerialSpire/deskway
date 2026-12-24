# Deskway Host unter Linux installieren

[English](../install-host-linux.md) · [简体中文](../zh-Hans/install-host-linux.md) · [繁體中文](../zh-Hant/install-host-linux.md) · [日本語](../ja/install-host-linux.md) · Deutsch · [Español](../es/install-host-linux.md) · [Português (Brasil)](../pt-BR/install-host-linux.md)

Unter Linux läuft Deskway Host als Dienst ohne grafische Oberfläche. Terminal und Dateien nutzen Sie über den Browser; ein genehmigter KI-Client kann Befehle ausführen, mit Dateien arbeiten und Tunnel öffnen. Optional betreibt der Host einen eigenen [virtuellen Desktop](#virtual-desktop-optional).

<a name="what-you-need"></a>

## Voraussetzungen

- Debian 12 oder Ubuntu 22.04 oder neuer, auf x86-64 (`amd64`) oder ARM64 (`arm64`), mit systemd.
  Die Release-Builds verwenden glibc 2.35 und binden OpenSSL 3.0 dynamisch ein
  (`libssl.so.3` und `libcrypto.so.3`). Installieren Sie die OpenSSL-Laufzeitbibliotheken und die
  CA-Zertifikate Ihrer Distribution.
- Eine Deskway-Serveradresse, Name und Passwort des Kontos sowie einen Browser, der bei diesem Konto
  angemeldet ist. Wie Sie einen eigenen Server betreiben, erfahren Sie unter [Selbst hosten](self-hosting.md).
- Administratorzugriff zum Installieren des Diensts sowie einen eigenen, gewöhnlichen Benutzer mit
  Home-Verzeichnis, unter dem er läuft. Ein angemeldeter Browser oder ein genehmigter KI-Client kann
  alles tun, was dieser Benutzer tun kann. Verwenden Sie ein Konto ohne besondere Rechte und gewähren
  Sie ihm sudo-Rechte nur, wenn Sie diesen Zugriff ausdrücklich zulassen möchten.

<a name="1-download-and-verify"></a>

## 1. Herunterladen und verifizieren

Verwenden Sie das Tag eines Release, das die Linux-Host-Archive enthält, von der
[Releases-Seite](https://github.com/aerialSpire/deskway/releases). Führen Sie diese Befehle in einem
neuen, leeren Download-Verzeichnis aus.

```sh
tag=RELEASE_TAG
arch=$(dpkg --print-architecture)
package="deskway-host-linux-$arch"
base="https://github.com/aerialSpire/deskway/releases/download/$tag"
curl -fLO "$base/$package.tar.gz" &&
  curl -fLO "$base/SHA256SUMS" &&
  awk -v file="$package.tar.gz" '$2 == file' SHA256SUMS | sha256sum --check &&
  tar -xzf "$package.tar.gz" &&
  cd "$package"
```

Die Prüfsummenkontrolle muss für das Archiv `OK` ausgeben, bevor es entpackt wird.

<a name="2-install-and-enroll"></a>

## 2. Installieren und registrieren

Dieses Beispiel verwendet den Linux-Benutzer `deskway-host`. Ersetzen Sie Serveradresse und
Deskway-Kontoname durch Ihre eigenen. Geben Sie das Kontopasswort ein, wenn Sie dazu aufgefordert werden.

```sh
sudo useradd --create-home --shell /bin/bash deskway-host
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sudo -H -u deskway-host /usr/local/bin/deskway-host enroll \
  --server https://desk.example.net --user me --name "Build server"
```

Für einen [lokalen Server](self-hosting.md#local-mode) übergeben Sie an `--server` die vollständige
Adresse `https://name.local:port#ca=<64 hex digits>`. Verwenden Sie den Fingerabdruck aus dem
Startprotokoll des Hubs. Bei der Registrierung wird das verifizierte Stammzertifikat im
Statusverzeichnis des Hosts für dessen eigene Verbindungen gespeichert. Um den Hub in einem Browser
auf diesem Computer zu öffnen, folgen Sie der [Zertifikatsanleitung](self-hosting.md#local-mode) des Hubs.

Die Registrierung speichert die Anmeldung des Computers und wird dann beendet. Host und
Registrierung verwenden dasselbe Statusverzeichnis: `$XDG_STATE_HOME/deskway` oder
`~/.local/state/deskway` des Host-Benutzers. Die Befehle hier verwenden die Vorgabe im
Home-Verzeichnis. Wenn Sie `XDG_STATE_HOME` setzen, verwenden Sie denselben absoluten Wert für die
Registrierung, den Dienst und lokale Befehle.

Prüfen Sie nach der Passworteingabe Konto und Server und antworten Sie mit `y`, um
Remoteverbindungen zuzulassen. Für eine unbeaufsichtigte Registrierung übergeben Sie
`--allow-remote`, um den Zugriff zu aktivieren. Ohne Terminal oder diese Option bleibt der Zugriff
nach der Registrierung deaktiviert. Um ihn später zu aktivieren, führen Sie auf dem Host-Computer
`sudo -H -u deskway-host /usr/local/bin/deskway-host remote-access on` aus.

<a name="3-start-the-host"></a>

## 3. Dienst starten

```sh
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway-host.service
sudo journalctl -u deskway-host.service -f
```

Der Computer erscheint, sobald Sie sich angemeldet haben. Für eine erneute lokale Anmeldung beenden
Sie den Dienst, führen den Registrierungsbefehl als Dienstbenutzer mit demselben Statusverzeichnis
aus und starten den Dienst anschließend neu.

Damit ein genehmigter [KI-Client](ai-clients.md) den Computer nutzen kann, aktivieren Sie im Browser
unter **Meine Geräte** im Bereich **Berechtigungen** die Option **KI-Steuerung zulassen** für diesen Computer.

<a name="terminal-and-files"></a>

## Terminal und Dateien

Ist der Linux-Computer online, wählen Sie auf seiner Seite unterhalb des Desktop-Hinweises
**Terminal** oder **Dateien**. **Dateien** kann das Home-Verzeichnis des Host-Benutzers öffnen, ohne
eine Shell zu starten. Über den Pfad oberhalb der Einträge gelangen Sie zu einem übergeordneten
Ordner oder zur Wurzel. Scrollen Sie, um weitere Einträge zu laden, und verwenden Sie
**Aktualisieren**, um Änderungen anzuzeigen. Über das Ordnermenü legen Sie Ordner an. Über das Menü
eines Eintrags können Sie ihn umbenennen oder löschen.
Wenn Sie einen symbolischen Link auf einen Ordner öffnen, wird der aufgelöste Pfad angezeigt, und
Sie arbeiten mit den Einträgen dieses Ordners. Beim Löschen eines symbolischen Links wird nur der
Link selbst entfernt. Dateien verwendet die Berechtigungen des Host-Benutzers und kann versteckte
Einträge anzeigen. Der Host schreibt Gerät, Pfad und Ergebnis jeder Operation in seine Ausgabe, die
systemd an das Journal weiterleitet.

Verwenden Sie **Hochladen** in der Leiste von Dateien oder ziehen Sie Dateien in den Ordner. Um eine
reguläre Datei herunterzuladen, wählen Sie im Menü ihres Eintrags **Herunterladen**. Übertragungen
laufen nacheinander. Die Leiste am unteren Rand öffnet in beiden Ansichten eine Liste wartender,
unterbrochener, aktiver, abgeschlossener und fehlgeschlagener Übertragungen.
Solange dieselbe Seite geöffnet ist, werden Übertragungen nach dem Wiederherstellen der Sitzung
automatisch fortgesetzt. Die Liste kennzeichnet Dateien, die die SHA-256-Prüfung bestanden haben.
Verwenden Sie **Erneut versuchen** bei einer fehlgeschlagenen oder abgebrochenen Übertragung,
solange deren Quelle verfügbar ist.

Deskway begrenzt die Größe von Uploads nicht. Gehört der Name zu einer vorhandenen regulären Datei,
wählen Sie nach dem Vergleich von Größe und Datum beider Dateien **Überspringen** oder **Ersetzen**.
Eine Auswahl kann für die übrigen Namenskonflikte dieses Stapels gelten. Beim Ersetzen bleibt die
ursprüngliche Datei unverändert, bis der Upload abgeschlossen und verifiziert ist. Ändert sich das
Original zwischenzeitlich, fragt Dateien erneut. Mit **Auswählen** in der Zeile der Übertragung
öffnen Sie die Frage erneut. Ordner und symbolische Links werden abgelehnt.

Bietet der Browser einen Speicherdialog mit Schreibzugriff auf Dateien an, wird ohne
Deskway-Größenbegrenzung direkt in die gewählte Datei gestreamt. Abbrechen ist möglich, bis der
Browser beginnt, die Datei zu schließen. Eine vom Speicherdialog neu angelegte Datei kann nach einem
Abbruch leer bleiben.
Wird die Seite vom Service Worker für Dateistreams von Deskway gesteuert, kann Dateien direkt an
den Download-Manager des Browsers streamen, ebenfalls ohne Deskway-Größenbegrenzung. Steht keines der
beiden Verfahren zur Verfügung, hält Dateien bis zu 64 MiB pro Download im Arbeitsspeicher. Wählen
Sie nach der Verifizierung in der Zeile der Übertragung **Speichern**, um die Datei an den Browser zu
übergeben. Wenn Sie die Zeile schließen oder die Sitzung verlassen, wird der Download aus dem
Arbeitsspeicher freigegeben.

Suche, Ordnervorschläge und weitere Dateioperationen beschreibt [Dateien](overview.md#files).

Der Host legt Uploads neben dem Ziel unter reservierten Namen der Form
`.deskway-upload-<32 lowercase hex digits>.partial` ab. Dateien zeigt aktive Teildateien an und
verweigert deren Umbenennen oder Löschen. Der Host entfernt sie bei einem Abbruch oder sobald die
zugehörige Sitzung nicht mehr fortgesetzt werden kann. Teildateien, die ein unerwartet beendeter
Host hinterlassen hat, werden nach einer Stunde bereinigt – beim Start im Home-Verzeichnis des
Host-Benutzers und beim Auflisten eines beliebigen Ordners.
Das Journal protokolliert pro Übertragung einmal Gerät, Richtung, Pfad, Dateigröße, Ergebnis und
eine etwaige Ersetzung.

Wählen Sie **Terminal** auf der Seite des Computers, um eine vorhandene Shell zu öffnen oder eine
neue zu starten. Die [Seitenleiste](overview.md#workspace) listet seine Terminals, Orte und
Laufwerke auf. Shell-Auswahl, Startordner und Terminalsteuerung beschreibt [Terminal](overview.md#terminal).

**Verbindung trennen** lässt das Terminal und seine Programme weiterlaufen. Wird der Computer gerade von einem
anderen Gerät oder Tab verwendet, fragt Deskway vor der Übernahme nach. Bei der Rückkehr stellt die
Wiedergabe private Modi wie Bracketed Paste und den alternativen Bildschirm wieder her. Farben, die
Cursorposition bei Programmen, die nicht im Vollbild laufen, Scrollbereiche und Zeichensätze können
verloren gehen, wenn ältere Ausgaben verworfen wurden. Vollbildprogramme zeichnen sich neu, sobald
sie über die Terminalgröße informiert werden, und Shells zeichnen ihre Eingabeaufforderung neu.

Wählen Sie im Dialog **Verbindung trennen** des Terminals **Terminal schließen und trennen**, um die Shell und
ihre Jobs zu beenden. Schlägt das Schließen fehl, zeigt Deskway im verbundenen Terminal einen Fehler
an. Sie können auch `exit` eingeben. Shells laufen weiter, wenn sie getrennt sind oder der
Fernzugriff deaktiviert wird. Beenden, Aktualisieren oder Neustarten des Hosts beendet alle seine
Terminals und deren Jobs.
Der Host schreibt das Öffnen, Verlassen, Wiederaufnehmen und Schließen von Terminals in seine
Ausgabe, die systemd an das Journal weiterleitet.
Um einen anderen Browser zu verwenden, melden Sie sich dort mit dem Kontopasswort an.

Genehmigte KI-Clients können ebenfalls Befehle ausführen, mit Dateien arbeiten und Tunnel öffnen.
Im Browser genehmigen Sie den Computer und verwalten seinen KI-Zugriff.

KI-Befehle verwenden `$SHELL -lc` oder, wenn `SHELL` nicht gesetzt ist, `/bin/sh -lc`. Deskway hängt
die Verzeichnisse an, die die interaktive Shell des Host-Benutzers zu PATH hinzufügt. Ein
Anmeldeprofil, das PATH zurücksetzt – wie das von Debian –, verwirft sie.

<a name="virtual-desktop-optional"></a>

## Virtueller Desktop (optional)

Für Programme, die einen Bildschirm brauchen, kann der Host einen eigenen grafischen Desktop betreiben. Einen Desktop, den
der Computer bereits hat, zeigt oder übernimmt er nicht. Sind die nötigen Pakete installiert, zeigt die Seite des
Computers einen Bildschirm wie bei jedem Desktop-Computer, und genehmigte KI-Clients erhalten die Tools für Bildschirm,
Fenster, Apps und deren Elemente. Der Desktop startet, wenn ein Gerät seinen Bildschirm öffnet oder ein KI-Client eine
App öffnet oder Eingaben sendet. Er läuft weiter, wenn niemand verbunden ist, sodass Programme geöffnet bleiben. Eine
Vorschau oder ein Screenshot der KI startet ihn nicht. Solange niemand zusieht, wird nichts aufgezeichnet oder kodiert.

Der Host selbst braucht keine Grafikpakete. Der Desktop braucht einen Display-Server, einen Fenstermanager und einige
Programme. Das Release-Archiv enthält ein Skript, das sie mit apt installiert. Führen Sie es einmal als Administrator aus:

```sh
sudo sh install-linux-desktop.sh
```

Das Skript listet die Pakete auf, die es installiert, und überspringt vorhandene. Es installiert Xvfb, Openbox, ein Terminal
(LXTerminal), einen Dateimanager (PCManFM), einen Texteditor (Mousepad), Firefox ESR, Schriften einschließlich Chinesisch,
Japanisch und Koreanisch, fcitx5 mit Pinyin-Eingabe und AT-SPI, worüber Programme ihre Bedienelemente den KI-Tools
beschreiben. Unter Debian kommt Firefox ESR von Debian. Ubuntu liefert Firefox nur als Snap, das unter einem Systemdienst
nicht läuft. Dort fügt das Skript deshalb das Paket-Repository von Mozilla
(`/etc/apt/sources.list.d/deskway-mozilla.sources`) samt Signaturschlüssel hinzu. Starten Sie danach den Dienst neu, damit
der Host den Desktop anbietet:

```sh
sudo systemctl restart deskway-host.service
```

Ohne diese Pakete bietet der Host nur Terminal und Dateien.

Das Bild des Desktops wird mit der OpenH264-Bibliothek von Cisco kodiert. Deskway enthält sie nicht: Beim ersten Start des
Desktops lädt der Host die Cisco-Version für den Prozessor des Computers von `ciscobinary.openh264.org` (etwa 0,7 MB),
vergleicht sie mit der in Deskway hinterlegten Prüfsumme und speichert sie im Ordner des Desktops. Bei jedem weiteren
Start wird die gespeicherte Kopie erneut geprüft. Lässt sie sich nicht herunterladen, zum Beispiel ohne Internetzugang,
startet der Desktop nicht, und der Host meldet den Grund. Für den Download gelten die Proxy-Einstellungen des Hosts
(`HTTPS_PROXY`). Die Binärdatei von Cisco wird nur genutzt, solange der virtuelle Desktop läuft. Stoppen Sie ihn, um sie nicht
mehr zu nutzen, und löschen Sie den Ordner `openh264`, um sie zu entfernen. Ihre Lizenz steht im Quellcode unter
`third_party/openh264/BINARY_LICENSE.txt`.

OpenH264 Video Codec provided by Cisco Systems, Inc.

Auf dem Desktop:

- Im Dock unten in der Mitte liegen Terminal, Dateimanager, Browser und Editor, danach die übrigen Apps mit offenen
  Fenstern. Ein Klick auf ein Symbol startet die App, wechselt zu ihrem Fenster oder minimiert es. Bei mehreren Fenstern
  zeigt der Klick eine Liste. Mit einem Rechtsklick öffnen Sie ein neues Fenster oder minimieren oder schließen die Fenster der App.
- **Super+Leertaste** oder die erste Schaltfläche im Dock durchsucht offene Fenster und installierte Apps. Geben Sie einen
  Teil des Namens in einer beliebigen Sprache ein, die die App kennt, und drücken Sie die **Eingabetaste**.
- **Alt+Tab** wechselt zwischen Fenstern. Ziehen Sie an der Titelleiste, um ein Fenster zu verschieben, und an den Rändern, um
  seine Größe zu ändern.
- **Strg+Leertaste** wechselt zwischen Tastaturlayout und Pinyin, wenn fcitx5 installiert ist.

Der Bildschirm hat 1920×1080 Pixel, sofern Sie keine andere Größe einstellen. Möglich sind bis zu 3840×2160 in Schritten von
8 Pixeln. Er kann auch der Größe des Browserfensters folgen, das den Desktop steuert, sobald sich diese nicht mehr ändert.
Offene Fenster bleiben dabei erhalten.

Die Zwischenablage des Desktops wird als Text mit dem steuernden Browser geteilt. An den Desktop gesendete Dateien landen
im Download-Ordner des Host-Benutzers (oder in `XDG_DOWNLOAD_DIR`, falls in der Umgebung oder in `~/.config/user-dirs.dirs` gesetzt). Ton und Sperrbildschirm hat der Desktop nicht.

<a name="the-desktop-command"></a>

### Der Befehl desktop

Führen Sie ihn als Host-Benutzer und mit demselben Zustandsverzeichnis wie der Dienst aus:

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host desktop status
```

| Befehl | Funktion |
|---|---|
| `desktop status` | Zeigt, ob der Desktop gestoppt ist, startet oder läuft, und in welcher Größe. |
| `desktop start` | Startet den Desktop sofort, ohne auf ein Gerät oder einen KI-Client zu warten. |
| `desktop stop` | Stoppt den Desktop und schließt seine Programme. Er startet wieder, wenn sein Bildschirm geöffnet wird oder ein KI-Client eine App öffnet oder Eingaben sendet. |
| `desktop restart` | Stoppt den Desktop und startet ihn neu. |
| `desktop resolution 1600x900` | Legt die Bildschirmgröße fest, sofort und für spätere Starts. |
| `desktop adaptive on` oder `off` | Schaltet ein oder aus, dass der Bildschirm der Größe des steuernden Browserfensters folgt. |
| `desktop diagnose` | Zeigt fehlende Pakete, die chinesische Eingabe, den Download des Encoders und das Ende des Desktop-Protokolls. Funktioniert auch bei gestopptem Dienst. |

`start`, `stop` und `restart` brauchen den laufenden Dienst. `resolution` und `adaptive` werden auch bei gestopptem Dienst
gespeichert und gelten ab dem nächsten Start.

Endet der Display-Server unerwartet, startet der Host den Desktop nach einer Pause neu, die von einer Sekunde bis auf eine
Minute wächst. Die geöffneten Programme schließen sich dabei. Endet der Fenstermanager, das Dock oder die Eingabemethode,
startet nur dieses Programm neu, und die Fenster bleiben offen. Wird der Host-Dienst gestoppt oder neu gestartet, enden
auch der Desktop und seine Programme.

Der Display-Server lauscht nur auf einem lokalen Socket, nie im Netzwerk, und nimmt nur Programme an, die den Schlüssel des
Desktops vorweisen. Der Host erzeugt ihn bei jedem Start neu, und nur der Host-Benutzer kann ihn lesen. Konfiguration,
Schlüssel und Protokoll des Desktops liegen im Ordner `desktop` des Zustandsverzeichnisses, zum Beispiel
`~/.local/state/deskway/desktop`. Seine Programme schreiben dort in `desktop.log`, und die Bibliothek von Cisco liegt im
Ordner `openh264`. Programme auf dem Desktop laufen wie Terminals und KI-Befehle als Host-Benutzer.

<a name="stop-ai-control-locally"></a>

## KI-Steuerung lokal beenden

Führen Sie diesen Befehl als Host-Benutzer aus, der das Statusverzeichnis lesen und dem laufenden
Host Signale senden kann.

```sh
sudo -H -u deskway-host /usr/local/bin/deskway-host stop-ai
```

Der Befehl beendet eine aktive KI-Sitzung und hält die KI-Steuerung angehalten, bis ein angemeldeter
Browser **KI-Steuerung zulassen** unter **Meine Geräte** wieder aktiviert.
Der Befehl funktioniert auch, wenn der Dienst nicht läuft, und verwendet dann die gespeicherte
KI-Einstellung des Computers. Er meldet, ob die KI-Steuerung beendet wurde oder bereits inaktiv war.
Lässt sich das Ergebnis nicht bestätigen, endet er mit einem Exit-Status ungleich null.

Ein KI-Client, der Befehle ausführen darf, arbeitet als derselbe Benutzer wie der Host. Dieser
Befehl ist daher eine Komfortfunktion und keine Schranke gegen einen Client, der sich bereits
fehlverhält. Um den Zugriff mit Sicherheit zu unterbinden, beenden Sie den Dienst; damit endet auch
alles, was KI-Clients gestartet haben:
`sudo systemctl stop deskway-host.service`.

<a name="updating"></a>

## Aktualisieren

Laden Sie das neue Archiv wie oben beschrieben herunter und verifizieren Sie es. Führen Sie im
entpackten Verzeichnis Folgendes aus:

```sh
sudo systemctl stop deskway-host.service
sudo install -m 755 deskway-host /usr/local/bin/deskway-host
sed 's/@USER@/deskway-host/' deskway-host.service | sudo tee /etc/systemd/system/deskway-host.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl start deskway-host.service
```

Der Dienst startet mit der bestehenden Registrierung und den bisherigen KI-Einstellungen. Das
Beenden des Diensts beendet die Befehle und Programme, die KI-Clients auf diesem Computer gestartet
haben.

<a name="uninstalling"></a>

## Deinstallieren

Öffnen Sie unter **Meine Geräte** die Seite des Linux-Computers und wählen Sie im Menü
**Aus dem Konto entfernen**. Deaktivieren und entfernen Sie anschließend den Dienst.

```sh
sudo systemctl disable --now deskway-host.service
sudo rm /etc/systemd/system/deskway-host.service /usr/local/bin/deskway-host
sudo systemctl daemon-reload
```

Um auch die lokale Anmeldung und die Einstellungen zu löschen, entfernen Sie das
Deskway-Statusverzeichnis des Host-Benutzers.
