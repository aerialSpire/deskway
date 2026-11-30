package server

import (
	"net/http"
	"strings"
	"time"
	"unicode"
)

type mcpProgress struct {
	Name         string `json:"name"`
	Callback     string `json:"callback"`
	Loopback     bool   `json:"loopback"`
	Stage        string `json:"stage"`
	Error        string `json:"error,omitempty"`
	ClientAgent  string `json:"client_agent,omitempty"`
	Started      int64  `json:"started"`
	Updated      int64  `json:"updated"`
	CodeUntil    int64  `json:"code_until,omitempty"`
	RequestUntil int64  `json:"request_until,omitempty"`
	profile      string
	attempt      uint64
}

func (s *Server) handleAIRemote(w http.ResponseWriter, r *http.Request) {
	var progress *mcpProgress
	if s.mcp != nil {
		progress = s.mcp.readProgress(userOf(r), time.Now())
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]*mcpProgress{"progress": progress})
}

func (m *remoteMCP) readProgress(user string, now time.Time) *mcpProgress {
	m.mu.Lock()
	defer m.mu.Unlock()
	p := m.progress[user]
	if p == nil {
		return nil
	}
	result := *p
	switch {
	case p.Stage == "approved" && now.Unix() >= p.CodeUntil:
		result.Stage = "code_expired"
	case p.Stage == "waiting_approval" && now.Unix() >= p.RequestUntil:
		result.Stage = "request_expired"
	}
	return &result
}

// approvalProgress is called under mu. An older request cannot replace a newer attempt.
func (m *remoteMCP) approvalProgress(user string, a *mcpAuthorization, stage, code, profile string, now time.Time) {
	if user == "" {
		return
	}
	p := m.progress[user]
	if p != nil && p.attempt > a.attempt {
		return
	}
	if p == nil || p.attempt != a.attempt {
		if p != nil && p.profile != "" {
			delete(m.progressByProfile, p.profile)
		}
		p = &mcpProgress{Name: a.Name, Callback: a.Callback, Loopback: a.Loopback,
			Started: a.Expires.Add(-mcpRequestTTL).Unix(), RequestUntil: a.Expires.Unix(), attempt: a.attempt}
		m.progress[user] = p
	}
	if p.Stage == "cancelled" || p.profile != "" || (p.Stage == stage && p.Error == code) {
		return
	}
	p.Stage, p.Error, p.Updated = stage, code, now.Unix()
	if stage == "approved" {
		p.CodeUntil, p.profile = now.Add(mcpCodeTTL).Unix(), profile
		m.progressByProfile[profile] = p
	}
}

func (m *remoteMCP) tokenProgress(profile, agent string, invalid bool, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p := m.progressByProfile[profile]
	if p == nil || p.Stage != "approved" {
		return
	}
	p.Updated = now.Unix()
	if invalid {
		p.Error = "invalid_grant"
		return
	}
	p.Stage, p.Error, p.ClientAgent = "token_issued", "", mcpClientAgent(agent)
}

func (m *remoteMCP) connectProgress(profile string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if p := m.progressByProfile[profile]; p != nil && p.Stage == "token_issued" {
		p.Stage, p.Updated = "connected", time.Now().Unix()
	}
}

func mcpClientAgent(agent string) string {
	agent = strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return ' '
		}
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, agent)
	chars := []rune(strings.Join(strings.Fields(agent), " "))
	return strings.TrimSpace(string(chars[:min(len(chars), 120)]))
}
