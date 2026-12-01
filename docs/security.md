# Security

English · [简体中文](zh-Hans/security.md) · [繁體中文](zh-Hant/security.md)

## Accounts and computer keys

An account password grants access to that account. Sign in on the computer to enroll it and in a browser to control it. Choose a password of at least eight characters with letters and digits. Each account has a fixed random salt. The client normalizes the password to NFC, encodes it as UTF-8, and derives keys using 600,000 PBKDF2-HMAC-SHA256 iterations and separate HKDF labels. Sign-in sends the proof for the authenticated origin. A hub's HTTPS loopback endpoint uses the `.local` name fixed by that hub's TLS certificate authority. The Host verifies a hub's root fingerprint and TLS connection before sending the proof. The server stores its SHA-256 verifier.

Each computer stores its own key, derived from the account's host root and the account and computer IDs. It also stores its enrollment token and the key used to identify itself to MCP clients. A browser keeps the account's host and AI roots as non-extractable keys tied to its login and password epoch. A page that has loaded those keys can end that login using its own revocation handle, including when it detects that site storage was cleared.

## Session admission

The computer checks its local remote-access switch and enrollment status first. In order, the browser's offer MAC covers `offer-v3`, account ID, computer ID, password epoch, login ID, session ID, single-use host nonce, takeover bit, page handle, mode, an empty AI client ID, an empty AI grant ID, and the offer SDP's SHA-256 digest. The computer's answer uses `answer-v3` with the same fields in order and appends the answer SDP's SHA-256 digest. Each side verifies the proof before trusting the peer. An ICE restart keeps the same DTLS identity. Media and input use WebRTC encryption.

**My devices** can revoke an individual login. A reachable computer closes that login's sessions and staged transfers. An established session can continue during a signaling outage. On reconnect the computer checks enrollment status, applies revocations and synchronizes its queue before taking new sessions.

## Password change and recovery

A password change revokes browser logins and withdraws AI clients. A computer applies its queued encrypted key changes in order, commits each update to disk and then acknowledges it. It can catch up after several offline changes. Remove a lost computer before changing the password. Redeeming a reset link revokes the same access and requires local sign-in at each computer.

## AI clients

A person compares the digits for a local AI client or approves a remote MCP application through OAuth in a signed-in browser. The browser authenticates the approval and creates per-computer grants. An AI session needs an active grant, a signature from the client's P-256 key and **Allow AI control** on the computer. Administrator access is a separate permission. MCP clients verify the computer's transport key using first-contact pinning.

## Limits

- A server database copy permits offline password guessing. A server that serves a modified web page can capture a password typed into the page.
- Someone with the old password and a pending key change can derive that computer's new key. When someone knows the old password, automatic rotation relies on the server committing and delivering the correct update.
- Remote MCP keeps AI private keys on the server. A compromised server with such a key can replay a removed approval record within the authority of that grant.
- In local service mode the server can read the state of the computer on which it runs. A standalone server keeps that state on a separate computer.
- Computer names, 480-pixel previews and AI audit records are readable by the server. Password proofs and computer keys protect session admission, while the server still controls routing and can interrupt access.
- On Windows, an administrator authorizes Host sign-in. The installer is unsigned.
