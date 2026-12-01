package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"deskway/internal/proto"
)

// Approving browsers, removing them, and the signed device log of their keys.

func TestApprovalGivesOneSession(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	second := f.browser()
	want(t, "second login", f.login(second).StatusCode, http.StatusAccepted)
	list := f.pending()
	if len(list) != 1 || list[0].Kind != "browser" || list[0].Code == "" {
		t.Fatalf("approvals: %+v", list)
	}
	want(t, "approve", f.status(first, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": list[0].ID, "allow": true}), http.StatusNoContent)
	want(t, "pickup", f.status(second, "GET", "/api/login/status", nil), http.StatusNoContent)
	want(t, "session works", f.status(second, "GET", "/api/me", nil), http.StatusOK)
	if n := len(f.pending()); n != 0 {
		t.Errorf("%d requests left", n)
	}

	// Signing out must not leave a way back in without the password.
	want(t, "logout", f.status(second, "POST", "/api/logout", nil), http.StatusNoContent)
	want(t, "status after pickup", f.status(second, "GET", "/api/login/status", nil), http.StatusGone)
	want(t, "signed out", f.status(second, "GET", "/api/me", nil), http.StatusUnauthorized)

	// With the password it comes back without another approval.
	want(t, "trusted login", f.login(second).StatusCode, http.StatusNoContent)
	want(t, "wrong password on trusted browser", f.status(second, "POST", "/api/login", map[string]string{"user": "me", "password": "nope"}), http.StatusUnauthorized)
}

func TestWaitingBrowserCannotApproveItself(t *testing.T) {
	f := newFixture(t)
	f.signedIn("me")
	second := f.browser()
	f.login(second)
	id := f.pending()[0].ID
	want(t, "self approval", f.status(second, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": id, "allow": true}), http.StatusUnauthorized)
}

func TestDenied(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	second := f.browser()
	f.login(second)
	id := f.pending()[0].ID
	want(t, "deny", f.status(first, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": id, "allow": false}), http.StatusNoContent)
	want(t, "status after deny", f.status(second, "GET", "/api/login/status", nil), http.StatusGone)
	want(t, "no session", f.status(second, "GET", "/api/me", nil), http.StatusUnauthorized)
}

func TestRequestExpires(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	second := f.browser()
	f.login(second)
	id := f.pending()[0].ID
	f.s.store.ageBrowser(id, pendingBrowserTTL+time.Minute)

	if n := len(f.pending()); n != 0 {
		t.Errorf("expired request still listed")
	}
	want(t, "approve expired", f.status(first, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": id, "allow": true}), http.StatusNotFound)
	want(t, "status expired", f.status(second, "GET", "/api/login/status", nil), http.StatusGone)
}

func TestApprovedThenNotCollectedExpires(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	second := f.browser()
	f.login(second)
	id := f.pending()[0].ID
	f.status(first, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": id, "allow": true})
	f.s.store.ageBrowser(id, pendingBrowserTTL+time.Minute)

	want(t, "late pickup", f.status(second, "GET", "/api/login/status", nil), http.StatusGone)
}

func TestPendingRequestsAreBounded(t *testing.T) {
	f := newFixture(t)
	for range maxPendingPerUser * 3 {
		f.login(f.browser())
	}
	if n := len(f.pending()); n > maxPendingPerUser {
		t.Errorf("%d waiting requests", n)
	}
}

func TestRemovingABrowserEndsLoginAndSocket(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	second := f.browser()
	f.login(second)
	id := f.pending()[0].ID
	f.status(first, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": id, "allow": true})
	f.status(second, "GET", "/api/login/status", nil)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(f.srv.URL, "http")+"/ws/client", &websocket.DialOptions{HTTPClient: second})
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()

	var rows []struct {
		ID      string `json:"id"`
		Current bool   `json:"current"`
	}
	res := f.do(first, "GET", "/api/devices", nil)
	if err := json.NewDecoder(res.Body).Decode(&rows); err != nil || len(rows) != 2 {
		t.Fatalf("devices: %v %+v", err, rows)
	}
	want(t, "remove", f.status(first, "DELETE", "/api/browsers/"+id, nil), http.StatusNoContent)
	want(t, "session gone", f.status(second, "GET", "/api/me", nil), http.StatusUnauthorized)
	for {
		if _, _, err := ws.Read(ctx); err != nil {
			if ctx.Err() != nil {
				t.Fatal("socket stayed open after removal")
			}
			break
		}
	}
	// Coming back takes approval again, even with the password.
	want(t, "login after removal", f.login(second).StatusCode, http.StatusAccepted)
}

func TestOtherAccountsCannotActOnRequests(t *testing.T) {
	f := newFixture(t)
	f.signedIn("me")
	friend := f.signedIn("friend")
	second := f.browser()
	f.login(second)
	id := f.pending()[0].ID
	want(t, "friend approves", f.status(friend, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": id, "allow": true}), http.StatusNotFound)
	want(t, "friend removes", f.status(friend, "DELETE", "/api/browsers/"+id, nil), http.StatusNotFound)
	want(t, "still waiting", f.status(second, "GET", "/api/login/status", nil), http.StatusAccepted)
}

func TestRetiredPolicyRoutes(t *testing.T) {
	f := newFixture(t)
	a := f.signedIn("me")
	want(t, "old endpoint removed", f.status(a, "GET", "/api/policy", nil), http.StatusNotFound)
	want(t, "stale page cannot write a policy", f.status(a, "POST", "/api/policy", map[string]any{"keys": true, "proof": testProof}), http.StatusGone)
	want(t, "stale signed-out page sees the same retired route", f.status(f.browser(), "POST", "/api/policy", nil), http.StatusGone)
}

func TestBrowserKeyApprovals(t *testing.T) {
	for _, lostKey := range []bool{true, false} {
		name := "signed-in request"
		if lostKey {
			name = "a new device after key loss"
		}
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			approver := f.mcpApprover("me")
			browser := f.signedIn("me")
			oldKey := proto.BrowserKey{Cred: "b2xk", Alg: -7, Key: "b2xkcGs=", Name: "First browser"}
			want(t, "original key", f.status(browser, "POST", "/api/login/device", oldKey), http.StatusOK)
			url := mustURL(f.srv.URL)
			oldBrowser := f.browser()
			oldBrowser.Jar.SetCookies(url, browser.Jar.Cookies(url))
			var oldID string
			for _, cookie := range oldBrowser.Jar.Cookies(url) {
				if cookie.Name == browserCookie {
					oldID = hashToken(cookie.Value)
				}
			}
			key := oldKey
			path, body := "/api/approvals/request", any(map[string]any{})
			if lostKey {
				key.Cred, key.Key, key.Name = "bmV3", "bmV3cGs=", "New browser"
				path, body = "/api/login/device", key
				withoutSession := f.browser()
				for _, cookie := range oldBrowser.Jar.Cookies(url) {
					if cookie.Name == browserCookie {
						withoutSession.Jar.SetCookies(url, []*http.Cookie{cookie})
					}
				}
				want(t, "key loss needs a signed-in session", f.status(withoutSession, "POST", path, body), http.StatusNotFound)
			}

			ask := func() proto.Approval {
				t.Helper()
				var waiting struct{ Code string }
				res := f.do(browser, "POST", path, body)
				want(t, "request", res.StatusCode, http.StatusAccepted)
				if err := json.NewDecoder(res.Body).Decode(&waiting); err != nil {
					t.Fatal(err)
				}
				list := f.pending()
				if len(list) != 1 || list[0].Code != key.Code() || waiting.Code != key.Code() {
					t.Fatalf("unexpected approval: %+v, code %q", list, waiting.Code)
				}
				return list[0]
			}
			request := ask()
			answer := map[string]any{"kind": "browser", "id": request.ID, "allow": true}
			if lostKey {
				var pendingKey proto.BrowserKey
				if err := json.Unmarshal(request.Device, &pendingKey); err != nil || pendingKey != key || request.ID == oldID {
					t.Fatalf("expected a separate device with the new key: %+v (%v)", request, err)
				}
				want(t, "session cookie cleared", f.status(browser, "GET", "/api/me", nil), http.StatusUnauthorized)
				want(t, "new cookie points to the waiting browser", f.status(browser, "GET", "/api/login/status", nil), http.StatusAccepted)
				want(t, "old browser still signed in", f.status(oldBrowser, "GET", "/api/me", nil), http.StatusOK)
			} else {
				want(t, "requester stays signed in", f.status(browser, "GET", "/api/me", nil), http.StatusOK)
				want(t, "request cannot approve itself", f.status(browser, "POST", "/api/approvals", answer), http.StatusNotFound)
				if len(approvalsFor(f.pending(), request.ID)) != 0 || ask().ID != request.ID {
					t.Fatal("the requester should not see its own request or create duplicates")
				}
				want(t, "unsigned approval refused", f.status(approver.owner, "POST", "/api/approvals", answer), http.StatusBadRequest)
			}
			ts := time.Now().Unix()
			answer["endorse"] = &proto.Proof{
				TS: ts, By: approver.signer.key["cred"].(string), Sig: approver.signer.sign(t, key.Endorsement(ts)),
			}
			want(t, "signed approval", f.status(approver.owner, "POST", "/api/approvals", answer), http.StatusNoContent)
			log, _ := f.s.store.DeviceLog(f.id("me"))
			if len(log) != 3 || log[2].Op != proto.OpAdd || log[2].Cred != key.Cred || log[2].By == "" {
				t.Fatalf("approval should append just the endorsement: %+v", log)
			}
			if lostKey {
				approved := f.s.store.ApprovedBrowsers(f.id("me"))
				if len(approved) != 3 || f.s.store.BrowserCred(oldID) != oldKey.Cred {
					t.Fatalf("the old browser should keep its approved device and key: %+v", approved)
				}
				want(t, "new browser collects its own session", f.status(browser, "GET", "/api/login/status", nil), http.StatusNoContent)
			} else {
				want(t, "reapproval issues no login", f.status(browser, "GET", "/api/login/status", nil), http.StatusGone)
			}
			want(t, "browser is signed in", f.status(browser, "GET", "/api/me", nil), http.StatusOK)
		})
	}
}

func TestBrowserKeyApprovalAndRemovalAreLogged(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	firstKey := map[string]any{"cred": "Y3JlZDE", "alg": -7, "key": "a2V5MQ==", "name": "iPhone"}
	want(t, "first attaches its key", f.status(first, "POST", "/api/login/device", firstKey), http.StatusOK)
	second := f.browser()
	f.login(second)
	newKey := map[string]any{"cred": "Y3JlZDI", "alg": -7, "key": "a2V5Mg==", "name": "iPad"}
	want(t, "waiting browser attaches its key", f.status(second, "POST", "/api/login/device", newKey), http.StatusOK)
	reqs := f.pending()
	if len(reqs) != 1 || reqs[0].Code != (proto.BrowserKey{Key: "a2V5Mg=="}).Code() || len(reqs[0].Device) == 0 {
		t.Fatalf("approval does not carry the key and its code: %+v", reqs)
	}
	proof := map[string]any{"ts": 1, "by": "Y3JlZDE", "ad": "YQ", "cd": "Yw", "sig": "cw"}
	want(t, "approve with proof", f.status(first, "POST", "/api/approvals", map[string]any{"kind": "browser", "id": reqs[0].ID, "allow": true, "endorse": proof}), http.StatusNoContent)
	logOf := func() []proto.LogEntry {
		l, _ := f.s.store.DeviceLog(f.id("me"))
		return l
	}
	l := logOf()
	if len(l) != 2 || l[0].By != "" || l[1].Op != "add" || l[1].Cred != "Y3JlZDI" || l[1].By != "Y3JlZDE" {
		t.Fatalf("unexpected log: %+v", l)
	}
	want(t, "second collects its session", f.status(second, "GET", "/api/login/status", nil), http.StatusNoContent)
	var id string
	for _, b := range f.s.store.ApprovedBrowsers(f.id("me")) {
		if b.Key != nil && b.Key.Cred == "Y3JlZDI" {
			id = b.ID
		}
	}
	// Renamed on another device: the website shows it at once, the log carries it, signed, to
	// the computers, and only the newest rename of a device stays in the log.
	want(t, "untrimmed name", f.status(first, "PATCH", "/api/browsers/"+id, map[string]any{"name": " 小明的 iPad", "proof": proof}), http.StatusBadRequest)
	want(t, "rename", f.status(first, "PATCH", "/api/browsers/"+id, map[string]any{"name": "旧名字", "proof": proof}), http.StatusNoContent)
	want(t, "rename again", f.status(first, "PATCH", "/api/browsers/"+id, map[string]any{"name": "小明的 iPad", "proof": proof}), http.StatusNoContent)
	if l := logOf(); len(l) != 3 || l[2].Op != "rename" || l[2].Cred != "Y3JlZDI" || l[2].Name != "小明的 iPad" || l[2].By != "Y3JlZDE" {
		t.Fatalf("rename not logged once, newest: %+v", l)
	}
	want(t, "the device telling its key again", f.status(second, "POST", "/api/login/device", newKey), http.StatusOK)
	for _, b := range f.s.store.ApprovedBrowsers(f.id("me")) {
		if b.ID == id && (b.Key == nil || b.Key.Name != "小明的 iPad") {
			t.Fatalf("the name went back: %+v", b.Key)
		}
	}
	want(t, "remove with proof", f.status(first, "DELETE", "/api/browsers/"+id, map[string]any{"proof": proof}), http.StatusNoContent)
	if l := logOf(); len(l) != 4 || l[3].Op != "remove" || l[3].Cred != "Y3JlZDI" {
		t.Fatalf("removal not logged: %+v", l)
	}
	want(t, "removed device is signed out", f.status(second, "GET", "/api/me", nil), http.StatusUnauthorized)
}
