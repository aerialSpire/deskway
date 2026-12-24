package server

import (
	"strings"
	"testing"

	"deskway/internal/proto"
)

// marked is whether the device list b receives next marks computer id as where b runs.
func aiAllowed(b *peer, id string) bool {
	for _, d := range b.next(proto.TypeDevices).Devices {
		if d.ID == id {
			return d.AI != nil && d.AI.State == "on"
		}
	}
	return false
}

func marked(b *peer, id string) bool {
	for _, d := range b.next(proto.TypeDevices).Devices {
		if d.ID == id {
			return d.Here
		}
	}
	return false
}

// Where a browser runs reaches only its own account's computers, and the computer that says it
// is that one is marked so for that socket alone: not for another page of the account, not on
// a forged answer, and not after it says it runs somewhere else.
func TestTheComputerABrowserRunsOnIsMarkedForThatBrowserOnly(t *testing.T) {
	f := signalingFixture(t)
	f.s.store.putDevice("pc2", &HostRecord{Owner: f.id("me"), Name: "PC2", TokenHash: hashToken("tok-pc2")})
	b := f.browserSocket(f.srv.URL, f.signedIn("me"))
	other := f.browserSocket(f.srv.URL, f.signedIn("me"))
	friend := f.browserSocket(f.srv.URL, f.signedIn("friend"))
	pc1 := f.hostSocket(f.srv.URL, "pc1")
	// A computer coming online is asked about every page that already said where it runs. Its first status is
	// read after that, so from here on pc1 is asked once.
	pc1.send(proto.Msg{Type: proto.TypeStatus, AIState: "on", AILevels: map[string]string{"pc1": "full"}})
	for !aiAllowed(b, "pc1") {
	}

	// Empty and too long locators are dropped, and no more than locateMost are passed on.
	where := []string{"", strings.Repeat("a", locateLongest+1)}
	for i := 0; i < locateMost+2; i++ {
		where = append(where, "n.local")
	}
	b.send(proto.Msg{Type: proto.TypeLocate, Where: where})
	ask := pc1.next(proto.TypeLocate)
	if ask.Probe == "" || len(ask.Where) != locateMost || ask.Where[0] != "n.local" {
		t.Fatalf("asked: %+v", ask)
	}
	friend.send(proto.Msg{Type: proto.TypeLocate, Where: []string{"f.local"}})
	pc1.none(proto.TypeLocate, "")

	for _, c := range []struct {
		name  string
		probe string
		want  bool
	}{
		{"an answer for no socket", "forged", false},
		{"the computer says it is where b runs", ask.Probe, true},
	} {
		pc1.send(proto.Msg{Type: proto.TypeHere, Probe: c.probe})
		pc1.send(proto.Msg{Type: proto.TypeStatus}) // a device list for everyone, either way
		for marked(b, "pc1") != c.want {            // until the list after the answer
		}
		if marked(other, "pc1") {
			t.Fatalf("%s: marked for another page", c.name)
		}
	}

	// A computer coming online is asked too.
	pc2 := f.hostSocket(f.srv.URL, "pc2")
	if again := pc2.next(proto.TypeLocate); again.Probe != ask.Probe {
		t.Fatalf("pc2 asked: %+v", again)
	}
	// Somewhere else now: what was marked goes.
	b.send(proto.Msg{Type: proto.TypeLocate, Where: []string{"m.local"}})
	for marked(b, "pc1") { // lists sent before it may still be on their way; none after
	}
}

func TestDirectHereFollowsOnlyTheAttachedBrowser(t *testing.T) {
	f := signalingFixture(t)
	s := f.s
	page := func() *conn { return &conn{user: f.id("me"), browser: "login", out: make(chan []byte, 20)} }
	a, b := page(), page()
	h := &conn{deviceID: "pc1", out: make(chan []byte, 8), cancel: func() {}}
	s.mu.Lock()
	s.hosts[h.deviceID] = h
	s.mu.Unlock()
	s.sessions.mu.Lock()
	s.sessions.records["one"] = &record{client: a, device: "pc1", user: a.user, browser: a.browser}
	s.sessions.mu.Unlock()
	direct := []string{"direct"}
	for _, step := range []struct {
		name          string
		run           func()
		first, second bool
	}{
		{"enabled before connection", func() { s.onLocate(a, direct) }, false, false},
		{"other session", func() { s.onHere(h, "session:other") }, false, false},
		{"other computer", func() { s.onHere(&conn{deviceID: "pc2"}, "session:one") }, false, false},
		{"superseded socket", func() { s.onHere(&conn{deviceID: "pc1"}, "session:one") }, false, false},
		{"direct path", func() { s.onHere(h, "session:one") }, true, false},
		{"off", func() { s.onLocate(a, nil) }, false, false},
		{"disabled", func() { s.onHere(h, "session:one") }, false, false},
		{"no names", func() { s.onLocate(a, direct) }, true, false},
		{"late names", func() { s.onLocate(a, []string{"direct", "a.local"}) }, true, false},
		{"opt out", func() { s.onLocate(a, nil) }, false, false},
		{"other page", func() { s.onLocate(b, direct) }, false, false},
		{"reattached", func() { s.fromClient(b, proto.Msg{Type: proto.TypeAttach, Session: "one", Device: "pc1"}) }, false, true},
	} {
		step.run()
		if s.deviceList(a)[0].Here != step.first || s.deviceList(b)[0].Here != step.second {
			t.Fatal(step.name)
		}
	}
}
