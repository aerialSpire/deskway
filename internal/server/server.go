// Package server implements the rendezvous service: accounts, device directory,
// signaling relay, an embedded TURN relay, and the web client. docs/architecture.md ("Signaling
// and server") says which file holds what.
package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"deskway/internal/proto"
	spec "deskway/proto"
)

const (
	pingInterval = 15 * time.Second
	pingTimeout  = 10 * time.Second
	maxMessage   = 2 << 20
)

// Server holds all live connections.
type Server struct {
	store  *Store
	turn   TURNConfig
	stun   []string
	relays relayState
	web    fs.FS
	build  string // which client files are served: their hash, told to every browser
	login  *loginLimiter
	ai     *aiState // AI sign-ins (aiclients.go)

	ctx        context.Context
	cancel     context.CancelFunc
	programs   *clientPrograms
	mcp        *remoteMCP
	sessions   *Sessions
	multiRelay bool

	local          *LocalCA
	localGuidePort uint16
	localMDNS      *MDNS

	mu       sync.Mutex
	hosts    map[string]*conn
	clients  map[*conn]bool
	displays map[string]json.RawMessage // device id -> its attached displays, while online
	// Latest preview per device and display, in memory only. A computer is asked for a refresh
	// only when someone looks and these are older than previewMaxAge.
	previews map[string]map[string]preview
	asked    map[string]time.Time // device id -> when it was last asked for previews and vitals

	// WebSocket handlers and the program fetcher outlive what net/http tracks.
	active sync.WaitGroup
}

// conn serializes writes to one WebSocket through a queue, so a slow peer
// cannot stall message routing for everyone else.
type conn struct {
	ws         *websocket.Conn
	out        chan []byte
	last       chan []byte // optional final notification before disconnect
	cancel     context.CancelFunc
	deviceID   string // hosts
	user       string // browsers
	browser    string // browsers
	ai         bool   // browsers: an AI client's login (aiMay)
	aiApproval *proto.AIApproval
	watching   bool
	// Protocol version, capabilities and hardware from this connection's hello.
	version int
	caps    []string
	machine *proto.Machine
	// Vitals on this connection, guarded by Server.mu.
	vitalsRequested bool
	vitals          *proto.Vitals
	// Hosts: the current list's probe and the latest reported timings. Guarded by Server.mu.
	relayProbe string
	relayRTTs  map[string]int
	// Hosts: the session holding its desk seat and its AI seat, and what AI clients may do there,
	// from its latest status; nil: nobody, "": a host before version 4.
	holder   *proto.Holder
	aiHolder *proto.Holder
	aiState  string
	aiResume string
	// The time of the newest AI switch it refused, as no device it trusts signed it; 0: none.
	aiRefused int64
	// A detached browser terminal, from the latest host status.
	workspaceAccess string
	keptTerminal    *proto.KeptTerminal
	terminals       []proto.TerminalStatus
	// Browsers and AI clients: where they run (locate), the id computers answer it and auditreq
	// by, and the computers that said they are where it runs (here.go, audit.go).
	where []string
	probe string
	here  map[string]bool
}

func (c *conn) send(m any) {
	b, err := json.Marshal(m)
	if err != nil {
		return
	}
	select {
	case c.out <- b:
	default:
		// Queue full: the peer is stuck. Dropping it makes it reconnect cleanly.
		c.cancel()
	}
}

func (c *conn) finish(m proto.Msg) {
	data, err := json.Marshal(m)
	if err != nil || c.last == nil {
		c.cancel()
		return
	}
	select {
	case c.last <- data:
	default:
	}
}

// New creates a Server.
func New(store *Store, turn TURNConfig, stun []string, web fs.FS, multiRelay bool) *Server {
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{
		store:      store,
		turn:       turn,
		stun:       stun,
		relays:     newRelayState(),
		web:        web,
		build:      buildOf(web),
		login:      newLoginLimiter(),
		ai:         newAIState(),
		ctx:        ctx,
		cancel:     cancel,
		multiRelay: multiRelay,
		hosts:      map[string]*conn{},
		clients:    map[*conn]bool{},
		displays:   map[string]json.RawMessage{},
		previews:   map[string]map[string]preview{},
		asked:      map[string]time.Time{},
	}
	s.sessions = newSessions(time.Now, s.hostOf, s.hostICE, s.sessionICE, s.controllerFor)
	go s.sessions.run()
	return s
}

