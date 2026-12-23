package server

import (
	"slices"
	"time"

	"deskway/internal/proto"
)

// Proxied devices (docs/devices.md): a host reports the devices it reaches besides itself in
// status; the server keeps that list per connection only. The account turns a discovered device
// on (EnableProxied), which records it and counts it against its host's quota; discovery alone
// lets nobody open it. Turning it off deletes the record. A record outlives its host's
// connection, so a device keeps its id, name, link and switch while it is away.

// Limits are the account-wide quotas the server enforces. Lowering one never deletes records:
// what exceeds it stays, and only new hosts or devices are refused.
type Limits struct {
	HostsPerAccount int
	ProxiedPerHost  int
}

// DefaultLimits are the quotas without -max-hosts and -max-proxied.
var DefaultLimits = Limits{HostsPerAccount: 10, ProxiedPerHost: 32}

// maxProxiedReport is how many proxied devices one host status may name.
const maxProxiedReport = 64

// SetLimits replaces the quotas, before the server starts.
func (s *Store) SetLimits(l Limits) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.limits = l
}

// validProxied keeps what a host may report about one proxied device: a well-formed id, known
// enumerations and bounded text. Anything else drops the entry.
func validProxied(d proto.ProxiedDevice) bool {
	if !canonicalHex(d.ID, 16) || d.Name == "" || len(d.Name) > 128 {
		return false
	}
	switch d.OS {
	case "android", "ios", "ipados":
	default:
		return false
	}
	switch d.Form {
	case proto.FormPhone, proto.FormTablet, proto.FormEmulator, proto.FormSimulator:
	default:
		return false
	}
	if d.Access != proto.AccessADB && d.Access != proto.AccessWDA {
		return false
	}
	switch d.Problem {
	case "", proto.ProblemUnauthorized, proto.ProblemOffline, proto.ProblemNeedsSetup, proto.ProblemFailed:
	default:
		return false
	}
	return len(d.Caps) <= 64 && len(d.Tools) <= 128 && len(d.Displays) <= 4096 && (d.Holder == nil || validHolder(d.Holder))
}

// proxiedReport bounds and filters a host's proxied list, keeping the first of repeated ids.
func proxiedReport(list []proto.ProxiedDevice) []proto.ProxiedDevice {
	if len(list) > maxProxiedReport {
		list = list[:maxProxiedReport]
	}
	seen := map[string]bool{}
	return slices.DeleteFunc(slices.Clone(list), func(d proto.ProxiedDevice) bool {
		if seen[d.ID] || !validProxied(d) {
			return true
		}
		seen[d.ID] = true
		return false
	})
}

// EnableProxied records a device its host reported, for the host's account, within the host's
// quota. Enabling it again is a no-op that keeps its record.
func (s *Store) EnableProxied(account, host string, d proto.ProxiedDevice) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := s.Hosts[host]
	if h == nil || h.Owner != account || s.Hosts[d.ID] != nil {
		return errNoUser
	}
	if p := s.Proxied[d.ID]; p != nil {
		if p.Host != host {
			return errNoUser
		}
		return nil
	}
	count := 0
	for _, p := range s.Proxied {
		if p.Host == host {
			count++
		}
	}
	if count >= s.limits.ProxiedPerHost {
		return errProxiedQuota
	}
	return s.commitLocked(func() {
		s.Proxied[d.ID] = &ProxiedRecord{Host: host, Name: d.Name, OS: d.OS, Form: d.Form, Access: d.Access, Created: time.Now().Unix()}
	})
}

// DisableProxied deletes an account's proxied device record and any link to it. Its host learns
// from the next device list that sessions to it are no longer allowed.
func (s *Store) DisableProxied(account, device string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.Proxied[device]
	if p == nil || s.Hosts[p.Host] == nil || s.Hosts[p.Host].Owner != account {
		return "", errNoUser
	}
	return p.Host, s.commitLocked(func() {
		delete(s.Proxied, device)
		s.unlinkLocked(device)
	})
}

// LinkDevices marks two of an account's devices as the same physical device (a phone's own app
// and its ADB entry), or unlinks a device when other is empty. Each keeps its own id, switch and
// record; linking only lets people find and switch between them.
func (s *Store) LinkDevices(account, device, other string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ownsDeviceLocked(account, device) || other != "" && (other == device || !s.ownsDeviceLocked(account, other)) {
		return errNoUser
	}
	return s.commitLocked(func() {
		s.unlinkLocked(device)
		if other == "" {
			return
		}
		s.unlinkLocked(other)
		s.setLinkLocked(device, other)
		s.setLinkLocked(other, device)
	})
}

