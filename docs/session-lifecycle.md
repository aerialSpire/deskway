# Session lifecycle

English · [简体中文](zh-Hans/session-lifecycle.md) · [繁體中文](zh-Hant/session-lifecycle.md)

A session is one controller (a browser page, or an AI client's `deskway`) connected to one
computer. A browser's session is for one [device](devices.md) of that computer: its own, or a phone,
tablet, emulator or simulator it provides. An AI client's is for the computer and all its devices, and
each call names the device. This document is the complete design of the session lifecycle. Every side implements
it, and every case below has a test (see "Cases").

## Principles

1. A browser session lasts as long as its peer connection. A page can replace its own
   connection. Signing out, revoking the login, changing the password or disabling remote
   access ends the affected connections.
2. The peer reports connecting, active, recovering or ended. Losing signaling alone preserves it.
3. The host admits up to sixteen browser sessions and eight AI sessions, counting attempts in progress.
4. One established browser session can hold the desktop seat. Each device a computer provides has a seat of its own. Terminal attachments have their own holders.
5. The desktop role releases held keys and buttons on leaving or losing its network path.

## Owners

| Side | Owner | Owns |
|---|---|---|
| Browser | `Computers` and `WorkspaceLink` | one peer and one published status per computer, desktop state, retention, connection method, stall watch and path sampling |
| Browser | `Connection` (`web/static/js/session/connection.js`) | the peer connection, negotiation, the state and its deadlines, re-attaching, the end |
| Server | `Sessions` (`internal/server/sessions.go`) | the session records: which browser each belongs to, which of its sockets carries it now, routing |
| Host | `peer::state::Machine` (per session, the same on every end) and `signal::Host` with its desk and slot registries | the peer connection, its state, deadlines and end, and admission to the computer |

Everything else (video, input, clipboard, files, the toolbar, the pages) reads the state from its
owner and asks the owner when it wants the session ended. Nothing else ends, restarts or times
out a session.

## Authority

Signaling associates each session with its authenticated login. A controller proves its authority by MACing the offer for the computer's current key and password epoch. AI clients prove possession of their own signing key and an active grant, and the computer checks the switch of the device on admission of a browser and on every call of an AI client. The local remote-access switch and enrollment status apply before admission.

## States

Both ends use the states `connecting -> active <-> recovering`, and any of them can move to
`ended(reason)`.

- `connecting`: from the challenge until the control channel opens.
- `active`: the control channel is open.
- `recovering`: the network path has been lost; the peer connection is kept and ICE is
  restarted. The page enters this state on ICE `disconnected` and on `failed` alike, because a
  phone returning from the background often reports `failed` immediately, and a restart may
  still recover the path. The host enters it when ICE starts checking again after it had
  connected, just as on `disconnected`. The recovery deadline ends this state.
- `ended(reason)`: final.

## Negotiation

Only one negotiation runs at a time, and negotiations are numbered. Every `offer` and `restart`
carries an `epoch` (0 for the offer, incremented by one for each restart), and every `answer`
carries the epoch it answers. The browser's `Connection` waits for exactly one epoch:

- A restart issued while another is outstanding replaces it. The epoch moves on, and nothing is
  sent twice for the same epoch.
- An answer for any other epoch does not belong to this negotiation and is ignored.
- The browser verifies the computer's authentication of the current answer before applying it.
  If verification fails, the browser stops the connection and sends `auth` to the computer.

The challenge is idempotent: however often it is asked, the host gives a session the same nonce
until the nonce is used or expires. The host answers each offer or restart once, with its epoch.
On a restart it binds its local addresses again (its own network may have changed), probes STUN
and the relays again, and trickles the new candidates. Sockets for addresses that no longer
exist are closed.

## Connection methods and browser status

The browser remembers one connection method per computer and uses it for the first offer.
Standard, Jitter resistant and Loss based use automatic path selection. UDP relay and TLS
relay use Standard sending and require the corresponding relay offered for this session.
A path change restarts ICE on the same peer. A sending strategy change goes over its control
channel. If ICE loses the path, the first recovery restart keeps the selected method.
Later restarts in that recovery use Standard, without changing the saved preference.

Every browser surface displays the same immutable `WorkspaceLink.status`. The transport can
pause input and transfers immediately while the status waits out a short interruption.

| State or timing | Meaning |
|---|---|
| `idle` | The computer is online and connects when used. An on-demand link closes after two minutes without a use. |
| `connecting` | Admission is in progress. The label appears after 300 ms. The peer allows 30 s to connect. |
| `ready` | The link can be used. Route and round-trip time describe the path from this browser to the computer. |
| `reconnecting` | The link is recovering or waiting to rebuild. The label appears after 300 ms and clears directly to `ready` when the link recovers. ICE gets 30 s on the same peer before admitting a new peer. The first rebuild waits 1 s, then 2, 5, 10 and 30 s, then 30 s between attempts. |
| `offline` | Signaling reports the computer offline. Retries stop until it returns. Kept links and links in use connect when it comes back. |
| `locked` | The workspace is locked. The state can carry the account for the password form. |
| `blocked` | The reason identifies an action needed at a computer or with the login, including updates, permissions, lack of a user session, capacity, remote access or browser access switched off, or a failed proof. The device list names a switch that is off before any attempt, and a link in use connects once it is on again. Otherwise no automatic retry runs. |
| `failed` | The link gave up. Retry starts another attempt on demand. |
| Path sampling | On visible pages, each active peer reads local WebRTC counters every second. Latency is the median of the last 10 s, published at most once every 2 s. A signal bar changes after two published readings cross its bound. |
| Stale latency | No received packet or STUN answer for 4 s, or for 2 s while input is awaiting acknowledgement. The old value is hidden. Idle browsers check the path about every 2.5 s. |
| Network change or wake | Coming online, a browser network-change event, returning to the foreground, or a timer running more than 10 s late checks all running links together. Waiting retries start immediately with fresh backoff. An active link gets 1 s to receive traffic before restarting ICE. |

Once a second on a visible page, the stall watch checks for input with no progress for 3 s.
For a desktop it also checks whether both received bitrate and the host estimate stay below
a tenth of the session's best received bitrate for 10 s while encoding is held. The desktop
asks the host to measure again first. If the stall persists for another 5 s, the browser
restarts ICE and waits 30 s before acting on the same stall again. A link without an open desktop observes
the same delays and goes straight to ICE. Progress clears the stall.

During recovery, Terminal keeps its last screen available for scrolling, searching and copying.
Queued input can continue on the same peer. If that peer is replaced, unacknowledged printable
input goes into the terminal's Compose draft. Control keys are dropped. Desktop keeps its last
frame dimmed, releases held input and shows the local arrow. Files keeps the listing as transfers
pause and resume. The toolbar shows the connection state without covering the content.

## Admission (the host)

The host verifies the offer and its single-use nonce. Proof or authority failures return
`auth` and key synchronization can return `sync_pending`. Every browser offer carries
receive-only video and audio and the same data channels. A host without a desktop answers
with inactive media. Each authenticated browser session uses a workspace slot. The same
login and page handle can replace its earlier session, including at capacity. The
seventeenth distinct page receives `full`. AI admission uses its own limit and grant checks.

## Who controls, as the browser sees it

The host reports the desk holder in `status`. The browser's desktop asks for the seat over
the authenticated control channel with `desk-open`. The host grants it immediately if free
or if the other holder has sent no input in the last ten seconds and is not recovering.
Otherwise it returns the holder's name and the browser asks **Use it here**. Confirmation
sends a forced desk request on the same connection. The displaced page receives
`desk-closed` with reason `taken` and keeps its workspace link, terminals and files.

Two linked entries of one phone share its screen. While a person holds it through one entry, asking for
the desk through the other gets the same question. After **Use it here** the server tells the first
entry's host to release its seat (`release`), and that page is told as in any takeover. If both were held
when they were linked, the preferred entry keeps its session.

Video can arrive before the browser receives `desk-opened`. Input stays disabled until
that reply arrives. If the control channel is full, the host keeps the latest seat reply
and retries when space returns. After five seconds without a reply, the browser retries
once on the same connection without repeating a forced takeover. If the open request
still goes unanswered for another five seconds, the browser releases the seat and
offers a retry while terminals and files stay connected.

Leaving the desktop stops the picture and sound and releases held keys. The host reserves
the seat for 30 seconds and releases it if the desktop stays closed. Earlier input cannot
block another device from taking the held seat. Reopening capture starts
with a keyframe. The indicator, privacy mode and keep-awake follow the lease. The host panel's
**Disconnect** releases the desk. The panel also lists browser workspaces with their own
Disconnect buttons.

Opening Files starts no shell. Entering Terminal with a current attachment returns to it directly.
Without an attachment, Terminal opens the chooser when the computer has terminals and starts a shell
when the list is empty. Groups start open, and the browser remembers which
groups you fold for each computer. While the terminal
channel is open and the browser is still preparing the terminal, the opening card shows
**Preparing terminal**. An open terminal can stay attached while another view is selected.
Taking the desk seat leaves the prior browser's terminal attachment alone. The toolbar opens the ordinary
Disconnect dialog when the session has no terminal.

The Files and Terminal views share one transfer list. Changing views keeps the list and its
transfers running. During ICE recovery the active transfer is marked interrupted and the queue
waits. On return the page opens a fresh transfer channel and continues at the receiver's offset
or receives an outcome the host already recorded. If the Windows worker did not confirm an
upload's publish result before the reply deadline, that transfer ends in failure.
If the established connection ends with `failed` or `gone` with unfinished transfers, the page also
makes an admission attempt with a fresh offer MAC and the same page handle and retains the session view.
The new connection reattaches the same terminal at its last dimensions, including
while Files is visible. Ending the workspace view clears the
list. The host unlinks a partial upload when its record is dropped, including when its resume
window expires.

A locked Windows console or Mac desktop admits workspace sessions. Unified and workspace
sessions keep their peer connections when the computer locks. Terminal and Files show a workspace
access card, and a desktop-capable host offers a return to Desktop. Shells and their jobs keep running.
Verifying the signed-in user's password grants access to every page and reconnection of the
same authenticated browser login for that lock. A session without a login ID uses only its own
verification. The host forgets the verification when the computer unlocks, the workspace user
changes or signs out, or the host stops. Revoking a browser login withdraws its access, including
on signaling reconnect. Changing the Deyrion account password revokes the previous logins.
Turning off remote access withdraws workspace access for every login. With **Access while locked**
on, which is off by default, admitted browsers of the signed-in user need no verification.
Unlocking the computer locally restores access to its workspace. Paused transfers resume at
the receiver's recorded offset. Linux has no workspace lock.

On Windows, sign-out and fast user switching end the previous user's shells and discard their
transfer record. While the console is temporarily detached, Deyrion reports the retained sign-in
as locked. When nobody is signed in, the card says so and offers Desktop. A Mac reports no
workspace user while fast user switching takes the host app's session off the console.
Logging out of macOS ends the host and its workspace. Before login the Mac appears offline.
Auto-lock follows release of the desk seat. In view-only mode, the workspace card explains
why Terminal and Files are unavailable.

The host keeps Deyrion terminals independently of browser sessions. Disconnecting, losing
the channel or switching terminals leaves the shell and its jobs running. The computer's
page offers **Terminal** and **Files**. In the Terminal view, the toolbar picker shows the attached
terminal's ID when a shell is attached and **Terminal** otherwise. The authenticated list shows
custom groups first, followed by folder groups in name order and the global **New terminal** action.
Folder and custom group headings have a **+** action. The controller rows, Shell sidebar and pane
headings use an orange dot for attention, a spinning ring for work, a green dot for completion, a blue
dot for unseen output, and a grey dot otherwise. Each surface remembers which output it showed.
The terminal list shows the holder and keeps notification text in the tooltip. Right-click a terminal row or
hold it on a touch screen to open the same menu as **⋯**. An empty
chooser offers **New terminal** and **Disconnect**. The Files tab lists the last used folder,
the current terminal’s directory when available, common locations and **Enter path…**.
The panel marks the current shell and shows who is using or last left each shell.
When status marks a departure at the computer, the panel describes it in the browser's language.
**Return** attaches to a shell and shows its recent output before live output. The Terminal view
shows one opening card while the channel connects, the host answers, history arrives and the
emulator draws. Each opening phase has a separate deadline. An existing terminal open that times
out is retried once with a fresh channel. A second timeout offers **Retry** or **Choose another terminal**.
A new-terminal timeout opens the chooser so a blind retry cannot start another shell. The browser's
terminals use this opening flow. They connect to each online computer for
its terminal list and attaches to a terminal only when its tab or page is shown. The controller
requests up to 80 KiB of recent output on open. When more history is available and the terminal
buffer is below the configured scrollback limit, scroll to the top and choose
**Load earlier output** in the top-right notes to retrieve the retained history and keep the current line
at the top of the viewport.
An established connection that recovers in place continues its existing stream. Reconnecting
after an end restores the selected terminal when it is still running and reopens the last view.

Deyrion Shell keeps one attachment per pane and each pane stays bound to its shell. Tabs can
contain several panes. The resizable sidebar lists the terminal groups and shows numbered chips when collapsed.
Its groups start open. Deyrion Shell, the workspace's sidebar and portrait home
each remember which groups you fold. The host stores terminal order and applies it across these views.
A pane heading or sidebar row can move a shell into a group at an insertion point or split an
existing pane. The left and right thirds split horizontally. In the middle column, the top and
bottom thirds split vertically. The centre swaps panes within a tab.
The pane menu lists the other tabs as merge destinations. The merge command is disabled
when the window has only one tab.
Choosing a terminal opens it on this device. If its holder sent input in the last ten seconds,
the chooser names the device and asks **Use it here** or **Cancel**. A displaced pane keeps its
last picture dimmed and shows **In use on {device}** with **Continue here**. The heading and pane
actions stay accessible. Restored panes and reconnecting panes wait for a release or a choice.
Both layouts keep the last picture visible when reopening a terminal until the emulator draws its
output. Returning to the portrait list keeps the four most recently used terminals attached.
Choosing a fifth releases the least recently used one.
Explicit release returns the shell to a waiting pane with replay. A dropped transport gives the same
controller up to 60 seconds from the first observed loss before the pane returns. If the user
closes a tab that contains a busy terminal, the confirmation names the terminal that will stay
open. It returns as a new tab when released. Other newly opened shells also appear at the end
without changing the selected pane.

Desktop, Terminal and Files share a workspace peer. Terminal and file channels stay active
when capture is paused or the desk is reassigned.

A shell ends on exit or confirmed closure. When the current shell ends in Terminal, the browser
keeps the session connected and opens the terminal chooser. If no terminals remain, the chooser
offers **New terminal** and **Disconnect**. **Close the terminal and disconnect** ends both the
current shell and the session. Turning remote access off releases remote attachments and keeps shells running.
Host shutdown, Windows worker loss, sign-out and user change still end the associated shells.
A workspace lock revokes affected attachments while retaining the shells. The host discards the
buffer and cleans up the PTY and jobs when a shell ends.

When **Each computer in its own window** is on (a per-device setting, off by default), pressing a
computer asks nothing on this page. Instead, the computer's own window (`windows.js`,
`?computer=<id>`) is brought to the front if it is open; otherwise the window opens and takes the
computer over, asking its question there. When the person ends the session in that window, the
window closes. If the window takes over as it opens, outside any tap, it does not enter full
screen on its own.

