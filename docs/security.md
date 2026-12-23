# Security

English · [简体中文](zh-Hans/security.md) · [繁體中文](zh-Hant/security.md) · [日本語](ja/security.md) · [Deutsch](de/security.md) · [Español](es/security.md) · [Português (Brasil)](pt-BR/security.md)

## Accounts and computer keys

An account password grants access to that account. Sign in on the computer to enroll it and in a browser to control it. Choose a password of at least eight characters with letters and digits. Each account has a fixed random salt. The client normalizes the password to NFC, encodes it as UTF-8, and derives keys using 600,000 PBKDF2-HMAC-SHA256 iterations and separate HKDF labels. Sign-in sends the proof for the authenticated origin. A hub's HTTPS loopback endpoint uses the `.local` name fixed by that hub's TLS certificate authority. The Host verifies a hub's root fingerprint and TLS connection before sending the proof. The server stores its SHA-256 verifier.

Each computer stores its own key, derived from the account's host root and the account and computer IDs. It also stores its enrollment token and the key used to identify itself to MCP clients. Phones and simulators that a computer provides have no key of their own: the computer's key and its signed switches cover them. A browser keeps the account's host and AI roots as non-extractable keys tied to its login and password epoch. A page that has loaded those keys can end that login using its own revocation handle, including when it detects that site storage was cleared.

## Session admission

The computer checks its local remote-access switch and enrollment status first. The browser's
`offer-v5` MAC covers the account, computer, password epoch, login, session, single-use host
nonce, page handle, device and offer SDP digest. The computer's `answer-v5` adds its answer digest.
The computer admits a browser to a device only while that device's switch allows browsers.
Each side verifies the proof before trusting the peer. Desktop control can be granted only
inside this authenticated session, after the browser requests it on the control channel.
Turning remote access off, removing a device or changing the password ends all affected
workspace and desktop access. An ICE restart retains the DTLS identity. WebRTC encrypts
media and input.

**My devices** can revoke an individual login. A reachable computer closes all desk and workspace sessions for that login and clears its staged transfers. An established session can continue during a signaling outage. On reconnect the computer checks enrollment status, applies revocations and synchronizes its queue before taking new sessions.

On Windows, remote access also requires a connected panel belonging to the user signed in at the
console. Sign in locally and open the Deskway panel to restore access. The network service
identifies the panel by its Windows account and session. Sign-out or panel loss ends all remote
sessions and withdraws new access, previews, vitals and remote audit reads. Only LocalSystem can
query panel presence on the UI pipe. Only administrators and SYSTEM can send the network service
its custom controls.

A locked Windows or macOS computer can still admit a workspace connection. Verification of the
computer password grants Terminal and Files to the authenticated browser login for the current
lock and signed-in workspace user, including on reconnect. The host keeps the verification only
in memory. It expires on screen unlock, user change or sign-out, host stop, login revocation,
Deskway account password change, or when remote access is turned off. With **Access while
locked** turned on in Deskway Host, which is off by default, the host skips this verification for
admitted browsers of the signed-in workspace user. The desktop stays locked, and AI sessions are
not affected.

## Password change and recovery

A password change revokes browser logins and withdraws AI clients. A computer applies its queued encrypted key changes in order, commits each update to disk and then acknowledges it. It can catch up after several offline changes. Remove a lost computer before changing the password. Redeeming a reset link revokes the same access and requires local sign-in at each computer.

## AI clients

A person enters the 16-character code shown by a local AI client or approves a remote MCP application through OAuth in a signed-in browser. The browser authenticates the approval and creates per-computer grants. An AI session needs an active grant, a signature from the client's P-256 key and **Allow AI control** on at least one device of the computer. Every call is then checked against the switch of the device it names and that device's level: View, Basic or Full. Administrator access is a separate permission, for computers only. MCP clients verify the computer's transport key using first-contact pinning.

For a local client, the browser binds the approval to the key it first received and checks the
entered code against the first 80 bits of the key's domain-separated SHA-256 hash. A changed key
requires denying the request and signing in again.

Installing or reinstalling a local AI client requires trusting the server that supplies the
program. After installation, only a deliberate reinstall can replace that program.

An admitted AI device can share the computer with up to seven other AI devices. Removing a
client or losing its grant ends that device's session. The panel can also disconnect a single
session. Disabling AI or pressing Stop ends all AI sessions on that computer. Caller IDs on
the proxy link identify windows for screen and input coordination. Authorization remains
bound to the device's session.

Every device has its own switch: browser access, AI level and, for a computer, administrator rights. A
browser signs it with the computer's key and the computer checks it, so the server can't turn
anything on. A device that a computer provides admits nobody until such a switch arrives.
Discovery and turning a device on grant nothing. The computer gives these devices random-looking
ids and never sends the server a serial number, UDID or address.

Full on a computer has the rights of the user running Deskway Host. That includes any ADB server and
WebDriverAgent on that computer, so Full there can reach the phones connected to it, whatever their own
switches say. Basic can use anything on the screen, a terminal window included.

When someone stops AI control on the computer, the host creates and saves a fresh resume nonce.
Every signed enable must include that nonce until the next Stop replaces it. The first one turns AI on
for its own device; the computer's other devices stay off until they are switched on. If saving
fails, the host keeps AI stopped in memory, warns in the panel and retries on a status change.

## Limits

- A server database copy permits offline password guessing. A server that serves a modified web page can capture a password typed into the page.
- Someone with the old password and a pending key change can derive that computer's new key. When someone knows the old password, automatic rotation relies on the server committing and delivering the correct update.
- Remote MCP keeps AI private keys on the server. A compromised server with such a key can replay a removed approval record within the authority of that grant.
- In local service mode the server can read the state of the computer on which it runs. A standalone server keeps that state on a separate computer.
- Names, kinds and states of devices, 480-pixel previews and AI audit records are readable by the server. Password proofs and computer keys protect session admission, while the server still controls routing and can interrupt access.
- While WebDriverAgent runs, any program on that computer can control the iPhone, iPad or simulator through it. It listens on loopback only. An ADB server has the same reach over the Android devices connected to it.
- On Windows, an administrator authorizes Host sign-in. The installer is unsigned.
- To notify, the server learns which terminals wait for an answer or have an unread result, by ID, never their names or output. With **Also when Deskway is closed** on, the notification goes through the browser's push service, which sees the server's address, the time and a message encrypted for that browser. Web Push uses only Google, Apple, Mozilla or Microsoft push services.
- An optional account webhook sends the terminal number and state to a public HTTPS endpoint you choose. It excludes terminal names and output. Protect the server state file and backups because they contain the webhook URL and push keys.
