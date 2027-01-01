package server

import (
	"net/http"
	"time"

	"deskway/internal/proto"
)

func (s *Server) handleKeyApproval(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID       string           `json:"id"`
		Allow    bool             `json:"allow"`
		Approval proto.AIApproval `json:"approval"`
		grantChanges
	}
	if !sameOriginJSON(w, r) || !decodeBody(w, r, 32<<10, &body) {
		return
	}
	account := userOf(r)
	var err error
	if body.Allow {
		err = s.store.approveKeyClient(account, browserOf(r), body.ID, body.Approval, body.grantChanges, time.Now())
	} else {
		err = s.store.rejectKeyClient(account, browserOf(r), body.ID)
	}
	if err != nil {
		storeError(w, err)
		return
	}
	s.sendApprovals(account)
	s.pushKeyState(account)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeviceRemoval(w http.ResponseWriter, r *http.Request) {
	account, id := userOf(r), r.PathValue("id")
	if s.store.BrowserRole(id) == proto.RoleAI {
		var changes grantChanges
		if !sameOriginJSON(w, r) || !decodeBody(w, r, 32<<10, &changes) {
			return
		}
		profiles, grant, err := s.store.removeKeyClient(account, browserOf(r), id, changes)
		if err != nil {
			storeError(w, err)
			return
		}
		s.pushHostRevocation(account, nil, []string{grant}, nil)
		s.dropBrowsers(map[string]bool{id: true}, profiles)
	} else {
		ended, err := s.store.revokeLogin(account, id)
		if err != nil {
			storeError(w, err)
			return
		}
		if !ended {
			storeError(w, errNoBrowser)
			return
		}
		s.endControllerLogin(account, id)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleSwitchPlan(w http.ResponseWriter, r *http.Request) {
	plan, err := s.store.keySwitchPlan(userOf(r), r.PathValue("id"))
	if err != nil {
		storeError(w, err)
		return
	}
	s.mu.Lock()
	if online := s.hosts[plan.host]; online != nil {
		plan.Resume = online.aiResume
	}
	s.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, plan)
}

func (s *Server) handleKeySwitch(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Switch proto.KeyUpdate   `json:"switch"`
		Grants []proto.KeyUpdate `json:"grants"`
	}
	if !sameOriginJSON(w, r) || !decodeBody(w, r, 32<<10, &body) {
		return
	}
	account, device := userOf(r), r.PathValue("id")
	host, _ := s.store.HostOf(account, device)
	was := s.store.browserMayOpen(account, device)
	if err := s.store.setKeySwitch(account, browserOf(r), device, body.Grants, body.Switch); err != nil {
		storeError(w, err)
		return
	}
	s.browserSwitched(host, device, was, body.Switch.Browser)
	s.pushKeyState(account)
	s.broadcastDevices()
	w.WriteHeader(http.StatusNoContent)
}
