// Package proto defines the JSON messages exchanged over signaling WebSockets. The single
// definition is proto/messages.json (channels signaling.browser and signaling.host);
// contract_test.go checks these types against it.
package proto

import (
	"encoding/json"
	"slices"
)

// Version is the protocol version this server speaks. MinVersion is the oldest host version a
// browser accepts; the server refuses no one for it and only passes a host's version on
// (docs/protocol.md, "Versions and capabilities").
const (
	Version    = 11
	MinVersion = Version
)

// Signaling message types.
const (
	TypeHello           = "hello"            // every side, first message: version and capabilities
	TypeDevices         = "devices"          // server -> browser: device list
	TypePasswordChanged = "password-changed" // server -> browser: the password changed and this login ended
	TypeApprovals       = "approvals"        // server -> browser: AI clients waiting for approval
	TypeICE             = "ice"              // a session's ICE configuration, or a refresh request before an ICE restart
	TypeWatch           = "watch"            // browser -> server: overview open or closed
	TypeThumbs          = "thumbs"           // server -> host: capture previews and optionally sample vitals
	TypeVitals          = "vitals"           // host -> server: requested load and latency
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

// View is the browser's viewer constraints, carried with an offer.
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

// Device is a computer as shown to the account that owns it.
type Device struct {
	KeyStatus  string      `json:"key_status,omitempty"`
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	OS         string      `json:"os"`
	Online     bool        `json:"online"`
	LastSeen   int64       `json:"last_seen,omitempty"`
	Controller *Controller `json:"controller,omitempty"` // who holds it now; absent: nobody
	// Displays attached to the computer while it is online: id, x, y, w, h, primary.
	Displays json.RawMessage `json:"displays,omitempty"`
	// The terminal that is running without a browser attached, while online.
	WorkspaceAccess string           `json:"workspace_access,omitempty"`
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
	// The browser or AI client this list is for runs on this computer (locate).
	Here bool `json:"here,omitempty"`
	// The AI tools the computer last reported; nil: it did not say.
	Tools []string `json:"tools,omitempty"`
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
	CPU    float64     `json:"cpu"`
	Memory Usage       `json:"memory"`
	Disks  []DiskUsage `json:"disks"`
	RTT    *uint64     `json:"rtt,omitempty"`
}

// The states of AiView.
const (
	AIOff     = "off"
	AIOn      = "on"
	AIStopped = "stopped"
)

// AiView is AI clients on a computer, as its account sees it: the switch (from the latest
// signed one, or as the computer itself reports it once it is online) and the AI client using
// the computer now.
type AiView struct {
	State string `json:"state"` // AIOff, AIOn or AIStopped
	Admin bool   `json:"admin"`
	TS    int64  `json:"ts"`
	Name  string `json:"name,omitempty"`
	Since int64  `json:"since,omitempty"`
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
}

// TerminalGroupRequest is shared by the authenticated control and pane channels.
type TerminalGroupRequest[Op TerminalGroupOp] struct {
	Type string `json:"t"`
	Seq  uint32 `json:"seq"`
	Op   Op     `json:"op"`
}

type TerminalGroupOp interface {
	GroupCreate | GroupUpdate | GroupDelete | GroupAssignTerminal | GroupAssignWorkspace | GroupUnassign
}

type GroupCreate struct {
	Kind      string  `json:"kind"`
	Name      string  `json:"name"`
	Color     string  `json:"color"`
	Directory *string `json:"directory,omitempty"`
	Terminal  *uint64 `json:"terminal,omitempty"`
}

type GroupUpdate struct {
	Kind      string  `json:"kind"`
	ID        string  `json:"id"`
	Name      *string `json:"name,omitempty"`
	Color     *string `json:"color,omitempty"`
	Directory *string `json:"directory,omitempty"`
}

type GroupDelete struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

type GroupAssignTerminal struct {
	Kind     string `json:"kind"`
	ID       string `json:"id"`
	Terminal uint64 `json:"terminal"`
}

type GroupAssignWorkspace struct {
	Kind      string `json:"kind"`
	ID        string `json:"id"`
	Workspace string `json:"workspace"`
}

type GroupUnassign struct {
	Kind     string `json:"kind"`
	Terminal uint64 `json:"terminal"`
}

// TerminalStatus describes a running terminal and its last attachment.
type TerminalStatus struct {
	Since    int64  `json:"since"` // the shell's creation time
	Name     string `json:"name"`
	Cred     string `json:"cred,omitempty"` // host status only
	ID       uint64 `json:"id"`
	Attached bool   `json:"attached"`
	Left     int64  `json:"left,omitempty"`
	Here     bool   `json:"here,omitempty"` // the last holder was the computer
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
	Type       string          `json:"type"`
	Version    int             `json:"version,omitempty"` // hello
	Caps       []string        `json:"caps,omitempty"`    // hello
	Tools      []string        `json:"tools,omitempty"`   // a host's hello: the AI tools it carries out
	App        string          `json:"app,omitempty"`     // host hello
	Machine    *Machine        `json:"machine,omitempty"` // host hello
	Vitals     bool            `json:"vitals,omitempty"`  // thumbs: request load and latency
	CPU        *float64        `json:"cpu,omitempty"`     // vitals
	Memory     *Usage          `json:"memory,omitempty"`  // vitals
	Disks      *[]DiskUsage    `json:"disks,omitempty"`   // vitals, including an empty list
	RTT        *uint64         `json:"rtt,omitempty"`     // vitals
	Build      string          `json:"build,omitempty"`   // hello, to browsers
	Session    string          `json:"session,omitempty"`
	Device     string          `json:"device,omitempty"`
	Epoch      *int            `json:"epoch,omitempty"` // ICE, offer, restart, answer: a pointer, so 0 is sent
	SDP        string          `json:"sdp,omitempty"`
	Candidate  json.RawMessage `json:"candidate,omitempty"`
	ICE        *[]ICEServer    `json:"ice,omitempty"`  // the session's configuration (empty: none); absent in a refresh request
	View       *View           `json:"view,omitempty"` // offer
	Mode       string          `json:"mode,omitempty"` // offer: unified desktop and workspace
	Devices    []Device        `json:"devices,omitempty"`
	Approvals  []Approval      `json:"approvals,omitempty"`
	HostEnded  bool            `json:"host_ended,omitempty"`
	Reason     string          `json:"reason,omitempty"`     // why a bye
	By         string          `json:"by,omitempty"`         // taken: the taker's device name
	Same       bool            `json:"same,omitempty"`       // taken: the taker is the same device
	Holder     *Holder         `json:"holder,omitempty"`     // status, and a host's busy bye
	AIHolder   *Holder         `json:"ai_session,omitempty"` // status: the AI client on the AI seat
	AIState    string          `json:"ai_state,omitempty"`   // status: off, on or stopped
	AIResume   string          `json:"ai_resume,omitempty"`  // status: nonce from the computer's local AI Stop
	Controller *Controller     `json:"controller,omitempty"` // a busy bye to a browser
	Host       string          `json:"host,omitempty"`       // attached, presence: online or away
	Login      string          `json:"login_id,omitempty"`   // the authenticated login for an offer or restart
	Logins     []string        `json:"logins,omitempty"`     // host-revocation
	Grants     []string        `json:"grants,omitempty"`     // host-revocation, host-authority
	KeyStatus  string          `json:"status,omitempty"`     // host-authority
	Reset      bool            `json:"reset,omitempty"`      // host-revocation
	From       string          `json:"from,omitempty"`       // login label, set by the server
	User       string          `json:"user,omitempty"`       // the browser's account, set by the server; account: the sign-in name
	Display    string          `json:"display,omitempty"`    // offer: initial display id; account: the name others see
	Force      bool            `json:"force,omitempty"`      // take over the session holding the computer
	On         bool            `json:"on,omitempty"`
	Data       string          `json:"data,omitempty"` // base64 JPEG thumbnail
	Nonce      string          `json:"nonce,omitempty"`
	Auth       json.RawMessage `json:"auth,omitempty"`
	Displays   json.RawMessage `json:"displays,omitempty"`
	Screen     string          `json:"screen,omitempty"` // which display a thumbnail shows
	Where      []string        `json:"where,omitempty"`  // locate: where a browser or AI client runs
	Probe      string          `json:"probe,omitempty"`  // matches a host's reply to a request
	Query      json.RawMessage `json:"query,omitempty"`  // auditreq: which recorded AI calls
	Page       json.RawMessage `json:"page,omitempty"`   // audit: a page of them, from the computer

	WorkspaceAccess string           `json:"workspace_access,omitempty"`
	Terminals       []TerminalStatus `json:"terminals,omitempty"` // status: all running browser terminals

	Relays    *map[string]string `json:"relays,omitempty"` // relay-list: STUN addresses by ID; send even when empty
	RelayRTTs map[string]int     `json:"rtts,omitempty"`   // relay-rtts: milliseconds by relay ID
}
