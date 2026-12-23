package server

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"reflect"
	"testing"
	"time"

	"deskway/internal/proto"
)

// A proof of "me"'s browser for whatever needs one.
var testProof = map[string]any{"ts": 1, "by": "Y3JlZDE", "sig": "cw"}

// aiDevice is a test AI client's key pair: what it attaches, and its signature as deskway signs.
type aiDevice struct {
	key  map[string]any
	priv *ecdsa.PrivateKey
}

func newAIDevice(t *testing.T) aiDevice {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, _ := x509.MarshalPKIXPublicKey(&priv.PublicKey)
	return aiDevice{map[string]any{"cred": "YWkx", "alg": -7, "key": base64.StdEncoding.EncodeToString(der), "name": "Claude Code", "role": "ai"}, priv}
}

// sign signs a message as deskway does: ECDSA P-256 over the SHA-256 of its SHA-256, r||s.
func (d aiDevice) sign(t *testing.T, message string) string {
	t.Helper()
	inner := sha256.Sum256([]byte(message))
	digest := sha256.Sum256(inner[:])
	r, s, err := ecdsa.Sign(rand.Reader, d.priv, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	raw := make([]byte, 64)
	r.FillBytes(raw[:32])
	s.FillBytes(raw[32:])
	return base64.RawURLEncoding.EncodeToString(raw)
}

// aiSignedIn is an AI client of "me" with the key of d, approved by its browser `by` with a
// proof, after `by` opened the account to AI sign-ins.
func (f *fixture) keyApproval(c *http.Client, id string, d aiDevice) {
	f.t.Helper()
	var device proto.BrowserKey
	raw, _ := json.Marshal(d.key)
	_ = json.Unmarshal(raw, &device)
	a := proto.AIApproval{ID: proto.EncodeKey(make([]byte, 16)), AI: device.Cred, Key: device.Key,
		Epoch: 1, MAC: proto.EncodeKey(make([]byte, 32))}
	want(f.t, "approved", f.status(c, "POST", "/api/approvals", map[string]any{
		"id": id, "allow": true, "approval": a, "epoch": 1,
		"updates": map[string]proto.KeyUpdate{},
	}), http.StatusNoContent)
}

func (f *fixture) aiSignedIn(by *http.Client, d aiDevice) *http.Client {
	f.t.Helper()
	c := f.browser()
	want(f.t, "the account takes AI sign-ins", f.status(by, "POST", "/api/ai/window", nil), http.StatusOK)
	want(f.t, "an AI client waits for approval", f.status(c, "POST", "/api/login/ai", map[string]any{"user": "me"}), http.StatusAccepted)
	want(f.t, "it attaches its key", f.status(c, "POST", "/api/login/device", d.key), http.StatusOK)
	reqs := f.pending()
	if len(reqs) != 1 {
		f.t.Fatalf("waiting: %+v", reqs)
	}
	f.keyApproval(by, reqs[0].ID, d)
	want(f.t, "collects its session", f.status(c, "GET", "/api/login/status", nil), http.StatusNoContent)
	return c
}

func TestAnAIClientRegistersAndIsApproved(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	d := newAIDevice(t)
	c := f.browser()
	want(t, "the account takes AI sign-ins", f.status(me, "POST", "/api/ai/window", nil), http.StatusOK)
	want(t, "an AI client asks", f.status(c, "POST", "/api/login/ai", map[string]any{"user": "me"}), http.StatusAccepted)
	asBrowser := map[string]any{"cred": "YWkx", "alg": -7, "key": d.key["key"], "name": "x"}
	want(t, "an AI client's record takes no browser key", f.status(c, "POST", "/api/login/device", asBrowser), http.StatusBadRequest)
	want(t, "it attaches its key", f.status(c, "POST", "/api/login/device", d.key), http.StatusOK)
	f.keyApproval(me, f.pending()[0].ID, d)
	approved := f.s.store.keyApprovals(f.id("me"))
	if len(approved) != 1 || approved[0].AI != d.key["cred"] {
		t.Fatalf("approved identities: %+v", approved)
	}

}

func TestAISwitchPlanReturnsTheCurrentResumeNonce(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	f.s.store.putDevice("pc1", &HostRecord{Owner: f.id("me"), Name: "PC", KeyStatus: hostReady, KeyEpoch: 1})
	host := fakeConn("", "")
	host.deviceID = "pc1"
	f.s.mu.Lock()
	f.s.hosts[host.deviceID] = host
	f.s.mu.Unlock()
	if err := f.s.store.EnableProxied(f.id("me"), "pc1", phone(hexID(7), "Pixel")); err != nil {
		t.Fatal(err)
	}

	resume := proto.EncodeKey([]byte("0123456789abcdef"))
	for _, status := range []proto.Msg{
		{AIState: proto.AIOn},
		{AIState: proto.AIStopped, AIResume: resume},
		{AIState: proto.AIOff, AIResume: resume},
		{AIState: proto.AIOn, AIResume: resume},
	} {
		f.s.onStatus(host, status)
		// A device's switch is applied by its host, so the host's Stop holds for it too.
		for _, device := range []string{"pc1", hexID(7)} {
			plan := mcpJSON[keySwitchPlan](t, f.do(me, "GET", "/api/devices/"+device+"/switch", nil), http.StatusOK)
			if plan.Resume != status.AIResume {
				t.Fatalf("%s, state %q: resume = %q", device, status.AIState, plan.Resume)
			}
		}
	}
}

func TestAnAIClientsLoginReachesOnlyWhatItNeeds(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	ai := f.aiSignedIn(me, newAIDevice(t))
	f.s.store.putDevice("pc1", &HostRecord{Owner: f.id("me"), Name: "PC"})
	for _, r := range []struct {
		method, path string
		body         any
		status       int
	}{
		{"GET", "/api/me", nil, http.StatusOK},
		{"GET", "/api/devices", nil, http.StatusOK},
		{"GET", "/api/ai/clients", nil, http.StatusForbidden},
		{"POST", "/api/approvals", map[string]any{"kind": "browser", "id": "x", "allow": true}, http.StatusForbidden},
		{"POST", "/api/approvals/request", nil, http.StatusMethodNotAllowed},
		{"POST", "/api/devices/pc1/switch", map[string]any{"ai": true, "proof": testProof}, http.StatusForbidden},
		{"DELETE", "/api/browsers/x", nil, http.StatusForbidden},
		{"PATCH", "/api/browsers/x", map[string]any{"name": "x"}, http.StatusForbidden},
		{"DELETE", "/api/devices/pc1", nil, http.StatusForbidden},
		{"POST", "/api/password", map[string]any{}, http.StatusForbidden},
		{"PATCH", "/api/me", map[string]any{"display": "x"}, http.StatusForbidden},
		{"POST", "/api/ai/window", nil, http.StatusForbidden},
	} {
		want(t, r.method+" "+r.path, f.status(ai, r.method, r.path, r.body), r.status)
	}
}

// Without the password: a new AI client only while a browser of the account has opened it to
// AI sign-ins, never for an unknown name; an approved one with its key's signature, any time,
// each signature once.
func TestAnAIClientSignsInWithoutThePassword(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	until := func() int64 {
		var w struct{ Until int64 }
		_ = json.NewDecoder(f.do(me, "GET", "/api/ai/window", nil).Body).Decode(&w)
		return w.Until
	}
	if until() != 0 {
		t.Fatal("the account takes AI sign-ins before anyone opened it")
	}
	want(t, "a new AI client while the account does not take them", f.status(f.browser(), "POST", "/api/login/ai", map[string]any{"user": "me"}), http.StatusForbidden)
	want(t, "a browser opens the account to AI sign-ins", f.status(me, "POST", "/api/ai/window", nil), http.StatusOK)
	if u := until(); u < time.Now().Add(aiWindowTTL-time.Minute).Unix() || u > time.Now().Add(aiWindowTTL).Unix() {
		t.Fatalf("open until %d", u)
	}
	want(t, "an unknown account, answered as one that does not take them", f.status(f.browser(), "POST", "/api/login/ai", map[string]any{"user": "nobody"}), http.StatusForbidden)
	stale := f.browser()
	want(t, "a renewal by a device not approved here, while the account takes AI sign-ins, is refused", f.status(stale, "POST", "/api/login/ai", map[string]any{"user": "me", "renew": true}), http.StatusUnauthorized)
	if len(f.pending()) != 0 {
		t.Fatalf("a renewal asked for approval: %+v", f.pending())
	}
	d := newAIDevice(t)
	ai := f.aiSignedIn(me, d)

	// Its session gone: it signs in again with its key, even once the account no longer takes new ones.
	f.s.ai.mu.Lock()
	f.s.ai.open = map[string]time.Time{}
	f.s.ai.mu.Unlock()
	base, _ := url.Parse(f.srv.URL)
	again := func() *http.Client {
		jar, _ := cookiejar.New(nil)
		for _, ck := range ai.Jar.Cookies(base) {
			if ck.Name != sessionCookie {
				jar.SetCookies(base, []*http.Cookie{ck})
			}
		}
		return &http.Client{Jar: jar}
	}
	now := time.Now().Unix()
	other := newAIDevice(t)
	for _, c := range []struct {
		name   string
		ts     int64
		by     aiDevice
		user   string
		status int
	}{
		{"signed now", now, d, "me", http.StatusNoContent},
		{"the same signature again", now, d, "me", http.StatusUnauthorized},
		{"an earlier time", now - 1, d, "me", http.StatusUnauthorized},
		{"too long ago", now - aiSigSkew - 60, d, "me", http.StatusUnauthorized},
		{"another key", now + 1, other, "me", http.StatusUnauthorized},
		{"signed for another name", now + 2, d, "you", http.StatusForbidden},
		{"signed later", now + 3, d, "me", http.StatusNoContent},
	} {
		c := c
		f.s.login.reset("127.0.0.1")
		got := f.status(again(), "POST", "/api/login/ai", map[string]any{"user": c.user, "ts": c.ts, "sig": c.by.sign(t, proto.AILogin(c.user, c.ts))})
		want(t, c.name, got, c.status)
	}
}

func TestAnAIClientSendsOnlyWhatASessionNeeds(t *testing.T) {
	offer := func(k string) proto.Msg {
		return proto.Msg{Type: proto.TypeOffer, Auth: json.RawMessage(`{"k":"` + k + `"}`)}
	}
	for _, c := range []struct {
		m  proto.Msg
		ok bool
	}{
		{proto.Msg{Type: proto.TypeHello}, true},
		{proto.Msg{Type: proto.TypeChallenge}, true},
		{offer("ai-v3"), true},
		{offer("rs"), false},
		{proto.Msg{Type: proto.TypeOffer}, false},
		{proto.Msg{Type: proto.TypeRestart}, true},
		{proto.Msg{Type: proto.TypeICE}, true},
		{proto.Msg{Type: proto.TypeCandidate}, true},
		{proto.Msg{Type: proto.TypeBye}, true},
		{proto.Msg{Type: proto.TypeAttach}, true},
		{proto.Msg{Type: "pair"}, false},
		{proto.Msg{Type: "pairask"}, false},
		{proto.Msg{Type: proto.TypeWatch}, false},
	} {
		if got := aiMay(c.m); got != c.ok {
			t.Errorf("%s %s: %v, want %v", c.m.Type, c.m.Auth, got, c.ok)
		}
	}
}

func TestTheAccountSeesTheSwitchAsTheComputerHoldsItAndWhoUsesIt(t *testing.T) {
	empty := []proto.AiSession{}
	signed := &proto.AiView{State: proto.AIOn, Level: proto.LevelBasic, Browser: true, TS: 5, Sessions: empty}
	view := func(state, level string) *proto.AiView {
		return &proto.AiView{State: state, Level: level, Browser: true, TS: 5, Sessions: empty}
	}
	elsewhere := map[string]string{"phone": proto.LevelFull}
	for _, c := range []struct {
		name   string
		device string
		sw     *proto.AiView
		state  string
		levels map[string]string
		want   *proto.AiView
	}{
		{"never set", "pc1", nil, "", nil, nil},
		{"never set, the computer says off", "pc1", nil, proto.AIOff, nil, &proto.AiView{State: proto.AIOff, Browser: true, Sessions: empty}},
		{"never set, on a device it reaches", "phone", nil, proto.AIOff, nil, &proto.AiView{State: proto.AIOff, Sessions: empty}},
		{"on, as signed", "pc1", signed, "", nil, signed},
		{"on, as the computer applies it", "pc1", signed, proto.AIOn, map[string]string{"pc1": proto.LevelView}, view(proto.AIOn, proto.LevelView)},
		{"stopped at the computer", "pc1", signed, proto.AIStopped, nil, view(proto.AIStopped, proto.LevelBasic)},
		{"on for another of its devices only", "pc1", signed, proto.AIOn, elsewhere, view(proto.AIOff, "")},
		{"never set here, on for another device", "pc1", nil, proto.AIOn, elsewhere, &proto.AiView{State: proto.AIOff, Browser: true, Sessions: empty}},
	} {
		h := &conn{deviceID: "pc1", aiState: c.state, aiLevels: c.levels}
		if got := h.aiView(c.device, c.sw, false); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
	holders := []proto.Holder{
		{Session: "A1", Name: "Claude", Since: 9}, {Session: "A2", Name: "Cursor", Since: 10},
		{Session: "A3", Name: "Codex", Since: 11}, {Session: "A4", Name: "Studio", Since: 12},
	}
	for _, n := range []int{0, 1, 2, 4} {
		want := make([]proto.AiSession, n)
		for i, h := range holders[:n] {
			want[i] = proto.AiSession{ID: h.Session, Name: h.Name, Since: h.Since}
		}
		h := &conn{aiState: proto.AIOn, aiSessions: holders[:n]}
		if got := h.aiView("pc1", signed, false); !reflect.DeepEqual(got.Sessions, want) {
			t.Errorf("%d sessions: %+v, want %+v", n, got.Sessions, want)
		}
		for _, session := range h.aiView("pc1", signed, true).Sessions {
			if session.ID != "" {
				t.Errorf("an AI client is told the session id of %q", session.Name)
			}
		}
	}
}
