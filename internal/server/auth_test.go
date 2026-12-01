package server

import (
	"net/http"
	"strings"
	"testing"
)

// Signing in: a password alone gets no session, the session cookie.

func TestWrongPasswordCreatesNoRequest(t *testing.T) {
	f := newFixture(t)
	c := f.browser()
	want(t, "wrong password", f.status(c, "POST", "/api/login", loginCredential{User: "me", Login: "nope"}), http.StatusUnauthorized)
	if n := len(f.pending()); n != 0 {
		t.Errorf("%d requests after a wrong password", n)
	}
}

func TestForgedSessionCookieIsRejected(t *testing.T) {
	f := newFixture(t)
	first := f.signedIn("me")
	u := first.Jar.Cookies(mustURL(f.srv.URL))
	var browser string
	for _, c := range u {
		if c.Name == sessionCookie {
			browser = strings.Split(c.Value, ".")[0]
		}
	}
	req, _ := http.NewRequest("GET", f.srv.URL+"/api/me", nil)
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: browser + ".9999999999.deadbeef"})
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	want(t, "forged cookie", res.StatusCode, http.StatusUnauthorized)
}

// Labels are English: browser and system names are brand names, and the fallbacks match them.
func TestBrowserLabel(t *testing.T) {
	for _, c := range []struct{ ua, want string }{
		{"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0", "Edge · Windows"},
		{"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", "Safari · iPhone"},
		{"curl/8.0", "Browser · Unknown"},
		{"", "Browser · Unknown"},
	} {
		if got := browserLabel(c.ua); got != c.want {
			t.Errorf("browserLabel(%q) = %q, want %q", c.ua, got, c.want)
		}
	}
}
