// Package proto defines the JSON messages exchanged over signaling WebSockets. The single
// definition is proto/messages.json (channels signaling.browser and signaling.host);
// contract_test.go checks these types against it.
package proto

import (
	"encoding/json"
	"slices"
)

// Version is the protocol version required on both signaling sockets. MinVersion is in
// lockstep with it (docs/protocol.md, "Versions and capabilities").
const (
	Version    = 18
	MinVersion = Version
)

// MaxWorkspaces is the number of browser sessions a host can admit.
const MaxWorkspaces = 16

// MaxAISessions is the number of AI device sessions a host can admit.
const MaxAISessions = 8

// Signaling message types.
const (
	TypeHello           = "hello"            // every side, first message: version and capabilities
	TypeDevices         = "devices"          // server -> browser: device list
	TypePasswordChanged = "password-changed" // server -> browser: the password changed and this login ended
	TypeApprovals       = "approvals"        // server -> browser: AI clients waiting for approval
	TypeICE             = "ice"              // a session's ICE configuration, or a refresh request before an ICE restart
	TypeWatch           = "watch"            // browser -> server: overview open or closed
	TypeVisible         = "visible"          // browser -> server: a page is in front or not
	TypeNotify          = "notify"           // server -> browser: a terminal needs attention; the hidden page shows it
	TypeThumbs          = "thumbs"           // server -> host: capture previews and optionally sample vitals
	TypeVitals          = "vitals"           // host -> server: requested load
	TypeThumb           = "thumb"            // host -> browser, via server
	TypeStatus          = "status"           // host -> server: the session holding it, its displays
	TypeHostRevocation  = "host-revocation"
	TypeHostAuthority   = "host-authority"
	TypeHostRemoved     = "host-removed"
	TypeKeyState        = "key-state" // server -> host: refresh key status and queue
	TypeAccount         = "account"   // server -> host: its account's sign-in name and display name
	TypeChallenge       = "challenge" // browser -> host: ask for a connect nonce
	TypeNonce           = "nonce"     // host -> browser: the single-use connect nonce
	TypeOffer           = "offer"     // browser -> host, via server
	TypeAnswer          = "answer"    // host -> browser
	TypeRestart         = "restart"   // browser -> host: ICE restart offer for a running session
	TypeCandidate       = "candidate" // both directions
	TypeAttach          = "attach"    // browser -> server: claim a running session after reconnecting
	TypeAttached        = "attached"  // server -> browser: the session is bound to this socket again
	TypePresence        = "presence"  // server -> browser: the computer's socket dropped or came back
	TypeBye             = "bye"       // both directions: an end or refusal through the server
	TypeLocate          = "locate"    // browser -> server -> host: where a browser or AI client runs
	TypeHere            = "here"      // host -> server: that is this computer
	TypeAuditReq        = "auditreq"  // browser -> server -> host: the computer's record of AI clients' calls
	TypeAudit           = "audit"     // host -> server -> browser: that record

	TypeAIControl = "ai-control" // browser -> server -> host: pause, resume or end one AI session
	TypeLinkedUse = "linked-use" // server -> host: how the other entry of a linked device is used
	TypeRelease   = "release"    // server -> host: a linked device was taken over through its other entry

	TypeRelayList = "relay-list" // server -> host: relays to measure
	TypeRelayRTTs = "relay-rtts" // host -> server: the measured round-trip times
)

// Capabilities the server reads or sends (proto/messages.json lists them all).
const (
	CapDesk      = "desk"
	CapWorkspace = "workspace"
	CapVitals    = "vitals"
)

// Takeover says whether a host with these capabilities hands terminals between the browser
// and the computer: a desktop host with a workspace.
func Takeover(caps []string) bool {
	return slices.Contains(caps, CapDesk) && slices.Contains(caps, CapWorkspace)
}

// MaxAuth bounds the opaque end-to-end authentication blob carried with offers, answers and
// admission proof. The server never interprets it: the host and browser verify it themselves.
const MaxAuth = 16 << 10

// Approval is an AI client waiting for a browser of its account to let it in.
type Approval struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	IP      string `json:"ip"`
	Created int64  `json:"created"`
	// Device is the AI client's key, for the approving browser to sign.
	Device json.RawMessage `json:"device,omitempty"`
}

// View is the browser's viewer constraints.
type View struct {
	W    int `json:"w"`
	H    int `json:"h"`
	MaxW int `json:"maxW"`
	MaxH int `json:"maxH"`
	FPS  int `json:"fps"`
}

