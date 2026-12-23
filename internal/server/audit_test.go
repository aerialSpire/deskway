package server

import (
	"encoding/json"
	"testing"

	"deskway/internal/proto"
)

// A page of a computer's recorded AI calls goes to the page of its account that asked, and to
// no other: not another account's, and an AI client's login cannot ask.
func TestARecordedPageGoesOnlyToThePageThatAsked(t *testing.T) {
	f := signalingFixture(t)
	b := f.browserSocket(f.srv.URL, f.signedIn("me"))
	other := f.browserSocket(f.srv.URL, f.signedIn("me"))
	friend := f.browserSocket(f.srv.URL, f.signedIn("friend"))
	pc1 := f.hostSocket(f.srv.URL, "pc1")
	query := json.RawMessage(`{"limit":50,"tool":"run"}`)

	friend.send(proto.Msg{Type: proto.TypeAuditReq, Device: "pc1", Query: query})
	pc1.none(proto.TypeAuditReq, "")
	b.send(proto.Msg{Type: proto.TypeAuditReq, Probe: "attempt:2", Device: "pc1", Query: query})
	ask := pc1.next(proto.TypeAuditReq)
	if ask.Probe == "" || string(ask.Query) != `{"limit":50,"target":"pc1","tool":"run"}` {
		t.Fatalf("asked: %+v", ask)
	}
	page := json.RawMessage(`{"calls":[],"total":0,"clients":[],"tools":[]}`)
	pc1.send(proto.Msg{Type: proto.TypeAudit, Probe: "forged", Page: page})
	pc1.send(proto.Msg{Type: proto.TypeAudit, Probe: ask.Probe, Page: page})
	if got := b.next(proto.TypeAudit); got.Probe != "attempt:2" || got.Device != "pc1" || string(got.Page) != string(page) {
		t.Fatalf("answered: %+v", got)
	}
	other.none(proto.TypeAudit, "")
	friend.none(proto.TypeAudit, "")
	if !aiMay(proto.Msg{Type: proto.TypeLocate}) || aiMay(proto.Msg{Type: proto.TypeAuditReq}) {
		t.Fatal("an AI client's login may say where it runs, not read the record")
	}
}

// The record of a device a host proxies is read from its host, limited to that device's calls
// whatever the page asked; a device nobody turned on is not reached.
func TestARecordOfAProxiedDeviceComesFromItsHostForThatDeviceOnly(t *testing.T) {
	f := signalingFixture(t)
	b := f.browserSocket(f.srv.URL, f.signedIn("me"))
	pc1 := f.hostSocket(f.srv.URL, "pc1")
	phoneID := hexID(7)
	query := json.RawMessage(`{"limit":50,"target":"` + hexID(8) + `"}`)
	b.send(proto.Msg{Type: proto.TypeAuditReq, Device: phoneID, Query: query})
	pc1.none(proto.TypeAuditReq, "")
	if err := f.s.store.EnableProxied(f.id("me"), "pc1", phone(phoneID, "Pixel")); err != nil {
		t.Fatal(err)
	}
	b.send(proto.Msg{Type: proto.TypeAuditReq, Device: phoneID, Query: query})
	ask := pc1.next(proto.TypeAuditReq)
	var q map[string]any
	if err := json.Unmarshal(ask.Query, &q); err != nil || q["target"] != phoneID || q["limit"] != float64(50) {
		t.Fatalf("asked: %s", ask.Query)
	}
}

// Pausing, resuming and ending an AI session reaches the host it runs at, from a browser of its
// account and for a session that is there only.
func TestAIControlReachesOnlyASessionOfTheAccountsHost(t *testing.T) {
	f := signalingFixture(t)
	b := f.browserSocket(f.srv.URL, f.signedIn("me"))
	friend := f.browserSocket(f.srv.URL, f.signedIn("friend"))
	pc1 := f.hostSocket(f.srv.URL, "pc1")
	pc1.send(proto.Msg{Type: proto.TypeStatus, AISessions: []proto.Holder{{Session: "a1", Name: "Claude", Established: true}}})
	b.next(proto.TypeDevices)
	control := func(p *peer, session, action string) {
		p.send(proto.Msg{Type: proto.TypeAIControl, Device: "pc1", Session: session, Action: action})
	}
	control(friend, "a1", "pause")
	control(b, "a2", "pause")
	control(b, "a1", "grant")
	pc1.none(proto.TypeAIControl, "")
	control(b, "a1", "pause")
	if got := pc1.next(proto.TypeAIControl); got.Session != "a1" || got.Action != "pause" {
		t.Fatalf("passed on: %+v", got)
	}
	if aiMay(proto.Msg{Type: proto.TypeAIControl}) {
		t.Fatal("an AI client's login controls AI sessions")
	}
}
