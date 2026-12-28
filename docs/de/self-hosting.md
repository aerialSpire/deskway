# Den Deyrion-Server selbst hosten

[English](../self-hosting.md) · [简体中文](../zh-Hans/self-hosting.md) · [繁體中文](../zh-Hant/self-hosting.md) · [日本語](../ja/self-hosting.md) · Deutsch · [Español](../es/self-hosting.md) · [Português (Brasil)](../pt-BR/self-hosting.md)

| Bereitstellung | Geeignet für | Wo Deyrion läuft |
|---|---|---|
| [Öffentlicher Server](#quick-install) | Geräte in verschiedenen Netzwerken, ohne virtuelles LAN | Öffentlicher Server mit Domain, per Installationsskript oder Docker |
| [Lokales Netzwerk](#local-mode) | Geräte im selben Heim- oder Büronetzwerk | Lokaler Dienst auf einem Windows- oder macOS-Computer |
| [Virtuelles LAN](#virtual-lan) | Geräte an verschiedenen Standorten, verbunden über ein privates Netzwerk | Derselbe lokale Dienst, ohne separaten Server |

Beide LAN-Varianten verwenden den lokalen Modus und benötigen einen direkten WebRTC-Pfad zwischen Browser und Computer. Anmeldung und Berechtigungen übernimmt weiterhin Deyrion.

<a name="local-mode"></a>

## Lokaler Modus

Betreiben Sie den Server auf einem Computer in Ihrem Heim- oder Büronetzwerk. Der lokale Modus
nutzt direkte Verbindungen innerhalb dieses Netzwerks – ohne Domain, öffentlichen Server, STUN oder TURN.

Öffnen Sie unter Windows und macOS Deyrion Host und wählen Sie **Lokalen Dienst ausführen**. Wählen
Sie **Einrichtung abschließen** und legen Sie im Browser das Administratorpasswort fest. Wählen Sie
in Deyrion Host **Dienstpasswort eingeben**, um diesen Computer anzumelden. **Öffnen** öffnet den Hub
in Ihrem Standardbrowser. Bestätigen Sie die Zertifikatsabfrage des Systems, wenn Sie dazu
aufgefordert werden. Beim Start werden außerdem der automatische Start und das Verhindern des
Ruhezustands aktiviert. **Beenden** und das Ausschalten des Schalters in den Einstellungen öffnen
dieselbe Bestätigung. Das Kontrollkästchen ist standardmäßig deaktiviert, sodass Konto, Computer und
lokale Adresse beim nächsten Start des Diensts weiterhin verfügbar sind. Wählen Sie
**Auch die Daten des lokalen Diensts löschen** und **Beenden und löschen**, um Konten, Computer und
Anmeldungen zu löschen und diesen Host von seinem Hub abzumelden. Ein erneuter Start erfordert dann
eine neue Einrichtung.
Der Host verschiebt den Datenordner, bevor er diese Änderungen anwendet. Schlägt das Verschieben
fehl, bleiben Daten und Einstellungen unverändert. Verbliebene Dateien versucht der Host beim
nächsten Start erneut zu bereinigen.

Auf einem Rechner ohne grafische Oberfläche starten Sie den Server selbst:

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` legt die HTTPS-Adresse fest. `-guide-listen` ist erforderlich und legt die einfache
HTTP-Adresse für die Seite zur Zertifikatseinrichtung fest. Verwenden Sie unterschiedliche Ports.
Setzen Sie beide Listener auf dieselbe private LAN-Adresse, die keine Loopback-Adresse ist, oder
lassen Sie die Adresse vor beiden Ports weg, um auf allen LAN-Schnittstellen zu lauschen. Die
Vorgabe `-listen 127.0.0.1:8080` wird im lokalen Modus abgelehnt.
`-local-name` verwendet standardmäßig den Hostnamen des Computers und akzeptiert bis zu 40
UTF-8-Zeichen. Lassen Sie `-domain`, `-tls-cert`, `-tls-key`, `-public-ip` und `-stun` im lokalen
Modus weg.

Hat der Hub eine private IPv4-Adresse, können Sie im angemeldeten Web-Client mit **Zum Öffnen scannen**
die einfache HTTP-Adresse der Zertifikatsanleitung als QR-Code teilen.

Sie können auch den normalisierten `.local`-Hostnamen öffnen, zum Beispiel
`http://sean-asus.local:18498/` für einen Computer namens `SEAN_ASUS`. Bei der Normalisierung werden
ASCII-Buchstaben in Kleinbuchstaben umgewandelt und Folgen nicht unterstützter Zeichen durch einen
Bindestrich ersetzt. Ebenso können Sie die LAN-IP des Servers mit demselben Port verwenden.
mDNS antwortet mit den aktuellen Adressen der Schnittstellen, denen es beim Start beigetreten ist.
Starten Sie den Server neu, um auf einer neuen Schnittstelle bekannt gegeben zu werden.

Vergleichen Sie den CA-Fingerabdruck, den die Anleitung anzeigt, mit dem im Startprotokoll auf dem
Hub-Computer selbst. Prüfen Sie vor der Installation, ob das heruntergeladene Stammzertifikat
denselben SHA-256-Fingerabdruck hat. Für das DER-Zertifikat können Sie
`openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256` verwenden. Installieren Sie
das Zertifikat wie in der Anleitung beschrieben und wählen Sie dann **Weiter**. Haben Sie die
Anleitung über die LAN-IP geöffnet, wechselt der Browser zu dieser IP auf dem HTTPS-Port – auch wenn
mDNS nicht verfügbar ist. Der Browser verifiziert die HTTPS-Adresse anhand der CA des Hubs. LAN-IP,
`.local`-Name und HTTPS-`localhost` verwenden für die Anmeldung dieselbe Hub-Identität. Sichern Sie
`local-ca/` zusammen mit der Statusdatei, wenn Sie den Server sichern, damit die Geräte ihm
weiterhin vertrauen.

Verwenden Sie im Hub-Panel **Einrichtung abschließen**, um den Administrator anzulegen, und wählen
Sie dann **Dienstpasswort eingeben**, um den Computer zu registrieren. **Öffnen** öffnet die
gewöhnliche Anmeldeseite im Browser.

Um den Computer über das Deyrion-Host-Panel anzumelden, wählen Sie den lokalen Server unter
**In diesem Netzwerk gefunden**. Das Panel trägt die vollständige Adresse in **Serveradresse** ein und
wählt ein einzelnes Ergebnis automatisch aus.
Um die Adresse selbst einzugeben, verwenden Sie `https://sean-asus.local:18499#ca=<64 hex digits>`
mit dem Fingerabdruck aus dem Startprotokoll des Hubs. Fügen Sie die Adresse in **Serveradresse** ein
oder übergeben Sie sie an `deskway-host enroll --server` und geben Sie dann am Computer das
Kontopasswort ein. Um einen KI-Client anzumelden, führen Sie `deskway login '<address>' --user me`
aus und geben seinen Code bei der Genehmigung in einem angemeldeten Browser ein.

Host und CLI verifizieren das festgelegte Stammzertifikat und behalten es für ihre eigenen
Verbindungen. Betreibt der Host den lokalen Dienst unter Windows oder macOS selbst, kann er dessen
Stammzertifikat zusätzlich dem Zertifikatspeicher der Browser hinzufügen. Genehmigen Sie die
Systemabfrage, wenn Sie den Einrichtungs- oder Kontolink öffnen. Beim Abmelden entfernt der Host das
von ihm hinzugefügte Stammzertifikat. Um einen anderen lokalen Server im Browser zu öffnen, folgen Sie
der Zertifikatsanleitung dieses Servers.

<a name="virtual-lan"></a>

## Virtuelles LAN

Um unterwegs vom Smartphone auf einen Computer zuzugreifen, führen Sie den lokalen Dienst auf dem Windows- oder macOS-Computer aus, der gesteuert werden soll, und verbinden beide Geräte mit demselben virtuellen Netzwerk. Einen separaten Deyrion-Server oder eine öffentliche Domain benötigen Sie nicht. Halten Sie diesen Computer und seinen Client für das virtuelle Netzwerk online.

Der lokale Modus akzeptiert eine Verbindung nur, wenn ihre beiden Adressen privat sind: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, Link-Local-Adressen oder IPv6-Unique-Local-Adressen. Wählen Sie daraus einen Adressbereich für das virtuelle Netzwerk, der sich nicht mit den bestehenden Netzwerken überschneidet.

Die [standardmäßigen IPv4-Adressen von Tailscale](https://tailscale.com/docs/concepts/tailscale-ip-addresses) liegen im [Shared Address Space](https://www.rfc-editor.org/rfc/rfc6598) 100.64.0.0/10. Weder der lokale Listener noch das lokale Zwischenzertifikat lassen diesen Bereich zu.

1. Verbinden Sie beide Geräte mit einem privaten Netzwerk wie [ZeroTier](https://docs.zerotier.com/start/).
2. Starten Sie den lokalen Dienst, legen Sie das Administratorpasswort fest und melden Sie den Host an, wie unter [Lokaler Modus](#local-mode) beschrieben. Beschränken Sie den Zugriff auf die Zertifikatsanleitung und den HTTPS-Dienst auf vertrauenswürdige Geräte. Lassen Sie UDP zwischen den Gegenstellen über das virtuelle Netzwerk zu. Eine öffentliche Portweiterleitung ist nicht nötig.
3. Öffnen Sie die Zertifikatsanleitung über die virtuelle IP des Computers und den Port der Anleitung. Erkennung, `.local`-Namen und QR-Codes verweisen möglicherweise auf eine andere Adresse.
4. Vergleichen Sie vor der Installation des Zertifikats den CA-Fingerabdruck mit dem auf dem Computer. Wechseln Sie zu HTTPS, melden Sie sich an und führen Sie einen Befehl in einem Terminal aus. Um den Fernzugriff zu prüfen, deaktivieren Sie auf dem Smartphone das WLAN und verbinden sich über mobile Daten.

**Angemeldet, aber keine Verbindung?** Dass die Website erreichbar ist, zeigt nur, dass der Dienst erreichbar ist. Im lokalen Modus gibt es kein TURN-Relay, daher benötigen Browser und Host einen direkten WebRTC-Pfad über das virtuelle Netzwerk. Prüfen Sie Routen, Zugriffsregeln zwischen den Gegenstellen und Firewalls. Ist kein direkter Pfad möglich, verwenden Sie einen [öffentlichen Server](#quick-install).

<a name="quick-install"></a>

## Schnellinstallation

Richten Sie unter Debian oder Ubuntu mit systemd den DNS-A-Eintrag Ihrer Domain auf die öffentliche
IPv4-Adresse des Servers und [öffnen Sie die Firewall-Ports](#open-the-firewall). Sind `curl` und
`ca-certificates` installiert, führen Sie Folgendes mit Ihrer eigenen Domain auf dem Server aus.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

Das Installationsskript ermittelt für TURN die öffentliche IPv4-Adresse der Domain per DNS,
verifiziert das Release-Archiv und prüft, ob der installierte Dienst läuft. Steht die Einrichtung
noch aus, gibt es einen einmaligen Administratorlink aus. Öffnen Sie ihn innerhalb einer Stunde und
folgen Sie [Erste Anmeldung](#7-first-sign-in-and-adding-people). Um ein bestimmtes Release zu wählen, ersetzen Sie `"$tag"` nach `--version` durch dessen Tag. Um aus dem Quellcode zu erstellen oder die Installation anzupassen,
nutzen Sie die [manuelle Installation](#install-by-hand). Wie sich Anwendungen direkt mit der
MCP-Adresse Ihres Servers verbinden können, beschreibt [Remote-MCP](#remote-mcp).

Die Beispiele verwenden die folgenden Werte. Ersetzen Sie sie durch Ihre eigenen:

| Beispiel | Bedeutung |
|---|---|
| `desk.example.net` | Ihre Domain |
| `203.0.113.10` | Die öffentliche IPv4-Adresse des Servers |
| `me` | Der Anmeldename des ersten Kontos (Administrator) |

<a name="1-what-you-need"></a>

## 1. Voraussetzungen

- Ein Linux-Server mit systemd und einer öffentlichen IPv4-Adresse. Die folgenden Befehle gelten
  für Debian 12 oder Ubuntu 22.04 und neuer, auf x86-64 (`amd64`) oder ARM64 (`arm64`). 1 vCPU und
  512 MB RAM genügen für einige Personen. Die für das TURN-Relay verfügbare Bandbreite ist wichtiger
  als die CPU.
- Ein Domainname mit einem DNS-`A`-Eintrag, der auf diese Adresse verweist.
- TCP-Port 443, direkt auf dem Server erreichbar (nicht über einen Load Balancer oder einen anderen
  Proxy), damit der Server sein Let's-Encrypt-Zertifikat selbst beziehen kann. Läuft auf Port 443
  bereits ein Webserver, lesen Sie [Hinter einem Reverse Proxy](#behind-a-reverse-proxy).
- `sudo`-Zugriff.

<a name="open-the-firewall"></a>

### Firewall öffnen

Lassen Sie diese eingehenden Ports in der Firewall Ihres Anbieters (Sicherheitsgruppe) und, falls
aktiviert, in der Firewall des Servers selbst zu:

| Ports | Verwendung |
|---|---|
| TCP 443 | HTTPS, Signalisierung, Zertifikatsausstellung |
| TCP und UDP 3478 | STUN und TURN |
| UDP 49160–49359 | TURN-Relay-Datenverkehr |

Mit `ufw`:

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

Öffnen Sie nach der Anmeldung als Administrator **Relays** und wählen Sie **Prüfen**. Für das
Haupt-Relay und jeden Online-Knoten meldet die Prüfung, ob jeder Listener erreichbar ist und welcher
Port andernfalls zu öffnen ist. Antwortet mindestens ein Listener, meldet die Prüfung außerdem, ob
dieser Browser Datenverkehr über das Relay übertragen konnte. Ist das nicht der Fall, öffnen Sie den
UDP-Listener-Port und den UDP-Relay-Portbereich des Relays. Ein Netzwerk, das UDP für diesen Browser
blockiert, führt zum selben Ergebnis.

`getent -s dns ahostsv4 desk.example.net.` sollte die öffentliche IPv4-Adresse des Servers anzeigen.

<a name="install-by-hand"></a>

## Manuelle Installation

<a name="2-download-the-server"></a>

### 2. Server herunterladen

Laden Sie das Archiv für Ihre Architektur herunter und verifizieren Sie es vor dem Entpacken.

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.3.0   # das auszuführende Release; siehe https://github.com/aerialSpire/deyrion/releases
arch=$(dpkg --print-architecture)   # amd64 oder arm64
base="https://github.com/aerialSpire/deyrion/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

Achten Sie vor dem Entpacken auf `OK` neben dem Archivnamen. Fahren Sie mit Schritt 4 fort.

Um den Server stattdessen in einem Container zu betreiben, lesen Sie [Betrieb mit Docker](#running-in-docker).

<a name="3-or-build-the-server-from-source"></a>

### 3. Oder den Server aus dem Quellcode erstellen

Haben Sie bereits ein Release heruntergeladen, fahren Sie mit Schritt 4 fort. Um aus dem Quellcode
zu erstellen, installieren Sie Git und [Go 1.26 oder neuer](https://go.dev/dl/).

`go version` sollte `go1.26` oder neuer ausgeben. Erstellen Sie dann den Server und stellen Sie
dieselben Dateien zusammen, die ein Release enthält:

```sh
git clone https://github.com/aerialSpire/deyrion.git deskway
cd deskway
git checkout v0.3.0   # das gewünschte Release; weglassen, um den aktuellen Stand von main zu erstellen
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

Der Web-Client ist in die Binärdatei eingebettet; es muss also nichts weiter bereitgestellt werden.
Sie können auch auf einem anderen Computer erstellen und die Binärdatei hinüberkopieren. Go
kompiliert ohne zusätzliche Werkzeuge für andere Plattformen, das funktioniert also auch unter
Windows oder macOS:

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

<a name="4-install-the-server-and-prepare-its-state-directory"></a>

### 4. Server installieren und Statusverzeichnis vorbereiten

Installieren Sie aus dem Ordner mit `deskway-server` die Binärdatei und legen Sie den Systembenutzer
und das Statusverzeichnis an.

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

Nach dem Start des Diensts legen Sie den Administrator in [Schritt 7](#7-first-sign-in-and-adding-people) an.

<a name="5-ai-client-programs"></a>

### 5. KI-Client-Programme

Das Linux-Release-Archiv enthält die KI-Programme für Windows x64, macOS und Linux.
Installationsskript und Docker-Image legen sie unter `/usr/local/share/deskway/clients/` ab. Bei
einer manuellen Installation kopieren Sie den Ordner `clients/` aus dem Archiv dorthin. Der Server
findet ihn unter `../share/deskway/clients` relativ zur tatsächlichen ausführbaren Datei und liefert
ihn direkt vom Datenträger aus.

Eigene oder selbst erstellte Dateien können Sie direkt in `/var/lib/deskway/clients` ablegen, dem
Ordner `clients` neben der Statusdatei. Die Option `-clients` ändert diesen Speicherort. Dateien mit
genau diesen Namen haben Vorrang vor den mitgelieferten Dateien:

| Dateiname | Für |
|---|---|
| `deskway-windows-x64.exe` | Windows auf x64 |
| `deskway-windows-arm64.exe` | Windows auf ARM (selbst erstellen, siehe unten) |
| `deskway-macos-arm64` | macOS auf Apple Silicon |
| `deskway-macos-x64` | macOS auf Intel |
| `deskway-linux-x64` | Linux auf x64 |
| `deskway-linux-arm64` | Linux auf ARM64 |

Für eine Offline-Installation aus einem Release verwenden Sie die passenden Release-Assets. Um die
Programme selbst zu erstellen, führen Sie unter Windows `scripts\build-ai-clients.ps1 <folder>` aus.
Das Skript erstellt das x64-Programm und zusätzlich das ARM64-Programm, wenn das Rust-Ziel
`aarch64-pc-windows-msvc` installiert ist. `scripts/build-ai-clients.sh <folder>` erstellt auf einem
Mac beide macOS-Programme und unter Linux das Programm für die Architektur des Rechners. Um unter
Debian oder Ubuntu zu erstellen, installieren Sie `libssl-dev` und `pkg-config`. Kopieren Sie die
Ergebnisse mit den oben genannten Namen nach `/var/lib/deskway/clients`.

Der Server liest die Ordner bei jeder Anfrage.

Unter **KI-Client hinzufügen** listet **Lokale Installation** die Programme auf, die der Server lesen
kann. Fehlt ein Programm, prüfen Sie Dateinamen und Berechtigungen.

<a name="6-start-the-service"></a>

### 6. Dienst starten

Der Ordner aus Schritt 2 oder 3 enthält eine gehärtete systemd-Unit-Vorlage, `deskway.service`.
Tragen Sie in diesem Ordner Ihre Domain und IP-Adresse ein und installieren Sie die Unit:

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

Die Unit führt den Server als Benutzer `deskway` auf Port 443 aus. `-domain` bezieht automatisch ein
Let's-Encrypt-Zertifikat und speichert es in `/var/lib/deskway/certs` zwischen; `-public-ip`
aktiviert das integrierte TURN-Relay.
Ist beides aktiviert, überträgt TCP 443 zusätzlich TURN über TLS für Netzwerke, die den üblichen
TURN-Port blockieren. Lassen Sie dieselben Firewall-Ports geöffnet.

`sudo systemctl status deskway` sollte `active (running)` anzeigen, und
`sudo journalctl -u deskway -n 20 --no-pager` sollte `TURN relay on port 3478` und
`listening on :443` enthalten. `https://desk.example.net` sollte nun die Anmeldeseite anzeigen. Der
erste Aufruf kann einige Sekunden dauern, während das Zertifikat ausgestellt wird.

<a name="7-first-sign-in-and-adding-people"></a>

## 7. Erste Anmeldung und Personen hinzufügen

Öffnen Sie den einmaligen Link aus dem Installationsskript. Haben Sie manuell installiert oder
benötigen Sie einen neuen Link, führen Sie diesen Befehl als Dienstbenutzer aus, während Deyrion
läuft. So erhält der Dienst Zugriff auf die Link- und Sperrdateien, die der Befehl anlegt.

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

Übergeben Sie in `-url` den öffentlichen HTTPS-Ursprung, einschließlich eines etwaigen
Nicht-Standard-Ports. Verwenden Sie denselben `-data`-Pfad wie der Dienst. Der Link funktioniert
einmal und läuft nach einer Stunde ab. Gibt es noch keinen Administrator, fragt die Seite nach dem
Anmeldenamen (zum Beispiel `me`) und dem Passwort des Administrators. Gibt es bereits einen, setzt
sie das Passwort dieses Kontos zurück. In beiden Fällen meldet sich der Browser anschließend an.

Um jemandem ein Konto zu geben, öffnen Sie das Menü unter Ihrem Namen, wählen **Mitglieder** und
dann **Benutzer erstellen**. Kopieren Sie die Nachricht mit dem Einladungslink und dem Kontonamen und
senden Sie sie vertraulich. Das Mitglied hat sieben Tage Zeit, über den Link ein Passwort
festzulegen und sich anzumelden. Um sich in einem neuen Browser anzumelden, verwenden Sie das
Kontopasswort. Siehe [Konten](accounts.md).

<a name="8-add-your-first-computer"></a>

## 8. Den ersten Computer hinzufügen

Installieren Sie Deyrion Host auf dem Computer, den Sie steuern möchten, und melden Sie ihn mit dem
Konto, dem er gehört, bei `https://desk.example.net` an:

- Windows: [Deyrion Host unter Windows installieren](install-host-windows.md)
- macOS: [Deyrion Host unter macOS installieren](install-host-macos.md)
- Linux: [Deyrion Host unter Linux installieren](install-host-linux.md)

Ein Konto kann höchstens 10 Computer haben.

<a name="9-verify-from-another-network"></a>

## 9. Aus einem anderen Netzwerk prüfen

Deaktivieren Sie auf einem Smartphone das WLAN und öffnen Sie `https://desk.example.net` über mobile Daten. Melden Sie sich mit Ihrem Kontopasswort an. Öffnen Sie den Computer und testen Sie Desktop, Terminal oder Dateien. Die Sitzungssymbolleiste zeigt **Direkt** oder **Relay** an. Eine funktionierende Sitzung mit der Kennzeichnung **Relay** bestätigt, dass sie TURN verwendet. Um die Erreichbarkeit des Relays separat zu testen, öffnen Sie als Administrator **Relays** und wählen **Prüfen**.

<a name="relay-nodes"></a>

## Relay-Knoten

Betreiben Sie Relay-Knoten in Regionen nahe Ihren Computern, um den Weg zu verkürzen, wenn Sitzungen
TURN benötigen. Konten, Signalisierung und Website bleiben auf dem Hauptserver. Ein Relay-Knoten
leitet verschlüsselten Sitzungsverkehr weiter und benötigt eine erreichbare öffentliche
IPv4-Adresse. Nur der Hauptserver benötigt eine Domain und ein HTTPS-Zertifikat. Der Fallback über
TCP 443 bleibt auf dem Hauptserver.

Öffnen Sie auf jedem Knoten die folgenden eingehenden Ports und lassen Sie ausgehendes HTTPS zum
Hauptserver zu.

| Ports | Verwendung |
|---|---|
| TCP und UDP 3478 | STUN und TURN |
| UDP 49160–49359 | TURN-Relay-Datenverkehr |

Legen Sie dieselbe `deskway-server`-Binärdatei auf den Knoten. Melden Sie sich als Administrator per
HTTPS an, öffnen Sie **Relays** über Ihr Kontomenü und wählen Sie **Relay hinzufügen**. Führen Sie den
erzeugten Befehl innerhalb von 10 Minuten auf dem Knoten aus. Jedes Token funktioniert nur einmal.

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

Der Hauptserver kann die Adresse des Relays ableiten, wenn er bei der Beitrittsanfrage eine
öffentliche IPv4-Adresse sieht. Steht der Hauptserver hinter einem Reverse Proxy oder verwendet das
Relay für eingehenden Datenverkehr eine andere Adresse, übergeben Sie `-public-ip` mit der
öffentlichen IPv4-Adresse des Relays. Mit `-turn-port`, `-turn-min-port` und `-turn-max-port` ändern
Sie die Ports; öffnen Sie dann die entsprechenden Ports auf dem Knoten.

Der Knoten speichert seine Identität, sein Geheimnis und das bei der Registrierung erhaltene
Limit pro Konto in einer privaten `relay.json` in `-data` (Standard: `deskway-relay`). Starten Sie ihn
mit demselben Verzeichnis und denselben Port-Einstellungen neu. Nach dem ersten Start können Sie
`-token` weglassen. Um die bekannt gegebene Adresse oder den TURN-Port zu ändern, registrieren Sie
den Knoten erneut mit einem neuen Token und Datenverzeichnis und entfernen den alten Eintrag.

Für systemd verwenden Sie auf dem Knoten die Unit-Vorlage des Hauptservers. Registrieren Sie den
Knoten einmal als Benutzer `deskway` mit `-data /var/lib/deskway`, beenden Sie den
Vordergrundprozess und ersetzen Sie dann die Zeile `ExecStart` der Unit.

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

Behalten Sie eigene Optionen für TURN-Port und -Portbereich in der Unit bei. Unter **Relays** zeigt
**Aktualisieren** den aktuellen Online-Status bzw. den Zeitpunkt der letzten Aktivität an. Jede
Verbindung erhält das Haupt-Relay, sofern eines konfiguriert ist, sowie den Online-Knoten mit der
kürzesten Round-Trip-Zeit vom Computer aus; Browser oder CLI und Computer erhalten dieselben beiden
und sammeln Kandidaten von beiden. Die Verbindung entscheidet, ob sie ein Relay nutzt, und bevorzugt
einen direkten Pfad; bei einer erneuten Verbindung werden die Relays neu zugewiesen. Wenn Sie einen
Knoten entfernen, bietet der Hauptserver ihn nicht mehr an und erneuert seine Anmeldedaten nicht
mehr. Beenden Sie den Prozess auf dem Knoten, um verbliebenen Datenverkehr zu beenden.

<a name="running-in-docker"></a>

## Betrieb mit Docker

Der Server wird außerdem als Container-Image `ghcr.io/aerialspire/deskway-server` für `linux/amd64`
und `linux/arm64` veröffentlicht. Es enthält nur die Server-Binärdatei, läuft als Benutzer ohne
besondere Rechte (UID 65532) und speichert seine Daten in `/data`. Verwenden Sie es anstelle der
Schritte 2 bis 6; die Firewall (Schritt 1) und alles ab Schritt 7 bleiben gleich.

Verwenden Sie das Netzwerk des Hosts. Das TURN-Relay benötigt UDP 3478 und den gesamten Bereich
49160–49359 und muss die tatsächliche öffentliche Adresse des Servers sehen. Zweihundert Ports über
den Docker-Proxy weiterzuleiten, ist langsam und fehleranfällig.

```sh
tag=0.3.0   # die Release-Version ohne führendes „v“
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

Der Container kann Port 443 als Benutzer ohne besondere Rechte binden. `sudo docker logs deskway`
zeigt das Serverprotokoll. Führen Sie den Link-Befehl im laufenden Container aus und öffnen Sie den
Link dann wie in Schritt 7.

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

Das Image enthält die veröffentlichten KI-Clients. Um eine mitgelieferte Datei zu ersetzen, legen
Sie Ihre Datei auf dem Host in `/var/lib/deskway/clients` ab, sodass sie im Container unter
`/data/clients` verfügbar ist. Die Dateien müssen für UID 65532 lesbar sein.

Für ein Upgrade laden Sie die neue Version herunter, beenden dann den Container und sichern seine Daten:

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

Um wieder die mitgelieferte Version eines Programms zu verwenden, verschieben Sie Ihre eigene Datei
aus dem Ordner `clients` des Hosts. Starten Sie den neuen Container mit demselben `docker run`-Befehl
und dem neuen Tag.

<a name="server-options"></a>

## Serveroptionen

Setzen Sie diese Optionen in der Zeile `ExecStart` der Unit.

| Option | Standard | Bedeutung |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | Adresse, auf der gelauscht wird. Verwenden Sie `:443` mit `-domain` oder `-tls-cert` |
| `-data` | `deskway-data/state.json` | Statusdatei. Die Ordner `certs`, `local-ca` und `clients` liegen, sofern verwendet, daneben |
| `-local` | aus | Startet den [lokalen Modus](#local-mode) mit lokaler CA und mDNS-Erkennung |
| `-guide-listen` | | Einfache HTTP-Adresse für die Zertifikatsanleitung im lokalen Modus |
| `-local-name` | Hostname | Im lokalen Modus bekannt gegebener Name, bis zu 40 UTF-8-Zeichen |
| `-domain` | | Bezieht über Port 443 automatisch ein Let's-Encrypt-Zertifikat für diese Domain (Port 80 kann geschlossen bleiben) |
| `-tls-cert`, `-tls-key` | | Verwendet statt `-domain` Ihre eigenen Zertifikats- und Schlüsseldateien |
| `-public-host` | | Öffentlicher Hostname für TURN über TLS mit eigenem Zertifikat, wenn dieses keinen einzelnen konkreten DNS-Namen enthält |
| `-public-ip` | | Öffentliche IPv4-Adresse des Hauptservers. Aktiviert dessen integriertes TURN-Relay |
| `-turn-port` | `3478` | TURN-Port, UDP und TCP |
| `-turn-min-port`, `-turn-max-port` | `49160`, `49359` | Relay-Portbereich. Öffnen Sie denselben Bereich in der Firewall |
| `-relay-account-mbps` | `30` | Bandbreitenanteil jedes Kontos pro Relay, beide Richtungen zusammen. Neue Knoten erhalten diesen Wert beim Beitritt |
| `-stun` | | Kommagetrennte STUN-URLs, die ausgegeben werden, wenn TURN deaktiviert ist |
| `-clients` | `clients` neben der Statusdatei | Ordner mit den KI-Client-Programmen |
| `-remote-mcp` | aus | Erlaubt genehmigten entfernten Anwendungen, sich per HTTPS unter `/mcp` zu verbinden |
| `-mcp-public-url` | wenn möglich aus der HTTPS-Konfiguration abgeleitet | Öffentlicher HTTPS-Ursprung für Remote-MCP, zum Beispiel `https://desk.example.net` |

<a name="remote-mcp"></a>

### Remote-MCP

Remote-MCP ist standardmäßig deaktiviert. Es erfordert einen Linux-Server mit x64 oder ARM64 und
eine öffentliche HTTPS-Adresse. Der veröffentlichte Server-Container kann das erforderliche
KI-Client-Programm nicht ausführen, weil ihm dessen gemeinsam genutzte Bibliotheken fehlen.
Verwenden Sie eine native Linux-Installation.

Ist es deaktiviert, zeigt **Meine Geräte → KI-Client hinzufügen** dennoch **Remoteverbindung** an.
Administratoren sehen die Startoption `-remote-mcp`, Mitglieder einen Hinweis, sich an den
Administrator ihres Servers zu wenden. Im LAN-Modus sehen alle den Hinweis, dass Remote-MCP einen
öffentlichen HTTPS-Server erfordert und im LAN-Modus nicht verfügbar ist.

Remote-MCP verwendet den mitgelieferten KI-Client. Das Programm benötigt glibc 2.35 oder neuer,
OpenSSL 3 (`libssl3` unter Debian 12 und Ubuntu 22.04) und die CA-Zertifikate des Systems. Eine
passende Datei im Clients-Verzeichnis hat Vorrang vor der mitgelieferten. Der Betreiber muss diese
Datei aktuell halten.

- **Mit dem Installationsskript** führen Sie den [Befehl zur Schnellinstallation](#quick-install) mit
  `--remote-mcp` aus. Mit derselben Option und Domain aktivieren Sie es auf einem bestehenden, vom
  Installationsskript verwalteten Server; mit `--no-remote-mcp` deaktivieren Sie es. Ein erneuter
  Aufruf ohne eine dieser Optionen sowie `deskway-server upgrade` behalten die Einstellung bei. Das
  Installationsskript kann nur den ausgelieferten `ExecStart`-Befehl mit seinen ursprünglichen
  Leerzeichen und der optionalen Option `-remote-mcp` umschalten. Für einen angepassten Befehl oder
  ein `ExecStart`-Drop-in verwenden Sie die manuellen Schritte unten.
  Die neue ausführbare Serverdatei prüft das KI-Client-Programm, bevor das Installationsskript MCP
  aktiviert. Startet der Dienst nach dem Umschalten nicht, zeigt das Installationsskript das aktuelle
  Journal an, stellt die vorherige Service-Unit wieder her und startet sie neu.
- **Manuell** fügen Sie der Zeile `ExecStart` der Unit `-remote-mcp` hinzu und führen dann
  `sudo systemctl daemon-reload` und `sudo systemctl restart deskway` aus. Zum Deaktivieren entfernen
  Sie die Option und wiederholen diese beiden Befehle. Um das KI-Client-Programm vorab zu prüfen,
  führen Sie `deskway-server remote-mcp-check -data /var/lib/deskway/state.json` als Dienstbenutzer
  aus. Übergeben Sie das `-clients`-Verzeichnis des Diensts, falls dieser eines festlegt. Die Prüfung
  verwendet die bereits vorhandenen Programme und kann laufen, während der Dienst aktiv ist.

Terminiert ein Reverse Proxy HTTPS oder kann der Server seinen öffentlichen Ursprung nicht aus
Domain oder Zertifikat ableiten, setzen Sie im Serverbefehl `-mcp-public-url https://desk.example.net`.
Leiten Sie `/mcp`, `/.well-known/oauth-*`, `/oauth/` und die üblichen Routen des Web-Clients,
einschließlich `/api/mcp/approval` und `/api/ai/remote`, an Deyrion weiter. Behalten Sie den
`Authorization`-Header und die MCP-Header bei und setzen Sie `X-Forwarded-Proto: https`. Der
KI-Client des Servers muss diesen öffentlichen HTTPS-Ursprung für Anmeldung und Signalisierung
erreichen und verifizieren können.

Der Server (im Ordner `mcp/` neben der Statusdatei) und seine Sicherungen enthalten die
KI-Geräteschlüssel genehmigter entfernter Anwendungen. Wer den Server kontrolliert, kann diese
Schlüssel daher auf Computern mit aktivierter KI-Steuerung verwenden ([Sicherheit](security.md#limits)).
Das Deaktivieren von Remote-MCP nimmt dessen Routen offline und behält die Einträge und Profile der
genehmigten Anwendungen bei. Um alle Anmeldungen zu beenden, wählen Sie unter **Meine Geräte** im
Menü des Eintrags **Remote-App · HTTPS** die Option **Entfernen**.

Öffnen Sie im Web-Client **KI-Client hinzufügen → Remoteverbindung** und klicken Sie auf
**MCP-Adresse kopieren**. Führen Sie aus einem Deyrion-Checkout auf demselben Rechner wie der Browser
den folgenden Befehl mit Node.js 20 oder neuer aus und ersetzen Sie dabei die Adresse durch die
kopierte.

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

Öffnen Sie die ausgegebene Autorisierungs-URL in einem angemeldeten Browser und genehmigen Sie
**Deyrion MCP check**. Die Prüfung meldet Erkennung, Autorisierung, Initialisierung, die Tools und
die für die Anwendung sichtbaren Computer. Mit `--refresh` prüfen Sie die Rotation und die
Zurückweisung des alten Refresh-Tokens. Die Wiederverwendung des alten Tokens macht diese Anmeldung
ungültig. Entfernen Sie anschließend **Deyrion MCP check** unter **Meine Geräte**. Geben Sie dieselbe
HTTPS-Adresse wie unter [KI-Clients](ai-clients.md#connect-a-remote-application) beschrieben an Ihre
Anwendung weiter.

Der Server erlaubt 16 ausstehende Autorisierungen pro Adresse und 256 insgesamt, 32 ungenutzte
Client-Registrierungen pro Adresse und 1.024 Registrierungen insgesamt sowie 32 Freigaben pro Konto.
Eine Registrierung ohne aktive Freigabe läuft nach 24 Stunden ohne Nutzung ab. Der MCP-Endpunkt
erlaubt 240 Anfragen pro Minute je authentifizierter Freigabe bzw. je Adresse für nicht
authentifizierte Aufrufer.

<a name="your-own-certificate"></a>

### Eigenes Zertifikat

Ersetzen Sie in der Unit `-domain @DOMAIN@` durch `-tls-cert /etc/deskway/fullchain.pem -tls-key
/etc/deskway/privkey.pem`. Beide Dateien müssen für den Benutzer `deskway` lesbar sein (zum
Beispiel Besitzer `root`, Gruppe `deskway`, Modus `640`). `ProtectSystem=strict` lässt `/etc`
lesbar. Aktiviert `-public-ip` das Relay, leitet Deyrion den TURN-Hostnamen ab, wenn das Zertifikat
genau einen DNS-Namen ohne Platzhalter enthält. Für ein Zertifikat mit mehreren DNS-Namen oder einem
Platzhalter setzen Sie `-public-host` auf einen konkreten öffentlichen Hostnamen, den das Zertifikat
abdeckt, etwa `desk.example.net` für `*.example.net`. Der Server liest das Zertifikat beim Start ein;
führen Sie daher nach einer Erneuerung `sudo systemctl restart deskway` aus.

<a name="behind-a-reverse-proxy"></a>

### Hinter einem Reverse Proxy

Empfohlen ist, Deyrion direkt auf Port 443 zu betreiben. Nutzt bereits ein anderer Webserver Port 443,
kann Deyrion dahinter laufen – mit folgenden Einschränkungen:

- Der Proxy muss WebSocket-Upgrades durchreichen und `X-Forwarded-Proto: https` setzen.
- Behalten Sie bei Web-Assets die Header `Cache-Control`, `ETag` und `Vary: Accept-Encoding` des
  Ursprungs bei. Dateien unter `/v/<version>/` sind unveränderlich. Einstiegsseite, Manifest, Service
  Worker und `/client-build.json` können sich bei einer Bereitstellung ändern und müssen neu validiert
  werden.
- Deyrion sieht jede Anfrage als vom Proxy kommend. Genehmigungsabfragen für KI-Clients zeigen die
  Adresse des Proxys statt die des Geräts, und das Limit für fehlgeschlagene Passworteingaben gilt
  für alle gemeinsam. Wiederholte Falscheingaben einer Person können daher andere eine Zeit lang
  aussperren.
- MCP-Limits, die auf Aufruferadressen beruhen, verwenden die Socket-Adresse des Proxys, da Deyrion
  weitergeleitete Header mit Client-Adressen nicht auswertet.
- Mit dem einfachen HTTP-Listener hinter dem Proxy verwendet das Relay die Ports 3478 und
  49160–49359 weiterhin direkt. TURN über TLS auf dem HTTPS-Port setzt voraus, dass Deyrion TLS
  selbst terminiert.

Caddy erfüllt beide Anforderungen an den Proxy standardmäßig. Ein minimales Caddyfile sieht so aus:

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

Ersetzen Sie in der Deyrion-Unit `-listen :443 -domain @DOMAIN@` durch `-listen 127.0.0.1:8080` und
entfernen Sie die Zeilen `AmbientCapabilities=` und `CapabilityBoundingSet=`. Sie dienen nur dazu,
dem Server das Binden an Port 443 zu ermöglichen.

<a name="upgrading"></a>

## Upgrade

<a name="fresh-state-cutover"></a>

### Umstieg auf einen neuen Status

Lehnt die neue Binärdatei das bestehende Statusformat ab, beenden Sie den Server, bewahren eine Sicherung auf und starten mit einem neuen, leeren Statusverzeichnis. Erzeugen Sie neue Kontolinks, aktualisieren Sie jeden Host und melden Sie sich auf jedem Computer lokal an. Löschen Sie die alten Websitedaten einschließlich Service Worker und Cache und öffnen Sie dann den neuen Build online, bevor Sie das neue Passwort eingeben.

Lesen Sie zuerst die Versionshinweise und [sichern Sie die Daten des Servers](#backup-and-restore).
Verfügt die aktuell installierte Binärdatei über `upgrade-check`, führen Sie diesen Befehl aus, um
die Protokollbereitschaft zu prüfen. Er liest den zuletzt gespeicherten Status, während der Dienst läuft.

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

Exit-Status 0 bedeutet, dass jeder registrierte Computer die Protokollversion dieser Binärdatei
meldet. Status 1 bedeutet, dass mindestens ein Computer als `older`, `newer` oder `unknown`
gekennzeichnet ist. Status 2 bedeutet, dass die Prüfung fehlgeschlagen ist.
Bringen Sie Computer mit unbekannter Version online, damit sie ihre Version melden. Host und
KI-Clients müssen der Protokollversion des installierten Servers entsprechen.

<a name="automated-upgrade"></a>

### Automatisches Upgrade

Führen Sie für eine systemd-Installation das Installationsskript erneut aus. Es verifiziert den
Download und führt die neue Binärdatei mit der konfigurierten Statusdatei aus, bevor es die
installierte Binärdatei ersetzt und den Dienst neu startet.
Meldet die Prüfung einen inkompatiblen Status, folgen Sie dem [Umstieg auf einen neuen Status](#fresh-state-cutover).
Für Units, deren Statuspfad das Installationsskript nicht ermitteln kann, führen Sie ein
[manuelles Upgrade](#upgrade-by-hand) durch. Ersetzen Sie `"$tag"` nach `--version` durch das gewünschte Tag.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

<a name="upgrade-by-hand"></a>

### Manuelles Upgrade

Beziehen Sie das neue Release wie in Schritt 2 oder erstellen Sie es wie in Schritt 3 weiterhin aus
dem Quellcode. Beenden Sie den Dienst und führen Sie mit der neuen Binärdatei
`upgrade-check -state-only -data FILE` mit dem konfigurierten Statuspfad aus. Ist die Prüfung
erfolgreich, installieren Sie die Binärdatei wie in Schritt 4 und starten den Dienst.
Bei inkompatiblem Status folgen Sie dem [Umstieg auf einen neuen Status](#fresh-state-cutover).

<a name="after-upgrading"></a>

### Nach dem Upgrade

Aktualisieren Sie Deyrion Host auf jedem Computer. Führen Sie unter Windows die neue
`DeskwayHost-Setup-windows-x64.exe` aus und wählen Sie **Aktualisieren**. Beenden Sie unter macOS
Deyrion Host und ersetzen Sie `Deskway.app` im Ordner „Programme“. Für Linux folgen Sie
[Aktualisieren](install-host-linux.md#updating).
Siehe [Protokollversionen](../protocol.md#versions-and-capabilities).

Ersetzen Sie bei einem manuellen Upgrade den mitgelieferten Ordner `clients/` durch den aus dem
neuen, verifizierten Archiv. Das Installationsskript und `deskway-server upgrade` erledigen das für
Sie. Dateien direkt im [Clients-Verzeichnis](#5-ai-client-programs) haben weiterhin Vorrang;
ersetzen Sie daher eigene Dateien, die weiterhin ausgeliefert werden sollen.

Installieren Sie lokale KI-Clients nur neu, wenn sich die Protokollversion ändert. Öffnen Sie in
einem angemeldeten Browser **Meine Geräte → KI-Client hinzufügen** und geben Sie der KI erneut den
Installations-Prompt. Lokale Anmeldung und Genehmigung bleiben erhalten. Browser laden den neuen
Web-Client und zeigen „Eine neue Version von Deyrion ist verfügbar“ an.

<a name="backup-and-restore"></a>

## Sicherung und Wiederherstellung

Eine Wiederherstellung setzt alle Serverdaten auf den Zeitpunkt der Sicherung zurück. Computer, die eine spätere Passwortänderung übernommen haben, erfordern eine lokale Anmeldung.

Alles, was der Dienst speichert, liegt in `/var/lib/deskway`: `state.json` (Konten, Browser-Anmeldungen, Computer und Genehmigungen von KI-Clients),
`state.json.links` (Kontolinks), `certs/`, `clients/` und bei Remote-MCP `mcp/`
(KI-Profile und Geräteschlüssel genehmigter Anwendungen). Für eine konsistente Kopie beenden Sie den Dienst und erzeugen Links erst wieder, wenn er erneut läuft.

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

Zur Wiederherstellung beenden Sie den Dienst, stellen den Ordner mit Besitzer `deskway` und Modus
`700` wieder her und starten den Dienst erneut.

<a name="troubleshooting"></a>

## Problembehandlung

Ist die Datei mit den Kontolinks nicht lesbar, beenden Sie den Server, verschieben `state.json.links` an einen anderen Ort und starten neu. Erzeugen Sie neue Links. Um nach einem unbefugten Zurücksetzen die Kontrolle wiederzuerlangen, übernehmen Sie wieder die Kontrolle über den Server, lösen einen neuen Link zum Zurücksetzen ein und melden sich auf jedem Computer mit dem neuen Passwort an.

Das Protokoll lesen Sie mit `sudo journalctl -u deskway -n 100 --no-pager`.

| Symptom | Prüfen |
|---|---|
| Die HTTPS-Seite lädt nicht | Der DNS-Eintrag verweist auf diesen Server; TCP 443 ist in beiden Firewalls geöffnet; kein anderer Prozess lauscht auf 443 (`sudo ss -ltnp 'sport = :443'`); das Protokoll zeigt keine Zertifikatsfehler |
| Zertifikatsfehler im Protokoll | Port 443 muss diesen Server direkt erreichen. Let's Encrypt begrenzt wiederholte Fehlversuche; beheben Sie die Ursache und warten Sie, bevor Sie es erneut versuchen |
| Der Administratorlink ist abgelaufen oder wurde bereits verwendet | Erzeugen Sie einen neuen Link wie in Schritt 7 beschrieben |
| Sitzungen funktionieren im selben Netzwerk, aber nicht über mobile Daten | `-public-ip` ist die öffentliche Adresse des Servers; TCP/UDP 3478 und UDP 49160–49359 sind in beiden Firewalls geöffnet |
| Anmeldung möglich, aber keine Verbindung in einem Netzwerk, das nur TCP 443 zulässt | Aktivieren Sie `-public-ip` und lassen Sie Deyrion TLS auf Port 443 terminieren. Prüfen Sie, ob das Protokoll `TURN over TLS at` mit dem öffentlichen Hostnamen enthält und ob Browser und Host dessen Zertifikat vertrauen |
| Der Computer zeigt „Melden Sie sich auf diesem Computer erneut an“ | Geben Sie das Kontopasswort im Host-Panel ein oder registrieren Sie den Computer erneut über das Terminal ohne grafische Oberfläche |
| **KI-Client hinzufügen → Lokale Installation** meldet, dass der Server keine Programme hat | Prüfen Sie den Grund auf der Seite und im Serverprotokoll. Bei manuell bereitgestellten Programmen prüfen Sie die exakten Namen aus Schritt 5 |
| Der Browser zeigt „Dieser Computer benötigt ein Update“ | Aktualisieren Sie Deyrion Host auf diesem Computer auf die Version des Servers |