// Shutdown cancels program fetching, ends every WebSocket and waits for them to finish.
// Call it after the HTTP server stops accepting connections.
func (s *Server) Shutdown() {
	s.cancel()
	s.StopMCP()
	s.mu.Lock()
	var all []*conn
	for _, c := range s.hosts {
		all = append(all, c)
	}
	for c := range s.clients {
		all = append(all, c)
	}
	s.mu.Unlock()
	for _, c := range all {
		c.cancel()
	}
	s.active.Wait()
	s.sessions.close()
}

// EnableLocalMode confines this server to direct peer connections and adds its CA download
// and a link to the HTTP guide. Discovery may be unavailable.
// Call it before serving requests.
func (s *Server) EnableLocalMode(ca *LocalCA, guidePort uint16, mdns *MDNS) {
	s.local = ca
	s.localGuidePort = guidePort
	s.localMDNS = mdns
	s.turn = TURNConfig{}
	s.stun = nil
}

// LocalUsage reports live connections other than the supervising Host.
func (s *Server) LocalUsage(hub string) (computers, browsers int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	seen := make(map[string]struct{})
	for c := range s.clients {
		if !c.ai {
			seen[c.browser] = struct{}{}
		}
	}
	computers = len(s.hosts)
	if hub != "" && s.hosts[hub] != nil {
		computers--
	}
	return computers, len(seen)
}

// Handler returns the HTTP routes.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/login/salt", s.handleLoginSalt)
	mux.HandleFunc("POST /api/login", s.handlePasswordLogin)
	mux.HandleFunc("GET /api/login/status", s.handleLoginStatus)
	mux.HandleFunc("POST /api/logout", s.handleScopedLogout)
	mux.HandleFunc("POST /api/login/device", s.handleBrowserKeyAttach)
	mux.HandleFunc("POST /api/login/ai", s.handleAILogin)
	mux.HandleFunc("GET /api/ai/window", s.requireLogin(s.handleAIWindow))
	mux.HandleFunc("POST /api/ai/window", s.requireLogin(s.handleAIWindow))
	mux.HandleFunc("GET /api/ai/remote", s.requireLogin(s.handleAIRemote))
	mux.HandleFunc("GET /api/ai/clients", s.requireLogin(s.handleClients))
	mux.HandleFunc("GET /download/{file}", s.handleDownload)
	mux.HandleFunc("GET /api/me", s.requireClient(s.handleMe))
	mux.HandleFunc("PATCH /api/me", s.requireLogin(s.handleDisplay))
	mux.HandleFunc("POST /api/me/name", s.requireLogin(s.handleAccountName))
	mux.HandleFunc("GET /api/password", s.requireLogin(s.handleRekeyPlan))
	mux.HandleFunc("POST /api/password", s.requireLogin(s.handleKeyPasswordChange))
	mux.HandleFunc("GET /api/setup", s.handleKeySetupDetails)
	mux.HandleFunc("POST /api/setup", s.handleKeySetup)
	mux.HandleFunc("GET /setup", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, s.web, "index.html")
	})
	mux.HandleFunc("GET /api/members", s.requireAdmin(s.handleMembers))
	mux.HandleFunc("POST /api/members", s.requireAdmin(s.handleMemberCreate))
	mux.HandleFunc("POST /api/members/{id}/link", s.requireAdmin(s.handleMemberLink))
	mux.HandleFunc("DELETE /api/members/{id}/link", s.requireAdmin(s.handleMemberRevoke))
	mux.HandleFunc("DELETE /api/members/{id}", s.requireAdmin(s.handleMemberRemove))
	if s.local != nil {
		mux.HandleFunc("GET /local/ca.crt", s.local.serveCertificate)
	} else {
		mux.HandleFunc("GET /api/relays", s.requireAdmin(s.handleRelays))
		mux.HandleFunc("GET /api/relays/check", s.requireAdmin(s.handleRelayCheck))
		mux.HandleFunc("POST /api/relays/token", s.requireAdmin(s.handleRelayToken))
		mux.HandleFunc("PATCH /api/relays/{id}", s.requireAdmin(s.handleRelayRename))
		mux.HandleFunc("DELETE /api/relays/{id}", s.requireAdmin(s.handleRelayRemove))
		mux.HandleFunc("POST /api/relays/join", s.handleRelayJoin)
		mux.HandleFunc("POST /api/relays/report", s.handleRelayReport)
	}
	mux.HandleFunc("POST /api/approvals", s.requireLogin(s.handleKeyApproval))
	mux.HandleFunc("GET /api/devices", s.requireClient(s.handleBrowserKeys))
	mux.HandleFunc("DELETE /api/browsers/{id}", s.requireLogin(s.handleDeviceRemoval))
	mux.HandleFunc("PATCH /api/browsers/{id}", s.requireLogin(s.handleBrowserRename))
	mux.HandleFunc("PATCH /api/computers/{id}", s.requireLogin(s.handleComputerRename))
	mux.HandleFunc("DELETE /api/computers/{id}", s.requireLogin(s.handleComputerRemove))
	mux.HandleFunc("GET /api/computers/{id}/ai", s.requireLogin(s.handleSwitchPlan))
	mux.HandleFunc("POST /api/computers/{id}/ai", s.requireLogin(s.handleKeySwitch))
	mux.HandleFunc("POST /api/host/enroll", s.handleHostEnrollment)
	mux.HandleFunc("GET /api/host/sync", s.handleHostSync)
	mux.HandleFunc("POST /api/host/ack", s.handleHostAck)
	mux.HandleFunc("POST /api/host/leave", s.handleLeave)
	mux.HandleFunc("GET /ws/client", s.requireClient(s.handleClientWS))
	mux.HandleFunc("GET /ws/host", s.handleHostWS)
	if s.mcp != nil {
		s.registerMCP(mux)
	}
	mux.Handle("GET /local/", http.NotFoundHandler())
	mux.HandleFunc("GET /__deskway_file/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		http.NotFound(w, r)
	})
	mux.Handle("GET /proto/password-unicode.js", http.StripPrefix("/proto/", http.FileServerFS(spec.Files)))
	mux.Handle("GET /", http.FileServerFS(s.web))
	return securityHeaders(mux, s.local == nil)
}

