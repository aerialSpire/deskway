package server

import (
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"net/http"
	"sync"
	"testing"
	"time"

	"deskway/internal/proto"
)

// Notifications: which browser hears that a terminal needs attention, and how.

func attentionStatus(attention map[uint64]string) proto.Msg {
	m := proto.Msg{Type: proto.TypeStatus}
	for id := uint64(1); id <= 3; id++ {
		m.Terminals = append(m.Terminals, proto.TerminalStatus{ID: id, Number: id + 10, Since: 1, Name: "Phone", Attention: attention[id]})
	}
	return m
}

type pushRecord struct {
	mu   sync.Mutex
	sent []proto.Msg
}

func (r *pushRecord) seam(_ context.Context, _ *ecdsa.PrivateKey, _ PushSubscription, payload []byte, _ string) error {
	var m proto.Msg
	_ = json.Unmarshal(payload, &m)
	r.mu.Lock()
	r.sent = append(r.sent, m)
	r.mu.Unlock()
	return nil
}

func (r *pushRecord) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.sent)
}

// waitVisible waits until the server has read that n pages are in front. A page says so on its own
// socket, so a host status sent right after could otherwise be handled first.
func waitVisible(t *testing.T, s *Server, n int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		s.mu.Lock()
		visible := 0
		for c := range s.clients {
			if c.visible {
				visible++
			}
		}
		s.mu.Unlock()
		if visible == n {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d pages in front, want %d", visible, n)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestHiddenPagesHearOfNewAttentionOnce(t *testing.T) {
	defer func(d time.Duration) { waitingDelay = d }(waitingDelay)
	waitingDelay = 800 * time.Millisecond
	f := signalingFixture(t)
	hidden := f.browserSocket(f.srv.URL, f.signedIn("me"))
	front := f.browserSocket(f.srv.URL, f.signedIn("me"))
	front.send(proto.Msg{Type: proto.TypeVisible, On: true})
	waitVisible(t, f.s, 1)
	h := f.hostSocket(f.srv.URL, "pc1")
	hidden.next(proto.TypeDevices)
	// The first status after the server starts only says what is already so.
	h.send(attentionStatus(map[uint64]string{3: proto.AttentionDone}))
	hidden.none(proto.TypeNotify, "")

	h.send(attentionStatus(map[uint64]string{1: proto.AttentionDone}))
	got := hidden.next(proto.TypeNotify)
	if got.Device != "pc1" || got.Terminal != 1 || got.Number != 11 || got.State != proto.AttentionDone || got.Count != 1 {
		t.Fatalf("notify %+v", got)
	}
	front.none(proto.TypeNotify, "")

	// Unchanged attention says nothing again; a wait counts only once it has lasted.
	h.send(attentionStatus(map[uint64]string{1: proto.AttentionDone, 2: proto.AttentionWaiting}))
	hidden.none(proto.TypeNotify, "")
	if got := hidden.next(proto.TypeNotify); got.Terminal != 2 || got.State != proto.AttentionWaiting || got.Count != 2 {
		t.Fatalf("notify %+v", got)
	}

	// A question answered before the delay never notifies.
	h.send(attentionStatus(map[uint64]string{1: proto.AttentionDone, 2: proto.AttentionWaiting, 3: proto.AttentionWaiting}))
	h.send(attentionStatus(map[uint64]string{1: proto.AttentionDone, 2: proto.AttentionWaiting}))
	time.Sleep(waitingDelay)
	hidden.none(proto.TypeNotify, "")

	// A reconnect repeats nothing that was already said.
	h.close()
	h = f.hostSocket(f.srv.URL, "pc1")
	h.send(attentionStatus(map[uint64]string{1: proto.AttentionDone, 2: proto.AttentionWaiting}))
	time.Sleep(waitingDelay)
	hidden.none(proto.TypeNotify, "")

	// A page brought to the front stops its browser's notifications.
	hidden.send(proto.Msg{Type: proto.TypeVisible, On: true})
	waitVisible(t, f.s, 2)
	h.send(attentionStatus(map[uint64]string{3: proto.AttentionFailed}))
	hidden.none(proto.TypeNotify, "")
}

func TestASubscribedBrowserIsPushedInsteadOfItsPages(t *testing.T) {
	record := &pushRecord{}
	f := signalingFixture(t)
	f.s.pushSend = record.seam
	browser := f.signedIn("me")
	page := f.browserSocket(f.srv.URL, browser)
	sub := map[string]string{
		"endpoint": "https://fcm.googleapis.com/fcm/send/abc",
		"p256dh":   "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
		"auth":     "BTBZMqHH6r4Tts7J_aSIgg",
	}
	want(t, "subscribe", f.status(browser, "PUT", "/api/push", sub), http.StatusNoContent)
	h := f.hostSocket(f.srv.URL, "pc1")
	page.next(proto.TypeDevices)
	h.send(attentionStatus(nil))

	h.send(attentionStatus(map[uint64]string{1: proto.AttentionFailed}))
	page.none(proto.TypeNotify, "")
	deadline := time.Now().Add(5 * time.Second)
	for record.count() == 0 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if record.count() != 1 || record.sent[0].Type != proto.TypeNotify || record.sent[0].Terminal != 1 || record.sent[0].State != proto.AttentionFailed {
		t.Fatalf("pushed %+v", record.sent)
	}

	// In front, the page itself shows it: no push.
	page.send(proto.Msg{Type: proto.TypeVisible, On: true})
	waitVisible(t, f.s, 1)
	h.send(attentionStatus(map[uint64]string{1: proto.AttentionFailed, 2: proto.AttentionDone}))
	time.Sleep(300 * time.Millisecond)
	if record.count() != 1 {
		t.Fatalf("pushed while in front: %+v", record.sent)
	}
}

func TestPushSubscriptionAPI(t *testing.T) {
	f := newFixture(t)
	browser := f.signedIn("me")
	var state struct {
		Key      string `json:"key"`
		Endpoint string `json:"endpoint"`
	}
	read := func() {
		t.Helper()
		resp := f.do(browser, "GET", "/api/push", nil)
		defer resp.Body.Close()
		if err := json.NewDecoder(resp.Body).Decode(&state); err != nil {
			t.Fatal(err)
		}
	}
	read()
	if key, err := b64.DecodeString(state.Key); err != nil || !validPublicKey(key) || state.Endpoint != "" {
		t.Fatalf("before subscribing: %+v", state)
	}
	sub := map[string]string{
		"endpoint": "https://192.168.1.5/push",
		"p256dh":   "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
		"auth":     "BTBZMqHH6r4Tts7J_aSIgg",
	}
	want(t, "a private address", f.status(browser, "PUT", "/api/push", sub), http.StatusBadRequest)
	sub["endpoint"] = "https://web.push.apple.com/QGuQyavXutnMH"
	want(t, "subscribe", f.status(browser, "PUT", "/api/push", sub), http.StatusNoContent)
	read()
	if state.Endpoint != sub["endpoint"] {
		t.Fatalf("after subscribing: %+v", state)
	}
	want(t, "unsubscribe", f.status(browser, "DELETE", "/api/push", nil), http.StatusNoContent)
	read()
	if state.Endpoint != "" {
		t.Fatalf("after unsubscribing: %+v", state)
	}
	want(t, "anonymous", f.status(f.browser(), "GET", "/api/push", nil), http.StatusUnauthorized)
}
