# Sicherheit

[English](../security.md) · [简体中文](../zh-Hans/security.md) · [繁體中文](../zh-Hant/security.md) · [日本語](../ja/security.md) · Deutsch · [Español](../es/security.md) · [Português (Brasil)](../pt-BR/security.md)

<a name="accounts-and-computer-keys"></a>

## Konten und Computerschlüssel

Ein Kontopasswort gewährt Zugriff auf das jeweilige Konto. Melden Sie sich auf dem Computer an, um ihn zu registrieren, und in einem Browser, um ihn zu steuern. Wählen Sie ein Passwort mit mindestens acht Zeichen, das Buchstaben und Ziffern enthält. Jedes Konto hat einen festen, zufälligen Salt. Der Client normalisiert das Passwort nach NFC, kodiert es als UTF-8 und leitet die Schlüssel mit 600.000 PBKDF2-HMAC-SHA256-Iterationen und getrennten HKDF-Labels ab. Bei der Anmeldung wird der Nachweis für den authentifizierten Origin gesendet. Der HTTPS-Loopback-Endpunkt eines Hubs verwendet den `.local`-Namen, den die TLS-Zertifizierungsstelle dieses Hubs festlegt. Der Host prüft den Root-Fingerabdruck und die TLS-Verbindung eines Hubs, bevor er den Nachweis sendet. Der Server speichert dessen SHA-256-Verifier.

Jeder Computer speichert seinen eigenen Schlüssel, der aus dem Host-Root des Kontos sowie den Konto- und Computer-IDs abgeleitet wird. Außerdem speichert er sein Registrierungstoken und den Schlüssel, mit dem er sich gegenüber MCP-Clients ausweist. Smartphones und Simulatoren, die ein Computer bereitstellt, haben keinen eigenen Schlüssel: Für sie gelten der Schlüssel des Computers und seine signierten Schalter. Ein Browser bewahrt die Host- und KI-Roots des Kontos als nicht exportierbare Schlüssel auf, die an seine Anmeldung und die Passwort-Epoche gebunden sind. Eine Seite, die diese Schlüssel geladen hat, kann diese Anmeldung über ihr eigenes Widerrufs-Handle beenden – auch dann, wenn sie erkennt, dass der Websitespeicher gelöscht wurde.

<a name="session-admission"></a>

## Sitzungsaufbau

Der Computer prüft zuerst seinen lokalen Schalter für den Fernzugriff und seinen Registrierungsstatus. Der
`offer-v5`-MAC des Browsers umfasst Konto, Computer, Passwort-Epoche, Anmeldung, Sitzung, die einmalig verwendbare Host-Nonce,
das Seiten-Handle, das Gerät und den Digest des Offer-SDP. Das `answer-v5` des Computers ergänzt den Digest seiner Antwort.
Der Computer lässt einen Browser nur zu einem Gerät, solange dessen Schalter Browser erlaubt.
Jede Seite prüft den Nachweis, bevor sie der Gegenseite vertraut. Die Desktopsteuerung kann nur
innerhalb dieser authentifizierten Sitzung gewährt werden, nachdem der Browser sie über den Steuerkanal angefordert hat.
Das Deaktivieren des Fernzugriffs, das Entfernen eines Geräts oder eine Passwortänderung beendet jeden betroffenen
Zugriff auf Arbeitsbereich und Desktop. Ein ICE-Neustart behält die DTLS-Identität bei. WebRTC verschlüsselt
Medien und Eingaben.

Unter **Meine Geräte** lässt sich eine einzelne Anmeldung widerrufen. Ein erreichbarer Computer schließt alle Desktop- und Arbeitsbereichssitzungen dieser Anmeldung und verwirft deren vorbereitete Übertragungen. Eine bestehende Sitzung kann während eines Ausfalls der Signalisierung fortbestehen. Bei der erneuten Verbindung prüft der Computer seinen Registrierungsstatus, wendet Widerrufe an und synchronisiert seine Warteschlange, bevor er neue Sitzungen annimmt.

