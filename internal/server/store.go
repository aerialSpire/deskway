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

// HostRecord is one enrolled computer. Only a hash of its token is stored.
type HostRecord struct {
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
	// Switch is the latest signed switch of the host's own device; nil: never switched.
	Switch *DeviceSwitch `json:"switch,omitempty"`
	// AutoEnable lists the forms of newly discovered proxied devices the account turns on by
	// itself; empty: a person turns each one on.
	AutoEnable []string `json:"auto_enable,omitempty"`
	// Tools are the AI tools it carried out when it last connected: whether it takes AI
	// control shows while it is offline too.
	Tools []string `json:"tools,omitempty"`
	// Version is the last protocol version the computer reported; 0 means unknown.
	Version int `json:"version,omitempty"`
	// App is the last reported version of the host program.
	App string `json:"app,omitempty"`
	// Form is the kind of device the host last said it runs on; empty: a computer.
	Form string `json:"form,omitempty"`
}

// DeviceSwitch is the state the latest signed device switch set (proto.UpdateSwitch): who may
// use one device. Its host enforces it; the server keeps it to show and to order the next one.
type DeviceSwitch struct {
	Counter uint64 `json:"counter"`
	AI      bool   `json:"ai,omitempty"`
	Level   string `json:"level,omitempty"` // proto.LevelView, LevelBasic or LevelFull while AI is on
	Browser bool   `json:"browser,omitempty"`
	Admin   bool   `json:"admin,omitempty"`
}

// open says whether the switch lets anyone in.
func (sw *DeviceSwitch) open() bool { return sw != nil && (sw.AI || sw.Browser) }

// ProxiedRecord is a device a host proxies that the account turned on (docs/devices.md). A
// discovered device that was never turned on has no record: only its host's status names it.
type ProxiedRecord struct {
	Host    string `json:"host"`
	Name    string `json:"name"`
	OS      string `json:"os"`
	Form    string `json:"form"`
	Access  string `json:"access"`
	Created int64  `json:"created"`
	// Disabled: turned off again. Only its switch counter still matters: a later switch must be
	// newer than the last one its host applied.
	Disabled bool          `json:"disabled,omitempty"`
	Switch   *DeviceSwitch `json:"switch,omitempty"`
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
	limits     Limits
	Format     int `json:"format"`

	CookieKey  string `json:"cookie_key"`
	TURNSecret string `json:"turn_secret"`
	// PushKey is the VAPID private key (base64url), made on first use (webpush.go).
	PushKey      string                     `json:"push_key,omitempty"`
	Users        map[string]*User           `json:"users"` // by account id
	Hosts        map[string]*HostRecord     `json:"hosts"`
	Proxied      map[string]*ProxiedRecord  `json:"proxied,omitempty"` // by device id
	Links        []LinkRecord               `json:"links,omitempty"`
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
	s := &Store{path: path, lock: lock, limits: DefaultLimits}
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
	if err := keepOlderState(s.path); err != nil {
		return err
	}
	if err := readState(s.path, s); errors.Is(err, os.ErrNotExist) {
		s.Format = stateVersion
		s.Users = map[string]*User{}
		s.Hosts = map[string]*HostRecord{}
		s.Proxied = map[string]*ProxiedRecord{}
		s.Browsers = map[string]*BrowserRecord{}
		return nil
	} else if err != nil {
		return err
	}
	if s.Format != stateVersion || s.Users == nil || s.Hosts == nil || s.Browsers == nil {
		return fmt.Errorf("unsupported state format in %s: start with a new state file", s.path)
	}
	if s.Proxied == nil {
		s.Proxied = map[string]*ProxiedRecord{}
	}
	return nil
}

// readState reads the state file into state, bringing an older format up to date first
// (migrate.go). The file itself changes only when the store next saves.
func readState(path string, state any) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if raw, err = migrateState(raw); err != nil {
		return fmt.Errorf("migrate %s: %w", path, err)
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
	users, hosts, proxied, browsers := maps.Clone(s.Users), maps.Clone(s.Hosts), maps.Clone(s.Proxied), maps.Clone(s.Browsers)
	grants, clients, pending := maps.Clone(s.MCPGrants), maps.Clone(s.MCPClients), maps.Clone(s.mcpPending)
	retired, relays, links := maps.Clone(s.RetiredHosts), s.Relays, s.Links
	change()
	if err := s.saveLocked(); err != nil {
		s.Users, s.Hosts, s.Proxied, s.Browsers = users, hosts, proxied, browsers
		s.MCPGrants, s.MCPClients, s.mcpPending = grants, clients, pending
		s.RetiredHosts, s.Relays, s.Links = retired, relays, links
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
		for id, d := range s.Hosts {
			if d.Owner == member {
				delete(s.Hosts, id)
				s.removeHostDevicesLocked(id)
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
