package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"deskway/internal/proto"
)

type testWebhookRequest struct{ Action, URL, Format string }

func TestNotificationSettings(t *testing.T) {
	f := newFixture(t)
	me, other := f.signedIn("me"), f.signedIn("other")
	const path = "/api/notifications"
	want(t, "signed out", f.status(f.browser(), "GET", path, nil), 401)
	want(t, "no channel", f.status(me, "POST", path, testWebhookRequest{Action: "enable"}), 200)
	if f.s.store.notificationPrefs(f.id("me")).Notifications {
		t.Fatal("enabled without a channel")
	}
	want(t, "unsafe URL", f.status(me, "POST", path, testWebhookRequest{Action: "webhook", URL: "http://example.com", Format: "json"}), 400)
	want(t, "save", f.status(me, "POST", path, testWebhookRequest{Action: "webhook", URL: "https://example.com/secret", Format: "text"}), 200)
	if f.s.store.notificationPrefs(f.id("me")).Notifications {
		t.Fatal("saving a channel enabled notifications")
	}
	want(t, "enable", f.status(me, "POST", path, testWebhookRequest{Action: "enable"}), 200)
	if !f.s.store.notificationPrefs(f.id("me")).Notifications || f.s.store.notificationPrefs(f.id("other")).Notifications {
		t.Fatal("wrong account setting")
	}
	want(t, "pause", f.status(me, "POST", path, testWebhookRequest{Action: "disable"}), 200)
	if f.s.store.notificationPrefs(f.id("me")).Notifications {
		t.Fatal("still sending")
	}
	for _, c := range []*http.Client{me, other} {
		res := f.do(c, "GET", path, nil)
		data, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 || bytes.Contains(data, []byte("secret")) || bytes.Contains(data, []byte("text")) != (c == me) {
			t.Fatalf("unexpected settings %s", data)
		}
	}
	update := testWebhookRequest{Action: "format", Format: "json"}
	want(t, "no destination for another account", f.status(other, "POST", path, update), 409)
	want(t, "change only format", f.status(me, "POST", path, update), 200)
	if got := f.s.store.webhook(f.id("me")); got.URL != "https://example.com/secret" || got.Format != "json" {
		t.Fatal("format change did not retain the stored URL")
	}
	want(t, "replace directly", f.status(me, "POST", path, testWebhookRequest{Action: "webhook", URL: "https://example.com/new", Format: "text"}), 200)
	if got := f.s.store.webhook(f.id("me")); got.URL != "https://example.com/new" || got.Format != "text" {
		t.Fatal("replacement did not take effect")
	}
	want(t, "disable", f.status(me, "POST", path, testWebhookRequest{Action: "clear"}), 200)
	if f.s.store.webhook(f.id("me")) != nil {
		t.Fatal("still enabled")
	}
}

func TestWebhookDelivery(t *testing.T) {
	event := notification{"waiting", 2, "Deskway · #2 · waiting"}
	for _, format := range []string{"json", "text"} {
		receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var body map[string]any
			if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&body) != nil {
				t.Error("expected JSON POST")
			}
			if format == "json" {
				if len(body) != 3 || body["event"] != "waiting" || body["terminal"] != float64(2) || body["text"] != event.Text {
					t.Errorf("unexpected event %v", body)
				}
			} else {
				content, _ := body["content"].(map[string]any)
				if body["msg_type"] != "text" || content["text"] != "Deskway · #2 · waiting" {
					t.Errorf("unexpected text %v", body)
				}
				io.WriteString(w, `{"code":1001}`)
			}
		}))
		defer receiver.Close()
		d := webhookConfig{receiver.URL, format}
		ok := d.send(t.Context(), receiver.Client(), event)
		if ok != (format == "json") {
			t.Fatalf("unexpected response handling for %s", format)
		}
	}
}

func TestNotificationAddress(t *testing.T) {
	for _, address := range []string{"127.0.0.1:443", "10.0.0.1:443", "169.254.169.254:443", "[::1]:443", "[::ffff:192.168.1.1]:443", "[fd00::1]:443", "100.64.0.1:443"} {
		if checkNotificationAddress("tcp", address, nil) == nil {
			t.Errorf("accepted %s", address)
		}
	}
	if checkNotificationAddress("tcp", "1.1.1.1:443", nil) != nil {
		t.Error("rejected public address")
	}
}

func TestWebhookWithoutBrowser(t *testing.T) {
	f := signalingFixture(t)
	received := make(chan notification, 2)
	receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var event notification
		if err := json.NewDecoder(r.Body).Decode(&event); err != nil {
			t.Error(err)
		}
		received <- event
	}))
	defer receiver.Close()
	f.s.webhookClient = receiver.Client()
	f.s.store.mu.Lock()
	f.s.store.Users[f.id("me")].Notifications = true
	f.s.store.Users[f.id("me")].Webhook = &webhookConfig{receiver.URL, "json"}
	f.s.store.mu.Unlock()
	host := f.hostSocket(f.srv.URL, "pc1")
	host.send(attentionStatus(nil))
	host.send(attentionStatus(map[uint64]string{1: proto.AttentionFailed}))
	select {
	case event := <-received:
		if event.Event != "failed" || event.Terminal != 11 {
			t.Fatal(event)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("missing webhook")
	}
}
