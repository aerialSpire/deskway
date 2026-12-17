package server

import (
	"deskway/internal/proto"
	"log"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"
)

// Computers: enrolling with the account password or an admin link, leaving with their own token, and what their
// owner changes from a browser. Every browser of an account sees the list of its computers
// (deviceList), sent again on every change (broadcastDevices).

// maxComputersPerUser is how many computers an account may have, waiting ones included
// (docs/accounts.md, Limits). An enrollment beyond it is refused with 403, which the host
// tells as such.
const maxComputersPerUser = 10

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

// handleComputerRename renames a computer the account owns. The new name shows everywhere at once.
func (s *Server) handleComputerRename(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, 1024, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || utf8.RuneCountInString(name) > maxDeviceName {
		http.Error(w, "invalid name", http.StatusBadRequest)
		return
	}
	found, err := s.store.RenameDevice(userOf(r), r.PathValue("id"), name)
	if !found {
		http.Error(w, "no such computer", http.StatusNotFound)
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}

// handleComputerRemove takes a computer off the account: its token stops working, its
// connection closes, and it disappears from every list. The program on it is not touched.
func (s *Server) handleComputerRemove(w http.ResponseWriter, r *http.Request) {
	user := userOf(r)
	id := r.PathValue("id")
	found, err := s.store.RemoveDevice(user, id)
	if !found {
		http.Error(w, "no such computer", http.StatusNotFound)
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	log.Printf("server: %s removed computer %.8s", user, id)
	s.dropComputer(id)
	w.WriteHeader(http.StatusNoContent)
}

// forgetHostLocked drops what the server knows about a computer only while it is connected.
func (s *Server) forgetHostLocked(id string) {
	delete(s.hosts, id)
	delete(s.displays, id)
	s.clearPreviewsLocked(id)
	s.forgetWaitsLocked(id)
}

func (s *Server) clearPreviewsLocked(id string) {
	delete(s.previews, id)
	delete(s.asked, id)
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

// deviceList is the computers of browser c's account with what the live connections add:
// online, who holds them (as this browser sees it), their displays, hello and vitals.
func (s *Server) deviceList(c *conn) []proto.Device {
	s.mu.Lock()
	list := s.store.DevicesFor(c.user)
	holders := make([]*proto.Holder, len(list))
	for i := range list {
		d := &list[i]
		if h := s.hosts[d.ID]; h != nil {
			d.Online, d.Version, d.Caps = true, h.version, h.caps
			d.Machine, d.Vitals = h.machine, h.vitals
			holders[i] = h.holder
			if !c.ai {
				d.Terminals = h.terminals
				d.WorkspaceAccess = h.workspaceAccess
			}
			d.AI = aiView(d.AI, h.aiState, h.aiSessions)
		}
		d.Displays = s.displays[d.ID]
		d.Here = c.here[d.ID]
	}
	s.mu.Unlock()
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

// aiView is AI clients on an online computer as its account sees it: the switch the server
// keeps (signed), with what the computer itself says it allows now (stopped there, or a switch
// it has not taken) and the AI devices using it alongside the desk controller.
func aiView(sw *proto.AiView, state string, holders []proto.Holder) *proto.AiView {
	if sw == nil && state == "" && len(holders) == 0 {
		return nil
	}
	v := proto.AiView{State: proto.AIOff}
	if sw != nil {
		v = *sw
	}
	if state != "" {
		v.State = state
	}
	v.Sessions = make([]proto.AiSession, 0, len(holders))
	for _, h := range holders {
		v.Sessions = append(v.Sessions, proto.AiSession{Name: h.Name, Since: h.Since})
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
