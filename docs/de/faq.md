# Häufige Fragen

[English](../faq.md) · [简体中文](../zh-Hans/faq.md) · [繁體中文](../zh-Hant/faq.md) · [日本語](../ja/faq.md) · Deutsch · [Español](../es/faq.md) · [Português (Brasil)](../pt-BR/faq.md)

Kurze Antworten auf häufige Fragen zu Deskway – von Kosten und unterstützten KI-Clients bis zu Sicherheit, Hosting und Datenfluss.

<a name="is-deskway-free"></a>

## Ist Deskway kostenlos?

Ja. Deskway ist Open Source unter der AGPL-3.0 und kostenlos nutzbar.

<a name="can-claude-code-or-codex-control-a-computer-other-than-the-one-it-runs-on"></a>

## Können Claude Code oder Codex einen anderen Computer steuern als den, auf dem sie laufen?

Ja. Über MCP mit Deskway verbunden, können sie jeden Computer des Kontos nutzen, auf dem die KI-Steuerung aktiviert ist, und die daran angeschlossenen [Smartphones, Tablets, Emulatoren und Simulatoren](devices.md). [KI-Clients](ai-clients.md)

<a name="which-ai-clients-are-supported"></a>

## Welche KI-Clients werden unterstützt?

Claude Code, Codex, ChatGPT und andere MCP-Clients. Ein Client auf einem Computer verbindet sich über das Programm `deskway`. KI-Apps auf dem Smartphone und in der Cloud verbinden sich über HTTPS, sofern Remote-MCP auf dem Server aktiviert ist.

<a name="what-can-the-ai-do-on-a-computer"></a>

## Was kann die KI auf einem Computer tun?

Sie kann den Bildschirm sehen, Maus und Tastatur bedienen, Befehle ausführen, Dateien lesen und schreiben sowie Apps öffnen und beenden. Unter Linux gibt es Bildschirm und Apps mit dem optionalen [virtuellen Desktop](install-host-linux.md#virtual-desktop-optional). Wie viel davon erlaubt ist, bestimmt die KI-Stufe des Geräts. [Zugriff](devices.md#access)

<a name="how-is-the-ai-kept-under-control"></a>

## Wie behalte ich die Kontrolle über die KI?

Die KI-Steuerung ist auf jedem Gerät deaktiviert, bis Sie sie auf der gewählten Stufe einschalten. Jeder KI-Client muss in einem angemeldeten Browser genehmigt werden. Bis zu acht KI-Geräte können einen Computer gleichzeitig nutzen. Im Browser können Sie eine KI-Sitzung anhalten oder beenden. Im Host-Panel lässt sich eine einzelne trennen oder die gesamte KI-Steuerung beenden. Jeder Computer protokolliert, welche Tools die KI-Clients aufrufen und mit welchem Ergebnis.

<a name="do-i-need-a-domain-or-a-public-server"></a>

## Brauche ich eine Domain oder einen öffentlichen Server?

Für ein lokales Netzwerk wählen Sie in Deskway Host unter Windows oder macOS **Lokalen Dienst hier ausführen**. Für den Zugriff über das Internet siehe [Selbst hosten](self-hosting.md#quick-install).

Befinden sich die Geräte in einem gemeinsamen [virtuellen LAN](self-hosting.md#virtual-lan), kann der zu steuernde Computer den lokalen Dienst ohne separaten Server ausführen.

<a name="can-i-connect-when-nobody-is-at-the-computer"></a>

## Kann ich mich verbinden, wenn niemand am Computer sitzt?

Ein registrierter Computer ist unbeaufsichtigt erreichbar, solange er online und der Fernzugriff aktiviert ist. Unter Windows funktioniert der Desktopzugriff auch auf dem Sperrbildschirm, solange das Host-Panel des Benutzers verbunden ist. Unter macOS startet der Host – sofern aktiviert – bei der Anmeldung und ist danach auch auf dem Sperrbildschirm erreichbar. Ein systemd-Dienst unter Linux bietet Terminal- und Dateizugriff und, falls installiert, einen eigenen [virtuellen Desktop](install-host-linux.md#virtual-desktop-optional).

<a name="do-i-need-to-install-an-app-to-connect"></a>

## Muss ich eine App installieren, um mich zu verbinden?

Nein. Öffnen Sie die Serveradresse in einem Browser auf einem Smartphone, Tablet oder Computer. Die Installation als App (PWA) ist optional. Nur die zu steuernden Computer benötigen Deskway Host.

<a name="can-i-control-a-phone-an-emulator-or-a-simulator"></a>

## Kann ich ein Smartphone, einen Emulator oder einen Simulator steuern?

Ja. Schließen Sie das Gerät an einen Computer mit Deskway Host an und schalten Sie es unter **Meine Geräte** ein. Auf einem Android-Smartphone kann auch die Deskway-App laufen, dann braucht es keinen Computer. [Geräte](devices.md)

<a name="where-does-the-data-go"></a>

## Welchen Weg nehmen die Daten?

Bildschirm, Desktopton und Eingaben sind Ende-zu-Ende-verschlüsselt. Sie werden direkt zwischen Browser und Computer übertragen, sofern das Netzwerk es zulässt, andernfalls über das selbst gehostete Relay, das ausschließlich verschlüsselte Daten weiterleitet. Der lokale Modus hat kein Relay und benötigt einen direkten Pfad, auch über ein virtuelles LAN. Solange eine KI die Steuerung hat, gehen Screenshots und Befehlsausgaben an den jeweils genutzten KI-Dienst.

<a name="how-does-deskway-differ-from-rustdesk"></a>

## Worin unterscheidet sich Deskway von RustDesk?

Deskway und RustDesk lassen sich selbst hosten; Chrome Remote Desktop läuft über den Dienst von Google. Deskway hat MCP integriert, mit Zugriffskontrolle für KI und einem Aktivitätsprotokoll. RustDesk zeigt auch den Desktop, den ein Linux-Computer bereits hat. Deskway betreibt unter Linux einen eigenen virtuellen Desktop. [Vollständiger Vergleich](comparison.md)

<a name="does-closing-a-tab-stop-a-command"></a>

## Beendet das Schließen eines Tabs einen Befehl?

Nein. Wenn Sie einen Bereich oder Browsertab schließen, läuft das Terminal auf dem Computer weiter. Öffnen Sie es über die Seitenleiste erneut, um weiterzuarbeiten. Um das Programm zu beenden, wählen Sie **Terminal beenden** und bestätigen. Siehe [Terminals](overview.md#terminal).

<a name="why-does-a-locked-computer-ask-for-a-password"></a>

## Warum verlangt ein gesperrter Computer ein Passwort?

Standardmäßig verlangen Terminal und Dateien bei gesperrtem Computer das Systempasswort des angemeldeten Benutzers. **Zugriff im gesperrten Zustand** in Deskway Host schaltet diese Prüfung unter Windows und macOS ab. Siehe [Sitzungsaufbau](security.md#session-admission).
