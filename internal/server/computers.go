package server

import (
	"cmp"
	"log"
	"net/http"
	"slices"
	"strings"

	"deskway/internal/proto"
)

// Computers: enrolling with the account password or an admin link, leaving with their own token, and what their
// owner changes from a browser. Every browser of an account sees the list of its computers
// (deviceList), sent again on every change (broadcastDevices).

func (s *Server) deviceTokenOK(id string, r *http.Request) bool {
	return s.store.DeviceTokenOK(id, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
}

// handleLeave withdraws a computer's sign-in that was never put to use (its elevated step was
// declined); only its own token can do this. Signing out keeps a computer.
func (s *Server) handleLeave(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if !s.deviceTokenOK(id, r) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if _, err := s.store.RemoveDevice("", id); err != nil {
		storeError(w, err)
		return
	}
	log.Printf("server: computer %.8s left", id)
	s.dropComputer(id)
	w.WriteHeader(http.StatusNoContent)
}

// forgetHostLocked drops what the server knows about a computer only while it is connected.
func (s *Server) forgetHostLocked(id string) {
	if h := s.hosts[id]; h != nil {
		for _, d := range h.proxied {
			s.clearPreviewsLocked(d.ID)
		}
	}
	delete(s.hosts, id)
	delete(s.displays, id)
	s.clearPreviewsLocked(id)
	s.forgetWaitsLocked(id)
}

// closeOverviewLocked drops what browsers are shown of a device they may not open: its previews and,
// of a host's own device, its load, its terminals and what they ask.
func (s *Server) closeOverviewLocked(device string) {
	s.clearPreviewsLocked(device)
	if h := s.hosts[device]; h != nil {
		h.vitals, h.vitalsRequested, h.terminals = nil, false, nil
		// Once it is open again, the first status only records what its terminals ask.
		delete(s.attention, device)
		s.forgetWaitsLocked(device)
	}
}

// browserSwitched follows a device's browser switch, before its host has taken it in.
func (s *Server) browserSwitched(host, device string, was, now bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !now {
		s.closeOverviewLocked(device)
	} else if h := s.hosts[host]; h != nil && !was {
		h.previewsDue = true
	}
}

func (s *Server) clearPreviewsLocked(id string) {
	delete(s.previews, id)
	delete(s.asked, id)
}

func (s *Server) forgetPreviews(device string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clearPreviewsLocked(device)
}

// dropComputer ends everything live of a computer that was removed: its socket, its state and
// its previews. Every browser is sent the list without it.
func (s *Server) dropComputer(id string) {
	s.mu.Lock()
	host := s.hosts[id]
	s.forgetHostLocked(id)
	s.mu.Unlock()
	if host != nil {
		host.finish(proto.Msg{Type: proto.TypeHostRemoved})
	}
	s.broadcastDevices()
}

// deviceList is the devices of browser c's account with what the live connections add:
// online, who holds them (as this browser sees it), their displays, hello and vitals; proxied
// devices follow their host's latest status (proxied.go). Sorted by name, then id.
func (s *Server) deviceList(c *conn) []proto.Device {
	s.mu.Lock()
	list, records := s.store.DevicesFor(c.user)
	holders := make([]*proto.Holder, len(list))
	for i := range list {
		d := &list[i]
		if h := s.hosts[d.ID]; h != nil {
			d.Online, d.Version, d.Caps = true, h.version, h.caps
			d.Machine, d.Vitals, d.RemoteOff = h.machine, h.vitals, h.remoteOff
			holders[i] = h.holder
			if !c.ai {
				d.Terminals = h.terminals
				d.WorkspaceAccess = h.workspaceAccess
			}
			d.AI = h.aiView(d.ID, d.AI, c.ai)
		}
		d.Displays = s.displays[d.ID]
		d.Here = c.here[d.ID]
	}
	proxied, proxiedHolders := s.proxiedDevicesLocked(c, records)
	list, holders = append(list, proxied...), append(holders, proxiedHolders...)
	s.mu.Unlock()
	order := make([]int, len(list))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int {
		return cmp.Or(cmp.Compare(list[a].Name, list[b].Name), cmp.Compare(list[a].ID, list[b].ID))
	})
	sorted, sortedHolders := make([]proto.Device, len(list)), make([]*proto.Holder, len(list))
	for i, j := range order {
		sorted[i], sortedHolders[i] = list[j], holders[j]
	}
	list, holders = sorted, sortedHolders
	for i, h := range holders {
		if h != nil {
			list[i].Controller = s.controllerFor(c, h)
		}
		list[i].Terminals = slices.Clone(list[i].Terminals)
		for j := range list[i].Terminals {
			terminal := &list[i].Terminals[j]
			if name := s.store.BrowserName(c.user, terminal.Cred); name != "" {
				terminal.Name = name
			}
			terminal.Cred = ""
		}
	}
	return list
}

// aiView is AI clients on one of an online host's devices as its account sees it: the switch the
// server keeps (signed), with what the host itself allows on that device now (stopped there, or
// a switch it has not taken), and the AI sessions using the host. An AI client sees no session ids.
func (h *conn) aiView(device string, sw *proto.AiView, forAI bool) *proto.AiView {
	if sw == nil && h.aiState == "" && len(h.aiSessions) == 0 {
		return nil
	}
	// Never switched: its host lets browsers open its own device only (Store.browserMayOpen).
	v := proto.AiView{State: proto.AIOff, Browser: device == h.deviceID}
	if sw != nil {
		v = *sw
	}
	if h.aiState != "" {
		level, allowed := h.aiLevels[device]
		switch {
		case allowed:
			v.State, v.Level = proto.AIOn, level
		case v.State == proto.AIOn && h.aiState == proto.AIStopped:
			v.State = proto.AIStopped
		default:
			v.State, v.Level, v.Admin = proto.AIOff, "", false
		}
	}
	v.Sessions = make([]proto.AiSession, 0, len(h.aiSessions))
	for _, a := range h.aiSessions {
		session := proto.AiSession{ID: a.Session, Name: a.Name, Since: a.Since, Paused: a.Paused}
		if forAI {
			session.ID = ""
		}
		v.Sessions = append(v.Sessions, session)
	}
	return &v
}

// controllerFor is who holds a computer as browser c sees it (docs/session-lifecycle.md, "Who
// controls"): its own device is told by the sign-in id the host verified, never by a
// name. Only the computer's account reaches it, so the holder is always of c's account.
func (s *Server) controllerFor(c *conn, h *proto.Holder) *proto.Controller {
	return &proto.Controller{
		Device:     h.Cred != "" && h.Cred == c.holderCredential(),
		Name:       h.Name,
		Connecting: !h.Established,
	}
}

func (s *Server) broadcastDevices() {
	s.broadcastDevicesTo(nil)
}

// include, when supplied, checks each client while Server.mu is held.
func (s *Server) broadcastDevicesTo(include func(*conn) bool) {
	s.mu.Lock()
	clients := make([]*conn, 0, len(s.clients))
	for c := range s.clients {
		if include == nil || include(c) {
			clients = append(clients, c)
		}
	}
	s.mu.Unlock()
	for _, c := range clients {
		c.send(proto.Msg{Type: proto.TypeDevices, Devices: s.deviceList(c)})
	}
}
