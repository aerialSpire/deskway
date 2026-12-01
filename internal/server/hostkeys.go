package server

import (
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"deskway/internal/proto"
)

const (
	stateVersion = 2
	maxEpoch     = (1 << 53) - 1
	hostReady    = "ready"
	hostReset    = "sign_in_again"
	hostRemoved  = "removed"
)

var (
	errLoginProof      = errors.New("wrong account or password")
	errKeyConflict     = errors.New("account or computers changed")
	errKeyUpdate       = errors.New("invalid computer key update")
	errStaleEnrollment = errors.New("stale enrollment stage")
)

type loginBinding struct {
	Account     string `json:"account"`
	Login       string `json:"login_id,omitempty"`
	Epoch       uint64 `json:"epoch"`
	LogoutToken string `json:"logout_token,omitempty"`
}

type loginCredential struct {
	User  string `json:"user"`
	Login string `json:"login"`
}

func newSalt() string {
	var salt [16]byte
	rand.Read(salt[:])
	return proto.EncodeKey(salt[:])
}

func loginHash(login string) string {
	value, err := proto.DecodeKey(login, 32)
	if err != nil {
		return ""
	}
	digest := sha256.Sum256(value)
	return hex.EncodeToString(digest[:])
}

func matchesLogin(user *User, login string) bool {
	hash := loginHash(login)
	return user != nil && user.Epoch > 0 && hash != "" &&
		subtle.ConstantTimeCompare([]byte(hash), []byte(user.Hash)) == 1
}

func (s *Store) accountBinding(account, login string) loginBinding {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.Users[account]; u != nil {
		return loginBinding{Account: account, Login: login, Epoch: u.Epoch}
	}
	return loginBinding{}
}

func (s *Store) renameWithKey(account, login, name, proof string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.liveControllerLocked(account, login) {
		return errKeyConflict
	}
	if !matchesLogin(s.Users[account], proof) {
		return errLoginProof
	}
	return s.renameLocked(account, name)
}

func (s *Store) passwordParameters(name string) (salt, account string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := idOf(s.Users, name)
	if record := s.Users[id]; record != nil && record.Salt != "" {
		return record.Salt, id
	}
	key, err := hkdf.Key(sha256.New, []byte(s.CookieKey), nil, "deskway-fake-salt-v1", sha256.Size)
	if err != nil {
		panic(err)
	}
	digest := proto.KeyMAC(key, []byte(strings.ToLower(name)))
	return proto.EncodeKey(digest[:16]), hex.EncodeToString(digest[16:])
}

func (s *Server) handleLoginSalt(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	name := strings.TrimSpace(r.URL.Query().Get("user"))
	if !s.login.allow("salt ip "+clientIP(r), 30) || !s.login.allow("salt name "+strings.ToLower(name), 20) {
		http.Error(w, "too many attempts", http.StatusTooManyRequests)
		return
	}
	salt, account := s.store.passwordParameters(name)
	writeJSON(w, struct {
		Salt        string `json:"salt"`
		Account     string `json:"account"`
		LocalCA     string `json:"local_ca,omitempty"`
		LocalOrigin string `json:"local_origin,omitempty"`
	}{salt, account, s.localFingerprint(), s.localPasswordOrigin(r)})
}

func (s *Server) localFingerprint() string {
	if s.local == nil {
		return ""
	}
	return s.local.Fingerprint()
}

func (s *Store) createLogin(credential loginCredential, label, address string, now time.Time, displaced loginBinding) (loginBinding, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	account := idOf(s.Users, credential.User)
	u := s.Users[account]
	if !matchesLogin(u, credential.Login) {
		return loginBinding{}, "", errLoginProof
	}
	var binding loginBinding
	var secret string
	if err := s.saveKeyChangesLocked(func() {
		s.displaceLoginLocked(displaced)
		binding, secret = s.newLoginLocked(account, label, address, u.Epoch, now)
	}); err != nil {
		return loginBinding{}, "", err
	}
	return binding, secret, nil
}

func (s *Store) displaceLoginLocked(binding loginBinding) {
	if b := s.Browsers[binding.Login]; b != nil && b.Owner == binding.Account && b.Role == "" {
		delete(s.Browsers, binding.Login)
	}
}

