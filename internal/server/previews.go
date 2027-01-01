package server

import (
	"slices"
	"time"

	"deskway/internal/proto"
)

// Previews and vitals for the overview, kept in memory only.

// preview is the latest thumbnail of one display, and when it arrived.
type preview struct {
	data string
	at   time.Time
}

const previewMaxAge = 30 * time.Second

// anyWatcherLocked reports whether a user who may see the device has the overview open.
func (s *Server) anyWatcherLocked(device string) bool {
	for c := range s.clients {
		if c.watching && s.store.CanAccess(c.user, device) {
			return true
		}
	}
	return false
}

// syncThumbs gives a browser that just opened the overview its cached previews and asks for
// a refresh. The same request goes to a host that sends its hello while someone is watching.
func (s *Server) syncThumbs(viewer *conn) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for device, screens := range s.previews {
		if !s.store.browserMayOpen(viewer.user, device) {
			continue
		}
		for screen, p := range screens {
			viewer.send(proto.Msg{Type: proto.TypeThumb, Device: device, Data: p.data, Screen: screen})
		}
	}
	now := time.Now()
	for _, host := range s.hosts {
		s.requestPreviewLocked(host, now)
	}
}

// The request is shared by previews and vitals, including hosts with no previews.
func (s *Server) requestPreviewLocked(host *conn, now time.Time) {
	id := host.deviceID
	if now.Sub(s.asked[id]) < previewMaxAge {
		return
	}
	fresh := len(s.previews[id]) > 0
	for _, p := range s.previews[id] {
		fresh = fresh && now.Sub(p.at) < previewMaxAge
	}
	if !fresh {
		s.askPreviewLocked(host, now)
	}
}

// askPreviewLocked asks for what the overview shows, however lately it was asked: browsers may just
// have been let in.
func (s *Server) askPreviewLocked(host *conn, now time.Time) {
	if host.version == 0 || host.remoteOff || !s.anyWatcherLocked(host.deviceID) {
		return
	}
	s.asked[host.deviceID] = now
	host.vitalsRequested = slices.Contains(host.caps, proto.CapVitals)
	host.send(proto.Msg{Type: proto.TypeThumbs, On: true, Vitals: host.vitalsRequested})
}

func (s *Server) onVitals(host *conn, m proto.Msg) {
	if m.CPU != nil && !(0 <= *m.CPU && *m.CPU <= 100) ||
		m.Memory == nil || !validUsage(*m.Memory) || *m.Memory.Total == 0 ||
		m.Disks == nil || *m.Disks == nil {
		return
	}
	for _, disk := range *m.Disks {
		if disk.Name == "" || !validUsage(disk.Usage) {
			return
		}
	}
	s.mu.Lock()
	if s.hosts[host.deviceID] != host || !host.vitalsRequested || !slices.Contains(host.caps, proto.CapVitals) {
		s.mu.Unlock()
		return
	}
	host.vitalsRequested = false
	host.vitals = &proto.Vitals{CPU: m.CPU, Memory: *m.Memory, Disks: *m.Disks}
	s.mu.Unlock()
	s.broadcastDevicesTo(func(c *conn) bool {
		return c.watching && s.store.CanAccess(c.user, host.deviceID)
	})
}

func validUsage(usage proto.Usage) bool {
	return usage.Used != nil && usage.Total != nil && *usage.Used <= *usage.Total
}

// forwardThumb relays a preview to whoever is looking and keeps the latest in memory (never on disk).
// proxied names a device the host proxies whose screen it is; empty: the host's own.
func (s *Server) forwardThumb(host *conn, proxied, data, screen string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hosts[host.deviceID] != host || host.remoteOff {
		return
	}
	device := host.deviceID
	if proxied != "" {
		// Only a device this host reports.
		if host.proxiedByID(proxied) == nil {
			return
		}
		device = proxied
	}
	// One taken before its switch closed is not kept either.
	if owner, _ := s.store.HostOwner(host.deviceID); !s.store.browserMayOpen(owner, device) {
		return
	}
	if s.previews[device] == nil {
		s.previews[device] = map[string]preview{}
	}
	if len(s.previews[device]) < 16 {
		s.previews[device][screen] = preview{data, time.Now()}
	}
	for c := range s.clients {
		if c.watching && s.store.browserMayOpen(c.user, device) {
			c.send(proto.Msg{Type: proto.TypeThumb, Device: device, Data: data, Screen: screen})
		}
	}
}
