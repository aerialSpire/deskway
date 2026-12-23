package server

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"slices"
	"sort"
	"time"

	"deskway/internal/proto"
)

// The Store's operations, each one step under the store's own lock, so server code never
// locks it and never sees a half-changed record. storeError (server.go) maps their errors to
// HTTP answers.

var (
	errTooMany      = errors.New("too many AI clients waiting for approval")
	errComputers    = errors.New("this account has as many computers as it may have")
	errProxiedQuota = errors.New("this computer has as many devices turned on as it may have")
	errStale        = errors.New("a newer AI switch is already set for this computer")
	errNoBrowser    = errors.New("no such browser")
	errNoDevice     = errors.New("no such device")
)

// ---- accounts ----

var (
	errNoUser    = errors.New("no such account")
	errBadName   = errors.New("an account name is 2 to 32 letters, digits, '.', '_' or '-'")
	errNameTaken = errors.New("that account name is taken")
	errBadSecret = errors.New("invalid or unchanged login credential")
)

// ValidAccountName: what an account may sign in as. 2 to 32 ASCII letters, digits, '.', '_'
// or '-', so it is typed the same on every keyboard.
func ValidAccountName(name string) bool {
	if len(name) < 2 || len(name) > 32 {
		return false
	}
	for _, c := range name {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

// idOf is the id of the account in users signing in as name, or "".
func idOf(users map[string]*User, name string) string {
	for id, u := range users {
		if u.Name == name {
			return id
		}
	}
	return ""
}

// ID is the id of the account signing in as name, or "".
func (s *Store) ID(name string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return idOf(s.Users, name)
}

// Name is what the account signs in with.
func (s *Store) Name(user string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.Users[user]; u != nil {
		return u.Name
	}
	return ""
}

// Rename changes what the account signs in with. Nothing else changes: everything it has is
// kept under its id. A display name that was the old name follows it.
func (s *Store) Rename(user, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.renameLocked(user, name)
}

func (s *Store) renameLocked(user, name string) error {
	if !ValidAccountName(name) {
		return errBadName
	}
	u := s.Users[user]
	if u == nil {
		return errNoUser
	}
	if other := idOf(s.Users, name); other != "" && other != user {
		return errNameTaken
	}
	return s.commitLocked(func() {
		next := *u
		if next.Display == next.Name {
			next.Display = name
		}
		next.Name = name
		s.Users[user] = &next
	})
}

// HasAdmin reports whether the server has an administrator.
func (s *Store) HasAdmin() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return adminID(s.Users) != ""
}

// Display is the account's display name, or the name it signs in with.
func (s *Store) Display(user string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.Users[user]
	switch {
	case u == nil:
		return ""
	case u.Display != "":
		return u.Display
	default:
		return u.Name
	}
}

// SetDisplay changes the name others see.
func (s *Store) SetDisplay(user, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.Users[user]
	if u == nil {
		return errNoUser
	}
	next := *u
	next.Display = name
	return s.commitLocked(func() { s.Users[user] = &next })
}

// IsAdmin says whether the account is the server's admin.
func (s *Store) IsAdmin(user string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.Users[user]
	return u != nil && u.Admin
}

// Member is a member account as the admin sees it: of its computers, only how many.
type Member struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Display    string `json:"display"`
	Created    int64  `json:"created"`
	LastActive int64  `json:"last_active,omitempty"` // the latest any of its browsers was seen
	Computers  int    `json:"computers"`
	NeedsSetup bool   `json:"needs_setup,omitempty"`
	LinkKind   string `json:"link_kind,omitempty"`
	LinkExpiry int64  `json:"link_expiry,omitempty"`
}

// Members lists every account but the admin, by sign-in name.
func (s *Store) Members() ([]Member, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	links, err := openLinks(s.path)
	if err != nil {
		return nil, err
	}
	defer links.Close()
	byID := map[string]*Member{}
	for id, u := range s.Users {
		if !u.Admin {
			link := links.records[id]
			byID[id] = &Member{ID: id, Name: u.Name, Display: u.Display, Created: u.Created,
				NeedsSetup: u.Hash == "", LinkKind: link.Kind, LinkExpiry: link.Expires}
		}
	}
	for _, b := range s.Browsers {
		if m := byID[b.Owner]; m != nil && b.LastSeen > m.LastActive {
			m.LastActive = b.LastSeen
		}
	}
	for _, d := range s.Hosts {
		if m := byID[d.Owner]; m != nil {
			m.Computers++
		}
	}
	list := make([]Member, 0, len(byID))
	for _, m := range byID {
		list = append(list, *m)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list, nil
}

// ---- relay nodes ----

var errNoRelay = errors.New("no such relay")

func (s *Store) relayRecords() []RelayRecord {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.Relays)
}

