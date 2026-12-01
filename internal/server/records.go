package server

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"time"

	"deskway/internal/proto"
)

// The Store's operations, each one step under the store's own lock, so server code never
// locks it and never sees a half-changed record. storeError (server.go) maps their errors to
// HTTP answers.

var (
	errTooMany       = errors.New("too many computers waiting for approval")
	errComputers     = errors.New("this account has as many computers as it may have")
	errStale         = errors.New("a newer AI switch is already set for this computer")
	errNoBrowser     = errors.New("no such browser")
	errApprovalProof = errors.New("approval requires signed device changes")
)

// ---- accounts ----

const (
	minSecret = 8
	maxSecret = 72 // bcrypt's byte limit
)

var (
	errNoUser    = errors.New("no such account")
	errBadName   = errors.New("an account name is 2 to 32 letters, digits, '.', '_' or '-'")
	errNameTaken = errors.New("that account name is taken")
	errBadSecret = fmt.Errorf("a password has %d to %d bytes", minSecret, maxSecret)
)

// validSecret: what a password may be.
func validSecret(p string) bool { return len(p) >= minSecret && len(p) <= maxSecret }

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
	if !ValidAccountName(name) {
		return errBadName
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.Users[user]
	if u == nil {
		return errNoUser
	}
	if other := idOf(s.Users, name); other != "" && other != user {
		return errNameTaken
	}
	if u.Display == u.Name {
		u.Display = name
	}
	u.Name = name
	return s.saveLocked()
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
	u.Display = name
	return s.saveLocked()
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
	for _, d := range s.Devices {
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
	return s.saveRelaysLocked(append(s.Relays, r))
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
	return s.saveRelaysLocked(next)
}

func (s *Store) removeRelay(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.relayIndexLocked(id)
	if i < 0 {
		return errNoRelay
	}
	return s.saveRelaysLocked(slices.Delete(slices.Clone(s.Relays), i, i+1))
}

func (s *Store) saveRelaysLocked(next []RelayRecord) error {
	prev := s.Relays
	s.Relays = next
	if err := s.saveLocked(); err != nil {
		s.Relays = prev
		return err
	}
	return nil
}

// ---- the device log ----

// maxLog caps an account's device log. Older entries go first.
const maxLog = 500

func (s *Store) appendLogLocked(user string, e proto.LogEntry) {
	u := s.Users[user]
	if u == nil {
		return
	}
	switch e.Op {
	case proto.OpAdd, proto.OpRemove, proto.OpRename:
		u.DeviceLog = append(u.DeviceLog, e)
	default:
		return
	}
	if len(u.DeviceLog) > maxLog {
		u.DeviceLog = u.DeviceLog[len(u.DeviceLog)-maxLog:]
	}
}

// DeviceLog is the account's log and the computers it owns, each with its latest AI switch
// (nil: never set).
func (s *Store) DeviceLog(user string) (entries []proto.LogEntry, owned map[string]*proto.AiSwitch) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entries = []proto.LogEntry{}
	if u := s.Users[user]; u != nil {
		entries = append(entries, u.DeviceLog...)
	}
	owned = map[string]*proto.AiSwitch{}
	for id, d := range s.Devices {
		if d.Owner == user {
			owned[id] = d.AI
		}
	}
	return entries, owned
}

// SetSwitch keeps a computer's AI switch, signed by one of the account's browsers. Only a newer
// one replaces it: the computer would ignore an older one anyway (errStale). False if the
// account has no such computer.
func (s *Store) SetSwitch(user string, sw proto.AiSwitch) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[sw.Host]
	if d == nil || d.Pending || d.Owner != user {
		return false, nil
	}
	if d.AI != nil && d.AI.TS >= sw.TS {
		return true, errStale
	}
	d.AI = &sw
	return true, s.saveLocked()
}

// ---- computers ----

// CanAccess reports whether the account may see and use the computer: only its own, once let in.
func (s *Store) CanAccess(user, device string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[device]
	return d != nil && s.Users[user] != nil && !d.Pending && d.Owner == user
}

// DeviceTokenOK checks a computer's token.
func (s *Store) DeviceTokenOK(id, token string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Devices[id]
	return rec != nil && subtle.ConstantTimeCompare([]byte(hashToken(token)), []byte(rec.TokenHash)) == 1
}