func (s *Store) newLoginLocked(account, label, address string, epoch uint64, now time.Time) (loginBinding, string) {
	id, secret, logout := randomHex(16), randomHex(32), randomHex(32)
	s.Browsers[id] = &BrowserRecord{
		Owner: account, Label: label, IP: address, Approved: true,
		Created: now.Unix(), LastSeen: now.Unix(),
		SessionHash: hashToken(secret), SessionExpires: now.Add(sessionTTL).Unix(), LogoutHash: hashToken(logout),
	}
	return loginBinding{Account: account, Login: id, Epoch: epoch, LogoutToken: logout}, secret
}

func (s *Store) loginOwner(id, secret string, now int64) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if b == nil || !b.Approved || s.Users[b.Owner] == nil || b.SessionExpires <= now ||
		subtle.ConstantTimeCompare([]byte(b.SessionHash), []byte(hashToken(secret))) != 1 {
		return ""
	}
	return b.Owner
}

func (s *Store) revokeLogin(account, id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if b == nil || b.Owner != account || b.Role != "" {
		return false, nil
	}
	return s.removeLoginLocked(id, b)
}

func (s *Store) logout(id, token string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if b == nil || b.Role != "" || !hmac.Equal([]byte(b.LogoutHash), []byte(hashToken(token))) {
		return "", nil
	}
	if _, err := s.removeLoginLocked(id, b); err != nil {
		return "", err
	}
	return b.Owner, nil
}

func (s *Store) removeLoginLocked(id string, b *BrowserRecord) (bool, error) {
	delete(s.Browsers, id)
	if err := s.saveLocked(); err != nil {
		s.Browsers[id] = b
		return false, err
	}
	return true, nil
}

type hostEnrollment struct {
	loginCredential
	Epoch        uint64 `json:"epoch"`
	ID           string `json:"id"`
	TokenHash    string `json:"token_hash"`
	Name         string `json:"name"`
	OS           string `json:"os"`
	Replace      string `json:"replace,omitempty"`
	ReplaceToken string `json:"replace_token,omitempty"`
}

func canonicalHex(value string, size int) bool {
	decoded, err := hex.DecodeString(value)
	return err == nil && len(decoded) == size && hex.EncodeToString(decoded) == value
}

func (s *Store) enrollHost(body hostEnrollment, retryToken string, now time.Time, check bool) (loginBinding, string, error) {
	if !canonicalHex(body.ID, 16) || !canonicalHex(body.TokenHash, 32) ||
		body.Replace == body.ID || (body.Replace == "") != (body.ReplaceToken == "") {
		return loginBinding{}, "", errKeyUpdate
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	account := idOf(s.Users, body.User)
	u := s.Users[account]
	if !matchesLogin(u, body.Login) {
		return loginBinding{}, "", errLoginProof
	}
	if body.Epoch != 0 && body.Epoch != u.Epoch {
		return loginBinding{}, "", errKeyConflict
	}
	binding := loginBinding{Account: account, Epoch: u.Epoch}
	if existing := s.Devices[body.ID]; existing != nil {
		if existing.Owner != account || !hmac.Equal([]byte(existing.TokenHash), []byte(body.TokenHash)) ||
			!hmac.Equal([]byte(existing.TokenHash), []byte(hashToken(retryToken))) {
			return loginBinding{}, "", errKeyConflict
		}
		if existing.EnrollmentEpoch != u.Epoch || existing.KeyStatus != hostReady {
			return loginBinding{}, "", errStaleEnrollment
		}
		return binding, "", nil
	}
	if s.RetiredHosts[body.ID] {
		return loginBinding{}, "", errStaleEnrollment
	}
	// The early credential check cannot see the old service's token. The elevated
	// recheck carries the epoch and replacement, so it can validate the full request.
	if check && body.Epoch == 0 {
		return binding, "", nil
	}
	var replaced *DeviceRecord
	if body.Replace != "" {
		replaced = s.Devices[body.Replace]
		if replaced != nil && (replaced.Owner != account ||
			!hmac.Equal([]byte(hashToken(body.ReplaceToken)), []byte(replaced.TokenHash))) {
			return loginBinding{}, "", errKeyConflict
		}
	}
	count := 0
	for _, d := range s.Devices {
		if d.Owner == account {
			count++
		}
	}
	if count >= maxComputersPerUser && replaced == nil {
		return loginBinding{}, "", errComputers
	}
	if check {
		return binding, "", nil
	}
	s.Devices[body.ID] = &DeviceRecord{
		Owner: account, TokenHash: body.TokenHash, Name: body.Name, OS: body.OS, LastSeen: now.Unix(),
		KeyStatus: hostReady, KeyEpoch: u.Epoch, EnrollmentEpoch: u.Epoch,
	}
	if replaced != nil {
		s.retireHostLocked(body.Replace)
	}
	if err := s.saveLocked(); err != nil {
		delete(s.Devices, body.ID)
		if replaced != nil {
			s.Devices[body.Replace] = replaced
			delete(s.RetiredHosts, body.Replace)
		}
		return loginBinding{}, "", err
	}
	if replaced != nil {
		return binding, body.Replace, nil
	}
	return binding, "", nil
}

type rekeyComputer struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Tail   uint64 `json:"tail"`
}

