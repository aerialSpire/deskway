# Geräte

[English](../devices.md) · [简体中文](../zh-Hans/devices.md) · [繁體中文](../zh-Hant/devices.md) · [日本語](../ja/devices.md) · Deutsch · [Español](../es/devices.md) · [Português (Brasil)](../pt-BR/devices.md)

Zu einem Konto gehören die Computer mit Deyrion Host und die Smartphones, Tablets, Emulatoren und Simulatoren, die daran angeschlossen sind. Personen und KI-Clients sehen dieselbe Liste und nutzen jedes Gerät im Rahmen seiner eigenen Schalter.

| Art | So kommt es hinzu | Host |
|---|---|---|
| Computer (Windows, macOS, Linux) | Deyrion Host meldet sich beim Konto an | er selbst |
| Android-Smartphone oder -Tablet, Android-Emulator | ein Computer erreicht es über ADB | dieser Computer |
| iPhone, iPad, iOS-Simulator | ein Computer erreicht es über WebDriverAgent | dieser Computer |
| Android-Smartphone oder -Tablet mit der Deyrion-App | die App meldet sich beim Konto an | es selbst |

Jedes Gerät hat eine ID, die nichts über seine Herkunft verrät. Computer behalten ihre bisherige ID. Für angeschlossene Geräte erzeugt der Computer die ID. Seriennummer, UDID und Adresse gibt er nicht weiter. Dasselbe Smartphone an einem anderen Computer ist ein eigener Eintrag.

<a name="turn-a-device-on"></a>

## Gerät einschalten

Ein Computer meldet bis zu 64 Smartphones, Tablets, Emulatoren und Simulatoren, die er erreicht. Sie stehen unter **Meine Geräte** im Bereich **Smartphones und Tablets**. Solange Sie nicht auf **Einschalten** klicken, kann niemand sie öffnen. Das Einschalten allein erteilt noch keinen Zugriff. Legen Sie ihn danach fest.

Ein Computer kann neu gefundene Geräte auch selbst einschalten. Öffnen Sie seine Detailseite und wählen Sie unter **Neue Geräte aktivieren** die Arten aus: Smartphones, Tablets, Android-Emulatoren, iOS-Simulatoren. Die Einstellung gilt nur für diesen Computer und auch für bereits gefundene Geräte. Geräte, die Sie ausgeschaltet haben, bleiben ausgeschaltet, und den Zugriff erteilen Sie weiterhin getrennt. Die Einstellung erscheint, sobald der Computer einmal ein Gerät gefunden hat.

**Ausschalten** im Menü eines Geräts entfernt es aus dem Arbeitsbereich. Sein Zugriff, seine Verknüpfung und sein KI-Protokoll auf den Deyrion-Seiten werden gelöscht. Solange der Computer das Gerät findet, können Sie es wieder einschalten.

Standardmäßig erlaubt der Server 10 Computer pro Konto und 32 eingeschaltete Geräte pro Computer (`deskway-server -max-hosts`, `-max-proxied`). Ein niedrigeres Limit entfernt keine vorhandenen Einträge, es lässt nur keine neuen mehr zu.

<a name="access"></a>

## Zugriff

Jedes Gerät hat eigene Schalter. Ein Browser des Kontos signiert sie, und der Computer, der das Gerät bereitstellt, prüft sie. Beide Einstellungen finden Sie auf der Detailseite des Geräts, die KI-Steuerung auch unter **Meine Geräte** neben dem Namen. Darf die KI mehr als bisher, bestätigen Sie das vorher:

| Einstellung | Erlaubt |
|---|---|
| **Browserzugriff zulassen** | Browser des Kontos öffnen den Bildschirm des Geräts, bei Geräten, auf denen Deyrion selbst läuft, auch Terminal und Dateien |
| **KI-Steuerung zulassen**: **Ansehen** | Screenshots, Warten auf Änderungen am Bildschirm, Auslesen der Elemente, Listen der Fenster und Apps |
| **Standard** | alles aus **Ansehen**, dazu Tippen, Klicken, Gesten, Tasten, Texteingabe, Öffnen und Schließen von Apps |
| **Voll** | alles aus **Standard**, dazu Befehle, Dateien, Zwischenablage, Installieren und Entfernen von Apps, Protokoll, Benachrichtigungen und Entwicklerwerkzeuge; auf Windows-Computern und Macs auch Befehle als Administrator |

