package server

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/xml"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"

	"deskway/web"
)

func TestLocalGuideRoutes(t *testing.T) {
	ca := testLocalCA(t)
	h, err := ca.GuideHandler(web.Files(), 18499)
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		method, path string
		status       int
		content      string
	}{
		{"GET", "/", 200, "text/html; charset=utf-8"},
		{"GET", "/local/ca.crt", 200, "application/x-x509-ca-cert"},
		{"GET", "/local/ca.mobileconfig", 200, "application/x-apple-aspen-config"},
		{"GET", "/api/me", 404, ""},
		{"GET", "/setup", 404, ""},
		{"GET", "/local/guide.js", 404, ""},
		{"GET", "/design.css", 404, ""},
		{"GET", "/local/ca.crt/", 404, ""},
		{"POST", "/", 404, ""},
		{"HEAD", "/local/ca.crt", 404, ""},
	} {
		t.Run(tt.method+" "+tt.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			h.ServeHTTP(w, httptest.NewRequest(tt.method, tt.path, nil))
			want(t, tt.path, w.Code, tt.status)
			if tt.content != "" && w.Header().Get("Content-Type") != tt.content {
				t.Fatalf("content type = %q, want %q", w.Header().Get("Content-Type"), tt.content)
			}
			switch {
			case tt.path == "/" && tt.status == 200:
				for _, value := range []string{ca.Fingerprint(), `href="https://` + ca.Hostname() + `.local:18499"`, `data-certificate-name="Deskway 客廳 &amp; Office"`, "Trust the Deskway certificate", "shown on the computer running the Deskway server", "data:text/css"} {
					if !strings.Contains(w.Body.String(), value) {
						t.Fatalf("missing %q from guide", value)
					}
				}
			case tt.path == "/local/ca.crt" && tt.status == 200:
				if !bytes.Equal(w.Body.Bytes(), ca.root.Raw) {
					t.Fatal("expected DER CA")
				}
			}
		})
	}
}

func TestLocalHTTPSCertificateRoute(t *testing.T) {
	ca := testLocalCA(t)
	f := emptyFixture(t, func(s *Server) { s.EnableLocalMode(ca, 18498, nil) }, httptest.NewTLSServer)
	res := f.do(f.browser(), "GET", "/local/ca.crt", nil)
	want(t, "HTTPS CA download", res.StatusCode, http.StatusOK)
	if res.Header.Get("Content-Type") != "application/x-x509-ca-cert" {
		t.Fatal("expected a CA certificate on HTTPS")
	}
	if res.Header.Get("Strict-Transport-Security") != "" {
		t.Fatal("HSTS would prevent access to the HTTP guide on the same hostname")
	}
	want(t, "relay enrollment disabled", f.status(f.browser(), "POST", "/api/relays/join", nil), http.StatusMethodNotAllowed)
}

func TestMeReportsLocalMode(t *testing.T) {
	for _, local := range []bool{false, true} {
		var fingerprint any
		f := newHTTPFixture(t, func(s *Server) {
			if local {
				ca := testLocalCA(t)
				s.EnableLocalMode(ca, 18498, nil)
				fingerprint = ca.Fingerprint()
			}
		}, httptest.NewTLSServer)
		res := f.do(f.signedIn("me"), "GET", "/api/me", nil)
		want(t, "account payload", res.StatusCode, http.StatusOK)
		var me map[string]any
		f.decode(res, &me)
		if me["local_mode"] != local {
			t.Fatalf("local_mode = %v, want %t", me["local_mode"], local)
		}
		if me["local_ca_fingerprint"] != fingerprint {
			t.Fatalf("local_ca_fingerprint = %v, want %v", me["local_ca_fingerprint"], fingerprint)
		}
		if _, present := me["local_guide_url"]; present {
			t.Fatalf("local_guide_url should be omitted: %v", me)
		}
	}
}