func (s *Store) relaySecret(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := s.relayIndexLocked(id); i >= 0 {
		return s.Relays[i].Secret
	}
	return ""
}

func (s *Store) relayIndexLocked(id string) int {
	return slices.IndexFunc(s.Relays, func(r RelayRecord) bool { return r.ID == id })
}

func (s *Store) addRelay(r RelayRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.commitLocked(func() { s.Relays = append(s.Relays, r) })
}

func (s *Store) renameRelay(id, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.relayIndexLocked(id)
	if i < 0 {
		return errNoRelay
	}
	next := slices.Clone(s.Relays)
	next[i].Name = name
	return s.commitLocked(func() { s.Relays = next })
}

func (s *Store) removeRelay(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.relayIndexLocked(id)
	if i < 0 {
		return errNoRelay
	}
	return s.commitLocked(func() { s.Relays = slices.Delete(slices.Clone(s.Relays), i, i+1) })
}

// ---- computers ----

// CanAccess reports whether the account may see and use the computer: only its own, once let in.
func (s *Store) CanAccess(user, device string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Hosts[device]
	return d != nil && s.Users[user] != nil && d.Owner == user
}

// DeviceTokenOK checks a computer's token.
func (s *Store) DeviceTokenOK(id, token string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Hosts[id]
	return rec != nil && subtle.ConstantTimeCompare([]byte(hashToken(token)), []byte(rec.TokenHash)) == 1
}

// HostOwner is the host's owner and whether it is let in yet.
func (s *Store) HostOwner(id string) (owner string, approved bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Hosts[id]
	if d == nil {
		return "", false
	}
	return d.Owner, d.KeyStatus != hostReset
}

// DevicesFor lists the own devices of the account's hosts, without what only the live
// connections know (online, controller, displays, capabilities), and the account's proxied
// device records.
func (s *Store) DevicesFor(user string) ([]proto.Device, map[string]*ProxiedRecord) {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []proto.Device{}
	for id, d := range s.Hosts {
		if d.Owner == user {
			list = append(list, proto.Device{ID: id, Host: id, Name: d.Name, OS: d.OS, Form: hostForm(d.OS), Access: proto.AccessNative,
				Link: s.linkViewLocked(id), AutoEnable: d.AutoEnable, LastSeen: d.LastSeen, Tools: d.Tools, Version: d.Version, App: d.App, KeyStatus: d.KeyStatus, AI: switchView(d.Switch)})
		}
	}
	proxied := map[string]*ProxiedRecord{}
	for id, p := range s.Proxied {
		if h := s.Hosts[p.Host]; h != nil && h.Owner == user && !p.Disabled {
			proxied[id] = p
		}
	}
	return list, proxied
}

// hostForm is the form of a host's own device: the Android app's is a phone.
func hostForm(os string) string {
	if os == "android" {
		return proto.FormPhone
	}
	return proto.FormComputer
}

func (s *Store) Touch(device string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d := s.Hosts[device]; d != nil {
		next := *d
		next.LastSeen = time.Now().Unix()
		return s.commitLocked(func() { s.Hosts[device] = &next })
	}
	return nil
}

// SetHostHello keeps the reported versions and AI tools, saving when they change.
func (s *Store) SetHostHello(device string, version int, app string, tools []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Hosts[device]
	if d == nil || (d.Version == version && d.App == app && slices.Equal(d.Tools, tools)) {
		return nil
	}
	next := *d
	next.Version, next.App, next.Tools = version, app, slices.Clone(tools)
	return s.commitLocked(func() { s.Hosts[device] = &next })
}