Ein Computer und ein Smartphone mit der Deyrion-App lassen die Browser des Kontos zunächst zu. Das können Sie ausschalten. Ein Gerät an einem Computer lässt niemanden zu, bis Sie es erlauben.

Den Browserzugriff schalten Sie auf der Seite des Geräts aus und wieder ein. Die KI-Steuerung ist davon unabhängig. Der Fernzugriff ist ein eigener Schalter am Computer oder Smartphone selbst: Er sperrt das Gerät für Browser und KI und lässt sich nur dort wieder einschalten. Solange einer der beiden Schalter aus ist, erhalten Browser vom Gerät weder Bild noch Auslastung, Terminalliste oder Benachrichtigungen. Die Seite des Geräts nennt den Schalter.

Schalten Sie etwas aus oder senken Sie die Stufe, gilt das auch für offene Sitzungen ab dem nächsten Aufruf. Die Berechtigungen des Systems gelten weiterhin, etwa die Abfragen von Android und iOS oder die Datenschutzeinstellungen von macOS. Auf einem Computer arbeiten die KI-Tools mit den Rechten des Benutzers, der Deyrion Host ausführt. **Voll** reicht dort also so weit wie dieser Benutzer. Mit **Standard** lässt sich alles auf dem Bildschirm bedienen, auch ein Terminalfenster.

Schalter aus der Zeit vor den Gerätefunktionen behalten ihren Umfang: Eine damals zugelassene KI-Steuerung ist jetzt **Voll**.

<a name="two-entries-of-one-phone"></a>

## Zwei Einträge für ein Smartphone

Ein Smartphone mit der Deyrion-App, das zugleich an einem Computer angeschlossen ist, hat zwei Einträge. Dasselbe gilt für ein Smartphone an zwei Computern. Um sie zu verknüpfen, öffnen Sie die Detailseite des einen Eintrags und wählen unter **Dasselbe Gerät wie** den anderen aus. Danach enthält das Menü zwei weitere Punkte:

- **Diesen Eintrag bevorzugen** macht diesen Eintrag zum bevorzugten.
- **Bei Ausfall automatisch wechseln** lässt den anderen einspringen, solange der bevorzugte Eintrag offline ist. Ohne diese Einstellung bietet die Seite des Eintrags den anderen an, und Sie entscheiden.

Jeder Eintrag behält seine ID, seine Schalter und seine KI-Aktivität. Den Bildschirm des Smartphones nutzt immer nur eine Person, egal über welchen Eintrag. Eingaben einer KI über den anderen Eintrag werden währenddessen mit `in_use` abgelehnt.

Ist **Bei Ausfall automatisch wechseln** eingeschaltet, führt jeder der beiden Namen einen KI-Client zum bevorzugten Eintrag oder zum anderen, wenn der bevorzugte offline ist. Eine ID meint immer genau ihren eigenen Eintrag. Ein bereits gesendeter Aufruf wird nie über den anderen wiederholt.

<a name="what-the-browser-offers"></a>

## Was der Browser bietet

| Gerät | Bildschirm und Eingabe | Mehrere Finger | Gemeinsame Zwischenablage | Dateien und Bilder an den Desktop senden | Terminal und Dateien |
|---|---|---|---|---|---|
| Computer mit Bildschirm | ja | nein | ja | ja | ja |
| Android über ADB | ja | ja | nur Text | nein | nein |
| iPhone, iPad, iOS-Simulator | ja | ja | nein | nein | nein |
| Deyrion-App für Android | ja | ja | nein | nein | ja, wenn auf dem Smartphone **Dateien** zugelassen ist |