The launch cover lifts once the window's workspace is mounted. The desktop's place then says what it
waits for, or why it cannot start, until the picture is there.

## The computer you are using

A browser or AI client may be running on one of the account's own computers. The device list
carries one `here` hint for the card, takeover question, clipboard, Files and terminal links.
The mark never grants access or changes who can connect.

The host's on-screen strip and border leave out a browser session that the direct path below
places on this computer. AI clients always show, and so does any session the host cannot place.
The panel and the tray icon still show every session.

- **Direct session.** On each socket the page sends `locate{where: ["direct"]}` immediately.
  The host checks the direct WebRTC path it already uses. A DTLS record from a bound socket
  to an address of one of its own bound sockets identifies a local peer. ICE checks can go to
  unselected candidates, so they do not count. An address the peer offered as its relay does
  not count either, as a local hub runs its relay on this computer. Neither a relay allocation nor a shared public
  address establishes locality. No additional listener or address disclosure is needed.
  The host reports `here{probe: "session:<id>"}` once. The server checks the current host and
  the session's computer, and applies the result only to the attached, opted-in page.
  The session remembers the result across signaling reconnects.
- **Before a connection or on a relay.** The page also gathers WebRTC host names without ICE
  servers and keeps their peer connection open. It adds the names to the direct marker in
  a second locate. Numeric candidates stay private. An AI client instead sends `machine:`
  followed by the SHA-256 of its system machine id (`MachineGuid` on Windows or
  `IOPlatformUUID` on Mac). The id itself stays local.
