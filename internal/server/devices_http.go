package server

import (
	"log"
	"net/http"
	"strings"
	"unicode/utf8"
)

// The account's devices from a browser (docs/devices.md): renaming any of them, taking a host
// off the account or turning a proxied device off, turning a discovered proxied device on, and
// linking two entries of one physical device. Switches are in keygrants_http.go.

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
	found, err := s.store.RenameDevice(userOf(r), r.PathValue("id"), name)
	if !found {
		http.Error(w, "no such device", http.StatusNotFound)
		return
	}
	if err != nil {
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
		http.Error(w, "no such device", http.StatusNotFound)
		return
	}
	if err := s.store.EnableProxied(user, host, *live); err != nil {
		storeError(w, err)
		return
	}
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}

// handleDeviceRemove takes a host off the account (its token stops working, its connection
// closes, it disappears from every list; the program on it is not touched), or turns a proxied
// device off (its record, switch and link go; its host may still report it).
func (s *Server) handleDeviceRemove(w http.ResponseWriter, r *http.Request) {
	user, id := userOf(r), r.PathValue("id")
	if host, err := s.store.DisableProxied(user, id); err == nil {
		log.Printf("server: %s turned off device %.8s of %.8s", user, id, host)
		s.broadcastDevices()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	found, err := s.store.RemoveDevice(user, id)
	if !found {
		http.Error(w, "no such device", http.StatusNotFound)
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

// handleDeviceLink links two of the account's devices as one physical device (PUT, body
// {"other": id}) or unlinks one (DELETE).
func (s *Server) handleDeviceLink(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Other string `json:"other"`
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
	if err := s.store.LinkDevices(userOf(r), r.PathValue("id"), body.Other); err != nil {
		storeError(w, err)
		return
	}
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}