KI-Clients können mehr. Welche Tools ein Gerät hat, steht unter [KI-Clients](ai-clients.md#tools).

<a name="look-into-a-device"></a>

## In ein Gerät hineinsehen

Diese Ansichten zeigen neben dem Bild, was auf einem Gerät los ist. Sie erscheinen nur, wenn das Gerät sie unterstützt.

| Ansicht | Zeigt | Was Sie tun können | Geräte |
|---|---|---|---|
| **Apps** | installierte Apps, auf einem Computer auch laufende Programme | öffnen, beenden, auf Smartphones deinstallieren | alle mit Bildschirm |
| **Elemente** | die Elemente eines Fensters mit Art, Wert und Position. Das ausgewählte wird im Bild umrahmt | drücken, fokussieren, Wert setzen, umschalten, auswählen, auf- und zuklappen | alle mit Bildschirm |
| **Protokoll** | die neuesten Zeilen des Systemprotokolls | filtern, anhalten | Android über ADB, Simulatoren |
| **Benachrichtigungen** | was das Smartphone gerade anzeigt | antworten | Deyrion-App für Android |

- **Smartphones und Simulatoren:** Klicken Sie in der Leiste über dem Bild auf **Gerätewerkzeuge**. Das Panel öffnet sich neben dem Bild, in schmalen Fenstern darunter. **Eigene Ansicht öffnen** im Panel gibt der Ansicht einen eigenen Platz.
- **Alle Geräte:** Öffnen Sie im Arbeitsbereich das Menü des Geräts und wählen Sie die Ansicht.

Auf einem Computer setzen diese Ansichten wie Terminal und Dateien einen entsperrten Arbeitsbereich voraus. Um etwas zu bedienen, lassen Sie den Desktop des Geräts auf derselben Seite geöffnet.

<a name="while-an-ai-client-works"></a>

## Während ein KI-Client arbeitet

- Markierungen im Bild zeigen, wo der KI-Client klickt und zieht und welches Element er bedient. Nur Ihr Browser zeichnet sie. In Screenshots und Aufnahmen sind sie nicht enthalten.
- Die Leiste über dem Bild und die KI-Karte auf der Detailseite nennen den Client. Klicken Sie auf den Namen, um **Anhalten**, **Fortsetzen** oder **Sitzung beenden** zu wählen. Ein angehaltener Client bleibt verbunden, aber seine Aufrufe an den Computer und die daran angeschlossenen Geräte werden abgelehnt, bis Sie ihn fortsetzen. Nach dem Beenden kann sich der Client wieder verbinden, solange die KI-Steuerung zugelassen ist.

<a name="android-over-adb"></a>

## Android über ADB

Ein Computer erreicht Android-Geräte über einen ADB-Server. Läuft bereits einer, nutzt Deyrion ihn. Andernfalls gibt es zwei Wege zu `adb`:

- `deskway-host android setup --install-adb --accept-sdk-license` lädt die Platform-Tools von Google in den eigenen Ordner von Deyrion. Mit dieser Option nehmen Sie die [Bedingungen von Google](https://developer.android.com/studio/terms) an. Deyrion startet dieses `adb` künftig, wenn kein Server läuft. Für Linux auf ARM64 bietet Google keine Version an. Installieren Sie dort das Paket `adb` Ihrer Distribution.
- Ein vorhandenes `adb`: Führen Sie nach jedem Start des Computers `adb start-server` aus. Ein `adb`, das Deyrion nicht selbst installiert hat, startet es nicht.

Verbinden Sie dann ein Gerät:

- **USB:** Schalten Sie auf dem Smartphone das USB-Debugging ein, schließen Sie es an und lassen Sie den Computer auf dem Smartphone zu.
- **Debugging über WLAN:** Koppeln Sie einmal mit `deskway-host android pair HOST:PORT CODE` und verbinden Sie dann mit `deskway-host android connect HOST:PORT`. Den Code und beide Adressen zeigt das Smartphone auf der Seite „Debugging über WLAN“. `deskway-host android disconnect HOST:PORT` trennt die Verbindung.
- **Emulatoren** erscheinen, sobald sie laufen.

Ein Smartphone, das über USB und WLAN verbunden ist, zählt als ein Gerät. `deskway-host android status` listet die gefundenen Geräte. Diese Befehle führt eine Person am Computer aus. Kein KI-Tool kann das.

| Angezeigt als | Bedeutung | Abhilfe |
|---|---|---|
| Berechtigungen erforderlich | das Smartphone hat den Computer noch nicht zugelassen | Smartphone entsperren und USB-Debugging zulassen |
| Offline | ADB hat die Verbindung zum Smartphone verloren | Kabel neu einstecken oder `adb reconnect` ausführen |
| Verbindung nicht möglich | das Smartphone hat dem Computer nicht geantwortet | am Computer mit `adb devices -l` prüfen |
| Nicht von anderen Geräten zu unterscheiden | das Smartphone nennt keine Seriennummer oder dieselbe wie ein anderes angeschlossenes | immer nur eines davon anschließen |

Zeichen ohne eigene Taste, zum Beispiel Umlaute oder chinesische Schrift, gelangen über die Zwischenablage des Smartphones in das Textfeld und bleiben dort liegen.

<a name="ios-over-webdriveragent"></a>

## iOS über WebDriverAgent

iPhones, iPads und iOS-Simulatoren werden über WebDriverAgent erreicht. Er startet, wenn jemand das Gerät öffnet oder eine KI es nutzt, und endet etwa eine Minute nach der letzten Nutzung.

- **Simulatoren** brauchen einen Mac mit Xcode. Laufende Simulatoren erscheinen von selbst. Bei der ersten Nutzung wird WebDriverAgent gebaut. Das dauert einige Minuten.
- **Echte Geräte an einem Mac** brauchen außerdem Ihr Apple-Entwicklerteam. Schließen Sie das Gerät über USB an, tippen Sie auf „Vertrauen“, schalten Sie den Entwicklermodus ein und führen Sie einmal aus:

  ```sh
  deskway-host ios setup --team TEAM_ID --bundle-prefix com.example.deskway
  ```

  Der Befehl baut und signiert WebDriverAgent mit Ihrem Team und startet ihn einmal auf jedem angeschlossenen Gerät. Mit einem kostenlosen Apple-Account läuft die Signatur nach 7 Tagen ab. Wenn Sie das Gerät dann wieder öffnen, wird sie erneuert.
- **Echte Geräte unter Windows oder Linux** brauchen einen WebDriverAgent, der auf einem Mac signiert und installiert wurde, und go-ios auf diesem Computer. Geben Sie das Bundle-Präfix an, mit dem er signiert wurde:

  ```sh
  deskway-host ios setup --go-ios --bundle-prefix com.example.deskway
  ```

  Windows braucht außerdem die App „Apple-Geräte“ oder iTunes, Linux das Paket `usbmuxd`.

`deskway-host ios status` listet die gefundenen Geräte, `deskway-host ios diagnose` sagt, was zu beheben ist. Beide Befehle starten WebDriverAgent einmal auf jedem angeschlossenen echten Gerät, auf dem er noch nicht lief. Erst danach lässt sich ein echtes Gerät öffnen.

| Angezeigt als | Bedeutung | Abhilfe |
|---|---|---|
| Berechtigungen erforderlich | das Gerät vertraut dem Computer noch nicht | entsperren, über USB anschließen und auf „Vertrauen“ tippen |
| Einrichtung nötig | Signatur, Entwicklermodus oder erste Prüfung fehlt | `deskway-host ios diagnose` ausführen |
| Offline | das Gerät ist nicht verbunden | Kabel neu einstecken |
| Verbindung nicht möglich | ein Simulator hat keinen Bildschirm | in der App „Simulator“ nachsehen |

Unterschiede zu einem Computer oder Android-Smartphone:

- Eine Berührung wird auf dem Gerät erst ausgeführt, wenn der Finger abhebt. Das Ergebnis eines Ziehens sehen Sie also erst am Ende.
- Die KI-Tools für Dateien, Protokoll und Zwischenablage gibt es nur auf Simulatoren. Dateipfade beginnen mit der App: `/<bundle id>/…` ist der Datenordner dieser App, zum Beispiel `/com.example.app/Documents`.
- An einem Mac kommt das Bild eines echten Geräts über USB, wenn macOS Deyrion Host die Kamera erlaubt. macOS behandelt das Bild wie eine Kamera. Ohne diese Erlaubnis sendet WebDriverAgent das Bild mit einer niedrigeren Bildrate.
- WebDriverAgent hat keine Anmeldung. Er lauscht nur auf dem Loopback des Computers, das Netzwerk erreicht ihn also nicht. Solange er läuft, kann aber jedes Programm auf diesem Computer das Gerät steuern.

<a name="the-deskway-app-for-android"></a>

## Die Deyrion-App für Android

Mit der App wird ein Smartphone ab Android 11 selbst zum Host, ohne Root, ADB oder Computer.

1. Laden Sie `Deskway-android-unsigned.apk` unter [Releases](https://github.com/aerialSpire/deyrion/releases) herunter und signieren Sie die Datei mit Ihrem eigenen Schlüssel ([Anleitung](../../android/README.md#sign-a-release)). Android installiert nur signierte Apps. Bewahren Sie den Schlüssel auf, denn Updates brauchen denselben.
2. Installieren Sie die signierte APK auf dem Smartphone und öffnen Sie die App.
3. Melden Sie sich mit Kontoname und Passwort bei Ihrem Deyrion-Server an.
4. Prüfen Sie Konto und Server. Wählen Sie **Fernzugriff erlauben** oder **Jetzt nicht**. Im zweiten Fall bleiben Sie ohne Fernzugriff angemeldet. Unter **Fernzugriff** können Sie dies jederzeit ändern. Kann die App die Einstellung nicht bestätigen, bleibt der Host gestoppt. Versuchen Sie es erneut oder wählen Sie **Jetzt nicht**, ohne sich erneut anzumelden. Erlauben Sie dann die nötigen Funktionen:

| In der App | Android-Berechtigung | Wofür |
|---|---|---|
| **Steuerung** | Bedienungshilfe von Deyrion | Eingaben aus Browsern und von KI-Clients, Screenshots, Auslesen der Elemente, Öffnen von Apps |
| **Livebild** | Bildschirmaufnahme. Android fragt bei jedem Start | das Livebild im Browser |
| **Benachrichtigungen** | Zugriff auf Benachrichtigungen | Benachrichtigungen auflisten, beantworten und entfernen |
| **Dateien** | Zugriff auf alle Dateien | Fotos, Downloads, Dokumente und andere Dateien des Smartphones, in Dateien und Terminal im Browser und für KI-Clients |

Ein Browser zeigt den Bildschirm, solange **Livebild** erlaubt ist, und kann Eingaben machen, solange **Steuerung** eingeschaltet ist.

Lief die App mit eingeschaltetem Fernzugriff, ist sie nach einem Update von selbst wieder online, nach einem Neustart des Smartphones, sobald Sie es einmal entsperrt haben. Nur **Livebild** müssen Sie erneut erlauben.

Wenn Sie den Bildschirm des Smartphones aus der Ferne öffnen, schaltet er sich ein und bleibt an, solange er geöffnet ist. Sieht ein KI-Tool den Bildschirm an oder bedient ihn, bleibt er eine Minute lang an. Dateien und Terminal brauchen keinen eingeschalteten Bildschirm.

Eine PIN, ein Muster oder ein Passwort kann keine App umgehen: Ein gesperrtes Smartphone muss jemand von Hand entsperren. Auf neueren Android-Versionen (ab einem Update von Android 15) beendet das Sperren außerdem das **Livebild**. Soll ein Smartphone an einem festen Platz unbeaufsichtigt erreichbar sein, schalten Sie die Displaysperre aus. Dann kann es allerdings jeder benutzen, der es in die Hand nimmt. **Keine Displaysperre** in der App zeigt die aktuelle Einstellung und öffnet die passende Seite.

Smartphones von Xiaomi, Redmi und POCO hindern eine App außerdem ohne Hinweis daran, eine andere zu öffnen. Damit `app_open` funktioniert, erlauben Sie Deyrion in den Einstellungen des Smartphones bei den App-Berechtigungen, im Hintergrund neue Fenster zu öffnen.

Android erlaubt einer App Folgendes nicht, deshalb kann die Deyrion-App es auch nicht:

- Die Zwischenablage lesen, andere Apps beenden, Apps installieren oder entfernen und das Systemprotokoll lesen. Schließen Sie das Smartphone dafür über ADB an einen Computer an.
- Den Sperrbildschirm und Bildschirme zeigen, die eine App schützt. Im Browser sind sie schwarz, und ein Screenshot der KI wird abgelehnt.
- Jede Taste in einer anderen App drücken. Text, Bearbeitungstasten und die Tasten des Smartphones funktionieren. Bei anderen Tasten meldet das KI-Tool einen Fehler. Ab Android 13 funktionieren mehr Tasten.

Ist **Dateien** zugelassen, öffnet das Dateien-Tool den gemeinsamen Speicher des Smartphones (`/storage/emulated/0`, auch `/sdcard`). KI-Clients erfahren den Ordner über `device_info`. Terminal und Befehle laufen mit den Rechten der App und erreichen ihn ebenfalls. Ohne diese Berechtigung sind nur die Ordner der App zugänglich. Private Daten anderer Apps, etwa Chatverläufe, sowie `Android/data` und `Android/obb` gibt Android in keinem Fall frei.

<a name="a-linux-computers-virtual-desktop"></a>

## Der virtuelle Desktop eines Linux-Computers

Ein Linux-Computer bietet Terminal und Dateien. Mit dem [optionalen virtuellen Desktop](install-host-linux.md#virtual-desktop-optional), den `install-linux-desktop.sh` installiert, bekommt er zusätzlich einen Bildschirm, den Sie wie bei jedem anderen Computer und mit denselben Schaltern nutzen.

- **Wann er startet:** Wenn jemand den Bildschirm öffnet oder ein KI-Client eine App öffnet oder Eingaben sendet. Die Vorschau unter **Meine Geräte**, ein Screenshot und die übrigen lesenden KI-Tools starten einen gestoppten Desktop nicht. Er und seine Apps laufen weiter, auch wenn niemand verbunden ist.
- **Was darauf ist:** ein Dock mit Terminal, Dateimanager, Firefox und Texteditor, eine Suche nach Apps und Fenstern (**Super+Leertaste**) und Pinyin-Eingabe (**Strg+Leertaste**).
- **Wo er zu sehen ist:** nur in Deyrion. Programme auf diesem Desktop erscheinen nie auf einem Desktop, den der Computer selbst anzeigt.
- **KI-Tools:** die Tools für den Bildschirm, die Zwischenablage, `windows`, `window_act`, `app_list`, `app_open`, `app_quit`, `ui_tree` und `ui_act`. Programme beschreiben ihre Bedienelemente über AT-SPI. GTK, Qt und Firefox tun das. Bei anderen Programmen weist `ui_tree` darauf hin, und der KI-Client arbeitet stattdessen mit Screenshots.
- **Mehrere Zuschauer:** Mit `desktop adaptive on` folgt die Bildschirmgröße dem Browser, der den Desktop steuert. Wer nur zusieht, ändert sie nicht.

<a name="optional-components"></a>

## Optionale Komponenten

Deyrion Host enthält diese Komponenten nicht. Bei der ersten Nutzung oder auf Befehl lädt er sie vom Herausgeber und vergleicht sie mit der SHA-256-Prüfsumme, die in Deyrion hinterlegt ist. Ein Download, der nicht übereinstimmt, wird gelöscht und nicht verwendet. Für Downloads gelten die Proxy-Einstellungen des Computers (`HTTPS_PROXY`).

| Komponente | Wofür | Prüfen | Installieren oder reparieren |
|---|---|---|---|
| scrcpy-server 5.2 | Bildschirm von Android-Geräten über ADB | `deskway-host android status` | `deskway-host android setup` |
| Platform-Tools (`adb`) 37.0.3 | Android an einem Computer ohne ADB-Server | `deskway-host android status` | `deskway-host android setup --install-adb --accept-sdk-license` |
| WebDriverAgent 16.15.3 (Quellcode) | iPhones, iPads und Simulatoren an einem Mac | `deskway-host ios diagnose` | `deskway-host ios setup` mit Ihrem Team, bei Simulatoren die erste Nutzung |
| go-ios 1.3.2 | iPhones und iPads unter Windows und Linux | `deskway-host ios status` | `deskway-host ios setup --go-ios` mit Ihrem Bundle-Präfix |
| Pakete für den Linux-Desktop | virtueller Desktop | `deskway-host desktop diagnose` | `sudo sh install-linux-desktop.sh`, danach den Dienst neu starten |
| OpenH264 2.7.0 von Cisco | Bild des virtuellen Desktops | `deskway-host desktop diagnose` | den Desktop starten |

scrcpy-server und OpenH264 werden vor jeder Nutzung erneut geprüft und bei einer Abweichung neu geladen. Platform-Tools, go-ios und WebDriverAgent werden vor dem Entpacken geprüft. Um sie zu reparieren, löschen Sie den entpackten Ordner im Ordner von Deyrion Host (Platform-Tools unter `android`, die beiden anderen unter `ios`) und führen Sie den Befehl erneut aus.

<a name="records"></a>

## Protokoll

Jeder Computer protokolliert, was KI-Clients auf ihm und den angeschlossenen Geräten getan haben. Jeder Eintrag nennt das Gerät und den Weg dorthin. Die **KI-Aktivität** auf der Detailseite eines Geräts zeigt nur dessen Einträge.

<a name="from-the-command-line"></a>

## In der Befehlszeile

`deskway` ist das [Programm für KI-Clients](ai-clients.md). In diesem Beispiel wird eine App auf einem Computer gebaut und auf dem Smartphone `Pixel` ausprobiert, das an einem anderen Computer namens `Mac mini` hängt. `deskway devices` nennt unter `host` den Host eines Geräts.

```sh
# Auf dem Computer, auf dem deskway läuft: Hier entsteht die APK.
./gradlew assembleDebug

deskway devices                                     # die Geräte des Kontos als JSON

# Von diesem Computer auf den, an dem das Smartphone hängt.
deskway copy-to "Mac mini" "$PWD/app/build/outputs/apk/debug/app-debug.apk" /Users/me/app-debug.apk

deskway install Pixel /Users/me/app-debug.apk       # ein Pfad auf dem Mac mini, nicht auf dem Smartphone
deskway open Pixel com.example.app                  # die Paket-ID, wie app_list sie nennt
deskway call Pixel logs '{"lines":200,"filter":"example"}'
deskway screenshot Pixel screen.jpg                 # auf diesem Computer gespeichert
```

| Pfad in | Gehört zu |
|---|---|
| `copy-to DEVICE FROM TO` | `FROM` zum Computer, auf dem `deskway` läuft, `TO` zum genannten Gerät |
| `copy-from DEVICE FROM TO` | `FROM` zum genannten Gerät, `TO` zum Computer, auf dem `deskway` läuft |
| `install DEVICE PATH` | dem Computer, der das Gerät bereitstellt, auf einem seiner eigenen Laufwerke |
| `screenshot DEVICE FILE`, `call … --save FILE` | dem Computer, auf dem `deskway` läuft |
| `run` und den `fs_*`-Tools | dem genannten Gerät |

Zum Installieren ist **Voll** auf dem Smartphone und auf dem Computer nötig, dessen Datei gelesen wird.

Ein Gerät geben Sie mit seiner ID an oder mit seinem Namen, wenn kein anderes so heißt. Schlägt ein Aufruf fehl, endet der Befehl mit Status 1, und das JSON nennt den Grund. Die übrigen Befehle stehen unter [KI-Clients](ai-clients.md#commands).
