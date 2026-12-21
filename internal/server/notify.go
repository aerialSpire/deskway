package server

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"deskway/internal/proto"
)

// Notifications: when a terminal begins to need attention (TerminalStatus.Attention), each
// browser of the computer's owner hears it once, unless one of its pages is in front:
//   - a browser with a push subscription gets a web push (webpush.go), page open or not;
//   - otherwise one of its open pages gets notify and shows it.
//
// A wait counts once it has lasted waitingDelay, so a question answered at once never notifies.
// What each computer's terminals last asked is kept across its reconnects, so a reconnect says
// nothing again; the first status after the server starts only records it. A terminal notifies
// at most once per type per notifyInterval.

// waitingDelay is a variable for tests.
var waitingDelay = 5 * time.Second

const (
	notifyInterval = 30 * time.Second
	pushSenders    = 8 // web pushes sent at once
)

type notificationKey struct {
	attentionKey
	state string
}

type attentionKey struct {
	device   string
	terminal uint64
}

// onAttentionLocked takes a host's terminals from its status. Called with s.mu held.
func (s *Server) onAttentionLocked(device string, terminals []proto.TerminalStatus) {
	known, seen := s.attention[device]
	current := map[uint64]string{}
	for _, t := range terminals {
		if t.Attention != "" {
			current[t.ID] = t.Attention
		}
	}
	s.attention[device] = current
	for key, timer := range s.waits {
		if key.device == device && current[key.terminal] != proto.AttentionWaiting {
			timer.Stop()
			delete(s.waits, key)
		}
	}
	if !seen {
		return
	}
	for id, state := range current {
		before := known[id]
		// A result that turns from done to failed, or the reverse, is the same result.
		if before == state || before != "" && before != proto.AttentionWaiting && state != proto.AttentionWaiting {
			continue
		}
		key := attentionKey{device, id}
		if state != proto.AttentionWaiting {
			s.active.Go(func() { s.notify(key, state) })
			continue
		}
		var timer *time.Timer
		// Assigned under s.mu, which the callback takes first.
		timer = time.AfterFunc(waitingDelay, func() {
			s.mu.Lock()
			due := s.waits[key] == timer && s.attention[key.device][key.terminal] == proto.AttentionWaiting
			if s.waits[key] == timer {
				delete(s.waits, key)
			}
			s.mu.Unlock()
			if due {
				s.notify(key, proto.AttentionWaiting)
			}
		})
		s.waits[key] = timer
	}
}

// forgetWaitsLocked drops a computer's pending waits when its socket goes. What its terminals
// asked stays known for its return.
func (s *Server) forgetWaitsLocked(device string) {
	for key, timer := range s.waits {
		if key.device == device {
			timer.Stop()
			delete(s.waits, key)
		}
	}
}

type pushTarget struct {
	browser string
	sub     PushSubscription
}

// notify tells every browser of the computer's owner, as described above.
func (s *Server) notify(key attentionKey, state string) {
	owner, _ := s.store.DeviceOwner(key.device)
	prefs := s.store.notificationPrefs(owner)
	if owner == "" || s.ctx.Err() != nil || !prefs.Notifications || prefs.Muted[state] {
		return
	}
	subscriptions := s.store.pushSubscriptions(owner)
	s.mu.Lock()
	host := s.hosts[key.device]
	event := notificationKey{key, state}
	if host == nil || time.Since(s.notified[event]) < notifyInterval {
		s.mu.Unlock()
		return
	}
	s.notified[event] = time.Now()
	msg := proto.Msg{Type: proto.TypeNotify, Device: key.device, Terminal: key.terminal, State: state, Count: s.attentionCountLocked(owner)}
	for _, t := range host.terminals {
		if t.ID == key.terminal {
			msg.Number = t.Number
		}
	}
	front, page := map[string]bool{}, map[string]*conn{}
	for c := range s.clients {
		if c.user != owner || c.ai {
			continue
		}
		front[c.browser] = front[c.browser] || c.visible
		page[c.browser] = c
	}
	var targets []pushTarget
	for browser, sub := range subscriptions {
		if !front[browser] {
			targets = append(targets, pushTarget{browser, sub})
		}
	}
	// One page per browser shows it: several would each sound.
	for browser, c := range page {
		if _, pushes := subscriptions[browser]; !pushes && !front[browser] {
			c.send(msg)
		}
	}
	s.mu.Unlock()
	s.sendWebhook(owner, msg)
	if len(targets) == 0 {
		return
	}
	payload, _ := json.Marshal(msg)
	vapid, err := s.store.vapidKey()
	if err != nil {
		log.Printf("server: push key: %v", err)
		return
	}
	topic := pushTopic(key.device, key.terminal)
	for _, target := range targets {
		s.active.Go(func() {
			s.pushSlots <- struct{}{}
			defer func() { <-s.pushSlots }()
			ctx, cancel := context.WithTimeout(s.ctx, 15*time.Second)
			defer cancel()
			err := s.pushSend(ctx, vapid, target.sub, payload, topic)
			if errors.Is(err, errGone) {
				if err := s.store.dropPush(target.browser, target.sub.Endpoint); err != nil {
					log.Printf("server: drop push subscription: %v", err)
				}
			} else if err != nil {
				log.Printf("server: push to %.8s: %v", target.browser, err)
			}
		})
	}
}

// attentionCountLocked counts the terminals of an account's online computers that need attention.
func (s *Server) attentionCountLocked(owner string) int {
	count := 0
	for id, host := range s.hosts {
		if o, _ := s.store.DeviceOwner(id); o != owner {
			continue
		}
		for _, t := range host.terminals {
			if t.Attention != "" {
				count++
			}
		}
	}
	return count
}

// The page's side: GET /api/push (the key to subscribe with, and whether this browser has),
// PUT /api/push (subscribe) and DELETE /api/push.

func (s *Server) handlePush(w http.ResponseWriter, r *http.Request) {
	user, browser := userOf(r), browserOf(r)
	switch r.Method {
	case http.MethodGet:
		key, err := s.store.vapidKey()
		if err != nil {
			storeError(w, err)
			return
		}
		sub := s.store.pushOf(browser)
		writeJSON(w, map[string]any{"key": vapidPublic(key), "endpoint": endpointOf(sub)})
	case http.MethodPut:
		if !sameOriginJSON(w, r) {
			return
		}
		var sub PushSubscription
		if !decodeBody(w, r, 8192, &sub) {
			return
		}
		scheme := "http"
		if isHTTPS(r) {
			scheme = "https"
		}
		sub.Origin = scheme + "://" + r.Host
		if !sub.valid() {
			http.Error(w, "invalid subscription", http.StatusBadRequest)
			return
		}
		if err := s.store.setPush(user, browser, &sub); err != nil {
			storeError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case http.MethodDelete:
		// A cross-site DELETE needs a CORS preflight, which this server never approves.
		if err := s.store.setPush(user, browser, nil); err != nil {
			storeError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func endpointOf(sub *PushSubscription) string {
	if sub == nil {
		return ""
	}
	return sub.Endpoint
}
