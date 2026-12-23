package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"deskway/internal/proto"
)

func phone(id, name string) proto.ProxiedDevice {
	return proto.ProxiedDevice{ID: id, Name: name, OS: "android", Form: proto.FormPhone, Access: proto.AccessADB, Online: true,
		Caps: []string{"desk"}, Tools: []string{"screenshot"}, Displays: json.RawMessage(`[{"id":"0","x":0,"y":0,"w":1080,"h":2400,"primary":true}]`)}
}

func hexID(n int) string { return fmt.Sprintf("%032x", n) }

// onlineHost puts an enrolled host of account online, reporting devices it proxies.
func (f *fixture) onlineHost(account, id string, proxied ...proto.ProxiedDevice) *conn {
	f.t.Helper()
	f.s.store.putDevice(id, &HostRecord{Owner: account, Name: "Host " + id[:4], OS: "linux", KeyStatus: hostReady, KeyEpoch: 1})
	host := fakeConn("", "")
	host.deviceID = id
	f.s.mu.Lock()
	f.s.hosts[id] = host
	f.s.mu.Unlock()
	f.s.onStatus(host, proto.Msg{Proxied: proxied})
	return host
}

func (f *fixture) listFor(c *conn) map[string]proto.Device {
	out := map[string]proto.Device{}
	for _, d := range f.s.deviceList(c) {
		out[d.ID] = d
	}
	return out
}

func TestProxiedDeviceIsListedThenEnabledWithinItsHostsQuota(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	account := f.id("me")
	host := hexID(1)
	devices := []proto.ProxiedDevice{phone(hexID(100), "Pixel")}
	for i := 1; i <= DefaultLimits.ProxiedPerHost; i++ {
		devices = append(devices, phone(hexID(100+i), fmt.Sprint("Phone ", i)))
	}
	f.onlineHost(account, host, devices...)
	browser, ai := fakeConn(account, "b"), fakeConn(account, "a")
	ai.ai = true

	listed := f.listFor(browser)[hexID(100)]
	if listed.Enabled || listed.Host != host || listed.Access != proto.AccessADB || !listed.Online {
		t.Fatalf("a discovered device is listed, not enabled: %+v", listed)
	}
	if _, seen := f.listFor(ai)[hexID(100)]; seen {
		t.Fatal("an AI client sees a device nobody turned on")
	}
	if _, _, ok := f.s.sessionTarget(browser, hexID(100)); ok {
		t.Fatal("a session reaches a device nobody turned on")
	}

	for i := 0; i < DefaultLimits.ProxiedPerHost; i++ {
		want(t, "enable", f.status(me, "PUT", "/api/devices/"+hexID(100+i), nil), http.StatusNoContent)
	}
	want(t, "enable again keeps one record", f.status(me, "PUT", "/api/devices/"+hexID(100), nil), http.StatusNoContent)
	want(t, "over the quota", f.status(me, "PUT", "/api/devices/"+hexID(100+DefaultLimits.ProxiedPerHost), nil), http.StatusForbidden)
	want(t, "unknown device", f.status(me, "PUT", "/api/devices/"+hexID(999), nil), http.StatusNotFound)

	// A lower quota keeps what is there and refuses more.
	f.s.store.SetLimits(Limits{HostsPerAccount: 10, ProxiedPerHost: 2})
	if _, records := f.s.store.DevicesFor(account); len(records) != DefaultLimits.ProxiedPerHost {
		t.Fatalf("lowering the quota removed records: %d", len(records))
	}

	got := f.listFor(ai)[hexID(100)]
	if !got.Enabled || got.Name != "Pixel" || len(got.Displays) == 0 {
		t.Fatalf("an enabled device is listed with its live state: %+v", got)
	}
	gotHost, target, ok := f.s.sessionTarget(browser, hexID(100))
	if !ok || gotHost != host || target != hexID(100) {
		t.Fatalf("a browser session goes to the host for the device: %q %q %v", gotHost, target, ok)
	}
	if _, _, ok := f.s.sessionTarget(ai, hexID(100)); ok {
		t.Fatal("an AI client opens sessions with hosts only")
	}
}

func TestProxiedDevicesOfAnotherAccountOrHostAreNotReached(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	other := f.addAccount("other")
	f.onlineHost(f.id("me"), hexID(1))
	f.onlineHost(other, hexID(2), phone(hexID(200), "Theirs"))
	want(t, "another account's device", f.status(me, "PUT", "/api/devices/"+hexID(200), nil), http.StatusNotFound)
	if err := f.s.store.EnableProxied(f.id("me"), hexID(1), phone(hexID(200), "Theirs")); err != nil {
		t.Fatal(err) // as if host 1 had reported it too
	}
	if err := f.s.store.EnableProxied(other, hexID(2), phone(hexID(200), "Theirs")); err == nil {
		t.Fatal("a device id already on another host was taken over")
	}
	if err := f.s.store.EnableProxied(f.id("me"), hexID(1), phone(hexID(1), "Host itself")); err == nil {
		t.Fatal("a host's own id was recorded as a proxied device")
	}
	if _, ok := f.s.store.HostOf(other, hexID(200)); ok {
		t.Fatal("another account reaches the device")
	}
	browser := fakeConn(other, "b")
	if d, seen := f.listFor(browser)[hexID(200)]; !seen || d.Enabled {
		t.Fatalf("the other account still sees only its own discovered device: %+v", d)
	}
}

