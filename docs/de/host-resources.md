# Ressourcenbedarf des Hosts

[English](../host-resources.md) · [简体中文](../zh-Hans/host-resources.md) · [繁體中文](../zh-Hant/host-resources.md) · [日本語](../ja/host-resources.md) · Deutsch · [Español](../es/host-resources.md) · [Português (Brasil)](../pt-BR/host-resources.md)

So viel CPU und Arbeitsspeicher beansprucht der Host auf jedem System – gemessen am 27.11.2026 mit Commit `c3c6867` (Release-Builds).
Gemessen wurde nur der Host: Server und Browser liefen daneben und sind nicht
eingerechnet. Den virtuellen Linux-Desktop und die [Geräte an einem Computer](devices.md) gab es damals noch nicht.
Sie sind in den Werten nicht enthalten.

<a name="how-it-was-measured"></a>

## Messmethode

Jeder Host lief im Vordergrund mit eigenem Profil und eigenem Benutzerverzeichnis, registriert bei einem
Server auf demselben Computer. Ein Headless-Chrome auf einem Windows-Computer steuerte eine Sitzung
durch feste Phasen:

1. online und im Leerlauf, 60 s;
2. Desktop mit **Schärfer** (2 angeforderte Bilder pro Sekunde), 60 s, dann **Flüssiger** (24), 60 s, in einem
   Fenster mit 1440 × 900 Pixeln; der Bildschirminhalt selbst war weitgehend unbewegt;
3. 30 s Leerlauf nach Verlassen des Desktops;
4. das Terminal gibt 400.000 Zeilen so schnell aus, wie die Shell es erlaubt, danach 20 s Leerlauf;
5. Dateien: Hochladen einer 32-MiB-Datei, anschließend Herunterladen (SHA-256 beim Eintreffen geprüft);
6. 60 s Leerlauf nach dem Verlassen.

Einmal pro Sekunde las ein Sampler den Arbeitsspeicher und die gesamte CPU-Zeit des Hosts aus. Die CPU-Last ist in Prozent eines
Kerns angegeben, gemittelt über die jeweilige Phase. Unter Windows sind die Werte die Summe aller Host-Prozesse (des
Netzwerkprozesses, des Desktop-Agenten und des Datei-Workers); unter macOS und Linux läuft ein einziger Prozess.

| | Windows | macOS | Linux |
|---|---|---|---|
| Computer | Windows 11, AMD-GPU (Hardware-H.264) | Mac mini, Apple M1, 16 GB, macOS 27 | WSL 2 Ubuntu 24.04 auf dem Windows-Computer |
| Speicherkennzahl | Working Set (private Bytes) | Resident (physischer Speicherbedarf) | Resident |

<a name="results"></a>

## Ergebnisse

| Phase | Windows | macOS | Linux (ohne Desktop) |
|---|---|---|---|
| Leerlauf, online | 43 MB (12 MB), 0,8 % | 74 MB (15 MB), 0,4 % | 8 MB, 0,2 % |
| Desktop, scharf | 172 MB (140 MB), 18 % | 88 MB (22 MB), 6 % | — |
| Desktop, flüssig | 177 MB (145 MB), 23 % | 89 MB (22 MB), 6 % | — |
| Nach dem Desktop | 69 MB (24 MB), 0,3 % | 91 MB (17 MB), 1,6 % | — |
| Terminal, hohe Ausgabelast | 51 MB (13 MB), 17 % | 92 MB (17 MB), 7 % | 15 MB, 27 % (Spitzen über 100 %) |
| Hochladen 32 MiB | 58 MB (11 MB), 22 % | 92 MB (17 MB), 42 % | 14 MB, 48 % |
| Herunterladen 32 MiB | 46 MB (10 MB), 20 % | 92 MB (17 MB), 23 % | 14 MB, 40 % |
| Leerlauf danach | 55 MB (15 MB), 0,9 % | 92 MB (17 MB), 0,4 % | 14 MB, 0,2 % |

Nach der Desktopphase sank der Speicherbedarf. Der Speicherbedarf im Leerlauf am Ende des Durchlaufs lag auf allen drei Hosts über dem anfänglichen Leerlaufwert.
Die Terminalphase misst, wie schnell die jeweilige Shell ausgibt: PowerShell benötigte für die 400.000 Zeilen 109 s, zsh 23 s und bash 30 s.

<a name="known"></a>
<a name="measurement-limits"></a>

## Grenzen der Messung

- Übertragungszeiten sind nicht enthalten: Sie hängen vom Netzwerkpfad zwischen Browser und
  Computer ab, nicht vom Host.
- Die Desktopwerte gelten für einen unbewegten Bildschirm; ein sich änderndes Bild ist aufwendiger zu kodieren.
- Unter macOS lief ein zweiter, installierter Host auf demselben Mac; er ist nicht berücksichtigt.
