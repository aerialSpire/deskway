package server

import (
	"strings"

	"deskway/internal/proto"
)

// The computer a browser or AI client runs on (docs/session-lifecycle.md, "The computer you
// are using"). Direct session reports and locator replies feed the same socket's device
// list. The mark changes presentation only and grants no access.

const (
	locateMost    = 8
	locateLongest = 128
)

// onLocate takes where a browser or AI client runs: what an earlier one marked goes, and its
// account's online computers are asked.
func (s *Server) onLocate(c *conn, where []string) {
	// The marker opts this socket into direct path reports even without mDNS.
	direct := len(where) > 0 && where[0] == "direct" && !c.ai
	if direct {
		where = where[1:]
	}
	var kept []string
	for _, w := range where {
		if len(kept) == locateMost {
			break
		}
		if w != "" && len(w) <= locateLongest {
			kept = append(kept, w)
		}
	}
	s.sessions.mu.Lock()
	s.mu.Lock()
	c.where, c.here, c.direct = kept, nil, direct
	if direct {
		for _, r := range s.sessions.records {
			if r.client == c && r.here {
				c.markHere(r.device)
			}
		}
	}
	s.sessions.mu.Unlock()
	ask := proto.Msg{Type: proto.TypeLocate, Probe: c.probe, Where: kept}
	var hosts []*conn
	if len(kept) > 0 {
		for _, h := range s.hosts {
			hosts = append(hosts, h)
		}
	}
	s.mu.Unlock()
	for _, h := range hosts {
		if s.store.CanAccess(c.user, h.deviceID) {
			h.send(ask)
		}
	}
	c.send(proto.Msg{Type: proto.TypeDevices, Devices: s.deviceList(c)})
}

// locateOn asks a computer just online about every socket of its account that said where it
// runs.
func (s *Server) locateOn(h *conn) {
	type asking struct {
		user string
		ask  proto.Msg
	}
	s.mu.Lock()
	var all []asking
	for c := range s.clients {
		if len(c.where) > 0 {
			all = append(all, asking{c.user, proto.Msg{Type: proto.TypeLocate, Probe: c.probe, Where: c.where}})
		}
	}
	s.mu.Unlock()
	for _, a := range all {
		if s.store.CanAccess(a.user, h.deviceID) {
			h.send(a.ask)
		}
	}
}

func (c *conn) markHere(device string) {
	if c.here == nil {
		c.here = map[string]bool{}
	}
	c.here[device] = true
}

// A direct path belongs to the session. Restore its mark only on the socket
// currently attached to it. Always take the session lock before the server lock.
func (s *Server) restoreHere(c *conn, session string) {
	s.sessions.mu.Lock()
	r := s.sessions.records[session]
	if r == nil || !r.here || r.client != c {
		s.sessions.mu.Unlock()
		return
	}
	s.mu.Lock()
	changed := c.direct && !c.here[r.device]
	if changed {
		c.markHere(r.device)
	}
	s.mu.Unlock()
	s.sessions.mu.Unlock()
	if changed {
		c.send(proto.Msg{Type: proto.TypeDevices, Devices: s.deviceList(c)})
	}
}

func (s *Server) localPath(h *conn, session string) {
	s.sessions.mu.Lock()
	r := s.sessions.records[session]
	if r == nil || r.device != h.deviceID || s.hostOf(r.device) != h {
		s.sessions.mu.Unlock()
		return
	}
	r.here = true
	c := r.client
	s.sessions.mu.Unlock()
	if c != nil {
		s.restoreHere(c, session)
	}
}

// onHere takes a computer's word that the socket it was asked about runs on it.
func (s *Server) onHere(h *conn, probe string) {
	if session, ok := strings.CutPrefix(probe, "session:"); ok {
		s.localPath(h, session)
		return
	}
	if probe == "" {
		return
	}
	s.mu.Lock()
	var asked *conn
	for c := range s.clients {
		if c.probe == probe && len(c.where) > 0 {
			asked = c
		}
	}
	s.mu.Unlock()
	if asked == nil || !s.store.CanAccess(asked.user, h.deviceID) {
		return
	}
	s.mu.Lock()
	if len(asked.where) == 0 || asked.here[h.deviceID] {
		s.mu.Unlock()
		return
	}
	asked.markHere(h.deviceID)
	s.mu.Unlock()
	asked.send(proto.Msg{Type: proto.TypeDevices, Devices: s.deviceList(asked)})
}
