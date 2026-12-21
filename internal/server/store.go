package server

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"os"
	"path/filepath"
	"sync"

	"deskway/internal/proto"
)

// User is one account, kept under its id: everything that belongs to it (computers, browsers,
// account links, sessions) names the id, never the name it signs in with, so that name
// can change. Nothing is shared between accounts (docs/accounts.md).
type User struct {
	notificationPreferences
	Webhook *webhookConfig `json:"webhook,omitempty"`
	// Name is what the account signs in with; unique, and the account's own to change.
	Name    string `json:"name"`
	Hash    string `json:"hash"`
	Salt    string `json:"salt"`
	Epoch   uint64 `json:"epoch"`
	Display string `json:"display"`
	Created int64  `json:"created"`
	// Admin: the server's first account, which makes, resets and removes the others.
	Admin bool `json:"admin,omitempty"`
}

// DeviceRecord is one enrolled computer. Only a hash of its token is stored.
type DeviceRecord struct {
	Owner           string            `json:"owner"`
	Name            string            `json:"name"`
	OS              string            `json:"os"`
	TokenHash       string            `json:"token_hash"`
	LastSeen        int64             `json:"last_seen,omitempty"`
	KeyStatus       string            `json:"key_status,omitempty"`
	KeyEpoch        uint64            `json:"key_epoch,omitempty"`
	EnrollmentEpoch uint64            `json:"enrollment_epoch,omitempty"`
	AppliedUpdate   string            `json:"applied_update,omitempty"`
	KeyUpdates      []proto.KeyUpdate `json:"key_updates,omitempty"`
	Granted         map[string]bool   `json:"granted,omitempty"`
	SwitchCounter   uint64            `json:"switch_counter,omitempty"`
	SwitchAllow     bool              `json:"switch_allow,omitempty"`
	SwitchAdmin     bool              `json:"switch_admin,omitempty"`
	// Tools are the AI tools it carried out when it last connected: whether it takes AI
	// control shows while it is offline too.
	Tools []string `json:"tools,omitempty"`
	// Version is the last protocol version the computer reported; 0 means unknown.
	Version int `json:"version,omitempty"`
	// App is the last reported version of the host program.
	App string `json:"app,omitempty"`
}

// BrowserRecord is one browser an account signs in from. Its key is the hash of the
// long-lived cookie that only that browser holds.
type BrowserRecord struct {
	Owner          string            `json:"owner"`
	Label          string            `json:"label"`
	IP             string            `json:"ip"`
	Approved       bool              `json:"approved,omitempty"`
	Pickup         bool              `json:"pickup,omitempty"` // approved, may collect one session without a new password check
	Created        int64             `json:"created"`
	LastSeen       int64             `json:"last_seen,omitempty"`
	SessionHash    string            `json:"session_hash,omitempty"`
	SessionExpires int64             `json:"session_expires,omitempty"`
	LogoutHash     string            `json:"logout_hash,omitempty"`
	Approval       *proto.AIApproval `json:"approval,omitempty"`
	// Key is the key this browser signs with, once it has told the server.
	Key *proto.BrowserKey `json:"device,omitempty"`
	// Role is proto.RoleAI for an AI client's deskway command, which signs in like a browser
	// and is approved like one, but reaches only what an AI client needs (auth.go).
	Role string `json:"role,omitempty"`
	// Push is where to send notifications while no page of this browser is open (webpush.go).
	Push *PushSubscription `json:"push,omitempty"`
}

type RelayRecord struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	PublicIP string `json:"public_ip"`
	Port     int    `json:"port"`
	Secret   string `json:"secret"`
}

// Store holds persistent state in one JSON file, written atomically. The process that opened it
// holds the file's lock until Close (statelock.go).
type Store struct {
	mu         sync.Mutex
	path       string
	lock       *os.File
	mcpPending map[string]*mcpPendingGrant
	Format     int `json:"format"`

	CookieKey  string `json:"cookie_key"`
	TURNSecret string `json:"turn_secret"`
	// PushKey is the VAPID private key (base64url), made on first use (webpush.go).
	PushKey      string                     `json:"push_key,omitempty"`
	Users        map[string]*User           `json:"users"` // by account id
	Devices      map[string]*DeviceRecord   `json:"devices"`
	RetiredHosts map[string]bool            `json:"retired_hosts,omitempty"`
	Browsers     map[string]*BrowserRecord  `json:"browsers"`
	Relays       []RelayRecord              `json:"relays,omitempty"` // in join order
	MCPClients   map[string]mcpRegistration `json:"mcp_clients,omitempty"`
	MCPGrants    map[string]*mcpGrant       `json:"mcp_grants,omitempty"`
}

