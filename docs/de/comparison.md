# Deskway im Vergleich

[English](../comparison.md) · [简体中文](../zh-Hans/comparison.md) · [繁體中文](../zh-Hant/comparison.md) · [日本語](../ja/comparison.md) · Deutsch · [Español](../es/comparison.md) · [Português (Brasil)](../pt-BR/comparison.md)

Diese Seite vergleicht Deskway, RustDesk und Chrome Remote Desktop auf Grundlage der öffentlichen Dokumentation und Repositorys der jeweiligen Projekte, Stand
November 2026. Die Funktionen von Deskway beschreibt der [Überblick über Deskway](overview.md); die Quellen zu RustDesk und Chrome Remote Desktop finden Sie unten. Ist hier etwas
veraltet oder falsch, eröffnen Sie bitte ein Issue mit einem Link zur Quelle.

| | Deskway | RustDesk | Chrome Remote Desktop |
|---|---|---|---|
| KI-Steuerung über MCP | Integriert | Community-Projekte; integrierte Unterstützung in einem noch nicht gemergten Upstream-Pull-Request vorgeschlagen [1](#source-1) [2](#source-2) | Nein [6](#source-6) |
| Zugriffskontrolle für KI | Jeden KI-Client genehmigen, dann pro Gerät auf einer von drei Stufen zulassen | Im selben, nicht gemergten Pull Request vorgeschlagen; Community-Projekte bieten höchstens Token-Anmeldung oder Bestätigung pro Tool [2](#source-2) [3](#source-3) | Nein [6](#source-6) |
| Mensch und KI auf einem Computer | Getrennte Sitzungen zur selben Zeit | Im nicht gemergten Pull Request vorgeschlagen: Eine Person sieht zu und kann übernehmen [2](#source-2) | Nein [6](#source-6) |
| Protokoll der KI-Aktionen | Jeder Tool-Aufruf wird auf dem Computer protokolliert | Nein; Audit-Protokolle von Server Pro erfassen Verbindungen [4](#source-4) | Nein [6](#source-6) |
| Signalisierung und Relay | Ihr Server: Direktverbindung oder sein integriertes TURN-Relay | Standardmäßig öffentliche Server oder selbst gehostete ID- und Relay-Server [5](#source-5) | Dienst von Google [7](#source-7) |
| Web-Client | Von Ihrem Server bereitgestellt | Selbst gehosteter Web-Client in Server-Pro-Tarifen ab einer bestimmten Größe [4](#source-4) | Von Google unter remotedesktop.google.com bereitgestellt [6](#source-6) |
| Konten | Auf Ihrem Server verwaltet | Geräte-ID und Passwort; Benutzerkonten, OIDC-Single-Sign-on und LDAP in Server Pro [4](#source-4) | Google-Konto [7](#source-7) |
| Steuerndes Gerät | Desktop- und Mobilbrowser | Desktop-, Mobil- und Web-Clients [5](#source-5) | Webbrowser auf einem Computer, mobile Apps [6](#source-6) |
| Gesteuerte Geräte | Windows, macOS, Linux (Terminal, Dateien und KI-Tools, optional ein virtueller Desktop); Android, iPhone, iPad und deren Emulatoren und Simulatoren über einen Computer; Android mit der Deskway-App | Windows, macOS, Linux, Android [5](#source-5) | Windows, macOS, Linux [6](#source-6) |

„Nein“ bei Chrome Remote Desktop in den KI-Zeilen bedeutet, dass die Dokumentation keine solche Funktion beschreibt.

<a name="sources"></a>

## Quellen

1. <a name="source-1"></a>Community-MCP-Projekte für RustDesk, zum Beispiel
   [YaoxinCS/RustdeskMCP](https://github.com/YaoxinCS/RustdeskMCP),
   [sandraschi/rustdesk-mcp](https://github.com/sandraschi/rustdesk-mcp) und
   [Cocos666a/rustdesk-mcp](https://github.com/Cocos666a/rustdesk-mcp).
2. <a name="source-2"></a>RustDesk-Pull-Request [#16470](https://github.com/rustdesk/rustdesk/pull/16470), „built-in MCP
   server so AI agents can control remote sessions“ (offen), hervorgegangen aus der Diskussion
   [#16246](https://github.com/rustdesk/rustdesk/discussions/16246).
3. <a name="source-3"></a>Die READMEs der Community-Projekte aus [1](#source-1).
4. <a name="source-4"></a>[RustDesk-Preise und FAQ zu Server Pro](https://rustdesk.com/pricing/).
5. <a name="source-5"></a>RustDesk-Dokumentation: [Client](https://rustdesk.com/docs/en/client/) und
   [Self-Hosting](https://rustdesk.com/docs/en/self-host/).
6. <a name="source-6"></a>Hilfe zu Chrome Remote Desktop:
   [Mit Chrome Remote Desktop auf einen anderen Computer zugreifen](https://support.google.com/chrome/answer/1649523).
7. <a name="source-7"></a>Hilfe zu Chrome Enterprise:
   [Chrome Remote Desktop für Administratoren](https://support.google.com/chrome/a/answer/2799701).