func TestHostReportsAreBoundedAndValidated(t *testing.T) {
	bad := []proto.ProxiedDevice{
		{ID: "serial-123", Name: "x", OS: "android", Form: proto.FormPhone, Access: proto.AccessADB},
		{ID: hexID(1), Name: "", OS: "android", Form: proto.FormPhone, Access: proto.AccessADB},
		{ID: hexID(2), Name: "x", OS: "windows", Form: proto.FormPhone, Access: proto.AccessADB},
		{ID: hexID(3), Name: "x", OS: "android", Form: proto.FormComputer, Access: proto.AccessADB},
		{ID: hexID(4), Name: "x", OS: "ios", Form: proto.FormPhone, Access: proto.AccessNative},
		{ID: hexID(5), Name: "x", OS: "ios", Form: proto.FormPhone, Access: proto.AccessWDA, Problem: "busy"},
	}
	good := phone(hexID(6), "ok")
	list := append(bad, good, good)
	for i := 0; i < maxProxiedReport; i++ {
		list = append(list, phone(hexID(1000+i), "more"))
	}
	got := proxiedReport(list)
	if len(got) != maxProxiedReport-len(bad)-1 || got[0].ID != good.ID {
		t.Fatalf("kept %d, first %+v", len(got), got[0])
	}
}

func TestLinksAndHostRemovalKeepRecordsConsistent(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	account := f.id("me")
	f.onlineHost(account, hexID(1), phone(hexID(100), "Pixel over ADB"))
	f.onlineHost(account, hexID(3))
	want(t, "enable", f.status(me, "PUT", "/api/devices/"+hexID(100), nil), http.StatusNoContent)
	// The phone's own app enrolled as host 3: link the two entries.
	want(t, "link", f.status(me, "PUT", "/api/devices/"+hexID(100)+"/link", map[string]string{"other": hexID(3)}), http.StatusNoContent)
	browser := fakeConn(account, "b")
	list := f.listFor(browser)
	if list[hexID(100)].Link != hexID(3) || list[hexID(3)].Link != hexID(100) {
		t.Fatalf("linked both ways: %+v %+v", list[hexID(100)], list[hexID(3)])
	}
	want(t, "self link", f.status(me, "PUT", "/api/devices/"+hexID(3)+"/link", map[string]string{"other": hexID(3)}), http.StatusNotFound)
	want(t, "rename proxied", f.status(me, "PATCH", "/api/devices/"+hexID(100), map[string]string{"name": "Pixel"}), http.StatusNoContent)
	if f.listFor(browser)[hexID(100)].Name != "Pixel" {
		t.Fatal("renamed")
	}
	// Removing the providing host takes its proxied records and the link with it.
	want(t, "remove host", f.status(me, "DELETE", "/api/devices/"+hexID(1), nil), http.StatusNoContent)
	if _, records := f.s.store.DevicesFor(account); len(records) != 0 {
		t.Fatalf("proxied records outlived their host: %+v", records)
	}
	if f.listFor(browser)[hexID(3)].Link != "" {
		t.Fatal("a link to a removed device stayed")
	}
}

func TestDeviceSwitchForAProxiedDeviceGoesToItsHost(t *testing.T) {
	f := newFixture(t)
	me := f.signedIn("me")
	account := f.id("me")
	f.onlineHost(account, hexID(1), phone(hexID(100), "Pixel"))
	want(t, "switch for a device not turned on", f.status(me, "GET", "/api/devices/"+hexID(100)+"/switch", nil), http.StatusNotFound)
	want(t, "enable", f.status(me, "PUT", "/api/devices/"+hexID(100), nil), http.StatusNoContent)
	plan, err := f.s.store.keySwitchPlan(account, hexID(100))
	if err != nil || plan.Counter != 0 {
		t.Fatalf("plan: %+v %v", plan, err)
	}
	// Administrator rights exist on computers only; a level must match whether AI is on.
	for _, sw := range []proto.KeyUpdate{
		{Device: hexID(100), Allow: true, Level: proto.LevelBasic, Admin: true},
		{Device: hexID(100), Allow: true},
		{Device: hexID(100), Allow: false, Level: proto.LevelView},
		{Device: hexID(1), Allow: true, Level: proto.LevelView},
	} {
		sw.Kind, sw.ID, sw.Epoch, sw.Counter, sw.MAC = proto.UpdateSwitch, proto.EncodeKey(make([]byte, 16)), 1, 1, proto.EncodeKey(make([]byte, 32))
		if err := f.s.store.setKeySwitch(account, "", hexID(100), nil, sw); err == nil {
			t.Fatalf("accepted %+v", sw)
		}
	}
	_ = me
}
