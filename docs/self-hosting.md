# Self-hosting the Deyrion server

English · [简体中文](zh-Hans/self-hosting.md) · [繁體中文](zh-Hant/self-hosting.md) · [日本語](ja/self-hosting.md) · [Deutsch](de/self-hosting.md) · [Español](es/self-hosting.md) · [Português (Brasil)](pt-BR/self-hosting.md)

| Deployment | When to use it | Where Deyrion runs |
|---|---|---|
| [Public server](#quick-install) | Devices on different networks, without a virtual LAN | Public server with a domain, using the installer or Docker |
| [Local network](#local-mode) | Devices on the same home or office LAN | Local service on a Windows or macOS computer |
| [Virtual LAN](#virtual-lan) | Devices in different places joined to one private network | The same local service, with no separate server |

Both LAN options use local mode and need a direct WebRTC path between the browser and the computer. Deyrion still handles sign-in and permissions.

## Local mode

Run the server on a computer on your home or office network. Local mode uses direct
connections on that network, with no domain, public server, STUN or TURN.

On Windows and macOS, open Deyrion Host and choose **Run local service**. Select
**Complete setup** and set the admin password in your browser. In Deyrion Host, select
**Enter hub password** to sign this computer in. **Open** opens the hub in your default browser. Accept the
system's certificate prompt when asked. Starting also turns on automatic startup and
sleep prevention. **Stop** and turning off the Settings switch open the same confirmation.
The checkbox is off by default, so the account, computers and local address are available
the next time you start the service. Choose **Also delete the local service data** and
**Stop and delete** to erase the accounts, computers and sign-ins and sign this
Host out of its hub. Starting again requires setup.
The Host moves the data folder aside before applying these changes. If the move fails, the
data and settings stay intact. The Host retries any leftover file cleanup at startup.

On a headless machine, run the server yourself:

```sh
deskway-server -local -listen :18499 -guide-listen :18498 -local-name "Office computer"
```

`-listen` sets the HTTPS address. `-guide-listen` is required and sets the plain HTTP
address for the certificate setup page. Use different ports. Set both listeners to the same
private, non-loopback LAN address or leave the address before both ports empty to listen on
all LAN interfaces. The default `-listen 127.0.0.1:8080` is refused in local mode.
`-local-name` defaults to the computer's hostname and accepts up to 40 UTF-8 characters.
Omit `-domain`, `-tls-cert`, `-tls-key`, `-public-ip` and `-stun` in local mode.

In the signed-in web client, use **Scan to open** to share the certificate guide's plain HTTP
address as a QR code when the hub has a private IPv4 address.

You can also open the normalized `.local` hostname, for example `http://sean-asus.local:18498/`
for a computer named `SEAN_ASUS`. Normalization lowercases ASCII letters and replaces runs of
unsupported characters with a hyphen. You can also use the server's LAN IP with the same port.
mDNS answers use current addresses for interfaces it joined at startup. Restart the server
to advertise on a new interface.

Compare the CA fingerprint shown by the guide with the one in the startup log on the hub
computer itself. Verify that the downloaded root certificate has the same SHA-256 fingerprint
before installing it. For the DER certificate, you can use
`openssl x509 -inform DER -in deskway-ca.crt -noout -fingerprint -sha256`. Follow the guide
to install the certificate, then choose **Continue**. If you opened the guide by LAN IP,
the browser continues to that IP on the HTTPS port, even when mDNS is unavailable. The
browser verifies the HTTPS address using the hub's CA. The LAN IP, `.local` name and HTTPS
`localhost` all use the same hub identity for sign-in. Keep
`local-ca/` beside the state file when backing up the server so devices keep trusting it.

In the hub panel, use **Complete setup** to create the administrator, then choose **Enter hub password** to enroll the computer. **Open** opens the ordinary browser sign-in page.

To join from the Deyrion Host panel, choose the local server under **Found on this network**.
The panel fills **Server address** with the full address and selects a single result automatically.
To enter the address yourself, use `https://sean-asus.local:18499#ca=<64 hex digits>` with the
fingerprint from the hub’s startup log. Paste the address into **Server address** or pass it to
`deskway-host enroll --server`, then enter the account password at the computer. To sign in an
AI client, run `deskway login '<address>' --user me` and enter its code in the approval in
a signed-in browser.

Host and CLI verify and keep the pinned root for their own connections. When the Host runs
the local service itself on Windows or macOS, it can also add that service’s root to the browser
trust store. Approve the system prompt when opening its setup or account link. Host removes
the root it added when you sign out. To open a different local server in the browser, follow
that server’s certificate guide.

## Virtual LAN

To reach a computer from a phone while away, run the local service on the Windows or macOS computer to be controlled and join both devices to the same virtual network. No separate Deyrion server or public domain is needed. Keep that computer and its virtual network client online.

Local mode accepts a connection only when both of its addresses are private: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, link-local or IPv6 unique local addresses. Choose a virtual network range among these that does not overlap the existing networks.

The [default Tailscale IPv4 addresses](https://tailscale.com/docs/concepts/tailscale-ip-addresses) are in the [shared address space](https://www.rfc-editor.org/rfc/rfc6598) 100.64.0.0/10. Neither the local listener nor the local intermediate certificate allows this range.

1. Join both devices to a private network such as [ZeroTier](https://docs.zerotier.com/start/).
2. Start the local service, set the admin password and sign in to Host as described in [Local mode](#local-mode). Limit access to the certificate guide and HTTPS service to trusted devices. Allow UDP between the peers over the virtual network. No public port forwarding is needed.
3. Open the certificate guide at the computer's virtual IP and the guide port. Discovery, `.local` names and QR codes may point to another address.
4. Check the CA fingerprint against the one on the computer before installing the certificate. Continue to HTTPS, sign in and run a command in a terminal. To verify remote access, turn off Wi-Fi on the phone and connect over cellular data.

**Signed in but cannot connect?** Reaching the website only shows that the service is reachable. Local mode has no TURN relay, so the browser and Host need a direct WebRTC path over the virtual network. Check routes, peer access rules and firewalls. If a direct path is not possible, use a [public server](#quick-install).

## Quick install

On Debian or Ubuntu with systemd, point your domain's DNS A record to the server's public
IPv4 address and [open the firewall ports](#open-the-firewall). With `curl` and
`ca-certificates` installed, run this on the server with your own domain.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

The installer looks up the domain's public IPv4 address in DNS for TURN, verifies the release
archive, and checks that the installed service is running. If setup is still pending, it prints a
one-time admin link. Open it within one hour and follow [First sign-in](#7-first-sign-in-and-adding-people). To install a specific version,
replace `"$tag"` after `--version` with the desired release tag. Use the [by-hand route](#install-by-hand) to build
from source or customize the install. To let applications connect directly to your server's
MCP address, see [Remote MCP](#remote-mcp).

The examples use the following values. Replace them with your own:

| Example | Meaning |
|---|---|
| `desk.example.net` | Your domain |
| `203.0.113.10` | The server's public IPv4 address |
| `me` | The first (admin) account's sign-in name |

## 1. What you need

- A Linux server with systemd and a public IPv4 address. The commands below are for Debian 12
  or Ubuntu 22.04 and later, on x86-64 (`amd64`) or ARM64 (`arm64`). 1 vCPU and 512 MB of RAM are
  enough for a few people. The bandwidth available to the TURN relay matters more than CPU.
- A domain name with a DNS `A` record pointing to that address.
- TCP port 443 reachable directly on the server (not through a load balancer or another
  proxy), so the server can get its Let's Encrypt certificate by itself. If you already run a web
  server on port 443, see [Behind a reverse proxy](#behind-a-reverse-proxy).
- `sudo` access.

### Open the firewall

Allow these inbound ports in your provider's firewall (security group) and in the server's
own firewall, if one is enabled:

| Ports | Used for |
|---|---|
| TCP 443 | HTTPS, signaling, certificate issuance |
| TCP and UDP 3478 | STUN and TURN |
| UDP 49160–49359 | TURN relay traffic |

With `ufw`:

```sh
sudo ufw allow 443/tcp
sudo ufw allow 3478
sudo ufw allow 49160:49359/udp
```

After signing in as admin, open **Relays** and choose **Check**. For the main relay and each
online node, the check reports whether each listener is reachable and which port to open if it
isn't. If at least one listener answers, the check also reports whether this browser passed
traffic through the relay. If traffic did not pass, open the relay's UDP listener port and UDP
relay port range. A network that blocks UDP for this browser gives the same result.

`getent -s dns ahostsv4 desk.example.net.` should show the server's public IPv4 address.

## Install by hand

### 2. Download the server

Download the archive for your architecture and verify it before extracting it.

```sh
sudo apt-get update && sudo apt-get install -y curl ca-certificates

tag=v0.3.0   # the release to run; see https://github.com/aerialSpire/deyrion/releases
arch=$(dpkg --print-architecture)   # amd64 or arm64
base="https://github.com/aerialSpire/deyrion/releases/download/$tag"
curl -fLO "$base/deskway-server-linux-$arch.tar.gz"
curl -fLO "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS &&
  tar -xzf "deskway-server-linux-$arch.tar.gz" &&
  cd "deskway-server-linux-$arch"
```

Check for `OK` beside the archive name before extracting it. Continue with step 4.

To run the server in a container instead, see [Running in Docker](#running-in-docker).

### 3. Or build the server from source

If you already downloaded a release, continue with step 4. To build from source, install Git
and [Go 1.26 or later](https://go.dev/dl/).

`go version` should print `go1.26` or later. Then build the server and gather the same files a
release contains:

```sh
git clone https://github.com/aerialSpire/deyrion.git deskway
cd deskway
git checkout v0.3.0   # the release you want to run; omit to build the latest main
go build -o bin/deskway-server ./cmd/deskway-server

mkdir -p ~/deskway-server
cp bin/deskway-server deploy/systemd/deskway.service LICENSE ~/deskway-server/
cd ~/deskway-server
```

The web client is embedded in the binary, so there is nothing else to deploy. You can also build
on another computer and copy the binary over. Go cross-compiles without extra tools, so this
works from Windows or macOS too:

```sh
GOOS=linux GOARCH=amd64 go build -o bin/deskway-server ./cmd/deskway-server
```

### 4. Install the server and prepare its state directory

From the folder with `deskway-server`, install the binary and create the system user and state directory.

```sh
sudo install -m 755 deskway-server /usr/local/bin/deskway-server
sudo useradd --system --user-group --home-dir /var/lib/deskway --shell /usr/sbin/nologin deskway
sudo install -d -m 700 -o deskway -g deskway /var/lib/deskway
```

After starting the service, create the admin in [step 7](#7-first-sign-in-and-adding-people).

### 5. AI client programs

The Linux release archive includes the AI programs for Windows x64, macOS and Linux.
The installer and Docker image put them in
`/usr/local/share/deskway/clients/`. For a manual install, copy the archive's `clients/` folder
there. The server locates it at `../share/deskway/clients` relative to the real executable and
serves it from disk.

You can put custom or source-built files directly in `/var/lib/deskway/clients`, the `clients`
folder beside the state file. The `-clients` flag changes this location. Files with these exact
names take priority over the bundled files:

| File name | For |
|---|---|
| `deskway-windows-x64.exe` | Windows on x64 |
| `deskway-windows-arm64.exe` | Windows on ARM (build it yourself, see below) |
| `deskway-macos-arm64` | macOS on Apple silicon |
| `deskway-macos-x64` | macOS on Intel |
| `deskway-linux-x64` | Linux on x64 |
| `deskway-linux-arm64` | Linux on ARM64 |

Use the matching release assets for an offline release install. To build the programs yourself,
run `scripts\build-ai-clients.ps1 <folder>` on Windows. It
builds the x64 program, and also the ARM64 one if the `aarch64-pc-windows-msvc` Rust target is
installed. `scripts/build-ai-clients.sh <folder>` builds both macOS programs on a Mac and
builds for the machine's architecture on Linux. On Debian or Ubuntu, install `libssl-dev` and
`pkg-config` to build on Linux. Copy the results into `/var/lib/deskway/clients` with the names
above.

The server reads the folders on each request.

In **Add an AI client**, **Local install** lists the programs the server can read. Check the file
names and permissions if a program is missing.

### 6. Start the service

The folder from step 2 or 3 holds a hardened systemd unit template, `deskway.service`. From that
folder, fill in your domain and IP address and install it:

```sh
deskway_domain=desk.example.net
deskway_public_ip=203.0.113.10

sed -e "s/@DOMAIN@/$deskway_domain/g" -e "s/@IP@/$deskway_public_ip/g" deskway.service \
  | sudo tee /etc/systemd/system/deskway.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now deskway
```

The unit runs the server as the `deskway` user on port 443. `-domain` obtains a Let's Encrypt
certificate automatically and caches it in `/var/lib/deskway/certs`, and `-public-ip` turns on the
built-in TURN relay.
With both enabled, TCP 443 also carries TURN over TLS for networks that block the usual TURN
port. Keep the same firewall ports open.

`sudo systemctl status deskway` should show `active (running)`, and
`sudo journalctl -u deskway -n 20 --no-pager` should include `TURN relay on port 3478` and
`listening on :443`. `https://desk.example.net` should now show the sign-in page. The first load
can take a few seconds while the certificate is issued.

## 7. First sign-in and adding people

Open the one-time link from the installer. If you installed by hand or need a new link, run
this command as the service user while Deyrion is running. This gives the service access to
the link and lock files the command creates.

```sh
sudo -u deskway /usr/local/bin/deskway-server admin-link -data /var/lib/deskway/state.json -url https://desk.example.net
```

Pass the public HTTPS origin in `-url`, including any non-default port. Use the same `-data`
path as the service. The link works once and expires after one hour. When there is no admin,
the page asks you to choose the admin’s sign-in name (for example, `me`) and password. When
there is an admin, it resets that account’s password. In either case, the browser signs in.

To give someone an account, open the menu under your name, choose **Members**, then **Create
user**. Copy the message with the invitation link and account name and send it privately. The
member has seven days to choose a password and sign in through the link. Use the account
password to sign in on a new browser. See [Accounts](accounts.md).

## 8. Add your first computer

Install Deyrion Host on the computer you want to control and sign it in to
`https://desk.example.net` with the account that owns it:

- Windows: [Install Deyrion Host on Windows](install-host-windows.md)
- macOS: [Install Deyrion Host on macOS](install-host-macos.md)
- Linux: [Install Deyrion Host on Linux](install-host-linux.md)

An account can have at most 10 computers.

## 9. Verify from another network

On a phone, turn off Wi-Fi and open `https://desk.example.net` over mobile data. Sign in with your account password. Open the computer and test its desktop, terminal or files. The session toolbar shows **Direct** or **Relay**. A working session marked **Relay** confirms that it uses TURN. To test relay reachability separately, open **Relays** as the admin and choose **Check**.

## Relay nodes

Run relay nodes in regions near your computers to shorten the path when sessions need TURN.
Accounts, signaling, and the website stay on the main server. A relay node forwards
encrypted session traffic and needs a reachable public IPv4 address. Only the main server
needs a domain and HTTPS certificate. The fallback on TCP 443 stays on the main server.

Open the following inbound ports on each node and allow outbound HTTPS to the main server.

| Ports | Used for |
|---|---|
| TCP and UDP 3478 | STUN and TURN |
| UDP 49160–49359 | TURN relay traffic |

Put the same `deskway-server` binary on the node. Sign in as the admin over HTTPS, open
**Relays** from your account menu, and choose **Add a relay**. Run the generated command on the
node within 10 minutes. Each token works once.

```sh
deskway-server relay -join https://desk.example.net -token TOKEN
```

The main server can infer the relay's address when it sees a public IPv4 address on the join
request. If the main server is behind a reverse proxy or the relay uses a different address for
inbound traffic, pass `-public-ip` with the relay's public IPv4 address. Use `-turn-port`,
`-turn-min-port`, and `-turn-max-port` to change the ports, and open the matching ports on the node.

The node keeps its identity, secret, and the per-account limit it received at enrollment in a
private `relay.json` in `-data` (default `deskway-relay`). Restart it with the same directory and
port settings. You can omit `-token` after the first run. To change the advertised address or
TURN port, enroll again with a new token and data directory and remove the old entry.

For systemd, use the main unit template on the node. Enroll once as the `deskway` user with
`-data /var/lib/deskway`, stop the foreground process, then replace the unit's `ExecStart` line.

```ini
ExecStart=/usr/local/bin/deskway-server relay -join https://desk.example.net -data /var/lib/deskway
```

Keep any custom TURN port and range flags in the unit. On **Relays**, use **Refresh** to see
the latest online or last-seen status. Each connection gets the main relay, when one is
configured, and the online node with the shortest round trip from the computer; the browser or
CLI and the computer receive the same two and gather candidates from both. The connection
decides whether to use a relay and prefers a direct path, and a reconnection gets the relays
afresh. Removing a node stops the main server from offering it and renewing its credentials.
Stop the process on the node to end any remaining traffic.

## Running in Docker

The server is also published as a container image, `ghcr.io/aerialspire/deskway-server`, for
`linux/amd64` and `linux/arm64`. It holds only the server binary, runs as an unprivileged user
(uid 65532) and keeps its data in `/data`. Use it instead of steps 2 to 6; the firewall (step 1)
and everything from step 7 on stay the same.

Use the host's network. The TURN relay needs UDP 3478 and the whole range 49160–49359, and it
must see the server's real public address; mapping two hundred ports through Docker's proxy is
slow and fragile.

```sh
tag=0.3.0   # the release version, without the leading "v"
image=ghcr.io/aerialspire/deskway-server:$tag

sudo install -d -m 700 -o 65532 -g 65532 /var/lib/deskway
sudo docker run -d --name deskway --restart unless-stopped --network host \
  -v /var/lib/deskway:/data "$image" \
  -data /data/state.json -listen :443 -domain desk.example.net -public-ip 203.0.113.10
```

The container can bind port 443 as an unprivileged user. `sudo docker logs deskway` shows the
server log. Run the link command inside the running container, then open the link as in step 7.

```sh
sudo docker exec deskway /usr/local/bin/deskway-server admin-link -data /data/state.json -url https://desk.example.net
```

The image contains the released AI clients. To override a bundled file, put it in
`/var/lib/deskway/clients` on the host so it is available as `/data/clients` in the container.
The files must be readable by uid 65532.

To upgrade, pull the new version, then stop the container and back up its data:

```sh
sudo docker stop deskway && sudo docker rm deskway
sudo cp -a /var/lib/deskway /var/lib/deskway.bak-$(date +%F)
```

To use the bundled version of a program again, move its override out of the host’s `clients`
folder. Start the new container with the same `docker run` command and the new tag.

## Server options

Set these flags on the `ExecStart` line of the unit.

| Flag | Default | Meaning |
|---|---|---|
| `-listen` | `127.0.0.1:8080` | Address to listen on. Use `:443` with `-domain` or `-tls-cert` |
| `-data` | `deskway-data/state.json` | State file. The `certs`, `local-ca` and `clients` folders sit beside it when used |
| `-local` | off | Run [local mode](#local-mode) with a local CA and mDNS discovery |
| `-guide-listen` | | Plain HTTP address for the certificate guide in local mode |
| `-local-name` | hostname | Name advertised in local mode, up to 40 UTF-8 characters |
| `-domain` | | Get a Let's Encrypt certificate for this domain automatically, through port 443 (port 80 can stay closed) |
| `-tls-cert`, `-tls-key` | | Use your own certificate and key files instead of `-domain` |
| `-public-host` | | Public hostname for TURN over TLS with your own certificate, when it has no single concrete DNS name |
| `-public-ip` | | The main server's public IPv4 address. Enables its built-in TURN relay |
| `-turn-port` | `3478` | TURN port, UDP and TCP |
| `-turn-min-port`, `-turn-max-port` | `49160`, `49359` | Relay port range. Open the same range in the firewall |
| `-relay-account-mbps` | `30` | Each account's share of bandwidth per relay, both directions together. New nodes receive this value when they join |
| `-stun` | | Comma-separated STUN URLs to hand out when TURN is off |
| `-clients` | `clients` beside the state file | Folder of AI client programs |
| `-remote-mcp` | off | Let approved remote applications connect over HTTPS at `/mcp` |
| `-mcp-public-url` | inferred from HTTPS configuration where possible | Public HTTPS origin for remote MCP, for example `https://desk.example.net` |

### Remote MCP

Remote MCP is off by default. It requires a Linux x64 or ARM64 server and a public HTTPS
address. The published server container cannot run the required AI client program because
it lacks the program's shared libraries. Use a native Linux install.

When it is off, **My devices → Add an AI client** still shows **Remote connection**.
Administrators see the `-remote-mcp` startup option and members see a note to ask their
server's administrator. In LAN mode, everyone sees that remote MCP needs a public HTTPS
server and is unavailable in LAN mode.

Remote MCP uses the bundled AI client. The program needs glibc 2.35 or later, OpenSSL 3
(`libssl3` on Debian 12 and Ubuntu 22.04), and the system CA certificates. A matching file
placed in the clients directory overrides the bundle. The operator must keep that file current.

- **With the installer**, run the [quick install command](#quick-install) with `--remote-mcp`.
  Use the same option and domain to enable it on an existing installer-managed server, or
  use `--no-remote-mcp` to turn it off. Rerunning with neither option and running
  `deskway-server upgrade` both keep the setting. The installer can toggle only the
  shipped `ExecStart` command with its original spacing and optional `-remote-mcp` flag.
  Use the by-hand steps below for a customized command or an `ExecStart` drop-in.
  The new server executable checks the AI client program before the installer enables MCP.
  If the service fails to start after a toggle, the installer shows the recent journal,
  restores the previous service unit, and restarts it.
- **By hand**, add `-remote-mcp` to the unit's `ExecStart` line, then run
  `sudo systemctl daemon-reload` and `sudo systemctl restart deskway`. Remove the flag and repeat
  those two commands to turn it off. To check the AI client program beforehand, run
  `deskway-server remote-mcp-check -data /var/lib/deskway/state.json` as the service user.
  Pass the service's `-clients` directory if it sets one. The check uses programs already on
  disk and can run while the service is active.

If a reverse proxy terminates HTTPS, or the server cannot infer its public origin from its
domain or certificate, set `-mcp-public-url https://desk.example.net` on the server command.
Forward `/mcp`, `/.well-known/oauth-*`, `/oauth/` and the usual web client routes, including
`/api/mcp/approval` and `/api/ai/remote`, to Deyrion. Preserve the `Authorization` and MCP
headers and set `X-Forwarded-Proto: https`. The server's AI client must be able to reach and
verify that public HTTPS origin for sign-in and signaling.

The server (in the `mcp/` folder beside the state file) and its backups hold approved remote
applications' AI device keys, so whoever controls the server can use those keys on computers
with AI control enabled ([Security](security.md#limits)).
Turning remote MCP off takes its routes offline and keeps the approved applications'
records and profiles. In **My devices**, choose **Remove** from the menu of the **Remote app · HTTPS**
entry to end all its sign-ins.

In the web client, open **Add an AI client → Remote connection** and click **Copy MCP address**.
From a Deyrion checkout, run this on the same machine as the browser, using Node.js 20 or later
and substituting the copied address.

```sh
node scripts/check-mcp.mjs https://desk.example.net/mcp
```

Open the authorization URL it prints in a signed-in browser and approve **Deyrion MCP check**.
The check reports discovery, authorization, initialization, the tools and the computers
visible to the application. Add `--refresh` to check rotation and refusal of the old refresh
token. Reusing the old token invalidates that sign-in. When finished, remove **Deyrion MCP check**
in **My devices**. Give the same HTTPS address to your application as described in
[AI clients](ai-clients.md#connect-a-remote-application).

The server allows 16 pending authorizations per address and 256 in total, 32 unused client
registrations per address and 1,024 registrations in total, and 32 grants per account.
A registration with no live grant expires after 24 hours without use. The MCP endpoint allows
240 requests per minute per authenticated grant and per address for unauthenticated callers.

### Your own certificate

Replace `-domain @DOMAIN@` in the unit with `-tls-cert /etc/deskway/fullchain.pem -tls-key
/etc/deskway/privkey.pem`. Both files must be readable by the `deskway` user (for example owner
`root`, group `deskway`, mode `640`). `ProtectSystem=strict` keeps `/etc` readable. When
`-public-ip` enables the relay, Deyrion infers the TURN hostname when the certificate lists
one DNS name without a wildcard. For a certificate with several DNS names or a wildcard, set
`-public-host` to a concrete public hostname that the certificate covers, such as
`desk.example.net` for `*.example.net`. The server reads the certificate at startup, so run
`sudo systemctl restart deskway` after renewing it.

### Behind a reverse proxy

Running Deyrion directly on port 443 is recommended. If another web server already uses port 443,
Deyrion can run behind it, with the following limitations:

- The proxy must pass WebSocket upgrades and set `X-Forwarded-Proto: https`.
- Keep the origin's `Cache-Control`, `ETag` and `Vary: Accept-Encoding` headers on web assets.
  `/v/<version>/` files are immutable. The entry page, manifest, service worker and
  `/client-build.json` can change on deployment and must be revalidated.
- Deyrion sees every request as coming from the proxy. AI client approval prompts show the proxy's address
  instead of the device's, and the limit on failed password attempts applies to everyone
  together, so repeated wrong passwords from one person can lock others out for a while.
- MCP limits based on caller addresses use the proxy's socket address because Deyrion does
  not use forwarded client address headers.
- With the plain HTTP listener behind the proxy, the relay still uses ports 3478 and 49160–49359
  directly. TURN over TLS on the HTTPS port requires Deyrion to terminate TLS.

Caddy meets both proxy requirements by default. A minimal Caddyfile looks like this:

```
desk.example.net {
    reverse_proxy 127.0.0.1:8080
}
```

In the Deyrion unit, replace `-listen :443 -domain @DOMAIN@` with `-listen 127.0.0.1:8080`, and
remove the `AmbientCapabilities=` and `CapabilityBoundingSet=` lines. They exist only to let the
server bind port 443.

## Upgrading

### Fresh-state cutover

If the new binary rejects the existing state format, stop the server, keep a backup and start with a fresh state directory. Issue new account links, update each Host and sign in locally on each computer. Clear the old site data, including the service worker and cache, then open the new build online before entering the new password.

Read the release notes and [back up the server's data](#backup-and-restore) first. If the
currently installed binary has `upgrade-check`, run it to check protocol readiness. It reads
the last saved state while the service is running.

```sh
sudo -u deskway /usr/local/bin/deskway-server upgrade-check -data /var/lib/deskway/state.json
```

Exit status 0 means every enrolled computer reports this binary’s protocol version. Status 1
means at least one computer is marked `older`, `newer` or `unknown`. Status 2 means the check failed.
Bring computers whose version is unknown online to report their version. Host and AI clients
must match the installed server’s protocol version.

### Automated upgrade

Rerun the installer for a systemd installation. It verifies the download and runs the new
binary against the configured state file before replacing the installed binary and restarting.
If the check reports incompatible state, follow the [fresh-state cutover](#fresh-state-cutover).
For units whose state path the installer cannot resolve, [upgrade by hand](#upgrade-by-hand).
To choose a version, replace `"$tag"` after `--version` with its release tag.

```sh
releases=https://github.com/aerialSpire/deyrion/releases &&
  page=$(curl -q -fsSL --proto '=https' -o /dev/null -w '%{url_effective}' "$releases/latest") &&
  tag=${page##*/} &&
  installer=$(curl -q -fsSL --proto '=https' "$releases/download/$tag/install-server.sh") &&
  printf '%s\n' "$installer" | sudo sh -s -- --domain desk.example.net --version "$tag"
```

### Upgrade by hand

Use step 2 to get the new release or step 3 to continue building from source. Stop the
service and run the candidate binary’s `upgrade-check -state-only -data FILE` with the configured
state path. After a successful check, install the binary as in step 4 and start the service.
For incompatible state, follow the [fresh-state cutover](#fresh-state-cutover).

### After upgrading

Update Deyrion Host on each computer. On Windows, run the new
`DeskwayHost-Setup-windows-x64.exe` and choose **Update**. On macOS, quit Deyrion Host and
replace `Deskway.app` in Applications. For Linux, follow [Updating](install-host-linux.md#updating).
See [Protocol versions](protocol.md#versions-and-capabilities).

Replace the bundled `clients/` folder with the one from the new verified archive when upgrading
by hand. The installer and `deskway-server upgrade` handle this for you. Files directly in the
[clients directory](#5-ai-client-programs) still take priority, so replace custom files you
want to keep serving.

Reinstall local AI clients only when the protocol version changes. In a signed-in browser,
open **My devices → Add an AI client** and give the install prompt to the AI again. The local
sign-in and approval carry over. Browsers pick up the new web client and show
“A new version is ready”.

## Backup and restore

Restoring puts all server data back to the time of the backup. Computers that used a later password change require local sign-in.

Everything the service keeps is in `/var/lib/deskway`: `state.json` (accounts, browser logins, computers and AI client approvals),
`state.json.links` (account links), `certs/`, `clients/` and, with remote MCP, `mcp/`
(approved applications' AI profiles and device keys). For a consistent copy, stop the service and issue links only after it is running again.

```sh
sudo systemctl stop deskway
sudo tar -C /var/lib -czf deskway-backup.tar.gz deskway
sudo systemctl start deskway
```

To restore, stop the service, put the folder back with owner `deskway` and mode `700`, and start
the service again.

## Troubleshooting

If the account link file is unreadable, stop the server, move `state.json.links` aside and restart. Issue fresh links. To recover after an unauthorized reset, regain control of the server, redeem a fresh reset link and sign in at each computer with the new password.

Read the log with `sudo journalctl -u deskway -n 100 --no-pager`.

| Symptom | Check |
|---|---|
| The HTTPS page doesn't load | The DNS record points to this server; TCP 443 is open in both firewalls; nothing else listens on 443 (`sudo ss -ltnp 'sport = :443'`); the log shows no certificate errors |
| Certificate errors in the log | Port 443 must reach this server directly. Let's Encrypt rate-limits repeated failures; fix the cause and wait before retrying |
| The admin link expired or was used | Issue a new link as described in step 7 |
| Sessions work on the same network but not from mobile data | `-public-ip` is the server's public address; TCP/UDP 3478 and UDP 49160–49359 are open in both firewalls |
| Can sign in but cannot connect on a network that only allows TCP 443 | Enable `-public-ip` and terminate TLS in Deyrion on port 443. Check that the log shows `TURN over TLS at` with the public hostname and that the browser and host trust its certificate |
| The computer shows “Sign in again on this computer” | Enter the account password in its Host panel or enroll again from the headless terminal |
| **Add an AI client → Local install** says the server has no programs | Check the reason on the page and the server log. For manually supplied programs, check the exact names in step 5 |
| The browser shows "Update required" | Update Deyrion Host on that computer to the server's version |
