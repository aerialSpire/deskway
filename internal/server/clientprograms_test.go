package server

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// The release workflow builds the bundled programs and the installer unpacks them by name;
// both lists must be the same, and each program one the server hands out.
func TestTheReleaseAndInstallerBundleTheSameAIClients(t *testing.T) {
	list := func(file, pattern string) []string {
		body, err := os.ReadFile(filepath.Join("..", "..", file))
		if err != nil {
			t.Fatal(err)
		}
		m := regexp.MustCompile(pattern).FindSubmatch(body)
		if m == nil {
			t.Fatalf("%s has no AI client list", file)
		}
		return strings.Fields(string(m[1]))
	}
	release := list(".github/workflows/release.yml", `(?m)^\s*AI_CLIENT_ASSETS: (.+)$`)
	installer := list("scripts/install-server.sh", `(?m)^AI_CLIENT_ASSETS='([^']+)'$`)
	if !slices.Equal(release, installer) {
		t.Fatalf("release bundles %v, installer unpacks %v", release, installer)
	}
	for _, name := range release {
		if knownClientFile(name) == "" {
			t.Errorf("%s is bundled but not one of the server's client programs", name)
		}
	}
}

func TestTheServerHandsOutTheAIClientPrograms(t *testing.T) {
	admin, bundled := t.TempDir(), t.TempDir()
	for _, file := range []struct{ dir, name, body string }{
		{admin, "deskway-windows-x64.exe", "operator's Windows program"},
		{bundled, "deskway-windows-x64.exe", "bundled Windows program"},
		{bundled, "deskway-linux-arm64", "bundled Linux program"},
		{admin, "notes.txt", "not a program"},
	} {
		if err := os.WriteFile(filepath.Join(file.dir, file.name), []byte(file.body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	f := newFixtureWithServer(t, func(s *Server) {
		s.programs = newClientPrograms(admin, bundled)
	})
	me := f.signedIn("me")
	want(t, "the list needs a signed-in browser", f.status(f.browser(), "GET", "/api/ai/clients", nil), http.StatusUnauthorized)
	res := f.do(me, "GET", "/api/ai/clients", nil)
	defer res.Body.Close()
	var list []ClientFile
	if err := json.NewDecoder(res.Body).Decode(&list); err != nil {
		t.Fatal(err)
	}
	expected := []ClientFile{
		{"windows", "x64", "deskway-windows-x64.exe", fmt.Sprintf("%x", sha256.Sum256([]byte("operator's Windows program")))},
		{"linux", "arm64", "deskway-linux-arm64", fmt.Sprintf("%x", sha256.Sum256([]byte("bundled Linux program")))},
	}
	if len(list) != len(expected) {
		t.Fatalf("listed %+v", list)
	}
	for i, file := range expected {
		if list[i] != file {
			t.Errorf("listed %+v, want %+v", list[i], file)
		}
	}
	for _, file := range []struct{ name, body string }{
		{"deskway-windows-x64.exe", "operator's Windows program"},
		{"deskway-linux-arm64", "bundled Linux program"},
	} {
		res := f.do(f.browser(), "GET", "/download/"+file.name, nil)
		got, err := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != http.StatusOK || err != nil || string(got) != file.body {
			t.Fatalf("download %s: HTTP %d, body %q, error %v", file.name, res.StatusCode, got, err)
		}
	}
	for _, file := range []string{"deskway-macos-x64", "notes.txt"} {
		want(t, "download "+file, f.status(f.browser(), "GET", "/download/"+file, nil), http.StatusNotFound)
	}
}
