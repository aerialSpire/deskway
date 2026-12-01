package server

import (
	"net/http"
	"reflect"
	"testing"

	"deskway/internal/proto"
)

// Enrolling computers, approving them, and their owner renaming and removing them.

func TestOwnerRenamesAndRemovesComputers(t *testing.T) {
	f := newFixture(t)
	a := f.signedIn("me")
	f.s.store.putDevice("pc1", &DeviceRecord{Owner: f.id("me"), Name: "old", TokenHash: hashToken("tok")})
	f.s.store.putDevice("theirs", &DeviceRecord{Owner: "friend", Name: "x", TokenHash: hashToken("tok2")})
	want(t, "rename", f.status(a, "PATCH", "/api/computers/pc1", map[string]string{"name": "  书房电脑 "}), http.StatusNoContent)
	if d := f.s.store.DevicesFor(f.id("me")); len(d) != 1 || d[0].Name != "书房电脑" {
		t.Fatalf("names are %+v", d)
	}
	want(t, "empty name", f.status(a, "PATCH", "/api/computers/pc1", map[string]string{"name": " "}), http.StatusBadRequest)
	want(t, "someone else's", f.status(a, "DELETE", "/api/computers/theirs", nil), http.StatusNotFound)
	host := fakeConn("", "")
	host.deviceID = "pc1"
	f.s.mu.Lock()
	f.s.hosts[host.deviceID] = host
	f.s.mu.Unlock()
	f.s.forwardThumb(host, "jpeg", "0")
	want(t, "remove", f.status(a, "DELETE", "/api/computers/pc1", nil), http.StatusNoContent)
	if _, approved := f.s.store.DeviceOwner("pc1"); approved {
		t.Fatal("still there")
	}
	f.s.mu.Lock()
	previews := len(f.s.previews["pc1"])
	f.s.mu.Unlock()
	if previews != 0 {
		t.Fatal("the removed computer's previews are kept")
	}
	req, _ := http.NewRequest("GET", f.srv.URL+"/ws/host?id=pc1&v=6", nil)
	req.Header.Set("Authorization", "Bearer tok")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("removed computer's token still works: %d", res.StatusCode)
	}
}

