# Protocol

English · [简体中文](zh-Hans/protocol.md) · [繁體中文](zh-Hant/protocol.md)

This page is the readable companion to `proto/messages.json`, which defines every message, field
and type, `proto/version.json`, which defines the current protocol version, and `proto/vectors.json`,
which defines every signed or MACed string. The Go
(`internal/proto`), Rust (`crates/wire`) and JS (`web/static/js/core/proto.js`,
`web/static/js/core/host-key.js`) implementations are checked against them by contract tests
(`go test ./internal/proto`, `cargo test -p deskway-wire`, `node --test "tests/contract/*.test.mjs"`).

## Channels

| Channel | Between | Transport | Discriminator |
|---|---|---|---|
| `signaling.browser` | browser and server | WebSocket `/ws/client` (login cookie) | `type` |
| `signaling.host` | host and server | WebSocket `/ws/host?id=` (device token) | `type` |
| `control` | browser and host | reliable, ordered data channel `control` | `t` |
| `move` | browser and host | data channel `move`: unordered, no retransmits | `t` |
| `file` | browser and host | data channel `file`: reliable; text = messages, binary = bytes of the one transfer active in that direction | `t` |
| `file-transfer` | browser and host | reliable, ordered data channel `file-transfer` for regular file uploads and downloads | `t` |
| `inspect` | browser and host | reliable, ordered requests about a device's apps, elements, log and notifications | `t` |
| `file-manager` | browser and host | reliable, ordered file metadata and job requests | `t` |
| `file-content` | browser and host | reliable, ordered reads from open file handles, using file-transfer framing | `t` |
| `terminal` | browser and host, or host and local window | reliable ordered data channel `terminal` or local stream. Text carries JSON and binary carries raw PTY bytes | `t` |
| `ai` | AI client and host | data channel `ai`: reliable, ordered; MCP JSON-RPC in fragments (AI sessions) | JSON-RPC |
| `tunnel:<port>` | AI client and host | data channel: reliable, ordered; the bytes of one TCP connection to a loopback port (AI sessions) | none |
| `ipc` | Windows network service and agent | named pipe; length-prefixed bincode frames of `platform::Call` (service to agent) and `PlatformEvent` (agent to service), after an HMAC handshake; video frames and clipboard bytes are raw frames | `t` |

Both picture modes use the H.264 video track. A desktop connection can also negotiate a receive-only Opus sound track in the browser.

The server relays signaling between a browser and a host. It sets identity itself (`user` and
`from` come from the login, never from the browser) and never reads `auth`: the host and the
browser verify the offer and answer end to end.

A session is for one device: `challenge` and `offer` carry `device` when it is one the host
provides besides itself ([Devices](devices.md)). Without it the session is for the host's own device,
whose id is the host's. `thumb.device` says the same of a preview.

A type name has the same meaning everywhere. When the same name appears on two channels
(`hello`, `bye`, `offer`), it is the same message as seen on each leg.

## Versions and capabilities

- **Protocol 18, in lockstep.** The server requires the current version on both signaling
  sockets, the host requires it during session negotiation, and the web client comes from the
  server. No peer carries code for another protocol version: no fallback and no compatibility
  field. What a server or computer saved before an upgrade is converted once when it is read. A change an older peer cannot follow raises the protocol version, and
  so does any change to what the AI client uses from the server, whether HTTP API or signaling.

- Each connection exchanges `hello {version, caps}`. On the host signaling socket, the server
  first sends `host-authority` with the enrollment status, epoch and current login and AI grant IDs.
  The host closes revoked seats and discards their staged transfers before fetching the HTTP key
  queue. Admission remains closed until synchronization succeeds. Live `host-revocation` messages
  apply immediately.
- The host's signaling hello adds `app` (the installed host program version), `machine`
  (CPU model, physical cores, logical threads and total memory in bytes) and, on a phone or
  tablet, `form`. The server saves the reported protocol version, `app` and `form` for offline display. It uses the protocol version
  for `upgrade-check`. The online list reports the current connection's `version`, `caps` and
  `machine` once its hello arrives. The server checks the protocol at signaling upgrade and in hello. The browser also checks the host's authoritative
  control-channel `hello`. The browser waits for that `hello` before handling other host messages,
  including pointer positions that can arrive first on the move channel.
- Capabilities say what a peer of the current protocol may leave out. The browser adapts to
  `caps` and never infers support from the OS name, the browser, timing or a missing reply:
  | Cap | Who | Without it |
  |---|---|---|
  | `input` | host | view only: no input is sent, input controls are hidden |
  | `desk` | host | no desktop: no picture, display switching or lock-screen note |
  | `clipboard` | host | no shared clipboard: a device whose clipboard its host cannot reach |
  | `files` | host | no files or pictures are sent to the desk: a view-only host, or a phone or tablet |
  | `touch` | host | fingers become pointer moves and presses. With it, `touch{points}` names every finger on the picture now, at most 10: a new one goes down, a known one moves and one no longer named is lifted |
  | `audio` | host | no audio transceiver offered, sound control hidden |
  | `workspace` | host | no browser Terminal or Files. Desktop-capable hosts also grant a desktop seat on the same control channel |
  | `shells` | host and browser | both live control hellos must advertise it to exchange shell settings and include the shell display name in terminal rows |
  | `replay-gzip` | host and browser | both live control hellos must advertise it for gzip terminal replay |
  | `vitals` | host | the server omits `vitals` on preview requests |
  | `inspect` | host | no **Apps**, **Elements**, **Log** or **Notifications** beside the screen |
  | `reprobe` | host | no **Measure speed again** in connection details |
- `shells` and `replay-gzip` are advertised only in live control hellos. `workspace` is also advertised in signaling.
- What a computer allows can change while a browser is connected: a phone's owner turns on control, or
  sound is turned off. The host then sends its control hello again with the caps of now, and the browser
  follows it without connecting again.
- A capability exists only while some current peer may leave it out. When every current peer
  has a feature, its capability and the checks for it are removed. Receivers ignore unknown
  fields.
- To add a message or field, add it to `messages.json` and update the implementations that use
  it. When a change requires a protocol bump, update `protocol_version` in `version.json` and
  the constants checked against it.

On the host signaling socket, `relay-list {probe, relays}` gives STUN addresses by relay ID
on connect. When a node comes online or is removed, the server sends an update if the
addresses differ from the last list. The computer replies with
`relay-rtts {probe, rtts}`, carrying the shortest measured round-trip time in milliseconds
for each relay that answered. The server matches the reply to the current list using `probe`.

## Computer previews and vitals

When a browser sends `watch {on:true}`, it receives the cached previews. A host can be asked
for a refresh while a browser of its account is watching, when its previews are missing or at
least 30 seconds old. The same check applies when a host sends its hello. The server sends
`thumbs {on:true}` at most once every 30 seconds on a host connection. It adds `vitals:true`
for hosts with the capability. A headless host with that capability answers with vitals alone.