- **Name and machine probes.** The server asks the account's accessible online computers,
  including those joining later, with an opaque probe id. The host matches its machine
  locator or a browser name resolving to loopback or one of its interface addresses.
  It queries mDNS only and remembers positive answers. Missing candidates, lost multicast
  replies and relay-only paths can leave the page unmarked.
- **What shows.** The server marks that computer as `here` only in the device list of the socket
  that sent the locators; other pages of the account are not marked, and an empty `locate` clears
  the mark. Adding names preserves a direct session match. The page shows **This computer** next to the computer's name in the list and
  on the computer's page. Opening its desktop first asks **This is the computer you are using** in the
  desktop's place, once while the desktop tool shows that computer; a desktop already shown is
  not interrupted when the mark arrives. The AI client's `devices` lists the computer with `this_device: true`.
- **Tests.** The e2e browser runs on the computer it is testing, so its page reports where it
  runs only when a test asks for it (`d.locating(true)`). All other areas therefore connect
  without the question.

## Ending

The reasons on the wire form a single list in `proto/messages.json`, used by both `bye` and the
control channel's `end`: `left`, `taken`, `ended`, `failed`, `gone`, `offline`, `auth`,
`sync_pending`, `forbidden`, `permissions`, `no_desktop`, `no_terminal`, `locked`,
`no_user_session`, `user_changed`, `view_only`, `denied`, `full`, `ai_off`, `idle`, `remote_off`,
`browser_off`.
The workspace says them in the tool's place (`frames/workspace/notice.js` and the desktop tool), with
connection end messages in `models/offer-message.js`. The page also has its own reasons, which never travel on the wire:
missing sign-in keys, an unreachable server, an older Host, and failed answer verification
(`forged`).

