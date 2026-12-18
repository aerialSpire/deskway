# Deskway Host unter macOS installieren

[English](../install-host-macos.md) · [简体中文](../zh-Hans/install-host-macos.md) · [繁體中文](../zh-Hant/install-host-macos.md) · [日本語](../ja/install-host-macos.md) · Deutsch · [Español](../es/install-host-macos.md) · [Português (Brasil)](../pt-BR/install-host-macos.md)

Deskway Host läuft in der Menüleiste des Macs, den Sie fernsteuern möchten. Öffnen Sie im Browser
den Desktop des Macs, um Bildschirm, Tastatur, Zwischenablage und Dateiübertragung zu nutzen. Die
Desktopsteuerung erfordert die Berechtigungen „Bildschirmaufnahme“ und „Bedienungshilfen“. Auf der
Seite des Computers stehen außerdem **Terminal** und **Dateien** zur Verfügung. Bevor Sie sich bei
macOS anmelden, wird der Mac als offline angezeigt.

Sie benötigen:

- macOS 15 oder neuer, auf Apple Silicon oder Intel. Die Release-App ist ein Universal Binary –
  derselbe Download funktioniert auf beiden Plattformen.
- Eine Deskway-Serveradresse, etwa `https://desk.example.net`, und das Konto, zu dem der Mac gehört.
  Wie Sie einen eigenen Server betreiben, erfahren Sie unter [Selbst hosten](self-hosting.md).

<a name="1-download-and-install"></a>

## 1. Herunterladen und installieren