// ICEServer mirrors the browser's RTCIceServer dictionary.
type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// Device is a device as shown to the account that owns it: a host's own device, whose ID is
// the host's, or a device a host proxies for the account (docs/devices.md).
type Device struct {
	KeyStatus string `json:"key_status,omitempty"`
	ID        string `json:"id"`
	Host      string `json:"host"` // the providing host; ID itself for a host's own device
	Name      string `json:"name"`
	OS        string `json:"os"`
	Form      string `json:"form"`   // FormComputer, FormPhone, ...
	Access    string `json:"access"` // AccessNative, AccessADB or AccessWDA
	// Enabled: a proxied device the account turned on; only those may be opened.
	Enabled    bool        `json:"enabled,omitempty"`
	Problem    string      `json:"problem,omitempty"` // why a proxied device cannot be used now
	Link       *DeviceLink `json:"link,omitempty"`    // the account's other entry for the same physical device
	Online     bool        `json:"online"`
	LastSeen   int64       `json:"last_seen,omitempty"`
	Controller *Controller `json:"controller,omitempty"` // who holds the desk seat; absent: nobody
	// Displays attached to the computer while it is online: id, x, y, w, h, primary.
	Displays json.RawMessage `json:"displays,omitempty"`
	// The terminal that is running without a browser attached, while online.
	WorkspaceAccess string           `json:"workspace_access,omitempty"`
	RemoteOff       bool             `json:"remote_off,omitempty"` // switched off at its host: nobody reaches it
	Terminals       []TerminalStatus `json:"terminals,omitempty"`
	// The current socket's hello while online, or the last saved version while offline.
	Version int      `json:"version,omitempty"`
	App     string   `json:"app,omitempty"`
	Machine *Machine `json:"machine,omitempty"` // hardware from the current hello
	Vitals  *Vitals  `json:"vitals,omitempty"`  // the current connection's latest sample
	// The host's capabilities while it is online.
	Caps []string `json:"caps,omitempty"`
	// AI clients on this computer: the switch, and who uses it now; nil: never switched.
	AI *AiView `json:"ai,omitempty"`
	// AutoEnable: the forms of newly discovered proxied devices the account turns on by itself.
	AutoEnable []string `json:"auto_enable,omitempty"`
	// The browser or AI client this list is for runs on this computer (locate).
	Here bool `json:"here,omitempty"`
	// The AI tools the computer last reported; nil: it did not say.
	Tools []string `json:"tools,omitempty"`
}

// DeviceLink is the other entry of one physical device, as seen from one of the two.
type DeviceLink struct {
	Device    string `json:"device"`
	Preferred bool   `json:"preferred"` // the entry this belongs to is the preferred one
	Auto      bool   `json:"auto"`
}

// How the other entry of a linked device is used (TypeLinkedUse).
const (
	UseFree = "free"
	UseAI   = "ai"
	UseHeld = "held"
)

// Forms of a Device.
const (
	FormComputer  = "computer"
	FormPhone     = "phone"
	FormTablet    = "tablet"
	FormEmulator  = "emulator"
	FormSimulator = "simulator"
)

// How a host provides a Device.
const (
	AccessNative = "native"
	AccessADB    = "adb"
	AccessWDA    = "wda"
)

// Problems a host reports for a proxied device.
const (
	ProblemUnauthorized = "unauthorized"
	ProblemOffline      = "offline"
	ProblemNeedsSetup   = "needs_setup"
	ProblemFailed       = "failed"
	ProblemIndistinct   = "indistinct"
)

// ProxiedDevice is a device a host proxies for its account, as the host reports it in status.
type ProxiedDevice struct {
	ID       string          `json:"id"`
	Name     string          `json:"name"`
	OS       string          `json:"os"`
	Form     string          `json:"form"`
	Access   string          `json:"access"`
	Online   bool            `json:"online"`
	Problem  string          `json:"problem,omitempty"`
	Caps     []string        `json:"caps"`
	Tools    []string        `json:"tools"`
	Displays json.RawMessage `json:"displays"`
	Holder   *Holder         `json:"holder,omitempty"` // the session holding its screen; nil: nobody
}

type Machine struct {
	CPU     string `json:"cpu"`
	Cores   uint32 `json:"cores"`
	Threads uint32 `json:"threads"`
	Memory  uint64 `json:"memory"`
}