type rekeyPlan struct {
	Epoch     uint64          `json:"epoch"`
	Salt      string          `json:"salt"`
	Computers []rekeyComputer `json:"computers"`
}

func queueTail(d *DeviceRecord) uint64 {
	for _, update := range slices.Backward(d.KeyUpdates) {
		if update.Kind == proto.UpdateRekey {
			return update.Next
		}
	}
	return d.KeyEpoch
}

func (s *Store) rekeyPlanLocked(account string) rekeyPlan {
	u := s.Users[account]
	if u == nil {
		return rekeyPlan{}
	}
	plan := rekeyPlan{Epoch: u.Epoch, Salt: u.Salt, Computers: []rekeyComputer{}}
	for id, d := range s.Devices {
		if d.Owner == account {
			plan.Computers = append(plan.Computers, rekeyComputer{id, d.KeyStatus, queueTail(d)})
		}
	}
	slices.SortFunc(plan.Computers, func(a, b rekeyComputer) int { return strings.Compare(a.ID, b.ID) })
	return plan
}

func (s *Store) rekeyPlan(account string) rekeyPlan {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rekeyPlanLocked(account)
}

type passwordChange struct {
	Current   string                     `json:"current_login"`
	New       string                     `json:"new_login"`
	Epoch     uint64                     `json:"epoch"`
	Computers []rekeyComputer            `json:"computers"`
	Updates   map[string]proto.KeyUpdate `json:"updates"`
}

type loginRevocation struct {
	logins   map[string]bool
	profiles []string
	grants   []string
	reset    map[string]bool
}

func (s *Store) liveControllerLocked(account, login string) bool {
	b := s.Browsers[login]
	return b != nil && b.Owner == account && b.Approved && b.Role == "" && b.SessionExpires > time.Now().Unix()
}

// saveKeyChangesLocked snapshots the records replaced by multi-row authority changes.
// Callers replace modified records rather than modifying objects shared with the snapshot.
func (s *Store) saveKeyChangesLocked(change func()) error {
	users, devices, browsers := maps.Clone(s.Users), maps.Clone(s.Devices), maps.Clone(s.Browsers)
	grants, clients, pending := maps.Clone(s.MCPGrants), maps.Clone(s.MCPClients), maps.Clone(s.mcpPending)
	change()
	if err := s.saveLocked(); err != nil {
		s.Users, s.Devices, s.Browsers = users, devices, browsers
		s.MCPGrants, s.MCPClients, s.mcpPending = grants, clients, pending
		return err
	}
	return nil
}

func (s *Store) withdrawLoginsLocked(account string) loginRevocation {
	ended := loginRevocation{logins: map[string]bool{}}
	for id, b := range s.Browsers {
		if b.Owner == account {
			ended.logins[id] = true
			if b.Approval != nil {
				ended.grants = append(ended.grants, b.Approval.ID)
			}
			delete(s.Browsers, id)
		}
	}
	for profile, pending := range s.mcpPending {
		if pending.User == account {
			ended.profiles = append(ended.profiles, profile)
			delete(s.mcpPending, profile)
		}
	}
	ended.profiles = append(ended.profiles, s.mcpRemoveLocked(ended.logins)...)
	return ended
}

func validRekey(update proto.KeyUpdate, epoch uint64) bool {
	if update.Kind != proto.UpdateRekey || update.Epoch != epoch || update.Next != epoch+1 {
		return false
	}
	_, idErr := proto.DecodeKey(update.ID, 16)
	_, nonceErr := proto.DecodeKey(update.Nonce, 12)
	_, wrappedErr := proto.DecodeKey(update.Wrapped, 48)
	return idErr == nil && nonceErr == nil && wrappedErr == nil
}