- **An end always goes through the server (`bye`), in both directions, and is also sent on the
  control channel (`end`) while that channel is open.** Whichever arrives first ends the session,
  and the other finds it already ended. A page or computer that has just come back cannot know
  whether its channel still carries anything, so it never relies on the channel alone. This
  applies to every way a session can end: a person's choice, a deadline, a failed peer
  connection or a closed control channel.
- `old`: the computer's control-channel hello is older than the page understands. This is
  decided from that hello alone, since nothing that arrives on any channel before it says
  anything about the version.
- `taken` carries `by` (the taker's device name), and `same` when the taker is the same device
  (D1). The host sends the status naming the taker only after the replaced session has said
  goodbye, so the server never mistakes the replacement for the computer ending the session.
- `failed`: the session could not be established or recovered in time, or the host could not
  start it. It is sent by whichever end gives up.
- `gone`: the session is not known (or no longer known) where it was asked about.
- When the host's `status` no longer names a session that the server knows, that session ends:
  the server immediately sends its page `bye{ended}`. This happens when the computer restarted,
  or ended the session while the page was away.

## Signaling loss

A signaling socket dropping ends nothing.

- **The browser's socket** comes back on its own: it is renewed after 10 s in the background and
  when the network returns. A session the server has already answered for (a nonce arrived) is
  attached: `attach` binds it to the new socket and is answered with `attached{host}`, carrying
  `online` or `away`, or with `bye{gone}` if the server does not know the session. A session the
  server has not yet answered for sends its challenge again on the new socket (which is
  idempotent) and never sends `attach`, because what went out on the old socket may still arrive
  after it. Messages queued while the socket was being renewed go out on the new socket and are
  accepted, because the session belongs to the browser and not to the socket.
- **The host's socket** drops: the server sends `presence{away}` to every page with a session on
  that computer. When the socket comes back, the server reconciles the host's first `status`
  before sending `presence{online}`. A session missing from that status ends without any attempt
  to restart ICE with the reconnected host. A page that is recovering restarts again on `online`,
  since whatever it sent in the meantime was not delivered. A page that is connecting resends
  whatever was not answered (the challenge, or the same offer, to which the host sends the same
  answer again).
- **After a server restart,** sessions become known again from the host's first status. An
  `attach` for a session that is not yet known waits for that status (the page's own deadline
  bounds the wait), and if the status does not name the session, the answer is `bye{gone}`. A
  challenge for a computer the server has not heard from since it started waits in the same way:
  the page gets `presence{away}`, then `online` when the computer connects, and then asks again.
  Only a computer that the server saw go offline refuses the challenge immediately with
  `bye{offline}`.
- A session that never became live (no status ever named it) is removed when its nonce expires
  (60 s), and its page is sent `bye{failed}`.
- While a session is `active`, the server being unreachable is not shown, because it changes
  nothing for the session. It is reported only where it matters: when a picture is pressed, and
  while recovering.

## Reconnection and page handles

A page uses a fresh authenticated offer to create a connection. The host can recognize the same page handle when an automatic reconnect needs its staged transfers. Ending the whole workspace at the computer invalidates the handle. Attach and ICE restart retain the existing session and its authenticated login.

## Picture in picture

When the page goes to the background during a session, the picture floats over other apps where
the browser does this by itself (Media Session `enterpictureinpicture`). When the page comes back
to the front, the picture returns to the page. There is no control for this; it only follows the
page going away and coming back. A floating picture keeps the page running, so the session
continues in the background, but input waits until the page is in front again. Where the browser
does not float a video, going to the background behaves as it would without this feature (B6).

## History (the back gesture)

The workspace keeps one history entry above the page it opened from. Back closes an open menu or
keyboard; then it returns to what opened the tool (`models/place.js`); in portrait, a tool showing one
computer that nothing else opened shows all of them; past that it returns to the page before. Changing
tools adds no browser entry, and leaving the desktop pauses its picture and
gives back the seat. The browser keeps the computer link
in the page registry. **Keep connected** links start at sign-in and recover in parallel when
the page comes forward. Other links close two minutes after their last use.
Signing out ends every link.

## Cases

Every row has a test, and the test named in the row is where the behaviour is checked. Unit
tests are written `file::name` (Rust: `module::tests::name` under host/src; Go:
`internal/server/file::TestName`; browser: `tests/unit/connection.test.mjs::"name"`). e2e checks
are written `tests/e2e/area.test.mjs::"check"`.

### Starting (pressing a computer's picture)

| # | Situation | Behaviour; what the person sees | Test |
|---|---|---|---|
| A1 | The computer is offline | its picture shows it offline and cannot be pressed | e2e `manage.test.mjs::"a lift that never came holds the page at most a moment…"` (offline: no pressable picture) |
| A2 | The server is unreachable (the page knows its socket is down) | the desktop opens and waits; it connects once the server is back | e2e `takeover.test.mjs::"A2 pressed while the server is out of reach…"` |
| A3 | The computer's version is too old | the update notice in place of the picture; nothing to press | `controller-pages.test.mjs::"a needed update replaces card thumbnails and detail display tiles"` |
| A4 | Computer-key proof fails | show the sign-in-again message | `signal::tests::a_login_needs_the_computer_key_and_current_authority`; `offer-message.test.mjs` |
| A9 | The computer refuses (Mac permissions, failed authentication, full) | the reason | `signal::tests::offers_are_refused_with_the_reason_the_browser_shows` |
| A10 | No network path (direct and relays fail) | `failed` within 30 s: "Didn’t connect" with **Retry** and a network hint | `connection.test.mjs::"A10 connect deadline…"`; `peer::state::tests::connecting_that_never_connects_ends_with_bye_failed` |
| A11 | The computer goes away while connecting | "The computer is offline for now"; back within the deadline: carries on; otherwise "Didn’t connect" | `connection.test.mjs::"A11 connecting: the computer back asks again…"`; `signal::tests::a_repeated_offer_goes_to_the_session_that_holds_the_computer`; `session::tests::each_epoch_is_answered_once_and_older_ones_are_not_this_negotiation` |
| A12 | The server restarts while connecting | no nonce came yet: the challenge again on the new server (the same nonce), and the session carries on; attached once one came; an attach the computer's status does not place is answered `bye{gone}`: "Didn’t connect" with **Retry** at once | e2e `lifecycle.test.mjs::"A12 a server restart while connecting…"`; `sessions_test.go::TestSessionsAChallengeForAComputerNotHeardFromSinceTheServerStartedWaitsForIt`, `TestSessionsAttachForAnUnknownSessionWaitsForTheHostsFirstStatus` |
| A13 | The person leaves (**Disconnect** / back) while connecting | ends at once; the computer is told | `connection.test.mjs::"B1 A13 ending here…"`; `peer::state::tests::a_bye_from_the_browser_ends_it_in_any_state` |
| A14 | The same login and page return to a workspace, or a seventeenth page asks for admission | only that page's session is replaced, or the seventeenth is refused with `full` | `signal::workspaces::tests::admission_is_per_login_and_page_and_counts_connecting_sessions`, `signal::tests::readmission_replaces_only_the_workspace_with_that_login_and_page` |
| A15 | A browser offer arrives while the workspace is locked and **Access while locked** is off | admission succeeds and the workspace access card offers password verification | `signal::tests::workspace_status_admission_and_end_follow_the_console_user` |

### Connected

| # | Situation | Behaviour; what the person sees | Test |
|---|---|---|---|
| W1 | Two workspace sessions open two terminals each and one takes a terminal | the other attachments stay open | `session::data::tests::two_workspace_sessions_hold_two_terminals_each_and_take_only_one` |
| W3 | The host panel disconnects a workspace session | only that session ends, without auto-lock | `signal::tests::workspace_disconnection_leaves_the_other_page_and_never_locks` |
| W4 | A browser verifies the operating system password while the workspace is locked | the same browser login can use Terminal and Files across pages and reconnects during that lock. Unlocking, changing or losing the workspace user, stopping the host, revoking the login or turning off remote access ends the verification | `session::terminal::registry::tests::a_locked_workspace_unlock_follows_the_login_and_current_lock`, `signal::tests::reconnect_reconciles_workspace_unlocks_before_key_sync` |
| W5 | The host stops naming a workspace session in status | only the missing live session ends | `signaling_test.go::TestAttachAfterAServerRestart` |
| B1 | **Disconnect** / back | leaves the view and closes its desk; the link follows its retention policy | `connection.test.mjs::"B1 A13 ending here…"`; e2e `lifecycle.test.mjs::"lifecycle: the back gesture ends the session"` |
| B2 | Tab closed / app killed | `end{left}` if it can; otherwise the host ends it when consent fails (about 30 s) | `peer::state::tests::no_recovery_by_the_deadline_ends_failed_on_the_channel_and_through_the_server` (the host's side; the page's `pagehide` is `leave()`, as B1) |
| B3 | The browser's network drops briefly | "Network interrupted; reconnecting"; input paused, keys released; restarted on the same peer connection | `connection.test.mjs::"B3 recovering…"`; e2e `lifecycle.test.mjs::"an ICE restart keeps the same session and its picture"` |
| B4 | The browser changes network (Wi-Fi to mobile data) | as B3; the restart gathers the new addresses | as B3 (the browser's restart gathers anew) |
| B5 | The browser's network is gone longer than 30 s | both ends `failed`: "The connection was lost" with **Reconnect** (fresh offer MAC) | `connection.test.mjs::"B5 recover deadline…"`; `peer::state::tests::no_recovery_by_the_deadline_ends_failed_on_the_channel_and_through_the_server` |
| B6 | The phone locks / the page goes to the background | back within 30 s: carries on, `failed` included (restarted); later: as B5, and the computer is told at once | `connection.test.mjs::"B6 failed recovers…"`, `"B1 A13 ending here: through the server always…"`; `peer::state::tests::the_computer_ends_it_through_the_server_always_and_on_the_channel_while_open` |
| B19 | Back from the background after the session ended there | the computer was told: pressing again connects without a question | `connection.test.mjs::"B19 an end while the socket renews goes through the server…"`; `sessions_test.go::TestSessionsBelongToTheBrowserNotToOneSocket` |
| B20 | The socket renews while a session is connecting | the session carries on: its challenge again on the new socket, the same nonce, the offer answered | `connection.test.mjs::"B20 the signaling socket back…"`; `sessions_test.go::TestSessionsOpenOnAChallengeAndTheHostIsAskedAgainOnlyByItsBrowser`; `signal::registry::tests::asking_again_gives_the_same_nonce_until_it_is_used_or_expires` |
| B21 | The path goes while the computer still sees its other candidates (ICE checking) | the computer recovers with its deadline as on `disconnected` | `peer::state::tests::checking_after_connected_is_recovering_and_while_connecting_nothing` |
| B22 | The desk changes hands while the former holder recovers | the former holder keeps its workspace peer. Its desktop calls cannot reach the new holder | `signal::tests::desktop_handoff_keeps_the_displaced_browser_and_workspace`; `platform::local::tests::acts_of_a_session_not_holding_the_computer_are_ignored` |
| B23 | The page goes to the background where the browser floats a video | the picture floats; the session goes on; back in front, the picture is in the page | e2e `session.test.mjs::"picture in picture: floating, the session goes on"`, `"back in front, the picture is in the page again"`, `"no button for it in the toolbar"` |
| B7 | The computer's network drops briefly | "The computer is offline for now; waiting for it to come back"; on `presence{online}` the page restarts | `connection.test.mjs::"B7 attached or presence…"`; `sessions_test.go::TestSessionsTellPagesTheirComputerWentAwayAndCameBack` |
| B8 | The computer changes network | the restart rebinds its addresses; recovers | `peer::net::tests::a_restart_binds_new_addresses_and_closes_vanished_ones` |
| B9 | The computer sleeps | `failed` after 30 s: "The computer is offline"; **Reconnect** once it is online | `connection.test.mjs::"B7 attached or presence…"` (the cause `host`) and `"B5 recover deadline…"` |
| B10 | The computer or Deyrion restarts / updates | its status no longer names the session: `bye{ended}` at once, "The computer restarted" with **Reconnect** | `sessions_test.go::TestSessionsARebootEndsTheOldHolderBeforeAnnouncingPresence`; `connection.test.mjs::"B10 bye ended through the server…"`; e2e `host-restart.test.mjs` kills and restarts a Mac or Linux host after 4 s and 24 s |
| B11 | The Windows agent restarts (the service lives) | the session goes on; capture resumes | none here: not changed by the lifecycle (platform::Remote reconnects the agent pipe) |
| B12 | The computer ends it (signed out, its **Disconnect**, this device removed) | the reason; no automatic reconnect | `signal::tests::the_person_here_ends_the_session_with_its_reason`; e2e `lifecycle.test.mjs::"after a server restart, Disconnect at the computer ends the session once…"` |
| B14 | The server restarts / is unreachable, any time | the session goes on; both ends register again when it is back; nothing shown | `signaling_test.go::TestAttachAfterAServerRestart`, `TestSocketLossSendsNoBye`; e2e `lifecycle.test.mjs::"a server restart during a session…"` |
| B15 | The server is unreachable and the network drops | no restart possible: recovers by itself or ends at the deadline | `connection.test.mjs::"B7 attached or presence…"` (cause `server`, no restart until attached) and `"B5 recover deadline…"` |
| B16 | The computer locks / a display is unplugged / an elevation prompt | their notes; the session goes on | e2e `touch.test.mjs::"the toolbar says when the remote computer is locked"`, `session.test.mjs` capture checks |
| B17 | A relay congests | frames are skipped to stay real time (session::desk::rate) | `session::desk::rate::tests::encoding_waits_past_a_tenth_of_a_second_and_resumes_below_half` |
| B18 | This browser is signed out elsewhere / removed / the password changed | back to sign-in; the session ends `left` | e2e `devices.test.mjs::"removing a browser signs it out at once"` (sign-in calls `leave()`) |

### Ended

| # | Reason | What the person can do | Test |
|---|---|---|---|
| C1 | `failed` / `gone` / `offline` | **Retry** / **Reconnect** (offline: once the computer is online) | `connection.test.mjs::"A12 bye gone…"` (gone ends it at once); e2e `host-restart.test.mjs` (**Reconnect**) |
| C3 | `ended` / `forbidden` / `permissions` | the reason only | e2e `lifecycle.test.mjs::"after a server restart, Disconnect at the computer…"` |
| C4 | Computer-key authentication failed | Show “Sign in again on this computer” | Host admission tests |
| C5 | The computer's answer fails verification (`forged`) | "Connection stopped", and the computer receives `auth` | `connection.test.mjs::"a bad signature on the current epoch ends the session as forged, told to the computer as auth"`; e2e `security.test.mjs` |

### Several devices and pages

| # | Situation | Behaviour | Test |
|---|---|---|---|
| D2 | Two devices of one account | A6 | as A6 |

### AI sessions

An AI client's `deskway` can connect alongside other AI devices and the desk holder. It receives
a tool error when admission is refused or its connection ends (`cli/src/link.rs::refusal`).
See [The desk seat and AI sessions](architecture.md#the-desk-seat-and-ai-sessions).

A local Stop ends all AI sessions and records a fresh resume nonce. An enable signed before
the Stop cannot restart AI control. A signed switch-off still applies and retains the nonce.
Every later enable must authenticate the current nonce. The host reports a failed
Stop save in its panel and retries when its status changes.

| # | Situation | Behaviour | Test |
|---|---|---|---|
| E1 | AI never allowed here, or stopped at the computer | `ai_off`; nothing starts | `signal::tests::ai_admission_requires_permission_and_shares_the_computer_up_to_the_limit`; e2e `ai.test.mjs::"before it is turned on, a call is refused as ai_off"` |
| E2 | Eight other AI devices have sessions | `full`. Offers with media get `forbidden` | `signal::tests::ai_admission_requires_permission_and_shares_the_computer_up_to_the_limit` |
| E3 | No call awaiting a reply, and no tool call, reply or tunnel traffic for 10 minutes | that session ends with `idle`. The next call connects again | `session::ai::tests::an_ai_session_ends_after_its_idle_time`, `session::ai::tests::idle_waits_for_all_tool_replies_and_counts_tunnel_bytes` |
| E4 | Stop at the computer, the switch turned off, the AI client removed | all AI sessions end on Stop (`ai_off`) or switch-off (`ended`). Removal ends only the affected session (`ended`) | `signal::tests::stop_switch_off_removal_and_disconnect_end_the_affected_ai_sessions`; e2e `ai.test.mjs::"turned off, the next call is refused as ai_off"` |
| E5 | A person holds the desk seat | AI clients share the desktop with the person. The person's input bypasses the AI lock | `signal::tests::ai_admission_requires_permission_and_shares_the_computer_up_to_the_limit`; `platform::local::tests::the_ai_clients_session_makes_input_and_nothing_else`; `input::tests::the_persons_sync_leaves_the_ai_clients_modifier_down` |
| E6 | The same AI client again (its `deskway` started again) | it takes its own place, even established | `signal::tests::ai_admission_requires_permission_and_shares_the_computer_up_to_the_limit` |
| E7 | A lock screen, UAC or another secure desktop | the AI's input is dropped where it is injected; `act` tools say `secure_desktop` first | `input::tests::an_ai_clients_input_never_lands_on_a_secure_desktop`; `mcp::gate::tests::the_gate_lets_a_call_through_only_when_every_rule_holds` |
| E8 | The link ends with calls waiting | every one is answered with why and what to do | `cli::link::tests::every_way_a_link_ends_is_told_to_the_ai_client_with_what_to_do` |