type Usage struct {
	// Pointers distinguish a missing reading from zero when decoding a host report.
	Used  *uint64 `json:"used"`
	Total *uint64 `json:"total"`
}

type DiskUsage struct {
	Name string `json:"name"`
	Usage
	System bool `json:"system,omitempty"`
}

type Vitals struct {
	CPU    *float64    `json:"cpu,omitempty"` // nil: the host cannot tell
	Memory Usage       `json:"memory"`
	Disks  []DiskUsage `json:"disks"`
}

// The states of AiView.
const (
	AIOff     = "off"
	AIOn      = "on"
	AIStopped = "stopped"
)

// What AI clients may do on a device while AI is on (docs/devices.md, Access).
const (
	LevelView  = "view"
	LevelBasic = "basic"
	LevelFull  = "full"
)

// ValidLevel says whether level is one of the three presets.
func ValidLevel(level string) bool {
	return level == LevelView || level == LevelBasic || level == LevelFull
}

// AiView is access to a device, as its account sees it: the switch (from the latest signed
// one, or as the computer itself reports it once it is online) and the AI sessions using it.
type AiView struct {
	State    string      `json:"state"`           // AIOff, AIOn or AIStopped
	Level    string      `json:"level,omitempty"` // LevelView, LevelBasic or LevelFull while AI is on
	Browser  bool        `json:"browser"`
	Admin    bool        `json:"admin"`
	TS       int64       `json:"ts"`
	Sessions []AiSession `json:"sessions"`
}

type AiSession struct {
	ID     string `json:"id,omitempty"` // for ai-control; browsers only
	Name   string `json:"name"`
	Since  int64  `json:"since"`
	Paused bool   `json:"paused,omitempty"`
}

// Holder is the session holding a computer (established or still connecting), as its host
// reports it.
type Holder struct {
	Session     string `json:"session"`
	Cred        string `json:"cred,omitempty"` // the controller's sign-in id, if known
	Name        string `json:"name"`           // the controller's device name
	User        string `json:"user"`           // the controller's account id
	Established bool   `json:"established"`
	Since       int64  `json:"since,omitempty"` // unix seconds: since when it holds the computer
	Paused      bool   `json:"paused,omitempty"`
}

// TerminalStatus describes a running terminal and its last attachment.
type TerminalStatus struct {
	Since    int64  `json:"since"` // the shell's creation time
	Name     string `json:"name"`
	Cred     string `json:"cred,omitempty"` // host status only
	ID       uint64 `json:"id"`
	Number   uint64 `json:"number"`
	Attached bool   `json:"attached"`
	Left     int64  `json:"left,omitempty"`
	Here     bool   `json:"here,omitempty"` // the last holder was the computer
	// Attention: AttentionWaiting, AttentionDone or AttentionFailed while it needs someone; empty otherwise.
	Attention string `json:"attention,omitempty"`
}

// A terminal's attention (TerminalStatus.Attention).
const (
	AttentionWaiting = "waiting" // it waits for an answer
	AttentionDone    = "done"    // a result nobody has seen
	AttentionFailed  = "failed"  // a failed result nobody has seen
)

// ValidAttention says whether a host's attention value is one the server knows; others count as none.
func ValidAttention(attention string) bool {
	return attention == AttentionWaiting || attention == AttentionDone || attention == AttentionFailed
}

// Controller is who holds a computer, as one browser of its account sees it.
type Controller struct {
	Device     bool   `json:"device"`     // the holder is this browser's device; else another device of the account
	Name       string `json:"name"`       // the holder's device name
	Connecting bool   `json:"connecting"` // the holder is still connecting
}

// Hello is the first message each way. Unlike Msg it always carries caps, even when empty.
type Hello struct {
	Type    string   `json:"type"`
	Version int      `json:"version"`
	Caps    []string `json:"caps"`
	Build   string   `json:"build,omitempty"` // to browsers: which client files the server serves
}