// The device list tells each browser who holds a computer as it sees them: its own device by the
// credential the host verified, or another device of the account.
func TestTheDeviceListSaysWhoHoldsAComputerAsEachBrowserSeesIt(t *testing.T) {
	f := signalingFixture(t)
	f.s.store.mu.Lock()
	f.s.store.Browsers["b1"] = &BrowserRecord{Owner: f.id("me"), Approved: true, Key: &proto.BrowserKey{Cred: "C1"}}
	f.s.store.Browsers["b2"] = &BrowserRecord{Owner: f.id("me"), Approved: true, Key: &proto.BrowserKey{Cred: "C2"}}
	f.s.store.mu.Unlock()
	setHolder := func(h *proto.Holder) {
		f.s.mu.Lock()
		f.s.hosts["pc1"] = &conn{deviceID: "pc1", holder: h, cancel: func() {}}
		f.s.mu.Unlock()
	}
	controller := func(c *conn) proto.Controller {
		t.Helper()
		l := f.s.deviceList(c)
		if len(l) != 1 || l[0].Controller == nil {
			t.Fatalf("%+v", l)
		}
		return *l[0].Controller
	}
	setHolder(&proto.Holder{Session: "S1", Cred: "C1", Name: "Phone", User: f.id("me")})
	cases := []struct {
		name string
		page *conn
		want proto.Controller
	}{
		{"this device", &conn{user: f.id("me"), browser: "b1"}, proto.Controller{Device: true, Name: "Phone", Connecting: true}},
		{"another device of this account", &conn{user: f.id("me"), browser: "b2"}, proto.Controller{Name: "Phone", Connecting: true}},
	}
	for _, c := range cases {
		if got := controller(c.page); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
	// An established session without a credential cannot match the viewing device.
	setHolder(&proto.Holder{Session: "S1", Name: "Password", User: f.id("me"), Established: true})
	if got := controller(&conn{user: f.id("me"), browser: "b4"}); got != (proto.Controller{Name: "Password"}) {
		t.Errorf("%+v", got)
	}
	// Nobody holds it: no controller.
	setHolder(nil)
	if l := f.s.deviceList(&conn{user: f.id("me")}); l[0].Controller != nil {
		t.Errorf("%+v", l[0].Controller)
	}
}

func TestTerminalStatusIsVisibleToTheComputersAccount(t *testing.T) {
	f := signalingFixture(t)
	owner := f.id("me")
	f.s.store.mu.Lock()
	f.s.store.Browsers["phone"] = &BrowserRecord{
		Owner: owner, Approved: true, Key: &proto.BrowserKey{Cred: "C1", Name: "Renamed phone"},
	}
	f.s.store.mu.Unlock()
	host := &conn{deviceID: "pc1", cancel: func() {}}
	f.s.mu.Lock()
	f.s.hosts[host.deviceID] = host
	f.s.mu.Unlock()

	fromPhone := proto.KeptTerminal{Since: 123, Name: "Phone", Cred: "C1"}
	renamed := proto.KeptTerminal{Since: 123, Name: "Renamed phone"}
	other := proto.KeptTerminal{Since: 456, Name: "Browser"}
	invalid := proto.KeptTerminal{Name: "Browser"}
	for _, tc := range []struct {
		label     string
		kept      *proto.KeptTerminal
		wantKept  *proto.KeptTerminal
		terminals []proto.TerminalStatus
		want      []proto.TerminalStatus
	}{
		{"left", &fromPhone, &renamed, nil, nil},
		{"reattached or closed", nil, nil, nil, nil},
		{"no device key", &other, &other, nil, nil},
		{"invalid", &invalid, nil, nil, nil},
		{"multiple", &fromPhone, &renamed, []proto.TerminalStatus{
			{KeptTerminal: fromPhone, ID: 1, Left: 700},
			{KeptTerminal: other, ID: 2, Attached: true},
			{KeptTerminal: invalid, ID: 3},
		}, []proto.TerminalStatus{
			{KeptTerminal: renamed, ID: 1, Left: 700},
			{KeptTerminal: other, ID: 2, Attached: true},
		}},
		{"all closed", nil, nil, nil, nil},
	} {
		t.Run(tc.label, func(t *testing.T) {
			f.s.onStatus(host, proto.Msg{KeptTerminal: tc.kept, Terminals: tc.terminals})
			for _, c := range []*conn{
				{user: owner, browser: "phone", caps: []string{proto.CapTerminals}},
				{user: owner, browser: "other"},
				{user: owner, ai: true, caps: []string{proto.CapTerminals}},
			} {
				wantKept, want := tc.wantKept, tc.want
				if c.ai {
					wantKept = nil
				}
				if c.ai || len(c.caps) == 0 {
					want = nil
				}
				d := f.s.deviceList(c)[0]
				if !reflect.DeepEqual(d.KeptTerminal, wantKept) || !reflect.DeepEqual(d.Terminals, want) {
					t.Errorf("%s (AI: %v) got kept %+v and list %+v, want kept %+v and list %+v", c.browser, c.ai, d.KeptTerminal, d.Terminals, wantKept, want)
				}
			}
			if devices := f.s.deviceList(&conn{user: "another-account"}); len(devices) != 0 {
				t.Fatalf("another account got %v", devices)
			}
		})
	}
}

func TestTerminalHereRequiresTakeoverOnBothSignalingHops(t *testing.T) {
	f := signalingFixture(t)
	for _, hostCap := range []bool{false, true} {
		host := &conn{deviceID: "pc1", caps: []string{proto.CapTerminals}, cancel: func() {}}
		if hostCap {
			host.caps = append(host.caps, proto.CapTerminalTakeover)
		}
		f.s.mu.Lock()
		f.s.hosts[host.deviceID] = host
		f.s.mu.Unlock()
		fromHere := proto.KeptTerminal{Since: 123, Name: "This computer"}
		f.s.onStatus(host, proto.Msg{Terminals: []proto.TerminalStatus{
			{KeptTerminal: fromHere, ID: 7, Attached: true, Here: true},
			{KeptTerminal: fromHere, ID: 8, Left: 456, Here: true},
		}})
		for _, browserCap := range []bool{false, true} {
			c := &conn{user: f.id("me"), caps: []string{proto.CapTerminals}}
			if browserCap {
				c.caps = append(c.caps, proto.CapTerminalTakeover)
			}
			got := f.s.deviceList(c)[0].Terminals
			here := hostCap && browserCap
			want := []proto.TerminalStatus{
				{KeptTerminal: fromHere, ID: 7, Attached: true, Here: here},
				{KeptTerminal: fromHere, ID: 8, Left: 456, Here: here},
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("host %t, browser %t: %+v", hostCap, browserCap, got)
			}
		}
	}
}