The host sends `vitals {cpu?, memory, disks}`. CPU is a percentage rounded to one decimal
place, left out on Android, which does not tell. Memory is `{used,total}` in bytes, and each disk is `{name,used,total,system?}`, with
capacities in bytes and the name taken from its mount point or drive letter. The host marks
the operating system's disk with `system:true`. The server accepts one valid sample per request, includes it in
`devices`, and sends the updated list to watching browsers of the account. Going offline
clears the sample, previews, and request cooldown.

The browser measures round trips to the computer locally from WebRTC statistics.

## Notifications

Each `TerminalStatus` in a host's `status` carries `attention` while the terminal needs someone:
`waiting` (it waits for an answer, or a question is pending while it works), `done` or `failed`
(a result nobody has seen). A terminal whose pane has focus in the computer's Deyrion Shell reports
none (pane `focus`, then `blur`). The host sends a new status when the set changes.

Every page sends `visible {on}` on each new socket and when it comes to the front or leaves it. When
a terminal begins to need attention, the server tells each browser of the computer's owner once,
after five seconds for `waiting`: nothing while one of the browser's pages is in front; a web push
when the browser subscribed; otherwise `notify {device, terminal, number, state, count}` to its open
pages, which show it. A web push carries the same message, encrypted for the browser (RFC 8291) and
signed with the server's VAPID key (RFC 8292). `GET /api/push` returns that key and the browser's
current endpoint, `PUT /api/push {endpoint, p256dh, auth}` subscribes and `DELETE /api/push` stops.
The server accepts only HTTPS endpoints of the Google, Apple, Mozilla and Microsoft push services, and
forgets a subscription when its push service answers 404 or 410.

Account notifications are off by default. A signed-in browser reads preferences with
`GET /api/notifications` and sends same-origin JSON to `POST /api/notifications`. The `action` field
selects `enable` or `disable` for the account, or `mute` or `unmute` for one `event` (`waiting`, `done`,
`failed`). Both channels share these filters and a 30-second interval per terminal and event.

Use `webhook` with a public HTTPS `url` on port 443 and a `format` of `json` or `text`. Use `format` to
change the format, `test-webhook` to test delivery and `clear` to remove the webhook. Browser visibility
does not suppress webhooks. The server posts JSON once without following redirects or retrying.
The `json` format includes `event`, `terminal` (number) and `text`. The `text` format sends
`{"msg_type":"text","content":{"text":"Deyrion · #3 · done"}}` for a completed task on terminal 3.

## The computer you are using

```
browser / AI client          server                        host (each online computer of the account)
  |-- locate{where} -------->|-- locate{probe,where} ------->|   on every socket; again when a host comes online
  |<-- devices{..here..} ----|<--------- here{probe} --------|   only from the computer that is that place
```

This exchange is separate from connecting, and nothing else reads its result
(docs/session-lifecycle.md, "The computer you are using"). `where` holds at most 8 locators of
at most 128 characters each. `probe` is the server's id for the socket, so the host never
learns who asked.

## Connecting

The client opens signaling with its authenticated login and asks the computer for a single-use nonce. The nonce expires after 60 seconds. The computer checks the local switch, enrollment and offer MAC before accepting the offer. The browser verifies the answer MAC before applying the answer. Both MACs use the [authenticated transcripts](#authenticated-transcripts).

An AI offer includes a client and grant ID with a P-256 signature over the transcript. The computer requires the corresponding local grant and at least one device whose switch allows AI. It replies with its MCP transport-key signature, which the AI client verifies using its first-contact pin.

A browser is admitted to a device only while that device's switch allows browsers.

The client verifies the answer before applying SDP. ICE restart keeps both DTLS fingerprints.
A replacement connection uses a fresh proof and can reuse the signed page handle for retained
transfers. Terminal channels reopen their attachments under the terminal registry's existing
60-second transport-loss reservation.

## Session lifecycle

The complete lifecycle is specified in [session-lifecycle.md](session-lifecycle.md); this
section lists its messages.

- **Liveness** is determined by ICE consent freshness and the DTLS/SCTP state. There is no
  application-level keep-alive.
- **Recovery.** Losing the path does not end the session. The browser enters recovery on ICE
  `disconnected` or `failed` after the session was established; the host does so when ICE is
  disconnected or checking again after it had connected. The browser calls `restartIce()`,
  creates an offer and sends `restart{session, epoch, sdp}`. The host accepts it only if its
  DTLS fingerprint equals the session's. No new proof is needed, because the fingerprint ties
  the restart to the authenticated connection. The host then binds its local addresses again
  (opening new sockets for new addresses, contacting STUN and the relays again, trickling the
  new candidates and closing sockets of addresses that have disappeared) and replies with a
  signed `answer{epoch}`.
- **Deadlines** are the same on both ends: 30 s to connect (counted from the challenge) and 30 s
  to recover (counted from entering recovery). Whichever end gives up ends the session with
  `failed`.
- **Reasons** form a single list, used by both `bye` and the control channel's `end`: `left`,
  `taken`, `ended`, `busy`, `failed`, `gone`, `offline`, `auth`, `sync_pending`, `forbidden`,
  `permissions`, `no_desktop`, `no_terminal`, `locked`, `no_user_session`, `panel_unavailable`, `user_changed`,
  `view_only`, `denied`, `full`, `ai_off`, `idle`, `remote_off`, `browser_off`.
  Admission returns `auth` when the proof or enrollment fails validation, `sync_pending`
  while the computer synchronizes its keys, and `ai_off` when AI control is disabled.
  A browser takes one of sixteen workspace slots, including while connecting. The same
  login and page handle can replace their own session. Desk requests travel on the control channel.

## Signaling loss and server restart

Losing signaling ends nothing, and the server sends no `bye` when a socket drops.

```
host                       server (restarted)                 browser
  |-- hello, status{holder:{session S}} ->|                        |
  |                                       |<-- hello, attach{S} ---|
  |                                       |--- attached{S,online}->|  the holder's user is the login's
  |<------- restart{S, epoch, sdp} -------|<-- restart{S, ...} ----|  (only if ICE needs it)
```

- A host's `status` names the desk session in `holder`, AI sessions in `ai_sessions`, and
  browser sessions in `workspaces`. `proxied` lists the devices it provides (`ProxiedDevice`), each
  with the `holder` of its own screen. Each holder gives the session ID, device credential,
  device name, account and establishment state. The host sends status after each connect and
  when its status changes. The server keeps the session records (`internal/server/sessions.go`).
  Every session it names is live and can be routed after a server restart. A live session
  missing from a later status ends and its browser receives `bye{ended}`.
- A session belongs to the browser that started it (its account and browser record), not to a
  single socket. Any socket of that browser may speak for the session, and the session's
  messages go to the socket that last spoke for it. After a server restart, the session belongs
  to the browser whose device credential the host's status names.
- Whenever its socket comes back, the browser sends `attach{session, device}` for each session
  the server has already answered for (a nonce arrived). A session that has not been answered
  for yet sends its `challenge` again instead, and the same nonce comes back. The server binds
  the session to the socket and replies `attached{host}` (`online` or `away`), or `bye{gone}` if
  it does not know the session or the session belongs to another browser. After a server
  restart, an attach for a session that is not yet known waits for the host's first status (the
  page's own deadline bounds the wait). A challenge for a computer that has not been heard from
  since the server started waits for that computer to connect (`presence{away}`, then
  `online`, after which the page asks again). A computer that the server saw go offline has its
  challenge refused with `bye{offline}`.
- When a host's socket drops or comes back, every page with a session on that host is told with
  `presence{host: away|online}`. A recovering page restarts again when the computer is back, and
  a connecting page resends whatever was not answered.
- A session that never became live is removed when its nonce expires (60 s), and its page is
  sent `bye{failed}`.
- The device list's `controller {device, name, connecting}` is built for each browser from the
  host's desk holder, with `device` determined by comparing against that browser's own device
  credential. The list contains only the account's own computers (nothing is shared between
  accounts; see docs/accounts.md), so the holder is always a device of the same account.
