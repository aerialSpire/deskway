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
//   - otherwise its open pages get notify and show it themselves.
// A wait counts once it has lasted waitingDelay, so a question answered at once never notifies.

// waitingDelay is a variable for tests.
var waitingDelay = 5 * time.Second

type attentionKey struct {
	device   string
	terminal uint64
}

// onAttention compares a host's new terminals with the previous ones. Called with s.mu held.
func (s *Server) onAttentionLocked(device string, before, after []proto.TerminalStatus) {
	was := map[uint64]string{}
	for _, t := range before {
		was[t.ID] = t.Attention
	}
	for _, t := range after {
		if t.Attention == "" || was[t.ID] == t.Attention {
			continue
		}
		key := attentionKey{device, t.ID}
		if timer := s.waits[key]; timer != nil {
			timer.Stop()
			delete(s.waits, key)
		}
		if t.Attention != proto.AttentionWaiting {
			go s.notify(key, t.Attention)
			continue
		}
		s.waits[key] = time.AfterFunc(waitingDelay, func() {
			s.mu.Lock()
			current := s.waits[key] != nil && s.attentionLocked(key) == proto.AttentionWaiting
			delete(s.waits, key)
			s.mu.Unlock()
			if current {
				s.notify(key, proto.AttentionWaiting)
			}
		})
	}
}

// attentionLocked is a terminal's attention in its computer's latest status.
func (s *Server) attentionLocked(key attentionKey) string {
	if host := s.hosts[key.device]; host != nil {
		for _, t := range host.terminals {
			if t.ID == key.terminal {
				return t.Attention
			}
		}
	}
	return ""
}

// forgetWaitsLocked drops a computer's pending waits when its socket goes.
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
	if owner == "" {
		return
	}
	subscriptions := s.store.pushSubscriptions(owner)
	s.mu.Lock()
	host := s.hosts[key.device]
	if host == nil {
		s.mu.Unlock()
		return
	}
	msg := proto.Msg{Type: proto.TypeNotify, Device: key.device, Terminal: key.terminal, State: state, Count: s.attentionCountLocked(owner)}
	for _, t := range host.terminals {
		if t.ID == key.terminal {
			msg.Number = t.Number
		}
	}
	front, pages := map[string]bool{}, map[string][]*conn{}
	for c := range s.clients {
		if c.user != owner || c.ai {
			continue
		}
		front[c.browser] = front[c.browser] || c.visible
		pages[c.browser] = append(pages[c.browser], c)
	}
	var targets []pushTarget
	for browser, sub := range subscriptions {
		if !front[browser] {
			targets = append(targets, pushTarget{browser, sub})
		}
	}
	for browser, conns := range pages {
		if _, pushes := subscriptions[browser]; pushes || front[browser] {
			continue
		}
		for _, c := range conns {
			c.send(msg)
		}
	}
	s.mu.Unlock()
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

// The store's side: one subscription per browser, gone with the browser.

func (s *Store) setPush(user, browser string, sub *PushSubscription) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[browser]
	if b == nil || b.Owner != user {
		return errors.New("no such browser")
	}
	return s.commitLocked(func() { b.Push = sub })
}

func (s *Store) pushOf(browser string) *PushSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	if b := s.Browsers[browser]; b != nil {
		return b.Push
	}
	return nil
}

func (s *Store) pushSubscriptions(owner string) map[string]PushSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string]PushSubscription{}
	for id, b := range s.Browsers {
		if b.Owner == owner && b.Push != nil && b.Role == "" {
			out[id] = *b.Push
		}
	}
	return out
}

// dropPush forgets a subscription the push service no longer knows, unless the browser has
// subscribed again meanwhile.
func (s *Store) dropPush(browser, endpoint string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[browser]
	if b == nil || b.Push == nil || b.Push.Endpoint != endpoint {
		return nil
	}
	return s.commitLocked(func() { b.Push = nil })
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
