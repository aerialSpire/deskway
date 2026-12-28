<p align="center"><img src="docs/images/logo.png" width="96" alt="Deyrion-Logo"></p>

<h1 align="center">Deyrion</h1>

<p align="center"><b>Jedes Gerät nutzen – mühelos, von überall.</b></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-Hans.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <b>Deutsch</b> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a></p>

<p align="center">
  <a href="https://github.com/aerialSpire/deyrion/releases/latest"><img src="https://img.shields.io/github/v/release/aerialSpire/deyrion" alt="Neuestes Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows | macOS | Linux">
</p>

Deyrion ist eine quelloffene, selbst gehostete Lösung für die Fernsteuerung mit integriertem MCP. In einem unterstützten Browser öffnen Sie einen Remotedesktop unter Windows oder macOS und greifen unter Windows, macOS und Linux auf Terminal und Dateien zu. Smartphones, Tablets, Emulatoren und Simulatoren an einem Computer öffnen sich genauso. KI-Clients wie Claude Code, Codex und ChatGPT verbinden sich über MCP.

Deskway heißt jetzt Deyrion. Der Befehl `deskway`, die Dateinamen der Downloads und die Datenverzeichnisse bleiben gleich.

<p align="center"><img src="docs/images/workspace-de.png" width="860" alt="Links der Remotedesktop, rechts übereinander Terminal und Projektdateien"></p>

## Anwendungsfälle

**Plattformübergreifend bauen und testen**

> Stelle den Code auf dem Entwicklungsrechner im Büro fertig, führe die vollständigen Tests unter Windows und auf dem Mac mit Screenshots aus und veröffentliche das Ganze dann auf dem Linux-Testserver.

<p align="center"><img src="docs/images/use-case-build-en.png" width="760" alt="Plattformübergreifend bauen und testen"></p>

Auf dem Entwicklungsrechner gebaut, unter Windows und auf dem Mac mit Screenshots getestet, auf dem Linux-Testserver veröffentlicht.

**Dateien über mehrere Computer hinweg**

> Sammle die Recherchedateien dieses Monats von den Desktops all meiner Computer auf diesem hier.

<p align="center"><img src="docs/images/use-case-files-en.png" width="760" alt="Dateien über mehrere Computer hinweg"></p>

Die Dateien dieses Monats auf jedem Desktop gefunden, hierher kopiert und geprüft.

**Übergabe zwischen KI und Mensch**

> Installiere die neue Version unter Windows und schick mir einen Screenshot, wenn du fertig bist.

<p align="center"><img src="docs/images/use-case-handoff-en.png" width="760" alt="Übergabe zwischen KI und Mensch"></p>

Die KI installiert sie und liefert einen Screenshot. Anschließend öffnet sich der Remotedesktop auf einem Smartphone für die Prüfung von Hand.

**Fehlersuche und Betrieb aus der Ferne**

> Prüfe jeden Morgen die Fehlerprotokolle und den Dienststatus des Testclusters und schreibe einen Prüfbericht.

<p align="center"><img src="docs/images/use-case-operations-en.png" width="760" alt="Fehlersuche und Betrieb aus der Ferne"></p>

Dienststatus, Ressourcenauslastung und Fehlerprotokolle auf jedem Server geprüft und in einem Bericht zusammengefasst. Die Zeitplanung übernimmt der KI-Client.

Funktioniert mit Claude Code, Codex, ChatGPT und anderen MCP-Clients.

## Highlights

- **Fernsteuerung für KI.** Verbinden Sie KI-Clients über MCP. Bis zu acht KI-Geräte können parallel zu Ihnen an einem Computer arbeiten.
- **Arbeiten aus der Ferne.** Öffnen Sie Desktop, Terminal oder Dateien im Browser – auf dem Smartphone, Tablet oder Computer.
- **Plattformübergreifende Hosts.** Windows und macOS bieten volle Desktop-Steuerung. Linux bietet Terminal, Dateien und KI-Tools, optional mit einem virtuellen Desktop. Angemeldete Browser können sich mit Hosts verbinden, die online sind und Fernzugriff zulassen.
- **Smartphones und Simulatoren.** Ein Computer bringt die Android-Geräte, iPhones, iPads, Emulatoren und Simulatoren mit, die er erreicht. Auf einem Android-Smartphone kann auch die Deyrion-App laufen. [Geräte](docs/de/devices.md)
- **Selbst hosten und Zugriff kontrollieren.** Konten, Web-App und Relay laufen auf einem selbst gehosteten Server. Computer und Browser melden sich mit dem Kontopasswort an. KI-Zugriff wird pro Gerät auf einer von drei Stufen freigegeben, und KI-Aktivität wird protokolliert.

## Schnellstart

