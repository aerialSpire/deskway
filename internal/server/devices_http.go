package server

import (
	"log"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"deskway/internal/proto"
)

// The account's devices from a browser (docs/devices.md): renaming any of them, taking a host
// off the account or turning a proxied device off, turning discovered proxied devices on, one by
// one or by a rule, and linking two entries of one physical device. Switches are in
// keygrants_http.go.

// handleDeviceRename renames a host or a proxied device the account owns. The new name shows
// everywhere at once.
func (s *Server) handleDeviceRename(w http.ResponseWriter, r *http.Request) {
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
	if err := s.store.RenameDevice(userOf(r), r.PathValue("id"), name); err != nil {
		storeError(w, err)
		return
	}
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}

// handleDeviceEnable turns on a proxied device an online host of the account reports. It may
// then be opened once a signed switch lets browsers or AI clients in; turning it on grants
// nothing by itself.
func (s *Server) handleDeviceEnable(w http.ResponseWriter, r *http.Request) {
	user, id := userOf(r), r.PathValue("id")
	host, live := s.proxiedFromHost(user, id)
	if live == nil {
		storeError(w, errNoDevice)
		return
	}
	if err := s.store.EnableProxied(user, host, *live); err != nil {
		storeError(w, err)
		return
	}
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}

// handleAutoEnable sets which newly discovered devices of a host are turned on by themselves,
// by form; an empty list: none. It applies to what the host reports now as well.
func (s *Server) handleAutoEnable(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Forms []string `json:"forms"`
	}
	if !decodeBody(w, r, 1024, &body) {
		return
	}
	slices.Sort(body.Forms)
	forms := slices.Compact(body.Forms)
	if slices.ContainsFunc(forms, func(form string) bool { return !validProxiedForm(form) }) {
		http.Error(w, "invalid forms", http.StatusBadRequest)
		return
	}
	id := r.PathValue("id")
	err := s.store.SetAutoEnable(userOf(r), id, forms)
	if err == nil {
		err = s.autoEnable(id)
	}
	if err != nil {
		storeError(w, err)
		return
	}
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}

// autoEnable applies a host's rule to the devices it reports now.
func (s *Server) autoEnable(host string) error {
	s.mu.Lock()
	var report []proto.ProxiedDevice
	if h := s.hosts[host]; h != nil {
		report = h.proxied
	}
	s.mu.Unlock()
	return s.store.autoEnable(host, report)
}

// handleDeviceRemove takes a host off the account (its token stops working, its connection
// closes, it disappears from every list; the program on it is not touched), or turns a proxied
// device off, with the signed switch that lets nobody in (body {"switch": update}) while its
// switch still lets someone in; its host may still report it.
func (s *Server) handleDeviceRemove(w http.ResponseWriter, r *http.Request) {
	user, id := userOf(r), r.PathValue("id")
	host, ok := s.store.HostOf(user, id)
	if !ok {
		storeError(w, errNoDevice)
		return
	}
	if host != id {
		var body struct {
			Switch *proto.KeyUpdate `json:"switch"`
		}
		if r.ContentLength != 0 && !decodeBody(w, r, 32<<10, &body) {
			return
		}
		if err := s.store.DisableProxied(user, browserOf(r), id, body.Switch); err != nil {
			storeError(w, err)
			return
		}
		log.Printf("server: %s turned off device %.8s of %.8s", user, id, host)
		s.forgetPreviews(id)
		s.pushKeyState(user)
		s.syncLinkedUse(user)
		s.broadcastDevices()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if _, err := s.store.RemoveDevice(user, id); err != nil {
		storeError(w, err)
		return
	}
	log.Printf("server: %s removed computer %.8s", user, id)
	s.dropComputer(id)
	s.syncLinkedUse(user)
	w.WriteHeader(http.StatusNoContent)
}

// handleDeviceLink links two of the account's devices as one physical device, preferring the
// one in the path (PUT, body {"other": id, "auto": bool}), or unlinks it (DELETE).
func (s *Server) handleDeviceLink(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Other string `json:"other"`
		Auto  bool   `json:"auto"`
	}
	if r.Method == http.MethodPut {
		if !decodeBody(w, r, 1024, &body) {
			return
		}
		if body.Other == "" {
			http.Error(w, "missing other", http.StatusBadRequest)
			return
		}
	}
	user, id := userOf(r), r.PathValue("id")
	if err := s.store.LinkDevices(user, id, body.Other, body.Auto); err != nil {
		storeError(w, err)
		return
	}
	s.syncLinkedUse(user)
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}
