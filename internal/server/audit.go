package server

import (
	"encoding/json"
	"strings"

	"deskway/internal/proto"
)

// A computer's record of what AI clients did there, read by its account's browsers
// (docs/security.md, "AI clients at the computer"): a page asks for a page of calls
// (auditreq, with its query), the server asks the computer on behalf of that socket, and the
// computer's answer (audit) goes back to it. Read only; an AI client's login may not ask
// (aiMay).

const (
	auditQueryBytes = 4 << 10
	auditPageBytes  = 1 << 20
)

// onAuditReq asks the host of `device` for a page of its calls, for browser c. The record
// is the host's; for a device it proxies, only the calls for that device.
func (s *Server) onAuditReq(c *conn, device, request string, query []byte) {
	if len(request) > 64 || len(query) == 0 || len(query) > auditQueryBytes {
		return
	}
	host, ok := s.store.HostOf(c.user, device)
	if !ok {
		return
	}
	if host != device {
		var q map[string]json.RawMessage
		if json.Unmarshal(query, &q) != nil {
			return
		}
		q["target"], _ = json.Marshal(device)
		query, _ = json.Marshal(q)
	}
	if h := s.hostOf(host); h != nil {
		// Only the server supplies the routing prefix. The host echoes the whole probe.
		probe := c.probe
		if request != "" {
			probe += ":" + request
		}
		h.send(proto.Msg{Type: proto.TypeAuditReq, Probe: probe, Query: query})
	}
}

// onAudit passes a computer's page to the browser that asked.
func (s *Server) onAudit(h *conn, m proto.Msg) {
	if m.Probe == "" || len(m.Page) == 0 || len(m.Page) > auditPageBytes {
		return
	}
	probe, request, _ := strings.Cut(m.Probe, ":")
	s.mu.Lock()
	var asked *conn
	for c := range s.clients {
		if probe != "" && c.probe == probe {
			asked = c
		}
	}
	s.mu.Unlock()
	if asked == nil || asked.ai || !s.store.CanAccess(asked.user, h.deviceID) {
		return
	}
	asked.send(proto.Msg{Type: proto.TypeAudit, Device: h.deviceID, Probe: request, Page: m.Page})
}
