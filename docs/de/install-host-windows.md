# Deskway Host unter Windows installieren

[English](../install-host-windows.md) · [简体中文](../zh-Hans/install-host-windows.md) · [繁體中文](../zh-Hant/install-host-windows.md) · [日本語](../ja/install-host-windows.md) · Deutsch · [Español](../es/install-host-windows.md) · [Português (Brasil)](../pt-BR/install-host-windows.md)

Deskway Host läuft auf dem Windows-Computer, den Sie fernsteuern möchten. Nach dem Start von
Windows muss sich zunächst jemand am Computer anmelden, bevor er aus der Ferne erreichbar ist. Ist
die Windows-Sitzung gesperrt, bleibt der Computer erreichbar, solange das Deskway-Host-Panel
verbunden ist.

Sie benötigen:

- 64-Bit-Windows 10 oder Windows 11 auf einem x64-Prozessor.
- Ein Administratorkonto auf diesem Computer für die Installation.
- Eine Deskway-Serveradresse, etwa `https://desk.example.net`, und das Konto, zu dem der Computer
  gehört. Wie Sie einen eigenen Server betreiben, erfahren Sie unter [Selbst hosten](self-hosting.md).

<a name="1-download"></a>

## 1. Herunterladen

Öffnen Sie die [Releases-Seite](https://github.com/aerialSpire/deskway/releases), wählen Sie das neueste Release und laden Sie
aus der Liste **Assets** die Datei **`DeskwayHost-Setup-windows-x64.exe`** herunter. (Die andere `.exe`-Datei dort,
`deskway-windows-x64.exe`, ist das KI-Client-Programm, nicht der Host.)

Die Release-Builds sind nicht codesigniert. Beim Öffnen der Datei zeigt Windows SmartScreen
möglicherweise „Der Computer wurde durch Windows geschützt“ an. Wählen Sie **Weitere Informationen**,
prüfen Sie, dass es sich um `DeskwayHost-Setup-windows-x64.exe` handelt, und wählen Sie **Trotzdem ausführen**.

Wenn Sie das Programm lieber selbst erstellen möchten, lesen Sie [Aus dem Quellcode erstellen](#building-from-source).

<a name="2-install"></a>

## 2. Installieren

1. Führen Sie `DeskwayHost-Setup-windows-x64.exe` aus. Das Fenster **Deskway Host installieren** wird geöffnet.
2. Klicken Sie auf **Installieren**. Wenn Windows nach Administratorrechten fragt, klicken Sie auf **Ja**.
3. Das Installationsprogramm installiert und startet den Systemdienst und zeigt anschließend
   **Installation abgeschlossen** an. Klicken Sie auf **Fertig**.

Deskway Host startet mit Windows. Sie erkennen es im Infobereich der Taskleiste an der dunklen
Kachel mit dem gläsernen Smartphone und der Lupe.

Trennt sich das Panel, enden alle Remotesitzungen. Der Deskway-Agent versucht bis zu dreimal, das
Panel wiederherzustellen. Gelingt die Verbindung weiterhin nicht, werden beide Deskway-Dienste
beendet und der Computer geht offline. Die Dienste können mit Windows erneut starten oder wenn
jemand Deskway Host öffnet.

Wenn Sie im Infobereichssymbol **Beenden** wählen, fragt Deskway, ob es beendet werden soll.
Bestätigen Sie und genehmigen Sie die Windows-Administratorabfrage, um beide Dienste zu beenden,
das Panel zu schließen und den Computer offline zu schalten.

<a name="3-sign-in-this-computer"></a>

## 3. Diesen Computer anmelden

Nach Abschluss der Installation öffnet sich das Deskway-Host-Panel. Später öffnen Sie es über
**Deskway Host öffnen** im Menü des Infobereichssymbols.

1. Geben Sie unter **Diesen Computer anmelden** die **Serveradresse**, das **Konto** und das
   **Passwort** ein und klicken Sie auf **Anmelden**.
2. Prüfen Sie das in der Bestätigung angezeigte Konto und den Server. Wählen Sie **Zulassen** nur für
   Ihr eigenes Konto, oder **Nicht jetzt**, um sich mit deaktiviertem Fernzugriff anzumelden. Windows
   fragt anschließend nach einer Administratorgenehmigung. Um den Zugriff später zu aktivieren, wählen
   Sie im Panel **Remoteverbindungen zulassen**.
3. Das Panel zeigt **Online** an. Der Computer erscheint jetzt in der Computerliste im Browser.

Wenn die Leiste am Bildschirm eine Fernsteuerung anzeigt, bewegen Sie den Mauszeiger darauf oder
klicken Sie auf ihr Warnsymbol. Wählen Sie **Fernzugriff deaktivieren** und dann **Bestätigen**, um
Remotesitzungen zu beenden, Deskway-Shells weiterlaufen zu lassen und von KI-Clients gestartete
Programme zu beenden.

Für einen [lokalen Server](self-hosting.md#local-mode) wählen Sie ihn unter **In diesem Netzwerk gefunden**
aus, um die **Serveradresse** auszufüllen. Gibt es nur ein Ergebnis, wird es automatisch ausgewählt.
Sie können auch die vollständige Adresse `https://name.local:port#ca=<64 hex digits>` einfügen und
dabei den Fingerabdruck aus dem Startprotokoll des Hubs verwenden. Der Host nutzt das verifizierte
Stammzertifikat für seine eigenen Verbindungen. Um diesen Hub in einem Browser auf diesem Computer
zu öffnen, folgen Sie der [Zertifikatsanleitung](self-hosting.md#local-mode) des Hubs.

Um Ihr eigenes Netzwerk zu versorgen, wählen Sie auf dem Anmeldebildschirm **Lokalen Dienst hier ausführen**.
Sind Sie bereits angemeldet, öffnen Sie **Erweitert** und wählen **Lokalen Dienst hier ausführen…**.
Bestätigen Sie mit **Lokalen Dienst ausführen** und wählen Sie dann **Einrichtung abschließen**.
Windows fragt nach einer Administratorgenehmigung, um den lokalen Dienst zu starten. Nur das
Windows-Konto, dessen Panel den Start angefordert hat, und Mitglieder der Gruppe „Administratoren“
können **Einrichtung abschließen** öffnen. Windows fragt um Erlaubnis, das Stammzertifikat dieses
Hubs computerweit als vertrauenswürdig für Browser hinzuzufügen. Beim Abmelden oder Deinstallieren
wird ein vom Host hinzugefügtes Stammzertifikat wieder entfernt. Nachdem Sie im Browser das
Administratorpasswort festgelegt haben, wählen Sie **Dienstpasswort eingeben**, um diesen Computer zu
registrieren. Über **Öffnen** gelangen Sie zur Anmeldeseite des Hubs. Das Installationsprogramm
lässt eingehende Verbindungen zum mitgelieferten Server in privaten Netzwerken zu. Solange der
lokale Dienst läuft, bleiben **Mit Windows starten** und **Diesen Computer aktiv halten** eingeschaltet.

Eine Abmeldung des Hosts mit erhöhten Rechten schaltet außerdem den lokalen Dienst ab und stellt
die Einstellungen für den automatischen Start und das Verhindern des Energiesparmodus wieder her –
genau wie beim Beenden des lokalen Diensts.

Der Dialog zum Beenden behält die Daten des Hubs standardmäßig bei. Aktivieren Sie
**Auch die Daten des lokalen Diensts löschen**, wählen Sie **Beenden und löschen** und genehmigen Sie
die Administratorabfrage, um die Daten zu löschen und den Host vom Hub abzumelden.

<a name="4-allow-the-devices-you-control-from"></a>

## Über den Browser verbinden

Melden Sie sich mit dem Kontopasswort auf der Deskway-Website an und öffnen Sie den Computer aus
der Liste. Unter **Meine Geräte** können Sie eine Anmeldung entfernen. Zeigt der Computer den
Hinweis **Melden Sie sich auf diesem Computer erneut an**, melden Sie sich im Host-Panel mit dem aktuellen Passwort an.

<a name="terminal-and-files"></a>

## Terminal und Dateien

Melden Sie sich bei Windows an, öffnen Sie die Seite des Computers und wählen Sie **Terminal** oder
**Dateien**. Gewöhnliche KI-Befehle verwenden die erste `pwsh.exe` im `PATH`, andernfalls
`%ProgramFiles%\PowerShell\7\pwsh.exe` und zuletzt Windows PowerShell aus dem Windows-Systemordner.
**Dateien** startet in Ihrem Profilordner. Die oberste Ebene listet die Laufwerke auf. Sie können
Dateien mit den Rechten Ihres Windows-Kontos durchsuchen, hochladen, ersetzen und herunterladen.

Öffnen Sie **Terminal** auf der Seite des Computers, um eine laufende Shell auszuwählen oder eine
neue zu starten. Die [Seitenleiste](overview.md#workspace) listet die Terminals des Computers auf; über die
Tool-Symbole oben wechseln Sie zu Desktop und Dateien. Shell-Auswahl und Startordner beschreibt
[Terminal](overview.md#terminal).
Solange Windows gesperrt ist, öffnen Sie Terminal oder Dateien und geben das Passwort des
angemeldeten Windows-Kontos ein. Der Bildschirm bleibt dabei gesperrt. Bis Windows entsperrt wird,
kann sich dieses Gerät mit derselben Deskway-Anmeldung erneut verbinden, ohne das Passwort noch
einmal einzugeben. Um eine Sicherheitsabfrage zu schließen oder Windows selbst zu entsperren,
verwenden Sie den Desktop. **Zugriff im gesperrten Zustand** ist standardmäßig deaktiviert und überspringt
die Passworteingabe für zugelassene Browser des angemeldeten Benutzers; der Desktop bleibt gesperrt, und
der KI-Zugriff ändert sich nicht.
Beibehaltene Terminals laufen weiter, während der Bildschirm gesperrt ist. Wenn sich der Benutzer
abmeldet oder der Windows-Benutzer gewechselt wird, enden dessen Terminals. Unterbrochene Uploads
lassen sich auf derselben Browserseite fortsetzen.
Ein Computer, der auf „Nur anzeigen“ eingestellt ist, bietet nur die Desktopansicht.

<a name="deskway-shell"></a>

### Deskway Shell

Wählen Sie im Host-Panel in der Zeile **Terminal** die Option **Öffnen**, um Deskway Shell zu verwenden.
Mit **+** öffnen Sie einen Tab, mit den Tastenkombinationen zum Teilen aus **Einstellungen** erstellen
Sie Bereiche. Ziehen Sie eine Trennlinie, um die Größe von Bereichen zu ändern. In den Einstellungen
finden Sie außerdem die installierten Festbreitenschriften und können die Textgröße anpassen,
Tastenkombinationen ändern und die Standardwerte wiederherstellen.

Ziehen Sie einen Tab entlang der Tableiste, um seine gespeicherte Position zu ändern. Halten Sie ihn
nahe am Rand, um durch weitere Tabs zu blättern, oder drücken Sie **Esc**, um ihn an seine
ursprüngliche Position zurückzusetzen. **Ctrl+Shift+Page Up** und **Ctrl+Shift+Page Down**
verschieben den ausgewählten Tab um eine Position nach links oder rechts.

Mit **Alt+Shift+J** springen Sie zum nächsten wartenden Terminal, mit **Ctrl+Shift+Home** und
**Ctrl+Shift+End** an den Anfang oder das Ende, und mit **Ctrl+Shift+A** markieren Sie den gesamten
Terminaltext.

Stehen mehrere Shells zur Verfügung, legen Sie unter **Shell für neue Terminals** in **Einstellungen**
die Shell für neue Tabs und Bereiche fest.

Die Seitenleiste **Gruppen** listet Terminals nach Gruppen auf. Ziehen Sie ihren Rand, um die Breite
zu ändern, oder doppelklicken Sie auf den Rand, um sie zurückzusetzen. Wählen Sie eine
Gruppenüberschrift aus, um ihre Zeilen ein- oder auszuklappen. Die Überschrift zeigt die Anzahl der
aktiven Terminals und die Gesamtzahl. Eine ausgeklappte Zeile zeigt in der ersten Zeile Nummer,
Name und Tags des Terminals, in der zweiten den Status und in der dritten den Titel. Mitgliedschaft
und Reihenfolge beschreibt [Terminalgruppen](overview.md#terminal-groups).

Ziehen Sie eine Bereichsüberschrift oder eine Zeile der Seitenleiste auf einen Bereich, um ihn zu
teilen. Das linke und das rechte Drittel umfassen die volle Höhe des Bereichs. In der mittleren
Spalte teilen das obere und das untere Drittel oberhalb bzw. unterhalb. Die Vorschau zeigt
**Links platzieren**, **Rechts platzieren**, **Oben platzieren** oder **Unten platzieren** an.
Legen Sie eine Bereichsüberschrift in der Mitte eines anderen Bereichs im selben Tab ab, um mit
**Positionen tauschen** die beiden Bereiche zu vertauschen. Wird ein Ablegen abgelehnt, nennt Deskway den Grund – etwa wenn eine
Zeile der Seitenleiste in der Mitte abgelegt oder ein Tausch über Tabs hinweg versucht wird.

Fehler beim Öffnen oder Schließen erscheinen im betroffenen Bereich, zusammen mit **Erneut versuchen**
und **Diesen Bereich schließen**. Ist eine Terminalverbindung ausgelastet, warten Sie einen Moment und
wählen Sie **Erneut versuchen**. Die Standard-Shell können Sie trotzdem in **Einstellungen** ändern.
Ein Bereich, der auf einem anderen Gerät verwendet wird, bietet **Übernehmen** an. Sobald das andere
Gerät die Shell freigibt, verbindet sich der Bereich wieder und zeigt die jüngste Ausgabe. Bricht die
Verbindung ab, hat das andere Gerät bis zu 60 Sekunden Zeit, zurückzukehren. Wenn Sie das Fenster
schließen oder den Fernzugriff deaktivieren, laufen die Shells weiter.
Die Bestätigung beim Schließen eines Tabs nennt alle beschäftigten Shells, die geöffnet bleiben.
Sobald sie freigegeben werden, erscheinen sie wieder als neue Tabs.

<a name="settings-in-the-panel"></a>

## Einstellungen im Panel

| Einstellung | Funktion |
|---|---|
| **Mit Windows starten** | Standardmäßig aktiviert. Ist die Option deaktiviert, läuft der Host nach einem Neustart nicht und wird als offline angezeigt |
| **Diesen Computer aktiv halten** | Fordert Windows auf, den Energiesparmodus bei Inaktivität zu verhindern, solange Deskway Host läuft. Der Bildschirm kann sich dennoch ausschalten |
| **Nach dem Trennen sperren** | Sperrt Windows, wenn eine Remotedesktopsitzung endet |
| **Privatsphäremodus** | Standardmäßig deaktiviert. Verdeckt alle lokalen Bildschirme, solange eine Person mit Bildschirm, Terminal oder Dateien verbunden ist. Die steuernde Person kann diese weiter nutzen. Reine KI-Sitzungen lösen die Abdeckung nicht aus |
| **Abmelden** | Beendet die Nutzung des Kontos auf diesem Computer. Eine erneute Anmeldung mit demselben Konto stellt den bisherigen Zustand wieder her. Um den Computer aus dem Konto zu entfernen, öffnen Sie seine Seite unter **Meine Geräte** und wählen im Menü **Aus dem Konto entfernen** |

Sinkt der Akkustand im Akkubetrieb unter 15 %, gibt Deskway die Wach-Anforderung dieser Einstellung frei.
Bei externer Stromversorgung oder ab 15 % Akkustand fordert Deskway sie erneut an. Aktive
Sitzungen behalten ihre eigenen Anforderungen. Auf Geräten mit Modern Standby im Akkubetrieb kann
Windows eine Wach-Anforderung von sich aus beenden. Deskway stellt sie erneut, sobald wieder externe
Stromversorgung anliegt.

Die Person am Computer sieht jederzeit, wenn er gesteuert wird, und kann jede Sitzung über den
Hinweis am Bildschirm oder über das Panel beenden.

Der Privatsphäremodus setzt für den Aufnahmeausschluss Windows 10 Version 2004 oder höher voraus.
Maus- und Tastatureingaben bleiben aktiv, auch direkt am Computer. Das Host-Panel, seine
Bestätigungen und die Steuerungsleiste bleiben lokal sichtbar. Das Terminalfenster bleibt unter der
Abdeckung. Auf dem sicheren Desktop von Windows – einschließlich Sperrbildschirm, Strg+Alt+Entf und
sicheren UAC-Abfragen – kann die Abdeckung nicht angezeigt werden.

<a name="keeping-a-laptop-reachable-with-its-lid-closed"></a>

### Laptop bei geschlossenem Deckel erreichbar halten

Öffnen Sie in Windows **Systemsteuerung → Hardware und Sound → Energieoptionen → Auswählen, was beim
Zuklappen des Computers geschehen soll**. Setzen Sie **Beim Zuklappen** in der Spalte **Netzbetrieb**
auf **Nichts unternehmen** und speichern Sie die Änderungen.

<a name="updating"></a>

## Aktualisieren

Laden Sie `DeskwayHost-Setup-windows-x64.exe` aus dem neuen Release herunter und führen Sie die Datei aus. Sie erkennt die
installierte Version und bietet **Aktualisieren** an. Anmeldedaten und zugelassene Geräte bleiben erhalten.

<a name="uninstalling"></a>

## Deinstallieren

Führen Sie `DeskwayHost-Setup-windows-x64.exe` erneut aus oder öffnen Sie **Einstellungen → Apps → Deskway Host → Deinstallieren**,
und wählen Sie dann **Deinstallieren**. Das Installationsprogramm behält die Anmeldedaten und
zugelassenen Geräte dieses Computers für eine spätere Neuinstallation, sofern Sie nicht die Option
zum Löschen aktivieren.
Der Deinstallationsdialog hat ein eigenes Kontrollkästchen **Auch die Daten des lokalen Diensts löschen**
für `%ProgramData%\Deskway\local-server\`.
Die Deinstallation schließt alle Deskway-Terminals und die darin laufenden Programme. Sind Terminals geöffnet,
nennt der Deinstallationsdialog ihre Anzahl.

<a name="building-from-source"></a>

## Aus dem Quellcode erstellen

Installieren Sie unter Windows [Rust](https://rustup.rs/) (stable, mit der MSVC-Toolchain), die
Visual Studio C++-Buildtools und CMake, und führen Sie dann Folgendes aus:

```powershell
cargo build --locked --release -p deskway-host
```

Das Ergebnis ist `target\release\deskway-host.exe`. Kopieren oder benennen Sie die Datei in `DeskwayHost-Setup-windows-x64.exe` um und
führen Sie sie aus. Enthält der Dateiname des Programms „setup“, startet es das Installationsprogramm.
Um den lokalen Server einzubinden, erstellen Sie `./cmd/deskway-server` mit Go und setzen
`DESKWAY_SERVER_EXE` auf den absoluten Pfad der resultierenden `deskway-server.exe`, bevor Sie den Host erstellen.

Um Deskway ohne Installation des Diensts auszuprobieren, führen Sie `scripts\try-local.ps1` aus. Das
Skript erstellt und startet einen Server und den Host auf einem einzigen Windows-Computer. Öffnen Sie
beim ersten Durchlauf den ausgegebenen Link, richten Sie das Administratorkonto ein und registrieren
Sie mit diesem Konto den Test-Host.
Führen Sie in derselben PowerShell-Sitzung `.\target\release\deskway-host.exe remote-access on` aus,
um Verbindungen zum Test-Host zuzulassen.

<a name="troubleshooting"></a>

## Problembehandlung

| Symptom | Prüfen |
|---|---|
| „Sie haben in der Windows-Abfrage auf ‚Nein‘ geklickt“ | Führen Sie das Installationsprogramm erneut aus und klicken Sie auf **Ja**, wenn Windows fragt |
| **Server nicht erreichbar** | Die Serveradresse ist korrekt und lässt sich in einem Browser auf diesem Computer öffnen |
| Anmeldung scheitert mit falschem Passwort | Verwenden Sie das Passwort, das beim Einrichten oder Wiederherstellen des Kontos festgelegt wurde |
| Hinweis **Melden Sie sich auf diesem Computer erneut an** | Melden Sie sich lokal mit dem aktuellen Kontopasswort an |
| Das Konto kann keine weiteren Computer hinzufügen | Jedes Konto kann bis zu 10 Computer haben. Öffnen Sie unter **Meine Geräte** die Seite eines nicht mehr genutzten Computers und entfernen Sie ihn über dessen Menü |
| Der Browser zeigt „Dieser Computer benötigt ein Update“ | Aktualisieren Sie Deskway Host auf die Version des Servers |