func TestLocalPasswordOriginComesFromTheTLSListener(t *testing.T) {
	ca := testLocalCA(t)
	s := &Server{local: ca}
	for _, test := range []struct {
		name, host, sni, ip, want string
		port                      int
	}{
		{"default port", "localhost", "localhost", "127.0.0.1", "https://" + ca.dnsName, 443},
		{"custom port", "localhost:8443", "localhost", "::1", "https://" + ca.dnsName + ":8443", 8443},
		{"LAN name", ca.dnsName, ca.dnsName, "192.168.0.1", "", 8443},
		{"LAN IPv4", "192.168.0.1:8443", "", "192.168.0.1", "https://" + ca.dnsName + ":8443", 8443},
		{"LAN IPv6", "[fd00::1]:8443", "", "fd00::1", "https://" + ca.dnsName + ":8443", 8443},
		{"different IP", "192.168.0.2", "", "192.168.0.1", "", 8443},
		{"non-loopback listener", "localhost", "localhost", "192.168.0.1", "", 8443},
		{"mismatched SNI", "192.168.0.1", ca.dnsName, "192.168.0.1", "", 8443},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "https://localhost:4443/api/login/salt", nil)
			r.Host = test.host
			r.TLS = &tls.ConnectionState{ServerName: test.sni}
			r = r.WithContext(context.WithValue(r.Context(), http.LocalAddrContextKey, &net.TCPAddr{
				IP: net.ParseIP(test.ip), Port: test.port,
			}))
			if got := s.localPasswordOrigin(r); got != test.want {
				t.Fatalf("password origin = %q, want %q", got, test.want)
			}
		})
	}
}

func TestLocalGuideURL(t *testing.T) {
	for _, tt := range []struct {
		host, advertised, want string
	}{
		{"192.168.1.7:8443", "192.168.1.2", "http://192.168.1.7:8080/"},
		{"10.0.0.7", "", "http://10.0.0.7:8080/"},
		{"localhost:8443", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"hub.local", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"[fd00::7]:8443", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"[::ffff:10.0.0.7]:8443", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"127.0.0.1:8443", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"169.254.1.7", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"203.0.113.7", "192.168.1.2", "http://192.168.1.2:8080/"},
		{"localhost", "", ""},
	} {
		t.Run(tt.host, func(t *testing.T) {
			advertised, _ := netip.ParseAddr(tt.advertised)
			if got := localGuideURL(tt.host, 8080, func() netip.Addr { return advertised }); got != tt.want {
				t.Errorf("guide URL = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestLocalMobileconfig(t *testing.T) {
	ca := testLocalCA(t)
	h, err := ca.GuideHandler(web.Files(), 18499)
	if err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/local/ca.mobileconfig", nil))
	type dictionary struct {
		Keys     []string `xml:"key"`
		Strings  []string `xml:"string"`
		Versions []int    `xml:"integer"`
		Data     []string `xml:"data"`
	}
	var plist struct {
		XMLName xml.Name `xml:"plist"`
		Dict    struct {
			dictionary
			Payloads []dictionary `xml:"array>dict"`
		} `xml:"dict"`
	}
	if err := xml.Unmarshal(w.Body.Bytes(), &plist); err != nil {
		t.Fatal(err)
	}
	profile := plist.Dict
	if len(profile.Payloads) != 1 || len(profile.Strings) != 4 ||
		profile.Strings[0] != "Configuration" || profile.Strings[3] != "Deskway 客廳 & Office" {
		t.Fatalf("invalid configuration profile: %+v", profile)
	}
	cert := profile.Payloads[0]
	if len(cert.Strings) != 5 || cert.Strings[0] != "com.apple.security.root" ||
		cert.Strings[2] == profile.Strings[2] || len(cert.Data) != 1 {
		t.Fatalf("invalid certificate payload: %+v", cert)
	}
	der, err := base64.StdEncoding.DecodeString(cert.Data[0])
	if err != nil || !bytes.Equal(der, ca.root.Raw) {
		t.Fatal("root payload did not contain the CA")
	}
}
