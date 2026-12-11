package server

import (
	"net/http"
	"reflect"
	"strconv"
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
	req, _ := http.NewRequest("GET", f.srv.URL+"/ws/host?id=pc1&v="+strconv.Itoa(proto.Version), nil)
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
	setHolder(&proto.Holder{Session: "S1", Cred: "b1", Name: "Phone", User: f.id("me")})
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
	// An established session without a login id cannot match the viewing device.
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
		Owner: owner, Approved: true, Label: "Renamed phone",
	}
	f.s.store.mu.Unlock()
	host := &conn{deviceID: "pc1", cancel: func() {}}
	f.s.mu.Lock()
	f.s.hosts[host.deviceID] = host
	f.s.mu.Unlock()

	for _, tc := range []struct {
		label     string
		terminals []proto.TerminalStatus
		want      []proto.TerminalStatus
	}{
		{"none", nil, nil},
		{"named by the account's device key, invalid ones dropped", []proto.TerminalStatus{
			{Since: 123, Name: "Phone", Cred: "phone", ID: 1, Number: 2, Left: 700},
			{Since: 456, Name: "Browser", ID: 2, Number: 1, Attached: true},
			{Name: "Browser", ID: 3, Number: 3},
		}, []proto.TerminalStatus{
			{Since: 123, Name: "Renamed phone", ID: 1, Number: 2, Left: 700},
			{Since: 456, Name: "Browser", ID: 2, Number: 1, Attached: true},
		}},
	} {
		t.Run(tc.label, func(t *testing.T) {
			f.s.onStatus(host, proto.Msg{Terminals: tc.terminals})
			for _, c := range []*conn{{user: owner, browser: "other"}, {user: owner, ai: true}} {
				want := tc.want
				if c.ai {
					want = nil
				}
				if d := f.s.deviceList(c)[0]; !reflect.DeepEqual(d.Terminals, want) {
					t.Errorf("AI %v: got %+v, want %+v", c.ai, d.Terminals, want)
				}
			}
			if devices := f.s.deviceList(&conn{user: "another-account"}); len(devices) != 0 {
				t.Fatalf("another account got %v", devices)
			}
		})
	}
}

func TestTerminalHereNeedsAHostThatHandsTerminalsOver(t *testing.T) {
	f := signalingFixture(t)
	for _, takeover := range []bool{false, true} {
		host := &conn{deviceID: "pc1", caps: []string{proto.CapWorkspace}, cancel: func() {}}
		if takeover {
			host.caps = append(host.caps, proto.CapDesk)
		}
		f.s.mu.Lock()
		f.s.hosts[host.deviceID] = host
		f.s.mu.Unlock()
		f.s.onStatus(host, proto.Msg{Terminals: []proto.TerminalStatus{
			{Since: 123, Name: "This computer", ID: 7, Number: 1, Attached: true, Here: true},
			{Since: 123, Name: "This computer", ID: 8, Number: 2, Left: 456, Here: true},
		}})
		got := f.s.deviceList(&conn{user: f.id("me")})[0].Terminals
		want := []proto.TerminalStatus{
			{Since: 123, Name: "This computer", ID: 7, Number: 1, Attached: true, Here: takeover},
			{Since: 123, Name: "This computer", ID: 8, Number: 2, Left: 456, Here: takeover},
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("takeover %t: %+v", takeover, got)
		}
	}
}
