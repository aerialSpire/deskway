package server

import (
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"deskway/internal/proto"
)

// A password alone must not be enough to reach a computer. A new browser or computer waits
// until a browser that is already approved lets it in, so a leaked password gets nowhere.
//
// An approved browser also has a key of its own (proto.BrowserKey). The account's signed log
// of these keys tells its computers which browsers to trust (docs/security.md, "Devices"). The
// HTTP API calls them devices (/api/devices).
const (
	pendingBrowserTTL = 10 * time.Minute
	maxPendingPerUser = 5
)

// sendApprovals gives the account's browser sockets what waits for their approval.
func (s *Server) sendApprovals(user string) {
	list := s.store.Approvals(user, pendingBrowserTTL)
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.clients {
		if c.user == user && !c.ai {
			c.send(proto.Msg{Type: proto.TypeApprovals, Approvals: approvalsFor(list, c.browser)})
		}
	}
}

// approvalsFor keeps the request on the account's other browsers.
func approvalsFor(list []proto.Approval, browser string) []proto.Approval {
	for i, a := range list {
		if a.ID == browser {
			return append(append([]proto.Approval{}, list[:i]...), list[i+1:]...)
		}
	}
	return list
}

// sendAccount tells the account's computers who they belong to (its sign-in name and the name
// others see), for their panels: when they connect and whenever either name changes.
func (s *Server) sendAccount(user string) {
	m := proto.Msg{Type: proto.TypeAccount, User: s.store.Name(user), Display: s.store.Display(user)}
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, c := range s.hosts {
		if owner, _ := s.store.DeviceOwner(id); owner == user {
			c.send(m)
		}
	}
}

// dropBrowsers closes every socket of the given browser records, so a removed browser is out
// at once and not only at its next request.
func (s *Server) dropBrowsers(ids map[string]bool, profiles []string) {
	s.mu.Lock()
	for c := range s.clients {
		if ids[c.browser] {
			c.cancel()
		}
	}
	s.mu.Unlock()
	s.retireMCPProfiles(profiles)
}

// handleBrowserKeyAttach: a browser gives its key, either while it waits for approval (shown to
// the approving browser with a code made from it) or once signed in. A different key on
// a signed-in browser starts a new device approval with its own cookie.
func (s *Server) handleBrowserKeyAttach(w http.ResponseWriter, r *http.Request) {
	if !sameOriginJSON(w, r) {
		return
	}
	var k proto.BrowserKey
	if !decodeBody(w, r, 8192, &k) {
		return
	}
	if !k.Valid() || k.Role != proto.RoleAI {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	owner, err := s.store.AttachAIKey(browserFromCookie(r), k, time.Now().Unix())
	if err != nil {
		storeError(w, err)
		return
	}
	s.sendApprovals(owner)
	writeJSON(w, map[string]string{"code": k.Code()})
}

// handleBrowserKeys lists the account's approved browsers with their keys, newest use first.
func (s *Server) handleBrowserKeys(w http.ResponseWriter, r *http.Request) {
	current := browserOf(r)
	type row struct {
		ID       string            `json:"id"`
		Label    string            `json:"label"`
		IP       string            `json:"ip"`
		LastSeen int64             `json:"last_seen"`
		Current  bool              `json:"current"`
		Remote   bool              `json:"remote_mcp,omitempty"`
		Key      *proto.BrowserKey `json:"device,omitempty"`
		Approval *proto.AIApproval `json:"approval,omitempty"`
	}
	rows := []row{}
	for _, b := range s.store.ApprovedBrowsers(userOf(r)) {
		rows = append(rows, row{b.ID, b.Label, b.IP, b.LastSeen, b.ID == current, b.Remote, b.Key, s.store.approvalForLogin(userOf(r), b.ID)})
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, rows)
}

// maxDeviceName bounds a device's name: as many characters as a computer's, and as many bytes
// as a device key's name may hold.
const maxDeviceName = 40

// handleBrowserRename gives one of the account's devices a new name: on the website at once,
// and, with a proof from one of its devices (deskway-rename-v1), on its computers too.
func (s *Server) handleBrowserRename(w http.ResponseWriter, r *http.Request) {
	user := userOf(r)
	var body struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, 16384, &body) {
		return
	}
	// The name goes as it was signed: one with spaces around it is the page's mistake.
	if body.Name == "" || body.Name != strings.TrimSpace(body.Name) || utf8.RuneCountInString(body.Name) > maxDeviceName || len(body.Name) > 120 {
		http.Error(w, "invalid name", http.StatusBadRequest)
		return
	}
	found, err := s.store.RenameBrowser(user, r.PathValue("id"), body.Name)
	if !found {
		http.Error(w, "no such device", http.StatusNotFound)
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	log.Printf("server: %s renamed browser %.8s", user, r.PathValue("id"))
	w.WriteHeader(http.StatusNoContent)
}
