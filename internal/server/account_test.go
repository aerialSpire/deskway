package server

import (
	"encoding/json"
	"net/http"
	"testing"
)

// The account page: password and the name the account signs in with.

func TestTheAccountNameChangesAndNothingElse(t *testing.T) {
	f := newFixture(t)
	a := f.signedIn("me")
	f.s.store.putDevice("pc1", &DeviceRecord{Owner: f.id("me"), Name: "PC", TokenHash: hashToken("tok")})
	f.addAccount("friend")
	rename := func(name, password string) int {
		return f.status(a, "POST", "/api/me/name", map[string]string{"name": name, "login": password})
	}
	want(t, "wrong password", rename("xiaolin", "nope"), http.StatusForbidden)
	want(t, "not a name", rename("小林", testLogin), http.StatusBadRequest)
	want(t, "taken", rename("friend", testLogin), http.StatusConflict)
	want(t, "renamed", rename("xiaolin", testLogin), http.StatusOK)
	var me map[string]any
	if err := json.NewDecoder(f.do(a, "GET", "/api/me", nil).Body).Decode(&me); err != nil || me["user"] != "xiaolin" || me["display"] != "xiaolin" {
		t.Fatalf("me after renaming: %v %v", me, err)
	}
	want(t, "the old name no longer signs in", f.status(f.browser(), "POST", "/api/login", map[string]string{"user": "me", "login": testLogin}), http.StatusUnauthorized)
	want(t, "the new name does", f.status(f.browser(), "POST", "/api/login", map[string]string{"user": "xiaolin", "login": testLogin}), http.StatusOK)
	if n := len(f.s.deviceList(&conn{user: f.id("me")})); n != 1 {
		t.Fatalf("the account's computers stay with it: %d", n)
	}
	want(t, "still signed in", f.status(a, "GET", "/api/me", nil), http.StatusOK)
	want(t, "the same name again is fine", rename("xiaolin", testLogin), http.StatusOK)
}
