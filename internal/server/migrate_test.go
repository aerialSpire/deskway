package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"deskway/internal/proto"
)

// A format 2 state as the release before devices wrote it: one host that allowed AI with
// administrator rights, one that turned AI off, one never switched, with grants, links and AI
// clients that must all survive.
const format2State = `{
  "format": 2,
  "cookie_key": "ck",
  "turn_secret": "ts",
  "users": {"acct": {"name": "me", "hash": "h", "salt": "s", "epoch": 3, "display": "Me", "created": 1}},
  "devices": {
    "aaaa": {"owner": "acct", "name": "Desk", "os": "windows", "token_hash": "th1", "key_status": "ready", "key_epoch": 3,
             "granted": {"g1": true}, "switch_counter": 9, "switch_allow": true, "switch_admin": true, "tools": ["run"], "version": 17},
    "bbbb": {"owner": "acct", "name": "Mac", "os": "macos", "token_hash": "th2", "key_status": "ready", "key_epoch": 3, "switch_counter": 4, "switch_allow": false,
             "key_updates": [{"kind": "ai-switch", "id": "u1", "epoch": 3, "counter": 4, "mac": "m"}]},
    "cccc": {"owner": "acct", "name": "Box", "os": "linux", "token_hash": "th3"}
  },
  "retired_hosts": {"dddd": true},
  "browsers": {"b1": {"owner": "acct", "label": "Phone", "ip": "", "approved": true, "created": 1, "role": "ai",
                      "approval": {"id": "g1", "ai_id": "b1", "key": "k", "epoch": 3, "mac": "m"}}}
}`

func writeState(t *testing.T, raw string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "state.json")
	if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestFormat2StateMigratesKeepingIDsAndAuthority(t *testing.T) {
	path := writeState(t, format2State)
	s, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()

	var saved Store
	raw, _ := os.ReadFile(path)
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Format != stateVersion || bytes.Contains(raw, []byte(`"devices"`)) || bytes.Contains(raw, []byte("switch_allow")) {
		t.Fatalf("not migrated on disk: %s", raw)
	}
	desk := saved.Hosts["aaaa"]
	if desk == nil || desk.Name != "Desk" || desk.TokenHash != "th1" || desk.KeyEpoch != 3 || !desk.Granted["g1"] || desk.Version != 17 {
		t.Fatalf("host record changed: %+v", desk)
	}
	if want := (DeviceSwitch{Counter: 9, AI: true, Level: proto.LevelFull, Browser: true, Admin: true}); desk.Switch == nil || *desk.Switch != want {
		t.Fatalf("AI that was on keeps everything it had: %+v", desk.Switch)
	}
	if want := (DeviceSwitch{Counter: 4, Browser: true}); saved.Hosts["bbbb"].Switch == nil || *saved.Hosts["bbbb"].Switch != want {
		t.Fatalf("AI that was off stays off and keeps its counter: %+v", saved.Hosts["bbbb"].Switch)
	}
	// It was away when its switch changed: the switch as signed still waits for it.
	if waiting := (proto.KeyUpdate{Kind: "ai-switch", ID: "u1", Epoch: 3, Counter: 4, MAC: "m"}); len(saved.Hosts["bbbb"].KeyUpdates) != 1 || saved.Hosts["bbbb"].KeyUpdates[0] != waiting {
		t.Fatalf("a waiting switch changed: %+v", saved.Hosts["bbbb"].KeyUpdates)
	}
	if saved.Hosts["cccc"].Switch != nil {
		t.Fatalf("a host never switched has no switch: %+v", saved.Hosts["cccc"].Switch)
	}
	if !saved.RetiredHosts["dddd"] || saved.Browsers["b1"].Approval.ID != "g1" || saved.Users["acct"].Epoch != 3 || saved.CookieKey != "ck" {
		t.Fatalf("other records lost: %s", raw)
	}
	backup, err := os.ReadFile(path + ".format-2")
	if err != nil || string(backup) != format2State {
		t.Fatalf("older state kept as it was: %v", err)
	}
}

func TestMigrationIsRepeatableAndKeepsTheFirstBackup(t *testing.T) {
	once, err := migrateState([]byte(format2State))
	if err != nil {
		t.Fatal(err)
	}
	again, err := migrateState(once)
	if err != nil || !bytes.Equal(once, again) {
		t.Fatalf("migrating a migrated state changed it: %v", err)
	}
	// An upgrade interrupted before the save leaves format 2 on disk: the next start migrates it
	// again to the same result, and the backup made the first time stays.
	path := writeState(t, format2State)
	if err := keepOlderState(path); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+".format-2", []byte("first"), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	if b, _ := os.ReadFile(path + ".format-2"); string(b) != "first" {
		t.Fatalf("backup replaced: %q", b)
	}
	s, err = OpenStore(path)
	if err != nil {
		t.Fatalf("a migrated state opens again: %v", err)
	}
	defer s.Close()
	if len(s.Hosts) != 3 || s.Hosts["aaaa"].Switch.Counter != 9 {
		t.Fatalf("second start: %+v", s.Hosts)
	}
}

func TestStateOfUnknownFormatIsRefused(t *testing.T) {
	for _, raw := range []string{`{"format":1,"users":{},"devices":{},"browsers":{}}`, `{"format":99,"users":{},"hosts":{},"browsers":{}}`, `{"users":{}}`} {
		path := writeState(t, raw)
		if s, err := OpenStore(path); err == nil {
			s.Close()
			t.Fatalf("opened %s", raw)
		}
		if b, _ := os.ReadFile(path); string(b) != raw {
			t.Fatalf("refused state was changed: %s", b)
		}
	}
}