- A browser starts or claims sessions only on its own account's computers, and speaks only for
  its own sessions. A host speaks only for sessions addressed to it.
- Each session has one relay configuration, the same for both ends: the main relay (with its
  TLS path) when the server has one, and the online regional node nearest the host by the
  host's own measurements. The server sends it to the controller as `ice{session, epoch: 0, ice}`
  before it forwards each `challenge` to the host, and includes it in the `offer` it forwards to
  the host. An empty list means no servers (local mode, or a server without STUN or TURN): the
  peers use host candidates only. The TURN credentials name the session's account, which the
  relay uses to limit each account's traffic.
- Before an ICE restart, the controlling socket of a live session asks for fresh settings with
  `ice{session, epoch}` for a positive epoch. The server replies with `ice{session, epoch, ice}`
  and limits refresh requests to one per second per session. Controllers wait up to one second,
  then restart with their current configuration if no reply arrives. The server includes the
  current settings in the `restart` it forwards to the host; that list, and the one in the
  reply, replace the configuration, including when they are empty.

## Clipboard (RDP CLIPRDR model)

The host's clipboard state `{gen, owner, formats}` is the source of truth. The host assigns
`gen`, and the latest announcement wins. The formats are `text`, `html`, `image` (PNG, `w`, `h`,
`size`) and `files` (`items` with names and sizes). Nothing is sent while `clipshare` is off.

```
copy on the host:      host -> cb{gen:7, owner:"host", formats, text?}    (text inline if <= 48 KB)
copy in the browser:   browser -> cb{formats, id}  host -> cb{gen:8, owner:"browser", formats, id}   (once placed)
                                             or -> cberr{gen:8, id, why}                   (not placed)
paste on the host:     host -> cbreq{gen:8, format, id}
                       browser -> cbdata{gen:8, format, id, text|html}            (small)
                            or -> cbdata{gen:8, format, id, size} + file put{id, gen:8, ...}
                            or -> cberr{gen:8, id, why}
Get it here (host owns): browser -> cbreq{gen:7, format:"image"|"files", id, i?}
                       host -> cbdata{gen:7, format, id, size} + file meta{id, gen:7}, bytes, fin{id}
```

- The browser announces only the list of formats. The host puts placeholders on its OS clipboard
  (delayed rendering) and requests the data with `cbreq` when something on the host pastes. The
  host answers the announcement only after the platform reports that the placeholders are in
  place (`ClipboardAnnounced`). The host echoes the announcement's `id`. The browser accepts the
  acknowledgement only if that `id` matches its pending announcement. If the placeholders cannot
  be placed, the host answers with `cberr` carrying the same `id` (`denied` when sharing is off or a secure desktop is active, `io` when the
  clipboard is busy), and the browser announces again at its next check. A paste waits at most
  30 s (`clipboard::RENDER_DEADLINE`). A format the browser did not provide stays empty for
  that generation (Windows asks again within the same paste).
- Text or HTML larger than 48 KB (`INLINE_MAX`), and every picture, goes over the file channel.
  The browser answers with `cbdata{size}` and sends `put{id, kind: "image"|"text"|"html", gen}`
  with the request's id; in the other direction the host sends `meta{id, gen}`, the chunks and
  `fin{id}`. The browser also requests host text larger than 48 KB on its own (`cbreq` with
  format `text`) and writes it to its clipboard when it arrives.
