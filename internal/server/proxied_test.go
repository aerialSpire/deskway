package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"testing"

	"deskway/internal/proto"
)

func phone(id, name string) proto.ProxiedDevice {
	return proto.ProxiedDevice{ID: id, Name: name, OS: "android", Form: proto.FormPhone, Access: proto.AccessADB, Online: true,
		Caps: []string{"desk"}, Tools: []string{"screenshot"}, Displays: json.RawMessage(`[{"id":"0","x":0,"y":0,"w":1080,"h":2400,"primary":true}]`)}
}

func hexID(n int) string { return fmt.Sprintf("%032x", n) }

// me signs "me" in and returns the browser, its login and the account.
func (f *fixture) me() (browser *http.Client, login, account string) {
	browser = f.signedIn("me")
	login = mcpJSON[loginBinding](f.t, f.do(browser, "GET", "/api/me", nil), http.StatusOK).Login
	return browser, login, f.id("me")
}

// switchFor is a device switch as a browser signs it; the server cannot check its MAC.
func switchFor(device string, counter uint64, level string, browser bool) proto.KeyUpdate {
	id := make([]byte, 16)
	id[0] = byte(counter)
	return proto.KeyUpdate{Kind: proto.UpdateSwitch, ID: proto.EncodeKey(id), Epoch: 1, Device: device, Counter: counter,
		Allow: level != "", Level: level, Browser: browser, MAC: proto.EncodeKey(make([]byte, 32))}
}