1. Öffnen Sie die [Releases-Seite](https://github.com/aerialSpire/deskway/releases), wählen Sie das neueste Release und laden Sie
   aus der Liste **Assets** die Datei **`DeskwayHost-macos-universal.dmg`** herunter. (Die Dateien
   `deskway-macos-arm64` und `deskway-macos-x64` dort sind die KI-Client-Programme, nicht der Host.)
2. Öffnen Sie das DMG und ziehen Sie **Deskway.app** in den Ordner **Programme**.
3. Öffnen Sie Deskway aus dem Ordner „Programme“. Sie erkennen die App an der dunklen Kachel mit dem
   gläsernen Smartphone und der Lupe.

Die Release-App ist ad hoc signiert und nicht von Apple notariell beglaubigt. Meldet macOS, dass die
App nicht überprüft werden kann, öffnen Sie **Systemeinstellungen → Datenschutz & Sicherheit**,
suchen Sie weiter unten den Hinweis zu Deskway und wählen Sie **Dennoch öffnen**. Das ist für jede
Version einmal erforderlich.

Wenn Sie die App lieber selbst erstellen möchten, lesen Sie [Aus dem Quellcode erstellen](#building-from-source).

<a name="3-sign-in-this-mac"></a>

## 2. Diesen Mac anmelden

1. Geben Sie unter **Diesen Computer anmelden** die **Serveradresse**, das **Konto** und das
   **Passwort** ein und klicken Sie auf **Anmelden**.
2. Prüfen Sie das in der Bestätigung angezeigte Konto und den Server. Wählen Sie **Zulassen** nur für
   Ihr eigenes Konto, oder **Nicht jetzt**, um sich mit deaktiviertem Fernzugriff anzumelden. Um den
   Zugriff später zu aktivieren, wählen Sie im Panel **Remoteverbindungen zulassen**.

Für einen [lokalen Server](self-hosting.md#local-mode) wählen Sie ihn unter **In diesem Netzwerk gefunden**
aus, um die **Serveradresse** auszufüllen. Gibt es nur ein Ergebnis, wird es automatisch ausgewählt.
Sie können auch die vollständige Adresse `https://name.local:port#ca=<64 hex digits>` einfügen und
dabei den Fingerabdruck aus dem Startprotokoll des Hubs verwenden. Der Host nutzt das verifizierte
Stammzertifikat für seine eigenen Verbindungen. Um diesen Hub in einem Browser auf diesem Mac zu
öffnen, folgen Sie der [Zertifikatsanleitung](self-hosting.md#local-mode) des Hubs.

Um Ihr eigenes Netzwerk zu versorgen, wählen Sie auf dem Anmeldebildschirm **Lokalen Dienst hier ausführen**.
Sind Sie bereits angemeldet, öffnen Sie **Erweitert** und wählen **Lokalen Dienst hier ausführen…**.
Bestätigen Sie mit **Lokalen Dienst ausführen** und wählen Sie dann **Einrichtung abschließen**.
Genehmigen Sie die Abfrage, dem Stammzertifikat dieses Hubs in Ihrem Anmeldeschlüsselbund für SSL zu
vertrauen, und legen Sie im Browser das Administratorpasswort fest. Wählen Sie
**Dienstpasswort eingeben**, um diesen Computer anzumelden. Der lokale Dienst hält
**Bei der Anmeldung öffnen** und **Diesen Computer aktiv halten** eingeschaltet.
Um die Dateien des Servers zu entfernen und sich vom Hub abzumelden, aktivieren Sie im Dialog zum
Beenden **Auch die Daten des lokalen Diensts löschen** und wählen dann **Beenden und löschen**.
Die Dateien liegen in `~/Library/Application Support/Deskway/local-server/`.

<a name="2-grant-permissions"></a>

## 3. Berechtigungen erteilen

Klicken Sie in der Menüleiste auf das einfarbige Deskway-Host-Symbol, um das Panel zu öffnen.
Solange eine erforderliche Berechtigung fehlt, lautet der Status **macOS-Berechtigungen erforderlich**.

1. Klicken Sie auf **Bildschirmaufnahme erlauben** und aktivieren Sie Deskway Host in der Seite der
   Systemeinstellungen, die sich öffnet. Bietet macOS an, die App zu beenden und erneut zu öffnen,
   stimmen Sie zu oder klicken Sie im Panel auf **Deskway neu starten**.
2. Klicken Sie auf **Bedienungshilfen erlauben** und aktivieren Sie Deskway Host in den
   Systemeinstellungen. Damit erreichen Maus- und Tastatureingaben aus der Ferne den Mac.

Während Sie die erforderlichen Berechtigungen erteilen, zeigt das Panel **Bildschirmaufnahme erlaubt**
oder **Bedienungshilfen erlaubt** an, bis beide erteilt sind. Haben Sie eine Anfrage geschlossen,
bietet das Panel stattdessen **Einstellungen für Bildschirmaufnahme öffnen** oder
**Einstellungen für Bedienungshilfen öffnen** an.

Um ordnerweise Abfragen bei Dateiübertragungen oder KI-Dateioperationen zu vermeiden, klicken Sie im
Panel auf **Einstellungen für Festplattenvollzugriff öffnen** und aktivieren diese optionale
Berechtigung für Deskway Host. Wählen Sie **Beenden & erneut öffnen**, wenn macOS es anbietet, oder
klicken Sie im Panel auf **Deskway neu starten**, um den Host wieder zu starten.

Die Ad-hoc-Signatur kennzeichnet genau einen Build. Daher fragt macOS nach einem Update
möglicherweise erneut nach diesen Berechtigungen. Sobald das Panel **Online** anzeigt, erscheint der
Mac in der Computerliste im Browser.

<a name="4-allow-the-devices-you-control-from"></a>

## Über den Browser verbinden

Melden Sie sich mit dem Kontopasswort auf der Deskway-Website an und öffnen Sie den Computer aus
der Liste. Unter **Meine Geräte** können Sie eine Anmeldung entfernen. Zeigt der Computer den
Hinweis **Melden Sie sich auf diesem Computer erneut an**, melden Sie sich im Host-Panel mit dem aktuellen Passwort an.

<a name="starting-at-login-and-staying-awake"></a>

## Bei der Anmeldung starten und aktiv bleiben

Nach Abschluss der Einrichtung sind **Bei der Anmeldung öffnen** und **Diesen Computer aktiv halten**
eingeschaltet.

- **Bei der Anmeldung öffnen** startet Deskway Host, nachdem Sie sich bei macOS angemeldet haben.
  Zeigt das Panel **Anmeldeobjekt wartet auf Genehmigung** an, klicken Sie auf
  **Anmeldeobjekt in den Systemeinstellungen genehmigen** und erlauben Sie Deskway unter
  **Allgemein → Anmeldeobjekte & Erweiterungen**.
- **Diesen Computer aktiv halten** verhindert den Ruhezustand bei Inaktivität, solange Deskway Host
  läuft. Sinkt der Akkustand im Akkubetrieb unter 15 %, gibt Deskway die Anforderung dieser Einstellung
  frei und stellt sie bei externer Stromversorgung oder ab 15 % Akkustand wieder her. Aktive Sitzungen behalten ihre eigenen Anforderungen.
  Zwischen Sitzungen kann sich der Bildschirm dennoch ausschalten. Eine Desktopsitzung schaltet den
  Bildschirm wieder ein.

Ist der lokale Dienst beendet, können Sie jede Einstellung einzeln ein- oder ausschalten. Wenn Sie
sich im Panel abmelden, wird außerdem das Anmeldeobjekt entfernt und der Mac nicht mehr aktiv
gehalten. Behält macOS das Anmeldeobjekt bei, entfernt Deskway Host es beim nächsten Start im
abgemeldeten Zustand.

Ein Mac-Laptop wechselt bei geschlossenem Deckel in den Ruhezustand, sofern er sich nicht im Modus
mit geschlossenem Display befindet. Dieser erfordert eine externe Stromversorgung, einen externen
Bildschirm sowie Tastatur und Maus oder Trackpad. Deskway kann dieses Verhalten von macOS nicht ändern.

<a name="using-a-mac-remotely"></a>

## Einen Mac aus der Ferne verwenden

- Verwenden Sie die Befehlstaste der entfernten Tastatur für Mac-Tastenkombinationen wie ⌘C und ⌘V.
- Bei mehreren Bildschirmen zeigt der Browser eine Vorschau jedes Bildschirms und kann zwischen
  ihnen wechseln.
- Aktuelle Browser zeichnen den Mauszeiger lokal. Bei älteren Browsern wird der Zeiger ins Video
  gezeichnet. Um ihn aus dem Video herauszuhalten, starten Sie Deskway Host mit
  `DESKWAY_CAPTURE_CURSOR=0` in seiner Umgebung.
- Um den Mac zu sperren, senden Sie mit der entfernten Tastatur ⌃⌘Q (Control-Befehlstaste-Q).
  Solange Sie bei macOS angemeldet bleiben und die Berechtigungen erteilt sind, können Sie das
  Passwort des Macs in der Fernansicht auf dem Sperrbildschirm eingeben. Wenn Sie sich bei macOS
  abmelden, wird Deskway Host beendet.
- Das Teilen der Zwischenablage ist deaktiviert, bis Sie es in der Sitzungssymbolleiste einschalten.
  Danach lassen sich Text, HTML und Bilder, die auf einer Seite kopiert wurden, auf der anderen
  einfügen. Auf dem Mac kopierte Dateien holen Sie mit **Hierher holen** ab.
- **Dateien oder Bilder senden** sendet an den Mac. Dateien landen in `Downloads/Deskway` und in der
  Zwischenablage. macOS fragt beim ersten Mal möglicherweise nach dem Zugriff auf den Ordner
  „Downloads“. Zum Teilen der Zwischenablage und zum Abrufen von Dateien vom Mac siehe
  [Fernsteuerung](overview.md#remote-control).
- Der Mac lässt sich auch ohne angeschlossenen Monitor steuern, sofern macOS einen Bildschirm zur
  Aufnahme bereitstellt.
- Während einer Sitzung sind Menü und Panel von Deskway Host im Video zu sehen. Der Hinweis mit der
  Schaltfläche zum Trennen und der Rahmen bleiben auf dem Mac selbst sichtbar. Bewegen Sie den
  Mauszeiger auf den Hinweis oder klicken Sie auf sein Warnsymbol und wählen Sie dann
  **Fernzugriff deaktivieren** und **Bestätigen**, um Remotesitzungen zu beenden, Deskway-Shells
  weiterlaufen zu lassen und von KI-Clients gestartete Programme zu beenden.

Einstellungen und das Anmeldetoken werden in `~/Library/Application Support/Deskway/host.json` gespeichert.

**Privatsphäremodus** im Host-Panel ist standardmäßig deaktiviert. Solange eine Person mit
Bildschirm, Terminal oder Dateien verbunden ist, verdeckt er alle lokalen Bildschirme, während die
steuernde Person diese Ansichten weiter nutzen kann. Reine KI-Sitzungen lösen die Abdeckung nicht
aus. Das Host-Panel, seine Bestätigungen und die Steuerungsleiste bleiben lokal sichtbar. Das
Terminalfenster bleibt unter der Abdeckung. Maus- und Tastatureingaben funktionieren weiterhin, auch
direkt am Mac. Auf dem Anmelde- oder Sperrbildschirm von macOS kann die Abdeckung nicht angezeigt werden.

Gewöhnliche KI-Befehle verwenden `$SHELL -lc` oder, wenn `SHELL` nicht gesetzt ist, `/bin/zsh -lc`.
Deskway hängt die Verzeichnisse an, die Ihre interaktive Shell zu PATH hinzufügt. Ein Anmeldeprofil,
das PATH zurücksetzt, verwirft sie.

<a name="terminal-and-files"></a>

## Terminal und Dateien

Wenn Sie im Dock **Beenden** wählen oder **Command+Q** drücken, werden das Panel und das Fenster von Deskway Shell geschlossen. Deskway Host läuft in der Menüleiste weiter. Um den Host zu beenden, wählen Sie **Beenden** im Menü seines Symbols in der Menüleiste.

**Dateien** startet in Ihrem Benutzerordner. Sie können mit den Rechten Ihres macOS-Benutzerkontos
durchsuchen, hochladen und herunterladen. Terminal und Dateien funktionieren ohne
„Bildschirmaufnahme“ und „Bedienungshilfen“. Verweigert macOS den Zugriff auf einen Ordner, zeigt
Dateien die Ablehnung an diesem Ordner an. Das Host-Panel bietet optional die Schaltfläche
**Einstellungen für Festplattenvollzugriff öffnen**. Die Shell läuft mit den
Datenschutzberechtigungen von Deskway Host, die sich von denen der App „Terminal“ unterscheiden können.

Öffnen Sie **Terminal** auf der Seite des Computers, um eine laufende Shell auszuwählen oder eine
neue zu starten. Die [Seitenleiste](overview.md#workspace) listet die Terminals des Computers auf; über die
Tool-Symbole oben wechseln Sie zu Desktop und Dateien. Shell-Auswahl und Startordner beschreibt
[Terminal](overview.md#terminal).
Solange der Bildschirm gesperrt ist, geben Sie in Terminal oder Dateien das Passwort des
angemeldeten lokalen macOS-Benutzers ein. Der Bildschirm bleibt dabei gesperrt. Bis der Mac
entsperrt wird, kann sich dieses Gerät mit derselben Deskway-Anmeldung erneut verbinden, ohne das
Passwort noch einmal einzugeben. **Zugriff im gesperrten Zustand** ist standardmäßig deaktiviert und
überspringt die Passworteingabe für zugelassene Browser des angemeldeten Benutzers; der Desktop bleibt
gesperrt, und der KI-Zugriff ändert sich nicht. Beibehaltene Terminals laufen weiter, und unterbrochene
Übertragungen lassen sich auf derselben Seite fortsetzen. Ein Benutzerwechsel beendet den Zugriff
auf den Arbeitsbereich. Eine Abmeldung beendet den Host und seine Terminals.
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

**Command+W** schließt den aktiven Bereich, **Option+Command+W** dessen Tab und
**Shift+Command+W** das Shell-Fenster. Auch **Ctrl+Tab** und **Ctrl+Shift+Tab** wechseln zum nächsten
bzw. vorherigen Tab. Mit **Command+J** springen Sie zum nächsten wartenden Terminal, mit
**Command+Home** und **Command+End** an den Anfang oder das Ende, und mit **Command+A** markieren Sie
den gesamten Terminaltext.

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
**Positionen tauschen** die beiden Bereiche zu vertauschen. Wird ein Ablegen abgelehnt, nennt
Deskway den Grund – etwa wenn eine Zeile der Seitenleiste in der Mitte abgelegt oder ein Tausch
über Tabs hinweg versucht wird.

Fehler beim Öffnen oder Schließen erscheinen im betroffenen Bereich, zusammen mit **Erneut versuchen**
und **Diesen Bereich schließen**.
Ein Bereich, der auf einem anderen Gerät verwendet wird, bietet **Übernehmen** an. Sobald das andere
Gerät die Shell freigibt, verbindet sich der Bereich wieder und zeigt die jüngste Ausgabe. Bricht die
Verbindung ab, hat das andere Gerät bis zu 60 Sekunden Zeit, zurückzukehren. Wenn Sie das Fenster
schließen oder den Fernzugriff deaktivieren, laufen die Shells weiter.
Die Bestätigung beim Schließen eines Tabs nennt alle beschäftigten Shells, die geöffnet bleiben.
Sobald sie freigegeben werden, erscheinen sie wieder als neue Tabs.

Deskway bleibt im Dock, solange das Panel oder das Shell-Fenster geöffnet ist – auch wenn es im Dock
abgelegt ist.

<a name="updating"></a>

## Aktualisieren

Beenden Sie Deskway Host (**Beenden** im Menü in der Menüleiste), laden Sie das DMG des neuen Release
herunter und ersetzen Sie `Deskway.app` im Ordner „Programme“. macOS fragt möglicherweise erneut nach
den Berechtigungen.

<a name="uninstalling"></a>

## Deinstallieren

Läuft auf diesem Mac der lokale Dienst, verwenden Sie vor der Deinstallation den Dialog zum Beenden.
Um die Daten des Hubs zu löschen und den Mac vom Hub abzumelden, wählen Sie
**Auch die Daten des lokalen Diensts löschen**. Standardmäßig bleiben die Daten in
`~/Library/Application Support/Deskway/local-server/` erhalten.

Klicken Sie im Host-Panel auf **Abmelden**. Hat dieser Mac einen eigenen Hub betrieben, genehmigen
Sie jede macOS-Abfrage zum Entfernen des Stammzertifikats, das Deskway Host hinzugefügt hat. Öffnen
Sie anschließend im Browser die Seite des Macs unter **Meine Geräte** und wählen Sie im Menü
**Aus dem Konto entfernen**. Beenden Sie dann Deskway Host und bewegen Sie `Deskway.app` aus dem Ordner
„Programme“ in den Papierkorb. Um auch die Einstellungen zu entfernen, löschen Sie
`~/Library/Application Support/Deskway`.

<a name="building-from-source"></a>

## Aus dem Quellcode erstellen

Installieren Sie auf einem Mac mit Apple Silicon und macOS 15 oder neuer [Rust](https://rustup.rs/),
Go, CMake und die Befehlszeilen-Entwicklertools von Apple (`xcode-select --install`) und führen Sie
dann Folgendes aus:

```sh
./scripts/build-mac-host.sh --install          # erstellen, nach /Applications installieren und öffnen
./scripts/build-mac-host.sh --dmg              # bin/DeskwayHost-macos-arm64.dmg (nur Apple Silicon)
./scripts/build-mac-host.sh --universal-dmg    # bin/DeskwayHost-macos-universal.dmg (Apple Silicon und Intel)
```

`--universal-dmg` benötigt das Intel-Ziel für Rust: `rustup target add x86_64-apple-darwin`. Führen
Sie `--install` erneut aus, um eine installierte Kopie direkt zu aktualisieren.

<a name="troubleshooting"></a>

## Problembehandlung

| Symptom | Prüfen |
|---|---|
| Der Browser zeigt einen schwarzen Bildschirm | „Bildschirmaufnahme“ ist für das installierte Deskway Host zugelassen, und die App wurde danach erneut geöffnet |
| Das Video funktioniert, Maus und Tastatur jedoch nicht | „Bedienungshilfen“ ist für Deskway Host zugelassen |
| Berechtigungen sind aktiviert, werden nach einem Update aber weiterhin als fehlend gemeldet | Entfernen Sie Deskway Host in den Systemeinstellungen aus beiden Listen und lassen Sie es anschließend erneut zu |
| **Server nicht erreichbar** | Die Serveradresse lässt sich in Safari auf diesem Mac öffnen |
| Hinweis **Melden Sie sich auf diesem Computer erneut an** | Melden Sie sich lokal mit dem aktuellen Kontopasswort an |