// OpenStore takes the state file's lock, then loads path or creates it with fresh secrets. It
// fails with ErrLocked while another process has it open.
func OpenStore(path string) (*Store, error) {
	lock, err := lockState(path)
	if err != nil {
		return nil, err
	}
	s := &Store{path: path, lock: lock}
	if err := s.load(); err != nil {
		lock.Close()
		return nil, err
	}
	if s.CookieKey == "" {
		s.CookieKey = randomHex(32)
	}
	if s.TURNSecret == "" {
		s.TURNSecret = randomHex(32)
	}
	if err := s.saveLocked(); err != nil {
		s.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) load() error {
	if err := readState(s.path, s); errors.Is(err, os.ErrNotExist) {
		s.Format = stateVersion
		s.Users = map[string]*User{}
		s.Devices = map[string]*DeviceRecord{}
		s.Browsers = map[string]*BrowserRecord{}
		return nil
	} else if err != nil {
		return err
	}
	if s.Format != stateVersion || s.Users == nil || s.Devices == nil || s.Browsers == nil {
		return fmt.Errorf("unsupported state format in %s: start with a new state file", s.path)
	}
	return nil
}

func readState(path string, state any) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(raw, state); err != nil {
		return fmt.Errorf("parse %s: %w", path, err)
	}
	return nil
}

// Close releases the state file for another process. The store must not change after it.
func (s *Store) Close() error {
	return s.lock.Close()
}

/// The store's state is reached only through the methods below and in records.go: s.mu is
// never locked from outside, so every read and change is one consistent step.

// writeFile replaces path with b: written next to it, then renamed over it.
func writeFile(path string, b []byte) error {
	return writeFileWithRename(path, b, replaceStateFile)
}

func writeFileWithRename(path string, b []byte, rename func(string, string) error) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := writeStateTemp(tmp, b); err != nil {
		return err
	}
	if err := rename(tmp, path); err != nil {
		// A failure after replacement cannot be rolled back in memory. Restart from
		// disk without acknowledging it if durability cannot be established.
		actual, readErr := os.ReadFile(path)
		if _, statErr := os.Stat(tmp); errors.Is(statErr, os.ErrNotExist) {
			if readErr == nil && bytes.Equal(actual, b) {
				if retry := writeStateTemp(tmp, b); retry == nil {
					if retry := rename(tmp, path); retry == nil {
						return nil
					}
				}
				log.Fatalf("cannot confirm durable replacement of %s: %v", path, err)
			}
			log.Fatalf("cannot determine result of replacement of %s: %v", path, errors.Join(err, readErr))
		}
		return err
	}
	return nil
}

func writeStateTemp(path string, b []byte) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := f.Write(b)
	return errors.Join(writeErr, f.Sync(), f.Close())
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return writeFileWithRename(s.path, b, replaceStateFile)
}

// commitLocked keeps the prior records until the state file is replaced. Changes replace
// records and their nested data before writing to them so the snapshot stays intact.
func (s *Store) commitLocked(change func()) error {
	users, devices, browsers := maps.Clone(s.Users), maps.Clone(s.Devices), maps.Clone(s.Browsers)
	grants, clients, pending := maps.Clone(s.MCPGrants), maps.Clone(s.MCPClients), maps.Clone(s.mcpPending)
	retired, relays := maps.Clone(s.RetiredHosts), s.Relays
	change()
	if err := s.saveLocked(); err != nil {
		s.Users, s.Devices, s.Browsers = users, devices, browsers
		s.MCPGrants, s.MCPClients, s.mcpPending = grants, clients, pending
		s.RetiredHosts, s.Relays = retired, relays
		return err
	}
	return nil
}

// RemoveMember deletes a member and its account link, browsers and computers. It returns the
// browsers and computers that went, for their connections to end.
func (s *Store) RemoveMember(member string) (browsers, computers map[string]bool, profiles []string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.Users[member]; u == nil || u.Admin {
		return nil, nil, nil, errNoUser
	}
	links, err := openLinks(s.path)
	if err != nil {
		return nil, nil, nil, err
	}
	defer links.Close()
	link, linked := links.records[member]
	if err := links.revoke(member); err != nil {
		return nil, nil, nil, err
	}
	browsers, computers = map[string]bool{}, map[string]bool{}
	err = s.commitLocked(func() {
		delete(s.Users, member)
		for id, b := range s.Browsers {
			if b.Owner == member {
				delete(s.Browsers, id)
				browsers[id] = true
			}
		}
		for id, d := range s.Devices {
			if d.Owner == member {
				delete(s.Devices, id)
				computers[id] = true
			}
		}
		profiles = s.mcpRemoveLocked(browsers)
	})
	if err != nil {
		if linked {
			links.records[member] = link
			err = errors.Join(err, links.save())
		}
		return nil, nil, nil, err
	}
	return browsers, computers, profiles, nil
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func hashToken(t string) string {
	h := sha256.Sum256([]byte(t))
	return hex.EncodeToString(h[:])
}