// onlineHost puts an enrolled host of account online, reporting devices it proxies.
func (f *fixture) onlineHost(account, id string, proxied ...proto.ProxiedDevice) *conn {
	f.t.Helper()
	f.s.store.putDevice(id, &HostRecord{Owner: account, Name: "Host " + id[:4], OS: "linux", TokenHash: hashToken("tok-" + id), KeyStatus: hostReady, KeyEpoch: 1})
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
	want(t, "link", f.status(me, "PUT", "/api/devices/"+hexID(100)+"/link", map[string]any{"other": hexID(3), "auto": true}), http.StatusNoContent)
	browser := fakeConn(account, "b")
	list := f.listFor(browser)
	if a, b := list[hexID(100)].Link, list[hexID(3)].Link; a == nil || b == nil ||
		*a != (proto.DeviceLink{Device: hexID(3), Preferred: true, Auto: true}) || *b != (proto.DeviceLink{Device: hexID(100), Auto: true}) {
		t.Fatalf("linked both ways: %+v %+v", a, b)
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
	if f.listFor(browser)[hexID(3)].Link != nil {
		t.Fatal("a link to a removed device stayed")
	}
}

func TestDeviceSwitchForAProxiedDeviceGoesToItsHost(t *testing.T) {
	f := newFixture(t)
	me, login, account := f.me()
	host, device := hexID(1), hexID(100)
	f.onlineHost(account, host, phone(device, "Pixel"))
	want(t, "switch for a device not turned on", f.status(me, "GET", "/api/devices/"+device+"/switch", nil), http.StatusNotFound)
	want(t, "enable", f.status(me, "PUT", "/api/devices/"+device, nil), http.StatusNoContent)
	// Administrator rights exist on computers only; a level must match whether AI is on; a switch
	// names the device it is for.
	admin := switchFor(device, 1, proto.LevelBasic, true)
	admin.Admin = true
	noLevel := switchFor(device, 1, "", true)
	noLevel.Allow = true
	levelWhileOff := switchFor(device, 1, proto.LevelView, true)
	levelWhileOff.Allow = false
	for _, sw := range []proto.KeyUpdate{admin, noLevel, levelWhileOff, switchFor(host, 1, proto.LevelView, true)} {
		if err := f.s.store.setKeySwitch(account, login, device, nil, sw); !errors.Is(err, errKeyUpdate) {
			t.Fatalf("%+v: %v", sw, err)
		}
	}
	sw := switchFor(device, 1, proto.LevelBasic, true)
	want(t, "switch", f.status(me, "POST", "/api/devices/"+device+"/switch", map[string]any{"switch": sw}), http.StatusNoContent)
	if sync, _ := f.s.store.syncHost(host, "tok-"+host); len(sync.Queue) != 1 || sync.Queue[0] != sw {
		t.Fatalf("queued for its host: %+v", sync.Queue)
	}
	if err := f.s.store.setKeySwitch(account, login, device, nil, switchFor(device, 1, "", false)); !errors.Is(err, errKeyConflict) {
		t.Fatalf("a counter used twice: %v", err)
	}
	if got := f.listFor(fakeConn(account, "b")); got[device].AI.Level != proto.LevelBasic || got[host].AI != nil {
		t.Fatalf("shown on the wrong device: %+v %+v", got[device].AI, got[host].AI)
	}
}

// Turning a device off reaches its host as a signed switch, and turning it on again gives nothing
// back: the counter goes on, so the next switch is one the host applies.
func TestTurningAProxiedDeviceOffClosesItAtItsHost(t *testing.T) {
	f := newFixture(t)
	me, login, account := f.me()
	host, device := hexID(1), hexID(100)
	f.onlineHost(account, host, phone(device, "Pixel"))
	path := "/api/devices/" + device
	want(t, "enable", f.status(me, "PUT", path, nil), http.StatusNoContent)
	if err := f.s.store.setKeySwitch(account, login, device, nil, switchFor(device, 3, proto.LevelFull, true)); err != nil {
		t.Fatal(err)
	}
	f.s.forwardThumb(f.s.hosts[host], device, "aGk=", "0")
	want(t, "turn off without a switch", f.status(me, "DELETE", path, nil), http.StatusConflict)
	want(t, "turn off leaving browsers in", f.status(me, "DELETE", path, map[string]any{"switch": switchFor(device, 4, "", true)}), http.StatusBadRequest)
	off := switchFor(device, 4, "", false)
	want(t, "turn off", f.status(me, "DELETE", path, map[string]any{"switch": off}), http.StatusNoContent)
	if sync, _ := f.s.store.syncHost(host, "tok-"+host); len(sync.Queue) != 2 || sync.Queue[1] != off {
		t.Fatalf("its host learns: %+v", sync.Queue)
	}
	if _, ok := f.s.store.HostOf(account, device); ok || len(f.s.previews[device]) != 0 {
		t.Fatal("a device turned off is still reached or shown")
	}
	if d := f.listFor(fakeConn(account, "b"))[device]; d.Enabled || d.AI != nil {
		t.Fatalf("listed as only discovered again: %+v", d)
	}
	want(t, "turn on again", f.status(me, "PUT", path, nil), http.StatusNoContent)
	if d := f.listFor(fakeConn(account, "b"))[device]; !d.Enabled || d.AI.State != proto.AIOff || d.AI.Browser {
		t.Fatalf("turned on again with nothing allowed: %+v", d.AI)
	}
	if plan, err := f.s.store.keySwitchPlan(account, device); err != nil || plan.Counter != 4 {
		t.Fatalf("the next switch follows the last one: %+v %v", plan, err)
	}
	want(t, "turn off while nothing is allowed", f.status(me, "DELETE", path, nil), http.StatusNoContent)
}

func TestARuleTurnsOnOnlyNewDevicesOfTheChosenForms(t *testing.T) {
	f := newFixture(t)
	me, _, account := f.me()
	host := hexID(1)
	emulator := phone(hexID(101), "Emulator")
	emulator.Form = proto.FormEmulator
	h := f.onlineHost(account, host, phone(hexID(100), "Pixel"), emulator)
	rule := func(path string, status int, forms ...string) {
		t.Helper()
		want(t, "rule", f.status(me, "PUT", "/api/devices/"+path+"/auto-enable", map[string]any{"forms": forms}), status)
	}
	enabled := func() (ids []string) {
		_, records := f.s.store.DevicesFor(account)
		return slices.Sorted(maps.Keys(records))
	}
	rule(host, http.StatusBadRequest, proto.FormComputer)
	rule(hexID(9), http.StatusNotFound, proto.FormPhone)
	rule(host, http.StatusNoContent, proto.FormEmulator)
	if got := enabled(); !slices.Equal(got, []string{hexID(101)}) {
		t.Fatalf("turned on: %v", got)
	}
	if ai := f.listFor(fakeConn(account, "b"))[hexID(101)].AI; ai != nil {
		t.Fatalf("a rule grants access: %+v", ai)
	}
	// One turned off by hand stays off; a new one of that form follows the rule, up to the quota.
	want(t, "turn off", f.status(me, "DELETE", "/api/devices/"+hexID(101), nil), http.StatusNoContent)
	f.s.store.SetLimits(Limits{HostsPerAccount: 10, ProxiedPerHost: 1})
	second, third := emulator, emulator
	second.ID, third.ID = hexID(102), hexID(103)
	f.s.onStatus(h, proto.Msg{Proxied: []proto.ProxiedDevice{emulator, second, third}})
	if got := enabled(); !slices.Equal(got, []string{hexID(102)}) {
		t.Fatalf("after the rule: %v", got)
	}
}

// Two hosts provide one phone: the server tells each how the other entry is used, and a session
// that takes one entry ends the session on the other.
func TestLinkedEntriesAreUsedOneAtATime(t *testing.T) {
	f := newFixture(t)
	me, _, account := f.me()
	adb, app := hexID(100), hexID(3)
	pc := f.onlineHost(account, hexID(1), phone(adb, "Pixel over ADB"))
	native := f.onlineHost(account, app)
	want(t, "enable", f.status(me, "PUT", "/api/devices/"+adb, nil), http.StatusNoContent)
	want(t, "link", f.status(me, "PUT", "/api/devices/"+adb+"/link", map[string]any{"other": app}), http.StatusNoContent)
	held := func(sid string) *proto.Holder { return &proto.Holder{Session: sid, Name: "Browser " + sid} }
	onPC := func(h *proto.Holder, ai ...string) {
		d := phone(adb, "Pixel over ADB")
		d.Holder = h
		f.s.onStatus(pc, proto.Msg{Proxied: []proto.ProxiedDevice{d}, AIInput: ai})
	}
	told := func(c *conn) (list []string) {
		for _, m := range got(c) {
			switch m.Type {
			case proto.TypeLinkedUse:
				list = append(list, m.Use)
			case proto.TypeRelease:
				list = append(list, "release by "+m.By)
			}
		}
		return list
	}
	expect := func(step string, pcTold, nativeTold []string) {
		t.Helper()
		if a, b := told(pc), told(native); !slices.Equal(a, pcTold) || !slices.Equal(b, nativeTold) {
			t.Fatalf("%s: the PC heard %v, the phone %v", step, a, b)
		}
	}
	expect("linked while free", nil, nil)
	onPC(nil, adb)
	expect("AI acts over ADB", nil, []string{proto.UseAI})
	f.s.onStatus(native, proto.Msg{Holder: held("n1")})
	expect("a person opens the app's entry", []string{proto.UseHeld}, nil)
	onPC(held("p1"))
	expect("another takes it over through ADB", nil, []string{"release by Browser p1", proto.UseHeld})
	f.s.onStatus(native, proto.Msg{})
	expect("the app's session ended", []string{proto.UseFree}, nil)

	// The PC's socket drops while its session goes on, and comes back: it takes nothing over.
	f.s.mu.Lock()
	f.s.forgetHostLocked(pc.deviceID)
	f.s.mu.Unlock()
	f.s.syncLinkedUse(account)
	f.s.onStatus(native, proto.Msg{Holder: held("n2")})
	f.s.mu.Lock()
	f.s.hosts[pc.deviceID] = pc
	f.s.mu.Unlock()
	onPC(held("p1"))
	expect("back with its old session", []string{"release by Browser n2", proto.UseHeld}, []string{proto.UseFree, proto.UseHeld})

	want(t, "unlink", f.status(me, "DELETE", "/api/devices/"+adb+"/link", nil), http.StatusNoContent)
	expect("unlinked", []string{proto.UseFree}, []string{proto.UseFree})
}
