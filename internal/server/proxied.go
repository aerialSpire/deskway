package server

import (
	"errors"
	"slices"
	"time"

	"deskway/internal/proto"
)

// Proxied devices (docs/devices.md): a host reports the devices it reaches besides itself in
// status; the server keeps that list per connection only. The account turns a discovered device
// on (EnableProxied), which records it and counts it against its host's quota; discovery alone
// lets nobody open it. Turning it off closes its switch at the host and leaves only the counter
// of that switch behind. A record outlives its host's connection, so a device keeps its id,
// name, link and switch while it is away.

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

func validProxiedForm(form string) bool {
	switch form {
	case proto.FormPhone, proto.FormTablet, proto.FormEmulator, proto.FormSimulator:
		return true
	}
	return false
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
	if !validProxiedForm(d.Form) {
		return false
	}
	if d.Access != proto.AccessADB && d.Access != proto.AccessWDA {
		return false
	}
	switch d.Problem {
	case "", proto.ProblemUnauthorized, proto.ProblemOffline, proto.ProblemNeedsSetup, proto.ProblemFailed, proto.ProblemIndistinct:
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

// EnableProxied turns on a device its host reported, for the host's account, within the host's
// quota. Enabling it again changes nothing.
func (s *Store) EnableProxied(account, host string, d proto.ProxiedDevice) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if h := s.Hosts[host]; h == nil || h.Owner != account {
		return errNoDevice
	}
	_, err := s.enableLocked(host, d)
	return err
}

// enableLocked turns a host's device on unless it is on already, and says whether it did.
func (s *Store) enableLocked(host string, d proto.ProxiedDevice) (bool, error) {
	known := s.Proxied[d.ID]
	if s.Hosts[d.ID] != nil || known != nil && known.Host != host {
		return false, errNoDevice
	}
	if known != nil && !known.Disabled {
		return false, nil
	}
	count := 0
	for _, p := range s.Proxied {
		if p.Host == host && !p.Disabled {
			count++
		}
	}
	if count >= s.limits.ProxiedPerHost {
		return false, errProxiedQuota
	}
	record := ProxiedRecord{Host: host, Name: d.Name, OS: d.OS, Form: d.Form, Access: d.Access, Created: time.Now().Unix()}
	if known != nil {
		record.Name, record.Switch = known.Name, known.Switch
	}
	err := s.commitLocked(func() { s.Proxied[d.ID] = &record })
	return err == nil, err
}

// autoEnable turns on the devices in a host's report that its account's rule names, up to the
// quota. One that was turned off by hand stays off.
func (s *Store) autoEnable(host string, report []proto.ProxiedDevice) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := s.Hosts[host]
	if h == nil {
		return nil
	}
	for _, d := range report {
		if s.Proxied[d.ID] != nil || !slices.Contains(h.AutoEnable, d.Form) {
			continue
		}
		if _, err := s.enableLocked(host, d); err != nil && !errors.Is(err, errProxiedQuota) && !errors.Is(err, errNoDevice) {
			return err
		}
	}
	return nil
}

// SetAutoEnable replaces a host's rule for newly discovered devices.
func (s *Store) SetAutoEnable(account, host string, forms []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := s.Hosts[host]
	if h == nil || h.Owner != account {
		return errNoDevice
	}
	next := *h
	next.AutoEnable = forms
	return s.commitLocked(func() { s.Hosts[host] = &next })
}

// DisableProxied turns an account's proxied device off. While its switch lets anyone in, sw must
// be a signed switch that lets nobody in: its host ends what is open with it. A host that must
// sign in again needs none; it lets nobody in until it enrolls anew.
func (s *Store) DisableProxied(account, approver, device string, sw *proto.KeyUpdate) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	host, d, current, err := s.switchTargetLocked(account, device)
	if err != nil {
		return err
	}
	if host == device {
		return errNoDevice
	}
	if sw == nil && current.open() && d.KeyStatus == hostReady {
		return errKeyConflict
	}
	if sw != nil {
		if sw.Allow || sw.Browser {
			return errKeyUpdate
		}
		if err := s.checkSwitchLocked(account, approver, device, *sw); err != nil {
			return err
		}
	}
	return s.commitLocked(func() {
		if sw != nil {
			s.queueSwitchLocked(host, device, *sw)
		}
		next := *s.Proxied[device]
		next.Disabled = true
		s.Proxied[device] = &next
		s.unlinkLocked(device)
	})
}

func (s *Store) ownsDeviceLocked(account, device string) bool {
	if h := s.Hosts[device]; h != nil {
		return h.Owner == account
	}
	p := s.Proxied[device]
	return p != nil && !p.Disabled && s.Hosts[p.Host] != nil && s.Hosts[p.Host].Owner == account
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
	if !s.ownsDeviceLocked(account, device) {
		return "", false
	}
	if p := s.Proxied[device]; p != nil {
		return p.Host, true
	}
	return device, true
}

// browserMayOpen says whether the account's browsers may see a device: a host's own device until
// a switch says otherwise, a proxied one once a switch lets them. Its host enforces the same.
func (s *Store) browserMayOpen(account, device string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ownsDeviceLocked(account, device) {
		return false
	}
	if p := s.Proxied[device]; p != nil {
		return p.Switch != nil && p.Switch.Browser
	}
	sw := s.Hosts[device].Switch
	return sw == nil || sw.Browser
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
		d := proto.Device{ID: id, Host: p.Host, Name: p.Name, OS: p.OS, Form: p.Form, Access: p.Access, Enabled: true, Link: s.store.linkView(id), AI: switchView(p.Switch)}
		var holder *proto.Holder
		if h := s.hosts[p.Host]; h != nil {
			d.RemoteOff = h.remoteOff
			if live := h.proxiedByID(id); live != nil {
				d.Online, d.Problem, d.Caps, d.Tools, d.Displays = live.Online, live.Problem, live.Caps, live.Tools, live.Displays
				holder = live.Holder
			}
			d.AI = h.aiView(id, d.AI, c.ai)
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