// DeviceOwner is the computer's owner and whether it is let in yet.
func (s *Store) DeviceOwner(id string) (owner string, approved bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[id]
	if d == nil {
		return "", false
	}
	return d.Owner, !d.Pending
}

// DevicesFor lists the account's computers that are let in, without what only the live
// connections know (online, controller, displays, capabilities).
func (s *Store) DevicesFor(user string) []proto.Device {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []proto.Device{}
	for id, d := range s.Devices {
		if !d.Pending && d.Owner == user {
			dev := proto.Device{ID: id, Name: d.Name, OS: d.OS, LastSeen: d.LastSeen, Tools: d.Tools, Version: d.Version, App: d.App}
			if d.AI != nil {
				dev.AI = &proto.AiView{State: proto.AIOff, Admin: d.AI.Admin, TS: d.AI.TS}
				if d.AI.AI {
					dev.AI.State = proto.AIOn
				}
			}
			list = append(list, dev)
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list
}

// Enroll adds a computer waiting for approval. An account has at most `most` computers,
// waiting ones included, and at most `waiting` of them wait at once.
func (s *Store) Enroll(id string, rec *DeviceRecord, waiting, most int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.enrollLocked(id, rec, waiting, most)
}

func (s *Store) enrollLocked(id string, rec *DeviceRecord, waiting, most int) error {
	all, pending := 0, 0
	for _, d := range s.Devices {
		if d.Owner == rec.Owner {
			all++
			if d.Pending {
				pending++
			}
		}
	}
	if all >= most {
		return errComputers
	}
	if rec.Pending && pending >= waiting {
		return errTooMany
	}
	s.Devices[id] = rec
	if err := s.saveLocked(); err != nil {
		delete(s.Devices, id)
		return err
	}
	return nil
}

// Touch records that the computer was seen now.
func (s *Store) Touch(device string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d := s.Devices[device]; d != nil {
		d.LastSeen = time.Now().Unix()
		return s.saveLocked()
	}
	return nil
}

// SetHostHello keeps the reported versions and AI tools, saving when they change.
func (s *Store) SetHostHello(device string, version int, app string, tools []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[device]
	if d == nil || (d.Version == version && d.App == app && slices.Equal(d.Tools, tools)) {
		return nil
	}
	d.Version, d.App, d.Tools = version, app, slices.Clone(tools)
	return s.saveLocked()
}

// RenameDevice renames a computer the account owns; false if it owns no such computer.
func (s *Store) RenameDevice(user, id, name string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[id]
	if d == nil || d.Owner != user {
		return false, nil
	}
	d.Name = name
	return true, s.saveLocked()
}

// RemoveDevice takes a computer's record off. With a non-empty owner, only if that account
// owns it. False if there was nothing to remove.
func (s *Store) RemoveDevice(owner, id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[id]
	if d == nil || (owner != "" && d.Owner != owner) {
		return false, nil
	}
	delete(s.Devices, id)
	return true, s.saveLocked()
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
	if rec == nil || !rec.Approved || rec.SessionHash != "" || s.Users[rec.Owner] == nil {
		return ""
	}
	return rec.Owner
}

// BrowserCred is the credential of the browser's device key, or "" without one.
func (s *Store) BrowserCred(browser string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[browser]
	if rec == nil || rec.Key == nil {
		return ""
	}
	return rec.Key.Cred
}

// BrowserName is the current account label for a verified browser credential.
func (s *Store) BrowserName(user, cred string) string {
	if cred == "" {
		return ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, b := range s.Browsers {
		if b.Owner == user && b.Approved && b.Key != nil && b.Key.Cred == cred {
			if b.Key.Name != "" {
				return b.Key.Name
			}
			return b.Label
		}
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

// BrowserLogin is what a password login finds for this browser.
type BrowserLogin int

const (
	LoginNew      BrowserLogin = iota // no record of this account here
	LoginWaiting                      // asked before, not approved yet
	LoginApproved                     // approved: signed in again
)

// LoginBrowser looks at the browser's record for a password login by user as role (an AI
// client's, or a browser's); an approved one is marked seen.
func (s *Store) LoginBrowser(id, user, role string, now int64) (BrowserLogin, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[id]
	switch {
	case rec == nil || rec.Owner != user || rec.Role != role:
		return LoginNew, nil
	case rec.Approved:
		rec.LastSeen = now
		rec.Pickup = false
		return LoginApproved, s.saveLocked()
	default:
		return LoginWaiting, nil
	}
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

// letInLocked approves the browser on the spot, with no other device.
func (s *Store) letInLocked(rec *BrowserRecord, newKey bool, now int64) {
	if !rec.Approved || newKey {
		s.appendLogLocked(rec.Owner, rec.Key.AddEntry(proto.Proof{TS: now}))
	}
	rec.Approved, rec.Pickup, rec.Reapproval, rec.Code, rec.LastSeen = true, false, false, "", now
}

// waitingBrowser reports whether the browser has an open approval request.
func waitingBrowser(b *BrowserRecord) bool {
	return b.Created != 0 && (!b.Approved || b.Reapproval)
}

// cancelBrowserApprovalLocked clears the request, keeping the browser if it is signed in.
func (s *Store) cancelBrowserApprovalLocked(id string, b *BrowserRecord) {
	if b.Reapproval {
		cleared := *b
		cleared.Reapproval, cleared.Code = false, ""
		s.Browsers[id] = &cleared
	} else {
		delete(s.Browsers, id)
	}
}

// fullApprovalsLocked clears expired requests and finds the oldest remaining request if full.
func (s *Store) fullApprovalsLocked(user, except string, now time.Time, ttl time.Duration, before map[string]*BrowserRecord) string {
	count := 0
	oldest := ""
	for id, b := range s.Browsers {
		if b.Owner != user || !waitingBrowser(b) {
			continue
		}
		if now.Sub(time.Unix(b.Created, 0)) > ttl {
			before[id] = b
			s.cancelBrowserApprovalLocked(id, b)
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
		return ""
	}
	return oldest
}

// saveApprovalsLocked saves a request and its cleanup together, restoring records on failure.
func (s *Store) saveApprovalsLocked(before map[string]*BrowserRecord) error {
	if len(before) == 0 {
		return nil
	}
	if err := s.saveLocked(); err != nil {
		for id, b := range before {
			if b == nil {
				delete(s.Browsers, id)
			} else {
				s.Browsers[id] = b
			}
		}
		return err
	}
	return nil
}

// AskApproval records that the browser (an AI client for RoleAI) waits for approval and returns
// its code. When the list is full, a new device request replaces the oldest request.
func (s *Store) AskApproval(id string, waiting BrowserRecord) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.askApprovalLocked(id, waiting)
}

func (s *Store) askApprovalLocked(id string, waiting BrowserRecord) (string, error) {
	current := s.Browsers[id]
	if current != nil && current.Approved {
		// Another browser may have approved it since the login checked.
		return "", nil
	}
	before := make(map[string]*BrowserRecord)
	oldest := s.fullApprovalsLocked(waiting.Owner, id, time.Now(), pendingBrowserTTL, before)
	if current != nil && current.Owner == waiting.Owner && current.Role == waiting.Role {
		if current.Created != 0 {
			// Asking again keeps the key and code and restarts the wait.
			created := waiting.Created
			waiting = *current
			waiting.Created = created
		} else if oldest != "" {
			if err := s.saveApprovalsLocked(before); err != nil {
				return "", err
			}
			return "", errTooMany
		}
	}
	if oldest != "" {
		before[oldest] = s.Browsers[oldest]
		s.cancelBrowserApprovalLocked(oldest, before[oldest])
	}
	before[id] = current
	s.Browsers[id] = &waiting
	if err := s.saveApprovalsLocked(before); err != nil {
		return "", err
	}
	return waiting.Code, nil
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
	case rec == nil:
		return PickupGone, nil
	case !rec.Approved && rec.Created == 0:
		return PickupGone, nil
	case !rec.Approved && time.Since(time.Unix(rec.Created, 0)) > ttl:
		s.cancelBrowserApprovalLocked(id, rec)
		return PickupGone, s.saveLocked()
	case !rec.Approved:
		return PickupWaiting, nil
	case rec.Pickup && time.Since(time.Unix(rec.Created, 0)) <= ttl:
		rec.Pickup = false
		rec.LastSeen = time.Now().Unix()
		return PickupReady, s.saveLocked()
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
			list = append(list, proto.Approval{Kind: "browser", ID: id, Label: b.Label, IP: b.IP, Code: b.Code, Created: b.Created, Device: approvalKey(b)})
		}
	}
	for id, d := range s.Devices {
		if d.Owner == user && d.Pending {
			a := proto.Approval{Kind: "device", ID: id, Label: d.Name, IP: d.EnrollIP, Created: d.LastSeen}
			if d.ShowsCode {
				a.Code = proto.ComputerCode(id)
			}
			list = append(list, a)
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

// Approve answers a waiting browser or computer of the account. An approved browser with a
// key and the approver's signature joins the device log. False if there was no such request.
func (s *Store) Approve(user, approver, kind, id string, allow bool, endorse *proto.Proof, ttl time.Duration) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch kind {
	case "browser":
		b := s.Browsers[id]
		if b == nil || s.Users[user] == nil || b.Owner != user || id == approver || !waitingBrowser(b) || time.Since(time.Unix(b.Created, 0)) > ttl {
			return false, nil
		}
		return true, s.approveBrowserLocked(user, approver, id, b, allow, endorse)
	case "device":
		if d := s.Devices[id]; d != nil && d.Owner == user && d.Pending {
			if allow {
				d.Pending = false
			} else {
				delete(s.Devices, id)
			}
			return true, s.saveLocked()
		}
	}
	return false, nil
}

func (s *Store) approveBrowserLocked(user, approver, id string, b *BrowserRecord, allow bool, endorse *proto.Proof) error {
	u := s.Users[user]
	before, log := *b, u.DeviceLog
	if !allow {
		s.cancelBrowserApprovalLocked(id, b)
	} else {
		if b.Reapproval {
			// Bind the endorsement to the displayed key and a different approved browser.
			a := s.Browsers[approver]
			if a == nil || a.Owner != user || !a.Approved || a.Role != "" || a.Key == nil ||
				b.Key == nil || !browserProof(a.Key, endorse, b.Key.Endorsement) {
				return errApprovalProof
			}
		}
		if b.Key != nil && endorse.Valid() {
			s.appendLogLocked(user, b.Key.AddEntry(*endorse))
		}
		b.Approved, b.Pickup, b.Code = true, !b.Reapproval, ""
		b.Reapproval = false
	}
	if err := s.saveLocked(); err != nil {
		s.Browsers[id] = b
		*b, u.DeviceLog = before, log
		return err
	}
	return nil
}

func browserProof(k *proto.BrowserKey, p *proto.Proof, message func(int64) string) bool {
	return p.Valid() && p.By == k.Cred && p.AD == "" && p.CD == "" && k.Verify(message(p.TS), p.Sig)
}

// RequestBrowserApproval asks for a signed endorsement of the signed-in browser's own key.
func (s *Store) RequestBrowserApproval(user, id string, now int64, ttl time.Duration) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	u := s.Users[user]
	if b == nil || b.Owner != user || !b.Approved || b.Role != "" || b.Key == nil || u == nil {
		return "", errNoBrowser
	}
	for _, e := range u.DeviceLog {
		if e.Op == proto.OpAdd && e.Cred == b.Key.Cred && e.Alg == b.Key.Alg && e.Key == b.Key.Key &&
			e.Role == b.Key.Role && e.By != "" && e.Sig != "" {
			return "", nil
		}
	}
	clock := time.Now()
	if b.Reapproval && clock.Sub(time.Unix(b.Created, 0)) <= ttl {
		return b.Code, nil
	}
	before := make(map[string]*BrowserRecord)
	if s.fullApprovalsLocked(user, id, clock, ttl, before) != "" {
		if err := s.saveApprovalsLocked(before); err != nil {
			return "", err
		}
		return "", errTooMany
	}
	request := *b
	request.Reapproval, request.Created, request.Code = true, now, b.Key.Code()
	before[id] = b
	s.Browsers[id] = &request
	if err := s.saveApprovalsLocked(before); err != nil {
		return "", err
	}
	return request.Code, nil
}

// AttachKey gives a browser its key while it waits, or after approval without one. An approved
// browser with a new credential starts a fresh approval and gets a new cookie token.
func (s *Store) AttachKey(id, signedIn, label, ip string, k proto.BrowserKey, now int64) (owner, token string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.Browsers[id]
	if rec == nil || (rec.Approved && id != signedIn) || k.Role != rec.Role ||
		(!rec.Approved && rec.Created == 0) || s.Users[rec.Owner] == nil {
		return "", "", errNoBrowser
	}
	before := *rec
	u := s.Users[rec.Owner]
	log := u.DeviceLog
	switch {
	case rec.Key == nil:
		if rec.Approved {
			s.appendLogLocked(rec.Owner, k.AddEntry(proto.Proof{TS: now}))
		}
	case rec.Key.Cred == k.Cred:
		if rec.Key.Alg != k.Alg || rec.Key.Key != k.Key {
			return "", "", errNoBrowser
		}
		return rec.Owner, "", nil
	default:
		if !rec.Approved || rec.Role != "" || (k.Alg == rec.Key.Alg && k.Key == rec.Key.Key) {
			return "", "", errNoBrowser
		}
		for _, b := range s.Browsers {
			if b.Owner == rec.Owner && b.Key != nil && b.Key.Cred == k.Cred {
				return "", "", errNoBrowser
			}
		}
		token := randomHex(32)
		if _, err := s.askApprovalLocked(hashToken(token), BrowserRecord{
			Owner: rec.Owner, Label: label, IP: ip, Code: k.Code(), Created: now, Key: &k,
		}); err != nil {
			return "", "", err
		}
		return rec.Owner, token, nil
	}
	rec.Key = &k
	if !rec.Approved {
		rec.Code = k.Code()
	}
	if err := s.saveLocked(); err != nil {
		*rec, u.DeviceLog = before, log
		return "", "", err
	}
	return rec.Owner, "", nil
}

// RemoveBrowser removes one of the account's browsers; with a proof from another of its
// devices, the computers are told to stop trusting its key. False if there is no such browser.
func (s *Store) RemoveBrowser(user, id string, proof *proto.Proof) (bool, []string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if b == nil || b.Owner != user {
		return false, nil, nil
	}
	delete(s.Browsers, id)
	profiles := s.mcpRemoveLocked(map[string]bool{id: true})
	if b.Key != nil && proof.Valid() {
		e := proof.Entry(proto.OpRemove)
		e.Cred = b.Key.Cred
		s.appendLogLocked(user, e)
	}
	return true, profiles, s.saveLocked()
}

// RenameBrowser names one of the account's approved devices. With a proof, the log carries the
// name to its computers: one rename entry per device, the newest (older ones for it go, so
// renaming never fills the log). False if there is no such browser.
func (s *Store) RenameBrowser(user, id, name string, proof *proto.Proof) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if b == nil || b.Owner != user || !b.Approved {
		return false, nil
	}
	if b.Key == nil {
		b.Label = name
		return true, s.saveLocked()
	}
	b.Key.Name = name
	if u := s.Users[user]; u != nil && proof.Valid() {
		kept := u.DeviceLog[:0]
		for _, e := range u.DeviceLog {
			if e.Op != proto.OpRename || e.Cred != b.Key.Cred {
				kept = append(kept, e)
			}
		}
		u.DeviceLog = kept
		e := proof.Entry(proto.OpRename)
		e.Cred, e.Name = b.Key.Cred, name
		s.appendLogLocked(user, e)
	}
	return true, s.saveLocked()
}

// RemoveBrowsersExcept removes every browser of the account but one; returns the removed ids.
func (s *Store) RemoveBrowsersExcept(user, keep string) (map[string]bool, []string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	removed := map[string]bool{}
	for id, b := range s.Browsers {
		if b.Owner == user && id != keep {
			delete(s.Browsers, id)
			removed[id] = true
		}
	}
	profiles := s.mcpRemoveLocked(removed)
	return removed, profiles, s.saveLocked()
}