// RenameDevice renames a computer the account owns; false if it owns no such computer.
func (s *Store) RenameDevice(user, id, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ownsDeviceLocked(user, id) {
		return errNoDevice
	}
	return s.commitLocked(func() {
		if d := s.Hosts[id]; d != nil {
			next := *d
			next.Name = name
			s.Hosts[id] = &next
		} else {
			next := *s.Proxied[id]
			next.Name = name
			s.Proxied[id] = &next
		}
	})
}

// RemoveDevice takes a computer's record off. With a non-empty owner, only if that account
// owns it. False if there was nothing to remove.
func (s *Store) RemoveDevice(owner, id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Hosts[id]
	if d == nil || (owner != "" && d.Owner != owner) {
		return false, nil
	}
	err := s.commitLocked(func() { s.retireHostLocked(id) })
	return err == nil, err
}

func (s *Store) retireHostLocked(id string) {
	if s.RetiredHosts == nil {
		s.RetiredHosts = make(map[string]bool)
	}
	s.RetiredHosts[id] = true
	delete(s.Hosts, id)
	s.removeHostDevicesLocked(id)
}

// ---- browsers ----

// BrowserInfo is an approved browser as its account sees it.
type BrowserInfo struct {
	ID       string
	Label    string
	IP       string
	LastSeen int64
	Key      *proto.BrowserKey
	Remote   bool
}

// BrowserRole is the record's role: proto.RoleAI for an AI client, "" for a browser.
func (s *Store) BrowserRole(browser string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if rec := s.Browsers[browser]; rec != nil {
		return rec.Role
	}
	return ""
}

// SignedInOwner is the account of an approved browser, or "".
func (s *Store) SignedInOwner(browser string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[browser]
	if rec == nil || rec.Role != proto.RoleAI || !rec.Approved || rec.SessionHash != "" || s.Users[rec.Owner] == nil {
		return ""
	}
	return rec.Owner
}

// BrowserName resolves a verified login id to its current display label.
func (s *Store) BrowserName(user, login string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if b := s.Browsers[login]; b != nil && b.Owner == user && b.Approved {
		if b.Role == proto.RoleAI && b.Key != nil && b.Key.Name != "" {
			return b.Key.Name
		}
		return b.Label
	}
	return ""
}

// ApprovedBrowsers lists the account's approved browsers.
func (s *Store) ApprovedBrowsers(user string) []BrowserInfo {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows := []BrowserInfo{}
	remote := make(map[string]bool, len(s.MCPGrants))
	for _, g := range s.MCPGrants {
		if g.User == user {
			remote[g.Browser] = true
		}
	}
	for id, b := range s.Browsers {
		if b.Owner == user && b.Approved {
			rows = append(rows, BrowserInfo{id, b.Label, b.IP, b.LastSeen, b.Key, remote[id]})
		}
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].LastSeen > rows[j].LastSeen })
	return rows
}

// MarkAISeen notes that an approved AI client signed in again: its key was just checked.
func (s *Store) MarkAISeen(id string, now int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[id]
	if rec == nil || rec.Role != proto.RoleAI || !rec.Approved {
		return errNoBrowser
	}
	next := *rec
	next.LastSeen = now
	next.Pickup = false
	return s.commitLocked(func() { s.Browsers[id] = &next })
}

// AIClient tells what the server knows of the browser record as user's AI client: its key, and
// whether it was approved, or has asked before.
func (s *Store) AIClient(id, user string) (key *proto.BrowserKey, approved, asked bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[id]
	if rec == nil || user == "" || rec.Owner != user || rec.Role != proto.RoleAI {
		return nil, false, false
	}
	return rec.Key, rec.Approved, true
}

// waitingBrowser reports whether the browser has an open approval request.
func waitingBrowser(b *BrowserRecord) bool {
	return b.Role == proto.RoleAI && b.Created != 0 && !b.Approved
}

// fullApprovalsLocked finds expired requests and the oldest remaining request if full.
func (s *Store) fullApprovalsLocked(user, except string, now time.Time, ttl time.Duration) (oldest string, expired []string) {
	count := 0
	for id, b := range s.Browsers {
		if b.Owner != user || !waitingBrowser(b) {
			continue
		}
		if now.Sub(time.Unix(b.Created, 0)) > ttl {
			expired = append(expired, id)
			continue
		}
		if id == except {
			continue
		}
		count++
		if oldest == "" || b.Created < s.Browsers[oldest].Created {
			oldest = id
		}
	}
	if count < maxPendingPerUser {
		oldest = ""
	}
	return oldest, expired
}