// buildOf names the client files: a hash of every file's path and contents. A browser that was
// told another one than when its page loaded has an older page.
func buildOf(web fs.FS) string {
	h := sha256.New()
	table, _ := spec.Files.ReadFile("password-unicode.js")
	fmt.Fprintf(h, "%s\x00%d\x00", "proto/password-unicode.js", len(table))
	h.Write(table)
	_ = fs.WalkDir(web, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		b, err := fs.ReadFile(web, path)
		if err != nil {
			return nil
		}
		fmt.Fprintf(h, "%s\x00%d\x00", path, len(b))
		h.Write(b)
		return nil
	})
	return hex.EncodeToString(h.Sum(nil))[:12]
}

func securityHeaders(next http.Handler, hsts bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
		h.Set("Permissions-Policy", "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=()")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-cache")
		if hsts && r.TLS != nil {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}

// ---- request helpers ----

// decodeBody reads a JSON body of at most limit bytes into v. On failure it answers 400 and
// returns false.
func decodeBody(w http.ResponseWriter, r *http.Request, limit int64, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit)).Decode(v); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

// storeError answers a store error: what the request got wrong with its own message, anything
// else as a failed save.
func storeError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errStaleEnrollment):
		http.Error(w, err.Error(), http.StatusGone)
	case errors.Is(err, errBadName), errors.Is(err, errBadSecret), errors.Is(err, errApprovalProof), errors.Is(err, errKeyUpdate):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, errNameTaken), errors.Is(err, errStale), errors.Is(err, errKeyConflict):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, errNoUser), errors.Is(err, errNoRelay), errors.Is(err, errNoBrowser):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, errTooMany):
		http.Error(w, err.Error(), http.StatusTooManyRequests)
	case errors.Is(err, errComputers):
		http.Error(w, err.Error(), http.StatusForbidden)
	default:
		http.Error(w, "save failed", http.StatusInternalServerError)
	}
}