// Msg is the single signaling envelope.
type Msg struct {
	Type    string       `json:"type"`
	Version int          `json:"version,omitempty"` // hello
	Caps    []string     `json:"caps,omitempty"`    // hello
	Tools   []string     `json:"tools,omitempty"`   // a host's hello: the AI tools it carries out
	App     string       `json:"app,omitempty"`     // host hello
	Machine *Machine     `json:"machine,omitempty"` // host hello
	Form    string       `json:"form,omitempty"`    // host hello: the kind of device it runs on; empty: a computer
	Vitals  bool         `json:"vitals,omitempty"`  // thumbs: request load
	CPU     *float64     `json:"cpu,omitempty"`     // vitals
	Memory  *Usage       `json:"memory,omitempty"`  // vitals
	Disks   *[]DiskUsage `json:"disks,omitempty"`   // vitals, including an empty list

	Build      string          `json:"build,omitempty"` // hello, to browsers
	Session    string          `json:"session,omitempty"`
	Device     string          `json:"device,omitempty"`
	Epoch      *int            `json:"epoch,omitempty"` // ICE, offer, restart, answer: a pointer, so 0 is sent
	SDP        string          `json:"sdp,omitempty"`
	Candidate  json.RawMessage `json:"candidate,omitempty"`
	ICE        *[]ICEServer    `json:"ice,omitempty"` // the session's configuration (empty: none); absent in a refresh request
	Devices    []Device        `json:"devices,omitempty"`
	Approvals  []Approval      `json:"approvals,omitempty"`
	HostEnded  bool            `json:"host_ended,omitempty"`
	Reason     string          `json:"reason,omitempty"`      // why a bye
	By         string          `json:"by,omitempty"`          // taken: the taker's device name
	Same       bool            `json:"same,omitempty"`        // taken: the taker is the same device
	Holder     *Holder         `json:"holder,omitempty"`      // status
	AISessions []Holder        `json:"ai_sessions,omitempty"` // status: AI sessions admitted alongside the desk holder
	Workspaces []Holder        `json:"workspaces,omitempty"`  // status: browser sessions
	AIState    string          `json:"ai_state,omitempty"`    // status: off, on or stopped
	AIResume   string          `json:"ai_resume,omitempty"`   // status: nonce from the computer's local AI Stop
	Host       string          `json:"host,omitempty"`        // attached, presence: online or away
	Login      string          `json:"login_id,omitempty"`    // the authenticated login for an offer or restart
	Logins     []string        `json:"logins,omitempty"`      // host-revocation
	Grants     []string        `json:"grants,omitempty"`      // host-revocation, host-authority
	KeyStatus  string          `json:"status,omitempty"`      // host-authority
	Reset      bool            `json:"reset,omitempty"`       // host-revocation
	From       string          `json:"from,omitempty"`        // login label, set by the server
	User       string          `json:"user,omitempty"`        // the browser's account, set by the server; account: the sign-in name
	Display    string          `json:"display,omitempty"`     // account: the name others see
	On         bool            `json:"on,omitempty"`
	Data       string          `json:"data,omitempty"` // base64 JPEG thumbnail
	Nonce      string          `json:"nonce,omitempty"`
	Auth       json.RawMessage `json:"auth,omitempty"`
	Displays   json.RawMessage `json:"displays,omitempty"`
	Screen     string          `json:"screen,omitempty"`   // which display a thumbnail shows
	Where      []string        `json:"where,omitempty"`    // locate: where a browser or AI client runs
	Probe      string          `json:"probe,omitempty"`    // matches a host's reply to a request
	Query      json.RawMessage `json:"query,omitempty"`    // auditreq: which recorded AI calls
	Page       json.RawMessage `json:"page,omitempty"`     // audit: a page of them, from the computer
	Terminal   uint64          `json:"terminal,omitempty"` // notify: the terminal's ID on Device
	Number     uint64          `json:"number,omitempty"`   // notify: its display number
	State      string          `json:"state,omitempty"`    // notify: its attention
	Count      int             `json:"count,omitempty"`    // notify: terminals of the account needing attention now

	WorkspaceAccess string           `json:"workspace_access,omitempty"`
	RemoteOff       bool             `json:"remote_off,omitempty"` // status: remote access is switched off at the host
	Terminals       []TerminalStatus `json:"terminals,omitempty"`  // status: all running browser terminals
	Proxied         []ProxiedDevice  `json:"proxied,omitempty"`    // status: devices the host proxies

	Relays    *map[string]string `json:"relays,omitempty"` // relay-list: STUN addresses by ID; send even when empty
	RelayRTTs map[string]int     `json:"rtts,omitempty"`   // relay-rtts: milliseconds by relay ID

	// status: the level of each device AI clients may use now, by device id.
	AILevels map[string]string `json:"ai_levels,omitempty"`
	AIInput  []string          `json:"ai_input,omitempty"` // status: devices an AI client acted on just now
	Action   string            `json:"action,omitempty"`   // ai-control: pause, resume or end
	Use      string            `json:"use,omitempty"`      // linked-use
}