1. **Server einrichten.** Für den Zugriff über das Internet lassen Sie die Domain auf die öffentliche IPv4-Adresse eines Debian- oder Ubuntu-Servers mit systemd verweisen, öffnen die erforderlichen Ports, ersetzen im folgenden Befehl die Beispieldomain und führen ihn aus. [Öffentliche Einrichtung](docs/de/self-hosting.md#quick-install)

   ```sh
   releases=https://github.com/aerialSpire/deyrion/releases &&
     page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
     tag=${page##*/} &&
     installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
     printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
   ```

   Für den Zugriff im lokalen Netzwerk wählen Sie in Deyrion Host unter Windows oder macOS **Lokalen Dienst hier ausführen**. [Lokaler Modus](docs/de/self-hosting.md#local-mode)

   Sind die Computer bereits im selben virtuellen LAN, führen Sie den lokalen Dienst auf dem Computer aus, der gesteuert werden soll. [Virtuelles LAN](docs/de/self-hosting.md#virtual-lan)

2. **Deyrion Host installieren** – auf jedem Computer, den Sie nutzen möchten. Laden Sie das Paket unter [Releases](https://github.com/aerialSpire/deyrion/releases) herunter und melden Sie sich auf dem Computer an. [Windows](docs/de/install-host-windows.md) · [macOS](docs/de/install-host-macos.md) · [Linux](docs/de/install-host-linux.md)

   Wenn Ihnen jemand ein Konto bereitstellt und Sie bittet, Deyrion zu installieren – insbesondere, um eine Rückerstattung zu erhalten oder ein Konto zu entsperren –, installieren Sie es nicht. Es handelt sich sehr wahrscheinlich um Betrug. [Missbrauch melden](SECURITY.md#reporting-abuse)
3. **Verbinden.** Öffnen Sie die Serveradresse im Browser und melden Sie sich an, oder verbinden Sie einen KI-Client über MCP. [Zugriff per Browser](docs/de/overview.md#remote-control) · [Lokaler KI-Client](docs/de/ai-clients.md#connect-an-ai-client-with-a-local-install) · [Remote-KI-App](docs/de/ai-clients.md#connect-a-remote-application)

## Dokumentation

| Anleitung | Inhalt |
|---|---|
| [Überblick](docs/de/overview.md) | Komponenten, Funktionen und unterstützte Plattformen. |
| [Selbst hosten](docs/de/self-hosting.md) | Öffentliche und lokale Einrichtung, Docker, Relay-Knoten und Upgrades. |
| [Host unter Windows](docs/de/install-host-windows.md) | Systemdienst installieren und auf dem Computer anmelden. |
| [Host unter macOS](docs/de/install-host-macos.md) | App installieren und macOS-Berechtigungen erteilen. |
| [Host unter Linux](docs/de/install-host-linux.md) | Einen Host ohne Desktop registrieren und mit systemd betreiben. |
| [KI-Clients](docs/de/ai-clients.md) | Einen lokalen MCP-Client oder eine Remote-Anwendung verbinden. |
| [Geräte](docs/de/devices.md) | Smartphones, Tablets, Emulatoren und Simulatoren einschalten, Zugriff festlegen und zwei Einträge verknüpfen. |
| [Regeln für den Terminalstatus](docs/de/terminal-status-rules.md) | Terminalstatus erkennen und Meldungen per Web Push und Webhook einrichten. |
| [Konten](docs/de/accounts.md) | Mitglieder einladen, Anmeldungen verwalten und den Zugang wiederherstellen. |
| [Ressourcenbedarf des Hosts](docs/de/host-resources.md) | Gemessener Arbeitsspeicher- und CPU-Bedarf unter Windows, macOS und Linux. |
| [Häufige Fragen](docs/de/faq.md) | Kosten, KI-Clients, Zugriffskontrolle und Datenfluss. |
| [Sicherheit](docs/de/security.md) | Computerschlüssel, Sitzungsverschlüsselung und Zugriffskontrollen. |
| [Vergleich](docs/de/comparison.md) | Deyrion, RustDesk und Chrome Remote Desktop im Vergleich. |

[Übersicht der Dokumentation](docs/de/README.md)

## Im Vergleich

Deyrion bringt MCP von Haus aus mit, und der selbst gehostete Server stellt die Web-App bereit. RustDesk bietet selbst gehostete Signalisierungs- und Relay-Server, Chrome Remote Desktop nutzt den Dienst von Google. [Vollständiger Vergleich](docs/de/comparison.md)

## Mitwirken und Sicherheit

Informationen zu Builds, Tests und Releases finden Sie unter [Mitwirken](CONTRIBUTING.md) und [Entwicklung](docs/development.md). Melden Sie Sicherheitslücken vertraulich gemäß [SECURITY.md](SECURITY.md).

Diskussionen zum Projekt finden in [GitHub Discussions](https://github.com/aerialSpire/deyrion/discussions) statt.

## Lizenz

Deyrion steht unter der [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Wer eine geänderte Version über ein Netzwerk für andere betreibt, muss diesen Nutzern den Quellcode anbieten.

Angaben zu jedem Downloadkanal finden Sie unter [Release-Quellcode und Lizenzen](docs/release-licenses.md).

Beide Terminals enthalten die Schriftart Maple Mono NL unter der SIL Open Font License 1.1. [Details zur mitgelieferten Schriftart](web/static/vendor/README.md#maple-mono)

### Zusätzliche Erlaubnis für den WebView2 Loader

Als zusätzliche Erlaubnis gemäß Abschnitt 7 der GNU Affero General Public License, Version 3, darf
Deyrion mit dem unveränderten Microsoft WebView2 Loader aus dem offiziellen Microsoft WebView2 SDK
gelinkt werden. Das daraus entstehende Werk darf verbreitet werden, ohne den Quellcode des Loaders in
den korrespondierenden Quelltext aufzunehmen. Die Quellcode-Anforderungen der AGPL gelten weiterhin
für den übrigen Teil des erfassten Werks. Der Loader unterliegt weiterhin seiner eigenen Lizenz.
