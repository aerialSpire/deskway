package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"deskway/internal/proto"
	"deskway/web"
)

func TestWebClientResponses(t *testing.T) {
	client := newWebClient(web.Files())
	handler := securityHeaders(client, false)
	for _, tc := range []struct {
		url   string
		gzip  bool
		cache string
	}{
		{"/", true, "no-cache"},
		{"/index.html", true, "no-cache"},
		{"/setup", true, "no-cache"},
		{"/sw.js", true, "no-cache"},
		{"/manifest.json", true, "no-cache"},
		{"/proto/password-unicode.js", true, "no-cache"},
		{"/icons/mark-controller.svg", false, "no-cache"},
		{client.prefix() + "js/main.js", true, "public, max-age=31536000, immutable"},
		{client.prefix() + "styles/app.css", true, "public, max-age=31536000, immutable"},
		{client.prefix() + "fonts/InterVariable-latin.woff2", false, "public, max-age=31536000, immutable"},
		{client.prefix() + "icons/icon-192.png", false, "public, max-age=31536000, immutable"},
		{client.prefix() + "manifest.json", true, "public, max-age=31536000, immutable"},
	} {
		t.Run(tc.url, func(t *testing.T) {
			request := func(method, encoding, tag string) *httptest.ResponseRecorder {
				w := httptest.NewRecorder()
				r := httptest.NewRequest(method, tc.url, nil)
				r.Header.Set("Accept-Encoding", encoding)
				r.Header.Set("If-None-Match", tag)
				handler.ServeHTTP(w, r)
				return w
			}
			raw := request("GET", "gzip;q=0, *;q=1", "")
			w := request("GET", "br, gzip;q=0.8", "")
			tag := w.Header().Get("ETag")
			if w.Code != 200 || w.Header().Get("Cache-Control") != tc.cache || tag == "" ||
				w.Header().Get("Content-Length") != strconv.Itoa(w.Body.Len()) {
				t.Fatalf("status = %d, headers = %v", w.Code, w.Header())
			}
			if tc.gzip {
				if w.Header().Get("Content-Encoding") != "gzip" || w.Header().Get("Vary") != "Accept-Encoding" ||
					raw.Header().Get("ETag") == tag || raw.Header().Get("Content-Encoding") != "" {
					t.Fatalf("negotiation: gzip = %v, identity = %v", w.Header(), raw.Header())
				}
				reader, err := gzip.NewReader(w.Body)
				if err != nil {
					t.Fatal(err)
				}
				actual, err := io.ReadAll(reader)
				reader.Close()
				if err != nil || !bytes.Equal(actual, raw.Body.Bytes()) {
					t.Fatalf("gzip round trip: %v", err)
				}
			} else if w.Header().Get("Content-Encoding") != "" || !bytes.Equal(w.Body.Bytes(), raw.Body.Bytes()) {
				t.Fatalf("binary asset was changed: %v", w.Header())
			}
			if kept := request("GET", "gzip", tag); kept.Code != 304 || kept.Body.Len() != 0 ||
				kept.Header().Get("Cache-Control") != tc.cache || kept.Header().Get("ETag") != tag {
				t.Fatalf("conditional response: %d %v", kept.Code, kept.Header())
			}
			if head := request("HEAD", "gzip", ""); head.Code != 200 || head.Body.Len() != 0 ||
				!reflect.DeepEqual(head.Header(), w.Header()) {
				t.Fatalf("HEAD response: %d %v", head.Code, head.Header())
			}
		})
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/v/000000000000/js/main.js", nil))
	if w.Code != http.StatusNotFound || w.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("unknown version: %d %v", w.Code, w.Header())
	}
}

func TestWebClientGraph(t *testing.T) {
	client := newWebClient(web.Files())
	var graph clientGraph
	if err := json.Unmarshal(client.files["client-build.json"].body, &graph); err != nil {
		t.Fatal(err)
	}
	if graph.Version != client.version || graph.Protocol != proto.Version || len(graph.Texts) != 7 {
		t.Fatalf("invalid graph: %v", graph)
	}
	for _, asset := range []string{"js/client.js", "js/main.js", "js/page-head.js", "styles/app.css", "styles/tokens.css", "styles/components/menu.css", "styles/tools/terminal/panes.css", unicodeTable, "fonts/InterVariable-latin.woff2"} {
		if graph.First[asset] == 0 || graph.Later[asset] != 0 {
			t.Errorf("%s should only be in the first group", asset)
		}
	}
	for _, asset := range []string{"js/frames/workspace/page.js", "vendor/xterm.mjs", "vendor/xterm.css", "vendor/addon-webgl.mjs", "fonts/MapleMonoNL-Regular.ttf.woff2"} {
		if graph.Later[asset] == 0 || graph.First[asset] != 0 {
			t.Errorf("%s should only be in the second group", asset)
		}
	}
	// Every module of the client is kept with it, but the tests' own and the guard index.html loads before it.
	apart := map[string]bool{"js/frames/app/test-api.js": true, "js/boot-guard.js": true}
	for name := range client.files {
		module := strings.HasPrefix(name, "js/") || path.Ext(name) == ".mjs"
		if module && !apart[name] && graph.First[name] == 0 && graph.Later[name] == 0 {
			t.Errorf("%s is not kept with the client", name)
		}
	}
	groups := []map[string]int{graph.First, graph.Later}
	for _, texts := range graph.Texts {
		groups = append(groups, texts)
	}
	for _, files := range groups {
		for name, size := range files {
			a := client.files[name]
			if size == 0 || a.gzip != nil && size != len(a.gzip) || a.gzip == nil && size != len(a.body) {
				t.Errorf("wrong size for %s: %d", name, size)
			}
		}
	}
}