Unter Windows setzt der Fernzugriff zusätzlich ein verbundenes Host-Panel des Benutzers voraus, der an der
Konsole angemeldet ist. Melden Sie sich lokal an und öffnen Sie das Deskway-Panel, um den Zugriff wiederherzustellen. Der Netzwerkdienst
identifiziert das Panel anhand seines Windows-Kontos und seiner Sitzung. Abmeldung oder Verlust des Panels beenden alle Remotesitzungen
und entziehen neuen Zugriff, Vorschauen, den Systemstatus und Remote-Lesezugriffe auf das Audit-Protokoll. Nur LocalSystem kann
die Anwesenheit des Panels über die UI-Pipe abfragen. Nur Administratoren und SYSTEM können dem Netzwerkdienst
dessen benutzerdefinierte Steuerbefehle senden.

Ein gesperrter Windows- oder macOS-Computer kann weiterhin eine Arbeitsbereichsverbindung annehmen. Die Prüfung des
Computerpassworts gewährt der authentifizierten Browseranmeldung Terminal und Dateien für die aktuelle
Sperre und den angemeldeten Benutzer des Arbeitsbereichs, auch bei erneuter Verbindung. Der Host hält die Prüfung nur
im Arbeitsspeicher. Sie verfällt beim Entsperren des Bildschirms, bei einem Benutzerwechsel oder einer Abmeldung, beim Beenden des Hosts, beim Widerruf der Anmeldung,
bei einer Änderung des Deskway-Kontopassworts oder wenn der Fernzugriff deaktiviert wird. Ist **Zugriff im
gesperrten Zustand** in Deskway Host aktiviert (standardmäßig deaktiviert), überspringt der Host diese Prüfung für
zugelassene Browser des angemeldeten Benutzers des Arbeitsbereichs. Der Desktop bleibt gesperrt, und KI-Sitzungen sind
nicht betroffen.

<a name="password-change-and-recovery"></a>

## Passwortänderung und Wiederherstellung

Eine Passwortänderung widerruft Browseranmeldungen und entzieht KI-Clients den Zugriff. Ein Computer wendet seine in der Warteschlange stehenden, verschlüsselten Schlüsseländerungen der Reihe nach an, schreibt jede Aktualisierung auf den Datenträger und bestätigt sie erst dann. Auch nach mehreren Änderungen, während er offline war, kann er aufholen. Entfernen Sie einen verlorenen Computer, bevor Sie das Passwort ändern. Das Einlösen eines Zurücksetzungslinks widerruft denselben Zugriff und erfordert an jedem Computer eine lokale Anmeldung.

<a name="ai-clients"></a>

## KI-Clients

Eine Person gibt den von einem lokalen KI-Client angezeigten 16-stelligen Code ein oder genehmigt eine Remote-MCP-Anwendung per OAuth in einem angemeldeten Browser. Der Browser authentifiziert die Genehmigung und erstellt Freigaben pro Computer. Eine KI-Sitzung erfordert eine aktive Freigabe, eine Signatur mit dem P-256-Schlüssel des Clients und **KI-Steuerung zulassen** auf mindestens einem Gerät des Computers. Danach wird jeder Aufruf mit dem Schalter und der Stufe des genannten Geräts abgeglichen: Ansehen, Standard oder Voll. Administratorzugriff ist eine separate Berechtigung und gilt nur für Computer. MCP-Clients prüfen den Transportschlüssel des Computers per Pinning beim ersten Kontakt.

Bei einem lokalen Client bindet der Browser die Genehmigung an den Schlüssel, den er zuerst erhalten hat, und prüft den
eingegebenen Code anhand der ersten 80 Bit des domänengetrennten SHA-256-Hashs dieses Schlüssels. Hat sich der Schlüssel geändert,
müssen Sie die Anfrage ablehnen und sich erneut anmelden.

Wer einen lokalen KI-Client installiert oder neu installiert, muss dem Server vertrauen, der das
Programm bereitstellt. Nach der Installation kann nur eine bewusste Neuinstallation dieses Programm ersetzen.

Ein zugelassenes KI-Gerät kann den Computer mit bis zu sieben weiteren KI-Geräten teilen. Das Entfernen eines
Clients oder der Verlust seiner Freigabe beendet die Sitzung dieses Geräts. Im Host-Panel lässt sich auch eine einzelne
Sitzung trennen. Das Deaktivieren der KI oder ein Klick auf „Beenden“ beendet alle KI-Sitzungen auf diesem Computer. Aufrufer-IDs auf
der Proxy-Verbindung kennzeichnen Fenster für die Koordination von Bildschirm und Eingaben. Die Autorisierung bleibt
an die Sitzung des Geräts gebunden.