func (s *Store) changePassword(account, login string, request passwordChange) (loginRevocation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.Users[account]
	plan := s.rekeyPlanLocked(account)
	if !s.liveControllerLocked(account, login) || request.Epoch != plan.Epoch ||
		!slices.Equal(request.Computers, plan.Computers) || plan.Epoch >= maxEpoch {
		return loginRevocation{}, errKeyConflict
	}
	if !matchesLogin(u, request.Current) {
		return loginRevocation{}, errLoginProof
	}
	hash := loginHash(request.New)
	if hash == "" || hmac.Equal([]byte(hash), []byte(u.Hash)) {
		return loginRevocation{}, errBadSecret
	}
	needed := 0
	for _, computer := range plan.Computers {
		if computer.Status != hostReady {
			continue
		}
		update, ok := request.Updates[computer.ID]
		if !ok || computer.Tail != request.Epoch || !validRekey(update, request.Epoch) {
			return loginRevocation{}, errKeyUpdate
		}
		needed++
	}
	if len(request.Updates) != needed {
		return loginRevocation{}, errKeyUpdate
	}
	var ended loginRevocation
	err := s.saveKeyChangesLocked(func() {
		next := *u
		next.Hash, next.Epoch = hash, plan.Epoch+1
		s.Users[account] = &next
		for id, update := range request.Updates {
			d := *s.Devices[id]
			d.KeyUpdates = append(slices.Clone(d.KeyUpdates), update)
			d.Granted = nil
			s.Devices[id] = &d
		}
		ended = s.withdrawLoginsLocked(account)
	})
	return ended, err
}

type hostSync struct {
	owner  string
	Status string            `json:"status"`
	Epoch  uint64            `json:"epoch,omitempty"`
	Logins []string          `json:"logins,omitempty"`
	Grants []string          `json:"grants,omitempty"`
	Queue  []proto.KeyUpdate `json:"queue,omitempty"`
}

func (s *Store) syncHost(id, token string) (hostSync, bool) {
	return s.hostSnapshot(id, token, true)
}

func (s *Store) hostSnapshot(id, token string, includeQueue bool) (hostSync, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[id]
	if d == nil {
		return hostSync{Status: hostRemoved}, true
	}
	if !hmac.Equal([]byte(d.TokenHash), []byte(hashToken(token))) {
		return hostSync{}, false
	}
	u := s.Users[d.Owner]
	if u == nil {
		return hostSync{Status: hostRemoved}, true
	}
	status := hostSync{owner: d.Owner, Status: d.KeyStatus, Epoch: u.Epoch}
	if status.Status != hostReady {
		return status, true
	}
	if includeQueue {
		status.Queue = slices.Clone(d.KeyUpdates)
	}
	for id, b := range s.Browsers {
		if b.Owner != d.Owner || !b.Approved {
			continue
		}
		if b.Role == "" && b.SessionExpires > time.Now().Unix() {
			status.Logins = append(status.Logins, id)
		}
		if b.Approval != nil && b.Approval.Epoch == u.Epoch {
			status.Grants = append(status.Grants, b.Approval.ID)
		}
	}
	return status, true
}

func (s *Store) acknowledgeHost(id, token, entry string, epoch uint64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.Devices[id]
	if d == nil || d.KeyStatus != hostReady || !hmac.Equal([]byte(d.TokenHash), []byte(hashToken(token))) {
		return errKeyConflict
	}
	if d.AppliedUpdate == entry && d.KeyEpoch == epoch {
		return nil
	}
	if len(d.KeyUpdates) == 0 || d.KeyUpdates[0].ID != entry {
		return errKeyConflict
	}
	update := d.KeyUpdates[0]
	expected := update.Epoch
	if update.Kind == proto.UpdateRekey {
		expected = update.Next
	}
	if expected != epoch {
		return errKeyConflict
	}
	next := *d
	next.KeyUpdates, next.KeyEpoch, next.AppliedUpdate = next.KeyUpdates[1:], epoch, entry
	s.Devices[id] = &next
	if err := s.saveLocked(); err != nil {
		s.Devices[id] = d
		return err
	}
	return nil
}
