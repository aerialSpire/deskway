package server

import (
	"errors"
	"log"
	"net/http"
	"strings"
	"unicode/utf8"
)

// The account page: the names and the password. A change to a name or a
// password asks for the current password even though the browser is signed in, so a borrowed
// unlocked browser cannot take the account over.

// me is what a browser is told about its account: the name it signs in with, the display name,
// and whether it is the admin (who manages the members, members.go).
func (s *Server) me(user, host string) map[string]any {
	me := map[string]any{"user": s.store.Name(user), "display": s.store.Display(user), "admin": s.store.IsAdmin(user)}
	me["notifications"] = s.store.notificationPrefs(user).Notifications
	me["local_mode"] = s.local != nil
	if s.local != nil {
		me["local_ca_fingerprint"] = s.local.Fingerprint()
		if guide := localGuideURL(host, s.localGuidePort, s.localMDNS.privateIPv4); guide != "" {
			me["local_guide_url"] = guide
		}
	}
	if s.mcp != nil {
		me["remote_mcp"] = s.mcp.resource
	}
	return me
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, s.meFor(r))
}

func (s *Server) meFor(r *http.Request) map[string]any {
	me := s.me(userOf(r), r.Host)
	binding := s.store.accountBinding(userOf(r), browserOf(r))
	me["account"], me["login_id"], me["epoch"] = binding.Account, binding.Login, binding.Epoch
	if origin := s.localPasswordOrigin(r); origin != "" {
		me["local_origin"] = origin
	}
	if approval := s.store.approvalForLogin(binding.Account, binding.Login); approval != nil {
		me["grant_id"] = approval.ID
	}
	return me
}

// handleAccountName changes what the account signs in with, after its password.
func (s *Server) handleAccountName(w http.ResponseWriter, r *http.Request) {
	user := userOf(r)
	var body struct {
		Name  string `json:"name"`
		Login string `json:"login"`
	}
	if !sameOriginJSON(w, r) || !decodeBody(w, r, 1024, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	var err error
	if !s.attempt(w, r, http.StatusForbidden, "wrong password", func() bool {
		err = s.store.renameWithKey(user, browserOf(r), name, body.Login)
		return !errors.Is(err, errLoginProof)
	}) {
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	log.Printf("server: account %s now signs in as %q", user, name)
	s.sendAccount(user)
	writeJSON(w, s.meFor(r))
}

// handleDisplay changes the name others see.
func (s *Server) handleDisplay(w http.ResponseWriter, r *http.Request) {
	user := userOf(r)
	var body struct {
		Display string `json:"display"`
	}
	if !decodeBody(w, r, 1024, &body) {
		return
	}
	name := strings.TrimSpace(body.Display)
	if name == "" || utf8.RuneCountInString(name) > maxDisplayName {
		http.Error(w, "invalid name", http.StatusBadRequest)
		return
	}
	if err := s.store.SetDisplay(user, name); err != nil {
		storeError(w, err)
		return
	}
	s.sendAccount(user)
	writeJSON(w, s.meFor(r))
}