// Each deploy replaces the server's client assets. Browsers still use the real sign-in,
// signaling, graph and static responses, and the same worker across versions.
func TestWebClientBrowser(t *testing.T) {
	if os.Getenv("DESKWAY_TEST_WEB_BROWSER") != "1" {
		t.Skip("set DESKWAY_TEST_WEB_BROWSER=1 to run the loopback Chromium test")
	}
	builds := make([]*webClient, 3)
	builds[0] = newWebClient(web.Files())
	updated := func(protocol int, marker string) *webClient {
		t.Helper()
		source := fstest.MapFS{}
		if err := fs.WalkDir(web.Files(), ".", func(name string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			data, err := fs.ReadFile(web.Files(), name)
			source[name] = &fstest.MapFile{Data: data}
			return err
		}); err != nil {
			t.Fatal(err)
		}
		source["js/core/proto.js"].Data = bytes.Replace(source["js/core/proto.js"].Data,
			[]byte("PROTOCOL_VERSION = "+strconv.Itoa(proto.Version)), []byte("PROTOCOL_VERSION = "+strconv.Itoa(protocol)), 1)
		source["index.html"].Data = append(source["index.html"].Data, []byte("<!-- "+marker+" -->")...)
		client := newWebClient(source)
		var graph clientGraph
		if err := json.Unmarshal(client.files["client-build.json"].body, &graph); err != nil {
			t.Fatal(err)
		}
		graph.Protocol = protocol
		data, _ := json.Marshal(graph)
		client.files["client-build.json"] = makeWebAsset("client-build.json", data)
		return client
	}
	builds[1] = updated(proto.Version, "second")
	builds[2] = updated(proto.Version+1, "third")
	var mu sync.Mutex
	var deployed, failures int
	var failFile string
	var paths []string
	var f *fixture
	f = newHTTPFixture(t, func(s *Server) { s.web = builds[0] }, func(api http.Handler) *httptest.Server {
		staticHeaders := make([]http.Handler, len(builds))
		for i, build := range builds {
			staticHeaders[i] = securityHeaders(build, false)
		}
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/fixture/state":
				mu.Lock()
				defer mu.Unlock()
				if r.Method == "POST" {
					deployed, _ = strconv.Atoi(r.URL.Query().Get("build"))
					failures, _ = strconv.Atoi(r.URL.Query().Get("fail"))
					failFile = r.URL.Query().Get("file")
					paths = nil
				}
				writeJSON(w, struct {
					Version string   `json:"version"`
					Paths   []string `json:"paths"`
				}{builds[deployed].version, paths})
				return
			case "/fixture/sign-in":
				binding, token, err := f.s.store.createLogin(loginCredential{User: "me", Login: testLogin}, "Browser fixture", "", time.Now(), loginBinding{})
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
				writeLoginCookie(w, r, binding.Login, token)
				writeJSON(w, binding)
				return
			}
			if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/ws/") {
				api.ServeHTTP(w, r)
				return
			}
			mu.Lock()
			handler := staticHeaders[deployed]
			var fails bool
			if strings.HasPrefix(r.URL.Path, "/v/") {
				paths = append(paths, r.URL.Path)
				if strings.HasSuffix(r.URL.Path, "/"+failFile) && failures > 0 {
					failures--
					fails = true
				}
			}
			mu.Unlock()
			if strings.HasSuffix(r.URL.Path, "/js/main.js") {
				time.Sleep(400 * time.Millisecond)
			}
			if fails {
				w.Header().Set("Cache-Control", "no-store")
				http.Error(w, "fixture failure", 503)
				return
			}
			handler.ServeHTTP(w, r)
		}))
	})
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "--test", "../../tests/browser/client-loading.test.mjs")
	cmd.Env = append(os.Environ(), "DESKWAY_PWA_FIXTURE="+f.srv.URL)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
}
