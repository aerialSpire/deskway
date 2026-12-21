package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"

	"deskway/internal/proto"
)

type notificationPreferences struct {
	Notifications bool            `json:"notifications,omitempty"`
	Muted         map[string]bool `json:"muted_notifications,omitempty"`
}

type webhookConfig struct {
	URL    string
	Format string
}

func validEndpoint(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && len(raw) <= 4096 && u.Scheme == "https" && u.Hostname() != "" && !strings.HasSuffix(strings.ToLower(u.Hostname()), ".invalid") && u.User == nil && u.Fragment == "" && (u.Port() == "" || u.Port() == "443")
}

func (s *Store) webhook(user string) *webhookConfig {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.Users[user]; u != nil {
		return u.Webhook
	}
	return nil
}

func (s *Server) handleNotifications(w http.ResponseWriter, r *http.Request) {
	user, browser := userOf(r), browserOf(r)
	var in struct {
		Action, URL, Format, Event string
		Local                      bool
	}
	if r.Method == http.MethodGet {
		in.Action = "read"
	} else if !sameOriginJSON(w, r) || !decodeBody(w, r, 8192, &in) {
		return
	}
	current := s.store.webhook(user)
	hook := current
	switch in.Action {
	case "read":
	case "mute", "unmute":
		if !proto.ValidAttention(in.Event) {
			http.Error(w, "invalid notification type", http.StatusBadRequest)
			return
		}
		if err := s.store.setNotifications(user, browser, in.Event, in.Action == "unmute"); err != nil {
			storeError(w, err)
			return
		}
	case "enable", "disable":
		on := in.Action == "enable"
		if on && !in.Local && hook == nil && len(s.store.pushSubscriptions(user)) == 0 {
			writeJSON(w, map[string]bool{"needsChannel": true})
			return
		}
		if err := s.store.setNotifications(user, browser, "", on); err != nil {
			storeError(w, err)
			return
		}
	case "webhook", "format", "clear":
		if in.Action != "clear" {
			if in.Action == "format" {
				if hook == nil {
					http.Error(w, "no webhook configured", http.StatusConflict)
					return
				}
				in.URL = hook.URL
			}
			if !validEndpoint(in.URL) || (in.Format != "json" && in.Format != "text") {
				http.Error(w, "invalid webhook", 400)
				return
			}
			hook = &webhookConfig{in.URL, in.Format}
		} else {
			hook = nil
		}
		if err := s.store.setWebhook(user, browser, current, hook); err != nil {
			storeError(w, err)
			return
		}
	case "test-webhook", "test-push":
		ok := false
		if in.Action == "test-webhook" && hook != nil {
			ok = hook.send(r.Context(), s.webhookClient, notification{Event: "test", Text: "Deskway · Test"})
		}
		if in.Action == "test-push" {
			if sub := s.store.pushOf(browser); sub != nil {
				key, err := s.store.vapidKey()
				if err != nil {
					storeError(w, err)
					return
				}
				ok = s.pushSend(r.Context(), key, *sub, []byte(`{"type":"notify","state":"test"}`), "test") == nil
			}
		}
		if !ok {
			http.Error(w, "delivery failed", 502)
			return
		}
		writeJSON(w, true)
		return
	default:
		http.Error(w, "invalid action", 400)
		return
	}
	prefs := s.store.notificationPrefs(user)
	reply := map[string]any{"enabled": prefs.Notifications, "muted": prefs.Muted, "push": s.store.pushOf(browser) != nil}
	if hook != nil {
		reply["format"] = hook.Format
	}
	writeJSON(w, reply)
}

func (s *Store) notificationPrefs(user string) notificationPreferences {
	s.mu.Lock()
	defer s.mu.Unlock()
	if u := s.Users[user]; u != nil {
		return u.notificationPreferences
	}
	return notificationPreferences{}
}

func (s *Store) setNotifications(user, browser, event string, on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.liveControllerLocked(user, browser) || s.Users[user] == nil {
		return errNoBrowser
	}
	u := *s.Users[user]
	if event == "" {
		u.Notifications = on
	} else {
		muted := make(map[string]bool)
		maps.Copy(muted, u.Muted)
		muted[event] = !on
		u.Muted = muted
	}
	return s.commitLocked(func() { s.Users[user] = &u })
}

func (s *Store) setWebhook(user, browser string, current, hook *webhookConfig) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.liveControllerLocked(user, browser) || s.Users[user] == nil {
		return errNoBrowser
	}
	u := *s.Users[user]
	if u.Webhook != current {
		return errStale
	}
	u.Webhook = hook
	return s.commitLocked(func() { s.Users[user] = &u })
}

type notification struct {
	Event    string `json:"event"`
	Terminal uint64 `json:"terminal,omitempty"`
	Text     string `json:"text"`
}

func (s *Server) sendWebhook(owner string, msg proto.Msg) {
	hook := s.store.webhook(owner)
	if hook == nil {
		return
	}
	event := notification{msg.State, msg.Number, fmt.Sprintf("Deskway · #%d · %s", msg.Number, msg.State)}
	select {
	case s.webhookSlots <- struct{}{}:
		s.active.Go(func() {
			defer func() { <-s.webhookSlots }()
			hook.send(s.ctx, s.webhookClient, event)
		})
	default:
	}
}

// Check the actual dial address after DNS resolution. Do not follow redirects
// or forward credentials through a proxy supplied by the environment.
func checkNotificationAddress(network, address string, _ syscall.RawConn) error {
	addr, err := netip.ParseAddrPort(address)
	ip := addr.Addr().Unmap()
	if err != nil || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.Zone() != "" ||
		netip.MustParsePrefix("100.64.0.0/10").Contains(ip) || netip.MustParsePrefix("64:ff9b::/96").Contains(ip) {
		return fmt.Errorf("non-public webhook address")
	}
	return nil
}

var webhookClient = &http.Client{
	Timeout:       8 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport:     &http.Transport{DialContext: (&net.Dialer{Control: checkNotificationAddress}).DialContext, DisableKeepAlives: true},
}

func (hook *webhookConfig) send(ctx context.Context, client *http.Client, event notification) bool {
	var payload any = event
	if hook.Format == "text" {
		payload = map[string]any{"msg_type": "text", "content": map[string]string{"text": event.Text}}
	}
	body, _ := json.Marshal(payload)
	req, e := http.NewRequestWithContext(ctx, http.MethodPost, hook.URL, bytes.NewReader(body))
	if e != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return false
	}
	if hook.Format == "text" {
		var result struct {
			Code       int
			StatusCode int
			ErrCode    int
		}
		_ = json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&result)
		return result.Code == 0 && result.StatusCode == 0 && result.ErrCode == 0
	}
	return true
}
