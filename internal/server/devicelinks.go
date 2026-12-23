package server

import (
	"slices"

	"deskway/internal/proto"
)

// Linked devices (docs/devices.md, Linking): two of an account's entries that are one physical
// device, such as a phone's own app and its ADB entry. Each keeps its id, switch and record. The
// link says which one is preferred, and whether one stands in for the other by itself. Only the
// server knows both sides, so it tells each side's host how the other entry is used: one
// person's session at a time, and no AI input through one entry while the other is in use.

// LinkRecord is a link, set by the account only. The first device is the preferred one.
type LinkRecord struct {
	Devices [2]string `json:"devices"`
	Auto    bool      `json:"auto,omitempty"`
}

// other is the device a link joins to device; "" when it is not one of the two.
func (l LinkRecord) other(device string) string {
	switch device {
	case l.Devices[0]:
		return l.Devices[1]
	case l.Devices[1]:
		return l.Devices[0]
	}
	return ""
}

// LinkDevices links two of an account's devices, preferring the first; either one's earlier link
// goes. With other empty it only unlinks device.
func (s *Store) LinkDevices(account, device, other string, auto bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ownsDeviceLocked(account, device) || other != "" && (other == device || !s.ownsDeviceLocked(account, other)) {
		return errNoDevice
	}
	return s.commitLocked(func() {
		s.unlinkLocked(device)
		if other != "" {
			s.unlinkLocked(other)
			s.Links = append(s.Links, LinkRecord{Devices: [2]string{device, other}, Auto: auto})
		}
	})
}

func (s *Store) unlinkLocked(device string) {
	s.Links = slices.DeleteFunc(slices.Clone(s.Links), func(l LinkRecord) bool { return l.other(device) != "" })
}

// linkViewLocked is a device's link as its account sees it from that device.
func (s *Store) linkViewLocked(device string) *proto.DeviceLink {
	for _, l := range s.Links {
		if other := l.other(device); other != "" {
			return &proto.DeviceLink{Device: other, Preferred: l.Devices[0] == device, Auto: l.Auto}
		}
	}
	return nil
}

func (s *Store) linkView(device string) *proto.DeviceLink {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.linkViewLocked(device)
}

// linkEntry is one side of a link and the host that provides it.
type linkEntry struct{ device, host string }

// linkEntries lists an account's links, each with its preferred entry first.
func (s *Store) linkEntries(account string) [][2]linkEntry {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry := func(device string) linkEntry {
		if p := s.Proxied[device]; p != nil {
			return linkEntry{device, p.Host}
		}
		return linkEntry{device, device}
	}
	var list [][2]linkEntry
	for _, l := range s.Links {
		if s.ownsDeviceLocked(account, l.Devices[0]) {
			list = append(list, [2]linkEntry{entry(l.Devices[0]), entry(l.Devices[1])})
		}
	}
	return list
}

// holderOf is the session holding one of a host's devices, from its latest status.
func (c *conn) holderOf(device string) *proto.Holder {
	if c == nil {
		return nil
	}
	if device == c.deviceID {
		return c.holder
	}
	if live := c.proxiedByID(device); live != nil {
		return live.Holder
	}
	return nil
}

// useOf is how a host's latest status says one of its devices is used.
func (c *conn) useOf(device string) string {
	switch {
	case c.holderOf(device) != nil:
		return proto.UseHeld
	case c != nil && slices.Contains(c.aiInput, device):
		return proto.UseAI
	}
	return proto.UseFree
}

// hold is a session that holds a linked device, and in which round of syncLinkedUse the server
// first heard of it.
type hold struct {
	session string
	round   uint64
}

// heldLocked is the round since which a linked device is held; 0: it is not. A session keeps its
// round while its host is away, so a host that comes back takes nothing over again.
func (s *Server) heldLocked(entry linkEntry) uint64 {
	host := s.hosts[entry.host]
	holder := host.holderOf(entry.device)
	if holder == nil {
		if host != nil {
			delete(s.held, entry.device)
		}
		return 0
	}
	if s.held[entry.device].session != holder.Session {
		s.held[entry.device] = hold{holder.Session, s.linkRound}
	}
	return s.held[entry.device].round
}

// syncLinkedUse tells the hosts of an account's linked devices how the other entry is used, once
// per change. When sessions hold both entries, the later one took the physical device over and
// the other ends; the preferred entry keeps it when both held it before they were linked.
func (s *Server) syncLinkedUse(account string) {
	links := s.store.linkEntries(account)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.linkRound++
	uses := map[*conn]map[string]string{}
	tell := func(entry linkEntry, use string) {
		host := s.hosts[entry.host]
		if host == nil {
			return
		}
		if uses[host] == nil {
			uses[host] = map[string]string{}
		}
		uses[host][entry.device] = use
	}
	for _, link := range links {
		a, b := link[0], link[1]
		hostA, hostB := s.hosts[a.host], s.hosts[b.host]
		if sinceA, sinceB := s.heldLocked(a), s.heldLocked(b); sinceA != 0 && sinceB != 0 {
			if sinceB > sinceA {
				hostA.send(proto.Msg{Type: proto.TypeRelease, Device: a.device, By: hostB.holderOf(b.device).Name})
			} else {
				hostB.send(proto.Msg{Type: proto.TypeRelease, Device: b.device, By: hostA.holderOf(a.device).Name})
			}
		}
		tell(a, hostB.useOf(b.device))
		tell(b, hostA.useOf(a.device))
	}
	for id, host := range s.hosts {
		if owner, _ := s.store.HostOwner(id); owner != account {
			continue
		}
		next := uses[host]
		for device, last := range host.linkedUse {
			if _, linked := next[device]; !linked && last != proto.UseFree {
				host.send(proto.Msg{Type: proto.TypeLinkedUse, Device: device, Use: proto.UseFree})
			}
		}
		for device, use := range next {
			if last := host.linkedUse[device]; last != use && (last != "" || use != proto.UseFree) {
				host.send(proto.Msg{Type: proto.TypeLinkedUse, Device: device, Use: use})
			}
		}
		host.linkedUse = next
	}
}
