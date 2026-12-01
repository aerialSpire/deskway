package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"deskway/internal/proto"
)

// While a store is open, a second one cannot open the file: its saves would overwrite each
// other.
func TestTheStateFileHasOneOwner(t *testing.T) {
	f := newFixture(t)
	if _, err := OpenStore(f.data); !errors.Is(err, ErrLocked) {
		t.Fatalf("second open: %v", err)
	}
	if err := f.s.store.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := OpenStore(f.data)
	if err != nil {
		t.Fatalf("open after close: %v", err)
	}
	s.Close()
}

func TestStateReplacementWhileSnapshotIsOpen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	s, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	snapshot, err := openStateSnapshot(path)
	if err != nil {
		t.Fatal(err)
	}

	s.Users["operator"] = &User{Name: "me", Admin: true}
	var previous, current Store
	snapshotDone := make(chan error)
	time.AfterFunc(50*time.Millisecond, func() {
		err := json.NewDecoder(snapshot).Decode(&previous)
		snapshotDone <- errors.Join(err, snapshot.Close())
	})
	saveErr := s.saveLocked()
	if err := <-snapshotDone; err != nil {
		t.Fatalf("read and close snapshot: %v", err)
	}
	if saveErr != nil {
		t.Fatal(saveErr)
	}
	if err := readState(path, &current); err != nil {
		t.Fatal(err)
	}
	if previous.HasAdmin() || !current.HasAdmin() {
		t.Fatal("expected the open snapshot to keep its original state and a new read to see the replacement")
	}
}