Beendet jemand die KI-Steuerung am Computer, erzeugt und speichert der Host eine neue Resume-Nonce.
Jede signierte Aktivierung muss diese Nonce enthalten, bis der nächste Stopp sie ersetzt. Schlägt das Speichern
fehl, hält der Host die KI im Arbeitsspeicher gestoppt, zeigt im Host-Panel eine Warnung an und versucht es bei einer Statusänderung erneut.

Jedes Gerät hat eigene Schalter: Browserzugriff, KI-Stufe und bei Computern Administratorrechte. Ein Browser signiert sie
mit dem Schlüssel des Computers, und der Computer prüft sie. Der Server kann also nichts selbst einschalten. Ein Gerät,
das ein Computer bereitstellt, lässt niemanden zu, bis ein solcher Schalter eintrifft. Finden und Einschalten erteilen
keinen Zugriff. Der Computer gibt diesen Geräten zufällig aussehende IDs und sendet dem Server nie eine Seriennummer,
UDID oder Adresse.

**Voll** auf einem Computer entspricht den Rechten des Benutzers, der Deskway Host ausführt. Dazu gehören auch ein ADB-Server
und WebDriverAgent auf diesem Computer. **Voll** reicht dort also bis zu den angeschlossenen Smartphones, unabhängig von
deren eigenen Schaltern. Mit **Standard** lässt sich alles auf dem Bildschirm bedienen, auch ein Terminalfenster.

<a name="limits"></a>

## Grenzen

- Eine Kopie der Serverdatenbank ermöglicht das Erraten von Passwörtern offline. Ein Server, der eine manipulierte Webseite ausliefert, kann ein auf der Seite eingegebenes Passwort abgreifen.
- Wer das alte Passwort und eine ausstehende Schlüsseländerung besitzt, kann den neuen Schlüssel dieses Computers ableiten. Kennt jemand das alte Passwort, hängt die automatische Rotation davon ab, dass der Server die korrekte Aktualisierung festschreibt und zustellt.
- Bei Remote-MCP liegen die privaten KI-Schlüssel auf dem Server. Ein kompromittierter Server mit einem solchen Schlüssel kann einen entfernten Genehmigungseintrag im Rahmen der Befugnisse dieser Freigabe erneut verwenden.
- Im lokalen Dienstmodus kann der Server den Zustand des Computers lesen, auf dem er läuft. Ein eigenständiger Server hält diesen Zustand auf einem separaten Computer.
- Namen, Art und Zustand der Geräte, Vorschauen mit 480 Pixeln und KI-Audit-Einträge sind für den Server lesbar. Passwortnachweise und Computerschlüssel schützen den Sitzungsaufbau, der Server steuert jedoch weiterhin das Routing und kann den Zugriff unterbrechen.
- Solange WebDriverAgent läuft, kann jedes Programm auf diesem Computer das iPhone, iPad oder den Simulator darüber steuern. Er lauscht nur auf dem Loopback. Für einen ADB-Server und die daran angeschlossenen Android-Geräte gilt dasselbe.
- Unter Windows autorisiert ein Administrator die Anmeldung des Hosts. Das Installationsprogramm ist nicht signiert.
- Für Benachrichtigungen erfährt der Server, welche Terminals auf eine Antwort warten oder ein ungelesenes Ergebnis haben – anhand ihrer ID, nie ihre Namen oder Ausgaben. Ist **Auch wenn Deskway geschlossen ist** aktiviert, läuft die Benachrichtigung über den Push-Dienst des Browsers, der die Adresse des Servers, den Zeitpunkt und eine für diesen Browser verschlüsselte Nachricht sieht. Web Push nutzt nur die Push-Dienste von Google, Apple, Mozilla und Microsoft.
- Ein optionaler Webhook sendet Nummer und Status des Terminals an eine öffentliche HTTPS-Adresse Ihrer Wahl. Name und Ausgabe bleiben privat. Schützen Sie die Zustandsdatei des Servers und ihre Sicherungen. Sie enthalten die Webhook-URL und die Push-Schlüssel.