- A request for an older `gen` is answered with `cberr{why:"gone"}`, and with sharing off with
  `cberr{why:"denied"}`. The requester may cancel with `cberr{why:"cancelled"}` (and with the file
  channel's `cancel` for bytes already in transit); the host then gives the OS no data.
- `clipshare{on}`: the host sends the setting when the channel opens and whenever it changes,
  including changes made in its panel. The browser requests a change with the same message.
- If the device list marks the session's computer `here`, the browser leaves `clipshare` alone
  and ignores clipboard announcements and requests.
- With sharing on or off, Desktop **Images** places a single selected picture
  on the host's clipboard with a file-channel `put` of kind `image` without `gen`, then sends
  the paste keys after `done`.
- Paste keys are ordinary keys.

## Video, input, files

- `view{w, h, maxW, maxH, fps}` is sent in the offer, when the channel opens, when the stage has
  kept a new size for 200 ms, when the device pixel ratio changes, and when a zoom gesture ends
  (never on each step of a resize or of a zoom). `w` and `h` are the stage in device pixels multiplied by the zoom. `maxW`, `maxH` and
  `fps` describe the largest size that MediaCapabilities reports as smooth for H.264 High at the
  level that size requires (the viewport is used when the API is missing); `fps` is 30 when that
  size is also smooth at 30 frames a second, else 24. The host encodes at
  `min(display, constraints)`, preserving the aspect ratio, at the lowest H.264 level that can
  hold it. Once the viewer has vouched for a decode box, the size is limited by the encoder's
  highest level; until then the offer's `profile-level-id` limits it, because browsers offer
  level 3.1 regardless of what they can decode. Each new size starts with a keyframe.
- `capture{v}` is `no-display` or `ready`. On `ready` the browser requests `capture-keyframe`
  and waits for the next presented frame (`requestVideoFrameCallback`).
- The signaling `audio` cap invites a receive-only audio transceiver in a desktop offer.
  The host answers with stereo Opus at 48 kHz, using an SDP stream ID separate from video.
  On the control channel the `audio` cap offers the sound switch. The browser sends
  `audio{on}` when the channel is active and whenever its sound setting changes. The host
  captures only while the browser wants sound, the host allows it and Opus was negotiated.
  The host can withdraw the cap with a new hello. Re-enabling it takes effect on the next
  connection.
- Keys are sent as positions (`k{c, d}`, `KeyboardEvent.code`). The host looks them up in a
  single table of every code (Windows set-1 scan codes and macOS virtual keys, as Chromium maps
  them). A code with no matching key on the host is logged once and skipped.
- `sync{locks, mods}`: browsers report modifier state only together with an event. So after the
  session starts, and whenever the page gets focus or becomes visible, the first key or pointer
  event sends a `sync` first, including modifiers the page itself holds (such as those of the
  on-screen keyboard). A modifier released without having been pressed on this page also sends
  one. The host sets its toggle keys and modifiers to match. On a Mac, browsers deliver no keyup
  for keys released while Command is held, so the browser releases them when Command goes up.
- `kc{ch, mods}` carries a character with modifiers (for example Ctrl tapped on the on-screen
  keyboard, followed by a letter from the phone's input method). The host finds the character's
  key in its own layout and types the combination, or types the character as text if the layout
  has no key for it.
- `layout{name, labels, shift}` describes what each key types on the host, without and with
  Shift. It is sent at session start and when the active layout changes (detected at the next
  key press). The on-screen keyboard draws these labels, and draws a US keyboard until they
  arrive.
- The host admits authenticated browser sessions while the workspace is locked.
  After the control hello, it sends `workspace-access{reason?, account?}`
  and sends it again when access changes. An absent reason means Terminal and Files are ready.
  Reasons are `locked`, `no_user_session`, and `view_only`. A locked console account
  that can be verified is identified by `account`. If a locked status is sent without an account,
  the host retries the lookup every 250 ms and sends the account as soon as it is available.
  The status applies to this session.
- The browser may send `workspace-unlock{password}` on the authenticated, end-to-end control
  channel of either workspace mode. The host replies with
  `workspace-unlock-result{result, tries?, seconds?}` using `ok`, `wrong` with
  attempts left, `wait` with whole seconds left, or `unavailable`. Five failed
  verifications across the host start a five-minute cooldown. Successful verification
  clears the failure count and lifts the lock refusal for the authenticated login during
  the current lock and console sign-in. Its pages and reconnections receive a ready workspace
  status. The physical desktop stays locked. The verification is held in host memory and expires
  on screen unlock, workspace user change or sign-out, host stop, login revocation, Deyrion
  account password change, or remote access off. The audit log records actual password checks.

- Pointer: `m{x, y, s}` (absolute) and `mr{dx, dy, s}` (relative, used in Pointer Lock, a
  session mode that Esc leaves) are sent on the move channel with a single increasing sequence
  number, as the mouse moves (`pointerrawupdate` where the browser has it, else `pointermove`),
  at most one every 8 ms; motion within that gap goes in the next one. After an `mr`, button
  presses leave the pointer where it is until the next `m`. When no new move follows for a whole
  animation frame (the motion has stopped), the last `m` or `mr` is sent again on the control
  channel with the same sequence number. The host drops the duplicate
  if the first copy arrived, so a move lost at the end of a motion never leaves the pointer
  behind. `cp{x, y, v, s}` carries the last sequence number applied when the position was read.
  In absolute mode the browser ignores reports older than its latest move. In Pointer Lock the
  browser draws the visible cursor at the latest reported position, even while newer moves are
  in flight. The first movement after Pointer Lock starts or ends is discarded, because Chrome
  reports a spurious jump there. Wheel motion, `w{dx, dy}` in CSS pixels, goes on the control
  channel summed over an animation frame, and before any button press that follows it.
- Files to the host: `put{id, kind, items}`, then `ready`, then the bytes, then `done{id, names}`
  (or `err{id, why}`). Either side may send `cancel{id}`. Files are saved to Downloads/Deskway
  and put on the clipboard; an image is only put on the clipboard. The end of a download is
  `fin`, because the name `end` is already used for the control channel's session end.

## Browser file transfers

The browser opens a separate reliable, ordered `file-transfer` channel after the control hello
confirms `workspace`. There is one active transfer. Attempts use increasing nonzero 32-bit
IDs in the browser page, with the same ID across reconnects for the same attempt. Each binary
frame starts with that ID and a 64-bit offset from the start, both unsigned
big-endian, and carries up to 16,372 bytes. The complete frame is at most 16 KiB. A receiver
grants four payloads of credit initially and returns credit through the absolute offset in
`ack` after consuming data. A sender waits for credit before reading any further. The host
services the terminal and file manager channels before queuing another transfer frame. Waiting for
data, credit or a reply times out after 30 seconds and interrupts the channel attempt.

- For `upload{id,path,name,size,folder_stamp}`, the host validates the destination and stages the file before
  sending `ready{id,size,offset}`, which grants initial credit at the staged offset. An existing
  regular file instead prompts with `conflict{id,size,modified}` (Unix seconds). The browser
  answers `replace{id}` or `cancel{id}`. The host acknowledges writes and the browser sends
  `finish{id,offset,sha256}` after all bytes are acknowledged. The host hashes the staged file
  and, under the desk-seat guard, checks the staging path still names that file and publishes it
  before replying `done{id,offset}`. On Windows, the host waits up to five seconds for the
  worker's publish reply after sending the request. If that wait expires, it records
  `error{id,why:"unconfirmed"}` as the terminal result. The file may already have been
  published. The host prompts if a destination appears before the no-replace rename. If an
  approved destination changes in identity, modification time or size, the host sends a new `conflict` with `changed:true` and waits for a fresh answer. Interrupting
  that question keeps the original approval, and a resumed attempt checks the destination
  and asks again if it still differs.
  Only regular files are eligible for replacement.
- For `download{id,path,entry,limit?,entry_stamp}`, the host opens one regular file and checks its size
  against the optional byte limit. It replies `ready{id,size,offset:0}`. The browser grants initial
  credit with `start{id,offset}` at its written offset and acknowledges bytes as it consumes them.
  The host checks the original size and modification time, hashes the open file to EOF, and
  checks the count against the advertised size. It rereads the written prefix on resume.
  After the last acknowledgment it sends `finish{id,offset,sha256}`. The browser compares the
  digest with its incremental hash, closes a streaming destination or retains the verified bytes
  in memory for Save, then sends `done{id,offset}` and receives the host's echo. After `finish`,
  a resume at EOF reuses the digest. A browser that has finished locally can reply to `ready`
  with `done` at EOF. Digests are lowercase SHA-256 hex in both directions.
- An authenticated page reopens the channel on recovery and sends `resume{id}`. It may resend the
  initial request if it has received no offer response. The host repeats any terminal result
  still pending on that ID. The start offset of a new attempt is zero.
- The browser can send `cancel{id}`, or `error{id,why}` for local I/O, protocol, or integrity
  failures. The host sends `error` when a transfer fails or is cancelled, after cleaning up
  any staged upload.

## Unified browser sessions

All browser offers carry the same receive-only video and audio sections and the `control`,
`move` and `file` data channels. Terminal and file management channels open when needed.
A Host without a desktop answers with inactive media.

An authenticated, active browser requests the desktop with `desk-open{display?, view, force?}`.
The host replies with `desk-opened` or `desk-refused{why, holder?}`. A holder with input in the
last ten seconds or recovering causes `active`; a confirmed request sends `force: true`.
A displaced holder receives `desk-closed{reason: "taken", by}` and keeps its peer. The current
holder's `desk-close` releases input, pauses capture and sound and returns
`desk-closed{reason: "held"}`. The held seat expires after 30 seconds with reason `left`.
The desktop indicator and privacy cover end as soon as capture is paused. A held seat
alone does not indicate active use. The browser reports `files-view{visible}` on the
control channel when it shows or hides a drive list, folder or preview. This advisory message grants
no access. The host also tracks attached terminals and active file transfers independently.
A fresh grant or resume starts with an IDR. Local Disconnect sends reason `ended`.

The host sends the full `terminal-list` once per control channel. Later revisions include
whole added or changed rows, removed IDs, and replacement order and groups when changed.
Each revision can span frames. Concatenate the fields for that revision and apply when
`more` is false. Revisions are sent at most once per second except when a terminal holder
changes. A last-output-time-only change can send at most once per ten seconds.

Each row has a `group` ID. An entire revision carries the ordered definitions
`{id, name, kind, color?, directory?}`, including empty custom groups. Custom groups appear first,
then workspace groups by name. A workspace group takes its name from the folder it represents.
The controller receives workspace IDs and names. Only local pane status includes the folder paths
for workspace groups. Group definitions, notifications and plugin states stay off
signaling. A row can include `notice{text, at}` and `status{state, plugin}`. The latter is present
for the `working`, `waiting` and `done` states of a [program report or rule](terminal-status-rules.md).
Optional `status.reason` identifies `permission`, `question` or `auth` when waiting, or `error`
on a failed finished turn. Older clients display all finished turns as done. Optional
`status.unread` marks a result awaiting acknowledgement on the host.
The controller and Shell use `last_output` with their own saved timestamps to mark unseen output.
A rule in `idle` omits `status`.
A row can include `program`, the matching rule's ID while its program is running, including
while idle. It is sent on authenticated control and to the local pane. The host identifies the
program from the terminal's local processes. Process names and IDs stay on the host.

`terminal-group{seq, op}` requests an edit. The `op` object is tagged by `kind`.

| Kind | Fields |
| --- | --- |
| `create` | `name`, `color`, optional `directory` and `terminal` |
| `update` | `id`, optional `name`, `color` and `directory` |
| `delete` | `id` |
| `assign` | `id` and exactly one of `terminal` or `workspace`, with optional `before` for a terminal |
| `unassign` | `terminal` |

An empty `directory` clears the custom start directory. The host responds with
`terminal-group-result{seq, ok}`. The local pane link accepts the same messages before binding.
When **New group…** is chosen from a terminal's **Move to group** submenu, the
client sends the terminal ID with `create` so the host creates the group and assigns the terminal
in the same operation.

For a terminal assignment, `id` is a custom group or the terminal's current folder group.
Assigning within the same group reorders the terminal. The
optional `before` names a different live terminal in the destination. Omitting it appends to that
group. An invalid anchor or another folder group is refused. `unassign` returns a terminal from a
custom group to its current folder group and overrides that folder's rule until the terminal
changes folders. A folder assignment routes terminals in that folder to a custom group and takes
no position. An explicit custom assignment follows the terminal across folder changes.

The host saves group order with its group settings and publishes the same member order in the
authenticated terminal list and local pane status. Newly opened and newly arriving terminals follow
existing members in the destination group.
Positions refer to live PTYs and are removed when those terminals end. The lightweight signaling
status keeps its departure order for returning to a recent terminal.

The Shell window's pane layout is local. Merging a pane into another tab preserves its
terminal attachment and group assignment.

In either workspace mode, the browser's authenticated rows include `closable` for the receiving
session. A browser can send `end-terminal{id}` for a row with `closable: true`. The host checks
that the browser session is still admitted and that the terminal is attached to that session or
is detached without an active reconnect reservation for another session. It replies with
`end-terminal-result{id, ok}`. A successful close updates the terminal lists through the normal
status flow. When the requesting browser holds the terminal's attachment, the terminal channel
sends `closed` and the browser opens the terminal chooser on the same connection.

The browser sends `terminal-rename{id, name}` to rename a terminal it can list. An empty name
clears the custom name. It sends `terminal-seen{id}` to clear alerts on a terminal it holds.
A session may attach up to 32 terminal channels, with independent output and credit.

On the authenticated control link in either workspace mode, the browser sends `shells{}` when it
opens the terminal picker. The host responds with `shell-settings{shells, current?, directory?}`.
Reads received before a settings reply is sent share that reply. A read received during a write
waits for the write to finish and its result to be sent.
Choices are `{id, name}` records, capped at 16. The current choice is the effective shell, and the
directory is the start location resolved at the time of the read. A failed read returns an empty
list and omits both optional fields. `set-shell{seq, id}` saves a detected choice for future interactive
terminals on the computer. The host rejects changes without workspace access, including view-only
sessions. The host replies with `set-shell-result{seq, ok}`. The browser waits for its outstanding
write result before sending another write. If a read or write is in progress or its reply is waiting
for control-channel credit, the host rejects an overlapping write with `ok: false` for its sequence.
The host retains one such rejection while the control channel is blocked. After success the browser
reads `shells{}` again. The host window uses the same request and reply shapes on the authenticated pane
route. The pane driver writes one reply and closes that connection without binding a terminal.
Closing the settings dialog cancels its pending read. A shell change already in progress continues.

A browser session with the `desk` and `input` capabilities and the current terminal attachment can send
`open-terminal-url{seq, id, url}` from the terminal link menu. The host accepts absolute
HTTP(S) URLs with a host, no credentials or control characters, and at most 4 KiB. It dispatches
through the active workspace user and sends `open-terminal-url-result{seq, ok}`.
The result indicates whether the operating system accepted the dispatch.

## Beside the screen: inspect and AI marks

A session whose hello has the `inspect` cap may open the `inspect` channel, on a computer while its
workspace is open and on a proxied device at any time. `ask{r, op}` is one request of the
device's workspace: `op.op` is the name of a tool in `proto/tools.json` and the other fields are its
arguments. The session's device lists its tools, and only those listed work. Requests are carried
out one at a time, in order. The host answers with `answer{r, part, more}` messages of at most
48 KiB, whose parts together are the JSON text of `{result}` or `{error: {code, message, next}}`.
Requests that change something (`app_open`, `app_quit`, `app_uninstall`, `ui_act`, and acting on a
notification) need the session to hold the device's desktop seat and a host that is not view-only;
others are answered `denied`. Installing an app, commands and files are not asked for here.

While an AI client acts on a screen, the host sends `ai-act{display, points?, area?, ms}` to the
session that holds that screen's seat, as the action begins. The browser draws it over the picture
for a moment. It is not part of the picture, so no screenshot or recording has it, and a message that
finds the control channel full is left out.

## File manager and content

The browser opens the `file-manager` and `file-content` channels after the control hello
confirms `workspace`. Directory and entry references are scoped to the admitted workspace lease.
Metadata messages carry a browser request number `r` and have a 64 KiB frame limit.

A path is an array of unpadded base64url components; the empty array is the root. On Unix the
root is `/` and the tokens preserve the original bytes. macOS resolves existing names and rename
collisions using the volume's case and normalization rules. On Windows the first token of a
filesystem path is a drive or UNC share, names use UTF-8 where possible and a 0xff byte followed
by UTF-16LE units for names with unpaired surrogates, and the drive listing has `roots:true`.
Entries carry Unix `mode` and `owner` where available, or an `attributes` list containing any of
`read_only`, `hidden` and `system`. A macOS privacy denial appears as `denied` at the requested
folder. When the host's two filesystem workers are occupied, requests answer `busy`.

- `list` builds a sorted, bounded index. An opaque cursor is valid for the same lease, directory
  identity, sort order, and visibility options. Folders stay first in both directions. A stale
  cursor asks the browser to reload the first page.
- `image_cache` prepares the workspace user's image cache and returns `image_cache_dir` with
  a stamped directory for uploads and its absolute path for inserting into the terminal.
- `places` returns native path components. `resolve_dir` accepts absolute path text or a stamped
  directory and returns the stamped directory with its canonical host path when representable as text.
  `mkdir`, `ensure_dir` and `rename` operate on scoped references. A folder upload creates its relative directory tree with
  `ensure_dir`, then sends regular files using `file-transfer`.
- Name searches use `job_start`, `job_next` and `job_cancel`. Each pull supplies a bounded
  batch and reports examined entries. The host stops at 15 seconds, 100,000 examined entries,
  or 500 matches.
- `content_open` returns a lease-scoped handle, size, MIME type, and preview kind for eligible
  files. `content_close` releases the handle. Each `range{id,handle,offset,length}` gets its own
  `stream_ready`, then the regular start, acknowledgment, finish, and done exchange. Binary
  offsets start at zero within the range. Range attempts restart after interruption.
- `inspect` returns per-entry eligibility for the system bin and default-app opening.
  `open_default` dispatches an eligible regular document in the workspace user’s session.
  With the live control capability `file-browser`, `open_folder` opens a stamped FileDir and
  `reveal_entry` selects a stamped FileRef in Explorer or Finder. Neither accepts a raw path.
  The browser routes these actions only to the computer identified as local.
- `job_start` accepts `copy`, `move`, `delete`, `zip`, `extract`, `search`, and `tree`.
  `job_next` returns progress, search hits, relay tree items, conflicts, issues, or a terminal
  state. Answer a conflict with its live `seq` and an allowed choice. Optional `rest` applies
  the choice to subsequent conflicts of the same kind. `job_cancel` stops future work.
- `archive_info` validates extraction metadata and returns a revision and size estimate.
  Extraction revalidates the archive, checks names, entry types, counts and inflation
  limits, and verifies each file’s size and CRC before publishing it.
- `zip_download` produces a Stored ZIP with a bounded credit window and a SHA-256 at
  `finish`. Size may be omitted in `stream_ready`. The terminal `finish.offset` reports
  the total length. Named archives use Deflate and publish after the central directory.
- `text_save` uses the content frame and credit. The host acknowledges uploaded bytes and
  verifies the declared size and SHA-256. `text_saved` returns a new revision.
  `text_changed` supplies the current version for a fresh attempt. An `overwrite` value
  approves that version only.
- Every transfer names the `folder_stamp` of its destination folder or the `entry_stamp` of the
  file it reads, from a listing. The workspace validates the stamp while pinning the object.

## Terminal

The browser offers a terminal when the live host advertises `workspace`, verifies the answer as
usual, and waits for the control hello to confirm the capability.

The browser sends `open{rows, cols, id?, new?, take?, force?, holder_rev?, group?, replay_limit?}` when a Terminal view needs an attachment and can
size the emulator. An `id` returns to that shell. `new: true` starts a login shell. The host sends `error{why: "open"}` when the requested terminal is unavailable,
for example if it ended or is attached elsewhere without `take: true`. It sends
`error{why: "start"}` when a system error prevents starting the shell or opening its PTY.
The frame requires either `id` or `new: true`. `take` requires `id`. `force` and `holder_rev`
each require `take: true`, and they are mutually exclusive. An invalid combination yields
`error{why: "protocol"}`. The host assigns IDs in increasing
order for its lifetime and sends `opened` before any binary output. Each channel has one
attachment. The controller uses the terminal channel state and the announced replay byte count
for opening progress. With gzip, the count is encoded bytes on the wire. Its rendering phase starts
when all replay bytes have arrived and continues through the emulator’s write callbacks and first render.
Starting in protocol 11, an optional positive `replay_limit` limits the retained history sent on that
attachment, up to 1 MiB. The controller normally requests 80 KiB. The host starts at a whole UTF-8
character and VT sequence, restores the terminal state at that boundary, and applies gzip after
sizing the history. If the starting boundary falls inside an alternate-screen interval, replay
starts at that interval's entry when retained, or uses all retained history if the entry has been
evicted. This may exceed `replay_limit`. The host includes `truncated: true` in `opened` only if
the resulting start leaves out earlier retained bytes, along with the attachment's `holder_rev`.
To request all retained history, the controller releases that attachment and reopens without
`replay_limit`, with `take: true` and the attachment revision plus one for the release. This
revision identifies the same session's released attachment.
To switch, the browser sends `close`, closes that channel and opens a fresh `terminal` channel on the
same connection, within the per-session limit above.
Binary messages carry raw bytes in both directions. `resize{rows, cols}`
changes the attached PTY size. Ending the desk session, losing the terminal channel or
sending `close` detaches the browser. An ICE restart on the same connection preserves its
attachment and credit.

The host waits for the browser's control hello before sending its own. `opened` always
carries the terminal's `id` and display `number`.

A browser admitted to a `workspace` sends `open{id, take: true}` when the person chooses a
terminal. A bound pane in Deyrion Shell uses the same request. If the current attachment sent
input bytes in the last ten seconds, the host replies `error{why: "typing", holder}`. The
person can confirm with a fresh `open{id, take: true, force: true}` request.
The displaced attachment receives `detached{reason: "taken"}`. The session, Files and active
transfers continue. The new attachment receives any pending PTY output and exit code.
The authenticated terminal list is published as soon as a holder changes. Other presentation
updates are limited to one list per second.

An `open{new:true, group}` or local `bind{id:null, group}` asks the host to start a shell in that
group. A workspace group starts in its folder. A custom group starts in its saved folder if set,
otherwise it uses the last used directory. The list reports the current group in `group` and the
current folder group in `workspace_group`. The registry initializes the folder from the PTY's
actual starting directory. Valid local PTY directory reports update it on Windows. On macOS and
Linux it follows the working directory sampled from the local shell process.
A local `focus` clears the notification and bell on its bound pane.

The local terminal window uses the same messages and byte credit over a persistent TerminalPane link per
pane. On Windows, its dedicated UI-pipe connection starts with the JSON request
`"TerminalPane"`. Subsequent frames use a 32-bit little-endian length, a tag (0 for JSON, 1
for PTY bytes) and up to 16 KiB of payload. macOS uses an in-process connection. The host replies to
`bind` with `bound{id, shell?}`, which can include the shell display name assigned at launch. The window
drains queued frames after the driver finishes.

The host accepts `terminate` only from an attached session and replies
with `closed` after the shell and jobs are gone. On failure it sends `error{why: "close"}`
and keeps the attachment. The host sends `exit{code}` after the final output, using a negative
number for a signal. Once the browser has processed the preceding output, `closed` or `exit`
opens the chooser for the current terminal. If the controller sent `terminate` from
**Close the terminal and disconnect**, either reply completes the disconnect. An attachment
failure carries `error{why}`.

The host keeps the most recent 1 MiB (1,048,576 bytes) of output per PTY in memory and keeps
draining each PTY while detached. When trimming, it tracks UTF-8 continuation bytes and
the terminal parser's escape states and discards through the next ground boundary. This
also discards an escape string longer than the whole buffer. On return, an `opened` message
with `replay` gives the wire byte count before live output. The replay includes the latest
DECSET and DECRST settings, text attributes and palette overrides at the cut, followed by the
retained PTY bytes. Protocol 16 allows up to 4096 bytes for this prefix. When both live
control hellos include `replay-gzip`, the host may send `encoding: "gzip"` and one gzip stream
if that stream is smaller than the raw replay. The browser advertises the capability only
when it can create a gzip `DecompressionStream`. Without `encoding`, the replay is raw.
Live output is always raw. Credit and acknowledgements count wire bytes. The browser
acknowledges the end of replay after writing the decoded output, then enables input.
A decompression failure ends the attachment as a protocol error.
Once the emulator acknowledges replay, the host applies the latest size and attempts to
notify the foreground program even when the dimensions are identical. It logs a failure
and continues with live I/O. On Windows the size is set with `ResizePseudoConsole`.
ConPTY controls whether it emits a redraw at the same size. Deyrion forwards the emulator's
UTF-8 bytes and replay restores the modes observed in ConPTY's output. ConPTY can remove
bracketed-paste markers for a program without virtual terminal input enabled, in which case
the paste arrives as text.

Interactive PTYs advertise `COLORTERM=truecolor`, and the emulator renders true-colour SGR
values. When the PTY forwards `OSC 10;?`, `OSC 11;?` or `OSC 12;?`, the host replies on the
PTY input in sequence with typed input, using the request's BEL or ST terminator. The reply
uses the current foreground, background or cursor colour and does not require an attachment.
The host omits each answered query from live output and replay. The emulator applies palette
changes from OSC 4, 10, 11 and 12 and the corresponding resets from OSC 104, 110, 111 and 112.
RIS restores the initial palette in the host and emulator.

Host `status` carries `terminals`. Each entry has `id`, `number`,
`since` (creation time in Unix seconds), `attached`, `name` and the verified `cred` when
available. `here: true` means the window at the computer was the last holder. `attached`
tells whether it still holds the terminal. For that holder, `name` is `This computer` in
the host's language and `cred` is absent. The server forwards `here` from a host with `desk`
and `workspace`. The browser uses its own language for a terminal left at the computer when it
receives `here`. Without `here`, it uses `name`. While detached, `left` gives the departure time
in Unix seconds. The server resolves the current device names and forwards the list without
sign-in ids in the account's `devices` list. AI clients do not receive it. The host measures each shell's 24-hour
detached lifetime with a monotonic clock.

Messages are at most 16 KiB so one message cannot monopolize the SCTP association. The PTY
reader drains into a bounded queue. The host pauses delivery to the browser when the channel
buffers 64 KiB and resumes below 16 KiB, leaving room for control messages while avoiding
constant stop and start. The host also caps output
at 128 KiB awaiting `ack{bytes}`, which the browser sends after xterm.js processes the
bytes. That second limit keeps rendering bounded even when delivery is fast. Live input can
continue while live output is paused. The browser starts with 64 KiB of input credit, enough
for four full frames while bounding the host's pending input. It queues the remainder
of a paste and sends it in order as the host returns credit with `ack{bytes}` after writing
those bytes to the PTY.

The host sends a browser `released` after committing an explicit `close`. The browser waits
for that receipt before closing the channel or opening its successor. A browser's terminal
stream that is lost can be reserved for its controller for 60 seconds from the first observed
loss. An explicit release returns a bound pane immediately.

### Terminal files and clipboard requests (protocol 11)

A controller can submit `resolve-terminal-path{r,id,text}` on `file-manager`. The host resolves relative
text with terminal `id`'s tracked working directory. The text `.` opens that directory and `~/`
uses the workspace user's home. The workspace user's file manager resolves and stats the path. A
`resolved-terminal-path{r,path,kind,size,dir,row?}` reply carries the canonical path, and the stamped
directory and optional file row needed by the existing Files actions. An unavailable working directory
returns `no_directory`. A missing path returns `not_found`.

Deyrion adds its data directory's `bin` to the PATH of its interactive terminals. Running
`deskway-send <file…>` accepts up to 20 regular files. The command writes a single
`OSC 7799;send;<token>;<base64url of {"paths":[…]}> ST` limited to the 4096-byte OSC body budget.
The host checks the 128-bit per-terminal token and sends `terminal-send-offer{id,paths:[...]}`
on `control` to the current controller. The controller shows the file names immediately and uses
`resolve-terminal-path` for sizes and preview availability under the workspace user's account.
A save or preview action uses the existing file transfer or content channel. Windows offers carry
plain absolute drive or UNC paths. Once a compatible image is ready on a touch device, the download
card offers Save to Photos alongside Save. Without a controller,
the host drops the offer and shows a short notice in the bound local pane when available.

The controller also recognizes live `OSC 52;c;<base64 UTF-8>` writes terminated by BEL or ST.
The controller immediately tries to write the text to its clipboard for both local and
remote terminals. Only a failed write shows a preview card with a Copy action to retry.
Clipboard reads and requests in replay history are ignored.

## AI sessions

An AI client's `deskway` connects the same way a browser does (challenge, signed offer with
`auth.k = "ai-v3"`, signed answer, epochs and restarts), with the differences listed below. The
design is described in [architecture.md](architecture.md), "AI control".

- **Channels.** There is no media track and no bandwidth estimation. `control` carries `hello`
  and `end`. `ai` carries MCP JSON-RPC 2.0 as text. A message is at most 1 MiB (`MAX_MESSAGE`)
  and is sent in fragments of at most 64 KB (`FRAGMENT`, `wire::mcp`), which the receiver joins
  in order. An answer over the limit is replaced by a `too_large` error. `tunnel:<port>`
  channels are opened by the AI side during the session. Each carries one TCP connection to that
  loopback port of the computer and is accepted only for a port that this session's `tunnel`
  call allowed.
- **Admission.** A host admits eight AI sessions, including sessions still connecting. The
  same device replaces its own session even at capacity. A ninth AI device gets `bye{full}`.
  Offers with media get `forbidden`. AI offers use the current grant and a fresh nonce.
- **Reasons.** `ai_off` means AI is disabled or was stopped at the computer. `idle` means no
  call was awaiting its reply and no tool call, reply or tunnel traffic passed for 10 minutes.
  The proxy connects again on the next call.
- **Status.** The host sends `ai_sessions` (a list of holders), `ai_state`
  (`off | on | stopped`), `ai_levels` (the level of each device AI clients may use) and `ai_input`
  (the devices an AI client acted on in the last 30 seconds). The server validates each holder and
  ignores a status over the cap. In the device list, `controller` describes the desk and `ai` the
  access: `state`, `level`, `browser`, `admin` and `sessions`, each with its `id`, `name`, `since` in
  Unix seconds and `paused`. `tools` holds the tool names of the device.
- **Pausing.** A browser sends `ai-control{device, session, action}` with `pause`, `resume` or `end`.
  The server passes it to the host. A paused session stays connected and its calls are refused
  with `paused`. The pause belongs to the AI client: sessions it opens later are paused too, until
  `resume`, `end` or a restart of the host. After `end` the client can connect again while the switch allows it.
- **Linked entries.** When two entries of one phone are linked, the server tells each host how the
  other entry is used: `linked-use{device, use}` with `free`, `ai` or `held` (a person has its screen).
  While it is not `free`, AI input through this entry is refused with `in_use`. When a person takes
  the phone over through one entry, the host of the other gets `release{device, by}` and ends the
  session on its screen as in any takeover.
- **MCP.** The computer answers `tools/list`, `tools/call` and `ping`. The client process
  answers `initialize` and reads the tool list from `proto/tools.json`. The proxy stamps each
  forwarded `tools/call` with a top-level `caller` (32 hex characters), and with a top-level `device`
  when the call is for a device the host provides besides itself. It sends a
  `caller/left` notification with that ID when the caller leaves. The ID is internal to the
  link. A call with a missing or invalid ID gets JSON-RPC error −32600. Tool errors include
  a code such as `ai_off`, `not_allowed`, `paused`, `in_use`, `offline`, `not_found`, `full`, `screen_changed`, `secure_desktop`, `no_user_session`,
  `view_only`, `invalid_args`, `unsupported`, `too_large` or `elevation_off`, with what
  happened and what to do next. An unanswered call sent before a disconnect may have taken effect.
- **Sign-in.** A new client signs in with `POST /api/login/ai {user}`, which works only while the
  account accepts AI sign-ins (`POST /api/ai/window`). An approved client sends `{ts, sig}` over
  `deskway-ai-login-v1` instead. `GET /api/ai/clients` lists the programs the server distributes,
  to signed-in browsers, as a JSON array with their SHA-256 hashes. `GET /download/{file}` serves them.
  The client posts its public key to `POST /api/login/device`. Both client and browser compute
  the approval code from `deskway-code-v3\nai\n<key>` (SPKI base64 key), using the first 80 bits
  of SHA-256 encoded as Crockford base32, in four groups of four. The browser signs for the key
  it captured when it showed the request.

## IPC (Windows)

`platform::Remote` implements `Platform` over the pipe with two enums: `platform::Call` (video,
audio, input, clipboard, files, power, desktop, service settings) and `PlatformEvent` (displays,
capture, audio, cursor, thumbnails, input desktop, layout, clipboard, transfer results, indicator
note). They are sent as length-prefixed bincode frames (`service/ipc.rs`). Both ends come from
the same build, so there is no version exchange; the HMAC handshake comes first. `VideoStart`
carries the viewer's constraints and the optional initial display id. A new platform
capability needs one call, one event and two implementations. The host's proto tests check the
`ipc` entries of `proto/messages.json` against these enums.

## Authenticated transcripts

The browser offer transcript starts with `offer-v5`, followed by account ID, computer ID,
password epoch as decimal text, login ID, session ID, host nonce, signed page handle, device ID and
the raw SHA-256 digest of the offer SDP. The answer uses `answer-v5` and appends the answer
digest. The AI `offer-v3` transcript keeps its existing fields. Each field is prefixed with its
32-bit big-endian byte length. [Host key vectors](../proto/host-key-vectors.json)

Updates use distinct domains for rekey, AI approval, AI grant, AI removal and the device switch. Rekey wraps the new computer key with AES-GCM using a random 96-bit nonce. HKDF-SHA256 takes the old computer key and length-prefixed `rekey`, account ID, computer ID, and source epoch as info. Associated data encodes the same four fields followed by the update ID and destination epoch. Both epochs use decimal text. Hosts acknowledge applied updates after writing them durably.

The device switch says who may use one device: the computer's own, or one it provides. Its transcript
starts with `device-switch`, followed by the account ID, computer ID, password epoch, update ID,
counter, device ID, allow bit, level (`view`, `basic` or `full`, an empty string while AI is off),
browser bit, admin bit, and resume nonce (an empty string when absent). The admin bit is valid only
for the computer's own device while AI is allowed there. Each device has its own counter.

`ai-switch` is the computer's one switch from before protocol 18. Nothing signs it any more. A
computer still reads one that was saved or queued before its upgrade and applies it as its own
device's switch: AI on becomes `full`, and browsers may open it.

A local Stop generates a random 16-byte base64url nonce for the new enable generation.
The host advertises it as `ai_resume` in status, including after AI is enabled again. Every
subsequent signed enable must include the current nonce. The host acknowledges an enable that
fails this check and applies only what it takes away. The enable that lifts a Stop leaves AI off for
the host's other devices.
