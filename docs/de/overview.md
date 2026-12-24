# Deskway im Überblick

[English](../overview.md) · [简体中文](../zh-Hans/overview.md) · [繁體中文](../zh-Hant/overview.md) · [日本語](../ja/overview.md) · Deutsch · [Español](../es/overview.md) · [Português (Brasil)](../pt-BR/overview.md)

Deskway ist eine selbst gehostete Open-Source-Lösung für die Fernsteuerung mit integriertem MCP: Sie und Ihre KI-Agenten arbeiten auf denselben Computern und auf den daran angeschlossenen [Smartphones, Tablets, Emulatoren und Simulatoren](devices.md). Den Server betreiben Sie auf einem öffentlich erreichbaren Linux-Rechner oder im lokalen Modus in Ihrem eigenen Netzwerk; auf jedem Computer, den Sie erreichen möchten, installieren Sie Deskway Host.

<a name="parts"></a>

## Komponenten

| Komponente | Läuft auf | Aufgabe |
|---|---|---|
| Server (`deskway-server`) | Einem Linux-Server, den Sie selbst betreiben, oder einem Computer in Ihrem lokalen Netzwerk | Konten, Registrierung der Computer, Signalisierung, TURN-Relay und Web-Client – alles in einer einzigen Go-Binärdatei |
| Web-Client | Einem unterstützten Browser | Hier melden Sie sich an, verwalten Geräte und steuern Computer. Lässt sich als App (PWA) installieren |
| Deskway Host | Windows-, macOS- und Linux-Computern | Desktopzugriff unter Windows und macOS. Terminal, Dateien und KI-Tools auf allen drei Systemen. Unter Linux optional ein virtueller Desktop |
| Deskway für Android | Einem Smartphone ab Android 11 | Macht das Smartphone ohne Computer zu einem Gerät des Kontos. Siehe [die App](devices.md#the-deskway-app-for-android) |
| `deskway` | Dem Rechner, auf dem ein KI-Client läuft | Verbindet MCP-Clients wie Claude Code mit Ihren Computern. Windows, macOS und Linux |

Bild und Eingaben gehen per WebRTC direkt zwischen Browser und Computer, sofern das Netzwerk es
zulässt. Andernfalls laufen sie über ein TURN-Relay, das Sie selbst betreiben und das ausschließlich verschlüsselten Datenverkehr weiterleitet. Der Server enthält ein Relay und unterstützt im öffentlichen Modus [zusätzliche Relay-Knoten](self-hosting.md#relay-nodes).
Beim Verbinden und erneuten Verbinden behält der Browser die vom Computer gemeldeten Pfade bereit, während dessen Antwort
noch geprüft wird, und kann sie so ausprobieren, sobald die Antwort angewendet ist.

<a name="features"></a>

## Funktionen

<a name="remote-control"></a>

### Fernsteuerung

- Windows- und macOS-Desktops öffnen sich im Browser. Auf Touchscreens bietet die Sitzung verschiedene
  Zeigermodi und ein Touchpad. Desktop, Terminal und Dateien teilen sich eine Verbindung zum Computer.
  Ein anderer angemeldeter Browser kann den Desktop übernehmen, während der bisherige Browser seine
  Terminals und Dateien behält. Wenn Sie den Desktop verlassen, wird das Bild angehalten und der Platz 30 Sekunden lang für Sie reserviert.
- Schalten Sie **Verbunden bleiben** im Menü des Computers ein oder aus. Die fünf zuletzt verwendeten Computer
  bleiben standardmäßig verbunden; andere Verbindungen werden nach zwei Minuten ohne Nutzung geschlossen. Ein
  Computer, der verbunden bleibt, zeigt neben seiner Signalanzeige ein Verbindungssymbol.
- Angemeldete Browser können unbeaufsichtigt eine Verbindung herstellen, wenn der Host online ist und seine Einstellungen
  den Fernzugriff zulassen. Deskway Host läuft im Infobereich von Windows bzw. in der Menüleiste von macOS.
- Unter Windows muss sich zuerst jemand lokal anmelden. Solange das Deskway-Host-Panel dieses Benutzers verbunden ist,
  funktioniert der Desktopzugriff auch auf dem Sperrbildschirm und bei UAC-Abfragen. Trennt sich das Panel, enden die
  Remotesitzungen. Für die Desktopanzeige unter macOS ist die Berechtigung „Bildschirmaufnahme“ erforderlich. Ein Mac ohne
  Monitor lässt sich trotzdem steuern, sofern macOS ein Display zum Aufzeichnen bereitstellt. Siehe die Anleitungen für
  [Windows](install-host-windows.md) und [macOS](install-host-macos.md).
- Ein Linux-Computer kann einen eigenen [virtuellen Desktop](install-host-linux.md#virtual-desktop-optional) betreiben,
  der sich wie die anderen im Browser öffnet.
- Ein Computer bringt die Android-Geräte, iPhones, iPads, Emulatoren und Simulatoren mit, die er erreicht. Schalten Sie sie
  unter **Meine Geräte** einzeln ein und öffnen Sie ihren Bildschirm wie den eines Computers. Siehe [Geräte](devices.md).
- **Einstellungen** (das Zahnrad in der oberen Leiste oder das Kontomenü) ist eine Seite wie jede andere: **Allgemein**
  (Sprache, Darstellung, Layout), **Desktop** (Bild, Ton, Vollbild bei Übernahme der Steuerung, separate Desktopfenster
  im Querformat), Shell, Schrift und Seitenleiste des Terminals sowie die Tastenkombinationen. „Zurück“ führt dorthin, wo Sie die Seite geöffnet haben.
- In den **Einstellungen** unter **Bild** sorgt **Schärfer** für gestochen scharfen Text, **Flüssiger** läuft mit bis zu
  24 fps. Das Bildsymbol in der Desktopleiste wechselt zwischen denselben Modi.
- Öffnen Sie **Darstellung** neben der Sprachauswahl, um **Systemeinstellung**, **Hell** oder **Dunkel** zu wählen.
  Die Auswahl wird in diesem Browser gespeichert und gilt für alle seine Deskway-Fenster.
- Die Web-App lässt sich in unterstützten Browsern auf dem Desktop oder Home-Bildschirm installieren. Erkennbar ist sie an
  einem gläsernen Smartphone mit Linse auf der farbenfrohen Aurora-Kachel; Deskway Host verwendet die dunkle Night-Kachel.
  Auf unterstützten Systemen öffnet die Terminal-Verknüpfung der installierten App die Terminals in einem eigenen Fenster.
- Um den Ton des Computers im Browser zu hören, aktivieren Sie in Deskway Host unter Windows oder macOS **Ton bei Fernsteuerung übertragen** und verwenden in der Desktopleiste **Ton**. Dieselbe Schaltfläche schaltet die Wiedergabe stumm. Wählen Sie **Wiedergeben**, falls der Browser den Ton anhält. Die Steuerung setzt eine ausgehandelte Audiospur voraus. Beim Verlassen der Desktopansicht endet die Tonübertragung. Linux-Hosts bieten Terminal- und Dateizugriff ohne Desktopton.
- Öffnen Sie **Verbindungsdetails** über den Verbindungsstatus in der Leiste. **Verbindungsweg** zeigt, wie die Daten übertragen werden, **Senden** gibt an, ob das Bild auf das Netzwerk wartet. **Verbindungsmethode** ändert, wie dieser Computer sich verbindet, oder passt seine Senderate an und zeigt für jede ausprobierte Methode die beste erreichte Empfangsrate. Der Browser merkt sich die Auswahl für diesen Computer. **Geschwindigkeit erneut messen** startet die Bandbreitenschätzung des Hosts neu, sofern dies in der Desktopansicht verfügbar ist.
- **Zwischenablage** bietet **Zwischenablage mit diesem Computer teilen**. Ist die Freigabe aktiv, können Text und HTML zwischen den Geräten ausgetauscht werden. Bilder, Dateien und Text, der eine Browsergeste erfordert, holen Sie mit **Hierher holen**. Text wird unbemerkt synchronisiert, sofern der Browser dies zulässt. Mit **Remote einfügen** im Bereich oder **Einfügen** auf einer Bild- oder Berechtigungskarte fügen Sie an der Cursorposition des entfernten Computers ein. **Dateien oder Bilder senden** legt ein einzelnes Bild in die entfernte Zwischenablage; andere Dateien landen zudem in `Downloads/Deskway`.

  Wenn Sie den Computer steuern, an dem Sie gerade arbeiten, verwenden Browser und Desktop dieselbe Zwischenablage. Fügen Sie dann einfach mit der üblichen Tastenkombination ein. Der Bereich weist darauf hin und bietet weiterhin **Dateien oder Bilder senden** an.

  ![Der Bereich „Zwischenablage“ mit einer abrufbaren Datei und einer Schaltfläche zum Senden von Dateien](../images/clipboard-en.png)

<a name="workspace"></a>

### Der Arbeitsbereich

**Meine Computer** zeigt jeden Computer als Karte. Tippen Sie auf das Bild oder den Namen, um die Seite des Computers zu öffnen.
Ein Hinweis auf dem Bild öffnet das Terminal mit der höchsten Priorität, das Aufmerksamkeit erfordert. Die drei Symbole neben dem Deskway-Logo öffnen
**Terminal**, **Desktop** und **Dateien**; im Hochformat öffnet eine einzige Schaltfläche das Menü.
Im Querformat wechseln Sie zurück zum zuletzt geöffneten Terminal, zur Bildschirmwand oder zur Laufwerksliste.
Ziehen Sie eine Ressource an den Rand eines Bereichs, um den Tab zu teilen, und ziehen Sie einen Trennbalken, um die Bereiche in der Größe anzupassen. Doppelklicken Sie auf einen Tab, um ihn zu benennen.
Nach dem Neuladen werden Layout und Ordner wiederhergestellt. Wurde ein Terminal in einer geteilten Ansicht beendet, wählen Sie
im leeren Feld ein laufendes Terminal aus oder erstellen ein neues.

Die Seitenleiste listet alle Computer in der Reihenfolge von **Meine Computer**, jeweils mit genau einem Status: Latenz,
**Verbindungsaufbau**, **Online**, wann der Computer zuletzt online war oder was er benötigt (**Gesperrt**, **Erneut anmelden**,
**Update erforderlich**, **Erneut versuchen**). Unter jedem Computer listet das jeweilige Tool, was dort verfügbar ist: Terminals und ihre Gruppen,
Displays, Orte und Laufwerke. **Alle Computer** filtert die Seitenleiste, ohne Tabs zu schließen.
Zeigen Sie auf eine Zeile oder tippen Sie auf einem Touchscreen auf ⋯, um ihre Aktionen aufzurufen: mit einem anderen Tool
öffnen, **Verbunden bleiben**, Details, Umbenennen. Drücken Sie unter macOS **Command+P**
oder unter Windows und Linux **Ctrl+Shift+P**, um einen Computer, ein Terminal oder einen zuletzt verwendeten Ordner zu finden. Mit der Schaltfläche am unteren Rand lässt sich die Seitenleiste
auf Symbole reduzieren; alle drei Tools teilen sich ihre Breite und diesen Zustand.

- **Desktop** zeigt die Bildschirme aller Computer oder das Bild eines einzelnen Computers mit seinen Displays als Tabs.
  Die Symbolleiste lässt sich seitlich scrollen. Tippen Sie auf die Signalanzeige neben der Bildqualität, um Live-Verbindungsdetails zu sehen. Öffnen Sie **Maus**,
  um den Zeiger zu fixieren. Im Vollbild holen Sie die Symbolleiste über den Reiter am oberen Rand zurück. Bevor Deskway den Computer anzeigt,
  an dem Sie gerade arbeiten, fragt es nach. Im Querformat verschieben Sie einen Bereich mit **In separatem Fenster öffnen** aus dem Layout.
  Sie können Desktops auch so einstellen, dass sie direkt in separaten Fenstern geöffnet werden. Die Auswahl eines Computers lässt den Arbeitsbereich
  dann unverändert. Blockiert der Browser das neue Fenster, öffnet sich der Desktop im Arbeitsbereich.
- **Dateien** listet die Laufwerke aller Computer mit Typ, Dateisystem und freiem Speicher oder die Ordner eines einzelnen
  Computers. Ein Netzlaufwerk, das nicht sofort antwortet, wird ausgelassen. Innerhalb eines Ordners sortieren Sie per Klick auf eine
  Spaltenüberschrift, ändern die Breite durch Ziehen am Rand und wählen Spalten über ⋯ aus. Legen Sie Dateien oder Ordner auf einem Ort in der
  Seitenleiste ab, um sie dorthin hochzuladen; der geöffnete Ordner bleibt bestehen. **Terminal hier öffnen** startet ein Terminal in einem Ordner,
  **Pfad kopieren** kopiert den vollständigen Pfad in die Zwischenablage.

Unter **Meine Geräte** fügen Sie einen KI-Client hinzu oder legen Berechtigungen fest. In den Details eines Computers
sehen Sie sein Aktivitätsprotokoll.

![Links der Remotedesktop, rechts übereinander ein Terminal und Projektdateien](../images/workspace-de.png)

<a name="on-screen-keyboard"></a>

### Bildschirmtastatur

**Tastatur** öffnet in Desktop und Terminal dieselbe Bildschirmtastatur. Die Schnellleiste enthält Modifikatortasten, **Esc**, **Tab**, **Shift+Tab**, **Ctrl+C**, einen Richtungs-Joystick und **Enter**. **Tastatur ausblenden** reduziert sie auf die Leiste, **Tastatur erweitern** zeigt die Tasten wieder an. **Eingabemethode** verwendet die geräteeigene Eingabemethode.

- Mit **Verfassen** bearbeiten Sie Text vor dem Senden. Im Terminal fügt **Nur einfügen** den Entwurf ein, **Senden** fügt ihn ein und drückt Enter. Im Desktop sendet **Einfügen** den Text ohne abschließendes Enter.
- **Bilder** lädt im Terminal ausgewählte, eingefügte oder abgelegte Bilder hoch und fügt ihre Pfade ein. Im Desktop nutzt **Bilder** die Funktion **Dateien oder Bilder senden** und fügt nach der Übertragung automatisch ein, auch wenn die Freigabe der Zwischenablage deaktiviert ist. Auf einem Desktop abgelegte Dateien gelangen über den Upload von „Dateien“ in den Ordner „Downloads“ des Computers – unabhängig von ihrer Größe.
  Ist im Terminal **Verfassen** geöffnet, werden die Pfade in den Entwurf eingefügt.
- Terminaleingaben, deren Empfang der Computer noch nicht bestätigt hat, sind mit **Wird gesendet…** gekennzeichnet. Der Entwurf bleibt im Eingabefeld, bis das Einfügen bestätigt ist.

<a name="terminal"></a>

### Terminals

Die Terminals verbinden sich mit Computern, die online sind, und zeigen deren Terminallisten und Aktivität. Ein Terminal
wird geöffnet, sobald Sie seinen Tab oder seine Seite anzeigen.

Die Terminals öffnen sich auf derselben Seite wie **Meine Computer**. Von der Startseite im Hochformat tippen Sie auf
**Meine Computer** oder verwenden „Zurück“, um zur Liste zurückzukehren. Die Terminal-Verknüpfung der installierten App öffnet
sie in einem eigenen Fenster.

Wird der Zugriff verweigert, nennt der Status des Computers den Grund. Ist ein Computer gesperrt und das Benutzerkonto
verfügbar, geben Sie dessen Anmeldepasswort ein, um Terminal und Dateien zu nutzen, während der Desktop gesperrt bleibt.
Die Passwortprüfung gilt für alle Seiten und erneuten Verbindungen mit derselben Deskway-Anmeldung auf diesem
Gerät, bis der Computer entsperrt wird. Unter Windows und macOS entfällt diese Prüfung für zugelassene Browser des
angemeldeten Benutzers, wenn **Zugriff im gesperrten Zustand** in Deskway Host aktiviert ist. Die Option ist standardmäßig
deaktiviert, der Desktop bleibt gesperrt, und am KI-Zugriff ändert sich nichts.
Unter macOS schränkt ein Bildschirmschoner den Zugriff ein, sobald das System ein Passwort verlangt.

Deskway wählt beim Öffnen des Fensters ein Layout im Quer- oder Hochformat. Diese Wahl bleibt für
das Fenster bestehen, auch wenn Sie es in der Größe ändern, drehen oder neu laden. Mit der Layout-Schaltfläche in der oberen Leiste oder im
Kontomenü wechseln Sie das Layout, ohne Ihre geöffneten Terminals zu verlieren.

Im Querformat grenzen Sie in der Seitenleiste die Terminals ein und finden sie; ist die Seitenleiste reduziert, übernimmt die Auswahl
neben den Tool-Symbolen diese Aufgabe. Die geöffneten Tabs bleiben sichtbar, wenn Sie den Computer wechseln. Im Hochformat
durchsuchen Sie auf der Startseite die Computer und ihre Gruppen, suchen nach Titel, Ordner oder Computer oder filtern
nach Computer oder Status. Öffnen Sie den Zähler **Erfordert Aufmerksamkeit**, um computerübergreifend zu wartenden Terminals, ungelesenen Fehlern und ungelesenen Abschlüssen zu springen. Beide Layouts bieten diesen Filter.
Drücken Sie unter macOS **Command+P** bzw. unter Windows und Linux **Ctrl+Shift+P**, um die Suche zu öffnen.
Mit **Command+J** bzw. **Alt+Shift+J** springen Sie computerübergreifend zum nächsten wartenden Terminal.
In den Einstellungen finden Sie die Tastenkombinationen, um zum Anfang oder Ende zu scrollen und Terminaltext auszuwählen.
Während Sie in die Suche tippen, erscheinen nach den gefundenen Terminals auch passende Aktionen samt Tastenkombination.

Aktivieren Sie unter **Benachrichtigungen** Web Push und **Terminal-Benachrichtigungen**, um eine Systembenachrichtigung zu erhalten, sobald ein Terminal
auf eine Antwort wartet oder fertig wird, ohne dass jemand das Ergebnis angesehen hat. Als Warten gilt ein Terminal nach fünf
Sekunden. Der Browser zeigt keine Systembenachrichtigung an, solange eine Deskway-Seite dieses Browsers im Vordergrund ist oder das Terminal auf dem
Computer in Deskway Shell den Fokus hat. **Auch wenn Deskway geschlossen ist** stellt die Benachrichtigung per Web-Push über den
Push-Dienst Ihres Browsers (Google, Apple, Mozilla oder Microsoft) zu, der nur eine verschlüsselte Nachricht übermittelt. Die Option
ist standardmäßig deaktiviert. Auf iPhone und iPad fügen Sie Deskway zuerst zum Home-Bildschirm hinzu.
Ein Klick auf eine Benachrichtigung öffnet das Terminal, und das App-Symbol zeigt an, wie viele Terminals Aufmerksamkeit erfordern.

Ein [Webhook](terminal-status-rules.md) für Ihr Konto meldet Ereignisse auch bei aktivem Browserfenster. Die Glocke pausiert beide Kanäle. Meldungen zu wartenden, abgeschlossenen und fehlgeschlagenen Aufgaben lassen sich einzeln aktivieren.

Ist **Alle Computer** ausgewählt und sind mehrere Computer bereit, werden Sie beim Öffnen eines neuen Terminals, beim Teilen eines Bereichs oder beim Erstellen
einer Gruppe über die Fußzeile der Seitenleiste gefragt, welchen Computer Sie verwenden möchten. Der Dialog wählt zunächst
den Computer des fokussierten Bereichs bzw. des zu teilenden Bereichs vor. Ein ausgewählter Computer oder der
einzige bereite Computer wird direkt verwendet. Das **+** einer Gruppe und das **+** im Hochformat verwenden den Computer, zu dem sie
gehören. Jeder Computer verwendet seine in den Einstellungen festgelegte Standard-Shell. Erkannte Programme wie
Claude Code und Codex zeigen während der Ausführung ihr Symbol an, auch im Leerlauf.

Wählen Sie ein Terminal, um es auf diesem Gerät zu öffnen. Hat ein anderes Gerät in den letzten zehn Sekunden Eingaben gesendet, wählen Sie **Hier verwenden** oder **Abbrechen**. Das Gerät, das das Terminal bisher hatte, behält
seinen letzten Bildschirm abgedunkelt und bietet **Hier fortfahren** an. Tippen Sie auf den Terminaltitel, um die Terminals des Computers nach Gruppen zu sehen – mit einer Vorschau
für jedes Terminal, das in diesem Fenster geöffnet ist. Ist der Titel ausgeblendet, holen Sie ihn mit einem Tipp auf den grauen Reiter zurück. „Zurück“
schließt zunächst das aktuelle Menü, die Tastatur oder die Dateiansicht, bevor es zur Liste zurückkehrt. Im Hochformat bleiben die vier zuletzt verwendeten Terminals geöffnet.
Öffnen Sie ein fünftes, wird das am längsten nicht verwendete zurückgelegt.
Öffnen Sie ein Terminal erneut, bleibt sein letzter Bildschirm sichtbar, bis die Ausgabe gezeichnet ist. Im Querformat überträgt ein Tipp auf einen Bereich
die Tastatursteuerung und die Touch-Gesten auf diesen Bereich.

Wenn Sie einen Bereich oder Tab schließen, wird das Terminal zurückgelegt; seine Programme laufen weiter. Auch das Schließen oder Neuladen
des Tools lässt sie weiterlaufen. Dieser Browser merkt sich Ihre Tabs und Bereiche für das Konto. Um die
Programme zu beenden, wählen Sie im Menü des Bereichs oder der Seitenleiste **Terminal beenden** und bestätigen.

Ist **Terminals nach einem Neustart wieder öffnen** in Deskway Host aktiviert, startet nach einem Neustart des Computers oder von
Deskway Host in jedem Terminalordner eine neue Shell, mit der bisherigen Gruppe und dem bisherigen Namen. Was im alten Terminal lief,
kehrt nicht zurück, und es wird kein Befehl ausgeführt: Ein Terminal, in dem Codex lief, öffnet sich als Shell in diesem Ordner
wieder. Existiert der Ordner nicht mehr, startet die Shell dort, wo neue Terminals normalerweise starten. Die Option ist standardmäßig deaktiviert.

**Dateien anzeigen** öffnet den aktuellen Ordner des Terminals in einer Ebene über den Terminals, im Hochformat im Vollbild.
Die Ebene lässt sich an ihrer Leiste verschieben, an Rändern und Ecken in der Größe ändern und per Doppelklick auf
die Leiste auf den ganzen Arbeitsbereich vergrößern; die eingestellte Größe bleibt erhalten. Ihr Pfeil öffnet diesen Ordner in „Dateien“. Esc, „Zurück“ oder ein Tipp außerhalb
schließen sie, und die Terminals bleiben unverändert. **Desktop anzeigen** wechselt auf derselben Seite zum Desktop des Computers.

### Terminal

Mit **Shift+Enter** fügen Sie in Claude Code und Codex einen Zeilenumbruch ein. Bei geöffneter Terminalsuche springt
**Shift+Enter** im Suchfeld zum vorherigen Treffer. **Command+G** und
**Shift+Command+G** unter macOS bzw. **F3** und **Shift+F3** unter Windows und Linux springen zum nächsten
oder vorherigen Treffer, auch wenn der Fokus im Terminal liegt.

- In den **Einstellungen** der Terminals legt **Shell für neue Terminals** die Shell jedes Computers fest, sofern mehrere verfügbar sind. Neue Terminals starten normalerweise im letzten Arbeitsverzeichnis, das der Host erfasst hat, ersatzweise im Benutzerordner. Ein in einer Gruppe gestartetes Terminal kann den Ordner dieser Gruppe verwenden.
- **Suchen** im Abschnitt **Terminal** ist für den normalen Puffer verfügbar. Solange ein Vollbildprogramm den alternativen Bildschirm verwendet, ist die Suche ausgeblendet. Auf Touchscreens scrollen Sie mit einem Finger und ändern die Schriftgröße durch Aufziehen oder Zusammenziehen mit zwei Fingern. Halten Sie gewöhnliche Ausgabe gedrückt, um in den Kopiermodus zu wechseln, wählen Sie Text aus und tippen Sie dann auf **Kopieren** oder **Fertig**.
- Legen Sie in den **Einstellungen** die **Zeilen im Scrollverlauf** fest. Am Anfang des normalen Puffers steht **Frühere Ausgabe laden** zur Verfügung, wenn der Host ältere Ausgaben hat und im Puffer noch Platz ist.
- Über **Befehle verwalten** in der Tastaturleiste speichern und bearbeiten Sie einzeilige Befehle. Ziehen Sie am Griff, um sie zu sortieren. Die Auswahl unter **cmd** führt den Befehl sofort aus. Der Browser speichert die Listen getrennt nach Konto und Programm. Speichern Sie keine Zugangsdaten.
- Markiert die Shell ihre Befehle (OSC 133: fish tut dies von sich aus, andere Shells nach Einrichtung ihrer Shell-Integration), erhält jeder abgeschlossene Befehl daneben eine Leiste – grün bei Erfolg, rot bei einem Fehler. Wählen Sie die Leiste aus, um den Befehl oder seine Ausgabe zu kopieren oder den Befehl wieder in die Eingabezeile zu übernehmen, wo Sie ihn mit Enter ausführen. Während Sie die lange Ausgabe eines Befehls lesen, bleibt seine Eingabezeile oben stehen; wählen Sie sie aus, um zurückzuspringen. **Ctrl+Up** und **Ctrl+Down** (unter macOS **Command+Up** und **Command+Down**) springen zwischen den Befehlen. Deskway verändert Ihre Shell nie, um die Markierungen hinzuzufügen; ohne sie gehen diese Tasten an das Programm.
- Fügen Sie mehrere Zeilen in ein Programm ein, das Bracketed Paste nicht aktiviert hat, würde jede Zeile ausgeführt. Deskway zeigt die Zeilen an und fragt zuerst nach.
- Beim Öffnen eines Terminals wird der Fortschritt angezeigt, während der Kanal verbunden, der Verlauf übertragen und die Ausgabe gezeichnet wird. Läuft das Öffnen eines vorhandenen Terminals in eine Zeitüberschreitung, wird es einmal automatisch wiederholt. **#{id} konnte nicht geöffnet werden** bietet **Erneut versuchen** und **Anderes Terminal auswählen** an. Läuft die Anforderung eines neuen Terminals in eine Zeitüberschreitung, öffnet sich die Auswahl, damit Sie die Liste prüfen können, bevor Sie eine weitere Shell starten.

<a name="terminal-groups"></a>

#### Terminalgruppen

Standardmäßig startet jedes Terminal in der Gruppe seines Startordners und folgt dem Arbeitsordner der lokalen Shell, wenn dieser wechselt. Terminals, die Sie in eine benutzerdefinierte Gruppe verschieben, bleiben in dieser Gruppe. Benutzerdefinierte Gruppen stehen oben, danach folgen die Ordnergruppen in alphabetischer Reihenfolge. Mit **Neue Gruppe…** erstellen Sie eine benutzerdefinierte Gruppe. In ihrem Menü können Sie sie umbenennen, ihre Farbe ändern und einen **Startordner…** festlegen. Die manuelle Reihenfolge wird auf dem Computer gespeichert und von den Terminals im Browser und Deskway Shell gemeinsam genutzt.

Im Terminal-Tool und in Deskway Shell ziehen Sie ein Terminal auf eine Gruppe oder zwischen deren Zeilen, um es dort einzuordnen. Ordnergruppen nehmen nur Terminals auf, die sich gerade in diesem Ordner befinden. **Ordner in Gruppe verschieben** leitet die Terminals dieses Ordners in eine benutzerdefinierte Gruppe um. **Aus benutzerdefinierter Gruppe entfernen** legt ein Terminal in die Gruppe seines aktuellen Ordners, bis es den Ordner wechselt. Gruppenköpfe zeigen die Anzahl aktiver und aller Terminals. Terminalzeilen kennzeichnen **Aktiv** mit einem Ring und können **Fertig**, **Wartet** auf Ihre Aufmerksamkeit oder **Neue Ausgabe** anzeigen. Ein fehlgeschlagener Durchlauf zeigt **Fehlgeschlagen**. Sobald Sie ein Ergebnis ansehen, verschwindet seine Ungelesen-Markierung. Gewöhnliche Benachrichtigungen gelten nicht als Eingabeaufforderung. Eigene Regeln beschreibt [Regeln für den Terminalstatus](terminal-status-rules.md).

<a name="files-and-clipboard-from-a-terminal"></a>

#### Dateien und Zwischenablage aus dem Terminal

- Klicken oder tippen Sie auf einen Pfad in der Terminalausgabe, auch wenn er über mehrere Zeilen umbrochen ist. Deskway prüft den Pfad auf dem Computer, auf dem das Terminal läuft. Bei lokalen Dateien, die beide Aktionen unterstützen, wählen Sie **Öffnen**, um die Standard-App zu verwenden, oder **Im Dateimanager des Systems anzeigen**, um die Datei im Explorer bzw. Finder zu markieren. Außerdem können Sie den Pfad kopieren oder unterstützte Dateien in der Vorschau ansehen.
- Markieren Sie einen Pfad in der Ausgabe und öffnen Sie sein Kontextmenü, oder halten Sie einen Pfad gedrückt. Wählen Sie **Öffnen**, **Vorschau**, **Herunterladen**, **In Dateien anzeigen** oder **Pfad kopieren**. Welche Dateiaktionen verfügbar sind, hängt vom aufgelösten Element ab. „Vorschau“ und „In Dateien anzeigen“ öffnen sich in der Ebene.
- Klicken Sie in einem entfernten Terminal auf einen Weblink, um zu wählen, auf welchem Gerät er geöffnet wird, oder um ihn zu kopieren. Bei localhost und
  privaten Adressen steht der entfernte Computer an erster Stelle, sofern verfügbar. Nach dem Öffnen auf dem entfernten Computer wählen Sie in der Bestätigung **Desktop anzeigen**,
  um das Ergebnis zu sehen. Lokale Weblinks öffnen sich direkt. Weitere Optionen erhalten Sie per Rechtsklick, mit gedrückter Modifikatortaste oder durch langes Drücken.
- `deskway-send` steht in von Deskway verwalteten Terminals unter Windows, macOS und Linux zur Verfügung. Übergeben Sie ihm einen oder mehrere Dateipfade. Der Browser zeigt die Dateinamen und **Speichern** an, bei einer einzelnen unterstützten Datei zusätzlich **Vorschau**.
- Ein laufendes Terminalprogramm kann per OSC 52 den Text in Ihrer Zwischenablage automatisch ersetzen, auch wenn es auf einem anderen Computer läuft. Verweigert der Browser den Schreibzugriff, können Sie in einer Vorschau mit **Kopieren** einen neuen Versuch starten. Das erneute Abspielen früherer Ausgaben verändert Ihre Zwischenablage nicht.

<a name="files"></a>

### Dateien

- Über **Orte** öffnen Sie häufig genutzte Ordner und Laufwerke. Wählen Sie im Ortsmenü von „Dateien“ **Pfad eingeben…** und geben Sie einen absoluten Ordnerpfad ein. Während der Eingabe erscheinen Ordnervorschläge. Wählen Sie einen Vorschlag, um das Feld zu vervollständigen, und anschließend **Öffnen**. Sortieren Sie nach Name, Größe oder Änderungsdatum. Über das Ordnermenü blenden Sie ausgeblendete Elemente ein. **Suchen** findet Namen im aktuellen Ordner und seinen Unterordnern.
- **Ordner hochladen** legt die Ordnerstruktur an. Beim Ablegen eines Ordners bleiben auch leere Ordner erhalten,
  sofern der Browser sie übergibt. Bei der Auswahl eines Ordners über eine Dateiauswahl können leere Unterordner fehlen.
- Vorschau für unterstützte Bilder, UTF-8-Text sowie Audio und Video mit Spulfunktion. PDFs bis 32 MiB
  öffnen sich, sofern verfügbar, im PDF-Viewer des Browsers. Verwenden Sie **Herunterladen**, wenn Ihr Browser eine Datei nicht
  anzeigen kann. Unter Windows und macOS lassen sich geeignete Dateien in der Standard-App des Computers öffnen.
- Im Hochformat füllt die Vorschau die gesamte Dateiansicht. Bilder zoomen Sie durch Aufziehen mit zwei Fingern und verschieben sie durch Ziehen.
  Text- und Bildvorschauen zeigen die empfangenen Bytes an. Schließen der Vorschau bricht den Lesevorgang ab.
- Unter „Übertragungen“ bietet ein Download **Original in Dateien anzeigen**, um die Quelldatei auf dem
  verbundenen Computer zu finden; die gespeicherte Kopie verwaltet der Browser. Ein Upload bietet **Öffnen** und
  **In Dateien anzeigen** für die Datei auf dem Computer. Ziehen Sie die schwebende Schaltfläche „Übertragungen“ beiseite,
  wenn sie im Weg ist.
- Größere Downloads können über den Download-Manager des Browsers gespeichert werden, wenn die Seite von einem
  Service Worker gesteuert wird. Das Limit von 64 MiB gilt für den speicherbasierten Fallback.
- Wählen Sie Dateien oder Ordner über die Kontrollkästchen aus. Die Auswahlleiste bietet **Herunterladen**, **Verschieben nach…**, **Kopieren nach…**, Löschen und **Auswahl aufheben**. Über das Ordnermenü komprimieren oder senden Sie die Auswahl.
- Verschieben und Kopieren verwenden eine Ordnerauswahl mit Angabe des verfügbaren Speichers und der Aktion **Neuer Ordner**. Bei gleichnamigen Elementen fragt Deskway jeweils nach, sobald es darauf stößt. Beim Verschieben zwischen Laufwerken prüft Deskway die Kopie, bevor es die Quelle entfernt.
- Löschen verschiebt Elemente, wo verfügbar, in den Windows-Papierkorb bzw. den Papierkorb von macOS. **Endgültig löschen** entfernt die ausgewählten Elemente samt Inhalt. Linux ohne grafische Oberfläche bietet ausschließlich endgültiges Löschen.
- Laden Sie einen Ordner oder mehrere Elemente als eine einzige ZIP-Datei herunter. **Komprimieren** speichert eine benannte ZIP-Datei im aktuellen Ordner. **Entpacken…** kann einen neuen Ordner anlegen oder den aktuellen verwenden. Unsichere oder nicht unterstützte Archive lehnt Deskway ab.
- **Text bearbeiten** öffnet UTF-8-Dateien bis 1 MiB. Der Editor behält die Byte-Order-Markierung und einheitliche Zeilenenden bei. Ändert sich die Datei auf dem Datenträger, wählen Sie **Neu laden** oder **Trotzdem speichern**. Bei einer weiteren Änderung fragt der Editor erneut.
- **An anderen Computer senden…** öffnet eine neu autorisierte Verbindung im unterstützten Modus des Ziels. Lassen Sie diesen Browser geöffnet, während er die Dateien weiterleitet. Kopieren, Verschieben, ZIP, Entpacken und Weiterleiten zeigen Fortschritt und Abbruchmöglichkeit in der Übertragungsleiste.

<a name="accounts-and-devices"></a>

### Konten und Geräte

- **Meine Computer** zeigt die installierte Host-Version, die Auslastung von CPU, Arbeitsspeicher und Systemdatenträger sowie
  bei bestehender Verbindung die Latenz von diesem Gerät. Die Seite eines Computers zeigt zusätzlich das CPU-Modell und die Kapazität
  jedes Datenträgers. Ein inkompatibler, älterer Host zeigt in der Vorschau **Dieser Computer muss aktualisiert werden**. Ein Computer ohne Verbindung zeigt **Offline** und, sofern bekannt, wie lange er nicht mehr erreichbar war.
- Ein Server kann von mehreren Personen gemeinsam genutzt werden. Der Administrator legt ihre Konten unter **Mitglieder** an, und
  jede Person sieht und steuert ausschließlich die eigenen Computer.
- Melden Sie sich in jedem Browser und auf jedem hinzugefügten Computer mit Ihrem Kontopasswort an.
- Um die Browseranmeldung auf einem verlorenen Gerät zu beenden, entfernen Sie diese Anmeldung unter **Meine Geräte**.
- Ihre Instanz verwaltet Konten ohne Anmeldung über Drittanbieter. Einmal-Links dienen zum Einrichten eines Kontos und zum Wiederherstellen des Zugriffs. Siehe [Konten](accounts.md).

<a name="ai-control"></a>

### KI-Steuerung

- Lokale KI-Clients verbinden sich über `deskway mcp`, ohne das Kontopasswort zu benötigen. Geben Sie im Browser den vom KI-Client angezeigten 16-stelligen Code ein, um ihn zu genehmigen. Remote-Apps nutzen den HTTPS-Endpunkt des Servers, sofern [Remote-MCP](self-hosting.md#remote-mcp) aktiviert ist.
- Die KI-Steuerung bleibt deaktiviert, bis Sie sie für ein Gerät auf der Stufe **Ansehen**, **Standard** oder **Voll**
  einschalten ([Zugriff](devices.md#access)). Bis zu acht KI-Geräte können einen
  Computer parallel zu Ihnen nutzen; Browser und Desktop-Host zeigen ihre Namen an. Im Browser können Sie eine Sitzung
  anhalten oder beenden. Im Host-Panel können Sie einen einzelnen Client trennen oder die gesamte KI-Steuerung beenden. Jeder Host protokolliert die Tool-Aufrufe der KI und deren
  Ergebnisse.
- Die Tools umfassen Bildschirm, Maus und Tastatur, Befehle und Programme, Dateien, die Zwischenablage,
  Fenster und Apps, den Bedienungshilfen-Baum sowie Port-Tunnel, bei Smartphones auch Gesten, App-Installation,
  Systemprotokoll und Benachrichtigungen. Siehe [KI-Clients](ai-clients.md).

<a name="operation"></a>

### Betrieb

- Der Server besteht aus einer einzigen Binärdatei mit einer zentralen Zustandsdatei. Im öffentlichen Modus kann er ein HTTPS-Zertifikat von Let's Encrypt beziehen und TURN mit einem Bandbreitenlimit pro Konto betreiben. Der lokale Modus nutzt Direktverbindungen und eine eigene Zertifizierungsstelle.
- Die Benutzeroberfläche ist auf Englisch, vereinfachtem Chinesisch, traditionellem Chinesisch, Japanisch, Deutsch, Spanisch und brasilianischem Portugiesisch verfügbar und richtet sich
  standardmäßig nach der Sprache des Geräts.

<a name="security"></a>

## Sicherheit

- Browser und Computer weisen den Besitz eines Schlüssels nach, der für diesen Computer aus dem Kontopasswort abgeleitet wird. Diese Nachweise binden die WebRTC-Beschreibungen und DTLS-Fingerabdrücke. Ein KI-Client signiert sein Angebot mit seinem eigenen, genehmigten Schlüssel.
- Bild und Eingaben sind durch WebRTC Ende-zu-Ende-verschlüsselt. Das Relay kann sie nicht lesen.
- Der Server liefert den Code des Web-Clients aus. Wer den Server kontrolliert, kann also verändern, was der
  Browser ausführt. Betreiben Sie den Server auf einem Rechner, dem Sie vertrauen.

Das vollständige Sicherheitsmodell beschreibt [Sicherheit](security.md).

<a name="supported-platforms"></a>

## Unterstützte Plattformen

| Komponente | Plattformen |
|---|---|
| Server | Linux mit systemd (x86-64 oder ARM64). Lässt sich überall bauen, wo Go 1.26+ läuft |
| Web-Client | Aktuelle Versionen von Chrome, Edge und Safari auf Desktop und Mobilgeräten. Andere Browser mit WebRTC und H.264 funktionieren möglicherweise. Die automatisierten Tests verwenden Chrome |
| Deskway Host | Windows 10 und 11 (x64), macOS 15 oder neuer (Apple Silicon und Intel), Debian 12 oder Ubuntu 22.04 und neuer (x86-64 und ARM64; Terminal, Dateien und KI-Tools, optional ein virtueller Desktop) |
| Deskway für Android | Android 11 und neuer |
| Geräte an einem Computer | Android über ADB, iPhones und iPads über USB, Android-Emulatoren. iOS-Simulatoren brauchen einen Mac mit Xcode |
| `deskway` (KI-Clients) | Windows (x64, ARM64); macOS (Apple Silicon, Intel); Linux (x86-64, ARM64) |

Den Desktop, den ein Linux-Computer bereits anzeigt, kann Deskway nicht zeigen. Der virtuelle Desktop ist ein eigener. Deskway ist für den unbeaufsichtigten Zugriff auf Ihre eigenen Geräte konzipiert. Für einmalige Hilfe am Computer einer anderen Person verwenden Sie ein anderes Tool. Öffentliches Hosting erfordert einen Linux-Server und eine Domain; der lokale Modus läuft in Ihrem eigenen Netzwerk.

<a name="where-to-go-next"></a>

## Weiterführende Anleitungen

- Um einen eigenen Server zu betreiben, lesen Sie [Selbst hosten](self-hosting.md).
- Zur Installation des Hosts siehe [Windows](install-host-windows.md), [macOS](install-host-macos.md)
  oder [Linux](install-host-linux.md).
- Wie Sie Smartphones, Emulatoren und Simulatoren hinzufügen, steht unter [Geräte](devices.md).
- Um einen KI-Client zu verbinden, lesen Sie [KI-Clients](ai-clients.md).
- [Konten](accounts.md) erläutert die Kontoanmeldung und die Geräteverwaltung.
- [Architektur](../architecture.md), [Protokoll](../protocol.md) und
  [Sitzungslebenszyklus](../session-lifecycle.md) beschreiben, wie Deskway aufgebaut ist.