func TestLoadClearsRetiredCredentials(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	const hash = noHash
	state := `{"users":{"admin":{"name":"me","admin":true,"hash":"` + hash + `"},
		"member":{"name":"friend","hash":"` + hash + `","must_change":true,"had_browser":true}},
		"browsers":{"admin-browser":{"owner":"admin","approved":true},
		"member-browser":{"owner":"member","approved":true},"waiting":{"owner":"member"},
		"member-ai":{"owner":"member","approved":true,"role":"` + proto.RoleAI + `"}}}`
	if err := os.WriteFile(path, []byte(state), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+".super", []byte("old hash file"), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	list, err := s.Members()
	if err != nil || len(list) != 1 || !list[0].NeedsSetup || list[0].LinkExpiry != 0 {
		t.Fatalf("members after load: %+v, %v", list, err)
	}
	if s.Users["member"].Hash != "" || s.Users["admin"].Hash != hash {
		t.Fatal("load should clear only the unused password")
	}
	server := &Server{store: s}
	for browser, owner := range map[string]string{"admin-browser": "admin", "member-browser": "", "member-ai": "member"} {
		req := httptest.NewRequest("GET", "/api/me", nil)
		res := httptest.NewRecorder()
		server.issueSession(res, req, browser)
		req.AddCookie(res.Result().Cookies()[0])
		if got, _ := server.sessionOf(req); got != owner {
			t.Errorf("session %s: owner %q, want %q", browser, got, owner)
		}
	}
	if len(s.Browsers) != 2 || s.BrowserRole("member-ai") != proto.RoleAI {
		t.Fatal("load should clear the unfinished account's browsers and preserve its AI client")
	}
	if _, err := os.Stat(path + ".super"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("retired recovery file: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(data), "must_change") || strings.Contains(string(data), "had_browser") {
		t.Fatalf("retired account fields were kept: %v", err)
	}
}

func TestLoadDropsRetiredPolicyEntries(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	state := `{"users":{
		"admin":{"name":"me","admin":true,"device_log":[
			{"op":"policy","keys":false,"ts":1,"by":"ZA","sig":"cw"},
			{"op":"add","cred":"ZA","ts":2},
			{"op":"policy","keys":true,"ts":3,"by":"ZA","sig":"cw"},
			{"op":"rename","cred":"ZA","name":"browser","ts":4,"by":"ZA","sig":"cw"},
			{"op":"remove","cred":"Yg","ts":5,"by":"ZA","sig":"cw"}]},
		"member":{"name":"friend","device_log":[{"op":"policy","keys":false,"ts":1}]},
		"empty":{"name":"empty"}
	}}`
	if err := os.WriteFile(path, []byte(state), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	var saved Store
	if err := readState(path, &saved); err != nil {
		t.Fatal(err)
	}
	wantLogs := map[string][]proto.LogEntry{
		"admin": {
			{Op: proto.OpAdd, Cred: "ZA", TS: 2},
			{Op: proto.OpRename, Cred: "ZA", Name: "browser", TS: 4, By: "ZA", Sig: "cw"},
			{Op: proto.OpRemove, Cred: "Yg", TS: 5, By: "ZA", Sig: "cw"},
		},
		"member": nil,
		"empty":  nil,
	}
	for id, want := range wantLogs {
		if got, _ := s.DeviceLog(id); !slices.Equal(got, want) {
			t.Errorf("%s: loaded log = %+v, want %+v", id, got, want)
		}
		if got := saved.Users[id].DeviceLog; !slices.Equal(got, want) {
			t.Errorf("%s: saved log = %+v, want %+v", id, got, want)
		}
	}
}

func TestAppendDeviceLogKeepsNewestSupportedEntries(t *testing.T) {
	s := &Store{Users: map[string]*User{"admin": {}}}
	for ts := range int64(maxLog) {
		s.appendLogLocked("admin", proto.LogEntry{Op: proto.OpAdd, TS: ts})
	}
	rename := proto.LogEntry{Op: proto.OpRename, TS: maxLog}
	remove := proto.LogEntry{Op: proto.OpRemove, TS: maxLog + 1}
	s.appendLogLocked("admin", rename)
	s.appendLogLocked("admin", proto.LogEntry{Op: "policy"})
	s.appendLogLocked("admin", proto.LogEntry{Op: "unknown"})
	s.appendLogLocked("admin", remove)

	got, _ := s.DeviceLog("admin")
	if len(got) != maxLog || got[0].TS != 2 || got[maxLog-2] != rename || got[maxLog-1] != remove {
		t.Fatalf("expected the newest %d supported entries, got %d entries", maxLog, len(got))
	}
}

func openApprovalTestStore(t *testing.T) *Store {
	t.Helper()
	s, err := OpenStore(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	s.Users["admin"] = &User{}
	return s
}

func TestAskApprovalPreservesConcurrentApproval(t *testing.T) {
	s := openApprovalTestStore(t)
	now := time.Now().Unix()
	waiting := BrowserRecord{Owner: "admin", Created: now, Code: "123456", Key: &proto.BrowserKey{Cred: "Yg"}}
	if _, err := s.AskApproval("browser", waiting); err != nil {
		t.Fatal(err)
	}
	if got, err := s.LoginBrowser("browser", "admin", "", now); got != LoginWaiting || err != nil {
		t.Fatalf("login before approval = %v, %v", got, err)
	}
	if found, err := s.Approve("admin", "other", "browser", "browser", true, nil, pendingBrowserTTL); !found || err != nil {
		t.Fatalf("approve = %v, %v", found, err)
	}
	approved := *s.Browsers["browser"]
	if _, err := s.AskApproval("browser", BrowserRecord{Owner: "admin", Created: now + 1, Code: "654321"}); err != nil {
		t.Fatal(err)
	}
	if got := *s.Browsers["browser"]; got != approved {
		t.Fatalf("stale login changed the approved record: %+v", got)
	}
	if got, err := s.CollectApproval("browser", pendingBrowserTTL); got != PickupReady || err != nil {
		t.Fatalf("pickup after stale login = %v, %v", got, err)
	}
}

func TestRequestBrowserApprovalSkipsEndorsedKey(t *testing.T) {
	s := openApprovalTestStore(t)
	now := time.Now().Unix()
	key := proto.BrowserKey{Cred: "Yg", Alg: -7, Key: "a2V5", Name: "Browser"}
	signer := newAIDevice(t)
	approver := proto.BrowserKey{Cred: "YQ", Alg: -7, Key: signer.key["key"].(string)}
	s.Browsers["browser"] = &BrowserRecord{Owner: "admin", Approved: true, Key: &key}
	s.Browsers["other"] = &BrowserRecord{Owner: "admin", Approved: true, Key: &approver}
	s.Users["admin"].DeviceLog = []proto.LogEntry{key.AddEntry(proto.Proof{TS: now})}
	if code, err := s.RequestBrowserApproval("admin", "browser", now, pendingBrowserTTL); code != key.Code() || err != nil {
		t.Fatalf("unsigned key request = %q, %v", code, err)
	}
	proof := &proto.Proof{TS: now, By: approver.Cred, Sig: signer.sign(t, key.Endorsement(now))}
	if found, err := s.Approve("admin", "other", "browser", "browser", true, proof, pendingBrowserTTL); !found || err != nil {
		t.Fatalf("signed endorsement = %v, %v", found, err)
	}
	if found, err := s.RenameBrowser("admin", "browser", "Renamed", nil); !found || err != nil {
		t.Fatalf("rename = %v, %v", found, err)
	}
	if code, err := s.RequestBrowserApproval("admin", "browser", now, pendingBrowserTTL); code != "" || err != nil {
		t.Fatalf("endorsed key request = %q, %v", code, err)
	}
	if len(s.Approvals("admin", pendingBrowserTTL)) != 0 || len(s.Users["admin"].DeviceLog) != 2 {
		t.Fatal("request for an endorsed key must leave approvals and the log unchanged")
	}
}

func TestPendingApprovalCapPrunesExpiredRequests(t *testing.T) {
	for _, kind := range []string{"new", "refresh", "reapproval"} {
		t.Run(kind, func(t *testing.T) {
			s := openApprovalTestStore(t)
			now := time.Now().Unix()
			expired := now - int64(pendingBrowserTTL/time.Second) - 60
			for i := range maxPendingPerUser {
				s.Browsers[fmt.Sprint(i)] = &BrowserRecord{Owner: "admin", Created: now - 60 + int64(i)}
			}
			s.Browsers["abandoned"] = &BrowserRecord{Owner: "admin", Created: expired}
			s.Browsers["signed-in"] = &BrowserRecord{Owner: "admin", Approved: true, Reapproval: true,
				Created: expired, Code: "123456", Key: &proto.BrowserKey{Cred: "Yg"}}
			request := BrowserRecord{Owner: "admin", Created: now, Code: "234567"}
			if kind == "refresh" {
				s.Browsers["request"] = &BrowserRecord{Owner: "admin", Created: expired, Code: "345678"}
			}
			if kind == "reapproval" {
				if _, err := s.RequestBrowserApproval("admin", "signed-in", now, pendingBrowserTTL); !errors.Is(err, errTooMany) {
					t.Fatalf("reapproval at capacity = %v", err)
				}
			} else {
				if _, err := s.AskApproval("request", request); err != nil {
					t.Fatal(err)
				}
				if s.Browsers["0"] != nil || s.Browsers["request"].Created != now {
					t.Fatal("the request should take the oldest live request's place")
				}
			}
			if got := len(s.Approvals("admin", pendingBrowserTTL)); got != maxPendingPerUser {
				t.Fatalf("live requests = %d, want %d", got, maxPendingPerUser)
			}
			var saved Store
			if err := readState(s.path, &saved); err != nil {
				t.Fatal(err)
			}
			if saved.Browsers["abandoned"] != nil {
				t.Fatal("expired waiting browser still on disk")
			}
			if b := saved.Browsers["signed-in"]; b == nil || !b.Approved || b.Reapproval || b.Code != "" || b.Key == nil {
				t.Fatalf("expired reapproval should leave the signed-in browser intact: %+v", b)
			}
		})
	}
}
