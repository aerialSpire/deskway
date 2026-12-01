package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"time"
)

const (
	linkSetup     = "setup"
	linkReset     = "reset"
	memberLinkTTL = 7 * 24 * time.Hour
	adminLinkTTL  = time.Hour
	adminLinkID   = "admin"
	localIssuer   = "admin-link"
)

var (
	errAccountLink = errors.New("invalid or expired account link")
)

type accountLink struct {
	Hash    string `json:"hash,omitempty"`
	Kind    string `json:"kind,omitempty"`
	Issuer  string `json:"issued_by,omitempty"`
	Expires int64  `json:"expires"`
	Account string `json:"account,omitempty"`
	Salt    string `json:"salt,omitempty"`
	Epoch   uint64 `json:"epoch,omitempty"`
}

// linksFile is held for an operation, never for the lifetime of the server. Server operations
// take the Store mutex first. The CLI takes only this lock.
type linksFile struct {
	path string
	*os.File
	records map[string]accountLink // by member account id, or adminLinkID
}

func openLinks(statePath string) (*linksFile, error) {
	f, err := lockLinks(statePath)
	if err != nil {
		return nil, err
	}
	if err := f.load(); err != nil {
		f.Close()
		return nil, err
	}
	return f, nil
}

func lockLinks(statePath string) (*linksFile, error) {
	path := statePath + ".links"
	deadline := time.Now().Add(3 * time.Second)
	lock, err := lockState(path)
	for errors.Is(err, ErrLocked) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		lock, err = lockState(path)
	}
	if err != nil {
		return nil, err
	}
	return &linksFile{path: path, File: lock, records: map[string]accountLink{}}, nil
}

func (f *linksFile) load() error {
	data, err := os.ReadFile(f.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(data, &f.records); err != nil {
		return err
	}
	if f.records == nil {
		f.records = map[string]accountLink{}
	}
	now := time.Now().Unix()
	pruned := false
	for id, link := range f.records {
		if link.Hash != "" && link.Expires <= now {
			delete(f.records, id)
			if link.Issuer != localIssuer {
				// Keep only the expiry for the Members page. The credential and issuer are gone.
				f.records[id] = accountLink{Expires: link.Expires}
			}
			pruned = true
		}
	}
	if pruned {
		return f.save()
	}
	return nil
}

func (f *linksFile) save() error {
	data, err := json.Marshal(f.records)
	if err != nil {
		return err
	}
	return writeFile(f.path, data)
}

func (f *linksFile) find(hash string) (string, accountLink, bool) {
	now := time.Now().Unix()
	for id, link := range f.records {
		if link.Hash != "" && subtle.ConstantTimeCompare([]byte(link.Hash), []byte(hash)) == 1 && link.Expires > now {
			return id, link, true
		}
	}
	return "", accountLink{}, false
}

func (f *linksFile) issue(id, kind, issuer string, ttl time.Duration, binding accountLink) (string, error) {
	var codeBytes [32]byte
	if _, err := rand.Read(codeBytes[:]); err != nil {
		return "", err
	}
	code := base64.RawURLEncoding.EncodeToString(codeBytes[:])
	binding.Hash, binding.Kind, binding.Issuer, binding.Expires = hashToken(code), kind, issuer, time.Now().Add(ttl).Unix()
	f.records[id] = binding
	return "/setup#c=" + code, f.save()
}

func adminID(users map[string]*User) string {
	for id, u := range users {
		if u.Admin {
			return id
		}
	}
	return ""
}

// IssueAdminLink creates the one-time admin link without opening the Store.
func IssueAdminLink(path string) (string, error) {
	return issueAdminLink(path, false)
}

// IssueAdminLinkIfNeeded returns an empty link if the admin already has a password.
func IssueAdminLinkIfNeeded(path string) (string, error) {
	return issueAdminLink(path, true)
}

// AdminNeedsSetup checks the password without replacing a link open in a browser.
func AdminNeedsSetup(path string) (bool, error) {
	admin, err := stateAdmin(path)
	return err == nil && (admin == nil || admin.Hash == ""), err
}

func issueAdminLink(path string, ifNeeded bool) (string, error) {
	f, err := lockLinks(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	admin, err := stateAdmin(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if ifNeeded && admin != nil && admin.Hash != "" {
		return "", nil
	}
	if err := f.load(); err != nil {
		return "", err
	}
	kind := linkSetup
	binding := accountLink{Account: randomHex(16), Salt: newSalt()}
	if admin != nil {
		binding.Account, binding.Salt, binding.Epoch = admin.ID, admin.Salt, admin.Epoch
		if admin.Epoch > 0 {
			kind = linkReset
		}
	}
	return f.issue(adminLinkID, kind, localIssuer, adminLinkTTL, binding)
}

type adminLinkAccount struct {
	ID    string `json:"-"`
	Admin bool   `json:"admin"`
	Hash  string `json:"hash"`
	Salt  string `json:"salt"`
	Epoch uint64 `json:"epoch"`
}

func stateAdmin(path string) (*adminLinkAccount, error) {
	f, err := openStateSnapshot(path)
	if err != nil {
		return nil, err
	}
	raw, err := io.ReadAll(f)
	f.Close()
	if err != nil {
		return nil, err
	}
	var state struct {
		Format int                          `json:"format"`
		Users  map[string]*adminLinkAccount `json:"users"`
	}
	if err := json.Unmarshal(raw, &state); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}
	if state.Format != stateVersion {
		return nil, fmt.Errorf("unsupported state format in %s", path)
	}
	for id, user := range state.Users {
		if user != nil && user.Admin {
			user.ID = id
			return user, nil
		}
	}
	return nil, nil
}

func (s *Store) createMember(name, display, issuer string) (id, link string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !ValidAccountName(name) {
		return "", "", errBadName
	}
	if idOf(s.Users, name) != "" {
		return "", "", errNameTaken
	}
	f, err := openLinks(s.path)
	if err != nil {
		return "", "", err
	}
	defer f.Close()
	id = randomHex(16)
	salt := newSalt()
	link, err = f.issue(id, linkSetup, issuer, memberLinkTTL, accountLink{Account: id, Salt: salt})
	if err != nil {
		return "", "", err
	}
	s.Users[id] = &User{Name: name, Display: display, Created: time.Now().Unix(), Salt: salt}
	if err := s.saveLocked(); err != nil {
		delete(s.Users, id)
		delete(f.records, id)
		return "", "", errors.Join(err, f.save())
	}
	return id, link, nil
}

func (s *Store) issueMemberLink(id, issuer string) (name, link string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.Users[id]
	if u == nil || u.Admin {
		return "", "", errNoUser
	}
	f, err := openLinks(s.path)
	if err != nil {
		return "", "", err
	}
	defer f.Close()
	kind := linkReset
	if u.Hash == "" {
		kind = linkSetup
	}
	link, err = f.issue(id, kind, issuer, memberLinkTTL, accountLink{Account: id, Salt: u.Salt, Epoch: u.Epoch})
	return u.Name, link, err
}

func (s *Store) revokeMemberLink(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.Users[id]; u == nil || u.Admin {
		return errNoUser
	}
	return s.revokeMemberLinkLocked(id)
}

func (s *Store) revokeMemberLinkLocked(id string) error {
	f, err := openLinks(s.path)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, ok := f.records[id]; !ok {
		return nil
	}
	delete(f.records, id)
	return f.save()
}