func (s *Store) ownsDeviceLocked(account, device string) bool {
	if h := s.Hosts[device]; h != nil {
		return h.Owner == account
	}
	p := s.Proxied[device]
	return p != nil && s.Hosts[p.Host] != nil && s.Hosts[p.Host].Owner == account
}

// setLinkLocked and unlinkLocked replace records before changing them (commitLocked).
func (s *Store) setLinkLocked(device, other string) {
	if h := s.Hosts[device]; h != nil {
		next := *h
		next.Link = other
		s.Hosts[device] = &next
	} else if p := s.Proxied[device]; p != nil {
		next := *p
		next.Link = other
		s.Proxied[device] = &next
	}
}

func (s *Store) unlinkLocked(device string) {
	for id, h := range s.Hosts {
		if h.Link == device || id == device && h.Link != "" {
			next := *h
			next.Link = ""
			s.Hosts[id] = &next
		}
	}
	for id, p := range s.Proxied {
		if p.Link == device || id == device && p.Link != "" {
			next := *p
			next.Link = ""
			s.Proxied[id] = &next
		}
	}
}

// removeHostDevicesLocked deletes the proxied records of a host that goes, and links to them.
func (s *Store) removeHostDevicesLocked(host string) {
	s.unlinkLocked(host)
	for id, p := range s.Proxied {
		if p.Host == host {
			delete(s.Proxied, id)
			s.unlinkLocked(id)
		}
	}
}

// HostOf returns the host that provides an account's device and whether the device may be
// opened: a host's own device always may, a proxied one only once enabled.
func (s *Store) HostOf(account, device string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if h := s.Hosts[device]; h != nil {
		return device, h.Owner == account
	}
	if p := s.Proxied[device]; p != nil && s.Hosts[p.Host] != nil && s.Hosts[p.Host].Owner == account {
		return p.Host, true
	}
	return "", false
}

// switchView is a device switch as its account sees it, before the live host adds its state.
func switchView(sw *DeviceSwitch) *proto.AiView {
	if sw == nil {
		return nil
	}
	v := &proto.AiView{State: proto.AIOff, Level: sw.Level, Browser: sw.Browser, Admin: sw.Admin, TS: int64(sw.Counter), Sessions: []proto.AiSession{}}
	if sw.AI {
		v.State = proto.AIOn
	}
	return v
}

// proxiedDevices lists the account's enabled proxied devices, with what their live hosts report
// (online, problem, caps, tools, displays, holder), plus the discovered ones nobody enabled yet
// for browsers (not for AI clients, which only ever see devices they could use). The caller holds
// Server.mu.
func (s *Server) proxiedDevicesLocked(c *conn, records map[string]*ProxiedRecord) ([]proto.Device, []*proto.Holder) {
	var list []proto.Device
	var holders []*proto.Holder
	for id, p := range records {
		d := proto.Device{ID: id, Host: p.Host, Name: p.Name, OS: p.OS, Form: p.Form, Access: p.Access, Enabled: true, Link: p.Link, AI: switchView(p.Switch)}
		var holder *proto.Holder
		if h := s.hosts[p.Host]; h != nil {
			if live := h.proxiedByID(id); live != nil {
				d.Online, d.Problem, d.Caps, d.Tools, d.Displays = live.Online, live.Problem, live.Caps, live.Tools, live.Displays
				holder = live.Holder
			}
			d.AI = aiView(d.AI, h.aiState, nil)
		}
		list = append(list, d)
		holders = append(holders, holder)
	}
	if c.ai {
		return list, holders
	}
	for host, h := range s.hosts {
		if owner, _ := s.store.HostOwner(host); owner != c.user {
			continue
		}
		for _, live := range h.proxied {
			if records[live.ID] == nil {
				list = append(list, proto.Device{ID: live.ID, Host: host, Name: live.Name, OS: live.OS, Form: live.Form, Access: live.Access, Online: live.Online, Problem: live.Problem})
				holders = append(holders, nil)
			}
		}
	}
	return list, holders
}

// proxiedByID is the host's latest report of one proxied device; nil when it did not name it.
func (c *conn) proxiedByID(id string) *proto.ProxiedDevice {
	for i := range c.proxied {
		if c.proxied[i].ID == id {
			return &c.proxied[i]
		}
	}
	return nil
}

// proxiedFromHost finds what an online host of the account reports about a device id, for
// enabling it: only a device its own host names can be enabled.
func (s *Server) proxiedFromHost(account, device string) (string, *proto.ProxiedDevice) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for host, h := range s.hosts {
		if owner, _ := s.store.HostOwner(host); owner != account {
			continue
		}
		if live := h.proxiedByID(device); live != nil {
			copy := *live
			return host, &copy
		}
	}
	return "", nil
}