// AskApproval records a device waiting for approval. When the list is full, a new device request replaces the oldest request.
func (s *Store) AskApproval(id string, waiting BrowserRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	current := s.Browsers[id]
	if current != nil && current.Approved {
		// Another browser may have approved it since the login checked.
		return nil
	}
	oldest, expired := s.fullApprovalsLocked(waiting.Owner, id, time.Now(), pendingBrowserTTL)
	var result error
	if current != nil && current.Owner == waiting.Owner && current.Role == waiting.Role {
		if current.Created != 0 {
			// Asking again keeps the key and restarts the wait.
			created := waiting.Created
			waiting = *current
			waiting.Created = created
		} else if oldest != "" {
			result = errTooMany
		}
	}
	if result != nil && len(expired) == 0 {
		return result
	}
	if err := s.commitLocked(func() {
		for _, expiredID := range expired {
			delete(s.Browsers, expiredID)
		}
		if result == nil {
			if oldest != "" {
				delete(s.Browsers, oldest)
			}
			s.Browsers[id] = &waiting
		}
	}); err != nil {
		return err
	}
	return result
}

// Pickup is what a waiting browser finds when it checks.
type Pickup int

const (
	PickupGone    Pickup = iota // no request, or it expired, or was collected
	PickupWaiting               // not approved yet
	PickupReady                 // approved just now: collect the session once
)

// CollectApproval lets a waiting browser collect its session once, right after approval.
func (s *Store) CollectApproval(id string, ttl time.Duration) (Pickup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[id]
	switch {
	case rec == nil || rec.Role != proto.RoleAI:
		return PickupGone, nil
	case !rec.Approved && rec.Created == 0:
		return PickupGone, nil
	case !rec.Approved && time.Since(time.Unix(rec.Created, 0)) > ttl:
		return PickupGone, s.commitLocked(func() { delete(s.Browsers, id) })
	case !rec.Approved:
		return PickupWaiting, nil
	case rec.Pickup && time.Since(time.Unix(rec.Created, 0)) <= ttl:
		next := *rec
		next.Pickup = false
		next.LastSeen = time.Now().Unix()
		err := s.commitLocked(func() { s.Browsers[id] = &next })
		if err != nil {
			return PickupGone, err
		}
		return PickupReady, nil
	default:
		return PickupGone, nil
	}
}

// Approvals lists what waits for the account's approval, oldest first.
func (s *Store) Approvals(user string, ttl time.Duration) []proto.Approval {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []proto.Approval{}
	for id, b := range s.Browsers {
		if b.Owner == user && waitingBrowser(b) && time.Since(time.Unix(b.Created, 0)) <= ttl {
			list = append(list, proto.Approval{ID: id, Label: b.Label, IP: b.IP, Created: b.Created, Device: approvalKey(b)})
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Created < list[j].Created })
	return list
}

// approvalKey is the waiting browser's key, which the approving device signs for.
func approvalKey(b *BrowserRecord) json.RawMessage {
	if b.Key == nil {
		return nil
	}
	raw, _ := json.Marshal(b.Key)
	return raw
}

func (s *Store) AttachAIKey(id string, key proto.BrowserKey, now int64) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[id]
	if rec == nil || !waitingBrowser(rec) || s.Users[rec.Owner] == nil ||
		time.Unix(now, 0).Sub(time.Unix(rec.Created, 0)) > pendingBrowserTTL {
		return "", errNoBrowser
	}
	if rec.Key != nil {
		if rec.Key.Cred != key.Cred || rec.Key.Key != key.Key || rec.Key.Alg != key.Alg {
			return "", errNoBrowser
		}
		return rec.Owner, nil
	}
	err := s.commitLocked(func() {
		next := *rec
		next.Key = &key
		s.Browsers[id] = &next
	})
	return rec.Owner, err
}

func (s *Store) RenameBrowser(user, id, name string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if b == nil || b.Owner != user || !b.Approved {
		return false, nil
	}
	err := s.commitLocked(func() {
		next := *b
		next.Label = name
		if b.Key != nil {
			key := *b.Key
			key.Name = name
			next.Key = &key
		}
		s.Browsers[id] = &next
	})
	return true, err
}
